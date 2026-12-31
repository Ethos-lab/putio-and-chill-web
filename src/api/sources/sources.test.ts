/** The search across every source turned on: which sources are asked (the recipes in the user's
 * search-sources.json), how answers merge and rank, and how failures read. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseReleaseName } from "../../lib/releaseName";
import type { SourcesStatus } from "../../lib/sourcesFile";
import { enabledProviders, lastSourceError, mergeReleases, NO_SOURCES_MESSAGE, searchReleases, sortReleases, sourceName } from "./index";
import { infoHashFromMagnet, makeMagnet, normalizeHash } from "./magnet";
import { allowsMethod, forwardHeaders, isSubtitleFileURL, proxyTargets, resolveProxy } from "./proxyTargets";
import type { RecipeFetcher } from "./recipes/fetcher";
import { decodeSourcesFile } from "./recipes/sourcesFile";
import { matchesQuery, searchText, SourceError, type Release, type SourceProvider } from "./types";

const HASH = "2770fe270845674966e184be60ed1be0fe494f3a";
const row = (name: string, extra: Partial<Release> = {}): Release => ({ name, link: `magnet:?xt=urn:btih:${HASH}`, infoHash: HASH, sources: ["A"], parsed: parseReleaseName(name), ...extra });

afterEach(() => { vi.unstubAllGlobals(); });

/** A file of three JSON recipes, in this order. */
const file = decodeSourcesFile(JSON.stringify({ version: 1, sources: ["first", "second", "third"].map((id) => ({
  id, name: `The ${id[0].toUpperCase()}${id.slice(1)} Source`, type: "json", request: { url: `https://${id}.example/search`, query: { q: "{query}" } },
  results: "list[]", fields: { name: "title", infoHash: "hash" },
})) }));
const loaded: SourcesStatus = { state: "loaded", file, version: "1:2026-12-09", readAt: 0 };
const noFetch: RecipeFetcher = async () => { throw new Error("no network in this test"); };

describe("sources from search-sources.json", () => {
  it("none without a file, or while it hasn't been read, or when it's broken", () => {
    const on = { sources: [] };
    expect(enabledProviders(on, { state: "none", readAt: 0 }, noFetch)).toEqual([]);
    expect(enabledProviders(on, { state: "unknown" }, noFetch)).toEqual([]);
    expect(enabledProviders(on, { state: "error", message: "Line 3: x", line: 3, readAt: 0 }, noFetch)).toEqual([]);
    expect(NO_SOURCES_MESSAGE).toBe("No search sources are set up. Add search-sources.json to your put.io.");
  });

  it("every recipe that's on, in the file's order", () => {
    expect(enabledProviders({ sources: [] }, loaded, noFetch).map((p) => p.id)).toEqual(["first", "second", "third"]);
    const settings = { sources: [{ id: "third", enabled: true }, { id: "second", enabled: false }, { id: "gone", enabled: false }] };
    expect(enabledProviders(settings, loaded, noFetch).map((p) => p.id)).toEqual(["first", "third"]);
  });

  it("names a source by its recipe's name, else its id", () => {
    expect(sourceName(loaded, "second")).toBe("The Second Source");
    expect(sourceName(loaded, "gone")).toBe("gone");
    expect(sourceName({ state: "none", readAt: 0 }, "second")).toBe("second");
  });

  it("failure messages use the recipe's name, and the last one is kept per source", async () => {
    const cut: SourceProvider = { id: "first", releases: async () => { throw new SourceError("first", "sent an answer cut at 5 MB", { truncated: true }); } };
    const down: SourceProvider = { id: "second", releases: async () => { throw new SourceError("second", "didn't answer"); } };
    const ok: SourceProvider = { id: "third", releases: async () => [row("Dune.2021.1080p")] };
    const refused: SourceProvider = { id: "fourth", releases: async () => { throw new SourceError("fourth", "No such source in your search sources file.", { sentence: true }); } };
    const result = await searchReleases({ kind: "text", text: "Dune" }, [cut, down, ok, refused], { checkFiles: false, sourceName: (id) => sourceName(loaded, id) });
    expect(result.failures).toEqual([
      { source: "first", message: "The First Source sent an answer cut at 5 MB." },
      { source: "second", message: "The Second Source didn't answer." },
      { source: "fourth", message: "fourth: No such source in your search sources file." },
    ]);
    expect(lastSourceError("first")).toBe("The First Source sent an answer cut at 5 MB.");
    expect(lastSourceError("third")).toBeUndefined();
    // A later search that works clears it.
    const fixed: SourceProvider = { id: "first", releases: async () => [] };
    await searchReleases({ kind: "text", text: "Dune" }, [fixed], { checkFiles: false });
    expect(lastSourceError("first")).toBeUndefined();
  });

  it("asks every source, reports failures and slow sources, and merges", async () => {
    const ok: SourceProvider = { id: "first", releases: async () => [row("Dune.2021.1080p", { seeders: 3 })] };
    const ok2: SourceProvider = { id: "second", releases: async () => [row("Dune.2021.1080p", { seeders: 7, sources: ["TPB"] })] };
    const broken: SourceProvider = { id: "third", releases: async () => { throw new Error("Third broke."); } };
    const slow: SourceProvider = { id: "fourth", releases: (_q, signal) => new Promise((_, reject) => signal?.addEventListener("abort", () => reject(new Error("aborted")))) };
    const updates: number[] = [];
    const result = await searchReleases({ kind: "text", text: "Dune" }, [ok, ok2, broken, slow], {
      timeoutMs: 50, onUpdate: (s) => updates.push(s.pending.length), sourceName: (id) => (id === "fourth" ? "The Fourth Source" : id),
    });
    expect(result.releases).toHaveLength(1);
    expect(result.releases[0]).toMatchObject({ seeders: 7, sources: ["A", "TPB"] });
    expect(result.failures.map((f) => f.source).sort()).toEqual(["fourth", "third"]);
    expect(result.failures.find((f) => f.source === "fourth")?.message).toBe("The Fourth Source didn't answer in time.");
    expect(updates[0]).toBe(4);
    expect(updates.at(-1)).toBe(0);
  });
});

