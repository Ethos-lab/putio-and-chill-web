/** What a person has watched, as Surprise Me and Blast from the Past see it: played here, marked seen, and their
 * IMDb ratings and check-ins, one per title. Port of native's WatchedTitle and IMDbWatchStats. */
import type { CatalogItem, MediaKind } from "../../api/tmdb";

export interface WatchedTitle {
  title: CatalogItem;
  /** 1–10, from IMDb. */
  rating?: number;
  /** ms */
  lastSeen?: number;
  /** Seen to the end (a check-in or a rating counts). */
  finished: boolean;
}

export const watchedID = (t: { kind: MediaKind; tmdbID: number }) => `${t.kind}-${t.tmdbID}`;

export function mergeWatched(a: WatchedTitle, b: WatchedTitle): WatchedTitle {
  const dates = [a.lastSeen, b.lastSeen].filter((d): d is number => d !== undefined);
  // Like native: keep the title that knows its genres; a backdrop breaks the tie.
  const genres = (t: WatchedTitle) => (t.title.genreIDs?.length ? 1 : 0);
  const art = (t: WatchedTitle) => (t.title.backdropPath ? 1 : 0);
  const useB = genres(b) !== genres(a) ? genres(b) > genres(a) : art(b) > art(a);
  const merged: WatchedTitle = { title: useB ? b.title : a.title, finished: a.finished || b.finished };
  const rating = a.rating ?? b.rating;
  if (rating !== undefined) merged.rating = rating;
  if (dates.length) merged.lastSeen = Math.max(...dates);
  return merged;
}

export function combineWatched(...lists: WatchedTitle[][]): WatchedTitle[] {
  const byID = new Map<string, WatchedTitle>();
  for (const list of lists) {
    for (const t of list) {
      const id = watchedID(t.title);
      const known = byID.get(id);
      byID.set(id, known ? mergeWatched(known, t) : t);
    }
  }
  return [...byID.values()];
}

export interface IMDbWatchStats { movies: number; shows: number; rated: number }

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function watchedText(s: IMDbWatchStats): string {
  const parts = [s.movies ? count(s.movies, "movie") : "", s.shows ? count(s.shows, "show") : ""].filter(Boolean);
  return parts.length ? parts.join(" · ") : "None yet";
}

export const ratedText = (s: IMDbWatchStats) => `${s.rated} of ${s.movies + s.shows}`;

function ago(at: number, now: number, locale?: string): string {
  const seconds = Math.max(0, (now - at) / 1000);
  if (seconds < 60) return "Just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)} h ago`;
  return new Date(at).toLocaleDateString(locale, { month: "short", day: "numeric" });
}

export function lastSyncedText(state: { loading: boolean; loadedAt?: number; failed: boolean }, now: number, locale?: string): string {
  if (state.loading) return "Syncing…";
  if (state.failed) return state.loadedAt === undefined ? "Couldn't reach IMDb" : `Couldn't reach IMDb (last: ${ago(state.loadedAt, now, locale)})`;
  return state.loadedAt === undefined ? "Not yet" : ago(state.loadedAt, now, locale);
}
