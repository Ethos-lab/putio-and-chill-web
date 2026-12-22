/** "Latest Movies" / "Latest Shows": where the titles come from, so a site change can't empty the rows.
 * 1. MyMoviz (mymoviz.ts), counted only when TMDB matches at least one title of the row's kind.
 * 2. When that fails, the saved row stays (the query throws; react-query keeps its data).
 * 3. Unless there is no saved MyMoviz row or MyMoviz was last read over 3 days ago: then TMDB discover fills the row
 *    until MyMoviz reads again.
 * The iPad app chooses the same way with the same numbers; keep the two in step. */
import { readJSON, writeJSON } from "../../lib/storage";
import { items, tmdbGet, type CatalogItem, type MediaKind, type RawItem } from "../tmdb";
import { myMovizLatest } from "./mymoviz";
import { combine, replaceMatch, resolveTitles, type ListTitle } from "./titles";
import { notSeries, utcDay } from "./tmdbLists";

export const LATEST_FALLBACK_AFTER = 3 * 86_400_000;

/** The saved row ({ at, data }), kept by queries.ts. */
export const latestKey = (kind: MediaKind) => `pc.lists.latest.${kind}.open.v1`;
/** When MyMoviz last gave this row (ms). */
export const latestReadKey = (kind: MediaKind) => `pc.lists.latest.${kind}.read.v1`;

export interface LatestDeps {
  readMyMoviz(kind: MediaKind): Promise<ListTitle[]>;
  /** TMDB items for titles (unmatched ones dropped). */
  resolve(titles: ListTitle[]): Promise<CatalogItem[]>;
  discover(path: string, query: Record<string, string>, kind: MediaKind): Promise<CatalogItem[]>;
  /** Remembers a fallback title's TMDB item, so the row needs no lookups. */
  seed(title: ListTitle, item: CatalogItem): void;
  lastRead(kind: MediaKind): number | undefined;
  markRead(kind: MediaKind, at: number): void;
  now(): number;
}

/** True when the row should come from TMDB: MyMoviz never read, or last read more than 3 days ago. */
export function shouldFallBack(lastRead: number | undefined, now: number): boolean {
  return lastRead === undefined || now - lastRead > LATEST_FALLBACK_AFTER;
}

/** TMDB discover for the fallback: movies out to stream in the US in the last 60 days, newest first; shows that aired
 * in the last 3 days, most popular first, without talk, news, reality and soap. */
export function fallbackQuery(kind: MediaKind, today: Date): { path: string; query: Record<string, string> } {
  if (kind === "tv") {
    return {
      path: "discover/tv",
      query: {
        "air_date.gte": utcDay(today, -3), "air_date.lte": utcDay(today), sort_by: "popularity.desc", "vote_count.gte": "5",
        without_genres: notSeries,
      },
    };
  }
  return {
    path: "discover/movie",
    query: {
      with_release_type: "4", region: "US", "release_date.gte": utcDay(today, -60), "release_date.lte": utcDay(today),
      sort_by: "release_date.desc", "vote_count.gte": "3",
    },
  };
}

/** When MyMoviz last gave this row. A row saved before this was kept counts as read when it was saved, if it came
 * from MyMoviz. */
export function lastMyMovizRead(kind: MediaKind, read: <T>(key: string, fallback: T) => T = readJSON): number | undefined {
  const at = read<number | null>(latestReadKey(kind), null);
  if (typeof at === "number") return at;
  const saved = read<{ at: number; data: ListTitle[] } | null>(latestKey(kind), null);
  return saved && saved.data?.some((t) => t.source === "MYMOVIZ") ? saved.at : undefined;
}

const defaultDeps: LatestDeps = {
  readMyMoviz: (kind) => myMovizLatest(kind),
  resolve: (titles) => resolveTitles(titles),
  discover: async (path, query, kind) => items((await tmdbGet<{ results: RawItem[] }>(path, query)).results, kind),
  seed: replaceMatch,
  lastRead: (kind) => lastMyMovizRead(kind),
  markRead: (kind, at) => writeJSON(latestReadKey(kind), at),
  now: () => Date.now(),
};

async function fromMyMoviz(kind: MediaKind, deps: LatestDeps): Promise<ListTitle[]> {
  const titles = combine([await deps.readMyMoviz(kind)]).filter((t) => t.kind === kind);
  // Titles TMDB can't match (a misread page) would empty the row as surely as no titles.
  const matched = (await deps.resolve(titles)).filter((i) => i.kind === kind);
  if (!matched.length) throw new Error("No latest titles on TMDB");
  return titles;
}

async function fromTMDB(kind: MediaKind, deps: LatestDeps): Promise<ListTitle[]> {
  const { path, query } = fallbackQuery(kind, new Date(deps.now()));
  const found = (await deps.discover(path, query, kind)).filter((i) => i.kind === kind);
  return found.map((item) => {
    const title: ListTitle = { kind, title: item.title, year: item.year, tmdbID: item.tmdbID, source: "TMDB" };
    deps.seed(title, item);
    return title;
  });
}

/** The row's titles: MyMoviz's, else TMDB's when MyMoviz is long gone, else an error (the saved row stays). */
export async function loadLatest(kind: MediaKind, deps: LatestDeps = defaultDeps): Promise<ListTitle[]> {
  try {
    const titles = await fromMyMoviz(kind, deps);
    deps.markRead(kind, deps.now());
    return titles;
  } catch (error) {
    if (!shouldFallBack(deps.lastRead(kind), deps.now())) throw error;
    const fallback = await fromTMDB(kind, deps).catch(() => []);
    if (!fallback.length) throw error;
    return fallback;
  }
}
