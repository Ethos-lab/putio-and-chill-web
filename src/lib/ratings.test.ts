import { beforeEach, describe, expect, it, vi } from "vitest";
import { changedAt } from "./personChanges";
import { MAX_ASKS, markAsked, rate, ratingEntry, ratingFor, replaceRatings, setRatingSaver, wasAsked } from "./ratings";
import { memoryLocalStorage } from "./testStorage";

beforeEach(() => { memoryLocalStorage(); });

describe("rating a title", () => {
  it("saves 1–10 with a date and stamps the change", () => {
    expect(rate("m:949", 8, 1000)).toBe(true);
    expect(ratingEntry("m:949")).toEqual({ value: 8, at: 1000 });
    expect(ratingFor("m:949")).toBe(8);
    expect(changedAt().ratings).toBe(1000);
  });
  it("the same value again is no change; a newer one is dated after the last", () => {
    rate("m:949", 8, 1000);
    expect(rate("m:949", 8, 2000)).toBe(false);
    expect(rate("m:949", 9, 500)).toBe(true);
    expect(ratingEntry("m:949")).toEqual({ value: 9, at: 1001 });
  });
  it("a clear is a dated entry with no value", () => {
    rate("e:1396:1:2", 7, 1000);
    expect(rate("e:1396:1:2", null, 2000)).toBe(true);
    expect(ratingEntry("e:1396:1:2")).toEqual({ value: null, at: 2000 });
    expect(ratingFor("e:1396:1:2")).toBeUndefined();
    expect(rate("m:1", null, 1)).toBe(false);
  });
  it("refuses other values and keys", () => {
    for (const v of [0, 11, 7.5, Number.NaN]) expect(rate("m:949", v, 1)).toBe(false);
    expect(rate("nonsense", 5, 1)).toBe(false);
  });
  it("applying a profile replaces them without a stamp", () => {
    replaceRatings({ "m:603": { value: 10, at: 5 } });
    expect(ratingFor("m:603")).toBe(10);
    expect(changedAt().ratings).toBeUndefined();
  });
  it("garbage in storage never throws", () => {
    for (const raw of ["[]", "null", "5", "\"x\"", "{\"m:1\":3}", "{\"m:1\":{\"value\":99,\"at\":1}}", "{bad"]) {
      memoryLocalStorage({ "pc.ratings.v1": raw, "pc.ratingAsks.v1": raw });
      expect(ratingFor("m:1")).toBeUndefined();
      expect(wasAsked("p", "m:1")).toBe(false);
      expect(() => { rate("m:2", 4, 1); markAsked("p", "m:2"); }).not.toThrow();
      expect(ratingFor("m:2")).toBe(4);
      expect(wasAsked("p", "m:2")).toBe(true);
    }
  });
});

describe("asks", () => {
  it("per profile, the newest 500", () => {
    markAsked("p1", "m:1");
    expect(wasAsked("p1", "m:1")).toBe(true);
    expect(wasAsked("p2", "m:1")).toBe(false);
    for (let i = 2; i <= MAX_ASKS + 1; i++) markAsked("p1", `m:${i}`);
    expect(wasAsked("p1", "m:1")).toBe(false);
    expect(wasAsked("p1", `m:${MAX_ASKS + 1}`)).toBe(true);
  });
});

describe("saving soon after a rating", () => {
  it("asks the registered saver after a save or a remove, not after no change, a refusal or applying a profile", () => {
    const saver = vi.fn();
    const stop = setRatingSaver(saver);
    rate("m:949", 8, 1000);
    expect(saver).toHaveBeenCalledTimes(1);
    rate("m:949", 8, 2000);
    rate("nonsense", 5, 1);
    expect(saver).toHaveBeenCalledTimes(1);
    rate("m:949", null, 3000);
    expect(saver).toHaveBeenCalledTimes(2);
    replaceRatings({});
    expect(saver).toHaveBeenCalledTimes(2);
    stop();
    rate("m:949", 5, 4000);
    expect(saver).toHaveBeenCalledTimes(2);
  });
  it("a saver that throws never breaks rating", () => {
    const stop = setRatingSaver(() => { throw new Error("no"); });
    expect(rate("m:949", 8, 1000)).toBe(true);
    stop();
  });
});
