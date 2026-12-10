import { describe, expect, it } from "vitest";
import type { CatalogItem } from "../api/tmdb";
import { afterRefilter, blastNote, choose, discoverQuery, initialSurprise, itemKey, moodByID, present, refilter, roll, rollBlast, seenItKey, surpriseSeen, surpriseText, type DiscoverPage } from "./surprise";
import type { WatchedTitle } from "./watchHistory/watched";

const movie = (id: number, backdrop = true): CatalogItem => ({ tmdbID: id, kind: "movie", title: `M${id}`, backdropPath: backdrop ? `/${id}.jpg` : null });
const pages = (byPage: Record<number, CatalogItem[]>, totalPages: number) => {
  const asked: number[] = [];
  const load = async (page: number): Promise<DiscoverPage> => {
    asked.push(page);
    return { items: byPage[page] ?? [], totalPages };
  };
  return { load, asked };
};
/** Always the first choice. */
const first = () => 0;

describe("discoverQuery", () => {
  it("asks for well-rated, well-voted titles, popular first", () => {
    expect(discoverQuery("movie", moodByID("anything"), 3)).toEqual({
      sort_by: "popularity.desc", "vote_average.gte": "6.5", "vote_count.gte": "500", page: "3",
    });
  });

  it("ORs the mood's genres, which differ for movies and TV", () => {
    expect(discoverQuery("movie", moodByID("thrill"), 1).with_genres).toBe("53|28");
    expect(discoverQuery("tv", moodByID("thrill"), 1).with_genres).toBe("10759|80");
    expect(discoverQuery("tv", moodByID("scare"), 1).with_genres).toBe("9648");
  });

  it("falls back to Anything for an unknown mood", () => {
    expect(moodByID("nope").id).toBe("anything");
    expect(moodByID(null).id).toBe("anything");
  });
});

describe("roll", () => {
  it("picks from a random page among the first ten", async () => {
    const { load, asked } = pages({ 1: [movie(1)], 8: [movie(80), movie(81)] }, 40);
    const state = await roll(initialSurprise, load, (n) => (n === 10 ? 7 : n - 1));
    expect(asked).toEqual([1, 8]);
    expect(state.pick?.tmdbID).toBe(81);
    expect(state.alternatives.map((i) => i.tmdbID)).toEqual([80]);
  });

  it("stays on page 1 when another page fails or is empty", async () => {
    const load = async (page: number): Promise<DiscoverPage> => {
      if (page > 1) throw new Error("TMDB 500");
      return { items: [movie(1)], totalPages: 5 };
    };
    expect((await roll(initialSurprise, load, (n) => n - 1)).pick?.tmdbID).toBe(1);
  });

  it("avoids recent picks while there are others", async () => {
    const { load } = pages({ 1: [movie(1), movie(2)] }, 1);
    const once = await roll(initialSurprise, load, first);
    const twice = await roll(once, load, first);
    expect([once.pick?.tmdbID, twice.pick?.tmdbID]).toEqual([1, 2]);
    // Everything was seen: repeats are allowed again.
    expect((await roll(twice, load, first)).pick).toBeDefined();
  });

  it("offers up to six alternatives with artwork, never the pick", async () => {
    const pool = [movie(1), movie(2, false), ...Array.from({ length: 10 }, (_, i) => movie(10 + i))];
    const { load } = pages({ 1: pool }, 1);
    const state = await roll(initialSurprise, load, first);
    expect(state.alternatives).toHaveLength(6);
    expect(state.alternatives.some((i) => i.tmdbID === 1 || i.tmdbID === 2)).toBe(false);
  });

  it("says when nothing matched", async () => {
    const { load } = pages({}, 0);
    const state = await roll(initialSurprise, load, first);
    expect(state.empty).toBe(true);
    expect(state.pick).toBeUndefined();
  });

  it("remembers only the last twenty picks", async () => {
    let state = initialSurprise;
    const { load } = pages({ 1: Array.from({ length: 30 }, (_, i) => movie(i)) }, 1);
    for (let i = 0; i < 25; i++) state = await roll(state, load, first);
    expect(state.recent).toHaveLength(20);
    expect(state.recent.at(-1)).toBe(itemKey(state.pick!));
  });
});

describe("roll with admit (a Kids profile)", () => {
  it("picks only from what admit lets through, and says so when nothing is left", async () => {
    const { load } = pages({ 1: [movie(1), movie(2), movie(3)] }, 1);
    const admitted: number[][] = [];
    const state = await roll(initialSurprise, load, first, async (items) => { admitted.push(items.map((i) => i.tmdbID)); return items.filter((i) => i.tmdbID === 2); });
    expect(admitted).toEqual([[1, 2, 3]]);
    expect(state.pick?.tmdbID).toBe(2);
    expect(state.alternatives).toEqual([]);
    const none = await roll(initialSurprise, load, first, async () => []);
    expect(none).toMatchObject({ pick: undefined, empty: true });
  });
});

