/** How recipes reach the network. In the browser every request goes through the app's own proxy,
 * `/proxy/source/<recipeID>?url=<address>`, which reaches only the hosts of that recipe in the caller's own
 * search-sources.json and adds the recipe's request headers there; the browser sends only the method, the address,
 * the body and its content type. */
import { SourceError, type SourceID } from "../types";
import { readCapped, sourceProxyURL } from "./proxyWire";

export { MAX_ANSWER_BYTES, readCapped, SOURCE_PROXY_PREFIX, sourceProxyURL } from "./proxyWire";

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
