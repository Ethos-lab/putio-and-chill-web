/** The chapter cache in storage. No parser is imported here, so sign-out can clear it without pulling them in. */
import { keys, readJSON, writeJSON } from "../../storage";
import type { FileChapter } from "./types";

export const CHAPTER_CACHE_FILES = 200;
type Cache = Record<string, { at: number; chapters: FileChapter[] }>;

const load = () => readJSON<Cache>(keys.chapters, {});
let generation = 0;

/** Moves on at every clear: a read begun before it must not store its result after it. */
export const chaptersGeneration = (): number => generation;

export function cachedChapters(fileID: number): FileChapter[] | undefined {
  const cache = load();
  return Object.prototype.hasOwnProperty.call(cache, String(fileID)) ? cache[fileID].chapters : undefined;
}

/** Keeps the newest CHAPTER_CACHE_FILES files. Nothing is stored when `since` isn't the current generation. */
export function storeChapters(fileID: number, chapters: FileChapter[], now: number, since = generation): void {
  if (since !== generation) return;
  const cache = load();
  cache[fileID] = { at: now, chapters };
  const kept = Object.entries(cache).sort((a, b) => b[1].at - a[1].at).slice(0, CHAPTER_CACHE_FILES);
  writeJSON(keys.chapters, Object.fromEntries(kept));
}

/** Writes an empty cache rather than removing the key, so `readJSON` never sees a null. */
export function clearChapters(): void {
  generation += 1;
  writeJSON(keys.chapters, {});
}
