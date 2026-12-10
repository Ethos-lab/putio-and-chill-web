import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { indexedDBHandles } from "../lib/mediaServers/folders/access";
import { JellyfinClient } from "../lib/mediaServers/jellyfin/client";
import { PlexServerClient } from "../lib/mediaServers/plex/client";
import { PlexTV } from "../lib/mediaServers/plex/plexTV";
import { WebDAVClient } from "../lib/mediaServers/webdav/client";
import { WebDAVSource } from "../lib/mediaServers/webdav/source";
import {
  FAKE_HOSTS, fakeHandleStore, fakeMediaLog, handleMediaServer, homeVideosFolder, installFakeMediaServers, ownsMediaServer,
} from "./fakeMediaServers";

const call = (url: string, init?: RequestInit, now = () => 0) => handleMediaServer(new Request(url, init), now);

describe("fake media servers", () => {
  it("owns only its .invalid hosts and plex.tv", () => {
    expect(ownsMediaServer(new URL("https://jellyfin.fake.invalid/System/Info/Public"))).toBe(true);
    expect(ownsMediaServer(new URL("https://plex.tv/api/v2/pins"))).toBe(true);
    expect(ownsMediaServer(new URL("https://dav.fake.invalid/"))).toBe(true);
    expect(ownsMediaServer(new URL("https://example.com/"))).toBe(false);
    expect(ownsMediaServer(new URL("https://jellyfin.example.com/"))).toBe(false);
  });
  it("Jellyfin: Quick Connect approves after 6 s; the password is alex / fake", async () => {
    const start = await (await call("https://jellyfin.fake.invalid/QuickConnect/Initiate", { method: "POST" })).json();
    expect((await (await call(`https://jellyfin.fake.invalid/QuickConnect/Connect?secret=${start.Secret}`, undefined, () => 5999)).json()).Authenticated).toBe(false);
    expect((await (await call(`https://jellyfin.fake.invalid/QuickConnect/Connect?secret=${start.Secret}`, undefined, () => 6000)).json()).Authenticated).toBe(true);
    expect((await call("https://jellyfin.fake.invalid/Users/AuthenticateByName", { method: "POST", body: JSON.stringify({ Username: "alex", Pw: "nope" }) })).status).toBe(401);
  });
  it("Plex: the PIN is claimed after 6 s, and the server answers identity", async () => {
    const pin = await (await call("https://plex.tv/api/v2/pins", { method: "POST" })).json();
    expect(pin.code).toBe("FAKE");
    expect((await (await call(`https://plex.tv/api/v2/pins/${pin.id}`, undefined, () => 6000)).json()).authToken).toBeTruthy();
    const id = await (await call("https://192-168-1-20.fake-plex.invalid:32400/identity")).json();
    expect(id.MediaContainer.machineIdentifier).toBe("fake-plex-1");
  });
  it("WebDAV: PROPFIND needs alex:fake; preflights are allowed", async () => {
    expect((await call("https://dav.fake.invalid/", { method: "PROPFIND", headers: { Depth: "1" } })).status).toBe(401);
    const ok = await call("https://dav.fake.invalid/Movies/", { method: "PROPFIND", headers: { Depth: "1", Authorization: `Basic ${btoa("alex:fake")}` } });
    expect(ok.status).toBe(207);
    expect(await ok.text()).toContain("Sintel%20(2010)");
    expect((await call("https://dav.fake.invalid/", { method: "OPTIONS" })).headers.get("access-control-allow-methods")).toContain("PROPFIND");
  });
});

