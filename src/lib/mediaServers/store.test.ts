import { beforeEach, describe, expect, it } from "vitest";
import { memoryLocalStorage } from "../testStorage";
import { MediaServerStore } from "./store";
import { serverWrites } from "./storeWrites";

const K = { list: "t.list", secrets: "t.secrets", device: "t.device" };
const jf = { serverID: "s1", name: "Home", address: "http://192.168.1.20:8096", userID: "u1", userName: "alex" };

describe("media server store", () => {
  let disk: Map<string, string>;
  beforeEach(() => { disk = memoryLocalStorage(); });

  it("keeps secrets apart from the list, under native's names", () => {
    const s = new MediaServerStore(K);
    serverWrites(s).addJellyfin(jf, "TOKEN-1");
    expect(disk.get("t.list")).not.toContain("TOKEN-1");
    expect(JSON.parse(disk.get("t.secrets")!)).toEqual({ "jellyfin.s1": "TOKEN-1" });
    expect(new MediaServerStore(K).secret("jellyfin.s1")).toBe("TOKEN-1");
    serverWrites(s).removeJellyfin("s1");
    expect(s.secret("jellyfin.s1")).toBeUndefined();
    expect(s.value.jellyfin).toEqual([]);
  });
  it("loaded: only a list read from storage (or saved here) counts", () => {
    expect(new MediaServerStore(K).loaded).toBe(false);
    disk.set("t.list", "{broken");
    expect(new MediaServerStore(K).loaded).toBe(false);
    disk.set("t.list", JSON.stringify({ version: 1, jellyfin: [], plexServers: [], webdav: [], folders: [] }));
    expect(new MediaServerStore(K).loaded).toBe(true);
    // Damaged but parseable: never loaded-and-empty (that would remove every server's entries and watch state).
    for (const damaged of [{}, [], { version: 1, jellyfin: null, plexServers: [], webdav: [], folders: [] }, { version: 1, jellyfin: [], plexServers: {}, webdav: [], folders: [] },
      { version: 1, jellyfin: [], plexServers: [], webdav: "x", folders: [] }, { version: 1, jellyfin: [], plexServers: [], webdav: [] }]) {
      disk.set("t.list", JSON.stringify(damaged));
      expect(new MediaServerStore(K).loaded).toBe(false);
    }
    disk.delete("t.list");
    const s = new MediaServerStore(K);
    serverWrites(s).addFolder({ id: "f", name: "F" });
    expect(s.loaded).toBe(true);
  });
  it("loaded: a list with an element that isn't an object or has no string id drops it and isn't loaded", () => {
    const full = { serverID: "s1", name: "Home", address: "http://192.168.1.20:8096", userID: "u1", userName: "alex" };
    for (const bad of [null, 5, "x", [], {}, { serverID: 7 }]) {
      disk.set("t.list", JSON.stringify({ version: 1, jellyfin: [bad, full], plexServers: [bad], webdav: [bad], folders: [bad, { id: "f", name: "F" }] }));
      const s = new MediaServerStore(K);
      expect(s.loaded).toBe(false);
      expect(s.value.jellyfin).toEqual([full]);
      expect(s.value.plexServers).toEqual([]);
      expect(s.value.webdav).toEqual([]);
      expect(s.value.folders).toEqual([{ id: "f", name: "F" }]);
    }
    disk.set("t.list", JSON.stringify({ version: 1, jellyfin: [full], plexServers: [], webdav: [], folders: [] }));
    expect(new MediaServerStore(K).loaded).toBe(true);
  });
  it("the store itself only reads: its changes live in storeWrites.ts (kept off the first page load)", () => {
    const s = new MediaServerStore(K) as unknown as Record<string, unknown>;
    for (const name of ["addJellyfin", "removeJellyfin", "setPlexAccount", "setPlexServers", "setPlexHidden", "setPlexConnection", "removePlex", "addWebDAV", "updateWebDAV", "removeWebDAV", "addFolder", "removeFolder"]) {
      expect(s[name]).toBeUndefined();
    }
  });
  it("one device id, made once", () => {
    const id = new MediaServerStore(K).deviceID();
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(new MediaServerStore(K).deviceID()).toBe(id);
  });
  it("Plex servers replaced, keeping hidden flags and the address in use; an empty list never wipes known servers", () => {
    const s = new MediaServerStore(K);
    serverWrites(s).setPlexAccount({ username: "alex", uuid: "u" }, "ACCOUNT");
    const conn = [{ uri: "https://a.plex.direct:32400", isLocal: true, isRelay: false }];
    serverWrites(s).setPlexServers([{ serverID: "m1", name: "Living Room", connections: conn, accessToken: "T1" }], 1);
    serverWrites(s).setPlexHidden("m1", true);
    serverWrites(s).setPlexConnection("m1", conn[0]!.uri);
    serverWrites(s).setPlexServers([{ serverID: "m1", name: "Living Room 2", connections: conn, accessToken: "T2" }, { serverID: "m2", name: "Office", connections: [], accessToken: "T3" }], 2);
    expect(s.value.plexServers).toEqual([
      { serverID: "m1", name: "Living Room 2", connections: conn, connection: conn[0]!.uri, isHidden: true },
      { serverID: "m2", name: "Office", connections: [], isHidden: false },
    ]);
    expect(s.secret("plex.m1")).toBe("T2");
    serverWrites(s).setPlexServers([], 3);
    expect(s.value.plexServers).toHaveLength(2);
    expect(s.value.plexCheckedAt).toBe(3);
    serverWrites(s).removePlex();
    expect(s.value.plexAccount).toBeUndefined();
    expect(s.value.plexServers).toEqual([]);
    expect(s.secret("plex.account")).toBeUndefined();
    expect(s.secret("plex.m1")).toBeUndefined();
  });
  it("a WebDAV edit keeps the password for the same user and drops it for another", () => {
    const s = new MediaServerStore(K);
    const dav = { id: "d1", name: "NAS", address: "https://dav.example.com", username: "alex" };
    serverWrites(s).addWebDAV(dav, "PW");
    serverWrites(s).updateWebDAV({ ...dav, name: "My NAS" }, "");
    expect(s.secret("webdav.d1")).toBe("PW");
    expect(s.value.webdav[0]).toMatchObject({ name: "My NAS", hasPassword: true });
    serverWrites(s).updateWebDAV({ ...dav, username: "sam" }, "");
    expect(s.secret("webdav.d1")).toBeUndefined();
    expect(s.value.webdav[0]?.hasPassword).toBe(false);
  });
  it("counts libraries and tells listeners", () => {
    const s = new MediaServerStore(K);
    let told = 0;
    s.subscribe(() => { told++; });
    expect(s.hasAny()).toBe(false);
    serverWrites(s).addFolder({ id: "f1", name: "Home Videos" });
    expect(s.hasAny()).toBe(true);
    expect(s.libraryCount(true)).toBe(2);
    expect(told).toBe(1);
  });
  it("reads an older or broken record as empty", () => {
    disk.set("t.list", "{not json");
    expect(new MediaServerStore(K).value.jellyfin).toEqual([]);
  });
  it("keeps one device id in memory when storage refuses the write", () => {
    memoryLocalStorage();
    globalThis.localStorage.setItem = () => { throw new Error("full"); };
    const s = new MediaServerStore(K);
    expect(s.deviceID()).toBe(s.deviceID());
  });
  it("WebDAV without a user keeps no password", () => {
    const s = new MediaServerStore(K);
    serverWrites(s).addWebDAV({ id: "d1", name: "NAS", address: "https://dav.example.com" }, "PW");
    expect(s.value.webdav[0]?.hasPassword).toBe(false);
    expect(s.secret("webdav.d1")).toBeUndefined();
  });
  it("updating an unknown WebDAV server writes nothing", () => {
    const s = new MediaServerStore(K);
    serverWrites(s).updateWebDAV({ id: "nope", name: "X", address: "https://x.example.com", username: "a" }, "PW");
    expect(disk.has("t.list")).toBe(false);
    expect(disk.has("t.secrets")).toBe(false);
    expect(s.secret("webdav.nope")).toBeUndefined();
  });
  it("Plex servers with a repeated id are taken once", () => {
    const s = new MediaServerStore(K);
    serverWrites(s).setPlexServers([
      { serverID: "m1", name: "First", connections: [], accessToken: "T1" },
      { serverID: "m1", name: "Again", connections: [], accessToken: "T2" },
    ], 1);
    expect(s.value.plexServers.map((x) => x.name)).toEqual(["First"]);
    expect(s.secret("plex.m1")).toBe("T1");
  });
});
