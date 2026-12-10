import { describe, expect, it } from "vitest";
import type { GraphResponse } from "./lists/imdb";
import { imdbWatchHistory, mergeIMDbWatched, watchedKind, type IMDbSend } from "./imdbHistory";

const title = (id: string, text: string, type: string, year: number, series?: { id: string; text: string; type: string; year: number }) => ({
  id, titleText: { text }, titleType: { id: type }, releaseYear: { year },
  series: series ? { series: { id: series.id, titleText: { text: series.text }, titleType: { id: series.type }, releaseYear: { year: series.year } } } : null,
});
const doctorWho = { id: "tt0436992", text: "Doctor Who", type: "tvSeries", year: 2005 };

/** IMDb's answers, as recorded in native's IMDbWatchlistClientTests (trimmed to what's read). */
const ratingsPage = {
  data: {
    userRatings: {
      pageInfo: { hasNextPage: false, endCursor: null },
      edges: [
        { node: { title: title("tt2692904", "Locke", "movie", 2013), userRating: { value: 8, date: "2023-05-05T10:00:00Z" } } },
        { node: { title: title("tt0436992", "Doctor Who", "tvSeries", 2005), userRating: { value: 9, date: "2014-03-01T00:00:00Z" } } },
        { node: { title: title("tt1000252", "Blink", "tvEpisode", 2007, doctorWho), userRating: { value: 10, date: "2012-01-01T00:00:00Z" } } },
        { node: { title: title("tt9999999", "A Game", "videoGame", 2020), userRating: { value: 7, date: "2024-01-01T00:00:00Z" } } },
      ],
    },
  },
};
const checkInsPage = {
  data: {
    list: {
      titleListItemSearch: {
        pageInfo: { hasNextPage: false, endCursor: null },
        edges: [
          { node: { createdDate: "2020-11-07T12:00:00Z" }, listItem: title("tt0816692", "Interstellar", "movie", 2014) },
          { node: { createdDate: "2014-10-26T08:06:00.945Z" }, listItem: title("tt1000253", "Flatline", "tvEpisode", 2014, doctorWho) },
          { node: { createdDate: "2019-01-01T00:00:00Z" }, listItem: title("tt2692904", "Locke", "movie", 2013) },
        ],
      },
    },
  },
};

/** A fake IMDb: answers by what the query asks for, and records the queries. */
function fakeIMDb(answers: { ratings?: unknown; checkIns?: unknown; retryOnce?: boolean }) {
  const queries: string[] = [];
  let retried = false;
  const send: IMDbSend = async <T,>(query: string) => {
    queries.push(query);
    if (answers.retryOnce && !retried) {
      retried = true;
      return { errors: [{ extensions: { isRetryable: true } }] } as GraphResponse<T>;
    }
    if (query.includes("userRatings")) return (answers.ratings ?? { data: { userRatings: null } }) as GraphResponse<T>;
    if (query.includes("CHECK_INS")) return (answers.checkIns ?? { data: { list: null } }) as GraphResponse<T>;
    throw new Error(`unexpected query ${query}`);
  };
  return { send, queries };
}
const noWait = async () => {};

