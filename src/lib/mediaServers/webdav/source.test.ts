import { describe, expect, it } from "vitest";
import type { LibraryEntry } from "../../library";
import { memoryLocalStorage } from "../../testStorage";
import { FOLDER_RULES } from "../folderRules";
import { nativeSourceID, webIDOf } from "../sourceID";
import type { WebDAVServer } from "../store";
import { WebDAVClient, type DAVEntry } from "./client";
import { walkWebDAV, WEBDAV_LIMITS, WEBDAV_TEXT, WebDAVSource } from "./source";
// fakeWebDAV(): PROPFIND per folder over DAV_FILES (Sintel with its .en.srt and .nfo; .hidden, @eaDir and Sample;
// Flash Gordon's Season 01; /a/b/c/d/e/f/g/deep.mp4), GET for files; Basic auth when given a username.
import { DAV_FILES, DAV_SRT, fakeWebDAV } from "./testServer";

const ADDRESS = "https://dav.example.com";
const open: WebDAVServer = { id: "d1", name: "NAS", address: ADDRESS, hasPassword: false };
const locked: WebDAVServer = { id: "d1", name: "NAS", address: ADDRESS, username: "alex", hasPassword: true };
const client = (srv: ReturnType<typeof fakeWebDAV>, o: { username?: string; password?: string; address?: string } = {}) =>
  new WebDAVClient({ address: o.address ?? ADDRESS, username: o.username, password: o.password, fetch: srv.fetch });
const names = (videos: { entry: DAVEntry }[]) => videos.map((v) => v.entry.name).sort();
const SINTEL = "/Movies/Sintel (2010)/Sintel (2010).mp4";
const signal = () => new AbortController().signal;

