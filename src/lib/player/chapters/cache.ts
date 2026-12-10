/** The chapter cache in storage. No parser is imported here, so sign-out can clear it without pulling them in. */
import { keys, readJSON, writeJSON } from "../../storage";
import type { FileChapter } from "./types";

export const CHAPTER_CACHE_FILES = 200;
/** `until`: a file the readers ran out of steps on (25+ tracks) is remembered as none for a while only. */
type Cache = Record<string, { at: number; chapters: FileChapter[]; until?: number }>;
/** How long an out-of-steps file stays remembered as having none, so a play doesn't cost 32 reads each time. */
export const OUT_OF_STEPS_MS = 24 * 60 * 60 * 1000;

const load = () => readJSON<Cache>(keys.chapters, {});
let generation = 0;

/** Moves on at every clear: a read begun before it must not store its result after it. */
export const chaptersGeneration = (): number => generation;

/** The stored chapters of a file. A malformed or expired entry counts as missing; this never throws. */
export function cachedChapters(fileID: number, now = Date.now()): FileChapter[] | undefined {
  const cache = load();
  if (typeof cache !== "object" || cache === null || !Object.prototype.hasOwnProperty.call(cache, String(fileID))) return undefined;
  const entry = cache[fileID];
  if (typeof entry !== "object" || entry === null || !Array.isArray(entry.chapters)) return undefined;
  if (typeof entry.until === "number" && now >= entry.until) return undefined;
  return entry.chapters.filter((c): c is FileChapter => typeof c === "object" && c !== null
    && typeof c.name === "string" && typeof c.start === "number" && Number.isFinite(c.start)
    && (c.end === undefined || (typeof c.end === "number" && Number.isFinite(c.end))));
}

/** Keeps the newest CHAPTER_CACHE_FILES files. Nothing is stored when `since` isn't the current generation. */
export function storeChapters(fileID: number, chapters: FileChapter[], now: number, since = generation, until?: number): void {
  if (since !== generation) return;
  const raw = load();
  const cache: Cache = typeof raw === "object" && raw !== null ? raw : {};
  cache[fileID] = until === undefined ? { at: now, chapters } : { at: now, chapters, until };
  const kept = Object.entries(cache).sort((a, b) => b[1].at - a[1].at).slice(0, CHAPTER_CACHE_FILES);
  writeJSON(keys.chapters, Object.fromEntries(kept));
}

/** Writes an empty cache rather than removing the key, so `readJSON` never sees a null. */
export function clearChapters(): void {
  generation += 1;
  writeJSON(keys.chapters, {});
}
