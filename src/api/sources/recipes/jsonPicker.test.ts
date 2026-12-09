import { describe, expect, it } from "vitest";
import { pickItems, pickNumber, pickString } from "./jsonPicker";

describe("jsonPicker", () => {
  const root = { data: { movies: [{ title: "Dune", year: 2021, torrents: [{ quality: "1080p", seeds: "12" }, { quality: "2160p", seeds: 3 }] }] } };
  it("steps into lists and reaches the parent", () => {
    const items = pickItems(root, "data.movies[].torrents[]");
    expect(items).toHaveLength(2);
    expect(pickString(items[0], "parent.title")).toBe("Dune");
    expect(pickNumber(items[0], "seeds")).toBe(12);
    expect(pickNumber(items[1], "parent.year")).toBe(2021);
  });
  it("nested lists keep their own parent", () => {
    const r = JSON.parse('{"data":{"movies":[{"title":"A","year":2020,"torrents":[{"q":"720p"},{"q":"1080p"}]},{"title":"B","torrents":[{"q":"2160p"}]},{"title":"C"}]}}');
    const items = pickItems(r, "data.movies[].torrents[]");
    expect(items.map((i) => pickString(i, "q"))).toEqual(["720p", "1080p", "2160p"]);
    expect(items.map((i) => pickString(i, "parent.title"))).toEqual(["A", "A", "B"]);
    expect(pickNumber(items[0], "parent.year")).toBe(2020);
    expect(pickNumber(items[2], "parent.year")).toBeUndefined();
  });
  it("no path: the root list", () => {
    expect(pickItems([{ a: 1 }, { a: 2 }], undefined)).toHaveLength(2);
    expect(pickItems({ a: 1 }, undefined)).toHaveLength(1);
  });
  it("top-level list and indexes", () => {
    const items = pickItems(JSON.parse('[{"name":["a.mkv"],"size":[123]},{"name":["b.nfo"],"size":["45"],"seeders":"523","x":null}]'), undefined);
    expect(items).toHaveLength(2);
    expect(pickString(items[0], "name[0]")).toBe("a.mkv");
    expect(pickNumber(items[0], "size[0]")).toBe(123);
    expect(pickNumber(items[1], "size[0]")).toBe(45);
    expect(pickNumber(items[1], "seeders")).toBe(523);
    expect(pickString(items[1], "x")).toBeUndefined();
    expect(pickString(items[1], "missing.deeper")).toBeUndefined();
  });
  it("missing keys give nothing", () => {
    expect(pickItems({}, "data.movies[]")).toEqual([]);
    expect(pickItems({ torrents: null }, "torrents[]")).toEqual([]);
    expect(pickItems({ status: "ok" }, "data.movies[].torrents[]")).toEqual([]);
    expect(pickString({ value: {} }, "a.b")).toBeUndefined();
  });
  it("indexes", () => {
    expect(pickString({ value: { name: ["x.mkv"] } }, "name[0]")).toBe("x.mkv");
    expect(pickString({ value: { name: ["x.mkv"] } }, "name[1]")).toBeUndefined();
  });
  it("strings from booleans and numbers; numbers not from booleans", () => {
    const item = { value: { a: true, n: 7 } };
    expect(pickString(item, "a")).toBe("true");
    expect(pickString(item, "n")).toBe("7");
    expect(pickNumber(item, "a")).toBeUndefined();
  });
});
