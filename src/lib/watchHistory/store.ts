/** The person's watch history from IMDb (public ratings and check-ins), matched to TMDB and kept in this browser, plus
 * the TMDB facts (genres) of what was played or marked here. Port of native's WatchHistory. Read every 15 minutes at
 * most, unless forced (Sync Now). */
import { imdbWatchHistory, watchedKind, type IMDbWatchHistory, type IMDbWatchedTitle } from "../../api/imdbHistory";
import { imdbRefKey, parseIMDbRef, type IMDbListRef } from "../../api/lists/imdb";
import { tmdb, type CatalogItem, type MediaKind } from "../../api/tmdb";
import { onConfigureIMDb, onForgetIMDb, writeIMDbRatings } from "../imdbRatings";
import { loadSettings } from "../settings";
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

const MAX_KEPT = 2 * MAX_TITLES;

/** The entries as they are, until there are more than 2 × MAX_TITLES: then the current read's first. */
function bounded<T>(entries: Record<string, T>, current: Set<string>): Record<string, T> {
  const all = Object.entries(entries);
  if (all.length <= MAX_KEPT) return entries;
  const now = all.filter(([id]) => current.has(id)).slice(0, MAX_KEPT);
  const rest = all.filter(([id]) => !current.has(id));
  // Of the others, the newest added (the end) stay.
  const kept = [...now, ...rest.slice(Math.max(0, rest.length - (MAX_KEPT - now.length)))];
  return Object.fromEntries(kept);
}

