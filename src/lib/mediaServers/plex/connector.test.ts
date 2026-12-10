import { describe, expect, it } from "vitest";
import { HttpError, ReachError } from "../http";
import type { PlexServerClient } from "./client";
import { PlexConnector, preferredConnections, type PlexEndpoint } from "./connector";

const rec = (uris: [string, boolean, boolean][]) => ({ serverID: "m1", name: "Living Room", isHidden: false, connections: uris.map(([uri, isLocal, isRelay]) => ({ uri, isLocal, isRelay })) });

describe("Plex addresses", () => {
  it("local (https, then http), remote https, relay https; http only on the home network; blocked ones left out", () => {
    const r = rec([
      ["http://192.168.1.20:32400", true, false], ["https://192-168-1-20.x.plex.direct:32400", true, false],
      ["http://1.2.3.4:32400", false, false], ["https://1-2-3-4.x.plex.direct:32400", false, false], ["https://relay.x.plex.direct:8443", false, true],
    ]);
    const all = preferredConnections(r, () => "direct").map((e) => e.uri);
    expect(all).toEqual(["https://192-168-1-20.x.plex.direct:32400", "http://192.168.1.20:32400", "https://1-2-3-4.x.plex.direct:32400", "https://relay.x.plex.direct:8443"]);
    const fromHttps = preferredConnections(r, (u) => (u.startsWith("http:") ? "blocked" : "direct")).map((e) => e.uri);
    expect(fromHttps).not.toContain("http://192.168.1.20:32400");
  });
  it("relay is checked before local (native), and the kinds and https flag are set", () => {
    const r = rec([["https://relay.x.plex.direct:8443", true, true], ["https://a.x.plex.direct:32400", true, false], ["https://b.x.plex.direct:32400", false, false]]);
    expect(preferredConnections(r, () => "direct")).toEqual([
      { uri: "https://a.x.plex.direct:32400", kind: "local", isHTTPS: true },
      { uri: "https://b.x.plex.direct:32400", kind: "remote", isHTTPS: true },
      { uri: "https://relay.x.plex.direct:8443", kind: "relay", isHTTPS: true },
    ]);
  });
  it("plain http away from home is left out", () => {
    const r = rec([["http://relay.example:8080", false, true], ["http://203.0.113.5:32400", false, false], ["http://192.168.1.20:32400", true, false]]);
    expect(preferredConnections(r, () => "direct").map((e) => e.uri)).toEqual(["http://192.168.1.20:32400"]);
  });
});

function fakeClients(answers: Record<string, string | "down">) {
  const asked: string[] = [];
  const make = (uri: string) => ({
    identity: async () => { asked.push(`identity ${uri}`); const a = answers[uri]; if (!a || a === "down") throw new ReachError("Plex"); return a; },
    uri,
  }) as unknown as PlexServerClient;
  return { make, asked, answers };
}
const ep = (uri: string, kind: PlexEndpoint["kind"] = "local"): PlexEndpoint => ({ uri, kind, isHTTPS: uri.startsWith("https") });

