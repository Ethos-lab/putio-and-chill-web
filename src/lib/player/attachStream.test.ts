import { describe, expect, it, vi } from "vitest";
import type { PlayStream } from "../mediaServers/types";
import { attachStream, streamFailure, type AttachOptions } from "./attachStream";
import { CANT_PLAY_IN_BROWSER_TEXT, FORMAT_TEXT, PUTIO_BROWSER_TEXT } from "./playerText";

class FakeVideo extends EventTarget {
  src = ""; currentTime = 0; error: { code: number } | null = null; plays = 0; loads = 0; nativeHLS = false;
  play() { this.plays++; return Promise.resolve(); }
  load() { this.loads++; }
  removeAttribute(name: string) { if (name === "src") this.src = ""; }
  canPlayType() { return this.nativeHLS ? "maybe" : ""; }
}

const fakeHls = (supported = true) => {
  const made: FakeHls[] = [];
  class FakeHls {
    static isSupported = () => supported;
    static Events = { ERROR: "error", AUDIO_TRACKS_UPDATED: "audio", AUDIO_TRACK_SWITCHED: "switched", MANIFEST_PARSED: "parsed" };
    static ErrorTypes = { NETWORK_ERROR: "network", MEDIA_ERROR: "media" };
    handlers = new Map<string, (e: string, d: unknown) => void>();
    subtitleDisplay = true; audioTrack = 0; source = ""; media: unknown; destroyed = false;
    constructor(public config: { startPosition: number; xhrSetup?: (xhr: XMLHttpRequest, url: string) => void }) { made.push(this); }
    on(e: string, cb: (e: string, d: unknown) => void) { this.handlers.set(e, cb); }
    emit(e: string, d: unknown) { this.handlers.get(e)?.(e, d); }
    loadSource(u: string) { this.source = u; }
    attachMedia(m: unknown) { this.media = m; }
    destroy() { this.destroyed = true; }
  }
  return { Hls: FakeHls as never, made };
};

const options = (over: Partial<AttachOptions> = {}) => {
  const errors: string[] = [];
  const o: AttachOptions = { play: { kind: "plex", name: "Living Room" }, resumeAt: 0, preferredAudio: () => null, onError: (t) => errors.push(t), onAudio: () => {}, onBlocked: () => {}, ...over };
  return { o, errors };
};
const plex: PlayStream = { type: "hls", url: "https://pms.local:32400/start.m3u8", headers: { "X-Plex-Token": "SECRET-123" } };
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("an HLS stream", () => {
  it("a server's: hls.js from the resume point, the header only on its own origin", () => {
    const { Hls, made } = fakeHls();
    const el = new FakeVideo();
    const cleanup = attachStream(el as never, plex, options({ resumeAt: 615 }).o, Hls);
    const player = made[0]!;
    expect(player.config.startPosition).toBe(615);
    expect(player.source).toBe(plex.url);
    expect(player.subtitleDisplay).toBe(false);
    const set = vi.fn();
    player.config.xhrSetup!({ setRequestHeader: set } as never, "https://pms.local:32400/session/0.ts");
    player.config.xhrSetup!({ setRequestHeader: set } as never, "https://elsewhere.example/0.ts");
    expect(set.mock.calls).toEqual([["X-Plex-Token", "SECRET-123"]]);
    cleanup();
    expect(player.destroyed).toBe(true);
  });
  it("put.io's: no xhrSetup at all (as before); -1 starts at the start", () => {
    const { Hls, made } = fakeHls();
    attachStream(new FakeVideo() as never, { type: "hls", url: "/hls/1.m3u8", headers: {} }, options({ play: { kind: "putio", name: "put.io" } }).o, Hls);
    expect(made[0]!.config.xhrSetup).toBeUndefined();
    expect(made[0]!.config.startPosition).toBe(-1);
  });
  it("a fatal network error names the server; another fatal error can't play", () => {
    const { Hls, made } = fakeHls();
    const { o, errors } = options();
    attachStream(new FakeVideo() as never, plex, o, Hls);
    made[0]!.emit("error", { fatal: false, type: "network" });
    made[0]!.emit("error", { fatal: true, type: "network" });
    made[0]!.emit("error", { fatal: true, type: "media" });
    expect(errors).toEqual(["Living Room couldn't stream this video right now.", CANT_PLAY_IN_BROWSER_TEXT]);
  });
  it("without hls.js: Safari's own HLS for put.io only; a server can't play here", () => {
    const { Hls, made } = fakeHls(false);
    const el = new FakeVideo();
    el.nativeHLS = true;
    const server = options({ play: { kind: "jellyfin", name: "Home" } });
    attachStream(el as never, plex, server.o, Hls);
    expect(server.errors).toEqual(["This browser can't play from Jellyfin."]);
    expect(el.src).toBe("");
    const putio = options({ play: { kind: "putio", name: "put.io" }, resumeAt: 120 });
    attachStream(el as never, { type: "hls", url: "/hls/1.m3u8", headers: {} }, putio.o, Hls);
    expect(el.src).toBe("/hls/1.m3u8");
    el.dispatchEvent(new Event("loadedmetadata"));
    expect(el.currentTime).toBe(120);
    expect(made).toHaveLength(0);
    el.nativeHLS = false;
    const none = options({ play: { kind: "putio", name: "put.io" } });
    attachStream(new FakeVideo() as never, { type: "hls", url: "/x", headers: {} }, none.o, Hls);
    expect(none.errors).toEqual([PUTIO_BROWSER_TEXT]);
    const plexNone = options({ play: { kind: "plex", name: "Den" } });
    attachStream(new FakeVideo() as never, plex, plexNone.o, Hls);
    expect(plexNone.errors).toEqual(["This browser can't play from Plex."]);
  });
});

