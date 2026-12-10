import { describe, expect, it } from "vitest";
import { imdbWatchHistory } from "../api/imdbHistory";
import type { GraphResponse } from "../api/lists/imdb";
import { mdbChart, mdbPopularLists, MDBListKeyError, type MDBGet } from "../api/mdblist";
import { listsFor } from "../lib/mdbLists";
import { FAKE_IMDB_USER, FAKE_MDBLIST_KEY, handleDiscovery, ownsDiscovery } from "./fakeDiscovery";

const origin = "http://localhost:5174";
const send = async <T,>(query: string) =>
  (await handleDiscovery(new Request(`${origin}/proxy/imdb/`, { method: "POST", body: JSON.stringify({ query }) }))).json() as Promise<GraphResponse<T>>;
const get: MDBGet = (url) => handleDiscovery(new Request(url));
const noWait = async () => {};

describe("the fake IMDb", () => {
  it("has the fake user's ratings and check-ins", async () => {
    const history = await imdbWatchHistory({ type: "watchlist", userID: FAKE_IMDB_USER }, { send, wait: noWait });
    expect(history.ratingsArePrivate).toBe(false);
    expect(history.titles).toHaveLength(11);
    expect(history.titles[0].imdbID).toBe("tt1375666");
    expect(history.titles.filter((t) => t.rating !== undefined)).toHaveLength(8);
  });

  it("keeps anyone else's private", async () => {
    expect(await imdbWatchHistory({ type: "watchlist", userID: "ur1" }, { send, wait: noWait })).toEqual({ titles: [], ratingsArePrivate: true });
  });

  it("answers a profile link and the watchlist", async () => {
    const profile = await send<{ userProfile?: { userId?: string } }>('{ userProfile(input: {profileId: "p.fake1234"}) { userId } }');
    expect(profile.data?.userProfile?.userId).toBe(FAKE_IMDB_USER);
    const list = await send<{ list?: { titleListItemSearch?: { edges?: unknown[] } } }>(`{ list: predefinedList(classType: WATCH_LIST, userId: "${FAKE_IMDB_USER}") { titleListItemSearch(first: 250) { total } } }`);
    expect(list.data?.list?.titleListItemSearch?.edges).toHaveLength(6);
  });
});

describe("the fake MDBList", () => {
  it("refuses any other key", async () => {
    await expect(mdbPopularLists("someone-elses", get)).rejects.toBeInstanceOf(MDBListKeyError);
  });

  it("has charts, lists, a rip list and a private one", async () => {
    expect(await mdbChart(FAKE_MDBLIST_KEY, "justwatch-streaming-charts", "movie", get)).toHaveLength(10);
    expect((await mdbChart(FAKE_MDBLIST_KEY, "most-watched-week", "movie", get))[0].rank).toBe(1);
    expect((await mdbChart(FAKE_MDBLIST_KEY, "trending", "tv", get)).map((t) => t.item.kind)).toContain("tv");
    const popular = await mdbPopularLists(FAKE_MDBLIST_KEY, get);
    expect(popular.map((l) => l.name)).toEqual(["Modern Classics", "Comfort TV", "Latest 4K REMUX Releases"]);
    expect(listsFor("movie", popular).map((l) => l.name)).toEqual(["Modern Classics"]);
  });

  it("owns only its hosts", () => {
    expect(ownsDiscovery(new URL("https://api.mdblist.com/lists/top"), origin)).toBe(true);
    expect(ownsDiscovery(new URL(`${origin}/proxy/imdb/`), origin)).toBe(true);
    expect(ownsDiscovery(new URL("https://api.themoviedb.org/3/find/tt1"), origin)).toBe(false);
  });
});
