/** The recipe engine against the old built-in providers: the same query and the same saved answer give the same
 * releases. The answers are the ones the old tests use (sources.test.ts, torrentgalaxy.test.ts). */
import { afterEach, describe, expect, it, vi } from "vitest";
import { apibay } from "../apibay";
import { eztv } from "../eztv";
import detailPage from "../fixtures/torrentgalaxy-detail.html?raw";
import emptyPage from "../fixtures/torrentgalaxy-search-empty.html?raw";
import moviePage from "../fixtures/torrentgalaxy-search-movie.html?raw";
import tvPage from "../fixtures/torrentgalaxy-search-tv.html?raw";
import { knaben } from "../knaben";
import { resolveProxy } from "../proxyTargets";
import { torrentGalaxy, torrentGalaxySource } from "../torrentgalaxy";
import { torrentsCSV } from "../torrentscsv";
import type { Release, ReleaseQuery, SourceProvider } from "../types";
import { yts } from "../yts";
import type { RecipeFetcher } from "./fetcher";
import fileText from "./fixtures/search-sources.json?raw";
import { recipeProvider } from "./recipeProvider";
import { decodeSourcesFile, type SourceRecipe } from "./sourcesFile";

const file = decodeSourcesFile(fileText);
const recipe = (id: string) => file.sources.find((s) => s.id === id)!;

/** An answer: text (status 200), or a status with an empty body; undefined is a 404. */
type Answer = string | { status: number } | undefined;

/** Answers by URL, for both the old providers' fetch and the recipe fetcher. */
function answers(respond: (url: string) => Answer) {
  const read = (url: string) => {
    const answer = respond(url);
    if (answer === undefined) return { status: 404, text: "" };
    return typeof answer === "string" ? { status: 200, text: answer } : { status: answer.status, text: "" };
  };
  const recipeCalls: string[] = [];
  const fetcher: RecipeFetcher = async (_id, req) => {
    recipeCalls.push(req.url);
    return { ...read(req.url), truncated: false };
  };
  const fetchStub = vi.fn(async (input: RequestInfo | URL) => {
    const { status, text } = read(String(input));
    return new Response(text, { status });
  });
  return { fetcher, fetchStub, recipeCalls };
}

/** By URL substring. */
const byURL = (map: Record<string, string>) => (url: string) => Object.entries(map).find(([k]) => url.includes(k))?.[1];

/** The address a file list is read from, whether through the old named proxy or the recipe proxy. */
function fileListTarget(url: string | undefined): string | undefined {
  if (url === undefined) return undefined;
  const recipeTarget = /[?&]url=([^&]*)/.exec(url);
  if (recipeTarget) return decodeURIComponent(recipeTarget[1]);
  const [path, search] = url.split("?");
  return resolveProxy(path, search === undefined ? "" : `?${search}`)?.url;
}

const comparable = (r: Release) => ({
  name: r.name, link: r.link, infoHash: r.infoHash, sizeBytes: r.sizeBytes, seeders: r.seeders, sources: r.sources,
  parsed: r.parsed, files: r.files, fileListURL: fileListTarget(r.fileListURL),
});

async function same(old: SourceProvider, source: SourceRecipe | string, query: ReleaseQuery, respond: (url: string) => Answer, options: { empty?: boolean } = {}) {
  const { fetcher, fetchStub, recipeCalls } = answers(respond);
  vi.stubGlobal("fetch", fetchStub);
  const before = (await old.releases(query)).map(comparable);
  vi.unstubAllGlobals();
  const after = (await recipeProvider(typeof source === "string" ? recipe(source) : source, fetcher).releases(query)).map(comparable);
  expect(after).toEqual(before);
  if (options.empty) expect(after).toEqual([]);
  else expect(after.length).toBeGreaterThan(0);
  return { oldCalls: fetchStub.mock.calls.map(([url]) => String(url)), recipeCalls };
}

afterEach(() => { vi.unstubAllGlobals(); });

const HASH = "2770fe270845674966e184be60ed1be0fe494f3a";
const json = (body: unknown) => JSON.stringify(body);

