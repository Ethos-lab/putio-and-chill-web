/** A WebDAV server in memory, for tests and the dev fake mode (src/dev/fakeMediaServers.ts). Nothing shipped imports
 * it. It answers PROPFIND per folder the way rclone does (the folder itself first, percent-encoded absolute hrefs),
 * GET for files (a subtitle's text, or a video's bytes with Range), and a CORS preflight (`OPTIONS`) as a server set
 * up for the app would. With a username, every other request without the right `Authorization: Basic` header gets 401. */

export interface FakeWebDAVRequest { method: string; path: string; url: string; authorization: string | null; range: string | null }

/** The default tree: two titles to find, things to leave out, and a video one folder too deep. */
export const DAV_FILES = [
  "/Movies/Sintel (2010)/Sintel (2010).mp4",
  "/Movies/Sintel (2010)/Sintel (2010).en.srt",
  "/Movies/Sintel (2010)/Sintel (2010).nfo",
  "/Movies/.hidden/x.mp4",
  "/Movies/@eaDir/x.mp4",
  "/Movies/Sample/s.mp4",
  "/Shows/Flash Gordon/Season 01/Flash Gordon S01E01.mp4",
  "/a/b/c/d/e/f/g/deep.mp4",
];

export const DAV_SRT = "1\n00:00:01,000 --> 00:00:03,000\nHello\n";
const MODIFIED = "Thu, 29 Oct 2026 21:13:06 GMT";

/** What docs/FEATURES.md asks a WebDAV server to answer a preflight with. */
export const DAV_CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, PROPFIND, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Depth, Content-Type, Range",
};

const basic = (user: string, password: string) => `Basic ${btoa(String.fromCharCode(...new TextEncoder().encode(`${user}:${password}`)))}`;
const encodePath = (path: string) => path.split("/").map(encodeURIComponent).join("/");

export function fakeWebDAV(o: {
  files?: string[];
  username?: string;
  password?: string;
  /** Folders ("/Shows/") that answer this status. */
  failing?: Record<string, number>;
  /** Folders ("/movies/") whose listing is exactly these hrefs (a trailing "/" for a folder), for odd servers. */
  raw?: Record<string, string[]>;
  /** The path the server keeps its folders under ("/dav"); requests must use it. */
  mount?: string;
} = {}) {
  const mount = o.mount ?? "";
  const files = new Set(o.files ?? DAV_FILES);
  const folders = new Map<string, Set<string>>([["/", new Set()]]);
  for (const file of files) {
    const parts = file.split("/").filter(Boolean);
    let folder = "/";
    for (const [i, part] of parts.entries()) {
      const child = i === parts.length - 1 ? part : `${part}/`;
      folders.get(folder)!.add(child);
      if (i === parts.length - 1) break;
      folder += child;
      if (!folders.has(folder)) folders.set(folder, new Set());
    }
  }
  const requests: FakeWebDAVRequest[] = [];
  const expected = o.username ? basic(o.username, o.password ?? "") : undefined;

  const response = (href: string) => {
    const props = href.endsWith("/")
      ? "<D:resourcetype><D:collection/></D:resourcetype>"
      : "<D:resourcetype/><D:getcontentlength>1000</D:getcontentlength><D:getcontenttype>video/mp4</D:getcontenttype>";
    return `<D:response><D:href>${href}</D:href><D:propstat><D:prop>${props}<D:getlastmodified>${MODIFIED}</D:getlastmodified></D:prop>`
      + "<D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>";
  };
  const multistatus = (hrefs: string[]) =>
    new Response(`<?xml version="1.0" encoding="UTF-8"?><D:multistatus xmlns:D="DAV:">${hrefs.map(response).join("")}</D:multistatus>`, {
      status: 207, headers: { "content-type": "application/xml; charset=utf-8" },
    });

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const req = new Request(input as string, init);
    const url = new URL(req.url);
    let path: string;
    try { path = decodeURIComponent(url.pathname); } catch { path = url.pathname; }
    const authorization = req.headers.get("authorization");
    requests.push({ method: req.method, path, url: req.url, authorization, range: req.headers.get("range") });
    // A preflight carries no sign-in.
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: DAV_CORS });
    if (expected && authorization !== expected) return new Response("", { status: 401, headers: { "www-authenticate": 'Basic realm="dav"' } });
    if (!path.startsWith(`${mount}/`)) return new Response("", { status: 404 });
    path = path.slice(mount.length);

    if (req.method === "PROPFIND") {
      const folder = path.endsWith("/") ? path : `${path}/`;
      const status = o.failing?.[folder];
      if (status) return new Response("", { status });
      const raw = o.raw?.[folder];
      if (raw) return multistatus(raw);
      const children = folders.get(folder);
      if (!children) return new Response("", { status: 404 });
      return multistatus([folder, ...[...children].map((c) => folder + c)].map((p) => encodePath(mount + p)));
    }
    if (req.method === "GET" && files.has(path)) {
      if (/\.(srt|vtt)$/i.test(path)) return new Response(DAV_SRT, { headers: { "content-length": String(new TextEncoder().encode(DAV_SRT).length) } });
      const bytes = new Uint8Array(1000);
      return req.headers.has("range") ? new Response(bytes.slice(0, 16), { status: 206 }) : new Response(bytes);
    }
    return new Response("", { status: 404 });
  };
  return { fetch, requests, listed: () => requests.filter((r) => r.method === "PROPFIND").map((r) => r.path) };
}
