/** A folder on this computer as a library source, a port of native's FolderSource. Files are matched by file and
 * folder name, and read through the File System Access API: nothing is written, and nothing is uploaded. Lazy: only
 * loaded when a folder is in the library. */
import type { LibraryEntry } from "../../library";
import { FOLDER_RULES, isVideoName, skipsFile, skipsFolder } from "../folderRules";
import { decodeSubtitleBytes, isSubtitleName, sidecarTags } from "../sidecarSubtitles";
import { folderItemKey, sourceEntryIDs } from "../sourceID";
import type { FolderRecord } from "../store";
import type { ChapterAccess, EntrySource, MediaSource, PlaybackReport, PlayStream, SourceItem, SourceLibrary, SourceProgress, SourceSubtitle } from "../types";
import { askPermission, FOLDER_TEXT, permissionOf } from "./access";

type FolderRef = Extract<EntrySource, { kind: "folder" }>;

/** The folder needs the person's click to be read again (the browser forgot the permission). */
export class FolderPermissionError extends Error {
  constructor() { super(FOLDER_TEXT.allow); this.name = "FolderPermissionError"; }
}

export interface FolderLimits {
  maxDepth: number; maxFiles: number; maxVisited: number;
  /** How long the walk may take, from its start (native's `scanBudget`, 60 s): past it, what was found is kept. */
  budgetMs: number;
  /** The clock, for tests. */
  now: () => number;
}
export const FOLDER_SCAN_BUDGET_MS = 60_000;
export interface FolderVideo { path: string; file: () => Promise<File>; size?: number; modified?: number; subtitles: string[] }

/** Native's `LibraryIndex.isSample`: "sample" in the name, under 300 MB. */
const isSample = (name: string, size: number) => name.toLowerCase().includes("sample") && size < 300_000_000;

/** Every video below `root`, breadth first, as native's `FolderSource.walk`: the top is depth 0 and folders down to
 * `maxDepth` are read; at most `maxFiles` videos and `maxVisited` entries (every file and folder seen); hidden
 * entries, `@eaDir`, `#recycle`, put.io's skipped folders (Sample, Subs…) and samples are left out. A folder below the
 * top that can't be read is passed over, and the read is then incomplete; the top failing throws. Each video carries
 * the subtitle files next to it. Paths are relative to the top, joined with "/". */
export async function walkFolder(
  root: FileSystemDirectoryHandle,
  limits: Partial<FolderLimits> = {},
  signal?: AbortSignal,
): Promise<{ videos: FolderVideo[]; complete: boolean }> {
  const max = { maxDepth: FOLDER_RULES.maxDepth, maxFiles: FOLDER_RULES.maxFiles, maxVisited: FOLDER_RULES.maxVisited, budgetMs: FOLDER_SCAN_BUDGET_MS, now: Date.now, ...limits };
  const deadline = max.now() + max.budgetMs;
  const late = () => max.now() >= deadline;
  const videos: FolderVideo[] = [];
  const queue: { handle: FileSystemDirectoryHandle; prefix: string; depth: number }[] = [{ handle: root, prefix: "", depth: 0 }];
  let visited = 0;
  let stopped = false;
  let passedOver = false;
  for (let next = 0; next < queue.length && !stopped; next++) {
    if (next > 0 && late()) { stopped = true; break; }
    const { handle, prefix, depth } = queue[next]!;
    const found: { name: string; handle: FileSystemFileHandle }[] = [];
    const names: string[] = [];
    try {
      for await (const [name, child] of handle.entries()) {
        signal?.throwIfAborted();
        if (visited >= max.maxVisited || late()) { stopped = true; break; }
        visited += 1;
        if (child.kind === "directory") {
          if (depth < max.maxDepth && !skipsFolder(name)) queue.push({ handle: child as FileSystemDirectoryHandle, prefix: `${prefix}${name}/`, depth: depth + 1 });
        } else if (!skipsFile(name)) {
          names.push(name);
          if (isVideoName(name)) found.push({ name, handle: child as FileSystemFileHandle });
        }
      }
    } catch (error) {
      if (signal?.aborted) throw error;
      if (depth === 0) throw new Error(FOLDER_TEXT.unreachable);
      passedOver = true;
    }
    // A listing cut short by a limit still finishes the videos it saw.
    const subtitleNames = names.filter(isSubtitleName);
    for (const { name, handle: fileHandle } of found) {
      if (videos.length >= max.maxFiles || late()) { stopped = true; break; }
      signal?.throwIfAborted();
      let file: File;
      try { file = await fileHandle.getFile(); } catch { passedOver = true; continue; }
      if (isSample(name, file.size)) continue;
      videos.push({
        path: `${prefix}${name}`,
        file: () => fileHandle.getFile(),
        size: file.size,
        modified: file.lastModified,
        subtitles: subtitleNames.filter((s) => sidecarTags(s, name) !== undefined).map((s) => `${prefix}${s}`),
      });
    }
    if (videos.length >= max.maxFiles) stopped = true;
  }
  return { videos, complete: !stopped && !passedOver };
}

