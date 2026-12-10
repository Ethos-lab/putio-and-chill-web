/** The videos in put.io that the library covers (libraryScope.ts: Movies, TV Series, picked folders, loose videos
 * at the top), matched to their movie or show (port of the iPhone app's LibraryIndex): shown at once from the last
 * load, then refreshed. Each name is looked up on TMDB once. */
import { isFolder, isVideo, PutioError, type PutioClient, type PutioFile } from "../api/putio";
import type { MediaKind } from "../api/tmdb";
import { includesTopLevelFolder, scopeSignature, standardScope, type LibraryScope } from "./libraryScope";
import { folderChain, noOverrides, overrideFor, withOverride, withoutOverrides, type FixMatchTarget, type MatchOverride, type MatchOverrides } from "./matchOverrides";
import { normalizeTitle, pickMatch, pickShow } from "./matcher";
import { carriedPosition, deviceSave, lastWatched, mergePosition, otherDevicePosition, putioRead, samePosition, type Position } from "./positions";
import { mergeWatchLog, setOwn } from "./profiles/logs";
import type { TitleMark, WatchLogEntry, WatchProgressRecord } from "./profiles/profileFile";
import { sourceKeys } from "./mediaServers/sourceKeys";
import type { EntrySource, SourceItem, SourceKey, SourceLibrary, SourceProgress } from "./mediaServers/types";
import { markWins, parseTitleKey, pruneMarks, titleKey } from "./profiles/titleMarks";
import { parseReleaseName } from "./releaseName";
import { keys, readJSON, readString, writeJSON, writeString } from "./storage";
import { markAfter, mergeOtherDevice, reachedWatched, STARTED_SECONDS } from "./watched";

export interface LibraryMatch {
  tmdbID: number;
  kind: MediaKind;
  season?: number;
  episode?: number;
  title: string;
  year?: number;
  posterPath?: string | null;
  backdropPath?: string | null;
  /** 1 for an exact match or a Fix Match choice; lower for a likely one. */
  confidence?: number;
}

export interface LibraryEntry {
  id: number;
  name: string;
  size?: number;
  createdAt?: string;
  updatedAt?: string;
  startFrom: number;
  /** The video's length in seconds, as put.io measured it. */
  duration?: number;
  parentID?: number;
  folderName?: string;
  /** The folder above `folderName` ("Show" for "Show/Season 2/E01.mkv"). */
  grandparentName?: string;
  match?: LibraryMatch;
  /** Where a media-server entry comes from; absent for put.io's. */
  source?: EntrySource;
}

interface Snapshot {
  entries: LibraryEntry[];
  updatedAt: number;
  /** scopeSignature of the walk that found these (absent in older caches, which read all of put.io). */
  scope?: string;
  /** Older builds' positions saved here, by file id (now in keys.positions). */
  progress?: Record<string, number>;
  /** Folder id → the folder it's in, for the folders the walk read (Fix Match by folder). */
  folders?: Record<string, number>;
  /** Folder id → its name, for the same folders (Keep one version finds a video's download). */
  folderNames?: Record<string, string>;
  /** Each media server's last read: when it began, how many entries it left, whether it was read in full. */
  sources?: Record<SourceKey, SourceStatus>;
  /** Media-server files only their server says are played (native's `sourcePlayed`, kept in its cached library). */
  sourcePlayed?: number[];
}

export interface SourceStatus { readAt: number; count: number; complete: boolean }

/** A Continue Watching card before Up Next is worked out: a video to resume, or a show whose latest episode was
 * finished (its next one comes up). `at`: when it was last watched (-1 when unknown). */
export type ContinueItem =
  | { kind: "resume"; entry: LibraryEntry; at: number }
  | { kind: "upNext"; finished: LibraryEntry; at: number };

type CachedMatch = Omit<LibraryMatch, "season" | "episode"> | null;
type SearchResult = { tmdbID: number; title: string; year?: number; posterPath?: string | null; backdropPath?: string | null };
type Searcher = (kind: MediaKind, title: string, year?: number) => Promise<SearchResult[]>;
/** A show's number of seasons (TMDB's number_of_seasons); undefined when unknown. */
export type SeasonCounter = (tmdbID: number) => Promise<number | undefined>;

/** What matching a media server's read needs: TMDB's search (by name), and its details for an id the server knows. */
export interface SourceMatchDeps {
  search: Searcher;
  details: (kind: MediaKind, tmdbID: number) => Promise<{ title: string; year?: number; posterPath?: string | null; backdropPath?: string | null } | undefined>;
  seasonCount?: SeasonCounter;
}

/** A put.io file (media-server entries carry a `source` and a negative id). */
export const isPutioEntry = (e: LibraryEntry): boolean => !e.source && e.id >= 0;

/** The library an entry comes from: "putio", or its media server's (`jf:`, `px:`, `dav:`, `dir:` and its id). */
export function sourceKeyOf(e: LibraryEntry): SourceKey {
  const s = e.source;
  if (!s) return "putio";
  switch (s.kind) {
    case "jellyfin": return `jf:${s.serverID}`;
    case "plex": return `px:${s.serverID}`;
    case "webdav": return `dav:${s.sourceID}`;
    case "folder": return `dir:${s.sourceID}`;
  }
}

/** One person's watch state as a profile file carries it (file ids in decimal). */
export interface PersonWatch { positions: Record<string, WatchProgressRecord>; hiddenCards: Record<string, number>; log: WatchLogEntry[]; seen: Record<string, TitleMark> }

/** Files the person holds something of that put.io said it no longer has (`gone`), and when each was first known
 * missing from the library (`missingSince`, also for files deleted here), until it's back. */
interface GoneRecord { missingSince: Record<string, number>; gone: number[] }

/** What a file is, for its title's mark when the library doesn't have it (a watch log's play). */
type TitleRef = { tmdbID: number; kind: string; season?: number; episode?: number };

/** How long a file is known gone before its position and removed card leave the person's state. */
export const FORGET_GONE_AFTER_MS = 30 * 86_400_000;
/** put.io files asked about after a library update, at most (`confirmGone`). */
export const GONE_CHECKS_PER_UPDATE = 12;
const GONE_CHECK_EVERY_MS = 86_400_000;
const GONE_CHECK_TIMEOUT_MS = 4000;
/** A missing file's clock is remembered this long once nothing of it is held (a watch log play can't bring it back). */
const REMEMBER_MISSING_MS = 3 * FORGET_GONE_AFTER_MS;

const SKIPPED_FOLDERS = new Set(["subs", "subtitles", "sub", "sample", "samples", "screens", "screenshots", "proof", "artwork", "covers"]);
export const isSkippedFolder = (name: string) => SKIPPED_FOLDERS.has(name.trim().toLowerCase());
const MAX_FOLDERS = 2000;

/** "Season 2" / "S02" folders: the season, and the show from the folder above it. */
function seasonOfFolder(name: string): number | undefined {
  const m = /^(?:season|s)[ ._-]?(\d{1,2})$/i.exec(name.trim());
  return m ? Number(m[1]) : undefined;
}

/** A season-pack episode's number from a short name: "E04 - Title" or "04. Title". */
function episodeInName(fileName: string): number | undefined {
  const found = /\bE(\d{1,3})\b/i.exec(fileName)?.[1] ?? /^(\d{1,3})[ .\-_]/.exec(fileName)?.[1];
  return found ? Number(found) : undefined;
}

/** What a video's name (and its folders) say it is. Season-pack episodes are often named only "E04 - Title" or
 * "04. Title" inside "Show.S02.1080p" or "Show/Season 2". */
export function describeVideo(fileName: string, folderName?: string, grandparentName?: string) {
  const parsed = parseReleaseName(fileName);
  if (parsed.season !== undefined && parsed.title) return parsed;
  const folder = folderName ? parseReleaseName(folderName) : undefined;
  const folderSeason = folderName ? seasonOfFolder(folderName) : undefined;
  const episode = episodeInName(fileName);
  if (folder && folder.season !== undefined && folder.title && episode) {
    return { ...parsed, title: folder.title, season: folder.season, episode };
  }
  if (folderSeason !== undefined && grandparentName && episode) {
    return { ...parsed, title: parseReleaseName(grandparentName).title, season: folderSeason, episode };
  }
  return parsed;
}

/** A Fix Match choice as one file's match. Episodes come from the name (as in season packs); a show file without a
 * season anywhere is season 1. */
