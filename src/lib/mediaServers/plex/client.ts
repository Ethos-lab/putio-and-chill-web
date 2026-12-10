/** One Plex Media Server at one of its addresses: a port of native's PlexServerClient (and the server half of
 * PlexModels' lenient decoding). One change for the web: the server's token rides only in the `X-Plex-Token` header,
 * never in a URL (native puts it in playback and subtitle URLs). */
import type { ServerMarkers } from "../../player/markers";
import { localNetworkInit, ParseError, request, requestJSON, requestText, type Requester } from "../http";
import { plexHeaders } from "./plexHeaders";

const PAGE = 500;
const LIBRARY_IDENTIFIER = "com.plexapp.plugins.library";
/** How long a request may take; the library's first answer gets the reach timeout. */
const REQUEST_TIMEOUT_MS = 30_000;
export const PLEX_REACH_TIMEOUT_MS = 8000;
/** What the transcoder is told about the player (native's appleProfileExtra): HLS in MPEG-TS with H.264 and AAC, and
 * no more than 8-bit video. hls.js plays it too. */
const PROFILE_EXTRA = [
  "add-transcode-target(type=videoProfile&context=streaming&protocol=hls&container=mpegts&videoCodec=h264&audioCodec=aac)",
  "add-limitation(scope=videoCodec&scopeName=*&type=upperBound&name=video.bitDepth&value=8)",
].join("+");
/** Caps for a transcode over Plex's relay (about 2 Mbps). */
const RELAY_LIMIT: [string, string][] = [["maxVideoBitrate", "2000"], ["videoResolution", "1280x720"]];

export interface PlexStream {
  id?: number; streamType?: number; key?: string; codec?: string; languageCode?: string; language?: string; displayTitle?: string; title?: string;
  forced?: boolean; hearingImpaired?: boolean;
}
export interface PlexPart { key?: string; file?: string; size?: number; Stream?: PlexStream[] }
export interface PlexMedia { container?: string; videoCodec?: string; audioCodec?: string; Part?: PlexPart[] }
export interface PlexMarker { type?: string; startTimeOffset?: number; endTimeOffset?: number; final?: boolean }
export interface PlexMetadata {
  ratingKey: string; key?: string; type?: "movie" | "episode" | "show"; title?: string; grandparentTitle?: string; grandparentRatingKey?: string;
  parentIndex?: number; index?: number; year?: number; duration?: number; addedAt?: number; viewOffset?: number; viewCount?: number; lastViewedAt?: number;
  Guid?: { id: string }[]; Media?: PlexMedia[]; Marker?: PlexMarker[];
}
export type PlexItemType = 1 | 2 | 4;

// Lenient decoding, as native's PlexLenient: an entry of an odd shape is skipped, an odd field is dropped.
type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const int = (v: unknown) => (Number.isInteger(v) ? (v as number) : undefined);
const list = (v: unknown) => (Array.isArray(v) ? v : []);
/** A string Plex sometimes sends as a number (`ratingKey`, a section's `key`). */
const looseString = (v: unknown) => (typeof v === "string" ? v : Number.isInteger(v) ? String(v) : undefined);
/** A number Plex sometimes sends as text (marker offsets). */
const looseInt = (v: unknown) => int(v) ?? (typeof v === "string" && /^[+-]?\d+$/.test(v) ? Number(v) : undefined);
/** true, a non-zero number, or "1" / "true". */
function looseBool(v: unknown): boolean | undefined {
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  if (typeof v === "string") return ["1", "true"].includes(v.toLowerCase());
  return undefined;
}

