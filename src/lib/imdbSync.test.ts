import type { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryLocalStorage } from "./testStorage";
import { SYNC_EVERY_MS, scheduleSync, startSync } from "./imdbSync";
import { forgetAccount } from "./signOut";

const queryClient = {} as QueryClient;

beforeEach(() => { memoryLocalStorage(); });

describe("startSync", () => {
  it("syncs when nothing changed while the chunk arrived", async () => {
    const syncIMDb = vi.fn(async () => {});
    await startSync("https://www.imdb.com/user/ur7000001/", queryClient, async () => ({ syncIMDb }));
    expect(syncIMDb).toHaveBeenCalledTimes(1);
  });

  it("does not run after a sign-out that happened while the chunk was loading", async () => {
    const syncIMDb = vi.fn(async () => {});
    let arrive!: () => void;
    const loading = new Promise<{ syncIMDb: typeof syncIMDb }>((resolve) => { arrive = () => resolve({ syncIMDb }); });
    const run = startSync("https://www.imdb.com/user/ur7000001/", queryClient, () => loading);
    forgetAccount();
    arrive();
    await run;
    expect(syncIMDb).not.toHaveBeenCalled();
  });
});

describe("scheduleSync", () => {
  it("runs at once, every 15 minutes while visible, and when the tab becomes visible; cleanup stops it", () => {
    const run = vi.fn();
    let tick = () => {}; let onVisible = () => {}; let cleared = false; let removed = false;
    const doc = { visibilityState: "visible", addEventListener: (_t: "visibilitychange", f: () => void) => { onVisible = f; }, removeEventListener: () => { removed = true; } };
    const stop = scheduleSync(run, { setInterval: (f, ms) => { expect(ms).toBe(SYNC_EVERY_MS); tick = f; return 1; }, clearInterval: () => { cleared = true; }, doc });
    expect(run).toHaveBeenCalledTimes(1);
    tick();
    expect(run).toHaveBeenCalledTimes(2);
    onVisible();
    expect(run).toHaveBeenCalledTimes(3);
    doc.visibilityState = "hidden";
    tick(); onVisible();
    expect(run).toHaveBeenCalledTimes(3);
    stop();
    expect(cleared && removed).toBe(true);
  });
});