export function applyOverride(chosen: MatchOverride, fileName: string, folderName?: string, grandparentName?: string): LibraryMatch {
  const base = { tmdbID: chosen.tmdbID, title: chosen.title, year: chosen.year, posterPath: chosen.posterPath, backdropPath: chosen.backdropPath, confidence: 1 };
  if (chosen.mediaType === "movie") return { ...base, kind: "movie" };
  const named = describeVideo(fileName, folderName, grandparentName);
  return { ...base, kind: "tv", season: chosen.season ?? named.season ?? 1, episode: named.episode ?? episodeInName(fileName) };
}

/** The automatic-match cache key: movies by title and year; shows by title, the year in the name and the season,
 * which together decide the pick (pickShow). */
function matchKey(parsed: { title: string; year?: number; season?: number }): string {
  const title = normalizeTitle(parsed.title);
  return parsed.season === undefined ? `movie|${title}|${parsed.year ?? ""}` : `tv|${title}|${parsed.year ?? ""}|s${parsed.season}`;
}

export class LibraryIndex {
  private snapshot: Snapshot = readJSON<Snapshot>(keys.library, { entries: [], updatedAt: 0 });
  private matches = readJSON<Record<string, CachedMatch>>(keys.matches, {});
  private overrides = readJSON<MatchOverrides>(keys.matchOverrides, noOverrides());
  private durations = readJSON<Record<string, number>>(keys.durations, {});
  private positions = this.loadPositions();
  /** File id → when it was watched (lib/watched.ts); this account's, like the positions. */
  private watched = readJSON<Record<number, number>>(keys.watched, {});
  /** Seen per title (`m:<tmdb>`, `e:<tmdb>:<season>:<episode>`): whichever copy was watched. */
  private marks = readJSON<Record<string, TitleMark>>(keys.titleMarks, {});
  /** The person's plays on every device (this browser's as "Web"), newest first. */
  private log = readJSON<WatchLogEntry[]>(keys.watchLog, []);
  private goneRecord = readJSON<GoneRecord>(keys.goneFiles, { missingSince: {}, gone: [] });
  private hiddenCards = readJSON<Record<string, number>>(keys.hiddenCards, {});
  private follows = readString(keys.followsShared) !== "false";
  /** A joining browser's history waits for its first pick (lib/profiles/controller.ts): out of put.io meanwhile, saves
   * kept pending for whoever takes them. Kept across reloads ("held" in the same key). */
  private held = readString(keys.followsShared) === "held";
  /** When put.io last answered whether each file is there (this page load): asked again a day later. */
  private goneCheckedAt = new Map<number, number>();
  private confirming?: Promise<boolean>;
  /** Bumped at sign-out: answers to questions asked before are another account's. */
  private generation = 0;
  /** Bumped per media server when it's removed: a read of it still running then writes nothing. */
  private sourceRemovals = new Map<SourceKey, number>();
  private lookups = new Map<string, Promise<CachedMatch | undefined>>();
  /** TMDB searches of this update: every episode of a show asks the same one. */
  private searches = new Map<string, Promise<SearchResult[]>>();
  /** Show id → number of seasons, once per show (a failed lookup is retried next time). */
  private seasonCounts = new Map<number, Promise<number | undefined>>();
  private listeners = new Set<() => void>();
  private refreshing?: Promise<boolean>;
  isRefreshing = false;
  /** Media servers are being read (set by mediaServers/refresh.ts); the busy state reads it with `isRefreshing`. */
  sourcesRefreshing = false;
  progressText = "";
  /** Media-server files their server says are played, with nothing known of them here (native's `sourcePlayed`):
   * shown watched, never an Up Next card alone. Kept with the library, for the files it still has. */
  private sourcePlayed = keptSourcePlayed(this.snapshot);

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  private version = 0;
  getVersion = () => this.version;
  private emit() {
    this.version++;
    this.listeners.forEach((l) => l());
  }

  get entries(): LibraryEntry[] { return this.snapshot.entries; }
  private indexed?: { entries: LibraryEntry[]; byID: Map<number, LibraryEntry> };
  /** The library's file `id` (looked up by id for every card on screen, so kept indexed per set of entries). */
  private entryOf(id: number): LibraryEntry | undefined {
    if (this.indexed?.entries !== this.entries) this.indexed = { entries: this.entries, byID: new Map(this.entries.map((e) => [e.id, e])) };
    return this.indexed.byID.get(id);
  }
  get updatedAt(): number { return this.snapshot.updatedAt; }
  /** The folders the last walk read: id → the folder it's in (0: the top of put.io), and their names. */
  get folderTree(): { parents: Record<number, number>; names: Record<number, string> } {
    return { parents: this.snapshot.folders ?? {}, names: this.snapshot.folderNames ?? {} };
  }
  isStale(maxAgeMs = 15 * 60_000) { return Date.now() - this.snapshot.updatedAt > maxAgeMs; }
  /** The entries were read with a different scope (an older build, or a folder picked since): read put.io again. */
  needsRescan(scope: LibraryScope) { return this.snapshot.updatedAt > 0 && this.snapshot.scope !== scopeSignature(scope); }

  /** The main profile: put.io's positions are read and positions are sent there. Another profile keeps its own
   * positions here only (put.io keeps one per account). */
  get followsSharedWatchState(): boolean { return this.follows && !this.held; }

  /** Native `holdSharedWatchState`: while held, put.io's positions are neither read nor sent; saves stay pending, so
   * the main profile sends them if it takes the history. Applying a profile or signing out ends it. */
  holdSharedWatchState(held: boolean): void {
    if (this.held === held) return;
    this.held = held;
    writeString(keys.followsShared, held ? "held" : this.follows ? null : "false");
  }

  /** Files with a watched mark and no position: marks kept from builds before positions carried them (they may have
   * come from put.io), so they aren't this browser's own history (`hasOwnHistory`). */
  marksWithoutPosition(): Set<number> {
    return new Set(Object.keys(this.watched).map(Number).filter((id) => this.positions[id] === undefined));
  }

  // MARK: Reading

  /** Where it was left: its position, else (the main profile's) put.io's from the list. */
  resumeSeconds(entry: LibraryEntry): number { return this.positions[entry.id]?.seconds ?? (this.follows ? entry.startFrom ?? 0 : 0); }

  /** The copies of a title in the library: the same movie, or the same episode of a show (none for a show file that
   * isn't one episode). */
  copies(match: Pick<LibraryMatch, "tmdbID" | "kind" | "season" | "episode">): LibraryEntry[] {
    if (match.kind === "tv" && (match.season === undefined || match.episode === undefined)) return [];
    return this.entries.filter((e) => e.match?.tmdbID === match.tmdbID && e.match.kind === match.kind
      && (match.kind === "movie" || (e.match.season === match.season && e.match.episode === match.episode)));
  }

  otherCopies(entry: LibraryEntry): LibraryEntry[] {
    return entry.match ? this.copies(entry.match).filter((e) => e.id !== entry.id) : [];
  }

  /** The copy watched most recently, else the furthest; a short peek (under 30 s) doesn't count. */
  lastWatchedCopy(copies: LibraryEntry[]): LibraryEntry | undefined {
    let best: { entry: LibraryEntry; order: number; seconds: number } | undefined;
    for (const copy of copies) {
      const seconds = this.resumeSeconds(copy);
      if (!this.hasCopyPosition(copy, seconds)) continue;
      const order = this.watchOrder(copy.id);
      if (best && (order !== best.order ? order < best.order : seconds < best.seconds)) continue;
      best = { entry: copy, order, seconds };
    }
    return best?.entry;
  }

  /** Its own position, unless another copy was watched more recently: then that one's (0 when that copy was watched
   * to the end, or when this copy is too short for it or it's at this copy's watched point). */
  resumeForTitleOf(entry: LibraryEntry): { seconds: number; fromCopy?: number } {
    const own = this.entryOf(entry.id) ?? entry;
    const ownSeconds = this.resumeSeconds(own);
    const latest = this.lastWatchedCopy(this.otherCopies(own));
    if (!latest) return { seconds: ownSeconds };
    if (this.hasCopyPosition(own, ownSeconds) && this.watchOrder(latest.id) <= this.watchOrder(own.id)) return { seconds: ownSeconds };
    if (this.isFileWatched(latest.id)) return { seconds: 0 };
    const carried = this.resumeSeconds(latest);
    const length = this.durations[own.id] ?? own.duration;
    if (length !== undefined && length > 0 && (carried >= length || reachedWatched(carried, length))) return { seconds: 0 };
    return { seconds: carried, fromCopy: latest.id };
  }

  resumeSecondsForTitleOf(entry: LibraryEntry): number { return this.resumeForTitleOf(entry).seconds; }

  private hasCopyPosition(entry: LibraryEntry, seconds: number): boolean { return seconds >= STARTED_SECONDS || this.isFileWatched(entry.id); }
  private watchOrder(id: number): number { return this.positions[id]?.watchedAt ?? -Infinity; }

