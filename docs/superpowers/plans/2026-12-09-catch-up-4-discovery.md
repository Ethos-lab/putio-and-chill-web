# Web catch-up part 4: discovery — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Web discovery catches up with the native apps (builds 34, 41, 45, 47, 54, 56 and 59):

- **IMDb watch history.** Ratings and check-ins, synced every 15 minutes. Settings → IMDb shows counts, "Last synced"
  and Sync Now. Title pages show "★ N on IMDb".
- **Surprise Me** skips what you've watched, marked or rated. It gains "Seen it" and a corner Shuffle.
- **Blast from the Past**, and Home's two "Can't decide?" cards.
- **New rows:** New to Stream / New Episodes This Week.
- **MDBList:** charts and lists on Movies and TV, with their pages, using the person's own MDBList key.
- **Small fixes:** a weekly watchlist artwork refresh and a poster retry.

**Architecture:** The native logic is ported as plain TypeScript, each module with a Vitest test next to it:

- the IMDb history client (`src/api/imdbHistory.ts`);
- the watched-titles model, played titles and the `WatchHistory` store (`src/lib/watchHistory/`);
- the Surprise logic (`src/lib/surprise.ts`);
- the MDBList client and rules (`src/api/mdblist.ts`, `src/lib/mdbLists.ts`).

Network access is always injected (`send`, `get`, deps), so tests use fakes.

React wires the modules into these pages and components:

- lazy pages: Surprise (and `/blast`), a lazy `Browse.tsx`, and `MDBListPages.tsx`;
- the lazy Settings pages;
- first-load code kept small: a tiny `useIMDbSync` hook that dynamic-imports the sync, and a tiny IMDb ratings
  index for the title page.

IMDb goes through the existing fixed `/proxy/imdb/` target. MDBList is called directly (CORS `*`).

**Tech Stack:** React 18, TypeScript 5, Vite 6, Vitest 2 (node environment, no DOM), @tanstack/react-query 5, React
Router 6.

**Spec:** `docs/superpowers/specs/2026-12-09-catch-up-4-discovery-design.md`. Read it before any task. Task 1,
Step 0 copies it into the repo from `/private/tmp/claude-501/s/856505815749/scratchpad/part4/`.

## Global Constraints

- **Repo and checks.**
  - Repo: `/Volumes/Dev/Projects/putio-chill-web`. Work on a branch `catch-up-4-discovery` made from
    `catch-up-3-player`. If part 3 has been merged into `main` by the time you start, branch from `main` instead.
  - Commands run from the repo root:
    - `npm test` (vitest run)
    - `npx tsc -b`
    - `npm run build` (tsc -b && vite build)
    - `npm run check:names`
  - `npx tsc -b` rewrites `tsconfig.tsbuildinfo`. Restore it with `git checkout tsconfig.tsbuildinfo`, and never
    commit it. This holds after `npm run build` too.
  - Every task ends with these steps, in order:
    1. `npm test`, `npx tsc -b`, `npm run build` and `npm run check:names`, all clean.
    2. `git checkout tsconfig.tsbuildinfo`.
    3. The commit.
- **Native reference.** It is read-only, at `/Volumes/Dev/Projects/chill-ipad`. "Port X" means X decides the
  behaviour: match it, in this repo's style (small pure functions with a `*.test.ts` next to them, and thin
  components).
  - Never open `Config/`, `*.xcconfig`, `*.p8`, `.env*` or `credentials*` there.
- **Never use the word "torrent" in user-facing text.** The rip-list filter's regular expression must contain the
  word to match it. It lives in code only (`src/lib/mdbLists.ts`), never in a string shown to anyone. Task 14's grep
  covers the user-facing `.tsx` and docs files.
- **Never name a source site in shipped code** (see `scripts/sourceNames.mjs`).
- **No Letterboxd and no "Where to Watch"** anywhere. No MDBList ratings either: they include Letterboxd.
- **Every feature must be one an App Store app could ship.** Rip lists are always hidden.
- **Never read, print or commit secrets.** That covers the MDBList key, the TMDB token, put.io tokens, `.env.local`,
  `credentials.txt` and `.p8` files.
  - The web's MDBList key is the person's own, typed into Settings.
  - Tests use the made-up `test-key` and the fake mode's `FAKE_MDBLIST_KEY`.
- **Tests never use the network.** They never reach put.io, IMDb, MDBList or TMDB:
  - IMDb takes `send`.
  - MDBList takes `get`.
  - The store takes deps.
  - TMDB uses the existing stubbed-`fetch` pattern (`src/api/tmdb.test.ts`).
- **Checks never write to the user's real put.io.** Use fake mode (`VITE_FAKE_PUTIO=1 npm run dev`, port 5174). Never
  press Get on a real account.
- **Never push and never deploy.**
- **The first-load JS chunk must stay under 500 kB.** It is about 488 kB now (488,545 bytes after part 3).
  - After every `npm run build`, read the size of the largest `dist/assets/index-*.js` in Vite's output. Stop if it
    reaches 500 kB.
  - New UI loads lazily. Surprise, Browse and the MDBList pages become lazy in Tasks 7, 9 and 12. The watch history
    store and the IMDb client are only dynamic-imported.
- **Commits** end with a blank line and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Exact values.**
  - **IMDb:**
    - 250 per page;
    - history limit 5000;
    - one retry after 1000 ms on `isRetryable`;
    - not watchable: `videoGame`, `musicVideo`, `podcastSeries`, `podcastEpisode`, `tvEpisode`.
  - **Watch history:**
    - fresh for 15 min (900 000 ms);
    - keep the 2000 newest;
    - TMDB lookups 6 at a time;
    - a miss is retried after 7 days;
    - details (genres) at most 100 a load.
  - **Sync:** every 15 min while visible, plus on `visibilitychange` to visible.
  - **Surprise:**
    - min rating 6.5 and 500 votes (unchanged);
    - recent 20;
    - 6 alternatives;
    - pages among the first 10;
    - up to 3 random pages to find an unseen title;
    - the first roll waits ≤ 3000 ms for a running history load.
  - **Blast:**
    - favorites are rated ≥ 7 or unrated, and last seen > 365 days ago or never dated;
    - waits ≤ 120 000 ms when it knows nothing.
  - **New releases:**
    - TV: air dates today − 7 … today;
    - movies: release dates today − 45 … today, release types `4|5`;
    - `vote_count.gte=10`;
    - a US fallback.
  - **MDBList:**
    - top-10 size 10 (limit 20), others 100 (limit 200);
    - rows show the first 20;
    - "See all" when > 10;
    - lists page 60 a time;
    - cache 3 h;
    - the Lists row shows the first 10 popular and the first 10 curated;
    - rip regex `\b(remux|rips?|torrents?|web-?dl|blu-?ray|bdrip|p7|fel|dolby vision|4k releases?)\b`, flag `i`.
  - **Artwork:**
    - once a week (604 800 000 ms);
    - year ≥ the current year − 1, or no poster;
    - 4 at a time.
  - **Poster retry:** once, after 2000 ms.
- **User-facing strings, verbatim:**
  - Home:
    - "Can't decide?"
    - "Surprise Me" · "Pick a mood. Get a great movie or series."
    - "Blast from the Past" · "Pick a mood. Watch a favorite again."
  - Surprise:
    - "SURPRISE ME" · "BLAST FROM THE PAST" · "TONIGHT'S PICK · " · "FROM YOUR PAST · "
    - "Watch This" · "Watch Again" · "Seen it" · aria "Seen it: {title}" · "Shuffle" · "Not feeling it?"
    - "Nothing matched that mood" · "Nothing watched yet" · "Nothing you've watched fits that mood"
    - "Try another mood or switch between movies and series."
    - "Blast from the past picks from what you've watched: your IMDb ratings and check-ins (connect your IMDb profile in Settings, with ratings public) and what you've played here."
    - "You rated it {N} in {YYYY}" · "You rated it {N}" · "You watched it in {YYYY}" · "You've seen it"
  - Problems:
    - "Your IMDb ratings are private, so only your check-ins count. Make them public on imdb.com so Surprise Me skips what you've rated."
    - "A list link doesn't say what you've watched. Connect your IMDb profile link instead, so Surprise Me skips what you've rated."
  - Settings → IMDb:
    - "Watched" · "Rated" · "Last synced" · "Sync Now"
    - "None yet" · "{n} movie"/"{n} movies" · "{n} show"/"{n} shows", joined by " · " · "{rated} of {total}"
    - "Syncing…" · "Just now" · "{n} min ago" · "{n} h ago" · "Couldn't reach IMDb" · " (last: {…})" · "Not yet"
    - Footer addition: "Your public ratings and check-ins tell Surprise me what you've watched, and Blast from the past picks from them. The app only reads."
  - Settings → Connected Services:
    - Group "Charts and lists"
    - "MDBList" · "Charts and lists on Movies and TV." · "MDBList API key" · "MDBList didn't accept that key." · "Couldn't reach MDBList. Try again." · "Remove" · "Connected" · "Not connected"
    - While checking the key, the Save button reads "Checking…"
    - Footer: "MDBList's charts and lists show on Movies and TV with your own free API key from mdblist.com. The key stays in this browser."
  - Title: "★ {N} on IMDb" · aria "Your IMDb rating, {N} out of 10"
  - Browse:
    - "New to Stream" · "New Episodes This Week" · "Top 10 on Streaming Today" · "Trending" · "Most Anticipated" · "Lists"
    - "Daily US chart from JustWatch, via MDBList" · "From MDBList" · "Lists from MDBList"
    - "Chart · updated daily" · "by {owner} · {n} titles"
    - "See all {title}" · "See all lists" · "Number {n}, {title}" · "Up {n}" · "Down {n}" · "▲{n}" · "▼{n}"
  - MDBList pages:
    - "MDBLIST" · "MDBLIST CHART" · "Movie Lists" · "TV Lists" · "Charts" · "Popular Lists" · "Curated"
    - "Movies · {credit}" · "Series · {credit}"
    - "Couldn't load MDBList's lists." · "Couldn't load more." · "Try Again" · "Nothing in this list yet." · "From MDBList"
  - Chart titles:
    - "Top 10 on Streaming Today" · "Trending" · "Most Watched This Week" · "Most Anticipated" · "Popular"
    - "IMDb MovieMeter" · "Most Watched This Year" · "Streaming Charts"

## File map

| File | Status | Job |
|---|---|---|
| `src/api/tmdb.ts` (+ test) | modify (T1) | `genreIDs`; `tmdb.findByIMDb`, `tmdb.item` |
| `src/api/lists/imdb.ts` | modify (T1) | Export `imdbPost`, `imdbUserID`, `cleanIMDbID`, `imdbRefKey` |
| `src/api/lists/queries.ts` | modify (T1, T13) | `imdbRefKey`; the artwork refresh after a watchlist read |
| `src/api/imdbHistory.ts` (+ test) | new (T1) | IMDb ratings and check-ins |
| `src/lib/watchHistory/watched.ts` (+ test) | new (T2) | `WatchedTitle`, merge, stats texts |
| `src/lib/watchHistory/played.ts` (+ test) | new (T2) | Played here; seen marks not in the library |
| `src/lib/watchHistory/store.ts` (+ test) | new (T3) | `WatchHistory` and the singleton |
| `src/lib/imdbRatings.ts` (+ test) | new (T3) | The ratings index and `useIMDbRating` |
| `src/lib/storage.ts` | modify (T3, T10, T13) | New keys |
| `src/lib/signOut.ts` | modify (T3) | Clears the history and the index |
| `src/lib/watchHistory/sync.ts` (+ test) | new (T4) | `syncIMDb` |
| `src/lib/imdbSync.ts` | new (T4) | `useIMDbSync` (first load) |
| `src/lib/watchHistory/useWatched.ts` | new (T4) | The hook for Settings and Surprise |
| `src/components/settings/Pages.tsx` | modify (T4, T10) | IMDb stats and Sync Now; the MDBList row |
| `src/pages/Title.tsx` | modify (T4) | "★ N on IMDb" |
| `src/lib/surprise.ts` (+ test) | modify (T5) | Seen, `present`, `refilter`, `rollBlast`, notes, `surpriseSeen` |
| `src/lib/library.ts` (+ test) | modify (T6) | `markTitleSeen` |
| `src/lib/profiles/fixtures/sara-seen-show.json`, `profileFile.test.ts` | new / modify (T6) | A `t:` mark byte for byte |
| `src/pages/Surprise.tsx` | modify (T7, T8) | Lazy, Seen it, waits, the corner Shuffle; Blast mode |
| `src/components/Icons.tsx` | modify (T7, T8) | `EyeIcon`, `HistoryIcon` |
| `src/styles/surprise.css` | modify (T7, T8) | Seen it, the corner Shuffle, the note, the two cards |
| `src/App.tsx` | modify (T4, T7, T8, T9, T12) | Hook, lazy pages, routes |
| `src/pages/Home.tsx` | modify (T8, T9) | Two cards; `Browse` moves out; exports |
| `src/api/lists/tmdbLists.ts` (+ test) | modify (T9) | `newReleases` with a fallback |
| `src/pages/Browse.tsx` | new (T9, T11) | Movies and TV, lazy |
| `src/api/mdblist.ts` (+ test) | new (T10) | The MDBList client |
| `src/lib/mdbLists.ts` (+ test) | new (T10) | Charts, credits, `listsFor`, the rip filter |
| `src/lib/settings.ts` | modify (T10) | `mdblistKey` |
| `src/components/settings/Controls.tsx` | modify (T10) | `AsyncSaveField` |
| `src/pages/Settings.tsx` | modify (T10) | Connected count |
| `src/api/lists/mdbQueries.ts` | new (T11) | Query hooks |
| `src/components/MDBRows.tsx` | new (T11) | Chart and lists shelves, `RankChange` |
| `src/styles/lists.css` | modify (T11, T12) | Rank change, list cards |
| `src/pages/ListPage.tsx` | modify (T12) | Export `Heading`, `Status`, `MoreButton`, `KIDS_AUTO_PAGES` |
| `src/pages/MDBListPages.tsx` | new (T12) | Lists, chart and list pages |
| `src/api/lists/artwork.ts` (+ test), `src/api/lists/titles.ts` | new / modify (T13) | Weekly refresh; `replaceMatch` |
| `src/components/Cards.tsx` | modify (T13) | Poster retry |
| `src/dev/fakeDiscovery.ts` (+ test), `src/dev/fakePutio.ts` (+ test) | new / modify (T14) | Fake IMDb and MDBList; Sam's link |
| `README.md`, `docs/FEATURES.md`, `docs/DEVELOPMENT.md`, `docs/ARCHITECTURE.md` | modify (T14) | Docs |

---

### Task 1: IMDb watch history client and the TMDB helpers

**Files:**
- Create: `src/api/imdbHistory.ts`, `src/api/imdbHistory.test.ts`
- Modify: `src/api/lists/imdb.ts`, `src/api/lists/queries.ts`, `src/api/tmdb.ts`, `src/api/tmdb.test.ts`,
  `src/lib/myList.test.ts`
- Port: `AMDBCore/Ratings/IMDbWatchHistory.swift`; the history cases of `IMDbWatchlistClientTests.swift`.

**Interfaces:**
- Consumes: `IMDbListRef`, `isShowType` (`src/api/lists/imdb.ts`).
- Produces:

```ts
// src/api/lists/imdb.ts (exports added; behaviour unchanged)
export interface GraphResponse<T> { data?: T; errors?: { extensions?: { isRetryable?: boolean } }[] }
export async function imdbPost<T>(query: string): Promise<GraphResponse<T>>;   // was the private `post`
export async function imdbUserID(profileID: string): Promise<string>;           // was the private `userID`
export const cleanIMDbID: (id: string) => string;                               // was the private `clean`
/** One string per IMDb user or list: the watchlist query key, the history's and the ratings index's `user`. */
export const imdbRefKey: (ref: IMDbListRef) => string;                          // JSON.stringify(ref)

// src/api/imdbHistory.ts
export interface IMDbWatchedTitle { imdbID: string; title: string; type?: string; year?: number; rating?: number; date?: number }
export interface IMDbWatchHistory { titles: IMDbWatchedTitle[]; ratingsArePrivate: boolean }
export type IMDbSend = <T>(query: string) => Promise<GraphResponse<T>>;
export interface HistoryOptions { limit?: number; send?: IMDbSend; wait?: (ms: number) => Promise<void>; lookUpUser?: (profileID: string) => Promise<string> }
export async function imdbWatchHistory(ref: IMDbListRef, options?: HistoryOptions): Promise<IMDbWatchHistory>;
export function mergeIMDbWatched(entries: IMDbWatchedTitle[]): IMDbWatchedTitle[];
export const watchedKind: (t: Pick<IMDbWatchedTitle, "type">) => MediaKind;

// src/api/tmdb.ts
export interface CatalogItem { /* … */ genreIDs?: number[] }
tmdb.findByIMDb(imdbID: string, kind: MediaKind): Promise<CatalogItem | undefined>; // undefined: not on TMDB in that kind; throws when unreachable
tmdb.item(kind: MediaKind, tmdbID: number): Promise<CatalogItem | undefined>;       // with genreIDs from `genres`
```

- [ ] **Step 0: Branch and spec.**

```bash
cd /Volumes/Dev/Projects/putio-chill-web
git switch catch-up-3-player && git switch -c catch-up-4-discovery
cp /private/tmp/claude-501/s/856505815749/scratchpad/part4/2026-12-09-catch-up-4-discovery-design.md docs/superpowers/specs/
cp /private/tmp/claude-501/s/856505815749/scratchpad/part4/2026-12-09-catch-up-4-discovery.md docs/superpowers/plans/
git add docs/superpowers && git commit -m "Part 4 (discovery): design and plan

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 1: Write the failing tests.**

`src/api/imdbHistory.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import type { GraphResponse } from "./lists/imdb";
import { imdbWatchHistory, mergeIMDbWatched, watchedKind, type IMDbSend } from "./imdbHistory";

const title = (id: string, text: string, type: string, year: number, series?: { id: string; text: string; type: string; year: number }) => ({
  id, titleText: { text }, titleType: { id: type }, releaseYear: { year },
  series: series ? { series: { id: series.id, titleText: { text: series.text }, titleType: { id: series.type }, releaseYear: { year: series.year } } } : null,
});
const doctorWho = { id: "tt0436992", text: "Doctor Who", type: "tvSeries", year: 2005 };

/** IMDb's answers, as recorded in native's IMDbWatchlistClientTests (trimmed to what's read). */
const ratingsPage = {
  data: {
    userRatings: {
      pageInfo: { hasNextPage: false, endCursor: null },
      edges: [
        { node: { title: title("tt2692904", "Locke", "movie", 2013), userRating: { value: 8, date: "2023-05-05T10:00:00Z" } } },
        { node: { title: title("tt0436992", "Doctor Who", "tvSeries", 2005), userRating: { value: 9, date: "2014-03-01T00:00:00Z" } } },
        { node: { title: title("tt1000252", "Blink", "tvEpisode", 2007, doctorWho), userRating: { value: 10, date: "2012-01-01T00:00:00Z" } } },
        { node: { title: title("tt9999999", "A Game", "videoGame", 2020), userRating: { value: 7, date: "2024-01-01T00:00:00Z" } } },
      ],
    },
  },
};
const checkInsPage = {
  data: {
    list: {
      titleListItemSearch: {
        pageInfo: { hasNextPage: false, endCursor: null },
        edges: [
          { node: { createdDate: "2020-11-07T12:00:00Z" }, listItem: title("tt0816692", "Interstellar", "movie", 2014) },
          { node: { createdDate: "2014-10-26T08:06:00.945Z" }, listItem: title("tt1000253", "Flatline", "tvEpisode", 2014, doctorWho) },
          { node: { createdDate: "2019-01-01T00:00:00Z" }, listItem: title("tt2692904", "Locke", "movie", 2013) },
        ],
      },
    },
  },
};

/** A fake IMDb: answers by what the query asks for, and records the queries. */
function fakeIMDb(answers: { ratings?: unknown; checkIns?: unknown; retryOnce?: boolean }) {
  const queries: string[] = [];
  let retried = false;
  const send: IMDbSend = async <T,>(query: string) => {
    queries.push(query);
    if (answers.retryOnce && !retried) {
      retried = true;
      return { errors: [{ extensions: { isRetryable: true } }] } as GraphResponse<T>;
    }
    if (query.includes("userRatings")) return (answers.ratings ?? { data: { userRatings: null } }) as GraphResponse<T>;
    if (query.includes("CHECK_INS")) return (answers.checkIns ?? { data: { list: null } }) as GraphResponse<T>;
    throw new Error(`unexpected query ${query}`);
  };
  return { send, queries };
}
const noWait = async () => {};

describe("imdbWatchHistory", () => {
  it("merges ratings and check-ins, one per title, newest first", async () => {
    const { send } = fakeIMDb({ ratings: ratingsPage, checkIns: checkInsPage });
    const history = await imdbWatchHistory({ type: "watchlist", userID: "ur1234567" }, { send, wait: noWait });
    expect(history.ratingsArePrivate).toBe(false);
    expect(history.titles.map((t) => t.imdbID)).toEqual(["tt2692904", "tt0816692", "tt0436992"]);
    expect(history.titles.map((t) => t.rating)).toEqual([8, undefined, 9]);
    expect(new Date(history.titles[0].date!).toISOString().slice(0, 10)).toBe("2023-05-05");
    const show = history.titles[2];
    expect(watchedKind(show)).toBe("tv");
    expect(new Date(show.date!).toISOString()).toBe("2014-10-26T08:06:00.945Z");
  });

  it("asks for the user's ratings and check-ins, 250 a page", async () => {
    const { send, queries } = fakeIMDb({ ratings: ratingsPage, checkIns: checkInsPage });
    await imdbWatchHistory({ type: "watchlist", userID: "ur1234567" }, { send, wait: noWait });
    expect(queries[0]).toContain('userRatings(first: 250, userId: "ur1234567")');
    expect(queries[1]).toContain('predefinedList(classType: CHECK_INS, userId: "ur1234567")');
    expect(queries[1]).toContain("titleListItemSearch(first: 250)");
  });

  it("private ratings still give the check-ins", async () => {
    const { send } = fakeIMDb({ checkIns: checkInsPage });
    const history = await imdbWatchHistory({ type: "watchlist", userID: "ur1234567" }, { send, wait: noWait });
    expect(history.ratingsArePrivate).toBe(true);
    // Only the check-ins, newest first: Interstellar 2020-11-07, Locke 2019-01-01, Doctor Who (an episode) 2014-10-26.
    expect(history.titles.map((t) => t.imdbID)).toEqual(["tt0816692", "tt2692904", "tt0436992"]);
    expect(history.titles.every((t) => t.rating === undefined)).toBe(true);
  });

  it("a list link names no user: nothing, without a request", async () => {
    const { send, queries } = fakeIMDb({});
    expect(await imdbWatchHistory({ type: "list", id: "ls055592025" }, { send, wait: noWait })).toEqual({ titles: [], ratingsArePrivate: false });
    expect(queries).toEqual([]);
  });

  it("looks a profile link up to its user first", async () => {
    const { send, queries } = fakeIMDb({ ratings: ratingsPage, checkIns: checkInsPage });
    await imdbWatchHistory({ type: "profileWatchlist", profileID: "p.abc12345" }, { send, wait: noWait, lookUpUser: async () => "ur7000001" });
    expect(queries[0]).toContain('userId: "ur7000001"');
  });

  it("asks once more when IMDb says to retry", async () => {
    const { send, queries } = fakeIMDb({ ratings: ratingsPage, checkIns: checkInsPage, retryOnce: true });
    const waits: number[] = [];
    const history = await imdbWatchHistory({ type: "watchlist", userID: "ur1234567" }, { send, wait: async (ms) => { waits.push(ms); } });
    expect(waits).toEqual([1000]);
    expect(queries.filter((q) => q.includes("userRatings"))).toHaveLength(2);
    expect(history.titles).toHaveLength(3);
  });

  it("follows pages until the limit", async () => {
    let page = 0;
    const send: IMDbSend = async <T,>(query: string) => {
      if (query.includes("CHECK_INS")) return { data: { list: null } } as GraphResponse<T>;
      page++;
      return { data: { userRatings: { pageInfo: { hasNextPage: true, endCursor: `c${page}` }, edges: [
        { node: { title: title(`tt100000${page}`, `T${page}`, "movie", 2000), userRating: { value: 5, date: `200${page}-01-01T00:00:00Z` } } },
      ] } } } as GraphResponse<T>;
    };
    const history = await imdbWatchHistory({ type: "watchlist", userID: "ur1" }, { send, wait: noWait, limit: 3 });
    expect(page).toBe(3);
    expect(history.titles).toHaveLength(3);
  });
});

describe("mergeIMDbWatched", () => {
  it("keeps the first rating and the latest date; undated last", () => {
    expect(mergeIMDbWatched([
      { imdbID: "tt1", title: "A", type: "movie", date: 10 },
      { imdbID: "tt2", title: "B", type: "movie" },
      { imdbID: "tt1", title: "A", type: "movie", rating: 6, date: 30 },
      { imdbID: "tt3", title: "C", type: "podcastSeries", date: 50 },
    ])).toEqual([
      { imdbID: "tt1", title: "A", type: "movie", rating: 6, date: 30 },
      { imdbID: "tt2", title: "B", type: "movie" },
    ]);
  });
});
```

Add to `src/api/tmdb.test.ts`:

```ts
describe("genres and IMDb ids", () => {
  it("items carry their genre ids", async () => {
    const { module } = await withFetch({});
    expect(module.items([{ id: 1, title: "A", genre_ids: [18, 80] }], "movie")[0].genreIDs).toEqual([18, 80]);
  });

  it("findByIMDb answers the title of that kind, or nothing", async () => {
    const { tmdb, urls } = await withFetch({ movie_results: [], tv_results: [{ id: 57243, name: "Doctor Who", first_air_date: "2005-03-26", genre_ids: [10759] }] });
    expect(await tmdb.findByIMDb("tt0436992", "tv")).toMatchObject({ tmdbID: 57243, kind: "tv", title: "Doctor Who", year: 2005, genreIDs: [10759] });
    expect(urls[0]).toContain("/find/tt0436992");
    expect(urls[0]).toContain("external_source=imdb_id");
    expect(await tmdb.findByIMDb("tt0436992", "movie")).toBeUndefined();
  });

  it("item reads the details' genres", async () => {
    const { tmdb, urls } = await withFetch({ id: 949, title: "Heat", release_date: "1995-12-15", genres: [{ id: 80, name: "Crime" }, { id: 18, name: "Drama" }] });
    expect(await tmdb.item("movie", 949)).toMatchObject({ tmdbID: 949, title: "Heat", genreIDs: [80, 18] });
    expect(urls[0]).toContain("/movie/949");
  });
});
```

Add to `src/lib/myList.test.ts`. It checks that genres never reach the profile file:

```ts
describe("genre ids", () => {
  it("aren't saved with a title", async () => {
    const { toggleMyList, myListChanges } = await import("./myList");
    toggleMyList({ ...heat, genreIDs: [80, 18] }, 5000);
    expect(myListChanges()[0].title).toEqual({ tmdbID: 949, kind: "movie", title: "Heat", year: 1995, posterPath: "/heat.jpg" });
  });
});
```

(Run `grep -n "export function myListChanges" src/lib/myList.ts` first. If the log reader has another name, use it.)

- [ ] **Step 2: Run** `npx vitest run src/api/imdbHistory.test.ts src/api/tmdb.test.ts src/lib/myList.test.ts`.
  Expected: FAIL. `./imdbHistory` is missing, and `findByIMDb`, `item` and `genreIDs` are undefined.

- [ ] **Step 3: Implement.**

**`src/api/lists/imdb.ts`:**

- Rename `post` → `imdbPost`, `userID` → `imdbUserID` and `clean` → `cleanIMDbID`. Export them and
  `GraphResponse`.
- Update the uses inside the file: `grep -n "post<\|post(\|userID(\|clean(" src/api/lists/imdb.ts`.
- Add:

```ts
/** One string per IMDb user or list: the watchlist query key, the watch history's and the ratings index's `user`. */
export const imdbRefKey = (ref: IMDbListRef) => JSON.stringify(ref);
```

**`src/api/lists/queries.ts`:** in `useIMDbWatchlist`, replace `JSON.stringify(ref)` with `imdbRefKey(ref)`. The
value is the same, so the saved key `pc.lists.imdb.<ref>.v1` doesn't change.

**`src/api/tmdb.ts`:**

```ts
export interface CatalogItem {
  // … existing fields …
  /** TMDB genre ids, when the answer had them (lists: genre_ids; details: genres). Never saved in a profile. */
  genreIDs?: number[];
}

