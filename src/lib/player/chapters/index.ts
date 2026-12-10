// index.ts
import type { ChapterMark } from "../markers";
import { OUT_OF_STEPS_MS, cachedChapters, chaptersGeneration, storeChapters } from "./cache";
import { mkvChapters } from "./mkv";
import { mp4Chapters } from "./mp4";
import { RangeRefused, rangeReader } from "./rangeReader";
import { BadFile, OutOfSteps, type FileChapter } from "./types";

export type { FileChapter };
export type Container = "mkv" | "mp4";
export { CHAPTER_CACHE_FILES, cachedChapters, clearChapters } from "./cache";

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

export async function fileChapters(file: { id: number; name: string; contentType?: string }, originalURL: () => Promise<string>,
  fetchImpl: typeof fetch = fetch, now = Date.now(), signal?: AbortSignal): Promise<FileChapter[]> {
  const known = cachedChapters(file.id, now);
  if (known) return known;
  const container = containerOf(file.name, file.contentType);
  const since = chaptersGeneration();
  let chapters: FileChapter[] = [];
  if (container) {
    const read = rangeReader(await originalURL(), fetchImpl, undefined, signal);
    try {
      chapters = container === "mkv" ? await mkvChapters(read) : await mp4Chapters(read);
    } catch (error) {
      // What never changes is remembered as none; a network or timeout failure is tried again next time.
      if (error instanceof OutOfSteps) { // not final, so remembered for a day only (a play shouldn't cost 32 reads each time)
        storeChapters(file.id, [], now, since, now + OUT_OF_STEPS_MS);
        return [];
      }
      if (!(error instanceof BadFile || (error instanceof RangeRefused && error.status === 416))) throw error;
    }
  }
  storeChapters(file.id, chapters, now, since);
  return chapters;
}
