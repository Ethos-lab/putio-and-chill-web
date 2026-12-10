/** Fake mode's IMDb (through /proxy/imdb/) and MDBList: the fake user's ratings, check-ins and watchlist, and
 * made-up MDBList charts and lists, so the watch history, Surprise Me, Blast and the MDBList rows can be checked
 * without a real account or key. The titles are real IMDb and TMDB ids, so the (real) TMDB matches them; MDBList's
 * posters are left out, so its tiles show titles. Dev only. */

export const FAKE_IMDB_USER = "ur7000001";
export const FAKE_IMDB_LINK = "https://www.imdb.com/user/ur7000001/";
export const FAKE_MDBLIST_KEY = "fake-mdblist-key";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } });

type Series = { id: string; text: string; type: string; year: number };
const title = (id: string, text: string, type: string, year: number, series?: Series) => ({
  id, titleText: { text }, titleType: { id: type }, releaseYear: { year },
  series: series ? { series: { id: series.id, titleText: { text: series.text }, titleType: { id: series.type }, releaseYear: { year: series.year } } } : null,
});
const breakingBad: Series = { id: "tt0903747", text: "Breaking Bad", type: "tvSeries", year: 2008 };

const RATINGS: [ReturnType<typeof title>, number, string][] = [
  [title("tt2692904", "Locke", "movie", 2013), 8, "2023-05-05T10:00:00Z"],
  [title("tt0816692", "Interstellar", "movie", 2014), 10, "2021-03-14T20:00:00Z"],
  [title("tt0436992", "Doctor Who", "tvSeries", 2005), 9, "2014-10-26T08:06:00.945Z"],
  [title("tt0903747", "Breaking Bad", "tvSeries", 2008), 10, "2019-08-01T21:00:00Z"],
  [title("tt0113277", "Heat", "movie", 1995), 9, "2018-02-11T22:00:00Z"],
  [title("tt2543164", "Arrival", "movie", 2016), 7, "2022-11-20T19:30:00Z"],
  [title("tt0114369", "Se7en", "movie", 1995), 6, "2017-06-01T23:00:00Z"],
  [title("tt0468569", "The Dark Knight", "movie", 2008), 9, "2016-07-04T18:00:00Z"],
];
const CHECK_INS: [ReturnType<typeof title>, string][] = [
  [title("tt1375666", "Inception", "movie", 2010), "2025-12-01T21:00:00Z"],
  [title("tt6751668", "Parasite", "movie", 2019), "2024-02-10T20:00:00Z"],
  [title("tt0959621", "Pilot", "tvEpisode", 2008, breakingBad), "2019-07-01T21:00:00Z"],
  [title("tt2096673", "Inside Out", "movie", 2015), "2020-05-05T18:00:00Z"],
];
const WATCHLIST = [
  title("tt1160419", "Dune", "movie", 2021), title("tt6751668", "Parasite", "movie", 2019), title("tt1375666", "Inception", "movie", 2010),
  title("tt2543164", "Arrival", "movie", 2016), title("tt0114369", "Se7en", "movie", 1995), title("tt2096673", "Inside Out", "movie", 2015),
];
const lastPage = { hasNextPage: false, endCursor: null };

function imdbAnswer(query: string): unknown {
  const mine = query.includes(`"${FAKE_IMDB_USER}"`);
  if (query.includes("userProfile")) return { data: { userProfile: { userId: FAKE_IMDB_USER } } };
  if (query.includes("userRatings")) {
    return { data: { userRatings: mine ? { pageInfo: lastPage, edges: RATINGS.map(([t, value, date]) => ({ node: { title: t, userRating: { value, date } } })) } : null } };
  }
  if (query.includes("CHECK_INS")) {
    return { data: { list: mine ? { titleListItemSearch: { pageInfo: lastPage, edges: CHECK_INS.map(([t, date]) => ({ node: { createdDate: date }, listItem: t })) } } : null } };
  }
  if (query.includes("WATCH_LIST")) {
    return { data: { list: mine ? { titleListItemSearch: { total: WATCHLIST.length, pageInfo: lastPage, edges: WATCHLIST.map((t) => ({ listItem: t })) } } : null } };
  }
  return { data: { list: null } };
}

