/** One Plex Media Server as a library source, a port of native's PlexSource. Movies and episodes come with the TMDB
 * ids Plex already knows, and with the server's watch state. Requests go through the connector, which picks the
 * address and checks it is this server before the token goes there. Playback is always the HLS transcode (H.264
 * copied): an original file would need the token in its URL. */
import type { LibraryEntry } from "../../library";
import { sharedMarkers, type MarkerSource } from "../../player/markers";
import { reachOf } from "../serverAddress";
import { plexItemKey, sourceEntryIDs } from "../sourceID";
import type { PlexServerRecord } from "../store";
import type {
  ChapterAccess, EntrySource, KnownMatch, MediaSource, PlaybackReport, PlayStream, SourceItem, SourceLibrary, SourceProgress, SourceSubtitle,
} from "../types";
import { PlexServerClient, plexMarkers, tmdbOfGuids, type PlexMetadata, type PlexStream } from "./client";
import { PlexConnector, preferredConnections } from "./connector";

type PlexRef = Extract<EntrySource, { kind: "plex" }>;

/** Where Plex Media Server counts an item played from the timeline alone. */
const SERVER_PLAYED_FRACTION = 0.9;

const defined = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
/** Like put.io's dates: UTC, "2026-10-14T10:00:00". */
const dateString = (ms: number) => new Date(ms).toISOString().slice(0, 19);
const isH264 = (codec: string | undefined) => ["h264", "avc", "avc1"].includes(codec?.toLowerCase() ?? "");

/** The first Media version (its first Part) is the one played; codecs missing on it come from the Part's streams. */
function mediaOf(item: PlexMetadata) {
  const media = item.Media?.[0];
  const part = media?.Part?.[0];
  const streams = part?.Stream ?? [];
  return {
    container: media?.container, videoCodec: media?.videoCodec ?? streams.find((s) => s.streamType === 1)?.codec,
    audioCodec: media?.audioCodec ?? streams.find((s) => s.streamType === 2)?.codec,
    partKey: part?.key, file: part?.file, size: part?.size, streams,
  };
}

/** The server-side file's name; without a path, "<title>.<container>" (the first the container lists). */
function fileName(item: PlexMetadata): string {
  const media = mediaOf(item);
  const title = item.title ?? "";
  const last = media.file?.split(/[/\\]/).filter(Boolean).at(-1);
  if (last) return last;
  const container = media.container?.split(",")[0];
  return container ? `${title}.${container}` : title;
}

/** The server's watch state for the signed-in user. */
function progressOf(item: PlexMetadata): SourceProgress {
  const progress: SourceProgress = { seconds: Math.floor((item.viewOffset ?? 0) / 1000), played: (item.viewCount ?? 0) > 0 };
  if (item.lastViewedAt !== undefined) progress.lastPlayedAt = item.lastViewedAt * 1000;
  return progress;
}

function knownOf(item: PlexMetadata, showTMDB: Map<string, number>): KnownMatch | undefined {
  if (item.type === "movie") {
    const tmdbID = tmdbOfGuids(item.Guid);
    return tmdbID === undefined ? undefined : { tmdbID, kind: "movie" };
  }
  if (item.type === "episode") {
    const tmdbID = item.grandparentRatingKey === undefined ? undefined : showTMDB.get(item.grandparentRatingKey);
    if (tmdbID === undefined || item.parentIndex === undefined || item.index === undefined) return undefined;
    return { tmdbID, kind: "tv", season: item.parentIndex, episode: item.index };
  }
  return undefined;
}