describe("magnet", () => {
  it("normalizes hex and base32 hashes", () => {
    expect(normalizeHash(HASH.toUpperCase())).toBe(HASH);
    expect(normalizeHash("E5HJAXEJXJOV5R6AYFJYTEMCQKKZQBRX")).toMatch(/^[0-9a-f]{40}$/);
    expect(normalizeHash("nope")).toBeUndefined();
  });

  it("builds magnet links with trackers and reads them back", () => {
    const link = makeMagnet(HASH, "Dune Part Two (2024)");
    expect(link.startsWith(`magnet:?xt=urn:btih:${HASH}&dn=Dune+Part+Two+%282024%29&tr=udp%3A%2F%2F`)).toBe(true);
    expect(infoHashFromMagnet(link)).toBe(HASH);
  });
});

describe("relevance", () => {
  const ep = { kind: "episode", title: "Severance", season: 2, episode: 4 } as const;
  it("keeps the episode asked for, including multi-episode files", () => {
    expect(matchesQuery(parseReleaseName("Severance.S02E04.1080p.WEB"), ep)).toBe(true);
    expect(matchesQuery(parseReleaseName("Severance.S02E03-E05.1080p.WEB"), ep)).toBe(true);
    expect(matchesQuery(parseReleaseName("Severance.S02E05.1080p.WEB"), ep)).toBe(false);
    expect(matchesQuery(parseReleaseName("Severance.S02.1080p.WEB"), ep)).toBe(false);
  });
  it("keeps season packs for a season, and the right movie within a year", () => {
    expect(matchesQuery(parseReleaseName("Severance.S02.1080p.WEB"), { kind: "season", title: "Severance", season: 2 })).toBe(true);
    const movie = { kind: "movie", title: "Dune: Part Two", year: 2024 } as const;
    expect(matchesQuery(parseReleaseName("Dune.Part.Two.2024.1080p"), movie)).toBe(true);
    expect(matchesQuery(parseReleaseName("Dune.Part.Two.2021.1080p"), movie)).toBe(false);
    expect(matchesQuery(parseReleaseName("Dune.Part.Two.Behind.The.Scenes.2024.1080p"), movie)).toBe(false);
  });
  it("searches with the iPhone app's words", () => {
    expect(searchText({ kind: "episode", title: "Severance", season: 2, episode: 4 })).toBe("Severance S02E04");
    expect(searchText({ kind: "movie", title: "Dune", year: 2021 })).toBe("Dune 2021");
  });
});

describe("merging and ranking", () => {
  it("merges the same hash, keeping the most seeders, every source and a size", () => {
    const merged = mergeReleases([row("Dune.2021.1080p", { seeders: 10, sources: ["TPB"] })], [
      row("Dune.2021.1080p", { seeders: 50, sizeBytes: 5, sources: ["Knaben"] }),
      row("Other.2021.720p", { infoHash: "b".repeat(40), seeders: 1 }),
    ]);
    expect(merged).toHaveLength(2);
    expect(merged[0]).toMatchObject({ seeders: 50, sizeBytes: 5, sources: ["TPB", "Knaben"] });
  });
  it("prefers a magnet link over a plain link", () => {
    const merged = mergeReleases([row("X", { link: "https://example.com/x" })], [row("X")]);
    expect(merged[0].link.startsWith("magnet:")).toBe(true);
  });
  it("sorts by seeders or size, an unknown size last", () => {
    const list = [row("A.720p", { infoHash: "1", seeders: 9, sizeBytes: 1 }), row("B.2160p", { infoHash: "2", seeders: 1, sizeBytes: 9 }), row("C.1080p", { infoHash: "3", seeders: 2 })];
    expect(sortReleases(list, "seeders")[0].name).toBe("A.720p");
    expect(sortReleases(list, "largest").map((r) => r.name)).toEqual(["B.2160p", "A.720p", "C.1080p"]);
    expect(sortReleases(list, "smallest").map((r) => r.name)).toEqual(["A.720p", "B.2160p", "C.1080p"]);
  });
});

