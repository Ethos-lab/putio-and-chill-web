import type { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryLocalStorage } from "./testStorage";
import { startSync } from "./imdbSync";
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
