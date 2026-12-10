/** What was watched in this app, from the library (port of native's LibraryIndex+Played): matched files watched or
 * started (30 s or more), an episode standing for its show; and watched marks of titles with no file here. */
import type { CatalogItem, MediaKind } from "../../api/tmdb";
import type { LibraryIndex } from "../library";
import { putioDate } from "../makeRoom";
import { parseTitleKey } from "../profiles/titleMarks";
import { STARTED_SECONDS } from "../watched";
import { combineWatched, watchedID, type WatchedTitle } from "./watched";

export type PlayedLibrary = Pick<LibraryIndex, "entries" | "isWatched" | "resumeSeconds" | "lastSeen" | "titleMarks">;

export interface SeenMark { kind: MediaKind; tmdbID: number; lastSeen?: number }

export function playedTitles(lib: PlayedLibrary): WatchedTitle[] {
  const played = lib.entries.flatMap((entry): WatchedTitle[] => {
    const m = entry.match;
    if (!m) return [];
    const finished = lib.isWatched(entry.id);
    if (!finished && lib.resumeSeconds(entry) < STARTED_SECONDS) return [];
    // Leave out what's undefined, so merged titles compare equal.
    const title: CatalogItem = { tmdbID: m.tmdbID, kind: m.kind, title: m.title };
    if (m.year !== undefined) title.year = m.year;
    if (m.posterPath !== undefined) title.posterPath = m.posterPath;
    if (m.backdropPath !== undefined) title.backdropPath = m.backdropPath;
    const lastSeen = lib.lastSeen(entry.id) ?? putioDate(entry.createdAt);
    return [{ title, finished, ...(lastSeen !== undefined ? { lastSeen } : {}) }];
  });
  return combineWatched(played);
}

export function seenTitlesNotInLibrary(lib: PlayedLibrary): SeenMark[] {
  const held = new Set(lib.entries.flatMap((e) => (e.match ? [watchedID(e.match)] : [])));
  const out = new Map<string, SeenMark>();
  for (const [key, mark] of Object.entries(lib.titleMarks())) {
    if (!mark.watched) continue;
    const t = parseTitleKey(key);
    if (!t) continue;
    const id = watchedID(t);
    if (held.has(id)) continue;
    const known = out.get(id);
    const lastSeen = mark.at > 0 ? mark.at : undefined;
    const best = Math.max(known?.lastSeen ?? -Infinity, lastSeen ?? -Infinity);
    out.set(id, { kind: t.kind, tmdbID: t.tmdbID, ...(best > -Infinity ? { lastSeen: best } : {}) });
  }
  // Newest first, undated last.
  return [...out.values()].sort((x, y) => {
    if (x.lastSeen === y.lastSeen) return 0;
    if (x.lastSeen === undefined) return 1;
    if (y.lastSeen === undefined) return -1;
    return y.lastSeen - x.lastSeen;
  });
}
