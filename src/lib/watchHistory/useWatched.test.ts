import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryLocalStorage } from "../testStorage";

beforeEach(() => { vi.resetModules(); memoryLocalStorage(); vi.stubEnv("VITE_TMDB_TOKEN", "test-token"); });

describe("readWatched", () => {
  it("counts a Seen it mark at once", async () => {
    const { library } = await import("../library");
    const { readWatched } = await import("./useWatched");
    expect(readWatched().seen.has("tv-12")).toBe(false);
    library.markTitleSeen("t:12", 1_800_000_000_000);
    expect(readWatched().seen.has("tv-12")).toBe(true);
  });
});
