import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryLocalStorage } from "../testStorage";
import { JellyfinSource } from "../mediaServers/jellyfin/source";
import { fakeJellyfin } from "../mediaServers/jellyfin/testServer";
import { PlexSource } from "../mediaServers/plex/source";
import { fakePlex } from "../mediaServers/plex/testServer";
import type { MediaAuthRule, MediaSource, PlaybackReport, PlayStream } from "../mediaServers/types";
import { WebDAVSource } from "../mediaServers/webdav/source";
import { DAV_SRT, fakeWebDAV } from "../mediaServers/webdav/testServer";
import { mediaSubtitles, PlayError, playSourceFor, PlayReporter, WEBDAV_SIGN_IN_TEXT } from "./playSource";

const auth = vi.hoisted(() => ({
  supported: true,
  hold: undefined as undefined | ((rule: MediaAuthRule) => Promise<{ stop: () => void; repost: () => Promise<void> }>),
}));
vi.mock("../mediaServers/mediaAuth", () => ({
  mediaAuthSupported: () => auth.supported,
  holdMediaAuth: (rule: MediaAuthRule) => auth.hold!(rule),
}));

describe("play reporter", () => {
  it("started once, progress with saves, played once, stopped once", () => {
    const sent: PlaybackReport[] = [];
    const r = new PlayReporter({ report: async (e) => { sent.push(e); }, enabled: () => true });
    r.playing(0); r.playing(5);
    r.saved(10, false); r.saved(20, true);
    r.watched(); r.watched();
    r.closed(30); r.closed(31); r.saved(40, false);
    expect(sent).toEqual([
      { type: "started", seconds: 0 }, { type: "progress", seconds: 10, paused: false }, { type: "progress", seconds: 20, paused: true },
      { type: "played" }, { type: "stopped", seconds: 30 },
    ]);
  });
  it("another profile reports nothing", () => {
    const sent: PlaybackReport[] = [];
    const r = new PlayReporter({ report: async (e) => { sent.push(e); }, enabled: () => false });
    r.playing(0); r.saved(10, false); r.watched(); r.closed(20);
    expect(sent).toEqual([]);
  });
  it("a report that fails never throws", () => {
    const r = new PlayReporter({ report: async () => { throw new Error("down"); }, enabled: () => true });
    expect(() => { r.playing(0); r.closed(1); }).not.toThrow();
  });
  it("a report that throws at once never throws either", () => {
    const r = new PlayReporter({ report: () => { throw new Error("down"); }, enabled: () => true });
    expect(() => { r.playing(0); r.saved(10, false); r.watched(); r.closed(11); }).not.toThrow();
  });
  it("as native: a save, the watched point or the close before `playing` says started first", () => {
    for (const first of [(r: PlayReporter) => r.saved(12, true), (r: PlayReporter) => r.watched(), (r: PlayReporter) => r.closed(7)]) {
      const sent: PlaybackReport[] = [];
      const r = new PlayReporter({ report: async (e) => { sent.push(e); }, enabled: () => true });
      first(r);
      expect(sent[0]?.type).toBe("started");
      r.playing(20);
      expect(sent.filter((e) => e.type === "started")).toHaveLength(1);
    }
  });
  it("as native: started says the resume point when a save, the watched point or the close comes first", () => {
    for (const first of [(r: PlayReporter) => r.saved(612, true), (r: PlayReporter) => r.watched(), (r: PlayReporter) => r.closed(700)]) {
      const sent: PlaybackReport[] = [];
      const r = new PlayReporter({ report: async (e) => { sent.push(e); }, enabled: () => true });
      r.startsAt(600);
      first(r);
      expect(sent[0]).toEqual({ type: "started", seconds: 600 });
    }
    const sent: PlaybackReport[] = [];
    const r = new PlayReporter({ report: async (e) => { sent.push(e); }, enabled: () => true });
    r.startsAt(600);
    r.playing(603);
    expect(sent[0]).toEqual({ type: "started", seconds: 603 });
  });
  it("closedIfStarted: stopped only after started (native stop(at:)), once", () => {
    const sent: PlaybackReport[] = [];
    const r = new PlayReporter({ report: async (e) => { sent.push(e); }, enabled: () => true });
    r.closedIfStarted(0);
    expect(sent).toEqual([]);
    r.playing(3); r.closedIfStarted(0); r.closedIfStarted(0); r.saved(10, false);
    expect(sent).toEqual([{ type: "started", seconds: 3 }, { type: "stopped", seconds: 0 }]);
  });
  it("nothing starts again after the close", () => {
    const sent: PlaybackReport[] = [];
    const r = new PlayReporter({ report: async (e) => { sent.push(e); }, enabled: () => true });
    r.playing(0); r.closed(4); r.playing(5); r.watched();
    expect(sent).toEqual([{ type: "started", seconds: 0 }, { type: "stopped", seconds: 4 }]);
  });
});

