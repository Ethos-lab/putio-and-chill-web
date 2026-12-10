import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryLocalStorage } from "../testStorage";
import type { HandleStore } from "./folders/access";
import { fakeFolder } from "./folders/fakeHandles";
import { buildSources, forgetSource, sourceForEntry, type RegistryDeps } from "./registry";
import { MediaServerStore } from "./store";
import { serverWrites } from "./storeWrites";
import type { LibraryEntry } from "../library";

const K = { list: "t.list", secrets: "t.secrets", device: "t.device" };
const handles = (entries: Record<string, FileSystemDirectoryHandle> = {}): HandleStore => ({
  get: async (id) => entries[id],
  put: async () => {},
  delete: async () => {},
  all: async () => Object.entries(entries),
});
const deps = (over: Partial<RegistryDeps> = {}): RegistryDeps => ({
  fetch: vi.fn(async () => new Response("{}")) as unknown as typeof fetch,
  page: { protocol: "http:" },
  localNetworkAccess: false,
  handles: handles(),
  ...over,
});
const jf = (serverID: string) => ({ serverID, name: `JF ${serverID}`, address: "http://192.168.1.20:8096", userID: "u1", userName: "alex" });
const plex = (serverID: string, accessToken = `T-${serverID}`) => ({ serverID, name: `Plex ${serverID}`, accessToken, connections: [{ uri: "https://10-0-0-2.x.plex.direct:32400", isLocal: true, isRelay: false }] });
const entry = (source: LibraryEntry["source"]): LibraryEntry => ({ id: -5, name: "a.mkv", startFrom: 0, source });

