import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryLocalStorage } from "../testStorage";
import { FolderPermissionError } from "./folders/source";
import { HttpError, ReachError, TimeoutError } from "./http";
import type { PlexTV } from "./plex/plexTV";
import { refreshMediaServers, refreshPlexServers, removeMediaServer, retryDetails, sourceReadStatus, type RefreshLibrary } from "./refresh";
import { MediaServerStore } from "./store";
import { serverWrites } from "./storeWrites";
import type { MediaSource, SourceLibrary } from "./types";

const K = { list: "t.list", secrets: "t.secrets", device: "t.device" };
const DAY = 24 * 60 * 60 * 1000;

function lib(held: string[] = []) {
  const s = { applySource: vi.fn(async () => {}), removeSource: vi.fn(), noteSourceProgress: vi.fn() };
  const l = {
    sourcesRefreshing: false,
    touch: vi.fn(),
    sources: vi.fn(async () => s),
    heldSourceKeys: vi.fn(() => held),
    s,
  };
  return l;
}
type FakeLib = ReturnType<typeof lib>;
const asLib = (l: FakeLib) => l as unknown as RefreshLibrary;
const src = (key: string, read: (signal: AbortSignal) => Promise<SourceLibrary>) => ({ key, kind: "jellyfin", libraryRead: read }) as unknown as MediaSource;
const ok = async (): Promise<SourceLibrary> => ({ items: [], complete: true });
const match = { search: async () => [], details: async () => undefined };

