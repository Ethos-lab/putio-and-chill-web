import { beforeEach, describe, expect, it } from "vitest";
import { memoryLocalStorage } from "../testStorage";
import { MediaServerStore } from "./store";

const K = { list: "t.list", secrets: "t.secrets", device: "t.device" };
const jf = { serverID: "s1", name: "Home", address: "http://192.168.1.20:8096", userID: "u1", userName: "alex" };

describe("media server store", () => {
  let disk: Map<string, string>;
  beforeEach(() => { disk = memoryLocalStorage(); });

  it("keeps secrets apart from the list, under native's names", () => {
    const s = new MediaServerStore(K);
    s.addJellyfin(jf, "TOKEN-1");
    expect(disk.get("t.list")).not.toContain("TOKEN-1");
    expect(JSON.parse(disk.get("t.secrets")!)).toEqual({ "jellyfin.s1": "TOKEN-1" });
    expect(new MediaServerStore(K).secret("jellyfin.s1")).toBe("TOKEN-1");
    s.removeJellyfin("s1");
    expect(s.secret("jellyfin.s1")).toBeUndefined();
    expect(s.value.jellyfin).toEqual([]);
  });
  it("one device id, made once", () => {
    const id = new MediaServerStore(K).deviceID();
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(new MediaServerStore(K).deviceID()).toBe(id);
  });
  it("Plex servers replaced, keeping hidden flags and the address in use; an empty list never wipes known servers", () => {
    const s = new MediaServerStore(K);
    s.setPlexAccount({ username: "alex", uuid: "u" }, "ACCOUNT");
    const conn = [{ uri: "https://a.plex.direct:32400", isLocal: true, isRelay: false }];
    s.setPlexServers([{ serverID: "m1", name: "Living Room", connections: conn, accessToken: "T1" }], 1);
    s.setPlexHidden("m1", true);
    s.setPlexConnection("m1", conn[0]!.uri);
    s.setPlexServers([{ serverID: "m1", name: "Living Room 2", connections: conn, accessToken: "T2" }, { serverID: "m2", name: "Office", connections: [], accessToken: "T3" }], 2);
    expect(s.value.plexServers).toEqual([
      { serverID: "m1", name: "Living Room 2", connections: conn, connection: conn[0]!.uri, isHidden: true },
      { serverID: "m2", name: "Office", connections: [], isHidden: false },
    ]);
    expect(s.secret("plex.m1")).toBe("T2");
    s.setPlexServers([], 3);
    expect(s.value.plexServers).toHaveLength(2);
    expect(s.value.plexCheckedAt).toBe(3);
    s.removePlex();
    expect(s.value.plexAccount).toBeUndefined();
    expect(s.value.plexServers).toEqual([]);
    expect(s.secret("plex.account")).toBeUndefined();
    expect(s.secret("plex.m1")).toBeUndefined();
  });
  it("a WebDAV edit keeps the password for the same user and drops it for another", () => {
    const s = new MediaServerStore(K);
    const dav = { id: "d1", name: "NAS", address: "https://dav.example.com", username: "alex" };
    s.addWebDAV(dav, "PW");
    s.updateWebDAV({ ...dav, name: "My NAS" }, "");
    expect(s.secret("webdav.d1")).toBe("PW");
    expect(s.value.webdav[0]).toMatchObject({ name: "My NAS", hasPassword: true });
    s.updateWebDAV({ ...dav, username: "sam" }, "");
    expect(s.secret("webdav.d1")).toBeUndefined();
    expect(s.value.webdav[0]?.hasPassword).toBe(false);
  });
  it("counts libraries and tells listeners", () => {
    const s = new MediaServerStore(K);
    let told = 0;
    s.subscribe(() => { told++; });
    expect(s.hasAny()).toBe(false);
    s.addFolder({ id: "f1", name: "Home Videos" });
    expect(s.hasAny()).toBe(true);
    expect(s.libraryCount(true)).toBe(2);
    expect(told).toBe(1);
  });
  it("reads an older or broken record as empty", () => {
    disk.set("t.list", "{not json");
    expect(new MediaServerStore(K).value.jellyfin).toEqual([]);
  });
});