describe("the clients against the fakes", () => {
  /** A fetch into the fakes at a time the test moves. */
  const at = (t: { now: number }): typeof fetch => (input, init) => handleMediaServer(new Request(input as string, init), () => t.now);

  it("Jellyfin: Fake Jellyfin, alex / fake, Arrival and two Bluey episodes with an intro", async () => {
    const t = { now: 0 };
    const anon = new JellyfinClient({ address: `https://${FAKE_HOSTS.jellyfin}`, deviceID: "d", fetch: at(t) });
    expect((await anon.publicInfo()).name).toBe("Fake Jellyfin");
    await expect(anon.signIn("sam", "fake")).rejects.toThrow();
    const auth = await anon.signIn("alex", "fake");
    const client = new JellyfinClient({ address: `https://${FAKE_HOSTS.jellyfin}`, deviceID: "d", token: auth.accessToken, fetch: at(t) });
    const views = await client.views(auth.userID);
    const movies = await client.items(auth.userID, views.find((v) => v.kind === "movies")!.id, "Movie");
    expect(movies.map((m) => m.Name)).toContain("Arrival");
    const episodes = await client.items(auth.userID, views.find((v) => v.kind === "tvshows")!.id, "Episode");
    expect(episodes.map((e) => [e.SeriesName, e.ParentIndexNumber, e.IndexNumber])).toEqual([["Bluey", 1, 2], ["Bluey", 1, 3]]);
    expect(await client.segments("ep-2")).toEqual({ intro: { start: 15, end: 45 }, creditsStart: 370 });
  });

  it("Jellyfin Quick Connect: waiting before 6 s, signed in after", async () => {
    const t = { now: 100_000 };
    const client = new JellyfinClient({ address: `https://${FAKE_HOSTS.jellyfin}`, deviceID: "d", fetch: at(t) });
    expect(await client.quickConnectEnabled()).toBe(true);
    const { secret } = await client.quickConnectStart();
    t.now += 3_000;
    expect(await client.quickConnectApproved(secret)).toBe(false);
    await expect(client.quickConnectSignIn(secret)).rejects.toThrow();
    t.now += 3_000;
    expect(await client.quickConnectApproved(secret)).toBe(true);
    expect((await client.quickConnectSignIn(secret)).accessToken).toBeTruthy();
  });

  it("plex.tv: one PIN per start, alex-fake, Living Room with a local, a remote and a relay address", async () => {
    const t = { now: 200_000 };
    const tv = new PlexTV({ deviceID: "d", fetch: at(t) });
    const before = fakeMediaLog.plexPins();
    const pin = await tv.createPin();
    expect(fakeMediaLog.plexPins()).toBe(before + 1);
    t.now += 5_999;
    expect(await tv.pinToken(pin.id)).toBeUndefined();
    t.now += 1;
    const token = await tv.pinToken(pin.id);
    expect(typeof token).toBe("string");
    expect(await tv.pinToken(999_999)).toBe("expired");
    expect((await tv.user(token as string)).username).toBe("alex-fake");
    const [server] = await tv.servers(token as string);
    expect(server!.name).toBe("Living Room");
    expect(server!.serverID).toBe("fake-plex-1");
    expect(server!.connections).toEqual([
      { uri: "https://192-168-1-20.fake-plex.invalid:32400", isLocal: true, isRelay: false },
      { uri: "https://1-2-3-4.fake-plex.invalid:32400", isLocal: false, isRelay: false },
      { uri: "https://relay.fake-plex.invalid:8443", isLocal: false, isRelay: true },
    ]);
    // Every address reaches the same server, with the server's own token.
    for (const c of server!.connections) {
      const plex = new PlexServerClient({ uri: c.uri, token: server!.accessToken, deviceID: "d", fetch: at(t) });
      expect(await plex.identity()).toBe("fake-plex-1");
    }
    const plex = new PlexServerClient({ uri: server!.connections[0]!.uri, token: server!.accessToken, deviceID: "d", fetch: at(t) });
    const bluey = await plex.metadata("704", true);
    expect(bluey.Marker).toEqual([
      { type: "intro", startTimeOffset: 20_000, endTimeOffset: 50_000 },
      { type: "credits", startTimeOffset: 375_000, endTimeOffset: 420_000, final: true },
    ]);
    const movies = await plex.all("1", 1);
    expect(movies.map((m) => m.title)).toContain("Inside Out");
  });

  it("WebDAV: Sintel with its sidecar, and Flash Gordon; a wrong password is 401", async () => {
    const t = { now: 0 };
    const dav = new WebDAVClient({ address: `https://${FAKE_HOSTS.webdav}`, username: "alex", password: "fake", fetch: at(t) });
    expect((await dav.list("/Movies/Sintel (2010)", 1000)).map((e) => e.name)).toEqual(["Sintel (2010).mp4", "Sintel (2010).en.srt"]);
    expect((await dav.list("/Shows/Flash Gordon/Season 01", 1000)).map((e) => e.name)).toEqual(["Flash Gordon S01E01.mp4"]);
    const wrong = new WebDAVClient({ address: `https://${FAKE_HOSTS.webdav}`, username: "alex", password: "nope", fetch: at(t) });
    await expect(wrong.list("/", 1000)).rejects.toMatchObject({ status: 401 });
  });

  it("every resume point is inside the 7-minute test stream", async () => {
    const t = { now: 0 };
    const auth = await new JellyfinClient({ address: `https://${FAKE_HOSTS.jellyfin}`, deviceID: "d", fetch: at(t) }).signIn("alex", "fake");
    const jf = new JellyfinClient({ address: `https://${FAKE_HOSTS.jellyfin}`, deviceID: "d", token: auth.accessToken, fetch: at(t) });
    for (const id of ["movie-1", "movie-2", "ep-2", "ep-3"]) {
      expect((await jf.item(auth.userID, id)).UserData?.PlaybackPositionTicks ?? 0).toBeLessThan(420 * 10_000_000);
    }
    const px = new PlexServerClient({ uri: `https://${FAKE_HOSTS.plexServer}:32400`, token: "fake-plex-server-token", deviceID: "d", fetch: at(t) });
    for (const key of ["501", "502", "704"]) expect(Number((await px.metadata(key)).viewOffset ?? 0)).toBeLessThan(420_000);
  });

  it("the log keeps method, host and path only, and picks out the reports", async () => {
    await call(`https://${FAKE_HOSTS.plexServer}:32400/:/timeline?ratingKey=704&time=1000&state=playing`, { headers: { "X-Plex-Token": "fake-plex-server-token" } });
    const last = fakeMediaLog.reports().at(-1)!;
    expect(last).toMatchObject({ method: "GET", host: `${FAKE_HOSTS.plexServer}:32400`, path: "/:/timeline" });
    expect(JSON.stringify(fakeMediaLog.requests())).not.toContain("fake-plex-server-token");
  });
});

