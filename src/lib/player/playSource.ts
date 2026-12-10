/** One play's source (native's PlayerModel source playback and PlaybackSession's reports): what the <video> gets, the
 * server's position, the playback reports, the subtitle tracks and the chapters, for put.io and every media server.
 * Lazy: imported by Player.tsx only. */
import type { PutioClient, PutioSubtitle } from "../../api/putio";
import { normalizeLanguage, srtToVtt } from "../../components/player/subtitles";
import type { LibraryEntry } from "../library";
import type { ChapterAccess, MediaSource, PlaybackReport, PlayStream, SourceKind, SourceProgress } from "../mediaServers/types";
import { PLAYER_TIMEOUT_MS } from "../positionSync";
import type { MarkerSource } from "./markers";
import { couldNotStreamText, WEBDAV_SIGN_IN_TEXT } from "./playerText";

/** The subtitle tracks the menu lists, in put.io's shape, and their text as WebVTT. */
export interface SubtitleProvider { name: string; list(): Promise<PutioSubtitle[]>; text(key: string): Promise<string> }

export interface PlaySource {
  kind: SourceKind;
  /** "put.io", or the server's name. */
  name: string;
  /** What the <video> plays. A WebDAV file behind a password comes with the media-auth hold already taken: its
   * `release` stops it, and `repost` posts the rule again (once, after a media error). With `signal` aborted (the
   * player closed) whatever was opened is let go at once and the promise rejects with an AbortError. Other failures
   * reject with a `PlayError` whose message is for the person. */
  stream(signal?: AbortSignal): Promise<PlayStream>;
  /** The server's position, within PLAYER_TIMEOUT_MS; undefined for put.io (positionSync reads it) and plain files.
   * Never rejects. */
  position(signal: AbortSignal): Promise<SourceProgress | undefined>;
  reporter: PlayReporter;
  subtitles: SubtitleProvider;
  chapters(): Promise<ChapterAccess | undefined>;
  markers?: { source: MarkerSource; itemID: string };
  /** A folder whose stream threw FolderPermissionError: asks the browser again. Call it straight from a click. */
  allowAccess?: () => Promise<boolean>;
}

/** A play that can't start, with the words to show. */
export class PlayError extends Error {
  constructor(message: string) { super(message); this.name = "PlayError"; }
}

export { couldNotStreamText, WEBDAV_SIGN_IN_TEXT };

const abortError = () => new DOMException("The player closed.", "AbortError");

/** What a source hears of one play (native's PlaybackSession, for a source other than put.io): started once, progress
 * with each save, played once, stopped once and nothing after. Whatever comes first says started first, as native.
 * Another profile than the main one reports nothing: the server keeps the main profile's watch state. A report never
 * throws or rejects.
 *
 * Native's watched-point rules are the caller's (the player knows the watched point; this class doesn't): a save that
 * reaches the watched point sends `watched()` and no `saved()` (no "progress" there), and closing at or past it, or
 * after a short rewatch of a watched video, calls `closed(0)` so the server keeps it watched. */
export class PlayReporter {
  private started = false;
  private startAt = 0;
  private played = false;
  private closed_ = false;
  private readonly report: (e: PlaybackReport) => Promise<void>;
  private readonly enabled: () => boolean;

  constructor(p: { report: (e: PlaybackReport) => Promise<void>; enabled: () => boolean }) {
    this.report = p.report;
    this.enabled = p.enabled;
  }

  private send(e: PlaybackReport): void {
    try {
      void this.report(e).catch(() => {});
    } catch {
      // A source's report never fails playback.
    }
  }

  /** Where this play starts (the resume point). A save, the watched point or the close coming before `playing`
   * says "started" there, as native's `resumeFrom`. */
  startsAt(seconds: number): void {
    this.startAt = clean(seconds);
  }

  /** False (and nothing sent) once closed or for another profile; otherwise started has been sent. */
  private begin(seconds = this.startAt): boolean {
    if (this.closed_ || !this.enabled()) return false;
    if (!this.started) {
      this.started = true;
      this.send({ type: "started", seconds: clean(seconds) });
    }
    return true;
  }

  /** The video is playing: "started", once. */
  playing(seconds: number): void {
    this.begin(seconds);
  }

  /** A save (every 10 s, and at a pause): "progress". */
  saved(seconds: number, paused: boolean): void {
    if (this.begin()) this.send({ type: "progress", seconds: clean(seconds), paused });
  }

  /** The watched point was reached: "played", once per play. */
  watched(): void {
    if (this.played || !this.begin()) return;
    this.played = true;
    this.send({ type: "played" });
  }

  /** The player is closing: "stopped", once; nothing is sent after it. */
  closed(seconds: number): void {
    if (!this.begin()) return;
    this.closed_ = true;
    this.send({ type: "stopped", seconds: clean(seconds) });
  }

  /** "stopped" only when "started" was sent (native's `stop(at:)`): a short rewatch closed before it played says
   * nothing. */
  closedIfStarted(seconds: number): void {
    if (!this.started || this.closed_ || !this.enabled()) return;
    this.closed_ = true;
    this.send({ type: "stopped", seconds: clean(seconds) });
  }
}

const clean = (seconds: number) => (Number.isFinite(seconds) ? Math.max(0, seconds) : 0);

const languageNames = (() => {
  try { return new Intl.DisplayNames(["en"], { type: "language" }); } catch { return undefined; }
})();
/** "en" or "eng" → "English"; none for "und", "zxx" or "mul" (Intl would say "root"), or a code it can't read. */
function languageNameOf(code: string | undefined): string | undefined {
  if (!code || !normalizeLanguage(code)) return undefined;
  try { return languageNames?.of(code); } catch { return undefined; }
}

