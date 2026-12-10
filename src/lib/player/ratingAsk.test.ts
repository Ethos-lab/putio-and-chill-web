import { describe, expect, it } from "vitest";
import { HOLD_MAX_MS, heldFor, onClose, reachedWatchedThisPlay, shouldAskToRate, titleLine, validIMDbID, playedNow } from "./ratingAsk";

const base = { sawWatched: false, duration: 3600, startedAt: 0, watchedBefore: false };

describe("did this play reach watched?", () => {
  it("the session saw it, or the close is past the point", () => {
    expect(reachedWatchedThisPlay({ ...base, sawWatched: true, position: 100 })).toBe(true);
    expect(reachedWatchedThisPlay({ ...base, position: 3240 })).toBe(true);
    expect(reachedWatchedThisPlay({ ...base, position: 3239 })).toBe(false);
  });
  it("a found credits start lowers the point", () => {
    expect(reachedWatchedThisPlay({ ...base, position: 3000, creditsStart: 2900 })).toBe(true);
  });
  it("a title watched before counts only when this play started before the point", () => {
    expect(reachedWatchedThisPlay({ ...base, position: 3500, watchedBefore: true, startedAt: 3300 })).toBe(false);
    expect(reachedWatchedThisPlay({ ...base, position: 3500, watchedBefore: true, startedAt: 100 })).toBe(true);
  });
  it("an unknown length never counts unless the session saw it", () => {
    expect(reachedWatchedThisPlay({ ...base, duration: 0, position: 10 })).toBe(false);
  });
});

describe("the close", () => {
  it("next starting holds the newest finished; otherwise asks once", () => {
    expect(onClose("b", "a", true)).toEqual({ hold: "b" });
    expect(onClose(undefined, "a", true)).toEqual({ hold: "a" });
    expect(onClose("b", "a", false)).toEqual({ ask: "b" });
    expect(onClose(undefined, "a", false)).toEqual({ ask: "a" });
    expect(onClose(undefined, undefined, false)).toEqual({});
  });
  it("a held title goes only to the same show, within 30 minutes", () => {
    const held = { title: "a", show: 1, at: 0 };
    expect(heldFor(held, 1, HOLD_MAX_MS - 1)).toBe("a");
    expect(heldFor(held, 1, HOLD_MAX_MS)).toBeUndefined();
    expect(heldFor(held, 2, 10)).toBeUndefined();
    expect(heldFor({ title: "a", at: 0 }, undefined, 10)).toBeUndefined();
  });
});

describe("asking", () => {
  it("only when on, unrated, not asked before, for the same profile", () => {
    const ok = { askForRating: true, hasEntry: false, asked: false, sameProfile: true };
    expect(shouldAskToRate(ok)).toBe(true);
    expect(shouldAskToRate({ ...ok, askForRating: false })).toBe(false);
    expect(shouldAskToRate({ ...ok, hasEntry: true })).toBe(false);
    expect(shouldAskToRate({ ...ok, asked: true })).toBe(false);
    expect(shouldAskToRate({ ...ok, sameProfile: false })).toBe(false);
  });
  it("the title line", () => {
    expect(titleLine("Dune")).toBe("Dune");
    expect(titleLine("Severance", 2, 4, "Woe's Hollow")).toBe("Severance · S2 E4 · Woe's Hollow");
    expect(titleLine("Severance", 2, 4, "")).toBe("Severance · S2 E4");
  });
});

describe("the IMDb id", () => {
  it("only tt and digits goes into the link", () => {
    expect(validIMDbID("tt0944947")).toBe(true);
    for (const bad of ["", "tt", "nm123", "tt12x", "tt1/../x", "https://x", " tt1"]) expect(validIMDbID(bad)).toBe(false);
    expect(validIMDbID(undefined)).toBe(false);
  });
});

describe("what the close reads", () => {
  it("a live element is read as it is", () => {
    expect(playedNow({ duration: 420, currentTime: 100 }, { position: 50, duration: 420 })).toEqual({ position: 100, duration: 420 });
  });
  it("a torn-down element (no length, position 0) falls back to the last known", () => {
    for (const el of [{ duration: Number.NaN, currentTime: 0 }, { duration: 0, currentTime: 0 }, null]) {
      expect(playedNow(el, { position: 380, duration: 420 })).toEqual({ position: 380, duration: 420 });
    }
  });
  it("a rewatch closed past the point asks even when the element is gone", () => {
    const { position, duration } = playedNow({ duration: Number.NaN, currentTime: 0 }, { position: 380, duration: 420 });
    expect(reachedWatchedThisPlay({ sawWatched: false, position, duration, creditsStart: undefined, startedAt: 0, watchedBefore: true })).toBe(true);
  });
});