export interface RawItem {
  // … existing fields …
  genre_ids?: number[];
  genres?: { id: number }[];
}

function item(raw: RawItem, kind?: MediaKind): CatalogItem | undefined {
  const k = kind ?? (raw.media_type === "movie" || raw.media_type === "tv" ? raw.media_type : undefined);
  if (!k) return undefined;
  const genreIDs = raw.genre_ids ?? raw.genres?.map((g) => g.id);
  return {
    tmdbID: raw.id, kind: k, title: raw.title ?? raw.name ?? "",
    year: yearOf(raw.release_date ?? raw.first_air_date),
    posterPath: raw.poster_path, backdropPath: raw.backdrop_path, overview: raw.overview, rating: raw.vote_average,
    ...(genreIDs ? { genreIDs } : {}),
  };
}
```

Add two methods to `tmdb`:

```ts
  /** The title of that kind TMDB has for an IMDb id; undefined when there's none. Throws when TMDB can't be reached. */
  async findByIMDb(imdbID: string, kind: MediaKind): Promise<CatalogItem | undefined> {
    const found = await get<{ movie_results?: RawItem[]; tv_results?: RawItem[] }>(`find/${imdbID}`, { external_source: "imdb_id" });
    return items((kind === "movie" ? found.movie_results : found.tv_results) ?? [], kind)[0];
  },
  /** A title's card facts with its genres (the details' `genres`). */
  async item(kind: MediaKind, tmdbID: number): Promise<CatalogItem | undefined> {
    return items([await get<RawItem>(`${kind}/${tmdbID}`)], kind)[0];
  },
```

**Before writing:** run `grep -rn "toEqual(.*tmdbID" src --include=*.test.ts | head -40` to find tests that compare
whole `CatalogItem`s built from raw TMDB answers that carry `genre_ids`. Such tests now see `genreIDs`. Add the
field to their expectations, or switch them to `toMatchObject`. Change no behaviour to make them pass.

**`src/api/imdbHistory.ts`:**

```ts
/** What someone watched, from their public IMDb ratings and check-ins ("I've watched this"), read through the app's
 * IMDb proxy like the watchlist. Port of native's IMDbWatchlistClient.watchHistory. Read-only. */
import type { MediaKind } from "./tmdb";
import { cleanIMDbID, imdbPost, imdbUserID, isShowType, type GraphResponse, type IMDbListRef } from "./lists/imdb";

export interface IMDbWatchedTitle {
  imdbID: string;
  title: string;
  /** IMDb's title type (movie, tvSeries, tvMiniSeries…). */
  type?: string;
  year?: number;
  /** The person's own rating, 1–10. */
  rating?: number;
  /** When it was rated or checked in (ms). */
  date?: number;
}

export interface IMDbWatchHistory {
  /** Newest first. */
  titles: IMDbWatchedTitle[];
  /** IMDb didn't share the ratings; the check-ins may still be there. */
  ratingsArePrivate: boolean;
}

export type IMDbSend = <T>(query: string) => Promise<GraphResponse<T>>;
export interface HistoryOptions {
  limit?: number;
  send?: IMDbSend;
  wait?: (ms: number) => Promise<void>;
  lookUpUser?: (profileID: string) => Promise<string>;
}

const PAGE = 250;
const RETRY_MS = 1000;
const NOT_WATCHABLE = new Set(["videoGame", "musicVideo", "podcastSeries", "podcastEpisode", "tvEpisode"]);
const TITLE_FIELDS = "id titleText { text } titleType { id } releaseYear { year } "
  + "series { series { id titleText { text } titleType { id } releaseYear { year } } }";

interface Title { id: string; titleText?: { text?: string }; titleType?: { id?: string }; releaseYear?: { year?: number | null } }
interface HistoryTitle extends Title { series?: { series?: Title | null } | null }
interface PageInfo { hasNextPage?: boolean; endCursor?: string | null }
interface RatingsData { userRatings?: { pageInfo?: PageInfo; edges?: { node?: { title?: HistoryTitle; userRating?: { value?: number; date?: string } } }[] } | null }
interface CheckInsData { list?: { titleListItemSearch?: { pageInfo?: PageInfo; edges?: { node?: { createdDate?: string }; listItem?: HistoryTitle }[] } } | null }

class PrivateOrMissing extends Error {}

export const watchedKind = (t: Pick<IMDbWatchedTitle, "type">): MediaKind => (isShowType(t.type) ? "tv" : "movie");

const after = (cursor?: string | null) => (cursor ? `, after: "${cursor.replace(/"/g, "")}"` : "");
const dateOf = (text?: string) => { const ms = text ? Date.parse(text) : NaN; return Number.isNaN(ms) ? undefined : ms; };

/** An episode stands for its show, without the episode's rating. */
function watched(t: HistoryTitle | undefined, rating: number | undefined, date: number | undefined): IMDbWatchedTitle | undefined {
  const show = t?.series?.series;
  const from = show ?? t;
  const name = from?.titleText?.text;
  if (!from || !name) return undefined;
  const entry: IMDbWatchedTitle = { imdbID: from.id, title: name };
  if (from.titleType?.id) entry.type = from.titleType.id;
  if (from.releaseYear?.year) entry.year = from.releaseYear.year;
  if (!show && rating !== undefined) entry.rating = rating;
  if (date !== undefined) entry.date = date;
  return entry;
}

/** One entry per title: its first rating, and the latest date of anything about it. Not-watchable types dropped;
 * newest first, undated last. */
export function mergeIMDbWatched(entries: IMDbWatchedTitle[]): IMDbWatchedTitle[] {
  const byID = new Map<string, IMDbWatchedTitle>();
  for (const entry of entries) {
    if (NOT_WATCHABLE.has(entry.type ?? "")) continue;
    const known = byID.get(entry.imdbID);
    if (!known) { byID.set(entry.imdbID, { ...entry }); continue; }
    const dates = [known.date, entry.date].filter((d): d is number => d !== undefined);
    const merged: IMDbWatchedTitle = { ...known };
    if (merged.rating === undefined && entry.rating !== undefined) merged.rating = entry.rating;
    if (dates.length) merged.date = Math.max(...dates);
    byID.set(entry.imdbID, merged);
  }
  // A stable sort keeps the first-seen order among equal (or missing) dates.
  return [...byID.values()].sort((a, b) => (b.date ?? -Infinity) - (a.date ?? -Infinity));
}

export async function imdbWatchHistory(ref: IMDbListRef, options: HistoryOptions = {}): Promise<IMDbWatchHistory> {
  if (ref.type === "list") return { titles: [], ratingsArePrivate: false };
  const send: IMDbSend = options.send ?? imdbPost;
  const wait = options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const limit = options.limit ?? 5000;
  const user = cleanIMDbID(ref.type === "watchlist" ? ref.userID : await (options.lookUpUser ?? imdbUserID)(ref.profileID));

  /** IMDb sometimes answers "try again": once more after a second. */
  async function ask<T>(query: string, missing: (r: GraphResponse<T>) => boolean): Promise<GraphResponse<T>> {
    const first = await send<T>(query);
    const retryable = first.errors?.some((e) => e.extensions?.isRetryable) ?? false;
    if (!(missing(first) && retryable)) return first;
    await wait(RETRY_MS);
    return send<T>(query);
  }

  async function pages(fetchPage: (cursor?: string) => Promise<{ items: IMDbWatchedTitle[]; next?: string }>) {
    const items: IMDbWatchedTitle[] = [];
    let cursor: string | undefined;
    do {
      const page = await fetchPage(cursor);
      items.push(...page.items);
      cursor = page.next;
    } while (cursor && items.length < limit);
    return items;
  }

  const ratingsPage = async (cursor?: string) => {
    const r = await ask<RatingsData>(`{ userRatings(first: ${PAGE}, userId: "${user}"${after(cursor)}) { pageInfo { hasNextPage endCursor } `
      + `edges { node { title { ${TITLE_FIELDS} } userRating { value date } } } } }`, (x) => !x.data?.userRatings);
    const page = r.data?.userRatings;
    if (!page) throw new PrivateOrMissing();
    const items = (page.edges ?? []).flatMap((e) => watched(e.node?.title, e.node?.userRating?.value, dateOf(e.node?.userRating?.date)) ?? []);
    return { items, next: page.pageInfo?.hasNextPage ? page.pageInfo.endCursor ?? undefined : undefined };
  };

  const checkInsPage = async (cursor?: string) => {
    const r = await ask<CheckInsData>(`{ list: predefinedList(classType: CHECK_INS, userId: "${user}") { titleListItemSearch(first: ${PAGE}${after(cursor)}) `
      + `{ pageInfo { hasNextPage endCursor } edges { node { createdDate } listItem: title { ${TITLE_FIELDS} } } } } }`, (x) => !x.data?.list);
    const page = r.data?.list?.titleListItemSearch;
    if (!page) throw new PrivateOrMissing();
    const items = (page.edges ?? []).flatMap((e) => watched(e.listItem, undefined, dateOf(e.node?.createdDate)) ?? []);
    return { items, next: page.pageInfo?.hasNextPage ? page.pageInfo.endCursor ?? undefined : undefined };
  };

  const entries: IMDbWatchedTitle[] = [];
  let ratingsArePrivate = false;
  try {
    entries.push(...(await pages(ratingsPage)));
  } catch (error) {
    if (!(error instanceof PrivateOrMissing)) throw error;
    ratingsArePrivate = true;
  }
  entries.push(...(await pages(checkInsPage).catch(() => [])));
  return { titles: mergeIMDbWatched(entries), ratingsArePrivate };
}
```

- [ ] **Step 4: Run** `npx vitest run src/api/imdbHistory.test.ts src/api/tmdb.test.ts src/lib/myList.test.ts`.
  Expected: PASS. Then `npm test`: all pass.
- [ ] **Step 5: Checks.** Run `npx tsc -b && npm run build && npm run check:names`, then
  `git checkout tsconfig.tsbuildinfo`. The first-load chunk is unchanged, because nothing imports `imdbHistory.ts`
  yet.
- [ ] **Step 6: Commit.**

```bash
git add -A src && git commit -m "IMDb watch history client: ratings and check-ins; TMDB genres and IMDb lookups

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Watched titles, their texts, and what was played here

**Files:**
- Create: `src/lib/watchHistory/watched.ts`, `watched.test.ts`, `played.ts`, `played.test.ts`
- Port: `AMDBKit/WatchHistory.swift` (`WatchedTitle`, `IMDbWatchStats`), `LibraryIndex+Played.swift`; tests
  `PlayedTitlesTests.swift` and the text cases of `WatchHistoryTests.swift`.

**Interfaces:**
- Consumes:
  - `CatalogItem`, `MediaKind` (`src/api/tmdb.ts`);
  - `LibraryIndex` (`entries`, `isWatched`, `resumeSeconds`, `lastSeen`, `titleMarks`);
  - `parseTitleKey` (`src/lib/profiles/titleMarks.ts`);
  - `putioDate` (`src/lib/makeRoom.ts`);
  - `STARTED_SECONDS` (30). Run `grep -rn "export const STARTED_SECONDS" src` for where it is exported.
- Produces:

```ts
// watched.ts
export interface WatchedTitle { title: CatalogItem; rating?: number; lastSeen?: number; finished: boolean }
export const watchedID: (t: { kind: MediaKind; tmdbID: number }) => string;      // "movie-949", same as surprise's itemKey
export function mergeWatched(a: WatchedTitle, b: WatchedTitle): WatchedTitle;
export function combineWatched(...lists: WatchedTitle[][]): WatchedTitle[];      // one per id, first-seen order
export interface IMDbWatchStats { movies: number; shows: number; rated: number }
export function watchedText(s: IMDbWatchStats): string;
export function ratedText(s: IMDbWatchStats): string;
export function lastSyncedText(state: { loading: boolean; loadedAt?: number; failed: boolean }, now: number, locale?: string): string;

// played.ts
export type PlayedLibrary = Pick<LibraryIndex, "entries" | "isWatched" | "resumeSeconds" | "lastSeen" | "titleMarks">;
export interface SeenMark { kind: MediaKind; tmdbID: number; lastSeen?: number }
export function playedTitles(lib: PlayedLibrary): WatchedTitle[];
export function seenTitlesNotInLibrary(lib: PlayedLibrary): SeenMark[];
```

- [ ] **Step 1: Write the failing tests.**

`src/lib/watchHistory/watched.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { combineWatched, lastSyncedText, mergeWatched, ratedText, watchedID, watchedText, type WatchedTitle } from "./watched";

const heat = { tmdbID: 949, kind: "movie" as const, title: "Heat" };
const w = (extra: Partial<WatchedTitle> = {}): WatchedTitle => ({ title: heat, finished: false, ...extra });

describe("merging watched titles", () => {
  it("keeps the first rating, the latest date, and finished if either is", () => {
    expect(mergeWatched(w({ rating: 8, lastSeen: 10 }), w({ rating: 5, lastSeen: 30, finished: true })))
      .toEqual({ title: heat, rating: 8, lastSeen: 30, finished: true });
    expect(mergeWatched(w(), w({ rating: 5 })).rating).toBe(5);
  });

  it("prefers the title with a backdrop", () => {
    const withArt = { ...heat, backdropPath: "/b.jpg" };
    expect(mergeWatched(w(), w({ title: withArt })).title).toBe(withArt);
  });

  it("combines lists, one per title, in first-seen order", () => {
    const dune = { tmdbID: 438631, kind: "movie" as const, title: "Dune" };
    const show = { tmdbID: 949, kind: "tv" as const, title: "Heat (TV)" };
    const all = combineWatched([w({ lastSeen: 1 }), { title: dune, finished: true }], [w({ rating: 9 }), { title: show, finished: false }]);
    expect(all.map((t) => watchedID(t.title))).toEqual(["movie-949", "movie-438631", "tv-949"]);
    expect(all[0]).toMatchObject({ rating: 9, lastSeen: 1 });
  });
});

describe("the IMDb texts", () => {
  it("says what was watched", () => {
    expect(watchedText({ movies: 12, shows: 3, rated: 0 })).toBe("12 movies · 3 shows");
    expect(watchedText({ movies: 1, shows: 1, rated: 0 })).toBe("1 movie · 1 show");
    expect(watchedText({ movies: 0, shows: 2, rated: 0 })).toBe("2 shows");
    expect(watchedText({ movies: 0, shows: 0, rated: 0 })).toBe("None yet");
  });

  it("says how many are rated", () => {
    expect(ratedText({ movies: 12, shows: 3, rated: 9 })).toBe("9 of 15");
  });

  it("says when it was last synced", () => {
    const now = Date.UTC(2026, 11, 9, 12);
    expect(lastSyncedText({ loading: true, failed: false }, now)).toBe("Syncing…");
    expect(lastSyncedText({ loading: false, failed: false }, now)).toBe("Not yet");
    expect(lastSyncedText({ loading: false, failed: false, loadedAt: now - 30_000 }, now)).toBe("Just now");
    expect(lastSyncedText({ loading: false, failed: false, loadedAt: now - 5 * 60_000 }, now)).toBe("5 min ago");
    expect(lastSyncedText({ loading: false, failed: false, loadedAt: now - 3 * 3_600_000 }, now)).toBe("3 h ago");
    expect(lastSyncedText({ loading: false, failed: false, loadedAt: Date.UTC(2026, 11, 1, 12) }, now, "en-US")).toBe("Dec 1");
    expect(lastSyncedText({ loading: false, failed: true }, now)).toBe("Couldn't reach IMDb");
    expect(lastSyncedText({ loading: false, failed: true, loadedAt: now - 5 * 60_000 }, now)).toBe("Couldn't reach IMDb (last: 5 min ago)");
  });
});
```

`src/lib/watchHistory/played.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import type { LibraryEntry } from "../library";
import type { TitleMark } from "../profiles/profileFile";
import { playedTitles, seenTitlesNotInLibrary, type PlayedLibrary } from "./played";

const t0 = 1_800_000_000_000;
const movie = (id: number, tmdbID: number, extra: Partial<LibraryEntry> = {}): LibraryEntry => ({
  id, name: `m${id}.mkv`, startFrom: 0, createdAt: "2026-01-02T03:04:05", match: { tmdbID, kind: "movie", title: `Movie ${tmdbID}` }, ...extra,
});
const episode = (id: number, tmdbID: number, season: number, ep: number): LibraryEntry => ({
  id, name: `e${id}.mkv`, startFrom: 0, createdAt: "2026-01-02T03:04:05", match: { tmdbID, kind: "tv", title: `Show ${tmdbID}`, season, episode: ep },
});

function fakeLibrary(entries: LibraryEntry[], state: { watched?: number[]; resume?: Record<number, number>; seen?: Record<number, number>; marks?: Record<string, TitleMark> } = {}): PlayedLibrary {
  return {
    entries,
    isWatched: (id: number) => state.watched?.includes(id) ?? false,
    resumeSeconds: (e: LibraryEntry) => state.resume?.[e.id] ?? 0,
    lastSeen: (id: number) => state.seen?.[id],
    titleMarks: () => state.marks ?? {},
  } as PlayedLibrary;
}

describe("playedTitles", () => {
  it("counts matched files watched or started (30 s or more)", () => {
    const lib = fakeLibrary([movie(1, 949), movie(2, 438631), movie(3, 27205), { ...movie(4, 1), match: undefined }], {
      watched: [1], resume: { 2: 30, 3: 29 }, seen: { 1: t0, 2: t0 + 5 },
    });
    expect(playedTitles(lib).map((t) => [t.title.tmdbID, t.finished, t.lastSeen])).toEqual([[949, true, t0], [438631, false, t0 + 5]]);
  });

  it("an episode stands for its show; finished if any is, the latest time", () => {
    const lib = fakeLibrary([episode(1, 1396, 1, 1), episode(2, 1396, 1, 2)], { watched: [1], resume: { 2: 600 }, seen: { 1: t0, 2: t0 + 9 } });
    expect(playedTitles(lib)).toEqual([{ title: { tmdbID: 1396, kind: "tv", title: "Show 1396" }, finished: true, lastSeen: t0 + 9 }]);
  });

  it("without a watch time, the file's put.io date", () => {
    const lib = fakeLibrary([movie(1, 949)], { watched: [1] });
    expect(playedTitles(lib)[0].lastSeen).toBe(Date.parse("2026-01-02T03:04:05Z"));
  });
});

describe("seenTitlesNotInLibrary", () => {
  it("watched marks of titles with no file here; an episode's mark is its show", () => {
    const lib = fakeLibrary([movie(1, 949)], { marks: {
      "m:949": { watched: true, at: t0 },
      "m:603": { watched: true, at: t0 + 1 },
      "e:1396:1:2": { watched: true, at: t0 + 2 },
      "t:95396": { watched: true, at: 0 },
      "m:27205": { watched: false, at: t0 },
    } });
    expect(seenTitlesNotInLibrary(lib)).toEqual([
      { kind: "movie", tmdbID: 603, lastSeen: t0 + 1 },
      { kind: "tv", tmdbID: 1396, lastSeen: t0 + 2 },
      { kind: "tv", tmdbID: 95396 },
    ]);
  });
});
```

(`TitleMark` is `{ watched: boolean; at: number }`, from `src/lib/profiles/profileFile.ts:36`.)

- [ ] **Step 2: Run** `npx vitest run src/lib/watchHistory`. Expected: FAIL (the modules are missing).
- [ ] **Step 3: Implement.**

`src/lib/watchHistory/watched.ts`:

```ts
/** What a person has watched, as Surprise Me and Blast from the Past see it: played here, marked seen, and their
 * IMDb ratings and check-ins, one per title. Port of native's WatchedTitle and IMDbWatchStats. */
import type { CatalogItem, MediaKind } from "../../api/tmdb";

export interface WatchedTitle {
  title: CatalogItem;
  /** 1–10, from IMDb. */
  rating?: number;
  /** ms */
  lastSeen?: number;
  /** Seen to the end (a check-in or a rating counts). */
  finished: boolean;
}

export const watchedID = (t: { kind: MediaKind; tmdbID: number }) => `${t.kind}-${t.tmdbID}`;

export function mergeWatched(a: WatchedTitle, b: WatchedTitle): WatchedTitle {
  const dates = [a.lastSeen, b.lastSeen].filter((d): d is number => d !== undefined);
  const merged: WatchedTitle = { title: !a.title.backdropPath && b.title.backdropPath ? b.title : a.title, finished: a.finished || b.finished };
  const rating = a.rating ?? b.rating;
  if (rating !== undefined) merged.rating = rating;
  if (dates.length) merged.lastSeen = Math.max(...dates);
  return merged;
}

export function combineWatched(...lists: WatchedTitle[][]): WatchedTitle[] {
  const byID = new Map<string, WatchedTitle>();
  for (const list of lists) for (const t of list) {
    const id = watchedID(t.title);
    const known = byID.get(id);
    byID.set(id, known ? mergeWatched(known, t) : t);
  }
  return [...byID.values()];
}

export interface IMDbWatchStats { movies: number; shows: number; rated: number }

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function watchedText(s: IMDbWatchStats): string {
  const parts = [s.movies ? count(s.movies, "movie") : "", s.shows ? count(s.shows, "show") : ""].filter(Boolean);
  return parts.length ? parts.join(" · ") : "None yet";
}

export const ratedText = (s: IMDbWatchStats) => `${s.rated} of ${s.movies + s.shows}`;

function ago(at: number, now: number, locale?: string): string {
  const seconds = Math.max(0, (now - at) / 1000);
  if (seconds < 60) return "Just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)} h ago`;
  return new Date(at).toLocaleDateString(locale, { month: "short", day: "numeric" });
}

export function lastSyncedText(state: { loading: boolean; loadedAt?: number; failed: boolean }, now: number, locale?: string): string {
  if (state.loading) return "Syncing…";
  if (state.failed) return state.loadedAt === undefined ? "Couldn't reach IMDb" : `Couldn't reach IMDb (last: ${ago(state.loadedAt, now, locale)})`;
  return state.loadedAt === undefined ? "Not yet" : ago(state.loadedAt, now, locale);
}
```

`src/lib/watchHistory/played.ts`:

```ts
/** What was watched in this app, from the library (port of native's LibraryIndex+Played): matched files watched or
 * started (30 s or more), an episode standing for its show; and watched marks of titles with no file here. */
import type { MediaKind } from "../../api/tmdb";
import type { LibraryIndex } from "../library";
import { putioDate } from "../makeRoom";
import { parseTitleKey } from "../profiles/titleMarks";
import { combineWatched, watchedID, type WatchedTitle } from "./watched";

const STARTED = 30;

export type PlayedLibrary = Pick<LibraryIndex, "entries" | "isWatched" | "resumeSeconds" | "lastSeen" | "titleMarks">;

export interface SeenMark { kind: MediaKind; tmdbID: number; lastSeen?: number }

export function playedTitles(lib: PlayedLibrary): WatchedTitle[] {
  const played = lib.entries.flatMap((entry): WatchedTitle[] => {
    const m = entry.match;
    if (!m) return [];
    const finished = lib.isWatched(entry.id);
    if (!finished && lib.resumeSeconds(entry) < STARTED) return [];
    const title = { tmdbID: m.tmdbID, kind: m.kind, title: m.title, year: m.year, posterPath: m.posterPath, backdropPath: m.backdropPath };
    // Leave out what's undefined, so merged titles compare equal.
    const clean = Object.fromEntries(Object.entries(title).filter(([, v]) => v !== undefined)) as WatchedTitle["title"];
    const lastSeen = lib.lastSeen(entry.id) ?? putioDate(entry.createdAt);
    return [{ title: clean, finished, ...(lastSeen !== undefined ? { lastSeen } : {}) }];
  });
  return combineWatched(played);
}

export function seenTitlesNotInLibrary(lib: PlayedLibrary): SeenMark[] {
  const held = new Set(lib.entries.flatMap((e) => (e.match ? [watchedID(e.match)] : [])));
  const out = new Map<string, SeenMark>();
  for (const [key, mark] of Object.entries(lib.titleMarks())) {
    if (!mark.watched) continue;
    const t = parseTitleKey(key);
    if (!t) continue;
    const id = watchedID(t);
    if (held.has(id)) continue;
    const known = out.get(id);
    const lastSeen = mark.at > 0 ? mark.at : undefined;
    const best = Math.max(known?.lastSeen ?? -Infinity, lastSeen ?? -Infinity);
    out.set(id, { kind: t.kind, tmdbID: t.tmdbID, ...(best > -Infinity ? { lastSeen: best } : {}) });
  }
  return [...out.values()];
}
```

**Before writing:**

- Check `LibraryMatch` has `year`, `posterPath` and `backdropPath`. `grep -n "export interface LibraryMatch" -A 12
  src/lib/library.ts` shows it does.
- Check `parseTitleKey` returns `{kind, tmdbID, season?, episode?}` for `m:`, `e:` and `t:` keys.
- Check `putioDate` treats a date without a zone as UTC. It is `src/lib/makeRoom.ts:106`. If it doesn't, the test's
  expectation follows what `putioDate` does: it is the library's rule.

- [ ] **Step 4: Run** `npx vitest run src/lib/watchHistory`. Expected: PASS. Then `npm test`.
- [ ] **Step 5: Checks** (the four commands; `git checkout tsconfig.tsbuildinfo`).
- [ ] **Step 6: Commit** `git add -A src && git commit -m "Watched titles: played here, seen marks, IMDb texts" …`
  (with the footer).

---

### Task 3: The watch history store, the ratings index and sign-out

**Files:**
- Create: `src/lib/watchHistory/store.ts`, `store.test.ts`, `src/lib/imdbRatings.ts`, `src/lib/imdbRatings.test.ts`
- Modify: `src/lib/storage.ts`, `src/lib/signOut.ts`
- Port: `AMDBKit/WatchHistory.swift`; tests `WatchHistoryTests.swift`.

**Interfaces:**
- Consumes:
  - `imdbWatchHistory` (T1), `imdbRefKey`, `parseIMDbRef`;
  - `tmdb.findByIMDb`, `tmdb.item` (T1);
  - `WatchedTitle`, `combineWatched`, `watchedID`, `IMDbWatchStats` (T2);
  - `SeenMark` (T2);
  - `readJSON`/`writeJSON`/`keys`.
- Produces:

```ts
// store.ts
export type HistoryProblem = "private" | "list";
export const problemText: Record<HistoryProblem, string>;
export interface WatchHistoryDeps {
  read(ref: IMDbListRef): Promise<IMDbWatchHistory>;
  findByIMDb(imdbID: string, kind: MediaKind): Promise<CatalogItem | undefined>;
  details(kind: MediaKind, tmdbID: number): Promise<CatalogItem | undefined>;
  now(): number;
}
export const FRESH_FOR_MS = 15 * 60_000;
export class WatchHistory {
  constructor(deps: WatchHistoryDeps);
  configure(link: string | null): void;
  load(played: WatchedTitle[], seen: SeenMark[], options?: { force?: boolean }): Promise<void>;
  whenLoaded(ms: number): Promise<void>;
  titles(played: WatchedTitle[], seen: SeenMark[]): WatchedTitle[];
  rating(t: { kind: MediaKind; tmdbID: number }): number | undefined;
  readonly loading: boolean; readonly loadedAt: number | undefined; readonly lastSyncFailed: boolean;
  readonly problem: HistoryProblem | undefined; readonly stats: IMDbWatchStats; readonly version: number;
  subscribe(listener: () => void): () => void;
  clear(): void;
}
export const watchHistory: WatchHistory;            // the app's, with the real deps

// imdbRatings.ts (first load)
export function writeIMDbRatings(user: string, ratings: Record<string, number>): void;
export function imdbRatingFor(user: string | undefined, kind: MediaKind, tmdbID: number): number | undefined;
export function useIMDbRating(kind: MediaKind, tmdbID: number): number | undefined;
export function clearIMDbRatings(): void;          // also forgets a loaded store's memory
export function onForgetIMDb(run: () => void): void;

// storage.ts keys
watchHistory: "pc.watchHistory.v1", imdbRatings: "pc.imdbRatings.v1"
```

- [ ] **Step 1: Write the failing tests.**

`src/lib/watchHistory/store.test.ts`:

```ts
import { beforeEach, describe, expect, it } from "vitest";
import type { IMDbWatchHistory, IMDbWatchedTitle } from "../../api/imdbHistory";
import type { CatalogItem, MediaKind } from "../../api/tmdb";
import { memoryLocalStorage } from "../testStorage";
import { WatchHistory, type WatchHistoryDeps } from "./store";
import type { WatchedTitle } from "./watched";

