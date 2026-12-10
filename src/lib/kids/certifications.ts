/** Age ratings of titles, looked up once each from TMDB and kept in this browser (30 days; no rating, 7 days), at
 * most four lookups at a time. Lists filter with `answer`, which queues what isn't known; `getVersion` changes each
 * time an answer lands, so a list that showed a title as unknown draws again. Ported from native
 * `CertificationStore.swift`. */
import { hasTMDB, onDetailAgeRating, tmdb } from "../../api/tmdb";
import { browserKeyValue, type KeyValue } from "../profiles/keyValue";
import { browserRegion, type AgeRating } from "./ageRating";

/** A movie or show by its TMDB id: what a rating belongs to. */
export interface TitleRef { tmdbID: number; kind: "movie" | "tv" }
/** `unavailable`: not known and no answer is on its way (no lookup to ask, or the last one failed and its retry time
 * hasn't come): a Kids profile counts it as hidden rather than waiting for it. */
export type RatingAnswer = { known: true; rating?: AgeRating } | { known: false; unavailable?: true };
type Lookup = (ref: TitleRef) => Promise<AgeRating | undefined>;

export const KNOWN_FOR_MS = 30 * 86_400_000, UNKNOWN_FOR_MS = 7 * 86_400_000, RETRY_AFTER_MS = 60_000, MAX_LOOKUPS = 4;
const STORAGE_KEY = "pc.certifications.v1";
/** Answers land in bursts: one write a second at most. */
const SAVE_DELAY_MS = 1000;
/** Kept in the saved copy: answers stale for longer than this are dropped (they'd be looked up again anyway), and
 * the newest this many at most, so the copy can't outgrow the browser's storage. */
const DROP_AFTER_MS = 2 * KNOWN_FOR_MS;
const KEEP_AT_MOST = 5000;

interface Entry { rating?: AgeRating; at: number }

/** "movie-603". */
export const refKey = (ref: TitleRef) => `${ref.kind}-${ref.tmdbID}`;

function readEntries(kv: KeyValue | null): Map<string, Entry> {
  const entries = new Map<string, Entry>();
  if (!kv) return entries;
  try {
    const raw: unknown = JSON.parse(kv.read(STORAGE_KEY) ?? "{}");
    if (!raw || typeof raw !== "object") return entries;
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      const v = value as { rating?: { certification?: unknown; country?: unknown }; at?: unknown } | null;
      if (!v || typeof v.at !== "number" || !Number.isFinite(v.at)) continue;
      const r = v.rating;
      if (r !== undefined && (typeof r?.certification !== "string" || typeof r.country !== "string")) continue;
      entries.set(key, { at: v.at, ...(r ? { rating: { certification: r.certification as string, country: r.country as string } } : {}) });
    }
  } catch {
    // Unreadable: looked up again.
  }
  return entries;
}

export class CertificationStore {
  private entries: Map<string, Entry>;
  private queue: TitleRef[] = [];
  /** Queued or being looked up. */
  private pending = new Set<string>();
  private running = 0;
  private failedAt = new Map<string, number>();
  private waiters = new Map<string, (() => void)[]>();
  private listeners = new Set<() => void>();
  private version = 0;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  /** One timer for every failed lookup's retry time: when (by `now`) each is due, and the timer for the earliest. */
  private retryDue: number[] = [];
  private retryTimer: { at: number; timer: ReturnType<typeof setTimeout> } | undefined;
  private lookup: Lookup | undefined;
  private readonly now: () => number;
  private readonly kv: KeyValue | null;

  /** `kv` null: memory only; left out: this browser's storage. */
  constructor(options: { lookup?: Lookup; now?: () => number; kv?: KeyValue | null } = {}) {
    this.lookup = options.lookup;
    this.now = options.now ?? Date.now;
    this.kv = options.kv === undefined ? browserKeyValue : options.kv;
    this.entries = readEntries(this.kv);
  }

  /** The lookup to use (TMDB), or none (nothing is looked up; unknown stays unknown, and every waiter ends). */
  configure(lookup: Lookup | undefined): void {
    this.lookup = lookup;
    if (!lookup) {
      this.queue = [];
      this.pending.clear();
      const all = [...this.waiters.values()].flat();
      this.waiters.clear();
      for (const done of all) done();
    }
    this.startLookups();
  }

  /** Unknown or stale → queued (a stale answer is still returned). */
  answer(ref: TitleRef): RatingAnswer {
    const entry = this.entries.get(refKey(ref));
    if (!entry) {
      this.request(ref);
      return this.lookup && this.pending.has(refKey(ref)) ? { known: false } : { known: false, unavailable: true };
    }
    if (!this.isFresh(entry)) this.request(ref);
    return entry.rating ? { known: true, rating: entry.rating } : { known: true };
  }

