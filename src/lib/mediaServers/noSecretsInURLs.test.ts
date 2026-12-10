import { describe, expect, it } from "vitest";
import { memoryLocalStorage } from "../testStorage";
import { fakeJellyfin } from "./jellyfin/testServer";
import { JellyfinSignIn } from "./jellyfin/signIn";
import { JellyfinSource } from "./jellyfin/source";
import { PlexTV } from "./plex/plexTV";
import { PlexPinSignIn } from "./plex/signIn";
import { PlexSource } from "./plex/source";
import { fakePlex } from "./plex/testServer";
import { WebDAVSource } from "./webdav/source";
import { fakeWebDAV } from "./webdav/testServer";

const SECRET = "SECRET-123";
/** Every URL a source makes, and every URL it hands out, while it reads, plays, reports and lists subtitles. */
async function exercise(source: import("./types").MediaSource, urls: string[]) {
  const read = await source.libraryRead(new AbortController().signal);
  for (const item of read.items.slice(0, 3)) {
    const stream = await source.stream(item.entry);
    // No PlayStream carries a user or password in its address (user:pass@host).
    expect(stream.url).not.toContain("@");
    urls.push(stream.url);
    await source.report({ type: "started", seconds: 1 }, item.entry);
    await source.report({ type: "progress", seconds: 11, paused: false }, item.entry);
    await source.report({ type: "played" }, item.entry);
    await source.report({ type: "stopped", seconds: 20 }, item.entry);
    await source.position(item.entry, new AbortController().signal);
    for (const sub of await source.subtitles(item.entry)) await source.subtitleText(item.entry, sub.id).catch(() => "");
    const ref = item.entry.source;
    await source.creditsStart(ref && "itemID" in ref ? ref.itemID : ref && "ratingKey" in ref ? ref.ratingKey : "x");
    const chapters = await source.rangeRead(item.entry);
    if (chapters) {
      const url = await chapters.originalURL();
      urls.push(url);
      await chapters.fetch(url, { headers: { Range: "bytes=0-15" } });
    }
  }
}