/** WebVTT as it is; anything else (SRT) through the SRT→VTT helper. */
const asWebVTT = (text: string) => (/^﻿?\s*WEBVTT/.test(text) ? text : srtToVtt(text));

/** A media server's subtitle tracks in the shape put.io's menu already handles: embedded ones are "inside the file",
 * the rest (sidecars, external streams) are files next to it. */
export function mediaSubtitles(source: MediaSource, entry: LibraryEntry): SubtitleProvider {
  return {
    name: source.displayName,
    list: async () => (await source.subtitles(entry)).map((s) => ({
      key: s.id,
      language: languageNameOf(s.language),
      language_code: s.language,
      name: [s.title, s.forced ? "Forced" : "", s.sdh ? "SDH" : ""].filter(Boolean).join(" "),
      source: s.embedded ? "embedded" : "folder",
    })),
    text: async (key) => asWebVTT(await source.subtitleText(entry, key)),
  };
}

/** The source's stream, with the media-auth hold taken for a file behind a password, and let go if the player closed
 * meanwhile. */
async function openStream(source: MediaSource, entry: LibraryEntry, signal: AbortSignal | undefined): Promise<PlayStream> {
  if (signal?.aborted) throw abortError();
  let stream: PlayStream;
  try {
    stream = await source.stream(entry);
  } catch (error) {
    // The player closed meanwhile: nothing to show, whatever went wrong.
    if (signal?.aborted) throw abortError();
    if (error instanceof Error && (error.name === "AbortError" || error.name === "FolderPermissionError")) throw error;
    throw new PlayError(couldNotStreamText(source.displayName));
  }
  const releaseFile = () => { if (stream.type === "file") stream.release?.(); };
  if (signal?.aborted) { releaseFile(); throw abortError(); }
  if (stream.type !== "file" || !stream.auth) return stream;

  const { auth, url } = stream;
  let hold: { stop: () => void; repost: () => Promise<void> };
  try {
    const m = await import("../mediaServers/mediaAuth");
    if (signal?.aborted) throw abortError();
    if (!m.mediaAuthSupported()) throw new PlayError(WEBDAV_SIGN_IN_TEXT);
    hold = await m.holdMediaAuth(auth);
  } catch (error) {
    releaseFile();
    // A failed registration, or no control within its 10 s: this browser can't sign in for video.
    throw error instanceof Error && error.name === "AbortError" ? error : new PlayError(WEBDAV_SIGN_IN_TEXT);
  }
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    hold.stop();
    releaseFile();
  };
  // Closed while the hold was being taken: stop it now, so no repost runs with nobody to stop it.
  if (signal?.aborted) { release(); throw abortError(); }
  // After the release the rule is cleared: a late repost (a media error on the way out) must not post it again.
  const repost = async () => { if (!released) await hold.repost(); };
  return { type: "file", url, release, repost };
}

/** The server's position, or undefined after PLAYER_TIMEOUT_MS (the read is cancelled then) or on any failure. */
function timedPosition(source: MediaSource, entry: LibraryEntry, signal: AbortSignal): Promise<SourceProgress | undefined> {
  if (signal.aborted) return Promise.resolve(undefined);
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal.addEventListener("abort", onAbort, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => { controller.abort(); resolve(undefined); }, PLAYER_TIMEOUT_MS);
  });
  const stopped = new Promise<undefined>((resolve) => controller.signal.addEventListener("abort", () => resolve(undefined), { once: true }));
  const read = (async () => {
    try { return await source.position(entry, controller.signal); } catch { return undefined; }
  })();
  return Promise.race([read, timeout, stopped]).finally(() => {
    clearTimeout(timer);
    signal.removeEventListener("abort", onAbort);
  });
}

/** The play source for a library entry: put.io's (no `entry.source`) or its media server's. */
export function playSourceFor(entry: LibraryEntry | undefined, id: number, deps: {
  putio?: PutioClient; source?: MediaSource; isMain: () => boolean;
}): PlaySource {
  const ref = entry?.source;
  if (!ref) {
    const putio = deps.putio;
    if (!putio) throw new Error("put.io isn't signed in.");
    return {
      kind: "putio",
      name: "put.io",
      stream: async (signal) => {
        if (signal?.aborted) throw abortError();
        return { type: "hls", url: putio.hlsURL(id), headers: {} };
      },
      position: async () => undefined,
      // put.io's positions go through positionSync.
      reporter: new PlayReporter({ report: async () => {}, enabled: () => false }),
      subtitles: { name: "put.io", list: () => putio.subtitles(id), text: (key) => putio.subtitleVTT(id, key) },
      chapters: async () => ({ originalURL: () => putio.originalURL(id), fetch: (input, init) => fetch(input, init) }),
    };
  }
  const source = deps.source;
  if (!entry || !source) throw new Error("This library isn't available.");
  const itemID = ref.kind === "jellyfin" ? ref.itemID : ref.kind === "plex" ? ref.ratingKey : undefined;
  return {
    kind: source.kind,
    name: source.displayName,
    stream: (signal) => openStream(source, entry, signal),
    position: (signal) => timedPosition(source, entry, signal),
    reporter: new PlayReporter({ report: (e) => source.report(e, entry), enabled: deps.isMain }),
    subtitles: mediaSubtitles(source, entry),
    chapters: () => source.rangeRead(entry).catch(() => undefined),
    ...(source.canHaveMarkers && itemID !== undefined ? { markers: { source, itemID } } : {}),
    ...(source.askAccess ? { allowAccess: () => source.askAccess!() } : {}),
  };
}
