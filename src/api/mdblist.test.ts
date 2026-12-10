import { describe, expect, it } from "vitest";
import { checkMDBListKey, MDBListBusyError, mdbChart, mdbCuratedLists, mdbListItems, mdbPopularLists, mdbURL, MDBListKeyError, posterPathOf, type MDBGet } from "./mdblist";

const chart = {
  movies: [
    { id: 950028, mediatype: "movie", ids: { tmdb: 950028 }, title: "The Invite", release_year: 2026, adult: 0, poster: "https://image.tmdb.org/t/p/w200/b7Dr8Chzse8VagexAporUu2RtLx.jpg", rank: 1, rank_change: 5 },
    { id: 2, mediatype: "movie", ids: { tmdb: null }, title: "No TMDB id", release_year: 2026, adult: 0, rank: 2 },
    { id: 3, mediatype: "movie", ids: { tmdb: 333 }, title: "Adult", release_year: 2026, adult: 1, rank: 3 },
    { id: 4, mediatype: "movie", ids: { tmdb: 444 }, title: "Disclosure Day", release_year: 2026, adult: 0, poster: null, rank: 4, rank_change: -2 },
  ],
  shows: [{ id: 5, mediatype: "show", ids: { tmdb: 555 }, title: "Crystal Lake", release_year: 2026, adult: 0, rank: 1, rank_change: 0 }],
};

/** A fake MDBList answering `body` (with `status`), recording the addresses asked. */
function fake(body: unknown, status = 200) {
  const urls: string[] = [];
  const get: MDBGet = async (url) => { urls.push(url); return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }); };
  return { get, urls };
}

describe("MDBList charts", () => {
  it("keeps the kind asked for, with rank and movement", async () => {
    const { get, urls } = fake(chart);
    const movies = await mdbChart("test-key", "justwatch-streaming-charts", "movie", get);
    expect(movies.map((m) => m.item.title)).toEqual(["The Invite", "Disclosure Day"]);
    expect(movies[0]).toEqual({ item: { tmdbID: 950028, kind: "movie", title: "The Invite", year: 2026, posterPath: "/b7Dr8Chzse8VagexAporUu2RtLx.jpg" }, rank: 1, change: 5 });
    expect(movies[1].change).toBe(-2);
    expect(movies[1].item.posterPath).toBeUndefined();
    const shows = await mdbChart("test-key", "justwatch-streaming-charts", "tv", get);
    expect(shows.map((s) => s.item)).toEqual([{ tmdbID: 555, kind: "tv", title: "Crystal Lake", year: 2026 }]);
    expect(urls[0]).toBe("https://api.mdblist.com/lists/official/justwatch-streaming-charts/items?append_to_response=poster&limit=20&apikey=test-key");
  });

  it("charts counting from zero start at one", async () => {
    const { get } = fake({ movies: [
      { mediatype: "movie", ids: { tmdb: 1 }, title: "Spider-Man: Brand New Day", adult: 0, rank: 0 },
      { mediatype: "movie", ids: { tmdb: 2 }, title: "Tenzing", adult: 0, rank: 1 },
    ], shows: [] });
    expect((await mdbChart("test-key", "most-watched-week", "movie", get)).map((m) => m.rank)).toEqual([1, 2]);
  });

  it("asks for twice a full chart", async () => {
    const { get, urls } = fake({ movies: [], shows: [] });
    await mdbChart("test-key", "trending", "movie", get);
    expect(urls[0]).toContain("limit=200");
  });
});

describe("MDBList lists", () => {
  const lists = [
    { id: 2194, user_id: 1230, user_name: "garycrawfordgc", name: "Latest TV Shows", slug: "latest-tv-shows", description: "", mediatype: "show", items: 300, likes: 2878, private: false },
    { id: 223710, user_name: "giladg2", name: "Latest Releases", mediatype: "", items: 60, likes: 102, description: null, private: false },
    { id: 9, user_name: "x", name: "Hidden", mediatype: "movie", items: 3, private: true },
  ];

  it("keeps public ones with their kind", async () => {
    const { get, urls } = fake(lists);
    expect(await mdbCuratedLists("test-key", get)).toEqual([
      { id: 2194, name: "Latest TV Shows", owner: "garycrawfordgc", kind: "tv", count: 300, likes: 2878 },
      { id: 223710, name: "Latest Releases", owner: "giladg2", count: 60, likes: 102 },
    ]);
    await mdbPopularLists("test-key", get);
    expect(urls.map((u) => new URL(u).pathname)).toEqual(["/lists/curated", "/lists/top"]);
  });

  it("a list's items come in pages, in the list's order", async () => {
    const { get, urls } = fake([
      { rank: 60, mediatype: "movie", ids: { tmdb: 1 }, title: "Verity", release_year: 2026, adult: 0 },
      { rank: 59, mediatype: "show", ids: { tmdb: 2 }, title: "Forgotten Island", release_year: 2026, adult: 0 },
    ]);
    const full = await mdbListItems("test-key", 223710, 0, 2, get);
    expect(full.items.map((i) => [i.item.title, i.item.kind])).toEqual([["Verity", "movie"], ["Forgotten Island", "tv"]]);
    expect(full).toMatchObject({ rows: 2, hasMore: true });
    expect((await mdbListItems("test-key", 223710, 2, 60, get)).hasMore).toBe(false);
    const last = new URL(urls[1]);
    expect(last.pathname).toBe("/lists/223710/items");
    expect(last.searchParams.get("offset")).toBe("2");
    expect(last.searchParams.get("unified")).toBe("true");
    expect(urls[1].endsWith("&apikey=test-key")).toBe(true);
  });
});

describe("MDBList basics", () => {
  it("sorts the query and puts the key last", () => {
    expect(mdbURL("lists/top", {}, "k")).toBe("https://api.mdblist.com/lists/top?apikey=k");
    expect(mdbURL("x", { b: "2", a: "1" }, "k")).toBe("https://api.mdblist.com/x?a=1&b=2&apikey=k");
  });

  it("reads a poster path from a TMDB address", () => {
    expect(posterPathOf("https://image.tmdb.org/t/p/w200/abc.jpg")).toBe("/abc.jpg");
    expect(posterPathOf("https://image.tmdb.org/t/p/original/x/y.jpg")).toBe("/x/y.jpg");
    expect(posterPathOf("")).toBeUndefined();
    expect(posterPathOf(null)).toBeUndefined();
  });

  it("says a refused key is refused", async () => {
    await expect(mdbPopularLists("bad", fake({ error: "Invalid API key" }, 401).get)).rejects.toBeInstanceOf(MDBListKeyError);
    expect(await checkMDBListKey("bad", fake({ error: "Invalid API key" }, 401).get)).toBe(false);
    expect(await checkMDBListKey("good", fake([]).get)).toBe(true);
    await expect(checkMDBListKey("good", fake({}, 500).get)).rejects.toThrow("MDBList 500");
  });

  it("says a busy MDBList is busy, and a key check then throws rather than calling the key refused", async () => {
    await expect(mdbPopularLists("k", fake({}, 429).get)).rejects.toBeInstanceOf(MDBListBusyError);
    const error = await checkMDBListKey("k", fake({}, 429).get).catch((e) => e);
    expect(error).toBeInstanceOf(MDBListBusyError);
  });
});