describe("refresh", () => {
  let store: MediaServerStore;
  beforeEach(() => {
    memoryLocalStorage();
    store = new MediaServerStore(K);
  });
  const run = (l: FakeLib, sources: MediaSource[], extra: { only?: string; now?: () => number } = {}) =>
    refreshMediaServers({ library: asLib(l), store, deps: {} as never, match, build: async () => sources, ...extra });

  it("reads each source into the library under its key; a failure keeps its entries", async () => {
    const l = lib();
    const read = { items: [], complete: true };
    await run(l, [src("jf:a", async () => read), src("jf:b", async () => { throw new ReachError("Jellyfin"); })], { now: () => 500 });
    expect(l.s.applySource).toHaveBeenCalledTimes(1);
    expect(l.s.applySource).toHaveBeenCalledWith("jf:a", read, match, 500);
    expect(l.s.removeSource).not.toHaveBeenCalled();
    expect(sourceReadStatus.get("jf:a")).toEqual({ state: "read", at: 500 });
    expect(sourceReadStatus.get("jf:b")).toMatchObject({ state: "failed", reason: "unreachable", at: 500 });
  });
  it("why a read failed: no folder permission, a sign-in refused, a server that's off or slow", async () => {
    const l = lib();
    await run(l, [
      src("dir:f", async () => { throw new FolderPermissionError(); }),
      src("jf:401", async () => { throw new HttpError("Jellyfin", 401); }),
      src("px:403", async () => { throw new HttpError("Plex", 403); }),
      src("jf:500", async () => { throw new HttpError("Jellyfin", 500); }),
      src("dav:slow", async () => { throw new TimeoutError("WebDAV"); }),
    ]);
    expect(sourceReadStatus.get("dir:f")).toMatchObject({ state: "failed", reason: "permission" });
    expect(sourceReadStatus.get("jf:401")).toMatchObject({ state: "failed", reason: "signIn" });
    expect(sourceReadStatus.get("px:403")).toMatchObject({ state: "failed", reason: "signIn" });
    expect(sourceReadStatus.get("jf:500")).toMatchObject({ state: "failed", reason: "unreachable" });
    expect(sourceReadStatus.get("dav:slow")).toMatchObject({ state: "failed", reason: "unreachable" });
  });
  it("each source reads at once with its own abort signal, and shows as reading meanwhile", async () => {
    const l = lib();
    const signals: AbortSignal[] = [];
    let seen: unknown;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const slow = src("jf:slow", async (signal) => { signals.push(signal); await gate; return ok(); });
    const quick = src("jf:quick", async (signal) => { signals.push(signal); seen = sourceReadStatus.get("jf:slow"); return ok(); });
    const done = run(l, [slow, quick]);
    await vi.waitFor(() => expect(signals).toHaveLength(2));
    expect(seen).toEqual({ state: "reading" });
    expect(signals[0]).not.toBe(signals[1]);
    release();
    await done;
  });
  it("only: reads just that source", async () => {
    const l = lib();
    const a = vi.fn(ok), b = vi.fn(ok);
    await run(l, [src("jf:a", a), src("jf:b", b)], { only: "jf:b" });
    expect(a).not.toHaveBeenCalled();
    expect(b).toHaveBeenCalledOnce();
    expect(l.s.applySource).toHaveBeenCalledWith("jf:b", expect.anything(), match, expect.any(Number));
  });
  it("a source whose server is gone from the store (removed in another tab, or a hidden Plex server) is removed", async () => {
    serverWrites(store).addJellyfin({ serverID: "kept", name: "J", address: "http://192.168.1.2:8096", userID: "u", userName: "a" }, "T");
    serverWrites(store).setPlexAccount({ username: "alex", uuid: "u" }, "ACCOUNT");
    serverWrites(store).setPlexServers([{ serverID: "p1", name: "P", accessToken: "x", connections: [] }], 1);
    serverWrites(store).setPlexHidden("p1", true);
    const l = lib(["jf:kept", "jf:gone", "px:p1", "putio"]);
    await run(l, []);
    expect(l.s.removeSource.mock.calls.map(([k]) => k).sort()).toEqual(["jf:gone", "px:p1"]);
  });
  it("never removes a source because its sign-in or folder access is missing: only a server gone from the list goes", async () => {
    serverWrites(store).addJellyfin({ serverID: "nosecret", name: "J", address: "http://192.168.1.2:8096", userID: "u", userName: "a" }, "T");
    serverWrites(store).setPlexAccount({ username: "alex", uuid: "u" }, "ACCOUNT");
    serverWrites(store).setPlexServers([{ serverID: "p1", name: "P", accessToken: "x", connections: [] }], 1);
    serverWrites(store).addWebDAV({ id: "d1", name: "NAS", address: "http://192.168.1.3:5005", username: "a" }, "pw");
    serverWrites(store).addFolder({ id: "f1", name: "Movies" });
    // Every secret gone (another device's restore, storage cleared in part), no folder handle: nothing is built.
    localStorage.removeItem(K.secrets);
    store.reload();
    const l = lib(["jf:nosecret", "px:p1", "dav:d1", "dir:f1"]);
    await run(l, []);
    expect(l.s.removeSource).not.toHaveBeenCalled();
  });
  it("never removes anything while the server list wasn't read from storage (never saved, or unreadable)", async () => {
    const l = lib(["jf:a", "dav:d1"]);
    await run(l, []);
    localStorage.setItem(K.list, "{not json");
    store.reload();
    await run(l, []);
    for (const damaged of [{}, { version: 1, jellyfin: null, plexServers: [], webdav: [], folders: [] }]) {
      localStorage.setItem(K.list, JSON.stringify(damaged));
      store.reload();
      await run(l, []);
    }
    expect(l.s.removeSource).not.toHaveBeenCalled();
  });
  it("a damaged element in the list doesn't throw and never removes a source's watch state", async () => {
    const jf = { serverID: "real", name: "J", address: "http://192.168.1.2:8096", userID: "u", userName: "a" };
    localStorage.setItem(K.list, JSON.stringify({ version: 1, jellyfin: [null, { name: "no id" }, jf], plexServers: [], webdav: [], folders: [] }));
    store.reload();
    const l = lib(["jf:real", "putio"]);
    await run(l, []);
    expect(l.s.removeSource).not.toHaveBeenCalled();
  });
  it("the last server removed in another tab goes too (the list was read, and is empty)", async () => {
    serverWrites(store).addFolder({ id: "f1", name: "Movies" });
    serverWrites(store).removeFolder("f1");
    const l = lib(["dir:f1"]);
    await run(l, []);
    expect(l.s.removeSource).toHaveBeenCalledWith("dir:f1");
  });
  it("an only run removes nothing", async () => {
    serverWrites(store).addFolder({ id: "f1", name: "Movies" });
    const l = lib(["jf:gone"]);
    await run(l, [], { only: "dir:f1" });
    expect(l.s.removeSource).not.toHaveBeenCalled();
  });
  it("sourcesRefreshing is true while reading and false after, and each change is shown (touch)", async () => {
    const l = lib();
    let during: boolean | undefined;
    await run(l, [src("jf:a", async () => { during = l.sourcesRefreshing; return ok(); })]);
    expect(during).toBe(true);
    expect(l.sourcesRefreshing).toBe(false);
    expect(l.touch).toHaveBeenCalledTimes(2);
  });
  it("the library's writes are fetched before any server is read (a sign-out during the read drops it)", async () => {
    const l = lib();
    const order: string[] = [];
    l.sources.mockImplementation(async () => { order.push("sources"); return l.s; });
    await run(l, [src("jf:a", async () => { order.push("read"); return ok(); })]);
    expect(order).toEqual(["sources", "read"]);
  });
  it("when the library's writes can't load (a stale deploy, offline), nothing is read or removed and it settles", async () => {
    const l = lib(["jf:gone"]);
    l.sources.mockRejectedValue(new Error("Failed to fetch dynamically imported module"));
    const read = vi.fn(ok);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(run(l, [src("jf:a", read)])).resolves.toBeUndefined();
    warn.mockRestore();
    expect(read).not.toHaveBeenCalled();
    expect(l.sourcesRefreshing).toBe(false);
  });
  it("one run at a time: a second call joins it; an only call waits for it, then runs", async () => {
    const l = lib();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let reads = 0;
    const a = src("jf:a", async () => { reads++; await gate; return ok(); });
    const first = run(l, [a]);
    const joined = run(l, [a]);
    const after = run(l, [a], { only: "jf:a" });
    await vi.waitFor(() => expect(reads).toBe(1));
    await Promise.resolve();
    expect(reads).toBe(1);
    release();
    await Promise.all([first, joined, after]);
    expect(reads).toBe(2);
  });
});

