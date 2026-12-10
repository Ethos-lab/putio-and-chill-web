import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CatalogItem } from "../api/tmdb";
import { memoryLocalStorage } from "./testStorage";

const heat: CatalogItem = { tmdbID: 949, kind: "movie", title: "Heat", year: 1995, posterPath: "/heat.jpg", backdropPath: null, overview: "Cops.", rating: 8 };
const dune: CatalogItem = { tmdbID: 438631, kind: "movie", title: "Dune", posterPath: "/dune.jpg" };
const severance: CatalogItem = { tmdbID: 95396, kind: "tv", title: "Severance" };

let store: Map<string, string>;
beforeEach(() => { vi.resetModules(); store = memoryLocalStorage(); });

describe("changesFromOldList", () => {
  it("reads the old list as saves long ago, in its order (newest first)", async () => {
    const { changesFromOldList } = await import("./myList");
    expect(changesFromOldList([heat, dune])).toEqual([
      { title: { tmdbID: 949, kind: "movie", title: "Heat", year: 1995, posterPath: "/heat.jpg" }, at: 2000, removed: false },
      { title: { tmdbID: 438631, kind: "movie", title: "Dune", posterPath: "/dune.jpg" }, at: 1000, removed: false },
    ]);
  });

  it("skips what isn't a title", async () => {
    const { changesFromOldList } = await import("./myList");
    expect(changesFromOldList("nope")).toEqual([]);
    expect(changesFromOldList([{ title: "x" }, heat]).map((c) => c.title.tmdbID)).toEqual([949]);
  });
});

describe("My List", () => {
  it("reads the old pc.mylist.v1 list once into the log", async () => {
    store.set("pc.mylist.v1", JSON.stringify([heat, dune]));
    const { myListItems, myListChanges } = await import("./myList");
    expect(myListItems().map((i) => i.title)).toEqual(["Heat", "Dune"]);
    expect(myListChanges().map((c) => c.at)).toEqual([2000, 1000]);
    expect(store.has("pc.mylist.v1")).toBe(false);
    expect(JSON.parse(store.get("pc.mylist.log.v1")!)).toHaveLength(2);
  });

  it("an existing log wins over an old list", async () => {
    store.set("pc.mylist.v1", JSON.stringify([heat]));
    store.set("pc.mylist.log.v1", JSON.stringify([{ title: { tmdbID: 438631, kind: "movie", title: "Dune" }, at: 5000, removed: false }]));
    const { myListItems } = await import("./myList");
    expect(myListItems().map((i) => i.title)).toEqual(["Dune"]);
  });

  it("toggling adds a dated save first, then a dated removal", async () => {
    const { myListItems, myListChanges, toggleMyList } = await import("./myList");
    toggleMyList(heat, 1_000_000);
    toggleMyList(severance, 2_000_000);
    expect(myListItems().map((i) => i.title)).toEqual(["Severance", "Heat"]);
    toggleMyList(heat, 3_000_000);
    expect(myListItems().map((i) => i.title)).toEqual(["Severance"]);
    expect(myListChanges()[0]).toEqual({ title: { tmdbID: 949, kind: "movie", title: "Heat", year: 1995, posterPath: "/heat.jpg" }, at: 3_000_000, removed: true });
    expect(JSON.parse(store.get("pc.mylist.log.v1")!)).toEqual(myListChanges());
  });

  it("a second toggle in the same millisecond still counts", async () => {
    const { myListItems, toggleMyList } = await import("./myList");
    toggleMyList(heat, 5000);
    toggleMyList(heat, 5000);
    expect(myListItems()).toEqual([]);
  });

  it("items are titles to open (no overview or rating kept)", async () => {
    const { myListItems, toggleMyList } = await import("./myList");
    toggleMyList(heat, 1);
    expect(myListItems()).toEqual([{ tmdbID: 949, kind: "movie", title: "Heat", year: 1995, posterPath: "/heat.jpg" }]);
  });

  it("replace puts a profile's log in place and tells listeners", async () => {
    const { myListItems, replaceMyList, subscribeMyList } = await import("./myList");
    const heard = vi.fn();
    const stop = subscribeMyList(heard);
    replaceMyList([{ title: { tmdbID: 95396, kind: "tv", title: "Severance" }, at: 10, removed: false }]);
    expect(myListItems().map((i) => i.title)).toEqual(["Severance"]);
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
    replaceMyList([]);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it("the same changes give the same items (a stable snapshot)", async () => {
    const { myListItems, toggleMyList } = await import("./myList");
    toggleMyList(heat, 1);
    expect(myListItems()).toBe(myListItems());
  });
});

describe("genre ids", () => {
  it("aren't saved with a title", async () => {
    const { toggleMyList, myListChanges } = await import("./myList");
    toggleMyList({ ...heat, genreIDs: [80, 18] }, 5000);
    expect(myListChanges()[0].title).toEqual({ tmdbID: 949, kind: "movie", title: "Heat", year: 1995, posterPath: "/heat.jpg" });
  });
});
