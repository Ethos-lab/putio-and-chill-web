import { createReadStream, statSync } from "node:fs";
import { resolve, sep } from "node:path";
import { pipeline } from "node:stream";
import { defineConfig, loadEnv, type Connect, type Plugin, type ProxyOptions } from "vite";
import react from "@vitejs/plugin-react";
import { allowsMethod, forwardHeaders, proxyTargets, resolveProxy, subtitleFilePath, subtitleFileResponse, type ProxyTarget } from "./src/api/sources/proxyTargets";
import { handleSourceProxy, SOURCE_PROXY_PREFIX } from "./src/api/sources/sourceProxy";
import { lookupSourcesFile } from "./src/lib/sourcesFileLookup";

/** /proxy/<name>/… → the allow-listed service (src/api/sources/proxyTargets.ts), as functions/proxy/[[path]].ts
 * does in production. Only the allowed headers go out; cookies, origin and referrer never do. */
function devProxy(): Record<string, ProxyOptions> {
  return Object.fromEntries(Object.entries(proxyTargets).map(([name, target]: [string, ProxyTarget]) => [`/proxy/${name}/`, {
    target: target.base,
    changeOrigin: true,
    rewrite: (path: string) => path.slice(`/proxy/${name}`.length),
    configure: (proxy) => {
      proxy.on("proxyReq", (req) => {
        const incoming = req.getHeaderNames().map((key: string): [string, string] => [key, String(req.getHeader(key))]);
        const keep = forwardHeaders(target, incoming);
        for (const key of req.getHeaderNames()) if (!["host", "content-length"].includes(key)) req.removeHeader(key);
        for (const [key, value] of Object.entries(keep)) req.setHeader(key, value);
      });
      proxy.on("proxyRes", (res) => { delete res.headers["set-cookie"]; });
    },
  } satisfies ProxyOptions]));
}

/** The dev server's stand-in for the Cloudflare cache: search-source files by cacheKey, for as long as asked. */
const sourcesCache = new Map<string, { text: string; expires: number }>();
const devSourcesCache = {
  async get(key: string) {
    const hit = sourcesCache.get(key);
    if (hit && hit.expires > Date.now()) return hit.text;
    sourcesCache.delete(key);
    return undefined;
  },
  async put(key: string, text: string, ttlSeconds: number) {
    sourcesCache.set(key, { text, expires: Date.now() + ttlSeconds * 1000 });
  },
};

/** /proxy/source/<recipe id>?url=… with the same code as production (src/api/sources/sourceProxy.ts). */
async function devSourceProxy(req: Parameters<Connect.NextHandleFunction>[0], res: Parameters<Connect.NextHandleFunction>[1]): Promise<void> {
  // Only what the route reads; nothing else from the browser goes on anyway.
  const headers = new Headers();
  for (const key of ["x-putio-token", "x-sources-version", "content-type"]) {
    const value = req.headers[key];
    if (typeof value === "string") headers.set(key, value);
  }
  const method = (req.method ?? "GET").toUpperCase();
  let body: Uint8Array | undefined;
  if (method !== "GET" && method !== "HEAD") {
    const chunks: Uint8Array[] = [];
    for await (const chunk of req) chunks.push(chunk as Uint8Array);
    body = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
    let offset = 0;
    for (const chunk of chunks) (body.set(chunk, offset), (offset += chunk.byteLength));
  }
  const request = new Request(new URL(req.url ?? "/", "http://localhost"), { method, headers, body });
  const response = await handleSourceProxy(request, { fetch, lookup: (token) => lookupSourcesFile(token), cache: devSourcesCache });
  res.statusCode = response.status;
  response.headers.forEach((value, key) => res.setHeader(key, value));
  res.end(new Uint8Array(await response.arrayBuffer()));
}

/** In development: /proxy/source/… (above) and /proxy/opensubtitles/file?url=… (their target hosts vary, so they
 * aren't plain proxy entries), and the same 404/405 answers as production for unknown names and methods. Plugin middleware runs before Vite's
 * proxy, so these never reach the proxy entries. */
function proxyGuard(): Plugin {
  return {
    name: "proxy-guard",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url ?? "/", "http://localhost");
        if (!url.pathname.startsWith("/proxy/")) return next();
        if (url.pathname.startsWith(SOURCE_PROXY_PREFIX)) return devSourceProxy(req, res).catch(next);
        if (url.pathname !== subtitleFilePath) {
          const resolved = resolveProxy(url.pathname, url.search);
          if (resolved && allowsMethod(resolved.target, req.method ?? "GET")) return next();
          res.statusCode = resolved ? 405 : 404;
          return res.end(resolved ? "Method not allowed" : "Not found");
        }
        const response = await subtitleFileResponse(url.search, req.method ?? "GET");
        res.statusCode = response.status;
        response.headers.forEach((value, key) => res.setHeader(key, value));
        res.end(new Uint8Array(await response.arrayBuffer()));
      });
    },
  };
}

/** Streams the file to the response. A cancelled request (every seek cancels one) closes the file, and a read error
 * ends the response instead of crashing the dev server. */
function send(file: ReturnType<typeof createReadStream>, res: NodeJS.WritableStream): void {
  pipeline(file, res, () => {});
}

/** A file, not a directory (a request for a folder answers 404 instead of crashing the stream). */
function isFile(path: string): boolean {
  try { return statSync(path).isFile(); } catch { return false; }
}

/** Serves .fake-media/ at /fake-media/ for fake mode's test streams (dev only, VITE_FAKE_PUTIO=1): the HLS test
 * pattern, and sample.mp4 with byte ranges so the player can seek in it. */
function fakeMedia(): Plugin {
  const root = resolve(".fake-media");
  const types: Record<string, string> = { m3u8: "application/vnd.apple.mpegurl", mp4: "video/mp4", ts: "video/mp2t" };
  return {
    name: "fake-media",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/fake-media", (req, res) => {
        const path = resolve(root, `.${decodeURIComponent((req.url ?? "/").split("?")[0]!)}`);
        if (!path.startsWith(root + sep) || !isFile(path)) { res.statusCode = 404; res.end(); return; }
        res.setHeader("content-type", types[path.slice(path.lastIndexOf(".") + 1)] ?? "application/octet-stream");
        res.setHeader("accept-ranges", "bytes");
        const size = statSync(path).size;
        const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
        if (range && (range[1] || range[2])) {
          const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
          const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
          if (start > end || start >= size) { res.statusCode = 416; res.setHeader("content-range", `bytes */${size}`); res.end(); return; }
          res.statusCode = 206;
          res.setHeader("content-range", `bytes ${start}-${end}/${size}`);
          res.setHeader("content-length", String(end - start + 1));
          if (req.method === "HEAD") { res.end(); return; }
          send(createReadStream(path, { start, end }), res);
          return;
        }
        res.setHeader("content-length", String(size));
        if (req.method === "HEAD") { res.end(); return; }
        send(createReadStream(path), res);
      });
    },
  };
}

/** `VITE_FAKE_PUTIO=1 npm run dev` (src/dev/fakePutio.ts) runs on its own port, so its browser storage is never the
 * one a real put.io sign-in at 5173 uses. Read as the app reads it (the shell, or a `.env*` file), so the port follows
 * however it's set. */
export default defineConfig(({ mode }) => {
  const fakePutio = loadEnv(mode, process.cwd(), "VITE_").VITE_FAKE_PUTIO === "1";
  return {
    plugins: [react(), proxyGuard(), ...(fakePutio ? [fakeMedia()] : [])],
    server: { port: fakePutio ? 5174 : 5173, strictPort: fakePutio, proxy: devProxy() },
  };
});
