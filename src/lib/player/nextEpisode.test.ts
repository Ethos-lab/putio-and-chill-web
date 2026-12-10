import { describe, expect, it } from "vitest";
import { nextEpisode } from "./nextEpisode";

const ep = (id: number, e: number, source?: string, season = 1) => ({
  id, name: `${id}`, startFrom: 0, match: { tmdbID: 9, kind: "tv" as const, title: "Bluey", season, episode: e },
  ...(source ? { source: { kind: "jellyfin" as const, serverID: source, itemID: `${id}`, fileKey: "-1" } } : {}),
});
describe("next episode", () => {
  it("prefers the same source, then the best copy", () => {
    const cur = ep(-1, 2, "s1");
    const entries = [cur, ep(5, 3), ep(-2, 3, "s1"), ep(-3, 3, "s2")];
    expect(nextEpisode(entries, cur, (c) => c[0])?.id).toBe(-2);
    expect(nextEpisode([ep(5, 2), ep(6, 3), ep(-3, 3, "s2")], ep(5, 2), (c) => c[c.length - 1])?.id).toBe(6);
    expect(nextEpisode([ep(-1, 2, "s1"), ep(-3, 3, "s2"), ep(7, 3)], ep(-1, 2, "s1"), (c) => c.find((x) => x.id === 7))?.id).toBe(7);
  });
  it("two versions from the same source: best of those (native's largest resume), not the list's first", () => {
    const cur = ep(5, 2);
    const entries = [cur, ep(6, 3), ep(7, 3), ep(-3, 3, "s2")];
    const resume: Record<number, number> = { 6: 0, 7: 400, [-3]: 900 };
    const largest = (c: { id: number }[]) => [...c].sort((a, b) => resume[b.id]! - resume[a.id]!)[0] as never;
    expect(nextEpisode(entries, cur, largest)?.id).toBe(7);
  });
  it("the next season's first episode", () => {
    const cur = ep(1, 9);
    expect(nextEpisode([cur, ep(2, 1, undefined, 2), ep(3, 2, undefined, 2)], cur, (c) => c[0])?.id).toBe(2);
  });
  it("the next season's lowest episode, among all its copies", () => {
    const cur = ep(-1, 9, "s1");
    const entries = [cur, ep(3, 2, undefined, 2), ep(4, 1, undefined, 2), ep(-4, 1, "s1", 2), ep(-5, 3, "s1", 2)];
    expect(nextEpisode(entries, cur, (c) => c[0])?.id).toBe(-4);
  });
  it("none after the last episode, for a movie, or without a current entry", () => {
    expect(nextEpisode([ep(1, 1), ep(2, 2)], ep(2, 2), (c) => c[0])).toBeUndefined();
    const movie = { id: 1, name: "m", startFrom: 0, match: { tmdbID: 9, kind: "movie" as const, title: "M" } };
    expect(nextEpisode([movie, ep(2, 1)], movie, (c) => c[0])).toBeUndefined();
    expect(nextEpisode([ep(2, 1)], undefined, (c) => c[0])).toBeUndefined();
  });
  it("another show's episodes don't count", () => {
    const other = { ...ep(8, 3), match: { ...ep(8, 3).match, tmdbID: 10 } };
    expect(nextEpisode([ep(1, 2), other], ep(1, 2), (c) => c[0])).toBeUndefined();
  });
  it("falls back to the first copy when best picks none", () => {
    expect(nextEpisode([ep(-1, 2, "s1"), ep(-3, 3, "s2")], ep(-1, 2, "s1"), () => undefined)?.id).toBe(-3);
  });
});
