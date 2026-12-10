import { beforeEach, describe, expect, it } from "vitest";
import type { IMDbWatchHistory, IMDbWatchedTitle } from "../../api/imdbHistory";
import type { CatalogItem, MediaKind } from "../../api/tmdb";
import { memoryLocalStorage } from "../testStorage";
import { WatchHistory, type WatchHistoryDeps } from "./store";
import type { WatchedTitle } from "./watched";

const LINK = "https://www.imdb.com/user/ur7000001/";
const OTHER = "https://www.imdb.com/user/ur7000002/";
const t0 = 1_800_000_000_000;
const MIN = 60_000;

const locke: IMDbWatchedTitle = { imdbID: "tt2692904", title: "Locke", type: "movie", year: 2013, rating: 8, date: t0 - 100 * MIN };
const who: IMDbWatchedTitle = { imdbID: "tt0436992", title: "Doctor Who", type: "tvSeries", year: 2005, date: t0 - 200 * MIN };
const missing: IMDbWatchedTitle = { imdbID: "tt0000001", title: "Lost", type: "movie" };
const tmdbFor: Record<string, CatalogItem> = {
  tt2692904: { tmdbID: 210479, kind: "movie", title: "Locke", year: 2013, backdropPath: "/l.jpg", genreIDs: [18] },
  tt0436992: { tmdbID: 57243, kind: "tv", title: "Doctor Who", year: 2005, genreIDs: [10759] },
};

function setup(history: IMDbWatchHistory = { titles: [locke, who, missing], ratingsArePrivate: false }) {
  let now = t0;
  const calls = { read: 0, find: [] as string[], details: [] as string[] };
  let failRead = false;
  const deps: WatchHistoryDeps = {
    read: async () => { calls.read++; if (failRead) throw new Error("IMDb 503"); return history; },
    findByIMDb: async (id: string, kind: MediaKind) => { calls.find.push(id); const t = tmdbFor[id]; return t?.kind === kind ? t : undefined; },
    details: async (kind: MediaKind, id: number) => { calls.details.push(`${kind}-${id}`); return { tmdbID: id, kind, title: `T${id}`, backdropPath: `/${id}.jpg`, genreIDs: [35] }; },
    now: () => now,
  };
  return { deps, calls, store: new WatchHistory(deps), advance: (ms: number) => { now += ms; }, failNext: (on: boolean) => { failRead = on; } };
}

const heat: WatchedTitle = { title: { tmdbID: 949, kind: "movie", title: "Heat" }, finished: true, lastSeen: t0 - 10 * MIN };

beforeEach(() => { memoryLocalStorage(); });

