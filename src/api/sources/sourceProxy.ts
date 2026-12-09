/** The search-source proxy: `/proxy/source/<recipe id>?url=<https address>` fetches the address for the browser, but
 * only on that recipe's own hosts in the caller's own search-sources.json, so it is never an open proxy. Shared by
 * the Cloudflare Pages Function (functions/proxy/[[path]].ts) and the dev server (vite.config.ts); fetch, the file
 * lookup and the cache are passed in. Uses fetch, streams and Web Crypto only, so a Worker can run it.
 *
 * From the browser only the method, the address, a POST's body and its content type go on; the recipe adds its own
 * headers. Only the status, the body (cut at 5 MB) and the content type come back. The put.io token is never logged
 * and never kept, except inside the SHA-256 cache keys.
 *
 * Every answer the proxy makes itself (not a source's) carries `x-proxy-error: 1` and a plain sentence, and a problem
 * on the way to a source is a 502, never a 500. A cache hit doesn't ask put.io about the token again, so a revoked
 * token keeps working for up to an hour. */
import { sourcesVersion, type FoundSourcesFile } from "../../lib/sourcesFileLookup";
import { readCapped, SOURCE_PROXY_PREFIX } from "./recipes/proxyWire";
import { decodeSourcesFile, recipeHosts, type SourceRecipe, type SourcesFile } from "./recipes/sourcesFile";

export { SOURCE_PROXY_PREFIX };

const MAX_REDIRECTS = 3;

/** How long a file text is kept under its version. */
export const FILE_CACHE_SECONDS = 3_600;
/** How long an account's last good file is kept: it stands in while the file in put.io is broken, as the browser
 * keeps its own last good copy, so it outlives the hourly entries by far. */
export const LAST_GOOD_SECONDS = 30 * 86_400;
/** What the last good copy is keyed under, in place of a version (versions always have a ":"). */
export const LAST_GOOD_LABEL = "last-good";

export interface SourceProxyDeps {
  fetch: typeof fetch;
  /** The caller's search-sources.json, or undefined when they have none. Throws `{ status }` (401: token refused). */
  lookup: (token: string) => Promise<FoundSourcesFile | undefined>;
  /** File texts by `cacheKey(token, version or LAST_GOOD_LABEL)`, each kept for `ttlSeconds`. */
  cache: { get(key: string): Promise<string | undefined>; put(key: string, fileText: string, ttlSeconds: number): Promise<void> };
}

/** The recipe id in `/proxy/source/<id>`, or undefined for any other path. */
export function parseSourceProxyPath(pathname: string): string | undefined {
  if (!pathname.startsWith(SOURCE_PROXY_PREFIX)) return undefined;
  const segment = pathname.slice(SOURCE_PROXY_PREFIX.length);
  if (!segment || segment.includes("/")) return undefined;
  try {
    return decodeURIComponent(segment) || undefined;
  } catch {
    return undefined;
  }
}

/** Host (lowercase) and port ("" for 443) of a recipe address. A template may stand in the path, never the host
 * (sourcesFile.ts checks), so the authority is everything up to the first "/", "?", "#" or "{". */
