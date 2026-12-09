/** The recipe engine with the repo's sources file (port of the native RecipeProviderTests, plus the web's own cases).
 * "What each recipe finds" holds the canned answers the old built-in providers were tested with, and what they found
 * from them (the parity check that came before they were removed). */
import { describe, expect, it } from "vitest";
import detailPage from "../fixtures/torrentgalaxy-detail.html?raw";
import emptyPage from "../fixtures/torrentgalaxy-search-empty.html?raw";
import moviePage from "../fixtures/torrentgalaxy-search-movie.html?raw";
import tvPage from "../fixtures/torrentgalaxy-search-tv.html?raw";
import { SourceError, type Release, type ReleaseQuery } from "../types";
import { MAX_ANSWER_BYTES, type RecipeFetcher, type RecipeRequest, type RecipeResponse } from "./fetcher";
import fileText from "./fixtures/search-sources.json?raw";
import { providersFromFile, recipeProvider } from "./recipeProvider";
import { decodeSourcesFile } from "./sourcesFile";

const file = decodeSourcesFile(fileText);
const recipe = (id: string) => file.sources.find((s) => s.id === id)!;
const severanceE4: ReleaseQuery = { kind: "episode", title: "Severance", imdbID: "tt11280740", season: 2, episode: 4 };
const dune: ReleaseQuery = { kind: "movie", title: "Dune: Part Two", year: 2024, imdbID: "tt15239678" };

/** A fetcher that answers with `respond` and remembers every request. */
function stub(respond: (request: RecipeRequest) => Partial<RecipeResponse> | Promise<Partial<RecipeResponse>>) {
  const requests: RecipeRequest[] = [];
  const fetcher: RecipeFetcher = async (_id, request) => {
    requests.push(request);
    const answer = await respond(request);
    return { status: 200, text: "", truncated: false, ...answer };
  };
  return { fetcher, requests };
}
const param = (request: RecipeRequest, name: string) => new URL(request.url).searchParams.get(name);
const hex = (n: number) => n.toString(16).padStart(40, "0");

describe("recipe provider: requests", () => {
  it("EZTV reads up to 3 pages of 100 and stops at a short page", async () => {
    const site = (pages: number) => stub((request) => {
      const page = Number(param(request, "page"));
      const count = page < pages ? 100 : 7;
      const torrents = Array.from({ length: count }, (_, i) => ({
        hash: hex(page * 1000 + i), title: `Severance S02E04 ${page}-${i} 1080p`, season: "2", episode: "4", seeds: i, size_bytes: String(i),
      }));
      return { text: JSON.stringify({ torrents }) };
    });
    for (const [pages, expected] of [[1, 7], [2, 107], [5, 300]]) {
      const { fetcher, requests } = site(pages);
      const releases = await recipeProvider(recipe("eztv"), fetcher).releases(severanceE4);
      expect(releases).toHaveLength(expected);
      expect(requests.map((r) => param(r, "page"))).toEqual(Array.from({ length: Math.min(pages, 3) }, (_, i) => String(i + 1)));
    }
  });

  it("stops paging at a short page (EZTV)", async () => {
    const { fetcher, requests } = stub((request) => {
      const page = Number(param(request, "page"));
      const torrents = Array.from({ length: page === 1 ? 100 : 40 }, (_, i) => ({ hash: hex(page * 1000 + i), title: `Severance S02E04 ${page}-${i} 720p`, season: "2", episode: "4" }));
      return { text: JSON.stringify({ torrents }) };
    });
    const releases = await recipeProvider(recipe("eztv"), fetcher).releases(severanceE4);
    expect(requests).toHaveLength(2);
    expect(releases).toHaveLength(140);
    expect(param(requests[0], "imdb_id")).toBe("11280740");
    expect(param(requests[0], "limit")).toBe("100");
  });

  it("uses the first request whose when matches", async () => {
    const { fetcher, requests } = stub(() => ({ text: JSON.stringify({ data: { movies: [] } }) }));
    const provider = recipeProvider(recipe("yts"), fetcher);
    await provider.releases(dune);
    await provider.releases({ kind: "movie", title: "Heat", year: 1995 });
    expect(requests.map((r) => [param(r, "query_term"), param(r, "limit")])).toEqual([["tt15239678", "5"], ["Heat", "20"]]);
    expect(requests.every((r) => r.method === "GET" && r.body === undefined)).toBe(true);
  });

  it("skips a needsIMDb recipe without an IMDb id", async () => {
    const { fetcher, requests } = stub(() => ({ text: '{"torrents":[]}' }));
    const eztv = recipeProvider(recipe("eztv"), fetcher);
    expect(await eztv.releases({ kind: "episode", title: "x", season: 1, episode: 1 })).toEqual([]);
    expect(await eztv.releases({ kind: "season", title: "x", imdbID: "", season: 1 })).toEqual([]);
    expect(requests).toEqual([]);
  });

  it("skips kinds the recipe doesn't answer", async () => {
    const { fetcher, requests } = stub(() => ({ text: '{"torrents":[]}' }));
    expect(await recipeProvider(recipe("yts"), fetcher).releases(severanceE4)).toEqual([]);
    expect(await recipeProvider(recipe("eztv"), fetcher).releases({ kind: "movie", title: "x", imdbID: "tt1" })).toEqual([]);
    expect(requests).toEqual([]);
  });

  it("POSTs the body with its templates filled in, keys sorted, as JSON", async () => {
    const { fetcher, requests } = stub(() => ({ text: '{"hits":[]}' }));
    await recipeProvider(recipe("knaben"), fetcher).releases(dune);
    expect(requests[0]).toMatchObject({ method: "POST", url: "https://api.knaben.org/v1", contentType: "application/json" });
    expect(requests[0].body).toBe(JSON.stringify({
      hide_unsafe: true, hide_xxx: true, order_by: "seeders", order_direction: "desc", query: "Dune Part Two 2024", search_field: "title", search_type: "100%", size: 50,
    }));
  });

  it("puts values into a URL's path escaped", async () => {
    const { fetcher, requests } = stub(() => ({ text: "" }));
    await recipeProvider(recipe("torrentgalaxy"), fetcher).releases({ kind: "episode", title: "Grey's Anatomy", season: 20, episode: 1 });
    expect(requests[0].url).toBe("https://torrentgalaxy.info/get-posts/keywords:Greys%20Anatomy%20S20E01:order:-se/");
  });
});

