import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryLocalStorage } from "./testStorage";

let store: Map<string, string>;
beforeEach(() => { vi.resetModules(); store = memoryLocalStorage(); });

describe("recent searches", () => {
  it("reads what earlier builds saved", async () => {
    store.set("pc.search.recent.v1", JSON.stringify(["heat", "dune"]));
    const { recentSearches } = await import("./recentSearches");
    expect(recentSearches()).toEqual(["heat", "dune"]);
  });

  it("puts a search first, once, keeps 8 and stamps the change", async () => {
    const { noteSearch, recentSearches } = await import("./recentSearches");
    const { changedAt } = await import("./personChanges");
    for (const q of ["a", "b", "c", "d", "e", "f", "g", "h", "i"]) noteSearch(q);
    noteSearch("c");
    expect(recentSearches()).toEqual(["c", "i", "h", "g", "f", "e", "d", "b"]);
    expect(JSON.parse(store.get("pc.search.recent.v1")!)).toEqual(recentSearches());
    expect(changedAt().searches).toBeTypeOf("number");
  });

  it("an empty search or the same first one changes nothing", async () => {
    const { noteSearch, recentSearches } = await import("./recentSearches");
    const { changedAt, resetChanges } = await import("./personChanges");
    noteSearch("heat");
    resetChanges();
    noteSearch("  ");
    noteSearch("heat");
    expect(recentSearches()).toEqual(["heat"]);
    expect(changedAt().searches).toBeUndefined();
  });

  it("replace sets the list without a stamp and tells listeners", async () => {
    const { replaceRecentSearches, recentSearches, subscribeRecentSearches } = await import("./recentSearches");
    const { changedAt } = await import("./personChanges");
    const heard = vi.fn();
    subscribeRecentSearches(heard);
    replaceRecentSearches(["x", "y"]);
    expect(recentSearches()).toEqual(["x", "y"]);
    expect(changedAt()).toEqual({});
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
