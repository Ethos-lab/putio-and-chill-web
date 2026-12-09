import { describe, expect, it } from "vitest";
import { ageRating } from "./ageRating";
import { birthYears, kidsAllows, minimumAge } from "./kidsFilter";

const age = (code: string, country: string) => minimumAge(ageRating(code, country));

describe("minimumAge", () => {
  it("reads the country tables", () => {
    const cases: [string, string, number][] = [
      ["US", "G", 0], ["US", "PG", 8], ["US", "PG-13", 13], ["US", "R", 17], ["US", "NC-17", 18],
      ["US", "TV-Y", 0], ["US", "TV-Y7", 7], ["US", "TV-PG", 8], ["US", "TV-14", 14], ["US", "TV-MA", 17],
      ["GB", "U", 0], ["GB", "PG", 8], ["GB", "12A", 12], ["GB", "15", 15], ["GB", "R18", 18],
      ["AU", "M", 15], ["AU", "MA15+", 15], ["AU", "R18+", 18], ["FR", "TP", 0], ["FR", "16", 16],
      ["NL", "AL", 0], ["NL", "9", 9], ["CA", "14A", 14], ["CA", "R", 18],
      ["IE", "PG", 8], ["NZ", "M", 16], ["ES", "A", 0], ["IT", "T", 0], ["BR", "L", 0], ["JP", "G", 0],
      ["SE", "Btl", 0], ["DK", "A", 0], ["NO", "A", 0], ["IN", "U/A", 12], ["IN", "UA", 12], ["IN", "A", 18], ["KR", "ALL", 0],
    ];
    for (const [country, code, expected] of cases) expect(age(code, country), `${country} ${code}`).toBe(expected);
  });
  it("any other code goes by its first run of digits", () => {
    expect(age("FSK 12", "DE")).toBe(12);
    expect(age("16+", "DE")).toBe(16);
    expect(age("0", "DE")).toBe(0);
    expect(age("pg-13", "us")).toBe(13);
    expect(age("TV-Y7-FV", "US")).toBe(7);
    expect(age("R13", "NZ")).toBe(13);
    expect(age("VM14", "IT")).toBe(14);
    expect(age("PG12", "JP")).toBe(12);
    expect(age("15A", "IE")).toBe(15);
    expect(age("7", "ES")).toBe(7);
  });
  it("unknown codes have no age", () => {
    expect(age("L", "XX")).toBeUndefined();
    expect(age("A", "IT")).toBeUndefined();
    expect(age("Banana", "US")).toBeUndefined();
    expect(age("constructor", "US")).toBeUndefined();
    expect(minimumAge({ certification: "G", country: "constructor" })).toBeUndefined();
  });
  it("unrated is never allowed", () => {
    for (const code of ["NR", "Unrated", "", "  ", "Not Rated", "Banned"]) {
      const r = ageRating(code, "US");
      expect(minimumAge(r)).toBeUndefined();
      expect(kidsAllows(r, 17)).toBe(false);
    }
  });
});

describe("kidsAllows", () => {
  it("allows from the minimum age", () => {
    const pg = ageRating("PG", "US");
    expect(kidsAllows(pg, 8)).toBe(true);
    expect(kidsAllows(pg, 7)).toBe(false);
    expect(kidsAllows(undefined, 17)).toBe(false);
    expect(kidsAllows(ageRating("PG", "XX"), 17)).toBe(false);
  });
});

describe("birthYears", () => {
  it("goes back seventeen years", () => {
    const years = birthYears(new Date(2026, 11, 9).getTime());
    expect(years[0]).toBe(2026);
    expect(years.at(-1)).toBe(2009);
    expect(years).toHaveLength(18);
  });
});
