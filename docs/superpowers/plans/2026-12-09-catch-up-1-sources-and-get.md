# Web catch-up part 1: sources and Get — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The web app reads its search sources from `search-sources.json` in the user's put.io (like the native app since build 48), and Get explains itself, offers season packs, shows status marks, avoids duplicates, keeps one version and makes room by longest-unseen download (native builds 46 and 49).

**Architecture:** A TypeScript port of the native recipe engine (`chill-ipad/AMDBCore/Sources/AMDBCore/SearchSources/`) runs in the browser. Every recipe request goes through a new same-origin proxy route that only reaches hosts named in the signed-in account's own file. The Get flow, transfer tracking and Make Room are ported from the native AMDBKit logic onto the web's existing modules.

**Tech Stack:** React 18, TypeScript 5, Vite 6, Vitest 2, @tanstack/react-query 5, Cloudflare Pages Functions.

**Spec:** `docs/superpowers/specs/2026-12-09-catch-up-1-sources-and-get-design.md`. Read it before any task.

## Global Constraints

- Repo: `/Volumes/Dev/Projects/putio-chill-web`, branch `catch-up-1-sources-and-get`. Commands run from the repo root: `npm test` (vitest run), `npm run build` (tsc -b && vite build).
- Native reference repo (read-only): `/Volumes/Dev/Projects/chill-ipad`. When a task says "port X", X is the source of truth for behavior; match it, then write it in this repo's style (small pure functions in `src/lib` or `src/api`, each with a `*.test.ts` next to it; pages and components stay thin).
- No source site names or hosts in shipped code at the end: `apibay`, `eztv`, `knaben`, `torrentgalaxy`, `torrents-csv`, `tgxtablerow`, `accel.li`, `chill.institute` must not appear in `dist/` or `functions/` (test fixtures may contain them).
- The proxy is never open: `/proxy/source/<id>` reaches only HTTPS hosts of that recipe in the caller's own file.
- The put.io token is never logged and never stored server-side except inside a SHA-256 cache key.
- Messages, verbatim: "No search sources are set up. Add search-sources.json to your put.io." · "Already downloading: 42%." · "Already in your put.io." · "put.io refused this version. Try another one." · "Replaced the old version. It's in put.io's Trash." · "No usable season pack either."
- Season offer thresholds: weak = fewer than 5 seeders or no usable episode; offer the pack at ≥ 3× the episode's seeders.
- Recipe limits: version 1 only; unknown keys are errors; HTTPS only; at most 30 sources; answers cut at 5 MB (5_000_000 bytes); 12-second deadline per source.
- No user-facing text says "torrent". UI copy uses "version", "download", "source".
- Never press Get on the user's real put.io account during browser checks. Never push or deploy.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## File map

| File | Status | Job |
|---|---|---|
| `src/api/sources/recipes/sourcesFile.ts` | new | Recipe model, `decodeSourcesFile`, validation, problems |
| `src/api/sources/recipes/template.ts` | new | `{var|transform}` rendering, `templateValues(query, page)` |
| `src/api/sources/recipes/jsonPicker.ts` | new | Path language over JSON |
| `src/api/sources/recipes/htmlPicker.ts` | new | Rows, regex fields, plain text, size parsing |
| `src/api/sources/recipes/recipeProvider.ts` | new | `SourceProvider` for json/html recipes |
| `src/api/sources/recipes/torznab.ts` | new | `SourceProvider` for torznab recipes |
| `src/api/sources/recipes/fetcher.ts` | new | `RecipeFetcher` type, proxy fetcher, 5 MB cut |
| `src/api/sources/recipes/fixtures/` | new | Native `search-sources.json` copy, test-only |
| `src/api/sources/sourceProxy.ts` | new | Pure proxy rule: allowed hosts, upstream request, cache key |
| `src/lib/sourcesFileLookup.ts` | new | Find + download the file in put.io (shared by browser and function) |
| `src/lib/sourcesFile.ts` | new | Browser loader, cached copy, status store, `useSearchSources()` |
| `functions/proxy/[[path]].ts` | modify | Adds the `/proxy/source/` route |
| `vite.config.ts` | modify | Same route in the dev server |
| `src/api/sources/index.ts` | modify | Providers from recipes, failures named by recipe |
| `src/api/sources/types.ts` | modify | `SourceID` becomes `string` |
| `src/api/sources/fileLists.ts` | modify | Reads file lists with recipe paths |
| `src/lib/settings.ts` | modify | Sources become on/off by id; `keepOneVersion` |
| `src/components/settings/Pages.tsx` | modify | Search Sources page; chill account removed; Keep one version toggle |
| `src/lib/getReasons.ts` | new | `explain`, `NoMatchReason`, `reasonMessage`, `userMessage` |
| `src/lib/smartGet.ts` | modify | `SmartGetResult`, season offer, already added, send path |
| `src/components/GetAndWatch.tsx` | modify | Uses results; Whole season section; season dialog; marks |
| `src/components/SeasonQuestion.tsx` | new | The season dialog |
| `src/lib/transfers.ts` | new | Status per target, season coverage, status text, pack episodes |
| `src/state/transfers.tsx` | new | App-wide `useTransfers()` polling, ready handling |
| `src/components/DownloadMark.tsx` | new | Check / clock / exclamation mark |
| `src/lib/versionReplacer.ts` | new | Keep one version decisions |
| `src/lib/makeRoom.ts`, `makeRoomRun.ts`, `components/MakeRoom.tsx` | modify | Download units, longest unseen |
| `src/api/sources/{yts,eztv,apibay,knaben,torrentscsv,torrentgalaxy}.ts` (+ tests) | delete (Task 5) | |
| `src/api/chill.ts`, `src/api/lists/chillCatalog.ts` | delete (Task 5) | |
| `scripts/check-no-source-names.mjs` | new | The grep check |
| `README.md`, `docs/FEATURES.md`, `docs/DEVELOPMENT.md` | modify (Task 12) | |

---

### Task 1: Recipe model, templates and JSON paths

**Files:**
- Create: `src/api/sources/recipes/sourcesFile.ts`, `template.ts`, `jsonPicker.ts`, and a test file for each
- Create: `src/api/sources/recipes/fixtures/search-sources.json` (copy of `/Volumes/Dev/Projects/chill-ipad/sources/search-sources.json`)
- Port: `chill-ipad/AMDBCore/Sources/AMDBCore/SearchSources/SourcesFile.swift`, `RecipeTemplate.swift`, `JSONPicker.swift`; tests in `chill-ipad/AMDBCore/Tests/AMDBCoreTests/` (grep for `SourcesFile`, `RecipeTemplate`, `JSONPicker`) are the test cases to port.

**Interfaces (Produces):**

