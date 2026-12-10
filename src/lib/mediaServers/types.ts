/** The media-server model: a port of native's MediaSource.swift and EntrySource.swift (spec 2.4). Types only. */
import type { LibraryEntry } from "../library";
import type { MarkerSource } from "../player/markers";
import type { SourceKey } from "./sourceID";

export type { SourceKey } from "./sourceID";

export type SourceKind = "putio" | "jellyfin" | "plex" | "webdav" | "folder";
export type EntrySource =
  | { kind: "jellyfin"; serverID: string; itemID: string; mediaSourceID?: string; container?: string; videoCodec?: string; audioCodec?: string; fileKey: string }
  | { kind: "plex"; serverID: string; ratingKey: string; partKey?: string; container?: string; videoCodec?: string; audioCodec?: string; fileKey: string }
  | { kind: "webdav"; sourceID: string; path: string; subtitles?: string[]; fileKey: string }
  | { kind: "folder"; sourceID: string; relativePath: string; subtitles?: string[]; fileKey: string };
export interface SourceProgress { seconds: number; played: boolean; lastPlayedAt?: number }
export interface KnownMatch { tmdbID: number; kind: "movie" | "tv"; season?: number; episode?: number }
export interface SourceItem { entry: LibraryEntry; known?: KnownMatch; progress?: SourceProgress }
export interface SourceLibrary { items: SourceItem[]; complete: boolean }
export type PlaybackReport =
  | { type: "started"; seconds: number }
  | { type: "progress"; seconds: number; paused: boolean }
  | { type: "stopped"; seconds: number }
  | { type: "played" };
export interface SourceSubtitle { id: string; language?: string; title: string; forced: boolean; sdh: boolean; embedded: boolean }

/** For the media-auth service worker. `local`: the server is a home-network address (reach `localNetwork`), so the
 * worker's fetch asks for it with `targetAddressSpace: "local"`. */
export interface MediaAuthRule { prefix: string; name: string; value: string; local: boolean }
export type PlayStream =
  | { type: "hls"; url: string; headers: Record<string, string> }
  | {
    type: "file"; url: string; auth?: MediaAuthRule; release?: () => void;
    /** Set by the play source once it holds the media-auth rule (and then `auth` is gone): posts the rule again. */
    repost?: () => Promise<void>;
  };
/** What part 3's fileChapters(file, originalURL, fetchImpl) needs: the file's address and a fetch that can read it
 * (with the server's auth header added, or Range reads served from a local File). */
export interface ChapterAccess { originalURL: () => Promise<string>; fetch: typeof fetch }

export interface MediaSource extends MarkerSource {
  readonly key: SourceKey;
  readonly kind: Exclude<SourceKind, "putio">;
  readonly displayName: string;
  readonly canTranscode: boolean;
  libraryRead(signal: AbortSignal): Promise<SourceLibrary>;
  stream(entry: LibraryEntry): Promise<PlayStream>;
  position(entry: LibraryEntry, signal: AbortSignal): Promise<SourceProgress | undefined>;
  /** Never rejects. */
  report(event: PlaybackReport, entry: LibraryEntry): Promise<void>;
  subtitles(entry: LibraryEntry): Promise<SourceSubtitle[]>;
  subtitleText(entry: LibraryEntry, id: string): Promise<string>;
  rangeRead(entry: LibraryEntry): Promise<ChapterAccess | undefined>;
  /** A folder: asks the browser for read access again (from a click). True when allowed. */
  askAccess?(): Promise<boolean>;
}
