import { describe, expect, it } from "vitest";
import type { LibraryEntry } from "./library";
import { countEpisodes, episodeCopyKey } from "./episodeCount";

const ep = (id: number, season: number | undefined, episode: number | undefined, source?: string): LibraryEntry => ({
  id, name: `${id}.mkv`, startFrom: 0, match: { tmdbID: 82728, kind: "tv", title: "Bluey", season, episode },
  ...(source ? { source: { kind: "jellyfin" as const, serverID: source, itemID: `${id}`, fileKey: String(id) } } : {}),
});

describe("countEpisodes", () => {
  it("two copies of one episode, on put.io and a media server, count once", () => {
    expect(countEpisodes([ep(5, 1, 1), ep(-7, 1, 1, "jf")])).toBe(1);
  });
  it("Bluey in fake mode: E01 in two qualities on put.io, E02 and E03 on Jellyfin, E04 on Plex, is 4 episodes", () => {
    expect(countEpisodes([ep(1, 1, 1), ep(2, 1, 1), ep(-2, 1, 2, "jf"), ep(-3, 1, 3, "jf"), ep(-4, 1, 4, "px")])).toBe(4);
  });
  it("the same episode number in another season is another episode", () => {
    expect(countEpisodes([ep(1, 1, 1), ep(2, 2, 1)])).toBe(2);
  });
  it("a file without an episode number counts as itself", () => {
    expect(countEpisodes([ep(1, 1, undefined), ep(2, 1, undefined), ep(3, undefined, 4), ep(4, 1, 4)])).toBe(4);
  });
  it("the copy key is the season and episode, else the file id", () => {
    expect(episodeCopyKey(ep(5, 2, 3))).toBe(episodeCopyKey(ep(-9, 2, 3, "jf")));
    expect(episodeCopyKey(ep(5, undefined, 3))).not.toBe(episodeCopyKey(ep(6, undefined, 3)));
  });
});
