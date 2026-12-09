import type { MyListChange, SavedTitle, TitleRating, WatchLogEntry } from "./profileFile";

/** How long My List and followed removals are kept, so another device's older copy can't bring a title back. */
export const KEEP_REMOVALS_MS = 90 * 86_400_000;
/** Plays kept in a profile's watch log. */
export const WATCH_LOG_LIMIT = 40;

const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

/** Sets an own property, whatever the key (a plain assignment of "__proto__" would change the prototype). */
export function setOwn<T>(o: Record<string, T>, key: string, value: NoInfer<T>): void {
  Object.defineProperty(o, key, { value, enumerable: true, writable: true, configurable: true });
}

export const savedTitleID = (t: Pick<SavedTitle, "kind" | "tmdbID">): string => `${t.kind}-${t.tmdbID}`;

/** Newest change per title, newest first (then id descending), removals older than 90 days dropped. */
export function mergeChanges(a: MyListChange[], b: MyListChange[], now: number): MyListChange[] {
  const newest = new Map<string, MyListChange>();
  for (const change of [...a, ...b]) {
    const id = savedTitleID(change.title);
    const current = newest.get(id);
    if (current === undefined || current.at < change.at) newest.set(id, change);
  }
  return [...newest.values()]
    .filter((c) => !c.removed || now - c.at < KEEP_REMOVALS_MS)
    .sort((x, y) => y.at - x.at || (savedTitleID(x.title) < savedTitleID(y.title) ? 1 : savedTitleID(x.title) > savedTitleID(y.title) ? -1 : 0));
}

/** Saved titles, newest first. */
export const savedTitles = (log: MyListChange[]): SavedTitle[] => log.filter((c) => !c.removed).map((c) => c.title);

/** Titles the log never heard of, as saves long ago in their order: at = (count − index) × 1000 ms. */
export function untrackedChanges(items: SavedTitle[], log: MyListChange[]): MyListChange[] {
  const known = new Set(log.map((c) => savedTitleID(c.title)));
  const out: MyListChange[] = [];
  items.forEach((title, index) => {
    if (!known.has(savedTitleID(title))) out.push({ title, at: (items.length - index) * 1000, removed: false });
  });
  return out;
}

/** One entry per file (its newest), newest first (then fileID descending), at most `limit`. */
export function mergeWatchLog(a: WatchLogEntry[], b: WatchLogEntry[], limit: number = WATCH_LOG_LIMIT): WatchLogEntry[] {
  const newest = new Map<number, WatchLogEntry>();
  for (const entry of [...a, ...b]) {
    const current = newest.get(entry.fileID);
    if (current === undefined || current.at < entry.at) newest.set(entry.fileID, entry);
  }
  return [...newest.values()].sort((x, y) => y.at - x.at || y.fileID - x.fileID).slice(0, limit);
}

/** Whether `next` replaces `current`: it's newer; from the same millisecond a clear wins, and of two ratings the
 * higher one, so every merge picks the same whichever copy comes first. */
export function ratingWins(next: TitleRating, current: TitleRating | undefined): boolean {
  if (current === undefined) return true;
  if (next.at !== current.at) return next.at > current.at;
  if (next.value === null) return current.value !== null;
  if (current.value === null) return false;
  return next.value > current.value;
}

/** The newest rating per title. Clears are kept: they're what stops an older copy's rating. */
export function mergeRatings(a: Record<string, TitleRating>, b: Record<string, TitleRating>): Record<string, TitleRating> {
  const merged: Record<string, TitleRating> = {};
  for (const source of [a, b]) {
    for (const [key, rating] of Object.entries(source)) {
      if (ratingWins(rating, has(merged, key) ? merged[key] : undefined)) setOwn(merged, key, rating);
    }
  }
  return merged;
}
