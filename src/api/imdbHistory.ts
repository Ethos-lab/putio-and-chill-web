/** What someone watched, from their public IMDb ratings and check-ins ("I've watched this"), read through the app's
 * IMDb proxy like the watchlist. Port of native's IMDbWatchlistClient.watchHistory. Read-only. */
import type { MediaKind } from "./tmdb";
import { cleanIMDbID, imdbPost, imdbUserID, isShowType, type GraphResponse, type IMDbListRef } from "./lists/imdb";

export interface IMDbWatchedTitle {
  imdbID: string;
  title: string;
  /** IMDb's title type (movie, tvSeries, tvMiniSeries…). */
  type?: string;
  year?: number;
  /** The person's own rating, 1–10. */
  rating?: number;
  /** When it was rated or checked in (ms). */
  date?: number;
}

export interface IMDbWatchHistory {
  /** Newest first. */
  titles: IMDbWatchedTitle[];
  /** IMDb didn't share the ratings; the check-ins may still be there. */
  ratingsArePrivate: boolean;
}

export type IMDbSend = <T>(query: string) => Promise<GraphResponse<T>>;
export interface HistoryOptions {
  limit?: number;
  send?: IMDbSend;
  wait?: (ms: number) => Promise<void>;
  lookUpUser?: (profileID: string) => Promise<string>;
}

const PAGE = 250;
const RETRY_MS = 1000;
const NOT_WATCHABLE = new Set(["videoGame", "musicVideo", "podcastSeries", "podcastEpisode", "tvEpisode"]);
const TITLE_FIELDS = "id titleText { text } titleType { id } releaseYear { year } "
  + "series { series { id titleText { text } titleType { id } releaseYear { year } } }";

interface Title { id: string; titleText?: { text?: string }; titleType?: { id?: string }; releaseYear?: { year?: number | null } }
interface HistoryTitle extends Title { series?: { series?: Title | null } | null }
interface PageInfo { hasNextPage?: boolean; endCursor?: string | null }
interface RatingsData { userRatings?: { pageInfo?: PageInfo; edges?: { node?: { title?: HistoryTitle; userRating?: { value?: number; date?: string } } }[] } | null }
interface CheckInsData { list?: { titleListItemSearch?: { pageInfo?: PageInfo; edges?: { node?: { createdDate?: string }; listItem?: HistoryTitle }[] } } | null }

class PrivateOrMissing extends Error {}

export const watchedKind = (t: Pick<IMDbWatchedTitle, "type">): MediaKind => (isShowType(t.type) ? "tv" : "movie");

const after = (cursor?: string | null) => (cursor ? `, after: "${cursor.replace(/"/g, "")}"` : "");
const dateOf = (text?: string) => { const ms = text ? Date.parse(text) : NaN; return Number.isNaN(ms) ? undefined : ms; };

/** An episode stands for its show, without the episode's rating. */
function watched(t: HistoryTitle | undefined, rating: number | undefined, date: number | undefined): IMDbWatchedTitle | undefined {
  const show = t?.series?.series;
  const from = show ?? t;
  const name = from?.titleText?.text;
  if (!from || !name) return undefined;
  const entry: IMDbWatchedTitle = { imdbID: from.id, title: name };
  if (from.titleType?.id) entry.type = from.titleType.id;
  if (from.releaseYear?.year) entry.year = from.releaseYear.year;
  if (!show && rating !== undefined) entry.rating = rating;
  if (date !== undefined) entry.date = date;
  return entry;
}

/** One entry per title: its first rating, and the latest date of anything about it. Not-watchable types dropped;
 * newest first, undated last. */
