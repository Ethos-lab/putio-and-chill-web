import { describe, expect, it } from "vitest";
import { PlexTV } from "./plexTV";

function tv(answer: (path: string, req: Request) => Response) {
  const seen: Request[] = [];
  const f: typeof fetch = async (input, init) => { const r = new Request(input as string, init); seen.push(r); return answer(new URL(r.url).pathname, r); };
  return { client: new PlexTV({ deviceID: "dev-1", fetch: f }), seen };
}
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });

describe("plex.tv", () => {
  it("a PIN, with the X-Plex headers", async () => {
    const { client, seen } = tv(() => json({ id: 7, code: "ABCD" }));
    expect(await client.createPin()).toEqual({ id: 7, code: "ABCD" });
    expect(seen[0]!.method).toBe("POST");
    expect(seen[0]!.url).toBe("https://plex.tv/api/v2/pins");
    expect(seen[0]!.headers.get("x-plex-product")).toBe("Putio and Chill");
    expect(seen[0]!.headers.get("x-plex-client-identifier")).toBe("dev-1");
    expect(seen[0]!.headers.get("x-plex-platform")).toBe("Web");
    expect(seen[0]!.headers.get("accept")).toBe("application/json");
  });
  it("the PIN's token: waiting, claimed, expired", async () => {
    expect(await tv(() => json({ authToken: null })).client.pinToken(7)).toBeUndefined();
    expect(await tv(() => json({ authToken: "" })).client.pinToken(7)).toBeUndefined();
    expect(await tv(() => json({ authToken: "TOK" })).client.pinToken(7)).toBe("TOK");
    expect(await tv(() => json({}, 404)).client.pinToken(7)).toBe("expired");
    await expect(tv(() => json({}, 500)).client.pinToken(7)).rejects.toThrow("Plex answered 500.");
  });
  it("the account: username, else title", async () => {
    const { client, seen } = tv(() => json({ username: "alex", uuid: "u1" }));
    expect(await client.user("ACCOUNT")).toEqual({ username: "alex", uuid: "u1" });
    expect(seen[0]!.url).toBe("https://plex.tv/api/v2/user");
    expect(seen[0]!.headers.get("x-plex-token")).toBe("ACCOUNT");
    expect(await tv(() => json({ title: "Alex T", uuid: "u2" })).client.user("A")).toEqual({ username: "Alex T", uuid: "u2" });
  });
  it("servers only, with their connections and tokens; the account token in a header", async () => {
    const { client, seen } = tv(() => json([
      { name: "Living Room", clientIdentifier: "m1", provides: "server", accessToken: "T1", connections: [
        { uri: "https://192-168-1-20.abc.plex.direct:32400", local: true, relay: false },
        { uri: "http://192.168.1.20:32400", local: true, relay: false },
        { uri: "https://1-2-3-4.abc.plex.direct:32400", local: false, relay: false },
        { uri: "https://relay.plex.direct:8443", local: false, relay: true },
      ] },
      { name: "Phone", clientIdentifier: "p1", provides: "player" },
    ]));
    const servers = await client.servers("ACCOUNT");
    expect(servers.map((s) => s.serverID)).toEqual(["m1"]);
    expect(servers[0]!.accessToken).toBe("T1");
    expect(servers[0]!.connections[3]).toEqual({ uri: "https://relay.plex.direct:8443", isLocal: false, isRelay: true });
    expect(seen[0]!.url).toBe("https://plex.tv/api/v2/resources?includeHttps=1&includeRelay=1");
    expect(seen[0]!.headers.get("x-plex-token")).toBe("ACCOUNT");
  });
  it("lenient like native: loose flags, bad connections and unusable servers are skipped", async () => {
    const { client } = tv(() => json([
      { name: "A", clientIdentifier: "a", provides: "client,server", accessToken: "T", connections: [{ uri: "http://10.0.0.2:32400", local: 1, relay: "0" }, { uri: "nonsense" }, { local: true }] },
      { name: "No token", clientIdentifier: "b", provides: "server" },
      "junk",
    ]));
    const servers = await client.servers("X");
    expect(servers.map((s) => s.serverID)).toEqual(["a"]);
    expect(servers[0]!.connections).toEqual([{ uri: "http://10.0.0.2:32400", isLocal: true, isRelay: false }]);
  });
  it("the X-Plex headers are ASCII", async () => {
    const { client, seen } = tv(() => json({ id: 1, code: "ZZZZ" }));
    const odd = new PlexTV({ deviceID: "dév\u{1F600}", fetch: async (i, init) => { seen.push(new Request(i as string, init)); return json({ id: 1, code: "Z" }); } });
    await odd.createPin();
    expect(seen[0]!.headers.get("x-plex-client-identifier")).toBe("dv");
    void client;
  });
});
