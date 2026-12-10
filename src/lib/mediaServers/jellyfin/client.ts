/** Jellyfin's HTTP API (10.9 and later), a port of native's JellyfinClient and JellyfinModels. One change for the web:
 * the token rides only in the `Authorization` header, never in a URL (native puts `ApiKey` in stream URLs). */
import { CLIENT_NAME, CLIENT_VERSION, localNetworkInit, ParseError, request, requestJSON, requestText, type Requester } from "../http";

const TICKS = 10_000_000;
const PAGE = 500;
const FIELDS = "ProviderIds,MediaSources,DateCreated,Path";
/** How long a request may take (native's UncachedSession); the library's first answer gets the reach timeout. */
const REQUEST_TIMEOUT_MS = 30_000;
export const JELLYFIN_REACH_TIMEOUT_MS = 8000;

/** Whole seconds, as native (`Int(ticks / 10_000_000)`). */
export const ticksToSeconds = (ticks: number) => Math.floor(ticks / TICKS);

export interface JellyfinAuth { accessToken: string; userID: string; userName: string; serverID: string }
export interface JellyfinStream {
  Type?: string; Index?: number; Codec?: string; Language?: string; Title?: string; DisplayTitle?: string;
  IsForced?: boolean; IsHearingImpaired?: boolean; IsExternal?: boolean; IsTextSubtitleStream?: boolean;
}
export interface JellyfinMediaSource { Id: string; Container?: string; Size?: number; MediaStreams?: JellyfinStream[] }
export interface JellyfinItem {
  Id: string; Name?: string; Type?: string; SeriesId?: string; SeriesName?: string; ParentIndexNumber?: number; IndexNumber?: number;
  ProviderIds?: Record<string, string>; Path?: string; Container?: string; RunTimeTicks?: number; DateCreated?: string;
  MediaSources?: JellyfinMediaSource[];
  UserData?: { PlaybackPositionTicks?: number; Played?: boolean; LastPlayedDate?: string };
}
export interface JellyfinMarkers { intro?: { start: number; end: number }; creditsStart?: number }

// Lenient decoding, as native's JellyfinLenient: an entry of an odd shape is skipped, an odd field is dropped.
type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const int = (v: unknown) => (Number.isInteger(v) ? (v as number) : undefined);
const bool = (v: unknown) => (typeof v === "boolean" ? v : undefined);
const list = (v: unknown) => (Array.isArray(v) ? v : []);

/** Copies the fields whose value passes their check; leaves the others out. */
function pick<T>(raw: Raw, fields: Record<string, (v: unknown) => unknown>): T {
  const out: Raw = {};
  for (const [key, read] of Object.entries(fields)) {
    const value = read(raw[key]);
    if (value !== undefined) out[key] = value;
  }
  return out as T;
}

function readStream(raw: unknown): JellyfinStream | undefined {
  if (!isObject(raw)) return undefined;
  return pick<JellyfinStream>(raw, {
    Type: str, Index: int, Codec: str, Language: str, Title: str, DisplayTitle: str,
    IsForced: bool, IsHearingImpaired: bool, IsExternal: bool, IsTextSubtitleStream: bool,
  });
}
function readMediaSource(raw: unknown): JellyfinMediaSource | undefined {
  if (!isObject(raw) || typeof raw.Id !== "string") return undefined;
  const out = pick<JellyfinMediaSource>(raw, { Id: str, Container: str, Size: int });
  if (Array.isArray(raw.MediaStreams)) out.MediaStreams = raw.MediaStreams.flatMap((s) => readStream(s) ?? []);
  return out;
}
function readProviderIDs(raw: unknown): Record<string, string> | undefined {
  if (!isObject(raw)) return undefined;
  return Object.fromEntries(Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === "string"));
}
function readUserData(raw: unknown): JellyfinItem["UserData"] {
  return isObject(raw) ? pick(raw, { PlaybackPositionTicks: num, Played: bool, LastPlayedDate: str }) : undefined;
}
export function readItem(raw: unknown): JellyfinItem | undefined {
  if (!isObject(raw) || typeof raw.Id !== "string") return undefined;
  const item = pick<JellyfinItem>(raw, {
    Id: str, Name: str, Type: str, SeriesId: str, SeriesName: str, ParentIndexNumber: int, IndexNumber: int,
    ProviderIds: readProviderIDs, Path: str, Container: str, RunTimeTicks: num, DateCreated: str, UserData: readUserData,
  });
  if (Array.isArray(raw.MediaSources)) item.MediaSources = raw.MediaSources.flatMap((s) => readMediaSource(s) ?? []);
  return item;
}

