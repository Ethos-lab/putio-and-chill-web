import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IMDbWatchHistory, IMDbWatchedTitle } from "../../api/imdbHistory";
import type { CatalogItem, MediaKind } from "../../api/tmdb";
import { clearIMDbRatings } from "../imdbRatings";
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

  it("switching users and back keeps the TMDB matches: nothing is looked up again", async () => {
    const { store, calls, advance } = setup();
    store.configure(LINK);
    await store.load([], []);
    const asked = calls.find.length;
    store.configure(null);
    await store.load([], []);
    store.configure(LINK);
    advance(16 * MIN);
    await store.load([], []);
    expect(calls.find).toHaveLength(asked);
    expect(store.stats).toEqual({ movies: 1, shows: 1, rated: 1 });
  });

  it("signing out forgets the TMDB matches too", async () => {
    const { store, calls, advance } = setup();
    store.configure(LINK);
    await store.load([], []);
    const asked = calls.find.length;
    store.clear();
    store.configure(LINK);
    advance(16 * MIN);
    await store.load([], []);
    expect(calls.find.length).toBeGreaterThan(asked);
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

  it("a sign-out during a running load: the old account's data isn't written back", async () => {
    const { store, deps } = setup();
    let release!: () => void;
    const slow = new Promise<void>((r) => { release = r; });
    const read = deps.read;
    deps.read = async (ref) => { await slow; return read(ref); };
    store.configure(LINK);
    const loading = store.load([], []);
    await new Promise((r) => setTimeout(r, 0));
    store.clear();
    clearIMDbRatings();
    release();
    await loading;
    expect(localStorage.getItem("pc.watchHistory.v1")).toBeNull();
    expect(localStorage.getItem("pc.imdbRatings.v1")).toBeNull();
    expect(store.stats).toEqual({ movies: 0, shows: 0, rated: 0 });
  });

  it("a sign-out while details are being looked up: nothing is written back", async () => {
    const { store, deps } = setup({ titles: [], ratingsArePrivate: false });
    let release!: () => void;
    const slow = new Promise<void>((r) => { release = r; });
    deps.details = async (kind, id) => { await slow; return { tmdbID: id, kind, title: "Heat", genreIDs: [35] }; };
    store.configure(null);
    const loading = store.load([heat], []);
    await new Promise((r) => setTimeout(r, 0));
    store.clear();
    clearIMDbRatings();
    release();
    await loading;
    expect(localStorage.getItem("pc.watchHistory.v1")).toBeNull();
    expect(localStorage.getItem("pc.imdbRatings.v1")).toBeNull();
    expect(store.loading).toBe(false);
  });

  it("a sign-out while titles are being matched: nothing is written back", async () => {
    const { store, deps } = setup();
    let release!: () => void;
    const slow = new Promise<void>((r) => { release = r; });
    const find = deps.findByIMDb;
    deps.findByIMDb = async (id, kind) => { await slow; return find(id, kind); };
    store.configure(LINK);
    const loading = store.load([], []);
    await new Promise((r) => setTimeout(r, 0));
    store.clear();
    clearIMDbRatings();
    release();
    await loading;
    expect(localStorage.getItem("pc.watchHistory.v1")).toBeNull();
    expect(localStorage.getItem("pc.imdbRatings.v1")).toBeNull();
    expect(store.stats).toEqual({ movies: 0, shows: 0, rated: 0 });
  });

  it("a title answered with no genres isn't looked up again", async () => {
    const { store, deps, calls } = setup({ titles: [], ratingsArePrivate: false });
    deps.details = async (kind, id) => { calls.details.push(`${kind}-${id}`); return { tmdbID: id, kind, title: "Heat", genreIDs: [] }; };
    await store.load([heat], []);
    await store.load([heat], []);
    expect(calls.details).toEqual(["movie-949"]);
  });

  it("a failed read after a sign-out doesn't mark the next account's sync failed", async () => {
    const { store, deps } = setup();
    let fail!: () => void;
    deps.read = () => new Promise((_, reject) => { fail = () => reject(new Error("IMDb 503")); });
    store.configure(LINK);
    const loading = store.load([], []);
    await new Promise((r) => setTimeout(r, 0));
    store.clear();
    fail();
    await loading;
    expect(store.lastSyncFailed).toBe(false);
    expect(localStorage.getItem("pc.watchHistory.v1")).toBeNull();
  });

  it("keeps matches past a degraded read: no new lookup when a title returns", async () => {
    const full: IMDbWatchHistory = { titles: [locke, who], ratingsArePrivate: false };
    const { store, deps, calls, advance } = setup(full);
    store.configure(LINK);
    await store.load([], []);
    const read = deps.read;
    deps.read = async () => ({ titles: [who], ratingsArePrivate: false });
    advance(16 * MIN);
    await store.load([], []);
    deps.read = read;
    advance(16 * MIN);
    await store.load([], []);
    expect(calls.find.filter((id) => id === "tt2692904")).toHaveLength(1);
  });

  it("an empty genre list counts as missing", async () => {
    const { store, calls } = setup({ titles: [], ratingsArePrivate: false });
    const bare: WatchedTitle = { title: { tmdbID: 949, kind: "movie", title: "Heat", genreIDs: [] }, finished: true };
    await store.load([bare], []);
    expect(calls.details).toEqual(["movie-949"]);
  });

  it("two IMDb titles on one TMDB title count once, with the first rating", async () => {
    const a: IMDbWatchedTitle = { ...locke, imdbID: "tt2692904", rating: 8 };
    const b: IMDbWatchedTitle = { ...locke, imdbID: "tt9999999", rating: 3 };
    const { store, deps } = setup({ titles: [a, b], ratingsArePrivate: false });
    deps.findByIMDb = async (_id, kind) => tmdbFor.tt2692904.kind === kind ? tmdbFor.tt2692904 : undefined;
    store.configure(LINK);
    await store.load([], []);
    expect(store.stats).toEqual({ movies: 1, shows: 0, rated: 1 });
    expect(store.rating({ kind: "movie", tmdbID: 210479 })).toBe(8);
  });

  it("a malformed saved value is treated as empty", () => {
    localStorage.setItem("pc.watchHistory.v1", JSON.stringify({ version: 2, user: 5, imdb: "x" }));
    const { store } = setup();
    expect(store.stats).toEqual({ movies: 0, shows: 0, rated: 0 });
    expect(store.titles([], [])).toEqual([]);
  });
});

