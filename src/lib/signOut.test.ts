import { beforeEach, describe, expect, it, vi } from "vitest";
import { lastSourceError, searchReleases } from "../api/sources";
import { SourceError, type SourceProvider } from "../api/sources/types";
import { myListChanges, toggleMyList } from "./myList";
import { noteSearch, recentSearches } from "./recentSearches";
import { accountEpoch, forgetAccount, leaveAccount, setLeaveAccount } from "./signOut";
import { pendingTransfers, savePendingTransfers } from "./smartGet";
import { seedReplaced, versionsReplaced } from "./versionReplaceRun";

beforeEach(() => {
  const store = new Map<string, string>();
  globalThis.localStorage = {
    getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k), clear: () => store.clear(), key: () => null, length: 0,
  } as Storage;
});

describe("forgetAccount (sign-out)", () => {
  it("clears the downloads sent from here and the sources' last errors, and keeps per-account Keep one version records", async () => {
    savePendingTransfers([{ transferID: 1, tmdbID: 2, kind: "movie", title: "Dune", releaseName: "Dune.1080p", addedAt: 0 }]);
    seedReplaced("acct", [1], [1]);
    const down: SourceProvider = { id: "down", releases: async () => { throw new SourceError("down", "didn't answer"); } };
    await searchReleases({ kind: "text", text: "Dune" }, [down], { checkFiles: false });
    expect(lastSourceError("down")).toBe("down didn't answer.");

    forgetAccount();

    expect(pendingTransfers()).toEqual([]);
    expect(localStorage.getItem("pc.transfers.v1")).toBeNull();
    expect(lastSourceError("down")).toBeUndefined();
    expect(versionsReplaced("acct")).toEqual([1]);
  });

  it("forgets the person: My List and recent searches too", () => {
    toggleMyList({ tmdbID: 949, kind: "movie", title: "Heat" });
    noteSearch("heat");
    forgetAccount();
    expect(myListChanges()).toEqual([]);
    expect(recentSearches()).toEqual([]);
  });

  it("accountEpoch moves on at every sign-out, so a player still closing saves nothing into the next account", () => {
    const before = accountEpoch();
    forgetAccount();
    expect(accountEpoch()).toBe(before + 1);
  });

  it("leaveAccount runs the profiles' leave while it's registered, and never throws", async () => {
    const order: string[] = [];
    const remove = setLeaveAccount(async () => { order.push("leave"); });
    await leaveAccount();
    remove();
    await leaveAccount();
    expect(order).toEqual(["leave"]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const failing = setLeaveAccount(async () => { throw new Error("put.io is unreachable"); });
    await expect(leaveAccount()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    failing();
    warn.mockRestore();
  });
});