```ts
// sourcesFile.ts
export const SOURCES_FILE_NAME = "search-sources.json";
export const MAX_SOURCES = 30;
export type QueryKind = "movie" | "episode" | "season" | "text";
export interface RequestRecipe { method: "GET" | "POST"; url: string; query: Record<string, string>; body?: unknown; headers: Record<string, string>; timeout?: number; redirects: boolean; hasIMDb?: boolean }
export interface FieldRecipe { paths: string[]; template?: string; regex?: string; group: number; textGroup?: number; unitGroup?: number; text: boolean; firstWithText: boolean; after?: string; sizeText: boolean }
export type ExcludeRule = { field: string; equals: string } | { field: string; between: [number, number] } | { field: string; in: string[] };
export type MatchRule = { mode: "name" } | { mode: "episodeFields" } | { mode: "titleField"; title: string; year?: string; unlessIMDb: boolean };
export interface SourceRecipe {
  id: string; name: string; tag: string; type: "json" | "html" | "torznab"; kinds: Set<QueryKind>; needsIMDb: boolean;
  requests: RequestRecipe[]; pages?: { param?: string; from: number; max: number; stopBelow?: number };
  results?: string; rows?: { split: string }; fields: Record<string, FieldRecipe>; exclude: ExcludeRule[]; match: MatchRule;
  parsed?: { title?: string; codec?: { field: string; map: Record<string, string>; fallback?: string } };
  fileList?: { url: string; files?: string; name: string; size: string };
  detail?: { url: string; mustStartWith?: string; limit: number; parallel: number; timeout: number; infoHash: string[]; files?: { regex: string; name: number; size: number } };
  torznab?: { url: string; apiKey?: string; categories: { movie: number[]; tv: number[] } };
  trackers: string[];
}
export interface SourceProblem { sourceID?: string; message: string }
export interface SourcesFile { sources: SourceRecipe[]; problems: SourceProblem[] }
export class SourcesFileError extends Error { constructor(message: string, readonly line?: number) }
/** Throws SourcesFileError for a file that can't be used at all (not JSON, wrong version, not an object);
 * a bad recipe becomes a problem and is left out. */
export function decodeSourcesFile(text: string): SourcesFile;
/** Every host a recipe may reach: its request URLs', detail URL's and file-list URL's hosts (templates in the
 * host part are an error at decode time). Lowercase. */
export function recipeHosts(recipe: SourceRecipe): Set<string>;

// template.ts
export function renderTemplate(text: string, lookup: (name: string) => string | undefined, encode?: (v: string) => string): string | undefined;
export function templateValues(query: ReleaseQuery, page?: number): Record<string, string>;

// jsonPicker.ts
export interface JSONItem { value: unknown; parent?: JSONItem }
export function pickItems(root: unknown, path: string | undefined): JSONItem[];
export function pickValue(item: JSONItem, path: string): unknown;
export function pickString(item: JSONItem, path: string): string | undefined;
export function pickNumber(item: JSONItem, path: string): number | undefined;
```

The JSON keys accepted are exactly those of `SourcesFile.swift` (including `trackers`, `magnetName`, `textGroup`, `unitGroup`, `match` as a string or an object, `request` as an object or a list). Line numbers: when `JSON.parse` fails, compute the line from the error's position; for a recipe problem, the line where that recipe's object starts (find it by scanning the text for the recipe's `"id"` value).

- [ ] **Step 1: Copy the fixture.** `mkdir -p src/api/sources/recipes/fixtures && cp /Volumes/Dev/Projects/chill-ipad/sources/search-sources.json src/api/sources/recipes/fixtures/`

- [ ] **Step 2: Write the failing tests** in `src/api/sources/recipes/sourcesFile.test.ts`, `template.test.ts`, `jsonPicker.test.ts`. Port every native test case for these three files. At minimum:

```ts
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decodeSourcesFile, recipeHosts, SourcesFileError } from "./sourcesFile";

const native = readFileSync(new URL("./fixtures/search-sources.json", import.meta.url), "utf8");

describe("decodeSourcesFile", () => {
  it("reads the native file: six sources, no problems", () => {
    const file = decodeSourcesFile(native);
    expect(file.problems).toEqual([]);
    expect(file.sources.map((s) => s.id)).toEqual(["yts", "eztv", "apibay", "knaben", "torrentscsv", "torrentgalaxy"]);
    expect(file.sources[0].requests).toHaveLength(2);
    expect(file.sources[0].requests[0].hasIMDb).toBe(true);
    expect(file.sources[5].requests[0].redirects).toBe(false);
  });
  it("rejects another version", () => {
    expect(() => decodeSourcesFile('{"version": 2, "sources": []}')).toThrow(SourcesFileError);
  });
  it("gives the line of a syntax error", () => {
    try { decodeSourcesFile('{\n"version": 1,\n"sources": [,]\n}'); expect.unreachable(); }
    catch (e) { expect((e as SourcesFileError).line).toBe(3); }
  });
  it("drops only a recipe with an unknown key, and says which", () => {
    const text = JSON.stringify({ version: 1, sources: [
      { id: "a", name: "A", type: "json", request: { url: "https://a.example/s?q={query}" }, fields: { name: "n" }, colour: 1 },
      { id: "b", name: "B", type: "json", request: { url: "https://b.example/s" }, fields: { name: "n" } },
    ] });
    const file = decodeSourcesFile(text);
    expect(file.sources.map((s) => s.id)).toEqual(["b"]);
    expect(file.problems[0]).toMatchObject({ sourceID: "a" });
    expect(file.problems[0].message).toContain("colour");
  });
  it("refuses http: addresses", () => {
    const file = decodeSourcesFile(JSON.stringify({ version: 1, sources: [{ id: "a", name: "A", type: "json", request: { url: "http://a.example/" }, fields: { name: "n" } }] }));
    expect(file.sources).toEqual([]);
    expect(file.problems[0].sourceID).toBe("a");
  });
  it("keeps at most 30 sources", () => {
    const sources = Array.from({ length: 31 }, (_, i) => ({ id: `s${i}`, name: `S${i}`, type: "json", request: { url: `https://s${i}.example/` }, fields: { name: "n" } }));
    const file = decodeSourcesFile(JSON.stringify({ version: 1, sources }));
    expect(file.sources).toHaveLength(30);
    expect(file.problems).toHaveLength(1);
  });
  it("lists a recipe's hosts", () => {
    const tg = decodeSourcesFile(native).sources.find((s) => s.id === "torrentgalaxy")!;
    expect([...recipeHosts(tg)]).toEqual(["torrentgalaxy.info"]);
    const tpb = decodeSourcesFile(native).sources.find((s) => s.id === "apibay")!;
    expect([...recipeHosts(tpb)]).toEqual(["apibay.org"]);
  });
});
```

```ts
// template.test.ts
import { describe, expect, it } from "vitest";
import { renderTemplate, templateValues } from "./template";

describe("renderTemplate", () => {
  const values: Record<string, string> = { title: "Don't Look Up", type: "", quality: "1080p" };
  const lookup = (k: string) => values[k];
  it("keywords removes apostrophes and turns punctuation into spaces", () => {
    expect(renderTemplate("{title|keywords}", lookup)).toBe("Dont Look Up");
  });
  it("upper and default", () => {
    expect(renderTemplate("[{type|upper|default:WEB}] [{quality|upper}]", lookup)).toBe("[WEB] [1080P]");
  });
  it("encodes values, not the template", () => {
    expect(renderTemplate("https://x.example/?q={title}", lookup, encodeURIComponent)).toBe("https://x.example/?q=Don't%20Look%20Up");
  });
  it("a missing variable without a default fails", () => {
    expect(renderTemplate("{nope}", lookup)).toBeUndefined();
  });
});

describe("templateValues", () => {
  it("episode", () => {
    expect(templateValues({ kind: "episode", title: "Severance", imdbID: "tt11280740", season: 2, episode: 4 }, 1)).toMatchObject({
      query: "Severance S02E04", title: "Severance", imdb: "tt11280740", imdbDigits: "11280740", season: "2", episode: "4", page: "1",
    });
  });
});
```

Match the native outputs exactly where the native tests assert them (for example the exact `keywords` result and `pathEncode`); if a value above disagrees with the native test, the native test wins.

```ts
// jsonPicker.test.ts
import { describe, expect, it } from "vitest";
import { pickItems, pickNumber, pickString } from "./jsonPicker";

