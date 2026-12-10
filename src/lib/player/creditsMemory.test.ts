import { beforeEach, describe, expect, it } from "vitest";
import { memoryLocalStorage } from "../testStorage";
import { learnedLength, recordCreditsSample } from "./creditsMemory";

beforeEach(() => { memoryLocalStorage(); });

describe("credits memory", () => {
  it("needs two samples and gives their median", () => {
    recordCreditsSample(1, 2330, 2400);
    expect(learnedLength(1)).toBeUndefined();
    recordCreditsSample(1, 2310, 2400);
    expect(learnedLength(1)).toBe(80);
    recordCreditsSample(1, 2340, 2400);
    expect(learnedLength(1)).toBe(70);
  });
  it("keeps only stops 10 s to min(5%, 150 s) before the end", () => {
    recordCreditsSample(2, 2395, 2400);
    recordCreditsSample(2, 2200, 2400);
    recordCreditsSample(2, 6900, 7200);
    expect(learnedLength(2)).toBeUndefined();
  });
  it("keeps the last six per show", () => {
    for (const p of [2390, 2390, 2300, 2300, 2300, 2300, 2300]) recordCreditsSample(3, p, 2400);
    expect(learnedLength(3)).toBe(100);
  });
  it("a damaged store reads as empty and never throws", () => {
    for (const bad of ["null", "garbage{", "[1,2]", "5", '{"1":"x","2":null,"3":{"a":1},"4":[1,"a",null]}']) {
      memoryLocalStorage({ "pc.creditsSamples.v1": bad });
      expect(learnedLength(1)).toBeUndefined();
      expect(learnedLength(4)).toBeUndefined();
      expect(() => recordCreditsSample(1, 2330, 2400)).not.toThrow();
      recordCreditsSample(1, 2310, 2400);
      expect(learnedLength(1)).toBe(80);
    }
  });
});
