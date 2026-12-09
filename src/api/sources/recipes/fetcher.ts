/** How recipes reach the network. In the browser every request goes through the app's own proxy,
 * `/proxy/source/<recipeID>?url=<address>`, which reaches only the hosts of that recipe in the caller's own
 * search-sources.json and adds the recipe's request headers there; the browser sends only the method, the address,
 * the body and its content type. */
import { SourceError, type SourceID } from "../types";

/** Answers bigger than this are cut. */
export const MAX_ANSWER_BYTES = 5_000_000;

export interface RecipeRequest {
  method: "GET" | "HEAD" | "POST";
  url: string;
  body?: string;
  contentType?: string;
  signal?: AbortSignal;
}

export interface RecipeResponse {
  status: number;
  text: string;
  /** The answer was longer than MAX_ANSWER_BYTES and only its start is in `text`. */
  truncated: boolean;
}

/** How a recipe reaches the network. The app's fetcher goes through /proxy/source/<recipeID>; tests pass a fake. */
export type RecipeFetcher = (recipeID: string, request: RecipeRequest) => Promise<RecipeResponse>;

/** Sends a request through the fetcher: a failure to reach the source or an answer outside the 200s is a
 * SourceError; a cancelled search stays cancelled. */
export async function sendRecipeRequest(recipeID: string, fetcher: RecipeFetcher, request: RecipeRequest): Promise<RecipeResponse> {
  // SourceID is a fixed list until the app reads every source from the file.
  const source = recipeID as SourceID;
  let response: RecipeResponse;
  try {
    response = await fetcher(recipeID, request);
  } catch (error) {
    if (request.signal?.aborted || (error instanceof DOMException && (error.name === "AbortError" || error.name === "TimeoutError"))) throw error;
    throw new SourceError(source, "couldn't be reached");
  }
  if (response.status < 200 || response.status > 299) throw new SourceError(source, `answered ${response.status}`);
  return response;
}

/** For an answer cut at 5 MB in which nothing could be read. */
export const truncatedError = (recipeID: string) => new SourceError(recipeID as SourceID, "sent an answer cut at 5 MB", { truncated: true });

export const SOURCE_PROXY_PREFIX = "/proxy/source/";

/** The proxy address for one of a recipe's addresses. */
export const sourceProxyURL = (recipeID: string, url: string) => `${SOURCE_PROXY_PREFIX}${encodeURIComponent(recipeID)}?url=${encodeURIComponent(url)}`;

/** The browser fetcher: POST/GET to `/proxy/source/<id>?url=<encoded>` with x-putio-token and x-sources-version. */
export function proxyFetcher(token: () => string | undefined, sourcesVersion: () => string | undefined): RecipeFetcher {
  return async (recipeID, request) => {
    const headers: Record<string, string> = {};
    if (request.contentType) headers["content-type"] = request.contentType;
    const putioToken = token();
    if (putioToken) headers["x-putio-token"] = putioToken;
    const version = sourcesVersion();
    if (version) headers["x-sources-version"] = version;
    const response = await fetch(sourceProxyURL(recipeID, request.url), { method: request.method, headers, body: request.body, signal: request.signal });
    const { text, truncated } = await readCapped(response);
    return { status: response.status, text, truncated: truncated || response.headers.get("x-answer-truncated") === "1" };
  };
}

/** Reads a body up to MAX_ANSWER_BYTES and says whether it was cut. */
export async function readCapped(response: Response, max = MAX_ANSWER_BYTES): Promise<{ text: string; truncated: boolean }> {
  if (!response.body) return { text: "", truncated: false };
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (size + value.byteLength > max) {
      chunks.push(value.subarray(0, max - size));
      size = max;
      truncated = true;
      await reader.cancel().catch(() => undefined);
      break;
    }
    chunks.push(value);
    size += value.byteLength;
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  // A cut can split a character; the decoder leaves a replacement character there.
  return { text: new TextDecoder().decode(bytes), truncated };
}
