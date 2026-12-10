/** The person's ratings of movies and episodes (1–10), kept with the profile ("ratings" in its file), and which
 * titles this browser already asked "How was it?" about, per profile (native AppModel+Ratings). */
import { stampChange } from "./personChanges";
import type { TitleRating } from "./profiles/profileFile";
import { parseTitleKey } from "./profiles/titleMarks";
import { keys, readJSON, writeJSON, writeString } from "./storage";

export const MAX_ASKS = 500;
const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const validValue = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 10;

const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };

let saver: (() => void) | undefined;

/** Registers who saves the profile soon after a rating changes (the profiles provider, which keeps this module free
 * of the controller). Returns the way to unregister. */
export function setRatingSaver(next: () => void): () => void {
  saver = next;
  return () => { if (saver === next) saver = undefined; };
}

let cache: { raw: string | null; ratings: Record<string, TitleRating> } | undefined;

function readRaw(): string | null {
  try { return localStorage.getItem(keys.ratings); } catch { return null; }
}

/** What's stored, keeping only entries of the right shape (a hand-edited or older save never throws). The map is
 * parsed once per stored text (the text itself is the cache key, so writes, clears and other tabs' changes show at
 * once); treat it as read-only. */
export function allRatings(): Readonly<Record<string, TitleRating>> {
  const raw = readRaw();
  if (cache && cache.raw === raw) return cache.ratings;
  const parsed = raw === null ? {} : readJSON<unknown>(keys.ratings, {});
  const out: Record<string, TitleRating> = {};
  if (isObject(parsed)) {
    for (const [key, entry] of Object.entries(parsed)) {
      if (!isObject(entry) || typeof entry.at !== "number" || !Number.isFinite(entry.at)) continue;
      if (entry.value !== null && !validValue(entry.value)) continue;
      Object.defineProperty(out, key, { value: { value: entry.value, at: entry.at }, enumerable: true, writable: true, configurable: true });
    }
  }
  cache = { raw, ratings: out };
  return out;
}

/** A dated clear is an entry too. */
export function ratingEntry(key: string): TitleRating | undefined {
  const all = allRatings();
  return has(all, key) ? all[key] : undefined;
}

/** The value; undefined when none or cleared. */
export const ratingFor = (key: string): number | undefined => ratingEntry(key)?.value ?? undefined;

/** Native rate(): 1–10 or null, a valid title key, the same value again is no change; at = max(now, current.at + 1). */
export function rate(key: string, value: number | null, now = Date.now()): boolean {
  if (parseTitleKey(key) === undefined) return false;
  if (value !== null && !validValue(value)) return false;
  const current = ratingEntry(key);
  if ((current?.value ?? null) === value) return false;
  const at = current ? Math.max(now, current.at + 1) : now;
  const all = { ...allRatings() };
  Object.defineProperty(all, key, { value: { value, at }, enumerable: true, writable: true, configurable: true });
  cache = undefined;
  writeJSON(keys.ratings, all);
  stampChange("ratings", at);
  emit();
  // Native saves at once after a rating; a failure here never undoes the rating (the next check tries again).
  try { saver?.(); } catch { /* ignore */ }
  return true;
}

/** Applying a profile: no stamp. */
export function replaceRatings(ratings: Record<string, TitleRating>): void {
  cache = undefined;
  writeJSON(keys.ratings, ratings);
  emit();
}

export function clearRatings(): void {
  cache = undefined;
  writeString(keys.ratings, null);
  emit();
}

export function subscribeRatings(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

// MARK: Asked about

function asks(): Record<string, string[]> {
  const raw = readJSON<unknown>(keys.ratingAsks, {});
  const out: Record<string, string[]> = {};
  if (!isObject(raw)) return out;
  for (const [id, list] of Object.entries(raw)) {
    if (!Array.isArray(list)) continue;
    Object.defineProperty(out, id, { value: list.filter((k): k is string => typeof k === "string"), enumerable: true, writable: true, configurable: true });
  }
  return out;
}

export function wasAsked(profileID: string, key: string): boolean {
  const all = asks();
  return has(all, profileID) && all[profileID].includes(key);
}

/** Newest last, 500 per profile. */
export function markAsked(profileID: string, key: string): void {
  const all = asks();
  const list = has(all, profileID) ? all[profileID] : [];
  Object.defineProperty(all, profileID, { value: [...list.filter((k) => k !== key), key].slice(-MAX_ASKS), enumerable: true, writable: true, configurable: true });
  writeJSON(keys.ratingAsks, all);
}

export function clearRatingAsks(): void {
  writeString(keys.ratingAsks, null);
}