describe("removing a media server", () => {
  let store: MediaServerStore;
  beforeEach(() => {
    memoryLocalStorage();
    store = new MediaServerStore(K);
  });
  const server = { serverID: "a", name: "J", address: "http://192.168.1.2:8096", userID: "u", userName: "x" };

  it("the library's entries go first, then the server from the list", async () => {
    serverWrites(store).addJellyfin(server, "T");
    const l = lib(["jf:a"]);
    const order: string[] = [];
    l.s.removeSource.mockImplementation(() => { order.push(`library ${store.value.jellyfin.length}`); });
    await removeMediaServer({ kind: "jellyfin", id: "a" }, { library: asLib(l), store });
    expect(order).toEqual(["library 1"]);
    expect(store.value.jellyfin).toEqual([]);
    expect(store.secret("jellyfin.a")).toBeUndefined();
  });
  it("when the library's writes can't load, the server stays listed and the call fails", async () => {
    serverWrites(store).addJellyfin(server, "T");
    const l = lib(["jf:a"]);
    l.sources.mockRejectedValue(new Error("offline"));
    await expect(removeMediaServer({ kind: "jellyfin", id: "a" }, { library: asLib(l), store })).rejects.toThrow("offline");
    expect(store.value.jellyfin).toHaveLength(1);
    expect(store.secret("jellyfin.a")).toBe("T");
  });
  it("Plex: removing the account removes every server's entries; hiding one removes its entries and keeps it listed", async () => {
    serverWrites(store).setPlexAccount({ username: "alex", uuid: "u" }, "ACCOUNT");
    serverWrites(store).setPlexServers([{ serverID: "p1", name: "P1", accessToken: "x", connections: [] }, { serverID: "p2", name: "P2", accessToken: "y", connections: [] }], 1);
    const l = lib();
    await removeMediaServer({ kind: "plexHidden", id: "p2" }, { library: asLib(l), store });
    expect(l.s.removeSource).toHaveBeenCalledWith("px:p2");
    expect(store.value.plexServers.find((s) => s.serverID === "p2")?.isHidden).toBe(true);
    await removeMediaServer({ kind: "plexAccount" }, { library: asLib(l), store });
    expect(l.s.removeSource.mock.calls.map(([k]) => k)).toEqual(["px:p2", "px:p1", "px:p2"]);
    expect(store.value.plexAccount).toBeUndefined();
    expect(store.value.plexServers).toEqual([]);
  });
  it("a folder: its entries, its place in the list and its stored handle go", async () => {
    serverWrites(store).addFolder({ id: "f1", name: "Movies" });
    const l = lib();
    const handles = { get: vi.fn(), put: vi.fn(), all: vi.fn(), delete: vi.fn(async () => {}) };
    await removeMediaServer({ kind: "folder", id: "f1" }, { library: asLib(l), store, handles });
    expect(l.s.removeSource).toHaveBeenCalledWith("dir:f1");
    expect(store.value.folders).toEqual([]);
    expect(handles.delete).toHaveBeenCalledWith("f1");
  });
  it("WebDAV: its entries and its password go", async () => {
    serverWrites(store).addWebDAV({ id: "d1", name: "NAS", address: "http://192.168.1.3:5005", username: "a" }, "pw");
    const l = lib();
    await removeMediaServer({ kind: "webdav", id: "d1" }, { library: asLib(l), store });
    expect(l.s.removeSource).toHaveBeenCalledWith("dav:d1");
    expect(store.value.webdav).toEqual([]);
    expect(store.secret("webdav.d1")).toBeUndefined();
  });
});

