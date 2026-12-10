/** A WebDAV server, read-only: a port of native's WebDAVClient. Folder listings (`PROPFIND`, `Depth: 1`), file URLs
 * to play, and small files (subtitles). A user name and password go only in each request's `Authorization: Basic`
 * header, never in a URL. */
import type { ChapterAccess } from "../types";
import { localNetworkInit, ParseError, requestCappedBytes, requestText, type Requester } from "../http";
import { decodeSubtitleBytes } from "../sidecarSubtitles";

export interface DAVEntry {
  /** Decoded, relative to the server address's own path, starting with "/", no trailing "/": "/Movies/Sintel (2010)". */
  path: string;
  name: string;
  isFolder: boolean;
  /** `getcontentlength`, for files the server sized. */
  size?: number;
  /** `getlastmodified`, in ms. */
  modified?: number;
}

const SERVICE = "WebDAV";
/** How long reading a small file may take (a listing's timeout is the caller's). */
const READ_TIMEOUT_MS = 30_000;

/** Native's request body, byte for byte. */
export const PROPFIND_BODY = '<?xml version="1.0" encoding="utf-8"?>\n<D:propfind xmlns:D="DAV:"><D:prop><D:resourcetype/><D:getcontentlength/><D:getlastmodified/><D:getcontenttype/></D:prop></D:propfind>';

// Parsing

interface RawResponse { href?: string; status?: string; collection: boolean; length?: string; modified?: string }
interface RawProps { status?: string; collection: boolean; length?: string; modified?: string }

/** Tags (any namespace prefix, or none), CDATA, comments, and declarations. */
const TOKENS = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<[?!][^>]*>|<(\/?)(?:[\w.-]+:)?([\w.-]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescape = (text: string) =>
  text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (whole, name: string) => {
    if (name[0] !== "#") return ENTITIES[name.toLowerCase()] ?? whole;
    const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    try { return String.fromCodePoint(code); } catch { return whole; }
  });
/** "HTTP/1.1 200 OK" → 200. */
const statusCode = (status: string) => Number(status.trim().split(/\s+/)[1]);

/** A multistatus document's responses, elements matched by local name (as native's MultistatusParser): properties
 * come only from a propstat whose status is 200 (or that has none); a response whose own status isn't 2xx is left
 * out. */
function readResponses(xml: string): RawResponse[] {
  const stack: string[] = [];
  const responses: RawResponse[] = [];
  let response: RawResponse | undefined;
  let props: RawProps | undefined;
  let text = "";
  let sawMultistatus = false;
  const open = (name: string) => {
    const parent = stack.at(-1);
    stack.push(name);
    text = "";
    if (name === "multistatus") sawMultistatus = true;
    else if (name === "response" && parent === "multistatus") response = { collection: false };
    else if (name === "propstat" && response) props = { collection: false };
    else if (name === "collection" && stack.slice(0, -1).includes("resourcetype") && props) props.collection = true;
  };
  const close = (name: string) => {
    const parent = stack.at(-2);
    const value = text.trim();
    if (name === "href" && parent === "response" && response) response.href = value;
    else if (name === "status" && parent === "response" && response) response.status = value;
    else if (name === "status" && parent === "propstat" && props) props.status = value;
    else if (name === "getcontentlength" && parent === "prop" && props) props.length = value;
    else if (name === "getlastmodified" && parent === "prop" && props) props.modified = value;
    else if (name === "propstat") {
      if (props && response && (props.status === undefined || statusCode(props.status) === 200)) {
        if (props.collection) response.collection = true;
        if (props.length) response.length = props.length;
        if (props.modified) response.modified = props.modified;
      }
      props = undefined;
    } else if (name === "response" && parent === "multistatus") {
      if (response && (response.status === undefined || (statusCode(response.status) >= 200 && statusCode(response.status) < 300))) responses.push(response);
      response = undefined;
    }
    // Tolerate a stray closing tag: pop back to the matching open one, if any.
    const at = stack.lastIndexOf(name);
    if (at >= 0) stack.length = at;
    text = "";
  };
  let last = 0;
  for (const m of xml.matchAll(TOKENS)) {
    text += unescape(xml.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[1] !== undefined) { text += m[1]; continue; }
    const name = m[3]?.toLowerCase();
    if (!name) continue;
    if (m[2]) close(name);
    else { open(name); if (m[5]) close(name); }
  }
  if (!sawMultistatus) throw new ParseError(SERVICE);
  return responses;
}