describe("WebDAV walk", () => {
  it("keeps native's limits", () => {
    expect(WEBDAV_LIMITS).toEqual({ maxDepth: 6, maxFiles: 20000, maxFolders: 5000, budgetMs: 120000, parallel: 4, topTimeoutMs: 15000, folderTimeoutMs: 15000 });
    expect(FOLDER_RULES.maxSubtitleBytes).toBe(5 * 1_048_576);
  });
  it("finds the videos with their sidecar subtitles, leaving out hidden, skipped and too-deep ones", async () => {
    const srv = fakeWebDAV();
    const walk = await walkWebDAV(client(srv));
    expect(names(walk.videos)).toEqual(["Flash Gordon S01E01.mp4", "Sintel (2010).mp4"]);
    expect(walk.videos.find((v) => v.entry.path === SINTEL)!.subtitles).toEqual(["/Movies/Sintel (2010)/Sintel (2010).en.srt"]);
    expect(walk.complete).toBe(true);
    // Hidden, Synology's and skipped folders are never even listed; nor is the one 7 deep.
    const listed = srv.listed();
    expect(listed.some((p) => /\.hidden|@eaDir|Sample/.test(p))).toBe(false);
    expect(listed).toContain("/a/b/c/d/e/f/");
    expect(listed).not.toContain("/a/b/c/d/e/f/g/");
    // Breadth first: the top, then its folders.
    expect(listed[0]).toBe("/");
    expect(new Set(listed.slice(1, 4))).toEqual(new Set(["/Movies/", "/Shows/", "/a/"]));
  });
  it("a subfolder that fails makes the read incomplete and keeps the others", async () => {
    for (const status of [500, 401, 403]) {
      const walk = await walkWebDAV(client(fakeWebDAV({ failing: { "/Shows/": status } })));
      expect(names(walk.videos)).toEqual(["Sintel (2010).mp4"]);
      expect(walk.complete).toBe(false);
    }
    const unreadable = fakeWebDAV({ raw: { "/Shows/": [] } });
    const original = unreadable.fetch;
    const walk = await walkWebDAV(client({ ...unreadable, fetch: async (i, init) => (String(i).endsWith("/Shows/") ? new Response("<html>", { status: 207 }) : original(i, init)) }));
    expect(walk.complete).toBe(false);
    const dropped = await walkWebDAV(client({ ...unreadable, fetch: async (i, init) => { if (String(i).endsWith("/Shows/")) throw new TypeError("lost"); return original(i, init); } }));
    expect(names(dropped.videos)).toEqual(["Sintel (2010).mp4"]);
    expect(dropped.complete).toBe(false);
  });
  it("a top folder that fails throws", async () => {
    await expect(walkWebDAV(client(fakeWebDAV({ failing: { "/": 500 } })))).rejects.toMatchObject({ name: "HttpError", status: 500 });
    await expect(walkWebDAV(client(fakeWebDAV({ username: "alex", password: "pw" }), { username: "alex", password: "nope" }))).rejects.toMatchObject({ status: 401 });
    await expect(walkWebDAV({ list: async () => { throw new TypeError("down"); } })).rejects.toThrow();
  });
  it("the top folder gets 15 s, the others 15 s each", async () => {
    const timeouts: [string, number][] = [];
    const fake = client(fakeWebDAV());
    await walkWebDAV({ list: (path, timeoutMs, s) => { timeouts.push([path, timeoutMs]); return fake.list(path, timeoutMs, s); } });
    expect(timeouts[0]).toEqual(["/", 15000]);
    expect(timeouts.slice(1).every(([, t]) => t === 15000)).toBe(true);
  });
  it("stops at the most videos, incomplete", async () => {
    const walk = await walkWebDAV(client(fakeWebDAV()), { limits: { maxFiles: 1 } });
    expect(walk.videos).toHaveLength(1);
    expect(walk.complete).toBe(false);
    const files = ["/a/", "/b/"].flatMap((f) => Array.from({ length: 30 }, (_, i) => `${f}${f[1]}${i}.mkv`));
    expect((await walkWebDAV(client(fakeWebDAV({ files })), { limits: { maxFiles: 40 } })).videos).toHaveLength(40);
  });
  it("stops at the most depth: the top and six levels below it", async () => {
    let path = "";
    const files: string[] = [];
    for (let level = 1; level <= 8; level++) { files.push(`${path}/v${level - 1}.mp4`); path += `/d${level}`; }
    files.push(`${path}/v8.mp4`);
    const walk = await walkWebDAV(client(fakeWebDAV({ files })));
    expect(names(walk.videos)).toEqual([0, 1, 2, 3, 4, 5, 6].map((n) => `v${n}.mp4`));
  });
  it("stops at the most listings and at the time budget, keeping what it found", async () => {
    const files = ["/top.mkv", ...DAV_FILES];
    const srv = fakeWebDAV({ files });
    const folders = await walkWebDAV(client(srv), { limits: { parallel: 1, maxFolders: 2 } });
    expect(srv.listed()).toHaveLength(2);
    expect(names(folders.videos)).toEqual(["top.mkv"]);
    expect(folders.complete).toBe(false);
    let t = 0;
    const timed = await walkWebDAV(client(fakeWebDAV({ files })), { now: () => (t += 70_000) });
    expect(names(timed.videos)).toEqual(["top.mkv"]);
    expect(timed.complete).toBe(false);
  });
  it("a listing slower than what's left of the budget stops the walk", async () => {
    const fake = client(fakeWebDAV());
    let t = 0;
    const walk = await walkWebDAV({
      list: (path, ms, s) => (path === "/" ? fake.list(path, ms, s) : new Promise<DAVEntry[]>((_, reject) => s?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))))),
    }, { now: () => (t === 0 ? (t = 1) : 119_990) });
    expect(walk).toEqual({ videos: [], complete: false });
  });
  it("the caller's abort goes through", async () => {
    const abort = new AbortController();
    abort.abort();
    await expect(walkWebDAV(client(fakeWebDAV()), { signal: abort.signal })).rejects.toMatchObject({ name: "AbortError" });
  });
  it("the folder itself under another spelling, ancestors and siblings aren't followed", async () => {
    const srv = fakeWebDAV({
      raw: {
        "/Movies/": ["/MOVIES/", "/Movies/Sintel%20(2010)/", "/movies/", "/", "/Shows/", "/Movies/../"],
        "/Movies/Sintel (2010)/": ["/Movies/Sintel%20%282010%29/", "/Movies/", "/Movies/Sintel%20(2010)/Sintel (2010).mp4"],
      },
    });
    const walk = await walkWebDAV(client(srv));
    expect(names(walk.videos)).toEqual(["Flash Gordon S01E01.mp4", "Sintel (2010).mp4"]);
    expect(srv.listed().filter((p) => p.toLowerCase() === "/movies/")).toEqual(["/Movies/"]);
    expect(srv.listed().filter((p) => p === "/" || p === "/Shows/")).toEqual(["/", "/Shows/"]);
  });
  it("sibling folders that differ only in case are both read", async () => {
    const srv = fakeWebDAV({ files: ["/Movies/Dune (2021).mkv", "/movies/Sintel (2010).mkv"] });
    expect(names((await walkWebDAV(client(srv))).videos)).toEqual(["Dune (2021).mkv", "Sintel (2010).mkv"]);
    expect(srv.listed()).toHaveLength(3);
  });
  it("samples are left out; a big file named so isn't one", async () => {
    const srv = fakeWebDAV({ files: ["/m/sample-movie.mkv", "/m/Movie.mkv"] });
    expect(names((await walkWebDAV(client(srv))).videos)).toEqual(["Movie.mkv"]);
    const big: DAVEntry[] = [{ path: "/Sampler (2020).mkv", name: "Sampler (2020).mkv", isFolder: false, size: 4_000_000_000 }];
    expect(names((await walkWebDAV({ list: async () => big })).videos)).toEqual(["Sampler (2020).mkv"]);
  });
  it("a server under a path", async () => {
    const srv = fakeWebDAV({ mount: "/dav" });
    const walk = await walkWebDAV(client(srv, { address: `${ADDRESS}/dav` }));
    expect(names(walk.videos)).toEqual(["Flash Gordon S01E01.mp4", "Sintel (2010).mp4"]);
    expect(walk.videos.find((v) => v.entry.name === "Sintel (2010).mp4")!.entry.path).toBe(SINTEL);
  });
});