const fakeSource = (over: Record<string, unknown> = {}) => ({
  key: "jf:s1", kind: "jellyfin", displayName: "Home", canTranscode: true, canHaveMarkers: true,
  stream: async () => ({ type: "hls", url: "https://jf/master.m3u8", headers: { Authorization: "MediaBrowser …" } }),
  position: async () => ({ seconds: 615, played: false }), report: async () => {},
  subtitles: async () => [], subtitleText: async () => "WEBVTT", rangeRead: async () => undefined, introRange: async () => undefined, creditsStart: async () => 370,
  ...over,
}) as unknown as MediaSource;
const jfEntry = { id: -10, name: "e.mkv", startFrom: 0, source: { kind: "jellyfin", serverID: "s1", itemID: "ep-2", fileKey: "-1" } } as never;

describe("play sources", () => {
  it("put.io: its HLS, no source position, put.io's subtitles", async () => {
    const putio = { hlsURL: (id: number) => `https://x/hls/${id}.m3u8`, subtitles: async () => [{ key: "k", language: "English" }], subtitleVTT: async () => "WEBVTT", originalURL: async () => "https://x/orig" } as never;
    const p = playSourceFor({ id: 5, name: "a.mkv", startFrom: 0 }, 5, { putio, isMain: () => true });
    expect(p.kind).toBe("putio");
    expect(await p.stream()).toEqual({ type: "hls", url: "https://x/hls/5.m3u8", headers: {} });
    expect(await p.position(new AbortController().signal)).toBeUndefined();
    expect(p.subtitles.name).toBe("put.io");
    expect(p.markers).toBeUndefined();
  });
  it("put.io: its subtitles and chapters, and its reporter sends nothing (positionSync does)", async () => {
    const calls: string[] = [];
    const putio = {
      hlsURL: (id: number) => `https://x/hls/${id}.m3u8`,
      subtitles: async (id: number) => { calls.push(`list ${id}`); return [{ key: "k", language: "English" }]; },
      subtitleVTT: async (id: number, key: string) => { calls.push(`text ${id} ${key}`); return "WEBVTT"; },
      originalURL: async (id: number) => `https://x/orig/${id}`,
    } as never;
    const p = playSourceFor(undefined, 7, { putio, isMain: () => true });
    expect(p.name).toBe("put.io");
    expect(await p.subtitles.list()).toEqual([{ key: "k", language: "English" }]);
    expect(await p.subtitles.text("k")).toBe("WEBVTT");
    expect(calls).toEqual(["list 7", "text 7 k"]);
    expect(await (await p.chapters())!.originalURL()).toBe("https://x/orig/7");
    expect(() => { p.reporter.playing(0); p.reporter.closed(3); }).not.toThrow();
  });
  it("put.io without a client can't play", () => {
    expect(() => playSourceFor({ id: 5, name: "a.mkv", startFrom: 0 }, 5, { isMain: () => true })).toThrow();
  });
  it("a media server: its stream, position, reports, subtitles under its name, markers by item id", async () => {
    const reports: PlaybackReport[] = [];
    const source = {
      key: "jf:s1", kind: "jellyfin", displayName: "Home", canTranscode: true, canHaveMarkers: true,
      stream: async () => ({ type: "hls", url: "https://jf/master.m3u8", headers: { Authorization: "MediaBrowser …" } }),
      position: async () => ({ seconds: 615, played: false }), report: async (e: PlaybackReport) => { reports.push(e); },
      subtitles: async () => [{ id: "2", language: "en", title: "English", forced: true, sdh: false, embedded: false }],
      subtitleText: async () => "WEBVTT", rangeRead: async () => undefined, introRange: async () => undefined, creditsStart: async () => 370,
    } as never;
    const entry = { id: -10, name: "e.mkv", startFrom: 0, source: { kind: "jellyfin", serverID: "s1", itemID: "ep-2", fileKey: "-1" } } as never;
    const p = playSourceFor(entry, -10, { source, isMain: () => true });
    expect(p.name).toBe("Home");
    expect(p.markers?.itemID).toBe("ep-2");
    expect(await p.position(new AbortController().signal)).toEqual({ seconds: 615, played: false });
    expect(await p.subtitles.list()).toEqual([{ key: "2", language: "English", language_code: "en", name: "English Forced", source: "folder" }]);
    p.reporter.playing(0);
    expect(reports).toEqual([{ type: "started", seconds: 0 }]);
  });
  it("embedded server subtitles count as inside the file", async () => {
    const source = { subtitles: async () => [{ id: "1", language: "fr", title: "Français", forced: false, sdh: true, embedded: true }], subtitleText: async () => "" } as never;
    expect((await mediaSubtitles(source, {} as never).list())[0]).toMatchObject({ source: "embedded", name: "Français SDH" });
  });
  it("a subtitle without a language has none; an odd code keeps the code only", async () => {
    const source = fakeSource({
      subtitles: async () => [
        { id: "1", title: "Track", forced: false, sdh: false, embedded: false },
        { id: "2", language: "not a code!", title: "Odd", forced: false, sdh: false, embedded: false },
        { id: "3", language: "und", title: "Undetermined", forced: false, sdh: false, embedded: true },
        { id: "4", language: "eng", title: "English", forced: false, sdh: false, embedded: true },
      ],
    });
    const list = await mediaSubtitles(source, jfEntry).list();
    expect(list[2]).toMatchObject({ language: undefined, language_code: "und" });
    expect(list[3]).toMatchObject({ language: "English", language_code: "eng" });
    expect(list[0]).toEqual({ key: "1", language: undefined, language_code: undefined, name: "Track", source: "folder" });
    expect(list[1]).toMatchObject({ key: "2", language: undefined, language_code: "not a code!" });
  });
  it("SRT text becomes WebVTT; WebVTT stays as it is", async () => {
    const texts: Record<string, string> = { srt: "1\n00:00:01,000 --> 00:00:03,000\nHello\n", vtt: "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nHi\n" };
    const source = fakeSource({ subtitleText: async (_e: unknown, id: string) => texts[id] });
    const subs = mediaSubtitles(source, jfEntry);
    expect(await subs.text("srt")).toBe("WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nHello\n");
    expect(await subs.text("vtt")).toBe(texts.vtt);
  });
  it("another profile tells the server nothing", async () => {
    const reports: PlaybackReport[] = [];
    let main = false;
    const p = playSourceFor(jfEntry, -10, { source: fakeSource({ report: async (e: PlaybackReport) => { reports.push(e); } }), isMain: () => main });
    p.reporter.playing(0); p.reporter.saved(10, false);
    expect(reports).toEqual([]);
    main = true;
    p.reporter.saved(20, false);
    expect(reports.map((r) => r.type)).toEqual(["started", "progress"]);
  });
  it("a folder's access is asked through the play (Allow access); other sources have none", async () => {
    const askAccess = vi.fn(async () => true);
    const folderEntry = { id: -12, name: "f.mp4", startFrom: 0, source: { kind: "folder", sourceID: "f1", relativePath: "f.mp4", fileKey: "-1" } } as never;
    const p = playSourceFor(folderEntry, -12, { source: fakeSource({ kind: "folder", canHaveMarkers: false, askAccess }), isMain: () => true });
    expect(await p.allowAccess?.()).toBe(true);
    expect(askAccess).toHaveBeenCalledOnce();
    expect(playSourceFor(jfEntry, -10, { source: fakeSource(), isMain: () => true }).allowAccess).toBeUndefined();
  });
  it("a folder that needs permission: FolderPermissionError, never the couldn't-stream text", async () => {
    const error = Object.assign(new Error("Allow access"), { name: "FolderPermissionError" });
    const folderEntry = { id: -12, name: "f.mp4", startFrom: 0, source: { kind: "folder", sourceID: "f1", relativePath: "f.mp4", fileKey: "-1" } } as never;
    const p = playSourceFor(folderEntry, -12, { source: fakeSource({ kind: "folder", stream: async () => { throw error; } }), isMain: () => true });
    await expect(p.stream()).rejects.toMatchObject({ name: "FolderPermissionError" });
  });
  it("a Plex entry's markers go by its rating key; a server without markers has none", () => {
    const plexEntry = { id: -11, name: "p.mkv", startFrom: 0, source: { kind: "plex", serverID: "m1", ratingKey: "704", fileKey: "-1" } } as never;
    expect(playSourceFor(plexEntry, -11, { source: fakeSource({ kind: "plex" }), isMain: () => true }).markers?.itemID).toBe("704");
    expect(playSourceFor(jfEntry, -10, { source: fakeSource({ canHaveMarkers: false }), isMain: () => true }).markers).toBeUndefined();
  });
  it("chapters are the source's range read", async () => {
    const access = { originalURL: async () => "https://jf/orig", fetch: (async () => new Response("")) as typeof fetch };
    expect(await playSourceFor(jfEntry, -10, { source: fakeSource({ rangeRead: async () => access }), isMain: () => true }).chapters()).toBe(access);
  });
  it("a source without its entry's source can't play", () => {
    expect(() => playSourceFor({ id: -10, name: "e.mkv", startFrom: 0 }, -10, { source: fakeSource(), isMain: () => true })).toThrow();
  });
});