const decode = (text: string) => { try { return decodeURIComponent(text); } catch { return text; } };
/** A path's segments, `.` and `..` resolved and empty ones dropped. */
function segments(path: string): string[] {
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return parts;
}
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x.toLowerCase() === b[i]!.toLowerCase());
/** An href's path part: a full URL's scheme and host are dropped (every request goes to the address's own host), and
 * so is any query. */
function hrefPath(href: string): string {
  let text = href.trim();
  const scheme = text.indexOf("://");
  if (scheme >= 0) {
    const slash = text.indexOf("/", scheme + 3);
    text = slash >= 0 ? text.slice(slash) : "";
  }
  const query = text.indexOf("?");
  return query >= 0 ? text.slice(0, query) : text;
}
/** When the first response is the requested folder itself: the server's own spelling of the address's path. */
function ownBase(parts: string[], wanted: string[], typedBase: string[]): string[] | undefined {
  if (parts.length < wanted.length || !same(parts.slice(parts.length - wanted.length), wanted)) return undefined;
  const own = parts.slice(0, parts.length - wanted.length);
  return own.length <= typedBase.length && same(typedBase.slice(0, own.length), own) ? own : undefined;
}
/** The folder itself under a prefix the address doesn't have (a reverse proxy): every other member is its child. */
function proxiedBase(parts: string[], others: string[][], wanted: string[]): string[] | undefined {
  if (others.length === 0 || parts.length < wanted.length || !same(parts.slice(parts.length - wanted.length), wanted)) return undefined;
  if (!others.every((o) => o.length === parts.length + 1 && same(o.slice(0, parts.length), parts))) return undefined;
  return parts.slice(0, parts.length - wanted.length);
}

/** A 207 answer's entries directly in `folderPath` (the folder itself left out), paths decoded and relative to the
 * server's base, as native's `WebDAVClient.parse`. `basePath` is the address's own path, decoded ("/dav", or "").
 * Hrefs may be absolute paths or full URLs; the base and the folder are compared without case, and the server's own
 * spelling of the base (or a reverse proxy's prefix) is learned from the folder itself. A top listing whose members
 * are none of the address's children is a ParseError: the address and the server's paths disagree. */
export function parseMultistatus(xml: string, basePath: string, folderPath: string): DAVEntry[] {
  const typedBase = segments(basePath);
  const wanted = segments(folderPath);
  const members = readResponses(xml).flatMap((response) => {
    if (!response.href) return [];
    const path = decode(hrefPath(response.href));
    return [{ response, parts: segments(path), isFolder: response.collection || path.endsWith("/") }];
  });
  let base = typedBase;
  let rest = members;
  const first = members[0];
  if (first?.isFolder) {
    const own = ownBase(first.parts, wanted, typedBase) ?? proxiedBase(first.parts, members.slice(1).map((m) => m.parts), wanted);
    if (own) { base = own; rest = members.slice(1); }
  }
  const entries: DAVEntry[] = [];
  const seen = new Set<string>();
  for (const { response, parts, isFolder } of rest) {
    if (parts.length !== base.length + wanted.length + 1) continue;
    if (!same(parts.slice(0, base.length), base) || !same(parts.slice(base.length, base.length + wanted.length), wanted)) continue;
    const name = parts.at(-1)!;
    const path = `/${[...wanted, name].join("/")}`;
    const key = isFolder ? `${path}/` : path;
    if (seen.has(key)) continue;
    seen.add(key);
    const entry: DAVEntry = { path, name, isFolder };
    const length = response.length?.trim();
    if (!isFolder && length && /^\d+$/.test(length)) entry.size = Number(length);
    const modified = response.modified ? Date.parse(response.modified) : NaN;
    if (!Number.isNaN(modified)) entry.modified = modified;
    entries.push(entry);
  }
  if (entries.length === 0 && rest.length > 0 && wanted.length === 0) throw new ParseError(SERVICE);
  return entries;
}

// The client

/** Percent-encodes everything outside RFC 3986's unreserved characters, as native (parentheses too). */
const encodeSegment = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