/** Like put.io's dates: UTC, "2026-10-14T10:00:00". */
const dateString = (ms: number) => new Date(ms).toISOString().slice(0, 19);

export class FolderSource implements MediaSource {
  readonly kind = "folder" as const;
  readonly canTranscode = false;
  readonly canHaveMarkers = false;
  private readonly record: FolderRecord;
  private readonly handle: FileSystemDirectoryHandle;

  constructor(p: { record: FolderRecord; handle: FileSystemDirectoryHandle }) {
    this.record = p.record;
    this.handle = p.handle;
  }
  get key(): string { return `dir:${this.record.id}`; }
  get displayName(): string { return this.record.name; }

  // Library

  async libraryRead(signal: AbortSignal): Promise<SourceLibrary> {
    if ((await permissionOf(this.handle)) !== "granted") throw new FolderPermissionError();
    const walk = await walkFolder(this.handle, {}, signal);
    const sourceID = this.record.id;
    const ids = await sourceEntryIDs(walk.videos.map((v) => folderItemKey(sourceID, v.path)));
    const items: SourceItem[] = [];
    const kept = new Set<number>();
    walk.videos.forEach((video, n) => {
      const { id, fileKey } = ids[n]!;
      if (kept.has(id)) return;
      kept.add(id);
      const parts = video.path.split("/");
      const name = parts.at(-1)!.normalize("NFC");
      const source: FolderRef = { kind: "folder", sourceID, relativePath: video.path, ...(video.subtitles.length ? { subtitles: video.subtitles } : {}), fileKey };
      const entry: LibraryEntry = { id, name, startFrom: 0, source };
      if (video.size !== undefined) entry.size = video.size;
      if (video.modified !== undefined) entry.createdAt = dateString(video.modified);
      // As put.io's files: the folder it's in and the one above, so "Show/Season 01/E01.mkv" reads as the show's.
      const folder = parts.at(-2);
      const grandparent = parts.at(-3);
      if (folder !== undefined) entry.folderName = folder.normalize("NFC");
      if (grandparent !== undefined) entry.grandparentName = grandparent.normalize("NFC");
      items.push({ entry });
    });
    return { items, complete: walk.complete };
  }

  // Playback

  private ref(entry: LibraryEntry): FolderRef {
    const source = entry.source;
    if (source?.kind !== "folder" || source.sourceID !== this.record.id) throw new Error("This video isn't in this folder.");
    return source;
  }

  private async fileAt(relativePath: string): Promise<File> {
    const parts = relativePath.split("/").filter(Boolean);
    let dir = this.handle;
    for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
    return (await dir.getFileHandle(parts.at(-1)!)).getFile();
  }