describe("parity: JSON sources", () => {
  it("YTS: one release per torrent, by IMDb id", async () => {
    const answer = json({ data: { movies: [{ title: "Dune: Part Two", year: 2024, torrents: [{ hash: HASH.toUpperCase(), quality: "2160p", type: "web", video_codec: "x265", seeds: 40, size_bytes: 9 }] }] } });
    const { recipeCalls } = await same(yts, "yts", { kind: "movie", title: "Dune: Part Two", year: 2024, imdbID: "tt15239678" }, byURL({ list_movies: answer }));
    expect(recipeCalls[0]).toContain("query_term=tt15239678");
  });

  it("YTS: nothing for a season", async () => {
    const answer = json({ data: { movies: [] } });
    const { recipeCalls } = await same(yts, "yts", { kind: "season", title: "X", season: 1 }, byURL({ list_movies: answer }), { empty: true });
    expect(recipeCalls).toEqual([]);
  });

  it("YTS: by title, that title within a year", async () => {
    const answer = json({ data: { movies: [
      { title: "Heat", year: 1995, torrents: [{ hash: "0123456789ABCDEF0123456789ABCDEF01234567", quality: "1080p", seeds: 10, size_bytes: 1 }] },
      { title: "Heat", year: 2013, torrents: [{ hash: "89ABCDEF0123456789ABCDEF0123456789ABCDEF", quality: "1080p", seeds: 5, size_bytes: 1 }] },
      { title: "Heat Wave", year: 1995, torrents: [{ hash: "F".repeat(40), quality: "720p", seeds: 1, size_bytes: 1 }] },
    ] } });
    await same(yts, "yts", { kind: "movie", title: "Heat", year: 1995 }, byURL({ list_movies: answer }));
  });

  const eztvAnswer = json({ torrents: [
    { hash: HASH, title: "Severance S02E04 1080p WEB EZTV", season: "2", episode: "4", seeds: 5, size_bytes: "100", magnet_url: "" },
    { hash: "c".repeat(40), title: "Severance S02E05 1080p WEB EZTV", season: "2", episode: "5", seeds: 5 },
    { hash: "d".repeat(40), title: "Severance S02 1080p", season: "2", episode: "0", seeds: 5 },
  ] });

  it("EZTV: the episode asked for, by IMDb id digits", async () => {
    const { recipeCalls } = await same(eztv, "eztv", { kind: "episode", title: "Severance", imdbID: "tt11280740", season: 2, episode: 4 }, byURL({ "get-torrents": eztvAnswer }));
    expect(recipeCalls[0]).toContain("imdb_id=11280740");
  });

  it("EZTV: the season pack", async () => {
    await same(eztv, "eztv", { kind: "season", title: "Severance", imdbID: "tt11280740", season: 2 }, byURL({ "get-torrents": eztvAnswer }));
  });

  it("EZTV: skipped without an IMDb id", async () => {
    const respond = byURL({ "get-torrents": json({ torrents: [] }) });
    const season = await same(eztv, "eztv", { kind: "season", title: "Monster: The Ed Gein Story", season: 1 }, respond, { empty: true });
    const episode = await same(eztv, "eztv", { kind: "episode", title: "Monster: The Ed Gein Story", imdbID: "", season: 1, episode: 1 }, respond, { empty: true });
    expect([...season.recipeCalls, ...episode.recipeCalls]).toEqual([]);
  });

  it("apibay: skipping the no-results row, with a file list", async () => {
    const answer = json([
      { id: "1", name: "Dune Part Two (2024) [1080p] [WEBRip]", info_hash: HASH.toUpperCase(), seeders: "946", size: "2968337547" },
      { id: "0", name: "No results returned", info_hash: "0".repeat(40), seeders: "0", size: "0" },
    ]);
    await same(apibay, "apibay", { kind: "movie", title: "Dune: Part Two", year: 2024 }, byURL({ "q.php": answer }));
  });

  it("apibay: by name, dropping other shows' episodes", async () => {
    const answer = json([
      { id: "1", name: "Monster The Ed Gein Story S01E01 1080p WEB h264-ETHEL", info_hash: "A".repeat(40), seeders: "900", size: "3000000000" },
      { id: "2", name: "Monster S01E01 Herr Dr Tenma", info_hash: "B".repeat(40), seeders: "20", size: "900000000" },
    ]);
    await same(apibay, "apibay", { kind: "episode", title: "Monster: The Ed Gein Story", season: 1, episode: 1 }, byURL({ "q.php": answer }));
  });

  it("Knaben: a JSON POST", async () => {
    const answer = json({ hits: [{ title: "Dune Part Two (2024) [1080p]", hash: HASH.toUpperCase(), magnetUrl: null, bytes: 7, seeders: 3 }] });
    await same(knaben, "knaben", { kind: "movie", title: "Dune: Part Two", year: 2024 }, byURL({ knaben: answer }));
  });

  it("Torrents.csv: builds magnet links from hashes", async () => {
    const answer = json({ torrents: [{ infohash: HASH, name: "Dune Part Two (2024) [1080p] [BluRay]", size_bytes: 3, seeders: 536 }] });
    await same(torrentsCSV, "torrentscsv", { kind: "movie", title: "Dune: Part Two", year: 2024 }, byURL({ "service/search": answer }));
  });
});

