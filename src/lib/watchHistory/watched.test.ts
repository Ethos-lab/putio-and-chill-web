import { describe, expect, it } from "vitest";
import { combineWatched, lastSyncedText, mergeWatched, ratedText, watchedID, watchedText, type WatchedTitle } from "./watched";

const heat = { tmdbID: 949, kind: "movie" as const, title: "Heat" };
const w = (extra: Partial<WatchedTitle> = {}): WatchedTitle => ({ title: heat, finished: false, ...extra });

describe("merging watched titles", () => {
  it("keeps the first rating, the latest date, and finished if either is", () => {
    expect(mergeWatched(w({ rating: 8, lastSeen: 10 }), w({ rating: 5, lastSeen: 30, finished: true })))
      .toEqual({ title: heat, rating: 8, lastSeen: 30, finished: true });
    expect(mergeWatched(w(), w({ rating: 5 })).rating).toBe(5);
  });

  it("prefers the title with a backdrop", () => {
    const withArt = { ...heat, backdropPath: "/b.jpg" };
    expect(mergeWatched(w(), w({ title: withArt })).title).toBe(withArt);
  });

  it("prefers the title that knows its genres over one with a backdrop", () => {
    const played = { ...heat, backdropPath: "/b.jpg" };
    const imdb = { ...heat, genreIDs: [28] };
    expect(mergeWatched(w({ title: played }), w({ title: imdb })).title).toBe(imdb);
    expect(mergeWatched(w({ title: imdb }), w({ title: played })).title).toBe(imdb);
  });

  it("combines lists, one per title, in first-seen order", () => {
    const dune = { tmdbID: 438631, kind: "movie" as const, title: "Dune" };
    const show = { tmdbID: 949, kind: "tv" as const, title: "Heat (TV)" };
    const all = combineWatched([w({ lastSeen: 1 }), { title: dune, finished: true }], [w({ rating: 9 }), { title: show, finished: false }]);
    expect(all.map((t) => watchedID(t.title))).toEqual(["movie-949", "movie-438631", "tv-949"]);
    expect(all[0]).toMatchObject({ rating: 9, lastSeen: 1 });
  });
});

describe("the IMDb texts", () => {
  it("says what was watched", () => {
    expect(watchedText({ movies: 12, shows: 3, rated: 0 })).toBe("12 movies · 3 shows");
    expect(watchedText({ movies: 1, shows: 1, rated: 0 })).toBe("1 movie · 1 show");
    expect(watchedText({ movies: 0, shows: 2, rated: 0 })).toBe("2 shows");
    expect(watchedText({ movies: 0, shows: 0, rated: 0 })).toBe("None yet");
  });

  it("says how many are rated", () => {
    expect(ratedText({ movies: 12, shows: 3, rated: 9 })).toBe("9 of 15");
  });

  it("says when it was last synced", () => {
    const now = Date.UTC(2026, 11, 9, 12);
    expect(lastSyncedText({ loading: true, failed: false }, now)).toBe("Syncing…");
    expect(lastSyncedText({ loading: false, failed: false }, now)).toBe("Not yet");
    expect(lastSyncedText({ loading: false, failed: false, loadedAt: now - 30_000 }, now)).toBe("Just now");
    expect(lastSyncedText({ loading: false, failed: false, loadedAt: now - 5 * 60_000 }, now)).toBe("5 min ago");
    expect(lastSyncedText({ loading: false, failed: false, loadedAt: now - 3 * 3_600_000 }, now)).toBe("3 h ago");
    expect(lastSyncedText({ loading: false, failed: false, loadedAt: new Date(2026, 11, 1, 12).getTime() }, now, "en-US")).toBe("Dec 1");
    expect(lastSyncedText({ loading: false, failed: true }, now)).toBe("Couldn't reach IMDb");
    expect(lastSyncedText({ loading: false, failed: true, loadedAt: now - 5 * 60_000 }, now)).toBe("Couldn't reach IMDb (last: 5 min ago)");
  });
});