describe("the app's store", () => {
  beforeEach(() => { vi.resetModules(); vi.stubEnv("VITE_TMDB_TOKEN", "test-token"); });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  const heatOnly: WatchedTitle[] = [heat];
  const answer = (status: number) => vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status })));

  it("clearIMDbRatings clears a loaded store", async () => {
    const { watchHistory } = await import("./store");
    const { clearIMDbRatings: clear } = await import("../imdbRatings");
    watchHistory.configure(LINK);
    expect(localStorage.getItem("pc.watchHistory.v1")).not.toBeNull();
    clear();
    expect(localStorage.getItem("pc.watchHistory.v1")).toBeNull();
    expect(watchHistory.loadedAt).toBeUndefined();
  });

  it("treats a TMDB 404 as a miss but another failure as retry-next-load", async () => {
    answer(404);
    const { watchHistory } = await import("./store");
    watchHistory.configure(null);
    await watchHistory.load(heatOnly, []);
    expect(JSON.parse(localStorage.getItem("pc.watchHistory.v1")!).detailMisses).toHaveProperty("movie-949");

    memoryLocalStorage();
    vi.resetModules();
    answer(500);
    const again = (await import("./store")).watchHistory;
    again.configure(null);
    await again.load(heatOnly, []);
    expect(JSON.parse(localStorage.getItem("pc.watchHistory.v1") ?? "{}").detailMisses ?? {}).toEqual({});
  });
});
