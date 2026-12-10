import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** TMDB with a token and a stubbed fetch that answers `body` for any path, recording the URLs asked. */
async function withFetch(body: unknown) {
  const urls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: URL | string) => {
    urls.push(String(url));
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  }));
  const module = await import("./tmdb");
  return { tmdb: module.tmdb, module, urls };
}

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("VITE_TMDB_TOKEN", "test-token");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("tmdb.ageRating", () => {
  it("picks the region's theatrical rating for a movie", async () => {
    const { tmdb, urls } = await withFetch({
      results: [
        { iso_3166_1: "US", release_dates: [{ certification: "PG-13", type: 3 }] },
        { iso_3166_1: "GB", release_dates: [{ certification: "", type: 3 }, { certification: "15", type: 4 }, { certification: "12A", type: 3 }] },
      ],
    });
    expect(await tmdb.ageRating({ tmdbID: 603, kind: "movie" }, "GB")).toEqual({ certification: "12A", country: "GB" });
    expect(urls[0]).toContain("/movie/603/release_dates");
  });

  it("gives nothing for a show with only an empty US rating", async () => {
    const { tmdb, urls } = await withFetch({ results: [{ iso_3166_1: "US", rating: "" }] });
    expect(await tmdb.ageRating({ tmdbID: 1396, kind: "tv" }, undefined)).toBeUndefined();
    expect(urls[0]).toContain("/tv/1396/content_ratings");
  });

  it("throws when TMDB fails, so the lookup is retried later", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 500 })));
    const { tmdb } = await import("./tmdb");
    await expect(tmdb.ageRating({ tmdbID: 1, kind: "movie" }, "US")).rejects.toThrow();
  });
});

describe("tmdb.detail", () => {
  it("appends the movie's release dates and reads its rating, telling the listener", async () => {
    const { tmdb, module, urls } = await withFetch({
      id: 603, title: "The Matrix", release_date: "1999-03-30",
      release_dates: { results: [{ iso_3166_1: "US", release_dates: [{ certification: "R", type: 3 }] }] },
    });
    const heard: unknown[] = [];
    module.onDetailAgeRating((ref, rating) => heard.push([ref, rating]));
    const detail = await tmdb.detail("movie", 603);
    expect(detail.ageRating).toEqual({ certification: "R", country: "US" });
    expect(new URL(urls[0]!).searchParams.get("append_to_response")).toContain("release_dates");
    expect(heard).toEqual([[{ tmdbID: 603, kind: "movie" }, { certification: "R", country: "US" }]]);
  });

  it("appends a show's content ratings", async () => {
    const { tmdb, urls } = await withFetch({ id: 1396, name: "Breaking Bad", content_ratings: { results: [{ iso_3166_1: "US", rating: "TV-MA" }] } });
    const detail = await tmdb.detail("tv", 1396);
    expect(detail.ageRating).toEqual({ certification: "TV-MA", country: "US" });
    expect(new URL(urls[0]!).searchParams.get("append_to_response")).toContain("content_ratings");
  });
});

describe("tmdb.searchPage", () => {
  it("reads one page of results and how many there are", async () => {
    const { tmdb, urls } = await withFetch({ page: 2, total_pages: 5, results: [{ id: 1, media_type: "movie", title: "A" }, { id: 2, media_type: "person", name: "B" }] });
    const page = await tmdb.searchPage("a", 2);
    expect(page).toMatchObject({ page: 2, totalPages: 5 });
    expect(page.items.map((i) => i.tmdbID)).toEqual([1]);
    expect(new URL(urls[0]!).searchParams.get("page")).toBe("2");
  });
});

describe("genres and IMDb ids", () => {
  it("items carry their genre ids", async () => {
    const { module } = await withFetch({});
    expect(module.items([{ id: 1, title: "A", genre_ids: [18, 80] }], "movie")[0].genreIDs).toEqual([18, 80]);
  });

  it("findByIMDb answers the title of that kind, or nothing", async () => {
    const { tmdb, urls } = await withFetch({ movie_results: [], tv_results: [{ id: 57243, name: "Doctor Who", first_air_date: "2005-03-26", genre_ids: [10759] }] });
    expect(await tmdb.findByIMDb("tt0436992", "tv")).toMatchObject({ tmdbID: 57243, kind: "tv", title: "Doctor Who", year: 2005, genreIDs: [10759] });
    expect(urls[0]).toContain("/find/tt0436992");
    expect(urls[0]).toContain("external_source=imdb_id");
    expect(await tmdb.findByIMDb("tt0436992", "movie")).toBeUndefined();
  });

  it("item reads the details' genres", async () => {
    const { tmdb, urls } = await withFetch({ id: 949, title: "Heat", release_date: "1995-12-15", genres: [{ id: 80, name: "Crime" }, { id: 18, name: "Drama" }] });
    expect(await tmdb.item("movie", 949)).toMatchObject({ tmdbID: 949, title: "Heat", genreIDs: [80, 18] });
    expect(urls[0]).toContain("/movie/949");
  });
});
