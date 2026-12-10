import { afterEach, describe, expect, it, vi } from "vitest";
import type { LibraryEntry } from "../../library";
import { memoryLocalStorage } from "../../testStorage";
import { nativeSourceID, webIDOf } from "../sourceID";
import type { PlexServerRecord } from "../store";
import { PlexServerClient, type PlexMetadata } from "./client";
import { plexItems, PlexSource } from "./source";
// fakePlex(): a fetch answering identity (tokenless), library/sections, sections/{key}/all, library/metadata/{rk}
// (streams; markers with includeMarkers=1), :/timeline, :/scrobble, the transcode stop, streams and parts; it records
// requests. Movies: Inside Out (501, tmdb://150540), Home Video (502); TV Shows: Bluey (700, tmdb://82728) S01E04 (704).
import { fakePlex } from "./testServer";

const LAN = "https://192-168-1-20.abc.plex.direct:32400";
const HTTP_LAN = "http://192.168.1.20:32400";
const WAN = "https://203-0-113-5.abc.plex.direct:32400";
const RELAY = "https://relay.abc.plex.direct:8443";

const record = (o: Partial<PlexServerRecord> = {}): PlexServerRecord => ({
  serverID: "m1", name: "Living Room", isHidden: false, connections: [{ uri: LAN, isLocal: true, isRelay: false }], ...o,
});
function make(srv: { fetch: typeof fetch }, o: { record?: PlexServerRecord; onConnection?: (u: string | undefined) => void; protocol?: string } = {}) {
  return new PlexSource({
    record: o.record ?? record({ connection: LAN }), token: "T", deviceID: "d", fetch: srv.fetch, page: { protocol: o.protocol ?? "https:" },
    localNetworkAccess: false, ...(o.onConnection ? { onConnection: o.onConnection } : {}),
  });
}
const entry = (ratingKey: string, o: { serverID?: string; videoCodec?: string; duration?: number; partKey?: string } = {}): LibraryEntry => ({
  id: -1, name: "x.mkv", startFrom: 0, ...(o.duration === undefined ? { duration: 600 } : o.duration > 0 ? { duration: o.duration } : {}),
  source: { kind: "plex", serverID: o.serverID ?? "m1", ratingKey, videoCodec: o.videoCodec ?? "h264", ...(o.partKey ? { partKey: o.partKey } : {}), fileKey: "-1" },
});
const calls = (srv: ReturnType<typeof fakePlex>) => srv.requests.filter((r) => r.path !== "/identity");
const signal = () => new AbortController().signal;

afterEach(() => { vi.useRealTimers(); });

