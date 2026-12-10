/** "★ 8 on IMDb" on title pages, without loading the watch history: the store writes the person's IMDb ratings
 * here after each read, with the IMDb user they're for. */
import { useSyncExternalStore } from "react";
import { imdbRefKey, parseIMDbRef } from "../api/lists/imdb";
import type { MediaKind } from "../api/tmdb";
import { useSettings } from "./settings";
import { keys, readJSON, writeJSON, writeString } from "./storage";

interface Index { user: string; ratings: Record<string, number> }
const listeners = new Set<() => void>();
let cache: Index | null | undefined;

const read = (): Index | null => (cache !== undefined ? cache : (cache = readJSON<Index | null>(keys.imdbRatings, null)));

export function writeIMDbRatings(user: string, ratings: Record<string, number>): void {
  cache = { user, ratings };
  writeJSON(keys.imdbRatings, cache);
  listeners.forEach((l) => l());
}

let forgetLoaded: (() => void) | undefined;
/** The watch history store, once loaded, says how to forget what it holds in memory (sign-out). */
export function onForgetIMDb(run: () => void): void { forgetLoaded = run; }

let configureLoaded: ((link: string | null) => void) | undefined;
/** ...and how to follow the profile's IMDb link, so a profile without one never has to load the store. */
export function onConfigureIMDb(run: (link: string | null) => void): void { configureLoaded = run; }
export function configureLoadedIMDb(link: string | null): void { configureLoaded?.(link); }

export function clearIMDbRatings(): void {
  cache = null;
  writeString(keys.imdbRatings, null);
  forgetLoaded?.();
  listeners.forEach((l) => l());
}

export function imdbRatingFor(user: string | undefined, kind: MediaKind, tmdbID: number): number | undefined {
  const index = read();
  if (!user || !index || index.user !== user) return undefined;
  const value = index.ratings[`${kind}-${tmdbID}`];
  return typeof value === "number" && value >= 1 && value <= 10 ? value : undefined;
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** The active profile's IMDb rating of the title (none in a Kids profile, which has no IMDb link). */
export function useIMDbRating(kind: MediaKind, tmdbID: number): number | undefined {
  const link = useSettings().imdbWatchlist;
  const ref = parseIMDbRef(link);
  const user = ref ? imdbRefKey(ref) : undefined;
  return useSyncExternalStore(subscribe, () => imdbRatingFor(user, kind, tmdbID));
}