describe("no secret in any URL", () => {
  it("Jellyfin", async () => {
    memoryLocalStorage();
    const srv = fakeJellyfin({ token: SECRET });
    const urls: string[] = [];
    await exercise(new JellyfinSource({ server: { serverID: "s1", name: "Home", address: "https://jf.example.com", userID: "u1", userName: "alex" }, token: SECRET, deviceID: "d", fetch: srv.fetch, localNetwork: false }), urls);
    urls.push(...srv.requests.map((r) => r.url));
    expect(urls.length).toBeGreaterThan(5);
    for (const u of urls) expect(u).not.toContain(SECRET);
    // The fake answers 401 without the token in the header, so every request above carried it there.
    expect(srv.requests.some((r) => r.path === "/Videos/ep-2/ep-2/Subtitles/2/0/Stream.vtt")).toBe(true);
  });
  it("Jellyfin sign-in: the password and the access token stay out of every URL", async () => {
    const PASSWORD = "PASSWORD-456";
    for (const how of ["password", "quickConnect"] as const) {
      const srv = fakeJellyfin({ token: SECRET, password: PASSWORD });
      const flow = new JellyfinSignIn({ fetch: srv.fetch, deviceID: "d", page: { protocol: "https:" }, localNetworkAccess: async () => true, sleep: async () => {} });
      await flow.check("https://jf.example.com");
      if (how === "password") await flow.withPassword("alex", PASSWORD);
      else await flow.withQuickConnect();
      expect(flow.state).toMatchObject({ step: "done", token: SECRET });
      expect(srv.requests.some((r) => r.path === (how === "password" ? "/Users/AuthenticateByName" : "/Users/AuthenticateWithQuickConnect"))).toBe(true);
      for (const r of srv.requests) {
        expect(r.url).not.toContain(SECRET);
        expect(r.url).not.toContain(PASSWORD);
      }
    }
  });
  it("Jellyfin errors name the service only", async () => {
    const source = new JellyfinSource({
      server: { serverID: "s1", name: "Home", address: "https://jf.example.com", userID: "u1", userName: "alex" }, token: SECRET, deviceID: "d",
      fetch: async () => new Response("", { status: 500 }), localNetwork: false,
    });
    const e = await source.libraryRead(new AbortController().signal).catch((x: Error) => x);
    expect(String(e)).not.toContain(SECRET);
    expect(String(e)).not.toContain("jf.example.com");
  });
  it("Plex sign-in: the PIN token stays out of every URL", async () => {
    const urls: string[] = [];
    const tokens: (string | null)[] = [];
    const f: typeof fetch = async (input, init) => {
      const req = new Request(input as string, init);
      urls.push(req.url);
      tokens.push(req.headers.get("x-plex-token"));
      const p = new URL(req.url).pathname;
      const json = (v: unknown) => new Response(JSON.stringify(v));
      if (p === "/api/v2/pins") return json({ id: 7, code: "ABCD" });
      if (p === "/api/v2/pins/7") return json({ authToken: SECRET });
      if (p === "/api/v2/user") return json({ username: "alex", uuid: "u1" });
      return json([{ name: "Home", clientIdentifier: "m1", provides: "server", accessToken: "SERVER-TOKEN", connections: [] }]);
    };
    const flow = new PlexPinSignIn({ tv: new PlexTV({ deviceID: "d", fetch: f }), sleep: async () => {} });
    await flow.start();
    expect(flow.state).toMatchObject({ step: "done", token: SECRET });
    expect(urls.some((u) => u.includes("/user"))).toBe(true);
    expect(urls.some((u) => u.includes("/resources"))).toBe(true);
    for (const u of urls) { expect(u).not.toContain(SECRET); expect(u).not.toContain("SERVER-TOKEN"); }
    // The account token went in the header on the calls after the PIN.
    expect(tokens).toContain(SECRET);
  });
  it("Plex: the server's token only in headers, never before the address said who it is", async () => {
    memoryLocalStorage();
    const srv = fakePlex({ token: SECRET, down: ["192.168.1.20:32400"] });
    const urls: string[] = [];
    const record = {
      serverID: "m1", name: "Living Room", isHidden: false,
      connections: [{ uri: "http://192.168.1.20:32400", isLocal: true, isRelay: false }, { uri: "https://1-2-3-4.abc.plex.direct:32400", isLocal: false, isRelay: false }],
    };
    await exercise(new PlexSource({ record, token: SECRET, deviceID: "d", fetch: srv.fetch, page: { protocol: "http:" }, localNetworkAccess: false }), urls);
    urls.push(...srv.requests.map((r) => r.url));
    expect(urls.length).toBeGreaterThan(5);
    for (const u of urls) expect(u).not.toContain(SECRET);
    // Identity checks went without it; the fake answers 401 without it in the header, so the rest carried it there.
    expect(srv.requests.filter((r) => r.path === "/identity").length).toBeGreaterThan(0);
    for (const r of srv.requests) expect(r.token).toBe(r.path === "/identity" ? null : SECRET);
    expect(srv.requests.some((r) => r.path === "/library/streams/9001")).toBe(true);
    expect(srv.requests.some((r) => r.path === "/library/metadata/704" && r.query.get("includeMarkers") === "1")).toBe(true);
  });
  it("Plex errors name the service only", async () => {
    const record = { serverID: "m1", name: "Living Room", isHidden: false, connections: [{ uri: "https://1-2-3-4.abc.plex.direct:32400", isLocal: false, isRelay: false }], connection: "https://1-2-3-4.abc.plex.direct:32400" };
    for (const f of [async () => new Response("", { status: 500 }), async () => { throw new TypeError("down"); }] as (typeof fetch)[]) {
      const source = new PlexSource({ record, token: SECRET, deviceID: "d", fetch: f, page: { protocol: "https:" }, localNetworkAccess: false });
      const e = await source.libraryRead(new AbortController().signal).catch((x: Error) => x);
      expect(String(e)).not.toContain(SECRET);
      expect(String(e)).not.toContain("plex.direct");
    }
  });
  it("WebDAV: the password only in the Basic header", async () => {
    memoryLocalStorage();
    const srv = fakeWebDAV({ username: "alex", password: SECRET });
    const urls: string[] = [];
    const server = { id: "d1", name: "NAS", address: "https://dav.example.com", username: "alex", hasPassword: true };
    await exercise(new WebDAVSource({ server, password: SECRET, fetch: srv.fetch, localNetwork: false }), urls);
    urls.push(...srv.requests.map((r) => r.url));
    expect(urls.length).toBeGreaterThan(5);
    const encoded = btoa(`alex:${SECRET}`);
    for (const u of urls) {
      expect(u).not.toContain(SECRET);
      expect(u).not.toContain(encoded);
      expect(u).not.toContain("@");
    }
    // The fake answers 401 without the header, so every request carried it there: listings, the subtitle and chapters.
    for (const r of srv.requests) expect(r.authorization).toBe(`Basic ${encoded}`);
    expect(srv.requests.some((r) => r.method === "GET" && r.path.endsWith(".en.srt"))).toBe(true);
    expect(srv.requests.some((r) => r.method === "GET" && r.range === "bytes=0-15")).toBe(true);
  });
  it("WebDAV: an address typed with user:pass@ never reaches a URL", async () => {
    memoryLocalStorage();
    const srv = fakeWebDAV({ username: "alex", password: SECRET });
    const urls: string[] = [];
    const server = { id: "d1", name: "NAS", address: `https://alex:${SECRET}@dav.example.com`, username: "alex", hasPassword: true };
    await exercise(new WebDAVSource({ server, password: SECRET, fetch: srv.fetch, localNetwork: false }), urls);
    urls.push(...srv.requests.map((r) => r.url));
    for (const u of urls) { expect(u).not.toContain(SECRET); expect(u).not.toContain("@"); }
  });
  it("WebDAV errors name the service only", async () => {
    const server = { id: "d1", name: "NAS", address: "https://dav.example.com", username: "alex", hasPassword: true };
    for (const f of [async () => new Response("", { status: 401 }), async () => { throw new TypeError("down"); }, async () => new Response("<html>")] as (typeof fetch)[]) {
      const e = await new WebDAVSource({ server, password: SECRET, fetch: f, localNetwork: false }).libraryRead(new AbortController().signal).catch((x: Error) => x);
      expect(e).toBeInstanceOf(Error);
      expect(String(e)).not.toContain(SECRET);
      expect(String(e)).not.toContain(btoa(`alex:${SECRET}`));
      expect(String(e)).not.toContain("dav.example.com");
    }
  });
});