describe("Plex connector", () => {
  it("checks identity before any token is used, and skips a server that isn't this one", async () => {
    const { make, asked } = fakeClients({ "https://a": "other", "https://b": "m1" });
    const changes: (string | undefined)[] = [];
    const c = new PlexConnector({ serverID: "m1", endpoints: [ep("https://a"), ep("https://b", "remote")], makeClient: make, onChange: (u) => changes.push(u) });
    const used = await c.run(async (_client, e) => e.uri);
    expect(used).toBe("https://b");
    expect(asked).toEqual(["identity https://a", "identity https://b"]);
    expect(changes).toEqual(["https://b"]);
    expect(c.current?.uri).toBe("https://b");
  });
  it("a request that can't reach the address picks again and retries once", async () => {
    // Native retries only when the address stopped answering (here it went down, identity included).
    const { make, answers } = fakeClients({ "https://a": "m1", "https://b": "m1" });
    const c = new PlexConnector({ serverID: "m1", endpoints: [ep("https://a"), ep("https://b", "remote")], current: "https://a", makeClient: make });
    let n = 0;
    expect(await c.run(async (_x, e) => {
      n++;
      if (e.uri === "https://a") { answers["https://a"] = "down"; throw new ReachError("Plex"); }
      return e.uri;
    })).toBe("https://b");
    expect(n).toBe(2);
    expect(c.current?.uri).toBe("https://b");
  });
  it("a repick that lands on the same address gives the error back (native)", async () => {
    const { make } = fakeClients({ "https://a": "m1", "https://b": "m1" });
    const c = new PlexConnector({ serverID: "m1", endpoints: [ep("https://a"), ep("https://b", "remote")], current: "https://a", makeClient: make });
    let n = 0;
    await expect(c.run(async () => { n++; throw new ReachError("Plex"); })).rejects.toThrow("Couldn't reach Plex.");
    expect(n).toBe(1);
  });
  it("a server that answered with an error isn't taken for a lost address", async () => {
    const { make, asked } = fakeClients({ "https://a": "m1", "https://b": "m1" });
    const c = new PlexConnector({ serverID: "m1", endpoints: [ep("https://a"), ep("https://b", "remote")], current: "https://a", makeClient: make });
    await expect(c.run(async () => { throw new HttpError("Plex", 500); })).rejects.toThrow("Plex answered 500.");
    expect(asked).toEqual([]);
  });
  it("an https address is trusted without asking; a remembered http one is asked once", async () => {
    const https = fakeClients({ "https://a": "m1" });
    const a = new PlexConnector({ serverID: "m1", endpoints: [ep("https://a")], current: "https://a", makeClient: https.make });
    await a.run(async () => 1);
    await a.run(async () => 1);
    expect(https.asked).toEqual([]);
    const http = fakeClients({ "http://192.168.1.20:32400": "m1" });
    const b = new PlexConnector({ serverID: "m1", endpoints: [ep("http://192.168.1.20:32400")], current: "http://192.168.1.20:32400", makeClient: http.make, now: () => 0 });
    await b.run(async () => 1);
    await b.run(async () => 1);
    expect(http.asked).toEqual(["identity http://192.168.1.20:32400"]);
  });
  it("a remembered https address gets the token without a fresh identity check (native: TLS vouches for it)", async () => {
    const { make, asked } = fakeClients({ "https://lan": "m1", "https://wan": "m1" });
    const c = new PlexConnector({ serverID: "m1", endpoints: [ep("https://lan"), ep("https://wan", "remote")], current: "https://lan", makeClient: make, now: () => 0 });
    expect(await c.run(async (_x, e) => e.uri)).toBe("https://lan");
    await c.run(async () => 1);
    expect(asked).toEqual([]);
  });
  it("a plain-http address is verified again, without the token, after a network failure", async () => {
    // Native's aPlainHttpAddressIsReverifiedAfterANetworkFailure: http in use, the network drops, nothing answers the
    // repick; once it is back, the next run asks /identity before the token goes out again.
    const LAN = "http://192.168.1.20:32400";
    const { make, asked, answers } = fakeClients({ [LAN]: "m1" });
    const c = new PlexConnector({ serverID: "m1", endpoints: [ep(LAN)], current: LAN, makeClient: make, now: () => 0 });
    const used: string[] = [];
    await c.run(async () => { used.push("work"); });
    expect(asked).toEqual([`identity ${LAN}`]);
    answers[LAN] = "down";
    await expect(c.run(async () => { used.push("work"); throw new ReachError("Plex"); })).rejects.toBeInstanceOf(ReachError);
    answers[LAN] = "m1";
    asked.length = 0;
    used.length = 0;
    const order: string[] = [];
    await c.run(async () => { order.push(`work after ${asked.length} identity`); });
    expect(asked).toEqual([`identity ${LAN}`]);
    expect(order).toEqual(["work after 1 identity"]);
  });
  it("plain http is verified again after 600 s", async () => {
    let now = 0;
    const { make, asked } = fakeClients({ "http://192.168.1.20:32400": "m1" });
    const c = new PlexConnector({ serverID: "m1", endpoints: [ep("http://192.168.1.20:32400")], makeClient: make, now: () => now });
    await c.run(async () => 1);
    await c.run(async () => 1);
    now = 600_001;
    await c.run(async () => 1);
    expect(asked.filter((a) => a.startsWith("identity"))).toHaveLength(2);
  });
  it("a remembered http address that is another server is replaced before the token goes to it", async () => {
    const { make, asked } = fakeClients({ "http://192.168.1.20:32400": "someone-else", "https://r": "m1" });
    const used: string[] = [];
    const c = new PlexConnector({ serverID: "m1", endpoints: [ep("http://192.168.1.20:32400"), ep("https://r", "remote")], current: "http://192.168.1.20:32400", makeClient: make });
    await c.run(async (_x, e) => { used.push(e.uri); });
    expect(used).toEqual(["https://r"]);
    expect(asked[0]).toBe("identity http://192.168.1.20:32400");
  });
  it("none answering fails with a reach error", async () => {
    const { make } = fakeClients({});
    const c = new PlexConnector({ serverID: "m1", endpoints: [ep("https://a"), ep("https://b", "relay")], makeClient: make });
    await expect(c.run(async () => 1)).rejects.toBeInstanceOf(ReachError);
  });
  it("a probe that hangs gives up after the probe timeout", async () => {
    const make = (uri: string) => ({ identity: () => (uri === "https://slow" ? new Promise<string>(() => {}) : Promise.resolve("m1")) }) as unknown as PlexServerClient;
    const c = new PlexConnector({ serverID: "m1", endpoints: [ep("https://slow"), ep("https://b", "remote")], makeClient: make, probeTimeoutMs: 20 });
    expect(await c.run(async (_x, e) => e.uri)).toBe("https://b");
  });
  it("within a class, https gets a head start over a faster http address", async () => {
    const make = (uri: string) => ({ identity: () => new Promise<string>((r) => setTimeout(() => r("m1"), uri.startsWith("https") ? 50 : 0)) }) as unknown as PlexServerClient;
    const c = new PlexConnector({ serverID: "m1", endpoints: [ep("https://lan"), ep("http://192.168.1.20:32400")], makeClient: make });
    expect(await c.run(async (_x, e) => e.uri)).toBe("https://lan");
  });
  it("http still answers when https is down", async () => {
    const { make } = fakeClients({ "http://192.168.1.20:32400": "m1" });
    const c = new PlexConnector({ serverID: "m1", endpoints: [ep("https://lan"), ep("http://192.168.1.20:32400")], makeClient: make });
    expect(await c.run(async (_x, e) => e.uri)).toBe("http://192.168.1.20:32400");
  });
  it("the background upgrade moves to a better class once it answers, without making the caller wait", async () => {
    const { make } = fakeClients({ "https://lan": "m1", "https://wan": "m1" });
    const changes: (string | undefined)[] = [];
    const c = new PlexConnector({ serverID: "m1", endpoints: [ep("https://lan"), ep("https://wan", "remote")], current: "https://wan", makeClient: make, onChange: (u) => changes.push(u) });
    c.upgradeInBackground();
    expect(c.current?.uri).toBe("https://wan");
    await new Promise((r) => setTimeout(r, 5));
    expect(c.current?.uri).toBe("https://lan");
    expect(changes).toEqual(["https://lan"]);
  });
  it("the background upgrade never swaps for a worse class", async () => {
    const { make, asked } = fakeClients({ "https://lan": "m1", "https://wan": "m1" });
    const c = new PlexConnector({ serverID: "m1", endpoints: [ep("https://lan"), ep("https://wan", "remote")], current: "https://lan", makeClient: make });
    c.upgradeInBackground();
    await new Promise((r) => setTimeout(r, 5));
    expect(asked).toEqual([]);
    expect(c.current?.uri).toBe("https://lan");
  });
  it("a remembered address that isn't one to use is picked again", async () => {
    const { make } = fakeClients({ "https://a": "m1" });
    const c = new PlexConnector({ serverID: "m1", endpoints: [ep("https://a")], current: "http://203.0.113.5:32400", makeClient: make });
    expect(c.current).toBeUndefined();
    expect(await c.run(async (_x, e) => e.uri)).toBe("https://a");
  });
});
