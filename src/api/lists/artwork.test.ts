import { describe, expect, it } from "vitest";
import type { CatalogItem } from "../tmdb";
import { ARTWORK_EVERY_MS, refreshWatchlistArtwork, type ArtworkDeps } from "./artwork";
import type { ListTitle } from "./titles";

const now = Date.UTC(2026, 11, 9, 12);
const t = (imdbID: string): ListTitle => ({ kind: "movie", title: imdbID, imdbID, source: "imdb" });
const item = (tmdbID: number, year: number, posterPath?: string): CatalogItem => ({ tmdbID, kind: "movie", title: `T${tmdbID}`, year, posterPath });

function deps(known: Record<string, CatalogItem | null>, options: { lastRun?: number; fail?: string[] } = {}) {
  const asked: string[] = [];
  const replaced: string[] = [];
  let ranAt: number | undefined;
  const d: ArtworkDeps = {
    known: (x) => known[x.imdbID!],
    lookUp: async (x) => { asked.push(x.imdbID!); if (options.fail?.includes(x.imdbID!)) throw new Error("TMDB 503"); return item(1, 2026, "/new.jpg"); },
    replace: (x) => { replaced.push(x.imdbID!); },
    now: () => now,
    lastRun: () => options.lastRun,
    ran: (at) => { ranAt = at; },
  };
  return { d, asked, replaced, ran: () => ranAt };
}

describe("refreshWatchlistArtwork", () => {
  it("looks again only at recent titles and ones without a poster", async () => {
    const { d, asked, replaced, ran } = deps({ tt1: item(1, 2026, "/a.jpg"), tt2: item(2, 2000), tt3: item(3, 2000, "/c.jpg"), tt4: null });
    expect(await refreshWatchlistArtwork([t("tt1"), t("tt2"), t("tt3"), t("tt4"), t("tt5")], d)).toBe(2);
    expect(asked).toEqual(["tt1", "tt2"]);
    expect(replaced).toEqual(["tt1", "tt2"]);
    expect(ran()).toBe(now);
  });

  it("counts last year as recent", async () => {
    const { d, asked } = deps({ tt1: item(1, 2025, "/a.jpg"), tt2: item(2, 2024, "/b.jpg") });
    await refreshWatchlistArtwork([t("tt1"), t("tt2")], d);
    expect(asked).toEqual(["tt1"]);
  });

  it("runs once a week", async () => {
    const { d, asked } = deps({ tt1: item(1, 2026) }, { lastRun: now - ARTWORK_EVERY_MS + 60_000 });
    expect(await refreshWatchlistArtwork([t("tt1")], d)).toBe(0);
    expect(asked).toEqual([]);
  });

  it("a failed lookup keeps the saved match", async () => {
    const { d, replaced } = deps({ tt1: item(1, 2026), tt2: item(2, 2026) }, { fail: ["tt1"] });
    expect(await refreshWatchlistArtwork([t("tt1"), t("tt2")], d)).toBe(1);
    expect(replaced).toEqual(["tt2"]);
  });
});