describe("jsonPicker", () => {
  const root = { data: { movies: [{ title: "Dune", year: 2021, torrents: [{ quality: "1080p", seeds: "12" }, { quality: "2160p", seeds: 3 }] }] } };
  it("steps into lists and reaches the parent", () => {
    const items = pickItems(root, "data.movies[].torrents[]");
    expect(items).toHaveLength(2);
    expect(pickString(items[0], "parent.title")).toBe("Dune");
    expect(pickNumber(items[0], "seeds")).toBe(12);
    expect(pickNumber(items[1], "parent.year")).toBe(2021);
  });
  it("no path: the root list", () => {
    expect(pickItems([{ a: 1 }, { a: 2 }], undefined)).toHaveLength(2);
  });
  it("missing keys give nothing", () => {
    expect(pickItems({}, "data.movies[]")).toEqual([]);
    expect(pickString({ value: {} }, "a.b")).toBeUndefined();
  });
  it("indexes", () => {
    expect(pickString({ value: { name: ["x.mkv"] } }, "name[0]")).toBe("x.mkv");
  });
});
```

- [ ] **Step 3: Run them to see them fail.** `npx vitest run src/api/sources/recipes` → FAIL (modules missing).
- [ ] **Step 4: Port the three Swift files** to the interfaces above until the tests pass.
- [ ] **Step 5: Run.** `npx vitest run src/api/sources/recipes` → PASS. `npx tsc -b` → no errors.
- [ ] **Step 6: Commit.** `git add src/api/sources/recipes && git commit -m "Recipe file model, templates and JSON paths (port of the native engine)"`

---

### Task 2: Recipe providers, with parity against the old providers

**Files:**
- Create: `src/api/sources/recipes/fetcher.ts`, `htmlPicker.ts`, `recipeProvider.ts`, `torznab.ts`, tests `htmlPicker.test.ts`, `recipeProvider.test.ts`, `torznab.test.ts`, `parity.test.ts`
- Port: `RecipeProvider.swift` (including `HTMLRow`), `TorznabProvider.swift`, and the native tests that cover them.
- Read (do not change yet): the old providers `src/api/sources/{yts,eztv,apibay,knaben,torrentscsv,torrentgalaxy}.ts`, `src/api/sources/sources.test.ts`, `src/api/sources/torrentgalaxy.test.ts`, `src/api/sources/fileLists.ts`.

**Interfaces:**
- Consumes: Task 1's `SourceRecipe`, `renderTemplate`, `templateValues`, `pickItems/pickValue/pickString/pickNumber`; existing `Release`, `ReleaseQuery`, `SourceProvider`, `matchesQuery`, `searchText`, `queryIMDbID`, `lossyNumber`, `SourceError` from `src/api/sources/types.ts`; `parseRelease` from `src/lib/releaseName.ts`; `magnet` helpers in `src/api/sources/magnet.ts`.
- Produces:

```ts
// fetcher.ts
export const MAX_ANSWER_BYTES = 5_000_000;
export interface RecipeRequest { method: "GET" | "HEAD" | "POST"; url: string; body?: string; contentType?: string; signal?: AbortSignal }
export interface RecipeResponse { status: number; text: string; truncated: boolean }
/** How a recipe reaches the network. The app's fetcher goes through /proxy/source/<recipeID>; tests pass a fake. */
export type RecipeFetcher = (recipeID: string, request: RecipeRequest) => Promise<RecipeResponse>;
/** The browser fetcher: POST/GET to `/proxy/source/<id>?url=<encoded>` with x-putio-token and x-sources-version. */
export function proxyFetcher(token: () => string | undefined, sourcesVersion: () => string | undefined): RecipeFetcher;
/** Reads a body up to MAX_ANSWER_BYTES and says whether it was cut. */
export async function readCapped(response: Response, max?: number): Promise<{ text: string; truncated: boolean }>;

// recipeProvider.ts
export function recipeProvider(recipe: SourceRecipe, fetcher: RecipeFetcher): SourceProvider; // json + html
// torznab.ts
export function torznabProvider(recipe: SourceRecipe, fetcher: RecipeFetcher): SourceProvider;
// providers from a file
export function providersFromFile(file: SourcesFile, fetcher: RecipeFetcher): SourceProvider[]; // in recipeProvider.ts
```

`SourceProvider.id` stays the recipe id; the `Release.sources` tag is the recipe's `tag`. A truncated answer is still parsed, and the provider throws nothing for it but the aggregator reports it (Task 5 shows "answer cut at 5 MB"); expose it by having the provider attach `truncated: true` to a `SourceError` only when nothing could be parsed. A recipe's request headers are NOT sent by the browser (the proxy adds them, Task 3); the fetcher only sends method, URL, body and content type.

Release fields the engine fills, exactly as the old providers do: `name`, `link` (magnet field, else a magnet built from the hash with the file's `trackers` and `magnetName`, else `link`; none → dropped), `infoHash` (lowercase 40-hex; 32-char base32 converted as `magnet.ts` does), `sizeBytes`, `seeders`, `sources: [tag]`, `parsed` (with `parsed.title` / `codec` overrides), `files` (detail pages), `fileListURL` (rendered `fileList.url`).

- [ ] **Step 1: Write the parity test first** (`parity.test.ts`). For every canned answer the old tests use (each `it` in `sources.test.ts` stubs `fetch` with a JSON answer; `torrentgalaxy.test.ts` uses `src/api/sources/fixtures/*.html`), run the old provider and the recipe provider on the same query and answer, and compare:

```ts
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { decodeSourcesFile } from "./sourcesFile";
import { recipeProvider } from "./recipeProvider";
import type { RecipeFetcher } from "./fetcher";
import type { Release, ReleaseQuery, SourceProvider } from "../types";

const file = decodeSourcesFile(readFileSync(new URL("./fixtures/search-sources.json", import.meta.url), "utf8"));
const recipe = (id: string) => file.sources.find((s) => s.id === id)!;

/** Answers by URL substring, for both the old providers' fetch and the recipe fetcher. */
function answers(map: Record<string, string>) {
  const find = (url: string) => Object.entries(map).find(([k]) => url.includes(k))?.[1];
  const fetcher: RecipeFetcher = async (_id, req) => {
    const text = find(req.url);
    return text === undefined ? { status: 404, text: "", truncated: false } : { status: 200, text, truncated: false };
  };
  const fetchStub = vi.fn(async (input: RequestInfo | URL) => {
    const text = find(String(input));
    return new Response(text ?? "", { status: text === undefined ? 404 : 200 });
  });
  return { fetcher, fetchStub };
}

const comparable = (r: Release) => ({
  name: r.name, link: r.link, infoHash: r.infoHash, sizeBytes: r.sizeBytes, seeders: r.seeders, sources: r.sources,
  parsed: r.parsed, files: r.files, fileListURL: r.fileListURL?.replace(/^.*[?&]url=/, ""),
});