describe("choose", () => {
  it("swaps an alternative with the pick", async () => {
    const { load } = pages({ 1: [movie(1), movie(2), movie(3)] }, 1);
    const state = await roll(initialSurprise, load, first);
    const next = choose(state, state.alternatives[0]);
    expect(next.pick?.tmdbID).toBe(state.alternatives[0].tmdbID);
    expect(next.alternatives[0].tmdbID).toBe(1);
    expect(next.recent.at(-1)).toBe(itemKey(next.pick!));
  });

  it("ignores titles that aren't alternatives", async () => {
    const { load } = pages({ 1: [movie(1), movie(2)] }, 1);
    const state = await roll(initialSurprise, load, first);
    expect(choose(state, movie(99))).toBe(state);
  });
});

const ids = (items: { tmdbID: number }[]) => items.map((i) => i.tmdbID);
/** Answers the given values in turn, then 0. */
const seq = (...values: number[]) => () => values.shift() ?? 0;

describe("seen titles (Surprise Me)", () => {
  it("never makes the first roll", async () => {
    const { load } = pages({ 1: [movie(1), movie(2), movie(3), movie(4)] }, 1);
    const state = await roll(initialSurprise, load, first, undefined, new Set(["movie-1", "movie-2"]));
    expect(state.pick?.tmdbID).toBe(3);
    expect(ids(state.alternatives)).toEqual([4]);
  });

  it("tries up to three random pages for something unseen", async () => {
    const found = pages({ 1: [movie(1)], 2: [movie(2)], 3: [movie(3)], 4: [movie(4)] }, 4);
    const state = await roll(initialSurprise, found.load, seq(1, 2, 3), undefined, new Set(["movie-1", "movie-2", "movie-3"]));
    expect(found.asked).toEqual([1, 2, 3, 4]);
    expect(state.pick?.tmdbID).toBe(4);

    const none = pages({ 1: [movie(1)], 2: [movie(2)], 3: [movie(3)], 4: [movie(4)] }, 4);
    const nothing = await roll(initialSurprise, none.load, seq(1, 2, 3), undefined, new Set(["movie-1", "movie-2", "movie-3", "movie-4"]));
    expect(none.asked).toEqual([1, 2, 3, 4]);
    expect(nothing.empty).toBe(true);
  });

  it("stops at a random page with nothing on it (native)", async () => {
    const run = pages({ 1: [movie(1)], 2: [] }, 4);
    const state = await roll(initialSurprise, run.load, seq(1, 2, 3), undefined, new Set(["movie-1"]));
    expect(run.asked).toEqual([1, 2]);
    expect(state.empty).toBe(true);
  });

  it("keeps page 1's unseen titles when a later page is all seen or fails", async () => {
    const run = pages({ 1: [movie(1), movie(2)], 2: [movie(3)], 3: [movie(4)] }, 3);
    const state = await roll(initialSurprise, run.load, seq(1, 2, 0), undefined, new Set(["movie-3", "movie-4"]));
    expect(run.asked).toEqual([1, 2, 3]);
    expect(ids([state.pick!, ...state.alternatives]).sort()).toEqual([1, 2]);
    const failing = async (page: number): Promise<DiscoverPage> => {
      if (page > 1) throw new Error("down");
      return { items: [movie(1), movie(2)], totalPages: 3 };
    };
    expect((await roll(initialSurprise, failing, seq(1), undefined, new Set(["movie-2"]))).pick?.tmdbID).toBe(1);
  });

  it("keeps trying while page 1 had nothing unseen and a page fails", async () => {
    let calls = 0;
    const load = async (page: number): Promise<DiscoverPage> => {
      calls++;
      if (page === 1) return { items: [movie(1)], totalPages: 5 };
      if (page === 2) throw new Error("down");
      return { items: [movie(9)], totalPages: 5 };
    };
    const state = await roll(initialSurprise, load, seq(1, 2), undefined, new Set(["movie-1"]));
    expect(state.pick?.tmdbID).toBe(9);
    expect(calls).toBe(3);
  });

  it("resets the Blast flags", async () => {
    const { load } = pages({ 1: [movie(1)] }, 1);
    const state = await roll({ ...initialSurprise, blast: true, knowsNothing: true }, load, first);
    expect(state).toMatchObject({ blast: false, knowsNothing: false });
  });

  it("keeps what wasn't shown in reserve", () => {
    const all = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((id) => movie(id, id !== 5));
    const state = present(initialSurprise, all, [], first);
    expect(state.pick?.tmdbID).toBe(1);
    expect(ids(state.alternatives)).toEqual([2, 3, 4, 6, 7, 8]);
    expect(ids(state.reserve)).toEqual([5, 9]);
  });

  it("replaces a seen pick with the first alternative and tops the alternatives up from the reserve", () => {
    const all = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((id) => movie(id, id !== 5));
    const after = refilter(present(initialSurprise, all, [], first), new Set(["movie-1", "movie-3"]));
    expect(after.pick?.tmdbID).toBe(2);
    expect(ids(after.alternatives)).toEqual([4, 6, 7, 8, 9]);
    expect(ids(after.reserve)).toEqual([5]);
  });

  it("takes the next pick from the reserve when no alternative is left", () => {
    const state = present(initialSurprise, [movie(1), movie(2, false)], [], first);
    expect(ids(state.reserve)).toEqual([2]);
    const after = refilter(state, new Set(["movie-1"]));
    expect(after.pick?.tmdbID).toBe(2);
    expect(after.reserve).toEqual([]);
    expect(after.recent).toEqual(["movie-1", "movie-2"]);
  });

  it("keeps the pick and drops seen alternatives", () => {
    const state = present(initialSurprise, [movie(1), movie(2), movie(3)], [], first);
    const after = refilter(state, new Set(["movie-2"]));
    expect(after.pick?.tmdbID).toBe(1);
    expect(ids(after.alternatives)).toEqual([3]);
  });

  it("goes empty when everything was seen, and changes nothing when nothing shown was", () => {
    const state = present(initialSurprise, [movie(1), movie(2)], [], first);
    expect(refilter(state, new Set(["movie-1", "movie-2"])).empty).toBe(true);
    expect(refilter(state, new Set(["movie-9"]))).toBe(state);
  });

  it("avoids recent picks and goes empty with nothing to show", () => {
    const state = present({ ...initialSurprise, recent: ["movie-1"] }, [movie(1), movie(2)], [], first);
    expect(state.pick?.tmdbID).toBe(2);
    expect(present(initialSurprise, [], [], first)).toMatchObject({ empty: true, pick: undefined });
    expect(refilter(initialSurprise, new Set(["movie-1"]))).toBe(initialSurprise);
  });
});

