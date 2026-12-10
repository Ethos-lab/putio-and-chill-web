import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RatingTitle } from "../lib/player/ratingAsk";
import { cancelPlayerClose, currentRatingPrompt, dismissRating, dropHeldRating, playerClosed } from "./ratingPrompt";

const ep = (n: number): RatingTitle => ({ key: `e:1:1:${n}`, titleLine: `Show · S1 E${n}`, profileID: "p", tmdbID: 1, kind: "tv", season: 1, episode: n });
beforeEach(() => { vi.useFakeTimers(); dismissRating(); dropHeldRating(); });
afterEach(() => { vi.useRealTimers(); });

describe("the rating prompt", () => {
  it("a close asks on the next tick", () => {
    playerClosed(10, { finished: ep(1), show: 1, nextStarting: false, now: 0 });
    expect(currentRatingPrompt()).toBeUndefined();
    vi.runAllTimers();
    expect(currentRatingPrompt()?.title.key).toBe("e:1:1:1");
  });
  it("a remount of the same player (StrictMode) cancels the close", () => {
    playerClosed(10, { finished: ep(1), show: 1, nextStarting: false, now: 0 });
    cancelPlayerClose(10);
    vi.runAllTimers();
    expect(currentRatingPrompt()).toBeUndefined();
  });
  it("autoplay holds the finished episode; the last close asks about the newest", () => {
    playerClosed(10, { finished: ep(1), show: 1, nextStarting: true, now: 0 });
    vi.runAllTimers();
    expect(currentRatingPrompt()).toBeUndefined();
    playerClosed(11, { show: 1, nextStarting: false, now: 1000 });
    vi.runAllTimers();
    expect(currentRatingPrompt()?.title.key).toBe("e:1:1:1");
  });
  it("the hold is measured when the next player opened, not when it closed", () => {
    playerClosed(10, { finished: ep(1), show: 1, nextStarting: true, now: 0 });
    vi.runAllTimers();
    // Episode 2 played for 35 minutes and stopped before its watched point.
    playerClosed(11, { show: 1, nextStarting: false, openedAt: 100, now: 35 * 60_000 });
    vi.runAllTimers();
    expect(currentRatingPrompt()?.title.key).toBe("e:1:1:1");
  });
  it("a hold older than 30 minutes when the next player opened, or for another show, is not asked", () => {
    playerClosed(10, { finished: ep(1), show: 1, nextStarting: true, now: 0 });
    vi.runAllTimers();
    playerClosed(11, { show: 1, nextStarting: false, openedAt: 1_800_000, now: 1_900_000 });
    vi.runAllTimers();
    expect(currentRatingPrompt()).toBeUndefined();
    playerClosed(12, { finished: ep(1), show: 1, nextStarting: true, now: 0 });
    vi.runAllTimers();
    playerClosed(13, { show: 2, nextStarting: false, openedAt: 10, now: 10 });
    vi.runAllTimers();
    expect(currentRatingPrompt()).toBeUndefined();
  });
  it("a next player whose show is missing releases the held title: it is asked then", () => {
    playerClosed(10, { finished: ep(1), show: 1, nextStarting: true, now: 0 });
    vi.runAllTimers();
    playerClosed(11, { show: undefined, nextStarting: false, openedAt: 10, now: 20 });
    vi.runAllTimers();
    expect(currentRatingPrompt()?.title.key).toBe("e:1:1:1");
  });
  it("a release respects the age limit too", () => {
    playerClosed(10, { finished: ep(1), show: 1, nextStarting: true, now: 0 });
    vi.runAllTimers();
    playerClosed(11, { show: undefined, nextStarting: false, openedAt: 1_800_000, now: 1_800_010 });
    vi.runAllTimers();
    expect(currentRatingPrompt()).toBeUndefined();
  });
});
