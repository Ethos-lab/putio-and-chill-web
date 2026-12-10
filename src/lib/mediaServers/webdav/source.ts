/** One WebDAV server as a library source, a port of native's WebDAVSource. Files carry no metadata: they're matched by
 * file and folder name. The server keeps no watch state (positions stay in the library) and has no transcode. */
import type { LibraryEntry } from "../../library";
import { FOLDER_RULES, isVideoName, skipsFile, skipsFolder } from "../folderRules";
import { decodeSubtitleBytes, isSubtitleName, sidecarTags } from "../sidecarSubtitles";
import { sourceEntryIDs, webdavItemKey } from "../sourceID";
import type { WebDAVServer } from "../store";
import type { ChapterAccess, EntrySource, MediaSource, PlaybackReport, PlayStream, SourceItem, SourceLibrary, SourceProgress, SourceSubtitle } from "../types";
import { WebDAVClient, type DAVEntry } from "./client";

type WebDAVRef = Extract<EntrySource, { kind: "webdav" }>;

export interface WebDAVLimits {
  /** Folders below the top that are read (the top is 0). */
  maxDepth: number;
  /** Videos kept; the walk stops there. */
  maxFiles: number;
  /** Folders listed in all (the top among them); the walk stops there. */
  maxFolders: number;
  /** How long the whole walk may take; it stops there. */
  budgetMs: number;
  /** Folders listed at once. */
  parallel: number;
  /** How long the top folder may take: a server that's off or unreachable fails within it. */
  topTimeoutMs: number;
  /** How long a folder below the top may take before it's passed over. */
  folderTimeoutMs: number;
}

export const WEBDAV_LIMITS: Readonly<WebDAVLimits> = {
  maxDepth: FOLDER_RULES.maxDepth, maxFiles: FOLDER_RULES.maxFiles, maxFolders: FOLDER_RULES.maxFolders, budgetMs: 120_000, parallel: 4,
  topTimeoutMs: 15_000, folderTimeoutMs: 15_000,
};

/** Spec 2.14's WebDAV words. */
export const WEBDAV_TEXT = {
  cors: "Couldn't read this server from the browser. It may be off, on another network, or not allow this site (CORS).",
  wrongPassword: "Wrong username or password.",
  badAddress: "Enter the server's address, like 192.168.1.20:5005 or https://dav.example.com.",
};

export interface WebDAVVideo { entry: DAVEntry; subtitles: string[] }

/** Native's `LibraryIndex.isSample`: "sample" in the name, under 300 MB (or of unknown size). */
const isSample = (e: DAVEntry) => e.name.toLowerCase().includes("sample") && (e.size ?? 0) < 300_000_000;
const isVideo = (e: DAVEntry) => !skipsFile(e.name) && isVideoName(e.name) && !isSample(e);

/** Lists a batch of folders at once, in order; a folder that fails comes back undefined (only the caller's abort goes
 * through). null when `budgetMs` passes first: the listings still out are cancelled. */
async function listBatch(
  client: Pick<WebDAVClient, "list">, batch: { path: string }[], timeoutMs: number, budgetMs: number, signal?: AbortSignal,
): Promise<(DAVEntry[] | undefined)[] | null> {
  const abort = new AbortController();
  const onAbort = () => abort.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const budget = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), budgetMs); });
  const all = Promise.all(batch.map((folder) => client.list(folder.path, timeoutMs, abort.signal).catch((error: unknown) => {
    if (signal?.aborted) throw error;
    return undefined;
  })));
  try {
    return await Promise.race([all, budget]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
    abort.abort();
  }
}

