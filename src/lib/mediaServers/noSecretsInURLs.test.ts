import { describe, expect, it } from "vitest";
import { memoryLocalStorage } from "../testStorage";
import { fakeJellyfin } from "./jellyfin/testServer";
import { JellyfinSignIn } from "./jellyfin/signIn";
import { JellyfinSource } from "./jellyfin/source";
import { PlexTV } from "./plex/plexTV";
import { PlexPinSignIn } from "./plex/signIn";

const SECRET = "SECRET-123";
/** Every URL a source makes, and every URL it hands out, while it reads, plays, reports and lists subtitles. */
async function exercise(source: import("./types").MediaSource, urls: string[]) {
  const read = await source.libraryRead(new AbortController().signal);
  for (const item of read.items.slice(0, 3)) {
    const stream = await source.stream(item.entry);
    urls.push(stream.url);
    await source.report({ type: "started", seconds: 1 }, item.entry);
    await source.report({ type: "progress", seconds: 11, paused: false }, item.entry);
    await source.report({ type: "played" }, item.entry);
    await source.report({ type: "stopped", seconds: 20 }, item.entry);
    await source.position(item.entry, new AbortController().signal);
    for (const sub of await source.subtitles(item.entry)) await source.subtitleText(item.entry, sub.id).catch(() => "");
    await source.creditsStart(item.entry.source && "itemID" in item.entry.source ? item.entry.source.itemID : "x");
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
});
