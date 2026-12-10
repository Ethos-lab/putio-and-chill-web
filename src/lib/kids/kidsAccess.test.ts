import { describe, expect, it } from "vitest";
import type { AgeRating } from "./ageRating";
import type { RatingAnswer, TitleRef } from "./certifications";
import { itemRef, kidsAccess, kidsChecking, kidsVisible, matchRef } from "./kidsAccess";

const us = (certification: string): AgeRating => ({ certification, country: "US" });
/** 1 PG, 2 PG-13, 3 known without a rating, 4 not known yet, 5 NR, 6 can't be looked up (no lookup, or it failed). */
const known: Record<number, RatingAnswer> = {
  1: { known: true, rating: us("PG") },
  2: { known: true, rating: us("PG-13") },
  3: { known: true },
  5: { known: true, rating: us("NR") },
  6: { known: false, unavailable: true },
};
const answer = (ref: TitleRef): RatingAnswer => known[ref.tmdbID] ?? { known: false };
const movie = (tmdbID: number): TitleRef => ({ tmdbID, kind: "movie" });

describe("kidsAccess", () => {
  it("allows everything outside a Kids profile", () => {
    expect(kidsAccess(movie(2), undefined, answer)).toBe("allowed");
    expect(kidsAccess(undefined, undefined, answer)).toBe("allowed");
  });

  it("goes by the rating for a child of 8", () => {
    expect(kidsAccess(movie(1), 8, answer)).toBe("allowed");
    expect(kidsAccess(movie(2), 8, answer)).toBe("hidden");
    expect(kidsAccess(movie(4), 8, answer)).toBe("checking");
    expect(kidsAccess(movie(3), 8, answer)).toBe("hidden");
    expect(kidsAccess(movie(5), 8, answer)).toBe("hidden");
    expect(kidsAccess(undefined, 8, answer)).toBe("hidden");
  });

  it("fails closed at age 0 (an unreadable Kids entry)", () => {
    expect(kidsAccess(movie(1), 0, answer)).toBe("hidden");
  });
});

describe("kidsVisible and kidsChecking", () => {
  const ids = [4, 1, 2, 3, 5, 1];

  it("keeps only allowed titles, in order", () => {
    expect(kidsVisible(ids, (id) => movie(id), 8, answer)).toEqual([1, 1]);
    expect(kidsVisible([1, 2], () => undefined, 8, answer)).toEqual([]);
  });

  it("keeps everything outside a Kids profile", () => {
    expect(kidsVisible(ids, (id) => movie(id), undefined, answer)).toEqual(ids);
  });

  it("is checking while any rating is unknown, and never outside a Kids profile", () => {
    expect(kidsChecking(ids, (id) => movie(id), 8, answer)).toBe(true);
    expect(kidsChecking([1, 2, 3], (id) => movie(id), 8, answer)).toBe(false);
    expect(kidsChecking([1, 2], () => undefined, 8, answer)).toBe(false);
    expect(kidsChecking([4], (id) => movie(id), undefined, answer)).toBe(false);
    expect(kidsChecking([], (id: number) => movie(id), 8, answer)).toBe(false);
  });
});

describe("a rating that can't be looked up", () => {
  it("is hidden rather than checking, so a list shows its empty text instead of loading forever", () => {
    expect(kidsAccess(movie(6), 8, answer)).toBe("hidden");
    expect(kidsVisible([6, 1], (id) => movie(id), 8, answer)).toEqual([1]);
    expect(kidsChecking([6], (id) => movie(id), 8, answer)).toBe(false);
    expect(kidsChecking([6, 4], (id) => movie(id), 8, answer)).toBe(true);
  });
});

describe("refs", () => {
  it("takes a title's or a file's match; an unmatched file has none", () => {
    const show = { tmdbID: 7, kind: "tv" as const, title: "x" };
    const episode = { tmdbID: 7, kind: "tv" as const, season: 1, episode: 2, title: "x" };
    const unmatched = { tmdbID: 0, kind: "movie" as const, title: "x" };
    expect(itemRef(show)).toEqual({ tmdbID: 7, kind: "tv" });
    expect(matchRef(episode)).toEqual({ tmdbID: 7, kind: "tv" });
    expect(matchRef(undefined)).toBeUndefined();
    expect(matchRef(unmatched)).toBeUndefined();
  });
});
