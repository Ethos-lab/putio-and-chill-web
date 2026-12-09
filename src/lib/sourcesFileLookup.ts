/** Finds and downloads the user's search-sources.json in put.io (port of the native SourcesFileLoader's lookup).
 * Shared by the browser and the source proxy (a Cloudflare Pages Function), so it uses fetch and nothing else: no
 * DOM, no app code. The token is never put in an error message. */
import { readCapped } from "../api/sources/recipes/proxyWire";
import { SOURCES_FILE_NAME } from "../api/sources/recipes/sourcesFile";

const API = "https://api.put.io/v2";
/** A bigger file isn't read (as native). */
export const MAX_SOURCES_FILE_BYTES = 1_000_000;

export interface FoundSourcesFile {
  fileID: number;
  /** put.io's `updated_at` for the file. */
  updatedAt: string;
  text: string;
}

/** A failed lookup: put.io's status (401: the token was refused), 0 when put.io couldn't be reached, 413 when the
 * file is over 1 MB. */
export class SourcesLookupError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "SourcesLookupError";
  }
}

/** What the file's changes are told apart by: its id and when it last changed. Sent as `x-sources-version`. */
export const sourcesVersion = (f: Pick<FoundSourcesFile, "fileID" | "updatedAt">) => `${f.fileID}:${f.updatedAt}`;

interface ListedFile {
  id: number;
  name: string;
  file_type?: string;
  size?: number;
  updated_at?: string;
  created_at?: string;
}

/** Lists put.io's top folder, finds search-sources.json (exact name, case-insensitive, not a folder) and downloads
 * it. undefined when there is no such file. */
export async function lookupSourcesFile(token: string, fetchImpl: typeof fetch = fetch): Promise<FoundSourcesFile | undefined> {
  const auth = { Authorization: `Bearer ${token}`, Accept: "application/json" };
  const list = await getJSON<{ files?: ListedFile[] }>(fetchImpl, `${API}/files/list?parent_id=0&per_page=1000`, auth, "put.io couldn't list your files.");
  const wanted = SOURCES_FILE_NAME.toLowerCase();
  const entry = (list.files ?? []).find((f) => f.file_type !== "FOLDER" && f.name.toLowerCase() === wanted);
  if (!entry) return undefined;
  if (entry.size !== undefined && entry.size > MAX_SOURCES_FILE_BYTES) throw new SourcesLookupError(413, `${SOURCES_FILE_NAME} is over 1 MB, so it wasn't read.`);

  const { url } = await getJSON<{ url: string }>(fetchImpl, `${API}/files/${entry.id}/url`, auth, `put.io couldn't give a download link for ${SOURCES_FILE_NAME}.`);
  // The download link carries its own access, so the token stays with put.io's API.
  const response = await send(fetchImpl, url, { Accept: "application/json, text/plain, */*" });
  if (!response.ok) throw new SourcesLookupError(response.status, `Couldn't download ${SOURCES_FILE_NAME} from put.io. ${TRY_AGAIN}`);
  const { text, truncated } = await readCapped(response, MAX_SOURCES_FILE_BYTES);
  if (truncated) throw new SourcesLookupError(413, `${SOURCES_FILE_NAME} is over 1 MB, so it wasn't read.`);
  return { fileID: entry.id, updatedAt: entry.updated_at ?? entry.created_at ?? "", text };
}

async function send(fetchImpl: typeof fetch, url: string, headers: Record<string, string>): Promise<Response> {
  try {
    // No `cache` option: Workers have refused it. A browser caller that needs no-store passes its own fetch.
    return await fetchImpl(url, { headers });
  } catch {
    throw new SourcesLookupError(0, "put.io couldn't be reached.");
  }
}

/** Messages carry no status number: they go on screen (Settings → Search Sources). */
const TRY_AGAIN = "Try Reload in a minute.";

async function getJSON<T>(fetchImpl: typeof fetch, url: string, headers: Record<string, string>, failed: string): Promise<T> {
  const response = await send(fetchImpl, url, headers);
  if (!response.ok) throw new SourcesLookupError(response.status, response.status === 401 ? "put.io refused the sign-in." : `${failed} ${TRY_AGAIN}`);
  try {
    return (await response.json()) as T;
  } catch {
    throw new SourcesLookupError(502, "put.io sent an answer that couldn't be read.");
  }
}
