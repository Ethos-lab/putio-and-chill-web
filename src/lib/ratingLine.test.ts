import { describe, expect, it } from "vitest";
import { ratingLine } from "./ratingLine";

describe("ratingLine", () => {
  it("a rated movie shows only its own rating", () => {
    expect(ratingLine({ isMovie: true, mine: 8, imdb: 7, watched: true })).toEqual({ mine: 8, rate: false });
  });
  it("an unrated watched movie shows the IMDb rating and Rate", () => {
    expect(ratingLine({ isMovie: true, imdb: 7, watched: true })).toEqual({ imdb: 7, rate: true });
  });
  it("an unwatched movie with an IMDb rating shows just that", () => {
    expect(ratingLine({ isMovie: true, imdb: 7, watched: false })).toEqual({ imdb: 7, rate: false });
  });
  it("a show shows only the IMDb rating, never Rate or its own", () => {
    expect(ratingLine({ isMovie: false, mine: 9, imdb: 7, watched: true })).toEqual({ imdb: 7, rate: false });
    expect(ratingLine({ isMovie: false, watched: true })).toEqual({ rate: false });
  });
});
