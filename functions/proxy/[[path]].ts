/** Cloudflare Pages Function: /proxy/<name>/… → the allow-listed service in src/api/sources/proxyTargets.ts, for
 * the services that don't allow browser requests (OpenSubtitles, IMDb, MyMoviz). The dev server does the same
 * (vite.config.ts).
 * Only listed hosts, GET/HEAD/POST and the allowed headers go out; only the body, status and content type come
 * back, so it can't be used as an open proxy or to set cookies on this site. /proxy/opensubtitles/file?url=… fetches
 * one subtitle file, only from OpenSubtitles hosts (see subtitleFileResponse). /proxy/source/<recipe id>?url=…
 * reaches only that recipe's hosts in the caller's own search-sources.json (see src/api/sources/sourceProxy.ts). */
import { allowsMethod, forwardHeaders, proxyMethods, resolveProxy, subtitleFilePath, subtitleFileResponse } from "../../src/api/sources/proxyTargets";
import { handleSourceProxy, SOURCE_PROXY_PREFIX } from "../../src/api/sources/sourceProxy";
import { lookupSourcesFile } from "../../src/lib/sourcesFileLookup";

interface Context { request: Request }

/** The Workers runtime's default cache (not in the DOM types). */
declare const caches: { default: { match(key: string): Promise<Response | undefined>; put(key: string, response: Response): Promise<void> } };

/** Search-source files by cacheKey (a SHA-256 of the token and the file version, or of the token and the last-good
 * label), each for the time sourceProxy.ts asks (an hour; the last good copy longer). */
const sourcesCacheURL = (key: string) => `https://cache.invalid/sources/${key}`;
const cloudflareCache = {
  async get(key: string): Promise<string | undefined> {
    const hit = await caches.default.match(sourcesCacheURL(key));
    return hit ? hit.text() : undefined;
  },
  async put(key: string, fileText: string, ttlSeconds: number): Promise<void> {
    await caches.default.put(sourcesCacheURL(key), new Response(fileText, { headers: { "Cache-Control": `max-age=${ttlSeconds}` } }));
  },
};

export async function onRequest({ request }: Context): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname.startsWith(SOURCE_PROXY_PREFIX)) {
    // Arrow wrappers: a Worker's fetch refuses to run as a method of another object.
    return handleSourceProxy(request, { fetch: (input, init) => fetch(input, init), lookup: (token) => lookupSourcesFile(token, (input, init) => fetch(input, init)), cache: cloudflareCache });
  }
  if (url.pathname === subtitleFilePath) return subtitleFileResponse(url.search, request.method);
  const resolved = resolveProxy(url.pathname, url.search);
  if (!resolved) return new Response("Not found", { status: 404 });
  if (!allowsMethod(resolved.target, request.method)) {
    return new Response("Method not allowed", { status: 405, headers: { Allow: (resolved.target.methods ?? proxyMethods).join(", ") } });
  }

  let upstream: Response;
  try {
    upstream = await fetch(resolved.url, {
      method: request.method,
      headers: forwardHeaders(resolved.target, request.headers.entries()),
      body: request.method === "POST" ? await request.arrayBuffer() : undefined,
      // A redirect could point anywhere; it comes back as an error instead.
      redirect: "manual",
    });
  } catch {
    return new Response(`${resolved.name} couldn't be reached`, { status: 502 });
  }
  const headers = new Headers({ "Cache-Control": "no-store" });
  const type = upstream.headers.get("content-type");
  if (type) headers.set("Content-Type", type);
  return new Response(request.method === "HEAD" ? null : upstream.body, { status: upstream.status, headers });
}