const LINK = "https://www.imdb.com/user/ur7000001/";
const OTHER = "https://www.imdb.com/user/ur7000002/";
const t0 = 1_800_000_000_000;
const MIN = 60_000;

const locke: IMDbWatchedTitle = { imdbID: "tt2692904", title: "Locke", type: "movie", year: 2013, rating: 8, date: t0 - 100 * MIN };
const who: IMDbWatchedTitle = { imdbID: "tt0436992", title: "Doctor Who", type: "tvSeries", year: 2005, date: t0 - 200 * MIN };
const missing: IMDbWatchedTitle = { imdbID: "tt0000001", title: "Lost", type: "movie" };
const tmdbFor: Record<string, CatalogItem> = {
  tt2692904: { tmdbID: 210479, kind: "movie", title: "Locke", year: 2013, backdropPath: "/l.jpg", genreIDs: [18] },
  tt0436992: { tmdbID: 57243, kind: "tv", title: "Doctor Who", year: 2005, genreIDs: [10759] },
};

function setup(history: IMDbWatchHistory = { titles: [locke, who, missing], ratingsArePrivate: false }) {
  let now = t0;
  const calls = { read: 0, find: [] as string[], details: [] as string[] };
  let failRead = false;
  const deps: WatchHistoryDeps = {
    read: async () => { calls.read++; if (failRead) throw new Error("IMDb 503"); return history; },
    findByIMDb: async (id: string, kind: MediaKind) => { calls.find.push(id); const t = tmdbFor[id]; return t?.kind === kind ? t : undefined; },
    details: async (kind: MediaKind, id: number) => { calls.details.push(`${kind}-${id}`); return { tmdbID: id, kind, title: `T${id}`, backdropPath: `/${id}.jpg`, genreIDs: [35] }; },
    now: () => now,
  };
  return { deps, calls, store: new WatchHistory(deps), advance: (ms: number) => { now += ms; }, failNext: (on: boolean) => { failRead = on; } };
}

const heat: WatchedTitle = { title: { tmdbID: 949, kind: "movie", title: "Heat" }, finished: true, lastSeen: t0 - 10 * MIN };

beforeEach(() => { memoryLocalStorage(); });

describe("WatchHistory", () => {
  it("matches IMDb's titles on TMDB and adds what was played here", async () => {
    const { store, calls } = setup();
    store.configure(LINK);
    await store.load([heat], []);
    expect(calls.find).toEqual(["tt2692904", "tt0436992", "tt0000001"]);
    const titles = store.titles([heat], []);
    expect(titles.map((t) => `${t.title.kind}-${t.title.tmdbID}`)).toEqual(["movie-949", "movie-210479", "tv-57243"]);
    expect(titles.find((t) => t.title.tmdbID === 210479)).toMatchObject({ rating: 8, finished: true, lastSeen: locke.date });
    // Heat's genres were looked up for Blast's moods.
    expect(titles[0].title.genreIDs).toEqual([35]);
  });

  it("counts IMDb's movies, shows and ratings", async () => {
    const { store } = setup();
    store.configure(LINK);
    await store.load([], []);
    expect(store.stats).toEqual({ movies: 1, shows: 1, rated: 1 });
    expect(store.rating({ kind: "movie", tmdbID: 210479 })).toBe(8);
    expect(store.rating({ kind: "tv", tmdbID: 57243 })).toBeUndefined();
  });

  it("reads IMDb again only after 15 minutes, unless forced", async () => {
    const { store, calls, advance } = setup();
    store.configure(LINK);
    await store.load([], []);
    advance(14 * MIN);
    await store.load([], []);
    expect(calls.read).toBe(1);
    await store.load([], [], { force: true });
    expect(calls.read).toBe(2);
    advance(16 * MIN);
    await store.load([], []);
    expect(calls.read).toBe(3);
  });

  it("a failed sync keeps the numbers", async () => {
    const { store, advance, failNext } = setup();
    store.configure(LINK);
    await store.load([], []);
    advance(20 * MIN);
    failNext(true);
    await store.load([], []);
    expect(store.lastSyncFailed).toBe(true);
    expect(store.stats.movies).toBe(1);
    expect(store.loadedAt).toBe(t0);
  });

  it("explains private ratings and list links", async () => {
    const privately = setup({ titles: [who], ratingsArePrivate: true });
    privately.store.configure(LINK);
    await privately.store.load([], []);
    expect(privately.store.problem).toBe("private");

    const list = setup();
    list.store.configure("https://www.imdb.com/list/ls055592025/");
    await list.store.load([], []);
    expect(list.store.problem).toBe("list");
    expect(list.calls.read).toBe(0);
  });

  it("a saved history is there after a reload, without IMDb", async () => {
    const first = setup();
    first.store.configure(LINK);
    await first.store.load([], []);
    const again = setup();
    again.store.configure(LINK);
    expect(again.store.stats).toEqual({ movies: 1, shows: 1, rated: 1 });
    expect(again.store.titles([], []).map((t) => t.title.tmdbID)).toEqual([210479, 57243]);
    expect(again.calls.read).toBe(0);
  });

  it("another user's history isn't shown", async () => {
    const first = setup();
    first.store.configure(LINK);
    await first.store.load([], []);
    first.store.configure(OTHER);
    expect(first.store.stats).toEqual({ movies: 0, shows: 0, rated: 0 });
    expect(first.store.titles([], [])).toEqual([]);
    first.store.configure(null);
    expect(first.store.loadedAt).toBeUndefined();
  });

  it("a title TMDB doesn't have is asked again after 7 days", async () => {
    const { store, calls, advance } = setup();
    store.configure(LINK);
    await store.load([], []);
    advance(16 * MIN);
    await store.load([], []);
    expect(calls.find.filter((id) => id === "tt0000001")).toHaveLength(1);
    advance(7 * 24 * 60 * MIN);
    await store.load([], []);
    expect(calls.find.filter((id) => id === "tt0000001")).toHaveLength(2);
  });

  it("writes the ratings index for the title page", async () => {
    const { store } = setup();
    store.configure(LINK);
    await store.load([], []);
    const index = JSON.parse(localStorage.getItem("pc.imdbRatings.v1")!);
    expect(index).toEqual({ user: '{"type":"watchlist","userID":"ur7000001"}', ratings: { "movie-210479": 8 } });
  });

  it("looks up at most 100 titles' details a load; seen marks become titles once known", async () => {
    const { store, calls } = setup({ titles: [], ratingsArePrivate: false });
    store.configure(null);
    const seen = Array.from({ length: 120 }, (_, i) => ({ kind: "movie" as const, tmdbID: 1000 + i, lastSeen: t0 }));
    await store.load([], seen);
    expect(calls.details).toHaveLength(100);
    expect(store.titles([], seen)).toHaveLength(100);
    await store.load([], seen);
    expect(calls.details).toHaveLength(120);
  });

  it("a load while one runs is the same load", async () => {
    const { store, calls } = setup();
    store.configure(LINK);
    await Promise.all([store.load([], []), store.load([], [])]);
    expect(calls.read).toBe(1);
  });
});
```

`src/lib/imdbRatings.test.ts`:

```ts
import { beforeEach, describe, expect, it } from "vitest";
import { clearIMDbRatings, imdbRatingFor, writeIMDbRatings } from "./imdbRatings";
import { memoryLocalStorage } from "./testStorage";

// The module keeps what it read: forget it with each fresh storage.
beforeEach(() => { memoryLocalStorage(); clearIMDbRatings(); });

