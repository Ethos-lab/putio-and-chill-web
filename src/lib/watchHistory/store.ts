/** The person's watch history from IMDb (public ratings and check-ins), matched to TMDB and kept in this browser, plus
 * the TMDB facts (genres) of what was played or marked here. Port of native's WatchHistory. Read every 15 minutes at
 * most, unless forced (Sync Now). */
import { imdbWatchHistory, watchedKind, type IMDbWatchHistory, type IMDbWatchedTitle } from "../../api/imdbHistory";
import { imdbRefKey, parseIMDbRef, type IMDbListRef } from "../../api/lists/imdb";
import { tmdb, type CatalogItem, type MediaKind } from "../../api/tmdb";
import { onForgetIMDb, writeIMDbRatings } from "../imdbRatings";
import { keys, readJSON, writeJSON, writeString } from "../storage";
import type { SeenMark } from "./played";
import { combineWatched, watchedID, type IMDbWatchStats, type WatchedTitle } from "./watched";

export type HistoryProblem = "private" | "list";
export const problemText: Record<HistoryProblem, string> = {
  private: "Your IMDb ratings are private, so only your check-ins count. Make them public on imdb.com so Surprise Me skips what you've rated.",
  list: "A list link doesn't say what you've watched. Connect your IMDb profile link instead, so Surprise Me skips what you've rated.",
};

export interface WatchHistoryDeps {
  read(ref: IMDbListRef): Promise<IMDbWatchHistory>;
  findByIMDb(imdbID: string, kind: MediaKind): Promise<CatalogItem | undefined>;
  details(kind: MediaKind, tmdbID: number): Promise<CatalogItem | undefined>;
  now(): number;
}

export const FRESH_FOR_MS = 15 * 60_000;
const MAX_TITLES = 2000;
const MISS_RETRY_MS = 7 * 24 * 60 * 60_000;
const DETAILS_PER_LOAD = 100;
const CONCURRENCY = 6;

interface Snapshot {
  version: 1;
  user: string;
  imdb: IMDbWatchedTitle[];
  loadedAt?: number;
  lastSyncFailed: boolean;
  problem?: HistoryProblem;
  known: Record<string, CatalogItem>;
  misses: Record<string, number>;
  details: Record<string, CatalogItem>;
  /** Titles TMDB doesn't have (404): asked again after 7 days. */
  detailMisses?: Record<string, number>;
}

const empty = (user: string): Snapshot => ({ version: 1, user, imdb: [], lastSyncFailed: false, known: {}, misses: {}, details: {} });

/** Card facts only, so the snapshot stays small. */
const compact = (i: CatalogItem): CatalogItem => {
  const out: CatalogItem = { tmdbID: i.tmdbID, kind: i.kind, title: i.title };
  if (i.year) out.year = i.year;
  if (i.posterPath) out.posterPath = i.posterPath;
  if (i.backdropPath) out.backdropPath = i.backdropPath;
  if (i.genreIDs) out.genreIDs = i.genreIDs;
  return out;
};

async function eachLimited<T>(items: T[], run: (item: T) => Promise<void>) {
  let next = 0;
  const worker = async () => { while (next < items.length) await run(items[next++]); };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker));
}

export class WatchHistory {
  private snap: Snapshot;
  private ref: IMDbListRef | undefined;
  private running: Promise<void> | undefined;
  private listeners = new Set<() => void>();
  private _loading = false;
  /** Grows on every change: a cheap dependency for React. */
  version = 0;

  constructor(private deps: WatchHistoryDeps) {
    this.snap = readJSON<Snapshot | null>(keys.watchHistory, null) ?? empty("");
  }

  /** The profile's IMDb link (null: none). Another user's saved history is dropped, never shown. */
  configure(link: string | null): void {
    this.ref = parseIMDbRef(link);
    const user = this.ref ? imdbRefKey(this.ref) : "";
    if (this.snap.user === user) return;
    // The TMDB facts of what's played here aren't anyone's IMDb: they stay.
    this.snap = { ...empty(user), details: this.snap.details };
    this.save();
  }

  get loading() { return this._loading; }
  get loadedAt() { return this.snap.loadedAt; }
  get lastSyncFailed() { return this.snap.lastSyncFailed; }
  get problem() { return this.snap.problem; }

  get stats(): IMDbWatchStats {
    let movies = 0, shows = 0, rated = 0;
    for (const t of this.snap.imdb) {
      const item = this.snap.known[t.imdbID];
      if (!item) continue;
      if (item.kind === "tv") shows++; else movies++;
      if (t.rating !== undefined) rated++;
    }
    return { movies, shows, rated };
  }

  rating(t: { kind: MediaKind; tmdbID: number }): number | undefined {
    return this.ratings()[watchedID(t)];
  }

  titles(played: WatchedTitle[], seen: SeenMark[]): WatchedTitle[] {
    const withGenres = played.map((p) => {
      const facts = this.snap.details[watchedID(p.title)];
      return facts?.genreIDs && !p.title.genreIDs ? { ...p, title: { ...p.title, genreIDs: facts.genreIDs } } : p;
    });
    const marked = seen.flatMap((s): WatchedTitle[] => {
      const facts = this.snap.details[watchedID(s)];
      return facts ? [{ title: facts, finished: true, ...(s.lastSeen !== undefined ? { lastSeen: s.lastSeen } : {}) }] : [];
    });
    const imdb = this.snap.imdb.flatMap((t): WatchedTitle[] => {
      const item = this.snap.known[t.imdbID];
      if (!item) return [];
      const w: WatchedTitle = { title: item, finished: true };
      if (t.rating !== undefined) w.rating = t.rating;
      if (t.date !== undefined) w.lastSeen = t.date;
      return [w];
    });
    // IMDb first, so its rating is the one kept.
    const all = combineWatched(imdb, withGenres, marked);
    const order = new Map<string, number>();
    [...withGenres, ...marked, ...imdb].forEach((w, i) => { const id = watchedID(w.title); if (!order.has(id)) order.set(id, i); });
    return all.sort((a, b) => (order.get(watchedID(a.title)) ?? 0) - (order.get(watchedID(b.title)) ?? 0));
  }