async function same(old: SourceProvider, id: string, query: ReleaseQuery, map: Record<string, string>) {
  const { fetcher, fetchStub } = answers(map);
  vi.stubGlobal("fetch", fetchStub);
  const before = (await old.releases(query)).map(comparable);
  vi.unstubAllGlobals();
  const after = (await recipeProvider(recipe(id), fetcher).releases(query)).map(comparable);
  expect(after).toEqual(before);
  expect(after.length).toBeGreaterThan(0);
}
```

Then one `it` per canned answer, reusing the exact JSON strings and queries from `sources.test.ts` and the TorrentGalaxy fixtures (search movie, search TV, detail, empty). The old providers' `sources` tags must equal the recipe `tag`s; where an old provider used a different tag (for example "TPB"), the recipe file already uses the same, so a mismatch is a bug in the port. `fileListURL` is compared after stripping the proxy prefix, because the old apibay URL goes through `/proxy/apibay/`.

- [ ] **Step 2: Port the native RecipeProvider/HTMLRow/Torznab unit tests** into `recipeProvider.test.ts`, `htmlPicker.test.ts`, `torznab.test.ts`, plus these:

```ts
it("stops paging at a short page (EZTV)", async () => { /* page 1: 100 results, page 2: 40 → 2 requests, 140 results before matching */ });
it("uses the first request whose when matches", async () => { /* YTS: with imdb → query_term=tt…&limit=5; without → title, limit=20 */ });
it("skips a needsIMDb recipe without an IMDb id", async () => { /* no request made, [] returned */ });
it("skips kinds the recipe doesn't answer", async () => { /* yts with an episode query → no request */ });
it("detail pages: 8 at most, 4 at a time, most seeded first", async () => { /* count concurrent calls with a fetcher that awaits a gate */ });
it("torznab: movie by imdbid, results need a magnet or hash", async () => { /* RSS with three items, one with only a download link → 2 releases */ });
it("an answer over 5 MB is cut and reported", async () => { /* fetcher returns truncated: true with unparsable text → SourceError mentioning 5 MB */ });
```

Each test gets a full body when written; the comments give the setup and assertion.

- [ ] **Step 3: Run and see the failures.** `npx vitest run src/api/sources/recipes` → FAIL.
- [ ] **Step 4: Implement** `fetcher.ts`, `htmlPicker.ts`, `recipeProvider.ts`, `torznab.ts` by porting the Swift files.
- [ ] **Step 5: Run.** `npx vitest run src/api/sources` → PASS, including every old provider test (nothing old is deleted yet). `npx tsc -b` clean.
- [ ] **Step 6: Commit.** `git commit -m "Recipe providers for json, html and torznab, matching the old providers on every saved answer"`

---

### Task 3: The proxy reaches only hosts in the caller's own file

**Files:**
- Create: `src/lib/sourcesFileLookup.ts` (+ test), `src/api/sources/sourceProxy.ts` (+ `sourceProxy.test.ts`)
- Modify: `functions/proxy/[[path]].ts`, `vite.config.ts`

**Interfaces:**
- Consumes: Task 1 `decodeSourcesFile`, `recipeHosts`, `SOURCES_FILE_NAME`; Task 2 `MAX_ANSWER_BYTES`, `readCapped`.
- Produces:

```ts
// sourcesFileLookup.ts: works in the browser and in a Worker (fetch only, no DOM)
export interface FoundSourcesFile { fileID: number; updatedAt: string; text: string }
/** Lists put.io's top folder (GET https://api.put.io/v2/files/list?parent_id=0 with Bearer token), finds
 * search-sources.json (exact name, case-insensitive), downloads it (GET /v2/files/<id>/url → url, then fetch).
 * undefined when there is no such file. Throws PutioError-like { status } on 401 or network errors. */
export async function lookupSourcesFile(token: string, fetchImpl?: typeof fetch): Promise<FoundSourcesFile | undefined>;
export const sourcesVersion = (f: Pick<FoundSourcesFile, "fileID" | "updatedAt">) => `${f.fileID}:${f.updatedAt}`;

// sourceProxy.ts: pure parts of the route
export const SOURCE_PROXY_PREFIX = "/proxy/source/";
export function parseSourceProxyPath(pathname: string): string | undefined; // recipe id or undefined
/** Checks the target URL against the recipe: https, no credentials, host in recipeHosts. */
export function allowedTarget(recipe: SourceRecipe, target: string): URL | undefined;
/** The headers to send upstream: the recipe's request headers (first request) plus content-type from the caller. */
export function upstreamHeaders(recipe: SourceRecipe, contentType: string | null): Record<string, string>;
export async function cacheKey(token: string, version: string): Promise<string>; // hex SHA-256 of `${token}|${version}`
/** The whole route, with fetch, the file lookup and a cache injected so it's testable and shared by the
 * Pages Function and the dev server. */
export async function handleSourceProxy(request: Request, deps: {
  fetch: typeof fetch;
  lookup: (token: string) => Promise<FoundSourcesFile | undefined>;
  cache: { get(key: string): Promise<string | undefined>; put(key: string, fileText: string): Promise<void> };
}): Promise<Response>;
```

Route behavior (spec section 2), in order: recipe id from the path; `x-putio-token` missing → 401; `url` query missing or `allowedTarget` fails → 403 (after the file is known); file from cache when `x-sources-version` is given and a cached text exists under `cacheKey(token, version)`, else `lookup(token)` (put.io 401 → 401; no file → 404) and cache it under the found file's version; recipe not in the file → 404; method must be the recipe's (GET/HEAD/POST); fetch upstream with `upstreamHeaders`, body for POST, `redirect: "manual"`. A 3xx: when any of the recipe's requests has `redirects: false`, return the 3xx status with an empty body; otherwise follow up to 3 redirects, each checked with `allowedTarget` (a failed check → 403). Response: status, body capped with `readCapped` (header `x-answer-truncated: 1` when cut), content type, `Cache-Control: no-store`. Never log the token.

The Cloudflare cache adapter (in the function): `caches.default` keyed by `https://cache.invalid/sources/<cacheKey>` with `Cache-Control: max-age=3600`. The dev-server adapter: an in-memory `Map` with a one-hour expiry.

- [ ] **Step 1: Failing tests** in `src/api/sources/sourceProxy.test.ts` (use the native fixture file as the lookup result and a stub fetch that records calls):

```ts
const recipesText = readFileSync(new URL("./recipes/fixtures/search-sources.json", import.meta.url), "utf8");
const found = { fileID: 7, updatedAt: "2026-12-01T00:00:00", text: recipesText };
function deps(upstream: (url: string, init: RequestInit) => Response = () => new Response("[]", { headers: { "content-type": "application/json" } })) {
  const calls: { url: string; init: RequestInit }[] = [];
  const store = new Map<string, string>();
  let lookups = 0;
  return {
    calls, get lookups() { return lookups; },
    deps: {
      fetch: (async (url: string, init: RequestInit) => { calls.push({ url, init }); return upstream(url, init); }) as typeof fetch,
      lookup: async (token: string) => { lookups++; return token === "good" ? found : undefined; },
      cache: { get: async (k: string) => store.get(k), put: async (k: string, v: string) => { store.set(k, v); } },
    },
  };
}
const req = (path: string, headers: Record<string, string> = { "x-putio-token": "good" }, method = "GET") =>
  new Request(`https://app.example${path}`, { method, headers });
const tpb = (q: string) => `/proxy/source/apibay?url=${encodeURIComponent(`https://apibay.org/q.php?q=${q}&cat=0`)}`;

