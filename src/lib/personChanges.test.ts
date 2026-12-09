import { beforeEach, describe, expect, it } from "vitest";
import { changedAt, resetChanges, stampChange } from "./personChanges";
import { memoryLocalStorage } from "./testStorage";

let store: Map<string, string>;
beforeEach(() => { store = memoryLocalStorage(); });

describe("person changes", () => {
  it("starts with nothing changed", () => {
    expect(changedAt()).toEqual({});
  });

  it("keeps when each part last changed, in pc.person.changedAt.v1", () => {
    stampChange("settings", 1000);
    stampChange("searches", 2000);
    stampChange("settings", 3000);
    expect(changedAt()).toEqual({ settings: 3000, searches: 2000 });
    expect(JSON.parse(store.get("pc.person.changedAt.v1")!)).toEqual({ settings: 3000, searches: 2000 });
  });

  it("stamps now by default", () => {
    const before = Date.now();
    stampChange("imdb");
    expect(changedAt().imdb).toBeGreaterThanOrEqual(before);
  });

  it("reset forgets every stamp", () => {
    stampChange("imdb", 5);
    resetChanges();
    expect(changedAt()).toEqual({});
    expect(store.has("pc.person.changedAt.v1")).toBe(false);
  });

  it("ignores what isn't a time", () => {
    store.set("pc.person.changedAt.v1", JSON.stringify({ settings: "soon", searches: 7, other: 1 }));
    expect(changedAt()).toEqual({ searches: 7 });
  });
});
