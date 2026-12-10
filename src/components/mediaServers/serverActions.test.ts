import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryLocalStorage } from "../../lib/testStorage";
import type { ServerRemoval } from "../../lib/mediaServers/refresh";
import { MediaServerStore } from "../../lib/mediaServers/store";
import { serverWrites } from "../../lib/mediaServers/storeWrites";
import { plexSignedIn, removeServer, setPlexShown, type ActionDeps } from "./serverActions";

const K = { list: "t.list", secrets: "t.secrets", device: "t.device" };
const jf = { serverID: "s1", name: "Home", address: "https://jf.example.com", userID: "u1", userName: "alex" };
const conn = (uri: string) => ({ uri, isLocal: false, isRelay: false });

describe("Media Servers actions", () => {
  let store: MediaServerStore;
  let calls: string[];
  let deps: ActionDeps;
  let requests: { url: string; method: string; auth: string | null }[];
  beforeEach(() => {
    memoryLocalStorage();
    store = new MediaServerStore(K);
    calls = [];
    requests = [];
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const r = new Request(input as string, init);
      requests.push({ url: r.url, method: r.method, auth: r.headers.get("authorization") });
      calls.push("logout");
      return new Response(null, { status: 204 });
    };
    deps = {
      store,
      remove: vi.fn(async (r: ServerRemoval) => { calls.push(`remove ${r.kind}`); if (r.kind === "jellyfin") serverWrites(store).removeJellyfin(r.id); }),
      registry: async () => ({ fetch, page: { protocol: "https:" }, localNetworkAccess: false }),
    };
  });

  it("removing a Jellyfin server: library and list first, then Sessions/Logout with the token it had (best effort)", async () => {
    serverWrites(store).addJellyfin(jf, "TOKEN-1");
    await removeServer({ kind: "jellyfin", id: "s1" }, deps);
    await vi.waitFor(() => expect(requests).toHaveLength(1));
    expect(calls).toEqual(["remove jellyfin", "logout"]);
    expect(requests[0]!.url).toBe("https://jf.example.com/Sessions/Logout");
    expect(requests[0]!.method).toBe("POST");
    expect(requests[0]!.auth).toContain('Token="TOKEN-1"');
    expect(requests[0]!.url).not.toContain("TOKEN-1");
  });
  it("a removal that fails signs nothing out (the server stays listed and signed in)", async () => {
    serverWrites(store).addJellyfin(jf, "TOKEN-1");
    deps.remove = vi.fn(async () => { throw new Error("chunk"); });
    await expect(removeServer({ kind: "jellyfin", id: "s1" }, deps)).rejects.toThrow();
    await new Promise((r) => setTimeout(r, 0));
    expect(requests).toEqual([]);
  });
  it("without a token, or for other kinds, nothing is signed out", async () => {
    store.save({ ...store.value, jellyfin: [jf] });
    await removeServer({ kind: "jellyfin", id: "s1" }, deps);
    await removeServer({ kind: "webdav", id: "d1" }, deps);
    await new Promise((r) => setTimeout(r, 0));
    expect(requests).toEqual([]);
    expect(deps.remove).toHaveBeenCalledTimes(2);
  });
  it("an http:// server this page can't reach isn't asked", async () => {
    serverWrites(store).addJellyfin({ ...jf, address: "http://192.168.1.20:8096" }, "TOKEN-1");
    await removeServer({ kind: "jellyfin", id: "s1" }, deps);
    await new Promise((r) => setTimeout(r, 0));
    expect(requests).toEqual([]);
  });

  it("a Plex sign-in keeps the account, its servers and their tokens; the shown servers are read", () => {
    serverWrites(store).setPlexAccount({ username: "old", uuid: "u0" }, "OLD");
    serverWrites(store).setPlexServers([{ serverID: "p2", name: "Attic", connections: [conn("https://b")], accessToken: "T2" }], 1);
    serverWrites(store).setPlexHidden("p2", true);
    const keys = plexSignedIn(store, {
      step: "done", account: { username: "alex", uuid: "u1" }, token: "ACCOUNT",
      servers: [
        { serverID: "p1", name: "Living Room", connections: [conn("https://a")], accessToken: "T1" },
        { serverID: "p2", name: "Attic", connections: [conn("https://b")], accessToken: "T2b" },
      ],
    }, 50);
    expect(keys).toEqual(["px:p1"]);
    expect(store.value.plexAccount).toEqual({ username: "alex", uuid: "u1" });
    expect(store.value.plexServers.map((s) => [s.serverID, s.isHidden])).toEqual([["p1", false], ["p2", true]]);
    expect(store.value.plexCheckedAt).toBe(50);
    expect([store.secret("plex.account"), store.secret("plex.p1"), store.secret("plex.p2")]).toEqual(["ACCOUNT", "T1", "T2b"]);
  });

  it("Show in Library: off removes the server's videos (through the removal); on lists it again and says which to read", async () => {
    serverWrites(store).setPlexServers([{ serverID: "p1", name: "Living Room", connections: [], accessToken: "T1" }], 1);
    expect(await setPlexShown("p1", false, deps)).toBeUndefined();
    expect(deps.remove).toHaveBeenCalledWith({ kind: "plexHidden", id: "p1" });
    serverWrites(store).setPlexHidden("p1", true);
    expect(await setPlexShown("p1", true, deps)).toBe("px:p1");
    expect(store.value.plexServers[0]!.isHidden).toBe(false);
  });
});