function authorityOf(url: string): { host: string; port: string } {
  const authority = url.slice("https://".length).split(/[/?#{]/, 1)[0];
  const m = /^(.*?)(?::(\d*))?$/.exec(authority.slice(authority.lastIndexOf("@") + 1).toLowerCase())!;
  return { host: m[1], port: !m[2] || Number(m[2]) === 443 ? "" : String(Number(m[2])) };
}

/** `host:port` of each of the recipe's addresses. */
function recipeOrigins(recipe: SourceRecipe): Set<string> {
  const urls = [...recipe.requests.map((r) => r.url), recipe.detail?.url, recipe.fileList?.url, recipe.torznab?.url];
  return new Set(urls.flatMap((url) => (url ? [`${authorityOf(url).host}:${authorityOf(url).port}`] : [])));
}

/** The target as a URL when it may be fetched for this recipe: https, no user name or password, a host of the
 * recipe (`recipeHosts`) on a port one of its addresses uses. */
export function allowedTarget(recipe: SourceRecipe, target: string): URL | undefined {
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" || url.username || url.password) return undefined;
  const host = url.hostname.toLowerCase();
  if (!recipeHosts(recipe).has(host)) return undefined;
  if (!recipeOrigins(recipe).has(`${host}:${url.port}`)) return undefined;
  return url;
}

/** The headers to send upstream: those of the recipe's request on the target's host (else its first request), plus
 * the caller's content type in place of the recipe's. A Torznab recipe has none. */
export function upstreamHeaders(recipe: SourceRecipe, contentType: string | null, target?: URL): Record<string, string> {
  const host = target?.hostname.toLowerCase();
  const request = (host && recipe.requests.find((r) => authorityOf(r.url).host === host)) || recipe.requests[0];
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(request?.headers ?? {})) {
    const lower = key.toLowerCase();
    if (DROPPED_HEADERS.has(lower) || (contentType && lower === "content-type")) continue;
    headers[key] = value;
  }
  if (contentType) headers["content-type"] = contentType;
  return headers;
}

/** Set by fetch itself; a recipe can't choose them. */
const DROPPED_HEADERS = new Set(["host", "content-length", "connection", "transfer-encoding", "keep-alive", "upgrade", "te", "trailer"]);

/** Hex SHA-256 of `${token}|${version}` (or of `${token}|${LAST_GOOD_LABEL}`): the only form in which the token is
 * kept. */
export async function cacheKey(token: string, version: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${token}|${version}`));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Every answer: no caching, and never a page that runs on this site. */
const baseHeaders = () => new Headers({ "Cache-Control": "no-store", "Content-Security-Policy": "sandbox; default-src 'none'", "X-Content-Type-Options": "nosniff" });

/** An answer the proxy makes itself: a plain sentence the browser may show, marked `x-proxy-error: 1`. */
function plain(status: number, message: string, extra: Record<string, string> = {}): Response {
  const headers = baseHeaders();
  headers.set("Content-Type", "text/plain; charset=utf-8");
  headers.set("x-proxy-error", "1");
  for (const [k, v] of Object.entries(extra)) headers.set(k, v);
  return new Response(message, { status, headers });
}

const statusOf = (error: unknown) => (typeof error === "object" && error !== null && typeof (error as { status?: unknown }).status === "number" ? (error as { status: number }).status : undefined);

async function cacheGet(deps: SourceProxyDeps, token: string, label: string): Promise<string | undefined> {
  try {
    return await deps.cache.get(await cacheKey(token, label));
  } catch {
    // A cache that fails is skipped.
    return undefined;
  }
}

async function cachePut(deps: SourceProxyDeps, token: string, label: string, text: string, ttlSeconds: number): Promise<void> {
  try {
    await deps.cache.put(await cacheKey(token, label), text, ttlSeconds);
  } catch {
    // Not cached this time.
  }
}

/** The caller's file text: from the cache when the browser says which version it has and it's cached, else looked
 * up in put.io and cached under the version found, and under the version the browser asked for when that's an older
 * one (so an edited file costs one lookup, not three put.io calls a request, until the browser reads it again). */
async function sourcesFileText(token: string, version: string | null, deps: SourceProxyDeps): Promise<string | Response> {
  if (version) {
    const cached = await cacheGet(deps, token, version);
    if (cached !== undefined) return cached;
  }
  let found: FoundSourcesFile | undefined;
  try {
    found = await deps.lookup(token);
  } catch (error) {
    if (statusOf(error) === 401) return plain(401, "put.io refused the sign-in.");
    return plain(502, "The search sources file couldn't be read from put.io.");
  }
  if (!found) return plain(404, "No search sources file.");
  const foundVersion = sourcesVersion(found);
  await cachePut(deps, token, foundVersion, found.text, FILE_CACHE_SECONDS);
  if (version && version !== foundVersion) await cachePut(deps, token, version, found.text, FILE_CACHE_SECONDS);
  return found.text;
}

/** The file, else the account's last good copy when the file is broken. Each good read is kept as the last good copy
 * (by a SHA-256 of the token and LAST_GOOD_LABEL). */
async function sourcesFile(token: string, text: string, deps: SourceProxyDeps): Promise<SourcesFile | Response> {
  try {
    const file = decodeSourcesFile(text);
    await cachePut(deps, token, LAST_GOOD_LABEL, text, LAST_GOOD_SECONDS);
    return file;
  } catch {
    const lastGood = await cacheGet(deps, token, LAST_GOOD_LABEL);
    if (lastGood !== undefined) {
      try {
        return decodeSourcesFile(lastGood);
      } catch {
        // Not usable either.
      }
    }
    return plain(502, "The search sources file can't be read.");
  }
}

const isRedirect = (status: number) => status >= 300 && status < 400 && status !== 304;
const bodyless = (status: number) => status === 101 || status === 204 || status === 205 || status === 304;

/** The whole route. Anything unexpected is a 502 from the proxy, never a bare 500. */
export async function handleSourceProxy(request: Request, deps: SourceProxyDeps): Promise<Response> {
  try {
    return await proxySource(request, deps);
  } catch {
    return plain(502, "The source couldn't be reached.");
  }
}

async function proxySource(request: Request, deps: SourceProxyDeps): Promise<Response> {
  // Called unbound: a Worker's fetch refuses to run as a method of another object.
  const send = deps.fetch;
  const url = new URL(request.url);
  const recipeID = parseSourceProxyPath(url.pathname);
  if (recipeID === undefined) return plain(404, "Not found");
  const token = request.headers.get("x-putio-token");
  if (!token) return plain(401, "Sign in to put.io first.");

  const text = await sourcesFileText(token, request.headers.get("x-sources-version"), deps);
  if (text instanceof Response) return text;
  const file = await sourcesFile(token, text, deps);
  if (file instanceof Response) return file;
  const recipe: SourceRecipe | undefined = file.sources.find((s) => s.id === recipeID);
  if (!recipe) return plain(404, "No such source in your search sources file.");

  const rawTarget = url.searchParams.get("url");
  let target = rawTarget ? allowedTarget(recipe, rawTarget) : undefined;
  if (!target) return plain(403, "That address isn't one of this source's.");

  const allowed = ["GET", "HEAD", ...(recipe.requests.some((r) => r.method === "POST") ? ["POST"] : [])];
  let method = request.method.toUpperCase();
  if (!allowed.includes(method)) return plain(405, "Method not allowed", { Allow: allowed.join(", ") });

  let contentType = method === "POST" ? request.headers.get("content-type") : null;
  let body: ArrayBuffer | undefined = method === "POST" ? await request.arrayBuffer() : undefined;
  const followRedirects = recipe.requests.every((r) => r.redirects);

  let upstream: Response;
  for (let hop = 0; ; hop++) {
    try {
      upstream = await send(target.href, { method, headers: upstreamHeaders(recipe, contentType, target), body, redirect: "manual" });
    } catch {
      return plain(502, "The source couldn't be reached.");
    }
    if (!isRedirect(upstream.status)) break;
    const location = upstream.headers.get("location");
    // As native: with `redirects: false` the redirect is the answer (without where it points).
    if (!followRedirects || !location) {
      await upstream.body?.cancel().catch(() => undefined);
      return new Response(null, { status: upstream.status, headers: baseHeaders() });
    }
    await upstream.body?.cancel().catch(() => undefined);
    if (hop === MAX_REDIRECTS) return plain(502, "The source redirected too many times.");
    let next: URL | undefined;
    try {
      next = allowedTarget(recipe, new URL(location, target).href);
    } catch {
      next = undefined;
    }
    if (!next) return plain(403, "The source redirected to an address that isn't one of its own.");
    target = next;
    if (upstream.status === 303 || ((upstream.status === 301 || upstream.status === 302) && method === "POST")) {
      if (method !== "HEAD") method = "GET";
      body = undefined;
      contentType = null;
    }
  }

  const headers = baseHeaders();
  const type = upstream.headers.get("content-type");
  if (type) headers.set("Content-Type", type);
  if (request.method.toUpperCase() === "HEAD" || bodyless(upstream.status)) {
    await upstream.body?.cancel().catch(() => undefined);
    return new Response(null, { status: upstream.status, headers });
  }
  let answer: string;
  let truncated: boolean;
  try {
    ({ text: answer, truncated } = await readCapped(upstream));
  } catch {
    return plain(502, "The source stopped answering partway.");
  }
  if (truncated) headers.set("x-answer-truncated", "1");
  return new Response(answer, { status: upstream.status, headers });
}
