/** What every search source returns, and what it is asked for (the iPhone app's Release, MediaQuery and
 * ReleaseRelevance). */
import type { ParsedRelease } from "../../lib/releaseName";
import type { TorrentFile } from "../../lib/releaseSafety";
import { sameShow, searchTitle } from "../../lib/showTitle";

/** A source's id: a recipe's id in search-sources.json. */
export type SourceID = string;

export interface Release {
  name: string;
  /** A magnet link (built from the info-hash where the source only gives a hash), or the source's own link. */
  link: string;
  /** Lowercase 40-character hex; the key that merges the same release found on several sources. */
  infoHash?: string;
  sizeBytes?: number;
  seeders?: number;
  /** Where it was found: the tags of the recipes that found it. */
  sources: string[];
  parsed: ParsedRelease;
  /** The files inside, when the source listed them with the result (a recipe's detail page). */
  files?: TorrentFile[];
  /** Where the file list can be read on request (a recipe's `fileList`, through the source proxy), for the few
   * releases worth checking. */
  fileListURL?: string;
  /** The recipe that found it (its id), for reading its file list the recipe's way. */
  sourceID?: string;
}

/** Merge key: the info-hash when known, else name and size. */
export const releaseKey = (r: Release) => r.infoHash ?? `${r.name.toLowerCase()}|${r.sizeBytes ?? -1}`;

/** What to look for. The IMDb id is optional: TMDB has shows without one ("Monster: The Ed Gein Story"), and those are
 * searched by title. Sources that only work by IMDb id skip such queries or fall back to their text search. */
export type ReleaseQuery =
  | { kind: "movie"; title: string; year?: number; imdbID?: string }
  | { kind: "episode"; title: string; imdbID?: string; season: number; episode: number }
  | { kind: "season"; title: string; imdbID?: string; season: number }
  | { kind: "text"; text: string };

export interface SourceProvider {
  id: SourceID;
  releases(query: ReleaseQuery, signal?: AbortSignal): Promise<Release[]>;
}

const two = (n: number) => String(n).padStart(2, "0");

/** The words a free-text source is searched with ("Severance S02E04", "Dune Part Two 2024"): the title without
 * punctuation, then the year or SxxEyy. */
export function searchText(query: ReleaseQuery): string {
  switch (query.kind) {
    case "movie": return [searchTitle(query.title), query.year].filter(Boolean).join(" ");
    case "episode": return `${searchTitle(query.title)} S${two(query.season)}E${two(query.episode)}`;
    case "season": return `${searchTitle(query.title)} S${two(query.season)}`;
    case "text": return query.text;
  }
}

/** The query's IMDb id, when it has a real one ("" counts as none). */
export function queryIMDbID(query: ReleaseQuery): string | undefined {
  return query.kind !== "text" && query.imdbID ? query.imdbID : undefined;
}

const normTitle = (s: string) => s.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]/g, "");

/** Keeps the free-text hits that are what was asked for: that episode (or a multi-episode file holding it), that
 * season's pack, or that movie within a year. Episodes and packs must name the show (a search for "Monster The Ed
 * Gein Story S01E01" also finds "Monster S01E01"). Movies also need the same title, so a search for "Dune 2021"
 * can't pick a documentary about it (the iPhone app checks the year only). */
export function matchesQuery(p: ParsedRelease, query: ReleaseQuery): boolean {
  switch (query.kind) {
    case "episode": {
      if (p.season !== query.season || p.episode === undefined || !sameShow(p.title, query.title)) return false;
      return p.episode === query.episode || (p.episodeEnd !== undefined && query.episode >= p.episode && query.episode <= p.episodeEnd);
    }
    case "season":
      return p.season === query.season && p.episode === undefined && sameShow(p.title, query.title);
    case "movie":
      if (p.season !== undefined) return false;
      if (p.title && normTitle(p.title) !== normTitle(query.title)) return false;
      return query.year === undefined || p.year === undefined || Math.abs(p.year - query.year) <= 1;
    case "text":
      return true;
  }
}

export class SourceError extends Error {
  /** The answer was cut at 5 MB and nothing in it could be read. */
  readonly truncated: boolean;
  /** The message is a whole sentence (the app's proxy's own words), shown after the source's name as it is; else
   * it's what follows the name ("didn't answer"). */
  readonly sentence: boolean;

  constructor(readonly source: SourceID, message: string, options: { truncated?: boolean; sentence?: boolean } = {}) {
    super(message);
    this.truncated = options.truncated ?? false;
    this.sentence = options.sentence ?? false;
  }
}

/** AbortSignal.any, for browsers that don't have it yet. */
export function anySignal(signals: AbortSignal[]): AbortSignal {
  const controller = new AbortController();
  for (const s of signals) {
    if (s.aborted) { controller.abort(s.reason); break; }
    s.addEventListener("abort", () => controller.abort(s.reason), { once: true });
  }
  return controller.signal;
}