describe("a file stream", () => {
  it("plays from the resume point; the cleanup lets the file go", () => {
    const release = vi.fn();
    const el = new FakeVideo();
    const cleanup = attachStream(el as never, { type: "file", url: "blob:x", release }, options({ resumeAt: 300 }).o, fakeHls().Hls);
    expect(el.src).toBe("blob:x");
    el.dispatchEvent(new Event("loadedmetadata"));
    expect(el.currentTime).toBe(300);
    expect(el.plays).toBe(1);
    cleanup();
    expect(release).toHaveBeenCalledOnce();
    expect(el.src).toBe("");
  });
  it("a media error behind a password: posted again once and reloaded from where it was; a second error shows", async () => {
    const repost = vi.fn(async () => {});
    const el = new FakeVideo();
    const { o, errors } = options({ play: { kind: "webdav", name: "My NAS" } });
    attachStream(el as never, { type: "file", url: "https://nas/v.mp4", repost }, o, fakeHls().Hls);
    el.dispatchEvent(new Event("loadedmetadata"));
    el.currentTime = 812;
    el.error = { code: 4 };
    el.dispatchEvent(new Event("error"));
    await flush();
    expect(repost).toHaveBeenCalledOnce();
    expect(el.loads).toBe(1);
    el.currentTime = 0;
    el.dispatchEvent(new Event("loadedmetadata"));
    expect(el.currentTime).toBe(812);
    el.dispatchEvent(new Event("error"));
    expect(repost).toHaveBeenCalledOnce();
    expect(errors).toEqual([FORMAT_TEXT]);
  });
  it("without a hold: the format words at once; a network error names the server", () => {
    const el = new FakeVideo();
    const { o, errors } = options({ play: { kind: "folder", name: "Movies" } });
    attachStream(el as never, { type: "file", url: "blob:y" }, o, fakeHls().Hls);
    el.error = { code: 4 };
    el.dispatchEvent(new Event("error"));
    el.error = { code: 2 };
    el.dispatchEvent(new Event("error"));
    expect(errors).toEqual([FORMAT_TEXT, "Movies couldn't stream this video right now."]);
  });
  it("after the cleanup an error changes nothing", async () => {
    const repost = vi.fn(async () => {});
    const el = new FakeVideo();
    const { o, errors } = options();
    attachStream(el as never, { type: "file", url: "u", repost }, o, fakeHls().Hls)();
    el.dispatchEvent(new Event("error"));
    await flush();
    expect(repost).not.toHaveBeenCalled();
    expect(errors).toEqual([]);
  });
});

describe("a stream that didn't open", () => {
  const named = (name: string, message = "") => Object.assign(new Error(message), { name });
  it("closed: nothing; a folder: Allow access; a PlayError: its words; anything else: the server couldn't", () => {
    expect(streamFailure(new DOMException("closed", "AbortError"), "Home")).toEqual({ kind: "closed" });
    expect(streamFailure(named("FolderPermissionError", "Allow access"), "Movies")).toEqual({ kind: "access" });
    expect(streamFailure(named("PlayError", "This browser can't sign in…"), "NAS")).toEqual({ kind: "message", text: "This browser can't sign in…" });
    expect(streamFailure(new Error("boom"), "Home")).toEqual({ kind: "message", text: "Home couldn't stream this video right now." });
    expect(streamFailure("odd", "Home")).toEqual({ kind: "message", text: "Home couldn't stream this video right now." });
  });
});