describe("the fake folder", () => {
  const memory = () => {
    let ids: string[] = [];
    return { load: () => ids, save: (next: string[]) => { ids = next; } };
  };

  it("Home Videos holds Big Buck Bunny and its English sidecar, at prompt until asked", async () => {
    const tree = homeVideosFolder(new Uint8Array(1024));
    const names: string[] = [];
    for await (const [name] of tree.root.entries()) names.push(name);
    expect(names).toEqual(["Big Buck Bunny (2008).mp4", "Big Buck Bunny (2008).en.vtt"]);
    expect(await tree.root.queryPermission!()).toBe("prompt");
    expect(await tree.root.requestPermission!()).toBe("granted");
    const video = await (await tree.root.getFileHandle("Big Buck Bunny (2008).mp4")).getFile();
    expect(video.size).toBe(1024);
  });

  it("the handle store keeps ids, and after a reload makes the folder again at prompt", async () => {
    const storage = memory();
    const page1 = homeVideosFolder(new Uint8Array(4));
    page1.permission.state = "granted";
    const store1 = fakeHandleStore(async () => page1, storage);
    await store1.put("f1", page1.root);
    expect((await store1.all()).map(([id]) => id)).toEqual(["f1"]);
    expect(await store1.get("other")).toBeUndefined();

    // A reload: a new page, a new tree, the same ids.
    const store2 = fakeHandleStore(async () => homeVideosFolder(new Uint8Array(4)), storage);
    const again = await store2.get("f1");
    expect(again?.name).toBe("Home Videos");
    expect(await again!.queryPermission!()).toBe("prompt");
    await store2.delete("f1");
    expect(await store2.all()).toEqual([]);
  });
});

