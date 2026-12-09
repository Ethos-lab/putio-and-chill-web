/** What Get & Watch searches sources for, and what it says when it can't or finds nothing (the iPhone app's
 * TitleModel.query and VersionsModel.emptyHint). An IMDb id is optional: shows TMDB has none for are searched by
 * title. */
import { NO_SOURCES_MESSAGE, type SourceFailure } from "../api/sources";
import { queryIMDbID, searchText, type ReleaseQuery } from "../api/sources/types";
import type { CatalogItem } from "../api/tmdb";
import type { SourcesStatus } from "./sourcesFile";

export interface GetTarget {
  item: CatalogItem;
  imdbID?: string;
  season?: number;
  episode?: number;
  /** Free text from Search ("Search releases for …"): every release that matches, not one title. */
  text?: string;
}

/** The query for a target; undefined only without a title (still loading) or for a show with no season picked. */
export function releaseQuery(t: GetTarget): ReleaseQuery | undefined {
  if (t.text) return { kind: "text", text: t.text };
  const title = t.item.title.trim();
  if (!title) return undefined;
  const imdbID = t.imdbID || undefined;
  if (t.item.kind === "movie") return { kind: "movie", title, year: t.item.year, imdbID };
  if (t.season === undefined) return undefined;
  return t.episode !== undefined ? { kind: "episode", title, imdbID, season: t.season, episode: t.episode } : { kind: "season", title, imdbID, season: t.season };
}

/** Why `releaseQuery` gave nothing, in words for the user. */
export function noQueryMessage(t: GetTarget): string {
  if (!t.text && !t.item.title.trim()) return "Still loading this title. Try again in a moment.";
  return "Pick a season or an episode to search for.";
}

/** Why there's no source to ask, by the state of search-sources.json: none in put.io (the only time to say "add
 * it"), not read yet, couldn't be read, read with no usable source, or every source turned off. */
export function noProvidersMessage(status: SourcesStatus): string {
  switch (status.state) {
    case "none": return NO_SOURCES_MESSAGE;
    case "unknown": return "Still reading search-sources.json…";
    case "error": return "search-sources.json couldn't be read. See Settings → Search Sources.";
    case "loaded":
      return status.file.sources.length
        ? "Every source is turned off. Turn one on in Settings → Search Sources."
        : "search-sources.json has no source that can be used. See Settings → Search Sources.";
  }
}

/** "No versions found." ("No versions of this episode." for an episode, whose season Versions searched too) with why it may be: searched by name (no IMDb id), and which sources didn't answer. */
export function noVersionsMessage(query: ReleaseQuery | undefined, failures: SourceFailure[] = []): string {
  const parts = [query?.kind === "episode" ? "No versions of this episode." : "No versions found."];
  if (query && query.kind !== "text" && !queryIMDbID(query)) {
    parts.push(`This title has no IMDb id yet, so sources were searched by name (“${searchText(query)}”).`);
  }
  if (failures.length) parts.push(failures.map((f) => f.message).join(" "));
  parts.push("Try again later, or turn on more sources in Settings.");
  return parts.join(" ");
}
