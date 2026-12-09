/** Port of the native TorznabProviderTests, plus the web's own cases. */
import { describe, expect, it } from "vitest";
import { SourceError } from "../types";
import type { RecipeFetcher, RecipeRequest, RecipeResponse } from "./fetcher";
import { decodeSourcesFile } from "./sourcesFile";
import { readTorznab, torznabProvider } from "./torznab";

const feed = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:torznab="http://torznab.com/schemas/2015/feed">
<channel><title>Prowlarr</title>
<item><title>Severance.S02E04.1080p.WEB.H264-NTb</title><size>2100000000</size>
  <link>https://prowlarr.example/1/download?apikey=x&amp;link=abc</link>
  <torznab:attr name="seeders" value="77"/><torznab:attr name="infohash" value="CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC"/></item>
<item><title>Severance.S02E04.720p.WEB</title><size>900000000</size>
  <torznab:attr name="seeders" value="12"/><torznab:attr name="magneturl" value="magnet:?xt=urn:btih:dddddddddddddddddddddddddddddddddddddddd&amp;dn=x"/></item>
<item><title>Severance.S02E05.1080p.WEB</title><torznab:attr name="infohash" value="eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"/></item>
<item><title>Severance.S02E04.Only.A.Torrent.File</title><link>https://prowlarr.example/1/download?x=1</link></item>
</channel></rss>`;

function recipe() {
  const json = { version: 1, sources: [{ id: "mine", name: "My Prowlarr", tag: "Prowlarr", type: "torznab", torznab: { url: "https://prowlarr.example/1/api", apiKey: "k123" } }] };
  return decodeSourcesFile(JSON.stringify(json)).sources[0];
}

function stub(answer: Partial<RecipeResponse>) {
  const requests: RecipeRequest[] = [];
  const fetcher: RecipeFetcher = async (_id, request) => {
    requests.push(request);
    return { status: 200, text: "", truncated: false, ...answer };
  };
  return { fetcher, requests };
}
const params = (request: RecipeRequest) => Object.fromEntries(new URL(request.url).searchParams);

describe("Torznab", () => {
  it("episode search: by IMDb id, season and episode; results need a magnet or hash", async () => {
    const { fetcher, requests } = stub({ text: feed });
    const releases = await torznabProvider(recipe(), fetcher).releases({ kind: "episode", title: "Severance", imdbID: "tt11280740", season: 2, episode: 4 });
    expect(releases.map((r) => r.infoHash)).toEqual(["c".repeat(40), "d".repeat(40)]);
    expect(releases[0]).toMatchObject({ seeders: 77, sizeBytes: 2_100_000_000, sources: ["Prowlarr"], sourceID: "mine" });
    expect(releases[0].link.startsWith("magnet:?xt=urn:btih:cccc")).toBe(true);
    expect(releases[1].link).toBe("magnet:?xt=urn:btih:dddddddddddddddddddddddddddddddddddddddd&dn=x");
    expect(new URL(requests[0].url).pathname).toBe("/1/api");
    expect(requests[0].method).toBe("GET");
    expect(params(requests[0])).toEqual({ apikey: "k123", t: "tvsearch", imdbid: "11280740", season: "2", ep: "4", cat: "5000" });
  });

  it("movie and text requests", async () => {
    const { fetcher, requests } = stub({ text: feed });
    const provider = torznabProvider(recipe(), fetcher);
    await provider.releases({ kind: "movie", title: "Dune", year: 2024, imdbID: "tt15239678" });
    await provider.releases({ kind: "movie", title: "Dune: Part Two", year: 2024 });
    await provider.releases({ kind: "text", text: "dune 2024" });
    await provider.releases({ kind: "season", title: "Monster: The Ed Gein Story", season: 1 });
    expect(requests.map(params)).toEqual([
      { apikey: "k123", t: "movie", imdbid: "15239678", cat: "2000" },
      { apikey: "k123", t: "movie", q: "Dune Part Two", year: "2024", cat: "2000" },
      { apikey: "k123", t: "search", q: "dune 2024" },
      { apikey: "k123", t: "tvsearch", q: "Monster The Ed Gein Story", season: "1", cat: "5000" },
    ]);
  });

  it("torznab: movie by imdbid, results need a magnet or hash", async () => {
    const movies = `<rss><channel>
      <item><title>Dune.Part.Two.2024.2160p.WEB-DL</title><torznab:attr name="infohash" value="${"1".repeat(40)}"/><torznab:attr name="size" value="9000"/></item>
      <item><title>Dune.Part.Two.2024.1080p.BluRay</title><enclosure url="magnet:?xt=urn:btih:${"2".repeat(40)}&amp;dn=d" type="application/x-bittorrent"/></item>
      <item><title>Dune.Part.Two.2024.720p.WEB</title><link>https://prowlarr.example/1/download?id=3</link></item>
    </channel></rss>`;
    const { fetcher, requests } = stub({ text: movies });
    const releases = await torznabProvider(recipe(), fetcher).releases({ kind: "movie", title: "Dune: Part Two", year: 2024, imdbID: "tt15239678" });
    expect(params(requests[0])).toMatchObject({ t: "movie", imdbid: "15239678" });
    expect(releases.map((r) => [r.infoHash, r.sizeBytes])).toEqual([["1".repeat(40), 9000], ["2".repeat(40), undefined]]);
    expect(releases[1].link).toBe(`magnet:?xt=urn:btih:${"2".repeat(40)}&dn=d`);
  });

  it("a server error says why", async () => {
    const { fetcher } = stub({ text: `<?xml version="1.0"?><error code="100" description="Invalid API Key"/>` });
    const error = await torznabProvider(recipe(), fetcher).releases({ kind: "text", text: "x" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SourceError);
    expect(error).toMatchObject({ source: "mine", message: "said “Invalid API Key”" });
  });

  it("an answer that isn't a feed, an HTTP error and a cut answer are errors", async () => {
    await expect(torznabProvider(recipe(), stub({ text: "<html>login</html>" }).fetcher).releases({ kind: "text", text: "x" })).rejects.toMatchObject({ message: "sent something unreadable" });
    await expect(torznabProvider(recipe(), stub({ status: 401 }).fetcher).releases({ kind: "text", text: "x" })).rejects.toMatchObject({ message: "refused the search" });
    await expect(torznabProvider(recipe(), stub({ text: "<rss><channel><item><title>x", truncated: true }).fetcher).releases({ kind: "text", text: "x" })).rejects.toMatchObject({ truncated: true });
    expect(await torznabProvider(recipe(), stub({ text: "<rss><channel></channel></rss>" }).fetcher).releases({ kind: "text", text: "x" })).toEqual([]);
  });

  it("a plain http server is refused", () => {
    const file = decodeSourcesFile(JSON.stringify({ version: 1, sources: [{ id: "mine", name: "P", type: "torznab", torznab: { url: "http://100.64.0.1:9696/1/api" } }] }));
    expect(file.sources).toEqual([]);
    expect(file.problems[0].message).toContain("https://");
  });

  it("reads items, attributes, CDATA and entities", () => {
    const answer = readTorznab(`<rss><channel><item><title><![CDATA[A & B]]></title><size>12</size>
      <newznab:attr name="Seeders" value="3"/><link>https://x.example/?a=1&amp;b=2</link></item></channel></rss>`);
    expect(answer).toEqual({ items: [{ title: "A & B", size: 12, link: "https://x.example/?a=1&b=2", attributes: { seeders: "3" } }] });
  });
});
