import { describe, expect, it } from "vitest";
import type { LibraryEntry } from "../../library";
import { memoryLocalStorage } from "../../testStorage";
import { nativeSourceID, webIDOf } from "../sourceID";
import type { JellyfinServer } from "../store";
import { JellyfinClient, type JellyfinItem } from "./client";
import { jellyfinItems, JellyfinSource } from "./source";
// fakeJellyfin(): a fetch answering System/Info/Public, UserViews, Items (Movie,Episode and Series), Items/{id},
// MediaSegments/{id}, Sessions/Playing[/Progress|/Stopped], UserPlayedItems/{id}; it records requests.
import { fakeJellyfin } from "./testServer";

const server: JellyfinServer = { serverID: "s1", name: "Home", address: "https://jf.example.com", userID: "u1", userName: "alex" };
const make = (fetch: typeof globalThis.fetch) => new JellyfinSource({ server, token: "T", deviceID: "d", fetch, localNetwork: false });
const entry = (itemID: string, o: { mediaSourceID?: string; serverID?: string } = {}): LibraryEntry => ({
  id: -1, name: "x.mkv", startFrom: 0,
  source: { kind: "jellyfin", serverID: o.serverID ?? "s1", itemID, ...(o.mediaSourceID ? { mediaSourceID: o.mediaSourceID } : {}), fileKey: "-1" },
});
const paths = (srv: ReturnType<typeof fakeJellyfin>) => srv.requests.map((r) => `${r.method} ${r.path}`);