describe("Blast from the Past", () => {
  const now = Date.UTC(2026, 5, 15);
  const YEAR = 365 * 24 * 60 * 60_000;
  const seen = (id: number, extra: Partial<WatchedTitle> = {}, genreIDs = [18]): WatchedTitle =>
    ({ title: { ...movie(id), genreIDs }, finished: true, ...extra });
  const watched: WatchedTitle[] = [
    seen(1, { rating: 9, lastSeen: now - 2 * YEAR }),       // a favorite
    seen(2, { rating: 5, lastSeen: now - 2 * YEAR }),       // not loved
    seen(3),                                                // unrated, undated: a favorite
    seen(4, { rating: 8, lastSeen: now - 30 * 86_400_000 }), // seen lately
    seen(5, { finished: false }),                           // only started
    { title: { tmdbID: 6, kind: "tv", title: "S6", backdropPath: "/6.jpg", genreIDs: [18] }, finished: true },
  ];

  it("picks a favorite, offering the other matches", async () => {
    const state = await rollBlast(initialSurprise, watched, moodByID("anything"), "movie", now, first);
    expect(state.pick?.tmdbID).toBe(1);
    expect(ids(state.alternatives)).toEqual([3, 2, 4]);
    expect(state.blast).toBe(true);
  });

  it("keeps to the mood's genres", async () => {
    const thriller = seen(7, { rating: 8, lastSeen: now - 3 * YEAR }, [53]);
    const state = await rollBlast(initialSurprise, [...watched, thriller], moodByID("thrill"), "movie", now, first);
    expect(state.pick?.tmdbID).toBe(7);
    expect(state.alternatives).toEqual([]);
  });

  it("falls back to every match when none is a favorite", async () => {
    const state = await rollBlast(initialSurprise, [seen(2, { rating: 5, lastSeen: now - 2 * YEAR }), seen(4, { rating: 8, lastSeen: now - 1000 })], moodByID("anything"), "movie", now, first);
    expect(state.pick?.tmdbID).toBe(2);
    expect(ids(state.alternatives)).toEqual([4]);
  });

  it("uses the series when asked for them", async () => {
    const state = await rollBlast(initialSurprise, watched, moodByID("anything"), "tv", now, first);
    expect(state.pick?.tmdbID).toBe(6);
  });

  it("knows nothing when nothing was watched; fits nothing is another message", async () => {
    const none = await rollBlast(initialSurprise, [], moodByID("anything"), "movie", now, first);
    expect(none).toMatchObject({ empty: true, knowsNothing: true });
    const unfitting = await rollBlast(initialSurprise, watched, moodByID("scare"), "movie", now, first);
    expect(unfitting).toMatchObject({ empty: true, knowsNothing: false });
  });

  it("is never refiltered", async () => {
    const state = await rollBlast(initialSurprise, watched, moodByID("anything"), "movie", now, first);
    expect(refilter(state, new Set(["movie-1"]))).toBe(state);
  });

  it("narrows with admit", async () => {
    const state = await rollBlast(initialSurprise, watched, moodByID("anything"), "movie", now, first, async (items) => items.filter((i) => i.tmdbID !== 1));
    expect(state.pick?.tmdbID).toBe(3);
  });

  it("says why it's offered", () => {
    const t = movie(1);
    expect(blastNote({ title: t, finished: true, rating: 8, lastSeen: Date.UTC(2021, 6, 1) })).toBe("You rated it 8 in 2021");
    expect(blastNote({ title: t, finished: true, rating: 8 })).toBe("You rated it 8");
    expect(blastNote({ title: t, finished: true, lastSeen: Date.UTC(2019, 6, 1) })).toBe("You watched it in 2019");
    expect(blastNote({ title: t, finished: true })).toBe("You've seen it");
    expect(blastNote(undefined)).toBeUndefined();
  });
});