export function mergeIMDbWatched(entries: IMDbWatchedTitle[]): IMDbWatchedTitle[] {
  const byID = new Map<string, IMDbWatchedTitle>();
  for (const entry of entries) {
    if (NOT_WATCHABLE.has(entry.type ?? "")) continue;
    const known = byID.get(entry.imdbID);
    if (!known) { byID.set(entry.imdbID, { ...entry }); continue; }
    const dates = [known.date, entry.date].filter((d): d is number => d !== undefined);
    const merged: IMDbWatchedTitle = { ...known };
    if (merged.rating === undefined && entry.rating !== undefined) merged.rating = entry.rating;
    if (dates.length) merged.date = Math.max(...dates);
    byID.set(entry.imdbID, merged);
  }
  // A stable sort keeps the first-seen order among equal (or missing) dates.
  return [...byID.values()].sort((a, b) => (b.date ?? -Infinity) - (a.date ?? -Infinity));
}

export async function imdbWatchHistory(ref: IMDbListRef, options: HistoryOptions = {}): Promise<IMDbWatchHistory> {
  if (ref.type === "list") return { titles: [], ratingsArePrivate: false };
  const send: IMDbSend = options.send ?? imdbPost;
  const wait = options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const limit = options.limit ?? 5000;
  const user = cleanIMDbID(ref.type === "watchlist" ? ref.userID : await (options.lookUpUser ?? imdbUserID)(ref.profileID));

  /** IMDb sometimes answers "try again": once more after a second. */
  async function ask<T>(query: string, missing: (r: GraphResponse<T>) => boolean): Promise<GraphResponse<T>> {
    const first = await send<T>(query);
    const retryable = first.errors?.some((e) => e.extensions?.isRetryable) ?? false;
    if (!(missing(first) && retryable)) return first;
    await wait(RETRY_MS);
    return send<T>(query);
  }

  async function pages(fetchPage: (cursor?: string) => Promise<{ items: IMDbWatchedTitle[]; next?: string }>) {
    const items: IMDbWatchedTitle[] = [];
    let cursor: string | undefined;
    do {
      const page = await fetchPage(cursor);
      items.push(...page.items);
      cursor = page.next;
    } while (cursor && items.length < limit);
    return items;
  }

  const ratingsPage = async (cursor?: string) => {
    const r = await ask<RatingsData>(`{ userRatings(first: ${PAGE}, userId: "${user}"${after(cursor)}) { pageInfo { hasNextPage endCursor } `
      + `edges { node { title { ${TITLE_FIELDS} } userRating { value date } } } } }`, (x) => !x.data?.userRatings);
    const page = r.data?.userRatings;
    if (!page) throw new PrivateOrMissing();
    const items = (page.edges ?? []).flatMap((e) => watched(e.node?.title, e.node?.userRating?.value, dateOf(e.node?.userRating?.date)) ?? []);
    return { items, next: page.pageInfo?.hasNextPage ? page.pageInfo.endCursor ?? undefined : undefined };
  };

  const checkInsPage = async (cursor?: string) => {
    const r = await ask<CheckInsData>(`{ list: predefinedList(classType: CHECK_INS, userId: "${user}") { titleListItemSearch(first: ${PAGE}${after(cursor)}) `
      + `{ pageInfo { hasNextPage endCursor } edges { node { createdDate } listItem: title { ${TITLE_FIELDS} } } } } }`, (x) => !x.data?.list);
    const page = r.data?.list?.titleListItemSearch;
    if (!page) throw new PrivateOrMissing();
    const items = (page.edges ?? []).flatMap((e) => watched(e.listItem, undefined, dateOf(e.node?.createdDate)) ?? []);
    return { items, next: page.pageInfo?.hasNextPage ? page.pageInfo.endCursor ?? undefined : undefined };
  };

  const entries: IMDbWatchedTitle[] = [];
  let ratingsArePrivate = false;
  try {
    entries.push(...(await pages(ratingsPage)));
  } catch (error) {
    if (!(error instanceof PrivateOrMissing)) throw error;
    ratingsArePrivate = true;
  }
  entries.push(...(await pages(checkInsPage).catch(() => [])));
  return { titles: mergeIMDbWatched(entries), ratingsArePrivate };
}