describe("Jellyfin source", () => {
  it("reads movies and episodes with their TMDB ids and watch state", async () => {
    memoryLocalStorage();
    const srv = fakeJellyfin();
    const s = new JellyfinSource({ server: { serverID: "s1", name: "Home", address: "https://jf.example.com", userID: "u1", userName: "alex" }, token: "T", deviceID: "d", fetch: srv.fetch, localNetwork: false });
    const read = await s.libraryRead(new AbortController().signal);
    expect(read.complete).toBe(true);
    const arrival = read.items.find((i) => i.known?.tmdbID === 329865)!;
    expect(arrival.entry.id).toBe(webIDOf(await nativeSourceID("jf:s1:movie-1")));
    expect(arrival.entry.name).toBe("Arrival (2016).mkv");
    const ep = read.items.find((i) => i.known?.kind === "tv")!;
    expect(ep.known).toEqual({ tmdbID: 82728, kind: "tv", season: 1, episode: 2 });
    expect(ep.progress).toEqual({ seconds: 615, played: false, lastPlayedAt: Date.parse("2026-11-20T20:00:00.000Z") });
  });
  it("one MediaSegments request answers both markers", async () => {
    const srv = fakeJellyfin();
    const s = new JellyfinSource({ server: { serverID: "s1", name: "Home", address: "https://jf.example.com", userID: "u1", userName: "alex" }, token: "T", deviceID: "d", fetch: srv.fetch, localNetwork: false });
    expect(await s.introRange("ep-2")).toEqual({ start: 15, end: 45 });
    expect(await s.creditsStart("ep-2")).toBe(370);
    expect(srv.requests.filter((r) => r.path.startsWith("/MediaSegments/"))).toHaveLength(1);
  });
  it("is a Jellyfin source with markers and transcoding", () => {
    const s = make(fakeJellyfin().fetch);
    expect([s.key, s.kind, s.displayName, s.canTranscode, s.canHaveMarkers]).toEqual(["jf:s1", "jellyfin", "Home", true, true]);
  });
  it("every entry: its id, file details and the server's reference", async () => {
    memoryLocalStorage();
    const read = await make(fakeJellyfin().fetch).libraryRead(new AbortController().signal);
    expect(read.items.map((i) => i.entry.name)).toEqual(["Arrival (2016).mkv", "Home Video.mp4", "Bluey S01E02.mkv", "Bluey S01E03.mkv"]);
    for (const [i, id] of ["movie-1", "movie-2", "ep-2", "ep-3"].entries()) {
      const native = await nativeSourceID(`jf:s1:${id}`);
      expect(read.items[i]!.entry.id).toBe(webIDOf(native));
      expect(read.items[i]!.entry.source).toMatchObject({ kind: "jellyfin", serverID: "s1", itemID: id, fileKey: native.toString() });
    }
    expect(read.items[0]!.entry).toEqual({
      id: webIDOf(await nativeSourceID("jf:s1:movie-1")), name: "Arrival (2016).mkv", size: 2_100_000_000, createdAt: "2026-11-01T10:00:00",
      startFrom: 0, duration: 696,
      source: { kind: "jellyfin", serverID: "s1", itemID: "movie-1", mediaSourceID: "movie-1", container: "mkv", videoCodec: "h264", audioCodec: "aac", fileKey: (await nativeSourceID("jf:s1:movie-1")).toString() },
    });
    expect(read.items[0]!.known).toEqual({ tmdbID: 329865, kind: "movie" });
    expect(read.items[1]!.known).toBeUndefined();
    // Native: an episode's folder is its series' name; a movie has none.
    expect(read.items[2]!.entry).toMatchObject({ folderName: "Bluey", startFrom: 615 });
    expect(read.items[0]!.entry.folderName).toBeUndefined();
    expect(read.items[1]!.progress).toEqual({ seconds: 0, played: false });
  });
  it("an episode whose series has no TMDB id has no match", async () => {
    const items: JellyfinItem[] = [{ Id: "e", Name: "E", Type: "Episode", SeriesId: "x", ParentIndexNumber: 1, IndexNumber: 1 }];
    memoryLocalStorage();
    const out = await jellyfinItems("s1", items, new Map([["x", { Id: "x", Name: "X", Type: "Series" }]]));
    expect(out[0]!.known).toBeUndefined();
  });
  it("items without a name or type are skipped (native doesn't decode them)", async () => {
    memoryLocalStorage();
    const out = await jellyfinItems("s1", [{ Id: "a", Type: "Movie" }, { Id: "b", Name: "B" }, { Id: "c", Name: "C", Type: "Movie" }], new Map());
    expect(out.map((i) => i.entry.name)).toEqual(["C"]);
  });
  it("the file name: the path's last part, else the title and container (mp4 first)", async () => {
    memoryLocalStorage();
    const out = await jellyfinItems("s1", [
      { Id: "1", Name: "Film", Type: "Movie", MediaSources: [{ Id: "m", Container: "mov,mp4,m4a,3gp,3g2,mj2" }] },
      { Id: "2", Name: "Film", Type: "Movie", MediaSources: [{ Id: "m", Container: "mkv" }] },
      { Id: "3", Name: "Film", Type: "Movie", Path: "/media/a/b.avi" },
      { Id: "4", Name: "Film", Type: "Movie", Path: "D:\\media\\c.mkv" },
      { Id: "5", Name: "Film", Type: "Movie" },
    ], new Map());
    expect(out.map((i) => i.entry.name)).toEqual(["Film.mp4", "Film.mkv", "b.avi", "c.mkv", "Film"]);
  });
  it("reads a view that fails as a failure (the update keeps the last entries)", async () => {
    const s = make(async () => new Response("", { status: 500 }));
    await expect(s.libraryRead(new AbortController().signal)).rejects.toThrow("Jellyfin answered 500.");
  });
  it("stream: HLS with the header, the token never in the URL", async () => {
    const s = make(fakeJellyfin().fetch);
    const stream = await s.stream(entry("ep-2", { mediaSourceID: "ep-2" }));
    expect(stream.type).toBe("hls");
    if (stream.type !== "hls") return;
    expect(stream.url).toMatch(/^https:\/\/jf\.example\.com\/Videos\/ep-2\/master\.m3u8\?mediaSourceId=ep-2&videoCodec=h264&audioCodec=aac&playSessionId=[0-9a-f-]{36}$/);
    expect(stream.headers).toEqual({ Authorization: 'MediaBrowser Client="Putio and Chill", Device="Web browser", DeviceId="d", Version="5.0", Token="T"' });
  });
  it("reports go to the right calls with one session per playback", async () => {
    const srv = fakeJellyfin();
    const s = make(srv.fetch);
    const e = entry("ep-2", { mediaSourceID: "ms" });
    await s.report({ type: "started", seconds: 5 }, e);
    await s.report({ type: "progress", seconds: 30, paused: true }, e);
    await s.report({ type: "stopped", seconds: 40 }, e);
    await s.report({ type: "played" }, e);
    await s.report({ type: "progress", seconds: 1, paused: false }, e);
    expect(paths(srv)).toEqual(["POST /Sessions/Playing", "POST /Sessions/Playing/Progress", "POST /Sessions/Playing/Stopped", "POST /UserPlayedItems/ep-2"]);
    const bodies = srv.requests.map((r) => r.body as Record<string, unknown>);
    expect(bodies[0]).toMatchObject({ ItemId: "ep-2", MediaSourceId: "ms", PositionTicks: 50_000_000 });
    expect(bodies[1]).toMatchObject({ IsPaused: true, PositionTicks: 300_000_000 });
    expect(bodies[1]!.PlaySessionId).toBe(bodies[0]!.PlaySessionId);
    expect(bodies[2]!.PlaySessionId).toBe(bodies[0]!.PlaySessionId);
    expect(srv.requests[3]!.query.get("userId")).toBe("u1");
  });
  it("the transcode and the reports share one session; the next play gets a new one", async () => {
    const srv = fakeJellyfin();
    const s = make(srv.fetch);
    const e = entry("ep-2");
    const stream = await s.stream(e);
    const session = new URL(stream.url).searchParams.get("playSessionId");
    await s.report({ type: "started", seconds: 0 }, e);
    await s.report({ type: "stopped", seconds: 10 }, e);
    expect(srv.requests.map((r) => (r.body as { PlaySessionId?: string }).PlaySessionId)).toEqual([session, session]);
    expect(new URL((await s.stream(e)).url).searchParams.get("playSessionId")).not.toBe(session);
  });
  it("progress without a session is dropped", async () => {
    const srv = fakeJellyfin();
    await make(srv.fetch).report({ type: "progress", seconds: 3, paused: false }, entry("ep-2"));
    expect(srv.requests).toEqual([]);
  });
  it("reports survive a failing server, a down server and foreign entries", async () => {
    for (const f of [async () => new Response("", { status: 500 }), async () => { throw new TypeError("down"); }] as (typeof fetch)[]) {
      const s = make(f);
      await expect(s.report({ type: "started", seconds: 0 }, entry("ep-2"))).resolves.toBeUndefined();
      await expect(s.report({ type: "played" }, entry("ep-2"))).resolves.toBeUndefined();
      await expect(s.report({ type: "stopped", seconds: 9 }, entry("ep-2"))).resolves.toBeUndefined();
    }
    const srv = fakeJellyfin();
    await make(srv.fetch).report({ type: "started", seconds: 0 }, entry("ep-2", { serverID: "other" }));
    await make(srv.fetch).report({ type: "played" }, { id: 5, name: "a.mkv", startFrom: 0 });
    expect(srv.requests).toEqual([]);
  });
  it("foreign entries are refused", async () => {
    const s = make(fakeJellyfin().fetch);
    await expect(s.stream({ id: 5, name: "a.mkv", startFrom: 0 })).rejects.toThrow();
    await expect(s.position(entry("ep-2", { serverID: "other" }), new AbortController().signal)).rejects.toThrow();
    await expect(s.subtitles(entry("ep-2", { serverID: "other" }))).rejects.toThrow();
  });
  it("the position and played mark from the item", async () => {
    const srv = fakeJellyfin();
    expect(await make(srv.fetch).position(entry("ep-2"), new AbortController().signal)).toEqual({ seconds: 615, played: false, lastPlayedAt: Date.parse("2026-11-20T20:00:00Z") });
    expect(srv.requests[0]!.path).toBe("/Items/ep-2");
    expect(srv.requests[0]!.query.get("userId")).toBe("u1");
  });
  it("the position read stops with the caller's signal", async () => {
    const hang: typeof fetch = (_u, init) => new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
    const c = new AbortController();
    const p = make(hang).position(entry("ep-2"), c.signal);
    c.abort();
    expect((await p.catch((e) => e)).name).toBe("AbortError");
  });
  it("subtitles: the item's text streams, and their text with the header", async () => {
    const srv = fakeJellyfin();
    const s = make(srv.fetch);
    expect(await s.subtitles(entry("ep-2"))).toEqual([{ id: "2", language: "eng", title: "English - SRT - External", forced: false, sdh: false, embedded: false }]);
    expect(await s.subtitleText(entry("ep-2"), "2")).toContain("WEBVTT");
    expect(srv.requests.at(-1)!.path).toBe("/Videos/ep-2/ep-2/Subtitles/2/0/Stream.vtt");
    expect(await s.subtitles(entry("movie-1"))).toEqual([]);
  });
  it("subtitles: native's title order, image streams left out", async () => {
    const item = {
      Id: "x", Name: "X", Type: "Movie",
      MediaSources: [{ Id: "m", MediaStreams: [
        { Type: "Subtitle", Index: 3, Language: "fra", Title: "Français SDH", DisplayTitle: "French", IsHearingImpaired: true, IsForced: true, IsExternal: false, IsTextSubtitleStream: true },
        { Type: "Subtitle", Index: 4, Language: "", IsTextSubtitleStream: true },
        { Type: "Subtitle", Index: 5, Language: "eng", Codec: "PGSSUB", IsTextSubtitleStream: false },
        { Type: "Subtitle", Language: "deu", IsTextSubtitleStream: true },
      ] }],
    };
    const s = make(async () => new Response(JSON.stringify(item)));
    expect(await s.subtitles(entry("x"))).toEqual([
      { id: "3", language: "fra", title: "Français SDH", forced: true, sdh: true, embedded: true },
      { id: "4", title: "Subtitle", forced: false, sdh: false, embedded: true },
    ]);
  });
  it("chapters: the original file, read with the header and the caller's Range", async () => {
    const seen: Request[] = [];
    const srv = fakeJellyfin();
    const s = make(async (input, init) => { seen.push(new Request(input as string, init)); return srv.fetch(input, init); });
    const access = (await s.rangeRead(entry("movie-1", { mediaSourceID: "movie-1" })))!;
    const url = await access.originalURL();
    expect(url).toBe(new JellyfinClient({ address: "https://jf.example.com", deviceID: "d", fetch }).originalURL("movie-1", "movie-1"));
    const res = await access.fetch(url, { headers: { Range: "bytes=0-15" } });
    expect(res.status).toBe(206);
    expect(seen[0]!.headers.get("range")).toBe("bytes=0-15");
    expect(seen[0]!.headers.get("authorization")).toContain('Token="T"');
  });
  it("chapters: the header never goes to another host", async () => {
    const seen: Request[] = [];
    const s = make(async (input, init) => { seen.push(new Request(input as string, init)); return new Response(""); });
    const access = (await s.rangeRead(entry("movie-1")))!;
    await access.fetch("https://elsewhere.example.com/x", { headers: { Range: "bytes=0-1" } });
    expect(seen[0]!.headers.get("authorization")).toBeNull();
  });
  it("markers for an item without segments are none", async () => {
    const s = make(fakeJellyfin().fetch);
    expect(await s.introRange("movie-1")).toBeUndefined();
    expect(await s.creditsStart("movie-1")).toBeUndefined();
  });
});
