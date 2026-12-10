import { beforeEach, describe, expect, it, vi } from "vitest";
import { lastSourceError, searchReleases } from "../api/sources";
import { SourceError, type SourceProvider } from "../api/sources/types";
import { cachedChapters, fileChapters } from "./player/chapters";
import { learnedLength, recordCreditsSample } from "./player/creditsMemory";
import { introCache, introKey } from "./player/introCache";
import { myListChanges, toggleMyList } from "./myList";
import { markAsked, rate } from "./ratings";
import { noteSearch, recentSearches } from "./recentSearches";
import { loadSettings, updateSettings } from "./settings";
import { accountEpoch, forgetAccount, leaveAccount, setLeaveAccount } from "./signOut";
import { APPLIED_KEY } from "./profiles/appliedRecord";
import { pendingTransfers, savePendingTransfers } from "./smartGet";
import { memoryLocalStorage } from "./testStorage";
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
    await fileChapters({ id: 5, name: "x.avi" }, async () => "u");
    expect(cachedChapters(5)).toEqual([]);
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
    expect(cachedChapters(5)).toBeUndefined();
  });

  it("keeps the media servers, their sign-ins and their library entries with their watch state", async () => {
    const { library } = await import("./library");
    const { mediaServers } = await import("./mediaServers/store");
    const { serverWrites } = await import("./mediaServers/storeWrites");
    serverWrites(mediaServers).addJellyfin({ serverID: "s1", name: "Home", address: "http://192.168.1.20:8096", userID: "u", userName: "a" }, "TOKEN");
    const deps = { search: async () => [], details: async () => undefined };
    await (await library.sources()).applySource("jf:s1", { items: [{ entry: { id: -10, name: "a.mkv", startFrom: 0, source: { kind: "jellyfin", serverID: "s1", itemID: "a", fileKey: "-20480" } }, progress: { seconds: 600, played: false, lastPlayedAt: 1000 } }], complete: true }, deps, 2000);
    expect(library.position(-10)).toMatchObject({ seconds: 600 });
    forgetAccount();
    expect(library.entries.map((e) => e.id)).toEqual([-10]);
    expect(library.position(-10)).toMatchObject({ seconds: 600 });
    expect(library.sourceStatus("jf:s1")).toMatchObject({ readAt: 2000 });
    expect(localStorage.getItem("pc.mediaServers.v1")).toContain("s1");
    expect(mediaServers.secret("jellyfin.s1")).toBe("TOKEN");
  });

  it("with another profile's record and no profile code loaded, its media-server positions don't stay (the defaults)", async () => {
    const { library } = await import("./library");
    const deps = { search: async () => [], details: async () => undefined };
    await (await library.sources()).applySource("jf:s1", { items: [{ entry: { id: -10, name: "a.mkv", startFrom: 0, source: { kind: "jellyfin", serverID: "s1", itemID: "a", fileKey: "-20480" } }, progress: { seconds: 600, played: false, lastPlayedAt: 1000 } }], complete: true }, deps, 2000);
    expect(library.position(-10)).toMatchObject({ seconds: 600 });
    localStorage.setItem(APPLIED_KEY, JSON.stringify({ account: "1", id: "kid", isMain: false, isKids: true }));
    forgetAccount();
    expect(library.position(-10)).toBeUndefined();
    expect(library.entries.map((e) => e.id)).toEqual([-10]);
  });

  it("forgets the MDBList key, the person's own", () => {
    updateSettings({ mdblistKey: "test-key" });
    expect(loadSettings().mdblistKey).toBe("test-key");
    forgetAccount();
    expect(loadSettings().mdblistKey).toBeNull();
    expect(localStorage.getItem("pc.settings.v1") ?? "").not.toContain("test-key");
  });

  it("forgets the ratings and the asked-about lists", () => {
    rate("m:949", 8);
    markAsked("p1", "m:949");
    forgetAccount();
    expect(localStorage.getItem("pc.ratings.v1")).toBeNull();
    expect(localStorage.getItem("pc.ratingAsks.v1")).toBeNull();
  });

  it("forgets the intro times and the learned credits lengths (a viewing history)", () => {
    introCache().store({ start: 10, end: 60 }, introKey(1396, 1, 2), Date.now());
    recordCreditsSample(1396, 2900, 3000);
    recordCreditsSample(1396, 2905, 3000);
    expect(learnedLength(1396)).toBeDefined();
    expect(introCache().fresh(introKey(1396, 1, 2), Date.now())).toEqual({ start: 10, end: 60 });
    forgetAccount();
    expect(learnedLength(1396)).toBeUndefined();
    expect(introCache().fresh(introKey(1396, 1, 2), Date.now())).toBeUndefined();
    expect(localStorage.getItem("pc.introTimes.v1")).toBeNull();
    expect(localStorage.getItem("pc.creditsSamples.v1")).toBeNull();
  });

  it("forgets the IMDb watch history and the ratings index", () => {
    localStorage.setItem("pc.watchHistory.v1", "{}");
    localStorage.setItem("pc.imdbRatings.v1", "{}");
    forgetAccount();
    expect(localStorage.getItem("pc.watchHistory.v1")).toBeNull();
    expect(localStorage.getItem("pc.imdbRatings.v1")).toBeNull();
  });

  it("forgets the person: My List and recent searches too", () => {
    toggleMyList({ tmdbID: 949, kind: "movie", title: "Heat" });
    noteSearch("heat");
    forgetAccount();
    expect(myListChanges()).toEqual([]);
    expect(recentSearches()).toEqual([]);
  });

  it("forgets the profile copies also when the profile code never loaded (the deleted-here memory stays)", () => {
    const now = Date.now();
    memoryLocalStorage({
      "pc.profiles.42.v1": JSON.stringify({ profiles: ["{}"], savedAt: {}, deleted: { gone: now - 1000 }, missingOnce: [], photoUnsent: [] }),
      "pc.profile.active.42": "sara",
      "pc.profile.unclaimed.42": "1",
      "pc.profile.mainUnsent.42": "{}",
      [APPLIED_KEY]: JSON.stringify({ account: "42", id: "sara", isMain: false, isKids: false }),
    });
    forgetAccount();
    expect(JSON.parse(localStorage.getItem("pc.profiles.42.v1")!).profiles).toEqual([]);
    expect(JSON.parse(localStorage.getItem("pc.profiles.42.v1")!).deleted).toEqual({ gone: now - 1000 });
    for (const key of ["pc.profile.active.42", "pc.profile.unclaimed.42", "pc.profile.mainUnsent.42", APPLIED_KEY]) expect(localStorage.getItem(key)).toBeNull();
  });

  it("accountEpoch moves on at every sign-out, so a player still closing saves nothing into the next account", () => {
    const before = accountEpoch();
    forgetAccount();
    expect(accountEpoch()).toBe(before + 1);
  });

  it("leaveAccount runs the profiles' leave while it's registered, and never throws", async () => {
    const order: string[] = [];
    const remove = setLeaveAccount(async () => { order.push("leave"); return true; });
    expect(await leaveAccount()).toBe(true);
    remove();
    expect(await leaveAccount()).toBe(true);
    expect(order).toEqual(["leave"]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const failing = setLeaveAccount(async () => { throw new Error("put.io is unreachable"); });
    await expect(leaveAccount()).resolves.toBe(true);
    expect(warn).toHaveBeenCalled();
    failing();
    warn.mockRestore();
  });

  it("a Kids profile without the PIN can't sign out, unless put.io dropped the sign-in", async () => {
    const forced: boolean[] = [];
    const remove = setLeaveAccount(async (force) => { forced.push(force); return force; });
    expect(await leaveAccount()).toBe(false);
    expect(await leaveAccount({ force: true })).toBe(true);
    expect(forced).toEqual([false, true]);
    remove();
    // The profile code isn't loaded: the applied record decides (fails closed).
    localStorage.setItem(APPLIED_KEY, JSON.stringify({ account: "42", id: "k", isMain: false, isKids: true }));
    expect(await leaveAccount()).toBe(false);
    expect(await leaveAccount({ force: true })).toBe(true);
    localStorage.setItem(APPLIED_KEY, JSON.stringify({ account: "42", id: "s", isMain: false, isKids: false }));
    expect(await leaveAccount()).toBe(true);
  });
});