describe("imdbWatchHistory", () => {
  it("merges ratings and check-ins, one per title, newest first", async () => {
    const { send } = fakeIMDb({ ratings: ratingsPage, checkIns: checkInsPage });
    const history = await imdbWatchHistory({ type: "watchlist", userID: "ur1234567" }, { send, wait: noWait });
    expect(history.ratingsArePrivate).toBe(false);
    expect(history.titles.map((t) => t.imdbID)).toEqual(["tt2692904", "tt0816692", "tt0436992"]);
    expect(history.titles.map((t) => t.rating)).toEqual([8, undefined, 9]);
    expect(new Date(history.titles[0].date!).toISOString().slice(0, 10)).toBe("2023-05-05");
    const show = history.titles[2];
    expect(watchedKind(show)).toBe("tv");
    expect(new Date(show.date!).toISOString()).toBe("2014-10-26T08:06:00.945Z");
  });

  it("asks for the user's ratings and check-ins, 250 a page", async () => {
    const { send, queries } = fakeIMDb({ ratings: ratingsPage, checkIns: checkInsPage });
    await imdbWatchHistory({ type: "watchlist", userID: "ur1234567" }, { send, wait: noWait });
    expect(queries[0]).toContain('userRatings(first: 250, userId: "ur1234567")');
    expect(queries[1]).toContain('predefinedList(classType: CHECK_INS, userId: "ur1234567")');
    expect(queries[1]).toContain("titleListItemSearch(first: 250)");
  });

  it("private ratings still give the check-ins", async () => {
    const { send } = fakeIMDb({ checkIns: checkInsPage });
    const history = await imdbWatchHistory({ type: "watchlist", userID: "ur1234567" }, { send, wait: noWait });
    expect(history.ratingsArePrivate).toBe(true);
    // Only the check-ins, newest first: Interstellar 2020-11-07, Locke 2019-01-01, Doctor Who (an episode) 2014-10-26.
    expect(history.titles.map((t) => t.imdbID)).toEqual(["tt0816692", "tt2692904", "tt0436992"]);
    expect(history.titles.every((t) => t.rating === undefined)).toBe(true);
  });

  it("a list link names no user: nothing, without a request", async () => {
    const { send, queries } = fakeIMDb({});
    expect(await imdbWatchHistory({ type: "list", id: "ls055592025" }, { send, wait: noWait })).toEqual({ titles: [], ratingsArePrivate: false });
    expect(queries).toEqual([]);
  });

  it("looks a profile link up to its user first", async () => {
    const { send, queries } = fakeIMDb({ ratings: ratingsPage, checkIns: checkInsPage });
    await imdbWatchHistory({ type: "profileWatchlist", profileID: "p.abc12345" }, { send, wait: noWait, lookUpUser: async () => "ur7000001" });
    expect(queries[0]).toContain('userId: "ur7000001"');
  });

  it("asks once more when IMDb says to retry", async () => {
    const { send, queries } = fakeIMDb({ ratings: ratingsPage, checkIns: checkInsPage, retryOnce: true });
    const waits: number[] = [];
    const history = await imdbWatchHistory({ type: "watchlist", userID: "ur1234567" }, { send, wait: async (ms) => { waits.push(ms); } });
    expect(waits).toEqual([1000]);
    expect(queries.filter((q) => q.includes("userRatings"))).toHaveLength(2);
    expect(history.titles).toHaveLength(3);
  });

  it("follows pages until the limit", async () => {
    let page = 0;
    const send: IMDbSend = async <T,>(query: string) => {
      if (query.includes("CHECK_INS")) return { data: { list: null } } as GraphResponse<T>;
      page++;
      return { data: { userRatings: { pageInfo: { hasNextPage: true, endCursor: `c${page}` }, edges: [
        { node: { title: title(`tt100000${page}`, `T${page}`, "movie", 2000), userRating: { value: 5, date: `200${page}-01-01T00:00:00Z` } } },
      ] } } } as GraphResponse<T>;
    };
    const history = await imdbWatchHistory({ type: "watchlist", userID: "ur1" }, { send, wait: noWait, limit: 3 });
    expect(page).toBe(3);
    expect(history.titles).toHaveLength(3);
  });
});

describe("mergeIMDbWatched", () => {
  it("keeps the first rating and the latest date; undated last", () => {
    expect(mergeIMDbWatched([
      { imdbID: "tt1", title: "A", type: "movie", date: 10 },
      { imdbID: "tt2", title: "B", type: "movie" },
      { imdbID: "tt1", title: "A", type: "movie", rating: 6, date: 30 },
      { imdbID: "tt3", title: "C", type: "podcastSeries", date: 50 },
    ])).toEqual([
      { imdbID: "tt1", title: "A", type: "movie", rating: 6, date: 30 },
      { imdbID: "tt2", title: "B", type: "movie" },
    ]);
  });
});
