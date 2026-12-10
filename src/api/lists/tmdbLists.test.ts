import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const today = new Date(Date.UTC(2026, 11, 9, 12));

beforeEach(() => { vi.resetModules(); vi.stubEnv("VITE_TMDB_TOKEN", "test-token"); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("new releases", () => {
  it("TV: episodes aired this past week, popular first, without talk and news", async () => {
    const { tmdbListSpec, tmdbListID } = await import("./tmdbLists");
    const spec = tmdbListSpec(tmdbListID.newReleases("tv"), today, "GB")!;
    expect(spec).toMatchObject({ title: "New Episodes This Week", kind: "tv", path: "discover/tv", dated: true });
    expect(spec.query).toEqual({
      include_adult: "false", "air_date.gte": "2026-12-02", "air_date.lte": "2026-12-09", sort_by: "popularity.desc",
      without_genres: "10767|10763|10764|10766", "vote_count.gte": "10",
    });
    expect(spec.fallback).toBeUndefined();
  });

  it("movies: streaming or bought in the region in the last 45 days, newest first, with a US fallback", async () => {
    const { tmdbListSpec, tmdbListID } = await import("./tmdbLists");
    const spec = tmdbListSpec(tmdbListID.newReleases("movie"), today, "GB")!;
    expect(spec).toMatchObject({ title: "New to Stream", kind: "movie", path: "discover/movie" });
    expect(spec.query).toEqual({
      include_adult: "false", with_release_type: "4|5", region: "GB", "release_date.gte": "2026-10-25", "release_date.lte": "2026-12-09",
      sort_by: "release_date.desc", "vote_count.gte": "10",
    });
    expect(spec.fallback?.region).toBe("US");
    expect(tmdbListSpec(tmdbListID.newReleases("movie"), today, "US")!.fallback).toBeUndefined();
  });

  it("asks again with the fallback when the region's page is empty", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: URL | string) => {
      urls.push(String(url));
      const results = String(url).includes("region=GB") ? [] : [{ id: 1, title: "A", release_date: "2026-12-01" }];
      return new Response(JSON.stringify({ page: 1, total_pages: 1, results }), { status: 200, headers: { "Content-Type": "application/json" } });
    }));
    const { tmdbListPage, tmdbListSpec, tmdbListID } = await import("./tmdbLists");
    const page = await tmdbListPage(tmdbListSpec(tmdbListID.newReleases("movie"), today, "GB")!, 1);
    expect(page.items.map((i) => i.tmdbID)).toEqual([1]);
    expect(urls).toHaveLength(2);
    expect(urls[1]).toContain("region=US");
  });
});