  /** Resolves when the running load ends, or after `ms`. */
  whenLoaded(ms: number): Promise<void> {
    if (!this.running) return Promise.resolve();
    return Promise.race([this.running, new Promise<void>((resolve) => setTimeout(resolve, ms))]);
  }

  load(played: WatchedTitle[], seen: SeenMark[], options: { force?: boolean } = {}): Promise<void> {
    if (this.running) return this.running;
    this._loading = true;
    this.emit();
    this.running = this.run(played, seen, options.force ?? false).finally(() => {
      this.running = undefined;
      this._loading = false;
      this.emit();
    });
    return this.running;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  clear(): void {
    this.ref = undefined;
    this.snap = empty("");
    writeString(keys.watchHistory, null);
    this.emit();
  }

  private async run(played: WatchedTitle[], seen: SeenMark[], force: boolean) {
    await this.fillDetails(played, seen);
    const ref = this.ref;
    if (!ref) { this.snap.problem = undefined; this.save(); return; }
    if (ref.type === "list") { this.snap.problem = "list"; this.save(); return; }
    const now = this.deps.now();
    if (!force && this.snap.loadedAt !== undefined && now - this.snap.loadedAt < FRESH_FOR_MS && !this.snap.lastSyncFailed) return;
    let history: IMDbWatchHistory;
    try {
      history = await this.deps.read(ref);
    } catch {
      this.snap.lastSyncFailed = true;
      this.save();
      return;
    }
    const user = imdbRefKey(ref);
    // Configured for someone else while reading: this answer isn't theirs.
    if (this.snap.user !== user) return;
    this.snap.imdb = history.titles.slice(0, MAX_TITLES);
    this.snap.problem = history.ratingsArePrivate ? "private" : undefined;
    this.snap.loadedAt = now;
    this.snap.lastSyncFailed = false;
    await this.match(now);
    const ids = new Set(this.snap.imdb.map((t) => t.imdbID));
    this.snap.known = Object.fromEntries(Object.entries(this.snap.known).filter(([id]) => ids.has(id)));
    this.snap.misses = Object.fromEntries(Object.entries(this.snap.misses).filter(([id, at]) => ids.has(id) && now - at < MISS_RETRY_MS));
    writeIMDbRatings(user, this.ratings());
    this.save();
  }

  private async match(now: number) {
    const unknown = this.snap.imdb.filter((t) => !this.snap.known[t.imdbID]
      && !(this.snap.misses[t.imdbID] !== undefined && now - this.snap.misses[t.imdbID] < MISS_RETRY_MS));
    await eachLimited(unknown, async (t) => {
      try {
        const found = await this.deps.findByIMDb(t.imdbID, watchedKind(t));
        if (found) { this.snap.known[t.imdbID] = compact(found); delete this.snap.misses[t.imdbID]; }
        else this.snap.misses[t.imdbID] = now;
      } catch { /* TMDB unreachable: asked again next load */ }
    });
  }

  private async fillDetails(played: WatchedTitle[], seen: SeenMark[]) {
    const now = this.deps.now();
    const misses = (this.snap.detailMisses ??= {});
    const wanted = [...played.map((p) => p.title), ...seen]
      .filter((t) => !this.snap.details[watchedID(t)]?.genreIDs && !("genreIDs" in t && t.genreIDs))
      .filter((t) => { const at = misses[watchedID(t)]; return at === undefined || now - at >= MISS_RETRY_MS; })
      .slice(0, DETAILS_PER_LOAD);
    await eachLimited(wanted, async (t) => {
      try {
        const found = await this.deps.details(t.kind, t.tmdbID);
        if (found) { this.snap.details[watchedID(t)] = compact(found); delete misses[watchedID(t)]; }
        else misses[watchedID(t)] = now;
      } catch { /* next load */ }
    });
    const inUse = new Set([...played.map((p) => watchedID(p.title)), ...seen.map(watchedID)]);
    this.snap.details = Object.fromEntries(Object.entries(this.snap.details).filter(([id]) => inUse.has(id)));
    this.snap.detailMisses = Object.fromEntries(Object.entries(misses).filter(([id, at]) => inUse.has(id) && now - at < MISS_RETRY_MS));
  }

  private ratings(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const t of this.snap.imdb) {
      const item = this.snap.known[t.imdbID];
      if (item && t.rating !== undefined && t.rating >= 1 && t.rating <= 10) out[watchedID(item)] = t.rating;
    }
    return out;
  }

  private save() {
    writeJSON(keys.watchHistory, this.snap);
    this.emit();
  }

  private emit() {
    this.version++;
    this.listeners.forEach((l) => l());
  }
}

/** The app's history, with the real IMDb proxy and TMDB. */
export const watchHistory = new WatchHistory({
  read: (ref) => imdbWatchHistory(ref),
  findByIMDb: (id, kind) => tmdb.findByIMDb(id, kind),
  // A 404 is a miss (asked again after 7 days); any other failure throws and is retried next load.
  details: (kind, id) => tmdb.item(kind, id).catch((error: unknown) => {
    if (error instanceof Error && error.message === "TMDB 404") return undefined;
    throw error;
  }),
  now: () => Date.now(),
});
onForgetIMDb(() => watchHistory.clear());
