import { beforeEach, describe, expect, it } from "vitest";
import { clearIMDbRatings, imdbRatingFor, writeIMDbRatings } from "./imdbRatings";
import { memoryLocalStorage } from "./testStorage";

// The module keeps what it read: forget it with each fresh storage.
beforeEach(() => { memoryLocalStorage(); clearIMDbRatings(); });

describe("the IMDb ratings index", () => {
  it("answers for the user it was written for only", () => {
    writeIMDbRatings("u1", { "movie-949": 8 });
    expect(imdbRatingFor("u1", "movie", 949)).toBe(8);
    expect(imdbRatingFor("u2", "movie", 949)).toBeUndefined();
    expect(imdbRatingFor(undefined, "movie", 949)).toBeUndefined();
    expect(imdbRatingFor("u1", "tv", 949)).toBeUndefined();
  });

  it("is forgotten", () => {
    writeIMDbRatings("u1", { "movie-949": 8 });
    clearIMDbRatings();
    expect(imdbRatingFor("u1", "movie", 949)).toBeUndefined();
  });
});