function loadSnapshot(): Snapshot {
  const raw = readJSON<unknown>(keys.watchHistory, null);
  const o = raw as Partial<Snapshot> | null;
  const plain = (x: unknown) => typeof x === "object" && x !== null && !Array.isArray(x);
  const ok = plain(o) && o!.version === 1 && typeof o!.user === "string" && Array.isArray(o!.imdb)
    && typeof o!.lastSyncFailed === "boolean" && plain(o!.known) && plain(o!.misses) && plain(o!.details);
  return ok ? (o as Snapshot) : empty("");
}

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
    this.snap = loadSnapshot();
  }

  /** The profile's IMDb link (null: none). Another user's saved history is dropped, never shown. */
  configure(link: string | null): void {
    this.ref = parseIMDbRef(link);
    const user = this.ref ? imdbRefKey(this.ref) : "";
    if (this.snap.user === user) return;
    // TMDB facts (IMDb id to title, and misses) and the details of what's played here aren't anyone's list: they
    // stay across users, as native keeps them, so switching back never matches the whole history again.
    this.snap = { ...empty(user), known: this.snap.known, misses: this.snap.misses, details: this.snap.details };
    this.running = undefined;
    this._loading = false;
    this.save();
  }

  get loading() { return this._loading; }
  get loadedAt() { return this.snap.loadedAt; }
  get lastSyncFailed() { return this.snap.lastSyncFailed; }
  get problem() { return this.snap.problem; }

  get stats(): IMDbWatchStats {
    let movies = 0, shows = 0, rated = 0;
    for (const m of this.matched().values()) {
      if (m.kind === "tv") shows++; else movies++;
      if (m.rating !== undefined) rated++;
    }
    return { movies, shows, rated };
  }

  rating(t: { kind: MediaKind; tmdbID: number }): number | undefined {
    return this.ratings()[watchedID(t)];
  }

  titles(played: WatchedTitle[], seen: SeenMark[]): WatchedTitle[] {
    const withGenres = played.map((p) => {
      const facts = this.snap.details[watchedID(p.title)];
      return facts?.genreIDs?.length && !p.title.genreIDs?.length ? { ...p, title: { ...p.title, genreIDs: facts.genreIDs } } : p;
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
    const running: Promise<void> = this.run(played, seen, options.force ?? false).finally(() => {
      // A sign-out or another user meanwhile cleared `running` (and a newer load may be there now).
      if (this.running === running) this.running = undefined;
      if (!this.running) this._loading = false;
      this.emit();
    });
    this.running = running;
    return running;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  clear(): void {
    this.ref = undefined;
    this.snap = empty("");
    this.running = undefined;
    this._loading = false;
    writeString(keys.watchHistory, null);
    this.emit();
  }

  private async run(played: WatchedTitle[], seen: SeenMark[], force: boolean) {
    // Signing out (or another user) swaps `this.snap`: whatever this load still holds is the old account's, so after
    // every await it stops and writes nothing.
    const snap = this.snap;
    const changed = await this.fillDetails(snap, played, seen);
    if (this.snap !== snap) return;
    const ref = this.ref;
    if (!ref) { snap.problem = undefined; this.save(snap); return; }
    if (ref.type === "list") { snap.problem = "list"; this.save(snap); return; }
    const now = this.deps.now();
    if (!force && snap.loadedAt !== undefined && now - snap.loadedAt < FRESH_FOR_MS && !snap.lastSyncFailed) {
      if (changed) this.save(snap);
      return;
    }
    let history: IMDbWatchHistory;
    try {
      history = await this.deps.read(ref);
    } catch {
      if (this.snap !== snap) return;
      snap.lastSyncFailed = true;
      this.save(snap);
      return;
    }
    const user = imdbRefKey(ref);
    if (this.snap !== snap || snap.user !== user) return;
    snap.imdb = history.titles.slice(0, MAX_TITLES);
    snap.problem = history.ratingsArePrivate ? "private" : undefined;
    snap.loadedAt = now;
    snap.lastSyncFailed = false;
    await this.match(snap, now);
    if (this.snap !== snap) return;
    // Like native, matches are kept past a degraded read (no re-lookup when a title returns); only a runaway count is cut.
    const current = new Set(snap.imdb.map((t) => t.imdbID));
    snap.known = bounded(snap.known, current);
    snap.misses = bounded(snap.misses, current);
    writeIMDbRatings(user, this.ratings(snap));
    this.save(snap);
  }

  private async match(snap: Snapshot, now: number) {
    const unknown = snap.imdb.filter((t) => !snap.known[t.imdbID]
      && !(snap.misses[t.imdbID] !== undefined && now - snap.misses[t.imdbID] < MISS_RETRY_MS));
    await eachLimited(unknown, async (t) => {
      try {
        const found = await this.deps.findByIMDb(t.imdbID, watchedKind(t));
        if (found) { snap.known[t.imdbID] = compact(found); delete snap.misses[t.imdbID]; }
        else snap.misses[t.imdbID] = now;
      } catch { /* TMDB unreachable: asked again next load */ }
    });
  }

  /** True when it changed the snapshot (the caller saves it). */
  private async fillDetails(snap: Snapshot, played: WatchedTitle[], seen: SeenMark[]): Promise<boolean> {
    const now = this.deps.now();
    const misses = (snap.detailMisses ??= {});
    let changed = false;
    const wanted = [...played.map((p) => p.title), ...seen]
      .filter((t) => !snap.details[watchedID(t)] && !("genreIDs" in t && t.genreIDs?.length))
      .filter((t) => { const at = misses[watchedID(t)]; return at === undefined || now - at >= MISS_RETRY_MS; })
      .slice(0, DETAILS_PER_LOAD);
    await eachLimited(wanted, async (t) => {
      try {
        const found = await this.deps.details(t.kind, t.tmdbID);
        if (found) { snap.details[watchedID(t)] = compact(found); delete misses[watchedID(t)]; }
        else misses[watchedID(t)] = now;
        changed = true;
      } catch { /* next load */ }
    });
    if (this.snap !== snap) return false;
    const inUse = new Set([...played.map((p) => watchedID(p.title)), ...seen.map(watchedID)]);
    const before = Object.keys(snap.details).length + Object.keys(misses).length;
    snap.details = Object.fromEntries(Object.entries(snap.details).filter(([id]) => inUse.has(id)));
    snap.detailMisses = Object.fromEntries(Object.entries(misses).filter(([id, at]) => inUse.has(id) && now - at < MISS_RETRY_MS));
    return changed || before !== Object.keys(snap.details).length + Object.keys(snap.detailMisses).length;
  }

  /** IMDb's matched titles by TMDB id, the first rating kept (two IMDb ids can match one TMDB title). */
  private matched(snap: Snapshot = this.snap): Map<string, { kind: MediaKind; rating?: number }> {
    const out = new Map<string, { kind: MediaKind; rating?: number }>();
    for (const t of snap.imdb) {
      const item = snap.known[t.imdbID];
      if (!item) continue;
      const id = watchedID(item);
      const rating = t.rating !== undefined && t.rating >= 1 && t.rating <= 10 ? t.rating : undefined;
      const have = out.get(id);
      if (!have) out.set(id, { kind: item.kind, ...(rating !== undefined ? { rating } : {}) });
      else if (have.rating === undefined && rating !== undefined) have.rating = rating;
    }
    return out;
  }

  private ratings(snap: Snapshot = this.snap): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [id, m] of this.matched(snap)) if (m.rating !== undefined) out[id] = m.rating;
    return out;
  }

  private save(snap: Snapshot = this.snap) {
    if (snap !== this.snap) return;
    writeJSON(keys.watchHistory, snap);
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
    if ((error as { status?: number }).status === 404) return undefined;
    throw error;
  }),
  now: () => Date.now(),
});
// Created on demand, so it starts on the profile in use (the saved history of another user is never shown).
watchHistory.configure(loadSettings().imdbWatchlist);
onForgetIMDb(() => watchHistory.clear());
onConfigureIMDb((link) => watchHistory.configure(link));