it("no token → 401", async () => { expect((await handleSourceProxy(req(tpb("dune"), {}), deps().deps)).status).toBe(401); });
it("a token with no file → 404", async () => { expect((await handleSourceProxy(req(tpb("dune"), { "x-putio-token": "other" }), deps().deps)).status).toBe(404); });
it("unknown recipe → 404", async () => { expect((await handleSourceProxy(req("/proxy/source/nope?url=https%3A%2F%2Fapibay.org%2F"), deps().deps)).status).toBe(404); });
it("a host of another recipe → 403", async () => {
  const d = deps();
  expect((await handleSourceProxy(req(`/proxy/source/apibay?url=${encodeURIComponent("https://api.knaben.org/v1")}`), d.deps)).status).toBe(403);
  expect(d.calls).toEqual([]);
});
it("http: and credentials → 403", async () => {
  for (const u of ["http://apibay.org/q.php", "https://x:y@apibay.org/q.php"]) {
    expect((await handleSourceProxy(req(`/proxy/source/apibay?url=${encodeURIComponent(u)}`), deps().deps)).status).toBe(403);
  }
});
it("forwards with the recipe's headers and no cookies", async () => {
  const d = deps();
  const url = `/proxy/source/torrentgalaxy?url=${encodeURIComponent("https://torrentgalaxy.info/get-posts/keywords:dune:order:-se/")}`;
  await handleSourceProxy(new Request(`https://app.example${url}`, { headers: { "x-putio-token": "good", cookie: "a=b" } }), d.deps);
  const sent = d.calls[0].init.headers as Record<string, string>;
  expect(sent["User-Agent"]).toContain("Safari");
  expect(Object.keys(sent).map((k) => k.toLowerCase())).not.toContain("cookie");
  expect(Object.keys(sent).map((k) => k.toLowerCase())).not.toContain("x-putio-token");
});
it("redirects: false returns the redirect", async () => {
  const d = deps(() => new Response(null, { status: 302, headers: { location: "https://torrentgalaxy.info/" } }));
  const url = `/proxy/source/torrentgalaxy?url=${encodeURIComponent("https://torrentgalaxy.info/post-detail/abc")}`;
  expect((await handleSourceProxy(req(url), d.deps)).status).toBe(302);
  expect(d.calls).toHaveLength(1);
});
it("a redirect off the recipe's hosts → 403", async () => {
  const d = deps((u) => u.includes("apibay") ? new Response(null, { status: 301, headers: { location: "https://evil.example/" } }) : new Response("x"));
  expect((await handleSourceProxy(req(tpb("dune")), d.deps)).status).toBe(403);
});
it("caches the file by version", async () => {
  const d = deps();
  const h = { "x-putio-token": "good", "x-sources-version": "7:2026-12-01T00:00:00" };
  await handleSourceProxy(req(tpb("a"), h), d.deps);
  await handleSourceProxy(req(tpb("b"), h), d.deps);
  expect(d.lookups).toBe(1);
  await handleSourceProxy(req(tpb("c"), { ...h, "x-sources-version": "7:2026-12-02T00:00:00" }), d.deps);
  expect(d.lookups).toBe(2);
});
it("cuts answers at 5 MB", async () => {
  const d = deps(() => new Response("x".repeat(5_000_001)));
  const res = await handleSourceProxy(req(tpb("dune")), d.deps);
  expect(res.headers.get("x-answer-truncated")).toBe("1");
  expect((await res.text()).length).toBe(5_000_000);
});
```

Also `sourcesFileLookup.test.ts`: no file → undefined; a file named `Search-Sources.json` is found; the download follows `/files/<id>/url`; 401 rejects with `status: 401`.

- [ ] **Step 2: Run.** `npx vitest run src/api/sources/sourceProxy.test.ts src/lib/sourcesFileLookup.test.ts` → FAIL.
- [ ] **Step 3: Implement** `sourcesFileLookup.ts` and `sourceProxy.ts`.
- [ ] **Step 4: Wire the route.** In `functions/proxy/[[path]].ts`, before `resolveProxy`: `if (url.pathname.startsWith(SOURCE_PROXY_PREFIX)) return handleSourceProxy(request, { fetch, lookup: (t) => lookupSourcesFile(t), cache: cloudflareCache })` with the `caches.default` adapter described above. In `vite.config.ts`, add the same route to the existing dev proxy middleware (convert the Node request to a `Request`, the `Response` back), with the in-memory cache.
- [ ] **Step 5: Run.** `npm test` → PASS. `npm run build` → succeeds.
- [ ] **Step 6: Commit.** `git commit -m "Proxy route for search sources: only hosts in the caller's own search-sources.json"`

---

### Task 4: Loading the file in the browser, and sources in Settings by id

**Files:**
- Create: `src/lib/sourcesFile.ts` (+ `sourcesFile.test.ts`)
- Modify: `src/lib/settings.ts`, `src/api/sources/types.ts` (`SourceID = string`), `src/state/session.tsx` (start the loader after sign-in), `src/lib/storage.ts` (a key for the cached copy)
- Port: `chill-ipad/AMDBCore/Sources/AMDBKit/SourcesFileLoader.swift` and its tests (`SourcesFileLoaderTests.swift`).

**Interfaces:**
- Consumes: Task 1 `decodeSourcesFile`, `SourcesFile`, `SourcesFileError`; Task 3 `lookupSourcesFile`, `sourcesVersion`.
- Produces:

```ts
export type SourcesStatus =
  | { state: "unknown" }                                  // not read yet this session and nothing cached
  | { state: "none"; readAt: number }                     // no file in put.io
  | { state: "loaded"; file: SourcesFile; version: string; readAt: number; error?: { message: string; line?: number } } // error: the newest copy was broken, this is the last good one
  | { state: "error"; message: string; line?: number; readAt: number };  // broken file and no good copy
