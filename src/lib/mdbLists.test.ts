import { describe, expect, it } from "vitest";
import type { MDBList } from "../api/mdblist";
import { isAboutRips, listsFor, PAGE_CHARTS, ROW_CHARTS } from "./mdbLists";

describe("MDBList rules", () => {
  it("rows and pages show native's charts", () => {
    expect(ROW_CHARTS).toEqual(["justwatch-streaming-charts", "trending", "anticipated"]);
    expect(PAGE_CHARTS).toEqual(["most-watched-week", "popular", "moviemeter", "most-watched", "streaming-charts"]);
  });

  it.each(["Latest 4K REMUX Releases", "Dolby Vision P7-FEL", "Latest Blu-ray Releases", "Best WEB-DL"])("%s is about rips", (name) => {
    expect(isAboutRips(name)).toBe(true);
  });

  it.each(["Netflix Shows", "Ripley", "Felicity", "Christmas Movies", "Latest 4K Movies"])("%s isn't", (name) => {
    expect(isAboutRips(name)).toBe(false);
  });

  it("keeps lists of the kind or of none, with titles, and never rips (name or summary)", () => {
    const list = (id: number, extra: Partial<MDBList>): MDBList => ({ id, name: `L${id}`, owner: "o", count: 5, ...extra });
    const lists = [
      list(1, { kind: "movie" }), list(2, { kind: "tv" }), list(3, {}), list(4, { kind: "movie", count: 0 }),
      list(5, { name: "Latest 4K REMUX Releases" }), list(6, { summary: "The best Blu-ray releases" }),
    ];
    expect(listsFor("movie", lists).map((l) => l.id)).toEqual([1, 3]);
    expect(listsFor("tv", lists).map((l) => l.id)).toEqual([2, 3]);
  });
});
