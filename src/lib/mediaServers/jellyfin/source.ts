/** One Jellyfin server as a library source, a port of native's JellyfinSource. Movies and episodes come with the TMDB
 * ids Jellyfin already knows, and with the server's watch state for the signed-in user. */
import type { LibraryEntry } from "../../library";
import { sharedMarkers, type MarkerSource } from "../../player/markers";
import { parseFileDate } from "../../profiles/profileJSON";
import { jellyfinItemKey, sourceEntryIDs } from "../sourceID";
import type { JellyfinServer } from "../store";
import type {
  ChapterAccess, EntrySource, KnownMatch, MediaSource, PlaybackReport, PlayStream, SourceItem, SourceLibrary, SourceProgress, SourceSubtitle,
} from "../types";
import { JellyfinClient, ticksToSeconds, type JellyfinItem } from "./client";

type JellyfinRef = Extract<EntrySource, { kind: "jellyfin" }>;

const tmdbOf = (item: JellyfinItem): number | undefined => {
  const value = Object.entries(item.ProviderIds ?? {}).find(([k]) => k.toLowerCase() === "tmdb")?.[1];
  return value !== undefined && /^[+-]?\d+$/.test(value) ? Number(value) : undefined;
};

/** The server-side file's name; without a path, "<title>.<container>" (mp4 when the container lists it). */
function fileName(item: JellyfinItem, name: string): string {
  const last = item.Path?.split(/[/\\]/).filter(Boolean).at(-1);
  if (last) return last;
  const formats = (item.MediaSources?.[0]?.Container ?? "").split(",").filter(Boolean);
  const format = formats.includes("mp4") ? "mp4" : formats[0];
  return format ? `${name}.${format}` : name;
}

/** Like put.io's dates: UTC, "2026-10-14T10:00:00". */
const dateString = (ms: number) => new Date(ms).toISOString().slice(0, 19);
const jellyfinDate = (text: string | undefined) => (text ? parseFileDate(text) : undefined);

/** The server's watch state for the signed-in user. */
function progressOf(item: JellyfinItem): SourceProgress {
  const progress: SourceProgress = { seconds: ticksToSeconds(item.UserData?.PlaybackPositionTicks ?? 0), played: item.UserData?.Played ?? false };
  const last = jellyfinDate(item.UserData?.LastPlayedDate);
  if (last !== undefined) progress.lastPlayedAt = last;
  return progress;
}

function knownOf(item: JellyfinItem, series: Map<string, JellyfinItem>): KnownMatch | undefined {
  if (item.Type === "Movie") {
    const tmdbID = tmdbOf(item);
    return tmdbID === undefined ? undefined : { tmdbID, kind: "movie" };
  }
  if (item.Type === "Episode") {
    const show = item.SeriesId === undefined ? undefined : series.get(item.SeriesId);
    const tmdbID = show && tmdbOf(show);
    if (tmdbID === undefined || item.ParentIndexNumber === undefined || item.IndexNumber === undefined) return undefined;
    return { tmdbID, kind: "tv", season: item.ParentIndexNumber, episode: item.IndexNumber };
  }
  return undefined;
}

const defined = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

/** Jellyfin items as library entries: the id from `jf:<serverID>:<itemID>`, the file's details from its first media
 * source. Items without a name or type are skipped, as native's decoding skips them. */
export async function jellyfinItems(serverID: string, items: JellyfinItem[], series: Map<string, JellyfinItem>): Promise<SourceItem[]> {
  const usable = items.filter((i): i is JellyfinItem & { Name: string; Type: string } => i.Name !== undefined && i.Type !== undefined);
  const ids = await sourceEntryIDs(usable.map((i) => jellyfinItemKey(serverID, i.Id)));
  return usable.map((item, n) => {
    const media = item.MediaSources?.[0];
    const streams = media?.MediaStreams ?? [];
    const { id, fileKey } = ids[n]!;
    const source: JellyfinRef = defined({
      kind: "jellyfin" as const, serverID, itemID: item.Id, mediaSourceID: media?.Id, container: media?.Container,
      videoCodec: streams.find((s) => s.Type === "Video")?.Codec, audioCodec: streams.find((s) => s.Type === "Audio")?.Codec, fileKey,
    });
    const created = jellyfinDate(item.DateCreated);
    const progress = progressOf(item);
    const entry: LibraryEntry = defined({
      id, name: fileName(item, item.Name), size: media?.Size,
      createdAt: created === undefined ? undefined : dateString(created),
      startFrom: progress.seconds,
      duration: item.RunTimeTicks === undefined ? undefined : ticksToSeconds(item.RunTimeTicks),
      // Native: an episode's folder is its series' name.
      folderName: item.Type === "Episode" ? item.SeriesName : undefined,
      source,
    });
    const out: SourceItem = { entry, progress };
    const known = knownOf(item, series);
    if (known) out.known = known;
    return out;
  });
}

/** One play session id per item while it plays (from asking for its stream, or its start, until it stops): the
 * transcode and the reports share it, so the server ends the transcode when playback stops. */
class PlaySessions {
  private ids = new Map<string, string>();
  start(item: string): string {
    let id = this.ids.get(item);
    if (!id) { id = crypto.randomUUID(); this.ids.set(item, id); }
    return id;
  }
  existing(item: string): string | undefined { return this.ids.get(item); }
  end(item: string): void { this.ids.delete(item); }
}