describe("WebDAV source", () => {
  const entryOf = async (source: WebDAVSource, name: string) => (await source.libraryRead(signal())).items.find((i) => i.entry.name === name)!.entry;

  it("is a WebDAV source without markers or transcoding", async () => {
    const s = new WebDAVSource({ server: open, fetch: fakeWebDAV().fetch, localNetwork: false });
    expect([s.key, s.kind, s.displayName, s.canTranscode, s.canHaveMarkers]).toEqual(["dav:d1", "webdav", "NAS", false, false]);
    expect(await s.introRange("x")).toBeUndefined();
    expect(await s.creditsStart("x")).toBeUndefined();
  });
  it("entries: native's ids, file details, folders and the reference", async () => {
    memoryLocalStorage();
    const read = await new WebDAVSource({ server: open, fetch: fakeWebDAV().fetch, localNetwork: false }).libraryRead(signal());
    expect(read.complete).toBe(true);
    const native = await nativeSourceID(`dav:d1:${SINTEL}`);
    const sintel = read.items.find((i) => i.entry.name === "Sintel (2010).mp4")!;
    expect(sintel).toEqual({
      entry: {
        id: webIDOf(native), name: "Sintel (2010).mp4", size: 1000, createdAt: "2026-10-29T21:13:06", startFrom: 0,
        folderName: "Sintel (2010)", grandparentName: "Movies",
        source: { kind: "webdav", sourceID: "d1", path: SINTEL, subtitles: ["/Movies/Sintel (2010)/Sintel (2010).en.srt"], fileKey: native.toString() },
      },
    });
    const episode = read.items.find((i) => i.entry.name === "Flash Gordon S01E01.mp4")!.entry;
    expect([episode.folderName, episode.grandparentName]).toEqual(["Season 01", "Flash Gordon"]);
    expect(episode.source).not.toHaveProperty("subtitles");
    expect(new Set(read.items.map((i) => i.entry.id)).size).toBe(read.items.length);
  });
  it("an incomplete walk is an incomplete read", async () => {
    memoryLocalStorage();
    const read = await new WebDAVSource({ server: open, fetch: fakeWebDAV({ failing: { "/Shows/": 500 } }).fetch, localNetwork: false }).libraryRead(signal());
    expect(read.complete).toBe(false);
    expect(read.items.map((i) => i.entry.name)).toEqual(["Sintel (2010).mp4"]);
  });
  it("streams the file itself; a signed-in server's header goes to the media-auth worker", async () => {
    memoryLocalStorage();
    const signedIn = new WebDAVSource({ server: locked, password: "pw", fetch: fakeWebDAV({ username: "alex", password: "pw" }).fetch, localNetwork: false });
    const entry = await entryOf(signedIn, "Sintel (2010).mp4");
    const url = `${ADDRESS}/Movies/Sintel%20%282010%29/Sintel%20%282010%29.mp4`;
    expect(await signedIn.stream(entry)).toEqual({ type: "file", url, auth: { prefix: `${ADDRESS}/`, name: "Authorization", value: `Basic ${btoa("alex:pw")}`, local: false } });
    const plain = new WebDAVSource({ server: open, fetch: fakeWebDAV().fetch, localNetwork: false });
    expect(await plain.stream(await entryOf(plain, "Sintel (2010).mp4"))).toEqual({ type: "file", url });
  });
  it("a home-network server's rule says so, for the worker's targetAddressSpace", async () => {
    memoryLocalStorage();
    const s = new WebDAVSource({ server: locked, password: "pw", fetch: fakeWebDAV({ username: "alex", password: "pw" }).fetch, localNetwork: true });
    const stream = await s.stream(await entryOf(s, "Sintel (2010).mp4"));
    expect(stream.type === "file" && stream.auth?.local).toBe(true);
  });
  it("the media-auth prefix is the server's address with a trailing slash", async () => {
    memoryLocalStorage();
    const s = new WebDAVSource({ server: { ...locked, address: `${ADDRESS}/dav` }, password: "pw", fetch: fakeWebDAV({ username: "alex", password: "pw", mount: "/dav" }).fetch, localNetwork: false });
    const stream = await s.stream(await entryOf(s, "Sintel (2010).mp4"));
    expect(stream.type === "file" && stream.auth?.prefix).toBe(`${ADDRESS}/dav/`);
  });
  it("sidecar subtitles, read with the header", async () => {
    memoryLocalStorage();
    const srv = fakeWebDAV({ username: "alex", password: "pw" });
    const s = new WebDAVSource({ server: locked, password: "pw", fetch: srv.fetch, localNetwork: false });
    const entry = await entryOf(s, "Sintel (2010).mp4");
    const subtitles = await s.subtitles(entry);
    expect(subtitles).toEqual([{ id: "/Movies/Sintel (2010)/Sintel (2010).en.srt", language: "en", title: "Sintel (2010).en.srt", forced: false, sdh: false, embedded: false }]);
    expect(await s.subtitleText(entry, subtitles[0]!.id)).toBe(DAV_SRT);
    const get = srv.requests.at(-1)!;
    expect([get.method, get.path, get.authorization]).toEqual(["GET", "/Movies/Sintel (2010)/Sintel (2010).en.srt", `Basic ${btoa("alex:pw")}`]);
    // Only the entry's own sidecars are read.
    await expect(s.subtitleText(entry, "/etc/passwd")).rejects.toThrow();
    expect(await s.subtitles(await entryOf(s, "Flash Gordon S01E01.mp4"))).toEqual([]);
  });
  it("a sidecar in windows-1251 reads as Cyrillic", async () => {
    memoryLocalStorage();
    const russian = "Привет, как дела?";
    const table = new Map<string, number>();
    const decoder = new TextDecoder("windows-1251");
    for (let b = 0; b < 256; b++) table.set(decoder.decode(new Uint8Array([b])), b);
    const bytes = new Uint8Array([...russian].map((c) => table.get(c)!));
    const srv = fakeWebDAV();
    const original = srv.fetch;
    const s = new WebDAVSource({ server: open, fetch: async (i, init) => (String(i).endsWith(".srt") ? new Response(bytes) : original(i, init)), localNetwork: false });
    const entry = await entryOf(s, "Sintel (2010).mp4");
    expect(await s.subtitleText(entry, "/Movies/Sintel (2010)/Sintel (2010).en.srt")).toBe(russian);
  });
  it("no server position, no reports; chapters read the file with the header", async () => {
    memoryLocalStorage();
    const srv = fakeWebDAV({ username: "alex", password: "pw" });
    const s = new WebDAVSource({ server: locked, password: "pw", fetch: srv.fetch, localNetwork: false });
    const entry = await entryOf(s, "Sintel (2010).mp4");
    const before = srv.requests.length;
    expect(await s.position(entry, signal())).toBeUndefined();
    await s.report({ type: "started", seconds: 1 }, entry);
    await s.report({ type: "played" }, entry);
    expect(srv.requests).toHaveLength(before);
    const access = (await s.rangeRead(entry))!;
    const response = await access.fetch(await access.originalURL(), { headers: { Range: "bytes=0-15" } });
    expect(response.status).toBe(206);
    expect(srv.requests.at(-1)!.range).toBe("bytes=0-15");
  });
  it("refuses an entry from elsewhere", async () => {
    const s = new WebDAVSource({ server: open, fetch: fakeWebDAV().fetch, localNetwork: false });
    const other: LibraryEntry = { id: -1, name: "x.mp4", startFrom: 0, source: { kind: "webdav", sourceID: "d2", path: "/x.mp4", fileKey: "-1" } };
    await expect(s.stream(other)).rejects.toThrow();
    await expect(s.report({ type: "played" }, other)).resolves.toBeUndefined();
  });
  it("words", () => {
    expect(WEBDAV_TEXT).toEqual({
      cors: "Couldn't read this server from the browser. It may be off, on another network, or not allow this site (CORS).",
      wrongPassword: "Wrong username or password.",
      badAddress: "Enter the server's address, like 192.168.1.20:5005 or https://dav.example.com.",
    });
  });
});
