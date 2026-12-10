import { describe, expect, it } from "vitest";
import { HttpError, ParseError } from "../http";
import { JellyfinClient, ticksToSeconds } from "./client";

function recorder(answers: Record<string, unknown | ((req: Request) => Response)>) {
  const seen: Request[] = [];
  const f: typeof fetch = async (input, init) => {
    const req = new Request(input as string, init);
    seen.push(req);
    const u = new URL(req.url);
    const key = `${req.method} ${u.pathname}`;
    const a = answers[key];
    if (a === undefined) return new Response("", { status: 404 });
    return typeof a === "function" ? (a as (r: Request) => Response)(req) : new Response(JSON.stringify(a), { headers: { "content-type": "application/json" } });
  };
  return { f, seen };
}
const client = (f: typeof fetch, token?: string) => new JellyfinClient({ address: "http://192.168.1.20:8096", deviceID: "dev-1", token, fetch: f });

describe("Jellyfin client", () => {
  it("sends native's header, with the token only in it", async () => {
    const { f, seen } = recorder({ "GET /System/Info/Public": { ServerName: "Home", Id: "s1", Version: "10.10.3" } });
    expect(await client(f, "TOKEN").publicInfo()).toEqual({ name: "Home", serverID: "s1", version: "10.10.3" });
    expect(seen[0]!.headers.get("authorization")).toBe('MediaBrowser Client="Putio and Chill", Device="Web browser", DeviceId="dev-1", Version="5.0", Token="TOKEN"');
    expect(seen[0]!.url).not.toContain("TOKEN");
  });
  it("without a token, the header has none", async () => {
    const { f, seen } = recorder({ "GET /System/Info/Public": { ServerName: "Home", Id: "s1" } });
    await client(f).publicInfo();
    expect(seen[0]!.headers.get("authorization")).toBe('MediaBrowser Client="Putio and Chill", Device="Web browser", DeviceId="dev-1", Version="5.0"');
  });
  it("a server without an id isn't Jellyfin (native: it doesn't decode)", async () => {
    const { f } = recorder({ "GET /System/Info/Public": { ServerName: "Home" } });
    expect(await client(f).publicInfo().catch((e) => e)).toBeInstanceOf(ParseError);
  });
  it("a missing name reads as Jellyfin", async () => {
    const { f } = recorder({ "GET /System/Info/Public": { Id: "s1" } });
    expect(await client(f).publicInfo()).toEqual({ name: "Jellyfin", serverID: "s1" });
  });
  it("signs in by name", async () => {
    const { f, seen } = recorder({ "POST /Users/AuthenticateByName": { AccessToken: "T", User: { Id: "u1", Name: "alex" }, ServerId: "s1" } });
    expect(await client(f).signIn("alex", "pw")).toEqual({ accessToken: "T", userID: "u1", userName: "alex", serverID: "s1" });
    expect(await seen[0]!.json()).toEqual({ Username: "alex", Pw: "pw" });
    expect(seen[0]!.headers.get("content-type")).toBe("application/json");
    expect(seen[0]!.url).not.toContain("pw");
  });
  it("the server id falls back to the user's", async () => {
    const { f } = recorder({ "POST /Users/AuthenticateByName": { AccessToken: "T", User: { Id: "u1", Name: "alex", ServerId: "s9" } } });
    expect((await client(f).signIn("alex", "pw")).serverID).toBe("s9");
  });
  it("a wrong password is a 401", async () => {
    const { f } = recorder({ "POST /Users/AuthenticateByName": () => new Response("", { status: 401 }) });
    const e = await client(f).signIn("alex", "pw").catch((x) => x);
    expect(e).toBeInstanceOf(HttpError);
    expect(e.status).toBe(401);
  });
  it("Quick Connect: enabled, initiate, connect (the one-time secret in the query), sign in", async () => {
    const { f, seen } = recorder({
      "GET /QuickConnect/Enabled": true,
      "POST /QuickConnect/Initiate": { Secret: "SEC", Code: "123456" },
      "GET /QuickConnect/Connect": { Authenticated: true },
      "POST /Users/AuthenticateWithQuickConnect": { AccessToken: "T", User: { Id: "u1", Name: "alex" }, ServerId: "s1" },
    });
    const c = client(f);
    expect(await c.quickConnectEnabled()).toBe(true);
    expect(await c.quickConnectStart()).toEqual({ secret: "SEC", code: "123456" });
    expect(await c.quickConnectApproved("SEC")).toBe(true);
    expect(new URL(seen[2]!.url).searchParams.get("secret")).toBe("SEC");
    expect(await c.quickConnectSignIn("SEC")).toEqual({ accessToken: "T", userID: "u1", userName: "alex", serverID: "s1" });
    expect(await seen[3]!.json()).toEqual({ Secret: "SEC" });
  });
  it("Quick Connect off when the server says anything but true", async () => {
    const { f } = recorder({ "GET /QuickConnect/Enabled": { nope: 1 } });
    expect(await client(f).quickConnectEnabled()).toBe(false);
  });
  it("sign-out posts Sessions/Logout and never throws", async () => {
    const { f, seen } = recorder({});
    await expect(client(f, "T").signOut()).resolves.toBeUndefined();
    expect(`${seen[0]!.method} ${new URL(seen[0]!.url).pathname}`).toBe("POST /Sessions/Logout");
    await expect(client(async () => { throw new TypeError("down"); }, "T").signOut()).resolves.toBeUndefined();
  });
  it("views keep movies and shows; odd entries are skipped", async () => {
    const { f, seen } = recorder({ "GET /UserViews": { Items: [
      { Id: "v1", Name: "Movies", CollectionType: "movies" },
      { Id: "v2", Name: "Shows", CollectionType: "tvshows" },
      { Id: "v3", Name: "Music", CollectionType: "music" },
      { Name: "No id", CollectionType: "movies" },
      7,
    ] } });
    expect(await client(f, "T").views("u1")).toEqual([{ id: "v1", kind: "movies" }, { id: "v2", kind: "tvshows" }]);
    expect(new URL(seen[0]!.url).searchParams.get("userId")).toBe("u1");
  });
  it("reads every page of items", async () => {
    const pages: Request[] = [];
    const { f } = recorder({
      "GET /Items": (req: Request) => {
        pages.push(req);
        const start = Number(new URL(req.url).searchParams.get("startIndex"));
        const n = start === 0 ? 500 : 3;
        return new Response(JSON.stringify({ Items: Array.from({ length: n }, (_, i) => ({ Id: `i${start + i}` })), TotalRecordCount: 503 }));
      },
    });
    expect(await client(f, "T").items("u1", "v1", "Movie,Episode")).toHaveLength(503);
    const q = new URL(pages[0]!.url).searchParams;
    expect(Object.fromEntries(q)).toMatchObject({ userId: "u1", parentId: "v1", recursive: "true", includeItemTypes: "Movie,Episode", fields: "ProviderIds,MediaSources,DateCreated,Path", enableUserData: "true", sortBy: "SortName", startIndex: "0", limit: "500" });
    expect(new URL(pages[1]!.url).searchParams.get("startIndex")).toBe("500");
  });
  it("stops at the total even on a full page", async () => {
    let calls = 0;
    const { f } = recorder({ "GET /Items": () => { calls++; return new Response(JSON.stringify({ Items: Array.from({ length: 500 }, (_, i) => ({ Id: `i${i}` })), TotalRecordCount: 500 })); } });
    expect(await client(f, "T").items("u1", "v1", "Movie")).toHaveLength(500);
    expect(calls).toBe(1);
  });
  it("odd items are skipped, not fatal; odd fields are dropped", async () => {
    const { f } = recorder({ "GET /Items": { Items: [
      { Id: "a", Name: "A", Type: "Movie", RunTimeTicks: "long", ProviderIds: { Tmdb: "5", Imdb: 7 }, UserData: { Played: "yes", PlaybackPositionTicks: 10 } },
      { Name: "no id" },
      null,
      { Id: "b", Name: "B", Type: "Movie", MediaSources: [{ Container: "mkv" }, { Id: "m", Container: "mkv", MediaStreams: [{ Type: "Video", Codec: "h264" }, "x"] }] },
    ], TotalRecordCount: 4 } });
    const items = await client(f, "T").items("u1", "v1", "Movie");
    expect(items).toEqual([
      { Id: "a", Name: "A", Type: "Movie", ProviderIds: { Tmdb: "5" }, UserData: { PlaybackPositionTicks: 10 } },
      { Id: "b", Name: "B", Type: "Movie", MediaSources: [{ Id: "m", Container: "mkv", MediaStreams: [{ Type: "Video", Codec: "h264" }] }] },
    ]);
  });
  it("one item, for its user", async () => {
    const { f, seen } = recorder({ "GET /Items/e1": { Id: "e1", Name: "E", Type: "Episode", UserData: { PlaybackPositionTicks: 600_000_000, Played: false } } });
    expect((await client(f, "T").item("u1", "e1")).UserData).toEqual({ PlaybackPositionTicks: 600_000_000, Played: false });
    expect(new URL(seen[0]!.url).searchParams.get("userId")).toBe("u1");
  });
  it("segments: the earliest intro with an end after its start, the latest outro start; 404 is none", async () => {
    const { f, seen } = recorder({ "GET /MediaSegments/e1": { Items: [
      { Type: "Intro", StartTicks: 450_000_000, EndTicks: 450_000_000 },
      { Type: "Intro", StartTicks: 150_000_000, EndTicks: 450_000_000 },
      { Type: "Outro", StartTicks: 3_000_000_000, EndTicks: 3_100_000_000 },
      { Type: "Outro", StartTicks: 3_700_000_000, EndTicks: 3_900_000_000 },
    ] } });
    expect(await client(f, "T").segments("e1")).toEqual({ intro: { start: 15, end: 45 }, creditsStart: 370 });
    expect(new URL(seen[0]!.url).searchParams.getAll("includeSegmentTypes")).toEqual(["Intro", "Outro"]);
    expect(await client(f, "T").segments("nope")).toEqual({});
  });
  it("segments: other errors are thrown (so sharedMarkers asks again later)", async () => {
    const { f } = recorder({ "GET /MediaSegments/e1": () => new Response("", { status: 500 }) });
    expect(await client(f, "T").segments("e1").catch((e) => e)).toBeInstanceOf(HttpError);
  });
  it("reports in ticks", async () => {
    const { f, seen } = recorder({ "POST /Sessions/Playing/Progress": {} });
    await client(f, "T").report("Progress", { itemID: "e1", mediaSourceID: "m1", playSessionID: "p1", seconds: 61.9, paused: true });
    expect(await seen[0]!.json()).toEqual({ ItemId: "e1", MediaSourceId: "m1", PlaySessionId: "p1", PositionTicks: 610_000_000, IsPaused: true });
  });
  it("start and stop go to their own paths; stop keeps going while the page closes", async () => {
    const { f, seen } = recorder({ "POST /Sessions/Playing": {}, "POST /Sessions/Playing/Stopped": {} });
    await client(f, "T").report("Playing", { itemID: "e1", playSessionID: "p1", seconds: 5 });
    await client(f, "T").report("Stopped", { itemID: "e1", playSessionID: "p1", seconds: 40 });
    expect(seen.map((r) => new URL(r.url).pathname)).toEqual(["/Sessions/Playing", "/Sessions/Playing/Stopped"]);
    expect(await seen[0]!.json()).toEqual({ ItemId: "e1", PlaySessionId: "p1", PositionTicks: 50_000_000 });
    expect(seen[1]!.keepalive).toBe(true);
  });
  it("played and unplayed", async () => {
    const { f, seen } = recorder({ "POST /UserPlayedItems/e1": {}, "DELETE /UserPlayedItems/e1": {} });
    await client(f, "T").setPlayed("u1", "e1", true);
    await client(f, "T").setPlayed("u1", "e1", false);
    expect(seen.map((r) => r.method)).toEqual(["POST", "DELETE"]);
    expect(new URL(seen[0]!.url).searchParams.get("userId")).toBe("u1");
  });
  it("stream addresses carry no token", () => {
    const c = client(async () => new Response(""), "TOKEN");
    expect(c.hlsURL("e1", "m1", "p1")).toBe("http://192.168.1.20:8096/Videos/e1/master.m3u8?mediaSourceId=m1&videoCodec=h264&audioCodec=aac&playSessionId=p1");
    expect(c.originalURL("e1")).toBe("http://192.168.1.20:8096/Videos/e1/stream?static=true");
    expect(c.originalURL("e1", "m1")).toBe("http://192.168.1.20:8096/Videos/e1/stream?static=true&mediaSourceId=m1");
    expect(c.subtitleURL("e1", "m1", 3)).toBe("http://192.168.1.20:8096/Videos/e1/m1/Subtitles/3/0/Stream.vtt");
  });
  it("addresses keep a server path prefix", () => {
    const c = new JellyfinClient({ address: "https://example.com/jellyfin/", deviceID: "d", token: "T", fetch: async () => new Response("") });
    expect(c.originalURL("e1")).toBe("https://example.com/jellyfin/Videos/e1/stream?static=true");
  });
  it("ticks", () => { expect(ticksToSeconds(615_400_0000)).toBe(615); });
});