describe("the server's position", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("is given up after PLAYER_TIMEOUT_MS (2000), and the read is cancelled", async () => {
    let seen: AbortSignal | undefined;
    const source = fakeSource({ position: (_e: unknown, signal: AbortSignal) => { seen = signal; return new Promise(() => {}); } });
    const p = playSourceFor(jfEntry, -10, { source, isMain: () => true });
    let done = false;
    const read = p.position(new AbortController().signal).then((v) => { done = true; return v; });
    await vi.advanceTimersByTimeAsync(1999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await read).toBeUndefined();
    expect(seen?.aborted).toBe(true);
  });
  it("a failed read is no position", async () => {
    const p = playSourceFor(jfEntry, -10, { source: fakeSource({ position: async () => { throw new Error("down"); } }), isMain: () => true });
    expect(await p.position(new AbortController().signal)).toBeUndefined();
  });
  it("an abort before the read: undefined at once, and the server isn't asked", async () => {
    let asked = false;
    const source = fakeSource({ position: () => { asked = true; return new Promise(() => {}); } });
    const caller = new AbortController();
    caller.abort();
    let done = false;
    const read = playSourceFor(jfEntry, -10, { source, isMain: () => true }).position(caller.signal).then((v) => { done = true; return v; });
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(true);
    expect(await read).toBeUndefined();
    expect(asked).toBe(false);
  });
  it("the caller's abort reaches the server's read", async () => {
    let seen: AbortSignal | undefined;
    const source = fakeSource({ position: (_e: unknown, signal: AbortSignal) => { seen = signal; return new Promise(() => {}); } });
    const caller = new AbortController();
    const read = playSourceFor(jfEntry, -10, { source, isMain: () => true }).position(caller.signal);
    caller.abort();
    expect(seen?.aborted).toBe(true);
    expect(await read).toBeUndefined();
  });
});