describe("proxy", () => {
  it("goes only to listed hosts", () => {
    expect(resolveProxy("/proxy/imdb/", "?q=x")?.url).toBe("https://api.graphql.imdb.com/?q=x");
    expect(resolveProxy("/proxy/mymoviz/latest")?.url).toBe("https://mymoviz.co/latest");
    // The latest lists read later pages as ?p=2, ?p=3.
    expect(resolveProxy("/proxy/mymoviz/main/latest-movies", "?p=2")?.url).toBe("https://mymoviz.co/main/latest-movies?p=2");
    expect(resolveProxy("/proxy/evil/x")).toBeUndefined();
    expect(resolveProxy("/proxy/constructor/x")).toBeUndefined();
    expect(new URL(resolveProxy("/proxy/mymoviz//evil.example/x")!.url).host).toBe("mymoviz.co");
    expect(new URL(resolveProxy("/proxy/mymoviz/@evil.example/x")!.url).host).toBe("mymoviz.co");
  });

  it("reaches no search site by name any more", () => {
    expect(Object.keys(proxyTargets).sort()).toEqual(["imdb", "mymoviz", "opensubtitles"]);
  });

  it("passes on only the needed headers", () => {
    const headers = forwardHeaders(proxyTargets.opensubtitles, [["Api-Key", "k"], ["Cookie", "c"], ["Content-Type", "application/json"], ["Origin", "o"]]);
    expect(headers).toEqual({ "api-key": "k", "content-type": "application/json", "User-Agent": "PutioChill v1.0" });
  });

  it("lets mymoviz only read, and subtitle files come only from OpenSubtitles over https", () => {
    expect(allowsMethod(proxyTargets.mymoviz, "GET")).toBe(true);
    expect(allowsMethod(proxyTargets.mymoviz, "POST")).toBe(false);
    expect(allowsMethod(proxyTargets.opensubtitles, "POST")).toBe(true);
    expect(isSubtitleFileURL("https://dl.opensubtitles.com/file/1.srt")).toBe(true);
    expect(isSubtitleFileURL("https://opensubtitles.org/x")).toBe(true);
    expect(isSubtitleFileURL("http://dl.opensubtitles.com/x")).toBe(false);
    expect(isSubtitleFileURL("https://opensubtitles.com.evil.example/x")).toBe(false);
    expect(isSubtitleFileURL("https://evilopensubtitles.com/x")).toBe(false);
    expect(isSubtitleFileURL("https://user@dl.opensubtitles.com/x")).toBe(false);
    expect(isSubtitleFileURL(null)).toBe(false);
  });
});

/** Shows TMDB has no IMDb id for ("Monster: The Ed Gein Story", TMDB 286801) are searched by title. */
describe("without an IMDb id", () => {
  const edGein = "Monster: The Ed Gein Story";
  const episode = { kind: "episode", title: edGein, season: 1, episode: 1 } as const;
  const season = { kind: "season", title: edGein, season: 1 } as const;

  it("searches the title without punctuation", () => {
    expect(searchText(episode)).toBe("Monster The Ed Gein Story S01E01");
    expect(searchText(season)).toBe("Monster The Ed Gein Story S01");
    expect(searchText({ kind: "movie", title: "Dune: Part Two", year: 2024 })).toBe("Dune Part Two 2024");
  });

  it("keeps only releases that name the show", () => {
    expect(matchesQuery(parseReleaseName("Monster The Ed Gein Story S01E01 1080p WEB h264-ETHEL"), episode)).toBe(true);
    expect(matchesQuery(parseReleaseName("Monster.The.Ed.Gein.Story.S01E01.720p.NF.WEB-DL"), episode)).toBe(true);
    expect(matchesQuery(parseReleaseName("Monster S01E01 1080p BluRay"), episode)).toBe(false);
    expect(matchesQuery(parseReleaseName("Wednesday S01E01 1080p WEB"), episode)).toBe(false);
    expect(matchesQuery(parseReleaseName("Monster The Ed Gein Story S01 1080p NF WEB-DL"), season)).toBe(true);
    expect(matchesQuery(parseReleaseName("Monster 2022 S03 1080p NF WEB-DL DDP5 1 Atmos H 264-GP-TV"), season)).toBe(false);
  });
});