export function sourcesStatus(): SourcesStatus;
export function useSearchSources(): SourcesStatus;
/** Reads now. `force` ignores the hourly limit (Reload). Never throws; failures land in the status. */
export async function reloadSourcesFile(token: string, options?: { force?: boolean; lookup?: typeof lookupSourcesFile }): Promise<SourcesStatus>;
/** Starts reading at sign-in and launch, and when the tab becomes visible at most once an hour; returns a stop function. */
export function startSourcesFileLoader(token: () => string | undefined): () => void;
export function clearSourcesFile(): void; // sign-out
export const sourcesVersionHeader = () => string | undefined; // the loaded version, for the proxy fetcher
```

Settings: `SourceConfig` becomes `{ id: string; enabled: boolean }` (no name); `defaultSettings.sources = []`; `load()` keeps saved `{id, enabled}` pairs except `chill`, and drops `name`. A source with no saved entry is on. New helper `isSourceOn(settings, id) => settings.sources.find(s => s.id === id)?.enabled ?? true`, and `setSourceOn(id, on)`. Add `keepOneVersion: boolean` (default `true`) to `AppSettings` now so later tasks have it.

- [ ] **Step 1: Failing tests** (`sourcesFile.test.ts`), with a fake `lookup`:

```ts
it("no file → none", async () => { expect((await reloadSourcesFile("t", { force: true, lookup: async () => undefined })).state).toBe("none"); });
it("a good file → loaded with its version", async () => {
  const s = await reloadSourcesFile("t", { force: true, lookup: async () => ({ fileID: 1, updatedAt: "u1", text: good }) });
  expect(s).toMatchObject({ state: "loaded", version: "1:u1" });
});
it("a broken file keeps the last good copy and reports the error", async () => {
  await reloadSourcesFile("t", { force: true, lookup: async () => ({ fileID: 1, updatedAt: "u1", text: good }) });
  const s = await reloadSourcesFile("t", { force: true, lookup: async () => ({ fileID: 1, updatedAt: "u2", text: "{" }) });
  expect(s.state).toBe("loaded");
  expect(s.state === "loaded" && s.error?.line).toBe(1);
});
it("the file deleted → none", async () => { /* good, then lookup → undefined → state none, cached copy cleared */ });
it("put.io unreachable keeps what was loaded", async () => { /* good, then lookup throws → still loaded, no error field */ });
it("reads at most once an hour unless forced", async () => { /* vi.useFakeTimers; two non-forced reads 10 min apart → lookup called once; 61 min later → twice */ });
it("survives a reload of the page (cached copy)", async () => { /* good; vi.resetModules(); re-import → state loaded before any lookup */ });
```

And in `src/lib/settings.test.ts` (create if missing): saved `[{id:"chill",…},{id:"yts",name:"YTS",enabled:false}]` loads as `[{id:"yts",enabled:false}]`; `isSourceOn` of an unknown id is `true`; `keepOneVersion` defaults to `true`.

- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Wire** `startSourcesFileLoader` into `SessionProvider` (start when a put.io token exists, `clearSourcesFile()` on sign-out). Fix the compile errors `SourceID = string` and the new `SourceConfig` cause, keeping the old providers compiling (they are deleted in Task 5).
- [ ] **Step 5: Run.** `npm test` and `npx tsc -b` → PASS.
- [ ] **Step 6: Commit.** `git commit -m "Read search-sources.json from put.io in the browser; sources on/off by id"`

---

### Task 5: Switch to recipe sources; Search Sources settings; remove the old providers and chill.institute

**Files:**
- Modify: `src/api/sources/index.ts`, `src/api/sources/fileLists.ts`, `src/components/GetAndWatch.tsx`, `src/components/settings/Pages.tsx`, `src/state/session.tsx`, `src/lib/settings.ts`, `src/lib/releaseQuery.ts` (no-sources message), `src/api/sources/proxyTargets.ts` (remove apibay, knaben, torrentgalaxy targets), `src/api/lists/titles.ts` and any list code that used chill, `package.json` (script), `src/lib/releaseSafety.test.ts` and `src/api/lists/lists.test.ts` (chill references)
- Delete: `src/api/sources/{yts,eztv,apibay,knaben,torrentscsv,torrentgalaxy}.ts`, `torrentgalaxy.test.ts`, the old-provider parts of `sources.test.ts`, `src/api/chill.ts`, `src/api/lists/chillCatalog.ts`, `src/api/sources/recipes/parity.test.ts` (its job is done; move the canned answers it used into `recipeProvider.test.ts` as recipe tests first)
- Create: `scripts/check-no-source-names.mjs`

**Interfaces:**
- Consumes: Task 2 `providersFromFile`, `proxyFetcher`; Task 4 `useSearchSources`, `sourcesStatus`, `isSourceOn`, `sourcesVersionHeader`.
- Produces:

```ts
// index.ts
export function enabledProviders(settings: Pick<AppSettings, "sources">, status: SourcesStatus, fetcher: RecipeFetcher): SourceProvider[];
export function sourceName(status: SourcesStatus, id: string): string; // recipe name, else the id
export const NO_SOURCES_MESSAGE = "No search sources are set up. Add search-sources.json to your put.io.";
```

Failure messages use `sourceName`. `fileLists.ts` reads a release's `fileListURL` (now a proxy URL from the recipe's `fileList.url`) and parses it with the recipe's `files`/`name`/`size` paths: pass the recipe along, keyed by the release's source id (add `sourceID?: string` to `Release`, set by the engine).

Settings → **Search Sources** page (replaces Sources; `?page=sources` keeps working):
- loaded: "N sources from search-sources.json · read 2 min ago" (relative time); when `error` is set, the error and its line under it; a **Reload from put.io** button (`reloadSourcesFile(token, { force: true })`); one row per recipe: name, tag, on/off switch (`setSourceOn`), and its last error from the last search (keep a small in-memory map `lastSourceErrors` in `index.ts`, filled by `searchReleases`).
- file problems (bad recipes): listed with the source id.
- none: "Search sources come from a file named search-sources.json in the top folder of your put.io (Your Files, not inside a folder). The Putio & Chill app on iPhone, iPad, Mac and Apple TV reads the same file. Upload it on put.io's website, then tap Reload." plus Reload.
- error with no good copy: the error with its line, plus Reload.
- Remove the chill.institute account from Connected Services, and the chill session fields.

`GetAndWatch`: `canGet` is true only with put.io and at least one enabled provider; when the status has no sources, Get and Versions show `NO_SOURCES_MESSAGE` (replace "Every source is turned off…" only for the no-file case; keep that sentence when the file has sources but all are off).

`scripts/check-no-source-names.mjs`: walks `dist/` and `functions/`, fails (exit 1) listing file and word when any of `apibay`, `eztv`, `knaben`, `torrentgalaxy`, `torrents-csv`, `tgxtablerow`, `accel.li`, `chill.institute` appears (case-insensitive). Add `"check:names": "node scripts/check-no-source-names.mjs"` to `package.json`.

- [ ] **Step 1: Move the parity cases** into `recipeProvider.test.ts` as plain recipe tests (same canned answers, expected values now literal), then delete `parity.test.ts`.
- [ ] **Step 2: Tests for the new index logic** in `src/api/sources/sources.test.ts` (rewrite the file around recipes): `enabledProviders` with status `none` → `[]`; with a loaded file and one source off → the rest, in file order; a failure message uses the recipe name; `mergeReleases`, `sortReleases`, `screenReleases` tests stay as they are.
- [ ] **Step 3: Run** → FAIL where expected. **Step 4: Implement** the switch, the Settings page and the deletions. Fix every import of deleted modules.
- [ ] **Step 5: Run.** `npm test` → PASS. `npm run build && npm run check:names` → both succeed (check prints nothing and exits 0).
- [ ] **Step 6: Browser check.** `npm run dev`, open `http://localhost:5173/settings?page=sources`. If signed in, the page shows the file's status (the user's put.io has the native file). Do not press Get. Take note of what it shows for the final report.
- [ ] **Step 7: Commit.** `git commit -m "Search sources come only from search-sources.json; remove built-in sources and chill.institute"`

---

### Task 6: Get says why

**Files:**
- Create: `src/lib/getReasons.ts` (+ test)
- Modify: `src/lib/smartGet.ts`, `src/components/GetAndWatch.tsx`, `src/pages/Player.tsx` (next-up Get), `src/lib/releaseQuery.ts` (`noVersionsMessage` uses reasons)
- Port: `SmartPicker.explain` and `NoMatchReason.message` from `chill-ipad/AMDBCore/Sources/AMDBKit/Watching.swift` (grep `NoMatchReason`, `explain`), and their tests in `WatchingTests.swift`.

**Interfaces:**
- Consumes: `pickRelease`, `pickCheckedRelease` (smartGet.ts), `ReleaseSnapshot` and `SourceFailure` (index.ts), `NO_SOURCES_MESSAGE`.
- Produces:

