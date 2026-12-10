/** MDBList's charts and lists (https://api.mdblist.com), with the person's own API key (Settings → Connected
 * Services). Read-only. MDBList allows any site to read it (CORS *), so the browser asks it directly: a plain GET with
 * the key in the address, as native sends it, so no preflight. Port of native's MDBListClient. Titles without a TMDB
 * id, of an unknown kind, or adult are dropped. */
import type { CatalogItem, MediaKind } from "./tmdb";

const BASE = "https://api.mdblist.com";

export type MDBChart = "justwatch-streaming-charts" | "trending" | "most-watched-week" | "anticipated" | "popular" | "moviemeter" | "most-watched" | "streaming-charts";

export const CHARTS: readonly MDBChart[] = ["justwatch-streaming-charts", "trending", "most-watched-week", "anticipated", "popular", "moviemeter", "most-watched", "streaming-charts"];

export const chartTitle: Record<MDBChart, string> = {
  "justwatch-streaming-charts": "Top 10 on Streaming Today",
  trending: "Trending",
  "most-watched-week": "Most Watched This Week",
  anticipated: "Most Anticipated",
  popular: "Popular",
  moviemeter: "IMDb MovieMeter",
  "most-watched": "Most Watched This Year",
  "streaming-charts": "Streaming Charts",
};

export const chartSize = (chart: MDBChart) => (chart === "justwatch-streaming-charts" ? 10 : 100);
export const chartCredit = (chart: MDBChart) => (chart === "justwatch-streaming-charts" ? "Daily US chart from JustWatch, via MDBList" : "From MDBList");

export interface MDBItem { item: CatalogItem; rank?: number; change?: number }
export interface MDBList { id: number; name: string; owner: string; kind?: MediaKind; count: number; likes?: number; summary?: string }
export interface MDBListPage { items: MDBItem[]; rows: number; hasMore: boolean }

export type MDBGet = (url: string) => Promise<Response>;
const defaultGet: MDBGet = (url) => fetch(url);

export class MDBListKeyError extends Error { constructor() { super("MDBList didn't accept the key."); } }
export class MDBListBusyError extends Error { constructor() { super("MDBList is busy."); } }

export function mdbURL(path: string, query: Record<string, string>, key: string): string {
  const params = Object.keys(query).sort().map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(query[k])}`);
  params.push(`apikey=${encodeURIComponent(key)}`);
  return `${BASE}/${path}?${params.join("&")}`;
}

async function getJSON<T>(get: MDBGet, url: string): Promise<T> {
  const response = await get(url);
  if (response.status === 401 || response.status === 403) throw new MDBListKeyError();
  if (response.status === 429) throw new MDBListBusyError();
  if (!response.ok) throw new Error(`MDBList ${response.status}`);
  return response.json() as Promise<T>;
}

/** "https://image.tmdb.org/t/p/w200/abc.jpg" → "/abc.jpg": posters are drawn at the size each screen needs. */
export const posterPathOf = (url?: string | null) => (url ? /\/t\/p\/[^/]+(\/.+)$/.exec(url)?.[1] : undefined);

interface RawItem { mediatype?: string; title?: string; release_year?: number | null; poster?: string | null; rank?: number | null; rank_change?: number | null; adult?: number; ids?: { tmdb?: number | null } }
interface RawList { id?: number; name?: string; user_name?: string; mediatype?: string; items?: number; likes?: number; description?: string | null; private?: boolean }

const kindOf = (mediatype?: string): MediaKind | undefined => (mediatype === "movie" ? "movie" : mediatype === "show" ? "tv" : undefined);

function parsed(raw: RawItem): MDBItem | undefined {
  const tmdb = raw.ids?.tmdb;
  const kind = kindOf(raw.mediatype);
  if (raw.adult === 1 || !tmdb || tmdb <= 0 || !kind) return undefined;
  const item: CatalogItem = { tmdbID: tmdb, kind, title: raw.title ?? "" };
  if (raw.release_year) item.year = raw.release_year;
  const poster = posterPathOf(raw.poster);
  if (poster) item.posterPath = poster;
  const out: MDBItem = { item };
  if (typeof raw.rank === "number") out.rank = raw.rank;
  if (typeof raw.rank_change === "number") out.change = raw.rank_change;
  return out;
}

function list(raw: RawList): MDBList | undefined {
  if (!raw.id || !raw.name || raw.private === true) return undefined;
  const out: MDBList = { id: raw.id, name: raw.name, owner: raw.user_name ?? "", count: raw.items ?? 0 };
  const kind = kindOf(raw.mediatype);
  if (kind) out.kind = kind;
  if (typeof raw.likes === "number") out.likes = raw.likes;
  const summary = raw.description?.trim();
  if (summary) out.summary = summary;
  return out;
}

export async function mdbChart(key: string, chart: MDBChart, kind: MediaKind, get: MDBGet = defaultGet): Promise<MDBItem[]> {
  const size = chartSize(chart);
  const body = await getJSON<{ movies?: RawItem[]; shows?: RawItem[] }>(get, mdbURL(`lists/official/${chart}/items`, { limit: String(size * 2), append_to_response: "poster" }, key));
  const rows = (kind === "tv" ? body.shows : body.movies) ?? [];
  // Some charts count from 0 (Most Watched This Week); every chart shows #1 first.
  const shift = rows.some((r) => r.rank === 0) ? 1 : 0;
  return rows.flatMap((r) => parsed(r) ?? []).slice(0, size).map((t) => (t.rank === undefined ? t : { ...t, rank: t.rank + shift }));
}

const lists = async (path: string, key: string, get: MDBGet) => (await getJSON<RawList[]>(get, mdbURL(path, {}, key))).flatMap((r) => list(r) ?? []);
/** The most liked lists. */
export const mdbPopularLists = (key: string, get: MDBGet = defaultGet) => lists("lists/top", key, get);
/** The lists MDBList picks. */
export const mdbCuratedLists = (key: string, get: MDBGet = defaultGet) => lists("lists/curated", key, get);

/** A list's movies and shows in its own order, `limit` at a time; `rows` counts MDBList's rows (the next offset). */
export async function mdbListItems(key: string, id: number, offset: number, limit = 60, get: MDBGet = defaultGet): Promise<MDBListPage> {
  const rows = await getJSON<RawItem[]>(get, mdbURL(`lists/${id}/items`, { limit: String(limit), offset: String(offset), unified: "true", append_to_response: "poster" }, key));
  return { items: rows.flatMap((r) => parsed(r) ?? []), rows: rows.length, hasMore: rows.length >= limit };
}

/** A cheap call that needs the key. False: MDBList refused it; throws when it couldn't be reached. */
export async function checkMDBListKey(key: string, get: MDBGet = defaultGet): Promise<boolean> {
  try {
    await getJSON<unknown>(get, mdbURL("lists/top", {}, key));
    return true;
  } catch (error) {
    if (error instanceof MDBListKeyError) return false;
    throw error;
  }
}
