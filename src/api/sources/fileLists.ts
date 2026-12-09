/** Reads what's inside the releases worth checking, to catch a fake whose name looks right: a file list that holds a
 * program, or whose biggest file isn't a video (port of the iPhone app's FileListInspector). Lists come with the
 * release (a detail page) or are fetched from its `fileListURL` and read the way the release's recipe says (its
 * `fileList` paths), a few at a time with a short timeout, and remembered for the session. A list that can't be read
 * counts as fine: only a list that shows a fake rejects. */
import { filesRejection, type ReleaseRejection, type TorrentFile } from "../../lib/releaseSafety";
import { sendRecipeRequest, SOURCE_PROXY_PREFIX, type RecipeFetcher } from "./recipes/fetcher";
import { pickItems, pickNumber, pickString } from "./recipes/jsonPicker";
import type { SourceRecipe, SourcesFile } from "./recipes/sourcesFile";
import { anySignal, releaseKey, type Release } from "./types";

const PARALLEL = 4;
const TIMEOUT_MS = 5_000;
const cache = new Map<string, TorrentFile[]>();

type FileListRecipe = NonNullable<SourceRecipe["fileList"]>;

/** How file lists are fetched and read: the network (through the source proxy) and each source's recipe. */
export interface FileListReader {
  fetcher: RecipeFetcher;
  /** The `fileList` part of a source's recipe, by the source's id. */
  recipe: (sourceID: string) => FileListRecipe | undefined;
}

/** A reader for the recipes in `file` (none: only lists that came with a release are read). */
export function fileListReader(file: SourcesFile | undefined, fetcher: RecipeFetcher): FileListReader {
  return { fetcher, recipe: (id) => file?.sources.find((s) => s.id === id)?.fileList };
}

/** An answer read with a recipe's paths: the rows at `files` (none: the answer is the list), each with a `name` and
 * a `size`. A row without a name is skipped; no rows at all reads as unknown. */
export function parseRecipeFiles(text: string, list: Pick<FileListRecipe, "files" | "name" | "size">): TorrentFile[] | undefined {
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    return undefined;
  }
  const files = pickItems(root, list.files).flatMap((row): TorrentFile[] => {
    const name = pickString(row, list.name);
    return name ? [{ name, sizeBytes: pickNumber(row, list.size) }] : [];
  });
  return files.length ? files : undefined;
}

/** The recipe's id and its address inside a `/proxy/source/<id>?url=…` address. The id comes from the address
 * rather than the release's `sourceID`, so a release merged from several sources reads its list with the recipe that
 * gave it. */
function proxyTarget(fileListURL: string): { sourceID: string; address: string } | undefined {
  try {
    const url = new URL(fileListURL, "https://app.invalid");
    if (!url.pathname.startsWith(SOURCE_PROXY_PREFIX)) return undefined;
    const sourceID = decodeURIComponent(url.pathname.slice(SOURCE_PROXY_PREFIX.length));
    const address = url.searchParams.get("url");
    return sourceID && address ? { sourceID, address } : undefined;
  } catch {
    return undefined;
  }
}

/** The release's files, or undefined when unknown. */
export async function releaseFiles(release: Release, reader?: FileListReader, signal?: AbortSignal): Promise<TorrentFile[] | undefined> {
  if (release.files) return release.files;
  const url = release.fileListURL;
  if (!url) return undefined;
  const cached = cache.get(url);
  if (cached) return cached;
  const target = proxyTarget(url);
  const list = target && reader?.recipe(target.sourceID);
  if (!reader || !target || !list) return undefined;
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  try {
    const request = { method: "GET" as const, url: target.address, signal: signal ? anySignal([signal, timeout]) : timeout };
    const response = await sendRecipeRequest(target.sourceID, reader.fetcher, request);
    const files = parseRecipeFiles(response.text, list);
    // A failed read isn't remembered, so the next search tries again.
    if (files) cache.set(url, files);
    return files;
  } catch {
    return undefined;
  }
}

/** Why the release's files look fake, or undefined (also when they can't be read). */
export async function fileRejection(release: Release, reader?: FileListReader, signal?: AbortSignal): Promise<ReleaseRejection | undefined> {
  const files = await releaseFiles(release, reader, signal);
  return files ? filesRejection(files) : undefined;
}

/** Checks `releases`, a few at a time; release key → why it's fake, for those that are. */
export async function fileRejections(releases: Release[], reader?: FileListReader, signal?: AbortSignal): Promise<Map<string, ReleaseRejection>> {
  const found = new Map<string, ReleaseRejection>();
  const queue = [...releases];
  const worker = async () => {
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      const rejection = await fileRejection(next, reader, signal);
      if (rejection) found.set(releaseKey(next), rejection);
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, releases.length) }, worker));
  return found;
}

/** Which releases to check after a search: every one whose list came with it (free), plus the ones a fetch is worth
 * for: the `limit` most seeded and the two most seeded of each quality. That covers what Smart Get picks and the first
 * screen of Versions under any quality filter. */
export function fileListCandidates(releases: Release[], limit = 10): Release[] {
  const inline = releases.filter((r) => r.files);
  const fetchable = releases.filter((r) => !r.files && r.fileListURL).sort((a, b) => (b.seeders ?? -1) - (a.seeders ?? -1));
  const picked = fetchable.slice(0, limit);
  for (const resolution of new Set(fetchable.map((r) => r.parsed.resolution))) {
    for (const r of fetchable.filter((x) => x.parsed.resolution === resolution).slice(0, 2)) if (!picked.includes(r)) picked.push(r);
  }
  return [...inline, ...picked];
}

/** Forgets every list read (tests). */
export const clearFileListCache = () => cache.clear();