const realHandles = { ...indexedDBHandles };

describe("installFakeMediaServers", () => {
  // It patches the clients and the handle store for the page: each test gets them back as they were.
  const g = globalThis as unknown as { window?: unknown };
  let restore: () => void = () => {};
  beforeEach(() => {
    const saved = {
      window: g.window,
      jellyfinHLS: JellyfinClient.prototype.hlsURL,
      plexHLS: PlexServerClient.prototype.hlsURL,
      fileURL: WebDAVClient.prototype.fileURL,
      stream: WebDAVSource.prototype.stream,
      handles: { ...indexedDBHandles },
    };
    restore = () => {
      g.window = saved.window;
      JellyfinClient.prototype.hlsURL = saved.jellyfinHLS;
      PlexServerClient.prototype.hlsURL = saved.plexHLS;
      WebDAVClient.prototype.fileURL = saved.fileURL;
      WebDAVSource.prototype.stream = saved.stream;
      Object.assign(indexedDBHandles, saved.handles);
    };
    g.window = { location: { origin: "http://localhost:5174" } };
  });
  afterEach(() => restore());

  it("points the fake servers' streams at the dev server's media, and leaves other servers alone", async () => {
    installFakeMediaServers({ hls: true, mp4: true });
    const jf = (address: string) => new JellyfinClient({ address, deviceID: "d", token: "T", fetch });
    expect(jf(`https://${FAKE_HOSTS.jellyfin}`).hlsURL("ep-2", "ep-2", "s")).toBe("http://localhost:5174/fake-media/bluey/index.m3u8");
    expect(jf("https://jellyfin.example.com").hlsURL("ep-2", "ep-2", "s")).toMatch(/^https:\/\/jellyfin\.example\.com\/Videos\/ep-2\/master\.m3u8/);
    const px = new PlexServerClient({ uri: `https://${FAKE_HOSTS.plexRelay}:8443`, token: "T", deviceID: "d", fetch });
    expect(px.hlsURL({ key: "/library/metadata/704", session: "s", directStreamVideo: true, relay: true })).toBe("http://localhost:5174/fake-media/bluey/index.m3u8");

    const dav = new WebDAVClient({ address: `https://${FAKE_HOSTS.webdav}`, username: "alex", password: "fake", fetch });
    expect(dav.fileURL("/Movies/Sintel (2010)/Sintel (2010).mp4")).toBe("http://localhost:5174/fake-media/sample.mp4");
    expect(dav.fileURL("/Movies/Sintel (2010)/Sintel (2010).en.srt")).toBe(`https://${FAKE_HOSTS.webdav}/Movies/Sintel%20%282010%29/Sintel%20%282010%29.en.srt`);
    expect(new WebDAVClient({ address: "https://nas.example.com", fetch }).fileURL("/a.mp4")).toBe("https://nas.example.com/a.mp4");
    // Same origin: no sign-in for the media-auth worker.
    const fakeThis = { client: dav, ref: () => ({ path: "/Movies/Sintel (2010)/Sintel (2010).mp4" }) };
    const stream = await WebDAVSource.prototype.stream.call(fakeThis as never, {} as never);
    expect(stream).toEqual({ type: "file", url: "http://localhost:5174/fake-media/sample.mp4" });
  });

  it("is undone after each test", () => {
    expect(new JellyfinClient({ address: `https://${FAKE_HOSTS.jellyfin}`, deviceID: "d", token: "T", fetch }).hlsURL("ep-2", "ep-2", "s"))
      .toMatch(/^https:\/\/jellyfin\.fake\.invalid\/Videos\/ep-2\/master\.m3u8/);
    expect(new WebDAVClient({ address: `https://${FAKE_HOSTS.webdav}`, fetch }).fileURL("/a.mp4")).toBe(`https://${FAKE_HOSTS.webdav}/a.mp4`);
    expect(indexedDBHandles.get).toBe(realHandles.get);
  });
});