export class JellyfinSource implements MediaSource {
  readonly kind = "jellyfin" as const;
  readonly canTranscode = true;
  readonly canHaveMarkers: boolean;
  private readonly client: JellyfinClient;
  private readonly server: JellyfinServer;
  private readonly sessions = new PlaySessions();
  private readonly markers: MarkerSource;

  constructor(p: { server: JellyfinServer; token: string; deviceID: string; fetch: typeof fetch; localNetwork: boolean }) {
    this.server = p.server;
    this.client = new JellyfinClient({ address: p.server.address, deviceID: p.deviceID, token: p.token, fetch: p.fetch, localNetwork: p.localNetwork });
    this.markers = sharedMarkers((itemID) => this.client.segments(itemID));
    this.canHaveMarkers = this.markers.canHaveMarkers;
  }
  get key(): string { return `jf:${this.server.serverID}`; }
  get displayName(): string { return this.server.name; }

  // Library

  async libraryRead(signal: AbortSignal): Promise<SourceLibrary> {
    const { userID } = this.server;
    const views = await this.client.views(userID, signal);
    const videos: JellyfinItem[] = [];
    const series = new Map<string, JellyfinItem>();
    for (const view of views) {
      videos.push(...await this.client.items(userID, view.id, "Movie,Episode", signal));
      if (view.kind === "tvshows") for (const show of await this.client.items(userID, view.id, "Series", signal)) series.set(show.Id, show);
    }
    return { items: await jellyfinItems(this.server.serverID, videos, series), complete: true };
  }

  // Playback

  private ref(entry: LibraryEntry): JellyfinRef {
    const source = entry.source;
    if (source?.kind !== "jellyfin" || source.serverID !== this.server.serverID) throw new Error("This video isn't on this Jellyfin server.");
    return source;
  }

  async stream(entry: LibraryEntry): Promise<PlayStream> {
    const ref = this.ref(entry);
    const session = this.sessions.start(ref.itemID);
    return { type: "hls", url: this.client.hlsURL(ref.itemID, ref.mediaSourceID, session), headers: { Authorization: this.client.authorization() } };
  }

  async position(entry: LibraryEntry, signal: AbortSignal): Promise<SourceProgress | undefined> {
    const ref = this.ref(entry);
    return progressOf(await this.client.item(this.server.userID, ref.itemID, signal));
  }

  async report(event: PlaybackReport, entry: LibraryEntry): Promise<void> {
    let ref: JellyfinRef;
    try { ref = this.ref(entry); } catch { return; }
    const item = ref.itemID;
    const body = (playSessionID: string, seconds: number) => ({ itemID: item, mediaSourceID: ref.mediaSourceID, playSessionID, seconds });
    try {
      switch (event.type) {
        case "started":
          await this.client.report("Playing", body(this.sessions.start(item), event.seconds));
          break;
        case "progress": {
          // Only while a session exists: one that already ended (or never started) isn't brought back by a late tick.
          const session = this.sessions.existing(item);
          if (session) await this.client.report("Progress", { ...body(session, event.seconds), paused: event.paused });
          break;
        }
        case "stopped": {
          const session = this.sessions.start(item);
          this.sessions.end(item);
          await this.client.report("Stopped", body(session, event.seconds));
          break;
        }
        case "played":
          await this.client.setPlayed(this.server.userID, item, true);
          break;
      }
    } catch {
      // Reports never stop playback, and nothing about the request is logged.
    }
  }

  /** The item's text subtitle streams (a browser can't show image ones), as native lists them. */
  async subtitles(entry: LibraryEntry): Promise<SourceSubtitle[]> {
    const ref = this.ref(entry);
    const item = await this.client.item(this.server.userID, ref.itemID);
    const streams = item.MediaSources?.[0]?.MediaStreams ?? [];
    return streams.flatMap((s): SourceSubtitle[] => {
      if (s.Type !== "Subtitle" || s.Index === undefined || s.IsTextSubtitleStream === false) return [];
      const language = s.Language || undefined;
      const title = [s.Title, s.DisplayTitle, language].find((t) => t) ?? "Subtitle";
      return [defined({ id: String(s.Index), language, title, forced: s.IsForced ?? false, sdh: s.IsHearingImpaired ?? false, embedded: !(s.IsExternal ?? false) })];
    });
  }

  async subtitleText(entry: LibraryEntry, id: string): Promise<string> {
    const ref = this.ref(entry);
    if (!/^\d+$/.test(id)) throw new Error("No such subtitle.");
    const mediaSourceID = ref.mediaSourceID ?? (await this.client.item(this.server.userID, ref.itemID)).MediaSources?.[0]?.Id;
    if (!mediaSourceID) throw new Error("No such subtitle.");
    return this.client.subtitleText(ref.itemID, mediaSourceID, Number(id));
  }

  /** The original file for chapters, read with the header (the token never goes in its address). */
  async rangeRead(entry: LibraryEntry): Promise<ChapterAccess | undefined> {
    const ref = this.ref(entry);
    return { originalURL: async () => this.client.originalURL(ref.itemID, ref.mediaSourceID), fetch: this.client.readerFetch() };
  }

  // Markers: one MediaSegments request answers both.

  introRange(itemID: string) { return this.markers.introRange(itemID); }
  creditsStart(itemID: string) { return this.markers.creditsStart(itemID); }
}