describe("streams", () => {
  const davEntry = { id: -12, name: "x.mp4", startFrom: 0, source: { kind: "webdav", sourceID: "d1", path: "/x.mp4", fileKey: "-1" } } as never;
  const rule: MediaAuthRule = { prefix: "https://dav.example.com/", name: "Authorization", value: "Basic abc", local: false };
  const davSource = (stream: PlayStream) => fakeSource({ key: "dav:d1", kind: "webdav", displayName: "My NAS", canHaveMarkers: false, stream: async () => stream });
  beforeEach(() => { auth.supported = true; auth.hold = undefined; });

  it("a server that can't stream says so by its name", async () => {
    const p = playSourceFor(jfEntry, -10, { source: fakeSource({ stream: async () => { throw new Error("Couldn't reach the server."); } }), isMain: () => true });
    const e = await p.stream().catch((x: unknown) => x);
    expect(e).toBeInstanceOf(PlayError);
    expect((e as Error).message).toBe("Home couldn't stream this video right now.");
  });
  it("WebDAV with a password: the media-auth hold, stopped with the release", async () => {
    const calls: string[] = [];
    auth.hold = async (r) => { calls.push(`hold ${r.prefix}`); return { stop: () => calls.push("stop"), repost: async () => { calls.push("repost"); } }; };
    const p = playSourceFor(davEntry, -12, { source: davSource({ type: "file", url: "https://dav.example.com/x.mp4", auth: rule, release: () => calls.push("release") }), isMain: () => true });
    const stream = await p.stream();
    expect(stream).toMatchObject({ type: "file", url: "https://dav.example.com/x.mp4" });
    expect("auth" in stream).toBe(false); // the hold is taken here; the player doesn't take another
    expect(calls).toEqual(["hold https://dav.example.com/"]);
    await (stream as { repost: () => Promise<void> }).repost();
    (stream as { release: () => void }).release();
    (stream as { release: () => void }).release();
    expect(calls).toEqual(["hold https://dav.example.com/", "repost", "stop", "release"]);
  });
  it("a repost after the release does nothing", async () => {
    const calls: string[] = [];
    auth.hold = async () => ({ stop: () => calls.push("stop"), repost: async () => { calls.push("repost"); } });
    const p = playSourceFor(davEntry, -12, { source: davSource({ type: "file", url: "https://dav.example.com/x.mp4", auth: rule }), isMain: () => true });
    const stream = (await p.stream()) as { release: () => void; repost: () => Promise<void> };
    stream.release();
    await stream.repost();
    expect(calls).toEqual(["stop"]);
  });
  it("closed while the server was asked for the stream: an AbortError, never a message", async () => {
    let fail!: () => void;
    const source = fakeSource({ stream: () => new Promise((_, reject) => { fail = () => reject(new Error("Couldn't reach the server.")); }) });
    const closing = new AbortController();
    const opened = playSourceFor(jfEntry, -10, { source, isMain: () => true }).stream(closing.signal).catch((x: unknown) => x);
    await vi.waitFor(() => expect(fail).toBeDefined());
    closing.abort();
    fail();
    const e = await opened;
    expect(e).not.toBeInstanceOf(PlayError);
    expect((e as Error).name).toBe("AbortError");
  });
  it("WebDAV without a password plays the file as it is", async () => {
    const stream = { type: "file" as const, url: "https://dav.example.com/x.mp4" };
    expect(await playSourceFor(davEntry, -12, { source: davSource(stream), isMain: () => true }).stream()).toEqual(stream);
  });
  it("a browser without service workers: the sign-in message, and nothing held", async () => {
    auth.supported = false;
    let released = false;
    const p = playSourceFor(davEntry, -12, { source: davSource({ type: "file", url: "https://dav.example.com/x.mp4", auth: rule, release: () => { released = true; } }), isMain: () => true });
    const e = await p.stream().catch((x: unknown) => x);
    expect(e).toBeInstanceOf(PlayError);
    expect((e as Error).message).toBe("This browser can't sign in to this WebDAV server for video. Try Chrome, Edge or Safari, or allow reading without a password on your home network.");
    expect(WEBDAV_SIGN_IN_TEXT).toBe((e as Error).message);
    expect(released).toBe(true);
  });
  it("a hold that fails (registration, or no control within 10 s): the sign-in message", async () => {
    auth.hold = async () => { throw new Error("The media-auth service worker didn't take control of this page."); };
    const p = playSourceFor(davEntry, -12, { source: davSource({ type: "file", url: "https://dav.example.com/x.mp4", auth: rule }), isMain: () => true });
    const e = await p.stream().catch((x: unknown) => x);
    expect(e).toBeInstanceOf(PlayError);
    expect((e as Error).message).toBe(WEBDAV_SIGN_IN_TEXT);
  });
  it("the player closed while the hold was taken: it's stopped at once", async () => {
    const calls: string[] = [];
    let granted!: () => void;
    auth.hold = () => new Promise((resolve) => { granted = () => resolve({ stop: () => calls.push("stop"), repost: async () => {} }); });
    const closing = new AbortController();
    const p = playSourceFor(davEntry, -12, { source: davSource({ type: "file", url: "https://dav.example.com/x.mp4", auth: rule, release: () => calls.push("release") }), isMain: () => true });
    const opened = p.stream(closing.signal).catch((x: unknown) => x);
    await vi.waitFor(() => expect(granted).toBeDefined());
    closing.abort();
    granted();
    const e = await opened;
    expect((e as Error).name).toBe("AbortError");
    expect(calls).toEqual(["stop", "release"]);
  });
  it("closed before the stream was asked for: nothing is held", async () => {
    let held = false;
    auth.hold = async () => { held = true; return { stop: () => {}, repost: async () => {} }; };
    const closing = new AbortController();
    closing.abort();
    const p = playSourceFor(davEntry, -12, { source: davSource({ type: "file", url: "https://dav.example.com/x.mp4", auth: rule }), isMain: () => true });
    expect(((await p.stream(closing.signal).catch((x: unknown) => x)) as Error).name).toBe("AbortError");
    expect(held).toBe(false);
  });
  it("closed while a folder's file was opened: its blob URL is released", async () => {
    let released = false;
    let open!: () => void;
    const source = fakeSource({ key: "dir:f1", kind: "folder", canHaveMarkers: false, stream: () => new Promise((resolve) => { open = () => resolve({ type: "file", url: "blob:x", release: () => { released = true; } }); }) });
    const closing = new AbortController();
    const opened = playSourceFor(davEntry, -12, { source, isMain: () => true }).stream(closing.signal).catch((x: unknown) => x);
    await vi.waitFor(() => expect(open).toBeDefined());
    closing.abort();
    open();
    expect(((await opened) as Error).name).toBe("AbortError");
    expect(released).toBe(true);
  });
});