  position(fileID: number): Position | undefined { return this.positions[fileID]; }

  matching(tmdbID: number, season?: number, episode?: number): LibraryEntry[] {
    return this.entries.filter((e) => e.match?.tmdbID === tmdbID
      && (season === undefined || e.match.season === season)
      && (episode === undefined || e.match.episode === episode));
  }

  /** The file watched, or its title seen on another copy and this file not played again (30 s+) since. */
  isWatched(fileID: number): boolean {
    if (this.isFileWatched(fileID)) return true;
    const entry = this.entryOf(fileID);
    return entry ? this.isSeenOnAnotherCopy(entry) : false;
  }

  /** This file itself watched (its own mark, or its server's say-so: `playedOnlyOnServer`), whatever its title's
   * mark says. */
  isFileWatched(fileID: number): boolean { return this.watched[fileID] !== undefined || this.playedOnlyOnServer(fileID); }

  /** Watched only by what its media server says (`sourcePlayed`), nothing known here (native's). */
  playedOnlyOnServer(fileID: number): boolean {
    return this.followsSharedWatchState && this.positions[fileID] === undefined && this.sourcePlayed.has(fileID);
  }

  /** The copy to play: the one watched last (`lastWatchedCopy`), else put.io's, else the first (the libraries' order). */
  bestCopy(copies: LibraryEntry[]): LibraryEntry | undefined {
    return this.lastWatchedCopy(copies) ?? copies.find(isPutioEntry) ?? copies[0];
  }

  /** The title `entry` is was seen (its mark: on any copy, on any device of the person) and this file wasn't played
   * again since. A peek (under 30 s), or a position older than the mark, doesn't count; one with no known date
   * neither. */
  private isSeenOnAnotherCopy(entry: LibraryEntry): boolean {
    const key = entry.match && titleKey(entry.match);
    const mark = key === undefined ? undefined : this.markOf(key);
    if (!mark?.watched) return false;
    const own = this.positions[entry.id];
    if (!own || this.isFileWatched(entry.id) || own.seconds < STARTED_SECONDS || own.watchedAt === undefined) return true;
    return own.watchedAt <= mark.at;
  }

  private markOf(key: string): TitleMark | undefined {
    return Object.prototype.hasOwnProperty.call(this.marks, key) ? this.marks[key] : undefined;
  }

  /** "Seen it" (Surprise Me): the movie (`m:<id>`) or the whole show (`t:<id>`) marked watched at `at`. Saved and
   * synced with the profile like any mark. Other keys are ignored. */
  markTitleSeen(key: string, at = Date.now()): void {
    if (!/^(m|t):\d+$/.test(key)) return;
    this.batch(() => this.noteMark(key, { watched: true, at }));
  }

  /** A watched mark for the movie or episode (whether or not the library has a file of it). */
  hasWatchedMark(t: { tmdbID: number; kind: string; season?: number; episode?: number }): boolean {
    const key = titleKey(t);
    return key !== undefined && this.markOf(key)?.watched === true;
  }

  /** The episodes of a show's season the person has seen: a copy here watched (`isWatched`), or, for an episode the
   * library has no file of (deleted since), its mark. */
  watchedEpisodes(tmdbID: number, season: number): Set<number> {
    const files = this.matching(tmdbID, season);
    const watched = new Set(files.filter((e) => this.isWatched(e.id)).flatMap((e) => (e.match?.episode === undefined ? [] : [e.match.episode])));
    const held = new Set(files.map((e) => e.match?.episode));
    for (const [key, mark] of Object.entries(this.marks)) {
      const t = mark.watched ? parseTitleKey(key) : undefined;
      if (t?.kind === "tv" && t.tmdbID === tmdbID && t.season === season && t.episode !== undefined && !held.has(t.episode)) watched.add(t.episode);
    }
    return watched;
  }

  titleMarks(): Readonly<Record<string, TitleMark>> { return this.marks; }

  watchLog(): readonly WatchLogEntry[] { return this.log; }

  /** When it was watched (ms), if it is. */
  watchedAt(fileID: number): number | undefined { return this.watched[fileID]; }

  /** When it was last seen (ms): the latest of its watch position's time and when it was finished; undefined when
   * neither is known (Make Room's order). */
  lastSeen(fileID: number): number | undefined {
    const times = [this.positions[fileID]?.watchedAt, this.watched[fileID]].filter((t): t is number => t !== undefined);
    return times.length ? Math.max(...times) : undefined;
  }

  /** Started and watched videos, last watched (anywhere) first; when that's unknown, by put.io's last change. */
  private activity(): ContinueItem[] {
    const items = this.entries.flatMap((e): ContinueItem[] => {
      const mark = this.watched[e.id];
      if (mark !== undefined) return [{ kind: "upNext", finished: e, at: mark }];
      return this.resumeSeconds(e) >= STARTED_SECONDS ? [{ kind: "resume", entry: e, at: this.positions[e.id]?.watchedAt ?? -1 }] : [];
    });
    const file = (i: ContinueItem) => (i.kind === "resume" ? i.entry : i.finished);
    return items.sort((a, b) => b.at - a.at || (file(b).updatedAt ?? "").localeCompare(file(a).updatedAt ?? ""));
  }