describe("recipe provider: answers", () => {
  it("error answers name the source, in plain words", async () => {
    for (const id of ["apibay", "yts", "knaben", "torrentscsv", "torrentgalaxy"]) {
      const { fetcher } = stub(() => ({ status: 503 }));
      const error = await recipeProvider(recipe(id), fetcher).releases(dune).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(SourceError);
      expect(error).toMatchObject({ source: id, message: "didn't answer" });
    }
  });

  it("an unreachable source and an answer that isn't JSON say so; a cancelled search stays cancelled", async () => {
    const down: RecipeFetcher = async () => { throw new TypeError("Failed to fetch"); };
    await expect(recipeProvider(recipe("apibay"), down).releases({ kind: "text", text: "x" })).rejects.toMatchObject({ source: "apibay", message: "couldn't be reached" });
    const { fetcher } = stub(() => ({ text: "<html>blocked</html>" }));
    await expect(recipeProvider(recipe("apibay"), fetcher).releases({ kind: "text", text: "x" })).rejects.toMatchObject({ source: "apibay", message: "sent something unreadable" });
    const controller = new AbortController();
    controller.abort();
    const aborted: RecipeFetcher = async () => { throw new DOMException("aborted", "AbortError"); };
    await expect(recipeProvider(recipe("apibay"), aborted).releases({ kind: "text", text: "x" }, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
  });

  it("an answer over 5 MB is cut and reported", async () => {
    expect(MAX_ANSWER_BYTES).toBe(5_000_000);
    const { fetcher } = stub(() => ({ text: '{"torrents":[{"infohash":"' + "a".repeat(100), truncated: true }));
    const error = await recipeProvider(recipe("torrentscsv"), fetcher).releases(dune).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SourceError);
    expect((error as SourceError).message).toMatch(/5 MB/);
    expect((error as SourceError).truncated).toBe(true);
  });

  it("a cut web page is still read when it has rows", async () => {
    const cut = moviePage.slice(0, moviePage.lastIndexOf('<div class="tgxtablerow'));
    const { fetcher } = stub((request) => ({ text: request.url.includes("/post-detail/") ? detailPage : cut, truncated: !request.url.includes("/post-detail/") }));
    const releases = await recipeProvider(recipe("torrentgalaxy"), fetcher).releases(dune);
    expect(releases.length).toBeGreaterThan(0);
  });

  it("releases carry the recipe's tag and id, and a file list read through the source proxy", async () => {
    const { fetcher } = stub(() => ({ text: JSON.stringify([{ id: "1 2", name: "Dune Part Two (2024) [1080p] [WEBRip]", info_hash: "A".repeat(40), seeders: "946", size: "2968337547" }]) }));
    const [release] = await recipeProvider(recipe("apibay"), fetcher).releases(dune);
    expect(release).toMatchObject({ sources: ["TPB"], sourceID: "apibay", seeders: 946, sizeBytes: 2968337547, infoHash: "a".repeat(40) });
    expect(release.fileListURL).toBe(`/proxy/source/apibay?url=${encodeURIComponent("https://apibay.org/f.php?id=1%202")}`);
  });

  it("excludes by equals (any case), between and in, and keeps everything with match none", async () => {
    const custom = decodeSourcesFile(JSON.stringify({ version: 1, sources: [{
      id: "c", name: "Custom", type: "json", request: { url: "https://c.example/s", query: { q: "{query}" } }, results: "list[]", match: "none",
      fields: {
        name: { template: "{label} {parent.group}" }, infoHash: "h", size: { path: "size", sizeText: true }, seeders: ["s", "seeds"], category: "cat",
      },
      exclude: [{ field: "category", equals: "xxx" }, { field: "seeders", between: [0, 0] }, { field: "category", in: ["Books"] }],
    }] })).sources[0];
    const list = [
      { label: "One", h: hex(1), size: "1.5 GB", seeds: "3", cat: "Movies" },
      { label: "Two", h: hex(2), size: "1 GB", s: 9, cat: "XXX" },
      { label: "Three", h: hex(3), size: "1 GB", s: 0, cat: "Movies" },
      { label: "Four", h: hex(4), size: "1 GB", s: 5, cat: "Books" },
    ];
    const { fetcher } = stub(() => ({ text: JSON.stringify({ group: "G", list }) }));
    const releases = await recipeProvider(custom, fetcher).releases({ kind: "movie", title: "Anything" });
    expect(releases.map((r) => [r.name, r.seeders, r.sizeBytes])).toEqual([["One G", 3, 1_610_612_736]]);
    expect(releases[0].link).toMatch(new RegExp(`^magnet:\\?xt=urn:btih:${hex(1)}&dn=One\\+G$`));
  });
});

describe("recipe provider: detail pages", () => {
  /** A page of TorrentGalaxy-shaped rows, none with a hash. */
  const rows = (seeders: number[]) => seeders.map((s, i) => `<div class="tgxtablerow"><a href="/post-detail/p${i}/x/">Show S01E01 ${i}</a>
    <span title="Seeders/Leechers">[<b>${s}</b>/<b>0</b>]</span></div>`).join("\n");

  it("detail pages: 8 at most, 4 at a time, most seeded first", async () => {
    const seeders = [5, 90, 12, 70, 1, 33, 60, 8, 45, 2, 80, 20];
    let active = 0, most = 0;
    const { fetcher, requests } = stub(async (request) => {
      const id = /\/post-detail\/p(\d+)\//.exec(request.url)?.[1];
      if (id === undefined) return { text: rows(seeders) };
      active++;
      most = Math.max(most, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active--;
      return { text: `Info Hash: ${hex(Number(id) + 1)}` };
    });
    const releases = await recipeProvider(recipe("torrentgalaxy"), fetcher).releases({ kind: "text", text: "Show" });
    const detailIDs = requests.slice(1).map((r) => Number(/\/p(\d+)\//.exec(r.url)![1]));
    const bySeeders = seeders.map((s, i) => [s, i]).sort((a, b) => b[0] - a[0]).map(([, i]) => i);
    expect(detailIDs).toEqual(bySeeders.slice(0, 8));
    expect(most).toBe(4);
    expect(releases.map((r) => r.seeders)).toEqual(seeders.filter((_, i) => bySeeders.slice(0, 8).includes(i)));
  });

  it("detail pages' file lists come along", async () => {
    const DETAIL_HASH = "C2F364BA7F59B22A1845B16FD8A1FC1783568F8B";
    const table = `<table><tbody><tr><td class="table_col1">Dune.Part.Two.2024.1080p.mp4</td><td class="table_col2">3.1 GB</td></tr>
      <tr><td class="table_col1">www.YTS.MX.jpg</td><td class="table_col2">52.0 KB</td></tr>
      <tr><td class="table_col1">notes.txt</td><td class="table_col2">584 bytes</td></tr></tbody></table>
      <td class="table_col1">\${tracker.tracker}</td><td class="table_col2"><span>\${tracker.seeders}</span></td>`;
    const { fetcher } = stub((request) => {
      const id = /\/post-detail\/([^/]+)\//.exec(request.url)?.[1];
      return { text: id ? (detailPage + table).replaceAll(DETAIL_HASH, id.padEnd(40, "0").toUpperCase()) : moviePage };
    });
    const found = await recipeProvider(recipe("torrentgalaxy"), fetcher).releases(dune);
    expect(found[0].files?.map((f) => f.name)).toEqual(["Dune.Part.Two.2024.1080p.mp4", "www.YTS.MX.jpg", "notes.txt"]);
    expect(found[0].files?.map((f) => f.sizeBytes)).toEqual([Math.round(3.1 * 1024 ** 3), 53_248, 584]);
  });

  it("detail paths that don't start as the recipe says are never fetched", async () => {
    const page = `<div class="tgxtablerow"><a href="/post-detail/../../evil/">Show S01E01</a></div>`;
    const custom = { ...recipe("torrentgalaxy"), detail: { ...recipe("torrentgalaxy").detail!, mustStartWith: "/post-detail/p" } };
    const { fetcher, requests } = stub(() => ({ text: page }));
    expect(await recipeProvider(custom, fetcher).releases({ kind: "text", text: "Show" })).toEqual([]);
    expect(requests).toHaveLength(1);
  });
});

describe("providers from a file", () => {
  it("one provider per recipe, with the recipe's id; Torznab servers too", () => {
    const { fetcher } = stub(() => ({}));
    expect(file.problems).toEqual([]);
    expect(providersFromFile(file, fetcher).map((p) => p.id)).toEqual(["yts", "eztv", "apibay", "knaben", "torrentscsv", "torrentgalaxy"]);
    const torznab = decodeSourcesFile(JSON.stringify({ version: 1, sources: [{ id: "mine", name: "P", type: "torznab", torznab: { url: "https://p.example/api" } }] }));
    expect(providersFromFile(torznab, fetcher).map((p) => p.id)).toEqual(["mine"]);
  });
});

describe("what each recipe finds", () => {
  const HASH = "2770fe270845674966e184be60ed1be0fe494f3a";
  const json = (body: unknown) => JSON.stringify(body);
  /** Answers by URL substring; anything else is a 404. */
  const byURL = (map: Record<string, string>) => stub((request) => {
    const text = Object.entries(map).find(([k]) => request.url.includes(k))?.[1];
    return text === undefined ? { status: 404 } : { text };
  });
  /** The address a release's file list is read from, out of its proxy address. */
  const fileListTarget = (r: Release) => (r.fileListURL === undefined ? undefined : new URL(r.fileListURL, "https://app.example").searchParams.get("url"));
  const summary = (r: Release) => {
    const out: Record<string, unknown> = { name: r.name, hash: r.infoHash, size: r.sizeBytes, seeders: r.seeders, sources: r.sources };
    if (r.fileListURL !== undefined) out.fileList = fileListTarget(r);
    if (r.files) out.files = r.files.map((f) => [f.name, f.sizeBytes]);
    return out;
  };
  const dn = (r: Release) => new URLSearchParams(r.link.slice(r.link.indexOf("?") + 1)).get("dn");

  it("YTS: one release per torrent, by IMDb id", async () => {
    const answer = json({ data: { movies: [{ title: "Dune: Part Two", year: 2024, torrents: [{ hash: HASH.toUpperCase(), quality: "2160p", type: "web", video_codec: "x265", seeds: 40, size_bytes: 9 }] }] } });
    const { fetcher, requests } = byURL({ list_movies: answer });
    const found = await recipeProvider(recipe("yts"), fetcher).releases(dune);
    expect(param(requests[0], "query_term")).toBe("tt15239678");
    expect(found.map(summary)).toEqual([{ name: "Dune: Part Two (2024) [2160p] [WEB] [YTS]", hash: HASH, size: 9, seeders: 40, sources: ["YTS"] }]);
    expect(found[0].link.startsWith(`magnet:?xt=urn:btih:${HASH}&dn=Dune%3A+Part+Two&tr=udp%3A%2F%2Ftracker.opentrackr.org`)).toBe(true);
    expect(found[0].parsed).toMatchObject({ title: "Dune: Part Two", resolution: 2160, source: "WEB", codec: "H.265", year: 2024 });
  });

  it("YTS: nothing for a season, without asking", async () => {
    const { fetcher, requests } = byURL({ list_movies: json({ data: { movies: [] } }) });
    expect(await recipeProvider(recipe("yts"), fetcher).releases({ kind: "season", title: "X", season: 1 })).toEqual([]);
    expect(requests).toEqual([]);
  });

  it("YTS: by title, that title within a year", async () => {
    const answer = json({ data: { movies: [
      { title: "Heat", year: 1995, torrents: [{ hash: "0123456789ABCDEF0123456789ABCDEF01234567", quality: "1080p", seeds: 10, size_bytes: 1 }] },
      { title: "Heat", year: 2013, torrents: [{ hash: "89ABCDEF0123456789ABCDEF0123456789ABCDEF", quality: "1080p", seeds: 5, size_bytes: 1 }] },
      { title: "Heat Wave", year: 1995, torrents: [{ hash: "F".repeat(40), quality: "720p", seeds: 1, size_bytes: 1 }] },
    ] } });
    const { fetcher } = byURL({ list_movies: answer });
    const found = await recipeProvider(recipe("yts"), fetcher).releases({ kind: "movie", title: "Heat", year: 1995 });
    expect(found.map(summary)).toEqual([{ name: "Heat (1995) [1080p] [WEB] [YTS]", hash: "0123456789abcdef0123456789abcdef01234567", size: 1, seeders: 10, sources: ["YTS"] }]);
    expect(found[0].parsed).toMatchObject({ title: "Heat", resolution: 1080, codec: "H.264", year: 1995 });
  });

  const eztvAnswer = json({ torrents: [
    { hash: HASH, title: "Severance S02E04 1080p WEB EZTV", season: "2", episode: "4", seeds: 5, size_bytes: "100", magnet_url: "" },
    { hash: "c".repeat(40), title: "Severance S02E05 1080p WEB EZTV", season: "2", episode: "5", seeds: 5 },
    { hash: "d".repeat(40), title: "Severance S02 1080p", season: "2", episode: "0", seeds: 5 },
  ] });

  it("EZTV: the episode asked for, by IMDb id digits", async () => {
    const { fetcher, requests } = byURL({ "get-torrents": eztvAnswer });
    const found = await recipeProvider(recipe("eztv"), fetcher).releases(severanceE4);
    expect(param(requests[0], "imdb_id")).toBe("11280740");
    expect(found.map(summary)).toEqual([{ name: "Severance S02E04 1080p WEB EZTV", hash: HASH, size: 100, seeders: 5, sources: ["EZTV"] }]);
    expect(dn(found[0])).toBe("Severance S02E04 1080p WEB EZTV");
  });

  it("EZTV: the season pack", async () => {
    const { fetcher } = byURL({ "get-torrents": eztvAnswer });
    const found = await recipeProvider(recipe("eztv"), fetcher).releases({ kind: "season", title: "Severance", imdbID: "tt11280740", season: 2 });
    expect(found.map(summary)).toEqual([{ name: "Severance S02 1080p", hash: "d".repeat(40), size: undefined, seeders: 5, sources: ["EZTV"] }]);
  });

  it("The Pirate Bay: skips the no-results row, with a file list", async () => {
    const answer = json([
      { id: "1", name: "Dune Part Two (2024) [1080p] [WEBRip]", info_hash: HASH.toUpperCase(), seeders: "946", size: "2968337547" },
      { id: "0", name: "No results returned", info_hash: "0".repeat(40), seeders: "0", size: "0" },
    ]);
    const { fetcher, requests } = byURL({ "q.php": answer });
    const found = await recipeProvider(recipe("apibay"), fetcher).releases({ kind: "movie", title: "Dune: Part Two", year: 2024 });
    expect(param(requests[0], "q")).toBe("Dune Part Two 2024");
    expect(found.map(summary)).toEqual([{
      name: "Dune Part Two (2024) [1080p] [WEBRip]", hash: HASH, size: 2968337547, seeders: 946, sources: ["TPB"], fileList: "https://apibay.org/f.php?id=1",
    }]);
  });

  it("The Pirate Bay: by name, dropping other shows' episodes", async () => {
    const answer = json([
      { id: "1", name: "Monster The Ed Gein Story S01E01 1080p WEB h264-ETHEL", info_hash: "A".repeat(40), seeders: "900", size: "3000000000" },
      { id: "2", name: "Monster S01E01 Herr Dr Tenma", info_hash: "B".repeat(40), seeders: "20", size: "900000000" },
    ]);
    const { fetcher, requests } = byURL({ "q.php": answer });
    const found = await recipeProvider(recipe("apibay"), fetcher).releases({ kind: "episode", title: "Monster: The Ed Gein Story", season: 1, episode: 1 });
    expect(param(requests[0], "q")).toBe("Monster The Ed Gein Story S01E01");
    expect(found.map(summary)).toEqual([{
      name: "Monster The Ed Gein Story S01E01 1080p WEB h264-ETHEL", hash: "a".repeat(40), size: 3000000000, seeders: 900, sources: ["TPB"], fileList: "https://apibay.org/f.php?id=1",
    }]);
  });

  it("Knaben: a JSON POST", async () => {
    const answer = json({ hits: [{ title: "Dune Part Two (2024) [1080p]", hash: HASH.toUpperCase(), magnetUrl: null, bytes: 7, seeders: 3 }] });
    const { fetcher } = byURL({ knaben: answer });
    const found = await recipeProvider(recipe("knaben"), fetcher).releases({ kind: "movie", title: "Dune: Part Two", year: 2024 });
    expect(found.map(summary)).toEqual([{ name: "Dune Part Two (2024) [1080p]", hash: HASH, size: 7, seeders: 3, sources: ["Knaben"] }]);
  });

  it("Torrents.csv: builds magnet links from hashes", async () => {
    const answer = json({ torrents: [{ infohash: HASH, name: "Dune Part Two (2024) [1080p] [BluRay]", size_bytes: 3, seeders: 536 }] });
    const { fetcher } = byURL({ "service/search": answer });
    const found = await recipeProvider(recipe("torrentscsv"), fetcher).releases({ kind: "movie", title: "Dune: Part Two", year: 2024 });
    expect(found.map(summary)).toEqual([{ name: "Dune Part Two (2024) [1080p] [BluRay]", hash: HASH, size: 3, seeders: 536, sources: ["Torrents.csv"] }]);
    expect(found[0].link.startsWith(`magnet:?xt=urn:btih:${HASH}&dn=Dune+Part+Two+%282024%29+%5B1080p%5D+%5BBluRay%5D&tr=`)).toBe(true);
  });

  describe("web pages", () => {
    const DETAIL_HASH = "C2F364BA7F59B22A1845B16FD8A1FC1783568F8B";
    /** Search pages answer with `search`; detail pages with `detail`, its hash swapped for the post's id padded with
     * zeros; posts in `redirected` answer 302. */
    const site = (search: string, redirected: string[] = [], detail = detailPage) => stub((request) => {
      const id = /\/post-detail\/([^/]+)\//.exec(request.url)?.[1];
      if (!id) return { text: search };
      if (redirected.includes(id)) return { status: 302 };
      return { text: detail.replaceAll(DETAIL_HASH, id.padEnd(40, "0").toUpperCase()) };
    });
    const details = (requests: RecipeRequest[]) => requests.map((r) => r.url).filter((url) => url.includes("/post-detail/"));
    const tg = (name: string, hash: string, size: number, seeders: number) => ({ name, hash, size, seeders, sources: ["TorrentGalaxy"] });
    const duneBluRay = tg("Dune Part Two (2024) [1080p] [BluRay]", "8a732c".padEnd(40, "0"), 3328599654, 527);
    const dune2160 = tg("Dune: Part Two 2024 2160p web YTS", "89bee9".padEnd(40, "0"), 7945689498, 299);
    const dune1080 = tg("Dune: Part Two 2024 1080p web YTS", "89beea".padEnd(40, "0"), 3006477107, 89);
    const duneUHD = tg("Dune Part Two 2024 UHD BluRay 2160p TrueHD Atmos 7 1 DV HEVC REMU", "ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12", 69041599283, 251);

    it("a movie search, magnets from detail-page hashes", async () => {
      const { fetcher, requests } = site(moviePage);
      const found = await recipeProvider(recipe("torrentgalaxy"), fetcher).releases(dune);
      expect(requests[0].url).toBe("https://torrentgalaxy.info/get-posts/keywords:Dune%20Part%20Two%202024:order:-se/");
      expect(found.map(summary)).toEqual([duneBluRay, dune2160, dune1080, duneUHD]);
      expect(details(requests)).toHaveLength(3);
      expect(found[3].parsed).toMatchObject({ resolution: 2160, hdr: ["DV"], source: "BluRay", codec: "H.265", audio: "Atmos", year: 2024 });
    });

    it("only the best seeded detail page with a limit of 1", async () => {
      const one = { ...recipe("torrentgalaxy"), detail: { ...recipe("torrentgalaxy").detail!, limit: 1 } };
      const { fetcher, requests } = site(moviePage);
      const found = await recipeProvider(one, fetcher).releases(dune);
      expect(details(requests)).toEqual(["https://torrentgalaxy.info/post-detail/8a732c/dune-part-two-2024-1080p-bluray/"]);
      expect(found.map(summary)).toEqual([duneBluRay, duneUHD]);
    });

    it("a detail page the site redirects away is skipped", async () => {
      const { fetcher } = site(moviePage, ["89bee9"]);
      const found = await recipeProvider(recipe("torrentgalaxy"), fetcher).releases(dune);
      expect(found.map(summary)).toEqual([duneBluRay, dune1080, duneUHD]);
    });

    it("a no-results page, with one request", async () => {
      const { fetcher, requests } = site(emptyPage);
      expect(await recipeProvider(recipe("torrentgalaxy"), fetcher).releases({ kind: "text", text: "zzqxjvwnotarealtitle 1987" })).toEqual([]);
      expect(requests).toHaveLength(1);
    });

    it("the episode asked for", async () => {
      const { fetcher } = site(tvPage);
      const found = await recipeProvider(recipe("torrentgalaxy"), fetcher).releases({ kind: "episode", title: "The Last of Us", season: 2, episode: 2 });
      expect(found.map(summary)).toEqual([
        tg("The Last of Us S02E02 1080p WEB H264 SuccessfulCrab EZTV", "787df1".padEnd(40, "0"), 4187593114, 20330),
        tg("The Last of Us S02E02 480p x264 mSD EZTV", "787df2".padEnd(40, "0"), 524602573, 1478),
      ]);
    });

    it("the season pack asked for", async () => {
      const { fetcher } = site(tvPage);
      const found = await recipeProvider(recipe("torrentgalaxy"), fetcher).releases({ kind: "season", title: "The Last of Us", season: 2 });
      expect(found.map(summary)).toEqual([tg("The Last of Us S02 1080p x265 ELiTE", "875a7e".padEnd(40, "0"), 6871947674, 162)]);
    });

    it("every detail page's file list comes along", async () => {
      const table = `
        <table><tbody><tr><td class="table_col1">Dune.Part.Two.2024.1080p.mp4</td><td class="table_col2">3.1 GB</td></tr>
        <tr><td class="table_col1">www.YTS.MX.jpg</td><td class="table_col2">52.0 KB</td></tr>
        <tr><td class="table_col1">notes.txt</td><td class="table_col2">584 bytes</td></tr></tbody></table>
        <td class="table_col1">\${tracker.tracker}</td><td class="table_col2"><span>\${tracker.seeders}</span></td>`;
      const { fetcher } = site(moviePage, [], detailPage + table);
      const found = await recipeProvider(recipe("torrentgalaxy"), fetcher).releases(dune);
      const files = [["Dune.Part.Two.2024.1080p.mp4", 3328599654], ["www.YTS.MX.jpg", 53248], ["notes.txt", 584]];
      expect(found.map(summary)).toEqual([{ ...duneBluRay, files }, { ...dune2160, files }, { ...dune1080, files }, duneUHD]);
    });
  });
});