  /** A rating learned elsewhere (a title page's details). */
  note(ref: TitleRef, rating: AgeRating | undefined): void {
    const key = refKey(ref);
    const old = this.entries.get(key);
    if (old && this.isFresh(old) && sameRating(old.rating, rating)) return;
    this.entries.set(key, rating ? { rating, at: this.now() } : { at: this.now() });
    this.changed();
    this.scheduleSave();
  }

  /** Resolves when each ref has an answer or its lookup failed. */
  async ensure(refs: TitleRef[]): Promise<void> {
    const missing = [...new Map(refs.map((r) => [refKey(r), r])).values()].filter((r) => !this.entries.has(refKey(r)));
    if (!this.lookup || !missing.length) return;
    for (const ref of missing) this.request(ref, true);
    await Promise.all(missing.filter((r) => !this.entries.has(refKey(r)) && this.pending.has(refKey(r))).map((r) => new Promise<void>((resolve) => {
      const key = refKey(r);
      this.waiters.set(key, [...(this.waiters.get(key) ?? []), resolve]);
    })));
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  getVersion = (): number => this.version;

  /** Writes the saved copy now. */
  flush(): void {
    if (this.saveTimer !== undefined) clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    if (!this.kv) return;
    const now = this.now();
    const kept = [...this.entries].filter(([, e]) => now - e.at < DROP_AFTER_MS).sort((a, b) => b[1].at - a[1].at).slice(0, KEEP_AT_MOST);
    this.kv.write(STORAGE_KEY, JSON.stringify(Object.fromEntries(kept)));
  }

  // Lookups

  private isFresh(entry: Entry): boolean {
    return this.now() - entry.at < (entry.rating ? KNOWN_FOR_MS : UNKNOWN_FOR_MS);
  }

  private request(ref: TitleRef, force = false): void {
    const key = refKey(ref);
    if (!this.lookup || this.pending.has(key)) return;
    const failed = this.failedAt.get(key);
    if (!force && failed !== undefined && this.now() - failed < RETRY_AFTER_MS) return;
    this.pending.add(key);
    this.queue.push(ref);
    this.startLookups();
  }

  private startLookups(): void {
    while (this.running < MAX_LOOKUPS && this.queue.length && this.lookup) {
      const ref = this.queue.shift()!;
      const lookup = this.lookup;
      this.running += 1;
      // Never synchronously: `answer` runs while a page draws.
      void Promise.resolve().then(() => lookup(ref)).then(
        (rating) => this.finish(ref, { rating }),
        () => this.finish(ref, undefined),
      );
    }
  }

  private finish(ref: TitleRef, result: { rating: AgeRating | undefined } | undefined): void {
    const key = refKey(ref);
    this.running -= 1;
    this.pending.delete(key);
    if (result) {
      this.entries.set(key, result.rating ? { rating: result.rating, at: this.now() } : { at: this.now() });
      this.failedAt.delete(key);
      this.changed();
      this.scheduleSave();
    } else {
      this.failedAt.set(key, this.now());
      // Pages that drew the title as unknown ask again once the retry time has passed.
      this.retryDue.push(this.now() + RETRY_AFTER_MS);
      this.scheduleRetry();
    }
    const waiting = this.waiters.get(key) ?? [];
    this.waiters.delete(key);
    for (const done of waiting) done();
    this.startLookups();
  }

  /** One timer, for the earliest retry time: it tells listeners, then waits for the next one due. */
  private scheduleRetry(): void {
    if (!this.retryDue.length) return;
    const at = Math.min(...this.retryDue);
    if (this.retryTimer && this.retryTimer.at <= at) return;
    if (this.retryTimer) clearTimeout(this.retryTimer.timer);
    const timer = setTimeout(() => {
      this.retryTimer = undefined;
      this.retryDue = this.retryDue.filter((due) => due > at);
      this.changed();
      this.scheduleRetry();
    }, Math.max(0, at - this.now()));
    this.retryTimer = { at, timer };
  }

  private changed(): void {
    this.version += 1;
    for (const listener of [...this.listeners]) listener();
  }

  private scheduleSave(): void {
    if (!this.kv || this.saveTimer !== undefined) return;
    this.saveTimer = setTimeout(() => this.flush(), SAVE_DELAY_MS);
  }
}

const sameRating = (a: AgeRating | undefined, b: AgeRating | undefined) =>
  a?.certification === b?.certification && a?.country === b?.country;

/** Looked up from TMDB for the browser language's region (`en-GB` → GB), else the US. */
export const certifications = new CertificationStore({
  lookup: hasTMDB ? (ref) => tmdb.ageRating(ref, browserRegion()) : undefined,
});

// A title page's details carry the rating: no separate lookup for it.
onDetailAgeRating((ref, rating) => certifications.note(ref, rating));