type Row = [number, string, number];
const MOVIES: Row[] = [
  [438631, "Dune", 2021], [949, "Heat", 1995], [27205, "Inception", 2010], [157336, "Interstellar", 2014], [329865, "Arrival", 2016], [496243, "Parasite", 2019],
  [155, "The Dark Knight", 2008], [807, "Se7en", 1995], [150540, "Inside Out", 2015], [210479, "Locke", 2013], [872585, "Oppenheimer", 2023], [603, "The Matrix", 1999],
];
const SHOWS: Row[] = [[1396, "Breaking Bad", 2008], [57243, "Doctor Who", 2005], [95396, "Severance", 2022], [136315, "The Bear", 2022], [82728, "Bluey", 2018], [126308, "Shōgun", 2024]];
const CHANGES = [3, 0, -1, 5, 0, -2, 1, 0, 0, -4, 2, 0];
const mdbRow = (mediatype: "movie" | "show", zeroBased: boolean) => ([id, name, year]: Row, i: number) => ({
  id, mediatype, ids: { tmdb: id }, title: name, release_year: year, adult: 0, poster: null, rank: zeroBased ? i : i + 1, rank_change: CHANGES[i % CHANGES.length],
});
const POPULAR = [
  { id: 9001, user_name: "fakecurator", name: "Modern Classics", mediatype: "movie", items: 12, likes: 420, description: "Films that hold up.", private: false },
  { id: 9002, user_name: "fakecurator", name: "Comfort TV", mediatype: "show", items: 6, likes: 99, description: "", private: false },
  { id: 9003, user_name: "fakecurator", name: "Latest 4K REMUX Releases", mediatype: "movie", items: 30, likes: 50, private: false },
  { id: 9004, user_name: "fakecurator", name: "Hidden", mediatype: "movie", items: 3, private: true },
];
const CURATED = [{ id: 9005, user_name: "mdblist", name: "Mind-Benders", mediatype: "", items: 5, likes: 12, description: "Movies and shows that twist.", private: false }];
const LIST_ITEMS: Record<number, unknown[]> = {
  9001: MOVIES.map(mdbRow("movie", false)),
  9002: SHOWS.map(mdbRow("show", false)),
  9005: [...[MOVIES[2], MOVIES[3], MOVIES[4]].map(mdbRow("movie", false)), ...[SHOWS[2], SHOWS[1]].map(mdbRow("show", false))],
};

function mdbAnswer(url: URL): Response {
  if (url.searchParams.get("apikey") !== FAKE_MDBLIST_KEY) return json({ error: "Invalid API key" }, 401);
  const chart = /^\/lists\/official\/([a-z-]+)\/items$/.exec(url.pathname);
  if (chart) {
    const zeroBased = chart[1] === "most-watched-week";
    return json({ movies: MOVIES.map(mdbRow("movie", zeroBased)), shows: SHOWS.map(mdbRow("show", zeroBased)) });
  }
  if (url.pathname === "/lists/top") return json(POPULAR);
  if (url.pathname === "/lists/curated") return json(CURATED);
  const list = /^\/lists\/(\d+)\/items$/.exec(url.pathname);
  if (list) {
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const limit = Number(url.searchParams.get("limit") ?? 60);
    return json((LIST_ITEMS[Number(list[1])] ?? []).slice(offset, offset + limit));
  }
  return json({ error: "Not found" }, 404);
}

export const ownsDiscovery = (url: URL, origin?: string) =>
  url.hostname === "api.mdblist.com" || (origin !== undefined && url.origin === origin && url.pathname === "/proxy/imdb/");

export async function handleDiscovery(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.hostname === "api.mdblist.com") return request.method === "GET" ? mdbAnswer(url) : json({ error: "Method not allowed" }, 405);
  const body = (await request.json().catch(() => ({}))) as { query?: string };
  return json(imdbAnswer(body.query ?? ""));
}