/** Header values can't hold these; a quote would end the field early. */
const quote = (s: string) => s.replace(/["\\\r\n]/g, "");

export class JellyfinClient {
  private readonly r: Requester;
  private readonly reach: Requester;
  private readonly base: string;
  private readonly init: RequestInit;
  constructor(private readonly p: { address: string; deviceID: string; token?: string; fetch: typeof fetch; timeoutMs?: number; localNetwork?: boolean }) {
    this.base = p.address.replace(/\/+$/, "");
    this.r = { fetch: p.fetch, service: "Jellyfin", timeoutMs: p.timeoutMs ?? REQUEST_TIMEOUT_MS };
    this.reach = { ...this.r, timeoutMs: Math.min(this.r.timeoutMs, JELLYFIN_REACH_TIMEOUT_MS) };
    this.init = localNetworkInit(p.localNetwork ? "localNetwork" : "direct");
  }

  /** The `Authorization: MediaBrowser …` value native sends; the only place the token goes. */
  authorization(): string {
    const parts = [`Client="${CLIENT_NAME}"`, `Device="Web browser"`, `DeviceId="${quote(this.p.deviceID)}"`, `Version="${CLIENT_VERSION}"`];
    if (this.p.token) parts.push(`Token="${quote(this.p.token)}"`);
    return `MediaBrowser ${parts.join(", ")}`;
  }
  private url(path: string, query: [string, string | undefined][] = []): string {
    const q = new URLSearchParams();
    for (const [k, v] of query) if (v !== undefined) q.append(k, v);
    const s = q.toString();
    return `${this.base}/${path}${s ? `?${s}` : ""}`;
  }
  private headers(json = false): Record<string, string> {
    return { Authorization: this.authorization(), ...(json ? { "Content-Type": "application/json" } : {}) };
  }
  private get<T>(path: string, query?: [string, string | undefined][], signal?: AbortSignal, r = this.r) {
    return requestJSON<T>(r, this.url(path, query), { ...this.init, headers: this.headers() }, signal);
  }
  private post<T>(path: string, body?: unknown) {
    return requestJSON<T>(this.r, this.url(path), {
      ...this.init, method: "POST", headers: this.headers(body !== undefined), body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  // Server and sign-in

  /** The server's name and id. An answer without an id isn't a Jellyfin server (native: it doesn't decode). */
  async publicInfo(signal?: AbortSignal): Promise<{ name: string; serverID: string; version?: string }> {
    const v = await this.get<unknown>("System/Info/Public", undefined, signal);
    if (!isObject(v) || typeof v.Id !== "string") throw new ParseError(this.r.service);
    const out: { name: string; serverID: string; version?: string } = { name: str(v.ServerName)?.trim() || "Jellyfin", serverID: v.Id };
    const version = str(v.Version);
    if (version !== undefined) out.version = version;
    return out;
  }
  private auth(v: unknown): JellyfinAuth {
    const user = isObject(v) && isObject(v.User) ? v.User : undefined;
    if (!isObject(v) || typeof v.AccessToken !== "string" || !user || typeof user.Id !== "string") throw new ParseError(this.r.service);
    return { accessToken: v.AccessToken, userID: user.Id, userName: str(user.Name) ?? "", serverID: str(v.ServerId) ?? str(user.ServerId) ?? "" };
  }
  async signIn(username: string, password: string): Promise<JellyfinAuth> {
    return this.auth(await this.post("Users/AuthenticateByName", { Username: username, Pw: password }));
  }
  async quickConnectEnabled(): Promise<boolean> { return (await this.get<unknown>("QuickConnect/Enabled")) === true; }
  async quickConnectStart(): Promise<{ secret: string; code: string }> {
    const v = await this.post<unknown>("QuickConnect/Initiate");
    if (!isObject(v) || typeof v.Secret !== "string" || typeof v.Code !== "string") throw new ParseError(this.r.service);
    return { secret: v.Secret, code: v.Code };
  }
  /** Jellyfin takes the one-time Quick Connect secret only in the query. It isn't a sign-in: it expires with the code,
   * and is never stored or logged (spec decision 30). */
  async quickConnectApproved(secret: string): Promise<boolean> {
    const v = await this.get<unknown>("QuickConnect/Connect", [["secret", secret]]);
    return isObject(v) && v.Authenticated === true;
  }
  async quickConnectSignIn(secret: string): Promise<JellyfinAuth> {
    return this.auth(await this.post("Users/AuthenticateWithQuickConnect", { Secret: secret }));
  }
  /** Ends this device's session on the server, best effort: never throws. */
  async signOut(): Promise<void> {
    await request(this.r, this.url("Sessions/Logout"), { ...this.init, method: "POST", headers: this.headers() }).catch(() => undefined);
  }

  // Library

  /** The movie and show libraries; the first answer of a library read, so it gets the reach timeout. */
  async views(userID: string, signal?: AbortSignal): Promise<{ id: string; kind: "movies" | "tvshows" }[]> {
    const v = await this.get<unknown>("UserViews", [["userId", userID]], signal, this.reach);
    return list(isObject(v) ? v.Items : undefined).flatMap((i) => {
      if (!isObject(i) || typeof i.Id !== "string" || typeof i.Name !== "string") return [];
      return i.CollectionType === "movies" || i.CollectionType === "tvshows" ? [{ id: i.Id, kind: i.CollectionType }] : [];
    });
  }
  /** Everything of `types` under a library, 500 a request. */
  async items(userID: string, parentID: string, types: string, signal?: AbortSignal): Promise<JellyfinItem[]> {
    const out: JellyfinItem[] = [];
    for (let start = 0; ;) {
      const page = await this.get<unknown>("Items", [
        ["userId", userID], ["parentId", parentID], ["recursive", "true"], ["includeItemTypes", types], ["fields", FIELDS],
        ["enableUserData", "true"], ["sortBy", "SortName"], ["startIndex", String(start)], ["limit", String(PAGE)],
      ], signal);
      const raw = list(isObject(page) ? page.Items : undefined);
      const total = isObject(page) ? int(page.TotalRecordCount) : undefined;
      out.push(...raw.flatMap((i) => readItem(i) ?? []));
      start += raw.length;
      if (raw.length < PAGE || start >= (total ?? Infinity)) return out;
    }
  }
  async item(userID: string, itemID: string, signal?: AbortSignal): Promise<JellyfinItem> {
    const item = readItem(await this.get<unknown>(`Items/${encodeURIComponent(itemID)}`, [["userId", userID]], signal));
    if (!item) throw new ParseError(this.r.service);
    return item;
  }
  /** The intro and credits markers, from one request: the earliest `Intro` with an end after its start, and the latest
   * `Outro` start. A server before 10.10 answers 404: none. */
  async segments(itemID: string): Promise<JellyfinMarkers> {
    let v: unknown;
    try {
      v = await this.get<unknown>(`MediaSegments/${encodeURIComponent(itemID)}`, [["includeSegmentTypes", "Intro"], ["includeSegmentTypes", "Outro"]]);
    } catch (e) {
      if ((e as { status?: number }).status === 404) return {};
      throw e;
    }
    const segments = list(isObject(v) ? v.Items : undefined).flatMap((x) => {
      if (!isObject(x) || typeof x.Type !== "string" || num(x.StartTicks) === undefined) return [];
      const end = num(x.EndTicks);
      return [{ type: x.Type, start: (x.StartTicks as number) / TICKS, end: end === undefined ? undefined : end / TICKS }];
    });
    const intro = segments.filter((x) => x.type === "Intro" && (x.end ?? 0) > x.start).sort((a, b) => a.start - b.start)[0];
    const outros = segments.filter((x) => x.type === "Outro").map((x) => x.start);
    const out: JellyfinMarkers = {};
    if (intro) out.intro = { start: intro.start, end: intro.end! };
    if (outros.length > 0) out.creditsStart = Math.max(...outros);
    return out;
  }

  // Watch state

  async report(kind: "Playing" | "Progress" | "Stopped", b: { itemID: string; mediaSourceID?: string; playSessionID: string; seconds: number; paused?: boolean }): Promise<void> {
    const path = kind === "Playing" ? "Sessions/Playing" : `Sessions/Playing/${kind}`;
    const body: Record<string, unknown> = { ItemId: b.itemID, PositionTicks: Math.max(0, Math.floor(b.seconds)) * TICKS, PlaySessionId: b.playSessionID };
    if (b.mediaSourceID) body.MediaSourceId = b.mediaSourceID;
    if (b.paused !== undefined) body.IsPaused = b.paused;
    // The stop is sent as the page closes: keepalive lets it finish.
    await request(this.r, this.url(path), { ...this.init, method: "POST", headers: this.headers(true), body: JSON.stringify(body), keepalive: kind === "Stopped" });
  }
  async setPlayed(userID: string, itemID: string, played: boolean): Promise<void> {
    await request(this.r, this.url(`UserPlayedItems/${encodeURIComponent(itemID)}`, [["userId", userID]]), {
      ...this.init, method: played ? "POST" : "DELETE", headers: this.headers(),
    });
  }

  // Addresses: none carries the token; the player and readers send `authorization()` as a header.

  /** An HLS transcode (H.264/AAC; Jellyfin copies streams that already match). */
  hlsURL(itemID: string, mediaSourceID: string | undefined, playSessionID: string): string {
    return this.url(`Videos/${encodeURIComponent(itemID)}/master.m3u8`, [
      ["mediaSourceId", mediaSourceID], ["videoCodec", "h264"], ["audioCodec", "aac"], ["playSessionId", playSessionID],
    ]);
  }
  /** The original file, as stored. */
  originalURL(itemID: string, mediaSourceID?: string): string {
    return this.url(`Videos/${encodeURIComponent(itemID)}/stream`, [["static", "true"], ["mediaSourceId", mediaSourceID]]);
  }
  subtitleURL(itemID: string, mediaSourceID: string, index: number): string {
    return this.url(`Videos/${encodeURIComponent(itemID)}/${encodeURIComponent(mediaSourceID)}/Subtitles/${index}/0/Stream.vtt`);
  }
  /** The text of a subtitle stream, as WebVTT. */
  async subtitleText(itemID: string, mediaSourceID: string, index: number): Promise<string> {
    return requestText(this.r, this.subtitleURL(itemID, mediaSourceID, index), { ...this.init, headers: this.headers() });
  }
  /** A fetch for this server's own addresses with the header added (other hosts get the request untouched). */
  readerFetch(): typeof fetch {
    return (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      const headers = new Headers(input instanceof Request ? input.headers : undefined);
      new Headers(init?.headers).forEach((v, k) => headers.set(k, v));
      const ours = url === this.base || url.startsWith(`${this.base}/`);
      if (ours) headers.set("Authorization", this.authorization());
      return this.p.fetch(input, { ...(ours ? this.init : {}), ...init, headers, credentials: "omit" });
    };
  }
}