```ts
export type NoMatchReason =
  | { kind: "noSources" }
  | { kind: "sourcesDidNotAnswer"; names: string[] }
  | { kind: "nothingFound"; failed: string[] }
  | { kind: "noneUsable"; found: number; dead: number; tooBig: number; discImage: number; fake: number; failed: string[] };
export function explain(releases: Release[], rule: SmartGetRule, hiddenFake: number): Omit<Extract<NoMatchReason, { kind: "noneUsable" }>, "kind" | "failed">;
/** "No sources answered (Knaben, EZTV). Check your connection or VPN." etc.; `what` is "S02E05" or the title. */
export function reasonMessage(reason: NoMatchReason, what: string): string;
/** A readable message for any error from put.io or a source; never contains "http(" or a bare status code. */
export function userMessage(error: unknown): string;

// smartGet.ts
export type SmartGetResult =
  | { kind: "sent"; release: Release; transfer: PutioTransfer }
  | { kind: "noMatch"; reason: NoMatchReason }
  | { kind: "seasonOffer"; offer: SeasonOffer }     // filled in Task 7
  | { kind: "failed"; message: string };
export interface SeasonOffer { pack: Release; episode?: Release; season: number; episodeNumber: number; packEpisodes?: number }
```

Wording must match the native `NoMatchReason.message` strings exactly (read them from `Watching.swift`). Failed sources are named only when nothing usable came back.

- [ ] **Step 1: Failing tests** (`getReasons.test.ts`): `explain` counts one dead, one over 10 GB, one `.iso`, and reports `hiddenFake` as `fake`; each `reasonMessage` case against the native strings; `userMessage(new PutioError(400, "…"))` doesn't contain "400" unless put.io gave words, and never "http(".
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement**, then change the Get flow in `GetAndWatch.tsx` to a `smartGet(target): Promise<SmartGetResult>` in `smartGet.ts` (search → pick → send) and show `reasonMessage` in a toast followed by Versions for `noMatch`, the message for `failed`. In `Player.tsx`, next-up uses `reasonMessage` instead of its generic text and shows `failed` messages.
- [ ] **Step 4: Run.** `npm test`, `npx tsc -b` → PASS.
- [ ] **Step 5: Commit.** `git commit -m "Get says why nothing was sent"`

---

### Task 7: Season offer, Whole season in Versions, packs for one episode

**Files:**
- Create: `src/components/SeasonQuestion.tsx`
- Modify: `src/lib/smartGet.ts` (+ `smartGet.test.ts`), `src/components/GetAndWatch.tsx`, `src/pages/Player.tsx`, `src/lib/library.ts` (record every episode of a finished pack)
- Port: the season part of `AppModel.smartGet` (`chill-ipad/AMDBCore/Sources/AMDBKit/AppModel.swift`, grep `seasonOffer`) and `EpisodeNumbering.packEpisodes` use in `TransferMonitor.swift`; tests in `AppModelTests.swift`.

**Interfaces:**
- Consumes: Task 6 `SmartGetResult`, `SeasonOffer`, `NoMatchReason`; `catalogSeasonCount` (state/hooks.tsx) for the episode count.
- Produces:

```ts
// smartGet.ts
export const WEAK_SEEDERS = 5;
export const PACK_SEEDER_FACTOR = 3;
/** Pure: given the episode pick (or none) and the season search, what to do. */
export function seasonDecision(episode: Release | undefined, packs: Release[], rule: SmartGetRule, seasonEpisodes: number | undefined):
  | { kind: "episode"; release: Release } | { kind: "offer"; pack: Release } | { kind: "none" };
export async function sendRelease(putio: PutioClient, release: Release, target: GetTargetForSend): Promise<PutioTransfer>; // the send half (space check, make room, already added in Task 9)
// SeasonQuestion.tsx
export function SeasonQuestion(props: { offer: SeasonOffer; showTitle: string; onSeason(): void; onEpisode(): void; onChoose(): void; onCancel(): void }): JSX.Element;
```

Rules (spec section 3): weak = no usable episode or best < 5 seeders; only then search the season; pack cap = `maxSizeGB × seasonEpisodes` (no cap when unknown); offer when no usable episode, or pack seeders ≥ 3 × episode seeders; else send the weak episode, or `noMatch` whose message ends "No usable season pack either." Choosing the season sends the pack with the episode's target (season + episode set). Dialog text and buttons exactly as the spec.

Versions for an episode: run the season query alongside; render a **Whole season** heading and its releases after the episode's; "No versions of this episode" only when both are empty.

Packs: when a tracked transfer for a TV target finishes and its `file_id` is a folder, list it, match every video with the existing episode parser (`releaseName.ts`), record them in the library (`library.ts` already matches folder contents on refresh: trigger `refreshLibrary(putio, true)` and make sure the title page's auto-play opens the target episode's file). If the target episode isn't among them, toast "Season N finished, but episode E wasn't in it. The other episodes are in your library."

Player next-up: a weak episode is sent as before; a missing one says "Episode E isn't available on its own. Season S is: get it from the show's page."

- [ ] **Step 1: Failing tests** for `seasonDecision`: missing episode + healthy pack → offer; episode 2 seeders + pack 7 seeders → offer; episode 2 + pack 4 → episode; episode 9 seeders → episode and no season search (assert through `smartGet` with a fake search that counts calls); pack cap scales with 10 episodes; unknown count → a 200 GB pack is allowed. And for pack completion: a pack folder with E01–E08 for target E03 → E03's file id; without E03 → the message.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** `npm test`, `npx tsc -b` → PASS.
- [ ] **Step 5: Commit.** `git commit -m "Offer the season when an episode is missing or weak; Whole season in Versions"`

---

### Task 8: App-wide transfer tracking and status marks

**Files:**
- Create: `src/lib/transfers.ts` (+ test), `src/state/transfers.tsx`, `src/components/DownloadMark.tsx`
- Modify: `src/lib/smartGet.ts` (`PendingTransfer.infoHash`), `src/pages/Library.tsx` (use the shared hook), `src/pages/Title.tsx` and the episode list / season picker components it uses, `src/components/GetAndWatch.tsx` (Versions rows), `src/App.tsx` (provider)
- Port: `TransferMonitor.latest/season/statusText` from `TransferMonitor.swift`.

**Interfaces:**
- Produces:

```ts
// transfers.ts
export type MarkState = { kind: "ready" } | { kind: "downloading"; percent: number; speed?: number; stalled: boolean } | { kind: "failed" };
export function statusText(t: PutioTransfer): string; // "42% · 5.1 MB/s", "42%", "Stalled: no peers"
/** The newest transfer for an episode: its own, or its season's (episode undefined). */
export function transferFor(pending: PendingTransfer[], live: PutioTransfer[], tmdbID: number, season?: number, episode?: number): PutioTransfer | undefined;
export function seasonTransfer(pending: PendingTransfer[], live: PutioTransfer[], tmdbID: number, season: number): PutioTransfer | undefined;
export function markFor(t: PutioTransfer | undefined): MarkState | undefined;
export const hashOf = (link: string) => string | undefined; // from a magnet link
// state/transfers.tsx
export function TransfersProvider(props: { children: ReactNode }): JSX.Element; // one ["transfers"] query, refetch every 5 s while any pending transfer is running, else every 60 s
export function useTransfers(): { live: PutioTransfer[]; pending: PendingTransfer[]; byHash: Map<string, PutioTransfer> };
// DownloadMark.tsx
export function DownloadMark(props: { state: MarkState | undefined; withText?: boolean }): JSX.Element | null;
```

Marks per spec section 4 (green check, orange clock with text, red exclamation; reuse the colors in `src/styles` for good / warning / error). Places: episode rows (next to the title), season buttons (check when the whole season is in put.io, clock with % for a season download, clock without % for episode downloads only), Versions rows (by hash: finished → check next to "In put.io", running → clock), and a line under the season buttons "Getting Season 3 · 42% · 5.1 MB/s" while a season download runs. A finished season download whose pack lacks an episode doesn't mark that episode failed.

