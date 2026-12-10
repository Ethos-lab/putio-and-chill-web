import { describe, expect, it } from "vitest";
import { PlexServerClient, plexMarkers, tmdbOfGuids, type PlexMetadata } from "./client";

const PROFILE_EXTRA = "add-transcode-target(type=videoProfile&context=streaming&protocol=hls&container=mpegts&videoCodec=h264&audioCodec=aac)+add-limitation(scope=videoCodec&scopeName=*&type=upperBound&name=video.bitDepth&value=8)";

function server(answer: (url: URL, req: Request) => Response = () => new Response("{}"), uri = "http://192.168.1.20:32400") {
  const seen: Request[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const req = new Request(input as string, init);
    seen.push(req);
    return answer(new URL(req.url), req);
  };
  return { client: new PlexServerClient({ uri, token: "SRVTOKEN", deviceID: "dev-1", fetch }), seen };
}
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });

describe("Plex server client", () => {
  it("identity sends no X-Plex-Token, and reads the machine identifier", async () => {
    const { client, seen } = server(() => json({ MediaContainer: { size: 0, claimed: true, machineIdentifier: "m1", version: "1.41" } }));
    expect(await client.identity()).toBe("m1");
    expect(seen[0]!.url).toBe("http://192.168.1.20:32400/identity");
    expect(seen[0]!.headers.get("x-plex-token")).toBeNull();
    expect(seen[0]!.headers.get("x-plex-client-identifier")).toBe("dev-1");
    expect(new URL(seen[0]!.url).searchParams.get("X-Plex-Token")).toBeNull();
  });
  it("identity without a machine identifier fails", async () => {
    await expect(server(() => json({ MediaContainer: {} })).client.identity()).rejects.toThrow();
  });
  it("every other request carries the server's token in the header", async () => {
    const { client, seen } = server(() => json({ MediaContainer: { Directory: [] } }));
    await client.sections();
    expect(seen[0]!.headers.get("x-plex-token")).toBe("SRVTOKEN");
    expect(seen[0]!.url).not.toContain("SRVTOKEN");
  });
  it("sections: movie and show libraries only, keys loose", async () => {
    const { client, seen } = server(() => json({ MediaContainer: { Directory: [
      { key: "1", type: "movie", title: "Movies" }, { key: 2, type: "show", title: "TV Shows" },
      { key: "3", type: "artist", title: "Music" }, { key: "4", type: "photo", title: "Photos" }, { type: "movie" },
    ] } }));
    expect(await client.sections()).toEqual([{ key: "1", type: "movie" }, { key: "2", type: "show" }]);
    expect(seen[0]!.url).toBe("http://192.168.1.20:32400/library/sections");
  });
  it("all: asks with the type, guids and the page window, and pages until a short page", async () => {
    const rows = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ ratingKey: String(from + i), title: `M${from + i}` }));
    const { client, seen } = server((url) => {
      const start = Number(url.searchParams.get("X-Plex-Container-Start"));
      return json({ MediaContainer: { Metadata: start === 0 ? rows(0, 500) : rows(500, 3) } });
    });
    const items = await client.all("7", 1);
    expect(items).toHaveLength(503);
    expect(seen).toHaveLength(2);
    const first = new URL(seen[0]!.url);
    expect(first.pathname + first.search).toBe("/library/sections/7/all?type=1&includeGuids=1&X-Plex-Container-Start=0&X-Plex-Container-Size=500");
    expect(new URL(seen[1]!.url).searchParams.get("X-Plex-Container-Start")).toBe("500");
  });
  it("all: totalSize decides when the server gives it (native)", async () => {
    const full = { MediaContainer: { size: 500, totalSize: 500, Metadata: Array.from({ length: 500 }, (_, i) => ({ ratingKey: String(i), title: "M" })) } };
    const a = server(() => json(full));
    expect(await a.client.all("1", 1)).toHaveLength(500);
    expect(a.seen).toHaveLength(1);
    const b = server((url) => json(url.searchParams.get("X-Plex-Container-Start") === "0"
      ? { MediaContainer: { totalSize: 3, Metadata: [{ ratingKey: "1", title: "A" }, { ratingKey: "2", title: "B" }] } }
      : { MediaContainer: { totalSize: 3, Metadata: [{ ratingKey: "3", title: "C" }] } }));
    expect((await b.client.all("1", 1)).map((m) => m.ratingKey)).toEqual(["1", "2", "3"]);
    expect(new URL(b.seen[1]!.url).searchParams.get("X-Plex-Container-Start")).toBe("2");
  });
  it("all: entries of an odd shape are skipped but counted for paging", async () => {
    const rows = [{ ratingKey: "1", title: "A" }, ...Array.from({ length: 499 }, () => ({ title: "no key" }))];
    const { client, seen } = server((url) => json(url.searchParams.get("X-Plex-Container-Start") === "0"
      ? { MediaContainer: { totalSize: 501, Metadata: rows } }
      : { MediaContainer: { totalSize: 501, Metadata: [{ ratingKey: 2, title: "B" }] } }));
    expect((await client.all("1", 1)).map((m) => m.ratingKey)).toEqual(["1", "2"]);
    expect(new URL(seen[1]!.url).searchParams.get("X-Plex-Container-Start")).toBe("500");
  });
  it("metadata: the item, with markers when asked", async () => {
    const { client, seen } = server(() => json({ MediaContainer: { Metadata: [{ ratingKey: "102", title: "Sintel", type: "movie", Marker: [{ type: "intro", startTimeOffset: 1000, endTimeOffset: 5000 }] }] } }));
    const m = await client.metadata("102", true);
    expect(m.ratingKey).toBe("102");
    expect(m.Marker).toEqual([{ type: "intro", startTimeOffset: 1000, endTimeOffset: 5000 }]);
    expect(seen[0]!.url).toBe("http://192.168.1.20:32400/library/metadata/102?includeMarkers=1");
    await client.metadata("102");
    expect(seen[1]!.url).toBe("http://192.168.1.20:32400/library/metadata/102");
  });
  it("metadata for a missing item fails", async () => {
    await expect(server(() => json({ MediaContainer: { size: 0 } })).client.metadata("1")).rejects.toThrow();
  });
  it("tmdbOfGuids", () => {
    expect(tmdbOfGuids([{ id: "imdb://tt1" }, { id: "tmdb://329865" }])).toBe(329865);
    expect(tmdbOfGuids([{ id: "imdb://tt1" }])).toBeUndefined();
    expect(tmdbOfGuids(undefined)).toBeUndefined();
    // Native takes the first tmdb guid that is a number.
    expect(tmdbOfGuids([{ id: "tmdb://x" }, { id: "tmdb://12" }])).toBe(12);
  });
  describe("plexMarkers", () => {
    const m = (Marker: PlexMetadata["Marker"]): PlexMetadata => ({ ratingKey: "1", Marker });
    it("the credits marker flagged final wins over a later one", () => {
      expect(plexMarkers(m([{ type: "credits", startTimeOffset: 500_000, final: true }, { type: "credits", startTimeOffset: 600_000 }])).creditsStart).toBe(500);
    });
    it("of two final credits markers, the last one wins (native)", () => {
      expect(plexMarkers(m([
        { type: "credits", startTimeOffset: 500_000, final: true }, { type: "credits", startTimeOffset: 450_000, final: true }, { type: "credits", startTimeOffset: 600_000 },
      ])).creditsStart).toBe(450);
    });
    it("without a final one, the latest start", () => {
      expect(plexMarkers(m([{ type: "credits", startTimeOffset: 600_000 }, { type: "credits", startTimeOffset: 500_000 }])).creditsStart).toBe(600);
    });
    it("the intro is the first with an end after its start; times are ms → s", () => {
      expect(plexMarkers(m([
        { type: "intro", startTimeOffset: 10_000, endTimeOffset: 10_000 }, { type: "intro", startTimeOffset: 15_500, endTimeOffset: 45_000 },
        { type: "intro", startTimeOffset: 1_000, endTimeOffset: 9_000 },
      ])).intro).toEqual({ start: 15.5, end: 45 });
    });
    it("none", () => {
      expect(plexMarkers(m(undefined))).toEqual({});
      expect(plexMarkers(m([{ type: "commercial", startTimeOffset: 1, endTimeOffset: 2 }]))).toEqual({});
    });
  });
  it("timeline: native's query, with the session", async () => {
    const { client, seen } = server(() => new Response(""));
    await client.timeline({ ratingKey: "101", key: "/library/metadata/101", state: "playing", seconds: 61, duration: 596, session: "S" });
    const u = new URL(seen[0]!.url);
    expect(seen[0]!.method).toBe("GET");
    expect(u.pathname).toBe("/:/timeline");
    expect(Object.fromEntries(u.searchParams)).toEqual({
      identifier: "com.plexapp.plugins.library", ratingKey: "101", key: "/library/metadata/101", state: "playing", time: "61000", duration: "596000",
      "X-Plex-Session-Identifier": "S",
    });
    expect(seen[0]!.headers.get("x-plex-token")).toBe("SRVTOKEN");
  });
  it("timeline: no duration when unknown, no session for a direct play", async () => {
    const { client, seen } = server(() => new Response(""));
    await client.timeline({ ratingKey: "1", key: "/library/metadata/1", state: "stopped", seconds: 9, duration: 0 });
    const q = new URL(seen[0]!.url).searchParams;
    expect(q.has("duration")).toBe(false);
    expect(q.has("X-Plex-Session-Identifier")).toBe(false);
  });
  it("scrobble, unscrobble and the transcode stop", async () => {
    const { client, seen } = server(() => new Response(""));
    await client.scrobble("101", true);
    await client.scrobble("101", false);
    await client.stopTranscode("S");
    expect(seen.map((r) => new URL(r.url).pathname)).toEqual(["/:/scrobble", "/:/unscrobble", "/video/:/transcode/universal/stop"]);
    for (const r of seen.slice(0, 2)) expect(Object.fromEntries(new URL(r.url).searchParams)).toEqual({ identifier: "com.plexapp.plugins.library", key: "101" });
    expect(new URL(seen[2]!.url).searchParams.get("session")).toBe("S");
    expect(seen.every((r) => r.headers.get("x-plex-token") === "SRVTOKEN")).toBe(true);
  });
  it("errors name the service and status only", async () => {
    const e = await server(() => new Response("", { status: 500 })).client.sections().catch((x: Error) => x);
    expect(String(e)).toBe("HttpError: Plex answered 500.");
  });
  it("the HLS address is native's, without a token", () => {
    const c = new PlexServerClient({ uri: "https://a.plex.direct:32400", token: "TOKEN", deviceID: "d", fetch: async () => new Response("") });
    const u = new URL(c.hlsURL({ key: "/library/metadata/501", session: "S", directStreamVideo: true, relay: false }));
    expect(u.pathname).toBe("/video/:/transcode/universal/start.m3u8");
    expect(Object.fromEntries(u.searchParams)).toEqual({
      path: "/library/metadata/501", mediaIndex: "0", partIndex: "0", protocol: "hls", fastSeek: "1", directPlay: "0",
      directStream: "1", directStreamAudio: "1", videoCodec: "h264", audioCodec: "aac", session: "S",
      "X-Plex-Session-Identifier": "S", "X-Plex-Product": "Putio and Chill", "X-Plex-Platform": "iOS",
      "X-Plex-Client-Identifier": "d", "X-Plex-Client-Profile-Extra": PROFILE_EXTRA,
    });
    expect(u.href).not.toContain("TOKEN");
    expect(u.searchParams.has("maxVideoBitrate")).toBe(false);
    // The profile's own & = + are encoded, so they don't split the query.
    const raw = u.search.slice(1).split("&").find((p) => p.startsWith("X-Plex-Client-Profile-Extra="))!;
    expect(raw.slice("X-Plex-Client-Profile-Extra=".length)).not.toMatch(/[&=+ ]/);
  });
  it("the HLS address: other video is transcoded, and the relay caps it", () => {
    const c = server().client;
    expect(new URL(c.hlsURL({ key: "/library/metadata/1", session: "S", directStreamVideo: false, relay: false })).searchParams.get("directStream")).toBe("0");
    const relay = new URL(c.hlsURL({ key: "/library/metadata/1", session: "S", directStreamVideo: true, relay: true }));
    expect(relay.searchParams.get("maxVideoBitrate")).toBe("2000");
    expect(relay.searchParams.get("videoResolution")).toBe("1280x720");
    expect(relay.search).toContain("maxVideoBitrate=2000&videoResolution=1280x720");
  });
  it("addresses keep the base path, encode once and keep a key's own query", () => {
    for (const base of ["https://host.example:443/plex", "https://host.example:443/plex/"]) {
      expect(server(undefined, base).client.partURL("/library/parts/1/2/f.mkv")).toBe("https://host.example/plex/library/parts/1/2/f.mkv");
    }
    const c = server().client;
    expect(c.partURL("/library/parts/1/2/My%20Movie.mkv")).toBe("http://192.168.1.20:32400/library/parts/1/2/My%20Movie.mkv");
    expect(c.partURL("/library/parts/1/2/My Moviée.mkv")).toBe("http://192.168.1.20:32400/library/parts/1/2/My%20Movi%C3%A9e.mkv");
    expect(c.partURL("/library/streams/12?format=srt&x=a%2Bb")).toBe("http://192.168.1.20:32400/library/streams/12?format=srt&x=a%2Bb");
    expect(server(undefined, "https://host.example/plex/").client.hlsURL({ key: "/library/metadata/1", session: "s", directStreamVideo: true, relay: false }))
      .toMatch(/^https:\/\/host\.example\/plex\/video\//);
  });
  it("headers: the X-Plex headers with the server's token", () => {
    expect(server().client.headers()).toMatchObject({ "X-Plex-Token": "SRVTOKEN", "X-Plex-Client-Identifier": "dev-1", "X-Plex-Product": "Putio and Chill" });
  });
  it("text: a key read with the header", async () => {
    const { client, seen } = server(() => new Response("1\n00:00:01,000 --> 00:00:02,000\nHi\n"));
    expect(await client.text("/library/streams/12")).toContain("Hi");
    expect(seen[0]!.url).toBe("http://192.168.1.20:32400/library/streams/12");
    expect(seen[0]!.headers.get("x-plex-token")).toBe("SRVTOKEN");
  });
});