/** Every video on the server, breadth first from the top, as native's `WebDAVSource.walk`: down to `maxDepth` folders
 * deep, up to `maxFiles` videos, leaving out hidden files and folders, `@eaDir`, `#recycle`, put.io's skipped folders
 * (Sample, Subs…) and samples. A folder is read once, by its exact path. The top folder must answer within
 * `topTimeoutMs` (its failure is thrown); below it, a folder that fails for any reason is passed over, and the read is
 * then incomplete. The walk also stops, keeping what it found, after `maxFolders` listings or `budgetMs`. Each video
 * carries the subtitle files next to it, from the same listing. */
export async function walkWebDAV(
  client: Pick<WebDAVClient, "list">,
  deps: { now?: () => number; limits?: Partial<WebDAVLimits>; signal?: AbortSignal } = {},
): Promise<{ videos: WebDAVVideo[]; complete: boolean }> {
  const limits = { ...WEBDAV_LIMITS, ...deps.limits };
  const parallel = Math.max(limits.parallel, 1);
  const maxFolders = Math.max(limits.maxFolders, 1);
  const now = deps.now ?? Date.now;
  const signal = deps.signal;
  signal?.throwIfAborted();
  const deadline = now() + limits.budgetMs;
  const top = await client.list("/", limits.topTimeoutMs, signal);
  const videos: WebDAVVideo[] = [];
  const seen = new Set<string>();
  const visited = new Set(["/"]);
  const queue: { path: string; depth: number }[] = [];
  let listings: { depth: number; entries: DAVEntry[] }[] = [{ depth: 0, entries: top }];
  let listed = 1;
  let stopped = false;
  let passedOver = 0;
  for (;;) {
    for (const { depth, entries } of listings) {
      const subtitleFiles = entries.filter((e) => !e.isFolder && isSubtitleName(e.name));
      for (const e of entries) {
        if (e.isFolder) {
          if (depth < limits.maxDepth && !skipsFolder(e.name) && !visited.has(e.path)) {
            visited.add(e.path);
            queue.push({ path: e.path, depth: depth + 1 });
          }
        } else if (videos.length < limits.maxFiles && isVideo(e) && !seen.has(e.path)) {
          seen.add(e.path);
          videos.push({ entry: e, subtitles: subtitleFiles.filter((s) => sidecarTags(s.name, e.name) !== undefined).map((s) => s.path) });
        }
      }
    }
    if (videos.length >= limits.maxFiles) { stopped = true; break; }
    if (queue.length === 0) break;
    if (listed >= maxFolders) { stopped = true; break; }
    const remaining = deadline - now();
    if (remaining <= 0) { stopped = true; break; }
    const batch = queue.splice(0, Math.min(parallel, maxFolders - listed));
    listed += batch.length;
    const next = await listBatch(client, batch, limits.folderTimeoutMs, remaining, signal);
    signal?.throwIfAborted();
    if (!next) { stopped = true; break; }
    listings = [];
    next.forEach((entries, i) => {
      if (entries) listings.push({ depth: batch[i]!.depth, entries });
      else passedOver += 1;
    });
  }
  return { videos, complete: !stopped && passedOver === 0 };
}

/** Like put.io's dates: UTC, "2026-10-14T10:00:00". */
const dateString = (ms: number) => new Date(ms).toISOString().slice(0, 19);

export class WebDAVSource implements MediaSource {
  readonly kind = "webdav" as const;
  readonly canTranscode = false;
  readonly canHaveMarkers = false;
  private readonly server: WebDAVServer;
  private readonly client: WebDAVClient;

  constructor(p: { server: WebDAVServer; password?: string; fetch: typeof fetch; localNetwork: boolean }) {
    this.server = p.server;
    this.client = new WebDAVClient({ address: p.server.address, username: p.server.username, password: p.password, fetch: p.fetch, localNetwork: p.localNetwork });
  }
  get key(): string { return `dav:${this.server.id}`; }
  get displayName(): string { return this.server.name; }

  // Library

