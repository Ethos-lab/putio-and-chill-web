/** Once a week, the IMDb watchlist's newer titles (this year's and last year's) and any without a poster are looked
 * up on TMDB again, four at a time: their art often arrives after they're first saved (native IMDbWatchlist). A
 * failed lookup keeps the saved match. */
import { keys, readJSON, writeJSON } from "../../lib/storage";
import type { CatalogItem } from "../tmdb";
import { knownMatch, lookUpTitle, replaceMatch, type ListTitle } from "./titles";

export const ARTWORK_EVERY_MS = 7 * 24 * 60 * 60_000;
const CONCURRENCY = 4;

export interface ArtworkDeps {
  known(t: ListTitle): CatalogItem | null | undefined;
  lookUp(t: ListTitle): Promise<CatalogItem | null>;
  replace(t: ListTitle, item: CatalogItem): void;
  now(): number;
  lastRun(): number | undefined;
  ran(at: number): void;
}

export const appArtworkDeps: ArtworkDeps = {
  known: knownMatch,
  lookUp: lookUpTitle,
  replace: replaceMatch,
  now: () => Date.now(),
  lastRun: () => readJSON<number | null>(keys.imdbArtworkAt, null) ?? undefined,
  ran: (at) => writeJSON(keys.imdbArtworkAt, at),
};

let running: Promise<number> | undefined;

/** Matches replaced. A run already going is the one returned, so a refetch doesn't double the TMDB load. */
export function refreshWatchlistArtwork(titles: ListTitle[], deps: ArtworkDeps = appArtworkDeps): Promise<number> {
  running ??= run(titles, deps).finally(() => { running = undefined; });
  return running;
}

async function run(titles: ListTitle[], deps: ArtworkDeps): Promise<number> {
  const now = deps.now();
  const last = deps.lastRun();
  if (last !== undefined && now - last < ARTWORK_EVERY_MS) return 0;
  const year = new Date(now).getUTCFullYear();
  const due = titles.filter((t) => {
    const known = deps.known(t);
    return Boolean(known) && ((known!.year ?? year) >= year - 1 || !known!.posterPath);
  });
  let replaced = 0;
  let next = 0;
  const worker = async () => {
    while (next < due.length) {
      const t = due[next++];
      try {
        const found = await deps.lookUp(t);
        if (found) { deps.replace(t, found); replaced++; }
      } catch { /* the saved match stays */ }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, due.length) }, worker));
  deps.ran(now);
  return replaced;
}