describe("no secret in any play URL", () => {
  const SECRET = "SECRET-123";
  beforeEach(() => {
    memoryLocalStorage();
    auth.supported = true;
    auth.hold = async () => ({ stop: () => {}, repost: async () => {} });
  });
  const scan = async (source: MediaSource) => {
    const urls: string[] = [];
    const items = (await source.libraryRead(new AbortController().signal)).items.slice(0, 3);
    expect(items.length).toBeGreaterThan(0);
    for (const { entry } of items) {
      const p = playSourceFor(entry, entry.id, { source, isMain: () => true });
      const stream = await p.stream();
      urls.push(stream.url);
      const subs = await p.subtitles.list();
      for (const s of subs) { urls.push(s.key); await p.subtitles.text(s.key).catch(() => ""); }
      const chapters = await p.chapters();
      if (chapters) urls.push(await chapters.originalURL());
      await p.position(new AbortController().signal);
    }
    expect(urls.length).toBeGreaterThan(2);
    for (const u of urls) { expect(u).not.toContain(SECRET); expect(u).not.toContain("@"); }
    return urls;
  };
  it("Jellyfin: master.m3u8 by hls.js, the token in a header only", async () => {
    const srv = fakeJellyfin({ token: SECRET });
    const source = new JellyfinSource({ server: { serverID: "s1", name: "Home", address: "https://jf.example.com", userID: "u1", userName: "alex" }, token: SECRET, deviceID: "d", fetch: srv.fetch, localNetwork: false });
    await scan(source);
    const entry = (await source.libraryRead(new AbortController().signal)).items[0]!.entry;
    const stream = await playSourceFor(entry, entry.id, { source, isMain: () => true }).stream();
    expect(stream.type).toBe("hls");
    if (stream.type === "hls") expect(Object.values(stream.headers).join(" ")).toContain(SECRET);
    for (const r of srv.requests) expect(r.url).not.toContain(SECRET);
  });
  it("Plex: start.m3u8 by hls.js, X-Plex-Token in a header only", async () => {
    const srv = fakePlex({ token: SECRET });
    const record = { serverID: "m1", name: "Living Room", isHidden: false, connections: [{ uri: "https://1-2-3-4.abc.plex.direct:32400", isLocal: false, isRelay: false }] };
    const source = new PlexSource({ record, token: SECRET, deviceID: "d", fetch: srv.fetch, page: { protocol: "https:" }, localNetworkAccess: false });
    await scan(source);
    const entry = (await source.libraryRead(new AbortController().signal)).items[0]!.entry;
    const stream = await playSourceFor(entry, entry.id, { source, isMain: () => true }).stream();
    expect(stream.type).toBe("hls");
    if (stream.type === "hls") expect(stream.headers).toEqual({ "X-Plex-Token": SECRET });
    for (const r of srv.requests) expect(r.url).not.toContain(SECRET);
  });
  it("WebDAV: the file's URL, Basic only through the media-auth hold", async () => {
    const srv = fakeWebDAV({ username: "alex", password: SECRET });
    const held: MediaAuthRule[] = [];
    auth.hold = async (r) => { held.push(r); return { stop: () => {}, repost: async () => {} }; };
    const source = new WebDAVSource({ server: { id: "d1", name: "My NAS", address: "https://dav.example.com", username: "alex", hasPassword: true }, password: SECRET, fetch: srv.fetch, localNetwork: false });
    const urls = await scan(source);
    expect(urls.some((u) => u.startsWith("https://dav.example.com/"))).toBe(true);
    expect(held.length).toBeGreaterThan(0);
    expect(held[0]).toMatchObject({ prefix: "https://dav.example.com/", name: "Authorization", local: false });
    for (const r of srv.requests) expect(r.url).not.toContain(SECRET);
    // The sidecar's SRT reached the menu as WebVTT.
    const entry = (await source.libraryRead(new AbortController().signal)).items.find((i) => i.entry.source?.kind === "webdav" && i.entry.source.subtitles?.length)!.entry;
    const subs = playSourceFor(entry, entry.id, { source, isMain: () => true }).subtitles;
    const [first] = await subs.list();
    expect(first).toMatchObject({ language_code: "en", language: "English", source: "folder" });
    expect(await subs.text(first!.key)).toBe(`WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n${DAV_SRT.split("\n")[2]}\n`);
  });
});