function base64UTF8(text: string): string {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export class WebDAVClient {
  /** The address without a user, query, fragment or trailing "/": "https://nas.example.com/dav". */
  private readonly base: string;
  /** The address's own path, decoded, without a trailing "/" ("" at the server's top). */
  private readonly basePath: string;
  private readonly init: RequestInit;
  private readonly auth: string | undefined;

  constructor(private readonly p: { address: string; username?: string; password?: string; fetch: typeof fetch; localNetwork?: boolean }) {
    // A fixed error for an address that isn't an http(s) URL: the platform's message may quote it, user:pass@ and all.
    let url: URL;
    try { url = new URL(p.address); } catch { throw new ParseError(SERVICE); }
    if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.host) throw new ParseError(SERVICE);
    const path = url.pathname.replace(/\/+$/, "");
    this.base = `${url.protocol}//${url.host}${path}`;
    this.basePath = decode(path);
    this.init = localNetworkInit(p.localNetwork ? "localNetwork" : "direct");
    // Native: an empty user name is no sign-in.
    this.auth = p.username ? `Basic ${base64UTF8(`${p.username}:${p.password ?? ""}`)}` : undefined;
  }

  /** The `Authorization` value ("Basic …"); undefined without a user name. */
  authorization(): string | undefined { return this.auth; }

  /** Whether this server is reached on the home network (Local Network Access). */
  get localNetwork(): boolean { return this.p.localNetwork === true; }

  /** The address with a trailing "/": the prefix every file URL starts with. */
  get prefix(): string { return `${this.base}/`; }

  private requester(timeoutMs: number): Requester { return { fetch: this.p.fetch, service: SERVICE, timeoutMs }; }
  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return this.auth ? { ...extra, Authorization: this.auth } : extra;
  }

  /** What's directly in a folder (the folder itself left out). `folderPath` is relative to the address, "/" for its
   * top; it's asked for with a trailing "/" (some servers redirect otherwise, dropping the sign-in). */
  async list(folderPath: string, timeoutMs: number, signal?: AbortSignal): Promise<DAVEntry[]> {
    const folder = folderPath.endsWith("/") ? folderPath : `${folderPath}/`;
    const xml = await requestText(this.requester(timeoutMs), this.fileURL(folder), {
      ...this.init,
      method: "PROPFIND",
      headers: this.headers({ Depth: "1", "Content-Type": "application/xml; charset=utf-8", Accept: "application/xml, text/xml" }),
      body: PROPFIND_BODY,
    }, signal);
    return parseMultistatus(xml, this.basePath, folder);
  }

  /** `path` (decoded, from the address's path) under the address, each segment percent-encoded. */
  fileURL(path: string): string {
    const relative = path.startsWith("/") ? path : `/${path}`;
    return this.base + relative.split("/").map(encodeSegment).join("/");
  }

  /** A small file's bytes (a subtitle next to a video), signed in like a listing. A file over `maxBytes` isn't read:
   * a bigger `Content-Length` stops it before the body, and a body that runs past the cap stops there. */
  readBytes(path: string, maxBytes: number, signal?: AbortSignal): Promise<Uint8Array> {
    return requestCappedBytes(this.requester(READ_TIMEOUT_MS), this.fileURL(path), { ...this.init, headers: this.headers() }, maxBytes, signal);
  }

  /** `readBytes` as subtitle text: UTF-8, else the likeliest legacy encoding, as native's SubtitleText.decode. */
  async readText(path: string, maxBytes: number, signal?: AbortSignal): Promise<string> {
    return decodeSubtitleBytes(await this.readBytes(path, maxBytes, signal));
  }

  /** The file's URL and a fetch that adds the sign-in to this server's own addresses (other hosts get none), for
   * part 3's chapter readers. */
  chapterAccess(path: string): ChapterAccess {
    const fetchImpl: typeof fetch = (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      const headers = new Headers(input instanceof Request ? input.headers : undefined);
      new Headers(init?.headers).forEach((v, k) => headers.set(k, v));
      const ours = url.startsWith(this.prefix);
      if (ours && this.auth) headers.set("Authorization", this.auth);
      return this.p.fetch(input, { ...(ours ? this.init : {}), ...init, headers, credentials: "omit" });
    };
    return { originalURL: async () => this.fileURL(path), fetch: fetchImpl };
  }
}