/** Plex items as library entries: the id from `px:<serverID>:<ratingKey>`, the file's details from its first Media. */
export async function plexItems(serverID: string, items: PlexMetadata[], showTMDB: Map<string, number>): Promise<SourceItem[]> {
  const ids = await sourceEntryIDs(items.map((i) => plexItemKey(serverID, i.ratingKey)));
  return items.map((item, n) => {
    const media = mediaOf(item);
    const { id, fileKey } = ids[n]!;
    const source: PlexRef = defined({
      kind: "plex" as const, serverID, ratingKey: item.ratingKey, partKey: media.partKey, container: media.container,
      videoCodec: media.videoCodec, audioCodec: media.audioCodec, fileKey,
    });
    const progress = progressOf(item);
    const entry: LibraryEntry = defined({
      id, name: fileName(item), size: media.size,
      createdAt: item.addedAt === undefined ? undefined : dateString(item.addedAt * 1000),
      startFrom: progress.seconds,
      duration: item.duration === undefined ? undefined : Math.floor(item.duration / 1000),
      // Native: an episode's folder is its show's name.
      folderName: item.type === "episode" ? item.grandparentTitle : undefined,
      source,
    });
    const out: SourceItem = { entry, progress };
    const known = knownOf(item, showTMDB);
    if (known) out.known = known;
    return out;
  });
}

/** One transcode session per item while it plays (from asking for its stream, or its start, until it stops), whether
 * that playback was scrobbled, and the last position a timeline was accepted for: native's PlexSessions. */
class PlexSessions {
  private ids = new Map<string, string>();
  private transcoding = new Set<string>();
  private played = new Set<string>();
  private lastTimes = new Map<string, number>();
  private skipped = new Map<string, number>();

  private idOf(item: string): string {
    let id = this.ids.get(item);
    if (!id) { id = crypto.randomUUID(); this.ids.set(item, id); }
    return id;
  }
  start(item: string): void {
    this.played.delete(item);
    this.lastTimes.delete(item);
    this.skipped.delete(item);
    this.idOf(item);
  }
  /** The session of an HLS playback of `item` (its transcoded stream was asked for). */
  transcodeSession(item: string): string {
    this.transcoding.add(item);
    return this.idOf(item);
  }
  existing(item: string): string | undefined { return this.ids.get(item); }
  transcode(item: string): string | undefined { return this.transcoding.has(item) ? this.ids.get(item) : undefined; }
  /** Ends the playback; returns its transcode session when it was one. */
  end(item: string): string | undefined {
    const hls = this.transcode(item);
    this.ids.delete(item);
    this.transcoding.delete(item);
    this.lastTimes.delete(item);
    this.skipped.delete(item);
    return hls;
  }
  /** True the first time in a playback. */
  markPlayed(item: string): boolean {
    if (this.played.has(item)) return false;
    this.played.add(item);
    return true;
  }
  reported(item: string, seconds: number): void { this.lastTimes.set(item, seconds); }
  lastReported(item: string): number | undefined { return this.lastTimes.get(item); }
  skippedScrobble(item: string, seconds: number): void { this.skipped.set(item, seconds); }
  skippedPosition(item: string): number | undefined { return this.skipped.get(item); }
}

/** SRT or WebVTT, what the player reads as text; a stream Plex names no codec for is tried too (native). */
const isTextSubtitle = (codec: string | undefined) => !codec || ["srt", "subrip", "vtt", "webvtt"].includes(codec.toLowerCase());

export class PlexSource implements MediaSource {
  readonly kind = "plex" as const;
  readonly canTranscode = true;
  readonly canHaveMarkers: boolean;
  private readonly record: PlexServerRecord;
  private readonly connector: PlexConnector;
  private readonly clients = new Map<string, PlexServerClient>();
  private readonly client: (uri: string) => PlexServerClient;
  private readonly fetch: typeof fetch;
  private readonly sessions = new PlexSessions();
  private readonly markers: MarkerSource;