`sendToPutio` stores `infoHash: hashOf(release.link) ?? release.infoHash` on the `PendingTransfer`.

- [ ] **Step 1: Failing tests** for `statusText`, `transferFor` (season covers episodes; an exact episode transfer newer than the season one wins), `seasonTransfer`, `markFor` (completed/seeding → ready; error → failed; percent and speed), `hashOf`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** and place the marks. Move the Library page's `["transfers"]` query to `TransfersProvider`; Library keeps its look.
- [ ] **Step 4: Run** `npm test`, `npx tsc -b` → PASS.
- [ ] **Step 5: Commit.** `git commit -m "Download marks on episodes, seasons and versions, from one transfer watcher"`

---

### Task 9: Already added

**Files:**
- Modify: `src/lib/smartGet.ts` (+ test), `src/components/GetAndWatch.tsx`, `src/api/putio.ts` (expose the HTTP status on errors if it doesn't already: `PutioError.status`)
- Port: `TransferMonitor.send`'s already-added check and the 400 handling (`TransferMonitor.swift`, grep `AlreadyAdded`, `GetRefused`), tests in `TransferMonitorTests` / `KeepOneVersionTests`.

**Interfaces:**
- Produces:

```ts
export class AlreadyAdded extends Error { constructor(readonly state: "downloading" | "inPutio", readonly transfer: PutioTransfer) }
export class GetRefused extends Error {}
/** Throws AlreadyAdded when the hash is a tracked or put.io transfer; called inside sendRelease before addTransfer. */
export async function checkAlreadyAdded(putio: Pick<PutioClient, "transfers">, hash: string | undefined, tracked: PendingTransfer[]): Promise<void>;
```

Messages: downloading → `Already downloading: ${percent}%.` (Versions stays open, the row shows its clock); finished → "Already in your put.io."; `GetRefused` → "put.io refused this version. Try another one.". A 400 from `addTransfer` re-reads the transfer list: hash present → `AlreadyAdded`, else `GetRefused`. `sendToPutio`'s folder retry only for 404/410. A running transfer from another device starts being tracked with the given target.

- [ ] **Step 1: Failing tests:** running hash → `AlreadyAdded("downloading")` and a new `PendingTransfer` saved; completed → `inPutio`; `transfers()` throws → no check, send goes on; 400 with the hash → `AlreadyAdded`; 400 without → `GetRefused`; 400 doesn't trigger the folder retry.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement**; show the messages. **Step 4: Run** → PASS.
- [ ] **Step 5: Commit.** `git commit -m "Say when a version is already downloading or already in put.io"`

---

### Task 10: Keep one version

**Files:**
- Create: `src/lib/versionReplacer.ts` (+ test)
- Modify: `src/lib/smartGet.ts` (cancel on send), `src/state/transfers.tsx` (replace on ready), `src/components/settings/Pages.tsx` (toggle), `src/lib/library.ts` / `src/lib/positions.ts` (move position and watched state)
- Port: `chill-ipad/AMDBCore/Sources/AMDBKit/VersionReplacer.swift` and `VersionReplacerTests.swift`, `KeepOneVersionTests.swift`.

**Interfaces:**
- Consumes: `keepOneVersion` (Task 4), `PendingTransfer`, `useTransfers`, library entries (`LibraryEntry` in `library.ts`), position store (`positions.ts`), `positionSync.ts` for sending to put.io.
- Produces:

```ts
export interface Coverage { tmdbID: number; season?: number; episode?: number; kind: "movie" | "tv" }
/** Running transfers the new target replaces: same movie; same episode; a season target covers its episodes;
 * an episode target never replaces a season download. */
export function transfersToCancel(newTarget: Coverage, running: PendingTransfer[]): PendingTransfer[];
/** Old library copies the finished transfer replaces, and whether each goes as a whole download or one file. */
export function oldCopies(newIDs: number[], target: Coverage, library: LibraryEntry[], playingFileID?: number):
  { fileID: number; deleteID: number; wholeDownload: boolean }[];
```

Toggle text in Smart Get: "Keep one version" with the detail "Getting another version replaces the one you have." Default on.

On send (setting on, after the space and already-added checks pass): `putio.cancelTransfers` for `transfersToCancel`, and delete a partial `file_id` they left. On ready: for each old copy, copy a later position and the watched state to the new file (and mark it for sync to put.io), skip the playing file, then `putio.deleteFiles` (Trash) and drop them from the library, one toast "Replaced the old version. It's in put.io's Trash." Errors while deleting go to `console.warn` and don't change the ready state.

- [ ] **Step 1: Failing tests** for both functions (all coverage cases, whole download vs single file, playing file skipped, setting off does nothing at the call site).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit.** `git commit -m "Keep one version: a new version replaces the old one once it's ready"`

---

### Task 11: Make Room by download, longest unseen first

**Files:**
- Modify: `src/lib/makeRoom.ts`, `src/lib/makeRoom.test.ts`, `src/lib/makeRoom.fixture.ts`, `src/lib/makeRoomRun.ts`, `src/lib/makeRoomRun.test.ts`, `src/components/MakeRoom.tsx`
- Port: `RoomPlanner` in `chill-ipad/AMDBCore/Sources/AMDBKit/MakeRoom.swift` and `RoomKeeper.swift`, tests in `RoomPlannerTests`.

**Interfaces:**
- Produces (changes to the existing types in `makeRoom.ts`):

```ts
// RoomRules gains:
lastSeen: ReadonlyMap<number, number>; // file id → ms epoch, from positions' watchedAt / finishedAt and play times
// RoomCandidate gains:
lastSeen?: number; seenAt?: number; seasons: number[];
```

Rules (spec section 4): the unit is the download (skip the show folder and `^season\s*\d+$` under TV; none under Movies; else the file); a busy folder or unknown content falls back to single videos; order by `lastSeen` (else added date) ascending, then id; a download with any in-progress video is kept whole; My List, the title being got (season for shows) and busy folders are kept. Row text: "Last watched <relative>" or "Never watched · added <date>"; "Seasons 1–10" or "3 seasons".

- [ ] **Step 1: Failing tests:** a series pack is one candidate; show and Season folders are skipped; a loose file is its own candidate; order by last seen with added-date fallback; an in-progress episode keeps the whole pack; a busy folder falls back to videos; the seasons label.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** `npm test` → PASS.
- [ ] **Step 5: Commit.** `git commit -m "Make Room offers whole downloads, longest unseen first"`

---

### Task 12: Docs and final checks

**Files:**
- Modify: `README.md`, `docs/FEATURES.md`, `docs/DEVELOPMENT.md`

- [ ] **Step 1: Docs.** FEATURES: Getting started (no chill account), Getting releases (sources from search-sources.json, Get says why, season offer, Whole season, marks, already added, Keep one version, Make Room order), Settings (Search Sources, Keep one version), Not in the web version (unchanged list minus anything now ported). DEVELOPMENT: the source proxy route and its rule, the `check:names` script, that sources are no longer in the code. README: the sources sentence. No "torrent" in user-facing docs text.
- [ ] **Step 2: Full checks.** `npm test` → all pass. `npm run build` → succeeds. `npm run check:names` → exit 0.
- [ ] **Step 3: Browser check.** `npm run dev`; open Settings → Search Sources and a title page with an episode list; check marks render and nothing errors in the console. Do not press Get.
- [ ] **Step 4: Commit.** `git commit -m "Docs for search sources and the new Get"`