function pick<T>(raw: Raw, fields: Record<string, (v: unknown) => unknown>): T {
  const out: Raw = {};
  for (const [key, read] of Object.entries(fields)) {
    const value = read(raw[key]);
    if (value !== undefined) out[key] = value;
  }
  return out as T;
}
const readStream = (v: unknown): PlexStream | undefined => isObject(v) ? pick<PlexStream>(v, {
  id: int, streamType: int, key: str, codec: str, languageCode: str, language: str, displayTitle: str, title: str, forced: looseBool, hearingImpaired: looseBool,
}) : undefined;
function readPart(v: unknown): PlexPart | undefined {
  if (!isObject(v)) return undefined;
  const part = pick<PlexPart>(v, { key: str, file: str, size: int });
  if (Array.isArray(v.Stream)) part.Stream = v.Stream.flatMap((s) => readStream(s) ?? []);
  return part;
}
function readMedia(v: unknown): PlexMedia | undefined {
  if (!isObject(v)) return undefined;
  const media = pick<PlexMedia>(v, { container: str, videoCodec: str, audioCodec: str });
  if (Array.isArray(v.Part)) media.Part = v.Part.flatMap((p) => readPart(p) ?? []);
  return media;
}
/** Native's PlexMarker needs a type and a start. */
function readMarker(v: unknown): PlexMarker | undefined {
  if (!isObject(v) || typeof v.type !== "string" || looseInt(v.startTimeOffset) === undefined) return undefined;
  return pick<PlexMarker>(v, { type: str, startTimeOffset: looseInt, endTimeOffset: looseInt, final: looseBool });
}
const readType = (v: unknown) => (v === "movie" || v === "episode" || v === "show" ? v : undefined);

/** An item needs a ratingKey and a title, as native's decoding. */
function readMetadata(v: unknown): PlexMetadata | undefined {
  if (!isObject(v) || looseString(v.ratingKey) === undefined || typeof v.title !== "string") return undefined;
  const m = pick<PlexMetadata>(v, {
    ratingKey: looseString, key: str, type: readType, title: str, grandparentTitle: str, grandparentRatingKey: looseString,
    parentIndex: int, index: int, year: int, duration: int, addedAt: int, viewOffset: int, viewCount: int, lastViewedAt: int,
  });
  if (Array.isArray(v.Guid)) m.Guid = v.Guid.flatMap((g) => (isObject(g) && typeof g.id === "string" ? [{ id: g.id }] : []));
  if (Array.isArray(v.Media)) m.Media = v.Media.flatMap((x) => readMedia(x) ?? []);
  if (Array.isArray(v.Marker)) m.Marker = v.Marker.flatMap((x) => readMarker(x) ?? []);
  return m;
}

/** `MediaContainer`'s entries (`Metadata`, else `Directory`) and its sizes. */
function container(v: unknown): { entries: unknown[]; totalSize?: number; raw: Raw } {
  const c = isObject(v) && isObject(v.MediaContainer) ? v.MediaContainer : {};
  const entries = Array.isArray(c.Metadata) ? c.Metadata : list(c.Directory);
  const totalSize = int(c.totalSize);
  return totalSize === undefined ? { entries, raw: c } : { entries, totalSize, raw: c };
}

/** The TMDB id of the first `tmdb://` guid that is a number (native). */
export const tmdbOfGuids = (guids: { id: string }[] | undefined): number | undefined => {
  for (const g of guids ?? []) {
    const id = g.id.startsWith("tmdb://") ? g.id.slice(7) : undefined;
    if (id !== undefined && /^[+-]?\d+$/.test(id)) return Number(id);
  }
  return undefined;
};

/** The server's intro and credits markers, in seconds: the first intro with an end after its start; the credits
 * marker flagged final (the last such), else the one that starts last. */
export function plexMarkers(m: PlexMetadata): ServerMarkers {
  const marks = (m.Marker ?? []).map((x) => ({ type: x.type, start: (x.startTimeOffset ?? 0) / 1000, end: x.endTimeOffset === undefined ? undefined : x.endTimeOffset / 1000, final: x.final === true }));
  const intro = marks.find((x) => x.type === "intro" && x.end !== undefined && x.end > x.start);
  const credits = marks.filter((x) => x.type === "credits");
  const chosen = credits.filter((x) => x.final).at(-1) ?? credits.reduce<(typeof credits)[number] | undefined>((best, x) => (!best || x.start > best.start ? x : best), undefined);
  const out: ServerMarkers = {};
  if (intro) out.intro = { start: intro.start, end: intro.end! };
  if (chosen) out.creditsStart = chosen.start;
  return out;
}