  constructor(p: {
    record: PlexServerRecord; token: string; deviceID: string; fetch: typeof fetch; page: { protocol: string }; localNetworkAccess: boolean;
    onConnection?: (uri: string | undefined) => void; now?: () => number;
  }) {
    this.record = p.record;
    this.fetch = p.fetch;
    const reach = (uri: string) => reachOf(uri, p.page, p.localNetworkAccess);
    const makeClient = (uri: string) => {
      let client = this.clients.get(uri);
      if (!client) {
        client = new PlexServerClient({ uri, token: p.token, deviceID: p.deviceID, fetch: p.fetch, localNetwork: reach(uri) === "localNetwork" });
        this.clients.set(uri, client);
      }
      return client;
    };
    this.client = makeClient;
    this.connector = new PlexConnector({
      serverID: p.record.serverID, endpoints: preferredConnections(p.record, reach), makeClient,
      ...(p.record.connection ? { current: p.record.connection } : {}),
      ...(p.onConnection ? { onChange: p.onConnection } : {}),
      ...(p.now ? { now: p.now } : {}),
    });
    this.markers = sharedMarkers(async (ratingKey) => plexMarkers(await this.connector.run((c) => c.metadata(ratingKey, true))));
    this.canHaveMarkers = this.markers.canHaveMarkers;
  }
  get key(): string { return `px:${this.record.serverID}`; }
  get displayName(): string { return this.record.name; }

  // Library

  /** Every movie and show library. When the address in use isn't a local one, the better ones are probed in the
   * background first (the read doesn't wait), so the next read goes back home once it can. */
  async libraryRead(signal: AbortSignal): Promise<SourceLibrary> {
    this.connector.upgradeInBackground();
    return this.connector.run(async (client) => {
      const videos: PlexMetadata[] = [];
      const showTMDB = new Map<string, number>();
      for (const section of await client.sections(signal)) {
        if (section.type === "movie") {
          videos.push(...await client.all(section.key, 1, signal));
        } else {
          for (const show of await client.all(section.key, 2, signal)) {
            const tmdbID = tmdbOfGuids(show.Guid);
            if (tmdbID !== undefined) showTMDB.set(show.ratingKey, tmdbID);
          }
          videos.push(...await client.all(section.key, 4, signal));
        }
      }
      return { items: await plexItems(this.record.serverID, videos, showTMDB), complete: true };
    });
  }

  // Playback

  private ref(entry: LibraryEntry): PlexRef {
    const source = entry.source;
    if (source?.kind !== "plex" || source.serverID !== this.record.serverID) throw new Error("This video isn't on this Plex server.");
    return source;
  }

  /** The HLS transcode; over Plex's relay capped at 2 Mbps and 720p. The token goes in a header on every request. */
  async stream(entry: LibraryEntry): Promise<PlayStream> {
    const ref = this.ref(entry);
    return this.connector.run(async (client, endpoint) => {
      // The session opens only once an address is in use (native: after connector.base()), so a stream that couldn't
      // be had leaves no playback behind for a late report to bring back.
      const session = this.sessions.transcodeSession(ref.ratingKey);
      return {
        type: "hls" as const,
        url: client.hlsURL({ key: `/library/metadata/${ref.ratingKey}`, session, directStreamVideo: isH264(ref.videoCodec), relay: endpoint.kind === "relay" }),
        headers: { "X-Plex-Token": client.headers()["X-Plex-Token"]! },
      };
    });
  }

  async position(entry: LibraryEntry, signal: AbortSignal): Promise<SourceProgress | undefined> {
    const ref = this.ref(entry);
    return progressOf(await this.connector.run((c) => c.metadata(ref.ratingKey, false, signal)));
  }