  /** The file itself, as a blob address the player can open; `release` frees it. Without permission (the browser
   * forgot it after a reload, or refuses the read) it throws FolderPermissionError: the player offers "Allow access". */
  async stream(entry: LibraryEntry): Promise<PlayStream> {
    const path = this.ref(entry).relativePath;
    if ((await permissionOf(this.handle)) !== "granted") throw new FolderPermissionError();
    let file: File;
    try {
      file = await this.fileAt(path);
    } catch (error) {
      if (error instanceof DOMException && (error.name === "NotAllowedError" || error.name === "SecurityError")) throw new FolderPermissionError();
      throw error;
    }
    const url = URL.createObjectURL(file);
    return { type: "file", url, release: () => URL.revokeObjectURL(url) };
  }

  /** Asks the browser to let this folder be read again. Call it straight from a click (a user gesture). */
  askAccess(): Promise<boolean> {
    return askPermission(this.handle);
  }

  /** A folder keeps no watch state: nothing to merge. */
  async position(entry: LibraryEntry, _signal: AbortSignal): Promise<SourceProgress | undefined> {
    this.ref(entry);
    return undefined;
  }

  async report(_event: PlaybackReport, _entry: LibraryEntry): Promise<void> {}

  /** The subtitle files found next to the video when the folder was read; the id is the file's relative path. */
  async subtitles(entry: LibraryEntry): Promise<SourceSubtitle[]> {
    const ref = this.ref(entry);
    const video = ref.relativePath.slice(ref.relativePath.lastIndexOf("/") + 1);
    return (ref.subtitles ?? []).flatMap((path): SourceSubtitle[] => {
      const name = path.slice(path.lastIndexOf("/") + 1);
      const tags = sidecarTags(name, video);
      if (!tags) return [];
      return [{ id: path, ...(tags.language ? { language: tags.language } : {}), title: name, forced: tags.forced, sdh: tags.sdh, embedded: false }];
    });
  }

  /** A sidecar's text, capped at 5 MiB, decoded as native's SubtitleText.decode. Only the entry's own sidecars. */
  async subtitleText(entry: LibraryEntry, id: string): Promise<string> {
    const ref = this.ref(entry);
    if (!(ref.subtitles ?? []).includes(id)) throw new Error("No such subtitle.");
    const file = await this.fileAt(id);
    return decodeSubtitleBytes(new Uint8Array(await file.slice(0, FOLDER_RULES.maxSubtitleBytes).arrayBuffer()));
  }

  /** The file for chapters: a fetch that answers `Range` reads from the local File. */
  async rangeRead(entry: LibraryEntry): Promise<ChapterAccess | undefined> {
    const { relativePath } = this.ref(entry);
    let file: Promise<File> | undefined;
    const fetchRange = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      const pending = (file ??= this.fileAt(relativePath));
      // A failed read isn't kept: the next one tries again.
      pending.catch(() => { if (file === pending) file = undefined; });
      const local = await pending;
      const match = /^bytes=(\d*)-(\d*)$/.exec(headers.get("Range")?.trim() ?? "");
      if (!match || (match[1] === "" && match[2] === "")) return new Response(local, { status: 200 });
      const last = local.size - 1;
      const start = match[1] === "" ? Math.max(local.size - Number(match[2]), 0) : Number(match[1]);
      const end = match[1] === "" || match[2] === "" ? last : Math.min(Number(match[2]), last);
      if (start > end) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${local.size}` } });
      return new Response(local.slice(start, end + 1), { status: 206, headers: { "Content-Range": `bytes ${start}-${end}/${local.size}` } });
    };
    return { originalURL: async () => `folder://local/${encodeURI(relativePath)}`, fetch: fetchRange as typeof fetch };
  }

  async introRange(_itemID: string): Promise<{ start: number; end: number } | undefined> { return undefined; }
  async creditsStart(_itemID: string): Promise<number | undefined> { return undefined; }
}