  async libraryRead(signal: AbortSignal): Promise<SourceLibrary> {
    const walk = await walkWebDAV(this.client, { signal });
    const sourceID = this.server.id;
    const ids = await sourceEntryIDs(walk.videos.map((v) => webdavItemKey(sourceID, v.entry.path)));
    const items: SourceItem[] = [];
    const kept = new Set<number>();
    walk.videos.forEach(({ entry: file, subtitles }, n) => {
      const { id, fileKey } = ids[n]!;
      if (kept.has(id)) return;
      kept.add(id);
      const folders = file.path.split("/").filter(Boolean).slice(0, -1);
      const source: WebDAVRef = { kind: "webdav", sourceID, path: file.path, ...(subtitles.length ? { subtitles } : {}), fileKey };
      const entry: LibraryEntry = { id, name: file.name, startFrom: 0, source };
      if (file.size !== undefined) entry.size = file.size;
      if (file.modified !== undefined) entry.createdAt = dateString(file.modified);
      // As put.io's files: the folder it's in and the one above, so "Show/Season 01/E01.mkv" reads as the show's.
      const folder = folders.at(-1);
      const grandparent = folders.at(-2);
      if (folder !== undefined) entry.folderName = folder;
      if (grandparent !== undefined) entry.grandparentName = grandparent;
      items.push({ entry });
    });
    return { items, complete: walk.complete };
  }

  // Playback

  private ref(entry: LibraryEntry): WebDAVRef {
    const source = entry.source;
    if (source?.kind !== "webdav" || source.sourceID !== this.server.id) throw new Error("This video isn't on this WebDAV server.");
    return source;
  }

  /** The file itself (there's no transcode). A signed-in server's header goes to the media-auth worker, for requests
   * under the server's address. */
  async stream(entry: LibraryEntry): Promise<PlayStream> {
    const url = this.client.fileURL(this.ref(entry).path);
    const value = this.client.authorization();
    return value ? { type: "file", url, auth: { prefix: this.client.prefix, name: "Authorization", value, local: this.client.localNetwork } } : { type: "file", url };
  }

  /** The server keeps no watch state: nothing to merge. */
  async position(entry: LibraryEntry, _signal: AbortSignal): Promise<SourceProgress | undefined> {
    this.ref(entry);
    return undefined;
  }

  /** Nothing to tell a file server. */
  async report(_event: PlaybackReport, _entry: LibraryEntry): Promise<void> {}

  /** The subtitle files found next to the video when the server was read; the id is the file's path. */
  async subtitles(entry: LibraryEntry): Promise<SourceSubtitle[]> {
    const ref = this.ref(entry);
    const video = ref.path.slice(ref.path.lastIndexOf("/") + 1);
    return (ref.subtitles ?? []).flatMap((path): SourceSubtitle[] => {
      const name = path.slice(path.lastIndexOf("/") + 1);
      const tags = sidecarTags(name, video);
      if (!tags) return [];
      return [{ id: path, ...(tags.language ? { language: tags.language } : {}), title: name, forced: tags.forced, sdh: tags.sdh, embedded: false }];
    });
  }

  /** A sidecar's text, read signed in and capped at 5 MiB, decoded as native's SubtitleText.decode (UTF-8, else
   * windows-1256, -1251 or -1252). Only the entry's own sidecars are read. */
  async subtitleText(entry: LibraryEntry, id: string): Promise<string> {
    const ref = this.ref(entry);
    if (!(ref.subtitles ?? []).includes(id)) throw new Error("No such subtitle.");
    return decodeSubtitleBytes(await this.client.readBytes(id, FOLDER_RULES.maxSubtitleBytes));
  }

  /** The file for chapters, read with Basic. */
  async rangeRead(entry: LibraryEntry): Promise<ChapterAccess | undefined> {
    return this.client.chapterAccess(this.ref(entry).path);
  }

  // No markers on a file server.

  async introRange(_itemID: string): Promise<{ start: number; end: number } | undefined> { return undefined; }
  async creditsStart(_itemID: string): Promise<number | undefined> { return undefined; }
}