  /** Continue Watching, latest first, one card per movie or show. A show's card is its latest activity: an episode
   * to resume, or the one after an episode just finished (worked out with TMDB: upNext.ts). A finished movie, file
   * or special leaves. */
  continueWatchingItems(): ContinueItem[] {
    const seen = new Set<string>();
    return this.activity().filter((item) => {
      const e = item.kind === "resume" ? item.entry : item.finished;
      const m = e.match;
      if (item.kind === "upNext" && !(m?.kind === "tv" && m.season !== undefined && m.season > 0 && m.episode !== undefined)) return false;
      const key = m?.kind === "tv" ? `tv-${m.tmdbID}` : `f-${e.id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  /** The videos to resume in Continue Watching (shows whose latest episode was finished are left out). */
  continueWatching(): LibraryEntry[] {
    return this.continueWatchingItems().flatMap((i) => (i.kind === "resume" ? [i.entry] : []));
  }

  /** Newest first; a show appears once. */
  recentlyAdded(limit = 30): LibraryEntry[] {
    const seen = new Set<string>();
    return [...this.entries].sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""))
      .filter((e) => {
        const key = e.match ? `${e.match.kind}-${e.match.tmdbID}` : `f-${e.id}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, limit);
  }

  /** How much is watched (0…1): the length the player saw, else put.io's, else `estimatedSeconds` (TMDB's runtime).
   * A watched video is all of it. */
  watchedFraction(entry: LibraryEntry, estimatedSeconds?: number): number | undefined {
    const position = this.resumeSeconds(entry);
    if (this.isWatched(entry.id) && position < STARTED_SECONDS) return 1;
    const length = this.durations[entry.id] ?? entry.duration ?? estimatedSeconds;
    if (position < 30 || !length) return undefined;
    return Math.min(1, position / length);
  }

  remainingSeconds(entry: LibraryEntry, estimatedSeconds?: number): number | undefined {
    const position = this.resumeSeconds(entry);
    const length = this.durations[entry.id] ?? entry.duration ?? estimatedSeconds;
    if (position < 30 || !length || length <= position) return undefined;
    return length - position;
  }

  /** Whose positions to read from put.io when the app comes to the front: the started and watched ones (last
   * watched first: a rewatch elsewhere brings one back), then the latest changed videos, where another device may
   * have started something new. Those first leave room for at least 10 of these, as in the native apps. */
  positionCandidates(limit = 30): number[] {
    const active = this.activity().map((i) => (i.kind === "resume" ? i.entry : i.finished)).filter(isPutioEntry).slice(0, Math.max(0, limit - 10));
    const changed = this.entries.filter(isPutioEntry).sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
    return [...new Set([...active, ...changed].map((e) => e.id))].slice(0, limit);
  }

  /** Files saved here that put.io doesn't have yet (none for another profile: its positions never go there). */
  pendingPositions(): number[] {
    if (!this.followsSharedWatchState) return [];
    return Object.entries(this.positions).filter(([id, p]) => p.pending && Number(id) >= 0).map(([id]) => Number(id));
  }

  // MARK: Writing

  /** The player's position: newest, so it wins, and pending until put.io has it (the main profile's). A started one
   * takes away a watched mark (a rewatch), its title's too. */
  noteProgress(fileID: number, seconds: number, duration?: number, now = Date.now()): Position {
    this.noteDuration(fileID, duration);
    return this.takePosition(fileID, this.ownSave(fileID, Math.floor(seconds), now), true);
  }

  /** Watched to the end (or the next episode was played): marked watched now, its title too, and put.io's position
   * reset. */
  noteWatched(fileID: number, duration?: number, now = Date.now()): Position {
    this.noteDuration(fileID, duration);
    const previous = this.positions[fileID];
    const next = mergePosition(previous, this.ownSave(fileID, 0, now));
    this.commit(fileID, next, now, { play: true });
    return next;
  }

  /** A save here; only the main profile's put.io files wait for put.io (a media server's never go there). */
  private ownSave(fileID: number, seconds: number, at: number): Position {
    return { ...deviceSave(seconds, at), pending: this.follows && fileID >= 0 };
  }

  /** The player's play of a file: its log entry (device "Web", title from the match) is updated. A peek at a watched
   * file (under 30 s) isn't a play. */
  notePlay(fileID: number, seconds: number, duration: number | undefined, watched: boolean, now = Date.now()): void {
    if (!watched && seconds < STARTED_SECONDS && this.isWatched(fileID)) return;
    const entry = this.entryOf(fileID);
    const m = entry?.match;
    const play: WatchLogEntry = { fileID, seconds: watched ? 0 : Math.floor(seconds), at: now, device: "Web" };
    if (entry) play.name = entry.name;
    if (m) {
      play.tmdbID = m.tmdbID; play.kind = m.kind;
      if (m.season !== undefined) play.season = m.season;
      if (m.episode !== undefined) play.episode = m.episode;
      play.title = m.title;
      if (m.posterPath) play.posterPath = m.posterPath;
    }
    if (duration !== undefined && Number.isFinite(duration) && duration > 0) play.duration = Math.floor(duration);
    if (watched) play.watched = true;
    this.log = mergeWatchLog(this.log, [play]);
    writeJSON(keys.watchLog, this.log);
    this.emit();
  }

  private noteDuration(fileID: number, duration?: number) {
    if (duration && Number.isFinite(duration) && duration > 0 && this.durations[fileID] !== Math.floor(duration)) {
      this.durations[fileID] = Math.floor(duration);
      writeJSON(keys.durations, this.durations);
    }
  }

  /** put.io's position from a read that started at `readAt`. A changed value means it was watched since; 0 is kept
   * too (finished elsewhere: watched, out of Continue Watching). Only the main profile's. */
  notePutioPosition(fileID: number, seconds: number, readAt: number): Position | undefined {
    if (!this.followsSharedWatchState) return this.positions[fileID];
    return this.takePosition(fileID, putioRead(Math.floor(seconds), readAt, seconds > 0 ? readAt : undefined));
  }

  /** put.io took the save stamped `at` (a newer one made meanwhile stays pending). */
  markSent(fileID: number, at: number) {
    const current = this.positions[fileID];
    if (current?.pending && current.at === at) this.setPosition(fileID, { ...current, pending: false });
  }

  /** Plays from the person's other devices (the profile's watch log): newer positions win, watched plays mark their
   * titles (also of files the library doesn't have). A file gone long ago (`longGone`) stays out. */
  noteOtherDevices(log: readonly WatchLogEntry[], now = Date.now()): void {
    if (!log.length) return;
    const gone = this.longGone(now);
    this.batch(() => {
      for (const item of log) {
        if (gone.has(item.fileID)) continue;
        const incoming = otherDevicePosition(item.seconds, item.at, item.at);
        const { position, mark } = mergeOtherDevice(this.positions[item.fileID], this.watched[item.fileID], incoming, item.watched ? item.at : undefined);
        if (position) this.commit(item.fileID, position, mark, { play: true, title: logTitle(item) });
        if (item.duration && item.duration > 0 && this.durations[item.fileID] === undefined) {
          this.durations[item.fileID] = item.duration;
          this.dirty.add("durations");
        }
      }
      this.recordTitleMarksFromLog(log);
      const merged = mergeWatchLog(this.log, [...log]);
      if (JSON.stringify(merged) !== JSON.stringify(this.log)) {
        this.log = merged;
        this.dirty.add("log");
      }
    });
  }

  /** Positions, removed cards and title marks a profile's copy brought from another device: per file the newer
   * position wins (as another device's plays), per title the newer mark. Files gone long ago stay out. */
  noteProfileCopy(state: Pick<PersonWatch, "positions" | "hiddenCards" | "seen">, now = Date.now()): void {
    const gone = this.longGone(now);
    this.batch(() => {
      for (const [key, record] of Object.entries(state.positions)) {
        const id = Number(key);
        if (gone.has(id)) continue;
        const incoming: Position = { ...fromRecord(record), source: "otherDevice", pending: false };
        const { position, mark } = mergeOtherDevice(this.positions[id], this.watched[id], incoming, record.finishedAt);
        if (position) this.commit(id, position, mark);
      }
      for (const [key, card] of Object.entries(state.hiddenCards)) {
        if (gone.has(Number(key)) || this.hiddenCards[key] === card) continue;
        this.hiddenCards = { ...this.hiddenCards };
        setOwn(this.hiddenCards, key, card);
        this.dirty.add("hiddenCards");
      }
      for (const [key, mark] of Object.entries(state.seen)) this.noteMark(key, mark);
    });
  }

  /** Marks titles seen from what's known of their files here (after a library update, a profile adopted): a
   * watched file marks its title as of when it was watched. A newer mark stays (a title started again since). */
  recordTitleMarks(): void {
    this.batch(() => {
      for (const e of this.entries) {
        const key = e.match && titleKey(e.match);
        const finished = this.watched[e.id];
        if (key !== undefined && finished !== undefined) this.noteMark(key, { watched: true, at: finished });
      }
    });
  }

  /** Marks titles seen from the log's plays watched to the end (each as of its play), whether or not the library
   * has the file now. */
  private recordTitleMarksFromLog(log: readonly WatchLogEntry[]): void {
    for (const item of log) {
      const t = item.watched ? logTitle(item) : undefined;
      const key = t && titleKey(t);
      if (key !== undefined) this.noteMark(key, { watched: true, at: item.at });
    }
  }

  /** A position put.io (or this device) reported, merged into the file's (newest wins). `play`: a play here. */
  private takePosition(fileID: number, incoming: Position, play = false): Position {
    const previous = this.positions[fileID];
    const next = mergePosition(previous, incoming);
    this.commit(fileID, next, markAfter(this.watched[fileID], previous, next, incoming), { play });
    return next;
  }

  /** Sets a file's position and watched mark, and marks its title (port of native setPosition): seen when it was
   * newly finished (as of then); unwatched on a rewatch (30 s or more) of a watched file, or on any play (`play`:
   * here or on another device), as of the position's time, replacing only a watched mark it wins over. `title`: what
   * the file is when the library doesn't have it. */
  private commit(fileID: number, next: Position, mark: number | undefined, options: { play?: boolean; title?: TitleRef } = {}) {
    const previous = this.positions[fileID];
    const previousMark = this.watched[fileID];
    const moved = !samePosition(previous, next);
    if (!moved && mark === previousMark) return;
    this.batch(() => {
      if (moved) {
        this.positions = { ...this.positions, [fileID]: next };
        this.dirty.add("positions");
      }
      if (mark !== previousMark) {
        const marks = { ...this.watched };
        if (mark === undefined) delete marks[fileID]; else marks[fileID] = mark;
        this.watched = marks;
        this.dirty.add("watched");
      }
      const key = this.titleKeyOf(fileID, options.title);
      if (key === undefined) return;
      if (mark !== undefined) {
        if (mark !== previousMark) this.noteMark(key, { watched: true, at: mark });
      } else if (next.seconds >= STARTED_SECONDS && (previousMark !== undefined || options.play)) {
        const current = this.markOf(key);
        if (current?.watched) this.noteMark(key, { watched: false, at: next.at });
      }
    });
  }

  private titleKeyOf(fileID: number, title?: TitleRef): string | undefined {
    const t = this.entryOf(fileID)?.match ?? title;
    return t && titleKey(t);
  }

  /** `mark` for the title when it wins over the one there (`markWins`). */
  private noteMark(key: string, mark: TitleMark) {
    if (!markWins(mark, this.markOf(key))) return;
    this.marks = { ...this.marks };
    setOwn(this.marks, key, { watched: mark.watched, at: mark.at });
    this.dirty.add("marks");
  }

  private setPosition(fileID: number, position: Position) {
    this.batch(() => {
      this.positions = { ...this.positions, [fileID]: position };
      this.dirty.add("positions");
    });
  }

  // Writes wait for the end of a batch (a library update notes many files at once), then go out together.
  private batching = 0;
  private dirty = new Set<"positions" | "watched" | "marks" | "log" | "gone" | "hiddenCards" | "durations" | "sourcePlayed">();

  private batch(run: () => void) {
    this.batching++;
    try {
      run();
    } finally {
      this.batching--;
      if (this.batching === 0) this.flush();
    }
  }

  private flush() {
    if (!this.dirty.size) return;
    const parts = [...this.dirty];
    this.dirty.clear();
    for (const part of parts) {
      switch (part) {
        case "positions": writeJSON(keys.positions, this.positions); break;
        case "watched": writeJSON(keys.watched, this.watched); break;
        case "marks": writeJSON(keys.titleMarks, this.marks); break;
        case "log": writeJSON(keys.watchLog, this.log); break;
        case "gone": writeJSON(keys.goneFiles, this.goneRecord); break;
        case "hiddenCards": writeJSON(keys.hiddenCards, this.hiddenCards); break;
        case "durations": writeJSON(keys.durations, this.durations); break;
        case "sourcePlayed":
          this.snapshot = { ...this.snapshot, sourcePlayed: this.sourcePlayed.size ? [...this.sourcePlayed] : undefined };
          writeJSON(keys.library, this.snapshot);
          break;
      }
    }
    this.emit();
  }

  /** Saved positions, or (once) the ones an older build kept in the library cache. */
  private loadPositions(): Record<number, Position> {
    const saved = readJSON<Record<number, Position> | null>(keys.positions, null);
    if (saved) return saved;
    const old = Object.entries(this.snapshot.progress ?? {});
    return Object.fromEntries(old.map(([id, seconds]) => [id, { seconds, at: this.snapshot.updatedAt, source: "device", pending: false } satisfies Position]));
  }

  /** Keep one version: the new copy `to` takes a later position and the watched mark of the old copy `from` (pending,
   * so put.io gets it, the main profile's); a new copy watched at or after them keeps its own. */
  carryWatchState(from: number, to: number, now = Date.now()) {
    const mark = this.watched[from];
    const mine = lastWatched(this.positions[to]);
    const carried = carriedPosition(this.positions[from], this.positions[to], now);
    const takesMark = mark !== undefined && this.watched[to] === undefined && !(mine !== undefined && mine >= mark);
    if (!carried && !takesMark) return;
    const next = carried ? { ...carried, pending: this.follows && to >= 0 } : this.positions[to];
    if (next) this.commit(to, next, takesMark ? mark : this.watched[to]);
    else this.batch(() => {
      this.watched = { ...this.watched, [to]: mark };
      this.dirty.add("watched");
      const key = this.titleKeyOf(to);
      if (key !== undefined) this.noteMark(key, { watched: true, at: mark });
    });
  }

  /** Files deleted here: off the library at once, and their clocks (`longGone`) start now. */
  forget(ids: number[], now = Date.now()) {
    const gone = new Set(ids);
    if (!this.entries.some((e) => gone.has(e.id))) return;
    this.snapshot = { ...this.snapshot, entries: this.entries.filter((e) => !gone.has(e.id)) };
    writeJSON(keys.library, this.snapshot);
    this.batch(() => {
      const missing = { ...this.goneRecord.missingSince };
      for (const id of gone) if (missing[id] === undefined) missing[id] = now;
      this.goneRecord = { ...this.goneRecord, missingSince: missing };
      this.dirty.add("gone");
    });
    this.emit();
  }

  /** The person's state as their profile file carries it: the watched mark is the position's `finishedAt`. */
  exportWatchState(): PersonWatch {
    const positions: Record<string, WatchProgressRecord> = {};
    for (const key of new Set([...Object.keys(this.positions), ...Object.keys(this.watched)])) {
      const id = Number(key);
      const finishedAt = this.watched[id];
      const p = this.positions[id] ?? { seconds: 0, at: finishedAt, source: "device", watchedAt: finishedAt, pending: false };
      const record: WatchProgressRecord = { seconds: p.seconds, at: p.at, source: p.source, pending: p.pending };
      if (p.watchedAt !== undefined) record.watchedAt = p.watchedAt;
      if (finishedAt !== undefined) record.finishedAt = finishedAt;
      positions[String(id)] = record;
    }
    return { positions, hiddenCards: { ...this.hiddenCards }, log: this.log.map((e) => ({ ...e })), seen: { ...this.marks } };
  }

  /** Replaces the person's positions, marks, title marks, log and cards; `followsShared` false: put.io's positions
   * are neither read nor sent. A file from before marks: its watched files mark their titles. */
  adoptWatchState(state: PersonWatch, followsShared: boolean): void {
    const positions: Record<number, Position> = {};
    const watched: Record<number, number> = {};
    for (const [key, record] of Object.entries(state.positions)) {
      const id = Number(key);
      if (!Number.isFinite(id)) continue;
      positions[id] = fromRecord(record);
      if (record.finishedAt !== undefined) watched[id] = record.finishedAt;
    }
    this.positions = positions;
    this.watched = watched;
    this.hiddenCards = { ...state.hiddenCards };
    this.log = state.log.map((e) => ({ ...e }));
    this.marks = { ...state.seen };
    this.follows = followsShared;
    this.held = false;
    writeString(keys.followsShared, followsShared ? null : "false");
    this.batch(() => {
      for (const part of ["positions", "watched", "marks", "log", "hiddenCards"] as const) this.dirty.add(part);
      this.recordTitleMarks();
    });
  }

  /** Signing out. `keepSources` (put.io's sign-out, native's `resetToMainOrDefaults(withoutPutio:)`): the media
   * servers' entries and reads stay, with the positions, watched marks, removed cards, log plays and Fix Match choices
   * of their files (ids < 0); everything of put.io's goes. Without it, everything goes. */
  clear(options: { keepSources?: boolean } = {}) {
    const keep = options.keepSources === true;
    const ownID = (key: string | number) => keep && Number(key) < 0;
    const kept = <T>(record: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(record).filter(([id]) => ownID(id)));
    this.snapshot = keep
      ? { entries: this.snapshot.entries.filter((e) => !isPutioEntry(e)), updatedAt: 0, sources: this.snapshot.sources, sourcePlayed: this.snapshot.sourcePlayed }
      : { entries: [], updatedAt: 0 };
    if (!keep) this.sourcePlayed = new Set();
    this.positions = kept(this.positions);
    this.watched = kept(this.watched);
    this.marks = {};
    this.log = this.log.filter((e) => ownID(e.fileID));
    this.goneRecord = { missingSince: {}, gone: [] };
    this.hiddenCards = kept(this.hiddenCards);
    this.goneCheckedAt.clear();
    this.confirming = undefined;
    this.generation++;
    // The next account starts as its main profile until profiles say otherwise.
    this.follows = true;
    this.held = false;
    writeString(keys.followsShared, null);
    // Fix Match choices name this account's files and folders (a media server's files are no account's).
    this.overrides = { ...noOverrides(), files: kept(this.overrides.files) };
    writeJSON(keys.library, this.snapshot);
    writeJSON(keys.matchOverrides, this.overrides);
    this.batch(() => {
      for (const part of ["positions", "watched", "marks", "log", "gone", "hiddenCards"] as const) this.dirty.add(part);
      // The kept files' watched titles are seen again.
      if (keep) this.recordTitleMarks();
    });
  }

  // MARK: Media servers

  /** One media server's read put in place (native's refresh, per source). A complete read replaces that source's
   * entries; an incomplete one keeps those it didn't see. put.io's and other sources' entries are untouched. Every
   * entry's native id is learned (one write), then the server's watch state is merged (`noteSourceProgress`). */
  async applySource(key: SourceKey, read: SourceLibrary, deps: SourceMatchDeps, readAt = Date.now()): Promise<void> {
    const generation = this.generation;
    const removals = this.sourceRemovals.get(key) ?? 0;
    const firstRead = this.snapshot.sources?.[key] === undefined;
    sourceKeys.rememberAll(read.items.flatMap(({ entry }) => (entry.source ? [[entry.id, entry.source.fileKey] as const] : [])));
    const matched: LibraryEntry[] = new Array(read.items.length);
    let next = 0;
    const worker = async () => {
      while (next < read.items.length) {
        const i = next++;
        const item = read.items[i]!;
        matched[i] = { ...item.entry, match: await this.sourceMatch(item, deps) };
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
    // Signed out, or this source removed, meanwhile.
    if (generation !== this.generation || removals !== (this.sourceRemovals.get(key) ?? 0)) return;
    const seen = new Set(matched.map((e) => e.id));
    const others = this.snapshot.entries.filter((e) => sourceKeyOf(e) !== key);
    const unseen = read.complete ? [] : this.snapshot.entries.filter((e) => sourceKeyOf(e) === key && !seen.has(e.id));
    const mine = [...matched, ...unseen];
    this.snapshot = { ...this.snapshot, entries: [...others, ...mine], sources: { ...this.snapshot.sources, [key]: { readAt, count: mine.length, complete: read.complete } } };
    writeJSON(keys.matches, this.matches);
    // As native: an item the read says nothing about is neither started nor played there.
    const progress = new Map<number, SourceProgress>();
    for (const item of read.items) progress.set(item.entry.id, item.progress ?? { seconds: item.entry.startFrom, played: false });
    this.batch(() => {
      this.noteSourceProgress(progress, readAt, firstRead);
      // The library is written once, with its played-on-the-server files, and shown.
      this.dirty.add("sourcePlayed");
    });
  }

  /** A source's match for an item: a Fix Match choice, else TMDB's details for an id the server knows (native: never
   * matched by name then; a failed lookup is tried again on the next read), else by name, as put.io's files. */
  private async sourceMatch(item: SourceItem, deps: SourceMatchDeps): Promise<LibraryMatch | undefined> {
    const e = item.entry;
    const chosen = overrideFor(this.overrides, { id: e.id, name: e.name }, []);
    if (chosen) return applyOverride(chosen, e.name, e.folderName, e.grandparentName);
    const k = item.known;
    if (!k) return this.match(e.name, e.folderName, e.grandparentName, deps.search, deps.seasonCount);
    const key = `id|${k.kind}|${k.tmdbID}`;
    let cached: CachedMatch | undefined = this.matches[key];
    if (!cached) {
      // A show's episodes share one lookup.
      let lookup = this.lookups.get(key);
      if (!lookup) {
        lookup = deps.details(k.kind, k.tmdbID).then((d) => {
          if (!d) return undefined;
          const found: CachedMatch = { tmdbID: k.tmdbID, kind: k.kind, title: d.title, year: d.year, posterPath: d.posterPath, backdropPath: d.backdropPath, confidence: 1 };
          this.matches[key] = found;
          return found;
        }, () => undefined);
        const asked = lookup;
        this.lookups.set(key, asked);
        void asked.then((found) => { if (!found && this.lookups.get(key) === asked) this.lookups.delete(key); });
      }
      cached = (await lookup) ?? undefined;
    }
    return cached ? { ...cached, season: k.season, episode: k.episode } : undefined;
  }

  /** Removes a media server (signed out, removed or hidden; native's `removeSource`): its entries and its read go,
   * and with them the positions, watched marks, lengths, removed cards and Fix Match choices of its files. Every other
   * source's stay; title marks and the watch log stay. */
  removeSource(key: SourceKey): void {
    if (key === "putio") return;
    // A read of it still running must not write its entries back.
    this.sourceRemovals.set(key, (this.sourceRemovals.get(key) ?? 0) + 1);
    const ids = new Set(this.snapshot.entries.filter((e) => sourceKeyOf(e) === key).map((e) => e.id));
    if (!ids.size && this.snapshot.sources?.[key] === undefined) return;
    const { [key]: _gone, ...sources } = this.snapshot.sources ?? {};
    const without = <T>(record: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(record).filter(([id]) => !ids.has(Number(id))));
    for (const id of ids) this.sourcePlayed.delete(id);
    this.snapshot = { ...this.snapshot, entries: this.snapshot.entries.filter((e) => sourceKeyOf(e) !== key), sources, sourcePlayed: this.sourcePlayed.size ? [...this.sourcePlayed] : undefined };
    writeJSON(keys.library, this.snapshot);
    if (ids.size) {
      if (Object.keys(this.overrides.files).some((id) => ids.has(Number(id)))) {
        this.overrides = { ...this.overrides, files: without(this.overrides.files) };
        writeJSON(keys.matchOverrides, this.overrides);
      }
      this.batch(() => {
        this.positions = without(this.positions);
        this.watched = without(this.watched);
        this.hiddenCards = without(this.hiddenCards);
        this.durations = without(this.durations);
        for (const part of ["positions", "watched", "hiddenCards", "durations"] as const) this.dirty.add(part);
      });
    }
    this.emit();
  }

  /** A media server's last read, if it was read. */
  sourceStatus(key: SourceKey): SourceStatus | undefined { return this.snapshot.sources?.[key]; }

  /** Watch state a media server keeps itself (every client of it shares it), read at `readAt` (port of native's).
   * Against what's known here, the newer wins:
   * - a started position is as of the server's last play when it says, else of the read (undated on a source's first
   *   read); it counts like put.io's (a rewatch elsewhere un-marks a watched video, a peek doesn't);
   * - played with no position: watched elsewhere, as of the read. A video started here becomes watched; one never seen
   *   here just shows watched (`playedOnlyOnServer`), without an Up Next card;
   * - neither, after a position here: reset elsewhere, but only when the server played it after that position.
   * The server keeps one watch state for the account: the main profile's (another profile takes nothing). */
  noteSourceProgress(values: Map<number, SourceProgress>, readAt: number, firstRead: boolean): void {
    if (!this.followsSharedWatchState) return;
    this.batch(() => {
      for (const [id, progress] of values) {
        // Watched only by the server's say-so until now, and no longer: the title's mark goes too.
        if (this.playedOnlyOnServer(id) && (!progress.played || progress.seconds > 0)) {
          const key = this.titleKeyOf(id);
          if (key !== undefined) this.noteMark(key, { watched: false, at: progress.lastPlayedAt ?? readAt });
        }
        const onlyPlayed = progress.played && progress.seconds === 0;
        if (onlyPlayed !== this.sourcePlayed.has(id)) {
          if (onlyPlayed) this.sourcePlayed.add(id); else this.sourcePlayed.delete(id);
          this.dirty.add("sourcePlayed");
        }
        const current = this.positions[id];
        if (progress.seconds > 0) {
          const watchedAt = progress.lastPlayedAt ?? (firstRead ? undefined : readAt);
          this.takePosition(id, putioRead(Math.floor(progress.seconds), progress.lastPlayedAt ?? readAt, watchedAt));
        } else if (progress.played) {
          // A position saved here after the read began is newer.
          if (!current || this.watched[id] !== undefined || current.at >= readAt) continue;
          this.commit(id, { seconds: 0, at: readAt, source: "putio", watchedAt: latest(current.watchedAt, progress.lastPlayedAt), pending: false }, readAt);
        } else {
          const played = progress.lastPlayedAt;
          if (!current || this.watched[id] !== undefined || current.seconds <= 0 || played === undefined || current.at >= played) continue;
          this.commit(id, { seconds: 0, at: played, source: "putio", watchedAt: current.watchedAt, pending: false }, undefined);
        }
      }
    });
  }

  // MARK: Files gone

  /** Ids of put.io files the person holds something of: a position, a watched mark, a removed card. (A media server's
   * entries are never missing: its read decides.) */
  private heldIDs(): Set<number> {
    return new Set([...Object.keys(this.positions), ...Object.keys(this.watched), ...Object.keys(this.hiddenCards)].map(Number).filter((id) => id >= 0));
  }

  /** After an update: put.io's files it said it no longer has that the person holds something of start being
   * missing (once); a file in the library again isn't missing (nor gone). The walk itself says nothing either way: it
   * reads only the library's folders and can stop at its cap. */
  private noteMissing(now: number) {
    const present = new Set(this.entries.map((e) => e.id));
    const held = this.heldIDs();
    const gone = this.goneRecord.gone.filter((id) => !present.has(id));
    const missing: Record<string, number> = {};
    for (const [id, since] of Object.entries(this.goneRecord.missingSince)) if (!present.has(Number(id))) missing[id] = since;
    for (const id of gone) if (held.has(id) && missing[id] === undefined) missing[id] = now;
    // Remembered while something of the file is held, else a while past when it would have gone.
    const kept = Object.fromEntries(Object.entries(missing).filter(([id, since]) => held.has(Number(id)) || now - since < REMEMBER_MISSING_MS));
    const next: GoneRecord = { missingSince: kept, gone };
    if (JSON.stringify(next) === JSON.stringify(this.goneRecord)) return;
    this.batch(() => {
      this.goneRecord = next;
      this.dirty.add("gone");
    });
  }

  /** Up to 12 put.io files the person holds a position or card of, not in the library, not asked today (this page
   * load): 404 → gone (clock starts); there → clock stops; other errors or 4 s → nothing. True when anything changed. */
  confirmGone(putio: Pick<PutioClient, "file">, now = Date.now()): Promise<boolean> {
    this.confirming ??= this.askGone(putio, now).finally(() => { this.confirming = undefined; });
    return this.confirming;
  }

  private async askGone(putio: Pick<PutioClient, "file">, now: number): Promise<boolean> {
    const present = new Set(this.entries.map((e) => e.id));
    const since = (id: number) => this.goneRecord.missingSince[id];
    const due = [...this.heldIDs()].filter((id) => {
      if (!(id >= 0) || present.has(id)) return false;
      const checked = this.goneCheckedAt.get(id);
      return checked === undefined || Math.abs(now - checked) >= GONE_CHECK_EVERY_MS;
    });
    // Those with no clock yet first, then those closest to being dropped.
    const asked = due.sort((a, b) => {
      const x = since(a), y = since(b);
      if (x === undefined || y === undefined) return x === y ? a - b : x === undefined ? -1 : 1;
      return x !== y ? x - y : a - b;
    }).slice(0, GONE_CHECKS_PER_UPDATE);
    if (!asked.length) return false;
    const generation = this.generation;
    const answers = await Promise.all(asked.map(async (id): Promise<[number, "gone" | "there" | "unknown"]> => {
      try {
        await withTimeout(GONE_CHECK_TIMEOUT_MS, putio.file(id));
        return [id, "there"];
      } catch (error) {
        return [id, error instanceof PutioError && error.status === 404 ? "gone" : "unknown"];
      }
    }));
    // Signed out meanwhile: these answers aren't about this account's files.
    if (generation !== this.generation) return false;
    const missing = { ...this.goneRecord.missingSince };
    const gone = new Set(this.goneRecord.gone);
    for (const [id, answer] of answers) {
      if (answer === "unknown") continue;
      if (answer === "gone") {
        gone.add(id);
        if (missing[id] === undefined) missing[id] = now;
      } else {
        gone.delete(id);
        delete missing[id];
      }
      this.goneCheckedAt.set(id, now);
    }
    const next: GoneRecord = { missingSince: missing, gone: [...gone].sort((a, b) => a - b) };
    if (JSON.stringify(next) === JSON.stringify(this.goneRecord)) return false;
    this.batch(() => {
      this.goneRecord = next;
      this.dirty.add("gone");
    });
    return true;
  }

  /** Files missing from the library for 30 days or longer (and not back since). */
  longGone(now = Date.now()): Set<number> {
    const present = new Set(this.entries.map((e) => e.id));
    return new Set(Object.entries(this.goneRecord.missingSince)
      .filter(([id, since]) => now - since >= FORGET_GONE_AFTER_MS && !present.has(Number(id)))
      .map(([id]) => Number(id)));
  }

  /** Drops positions, watched marks and removed cards of files long gone (`longGone`), never a position put.io
   * wasn't sent yet; and unwatched title marks past 90 days. Watched title marks stay. */
  pruneLongGone(now = Date.now()): void {
    const gone = this.longGone(now);
    this.batch(() => {
      if (gone.size) {
        const dropped = (id: number) => gone.has(id) && !this.positions[id]?.pending;
        const positions = Object.fromEntries(Object.entries(this.positions).filter(([id]) => !dropped(Number(id))));
        if (Object.keys(positions).length !== Object.keys(this.positions).length) { this.positions = positions; this.dirty.add("positions"); }
        const watched = Object.fromEntries(Object.entries(this.watched).filter(([id]) => !dropped(Number(id))));
        if (Object.keys(watched).length !== Object.keys(this.watched).length) { this.watched = watched; this.dirty.add("watched"); }
        const cards = Object.fromEntries(Object.entries(this.hiddenCards).filter(([id]) => !gone.has(Number(id))));
        if (Object.keys(cards).length !== Object.keys(this.hiddenCards).length) { this.hiddenCards = cards; this.dirty.add("hiddenCards"); }
      }
      const marks = pruneMarks(this.marks, now);
      if (Object.keys(marks).length !== Object.keys(this.marks).length) { this.marks = marks; this.dirty.add("marks"); }
    });
  }

  // MARK: Refreshing

  /** `afterChanges`: put.io just changed (the folder merge), so an update already running doesn't count.
   * `seasonCount` lets a show without the file's season be ruled out (pickShow). */
  /** Resolves true when put.io was read (false: the library from last time is kept). */
  refresh(putio: PutioClient, search: Searcher, scope: LibraryScope = standardScope, options: { afterChanges?: boolean; seasonCount?: SeasonCounter } = {}): Promise<boolean> {
    if (options.afterChanges && this.refreshing) return this.refreshing.then(() => this.refresh(putio, search, scope, { seasonCount: options.seasonCount }));
    this.refreshing ??= this.run(putio, search, scope, options.seasonCount).finally(() => {
      this.refreshing = undefined;
      this.isRefreshing = false;
      this.progressText = "";
      this.emit();
    });
    return this.refreshing;
  }

  private async run(putio: PutioClient, search: Searcher, scope: LibraryScope, seasonCount?: SeasonCounter): Promise<boolean> {
    this.isRefreshing = true;
    const startedAt = Date.now();
    const refreshedBefore = this.snapshot.updatedAt > 0;
    this.lookups.clear();
    this.searches.clear();
    this.progressText = "Reading your put.io…";
    this.emit();
    let videos: Awaited<ReturnType<LibraryIndex["walk"]>>;
    const folders: Record<string, number> = {};
    const folderNames: Record<string, string> = {};
    try {
      videos = await this.walk(putio, scope, folders, folderNames);
    } catch {
      return false; // put.io couldn't be read: keep the library from last time.
    }
    this.progressText = `Matching ${videos.length} videos…`;
    this.emit();
    const entries: LibraryEntry[] = new Array(videos.length);
    let next = 0;
    const worker = async () => {
      while (next < videos.length) {
        const index = next++;
        const { file, folder, grandparent } = videos[index];
        // Fix Match choices come first: those files are never looked up.
        const chosen = overrideFor(this.overrides, file, folderChain(file.parent_id, folders));
        entries[index] = {
          id: file.id, name: file.name, size: file.size, createdAt: file.created_at, updatedAt: file.updated_at,
          startFrom: file.start_from ?? 0, duration: videoLength(file), parentID: file.parent_id, folderName: folder, grandparentName: grandparent,
          match: chosen ? applyOverride(chosen, file.name, folder, grandparent) : await this.match(file.name, folder, grandparent, search, seasonCount),
        };
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
    this.notePositionsFromList(entries, startedAt, refreshedBefore);
    // A Fix Match made while this update ran wins too.
    // Only put.io's entries are replaced: the media servers' stay as their own reads left them.
    this.snapshot = {
      entries: [...this.withOverrides(entries, folders), ...this.snapshot.entries.filter((e) => !isPutioEntry(e))],
      updatedAt: Date.now(), scope: scopeSignature(scope), folders, folderNames,
      sources: this.snapshot.sources, sourcePlayed: this.snapshot.sourcePlayed,
    };
    writeJSON(keys.library, this.snapshot);
    writeJSON(keys.matches, this.matches);
    this.noteMissing(startedAt);
    return true;
  }

  /** The list's start_from isn't in put.io's API definition, so only a position it does give counts; a missing or 0
   * value never removes one. Positions are never dropped by a refresh (only files known gone: `pruneLongGone`).
   * put.io's positions are the main profile's: another profile takes none. */
  private notePositionsFromList(entries: LibraryEntry[], startedAt: number, refreshedBefore: boolean) {
    if (!this.followsSharedWatchState) return;
    this.batch(() => {
      for (const e of entries) {
        if (e.startFrom <= 0) continue;
        const incoming = putioRead(e.startFrom, startedAt, refreshedBefore ? startedAt : undefined);
        const previous = this.positions[e.id];
        const next = mergePosition(previous, incoming);
        this.commit(e.id, next, markAfter(this.watched[e.id], previous, next, incoming), { title: e.match });
      }
    });
  }

  /** Breadth-first through what `scope` covers: the top of put.io (its loose videos and in-scope folders), everything
   * below those, and the folders picked in Settings. */
  async walk(putio: Pick<PutioClient, "list">, scope: LibraryScope = standardScope, folders: Record<string, number> = {}, names: Record<string, string> = {}) {
    const found: { file: PutioFile; folder?: string; grandparent?: string }[] = [];
    let queue: { id: number; name?: string; parentName?: string }[] = [
      { id: 0 },
      ...scope.pickedFolders.map((f) => ({ id: f.id, name: f.path.split("/").at(-1) ?? f.path, parentName: f.path.split("/").at(-2) })),
    ];
    const queued = new Set(queue.map((f) => f.id));
    const seen = new Set<number>();
    let read = 0;
    while (queue.length && read < MAX_FOLDERS) {
      const batch = queue.splice(0, 6);
      read += batch.length;
      // The top folder must be readable (else the sign-in is bad); a folder deeper down (or a picked one that's gone)
      // may fail alone.
      const lists = await Promise.all(batch.map((f) => (f.id === 0 ? putio.list(0) : putio.list(f.id).catch(() => ({ files: [] as PutioFile[] })))));
      lists.forEach((list, i) => {
        const atTop = batch[i].id === 0;
        for (const file of list.files) {
          if (isFolder(file)) {
            const reads = atTop ? includesTopLevelFolder(scope, file) : !isSkippedFolder(file.name);
            if (reads && !queued.has(file.id)) {
              queued.add(file.id);
              folders[file.id] = batch[i].id;
              names[file.id] = file.name;
              queue.push({ id: file.id, name: file.name, parentName: batch[i].name });
            }
          } else if (isVideo(file) && !/\bsample\b/i.test(file.name) && !seen.has(file.id)) {
            seen.add(file.id);
            found.push({ file, folder: batch[i].name, grandparent: batch[i].parentName });
          }
        }
      });
      this.progressText = `Reading your put.io… ${found.length} videos`;
      this.emit();
      if (queue.length > MAX_FOLDERS) queue = queue.slice(0, MAX_FOLDERS);
    }
    return found;
  }

  private async match(fileName: string, folder: string | undefined, grandparent: string | undefined, search: Searcher, seasonCount?: SeasonCounter): Promise<LibraryMatch | undefined> {
    const parsed = describeVideo(fileName, folder, grandparent);
    if (!parsed.title) return undefined;
    const kind: MediaKind = parsed.season !== undefined ? "tv" : "movie";
    const key = matchKey(parsed);
    let cached = this.matches[key];
    if (cached === undefined) {
      // Episodes of one show are matched side by side: they share one lookup.
      let lookup = this.lookups.get(key);
      if (!lookup) {
        lookup = this.lookUp(kind, parsed, search, seasonCount).then((found) => {
          this.matches[key] = found;
          return found;
        }, () => undefined); // Try again next refresh.
        this.lookups.set(key, lookup);
      }
      const looked = await lookup;
      if (looked === undefined) return undefined;
      cached = looked;
    }
    return cached ? { ...cached, season: parsed.season, episode: parsed.episode } : undefined;
  }

  /** Movies are searched with their year; shows without it, then picked with it (pickShow). */
  private async lookUp(kind: MediaKind, parsed: { title: string; year?: number; season?: number }, search: Searcher, seasonCount?: SeasonCounter): Promise<CachedMatch> {
    const year = kind === "movie" ? parsed.year : undefined;
    const searchKey = `${kind}|${normalizeTitle(parsed.title)}|${year ?? ""}`;
    let results = this.searches.get(searchKey);
    if (!results) {
      results = search(kind, parsed.title, year);
      this.searches.set(searchKey, results);
      results.catch(() => this.searches.delete(searchKey));
    }
    const items = await results;
    const best = kind === "tv"
      ? await pickShow(items, parsed.title, parsed.year, parsed.season ?? 1, (id) => this.seasonCount(id, seasonCount))
      : pickMatch(items, parsed.title, year);
    if (!best) return null;
    const { tmdbID, title, year: itemYear, posterPath, backdropPath } = best.item;
    return { tmdbID, kind, title, year: itemYear, posterPath, backdropPath, confidence: best.confidence };
  }

  private seasonCount(tmdbID: number, lookUp?: SeasonCounter): Promise<number | undefined> {
    if (!lookUp) return Promise.resolve(undefined);
    let count = this.seasonCounts.get(tmdbID);
    if (!count) {
      count = lookUp(tmdbID).catch(() => {
        this.seasonCounts.delete(tmdbID);
        return undefined;
      });
      this.seasonCounts.set(tmdbID, count);
    }
    return count;
  }

  // MARK: Fix Match

  private chainOf(parentID: number | undefined): number[] {
    return folderChain(parentID, this.snapshot.folders ?? {});
  }

  /** The Fix Match choice behind a file's match, if any. */
  overrideOf(file: { id: number; name: string; parentID?: number }): MatchOverride | undefined {
    return overrideFor(this.overrides, file, this.chainOf(file.parentID));
  }

  /** Whether Match Automatically has anything to undo for these files (or this folder). */
  hasOverride(files: { id: number; name: string; parentID?: number }[], folderID?: number): boolean {
    return (folderID !== undefined && Boolean(this.overrides.folders[folderID])) || files.some((f) => this.overrideOf(f));
  }

  private withOverrides(entries: LibraryEntry[], folders = this.snapshot.folders ?? {}): LibraryEntry[] {
    return entries.map((e) => {
      const chosen = overrideFor(this.overrides, e, folderChain(e.parentID, folders));
      return chosen ? { ...e, match: applyOverride(chosen, e.name, e.folderName, e.grandparentName) } : e;
    });
  }

  private saveEntries(entries: LibraryEntry[]) {
    this.snapshot = { ...this.snapshot, entries };
    writeJSON(keys.library, this.snapshot);
    this.emit();
  }

  /** Saves the choice for `target` and shows it at once on every library file it covers. */
  fixMatch(target: FixMatchTarget, chosen: MatchOverride) {
    this.overrides = withOverride(this.overrides, target, chosen);
    writeJSON(keys.matchOverrides, this.overrides);
    this.saveEntries(this.withOverrides(this.entries));
  }

  /** A finished season pack the app sent for a show: every video in its folder is that show (each episode from its
   * name), whatever automatic matching would make of the pack's name. Kept like a Fix Match choice; a choice already
   * made for that folder is never replaced. True when it was recorded. */
  recordPack(folder: { id: number; name: string }, show: { tmdbID: number; title: string; posterPath?: string | null; backdropPath?: string | null }): boolean {
    if (this.overrides.folders[folder.id]) return false;
    this.fixMatch({ kind: "folder", id: folder.id, name: folder.name }, { tmdbID: show.tmdbID, mediaType: "tv", title: show.title, posterPath: show.posterPath, backdropPath: show.backdropPath });
    return true;
  }

  /** Match Automatically: forgets every choice covering these files (their own, any folder above them, their name)
   * and the folder's own, then matches every library file that lost its choice like a new one (its old automatic
   * verdict is what Fix Match was correcting). Returns how many files went back to automatic matching. */
  async matchAutomatically(files: { id: number; name: string; parentID?: number }[], folderID: number | undefined, search: Searcher, seasonCount?: SeasonCounter): Promise<number> {
    const before = this.entries.filter((e) => this.overrideOf(e));
    this.overrides = withoutOverrides(this.overrides, files.map((f) => ({ ...f, chain: this.chainOf(f.parentID) })), folderID);
    writeJSON(keys.matchOverrides, this.overrides);
    const released = new Set(before.filter((e) => !this.overrideOf(e)).map((e) => e.id));
    for (const e of this.entries) {
      if (released.has(e.id)) delete this.matches[matchKey(describeVideo(e.name, e.folderName, e.grandparentName))];
    }
    this.lookups.clear();
    this.searches.clear();
    const entries = await Promise.all(this.entries.map(async (e) => (released.has(e.id)
      ? { ...e, match: await this.match(e.name, e.folderName, e.grandparentName, search, seasonCount) }
      : e)));
    writeJSON(keys.matches, this.matches);
    // Changes made meanwhile (another Fix Match) still win.
    this.saveEntries(this.withOverrides(entries));
    return released.size;
  }
}

export const library = new LibraryIndex();

/** The saved `sourcePlayed` of files the saved library still has (native's `loadCached`). */
function keptSourcePlayed(snapshot: Snapshot): Set<number> {
  if (!snapshot.sourcePlayed?.length) return new Set();
  const shown = new Set(snapshot.entries.map((e) => e.id));
  return new Set(snapshot.sourcePlayed.filter((id) => shown.has(id)));
}

const latest = (a?: number, b?: number) => (a === undefined ? b : b === undefined ? a : Math.max(a, b));

const fromRecord = (r: WatchProgressRecord): Position => {
  const p: Position = { seconds: r.seconds, at: r.at, source: r.source, pending: r.pending };
  if (r.watchedAt !== undefined) p.watchedAt = r.watchedAt;
  return p;
};

/** The movie or episode a watch log play was, from what the log knows. */
const logTitle = (item: WatchLogEntry): TitleRef | undefined =>
  item.tmdbID !== undefined && item.kind !== undefined ? { tmdbID: item.tmdbID, kind: item.kind, season: item.season, episode: item.episode } : undefined;

/** `work`, or a rejection once `ms` passed. */
function withTimeout<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("timed out")), ms); });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

/** A video's length in whole seconds from put.io's listing; undefined when it hasn't measured it (or says 0). */
export function videoLength(file: PutioFile): number | undefined {
  const seconds = file.video_metadata?.duration;
  return seconds && Number.isFinite(seconds) && seconds >= 1 ? Math.round(seconds) : undefined;
}
