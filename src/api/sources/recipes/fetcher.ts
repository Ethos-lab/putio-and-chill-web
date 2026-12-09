/** How recipes reach the network. In the browser every request goes through the app's own proxy,
 * `/proxy/source/<recipeID>?url=<address>`, which reaches only the hosts of that recipe in the caller's own
 * search-sources.json and adds the recipe's request headers there; the browser sends only the method, the address,
 * the body and its content type. */
import { SourceError } from "../types";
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
  /** The app's proxy answered itself (`x-proxy-error: 1`), not the source; `text` is its sentence. */
  proxyError?: boolean;
}

/** How a recipe reaches the network. The app's fetcher goes through /proxy/source/<recipeID>; tests pass a fake. */
export type RecipeFetcher = (recipeID: string, request: RecipeRequest) => Promise<RecipeResponse>;

/** A source's error answer in plain words, never its number. */
function upstreamWords(status: number): string {
  if ([401, 403, 407, 429, 451].includes(status)) return "refused the search";
  if (status >= 300 && status < 400) return "sent the search somewhere else";
  return "didn't answer";
}

/** The proxy's own sentence when it can go on screen as it is: short, not a page, no status number. */
function readableSentence(text: string): string | undefined {
  const sentence = text.trim();
  return sentence && sentence.length <= 200 && !sentence.includes("<") && !/\b\d{3}\b/.test(sentence) ? sentence : undefined;
}

/** Sends a request through the fetcher: a failure to reach the source or an answer outside the 200s is a
 * SourceError in plain words (the proxy's own sentence when it answered itself); a cancelled search stays
 * cancelled. */
export async function sendRecipeRequest(recipeID: string, fetcher: RecipeFetcher, request: RecipeRequest): Promise<RecipeResponse> {
  const source = recipeID;
  let response: RecipeResponse;
  try {
    response = await fetcher(recipeID, request);
  } catch (error) {
    if (request.signal?.aborted || (error instanceof DOMException && (error.name === "AbortError" || error.name === "TimeoutError"))) throw error;
    throw new SourceError(source, "couldn't be reached");
  }
  if (response.status < 200 || response.status > 299) {
    const said = response.proxyError ? readableSentence(response.text) : undefined;
    throw said ? new SourceError(source, said, { sentence: true }) : new SourceError(source, upstreamWords(response.status));
  }
  return response;
}

/** For an answer cut at 5 MB in which nothing could be read. */
export const truncatedError = (recipeID: string) => new SourceError(recipeID, "sent an answer cut at 5 MB", { truncated: true });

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
    return { status: response.status, text, truncated: truncated || response.headers.get("x-answer-truncated") === "1", proxyError: response.headers.get("x-proxy-error") === "1" };
  };
}