describe("Plex's server list again from plex.tv", () => {
  let store: MediaServerStore;
  beforeEach(() => {
    memoryLocalStorage();
    store = new MediaServerStore(K);
  });
  const tv = (servers: { serverID: string; name: string; accessToken: string; connections: [] }[] = [{ serverID: "p9", name: "New", accessToken: "t9", connections: [] }]) =>
    ({ servers: vi.fn(async () => servers) }) as unknown as PlexTV & { servers: ReturnType<typeof vi.fn> };

  it("isn't asked again before 24 h; after, the list is replaced and the time kept", async () => {
    serverWrites(store).setPlexAccount({ username: "alex", uuid: "u" }, "ACCOUNT");
    serverWrites(store).setPlexServers([{ serverID: "p1", name: "Old", accessToken: "t1", connections: [] }], 1000);
    const t = tv();
    await refreshPlexServers(store, t, 1000 + DAY - 1);
    expect(t.servers).not.toHaveBeenCalled();
    await refreshPlexServers(store, t, 1000 + DAY);
    expect(t.servers).toHaveBeenCalledWith("ACCOUNT");
    expect(store.value.plexServers.map((s) => s.serverID)).toEqual(["p9"]);
    expect(store.value.plexCheckedAt).toBe(1000 + DAY);
  });
  it("an empty answer keeps the known servers (a plex.tv hiccup), and counts as a check", async () => {
    serverWrites(store).setPlexAccount({ username: "alex", uuid: "u" }, "ACCOUNT");
    serverWrites(store).setPlexServers([{ serverID: "p1", name: "Old", accessToken: "t1", connections: [] }], 0);
    await refreshPlexServers(store, tv([]), 2 * DAY);
    expect(store.value.plexServers.map((s) => s.serverID)).toEqual(["p1"]);
    expect(store.value.plexCheckedAt).toBe(2 * DAY);
  });
  it("does nothing without the account's token, or without an account", async () => {
    const t = tv();
    await refreshPlexServers(store, t, 5 * DAY);
    serverWrites(store).setPlexAccount({ username: "alex", uuid: "u" }, "ACCOUNT");
    localStorage.removeItem(K.secrets);
    store.reload();
    await refreshPlexServers(store, t, 5 * DAY);
    expect(t.servers).not.toHaveBeenCalled();
  });
  it("a failed answer changes nothing (the next read tries again)", async () => {
    serverWrites(store).setPlexAccount({ username: "alex", uuid: "u" }, "ACCOUNT");
    serverWrites(store).setPlexServers([{ serverID: "p1", name: "Old", accessToken: "t1", connections: [] }], 0);
    const t = { servers: vi.fn(async () => { throw new ReachError("Plex"); }) } as unknown as PlexTV;
    await refreshPlexServers(store, t, 2 * DAY);
    expect(store.value.plexCheckedAt).toBe(0);
    expect(store.value.plexServers).toHaveLength(1);
  });
  it("signed out (or in as someone else) meanwhile: the answer is dropped", async () => {
    serverWrites(store).setPlexAccount({ username: "alex", uuid: "u" }, "ACCOUNT");
    serverWrites(store).setPlexServers([{ serverID: "p1", name: "Old", accessToken: "t1", connections: [] }], 0);
    const t = { servers: vi.fn(async () => { serverWrites(store).removePlex(); return [{ serverID: "p9", name: "New", accessToken: "t9", connections: [] }]; }) } as unknown as PlexTV;
    await refreshPlexServers(store, t, 2 * DAY);
    expect(store.value.plexServers).toEqual([]);
    expect(store.value.plexAccount).toBeUndefined();
  });
});

describe("TMDB details while matching", () => {
  it("are tried 3 times, 1.5 s then 3 s apart, as native's knownOutcome", async () => {
    const waits: number[] = [];
    let calls = 0;
    const details = retryDetails(async () => { calls++; if (calls < 3) throw new Error("429"); return { title: "Bluey" }; }, async (ms) => { waits.push(ms); });
    expect(await details("tv", 1)).toEqual({ title: "Bluey" });
    expect(calls).toBe(3);
    expect(waits).toEqual([1500, 3000]);
  });
  it("give up after the third failure", async () => {
    let calls = 0;
    const details = retryDetails(async () => { calls++; throw new Error("down"); }, async () => {});
    await expect(details("movie", 1)).rejects.toThrow("down");
    expect(calls).toBe(3);
  });
});
