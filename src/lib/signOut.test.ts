import { beforeEach, describe, expect, it } from "vitest";
import { lastSourceError, searchReleases } from "../api/sources";
import { SourceError, type SourceProvider } from "../api/sources/types";
import { forgetAccount } from "./signOut";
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
});