describe("registry", () => {
  let store: MediaServerStore;
  beforeEach(() => {
    memoryLocalStorage();
    store = new MediaServerStore(K);
    for (const key of ["jf:a", "jf:b", "px:p1", "px:p2", "dav:d1", "dav:d2", "dav:d3", "dir:f1", "dir:f2"]) forgetSource(key);
  });

  it("builds signed-in Jellyfin servers; one without its secret isn't built", async () => {
    serverWrites(store).addJellyfin(jf("a"), "TOKEN-A");
    serverWrites(store).addJellyfin(jf("b"), "TOKEN-B");
    const secrets = JSON.parse(localStorage.getItem(K.secrets)!);
    delete secrets["jellyfin.b"];
    localStorage.setItem(K.secrets, JSON.stringify(secrets));
    store.reload();
    expect((await buildSources(store, deps())).map((s) => s.key)).toEqual(["jf:a"]);
  });
  it("builds shown Plex servers; a hidden one isn't built, and none while the account's token is gone", async () => {
    serverWrites(store).setPlexAccount({ username: "alex", uuid: "u" }, "ACCOUNT");
    serverWrites(store).setPlexServers([plex("p1"), plex("p2")], 1);
    serverWrites(store).setPlexHidden("p2", true);
    expect((await buildSources(store, deps())).map((s) => s.key)).toEqual(["px:p1"]);
    const secrets = JSON.parse(localStorage.getItem(K.secrets)!);
    delete secrets["plex.account"];
    localStorage.setItem(K.secrets, JSON.stringify(secrets));
    store.reload();
    expect(await buildSources(store, deps())).toEqual([]);
  });
  it("a WebDAV server with a saved password needs it: without the secret it isn't built (Sign in again)", async () => {
    serverWrites(store).addWebDAV({ id: "d1", name: "NAS", address: "http://192.168.1.30:5005", username: "alex" }, "pw");
    serverWrites(store).addWebDAV({ id: "d2", name: "Open", address: "http://192.168.1.31:5005" }, undefined);
    serverWrites(store).addWebDAV({ id: "d3", name: "No password", address: "http://192.168.1.32:5005", username: "guest" }, undefined);
    const secrets = JSON.parse(localStorage.getItem(K.secrets)!);
    delete secrets["webdav.d1"];
    localStorage.setItem(K.secrets, JSON.stringify(secrets));
    store.reload();
    expect(store.value.webdav.find((s) => s.id === "d1")?.hasPassword).toBe(true);
    expect((await buildSources(store, deps())).map((s) => s.key)).toEqual(["dav:d2", "dav:d3"]);
  });
  it("a folder without a stored handle isn't built", async () => {
    serverWrites(store).addFolder({ id: "f1", name: "Movies" });
    serverWrites(store).addFolder({ id: "f2", name: "Shows" });
    const tree = fakeFolder("Movies", { "a.mkv": "x" });
    expect((await buildSources(store, deps({ handles: handles({ f1: tree.root }) }))).map((s) => s.key)).toEqual(["dir:f1"]);
  });
  it("a server this page can't reach (http from https without Local Network Access) isn't built", async () => {
    serverWrites(store).addJellyfin(jf("a"), "TOKEN-A");
    serverWrites(store).addWebDAV({ id: "d2", name: "Open", address: "http://192.168.1.31:5005" }, undefined);
    expect(await buildSources(store, deps({ page: { protocol: "https:" }, localNetworkAccess: false }))).toEqual([]);
    expect((await buildSources(store, deps({ page: { protocol: "https:" }, localNetworkAccess: true }))).map((s) => s.key)).toEqual(["jf:a", "dav:d2"]);
  });
  it("lists Jellyfin, then Plex, then WebDAV, then folders, each in the order added", async () => {
    serverWrites(store).addFolder({ id: "f1", name: "Movies" });
    serverWrites(store).addWebDAV({ id: "d2", name: "Open", address: "http://192.168.1.31:5005" }, undefined);
    serverWrites(store).setPlexAccount({ username: "alex", uuid: "u" }, "ACCOUNT");
    serverWrites(store).setPlexServers([plex("p1")], 1);
    serverWrites(store).addJellyfin(jf("b"), "B");
    serverWrites(store).addJellyfin(jf("a"), "A");
    const tree = fakeFolder("Movies", {});
    expect((await buildSources(store, deps({ handles: handles({ f1: tree.root }) }))).map((s) => s.key)).toEqual(["jf:b", "jf:a", "px:p1", "dav:d2", "dir:f1"]);
  });
  it("sourceForEntry returns the same instance twice for one key, and buildSources shares it", async () => {
    serverWrites(store).addJellyfin(jf("a"), "TOKEN-A");
    const e = entry({ kind: "jellyfin", serverID: "a", itemID: "i", fileKey: "1" });
    const d = deps();
    const first = await sourceForEntry(e, store, d);
    expect(first?.key).toBe("jf:a");
    expect(await sourceForEntry(e, store, d)).toBe(first);
    expect((await buildSources(store, d))[0]).toBe(first);
  });
  it("a changed record or secret builds a new instance; forgetSource drops it", async () => {
    serverWrites(store).addJellyfin(jf("a"), "TOKEN-A");
    const e = entry({ kind: "jellyfin", serverID: "a", itemID: "i", fileKey: "1" });
    const first = await sourceForEntry(e, store, deps());
    serverWrites(store).addJellyfin(jf("a"), "TOKEN-A2");
    const second = await sourceForEntry(e, store, deps());
    expect(second).not.toBe(first);
    expect(await sourceForEntry(e, store, deps())).toBe(second);
    forgetSource("jf:a");
    expect(await sourceForEntry(e, store, deps())).not.toBe(second);
  });
  it("a Plex server keeps its instance when only the address in use changes (native compares name, connections, token)", async () => {
    serverWrites(store).setPlexAccount({ username: "alex", uuid: "u" }, "ACCOUNT");
    serverWrites(store).setPlexServers([plex("p1")], 1);
    const e = entry({ kind: "plex", serverID: "p1", ratingKey: "7", fileKey: "1" });
    const first = await sourceForEntry(e, store, deps());
    serverWrites(store).setPlexConnection("p1", "https://10-0-0-2.x.plex.direct:32400");
    expect(await sourceForEntry(e, store, deps())).toBe(first);
    serverWrites(store).setPlexServers([plex("p1", "ROTATED")], 2);
    expect(await sourceForEntry(e, store, deps())).not.toBe(first);
  });
  it("a folder keeps its instance for the same folder; a handle to another one (picked again) builds a new one", async () => {
    serverWrites(store).addFolder({ id: "f1", name: "Movies" });
    const tree = fakeFolder("Movies", { "Shows/a.mkv": "x" });
    const other = fakeFolder("Elsewhere", {});
    const e = entry({ kind: "folder", sourceID: "f1", relativePath: "a.mkv", fileKey: "1" });
    const first = await sourceForEntry(e, store, deps({ handles: handles({ f1: tree.root }) }));
    // The same folder, read again from IndexedDB (another handle object for the same entry).
    const again = { ...tree.root } as FileSystemDirectoryHandle;
    expect(await sourceForEntry(e, store, deps({ handles: handles({ f1: again }) }))).toBe(first);
    const picked = await sourceForEntry(e, store, deps({ handles: handles({ f1: other.root }) }));
    expect(picked).not.toBe(first);
    expect(await sourceForEntry(e, store, deps({ handles: handles({ f1: other.root }) }))).toBe(picked);
  });
  it("no source for put.io's entries, a server that's gone, or a hidden Plex server", async () => {
    expect(await sourceForEntry({ id: 5, name: "a.mkv", startFrom: 0 }, store, deps())).toBeUndefined();
    expect(await sourceForEntry(entry({ kind: "webdav", sourceID: "d1", path: "/a.mkv", fileKey: "1" }), store, deps())).toBeUndefined();
    serverWrites(store).setPlexAccount({ username: "alex", uuid: "u" }, "ACCOUNT");
    serverWrites(store).setPlexServers([plex("p1")], 1);
    serverWrites(store).setPlexHidden("p1", true);
    expect(await sourceForEntry(entry({ kind: "plex", serverID: "p1", ratingKey: "7", fileKey: "1" }), store, deps())).toBeUndefined();
  });
});
