/** Puts a play's stream on the <video> (native PlayerModel's start, for every source): put.io's or a server's HLS
 * through hls.js (a server's sign-in header only to its own origin), Safari's own HLS for put.io only, or a WebDAV or
 * folder file as `src`. hls.js is passed in, so this stays testable without a browser. */
import type Hls from "hls.js";
import { audioLabels, bestAudioIndex } from "../../components/player/subtitles";
import type { PlayStream } from "../mediaServers/types";
import type { PlaySource } from "./playSource";
import { CANT_PLAY_IN_BROWSER_TEXT, cantPlayFromText, couldNotStreamText, FORMAT_TEXT, PUTIO_BROWSER_TEXT } from "./playerText";
import { headersFor } from "./streamHeaders";

/** Safari's own audio track list (not in TypeScript's DOM types). */
interface NativeAudioTrack { label: string; language: string; enabled: boolean }
interface NativeAudioTracks extends EventTarget { length: number; [index: number]: NativeAudioTrack }
export const nativeAudio = (el: HTMLVideoElement) => (el as HTMLVideoElement & { audioTracks?: NativeAudioTracks }).audioTracks;

export interface AudioChoices { labels: string[]; index: number }

/** Safari's own audio tracks (its HLS, or a file): the preferred language the first time they're known. Returns the
 * cleanup. */
export function watchNativeAudio(el: HTMLVideoElement, preferred: () => string | null, show: (a: AudioChoices) => void): () => void {
  const tracks = nativeAudio(el);
  if (!tracks) return () => {};
  let picked = false;
  const update = () => {
    const list = Array.from({ length: tracks.length }, (_, i) => tracks[i]!);
    if (!picked && list.length) {
      picked = true;
      const best = bestAudioIndex(list.map((t) => t.language), preferred());
      if (best !== undefined) list.forEach((t, i) => { t.enabled = i === best; });
    }
    show({ labels: audioLabels(list.map((t) => ({ name: t.label, lang: t.language }))), index: list.findIndex((t) => t.enabled) });
  };
  tracks.addEventListener("addtrack", update);
  tracks.addEventListener("change", update);
  return () => { tracks.removeEventListener("addtrack", update); tracks.removeEventListener("change", update); };
}

/** Why `play.stream()` failed, for the player: closed (show nothing), a folder to allow again, or words. */
export type StreamFailure = { kind: "closed" } | { kind: "access" } | { kind: "message"; text: string };
export function streamFailure(error: unknown, server: string): StreamFailure {
  const name = error instanceof Error ? error.name : "";
  if (name === "AbortError") return { kind: "closed" };
  if (name === "FolderPermissionError") return { kind: "access" };
  if (name === "PlayError") return { kind: "message", text: (error as Error).message };
  return { kind: "message", text: couldNotStreamText(server) };
}

export interface AttachOptions {
  play: Pick<PlaySource, "kind" | "name">;
  /** Seconds to start at (0: the start). */
  resumeAt: number;
  preferredAudio: () => string | null;
  onError: (text: string) => void;
  onAudio: (a: AudioChoices | ((a: AudioChoices) => AudioChoices)) => void;
  /** The browser didn't let it play by itself: the controls show. */
  onBlocked: () => void;
  /** The hls.js player, for the audio menu (undefined once it's gone). */
  onHls?: (player: Hls | undefined) => void;
}

const MEDIA_ERR_NETWORK = 2;

/** Starts the stream on `el`. Returns the cleanup (the hls.js player destroyed, a file let go and `src` cleared). */
export function attachStream(el: HTMLVideoElement, stream: PlayStream, o: AttachOptions, HlsClass: typeof Hls): () => void {
  const { play, resumeAt } = o;
  let live = true;
  const start = () => { el.play().catch(o.onBlocked); };
  const seekAndPlay = () => {
    if (resumeAt) el.currentTime = resumeAt;
    start();
  };

  if (stream.type === "hls") {
    if (HlsClass.isSupported()) {
      const headers = Object.keys(stream.headers).length > 0;
      const player = new HlsClass({
        startPosition: resumeAt || -1,
        // A server's sign-in, on its own requests only (never another host's). put.io's needs none.
        ...(headers ? { xhrSetup: (xhr: XMLHttpRequest, url: string) => { for (const [k, v] of Object.entries(headersFor(url, stream))) xhr.setRequestHeader(k, v); } } : {}),
      });
      o.onHls?.(player);
      player.subtitleDisplay = false; // Subtitles are drawn by the app.
      player.on(HlsClass.Events.ERROR, (_, data) => {
        if (data.fatal) o.onError(data.type === HlsClass.ErrorTypes.NETWORK_ERROR ? couldNotStreamText(play.name) : CANT_PLAY_IN_BROWSER_TEXT);
      });
      // Audio: the preferred language from Settings the first time the tracks are known.
      let picked = false;
      player.on(HlsClass.Events.AUDIO_TRACKS_UPDATED, (_, data) => {
        const tracks = data.audioTracks;
        if (!picked) {
          picked = true;
          const preferred = bestAudioIndex(tracks.map((t) => t.lang), o.preferredAudio());
          if (preferred !== undefined && preferred !== player.audioTrack) player.audioTrack = preferred;
        }
        o.onAudio({ labels: audioLabels(tracks.map((t) => ({ name: t.name, lang: t.lang, channels: t.channels }))), index: player.audioTrack });
      });
      player.on(HlsClass.Events.AUDIO_TRACK_SWITCHED, () => o.onAudio((a) => ({ ...a, index: player.audioTrack })));
      player.loadSource(stream.url);
      player.attachMedia(el);
      player.on(HlsClass.Events.MANIFEST_PARSED, start);
      return () => { player.destroy(); o.onHls?.(undefined); };
    }
    if (play.kind === "putio" && el.canPlayType("application/vnd.apple.mpegurl")) {
      // Safari plays put.io's HLS itself (it can't send a server's sign-in header, so only put.io's).
      el.src = stream.url;
      el.addEventListener("loadedmetadata", seekAndPlay, { once: true });
      const stopAudio = watchNativeAudio(el, o.preferredAudio, o.onAudio);
      return () => { el.removeEventListener("loadedmetadata", seekAndPlay); stopAudio(); };
    }
    o.onError(play.kind === "putio" ? PUTIO_BROWSER_TEXT : cantPlayFromText(play.kind === "plex" ? "plex" : "jellyfin"));
    return () => {};
  }

  // A WebDAV or folder file. Behind a password the media-auth rule is already held, and posted again every 20 s by the
  // hold; a media error posts it once more and tries once again, from where it was.
  el.src = stream.url;
  el.addEventListener("loadedmetadata", seekAndPlay, { once: true });
  let retried = false;
  const onError = () => {
    if (!live) return;
    if (stream.repost && !retried) {
      retried = true;
      const at = el.currentTime || resumeAt;
      el.removeEventListener("loadedmetadata", seekAndPlay);
      void stream.repost().catch(() => {}).then(() => {
        if (!live) return;
        el.addEventListener("loadedmetadata", () => { if (at) el.currentTime = at; start(); }, { once: true });
        el.load();
      });
      return;
    }
    o.onError(el.error?.code === MEDIA_ERR_NETWORK ? couldNotStreamText(play.name) : FORMAT_TEXT);
  };
  el.addEventListener("error", onError);
  const stopAudio = watchNativeAudio(el, o.preferredAudio, o.onAudio);
  return () => {
    live = false;
    el.removeEventListener("error", onError);
    el.removeEventListener("loadedmetadata", seekAndPlay);
    stopAudio();
    stream.release?.();
    el.removeAttribute("src");
    el.load();
  };
}