describe("parity: web pages", () => {
  const DETAIL_HASH = "C2F364BA7F59B22A1845B16FD8A1FC1783568F8B";
  const hashFor = (id: string) => id.padEnd(40, "0");
  const dune: ReleaseQuery = { kind: "movie", title: "Dune: Part Two", year: 2024, imdbID: "tt15239678" };
  /** Search pages answer with `search`; detail pages with `detail`, its hash swapped for the post's; posts in
   * `redirected` answer 302. */
  const site = (search: string, redirected: string[] = [], detail = detailPage) => (url: string): Answer => {
    const id = /\/post-detail\/([^/]+)\//.exec(url)?.[1];
    if (!id) return search;
    if (redirected.includes(id)) return { status: 302 };
    return detail.replaceAll(DETAIL_HASH, hashFor(id).toUpperCase());
  };
  const details = (calls: string[]) => calls.filter((url) => url.includes("/post-detail/"));

  it("TorrentGalaxy: a movie search, magnets from detail-page hashes", async () => {
    const { oldCalls, recipeCalls } = await same(torrentGalaxy, "torrentgalaxy", dune, site(moviePage));
    expect(details(recipeCalls)).toHaveLength(details(oldCalls).length);
    expect(recipeCalls[0]).toBe("https://torrentgalaxy.info/get-posts/keywords:Dune%20Part%20Two%202024:order:-se/");
  });

  it("TorrentGalaxy: only the best seeded detail page", async () => {
    const one = { ...recipe("torrentgalaxy"), detail: { ...recipe("torrentgalaxy").detail!, limit: 1 } };
    const { recipeCalls } = await same(torrentGalaxySource(1), one, dune, site(moviePage));
    expect(details(recipeCalls)).toEqual(["https://torrentgalaxy.info/post-detail/8a732c/dune-part-two-2024-1080p-bluray/"]);
  });

  it("TorrentGalaxy: a detail page the site redirects away is skipped", async () => {
    await same(torrentGalaxy, "torrentgalaxy", dune, site(moviePage, ["89bee9"]));
  });

  it("TorrentGalaxy: a no-results page, with one request", async () => {
    const { recipeCalls } = await same(torrentGalaxy, "torrentgalaxy", { kind: "text", text: "zzqxjvwnotarealtitle 1987" }, site(emptyPage), { empty: true });
    expect(recipeCalls).toHaveLength(1);
  });

  it("TorrentGalaxy: the episode asked for", async () => {
    await same(torrentGalaxy, "torrentgalaxy", { kind: "episode", title: "The Last of Us", season: 2, episode: 2 }, site(tvPage));
  });

  it("TorrentGalaxy: the season pack asked for", async () => {
    await same(torrentGalaxy, "torrentgalaxy", { kind: "season", title: "The Last of Us", season: 2 }, site(tvPage));
  });

  it("TorrentGalaxy: detail pages' file lists come along", async () => {
    const table = `
      <table><tbody><tr><td class="table_col1">Dune.Part.Two.2024.1080p.mp4</td><td class="table_col2">3.1 GB</td></tr>
      <tr><td class="table_col1">www.YTS.MX.jpg</td><td class="table_col2">52.0 KB</td></tr>
      <tr><td class="table_col1">notes.txt</td><td class="table_col2">584 bytes</td></tr></tbody></table>
      <td class="table_col1">\${tracker.tracker}</td><td class="table_col2"><span>\${tracker.seeders}</span></td>`;
    await same(torrentGalaxy, "torrentgalaxy", dune, site(moviePage, [], detailPage + table));
  });
});