/** Percent-encodes what a URL path or query can't hold, keeping `%XX` escapes Plex already made. */
const escape = (s: string, keep: RegExp) => s.replace(/%(?![0-9A-Fa-f]{2})|[^%]/gu, (c) => (keep.test(c) ? c : encodeURIComponent(c)));
const PATH_KEEP = /^[A-Za-z0-9\-._~!$&'()*+,;=:@]$/;
const QUERY_KEEP = /^[A-Za-z0-9\-._~!$&'()*+,;=:@/?]$/;

export class PlexServerClient {
  private readonly r: Requester;
  private readonly reach: Requester;
  private readonly base: string;
  private readonly init: RequestInit;
  constructor(private readonly p: { uri: string; token: string; deviceID: string; fetch: typeof fetch; timeoutMs?: number; localNetwork?: boolean }) {
    const u = new URL(p.uri);
    this.base = `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
    this.r = { fetch: p.fetch, service: "Plex", timeoutMs: p.timeoutMs ?? REQUEST_TIMEOUT_MS };
    this.reach = { ...this.r, timeoutMs: Math.min(this.r.timeoutMs, PLEX_REACH_TIMEOUT_MS) };
    this.init = localNetworkInit(p.localNetwork ? "localNetwork" : "direct");
  }

  /** The X-Plex headers with the server's token: the only place the token goes. */
  headers(): Record<string, string> { return plexHeaders(this.p.deviceID, this.p.token); }

  /** `path` may carry its own query (Plex keys sometimes do): it is kept as it is, and `query` is added after it. */
  private url(path: string, query: [string, string][] = []): string {
    const at = path.indexOf("?");
    const own = at >= 0 ? escape(path.slice(at + 1), QUERY_KEEP) : "";
    const segments = (at >= 0 ? path.slice(0, at) : path).split("/").filter(Boolean).map((s) => escape(s, PATH_KEEP));
    const q = [own, new URLSearchParams(query).toString()].filter(Boolean).join("&");
    return `${this.base}/${segments.join("/")}${q ? `?${q}` : ""}`;
  }
  private get<T>(path: string, query?: [string, string][], signal?: AbortSignal, r = this.r) {
    return requestJSON<T>(r, this.url(path, query), { ...this.init, headers: this.headers() }, signal);
  }
  private async send(path: string, query: [string, string][], keepalive = false): Promise<void> {
    await request(this.r, this.url(path, query), { ...this.init, headers: this.headers(), keepalive });
  }

  /** Who answers at this address, asked without the token: until it says it is this server, the token stays home. */
  async identity(signal?: AbortSignal): Promise<string> {
    const v = await requestJSON<unknown>(this.r, this.url("identity"), { ...this.init, headers: plexHeaders(this.p.deviceID) }, signal);
    const id = str(container(v).raw.machineIdentifier);
    if (id === undefined) throw new ParseError(this.r.service);
    return id;
  }

  /** The movie and show libraries; the first answer of a library read, so it gets the reach timeout. */
  async sections(signal?: AbortSignal): Promise<{ key: string; type: "movie" | "show" }[]> {
    const v = await this.get<unknown>("library/sections", undefined, signal, this.reach);
    return container(v).entries.flatMap((d) => {
      if (!isObject(d) || typeof d.title !== "string") return [];
      const key = looseString(d.key);
      return key !== undefined && (d.type === "movie" || d.type === "show") ? [{ key, type: d.type }] : [];
    });
  }

  /** Everything of `type` (1 movie, 2 show, 4 episode) in a library, 500 a request. */
  async all(section: string, type: PlexItemType, signal?: AbortSignal): Promise<PlexMetadata[]> {
    const out: PlexMetadata[] = [];
    for (let start = 0; ;) {
      const page = container(await this.get<unknown>(`library/sections/${encodeURIComponent(section)}/all`, [
        ["type", String(type)], ["includeGuids", "1"], ["X-Plex-Container-Start", String(start)], ["X-Plex-Container-Size", String(PAGE)],
      ], signal));
      out.push(...page.entries.flatMap((e) => readMetadata(e) ?? []));
      const count = page.entries.length;
      start += count;
      if (count === 0) return out;
      if (page.totalSize !== undefined ? start >= page.totalSize : count < PAGE) return out;
    }
  }

  /** One item in full, with its streams (listings leave them out); `markers` adds the intro and credits markers. */
  async metadata(ratingKey: string, markers = false, signal?: AbortSignal): Promise<PlexMetadata> {
    const v = await this.get<unknown>(`library/metadata/${encodeURIComponent(ratingKey)}`, markers ? [["includeMarkers", "1"]] : [], signal);
    const item = container(v).entries.map(readMetadata).find((m) => m !== undefined);
    if (!item) throw new ParseError(this.r.service);
    return item;
  }

  // Watch state

  /** `duration` is left out when unknown; `session` ties the report to an HLS transcode. Seconds, sent as ms. */
  async timeline(p: { ratingKey: string; key?: string; state: "playing" | "paused" | "stopped"; seconds: number; duration?: number; session?: string }): Promise<void> {
    const query: [string, string][] = [
      ["identifier", LIBRARY_IDENTIFIER], ["ratingKey", p.ratingKey], ["key", p.key ?? `/library/metadata/${p.ratingKey}`],
      ["state", p.state], ["time", String(Math.max(0, Math.floor(p.seconds)) * 1000)],
    ];
    const duration = Math.floor(p.duration ?? 0);
    if (duration > 0) query.push(["duration", String(duration * 1000)]);
    if (p.session) query.push(["X-Plex-Session-Identifier", p.session]);
    // The stop is sent as the page closes: keepalive lets it finish.
    await this.send(":/timeline", query, p.state === "stopped");
  }
  /** Ends an HLS transcode so the server stops working for a playback that is over. */
  async stopTranscode(session: string): Promise<void> {
    await this.send("video/:/transcode/universal/stop", [["session", session]], true);
  }
  async scrobble(ratingKey: string, played: boolean): Promise<void> {
    await this.send(played ? ":/scrobble" : ":/unscrobble", [["identifier", LIBRARY_IDENTIFIER], ["key", ratingKey]]);
  }

  // Addresses: none carries the token; the player and readers send it as a header.

  /** An HLS transcode, asked for as native does (as Plex for iOS, with Apple's profile). H.264 video is copied
   * (`directStream=1`), other video is made H.264; over the relay it is capped at 2 Mbps and 720p. */
  hlsURL(p: { key: string; session: string; directStreamVideo: boolean; relay: boolean }): string {
    return this.url("video/:/transcode/universal/start.m3u8", [
      ["path", p.key], ["mediaIndex", "0"], ["partIndex", "0"], ["protocol", "hls"], ["fastSeek", "1"], ["directPlay", "0"],
      ["directStream", p.directStreamVideo ? "1" : "0"], ["directStreamAudio", "1"], ["videoCodec", "h264"], ["audioCodec", "aac"],
      ...(p.relay ? RELAY_LIMIT : []),
      ["session", p.session], ["X-Plex-Session-Identifier", p.session], ["X-Plex-Product", "Putio and Chill"], ["X-Plex-Platform", "iOS"],
      ["X-Plex-Client-Identifier", this.p.deviceID], ["X-Plex-Client-Profile-Extra", PROFILE_EXTRA],
    ]);
  }
  /** The original file (`Part.key`, a path on the server). */
  partURL(partKey: string): string { return this.url(partKey); }
  /** A text file the server keeps (an external subtitle's `Stream.key`), read with the header. */
  async text(key: string): Promise<string> {
    return requestText(this.r, this.url(key), { ...this.init, headers: this.headers() });
  }
  /** A fetch for this address with the token header added (other hosts get the request untouched). */
  readerFetch(): typeof fetch {
    return (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      const headers = new Headers(input instanceof Request ? input.headers : undefined);
      new Headers(init?.headers).forEach((v, k) => headers.set(k, v));
      const ours = url === this.base || url.startsWith(`${this.base}/`);
      if (ours) for (const [k, v] of Object.entries(this.headers())) if (k !== "Accept") headers.set(k, v);
      return this.p.fetch(input, { ...(ours ? this.init : {}), ...init, headers, credentials: "omit" });
    };
  }
}
