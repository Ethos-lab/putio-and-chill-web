import { describe, expect, it } from "vitest";
import { runSync, type SyncDeps } from "./sync";

function deps() {
  const log: string[] = [];
  const d: SyncDeps = {
    history: {
      configure: (link) => { log.push(`configure ${link}`); },
      load: async (_p, _s, o) => { log.push(`load ${o?.force ? "forced" : "plain"}`); },
    },
    played: () => [],
    seen: () => [],
    invalidate: async (force) => { log.push(`watchlist ${force ? "forced" : "stale only"}`); },
  };
  return { d, log };
}

describe("runSync", () => {
  it("configures, loads, then refreshes a stale watchlist", async () => {
    const { d, log } = deps();
    await runSync("https://www.imdb.com/user/ur1/", false, d);
    expect(log).toEqual(["configure https://www.imdb.com/user/ur1/", "load plain", "watchlist stale only"]);
  });

  it("Sync Now forces both", async () => {
    const { d, log } = deps();
    await runSync("https://www.imdb.com/user/ur1/", true, d);
    expect(log).toEqual(["configure https://www.imdb.com/user/ur1/", "load forced", "watchlist forced"]);
  });

  it("without a link only what's played here is looked at", async () => {
    const { d, log } = deps();
    await runSync(null, false, d);
    expect(log).toEqual(["configure null", "load plain"]);
  });
});