describe("WatchHistory", () => {
  it("matches IMDb's titles on TMDB and adds what was played here", async () => {
    const { store, calls } = setup();
    store.configure(LINK);
    await store.load([heat], []);
    expect(calls.find).toEqual(["tt2692904", "tt0436992", "tt0000001"]);
    const titles = store.titles([heat], []);
    expect(titles.map((t) => `${t.title.kind}-${t.title.tmdbID}`)).toEqual(["movie-949", "movie-210479", "tv-57243"]);
    expect(titles.find((t) => t.title.tmdbID === 210479)).toMatchObject({ rating: 8, finished: true, lastSeen: locke.date });
    // Heat's genres were looked up for Blast's moods.
    expect(titles[0].title.genreIDs).toEqual([35]);
  });

  it("counts IMDb's movies, shows and ratings", async () => {
    const { store } = setup();
    store.configure(LINK);
    await store.load([], []);
    expect(store.stats).toEqual({ movies: 1, shows: 1, rated: 1 });
    expect(store.rating({ kind: "movie", tmdbID: 210479 })).toBe(8);
    expect(store.rating({ kind: "tv", tmdbID: 57243 })).toBeUndefined();
  });

  it("reads IMDb again only after 15 minutes, unless forced", async () => {
    const { store, calls, advance } = setup();
    store.configure(LINK);
    await store.load([], []);
    advance(14 * MIN);
    await store.load([], []);
    expect(calls.read).toBe(1);
    await store.load([], [], { force: true });
    expect(calls.read).toBe(2);
    advance(16 * MIN);
    await store.load([], []);
    expect(calls.read).toBe(3);
  });

  it("a failed sync keeps the numbers", async () => {
    const { store, advance, failNext } = setup();
    store.configure(LINK);
    await store.load([], []);
    advance(20 * MIN);
    failNext(true);
    await store.load([], []);
    expect(store.lastSyncFailed).toBe(true);
    expect(store.stats.movies).toBe(1);
    expect(store.loadedAt).toBe(t0);
  });

  it("explains private ratings and list links", async () => {
    const privately = setup({ titles: [who], ratingsArePrivate: true });
    privately.store.configure(LINK);
    await privately.store.load([], []);
    expect(privately.store.problem).toBe("private");

    const list = setup();
    list.store.configure("https://www.imdb.com/list/ls055592025/");
    await list.store.load([], []);
    expect(list.store.problem).toBe("list");
    expect(list.calls.read).toBe(0);
  });

  it("a saved history is there after a reload, without IMDb", async () => {
    const first = setup();
    first.store.configure(LINK);
    await first.store.load([], []);
    const again = setup();
    again.store.configure(LINK);
    expect(again.store.stats).toEqual({ movies: 1, shows: 1, rated: 1 });
    expect(again.store.titles([], []).map((t) => t.title.tmdbID)).toEqual([210479, 57243]);
    expect(again.calls.read).toBe(0);
  });

  it("another user's history isn't shown", async () => {
    const first = setup();
    first.store.configure(LINK);
    await first.store.load([], []);
    first.store.configure(OTHER);
    expect(first.store.stats).toEqual({ movies: 0, shows: 0, rated: 0 });
    expect(first.store.titles([], [])).toEqual([]);
    first.store.configure(null);
    expect(first.store.loadedAt).toBeUndefined();
  });

  it("a title TMDB doesn't have is asked again after 7 days", async () => {
    const { store, calls, advance } = setup();
    store.configure(LINK);
    await store.load([], []);
    advance(16 * MIN);
    await store.load([], []);
    expect(calls.find.filter((id) => id === "tt0000001")).toHaveLength(1);
    advance(7 * 24 * 60 * MIN);
    await store.load([], []);
    expect(calls.find.filter((id) => id === "tt0000001")).toHaveLength(2);
  });

  it("writes the ratings index for the title page", async () => {
    const { store } = setup();
    store.configure(LINK);
    await store.load([], []);
    const index = JSON.parse(localStorage.getItem("pc.imdbRatings.v1")!);
    expect(index).toEqual({ user: '{"type":"watchlist","userID":"ur7000001"}', ratings: { "movie-210479": 8 } });
  });

  it("looks up at most 100 titles' details a load; seen marks become titles once known", async () => {
    const { store, calls } = setup({ titles: [], ratingsArePrivate: false });
    store.configure(null);
    const seen = Array.from({ length: 120 }, (_, i) => ({ kind: "movie" as const, tmdbID: 1000 + i, lastSeen: t0 }));
    await store.load([], seen);
    expect(calls.details).toHaveLength(100);
    expect(store.titles([], seen)).toHaveLength(100);
    await store.load([], seen);
    expect(calls.details).toHaveLength(120);
  });

  it("a load while one runs is the same load", async () => {
    const { store, calls } = setup();
    store.configure(LINK);
    await Promise.all([store.load([], []), store.load([], [])]);
    expect(calls.read).toBe(1);
  });

  it("a played title TMDB answers 404 for is asked again after 7 days", async () => {
    const { store, deps, advance } = setup({ titles: [], ratingsArePrivate: false });
    const asked: number[] = [];
    deps.details = async (_kind, id) => { asked.push(id); return undefined; };
    await store.load([heat], []);
    await store.load([heat], []);
    expect(asked).toEqual([949]);
    advance(8 * 24 * 60 * MIN);
    await store.load([heat], []);
    expect(asked).toEqual([949, 949]);
  });
});
