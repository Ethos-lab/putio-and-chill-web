import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import type { CatalogItem } from "../tmdb";
import { fallbackQuery, lastMyMovizRead, LATEST_FALLBACK_AFTER, loadLatest, shouldFallBack, type LatestDeps } from "./latest";
import type { ListTitle } from "./titles";

const NOW = Date.parse("2026-12-22T12:00:00Z");
const day = 86_400_000;
const fromMyMoviz: ListTitle[] = [{ kind: "movie", title: "Crappy Birthday to You", year: 2026, imdbID: "tt39379537", source: "MYMOVIZ" }];
const resolved: CatalogItem = { tmdbID: 1, kind: "movie", title: "Crappy Birthday to You", year: 2026 };
const discovered: CatalogItem[] = [{ tmdbID: 42, kind: "movie", title: "Fallback Film", year: 2026 }];

function deps(over: Partial<LatestDeps> = {}): LatestDeps {
  return {
    readMyMoviz: vi.fn(async () => fromMyMoviz),
    resolve: vi.fn(async () => [resolved]),
    discover: vi.fn(async () => discovered),
    seed: vi.fn(),
    lastRead: () => undefined,
    markRead: vi.fn(),
    now: () => NOW,
    ...over,
  };
}
const failing = () => vi.fn(async (): Promise<ListTitle[]> => { throw new Error("MyMoviz 500"); });

describe("latest rows: which source", () => {
  it("uses MyMoviz when it reads, and remembers when", async () => {
    const d = deps({ lastRead: () => NOW - 10 * day });
    expect(await loadLatest("movie", d)).toEqual(fromMyMoviz);
    expect(d.markRead).toHaveBeenCalledWith("movie", NOW);
    expect(d.discover).not.toHaveBeenCalled();
  });

  it("falls back to TMDB when MyMoviz can't be read and there is no saved row", async () => {
    const d = deps({ readMyMoviz: failing() });
    expect(await loadLatest("movie", d)).toEqual([{ kind: "movie", title: "Fallback Film", year: 2026, tmdbID: 42, source: "TMDB" }]);
    expect(d.seed).toHaveBeenCalledWith(expect.objectContaining({ tmdbID: 42 }), discovered[0]);
    expect(d.markRead).not.toHaveBeenCalled();
  });

  it("falls back when the last MyMoviz read is older than 3 days", async () => {
    const d = deps({ readMyMoviz: failing(), lastRead: () => NOW - LATEST_FALLBACK_AFTER - 1 });
    expect((await loadLatest("movie", d))[0].source).toBe("TMDB");
  });

  it("keeps the saved row (fails) while the last read is fresh", async () => {
    for (const age of [day, LATEST_FALLBACK_AFTER]) {
      const d = deps({ readMyMoviz: failing(), lastRead: () => NOW - age });
      await expect(loadLatest("movie", d)).rejects.toThrow("MyMoviz 500");
      expect(d.discover).not.toHaveBeenCalled();
    }
  });

  it("doesn't count titles TMDB can't match as a read", async () => {
    const fresh = deps({ resolve: vi.fn(async () => []), lastRead: () => NOW - day });
    await expect(loadLatest("movie", fresh)).rejects.toThrow();
    expect(fresh.markRead).not.toHaveBeenCalled();
    // Only shows matched for a movie row is no match either.
    const wrongKind = deps({ resolve: vi.fn(async () => [{ ...resolved, kind: "tv" as const }]), lastRead: () => NOW - day });
    await expect(loadLatest("movie", wrongKind)).rejects.toThrow();
    // With no saved row, unmatched titles bring the fallback.
    const unsaved = deps({ resolve: vi.fn(async () => []) });
    expect((await loadLatest("movie", unsaved))[0].source).toBe("TMDB");
  });

  it("fails with MyMoviz's error when the fallback has nothing either", async () => {
    await expect(loadLatest("tv", deps({ readMyMoviz: failing(), discover: vi.fn(async () => []) }))).rejects.toThrow("MyMoviz 500");
    await expect(loadLatest("tv", deps({ readMyMoviz: failing(), discover: vi.fn(async () => { throw new Error("TMDB 503"); }) }))).rejects.toThrow("MyMoviz 500");
  });

  it("decides by age alone", () => {
    expect(shouldFallBack(undefined, NOW)).toBe(true);
    expect(shouldFallBack(NOW - 3 * day, NOW)).toBe(false);
    expect(shouldFallBack(NOW - 3 * day - 1, NOW)).toBe(true);
  });
});

describe("latest rows: TMDB fallback queries", () => {
  const today = new Date(NOW);

  it("asks for movies out to stream in the US in the last 60 days", () => {
    expect(fallbackQuery("movie", today)).toEqual({
      path: "discover/movie",
      query: {
        with_release_type: "4", region: "US", "release_date.gte": "2026-10-23", "release_date.lte": "2026-12-22",
        sort_by: "release_date.desc", "vote_count.gte": "3",
      },
    });
  });

  it("asks for shows that aired in the last 3 days, without talk, news, reality and soap", () => {
    expect(fallbackQuery("tv", today)).toEqual({
      path: "discover/tv",
      query: {
        "air_date.gte": "2026-12-19", "air_date.lte": "2026-12-22", sort_by: "popularity.desc", "vote_count.gte": "5",
        without_genres: "10767|10763|10764|10766",
      },
    });
  });
});

describe("latest rows: last MyMoviz read", () => {
  const store = (values: Record<string, unknown>) => <T,>(key: string, fallback: T): T => (key in values ? values[key] as T : fallback);

  it("reads the time saved next to the titles", () => {
    expect(lastMyMovizRead("movie", store({ "pc.lists.latest.movie.read.v1": NOW }))).toBe(NOW);
    expect(lastMyMovizRead("tv", store({}))).toBeUndefined();
  });

  it("takes a row saved before the time was kept as read when it was saved, if it came from MyMoviz", () => {
    expect(lastMyMovizRead("movie", store({ "pc.lists.latest.movie.open.v1": { at: NOW - day, data: fromMyMoviz } }))).toBe(NOW - day);
    const fallbackRow = { at: NOW - day, data: [{ ...fromMyMoviz[0], source: "TMDB" }] };
    expect(lastMyMovizRead("movie", store({ "pc.lists.latest.movie.open.v1": fallbackRow }))).toBeUndefined();
  });
});

describe("latest rows: a failed refresh keeps the row", () => {
  it("leaves the saved titles in the query cache", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const queryKey = ["latest", "movie"];
    client.setQueryData(queryKey, fromMyMoviz, { updatedAt: NOW - 7 * 3_600_000 });
    await client.fetchQuery({ queryKey, queryFn: () => Promise.reject(new Error("MyMoviz 500")), staleTime: 0 }).catch(() => undefined);
    expect(client.getQueryData(queryKey)).toEqual(fromMyMoviz);
    expect(client.getQueryState(queryKey)?.status).toBe("error");
  });
});