describe("surpriseSeen", () => {
  it("is what was watched, marked watched or rated; an episode counts for its show", () => {
    const seenSet = surpriseSeen([{ title: movie(1), finished: false }], {
      "m:2": { watched: true, at: 1 }, "m:3": { watched: false, at: 2 }, "e:1396:1:2": { watched: true, at: 3 }, "t:95396": { watched: true, at: 4 },
    }, { "m:4": { value: 7, at: 5 }, "m:5": { value: null, at: 6 }, "e:100:1:1": { value: 9, at: 7 } });
    expect([...seenSet].sort()).toEqual(["movie-1", "movie-2", "movie-4", "tv-100", "tv-1396", "tv-95396"]);
  });
});

describe("seenItKey", () => {
  it("is the whole show for a series, the movie for a film", () => {
    expect(seenItKey({ kind: "tv", tmdbID: 1396 })).toBe("t:1396");
    expect(seenItKey({ kind: "movie", tmdbID: 949 })).toBe("m:949");
  });
});

describe("afterRefilter", () => {
  const shown = { ...initialSurprise, pick: movie(1), alternatives: [movie(2)], reserve: [] };
  it("rerolls when the last shown pick goes", () => {
    expect(afterRefilter({ ...shown, alternatives: [] }, new Set(["movie-1"]))).toBe("reroll");
  });
  it("gives the next state when something is left", () => {
    const next = afterRefilter(shown, new Set(["movie-1"]));
    expect(next).not.toBe("reroll");
    expect(next !== "reroll" && next.pick?.tmdbID).toBe(2);
  });
  it("does not reroll with no pick to begin with", () => {
    expect(afterRefilter(initialSurprise, new Set(["movie-1"]))).toBe(initialSurprise);
  });
});

describe("surpriseText", () => {
  it("speaks for Surprise Me", () => {
    expect(surpriseText("surprise", { knowsNothing: false })).toEqual({
      eyebrow: "SURPRISE ME", label: "TONIGHT'S PICK · ", watch: "Watch This",
      emptyTitle: "Nothing matched that mood", emptyDetail: "Try another mood or switch between movies and series.",
    });
  });

  it("speaks for Blast from the Past", () => {
    expect(surpriseText("blast", { knowsNothing: false })).toMatchObject({
      eyebrow: "BLAST FROM THE PAST", label: "FROM YOUR PAST · ", watch: "Watch Again",
      emptyTitle: "Nothing you've watched fits that mood", emptyDetail: "Try another mood or switch between movies and series.",
    });
    expect(surpriseText("blast", { knowsNothing: true })).toMatchObject({
      emptyTitle: "Nothing watched yet",
      emptyDetail: "Blast from the past picks from what you've watched: your IMDb ratings and check-ins (connect your IMDb profile in Settings, with ratings public) and what you've played here.",
    });
  });
});
