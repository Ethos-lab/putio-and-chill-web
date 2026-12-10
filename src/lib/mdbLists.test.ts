import { describe, expect, it } from "vitest";
import type { MDBList } from "../api/mdblist";
import { isAboutRips, isMDBChart, listDetail, listHeadingDetail, listsFor, listsPageSections, PAGE_CHARTS, rankChange, ROW_CHARTS, rowLists } from "./mdbLists";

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

describe("rows", () => {
  it("shows a rank's movement, nothing when it stayed", () => {
    expect(rankChange(5)).toEqual({ text: "▲5", label: "Up 5", tone: "up" });
    expect(rankChange(-2)).toEqual({ text: "▼2", label: "Down 2", tone: "down" });
    expect(rankChange(0)).toBeUndefined();
    expect(rankChange(undefined)).toBeUndefined();
  });

  it("the Lists row: the first ten popular and the first ten curated, each once", () => {
    const l = (id: number): MDBList => ({ id, name: `L${id}`, owner: "o", count: 3 });
    const popular = Array.from({ length: 12 }, (_, i) => l(i + 1));
    const curated = [l(1), l(50), l(51)];
    expect(rowLists("movie", popular, curated).map((x) => x.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 50, 51]);
  });

  it("the Lists row is empty when this kind has no lists", () => {
    const tv: MDBList = { id: 1, name: "T", owner: "o", count: 3, kind: "tv" };
    expect(rowLists("movie", [tv], [])).toEqual([]);
    expect(rowLists("movie", [], [])).toEqual([]);
  });

  it("describes a list", () => {
    expect(listDetail({ owner: "giladg2", count: 60 })).toBe("by giladg2 · 60 titles");
    expect(listDetail({ owner: "", count: 1 })).toBe("1 title");
  });
});

describe("pages", () => {
  const l = (id: number, extra: Partial<MDBList> = {}): MDBList => ({ id, name: `L${id}`, owner: "o", count: 3, ...extra });

  it("the lists page: popular, then curated, for the kind", () => {
    expect(listsPageSections("tv", [l(1, { kind: "tv" }), l(2, { kind: "movie" })], [l(3)])).toEqual([
      { title: "Popular Lists", lists: [l(1, { kind: "tv" })] },
      { title: "Curated", lists: [l(3)] },
    ]);
    expect(listsPageSections("tv", [], [])).toEqual([]);
  });

  it("a list's heading: owner and count; a Kids profile counts only what it can see, once all is loaded", () => {
    expect(listHeadingDetail(l(1, { owner: "giladg2", count: 60 }), { active: false, complete: false, shown: 0 })).toBe("by giladg2 · 60 titles");
    expect(listHeadingDetail(l(1, { owner: "giladg2", count: 60 }), { active: true, complete: false, shown: 12 })).toBe("by giladg2");
    expect(listHeadingDetail(l(1, { owner: "giladg2", count: 60 }), { active: true, complete: true, shown: 12 })).toBe("by giladg2 · 12 titles");
    expect(listHeadingDetail(undefined, { active: false, complete: false, shown: 0 })).toBeUndefined();
  });

  it("knows MDBList's charts", () => {
    expect(isMDBChart("trending")).toBe(true);
    expect(isMDBChart("nope")).toBe(false);
    expect(isMDBChart(undefined)).toBe(false);
  });
});