  async report(event: PlaybackReport, entry: LibraryEntry): Promise<void> {
    let ref: PlexRef;
    try { ref = this.ref(entry); } catch { return; }
    const key = ref.ratingKey;
    const duration = entry.duration !== undefined && entry.duration > 0 ? entry.duration : undefined;
    const timeline = (state: "playing" | "paused" | "stopped", seconds: number, session: string | undefined) =>
      this.connector.run((c) => c.timeline({ ratingKey: key, key: `/library/metadata/${key}`, state, seconds, ...(duration ? { duration } : {}), ...(session ? { session } : {}) }));
    try {
      switch (event.type) {
        case "started":
          this.sessions.start(key);
          await timeline("playing", event.seconds, this.sessions.transcode(key));
          this.sessions.reported(key, event.seconds);
          break;
        case "progress":
          // Only while a playback is on: one that already ended (or never started) isn't brought back by a late tick.
          if (this.sessions.existing(key) === undefined) return;
          await timeline(event.paused ? "paused" : "playing", event.seconds, this.sessions.transcode(key));
          this.sessions.reported(key, event.seconds);
          break;
        case "stopped": {
          // Watched to the end the player says 0; when the scrobble was skipped for a timeline at or past 90%, the real
          // last position goes instead (native).
          const seconds = event.seconds === 0 ? (this.sessions.skippedPosition(key) ?? 0) : event.seconds;
          const hls = this.sessions.end(key);
          await timeline("stopped", seconds, hls).catch(() => undefined);
          // Best effort: the server also ends an idle transcode by itself.
          if (hls) await this.connector.run((c) => c.stopTranscode(hls)).catch(() => undefined);
          break;
        }
        case "played": {
          // Once per playback: Plex counts every scrobble as another view.
          if (!this.sessions.markPlayed(key)) return;
          // The server marks the item played itself once a timeline it accepted passed 90%; a scrobble on top would
          // count a second view.
          const last = this.sessions.lastReported(key);
          if (duration && last !== undefined && last >= SERVER_PLAYED_FRACTION * duration) {
            this.sessions.skippedScrobble(key, last);
            return;
          }
          await this.connector.run((c) => c.scrobble(key, true));
          break;
        }
      }
    } catch {
      // Reports never stop playback, and nothing about the request is logged.
    }
  }

  private async textStreams(ref: PlexRef): Promise<(PlexStream & { id: number; key: string })[]> {
    const item = await this.connector.run((c) => c.metadata(ref.ratingKey));
    return mediaOf(item).streams.filter((s): s is PlexStream & { id: number; key: string } =>
      s.streamType === 3 && s.id !== undefined && !!s.key && isTextSubtitle(s.codec));
  }

  /** The external subtitle files the player reads (SRT and WebVTT, with a `key`), as native lists them; embedded
   * tracks, ASS and image subtitles are left out. */
  async subtitles(entry: LibraryEntry): Promise<SourceSubtitle[]> {
    const ref = this.ref(entry);
    return (await this.textStreams(ref)).map((s) => {
      const language = s.languageCode || undefined;
      const title = [s.displayTitle, s.title, s.language, language].find((t) => t) ?? "Subtitle";
      return defined({ id: String(s.id), language, title, forced: s.forced ?? false, sdh: s.hearingImpaired ?? false, embedded: false });
    });
  }

  async subtitleText(entry: LibraryEntry, id: string): Promise<string> {
    const ref = this.ref(entry);
    const stream = (await this.textStreams(ref)).find((s) => String(s.id) === id);
    if (!stream) throw new Error("No such subtitle.");
    return this.connector.run((c) => c.text(stream.key));
  }

  /** The original file for chapters, on the address in use, read with the token header (never in its address). */
  async rangeRead(entry: LibraryEntry): Promise<ChapterAccess | undefined> {
    const ref = this.ref(entry);
    const partKey = ref.partKey;
    if (!partKey) return undefined;
    return {
      originalURL: () => this.connector.run(async (c) => c.partURL(partKey)),
      fetch: (input, init) => {
        const current = this.connector.current;
        // Before any address is in use there is none to add the header for.
        return current ? this.client(current.uri).readerFetch()(input, init) : this.fetch(input, { ...init, credentials: "omit" });
      },
    };
  }

  // Markers: one metadata request (with markers) answers both.

  introRange(ratingKey: string) { return this.markers.introRange(ratingKey); }
  creditsStart(ratingKey: string) { return this.markers.creditsStart(ratingKey); }
}