describe("the IMDb ratings index", () => {
  it("answers for the user it was written for only", () => {
    writeIMDbRatings("u1", { "movie-949": 8 });
    expect(imdbRatingFor("u1", "movie", 949)).toBe(8);
    expect(imdbRatingFor("u2", "movie", 949)).toBeUndefined();
    expect(imdbRatingFor(undefined, "movie", 949)).toBeUndefined();
    expect(imdbRatingFor("u1", "tv", 949)).toBeUndefined();
  });

  it("is forgotten", () => {
    writeIMDbRatings("u1", { "movie-949": 8 });
    clearIMDbRatings();
    expect(imdbRatingFor("u1", "movie", 949)).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run** `npx vitest run src/lib/watchHistory/store.test.ts src/lib/imdbRatings.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**

Add to `keys` in `src/lib/storage.ts`, next to the lists' keys:

```ts
  /** The IMDb watch history (lib/watchHistory/store.ts): ratings and check-ins matched to TMDB. */
  watchHistory: "pc.watchHistory.v1",
  /** IMDb ratings by title for the title page (lib/imdbRatings.ts). */
  imdbRatings: "pc.imdbRatings.v1",
```

`src/lib/imdbRatings.ts`:

```ts
/** "★ 8 on IMDb" on title pages, without loading the watch history: the store writes the person's IMDb ratings
 * here after each read, with the IMDb user they're for. */
import { useSyncExternalStore } from "react";
import { imdbRefKey, parseIMDbRef } from "../api/lists/imdb";
import type { MediaKind } from "../api/tmdb";
import { useSettings } from "./settings";
import { keys, readJSON, writeJSON, writeString } from "./storage";

interface Index { user: string; ratings: Record<string, number> }
const listeners = new Set<() => void>();
let cache: Index | null | undefined;

const read = (): Index | null => (cache !== undefined ? cache : (cache = readJSON<Index | null>(keys.imdbRatings, null)));

export function writeIMDbRatings(user: string, ratings: Record<string, number>): void {
  cache = { user, ratings };
  writeJSON(keys.imdbRatings, cache);
  listeners.forEach((l) => l());
}

export function clearIMDbRatings(): void {
  cache = null;
  writeString(keys.imdbRatings, null);
  listeners.forEach((l) => l());
}

export function imdbRatingFor(user: string | undefined, kind: MediaKind, tmdbID: number): number | undefined {
  const index = read();
  if (!user || !index || index.user !== user) return undefined;
  const value = index.ratings[`${kind}-${tmdbID}`];
  return typeof value === "number" && value >= 1 && value <= 10 ? value : undefined;
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** The active profile's IMDb rating of the title (none in a Kids profile, which has no IMDb link). */
export function useIMDbRating(kind: MediaKind, tmdbID: number): number | undefined {
  const link = useSettings().imdbWatchlist;
  const ref = parseIMDbRef(link);
  const user = ref ? imdbRefKey(ref) : undefined;
  return useSyncExternalStore(subscribe, () => imdbRatingFor(user, kind, tmdbID));
}
```

(`writeString(key, null)` removes the key: see `src/lib/storage.ts:52`.)

`src/lib/watchHistory/store.ts`:

```ts
/** The person's watch history from IMDb (public ratings and check-ins), matched to TMDB and kept in this browser, plus
 * the TMDB facts (genres) of what was played or marked here. Port of native's WatchHistory. Read every 15 minutes at
 * most, unless forced (Sync Now). */
import { imdbWatchHistory, watchedKind, type IMDbWatchHistory, type IMDbWatchedTitle } from "../../api/imdbHistory";
import { imdbRefKey, parseIMDbRef, type IMDbListRef } from "../../api/lists/imdb";
import { tmdb, type CatalogItem, type MediaKind } from "../../api/tmdb";
import { onForgetIMDb, writeIMDbRatings } from "../imdbRatings";
import { keys, readJSON, writeJSON, writeString } from "../storage";
import type { SeenMark } from "./played";
import { combineWatched, watchedID, type IMDbWatchStats, type WatchedTitle } from "./watched";

export type HistoryProblem = "private" | "list";
export const problemText: Record<HistoryProblem, string> = {
  private: "Your IMDb ratings are private, so only your check-ins count. Make them public on imdb.com so Surprise Me skips what you've rated.",
  list: "A list link doesn't say what you've watched. Connect your IMDb profile link instead, so Surprise Me skips what you've rated.",
};

export interface WatchHistoryDeps {
  read(ref: IMDbListRef): Promise<IMDbWatchHistory>;
  findByIMDb(imdbID: string, kind: MediaKind): Promise<CatalogItem | undefined>;
  details(kind: MediaKind, tmdbID: number): Promise<CatalogItem | undefined>;
  now(): number;
}

export const FRESH_FOR_MS = 15 * 60_000;
const MAX_TITLES = 2000;
const MISS_RETRY_MS = 7 * 24 * 60 * 60_000;
const DETAILS_PER_LOAD = 100;
const CONCURRENCY = 6;

interface Snapshot {
  version: 1;
  user: string;
  imdb: IMDbWatchedTitle[];
  loadedAt?: number;
  lastSyncFailed: boolean;
  problem?: HistoryProblem;
  known: Record<string, CatalogItem>;
  misses: Record<string, number>;
  details: Record<string, CatalogItem>;
}

const empty = (user: string): Snapshot => ({ version: 1, user, imdb: [], lastSyncFailed: false, known: {}, misses: {}, details: {} });

/** Card facts only, so the snapshot stays small. */
const compact = (i: CatalogItem): CatalogItem => {
  const out: CatalogItem = { tmdbID: i.tmdbID, kind: i.kind, title: i.title };
  if (i.year) out.year = i.year;
  if (i.posterPath) out.posterPath = i.posterPath;
  if (i.backdropPath) out.backdropPath = i.backdropPath;
  if (i.genreIDs) out.genreIDs = i.genreIDs;
  return out;
};

async function eachLimited<T>(items: T[], run: (item: T) => Promise<void>) {
  let next = 0;
  const worker = async () => { while (next < items.length) await run(items[next++]); };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker));
}

export class WatchHistory {
  private snap: Snapshot;
  private ref: IMDbListRef | undefined;
  private running: Promise<void> | undefined;
  private listeners = new Set<() => void>();
  private _loading = false;
  /** Grows on every change: a cheap dependency for React. */
  version = 0;

  constructor(private deps: WatchHistoryDeps) {
    this.snap = readJSON<Snapshot | null>(keys.watchHistory, null) ?? empty("");
  }

  /** The profile's IMDb link (null: none). Another user's saved history is dropped, never shown. */
  configure(link: string | null): void {
    this.ref = parseIMDbRef(link);
    const user = this.ref ? imdbRefKey(this.ref) : "";
    if (this.snap.user === user) return;
    // The TMDB facts of what's played here aren't anyone's IMDb: they stay.
    this.snap = { ...empty(user), details: this.snap.details };
    this.save();
  }

  get loading() { return this._loading; }
  get loadedAt() { return this.snap.loadedAt; }
  get lastSyncFailed() { return this.snap.lastSyncFailed; }
  get problem() { return this.snap.problem; }

  get stats(): IMDbWatchStats {
    let movies = 0, shows = 0, rated = 0;
    for (const t of this.snap.imdb) {
      const item = this.snap.known[t.imdbID];
      if (!item) continue;
      if (item.kind === "tv") shows++; else movies++;
      if (t.rating !== undefined) rated++;
    }
    return { movies, shows, rated };
  }

  rating(t: { kind: MediaKind; tmdbID: number }): number | undefined {
    return this.ratings()[watchedID(t)];
  }

  titles(played: WatchedTitle[], seen: SeenMark[]): WatchedTitle[] {
    const withGenres = played.map((p) => {
      const facts = this.snap.details[watchedID(p.title)];
      return facts?.genreIDs && !p.title.genreIDs ? { ...p, title: { ...p.title, genreIDs: facts.genreIDs } } : p;
    });
    const marked = seen.flatMap((s): WatchedTitle[] => {
      const facts = this.snap.details[watchedID(s)];
      return facts ? [{ title: facts, finished: true, ...(s.lastSeen !== undefined ? { lastSeen: s.lastSeen } : {}) }] : [];
    });
    const imdb = this.snap.imdb.flatMap((t): WatchedTitle[] => {
      const item = this.snap.known[t.imdbID];
      if (!item) return [];
      const w: WatchedTitle = { title: item, finished: true };
      if (t.rating !== undefined) w.rating = t.rating;
      if (t.date !== undefined) w.lastSeen = t.date;
      return [w];
    });
    // IMDb first, so its rating is the one kept.
    const all = combineWatched(imdb, withGenres, marked);
    const order = new Map<string, number>();
    [...withGenres, ...marked, ...imdb].forEach((w, i) => { const id = watchedID(w.title); if (!order.has(id)) order.set(id, i); });
    return all.sort((a, b) => (order.get(watchedID(a.title)) ?? 0) - (order.get(watchedID(b.title)) ?? 0));
  }

  /** Resolves when the running load ends, or after `ms`. */
  whenLoaded(ms: number): Promise<void> {
    if (!this.running) return Promise.resolve();
    return Promise.race([this.running, new Promise<void>((resolve) => setTimeout(resolve, ms))]);
  }

  load(played: WatchedTitle[], seen: SeenMark[], options: { force?: boolean } = {}): Promise<void> {
    if (this.running) return this.running;
    this._loading = true;
    this.emit();
    this.running = this.run(played, seen, options.force ?? false).finally(() => {
      this.running = undefined;
      this._loading = false;
      this.emit();
    });
    return this.running;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  clear(): void {
    this.ref = undefined;
    this.snap = empty("");
    writeString(keys.watchHistory, null);
    this.emit();
  }

  private async run(played: WatchedTitle[], seen: SeenMark[], force: boolean) {
    await this.fillDetails(played, seen);
    const ref = this.ref;
    if (!ref) { this.snap.problem = undefined; this.save(); return; }
    if (ref.type === "list") { this.snap.problem = "list"; this.save(); return; }
    const now = this.deps.now();
    if (!force && this.snap.loadedAt !== undefined && now - this.snap.loadedAt < FRESH_FOR_MS && !this.snap.lastSyncFailed) return;
    let history: IMDbWatchHistory;
    try {
      history = await this.deps.read(ref);
    } catch {
      this.snap.lastSyncFailed = true;
      this.save();
      return;
    }
    const user = imdbRefKey(ref);
    // Configured for someone else while reading: this answer isn't theirs.
    if (this.snap.user !== user) return;
    this.snap.imdb = history.titles.slice(0, MAX_TITLES);
    this.snap.problem = history.ratingsArePrivate ? "private" : undefined;
    this.snap.loadedAt = now;
    this.snap.lastSyncFailed = false;
    await this.match(now);
    const ids = new Set(this.snap.imdb.map((t) => t.imdbID));
    this.snap.known = Object.fromEntries(Object.entries(this.snap.known).filter(([id]) => ids.has(id)));
    this.snap.misses = Object.fromEntries(Object.entries(this.snap.misses).filter(([id, at]) => ids.has(id) && now - at < MISS_RETRY_MS));
    writeIMDbRatings(user, this.ratings());
    this.save();
  }

  private async match(now: number) {
    const unknown = this.snap.imdb.filter((t) => !this.snap.known[t.imdbID]
      && !(this.snap.misses[t.imdbID] !== undefined && now - this.snap.misses[t.imdbID] < MISS_RETRY_MS));
    await eachLimited(unknown, async (t) => {
      try {
        const found = await this.deps.findByIMDb(t.imdbID, watchedKind(t));
        if (found) { this.snap.known[t.imdbID] = compact(found); delete this.snap.misses[t.imdbID]; }
        else this.snap.misses[t.imdbID] = now;
      } catch { /* TMDB unreachable: asked again next load */ }
    });
  }

  private async fillDetails(played: WatchedTitle[], seen: SeenMark[]) {
    const wanted = [...played.map((p) => p.title), ...seen]
      .filter((t) => !this.snap.details[watchedID(t)]?.genreIDs && !("genreIDs" in t && t.genreIDs))
      .slice(0, DETAILS_PER_LOAD);
    await eachLimited(wanted, async (t) => {
      try {
        const found = await this.deps.details(t.kind, t.tmdbID);
        if (found) this.snap.details[watchedID(t)] = compact(found);
      } catch { /* next load */ }
    });
    const inUse = new Set([...played.map((p) => watchedID(p.title)), ...seen.map(watchedID)]);
    this.snap.details = Object.fromEntries(Object.entries(this.snap.details).filter(([id]) => inUse.has(id)));
  }

  private ratings(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const t of this.snap.imdb) {
      const item = this.snap.known[t.imdbID];
      if (item && t.rating !== undefined && t.rating >= 1 && t.rating <= 10) out[watchedID(item)] = t.rating;
    }
    return out;
  }

  private save() {
    writeJSON(keys.watchHistory, this.snap);
    this.emit();
  }

  private emit() {
    this.version++;
    this.listeners.forEach((l) => l());
  }
}

/** The app's history, with the real IMDb proxy and TMDB. */
export const watchHistory = new WatchHistory({
  read: (ref) => imdbWatchHistory(ref),
  findByIMDb: (id, kind) => tmdb.findByIMDb(id, kind),
  details: (kind, id) => tmdb.item(kind, id),
  now: () => Date.now(),
});
onForgetIMDb(() => watchHistory.clear());
```

> **Note on the "fresh" check.** Native reads again after a failed sync on its next timer tick. Here
> `!this.snap.lastSyncFailed` in the freshness test does the same: a failure is retried at the next load, not 15
> minutes later. The "failed sync keeps the numbers" test only checks the numbers, so it holds either way.

> **Note on order.** `titles()` puts the played titles first, then the marks, then IMDb's, newest first as IMDb gave
> them. The first test expects that order. Surprise and Blast never rely on it: they sample.

**`src/lib/signOut.ts`:** forget both at sign-out. The store is lazy, so clear its storage key directly instead of
importing the store:

```ts
import { clearIMDbRatings } from "./imdbRatings";
import { keys, writeString } from "./storage";
// in forgetAccount(), after clearLastSourceErrors():
  writeString(keys.watchHistory, null);
  clearIMDbRatings();
```

(Run `grep -n "export function forgetAccount" -A 15 src/lib/signOut.ts` and add the two lines at its end. If a
`signOut.test.ts` lists what is forgotten, add `pc.watchHistory.v1` and `pc.imdbRatings.v1` to its expectations.)

**The store's memory.** If the store module is already loaded in this tab, its memory must be forgotten too. It
registers how through `imdbRatings.ts`, which `signOut.ts` already imports. That way `store.ts` doesn't import
`signOut.ts` and its dependencies. Add to `src/lib/imdbRatings.ts`:

```ts
let forgetLoaded: (() => void) | undefined;
/** The watch history store, once loaded, says how to forget what it holds in memory (sign-out). */
export function onForgetIMDb(run: () => void): void { forgetLoaded = run; }
```

Then make `clearIMDbRatings()` also call `forgetLoaded?.();` after removing the key.

In `store.ts`, after `export const watchHistory = …`:

```ts
onForgetIMDb(() => watchHistory.clear());
```

`clear()` removes the saved snapshot instead of saving an empty one:

```ts
  clear(): void {
    this.ref = undefined;
    this.snap = empty("");
    writeString(keys.watchHistory, null);
    this.emit();
  }
```

(Import `writeString` in `store.ts`, and `onForgetIMDb` from `../imdbRatings`.)

- [ ] **Step 4: Run** `npx vitest run src/lib/watchHistory src/lib/imdbRatings.test.ts`. Expected: PASS. Then `npm test`.
- [ ] **Step 5: Checks.** First-load: `signOut.ts` and `imdbRatings.ts` are first-load and tiny. Read the
  `index-*.js` size (expect under +1 kB).
- [ ] **Step 6: Commit** `"Watch history store: IMDb titles matched to TMDB, stats, ratings index"` (with the
  footer).

---

### Task 4: IMDb sync, Settings → IMDb, and "★ N on IMDb"

**Files:**
- Create: `src/lib/watchHistory/sync.ts`, `src/lib/watchHistory/sync.test.ts`, `src/lib/imdbSync.ts`,
  `src/lib/watchHistory/useWatched.ts`
- Modify: `src/App.tsx`, `src/components/settings/Pages.tsx`, `src/pages/Title.tsx`
- Port: `AppModel.syncIMDb`, Settings' IMDb section, `YourRatingLine`.

**Interfaces:**
- Consumes:
  - `watchHistory` (T3);
  - `playedTitles`, `seenTitlesNotInLibrary` (T2);
  - `library` (the singleton in `src/lib/library.ts`);
  - `allRatings` (`src/lib/ratings.ts`);
  - `useIMDbRating` (T3);
  - `QueryClient`.
- Produces:

```ts
// sync.ts (lazy)
export interface SyncDeps { history: Pick<WatchHistory, "configure" | "load">; played(): WatchedTitle[]; seen(): SeenMark[]; invalidate(force: boolean): Promise<void> }
export async function runSync(link: string | null, force: boolean, deps: SyncDeps): Promise<void>;
export function syncIMDb(link: string | null, force: boolean, queryClient: QueryClient): Promise<void>; // runSync with the app's deps

// imdbSync.ts (first load)
export const SYNC_EVERY_MS = 15 * 60_000;
export function useIMDbSync(): void;
export function syncNow(link: string | null, queryClient: QueryClient): Promise<void>;

// useWatched.ts (lazy)
export interface Watched { watched: WatchedTitle[]; seen: Set<string>; loading: boolean; loadedAt?: number; failed: boolean; problem?: HistoryProblem; stats: IMDbWatchStats; whenLoaded(ms: number): Promise<void> }
export function useWatched(): Watched;
```

- [ ] **Step 1: Write the failing test** `src/lib/watchHistory/sync.test.ts`:

```ts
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
```

- [ ] **Step 2: Run** `npx vitest run src/lib/watchHistory/sync.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**

`src/lib/watchHistory/sync.ts`:

```ts
/** One IMDb sync (native `syncIMDb`): the profile's link, the history read (when stale, or forced), then the watchlist
 * (only when stale, or forced). */
import type { QueryClient } from "@tanstack/react-query";
import { library } from "../library";
import { playedTitles, seenTitlesNotInLibrary, type SeenMark } from "./played";
import { watchHistory, type WatchHistory } from "./store";
import type { WatchedTitle } from "./watched";

export interface SyncDeps {
  history: Pick<WatchHistory, "configure" | "load">;
  played(): WatchedTitle[];
  seen(): SeenMark[];
  invalidate(force: boolean): Promise<void>;
}

export async function runSync(link: string | null, force: boolean, deps: SyncDeps): Promise<void> {
  deps.history.configure(link);
  await deps.history.load(deps.played(), deps.seen(), { force });
  if (link) await deps.invalidate(force);
}

export function syncIMDb(link: string | null, force: boolean, queryClient: QueryClient): Promise<void> {
  return runSync(link, force, {
    history: watchHistory,
    played: () => playedTitles(library),
    seen: () => seenTitlesNotInLibrary(library),
    invalidate: (all) => queryClient.invalidateQueries({ queryKey: ["imdb-list"], ...(all ? {} : { stale: true }) }),
  });
}
```

(Confirm that the library singleton is exported as `library`: `grep -n "^export const library" src/lib/library.ts`.)

`src/lib/imdbSync.ts`:

```ts
/** Keeps the profile's IMDb history and watchlist fresh: at start, every 15 minutes while this tab is visible, and
 * when it becomes visible again. The work is in a lazy chunk (watchHistory/sync.ts). */
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useSettings } from "./settings";

export const SYNC_EVERY_MS = 15 * 60_000;

export function syncNow(link: string | null, queryClient: QueryClient): Promise<void> {
  return import("./watchHistory/sync").then((m) => m.syncIMDb(link, true, queryClient));
}

export function useIMDbSync(): void {
  const link = useSettings().imdbWatchlist;
  const queryClient = useQueryClient();
  useEffect(() => {
    // A Kids profile has no link (part 2 blanks it): nothing from IMDb.
    if (!link) return;
    const run = () => { void import("./watchHistory/sync").then((m) => m.syncIMDb(link, false, queryClient)).catch(() => {}); };
    run();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") run(); }, SYNC_EVERY_MS);
    const onVisible = () => { if (document.visibilityState === "visible") run(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [link, queryClient]);
}
```

`src/App.tsx`: in `Routed()`, next to `usePositionChecks()` (or `useOldFolderMerge()`), add `useIMDbSync();` and
its import.

`src/lib/watchHistory/useWatched.ts`:

```ts
/** What counts as watched for Surprise Me and Blast from the Past, and the history's state for Settings: this
 * browser's played titles and marks, the profile's ratings, and its IMDb history (loaded when stale). */
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { library } from "../library";
import { allRatings, subscribeRatings } from "../ratings";
import { useSettings } from "../settings";
import { surpriseSeen } from "../surprise";
import { playedTitles, seenTitlesNotInLibrary } from "./played";
import { watchHistory, type HistoryProblem } from "./store";
import type { IMDbWatchStats, WatchedTitle } from "./watched";

export interface Watched {
  watched: WatchedTitle[];
  seen: Set<string>;
  loading: boolean;
  loadedAt?: number;
  failed: boolean;
  problem?: HistoryProblem;
  stats: IMDbWatchStats;
  whenLoaded(ms: number): Promise<void>;
}

const subscribeHistory = (l: () => void) => watchHistory.subscribe(l);
const historyVersion = () => watchHistory.version;

export function useWatched(): Watched {
  const link = useSettings().imdbWatchlist;
  // The library's own version (useLibrary() would also start library refreshes; the shell already does).
  const libVersion = useSyncExternalStore(library.subscribe, library.getVersion);
  const version = useSyncExternalStore(subscribeHistory, historyVersion);
  const ratings = useSyncExternalStore(subscribeRatings, allRatings);
  const played = useMemo(() => playedTitles(library), [libVersion]);
  const marks = useMemo(() => seenTitlesNotInLibrary(library), [libVersion]);

  useEffect(() => {
    watchHistory.configure(link);
    void watchHistory.load(playedTitles(library), seenTitlesNotInLibrary(library));
  }, [link]);

  return useMemo(() => {
    const watched = watchHistory.titles(played, marks);
    return {
      watched,
      seen: surpriseSeen(watched, library.titleMarks(), ratings),
      loading: watchHistory.loading,
      loadedAt: watchHistory.loadedAt,
      failed: watchHistory.lastSyncFailed,
      problem: watchHistory.problem,
      stats: watchHistory.stats,
      whenLoaded: (ms: number) => watchHistory.whenLoaded(ms),
    };
  }, [version, ratings, played, marks, libVersion]);
}
```

**Before writing:**

- Run `grep -n "subscribe\b\|subscribe =\|getVersion" src/lib/library.ts | head`. The plan assumes
  `library.subscribe` and `library.getVersion` are arrow properties, as `useLibrary` passes them unbound. If they
  are methods, wrap them: `(l) => library.subscribe(l)` and `() => library.getVersion()`.
- `useSyncExternalStore(subscribeRatings, allRatings)` relies on `allRatings` returning the same cached object while
  nothing has changed. Its `cache` in `ratings.ts` does this. Check with `sed -n 25,50p src/lib/ratings.ts`.
- `surpriseSeen` comes in Task 5. Until then, add this stub to `src/lib/surprise.ts`, and Task 5 replaces it:

```ts
export function surpriseSeen(watched: { title: { kind: MediaKind; tmdbID: number } }[], _marks: unknown, _ratings: unknown): Set<string> {
  return new Set(watched.map((w) => itemKey(w.title)));
}
```

**`src/components/settings/Pages.tsx`**, the IMDb page. Make `IMDbPage` show the stats when there is a link:

```tsx
import { lazy, Suspense } from "react";   // merge into the existing react import
const IMDbHistoryRows = lazy(() => import("./IMDbHistoryRows").then((m) => ({ default: m.IMDbHistoryRows })));

// in IMDbPage, the Group's footer gains the sentence, and under the watchlist row:
<Group footer="Each profile connects its own IMDb. Your IMDb watchlist shows on Home. Paste the link to your watchlist or profile (IMDb app: Watchlist → Share → Copy link). It must be public: on imdb.com, Watchlist → Edit → Privacy → Public. Your public ratings and check-ins tell Surprise me what you've watched, and Blast from the past picks from them. The app only reads.">
  {s.imdbWatchlist ? (
    <>
      <Row label="IMDb watchlist" description={s.imdbWatchlist}>
        <button type="button" className="pill pill-small pill-danger" onClick={() => updateSettings({ imdbWatchlist: null })}>Disconnect</button>
      </Row>
      <Suspense fallback={null}><IMDbHistoryRows link={s.imdbWatchlist} /></Suspense>
    </>
  ) : ( /* the SaveField as today */ )}
```

Create `src/components/settings/IMDbHistoryRows.tsx`. It is lazy, because it pulls in the store:

```tsx
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { syncNow } from "../../lib/imdbSync";
import { problemText } from "../../lib/watchHistory/store";
import { useWatched } from "../../lib/watchHistory/useWatched";
import { lastSyncedText, ratedText, watchedText } from "../../lib/watchHistory/watched";
import { Row } from "./Controls";

/** Settings → IMDb: what the history knows, when it was read, and Sync Now (native's IMDb section). */
export function IMDbHistoryRows({ link }: { link: string }) {
  const w = useWatched();
  const queryClient = useQueryClient();
  const [now, setNow] = useState(Date.now());
  // "5 min ago" moves on while the page is open.
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 30_000); return () => window.clearInterval(t); }, []);
  return (
    <>
      {w.problem && <div className="settings-item muted small" role="note">{problemText[w.problem]}</div>}
      <Row label="Watched"><span className="muted">{watchedText(w.stats)}</span></Row>
      {w.stats.rated > 0 && <Row label="Rated"><span className="muted">{ratedText(w.stats)}</span></Row>}
      <Row label="Last synced"><span className="muted">{lastSyncedText({ loading: w.loading, loadedAt: w.loadedAt, failed: w.failed }, now)}</span></Row>
      <Row label="Sync Now">
        <button type="button" className="pill pill-small" disabled={w.loading} onClick={() => void syncNow(link, queryClient)}>Sync Now</button>
      </Row>
    </>
  );
}
```

(`Row` takes `{label, description?, children}`:
`grep -n "export function Row" -A 6 src/components/settings/Controls.tsx`.)

**`src/pages/Title.tsx`:** in `YourRating`, take the title's kind and id, and show the IMDb rating when you have no
rating of your own:

```tsx
function YourRating({ titleKey: key, item, watched, onRate }: { titleKey: string; item: { kind: MediaKind; tmdbID: number }; watched: boolean; onRate: () => void }) {
  const value = useYourRating(key);
  const imdb = useIMDbRating(item.kind, item.tmdbID);
  if (value !== undefined) return <button type="button" className="your-rating" onClick={onRate}>★ {value} Your rating</button>;
  if (imdb !== undefined) return <button type="button" className="your-rating" aria-label={`Your IMDb rating, ${imdb} out of 10`} onClick={onRate}>★ {imdb} on IMDb</button>;
  return watched ? <button type="button" className="your-rating" onClick={onRate}>Rate</button> : null;
}
```

Pass `item={detail.item}` where `YourRating` is used: `grep -n "<YourRating" src/pages/Title.tsx`. The
`EpisodeRow` rating stays as it is: native shows the IMDb line on title pages, not on episodes.

- [ ] **Step 4: Run** `npx vitest run src/lib/watchHistory`. Expected: PASS. Then `npm test`.
- [ ] **Step 5: Checks.** After `npm run build`, the build output must list a separate chunk holding
  `imdbHistory`/`store` (`sync-*.js` or similar). The `index-*.js` size must grow by under 2 kB.
  - If it grew more, something imports the store eagerly. Find the eager import with `grep -rn "watchHistory/store"
    src --include=*.tsx --include=*.ts`.
- [ ] **Step 6: Commit** `"IMDb sync every 15 minutes, Settings stats and Sync Now, ★ N on IMDb"` (with the
  footer).

---

### Task 5: Surprise logic — seen, reserve, refilter, Blast, notes

**Files:**
- Modify: `src/lib/surprise.ts`, `src/lib/surprise.test.ts`
- Port: `AMDBKit/Discovery.swift` (`SurpriseModel`: `rollSurprise`, `rollBlast`, `present`, `refilter`, `note`),
  `AppModel+Surprise.swift` (`surpriseSeen`); tests `DiscoveryTests.swift` (Surprise cases) and
  `SurpriseSeenTests.swift`.

**Interfaces:**
- Consumes:
  - `WatchedTitle` (T2);
  - `TitleMark`, `TitleRating` (`src/lib/profiles/profileFile.ts`);
  - `parseTitleKey`.
- Produces:

```ts
export type SurpriseMode = "surprise" | "blast";
export interface SurpriseState { pick?: CatalogItem; alternatives: CatalogItem[]; reserve: CatalogItem[]; recent: string[]; empty: boolean; knowsNothing: boolean; blast: boolean }
export const initialSurprise: SurpriseState;
export async function roll(state: SurpriseState, loadPage: (page: number) => Promise<DiscoverPage>, random?: Random,
  admit?: (items: CatalogItem[]) => Promise<CatalogItem[]>, seen?: ReadonlySet<string>): Promise<SurpriseState>;
export function present(state: SurpriseState, items: CatalogItem[], more: CatalogItem[], random?: Random): SurpriseState;
export function refilter(state: SurpriseState, seen: ReadonlySet<string>): SurpriseState;   // same object when nothing changes
export async function rollBlast(state: SurpriseState, watched: WatchedTitle[], mood: Mood, kind: MediaKind, now: number,
  random?: Random, admit?: (items: CatalogItem[]) => Promise<CatalogItem[]>): Promise<SurpriseState>;
export function blastNote(w: WatchedTitle | undefined): string | undefined;
export function surpriseSeen(watched: WatchedTitle[], marks: Readonly<Record<string, TitleMark>>, ratings: Readonly<Record<string, TitleRating>>): Set<string>;
```

- [ ] **Step 1: Write the failing tests.** Add to `src/lib/surprise.test.ts`. Extend the import line with `blastNote,
  present, refilter, rollBlast, surpriseSeen`, and add `import type { WatchedTitle } from "./watchHistory/watched";`.

```ts
const ids = (items: { tmdbID: number }[]) => items.map((i) => i.tmdbID);
/** Answers the given values in turn, then 0. */
const seq = (...values: number[]) => () => values.shift() ?? 0;

describe("seen titles (Surprise Me)", () => {
  it("never makes the first roll", async () => {
    const { load } = pages({ 1: [movie(1), movie(2), movie(3), movie(4)] }, 1);
    const state = await roll(initialSurprise, load, first, undefined, new Set(["movie-1", "movie-2"]));
    expect(state.pick?.tmdbID).toBe(3);
    expect(ids(state.alternatives)).toEqual([4]);
  });

  it("tries up to three random pages for something unseen", async () => {
    const found = pages({ 1: [movie(1)], 2: [movie(2)], 3: [movie(3)], 4: [movie(4)] }, 4);
    const state = await roll(initialSurprise, found.load, seq(1, 2, 3), undefined, new Set(["movie-1", "movie-2", "movie-3"]));
    expect(found.asked).toEqual([1, 2, 3, 4]);
    expect(state.pick?.tmdbID).toBe(4);

    const none = pages({ 1: [movie(1)], 2: [movie(2)], 3: [movie(3)], 4: [movie(4)] }, 4);
    const nothing = await roll(initialSurprise, none.load, seq(1, 2, 3), undefined, new Set(["movie-1", "movie-2", "movie-3", "movie-4"]));
    expect(none.asked).toEqual([1, 2, 3, 4]);
    expect(nothing.empty).toBe(true);
  });

  it("keeps what wasn't shown in reserve", () => {
    const all = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((id) => movie(id, id !== 5));
    const state = present(initialSurprise, all, [], first);
    expect(state.pick?.tmdbID).toBe(1);
    expect(ids(state.alternatives)).toEqual([2, 3, 4, 6, 7, 8]);
    expect(ids(state.reserve)).toEqual([5, 9]);
  });

  it("replaces a seen pick with the first alternative and tops the alternatives up from the reserve", () => {
    const all = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((id) => movie(id, id !== 5));
    const after = refilter(present(initialSurprise, all, [], first), new Set(["movie-1", "movie-3"]));
    expect(after.pick?.tmdbID).toBe(2);
    expect(ids(after.alternatives)).toEqual([4, 6, 7, 8, 9]);
    expect(ids(after.reserve)).toEqual([5]);
  });

  it("goes empty when everything was seen, and changes nothing when nothing shown was", () => {
    const state = present(initialSurprise, [movie(1), movie(2)], [], first);
    expect(refilter(state, new Set(["movie-1", "movie-2"])).empty).toBe(true);
    expect(refilter(state, new Set(["movie-9"]))).toBe(state);
  });
});

describe("Blast from the Past", () => {
  const now = Date.UTC(2026, 5, 15);
  const YEAR = 365 * 24 * 60 * 60_000;
  const seen = (id: number, extra: Partial<WatchedTitle> = {}, genreIDs = [18]): WatchedTitle =>
    ({ title: { ...movie(id), genreIDs }, finished: true, ...extra });
  const watched: WatchedTitle[] = [
    seen(1, { rating: 9, lastSeen: now - 2 * YEAR }),       // a favorite
    seen(2, { rating: 5, lastSeen: now - 2 * YEAR }),       // not loved
    seen(3),                                                // unrated, undated: a favorite
    seen(4, { rating: 8, lastSeen: now - 30 * 86_400_000 }), // seen lately
    seen(5, { finished: false }),                           // only started
    { title: { tmdbID: 6, kind: "tv", title: "S6", backdropPath: "/6.jpg", genreIDs: [18] }, finished: true },
  ];

  it("picks a favorite, offering the other matches", async () => {
    const state = await rollBlast(initialSurprise, watched, moodByID("anything"), "movie", now, first);
    expect(state.pick?.tmdbID).toBe(1);
    expect(ids(state.alternatives)).toEqual([3, 2, 4]);
    expect(state.blast).toBe(true);
  });

  it("keeps to the mood's genres", async () => {
    const thriller = seen(7, { rating: 8, lastSeen: now - 3 * YEAR }, [53]);
    const state = await rollBlast(initialSurprise, [...watched, thriller], moodByID("thrill"), "movie", now, first);
    expect(state.pick?.tmdbID).toBe(7);
    expect(state.alternatives).toEqual([]);
  });

  it("knows nothing when nothing was watched; fits nothing is another message", async () => {
    const none = await rollBlast(initialSurprise, [], moodByID("anything"), "movie", now, first);
    expect(none).toMatchObject({ empty: true, knowsNothing: true });
    const unfitting = await rollBlast(initialSurprise, watched, moodByID("scare"), "movie", now, first);
    expect(unfitting).toMatchObject({ empty: true, knowsNothing: false });
  });

  it("is never refiltered", async () => {
    const state = await rollBlast(initialSurprise, watched, moodByID("anything"), "movie", now, first);
    expect(refilter(state, new Set(["movie-1"]))).toBe(state);
  });

  it("narrows with admit", async () => {
    const state = await rollBlast(initialSurprise, watched, moodByID("anything"), "movie", now, first, async (items) => items.filter((i) => i.tmdbID !== 1));
    expect(state.pick?.tmdbID).toBe(3);
  });

  it("says why it's offered", () => {
    const t = movie(1);
    expect(blastNote({ title: t, finished: true, rating: 8, lastSeen: Date.UTC(2021, 6, 1) })).toBe("You rated it 8 in 2021");
    expect(blastNote({ title: t, finished: true, rating: 8 })).toBe("You rated it 8");
    expect(blastNote({ title: t, finished: true, lastSeen: Date.UTC(2019, 6, 1) })).toBe("You watched it in 2019");
    expect(blastNote({ title: t, finished: true })).toBe("You've seen it");
    expect(blastNote(undefined)).toBeUndefined();
  });
});

describe("surpriseSeen", () => {
  it("is what was watched, marked watched or rated; an episode counts for its show", () => {
    const seenSet = surpriseSeen([{ title: movie(1), finished: false }], {
      "m:2": { watched: true, at: 1 }, "m:3": { watched: false, at: 2 }, "e:1396:1:2": { watched: true, at: 3 }, "t:95396": { watched: true, at: 4 },
    }, { "m:4": { value: 7, at: 5 }, "m:5": { value: null, at: 6 }, "e:100:1:1": { value: 9, at: 7 } });
    expect([...seenSet].sort()).toEqual(["movie-1", "movie-2", "movie-4", "tv-100", "tv-1396", "tv-95396"]);
  });
});
```

**Before writing:** some existing tests in `surprise.test.ts` compare whole states (`toEqual({ ...state, … })`). Run
`grep -n "toEqual({" src/lib/surprise.test.ts`. If any such test builds the expected state by hand, add `reserve:
[]`, `knowsNothing: false` and `blast: false` to it. Change no logic for those tests.

- [ ] **Step 2: Run** `npx vitest run src/lib/surprise.test.ts`. Expected: FAIL (`present`, `refilter`, `rollBlast`,
  `blastNote` aren't exported; `surpriseSeen` is Task 4's stub).
- [ ] **Step 3: Implement** in `src/lib/surprise.ts`. Update the file's comment so it mentions Blast and the seen
  rules. Add the imports:

```ts
import type { TitleMark, TitleRating } from "./profiles/profileFile";
import { parseTitleKey } from "./profiles/titleMarks";
import type { WatchedTitle } from "./watchHistory/watched";
```

Replace `SurpriseState`, `initialSurprise` and `roll`. Add the rest, and replace Task 4's `surpriseSeen` stub:

```ts
export type SurpriseMode = "surprise" | "blast";

export interface SurpriseState {
  pick?: CatalogItem;
  /** Other good matches for the same mood. */
  alternatives: CatalogItem[];
  /** Matches not shown: what a seen pick or alternative is replaced with. */
  reserve: CatalogItem[];
  /** Keys of recent picks, oldest first. */
  recent: string[];
  /** Nothing matched the mood. */
  empty: boolean;
  /** Blast from the Past knows nothing watched at all. */
  knowsNothing: boolean;
  /** A Blast from the Past roll: picks come from what was watched, so it's never refiltered. */
  blast: boolean;
}

export const initialSurprise: SurpriseState = { alternatives: [], reserve: [], recent: [], empty: false, knowsNothing: false, blast: false };

/** Random pages tried for one with something unseen (native `rollSurprise`). */
const PAGE_TRIES = 3;
/** Blast's favorites: rated this or more (or unrated), and last seen over a year ago (or never dated). */
const FAVORITE_RATING = 7;
const YEAR_MS = 365 * 24 * 60 * 60_000;

const unique = (items: CatalogItem[]) => {
  const seen = new Set<string>();
  return items.filter((i) => (seen.has(itemKey(i)) ? false : (seen.add(itemKey(i)), true)));
};

/** Rolls a new pick: page 1 tells how many pages there are; up to three random pages among the first ten are tried
 * until one has something not `seen`, then page 1's unseen titles. Throws when page 1 can't be loaded; a failed later
 * page counts as empty. `admit` narrows the pool (a Kids profile: only titles rated for the child's age). */
export async function roll(state: SurpriseState, loadPage: (page: number) => Promise<DiscoverPage>, random: Random = defaultRandom,
  admit?: (items: CatalogItem[]) => Promise<CatalogItem[]>, seen: ReadonlySet<string> = new Set()): Promise<SurpriseState> {
  const unseen = (items: CatalogItem[]) => items.filter((i) => !seen.has(itemKey(i)));
  const first = await loadPage(1);
  const pages = Math.max(1, Math.min(first.totalPages, MAX_PAGE));
  let pool: CatalogItem[] = [];
  for (let tries = 0; tries < PAGE_TRIES && !pool.length; tries++) {
    const page = 1 + random(pages);
    const items = page === 1 ? first.items : (await loadPage(page).catch(() => undefined))?.items ?? [];
    pool = unseen(items);
  }
  if (!pool.length) pool = unseen(first.items);
  if (admit) pool = await admit(pool);
  return present({ ...state, blast: false, knowsNothing: false }, pool, [], random);
}

/** A pick from `items` (not a recent one while others are left); up to six alternatives with a backdrop, topped up
 * from `more`; everything else kept in reserve. */
export function present(state: SurpriseState, items: CatalogItem[], more: CatalogItem[], random: Random = defaultRandom): SurpriseState {
  const fresh = items.filter((i) => !state.recent.includes(itemKey(i)));
  const candidates = fresh.length ? fresh : items;
  if (!candidates.length) return { ...state, pick: undefined, alternatives: [], reserve: [], empty: true };
  const pick = candidates[random(candidates.length)];
  const alternatives = sample(candidates.filter((i) => itemKey(i) !== itemKey(pick) && i.backdropPath), ALTERNATIVES, random);
  const taken = new Set([pick, ...alternatives].map(itemKey));
  const extra = sample(unique(more).filter((i) => !taken.has(itemKey(i)) && i.backdropPath), ALTERNATIVES - alternatives.length, random);
  extra.forEach((i) => taken.add(itemKey(i)));
  const reserve = unique([...candidates, ...more]).filter((i) => !taken.has(itemKey(i)));
  return { ...state, pick, alternatives: [...alternatives, ...extra], reserve, recent: remember(state.recent, itemKey(pick)), empty: false };
}

/** What counts as seen changed (Seen it, the IMDb history arrived, a rating): a seen pick gives way to the first
 * alternative (else the reserve); seen alternatives go, topped up from the reserve. Blast picks stay. The same state
 * when nothing shown is seen. */
export function refilter(state: SurpriseState, seen: ReadonlySet<string>): SurpriseState {
  if (state.blast || !state.pick) return state;
  const isSeen = (i: CatalogItem) => seen.has(itemKey(i));
  if (!isSeen(state.pick) && !state.alternatives.some(isSeen)) return state;
  let pick: CatalogItem | undefined = state.pick;
  let alternatives = state.alternatives.filter((i) => !isSeen(i));
  let reserve = state.reserve.filter((i) => !isSeen(i));
  if (isSeen(state.pick)) {
    pick = alternatives[0] ?? reserve[0];
    if (!pick) return { ...state, pick: undefined, alternatives: [], reserve: [], empty: true };
    const key = itemKey(pick);
    alternatives = alternatives.filter((i) => itemKey(i) !== key);
    reserve = reserve.filter((i) => itemKey(i) !== key);
  }
  const topUp = reserve.filter((i) => i.backdropPath).slice(0, Math.max(0, ALTERNATIVES - alternatives.length));
  const used = new Set(topUp.map(itemKey));
  return {
    ...state, pick, alternatives: [...alternatives, ...topUp], reserve: reserve.filter((i) => !used.has(itemKey(i))),
    recent: remember(state.recent, itemKey(pick)), empty: false,
  };
}

/** Blast from the Past: a favorite from what was watched to the end, for the mood and kind. */
export async function rollBlast(state: SurpriseState, watched: WatchedTitle[], mood: Mood, kind: MediaKind, now: number,
  random: Random = defaultRandom, admit?: (items: CatalogItem[]) => Promise<CatalogItem[]>): Promise<SurpriseState> {
  const base: SurpriseState = { ...state, blast: true, knowsNothing: false };
  const finished = watched.filter((w) => w.finished);
  if (!finished.length) return { ...base, pick: undefined, alternatives: [], reserve: [], empty: true, knowsNothing: true };
  const genres = mood.genres[kind];
  const matching = finished.filter((w) => w.title.kind === kind && (!genres.length || (w.title.genreIDs ?? []).some((g) => genres.includes(g))));
  const favorites = matching.filter((w) => (w.rating === undefined || w.rating >= FAVORITE_RATING) && (w.lastSeen === undefined || now - w.lastSeen > YEAR_MS));
  let items = (favorites.length ? favorites : matching).map((w) => w.title);
  let more = matching.map((w) => w.title);
  if (admit) { items = await admit(items); more = await admit(more); }
  return present(base, items, more, random);
}

/** Under a Blast pick: why it's offered. */
export function blastNote(w: WatchedTitle | undefined): string | undefined {
  if (!w) return undefined;
  const year = w.lastSeen !== undefined ? new Date(w.lastSeen).getFullYear() : undefined;
  if (w.rating !== undefined) return year ? `You rated it ${w.rating} in ${year}` : `You rated it ${w.rating}`;
  return year ? `You watched it in ${year}` : "You've seen it";
}

/** Everything Surprise Me shouldn't offer: titles watched (here or on IMDb), watched marks (an episode's counts for its
 * show), and rated titles. */
export function surpriseSeen(watched: WatchedTitle[], marks: Readonly<Record<string, TitleMark>>, ratings: Readonly<Record<string, TitleRating>>): Set<string> {
  const seen = new Set(watched.map((w) => itemKey(w.title)));
  const add = (key: string) => { const t = parseTitleKey(key); if (t) seen.add(itemKey(t)); };
  for (const [key, mark] of Object.entries(marks)) if (mark.watched) add(key);
  for (const [key, rating] of Object.entries(ratings)) if (rating.value !== null) add(key);
  return seen;
}
```

`choose` and `sample` stay as they are. Move `RECENT_LIMIT`, `ALTERNATIVES` and `MAX_PAGE` above `roll` if they
aren't already. `remember` stays.

- [ ] **Step 4: Run** `npx vitest run src/lib/surprise.test.ts`. Expected: PASS (old and new). Then `npm test`.
- [ ] **Step 5: Checks** (the four commands; `git checkout tsconfig.tsbuildinfo`).
- [ ] **Step 6: Commit** `"Surprise logic: skip what's seen, refilter, Blast from the Past, notes"` (with the
  footer).

---

### Task 6: Seen it in the library and the profile file

**Files:**
- Create: `src/lib/profiles/fixtures/sara-seen-show.json`
- Modify: `src/lib/library.ts`, `src/lib/library.test.ts`, `src/lib/library.copies.test.ts`,
  `src/lib/profiles/profileFile.test.ts`, `src/lib/profiles/personState.test.ts`
- Port: `AppModel+Surprise.markSeen`, `LibraryIndex.markTitleSeen`.

**Interfaces:**
- Consumes: the private `noteMark` and `batch` in `LibraryIndex`.
- Produces:

```ts
// LibraryIndex
/** "Seen it": the movie (`m:<id>`) or the whole show (`t:<id>`) marked watched; other keys are ignored. */
markTitleSeen(key: string, at?: number): void;
// surprise.ts
export const seenItKey: (item: Pick<CatalogItem, "kind" | "tmdbID">) => string; // "t:<id>" for a show, "m:<id>" for a movie
```

- [ ] **Step 1: Write the failing tests.**

`src/lib/library.test.ts`. Use the file's own `t0` and storage setup if it has them: `grep -n "^const t0\|memoryLocalStorage" src/lib/library.test.ts`. Otherwise, add them as below:

```ts
describe("Seen it", () => {
  it("marks a movie or a whole show watched, kept and exported for the profile", () => {
    memoryLocalStorage();
    const lib = new LibraryIndex();
    lib.markTitleSeen("t:95396", t0);
    lib.markTitleSeen("m:949", t0 + 1);
    expect(lib.titleMarks()).toMatchObject({ "t:95396": { watched: true, at: t0 }, "m:949": { watched: true, at: t0 + 1 } });
    expect(lib.exportWatchState().seen["t:95396"]).toEqual({ watched: true, at: t0 });
    expect(JSON.parse(localStorage.getItem("pc.titleMarks.v1")!)["t:95396"]).toEqual({ watched: true, at: t0 });
  });

  it("ignores anything but a movie or a show", () => {
    memoryLocalStorage();
    const lib = new LibraryIndex();
    lib.markTitleSeen("e:1396:1:2", t0);
    lib.markTitleSeen("nonsense", t0);
    expect(Object.keys(lib.titleMarks())).toEqual([]);
  });
});
```

(Check that the marks key is `pc.titleMarks.v1`: `grep -n "titleMarks:" src/lib/storage.ts`.)

`src/lib/library.copies.test.ts` pins build 45's "Recently Added once per title":

```ts
describe("Recently Added", () => {
  it("shows each title once, whatever copies there are", async () => {
    const lib = await library();
    const keys = lib.recentlyAdded().map((e) => `${e.match?.kind}-${e.match?.tmdbID}`);
    expect(keys.filter((k) => k === "movie-693134")).toHaveLength(1);
    expect(keys.filter((k) => k === "tv-95396")).toHaveLength(1);
  });
});
```

`src/lib/surprise.test.ts`:

```ts
describe("seenItKey", () => {
  it("is the whole show for a series, the movie for a film", () => {
    expect(seenItKey({ kind: "tv", tmdbID: 1396 })).toBe("t:1396");
    expect(seenItKey({ kind: "movie", tmdbID: 949 })).toBe("m:949");
  });
});
```

`src/lib/profiles/personState.test.ts`, next to "merges the watch log and seen marks…":

```ts
it("carries a Seen it mark (t:) like any other", () => {
  const out = capture(state({ watch: { positions: {}, hiddenCards: {}, log: [], seen: { "t:12": { watched: true, at: t0 } } } }), sara(), t0 + 1000);
  expect(out.seen["t:12"]).toEqual({ watched: true, at: t0 });
  expect(out.seen["m:949"]).toEqual(sara().seen["m:949"]);
});
```

Make the fixture from `sara.json`, with a `t:` mark in its sorted place. Native writes keys sorted, and `t:12` sorts
after `m:949`:

```bash
node -e 'const fs=require("fs");const d="src/lib/profiles/fixtures/";const s=fs.readFileSync(d+"sara.json","utf8");const a="\"m:949\":{\"watchedAt\":\"2027-01-15T08:02:00.000Z\"}}";if(!s.includes(a))throw new Error("sara.json changed");fs.writeFileSync(d+"sara-seen-show.json",s.replace(a,"\"m:949\":{\"watchedAt\":\"2027-01-15T08:02:00.000Z\"},\"t:12\":{\"watchedAt\":\"2027-01-15T08:02:05.000Z\"}}"))'
grep -c '"t:12":{"watchedAt":"2027-01-15T08:02:05.000Z"}' src/lib/profiles/fixtures/sara-seen-show.json   # 1
```

In `src/lib/profiles/profileFile.test.ts`, add `"sara-seen-show.json"` to the `for (const name of [...])` list of
"reads and writes back byte for byte".

- [ ] **Step 2: Run** `npx vitest run src/lib/library.test.ts src/lib/library.copies.test.ts src/lib/surprise.test.ts
  src/lib/profiles`. Expected: FAIL, because `markTitleSeen` and `seenItKey` are missing. The fixture,
  `personState` and Recently Added tests are expected to PASS already: they pin what works. If the fixture test
  fails, stop: the profile code drops or reorders `t:` keys, and that is a part 2 bug to fix first.
- [ ] **Step 3: Implement.**

`src/lib/library.ts`, next to `hasWatchedMark`:

```ts
  /** "Seen it" (Surprise Me): the movie (`m:<id>`) or the whole show (`t:<id>`) marked watched at `at`. Saved and
   * synced with the profile like any mark. Other keys are ignored. */
  markTitleSeen(key: string, at = Date.now()): void {
    if (!/^(m|t):\d+$/.test(key)) return;
    this.batch(() => this.noteMark(key, { watched: true, at }));
  }
```

`src/lib/surprise.ts`:

```ts
/** The mark "Seen it" writes: the whole show for a series (native's `t:` key), the movie for a film. */
export const seenItKey = (item: Pick<CatalogItem, "kind" | "tmdbID">) => (item.kind === "tv" ? `t:${item.tmdbID}` : `m:${item.tmdbID}`);
```

- [ ] **Step 4: Run** the Step 2 command. Expected: PASS. Then `npm test`.
- [ ] **Step 5: Checks.** `library.ts` is first-load, and the size grows by a few bytes.
- [ ] **Step 6: Commit** `"Seen it: whole-show and movie marks, saved with the profile"` (with the footer).

---

### Task 7: The Surprise Me page — lazy, Seen it, the history wait, Shuffle in the corner

**Files:**
- Create: `src/lib/watchHistory/useWatched.test.ts`
- Modify: `src/pages/Surprise.tsx`, `src/App.tsx`, `src/components/Icons.tsx`, `src/styles/surprise.css`,
  `src/lib/watchHistory/useWatched.ts`
- Port: `App/iOS/Discovery/SurprisePage.swift` (Seen it, the history wait, refilter, the Shuffle corner).

**Interfaces:**
- Consumes:
  - `useWatched` (T4);
  - `roll`, `refilter`, `seenItKey`, `itemKey` (T5, T6);
  - `library.markTitleSeen` (T6);
  - `problemText` (T3).
- Produces:

```ts
// useWatched.ts
/** What counts as watched right now, read from the stores (not React state): for code that awaits a load. */
export function readWatched(): { watched: WatchedTitle[]; seen: Set<string> };
export const FIRST_ROLL_WAIT_MS = 3000;
export const BLAST_WAIT_MS = 120_000;
// Icons.tsx
export const EyeIcon: (p: Props) => JSX.Element;
// Surprise.tsx
export function Surprise(props: { mode?: SurpriseMode }): JSX.Element;
```

- [ ] **Step 1: Write the failing test** `src/lib/watchHistory/useWatched.test.ts`. A Seen it mark must count at once,
  read straight from the stores:

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryLocalStorage } from "../testStorage";

beforeEach(() => { vi.resetModules(); memoryLocalStorage(); vi.stubEnv("VITE_TMDB_TOKEN", "test-token"); });

describe("readWatched", () => {
  it("counts a Seen it mark at once", async () => {
    const { library } = await import("../library");
    const { readWatched } = await import("./useWatched");
    expect(readWatched().seen.has("tv-12")).toBe(false);
    library.markTitleSeen("t:12", 1_800_000_000_000);
    expect(readWatched().seen.has("tv-12")).toBe(true);
  });
});
```

This test imports `useWatched.ts`, which imports React and the store. Both load fine in Vitest's node environment,
because nothing renders.

- [ ] **Step 2: Run** `npx vitest run src/lib/watchHistory/useWatched.test.ts`. Expected: FAIL (`readWatched` isn't
  exported).
- [ ] **Step 3: Implement.**

`src/lib/watchHistory/useWatched.ts`, added:

```ts
export const FIRST_ROLL_WAIT_MS = 3000;
export const BLAST_WAIT_MS = 120_000;

/** What counts as watched right now, from the stores themselves: after awaiting a load, React state may lag. */
export function readWatched(): { watched: WatchedTitle[]; seen: Set<string> } {
  const watched = watchHistory.titles(playedTitles(library), seenTitlesNotInLibrary(library));
  return { watched, seen: surpriseSeen(watched, library.titleMarks(), allRatings()) };
}
```

`src/components/Icons.tsx`:

```tsx
export const EyeIcon = (p: Props) => <Icon {...p}><path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.8" /></Icon>;
```

`src/App.tsx`: make Surprise lazy, as Player and Settings already are:

```tsx
// remove: import { Surprise } from "./pages/Surprise";
const Surprise = lazy(() => import("./pages/Surprise").then((m) => ({ default: m.Surprise })));
// the route:
<Route path="/surprise" element={<Surprise key="surprise" mode="surprise" />} />
```

(The routes already sit inside the `Suspense` that the lazy pages use: `grep -n "Suspense" src/App.tsx`.)

`src/pages/Surprise.tsx`:

- **The signature:** `export function Surprise({ mode = "surprise" }: { mode?: SurpriseMode })`, with `const blast =
  mode === "blast";`. Task 8 uses `blast`. In this task, every branch on `blast` takes the Surprise side.
- **History:** `const history = useWatched();`.
- **`shuffle`:** replace it with:

```tsx
  const admit = useCallback(async (items: CatalogItem[]) => {
    if (!kidsNow.current.active) return items;
    await certifications.ensure(items.map(itemRef));
    return kidsNow.current.visibleItems(items);
  }, []);

  const shuffle = useCallback(async () => {
    // The newest roll wins when moods change faster than TMDB answers.
    const mine = ++ticket.current;
    setStatus("rolling");
    setShuffles((n) => n + 1);
    try {
      // Don't offer what was seen: a history read that's running gets up to 3 s (native).
      if (watchHistoryLoading()) await waitForHistory(FIRST_ROLL_WAIT_MS);
      if (mine !== ticket.current) return;
      const next = await roll(latest.current, (page) => queryClient.fetchQuery({
        queryKey: ["surprise", kind, mood.id, page], queryFn: () => discoverPage(kind, mood, page), staleTime: day,
      }), undefined, admit, readWatched().seen);
      if (mine !== ticket.current) return;
      setState(next);
      setStatus("ready");
    } catch {
      if (mine === ticket.current) setStatus("error");
    }
  }, [kind, mood, queryClient, admit]);
```

with these two helpers at the top of the file. They read the store directly, so the callback doesn't depend on React
state:

```tsx
import { watchHistory } from "../lib/watchHistory/store";
const watchHistoryLoading = () => watchHistory.loading;
const waitForHistory = (ms: number) => watchHistory.whenLoaded(ms);
```

- **Refilter**, after the `stale` effect:

```tsx
  // Seen it, the IMDb history arriving, a new rating: what's seen goes (native `refilter`). Never on Blast.
  useEffect(() => {
    if (status === "ready") setState((s) => refilter(s, history.seen));
  }, [history.seen, status]);
```

- **Seen it:**

```tsx
  const seenIt = (item: CatalogItem) => library.markTitleSeen(seenItKey(item), Date.now());
```

  Import `library` from `../lib/library`.
- **`Pick`:** gains `onSeen` and `blast`. Pass `onSeen={() => seenIt(pick)}`. It loses `shuffles`, `rolling` and
  `onShuffle`: the dice moves out. In its actions, after My List:

```tsx
          {!blast && (
            <button type="button" className="pill" onClick={onSeen}><EyeIcon />Seen it</button>
          )}
```

  Delete the dice `<button className="surprise-dice">` from `Pick`. The layout div `surprise-pick-layout` stays.
- **The alternatives** become wrapped cards with an eye button. A fixed Shuffle follows the section:

```tsx
        {alternatives.length > 0 && status !== "error" && (
          <section className="surprise-alts" aria-labelledby="alts-heading">
            <h2 id="alts-heading" className="surprise-alts-title">Not feeling it?</h2>
            <div className="surprise-alts-row">
              {alternatives.map((alt) => (
                <div key={itemKey(alt)} className="alt-card-wrap">
                  <button type="button" className="alt-card" onClick={() => setState((s) => choose(s, alt))}>
                    <img src={image(alt.backdropPath, "w500")} alt="" loading="lazy" />
                    <span className="alt-title">{alt.title}</span>
                  </button>
                  {!blast && (
                    <button type="button" className="alt-seen" aria-label={`Seen it: ${alt.title}`} onClick={() => seenIt(alt)}>
                      <EyeIcon size={15} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}
        {status !== "error" && (
          <button type="button" className="surprise-dice surprise-dice-corner" aria-label="Shuffle" aria-busy={rolling} aria-keyshortcuts="Space" onClick={() => void shuffle()}>
            <span className="surprise-dice-face" style={{ transform: `rotate(${shuffles * 360}deg)` }}><DiceIcon size={26} /></span>
            <span className="surprise-dice-label" aria-hidden="true">Shuffle</span>
          </button>
        )}
```

- **The history note**, under the mood chips (inside `.surprise-controls`):

```tsx
          {!blast && history.problem && <p className="surprise-history-note">{problemText[history.problem]}</p>}
```

`src/styles/surprise.css`, with the existing variables and colors:

```css
.alt-card-wrap { position: relative; flex: none; scroll-snap-align: start; }
.alt-seen { position: absolute; top: 6px; right: 6px; z-index: 2; width: 30px; height: 30px; border-radius: 999px; border: none; display: flex; align-items: center; justify-content: center; background: rgba(0, 0, 0, 0.6); color: #fff; cursor: pointer; }
.alt-seen:hover, .alt-seen:focus-visible { background: rgba(0, 0, 0, 0.85); }
/* Shuffle stays in one place: bottom right, under "Not feeling it?" (native's corner). */
.surprise-stage { position: relative; }
.surprise-dice-corner { position: absolute; right: var(--gutter); bottom: 22px; z-index: 3; }
.surprise-alts { padding-right: calc(var(--gutter) + 80px); }
.surprise-history-note { margin: 8px 0 0; max-width: 640px; font-size: 13px; color: rgba(255, 255, 255, 0.7); }
@media (max-width: 600px) {
  .surprise-alts { padding-right: 0; }
  .surprise-dice-corner { position: static; align-self: flex-end; margin: 10px var(--gutter) 0 0; }
}
```

Then move `scroll-snap-align: start` from `.alt-card` to `.alt-card-wrap`. Check `.surprise-stage` is a flex column
(`grep -n "\.surprise-stage {" src/styles/surprise.css`). If it isn't, use `margin-left: auto` instead of
`align-self` in the media query.

- [ ] **Step 4: Run** `npx vitest run src/lib/watchHistory`. Expected: PASS. Then `npm test`.
- [ ] **Step 5: Checks.**
  - After `npm run build`, the output lists a `Surprise-*.js` chunk, and the `index-*.js` size is smaller than
    before this task (the Surprise page left it). Write both numbers down.
  - Then a quick look in fake mode (`VITE_FAKE_PUTIO=1 npm run dev`, <http://localhost:5174/surprise>):
    - Seen it on the pick swaps to the next title.
    - The eye on an alternative removes it.
    - Shuffle sits at the bottom right and still spins.
- [ ] **Step 6: Commit** `"Surprise Me skips what's seen: Seen it, the history wait, Shuffle in the corner"` (with
  the footer).

---

### Task 8: Blast from the Past and Home's two cards

**Files:**
- Modify: `src/lib/surprise.ts`, `src/lib/surprise.test.ts`, `src/pages/Surprise.tsx`, `src/pages/Home.tsx`,
  `src/App.tsx`, `src/components/Icons.tsx`, `src/styles.css`, `src/styles/surprise.css`
- Port: `SurprisePage.swift` (Blast mode, copy, the 120 s wait), `HomeView.swift` (`SurpriseCard`).

**Interfaces:**
- Consumes: `rollBlast`, `blastNote` (T5); `readWatched`, `BLAST_WAIT_MS` (T7).
- Produces:

```ts
// surprise.ts
export const BLAST_EXPLAINED: string;
export function surpriseText(mode: SurpriseMode, state: Pick<SurpriseState, "knowsNothing">): {
  eyebrow: string; label: string; watch: string; emptyTitle: string; emptyDetail: string;
};
// Icons.tsx
export const HistoryIcon: (p: Props) => JSX.Element;   // a clock with a turning arrow
```

- [ ] **Step 1: Write the failing test** in `src/lib/surprise.test.ts`:

```ts
describe("surpriseText", () => {
  it("speaks for Surprise Me", () => {
    expect(surpriseText("surprise", { knowsNothing: false })).toEqual({
      eyebrow: "SURPRISE ME", label: "TONIGHT'S PICK · ", watch: "Watch This",
      emptyTitle: "Nothing matched that mood", emptyDetail: "Try another mood or switch between movies and series.",
    });
  });

  it("speaks for Blast from the Past", () => {
    expect(surpriseText("blast", { knowsNothing: false })).toMatchObject({
      eyebrow: "BLAST FROM THE PAST", label: "FROM YOUR PAST · ", watch: "Watch Again",
      emptyTitle: "Nothing you've watched fits that mood", emptyDetail: "Try another mood or switch between movies and series.",
    });
    expect(surpriseText("blast", { knowsNothing: true })).toMatchObject({
      emptyTitle: "Nothing watched yet",
      emptyDetail: "Blast from the past picks from what you've watched: your IMDb ratings and check-ins (connect your IMDb profile in Settings, with ratings public) and what you've played here.",
    });
  });
});
```

- [ ] **Step 2: Run** `npx vitest run src/lib/surprise.test.ts`. Expected: FAIL (`surpriseText` is missing).
- [ ] **Step 3: Implement.**

`src/lib/surprise.ts`:

```ts
export const BLAST_EXPLAINED = "Blast from the past picks from what you've watched: your IMDb ratings and check-ins (connect your IMDb profile in Settings, with ratings public) and what you've played here.";

/** The page's words for each mode (native SurprisePage). */
export function surpriseText(mode: SurpriseMode, state: Pick<SurpriseState, "knowsNothing">) {
  const blast = mode === "blast";
  return {
    eyebrow: blast ? "BLAST FROM THE PAST" : "SURPRISE ME",
    label: blast ? "FROM YOUR PAST · " : "TONIGHT'S PICK · ",
    watch: blast ? "Watch Again" : "Watch This",
    emptyTitle: !blast ? "Nothing matched that mood" : state.knowsNothing ? "Nothing watched yet" : "Nothing you've watched fits that mood",
    emptyDetail: blast && state.knowsNothing ? BLAST_EXPLAINED : "Try another mood or switch between movies and series.",
  };
}
```

`src/components/Icons.tsx`:

```tsx
export const HistoryIcon = (p: Props) => <Icon {...p}><path d="M3.5 12a8.5 8.5 0 1 0 2.5-6" /><path d="M3 4.5V9h4.5" /><path d="M12 7.5v4.8l3 1.8" /></Icon>;
```

`src/pages/Surprise.tsx`:

- **Words:** `const text = surpriseText(mode, state);` replaces the literal eyebrow, label, watch, empty title and
  detail.
  - The eyebrow `<div className="eyebrow surprise-label">{text.eyebrow}</div>`.
  - The section's `aria-label`: `blast ? "Blast from the past" : "Surprise me"`.
  - The live region: `${blast ? "From your past" : "Tonight's pick"}: ${pick.title}`.
- **`shuffle`'s body branches on `blast`:**

```tsx
      let next: SurpriseState;
      if (blast) {
        next = await rollBlast(latest.current, readWatched().watched, mood, kind, Date.now(), undefined, admit);
        // Nothing known yet while the history is being read: wait for it (≤ 2 min), then roll again (native).
        if (next.knowsNothing && watchHistoryLoading()) {
          await waitForHistory(BLAST_WAIT_MS);
          if (mine !== ticket.current) return;
          next = await rollBlast(latest.current, readWatched().watched, mood, kind, Date.now(), undefined, admit);
        }
      } else {
        if (watchHistoryLoading()) await waitForHistory(FIRST_ROLL_WAIT_MS);
        if (mine !== ticket.current) return;
        next = await roll(/* as in Task 7 */);
      }
```

  Add `blast` to the `useCallback` dependencies.
- **The refilter effect:** `if (!blast && status === "ready")`. `refilter` also ignores Blast states, so the check is
  a belt-and-braces guard.
- **`Pick` gets `text` and `note`:**
  - `note={blast ? blastNote(history.watched.find((w) => itemKey(w.title) === itemKey(pick))) : undefined}`.
  - The eyebrow becomes `{text.label}{moodLabel}`.
  - The note shows under the meta row: `{note && <div className="surprise-note"><HistoryIcon size={15} />{note}</div>}`.
  - The Watch link's text is `{text.watch}`.
- **The empty message:** `{text.emptyTitle}` and `{text.emptyDetail}`.

`src/App.tsx`: `<Route path="/blast" element={<Surprise key="blast" mode="blast" />} />` next to `/surprise`.

`src/pages/Home.tsx`: replace the `<div className="surprise">…</div>` block:

```tsx
        <section className="pick-cards" aria-labelledby="cant-decide">
          <h2 id="cant-decide" className="pick-cards-title">Can't decide?</h2>
          <div className="pick-cards-row">
            <Link to="/surprise" className="pick-card">
              <DiceIcon size={30} />
              <span className="pick-card-text"><span className="strong">Surprise Me</span><span className="muted small">Pick a mood. Get a great movie or series.</span></span>
            </Link>
            <Link to="/blast" className="pick-card">
              <HistoryIcon size={30} />
              <span className="pick-card-text"><span className="strong">Blast from the Past</span><span className="muted small">Pick a mood. Watch a favorite again.</span></span>
            </Link>
          </div>
        </section>
```

Remove `useNavigate` from `Home.tsx` if nothing else uses it: `grep -n "navigate" src/pages/Home.tsx`.

`src/styles.css`: replace the `.surprise` / `.surprise-text` rules (line ~139). Home is first-load, so its CSS stays
in the first-load sheet:

```css
.pick-cards { display: flex; flex-direction: column; gap: 10px; max-width: 760px; }
.pick-cards-title { font-size: 20px; font-weight: 600; }
/* Side by side when they fit, stacked on a phone (native SurpriseCard). */
.pick-cards-row { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 12px; }
.pick-card { display: flex; align-items: center; gap: 14px; padding: 16px 18px; border-radius: 18px; background: var(--surface); border: 1px solid var(--border); color: inherit; text-decoration: none; }
.pick-card:hover, .pick-card:focus-visible { border-color: rgba(255, 255, 255, 0.3); }
.pick-card-text { display: flex; flex-direction: column; gap: 2px; }
```

Check that no other page uses `.surprise` or `.surprise-text`: `grep -rn '"surprise"\|surprise-text' src --include=*.tsx`.

`src/styles/surprise.css`:

```css
.surprise-note { display: flex; align-items: center; gap: 6px; font-size: 14px; color: rgba(255, 255, 255, 0.85); }
```

- [ ] **Step 4: Run** `npx vitest run src/lib/surprise.test.ts`. Expected: PASS. Then `npm test`.
- [ ] **Step 5: Checks.** Read the chunk size. Home grows by a few hundred bytes. Then look in fake mode at `/` as
  Alex: two cards side by side on a wide window, and stacked at 390 px wide.
  - As Alex (no IMDb, nothing finished), Blast says "Nothing watched yet" and gives the explanation.
  - As Sam (the fake IMDb history from Task 14, or nothing before that task), Blast picks a rated favorite with a
    "You rated it N in YYYY" note.
- [ ] **Step 6: Commit** `"Blast from the Past, and Home's two Can't decide? cards"` (with the footer).

---

### Task 9: New to Stream / New Episodes This Week, and Browse loaded lazily

**Files:**
- Create: `src/api/lists/tmdbLists.test.ts`, `src/pages/Browse.tsx`
- Modify: `src/api/lists/tmdbLists.ts`, `src/pages/Home.tsx`, `src/App.tsx`
- Port: `AMDBKit/NewReleases.swift`; `BrowseView.swift` (the order).

**Interfaces:**
- Consumes:
  - `utcDay`, `notSeries`, `TmdbListSpec`, `tmdbListPage`;
  - `browserRegion` (`src/lib/kids/ageRating.ts`).
- Produces:

```ts
// tmdbLists.ts
export interface TmdbListSpec { /* … */ fallback?: Record<string, string> }   // asked when a page comes back empty
tmdbListID.newReleases: (kind: MediaKind) => string;                          // "movie-new" / "tv-new"
export function newReleasesQuery(kind: MediaKind, today: Date, region: string): Record<string, string>;
export function tmdbListSpec(id: string, today?: Date, region?: string): TmdbListSpec | undefined; // region defaults to browserRegion() ?? "US"
// Home.tsx (exports for Browse.tsx)
export function RowSlot(...); export const entryRef: (e: LibraryEntry) => TitleRef | undefined; export function RankedCard(...);
// Browse.tsx
export function Browse(props: { kind: MediaKind }): JSX.Element;
```

- [ ] **Step 1: Write the failing test** `src/api/lists/tmdbLists.test.ts`:

```ts
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const today = new Date(Date.UTC(2026, 11, 9, 12));

beforeEach(() => { vi.resetModules(); vi.stubEnv("VITE_TMDB_TOKEN", "test-token"); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("new releases", () => {
  it("TV: episodes aired this past week, popular first, without talk and news", async () => {
    const { tmdbListSpec, tmdbListID } = await import("./tmdbLists");
    const spec = tmdbListSpec(tmdbListID.newReleases("tv"), today, "GB")!;
    expect(spec).toMatchObject({ title: "New Episodes This Week", kind: "tv", path: "discover/tv", dated: true });
    expect(spec.query).toEqual({
      include_adult: "false", "air_date.gte": "2026-12-02", "air_date.lte": "2026-12-09", sort_by: "popularity.desc",
      without_genres: "10767|10763|10764|10766", "vote_count.gte": "10",
    });
    expect(spec.fallback).toBeUndefined();
  });

  it("movies: streaming or bought in the region in the last 45 days, newest first, with a US fallback", async () => {
    const { tmdbListSpec, tmdbListID } = await import("./tmdbLists");
    const spec = tmdbListSpec(tmdbListID.newReleases("movie"), today, "GB")!;
    expect(spec).toMatchObject({ title: "New to Stream", kind: "movie", path: "discover/movie" });
    expect(spec.query).toEqual({
      include_adult: "false", with_release_type: "4|5", region: "GB", "release_date.gte": "2026-10-25", "release_date.lte": "2026-12-09",
      sort_by: "release_date.desc", "vote_count.gte": "10",
    });
    expect(spec.fallback?.region).toBe("US");
    expect(tmdbListSpec(tmdbListID.newReleases("movie"), today, "US")!.fallback).toBeUndefined();
  });

  it("asks again with the fallback when the region's page is empty", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: URL | string) => {
      urls.push(String(url));
      const results = String(url).includes("region=GB") ? [] : [{ id: 1, title: "A", release_date: "2026-12-01" }];
      return new Response(JSON.stringify({ page: 1, total_pages: 1, results }), { status: 200, headers: { "Content-Type": "application/json" } });
    }));
    const { tmdbListPage, tmdbListSpec, tmdbListID } = await import("./tmdbLists");
    const page = await tmdbListPage(tmdbListSpec(tmdbListID.newReleases("movie"), today, "GB")!, 1);
    expect(page.items.map((i) => i.tmdbID)).toEqual([1]);
    expect(urls).toHaveLength(2);
    expect(urls[1]).toContain("region=US");
  });
});
```

- [ ] **Step 2: Run** `npx vitest run src/api/lists/tmdbLists.test.ts`. Expected: FAIL (`newReleases` is undefined).
- [ ] **Step 3: Implement.**

`src/api/lists/tmdbLists.ts`:

```ts
import { browserRegion } from "../../lib/kids/ageRating";

export interface TmdbListSpec {
  // … existing fields …
  /** Asked instead when a page comes back empty (New to Stream outside the US: the US catalog). */
  fallback?: Record<string, string>;
}

// in tmdbListID:
  newReleases: (kind: MediaKind) => `${kind}-new`,

/** "New Episodes This Week" (aired in the last 7 days) and "New to Stream" (out to stream or buy in the region in the
 * last 45 days), as native's NewReleases. */
export function newReleasesQuery(kind: MediaKind, today: Date, region: string): Record<string, string> {
  if (kind === "tv") {
    return {
      include_adult: "false", "air_date.gte": utcDay(today, -7), "air_date.lte": utcDay(today), sort_by: "popularity.desc",
      without_genres: notSeries, "vote_count.gte": "10",
    };
  }
  return {
    include_adult: "false", with_release_type: "4|5", region, "release_date.gte": utcDay(today, -45), "release_date.lte": utcDay(today),
    sort_by: "release_date.desc", "vote_count.gte": "10",
  };
}
```

In `tmdbListSpec`, change the signature to `(id: string, today = new Date(), region = browserRegion() ?? "US")` and
add this before the genre match:

```ts
  if (rest === "new") {
    return {
      id, kind, title: kind === "tv" ? "New Episodes This Week" : "New to Stream", path: `discover/${kind}`,
      query: newReleasesQuery(kind, today, region), dated: true,
      ...(kind === "movie" && region !== "US" ? { fallback: newReleasesQuery("movie", today, "US") } : {}),
    };
  }
```

In `tmdbListPage`:

```ts
export async function tmdbListPage(spec: TmdbListSpec, page = 1): Promise<TmdbPage> {
  type Raw = { page?: number; total_pages?: number; results: RawItem[] };
  let raw = await tmdbGet<Raw>(spec.path, { ...spec.query, page: String(page) });
  if (!raw.results.length && spec.fallback) raw = await tmdbGet<Raw>(spec.path, { ...spec.fallback, page: String(page) });
  // … the rest unchanged …
}
```

(Check `browserRegion()`'s return type: `grep -n "function regionOf" -A 6 src/lib/kids/ageRating.ts`. The plan
assumes `string | undefined`. Check also that `tmdbLists.ts` importing `ageRating.ts` creates no cycle: `ageRating.ts`
must not import `tmdbLists.ts`.)

`src/pages/Home.tsx`:

- Export `RowSlot`, `entryRef` and `RankedCard`. They are used by `Browse.tsx` and, in Task 11, by `MDBRows.tsx`.
- Give `RankedCard` an optional rank change: `change?: { text: string; label: string; tone: "up" | "down" }`.

```tsx
export function RankedCard({ rank, title, item, inPutio, change }: { rank: number; title: string; item?: CatalogItem; inPutio: boolean; change?: { text: string; label: string; tone: "up" | "down" } }) {
  const label = `Number ${rank}, ${title}${change ? `, ${change.label}` : ""}`;
  const body = (
    <>
      <span className="ranked-number" aria-hidden="true">{rank}</span>
      <Poster path={item?.posterPath} title={title}>
        {inPutio && <span className="badge-in-putio" role="img" aria-label="In put.io"><CheckIcon size={13} /></span>}
        {change && <span className={`rank-change rank-change-${change.tone}`} aria-hidden="true">{change.text}</span>}
      </Poster>
    </>
  );
  return item
    ? <Link to={titlePath(item)} className="ranked-card" aria-label={label}>{body}</Link>
    : <div className="ranked-card" role="img" aria-label={label}>{body}</div>;
}
```

- Cut `Browse` out of `Home.tsx` and paste it into `src/pages/Browse.tsx`. Import what it uses from `./Home`,
  `../api/lists/queries`, `../api/lists/tmdbLists`, `../components/*`, `../state/*` and `../styles/lists.css`.
- In `Browse.tsx`, add the new row after "Recently Added to put.io":

```tsx
        <TmdbShelf id={tmdbListID.newReleases(kind)} title={kind === "tv" ? "New Episodes This Week" : "New to Stream"} />
        <LatestShelf kind={kind} />
        {/* Task 11: Top 10 on Streaming Today, Trending */}
        <ChartShelf kind={kind} />
        {/* Task 11: Most Anticipated */}
        <TmdbShelf id={tmdbListID.popular(kind)} title="Popular" />
        {/* … curated, Top Rated, genres as before … */}
        {/* Task 11: Lists */}
```

  Leave the comments out of the code. They only show where Task 11's rows go.
- Update `Browse`'s comment: "Movies and TV in native's order: what's new (put.io, New to Stream, MyMoviz), the
  charts, then TMDB's lists and genres."

`src/App.tsx`:

```tsx
// import { Home } from "./pages/Home";   (Browse no longer from here)
const Browse = lazy(() => import("./pages/Browse").then((m) => ({ default: m.Browse })));
```

The `/movies` and `/tv` routes are unchanged (`<Browse key="movie" kind="movie" />`).

- [ ] **Step 4: Run** `npx vitest run src/api/lists`. Expected: PASS. Then `npm test`.
- [ ] **Step 5: Checks.** `npm run build` lists a `Browse-*.js` chunk. Write down the `index-*.js` size. It should
  be smaller than after Task 8, unless the shared shelves keep Browse's code in first-load: they live in `Home.tsx`,
  which stays eager.
- [ ] **Step 6: Commit** `"New to Stream and New Episodes This Week; Browse loads lazily"` (with the footer).

---

### Task 10: The MDBList client, its rules, and the key in Settings

**Files:**
- Create: `src/api/mdblist.ts`, `src/api/mdblist.test.ts`, `src/lib/mdbLists.ts`, `src/lib/mdbLists.test.ts`
- Modify: `src/lib/settings.ts`, `src/components/settings/Controls.tsx`, `src/components/settings/Pages.tsx`,
  `src/pages/Settings.tsx`
- Port: `AMDBCore/Charts/MDBListClient.swift`, `AMDBKit/MDBLists.swift`; tests `MDBListClientTests.swift`,
  `MDBListsTests.swift`.

**Interfaces:**
- Consumes: `CatalogItem`, `MediaKind`.
- Produces:

```ts
// src/api/mdblist.ts
export type MDBChart = "justwatch-streaming-charts" | "trending" | "most-watched-week" | "anticipated" | "popular" | "moviemeter" | "most-watched" | "streaming-charts";
export const CHARTS: readonly MDBChart[];               // native's order
export const chartTitle: Record<MDBChart, string>;
export const chartSize: (chart: MDBChart) => number;   // 10 for the top 10, else 100
export const chartCredit: (chart: MDBChart) => string;
export interface MDBItem { item: CatalogItem; rank?: number; change?: number }
export interface MDBList { id: number; name: string; owner: string; kind?: MediaKind; count: number; likes?: number; summary?: string }
export interface MDBListPage { items: MDBItem[]; rows: number; hasMore: boolean }
export type MDBGet = (url: string) => Promise<Response>;
export class MDBListKeyError extends Error {}
export class MDBListBusyError extends Error {}
export function mdbURL(path: string, query: Record<string, string>, key: string): string;
export const posterPathOf: (url?: string | null) => string | undefined;
export async function mdbChart(key: string, chart: MDBChart, kind: MediaKind, get?: MDBGet): Promise<MDBItem[]>;
export async function mdbPopularLists(key: string, get?: MDBGet): Promise<MDBList[]>;
export async function mdbCuratedLists(key: string, get?: MDBGet): Promise<MDBList[]>;
export async function mdbListItems(key: string, id: number, offset: number, limit?: number, get?: MDBGet): Promise<MDBListPage>;
export async function checkMDBListKey(key: string, get?: MDBGet): Promise<boolean>;  // false: refused; throws: unreachable

// src/lib/mdbLists.ts
export const ROW_CHARTS: readonly MDBChart[];   // top 10, trending, anticipated
export const PAGE_CHARTS: readonly MDBChart[];  // most watched week, popular, moviemeter, most watched, streaming charts
export const isAboutRips: (text?: string) => boolean;
export function listsFor(kind: MediaKind, lists: MDBList[]): MDBList[];

// settings.ts
mdblistKey: string | null;
// Controls.tsx
export function AsyncSaveField(props: { label: string; placeholder?: string; type?: "text" | "password" | "url"; onSave: (value: string) => Promise<boolean>; autoComplete?: string }): JSX.Element;
```

- [ ] **Step 1: Write the failing tests.**

`src/api/mdblist.test.ts`. The answers are native's recorded ones:

```ts
import { describe, expect, it } from "vitest";
import { checkMDBListKey, mdbChart, mdbCuratedLists, mdbListItems, mdbPopularLists, mdbURL, MDBListKeyError, posterPathOf, type MDBGet } from "./mdblist";

const chart = {
  movies: [
    { id: 950028, mediatype: "movie", ids: { tmdb: 950028 }, title: "The Invite", release_year: 2026, adult: 0, poster: "https://image.tmdb.org/t/p/w200/b7Dr8Chzse8VagexAporUu2RtLx.jpg", rank: 1, rank_change: 5 },
    { id: 2, mediatype: "movie", ids: { tmdb: null }, title: "No TMDB id", release_year: 2026, adult: 0, rank: 2 },
    { id: 3, mediatype: "movie", ids: { tmdb: 333 }, title: "Adult", release_year: 2026, adult: 1, rank: 3 },
    { id: 4, mediatype: "movie", ids: { tmdb: 444 }, title: "Disclosure Day", release_year: 2026, adult: 0, poster: null, rank: 4, rank_change: -2 },
  ],
  shows: [{ id: 5, mediatype: "show", ids: { tmdb: 555 }, title: "Crystal Lake", release_year: 2026, adult: 0, rank: 1, rank_change: 0 }],
};

/** A fake MDBList answering `body` (with `status`), recording the addresses asked. */
function fake(body: unknown, status = 200) {
  const urls: string[] = [];
  const get: MDBGet = async (url) => { urls.push(url); return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }); };
  return { get, urls };
}

describe("MDBList charts", () => {
  it("keeps the kind asked for, with rank and movement", async () => {
    const { get, urls } = fake(chart);
    const movies = await mdbChart("test-key", "justwatch-streaming-charts", "movie", get);
    expect(movies.map((m) => m.item.title)).toEqual(["The Invite", "Disclosure Day"]);
    expect(movies[0]).toEqual({ item: { tmdbID: 950028, kind: "movie", title: "The Invite", year: 2026, posterPath: "/b7Dr8Chzse8VagexAporUu2RtLx.jpg" }, rank: 1, change: 5 });
    expect(movies[1].change).toBe(-2);
    expect(movies[1].item.posterPath).toBeUndefined();
    const shows = await mdbChart("test-key", "justwatch-streaming-charts", "tv", get);
    expect(shows.map((s) => s.item)).toEqual([{ tmdbID: 555, kind: "tv", title: "Crystal Lake", year: 2026 }]);
    expect(urls[0]).toBe("https://api.mdblist.com/lists/official/justwatch-streaming-charts/items?append_to_response=poster&limit=20&apikey=test-key");
  });

  it("charts counting from zero start at one", async () => {
    const { get } = fake({ movies: [
      { mediatype: "movie", ids: { tmdb: 1 }, title: "Spider-Man: Brand New Day", adult: 0, rank: 0 },
      { mediatype: "movie", ids: { tmdb: 2 }, title: "Tenzing", adult: 0, rank: 1 },
    ], shows: [] });
    expect((await mdbChart("test-key", "most-watched-week", "movie", get)).map((m) => m.rank)).toEqual([1, 2]);
  });

  it("asks for twice a full chart", async () => {
    const { get, urls } = fake({ movies: [], shows: [] });
    await mdbChart("test-key", "trending", "movie", get);
    expect(urls[0]).toContain("limit=200");
  });
});

describe("MDBList lists", () => {
  const lists = [
    { id: 2194, user_id: 1230, user_name: "garycrawfordgc", name: "Latest TV Shows", slug: "latest-tv-shows", description: "", mediatype: "show", items: 300, likes: 2878, private: false },
    { id: 223710, user_name: "giladg2", name: "Latest Releases", mediatype: "", items: 60, likes: 102, description: null, private: false },
    { id: 9, user_name: "x", name: "Hidden", mediatype: "movie", items: 3, private: true },
  ];

  it("keeps public ones with their kind", async () => {
    const { get, urls } = fake(lists);
    expect(await mdbCuratedLists("test-key", get)).toEqual([
      { id: 2194, name: "Latest TV Shows", owner: "garycrawfordgc", kind: "tv", count: 300, likes: 2878 },
      { id: 223710, name: "Latest Releases", owner: "giladg2", count: 60, likes: 102 },
    ]);
    await mdbPopularLists("test-key", get);
    expect(urls.map((u) => new URL(u).pathname)).toEqual(["/lists/curated", "/lists/top"]);
  });

  it("a list's items come in pages, in the list's order", async () => {
    const { get, urls } = fake([
      { rank: 60, mediatype: "movie", ids: { tmdb: 1 }, title: "Verity", release_year: 2026, adult: 0 },
      { rank: 59, mediatype: "show", ids: { tmdb: 2 }, title: "Forgotten Island", release_year: 2026, adult: 0 },
    ]);
    const full = await mdbListItems("test-key", 223710, 0, 2, get);
    expect(full.items.map((i) => [i.item.title, i.item.kind])).toEqual([["Verity", "movie"], ["Forgotten Island", "tv"]]);
    expect(full).toMatchObject({ rows: 2, hasMore: true });
    expect((await mdbListItems("test-key", 223710, 2, 60, get)).hasMore).toBe(false);
    const last = new URL(urls[1]);
    expect(last.pathname).toBe("/lists/223710/items");
    expect(last.searchParams.get("offset")).toBe("2");
    expect(last.searchParams.get("unified")).toBe("true");
    expect(urls[1].endsWith("&apikey=test-key")).toBe(true);
  });
});

describe("MDBList basics", () => {
  it("sorts the query and puts the key last", () => {
    expect(mdbURL("lists/top", {}, "k")).toBe("https://api.mdblist.com/lists/top?apikey=k");
    expect(mdbURL("x", { b: "2", a: "1" }, "k")).toBe("https://api.mdblist.com/x?a=1&b=2&apikey=k");
  });

  it("reads a poster path from a TMDB address", () => {
    expect(posterPathOf("https://image.tmdb.org/t/p/w200/abc.jpg")).toBe("/abc.jpg");
    expect(posterPathOf("https://image.tmdb.org/t/p/original/x/y.jpg")).toBe("/x/y.jpg");
    expect(posterPathOf("")).toBeUndefined();
    expect(posterPathOf(null)).toBeUndefined();
  });

  it("says a refused key is refused", async () => {
    await expect(mdbPopularLists("bad", fake({ error: "Invalid API key" }, 401).get)).rejects.toBeInstanceOf(MDBListKeyError);
    expect(await checkMDBListKey("bad", fake({ error: "Invalid API key" }, 401).get)).toBe(false);
    expect(await checkMDBListKey("good", fake([]).get)).toBe(true);
    await expect(checkMDBListKey("good", fake({}, 500).get)).rejects.toThrow("MDBList 500");
  });
});
```

`src/lib/mdbLists.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import type { MDBList } from "../api/mdblist";
import { isAboutRips, listsFor, PAGE_CHARTS, ROW_CHARTS } from "./mdbLists";

describe("MDBList rules", () => {
  it("rows and pages show native's charts", () => {
    expect(ROW_CHARTS).toEqual(["justwatch-streaming-charts", "trending", "anticipated"]);
    expect(PAGE_CHARTS).toEqual(["most-watched-week", "popular", "moviemeter", "most-watched", "streaming-charts"]);
  });

  it.each(["Latest 4K REMUX Releases", "Dolby Vision P7-FEL", "Latest Blu-ray Releases", "Best WEB-DL"])("%s is about rips", (name) => {
    expect(isAboutRips(name)).toBe(true);
  });

  it.each(["Netflix Shows", "Ripley", "Felicity", "Christmas Movies", "Latest 4K Movies"])("%s isn't", (name) => {
    expect(isAboutRips(name)).toBe(false);
  });

  it("keeps lists of the kind or of none, with titles, and never rips (name or summary)", () => {
    const list = (id: number, extra: Partial<MDBList>): MDBList => ({ id, name: `L${id}`, owner: "o", count: 5, ...extra });
    const lists = [
      list(1, { kind: "movie" }), list(2, { kind: "tv" }), list(3, {}), list(4, { kind: "movie", count: 0 }),
      list(5, { name: "Latest 4K REMUX Releases" }), list(6, { summary: "The best Blu-ray releases" }),
    ];
    expect(listsFor("movie", lists).map((l) => l.id)).toEqual([1, 3]);
    expect(listsFor("tv", lists).map((l) => l.id)).toEqual([2, 3]);
  });
});
```

- [ ] **Step 2: Run** `npx vitest run src/api/mdblist.test.ts src/lib/mdbLists.test.ts`. Expected: FAIL (the modules
  are missing).
- [ ] **Step 3: Implement.**

`src/api/mdblist.ts`:

```ts
/** MDBList's charts and lists (https://api.mdblist.com), with the person's own API key (Settings → Connected
 * Services). Read-only. MDBList allows any site to read it (CORS *), so the browser asks it directly: a plain GET with
 * the key in the address, as native sends it, so no preflight. Port of native's MDBListClient. Titles without a TMDB
 * id, of an unknown kind, or adult are dropped. */
import type { CatalogItem, MediaKind } from "./tmdb";

const BASE = "https://api.mdblist.com";

export type MDBChart = "justwatch-streaming-charts" | "trending" | "most-watched-week" | "anticipated" | "popular" | "moviemeter" | "most-watched" | "streaming-charts";

export const CHARTS: readonly MDBChart[] = ["justwatch-streaming-charts", "trending", "most-watched-week", "anticipated", "popular", "moviemeter", "most-watched", "streaming-charts"];

export const chartTitle: Record<MDBChart, string> = {
  "justwatch-streaming-charts": "Top 10 on Streaming Today",
  trending: "Trending",
  "most-watched-week": "Most Watched This Week",
  anticipated: "Most Anticipated",
  popular: "Popular",
  moviemeter: "IMDb MovieMeter",
  "most-watched": "Most Watched This Year",
  "streaming-charts": "Streaming Charts",
};

export const chartSize = (chart: MDBChart) => (chart === "justwatch-streaming-charts" ? 10 : 100);
export const chartCredit = (chart: MDBChart) => (chart === "justwatch-streaming-charts" ? "Daily US chart from JustWatch, via MDBList" : "From MDBList");

export interface MDBItem { item: CatalogItem; rank?: number; change?: number }
export interface MDBList { id: number; name: string; owner: string; kind?: MediaKind; count: number; likes?: number; summary?: string }
export interface MDBListPage { items: MDBItem[]; rows: number; hasMore: boolean }

export type MDBGet = (url: string) => Promise<Response>;
const defaultGet: MDBGet = (url) => fetch(url);

export class MDBListKeyError extends Error { constructor() { super("MDBList didn't accept the key."); } }
export class MDBListBusyError extends Error { constructor() { super("MDBList is busy."); } }

export function mdbURL(path: string, query: Record<string, string>, key: string): string {
  const params = Object.keys(query).sort().map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(query[k])}`);
  params.push(`apikey=${encodeURIComponent(key)}`);
  return `${BASE}/${path}?${params.join("&")}`;
}

async function getJSON<T>(get: MDBGet, url: string): Promise<T> {
  const response = await get(url);
  if (response.status === 401 || response.status === 403) throw new MDBListKeyError();
  if (response.status === 429) throw new MDBListBusyError();
  if (!response.ok) throw new Error(`MDBList ${response.status}`);
  return response.json() as Promise<T>;
}

/** "https://image.tmdb.org/t/p/w200/abc.jpg" → "/abc.jpg": posters are drawn at the size each screen needs. */
export const posterPathOf = (url?: string | null) => (url ? /\/t\/p\/[^/]+(\/.+)$/.exec(url)?.[1] : undefined);

interface RawItem { mediatype?: string; title?: string; release_year?: number | null; poster?: string | null; rank?: number | null; rank_change?: number | null; adult?: number; ids?: { tmdb?: number | null } }
interface RawList { id?: number; name?: string; user_name?: string; mediatype?: string; items?: number; likes?: number; description?: string | null; private?: boolean }

const kindOf = (mediatype?: string): MediaKind | undefined => (mediatype === "movie" ? "movie" : mediatype === "show" ? "tv" : undefined);

function parsed(raw: RawItem): MDBItem | undefined {
  const tmdb = raw.ids?.tmdb;
  const kind = kindOf(raw.mediatype);
  if (raw.adult === 1 || !tmdb || tmdb <= 0 || !kind) return undefined;
  const item: CatalogItem = { tmdbID: tmdb, kind, title: raw.title ?? "" };
  if (raw.release_year) item.year = raw.release_year;
  const poster = posterPathOf(raw.poster);
  if (poster) item.posterPath = poster;
  const out: MDBItem = { item };
  if (typeof raw.rank === "number") out.rank = raw.rank;
  if (typeof raw.rank_change === "number") out.change = raw.rank_change;
  return out;
}

function list(raw: RawList): MDBList | undefined {
  if (!raw.id || !raw.name || raw.private === true) return undefined;
  const out: MDBList = { id: raw.id, name: raw.name, owner: raw.user_name ?? "", count: raw.items ?? 0 };
  const kind = kindOf(raw.mediatype);
  if (kind) out.kind = kind;
  if (typeof raw.likes === "number") out.likes = raw.likes;
  const summary = raw.description?.trim();
  if (summary) out.summary = summary;
  return out;
}

export async function mdbChart(key: string, chart: MDBChart, kind: MediaKind, get: MDBGet = defaultGet): Promise<MDBItem[]> {
  const size = chartSize(chart);
  const body = await getJSON<{ movies?: RawItem[]; shows?: RawItem[] }>(get, mdbURL(`lists/official/${chart}/items`, { limit: String(size * 2), append_to_response: "poster" }, key));
  const rows = (kind === "tv" ? body.shows : body.movies) ?? [];
  // Some charts count from 0 (Most Watched This Week); every chart shows #1 first.
  const shift = rows.some((r) => r.rank === 0) ? 1 : 0;
  return rows.flatMap((r) => parsed(r) ?? []).slice(0, size).map((t) => (t.rank === undefined ? t : { ...t, rank: t.rank + shift }));
}

const lists = async (path: string, key: string, get: MDBGet) => (await getJSON<RawList[]>(get, mdbURL(path, {}, key))).flatMap((r) => list(r) ?? []);
/** The most liked lists. */
export const mdbPopularLists = (key: string, get: MDBGet = defaultGet) => lists("lists/top", key, get);
/** The lists MDBList picks. */
export const mdbCuratedLists = (key: string, get: MDBGet = defaultGet) => lists("lists/curated", key, get);

/** A list's movies and shows in its own order, `limit` at a time; `rows` counts MDBList's rows (the next offset). */
export async function mdbListItems(key: string, id: number, offset: number, limit = 60, get: MDBGet = defaultGet): Promise<MDBListPage> {
  const rows = await getJSON<RawItem[]>(get, mdbURL(`lists/${id}/items`, { limit: String(limit), offset: String(offset), unified: "true", append_to_response: "poster" }, key));
  return { items: rows.flatMap((r) => parsed(r) ?? []), rows: rows.length, hasMore: rows.length >= limit };
}

/** A cheap call that needs the key. False: MDBList refused it; throws when it couldn't be reached. */
export async function checkMDBListKey(key: string, get: MDBGet = defaultGet): Promise<boolean> {
  try {
    await getJSON<unknown>(get, mdbURL("lists/top", {}, key));
    return true;
  } catch (error) {
    if (error instanceof MDBListKeyError) return false;
    throw error;
  }
}
```

(Keep `mdbPopularLists` and `mdbCuratedLists` as `export async function` if the repo's lint wants function
declarations. `npx tsc -b` accepts either form.)

`src/lib/mdbLists.ts`:

```ts
/** Which MDBList charts and lists show where (native's MDBLists). Lists about rips never show: this follows the App
 * Store build, by the list's name and its summary. */
import type { MDBChart, MDBList } from "../api/mdblist";
import type { MediaKind } from "../api/tmdb";

export const ROW_CHARTS: readonly MDBChart[] = ["justwatch-streaming-charts", "trending", "anticipated"];
export const PAGE_CHARTS: readonly MDBChart[] = ["most-watched-week", "popular", "moviemeter", "most-watched", "streaming-charts"];

// Native's pattern; it names what such lists are about, to keep them out (code only, never shown).
const RIPS = /\b(remux|rips?|torrents?|web-?dl|blu-?ray|bdrip|p7|fel|dolby vision|4k releases?)\b/i;
export const isAboutRips = (text?: string) => Boolean(text && RIPS.test(text));

export function listsFor(kind: MediaKind, lists: MDBList[]): MDBList[] {
  return lists.filter((l) => (!l.kind || l.kind === kind) && l.count > 0 && !isAboutRips(l.name) && !isAboutRips(l.summary));
}
```

`src/lib/settings.ts`: find every place `openSubtitlesKey` appears (`grep -n "openSubtitlesKey" src/lib/settings.ts
src/lib/settings.test.ts`) and add `mdblistKey` the same way:

- In `AppSettings`: `/** The person's MDBList API key (shared by the profiles here, as native's keychain item). */ mdblistKey: string | null;`.
- In `defaultSettings`: `mdblistKey: null`.
- Wherever the loaded settings are checked field by field.
- **Not** in `PERSONAL_KEYS`.

`src/components/settings/Controls.tsx`:

```tsx
/** A field whose value is checked before it's kept (a key MDBList must accept). `onSave` resolves false to keep the
 * text. */
export function AsyncSaveField({ label, placeholder, type = "text", onSave, autoComplete = "off" }: {
  label: string; placeholder?: string; type?: "text" | "password" | "url"; onSave: (value: string) => Promise<boolean>; autoComplete?: string;
}) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  return (
    <form className="settings-item settings-field" onSubmit={async (e) => {
      e.preventDefault();
      const input = e.currentTarget.elements.namedItem("value") as HTMLInputElement;
      const value = input.value.trim();
      if (!value || busy) return;
      setBusy(true);
      try {
        if (await onSave(value)) input.value = "";
      } finally {
        setBusy(false);
      }
    }}>
      <label className="visually-hidden" htmlFor={id}>{label}</label>
      <input id={id} name="value" className="text-field" type={type} autoComplete={autoComplete} spellCheck={false} placeholder={placeholder ?? label} />
      <button type="submit" className="pill pill-small" disabled={busy}>{busy ? "Checking…" : "Save"}</button>
    </form>
  );
}
```

(Add `useState` to the React import.)

`src/components/settings/Pages.tsx`, in `ServicesPage`, after the existing group:

```tsx
      <Group title="Charts and lists" footer="MDBList's charts and lists show on Movies and TV with your own free API key from mdblist.com. The key stays in this browser.">
        {s.mdblistKey ? (
          <Row label="MDBList" description="Charts and lists on Movies and TV.">
            <span className="muted">Connected</span>
            <button type="button" className="pill pill-small pill-danger" onClick={() => updateSettings({ mdblistKey: null })}>Remove</button>
          </Row>
        ) : (
          <>
            <Row label="MDBList" description="Charts and lists on Movies and TV."><span className="muted">Not connected</span></Row>
            <AsyncSaveField label="MDBList API key" type="password" onSave={async (key) => {
              const result = await checkMDBListKey(key).then((ok) => (ok ? "ok" : "refused"), () => "unreachable");
              setMDBProblem(result === "ok" ? undefined : result === "refused" ? "MDBList didn't accept that key." : "Couldn't reach MDBList. Try again.");
              if (result !== "ok") return false;
              updateSettings({ mdblistKey: key });
              return true;
            }} />
          </>
        )}
        {mdbProblem && <div className="settings-item error-text small" role="alert">{mdbProblem}</div>}
      </Group>
```

with `const [mdbProblem, setMDBProblem] = useState<string>();` at the top of `ServicesPage`, and the imports
`AsyncSaveField` and `checkMDBListKey` (from `../../api/mdblist`). The Settings pages are lazy, so the client lands in
their chunk. If a `Row` with two children wraps badly, put both in a `<span className="settings-inline">` the way the
OpenSubtitles "Saved / Remove" row does: `grep -n "Saved" src/components/settings/Pages.tsx`.

`src/pages/Settings.tsx`:

```tsx
  // IMDb is the profile's own (its row is beside Playback): Connected Services counts the shared ones.
  const connected = (s.openSubtitlesKey ? 1 : 0) + (s.mdblistKey ? 1 : 0);
```

- [ ] **Step 4: Run** `npx vitest run src/api/mdblist.test.ts src/lib/mdbLists.test.ts src/lib/settings.test.ts`.
  Expected: PASS. Then `npm test`.
- [ ] **Step 5: Checks.** Settings is lazy, so the first-load chunk shouldn't move. Then, with `grep -rn "mdblistKey"
  src`, confirm the key is never logged or put in an error message.
- [ ] **Step 6: Commit** `"MDBList client and rules; the person's own MDBList key in Connected Services"` (with the
  footer).

---

### Task 11: MDBList rows on Movies and TV

**Files:**
- Create: `src/api/lists/mdbQueries.ts`, `src/components/MDBRows.tsx`
- Modify:
  - `src/lib/mdbLists.ts`, `src/lib/mdbLists.test.ts`;
  - `src/api/lists/queries.ts` (export `saved`, `save`);
  - `src/components/Shelf.tsx` (`seeAllLabel`);
  - `src/pages/Browse.tsx`;
  - `src/styles/lists.css`.
- Port: `MDBListViews.swift` (chart row, rank change, lists row, credits).

**Interfaces:**
- Consumes: `mdbChart`, `mdbPopularLists`, `mdbCuratedLists`, `chartTitle`, `chartCredit`, `MDBListKeyError` (T10);
  `RankedCard`, `RowSlot`, `useNearViewport`, `useInPutio` (`Home.tsx`).
- Produces:

```ts
// mdbLists.ts
export const ROW_SIZE = 20;
export const SEE_ALL_OVER = 10;
export interface RankChangeView { text: string; label: string; tone: "up" | "down" }
export function rankChange(change?: number): RankChangeView | undefined;
export function rowLists(kind: MediaKind, popular: MDBList[], curated: MDBList[]): MDBList[];  // first 10 + first 10, each once
export function listDetail(l: Pick<MDBList, "owner" | "count">): string;                         // "by owner · N titles"
// mdbQueries.ts
export function useMDBChart(chart: MDBChart, kind: MediaKind, enabled?: boolean): UseQueryResult<MDBItem[]>;
export function useMDBLists(enabled?: boolean): UseQueryResult<{ popular: MDBList[]; curated: MDBList[] }>;
export function useMDBListItems(id: number): UseInfiniteQueryResult<InfiniteData<MDBListPage, number>>;
export function useHasMDBList(): boolean;
// MDBRows.tsx
export function MDBChartShelf(props: { chart: MDBChart; kind: MediaKind }): JSX.Element | null;
export function MDBListsShelf(props: { kind: MediaKind }): JSX.Element | null;
export function ListCard(props: { to: string; name: string; detail: string }): JSX.Element;
// Shelf.tsx
Shelf({ title, seeAll, seeAllLabel?, children })
```

- [ ] **Step 1: Write the failing tests.** Add to `src/lib/mdbLists.test.ts` (extend the import):

```ts
describe("rows", () => {
  it("shows a rank's movement, nothing when it stayed", () => {
    expect(rankChange(5)).toEqual({ text: "▲5", label: "Up 5", tone: "up" });
    expect(rankChange(-2)).toEqual({ text: "▼2", label: "Down 2", tone: "down" });
    expect(rankChange(0)).toBeUndefined();
    expect(rankChange(undefined)).toBeUndefined();
  });

  it("the Lists row: the first ten popular and the first ten curated, each once", () => {
    const l = (id: number): MDBList => ({ id, name: `L${id}`, owner: "o", count: 3 });
    const popular = Array.from({ length: 12 }, (_, i) => l(i + 1));
    const curated = [l(1), l(50), l(51)];
    expect(rowLists("movie", popular, curated).map((x) => x.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 50, 51]);
  });

  it("describes a list", () => {
    expect(listDetail({ owner: "giladg2", count: 60 })).toBe("by giladg2 · 60 titles");
    expect(listDetail({ owner: "", count: 1 })).toBe("1 title");
  });
});
```

- [ ] **Step 2: Run** `npx vitest run src/lib/mdbLists.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**

`src/lib/mdbLists.ts`, added:

```ts
export const ROW_SIZE = 20;
/** "See all" when a chart has more than a row's worth at a glance. */
export const SEE_ALL_OVER = 10;

export interface RankChangeView { text: string; label: string; tone: "up" | "down" }
export function rankChange(change?: number): RankChangeView | undefined {
  if (!change) return undefined;
  return change > 0 ? { text: `▲${change}`, label: `Up ${change}`, tone: "up" } : { text: `▼${-change}`, label: `Down ${-change}`, tone: "down" };
}

export function rowLists(kind: MediaKind, popular: MDBList[], curated: MDBList[]): MDBList[] {
  const seen = new Set<number>();
  return [...listsFor(kind, popular).slice(0, 10), ...listsFor(kind, curated).slice(0, 10)].filter((l) => (seen.has(l.id) ? false : (seen.add(l.id), true)));
}

export function listDetail(l: Pick<MDBList, "owner" | "count">): string {
  const titles = `${l.count} title${l.count === 1 ? "" : "s"}`;
  return l.owner ? `by ${l.owner} · ${titles}` : titles;
}
```

`src/api/lists/queries.ts`: change `function saved` and `const save` into exports (`export function saved…`,
`export const save…`). They keep their behaviour.

`src/api/lists/mdbQueries.ts`:

```ts
/** MDBList for the rows and pages: three hours fresh, kept in this browser so rows show at once; nothing without a
 * key, and a refused key isn't asked again. */
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { mdbChart, mdbCuratedLists, mdbListItems, mdbPopularLists, MDBListKeyError, type MDBChart, type MDBItem, type MDBList } from "../mdblist";
import type { MediaKind } from "../tmdb";
import { useSettings } from "../../lib/settings";
import { save, saved } from "./queries";

const FRESH_MS = 3 * 60 * 60_000;
export const LIST_PAGE = 60;
const retry = (count: number, error: unknown) => !(error instanceof MDBListKeyError) && count < 1;

export const useHasMDBList = () => Boolean(useSettings().mdblistKey);

export function useMDBChart(chart: MDBChart, kind: MediaKind, enabled = true) {
  const key = useSettings().mdblistKey;
  const storageKey = `pc.lists.mdb.${chart}.${kind}.v1`;
  return useQuery({
    queryKey: ["mdb-chart", chart, kind],
    queryFn: () => mdbChart(key!, chart, kind).then((d) => save(storageKey, d)),
    enabled: enabled && Boolean(key),
    staleTime: FRESH_MS,
    retry,
    ...(key ? saved<MDBItem[]>(storageKey) : {}),
  });
}

export function useMDBLists(enabled = true) {
  const key = useSettings().mdblistKey;
  const storageKey = "pc.lists.mdb.lists.v1";
  return useQuery({
    queryKey: ["mdb-lists"],
    queryFn: async () => save(storageKey, { popular: await mdbPopularLists(key!), curated: await mdbCuratedLists(key!) }),
    enabled: enabled && Boolean(key),
    staleTime: FRESH_MS,
    retry,
    ...(key ? saved<{ popular: MDBList[]; curated: MDBList[] }>(storageKey) : {}),
  });
}

export function useMDBListItems(id: number) {
  const key = useSettings().mdblistKey;
  return useInfiniteQuery({
    queryKey: ["mdb-list", id],
    queryFn: ({ pageParam }) => mdbListItems(key!, id, pageParam, LIST_PAGE),
    initialPageParam: 0,
    // The offset counts MDBList's rows, dropped titles included (native).
    getNextPageParam: (last, _all, lastParam) => (last.hasMore ? lastParam + last.rows : undefined),
    enabled: Boolean(key) && id > 0,
    staleTime: FRESH_MS,
    retry,
  });
}
```

(The query keys leave the key itself out. Removing the key in Settings disables the queries, so nothing more is
asked. Write the saved storage keys into `keys` in `storage.ts` only if that is how the other list caches are written:
`grep -n "pc.lists" src/lib/storage.ts`. Today the IMDb list's key is built inline in `queries.ts`, and these follow
that.)

`src/components/Shelf.tsx`: add `seeAllLabel?: string` to the props. It labels the link when given:

```tsx
        {seeAll && <Link to={seeAll} className="see-all" aria-label={seeAllLabel}>See all</Link>}
```

`src/components/MDBRows.tsx`:

```tsx
/** MDBList on Movies and TV (native MDBListViews): chart rows (ranked, with movement) and the Lists row. Hidden
 * without an MDBList key. */
import { Link } from "react-router-dom";
import { useMDBChart, useMDBLists, useHasMDBList } from "../api/lists/mdbQueries";
import { chartCredit, chartTitle, type MDBChart, type MDBItem } from "../api/mdblist";
import type { MediaKind } from "../api/tmdb";
import { listDetail, PAGE_CHARTS, rankChange, ROW_SIZE, rowLists, SEE_ALL_OVER } from "../lib/mdbLists";
import { RankedCard, RowSlot, useInPutio, useNearViewport } from "../pages/Home";
import { useKids } from "../state/kids";
import { PosterCard } from "./Cards";
import { Shelf } from "./Shelf";

const ref = (t: MDBItem) => ({ tmdbID: t.item.tmdbID, kind: t.item.kind });

export function MDBChartShelf({ chart, kind }: { chart: MDBChart; kind: MediaKind }) {
  const hasKey = useHasMDBList();
  const [slot, near] = useNearViewport<HTMLDivElement>();
  const query = useMDBChart(chart, kind, near);
  const inPutio = useInPutio();
  const kids = useKids();
  if (!hasKey) return null;
  const all = query.data ?? [];
  const shown = kids.visible(all.slice(0, ROW_SIZE), ref);
  if (!shown.length) return <RowSlot slot={slot} state={query.isError || query.data ? "empty" : "waiting"} />;
  const title = chartTitle[chart];
  return (
    <div className="lists-chart">
      <Shelf title={title} seeAll={all.length > SEE_ALL_OVER ? `/mdblist/chart/${kind}/${chart}` : undefined} seeAllLabel={`See all ${title}`}>
        {shown.map((t) => (t.rank !== undefined
          ? <RankedCard key={`${t.item.kind}-${t.item.tmdbID}`} rank={t.rank} title={t.item.title} item={t.item} inPutio={inPutio(t.item)} change={rankChange(t.change)} />
          : <PosterCard key={`${t.item.kind}-${t.item.tmdbID}`} item={t.item} inPutio={inPutio(t.item)} />))}
      </Shelf>
      <p className="lists-credit">{chartCredit(chart)}</p>
    </div>
  );
}

export function ListCard({ to, name, detail }: { to: string; name: string; detail: string }) {
  return (
    <Link to={to} className="list-card">
      <span className="list-card-name">{name}</span>
      <span className="list-card-detail">{detail}</span>
    </Link>
  );
}

export function MDBListsShelf({ kind }: { kind: MediaKind }) {
  const hasKey = useHasMDBList();
  const [slot, near] = useNearViewport<HTMLDivElement>();
  const query = useMDBLists(near);
  if (!hasKey) return null;
  if (!query.data) return <RowSlot slot={slot} state={query.isError ? "empty" : "waiting"} />;
  const lists = rowLists(kind, query.data.popular, query.data.curated);
  return (
    <div className="lists-chart">
      <Shelf title="Lists" seeAll={`/mdblist/${kind}`} seeAllLabel="See all lists">
        {PAGE_CHARTS.map((c) => <ListCard key={c} to={`/mdblist/chart/${kind}/${c}`} name={chartTitle[c]} detail="Chart · updated daily" />)}
        {lists.map((l) => <ListCard key={l.id} to={`/mdblist/list/${l.id}`} name={l.name} detail={listDetail(l)} />)}
      </Shelf>
      <p className="lists-credit">Lists from MDBList</p>
    </div>
  );
}
```

`src/pages/Browse.tsx`: put the rows in native's order:

```tsx
        <TmdbShelf id={tmdbListID.newReleases(kind)} title={kind === "tv" ? "New Episodes This Week" : "New to Stream"} />
        <LatestShelf kind={kind} />
        <MDBChartShelf chart="justwatch-streaming-charts" kind={kind} />
        <MDBChartShelf chart="trending" kind={kind} />
        <ChartShelf kind={kind} />
        <MDBChartShelf chart="anticipated" kind={kind} />
        <TmdbShelf id={tmdbListID.popular(kind)} title="Popular" />
        {curatedFor(kind).map((list) => <TmdbShelf key={list} id={tmdbListID.curated(kind, list)} title={curatedTitles[list]} />)}
        <TmdbShelf id={tmdbListID.topRated(kind)} title="Top Rated" />
        {genres[kind].map((g) => <TmdbShelf key={g.id} id={tmdbListID.genre(kind, g.id)} title={g.name} />)}
        <MDBListsShelf kind={kind} />
```

`src/styles/lists.css`:

```css
.rank-change { position: absolute; top: 6px; right: 6px; z-index: 2; padding: 1px 6px; border-radius: 999px; font-size: 11px; font-weight: 700; background: rgba(0, 0, 0, 0.7); }
.rank-change-up { color: #4ade80; }
.rank-change-down { color: #f87171; }
.list-card { flex: none; width: 220px; min-height: 96px; display: flex; flex-direction: column; justify-content: flex-end; gap: 4px; padding: 14px; border-radius: 14px; background: var(--surface); border: 1px solid var(--border); color: inherit; text-decoration: none; }
.list-card:hover, .list-card:focus-visible { border-color: rgba(255, 255, 255, 0.3); }
.list-card-name { font-weight: 600; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.list-card-detail { font-size: 12px; color: rgba(255, 255, 255, 0.6); }
```

(`.poster` must be `position: relative` for the badge. Check with `grep -n "^\.poster {" src/styles.css`. The "In
put.io" badge already sits on it, so it should be.)

> The rank change appears on `RankedCard` everywhere it's given. The Top 250 row passes none, so it is unchanged.

- [ ] **Step 4: Run** `npx vitest run src/lib/mdbLists.test.ts`. Expected: PASS. Then `npm test`.
- [ ] **Step 5: Checks.**
  - `MDBRows` is imported only by `Browse.tsx` (lazy), and later by `MDBListPages.tsx`. The first-load chunk must not
    grow by more than the `RankedCard` change. Confirm with `grep -rn "MDBRows\|mdbQueries" src --include=*.tsx`.
  - Fake mode isn't wired to MDBList until Task 14, so no visual check here.
- [ ] **Step 6: Commit** `"MDBList rows on Movies and TV: charts with movement, and Lists"` (with the footer).

---

### Task 12: The MDBList pages

**Files:**
- Create: `src/pages/MDBListPages.tsx`
- Modify: `src/pages/ListPage.tsx`, `src/lib/mdbLists.ts`, `src/lib/mdbLists.test.ts`, `src/App.tsx`,
  `src/styles/lists.css`
- Port: `MDBListViews.swift` (`MDBListsPage`, `MDBChartPage`, `MDBListPage`).

**Interfaces:**
- Consumes:
  - `useMDBLists`, `useMDBChart`, `useMDBListItems`, `LIST_PAGE` (T11);
  - `ListCard` (T11);
  - `Heading`, `Status`, `MoreButton`, `KIDS_AUTO_PAGES` (`ListPage.tsx`, now exported).
- Produces:

```ts
// mdbLists.ts
export function listsPageSections(kind: MediaKind, popular: MDBList[], curated: MDBList[]): { title: "Popular Lists" | "Curated"; lists: MDBList[] }[];
export function listHeadingDetail(list: Pick<MDBList, "owner" | "count"> | undefined, kids: { active: boolean; complete: boolean; shown: number }): string | undefined;
export const isMDBChart: (value: string | undefined) => value is MDBChart;
// MDBListPages.tsx
export function MDBListsPage(): JSX.Element;   // /mdblist/:kind
export function MDBChartPage(): JSX.Element;   // /mdblist/chart/:kind/:chart
export function MDBListPage(): JSX.Element;    // /mdblist/list/:id
```

- [ ] **Step 1: Write the failing tests** (`src/lib/mdbLists.test.ts`):

```ts
describe("pages", () => {
  const l = (id: number, extra: Partial<MDBList> = {}): MDBList => ({ id, name: `L${id}`, owner: "o", count: 3, ...extra });

  it("the lists page: popular, then curated, for the kind", () => {
    expect(listsPageSections("tv", [l(1, { kind: "tv" }), l(2, { kind: "movie" })], [l(3)])).toEqual([
      { title: "Popular Lists", lists: [l(1, { kind: "tv" })] },
      { title: "Curated", lists: [l(3)] },
    ]);
    expect(listsPageSections("tv", [], [])).toEqual([]);
  });

  it("a list's heading: owner and count; a Kids profile counts only what it can see, once all is loaded", () => {
    expect(listHeadingDetail(l(1, { owner: "giladg2", count: 60 }), { active: false, complete: false, shown: 0 })).toBe("by giladg2 · 60 titles");
    expect(listHeadingDetail(l(1, { owner: "giladg2", count: 60 }), { active: true, complete: false, shown: 12 })).toBe("by giladg2");
    expect(listHeadingDetail(l(1, { owner: "giladg2", count: 60 }), { active: true, complete: true, shown: 12 })).toBe("by giladg2 · 12 titles");
    expect(listHeadingDetail(undefined, { active: false, complete: false, shown: 0 })).toBeUndefined();
  });

  it("knows MDBList's charts", () => {
    expect(isMDBChart("trending")).toBe(true);
    expect(isMDBChart("nope")).toBe(false);
    expect(isMDBChart(undefined)).toBe(false);
  });
});
```

- [ ] **Step 2: Run** `npx vitest run src/lib/mdbLists.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**

`src/lib/mdbLists.ts`:

```ts
import { CHARTS } from "../api/mdblist";   // merge with the type import

export const isMDBChart = (value: string | undefined): value is MDBChart => CHARTS.includes(value as MDBChart);

export function listsPageSections(kind: MediaKind, popular: MDBList[], curated: MDBList[]) {
  return ([["Popular Lists", listsFor(kind, popular)], ["Curated", listsFor(kind, curated)]] as const)
    .filter(([, lists]) => lists.length > 0)
    .map(([title, lists]) => ({ title, lists }));
}

export function listHeadingDetail(list: Pick<MDBList, "owner" | "count"> | undefined, kids: { active: boolean; complete: boolean; shown: number }): string | undefined {
  if (!list) return undefined;
  if (!kids.active) return listDetail(list);
  // A Kids profile sees fewer than the list holds: its own count, once every page is in.
  if (kids.complete) return listDetail({ owner: list.owner, count: kids.shown });
  return list.owner ? `by ${list.owner}` : undefined;
}
```

(`listsPageSections` returns `{ title, lists }[]` with `title` typed as the literal union. If `toEqual` complains
about readonly tuples, map to a fresh object, as the code does.)

`src/pages/ListPage.tsx`: add `export` to `Heading`, `Status` and `MoreButton`. `KIDS_AUTO_PAGES` is already exported.

`src/pages/MDBListPages.tsx`:

```tsx
/** MDBList's pages (native MDBListViews): every list for a kind, a chart, and one list. */
import { Navigate, useParams } from "react-router-dom";
import { useMDBChart, useMDBListItems, useMDBLists, useHasMDBList } from "../api/lists/mdbQueries";
import { CHARTS, chartCredit, chartTitle, type MDBItem } from "../api/mdblist";
import type { MediaKind } from "../api/tmdb";
import { PosterCard } from "../components/Cards";
import { ListCard } from "../components/MDBRows";
import { isMDBChart, listDetail, listHeadingDetail, listsPageSections, rankChange } from "../lib/mdbLists";
import { useKids } from "../state/kids";
import { RankedCard, useInPutio } from "./Home";
import { Heading, KIDS_AUTO_PAGES, MoreButton, Status } from "./ListPage";
import "../styles/lists.css";

const kindOf = (value?: string): MediaKind | undefined => (value === "movie" || value === "tv" ? value : undefined);
const ref = (t: MDBItem) => ({ tmdbID: t.item.tmdbID, kind: t.item.kind });

export function MDBListsPage() {
  const kind = kindOf(useParams().kind);
  const hasKey = useHasMDBList();
  const lists = useMDBLists(Boolean(kind));
  if (!kind || !hasKey) return <Navigate to="/" replace />;
  const sections = lists.data ? listsPageSections(kind, lists.data.popular, lists.data.curated) : [];
  return (
    <div className="page"><div className="page-body">
      <Heading eyebrow="MDBLIST" title={kind === "tv" ? "TV Lists" : "Movie Lists"} />
      <section className="lists-section">
        <h2>Charts</h2>
        <div className="lists-cards">
          {CHARTS.map((c) => <ListCard key={c} to={`/mdblist/chart/${kind}/${c}`} name={chartTitle[c]} detail="Chart · updated daily" />)}
        </div>
      </section>
      <Status loading={lists.isPending} failed={lists.isError && !lists.data} empty={false}>Couldn't load MDBList's lists.</Status>
      {sections.map((s) => (
        <section key={s.title} className="lists-section">
          <h2>{s.title}</h2>
          <div className="lists-cards">{s.lists.map((l) => <ListCard key={l.id} to={`/mdblist/list/${l.id}`} name={l.name} detail={listDetail(l)} />)}</div>
        </section>
      ))}
      <p className="lists-credit">Lists from MDBList</p>
    </div></div>
  );
}

export function MDBChartPage() {
  const params = useParams();
  const kind = kindOf(params.kind);
  const chart = isMDBChart(params.chart) ? params.chart : undefined;
  const hasKey = useHasMDBList();
  const query = useMDBChart(chart ?? "trending", kind ?? "movie", Boolean(kind && chart));
  const inPutio = useInPutio();
  const kids = useKids();
  if (!kind || !chart || !hasKey) return <Navigate to="/" replace />;
  const shown = kids.visible(query.data ?? [], ref);
  return (
    <div className="page"><div className="page-body">
      <Heading eyebrow="MDBLIST CHART" title={chartTitle[chart]} note={`${kind === "tv" ? "Series" : "Movies"} · ${chartCredit(chart)}`} />
      <Status loading={query.isPending} failed={query.isError && !query.data} empty={Boolean(query.data) && !shown.length} />
      <div className="grid lists-grid lists-ranked-grid">
        {shown.map((t) => (t.rank !== undefined
          ? <RankedCard key={`${t.item.kind}-${t.item.tmdbID}`} rank={t.rank} title={t.item.title} item={t.item} inPutio={inPutio(t.item)} change={rankChange(t.change)} />
          : <PosterCard key={`${t.item.kind}-${t.item.tmdbID}`} item={t.item} inPutio={inPutio(t.item)} />))}
      </div>
    </div></div>
  );
}

export function MDBListPage() {
  const id = Number(useParams().id);
  const hasKey = useHasMDBList();
  const lists = useMDBLists(Number.isInteger(id) && id > 0);
  const items = useMDBListItems(Number.isInteger(id) ? id : 0);
  const inPutio = useInPutio();
  const kids = useKids();
  if (!Number.isInteger(id) || id <= 0 || !hasKey) return <Navigate to="/" replace />;
  const info = [...(lists.data?.popular ?? []), ...(lists.data?.curated ?? [])].find((l) => l.id === id);
  const all = items.data?.pages.flatMap((p) => p.items) ?? [];
  const shown = kids.visible(all, ref).map((t) => t.item);
  const complete = Boolean(items.data) && !items.hasNextPage;
  const pages = items.data?.pages.length ?? 0;
  return (
    <div className="page"><div className="page-body">
      <Heading eyebrow="MDBLIST" title={info?.name ?? "MDBList"} note={listHeadingDetail(info, { active: kids.active, complete, shown: shown.length })} />
      {info?.summary && <p className="muted lists-summary">{info.summary}</p>}
      <Status loading={items.isPending} failed={items.isError && !items.data} empty={false} />
      {complete && all.length === 0 && <p className="muted" role="status">Nothing in this list yet.</p>}
      <div className="grid lists-grid">
        {shown.map((item) => <div key={`${item.kind}-${item.tmdbID}`} className="lists-grid-cell"><PosterCard item={item} inPutio={inPutio(item)} /></div>)}
      </div>
      {items.isFetchNextPageError ? (
        <div className="lists-more">
          <p className="muted">Couldn't load more.</p>
          <button type="button" className="pill" onClick={() => void items.fetchNextPage()}>Try Again</button>
        </div>
      ) : (
        <MoreButton hasMore={Boolean(items.hasNextPage)} loading={items.isFetchingNextPage} onMore={() => void items.fetchNextPage()}
          auto={!kids.active || pages < KIDS_AUTO_PAGES} />
      )}
      <p className="lists-credit">From MDBList</p>
    </div></div>
  );
}
```

**Styles.** `page`, `page-body`, `grid lists-grid` and `lists-more` exist already. Check for the rest with `grep -n
"lists-section\|lists-cards\|lists-summary\|lists-ranked-grid" src/styles/lists.css`, and add the missing ones:

```css
.lists-section { display: flex; flex-direction: column; gap: 12px; margin-top: 24px; }
.lists-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 12px; }
.lists-cards .list-card { width: auto; }
.lists-summary { max-width: 720px; margin: 0 0 16px; }
.lists-ranked-grid { grid-template-columns: repeat(auto-fill, minmax(calc(var(--poster) + 48px), 1fr)); }
```

`src/App.tsx`:

```tsx
const MDBListsPage = lazy(() => import("./pages/MDBListPages").then((m) => ({ default: m.MDBListsPage })));
const MDBChartPage = lazy(() => import("./pages/MDBListPages").then((m) => ({ default: m.MDBChartPage })));
const MDBListPage = lazy(() => import("./pages/MDBListPages").then((m) => ({ default: m.MDBListPage })));
// routes, next to /list/:source/:id:
<Route path="/mdblist/:kind" element={<MDBListsPage />} />
<Route path="/mdblist/chart/:kind/:chart" element={<MDBChartPage />} />
<Route path="/mdblist/list/:id" element={<MDBListPage />} />
```

- [ ] **Step 4: Run** `npx vitest run src/lib/mdbLists.test.ts`. Expected: PASS. Then `npm test`.
- [ ] **Step 5: Checks.** There should be a separate `MDBListPages-*.js` chunk, and the first-load size should be
  unchanged.
- [ ] **Step 6: Commit** `"MDBList pages: lists, charts and a list"` (with the footer).

---

### Task 13: Watchlist artwork once a week, and a poster tried twice

**Files:**
- Create: `src/api/lists/artwork.ts`, `src/api/lists/artwork.test.ts`, `src/lib/posterRetry.ts`,
  `src/lib/posterRetry.test.ts`
- Modify: `src/api/lists/titles.ts`, `src/api/lists/queries.ts`, `src/lib/storage.ts`, `src/components/Cards.tsx`
- Port: `AMDBKit/IMDbWatchlist.swift` (artwork refresh); build 45's "a poster that fails is retried once".

**Interfaces:**
- Consumes: `knownMatch`, the private `lookup` and `remember` in `titles.ts`.
- Produces:

```ts
// titles.ts
export function lookUpTitle(t: ListTitle): Promise<CatalogItem | null>;   // the private `lookup`, exported
export function replaceMatch(t: ListTitle, item: CatalogItem): void;        // a newer match in place of the saved one
// artwork.ts
export const ARTWORK_EVERY_MS = 7 * 24 * 60 * 60_000;
export interface ArtworkDeps { known(t: ListTitle): CatalogItem | null | undefined; lookUp(t: ListTitle): Promise<CatalogItem | null>;
  replace(t: ListTitle, item: CatalogItem): void; now(): number; lastRun(): number | undefined; ran(at: number): void }
export const appArtworkDeps: ArtworkDeps;
export async function refreshWatchlistArtwork(titles: ListTitle[], deps?: ArtworkDeps): Promise<number>;  // matches replaced
// posterRetry.ts
export type PosterPhase = "first" | "waiting" | "retry" | "failed";
export const POSTER_RETRY_MS = 2000;
export const afterPosterError: (phase: PosterPhase) => PosterPhase;
export function posterSrc(base: string | undefined, phase: PosterPhase): string | undefined;
// storage.ts
imdbArtworkAt: "pc.lists.imdbArtworkAt.v1"
```

- [ ] **Step 1: Write the failing tests.**

`src/api/lists/artwork.test.ts`:

```ts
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
```

`src/lib/posterRetry.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { afterPosterError, posterSrc } from "./posterRetry";

describe("a poster that fails", () => {
  it("is tried once more, then gives way to the title", () => {
    expect(afterPosterError("first")).toBe("waiting");
    expect(afterPosterError("retry")).toBe("failed");
  });

  it("asks again past the browser's cache", () => {
    const base = "https://image.tmdb.org/t/p/w342/a.jpg";
    expect(posterSrc(base, "first")).toBe(base);
    expect(posterSrc(base, "waiting")).toBeUndefined();
    expect(posterSrc(base, "retry")).toBe(`${base}?retry=1`);
    expect(posterSrc(base, "failed")).toBeUndefined();
    expect(posterSrc(undefined, "first")).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run** `npx vitest run src/api/lists/artwork.test.ts src/lib/posterRetry.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**

`src/lib/storage.ts` `keys`: `/** When the IMDb watchlist's artwork was last looked at again (api/lists/artwork.ts). */ imdbArtworkAt: "pc.lists.imdbArtworkAt.v1",`.

`src/api/lists/titles.ts`:

```ts
/** TMDB's current match for a list title, without the saved one (the weekly artwork look). */
export const lookUpTitle = (t: ListTitle) => lookup(t);

/** A newer match in place of the saved one. */
export function replaceMatch(t: ListTitle, item: CatalogItem): void { remember(matchKey(t), item); }
```

`src/api/lists/artwork.ts`:

```ts
/** Once a week, the IMDb watchlist's newer titles (this year's and last year's) and any without a poster are looked
 * up on TMDB again, four at a time: their art often arrives after they're first saved (native IMDbWatchlist). A
 * failed lookup keeps the saved match. */
import { keys, readJSON, writeJSON } from "../../lib/storage";
import type { CatalogItem } from "../tmdb";
import { knownMatch, lookUpTitle, replaceMatch, type ListTitle } from "./titles";

export const ARTWORK_EVERY_MS = 7 * 24 * 60 * 60_000;
const CONCURRENCY = 4;

export interface ArtworkDeps {
  known(t: ListTitle): CatalogItem | null | undefined;
  lookUp(t: ListTitle): Promise<CatalogItem | null>;
  replace(t: ListTitle, item: CatalogItem): void;
  now(): number;
  lastRun(): number | undefined;
  ran(at: number): void;
}

export const appArtworkDeps: ArtworkDeps = {
  known: knownMatch,
  lookUp: lookUpTitle,
  replace: replaceMatch,
  now: () => Date.now(),
  lastRun: () => readJSON<number | null>(keys.imdbArtworkAt, null) ?? undefined,
  ran: (at) => writeJSON(keys.imdbArtworkAt, at),
};

export async function refreshWatchlistArtwork(titles: ListTitle[], deps: ArtworkDeps = appArtworkDeps): Promise<number> {
  const now = deps.now();
  const last = deps.lastRun();
  if (last !== undefined && now - last < ARTWORK_EVERY_MS) return 0;
  const year = new Date(now).getUTCFullYear();
  const due = titles.filter((t) => {
    const known = deps.known(t);
    return Boolean(known) && ((known!.year ?? 0) >= year - 1 || !known!.posterPath);
  });
  let replaced = 0;
  let next = 0;
  const worker = async () => {
    while (next < due.length) {
      const t = due[next++];
      try {
        const found = await deps.lookUp(t);
        if (found) { deps.replace(t, found); replaced++; }
      } catch { /* the saved match stays */ }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, due.length) }, worker));
  deps.ran(now);
  return replaced;
}
```

`src/api/lists/queries.ts`, in `useIMDbWatchlist`'s `queryFn`:

```ts
    queryFn: () => imdbListTitles(ref!).then((t) => {
      void refreshWatchlistArtwork(t);
      return save(storageKey, t);
    }),
```

(Import `refreshWatchlistArtwork` from `./artwork`. The refresh runs in the background, and rows pick the new matches
up the next time they resolve.)

`src/lib/posterRetry.ts`:

```ts
/** A poster image that fails is tried once more after two seconds (a slow CDN edge, a dropped connection), asked past
 * the browser's cache; a second failure shows the title instead. */
export type PosterPhase = "first" | "waiting" | "retry" | "failed";
export const POSTER_RETRY_MS = 2000;

export const afterPosterError = (phase: PosterPhase): PosterPhase => (phase === "first" ? "waiting" : "failed");

export function posterSrc(base: string | undefined, phase: PosterPhase): string | undefined {
  if (!base || phase === "waiting" || phase === "failed") return undefined;
  return phase === "retry" ? `${base}${base.includes("?") ? "&" : "?"}retry=1` : base;
}
```

`src/components/Cards.tsx`, `Poster`:

```tsx
export function Poster({ path, title, children }: { path?: string | null; title: string; children?: React.ReactNode }) {
  const base = image(path, "w342");
  const [phase, setPhase] = useState<PosterPhase>("first");
  useEffect(() => { setPhase("first"); }, [base]);
  useEffect(() => {
    if (phase !== "waiting") return;
    const timer = window.setTimeout(() => setPhase("retry"), POSTER_RETRY_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);
  const src = posterSrc(base, phase);
  return (
    <div className="poster">
      {src ? <img key={phase} src={src} alt="" loading="lazy" onError={() => setPhase(afterPosterError)} /> : <div className="poster-fallback">{title}</div>}
      {children}
    </div>
  );
}
```

(Add `useEffect` to the React import. `image()` returns `string | undefined`; check with `grep -n "export function image"
src/api/tmdb.ts`.)

- [ ] **Step 4: Run** `npx vitest run src/api/lists src/lib/posterRetry.test.ts`. Expected: PASS. Then `npm test`.
- [ ] **Step 5: Checks.** `artwork.ts` and `posterRetry.ts` are first-load and small, under 1 kB together. Read the
  size.
- [ ] **Step 6: Commit** `"Watchlist artwork looked at again weekly; a failed poster is tried once more"` (with the
  footer).

---

### Task 14: Fake mode, docs, and the final checks

**Files:**
- Create: `src/dev/fakeDiscovery.ts`, `src/dev/fakeDiscovery.test.ts`
- Modify: `src/dev/fakePutio.ts`, `src/dev/fakePutio.test.ts`, `README.md`, `docs/FEATURES.md`, `docs/DEVELOPMENT.md`,
  `docs/ARCHITECTURE.md`

**Interfaces:**
- Consumes:
  - `imdbWatchHistory`, `GraphResponse` (T1);
  - `mdbChart`, `mdbPopularLists`, `MDBListKeyError` (T10);
  - `listsFor` (T10);
  - `FakePutio`, `seedProfiles`, `installFakePutio`.
- Produces:

```ts
export const FAKE_IMDB_USER = "ur7000001";
export const FAKE_IMDB_LINK = "https://www.imdb.com/user/ur7000001/";
export const FAKE_MDBLIST_KEY = "fake-mdblist-key";
export function ownsDiscovery(url: URL, origin?: string): boolean;
export async function handleDiscovery(request: Request): Promise<Response>;
```

- [ ] **Step 1: Write the failing tests.**

`src/dev/fakeDiscovery.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { imdbWatchHistory } from "../api/imdbHistory";
import type { GraphResponse } from "../api/lists/imdb";
import { mdbChart, mdbPopularLists, MDBListKeyError, type MDBGet } from "../api/mdblist";
import { listsFor } from "../lib/mdbLists";
import { FAKE_IMDB_USER, FAKE_MDBLIST_KEY, handleDiscovery, ownsDiscovery } from "./fakeDiscovery";

const origin = "http://localhost:5174";
const send = async <T,>(query: string) =>
  (await handleDiscovery(new Request(`${origin}/proxy/imdb/`, { method: "POST", body: JSON.stringify({ query }) }))).json() as Promise<GraphResponse<T>>;
const get: MDBGet = (url) => handleDiscovery(new Request(url));
const noWait = async () => {};

describe("the fake IMDb", () => {
  it("has the fake user's ratings and check-ins", async () => {
    const history = await imdbWatchHistory({ type: "watchlist", userID: FAKE_IMDB_USER }, { send, wait: noWait });
    expect(history.ratingsArePrivate).toBe(false);
    expect(history.titles).toHaveLength(11);
    expect(history.titles[0].imdbID).toBe("tt1375666");
    expect(history.titles.filter((t) => t.rating !== undefined)).toHaveLength(8);
  });

  it("keeps anyone else's private", async () => {
    expect(await imdbWatchHistory({ type: "watchlist", userID: "ur1" }, { send, wait: noWait })).toEqual({ titles: [], ratingsArePrivate: true });
  });

  it("answers a profile link and the watchlist", async () => {
    const profile = await send<{ userProfile?: { userId?: string } }>('{ userProfile(input: {profileId: "p.fake1234"}) { userId } }');
    expect(profile.data?.userProfile?.userId).toBe(FAKE_IMDB_USER);
    const list = await send<{ list?: { titleListItemSearch?: { edges?: unknown[] } } }>(`{ list: predefinedList(classType: WATCH_LIST, userId: "${FAKE_IMDB_USER}") { titleListItemSearch(first: 250) { total } } }`);
    expect(list.data?.list?.titleListItemSearch?.edges).toHaveLength(6);
  });
});

describe("the fake MDBList", () => {
  it("refuses any other key", async () => {
    await expect(mdbPopularLists("someone-elses", get)).rejects.toBeInstanceOf(MDBListKeyError);
  });

  it("has charts, lists, a rip list and a private one", async () => {
    expect(await mdbChart(FAKE_MDBLIST_KEY, "justwatch-streaming-charts", "movie", get)).toHaveLength(10);
    expect((await mdbChart(FAKE_MDBLIST_KEY, "most-watched-week", "movie", get))[0].rank).toBe(1);
    expect((await mdbChart(FAKE_MDBLIST_KEY, "trending", "tv", get)).map((t) => t.item.kind)).toContain("tv");
    const popular = await mdbPopularLists(FAKE_MDBLIST_KEY, get);
    expect(popular.map((l) => l.name)).toEqual(["Modern Classics", "Comfort TV", "Latest 4K REMUX Releases"]);
    expect(listsFor("movie", popular).map((l) => l.name)).toEqual(["Modern Classics"]);
  });

  it("owns only its hosts", () => {
    expect(ownsDiscovery(new URL("https://api.mdblist.com/lists/top"), origin)).toBe(true);
    expect(ownsDiscovery(new URL(`${origin}/proxy/imdb/`), origin)).toBe(true);
    expect(ownsDiscovery(new URL("https://api.themoviedb.org/3/find/tt1"), origin)).toBe(false);
  });
});
```

Add to `src/dev/fakePutio.test.ts`:

```ts
import { FAKE_IMDB_LINK } from "./fakeDiscovery";

describe("discovery in fake mode", () => {
  it("Sam has the fake IMDb", async () => {
    const [alex, sam, mia] = await seedProfiles(now);
    expect(sam.imdbLink).toBe(FAKE_IMDB_LINK);
    expect(alex.imdbLink).toBeUndefined();
    expect(mia.imdbLink).toBeUndefined();
  });

  it("answers IMDb and MDBList itself", () => {
    expect(FakePutio.owns(new URL("https://api.mdblist.com/lists/top"), "http://localhost:5174")).toBe(true);
    expect(FakePutio.owns(new URL("http://localhost:5174/proxy/imdb/"), "http://localhost:5174")).toBe(true);
  });
});
```

(Use the file's existing imports of `FakePutio`, `seedProfiles` and `now`: `sed -n 1,12p src/dev/fakePutio.test.ts`.)

- [ ] **Step 2: Run** `npx vitest run src/dev`. Expected: FAIL (`./fakeDiscovery` is missing).
- [ ] **Step 3: Implement.**

`src/dev/fakeDiscovery.ts`:

```ts
/** Fake mode's IMDb (through /proxy/imdb/) and MDBList: the fake user's ratings, check-ins and watchlist, and
 * made-up MDBList charts and lists, so the watch history, Surprise Me, Blast and the MDBList rows can be checked
 * without a real account or key. The titles are real IMDb and TMDB ids, so the (real) TMDB matches them; MDBList's
 * posters are left out, so its tiles show titles. Dev only. */

export const FAKE_IMDB_USER = "ur7000001";
export const FAKE_IMDB_LINK = "https://www.imdb.com/user/ur7000001/";
export const FAKE_MDBLIST_KEY = "fake-mdblist-key";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } });

type Series = { id: string; text: string; type: string; year: number };
const title = (id: string, text: string, type: string, year: number, series?: Series) => ({
  id, titleText: { text }, titleType: { id: type }, releaseYear: { year },
  series: series ? { series: { id: series.id, titleText: { text: series.text }, titleType: { id: series.type }, releaseYear: { year: series.year } } } : null,
});
const breakingBad: Series = { id: "tt0903747", text: "Breaking Bad", type: "tvSeries", year: 2008 };

const RATINGS: [ReturnType<typeof title>, number, string][] = [
  [title("tt2692904", "Locke", "movie", 2013), 8, "2023-05-05T10:00:00Z"],
  [title("tt0816692", "Interstellar", "movie", 2014), 10, "2021-03-14T20:00:00Z"],
  [title("tt0436992", "Doctor Who", "tvSeries", 2005), 9, "2014-10-26T08:06:00.945Z"],
  [title("tt0903747", "Breaking Bad", "tvSeries", 2008), 10, "2019-08-01T21:00:00Z"],
  [title("tt0113277", "Heat", "movie", 1995), 9, "2018-02-11T22:00:00Z"],
  [title("tt2543164", "Arrival", "movie", 2016), 7, "2022-11-20T19:30:00Z"],
  [title("tt0114369", "Se7en", "movie", 1995), 6, "2017-06-01T23:00:00Z"],
  [title("tt0468569", "The Dark Knight", "movie", 2008), 9, "2016-07-04T18:00:00Z"],
];
const CHECK_INS: [ReturnType<typeof title>, string][] = [
  [title("tt1375666", "Inception", "movie", 2010), "2025-12-01T21:00:00Z"],
  [title("tt6751668", "Parasite", "movie", 2019), "2024-02-10T20:00:00Z"],
  [title("tt0959621", "Pilot", "tvEpisode", 2008, breakingBad), "2019-07-01T21:00:00Z"],
  [title("tt2096673", "Inside Out", "movie", 2015), "2020-05-05T18:00:00Z"],
];
const WATCHLIST = [
  title("tt1160419", "Dune", "movie", 2021), title("tt6751668", "Parasite", "movie", 2019), title("tt1375666", "Inception", "movie", 2010),
  title("tt2543164", "Arrival", "movie", 2016), title("tt0114369", "Se7en", "movie", 1995), title("tt2096673", "Inside Out", "movie", 2015),
];
const lastPage = { hasNextPage: false, endCursor: null };

function imdbAnswer(query: string): unknown {
  const mine = query.includes(`"${FAKE_IMDB_USER}"`);
  if (query.includes("userProfile")) return { data: { userProfile: { userId: FAKE_IMDB_USER } } };
  if (query.includes("userRatings")) {
    return { data: { userRatings: mine ? { pageInfo: lastPage, edges: RATINGS.map(([t, value, date]) => ({ node: { title: t, userRating: { value, date } } })) } : null } };
  }
  if (query.includes("CHECK_INS")) {
    return { data: { list: mine ? { titleListItemSearch: { pageInfo: lastPage, edges: CHECK_INS.map(([t, date]) => ({ node: { createdDate: date }, listItem: t })) } } : null } };
  }
  if (query.includes("WATCH_LIST")) {
    return { data: { list: mine ? { titleListItemSearch: { total: WATCHLIST.length, pageInfo: lastPage, edges: WATCHLIST.map((t) => ({ listItem: t })) } } : null } };
  }
  return { data: { list: null } };
}

type Row = [number, string, number];
const MOVIES: Row[] = [
  [438631, "Dune", 2021], [949, "Heat", 1995], [27205, "Inception", 2010], [157336, "Interstellar", 2014], [329865, "Arrival", 2016], [496243, "Parasite", 2019],
  [155, "The Dark Knight", 2008], [807, "Se7en", 1995], [150540, "Inside Out", 2015], [210479, "Locke", 2013], [872585, "Oppenheimer", 2023], [603, "The Matrix", 1999],
];
const SHOWS: Row[] = [[1396, "Breaking Bad", 2008], [57243, "Doctor Who", 2005], [95396, "Severance", 2022], [136315, "The Bear", 2022], [82728, "Bluey", 2018], [126308, "Shōgun", 2024]];
const CHANGES = [3, 0, -1, 5, 0, -2, 1, 0, 0, -4, 2, 0];
const mdbRow = (mediatype: "movie" | "show", zeroBased: boolean) => ([id, name, year]: Row, i: number) => ({
  id, mediatype, ids: { tmdb: id }, title: name, release_year: year, adult: 0, poster: null, rank: zeroBased ? i : i + 1, rank_change: CHANGES[i % CHANGES.length],
});
const POPULAR = [
  { id: 9001, user_name: "fakecurator", name: "Modern Classics", mediatype: "movie", items: 12, likes: 420, description: "Films that hold up.", private: false },
  { id: 9002, user_name: "fakecurator", name: "Comfort TV", mediatype: "show", items: 6, likes: 99, description: "", private: false },
  { id: 9003, user_name: "fakecurator", name: "Latest 4K REMUX Releases", mediatype: "movie", items: 30, likes: 50, private: false },
  { id: 9004, user_name: "fakecurator", name: "Hidden", mediatype: "movie", items: 3, private: true },
];
const CURATED = [{ id: 9005, user_name: "mdblist", name: "Mind-Benders", mediatype: "", items: 5, likes: 12, description: "Movies and shows that twist.", private: false }];
const LIST_ITEMS: Record<number, unknown[]> = {
  9001: MOVIES.map(mdbRow("movie", false)),
  9002: SHOWS.map(mdbRow("show", false)),
  9005: [...[MOVIES[2], MOVIES[3], MOVIES[4]].map(mdbRow("movie", false)), ...[SHOWS[2], SHOWS[1]].map(mdbRow("show", false))],
};

function mdbAnswer(url: URL): Response {
  if (url.searchParams.get("apikey") !== FAKE_MDBLIST_KEY) return json({ error: "Invalid API key" }, 401);
  const chart = /^\/lists\/official\/([a-z-]+)\/items$/.exec(url.pathname);
  if (chart) {
    const zeroBased = chart[1] === "most-watched-week";
    return json({ movies: MOVIES.map(mdbRow("movie", zeroBased)), shows: SHOWS.map(mdbRow("show", zeroBased)) });
  }
  if (url.pathname === "/lists/top") return json(POPULAR);
  if (url.pathname === "/lists/curated") return json(CURATED);
  const list = /^\/lists\/(\d+)\/items$/.exec(url.pathname);
  if (list) {
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const limit = Number(url.searchParams.get("limit") ?? 60);
    return json((LIST_ITEMS[Number(list[1])] ?? []).slice(offset, offset + limit));
  }
  return json({ error: "Not found" }, 404);
}

export const ownsDiscovery = (url: URL, origin?: string) =>
  url.hostname === "api.mdblist.com" || (origin !== undefined && url.origin === origin && url.pathname === "/proxy/imdb/");

export async function handleDiscovery(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.hostname === "api.mdblist.com") return request.method === "GET" ? mdbAnswer(url) : json({ error: "Method not allowed" }, 405);
  const body = (await request.json().catch(() => ({}))) as { query?: string };
  return json(imdbAnswer(body.query ?? ""));
}
```

`src/dev/fakePutio.ts`:

- **The header comment:** add "Sam has a fake IMDb (ratings, check-ins, watchlist); MDBList answers made-up charts
  and lists to the fake key."
- **`SavedState`:** `version: 3` (also in `serialize` and in `restore`'s check). The new seed then replaces old fake
  data.
- **`owns`:**

```ts
  static owns(url: URL, origin?: string): boolean {
    if (url.hostname === DOWNLOAD_HOST || url.hostname === "put.io" || url.hostname.endsWith(".put.io")) return true;
    // IMDb (through the app's proxy) and MDBList: fake answers, so no real account or key is used.
    if (ownsDiscovery(url, origin)) return true;
    // The dev source proxy would send the fake token on to api.put.io.
    return origin !== undefined && url.origin === origin && url.pathname.startsWith("/proxy/source/");
  }
```

- **`handle`**, first line after `const url = …`:

```ts
    if (url.hostname === "api.mdblist.com" || url.pathname === "/proxy/imdb/") return handleDiscovery(request);
```

- **`seedProfiles`:**

```ts
  const sam: Profile = { ...make(FAKE_PROFILE_IDS.sam, "Sam", "film", false), imdbLink: FAKE_IMDB_LINK, imdbLinkAt: now };
```

  and update its comment: "Sam (film, with the fake IMDb)".
- **`installFakePutio`**, after `window.fetch = …`:

```ts
  // MDBList's rows need a key: the fake one, which only the fake MDBList accepts.
  if (!loadSettings().mdblistKey) updateSettings({ mdblistKey: FAKE_MDBLIST_KEY });
```

  The console line ends with: ` Sam has a fake IMDb; MDBList's rows use made-up charts.`
- Import `FAKE_IMDB_LINK`, `FAKE_MDBLIST_KEY`, `handleDiscovery` and `ownsDiscovery` from `./fakeDiscovery`, and
  `loadSettings` and `updateSettings` from `../lib/settings` if they aren't imported yet.

**Docs.** Keep each file's tone, and never write the word "torrent", Letterboxd or "Where to Watch".

- **`docs/FEATURES.md`:**
  - **Home and browsing:** replace "**Surprise me** card right under it." with "**Can't decide?**: two cards,
    **Surprise Me** (something new for a mood) and **Blast from the Past** (a favorite you've watched)."
  - **The Movies/TV bullets:** add, in order:
    - "**New to Stream** (movies out to stream or buy in your region in the last 45 days) / **New Episodes This
      Week**";
    - "**Top 10 on Streaming Today**, **Trending** and **Most Anticipated** from MDBList, with how each title moved";
    - "**Lists**: MDBList's charts and most liked lists, each with its own page".
    - Say the MDBList rows need your own free MDBList key (Settings → Connected Services).
  - **Surprise Me:** rewrite the bullets:
    - it skips what you've watched here, marked watched, rated, or rated or checked into on IMDb;
    - **Seen it** on the pick and on each alternative;
    - **Shuffle** in the corner;
    - the IMDb note when ratings are private or the link is a list.
  - **New section "Blast from the Past":**
    - picks from what you've watched to the end (IMDb ratings and check-ins, and what you played here);
    - favorites first (rated 7 or more, not seen in the last year);
    - the "You rated it 8 in 2021" note;
    - **Watch Again**.
  - **IMDb Watchlist → "IMDb":**
    - your public ratings and check-ins are read too, every 15 minutes while the tab is open;
    - Settings shows Watched, Rated and Last synced, with **Sync Now**;
    - title pages show "★ 8 on IMDb" when you haven't rated the title here;
    - Kids profiles never read IMDb.
  - **Not in the web version:** keep "MDBList ratings", and add "a built-in MDBList key" and "iCloud My List".
- **`docs/ARCHITECTURE.md`:**
  - **`src/api`:** `imdbHistory.ts` (ratings and check-ins through the IMDb proxy target) and `mdblist.ts` (MDBList,
    called directly: it allows any site, and the key travels in the address like native's).
  - **`src/lib`:**
    - `watchHistory/` (`watched`, `played`, `store`, `sync`, `useWatched`);
    - `imdbRatings.ts`, `imdbSync.ts`, `mdbLists.ts`, `posterRetry.ts`;
    - `surprise.ts` (now with Blast and refilter).
  - **Pages:** `Browse.tsx` (lazy), `MDBListPages.tsx` (lazy), and Surprise lazy.
  - **The proxy:** the `imdb` target now carries the history queries too, with no new host.
  - **Caching table:**
    - `pc.watchHistory.v1` (15 min, cleared at sign-out);
    - `pc.imdbRatings.v1`;
    - `pc.lists.mdb.*` (3 h);
    - `pc.lists.imdbArtworkAt.v1` (weekly).
- **`docs/DEVELOPMENT.md`, "Fake put.io":**
  - Sam has the fake IMDb, and his Settings → IMDb shows 9 movies · 2 shows. This is the expected count if TMDB
    matches every fake title. If it doesn't, write what you see.
  - MDBList answers with the fake key that fake mode saves.
  - Old fake data from before this part is seeded again, because the saved version moved to 3.
- **`README.md`:**
  - In the "Why" paragraph, add: "Surprise Me skips what you've already seen (here or on IMDb), Blast from the Past
    brings back a favorite, and Movies and TV show what's new to stream and MDBList's charts."
  - Update the Surprise Me tile's text to: "Pick Movies or Series and a mood and get a well-rated pick you haven't
    seen, or a favorite from your past."

- [ ] **Step 4: Run** `npx vitest run src/dev`. Expected: PASS. Then `npm test`.
- [ ] **Step 5: Final checks.**

```bash
npm test
npx tsc -b
npm run build
npm run check:names
git checkout tsconfig.tsbuildinfo
ls -l dist/assets/index-*.js                                  # the largest must be under 500 000 bytes
grep -rni "torrent\|letterboxd\|where to watch" README.md docs/FEATURES.md src --include=*.tsx --include=*.md   # no output
grep -c "api.mdblist.com" dist/assets/index-*.js              # 0: the MDBList client isn't in first load
grep -rln "api.mdblist.com" dist/assets | head                # only lazy chunks (Browse, MDBListPages, Settings)
```

The second `grep` covers user-facing files (`.tsx` and docs). The rip filter's pattern in `src/lib/mdbLists.ts` is
code, not text anyone sees, and `.ts` files aren't in that grep.

- [ ] **Step 6: Visual checklist in fake mode.** Run `VITE_FAKE_PUTIO=1 npm run dev` and open
  <http://localhost:5174>. Check at a desktop width and at 390 px. Write down anything that differs; don't fix it
  silently.
  1. **Home** (Alex): "Can't decide?" with two cards side by side, stacked at 390 px. Each opens its page.
  2. **Surprise Me** (Alex): Heat (started in the seed) never comes up for Movies → Anything.
     - **Seen it** on the pick swaps to the next title.
     - The eye on an alternative removes it, and another fills in.
     - Shuffle stays at the bottom right, and Space still shuffles.
  3. **Blast from the Past** (Alex): "Nothing watched yet", with the explanation.
  4. **Switch to Sam**, then Settings → IMDb:
     - "Watched" counts (about 9 movies · 2 shows), "Rated 8 of 11", and "Last synced Just now".
     - **Sync Now** turns to "Syncing…" and back.
  5. **Surprise Me as Sam:** Interstellar, Heat, Locke and the other rated or checked-in titles never come up.
     - **Blast** picks a rated favorite (Heat or The Dark Knight for Anything) with "You rated it 9 in 2018".
     - "Watch Again" shows.
     - Thrill → The Dark Knight or Heat.
  6. **A title page as Sam** (Locke): "★ 8 on IMDb". Rate it 6, and it shows "★ 6 Your rating" instead.
  7. **Movies:**
     - New to Stream (real TMDB) sits after Recently Added.
     - Then Latest, then "Top 10 on Streaming Today" with big ranks and ▲/▼ badges and the JustWatch credit line.
     - Then Trending with "See all", Top 250, Most Anticipated, the TMDB rows, and **Lists** at the end ("Modern
       Classics", no REMUX list).
     - TV shows "New Episodes This Week" and the show charts.
  8. **MDBList pages:** "See all lists" leads to Movie Lists, with the Charts, Popular Lists and Curated sections.
     - A chart page shows "MDBLIST CHART", "Movies · From MDBList" and a ranked grid.
     - "Modern Classics" opens with "by fakecurator · 12 titles" and its titles, then "From MDBList".
  9. **Mia** (Kids, PIN 1234 to leave): no IMDb rows or stats, and no "★ on IMDb".
     - Surprise and Blast still work from her own plays.
     - MDBList rows show only titles rated for her age.
  10. **Settings → Connected Services:** MDBList is "Connected", and Remove hides the rows. Pasting `wrong` and
      pressing Save shows "Checking…", then "MDBList didn't accept that key."
  11. **Sign out** (in fake mode): then `pc.watchHistory.v1` and `pc.imdbRatings.v1` are gone from `localStorage`
      (DevTools → Application).

- [ ] **Step 7: Commit.**

```bash
git add -A src README.md docs && git commit -m "Fake IMDb and MDBList for fake mode; docs for discovery

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## Self-review

### Spec coverage

| Spec section | Task |
|---|---|
| §1/§2 IMDb history client through `/proxy/imdb/`, retry, merge, not-watchable | T1 |
| `CatalogItem.genreIDs`, `tmdb.findByIMDb`, `tmdb.item`; genres never saved in profiles | T1 |
| `WatchedTitle`, merge, stats texts (Watched, Rated, Last synced) | T2 |
| Played here (≥ 30 s or watched; episode → show; lastSeen fallback) and seen marks not in the library | T2 |
| `WatchHistory` store: snapshot `pc.watchHistory.v1`, 15 min, 2000, 7-day misses, details ≤ 100, problems, another user cleared | T3 |
| Ratings index `pc.imdbRatings.v1`; sign-out clears both | T3 |
| Sync every 15 min while visible + on visible; watchlist refreshed when stale; Sync Now forces | T4 |
| Settings → IMDb rows and footer; "★ N on IMDb" | T4 |
| `surpriseSeen`, seen filtering with 3 pages, `present`/reserve, `refilter`, `rollBlast`, notes | T5 |
| Seen it marks (`t:`/`m:`), byte-for-byte fixture, capture carries it; Recently Added once per title | T6 |
| Surprise page lazy, history wait (3 s), refilter, Seen it on pick and alternatives, Shuffle in the corner, history note | T7 |
| Blast route and copy, 120 s wait, Home's two cards | T8 |
| New to Stream / New Episodes This Week with the US fallback; Browse lazy and in native's order | T9, T11 |
| MDBList client (CORS direct, key in the address), rules, rip filter (name and summary), key in Connected Services | T10 |
| MDBList rows (top 10 ranked with movement, Trending, Most Anticipated, Lists) | T11 |
| MDBList pages (lists, chart, list; Kids count once complete; "Couldn't load more.") | T12 |
| Watchlist artwork weekly; poster retried once | T13 |
| Fake mode (IMDb, MDBList, Sam's link, version 3), docs, final checks, visual checklist | T14 |
| §8 Not in this part (MDBList ratings, built-in key, Apple-only, Where to Watch, renaming the row) | none (documented in T14's FEATURES.md) |

### Placeholder scan

Every step has real code or an exact command. These "Before writing" greps check names the plan couldn't see
directly. Each one says what to do in either case:

- `myListChanges` (T1);
- `STARTED_SECONDS` (T2);
- `library.subscribe`/`getVersion` as arrow properties (T4);
- `browserRegion`'s type (T9);
- the OpenSubtitles row's layout (T10);
- `.poster` positioning (T11).

The copy in components matches Global Constraints. Three strings were added while planning, and the Global
Constraints list was updated to include them:

- "Couldn't reach MDBList. Try again." (T10);
- "Checking…" (T10);
- "Charts and lists", a Settings group title (T10).

### Type consistency

- `WatchedTitle` (T2) is used by the store (T3), `surpriseSeen` / `rollBlast` / `blastNote` (T5) and `useWatched`
  (T4/T7). The fields are the same everywhere: `title`, `rating?`, `lastSeen?`, `finished`.
- `SeenMark` (T2) is the store's `load`/`titles` second argument (T3), and `runSync`'s `seen()` (T4).
- `SurpriseState` gains `reserve`, `knowsNothing` and `blast` (T5). `initialSurprise` sets all three. The page
  (T7/T8) reads `knowsNothing` through `surpriseText`.
- `imdbRefKey(ref)` is `JSON.stringify(ref)`. It is used by the watchlist query key (T1), the store's `user` (T3) and
  `useIMDbRating` (T3), so the three agree.
- `MDBItem { item, rank?, change? }` (T10) is used by rows (T11), pages (T12) and fake tests (T14).
  `MDBListPage.rows` drives the infinite query's offset (T11).
- `RankedCard`'s `change` takes `RankChangeView` (T11) from `rankChange()`. `Home.tsx` doesn't import
  `mdbLists.ts`: the shape is restated inline, so the first-load chunk doesn't pull it in.
- The storage keys are `pc.watchHistory.v1`, `pc.imdbRatings.v1` and `pc.lists.imdbArtworkAt.v1` in `keys`, and
  `pc.lists.mdb.*` inline, like the other list caches. They appear the same way in the spec §3, T3, T11 and T13.
