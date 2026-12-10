import { describe, expect, it } from "vitest";
import type { LibraryEntry } from "./library";
import { putioEntries, putioEpisodes, titleKeys } from "./putioMarks";
import { airedEpisodes, seasonMark, wholeSeasonInPutio } from "./transfers";

const match = (tmdbID: number, episode?: number) => ({ tmdbID, kind: "tv" as const, title: "T", confidence: 1, season: 1, episode });
const putio = (id: number, episode?: number): LibraryEntry => ({ id, name: `${id}.mkv`, startFrom: 0, match: match(1, episode) });
const plex = (id: number, episode?: number): LibraryEntry => ({
  id, name: `${id}.mkv`, startFrom: 0, match: match(1, episode), source: { kind: "plex", serverID: "s", ratingKey: String(id), fileKey: "k" },
});

describe("put.io-only marks", () => {
  it("title keys: put.io-only leaves media-server copies out; any-copy keeps them", () => {
    const entries = [plex(-1), { ...putio(2), match: match(7) }];
    expect([...titleKeys(entries, true)]).toEqual(["tv-7"]);
    expect([...titleKeys(entries, false)].sort()).toEqual(["tv-1", "tv-7"]);
  });

  it("a season held only on Plex has no In put.io mark and keeps Get season", () => {
    const aired = airedEpisodes(1, { episodeCount: 2, today: "2026-01-01" });
    const have = putioEpisodes([plex(-1, 1), plex(-2, 2)]);
    expect(have).toEqual([]);
    const whole = wholeSeasonInPutio(have, aired);
    expect(whole).toBe(false); // Get season and Versions show (!haveAll)
    expect(seasonMark([], [], 1, 1, whole)).toBeUndefined();
  });

  it("a season held in put.io counts", () => {
    expect(wholeSeasonInPutio(putioEpisodes([putio(1, 1), plex(-2, 2), putio(3, 2)]), [1, 2])).toBe(true);
  });

  it("Keep one version reads put.io's copies only", () => {
    expect(putioEntries([plex(-1), putio(2)]).map((e) => e.id)).toEqual([2]);
  });
});
