// index.ts
import { keys, readJSON, writeJSON } from "../../storage";
import type { ChapterMark } from "../markers";
import { mkvChapters, type FileChapter } from "./mkv";
import { mp4Chapters } from "./mp4";
import { rangeReader } from "./rangeReader";

export type { FileChapter };
export type Container = "mkv" | "mp4";
export const CHAPTER_CACHE_FILES = 200;
type Cache = Record<string, { at: number; chapters: FileChapter[] }>;

export function containerOf(name: string, contentType?: string): Container | undefined {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  if (ext === "mkv" || ext === "webm") return "mkv";
  if (ext === "mp4" || ext === "m4v" || ext === "mov") return "mp4";
  if (contentType === "video/x-matroska" || contentType === "video/webm") return "mkv";
  if (contentType === "video/mp4" || contentType === "video/quicktime") return "mp4";
  return undefined;
}

export function toMarks(chapters: FileChapter[], duration?: number): ChapterMark[] {
  const sorted = [...chapters].sort((a, b) => a.start - b.start);
  return sorted.map((c, i) => {
    const end = c.end ?? sorted[i + 1]?.start ?? (duration !== undefined && Number.isFinite(duration) && duration > c.start ? duration : undefined);
    return { name: c.name, start: c.start, duration: end !== undefined && end > c.start ? end - c.start : 0 };
  });
}

const load = () => readJSON<Cache>(keys.chapters, {});

export function cachedChapters(fileID: number): FileChapter[] | undefined {
  const cache = load();
  return Object.prototype.hasOwnProperty.call(cache, String(fileID)) ? cache[fileID].chapters : undefined;
}

function store(fileID: number, chapters: FileChapter[], now: number) {
  const cache = load();
  cache[fileID] = { at: now, chapters };
  const kept = Object.entries(cache).sort((a, b) => b[1].at - a[1].at).slice(0, CHAPTER_CACHE_FILES);
  writeJSON(keys.chapters, Object.fromEntries(kept));
}

export async function fileChapters(file: { id: number; name: string; contentType?: string }, originalURL: () => Promise<string>,
  fetchImpl: typeof fetch = fetch, now = Date.now()): Promise<FileChapter[]> {
  const known = cachedChapters(file.id);
  if (known) return known;
  const container = containerOf(file.name, file.contentType);
  let chapters: FileChapter[] = [];
  if (container) {
    const read = rangeReader(await originalURL(), fetchImpl);
    chapters = container === "mkv" ? await mkvChapters(read) : await mp4Chapters(read);
  }
  store(file.id, chapters, now);
  return chapters;
}

export const clearChapters = () => writeJSON(keys.chapters, {});