describe("Plex source", () => {
  it("is a Plex source with markers and transcoding", () => {
    const s = make(fakePlex());
    expect([s.key, s.kind, s.displayName, s.canTranscode, s.canHaveMarkers]).toEqual(["px:m1", "plex", "Living Room", true, true]);
  });

  it("reads movies and episodes with their TMDB ids and the server's watch state", async () => {
    memoryLocalStorage();
    const srv = fakePlex();
    const read = await make(srv).libraryRead(signal());
    expect(read.complete).toBe(true);
    expect(read.items.map((i) => i.entry.name)).toEqual(["Inside Out (2015).mp4", "Home Video.mkv", "Bluey S01E04.mkv"]);
    const native = await nativeSourceID("px:m1:501");
    expect(read.items[0]).toEqual({
      entry: {
        id: webIDOf(native), name: "Inside Out (2015).mp4", size: 1_500_000_000, createdAt: new Date(1_762_000_000_000).toISOString().slice(0, 19),
        startFrom: 600, duration: 5700,
        source: { kind: "plex", serverID: "m1", ratingKey: "501", partKey: "/library/parts/601/1762000000/file.mp4", container: "mp4", videoCodec: "h264", audioCodec: "aac", fileKey: native.toString() },
      },
      known: { tmdbID: 150540, kind: "movie" },
      progress: { seconds: 600, played: false, lastPlayedAt: 1_763_000_000_000 },
    });
    expect(read.items[1]!.known).toBeUndefined();
    expect(read.items[1]!.progress).toEqual({ seconds: 0, played: true });
    const ep = read.items[2]!;
    expect(ep.entry.id).toBe(webIDOf(await nativeSourceID("px:m1:704")));
    expect(ep.known).toEqual({ tmdbID: 82728, kind: "tv", season: 1, episode: 4 });
    expect(ep.entry.folderName).toBe("Bluey");
    expect(read.items[0]!.entry.folderName).toBeUndefined();
    expect(ep.progress).toEqual({ seconds: 0, played: true, lastPlayedAt: 1_763_600_000_000 });
    // Shows aren't videos; music isn't read.
    expect(calls(srv).map((r) => `${r.path}?${r.query.get("type") ?? ""}`)).toEqual([
      "/library/sections?", "/library/sections/1/all?1", "/library/sections/2/all?2", "/library/sections/2/all?4",
    ]);
    expect(calls(srv).every((r) => r.token === "T")).toBe(true);
  });

  it("items: an episode whose show has no TMDB id has no match; odd file names", async () => {
    memoryLocalStorage();
    const ep: PlexMetadata = { ratingKey: "9", type: "episode", title: "E", grandparentRatingKey: "x", parentIndex: 1, index: 1 };
    expect((await plexItems("m1", [ep], new Map()))[0]!.known).toBeUndefined();
    const out = await plexItems("m1", [
      { ratingKey: "1", type: "movie", title: "Film", Media: [{ Part: [{ file: "D:\\media\\c.mkv" }] }] },
      { ratingKey: "2", type: "movie", title: "Film", Media: [{ container: "mov,mp4" }] },
      { ratingKey: "3", type: "movie", title: "Film" },
      { ratingKey: "4", type: "movie", title: "Film", Media: [{ container: "mkv", Part: [{ key: "/k", Stream: [{ streamType: 1, codec: "hevc" }, { streamType: 2, codec: "dts" }] }] }] },
    ], new Map());
    expect(out.map((i) => i.entry.name)).toEqual(["c.mkv", "Film.mov", "Film", "Film.mkv"]);
    // Without codecs on the Media, the Part's streams say (native).
    expect(out[3]!.entry.source).toMatchObject({ videoCodec: "hevc", audioCodec: "dts", partKey: "/k" });
  });

  it("a library read that fails with an answer is a failure, without another address tried", async () => {
    const srv = fakePlex({ failing: (p) => (p === "/library/sections" ? 500 : undefined) });
    const s = make(srv, { record: record({ connections: [{ uri: LAN, isLocal: true, isRelay: false }, { uri: WAN, isLocal: false, isRelay: false }], connection: LAN }) });
    await expect(s.libraryRead(signal())).rejects.toThrow("Plex answered 500.");
    expect(srv.requests.some((r) => r.host !== new URL(LAN).host)).toBe(false);
  });

  it("the first answer of a library read times out after 8000 ms", async () => {
    vi.useFakeTimers();
    const hang: typeof fetch = (_u, init) => new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
    const client = new PlexServerClient({ uri: LAN, token: "T", deviceID: "d", fetch: hang });
    const read = client.sections().catch((e: Error) => e);
    await vi.advanceTimersByTimeAsync(7999);
    let settled = false;
    void read.then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(String(await read)).toBe("TimeoutError: Plex took too long.");
  });

  it("the address that worked is told, and the read goes there", async () => {
    memoryLocalStorage();
    const srv = fakePlex({ down: [new URL(HTTP_LAN).host] });
    const seen: (string | undefined)[] = [];
    const s = make(srv, {
      protocol: "http:", onConnection: (u) => seen.push(u),
      record: record({ connections: [{ uri: RELAY, isLocal: false, isRelay: true }, { uri: WAN, isLocal: false, isRelay: false }, { uri: HTTP_LAN, isLocal: true, isRelay: false }] }),
    });
    expect((await s.libraryRead(signal())).items).toHaveLength(3);
    expect(seen).toEqual([WAN]);
    expect(srv.requests.filter((r) => r.path === "/identity").map((r) => r.host)).toEqual([new URL(HTTP_LAN).host, new URL(WAN).host]);
    expect(srv.requests.filter((r) => r.path === "/identity").every((r) => r.token === null)).toBe(true);
    expect(srv.requests.filter((r) => r.path === "/library/sections").every((r) => r.host === new URL(WAN).host)).toBe(true);
  });

  it("a remembered address that stopped answering is replaced and the read tried once more", async () => {
    memoryLocalStorage();
    const srv = fakePlex({ down: [new URL(LAN).host] });
    const seen: (string | undefined)[] = [];
    const s = make(srv, { onConnection: (u) => seen.push(u), record: record({ connections: [{ uri: LAN, isLocal: true, isRelay: false }, { uri: WAN, isLocal: false, isRelay: false }], connection: LAN }) });
    expect((await s.libraryRead(signal())).items).toHaveLength(3);
    expect(seen).toEqual([WAN]);
  });

  it("plain-http addresses are left out where this page can't reach them", async () => {
    const srv = fakePlex();
    const s = make(srv, { record: record({ connections: [{ uri: HTTP_LAN, isLocal: true, isRelay: false }], connection: HTTP_LAN }) });
    await expect(s.libraryRead(signal())).rejects.toThrow("Couldn't reach Plex.");
    expect(srv.requests).toEqual([]);
  });

  it("stream: HLS with the token header, native's address, one session per playback", async () => {
    const srv = fakePlex();
    const s = make(srv);
    const stream = await s.stream(entry("501"));
    expect(stream.type).toBe("hls");
    if (stream.type !== "hls") return;
    expect(stream.headers).toEqual({ "X-Plex-Token": "T" });
    expect(new URL(stream.url).searchParams.has("X-Plex-Token")).toBe(false);
    const session = new URL(stream.url).searchParams.get("session")!;
    expect(session).toMatch(/^[0-9a-f-]{36}$/);
    const client = new PlexServerClient({ uri: LAN, token: "T", deviceID: "d", fetch: srv.fetch });
    expect(stream.url).toBe(client.hlsURL({ key: "/library/metadata/501", session, directStreamVideo: true, relay: false }));
    expect(new URL((await s.stream(entry("501"))).url).searchParams.get("session")).toBe(session);
    await s.report({ type: "stopped", seconds: 10 }, entry("501"));
    expect(new URL((await s.stream(entry("501"))).url).searchParams.get("session")).not.toBe(session);
  });

  it("stream: when no address can be had, no playback is opened and later progress is dropped", async () => {
    const srv = fakePlex({ down: [new URL(LAN).host] });
    const s = make(srv, { record: record() });
    await expect(s.stream(entry("501"))).rejects.toThrow("Couldn't reach Plex.");
    const before = srv.requests.length;
    await s.report({ type: "progress", seconds: 30, paused: false }, entry("501"));
    expect(srv.requests.length).toBe(before);
  });
  it("stream: other video is transcoded; over the relay the stream is capped", async () => {
    const s = make(fakePlex());
    const hevc = await s.stream(entry("502", { videoCodec: "hevc" }));
    expect(new URL(hevc.url).searchParams.get("directStream")).toBe("0");
    expect(new URL((await s.stream(entry("501", { videoCodec: "AVC1" }))).url).searchParams.get("directStream")).toBe("1");
    expect(new URL(hevc.url).searchParams.has("maxVideoBitrate")).toBe(false);
    const relayed = make(fakePlex(), { record: record({ connections: [{ uri: RELAY, isLocal: false, isRelay: true }], connection: RELAY }) });
    const u = new URL((await relayed.stream(entry("501"))).url);
    expect(u.origin).toBe(RELAY);
    expect([u.searchParams.get("maxVideoBitrate"), u.searchParams.get("videoResolution")]).toEqual(["2000", "1280x720"]);
  });

  it("reports: timelines, the stop ends the transcode, the scrobble once", async () => {
    const srv = fakePlex();
    const s = make(srv);
    const e = entry("501", { duration: 888 });
    const stream = await s.stream(e);
    const session = new URL(stream.url).searchParams.get("session");
    await s.report({ type: "started", seconds: 5 }, e);
    await s.report({ type: "progress", seconds: 30, paused: true }, e);
    await s.report({ type: "progress", seconds: 31, paused: false }, e);
    await s.report({ type: "played" }, e);
    await s.report({ type: "played" }, e);
    await s.report({ type: "stopped", seconds: 40 }, e);
    await s.report({ type: "progress", seconds: 41, paused: false }, e);
    const r = calls(srv);
    expect(r.map((x) => x.path)).toEqual(["/:/timeline", "/:/timeline", "/:/timeline", "/:/scrobble", "/:/timeline", "/video/:/transcode/universal/stop"]);
    const timelines = r.filter((x) => x.path === "/:/timeline").map((x) => Object.fromEntries(x.query));
    expect(timelines.map((t) => t.state)).toEqual(["playing", "paused", "playing", "stopped"]);
    expect(timelines.map((t) => t.time)).toEqual(["5000", "30000", "31000", "40000"]);
    expect(timelines.every((t) => t.duration === "888000" && t.ratingKey === "501" && t.key === "/library/metadata/501")).toBe(true);
    expect(timelines.every((t) => t["X-Plex-Session-Identifier"] === session)).toBe(true);
    expect(r[3]!.query.get("key")).toBe("501");
    expect(r[5]!.query.get("session")).toBe(session);
    expect(r.every((x) => x.token === "T")).toBe(true);
  });

  it("reports for a play without a stream asked: no session, no stop; unknown duration left out", async () => {
    const srv = fakePlex();
    const s = make(srv);
    await s.report({ type: "started", seconds: 0 }, entry("501", { duration: 0 }));
    await s.report({ type: "stopped", seconds: 9 }, entry("501", { duration: 0 }));
    expect(calls(srv).map((x) => x.path)).toEqual(["/:/timeline", "/:/timeline"]);
    expect(calls(srv).every((x) => !x.query.has("X-Plex-Session-Identifier") && !x.query.has("duration"))).toBe(true);
  });

  it("no scrobble once a timeline reached 90%; the stop then sends the real last position", async () => {
    const srv = fakePlex();
    const s = make(srv);
    const e = entry("501", { duration: 888 });
    await s.report({ type: "started", seconds: 0 }, e);
    await s.report({ type: "progress", seconds: 800, paused: false }, e); // 90.1%
    await s.report({ type: "played" }, e);
    await s.report({ type: "stopped", seconds: 0 }, e); // watched to the end: the player says 0
    const r = calls(srv);
    expect(r.map((x) => x.path)).toEqual(["/:/timeline", "/:/timeline", "/:/timeline"]);
    expect(r[2]!.query.get("state")).toBe("stopped");
    expect(r[2]!.query.get("time")).toBe("800000");
  });

  it("scrobbles when the last timeline was short of 90%, or the server refused it; a rewatch scrobbles again", async () => {
    const short = fakePlex();
    const a = make(short);
    await a.report({ type: "started", seconds: 0 }, entry("501", { duration: 888 }));
    await a.report({ type: "progress", seconds: 790, paused: false }, entry("501", { duration: 888 }));
    await a.report({ type: "played" }, entry("501", { duration: 888 }));
    await a.report({ type: "stopped", seconds: 880 }, entry("501", { duration: 888 }));
    await a.report({ type: "started", seconds: 0 }, entry("501", { duration: 888 }));
    await a.report({ type: "played" }, entry("501", { duration: 888 }));
    expect(calls(short).filter((x) => x.path === "/:/scrobble")).toHaveLength(2);
    const refused = fakePlex({ failing: (p) => (p === "/:/timeline" ? 500 : undefined) });
    const b = make(refused);
    await b.report({ type: "started", seconds: 0 }, entry("501", { duration: 888 }));
    await b.report({ type: "progress", seconds: 850, paused: false }, entry("501", { duration: 888 }));
    await b.report({ type: "played" }, entry("501", { duration: 888 }));
    expect(calls(refused).filter((x) => x.path === "/:/scrobble")).toHaveLength(1);
  });

  it("progress without a playback is dropped; reports survive a failing server and foreign entries", async () => {
    const srv = fakePlex();
    await make(srv).report({ type: "progress", seconds: 3, paused: false }, entry("501"));
    expect(srv.requests).toEqual([]);
    for (const f of [fakePlex({ failing: () => 500 }).fetch, (async () => { throw new TypeError("down"); }) as typeof fetch]) {
      const s = make({ fetch: f });
      await expect(s.report({ type: "started", seconds: 0 }, entry("501"))).resolves.toBeUndefined();
      await expect(s.report({ type: "played" }, entry("501"))).resolves.toBeUndefined();
      await expect(s.report({ type: "stopped", seconds: 9 }, entry("501"))).resolves.toBeUndefined();
    }
    const other = fakePlex();
    await make(other).report({ type: "started", seconds: 0 }, entry("501", { serverID: "other" }));
    await make(other).report({ type: "played" }, { id: 5, name: "a.mkv", startFrom: 0 });
    expect(other.requests).toEqual([]);
  });

  it("foreign entries are refused", async () => {
    const s = make(fakePlex());
    await expect(s.stream({ id: 5, name: "a.mkv", startFrom: 0 })).rejects.toThrow();
    await expect(s.position(entry("501", { serverID: "other" }), signal())).rejects.toThrow();
    await expect(s.subtitles(entry("501", { serverID: "other" }))).rejects.toThrow();
  });

  it("position reads the item's metadata", async () => {
    const srv = fakePlex();
    expect(await make(srv).position(entry("501"), signal())).toEqual({ seconds: 600, played: false, lastPlayedAt: 1_763_000_000_000 });
    expect(calls(srv).map((r) => r.url)).toEqual([`${LAN}/library/metadata/501`]);
  });

  it("subtitles: SRT and WebVTT streams with a key (native), and their text with the header", async () => {
    const srv = fakePlex();
    const s = make(srv);
    expect(await s.subtitles(entry("704"))).toEqual([
      { id: "9001", language: "eng", title: "English (SRT External)", forced: false, sdh: false, embedded: false },
      { id: "9004", language: "spa", title: "Spanish (WEBVTT External)", forced: true, sdh: true, embedded: false },
    ]);
    expect(await s.subtitleText(entry("704"), "9001")).toContain("Hello from Plex");
    const read = srv.requests.at(-1)!;
    expect(read.url).toBe(`${LAN}/library/streams/9001`);
    expect(read.token).toBe("T");
    await expect(s.subtitleText(entry("704"), "9002")).rejects.toThrow();
    expect(await make(fakePlex()).subtitleText(entry("704"), "9004")).toContain("WEBVTT");
    expect(await s.subtitles(entry("501"))).toEqual([]);
  });

  it("one metadata request with markers answers both markers", async () => {
    const srv = fakePlex();
    const s = make(srv);
    expect(await s.introRange("704")).toEqual({ start: 15, end: 45 });
    expect(await s.creditsStart("704")).toBe(370);
    const asked = calls(srv);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.url).toBe(`${LAN}/library/metadata/704?includeMarkers=1`);
    expect(await s.creditsStart("501")).toBeUndefined();
  });

  it("chapters: the original file on the address in use, read with the header; other hosts get none", async () => {
    const srv = fakePlex();
    const s = make(srv);
    const access = (await s.rangeRead(entry("501", { partKey: "/library/parts/601/1762000000/file.mp4" })))!;
    const url = await access.originalURL();
    expect(url).toBe(`${LAN}/library/parts/601/1762000000/file.mp4`);
    const res = await access.fetch(url, { headers: { Range: "bytes=0-15" } });
    expect(res.status).toBe(206);
    expect(srv.requests.at(-1)).toMatchObject({ token: "T", range: "bytes=0-15" });
    await access.fetch("https://elsewhere.example.com/x", { headers: { Range: "bytes=0-1" } }).catch(() => undefined);
    expect(srv.requests.at(-1)).toMatchObject({ host: "elsewhere.example.com", token: null });
    expect(await s.rangeRead(entry("501"))).toBeUndefined();
  });
});
