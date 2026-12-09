import { describe, expect, it } from "vitest";
import { ageRating, movieAgeRating, ratingCountries, regionOf, showAgeRating, type ReleaseDatesRaw } from "./ageRating";

const rel = (iso: string, ...r: [number, string][]): NonNullable<ReleaseDatesRaw["results"]> => [
  { iso_3166_1: iso, release_dates: r.map(([type, certification]) => ({ type, certification })) },
];

describe("regionOf", () => {
  it("reads the region of a language tag", () => {
    expect(regionOf("en-GB")).toBe("GB");
    expect(regionOf("pt_br")).toBe("BR");
    expect(regionOf("fr")).toBeUndefined();
    expect(regionOf(undefined)).toBeUndefined();
  });
});

describe("ratingCountries", () => {
  it("is the region, then US, without repeats", () => {
    expect(ratingCountries("gb")).toEqual(["GB", "US"]);
    expect(ratingCountries("US")).toEqual(["US"]);
    expect(ratingCountries(undefined)).toEqual(["US"]);
  });
});

describe("movieAgeRating", () => {
  it("prefers theatrical, then limited, then any", () => {
    const us = (...r: [number, string][]) => movieAgeRating({ results: rel("US", ...r) }, "US");
    expect(us([4, "PG"], [2, "PG-13"], [3, "R"])).toEqual({ certification: "R", country: "US" });
    expect(us([4, "PG"], [2, "PG-13"])).toEqual({ certification: "PG-13", country: "US" });
    expect(us([5, "PG"])).toEqual({ certification: "PG", country: "US" });
    expect(us([3, " "], [4, "PG"])).toEqual({ certification: "PG", country: "US" });
  });
  it("picks GB type 3 over GB type 4, then US when GB is empty", () => {
    const raw = {
      results: [...rel("GB", [4, "15"], [3, "12A"]), ...rel("US", [3, "PG-13"]), ...rel("FR", [3, ""])],
    };
    expect(movieAgeRating(raw, "GB")).toEqual({ certification: "12A", country: "GB" });
    expect(movieAgeRating(raw, "gb")).toEqual({ certification: "12A", country: "GB" });
    expect(movieAgeRating(raw, "FR")).toEqual({ certification: "PG-13", country: "US" });
    expect(movieAgeRating(raw, undefined)).toEqual({ certification: "PG-13", country: "US" });
    expect(movieAgeRating({ results: rel("DE", [3, "12"]) }, "JP")).toBeUndefined();
    expect(movieAgeRating(undefined, "US")).toBeUndefined();
  });
  it("upper-cases country codes", () => {
    expect(movieAgeRating({ results: rel("us", [3, " PG "]) }, "US")).toEqual({ certification: "PG", country: "US" });
  });
});

describe("showAgeRating", () => {
  const raw = { results: [{ iso_3166_1: "DE", rating: "12" }, { iso_3166_1: "US", rating: "TV-14" }, { iso_3166_1: "NL", rating: "" }] };
  it("uses the region, else the US", () => {
    expect(showAgeRating(raw, "DE")).toEqual({ certification: "12", country: "DE" });
    expect(showAgeRating(raw, "JP")).toEqual({ certification: "TV-14", country: "US" });
    expect(showAgeRating(raw, "NL")).toEqual({ certification: "TV-14", country: "US" });
  });
  it("ignores an empty US rating", () => {
    expect(showAgeRating({ results: [{ iso_3166_1: "US", rating: "" }] }, "US")).toBeUndefined();
    expect(showAgeRating(undefined, "US")).toBeUndefined();
  });
});

describe("ageRating", () => {
  it("trims the certification and upper-cases the country", () => {
    expect(ageRating(" PG-13 ", "us")).toEqual({ certification: "PG-13", country: "US" });
  });
});
