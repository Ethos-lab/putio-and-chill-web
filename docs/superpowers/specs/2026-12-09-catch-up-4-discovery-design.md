# Web catch-up, part 4: discovery — design

Date: 2026-12-09 · Status: written without the user. They approved the five-part scope and asked not to be asked.
Section 9 lists the decisions made here.

## Where this fits

This is part 4 of the five-part catch-up:

- Part 1: sources and Get.
- Part 2: profiles, Kids profiles and the PIN.
- Part 3: the player.

Part 4 brings over what native added for finding something to watch:

- **IMDb watch history** (builds 45 and 59). Your public IMDb ratings and check-ins are read next to the watchlist
  every 15 minutes. Settings → IMDb shows the counts, "Last synced" and Sync Now. A title page shows "★ 8 on IMDb"
  when you rated it on IMDb and haven't rated it here.
- **Surprise Me skips what you've seen** (builds 45 and 56). It skips what you've played here, marked watched,
  rated, or rated or checked into on IMDb. "Seen it" on the pick and on each alternative takes a title out. Shuffle
  moves to a fixed corner.
- **Blast from the Past** (builds 45, 47 and 54) picks a favorite you've watched, for a mood. Home's "Can't decide?"
  becomes two cards.
- **New rows on Movies and TV:**
  - New to Stream / New Episodes This Week (build 41).
  - MDBList's charts: Top 10 on Streaming Today, Trending and Most Anticipated (build 34).
  - MDBList's lists, with their pages.
- **Small fixes from build 45:**
  - The IMDb watchlist's posters are looked up again once a week.
  - A poster that fails to load is tried once more.
  - "Recently Added" shows each title once. The web already does this, and a test pins it.

Some things stay out of this part:

- Age ratings were done in part 2.
- Media servers and the welcome flow come in part 5. Home's "Recently Added to put.io" row keeps that name until
  then.
- Apple-only features stay out: AirPlay, tvOS, Duo, widgets, Top Shelf, Control Center, the Mac menu, iCloud My
  List and Ask Chill.

The native code this part follows (`chill-ipad`, read-only):

- `AMDBCore/Sources/AMDBCore/Ratings/IMDbWatchHistory.swift` (the IMDb client)
- `AMDBCore/Sources/AMDBCore/Charts/MDBListClient.swift`
- `AMDBCore/Sources/AMDBKit/`:
  - `WatchHistory.swift`
  - `LibraryIndex+Played.swift`
  - `AppModel+Surprise.swift`
  - `Discovery.swift` (`SurpriseModel`)
  - `MDBLists.swift`
  - `NewReleases.swift`
  - `IMDbWatchlist.swift` (artwork refresh)
- The screens:
  - `App/iOS/Discovery/SurprisePage.swift`
  - `App/iOS/Home/HomeView.swift` (`SurpriseCard`)
  - `BrowseView.swift`
  - `MDBListViews.swift`
  - `RatingCard.swift` (`YourRatingLine`)
  - Settings' IMDb and MDBList sections
- Tests:
  - `WatchHistoryTests`
  - `PlayedTitlesTests`
  - `SurpriseSeenTests`
  - `DiscoveryTests`
  - `MDBListClientTests`
  - `MDBListsTests`
  - `IMDbWatchlistClientTests` (history fixtures)

## 1. What native does

### IMDb watch history

**The client.** `IMDbWatchlistClient.watchHistory(ref, limit: 5000)`:

- A list link (`ls…`) names no user, so it returns nothing and makes no request. A profile link is first looked up
  to its user id.
- **Ratings** come from `{ userRatings(first: 250, userId: "ur…", after: …) { pageInfo { hasNextPage endCursor }
  edges { node { title { … } userRating { value date } } } } }`.
  - No `userRatings` in the answer means the ratings are private (`ratingsArePrivate`).
  - The check-ins are still read when the ratings are private.
- **Check-ins** come from `{ list: predefinedList(classType: CHECK_INS, userId: "ur…") { titleListItemSearch(first:
  250, after: …) { pageInfo { … } edges { node { createdDate } listItem: title { … } } } } }`.
  - If the check-ins fail, they count as empty.
- The title fields are `id titleText { text } titleType { id } releaseYear { year } series { series { id titleText {
  text } titleType { id } releaseYear { year } } }`.
- An episode stands for its show, without the episode's rating.
- Pages are read until there is no next page or `limit` is reached.
- When IMDb answers `isRetryable`, the request is sent once more after 1 s.
- **Merging** gives one entry per IMDb id:
  - The rating is the first one found.
  - The date is the latest date of anything about the title.
  - These types are dropped: `videoGame`, `musicVideo`, `podcastSeries`, `podcastEpisode` and `tvEpisode`.
  - The result is sorted newest first. Undated entries go last.

**`WatchHistory`** (AMDBKit) is the app's store:

- **Configure.** Another IMDb user's saved history is cleared, never shown.
- **`load(played:force:)`:**
  1. Looks up the genres of played titles that lack them, at most 100 a load.
  2. With a list link, sets a problem and reads nothing from IMDb.
  3. Reads IMDb when the last read is over 15 minutes old, or when forced.
  4. On a failure, keeps the old numbers and sets `lastSyncFailed`.
  5. Private ratings set a problem too.
  6. Maps the 2000 newest titles to TMDB by IMDb id (`find`), 6 at a time, checking the kind. A title TMDB doesn't
     have is tried again after 7 days.
  7. Saves a snapshot `{user, imdb, loadedAt, problem, known, misses}` in `watch-history.json`. With it, the history
     is there offline and at launch.
- **`titles(played:seen:)`** merges three sources into `WatchedTitle {title, rating, lastSeen, finished}`, one per
  `kind-tmdb`:
  - what was played here;
  - what was marked seen;
  - what IMDb knows.
- **`stats`** gives `IMDbWatchStats {movies, shows, rated}`.
  - `watchedText` is "12 movies · 3 shows", "1 movie", or "None yet".
  - `ratedText` is "9 of 15".
  - `lastSyncedText` is one of:
    - "Syncing…"
    - "Just now"
    - "N min ago"
    - "N h ago"
    - a date
    - "Couldn't reach IMDb", or "Couldn't reach IMDb (last: …)"
    - "Not yet"
- **The problems** (copy, verbatim):
  - Private ratings: "Your IMDb ratings are private, so only your check-ins count. Make them public on imdb.com so
    Surprise Me skips what you've rated."
  - A list link: "A list link doesn't say what you've watched. Connect your IMDb profile link instead, so Surprise
    Me skips what you've rated."
- `rating(for:)` gives the IMDb rating, 1–10, of a TMDB title.

**`AppModel.syncIMDb(force:)`:**

- Reads the watchlist and the history every 15 minutes and when the app comes back.
- Sync Now forces both reads.
- Kids profiles have no IMDb link, so IMDb is never read for them.

**Settings → IMDb** shows these rows:

- "IMDb Watchlist" with N titles
- the problem, if there is one
- "Watched"
- "Rated", only when it is above 0
- "Last synced"
- "Sync Now", disabled while reading
- "Disconnect IMDb"

The footer adds: "Your public ratings and check-ins tell Surprise me what you've watched, and Blast from the past
picks from them. The app only reads."

**The title page** (`YourRatingLine`) shows your own rating when there is one. Otherwise it shows "★ N on IMDb",
with the accessibility label "Your IMDb rating, N out of 10".

### What counts as played here (`LibraryIndex+Played`)

- **`playedTitles`** covers matched files that were watched, or started (resume position ≥ 30 s).
  - `finished` is true when the file is watched.
  - `lastSeen` is the position's `watchedAt`, else the file's put.io creation date.
  - An episode stands for its show.
  - Titles are merged per `kind-tmdb`:
    - `finished` is true if any file is finished.
    - `lastSeen` is the latest.
- **`seenTitlesNotInLibrary`** covers watched marks (`m:`, `e:`, `t:`) whose title has no file here. `lastSeen` is
  the mark's time.

### Surprise Me (`SurpriseModel`, `AppModel+Surprise`)

- **`surpriseSeen()`** is the union of three sets:
  - the watched titles' ids;
  - watched marks, parsed to `kind-tmdb` (an episode's mark counts for its show);
  - rated titles that have a value.
- **`rollSurprise`:**
  1. Reads page 1 and drops the seen titles.
  2. Tries up to 3 random pages among the first ten until one has an unseen title.
  3. Narrows the pool with `admit` (Kids).
  4. Calls `present`.
- **`present(items, more)`:**
  - Avoids recent picks while others are left.
  - Picks one title.
  - The alternatives are a sample of up to 6 of the other candidates that have a backdrop, topped up from `more`.
  - `reserve` is every title not shown.
- **`refilter(seen)`** runs when what counts as seen changes (Surprise only):
  - A seen pick is replaced by the first alternative, else by the reserve. With nothing left, the state is empty.
  - Seen alternatives are dropped and topped up from the reserve, using only titles with a backdrop.
- **`markSeen(item)`** writes the mark `t:<tmdb>` for a show and `m:<tmdb>` for a movie. It goes through
  `library.markTitleSeen`, so it syncs with the profile.
- **The first roll** waits up to 3 s for a history read that is already running.

### Blast from the Past (`rollBlast`)

- The pool is the finished watched titles of the kind.
- Nothing finished at all means `knowsNothing`.
- The mood's genres filter the pool into `matching`.
- The favorites are the matching titles rated 7 or more (or unrated) and last seen over a year ago (or never
  dated).
- The pick comes from the favorites if there are any, else from `matching`. `more` is `matching`.
- `admit` applies, then `present`.
- A Blast pick is never refiltered.
- The note under the pick is one of:
  - "You rated it N in YYYY"
  - "You rated it N"
  - "You watched it in YYYY"
  - "You've seen it"
- If Blast knew nothing and the history is still loading, it waits (up to 120 s) and rolls again.

### The Surprise screen

- **Eyebrow:** "SURPRISE ME" or "BLAST FROM THE PAST".
- **Pick label:** "TONIGHT'S PICK · {emoji} {MOOD}" or "FROM YOUR PAST · {emoji} {MOOD}".
- **Note:** the Blast note, with a clock icon.
- **Buttons:**
  - "Watch This" or "Watch Again".
  - "Seen it", with an eye icon. It is not on Blast.
- **Shuffle** sits in a fixed bottom-trailing corner, under "Not feeling it?".
- **Empty titles:**
  - "Nothing matched that mood"
  - "Nothing watched yet"
  - "Nothing you've watched fits that mood"
- **Empty detail:**
  - "Try another mood or switch between movies and series."
  - When Blast knows nothing: "Blast from the past picks from what you've watched: your IMDb ratings and check-ins
    (connect your IMDb profile in Settings, with ratings public) and what you've played here."
- **History note:** the history problem shows under the moods, on Surprise only.

**Home** shows "Can't decide?" with two cards:

- "Surprise Me" — "Pick a mood. Get a great movie or series." (dice icon)
- "Blast from the Past" — "Pick a mood. Watch a favorite again." (clock with an arrow)

The cards sit side by side when they fit, and stack on a phone.

### New to Stream / New Episodes This Week (`NewReleases.swift`)

- **TV:** `discover/tv` with `air_date.gte` = today − 7, `air_date.lte` = today, `sort_by=popularity.desc`,
  `without_genres=10767|10763|10764|10766` and `vote_count.gte=10`.
- **Movies:** `discover/movie` with `with_release_type=4|5`, `region` = the device region, `release_date.gte` =
  today − 45, `release_date.lte` = today, `sort_by=release_date.desc` and `vote_count.gte=10`.
  - An empty first page outside the US is asked again for the US.

### MDBList

**`MDBListClient`** calls `https://api.mdblist.com`. The query items are sorted, and `apikey` goes last.

- **Charts:**
  - The charts are:

    | Chart id | Title |
    |---|---|
    | `justwatch-streaming-charts` | "Top 10 on Streaming Today" |
    | `trending` | "Trending" |
    | `most-watched-week` | "Most Watched This Week" |
    | `anticipated` | "Most Anticipated" |
    | `popular` | "Popular" |
    | `moviemeter` | "IMDb MovieMeter" |
    | `most-watched` | "Most Watched This Year" |
    | `streaming-charts` | "Streaming Charts" |

  - Each chart is read from `GET /lists/official/{chart}/items?append_to_response=poster&limit={size×2}`. The size
    is 10 for the top 10 and 100 for the others.
  - The answer has `movies` and `shows`.
  - If any rank is 0, every rank moves up by 1.
  - Kept titles have `ids.tmdb > 0`, a `mediatype` of `movie` or `show`, and `adult != 1`.
  - `poster` is a TMDB address, of which only the path is kept.
  - `rank_change` is the change since the last chart.
- **Lists:**
  - `GET /lists/top` and `GET /lists/curated` give `{id, name, user_name, mediatype, items, likes, description,
    private}`. Private and nameless lists are dropped.
  - `GET /lists/{id}/items?append_to_response=poster&limit&offset&unified=true` gives one list's titles.
    `hasMore = rows ≥ limit`.
- **Credit:** "Daily US chart from JustWatch, via MDBList" for the top 10, else "From MDBList".

**`MDBLists`:**

- Row charts: streamingTop10, trending, anticipated.
- Page charts: mostWatchedWeek, popular, moviemeter, mostWatched, streamingCharts.
- Data is cached for 3 hours.
- `lists(for:)` keeps lists of the kind, or of no kind, that have a count above 0.
- The App Store build drops lists about rips. They match
  `\b(remux|rips?|torrents?|web-?dl|blu-?ray|bdrip|p7|fel|dolby vision|4k releases?)\b`, case-insensitive.
- A list page loads 60 at a time, and the offset counts MDBList rows.

**Browse order:**

1. New in Your Library
2. New to Stream / New Episodes This Week
3. Latest
4. Top 10 on Streaming Today
5. Trending
6. Top 250
7. Most Anticipated
8. Popular, the curated rows, Top Rated and the genres
9. Lists

**The views:**

- **A chart row:**
  - "See all" shows when there are more than 10 titles. Its accessibility label is "See all {title}".
  - The row shows the first 20 titles.
  - The top 10 is ranked, with a big numeral.
  - The rank change shows as "▲N" (green, "Up N") or "▼N" (red, "Down N"), and nothing at 0.
  - Each item's label is "Number N, Title".
  - The credit sits under the row.
- **The "Lists" row:**
  - "See all" has the accessibility label "See all lists".
  - First come the page charts, as "Chart · updated daily".
  - Then come the first 10 popular and the first 10 curated lists, each once, as "by owner · N titles".
  - The credit is "Lists from MDBList".
- **The pages:**
  - **Lists:** "MDBLIST", "Movie Lists" or "TV Lists". The sections are Charts (all 8), Popular Lists and Curated.
    The failure text is "Couldn't load MDBList's lists.".
  - **A chart:** "MDBLIST CHART", then "Movies · {credit}" (or "Series · {credit}"), then a ranked grid.
  - **A list:**
    - "MDBLIST", then the name and "by owner · N titles".
    - In Kids, only the count shows, and only once the list is fully loaded.
    - Then the summary and the grid.
    - A failed page shows "Couldn't load more." with "Try Again".
    - An empty list shows "Nothing in this list yet.".
    - The credit is "From MDBList".

**The key:**

- It is kept in the keychain (`mdblist`), synced by iCloud Keychain. It is not in the profile file, so profiles
  share it.
- The App Store build can carry a built-in key ("Built in").
- Otherwise the person pastes their own key in Settings. It is checked with a cheap call before it's saved.

### The watchlist's artwork (build 45)

- Once a week, the saved watchlist titles are looked up again, 4 at a time, if they came out in the last year or
  have no poster.
- A failed lookup keeps the saved match.
- A poster that fails to load is tried once more.

## 2. The web design

### Modules

**New files:**

| File | Job | Loaded |
|---|---|---|
| `src/api/imdbHistory.ts` | The IMDb ratings and check-ins client (port of `watchHistory`), through `/proxy/imdb/` | lazy |
| `src/lib/watchHistory/watched.ts` | `WatchedTitle`, `mergeWatched`, `combineWatched`, `IMDbWatchStats` and the three texts | lazy |
| `src/lib/watchHistory/played.ts` | `playedTitles(lib)` and `seenTitlesNotInLibrary(lib)` | lazy |
| `src/lib/watchHistory/store.ts` | `WatchHistory` (port of AMDBKit `WatchHistory`): the snapshot, load, stats and rating; the `watchHistory` singleton | lazy |
| `src/lib/watchHistory/sync.ts` | `syncIMDb(link, force, queryClient)`: the history load plus the watchlist refresh | lazy |
| `src/lib/watchHistory/useWatched.ts` | `useWatched()`: watched titles, the seen set and the history's state, for Surprise and Settings | lazy |
| `src/lib/imdbSync.ts` | `useIMDbSync()` in `Routed`: the 15-minute timer and the visibility hook; it dynamic-imports `sync.ts` | first load, tiny |
| `src/lib/imdbRatings.ts` | The IMDb ratings index (`pc.imdbRatings.v1`) and `useIMDbRating(kind, tmdbID)` for the title page | first load, tiny |
| `src/api/mdblist.ts` | The MDBList client (charts, lists, list items, key check) | lazy |
| `src/lib/mdbLists.ts` | Chart titles, credits, row and page charts, `listsFor(kind)` and the rip filter | lazy |
| `src/api/lists/mdbQueries.ts` | TanStack Query hooks for MDBList (3 h, saved) | lazy |
| `src/components/MDBRows.tsx` | The chart shelf (ranked, with change), the lists shelf and `RankChange` | lazy |
| `src/pages/MDBListPages.tsx` | `/mdblist/:kind`, `/mdblist/chart/:kind/:chart` and `/mdblist/list/:id` | lazy |
| `src/pages/Browse.tsx` | Movies and TV, moved out of `Home.tsx` so it can load lazily | lazy |
| `src/api/lists/artwork.ts` | The weekly look-up again of recent or posterless watchlist matches | first load, small |
| `src/dev/fakeDiscovery.ts` | Fake-mode answers for IMDb (`/proxy/imdb/`) and `api.mdblist.com` | dev only |
| `src/components/settings/IMDbHistoryRows.tsx` | Settings → IMDb's Watched, Rated, Last synced and Sync Now rows | lazy (inside Settings) |
| `src/lib/posterRetry.ts` | When a failed poster is tried again, and its address | first load, tiny |

**Changed files:**

| File | Change |
|---|---|
| `src/api/tmdb.ts` | `CatalogItem.genreIDs`; `tmdb.findByIMDb(imdbID, kind)` and `tmdb.item(kind, id)` |
| `src/api/lists/imdb.ts` | Exports `imdbPost`, `imdbUserID`, `cleanIMDbID` and `imdbRefKey` for the history client |
| `src/api/lists/tmdbLists.ts` | The `newReleases` spec (`tmdbListID.newReleases(kind)`) with a US fallback |
| `src/lib/surprise.ts` | Seen filtering, `present`, `reserve`, `refilter`, `rollBlast`, `blastNote` and `surpriseSeen` |
| `src/lib/library.ts` | `markTitleSeen(key, at)` |
| `src/pages/Surprise.tsx` | Lazy; `mode: "surprise" \| "blast"`; Seen it; the history wait; Shuffle in a corner; the note |
| `src/pages/Home.tsx` | The two "Can't decide?" cards; `Browse` moves out; the shelves Browse uses stay exported |
| `src/pages/ListPage.tsx` | Exports `Heading`, `Status`, `MoreButton` and `KIDS_AUTO_PAGES` |
| `src/pages/Title.tsx` | "★ N on IMDb" when there is no rating of your own |
| `src/components/Cards.tsx` | `Poster` tries a failed image once more |
| `src/components/Shelf.tsx` | `seeAllLabel`, for "See all {title}" and "See all lists" |
| `src/api/lists/titles.ts` | `lookUpTitle` and `replaceMatch` for the artwork refresh |
| `src/api/lists/queries.ts` | `imdbRefKey`; exports `saved`/`save`; the artwork refresh after a watchlist read |
| `src/components/Icons.tsx` | `EyeIcon` and `HistoryIcon` (a clock with an arrow) |
| `src/components/settings/Pages.tsx` | IMDb: the stats rows, Sync Now and the problem; Connected Services: MDBList |
| `src/components/settings/Controls.tsx` | `AsyncSaveField` (checks before saving) |
| `src/pages/Settings.tsx` | The Connected Services count includes MDBList |
| `src/lib/settings.ts` | `mdblistKey: string \| null` |
| `src/lib/storage.ts` | New keys |
| `src/lib/signOut.ts` | Clears the watch history and the IMDb ratings index |
| `src/App.tsx` | Lazy `Browse`, `Surprise` and `MDBListPages`; `/blast`; the `/mdblist/*` routes; `useIMDbSync()` |
| `src/dev/fakePutio.ts` | `owns` covers the fake discovery hosts; Sam's IMDb link; the fake MDBList key; state version 3 |
| `src/styles/surprise.css` | The corner Shuffle, the Seen it buttons and the note |
| `src/styles.css` | Home's two cards (first-load CSS, in place of `.surprise`) |
| `src/styles/lists.css` | Rank change and list cards |

### IMDb watch history on the web

**The client** (`src/api/imdbHistory.ts`) is a straight port.

- It posts through the existing `/proxy/imdb/` target, with the same fixed host and headers the watchlist uses. No
  new proxy target is added.
- In `imdb.ts`, the private `post`, `userID` (the profile → user id lookup) and `clean` become the exports
  `imdbPost`, `imdbUserID` and `cleanIMDbID`. A new `imdbRefKey(ref)` (`JSON.stringify(ref)`, the watchlist's query
  key today) names an IMDb user or list everywhere.
- For tests, the client takes `send` (the POST) and `wait` (the 1 s retry pause). No test calls `fetch`.

```ts
export interface IMDbWatchedTitle { imdbID: string; title: string; type?: string; year?: number; rating?: number; date?: number }
export interface IMDbWatchHistory { titles: IMDbWatchedTitle[]; ratingsArePrivate: boolean }
export async function imdbWatchHistory(ref: IMDbListRef, options?: { limit?: number; send?: IMDbSend; wait?: (ms: number) => Promise<void>; lookUpUser?: (profileID: string) => Promise<string> }): Promise<IMDbWatchHistory>;
export function mergeIMDbWatched(entries: IMDbWatchedTitle[]): IMDbWatchedTitle[];
```

- A title is a show when `isShowType(type)`, using the web's existing rule. That rule also treats `tvSpecial` and
  `tvShort` as movies, and the watchlist already reads them that way.
- Dates are milliseconds (`Date.parse`).

**The store** (`src/lib/watchHistory/store.ts`) is a class with injected dependencies, so tests use fakes.

```ts
interface WatchHistoryDeps {
  read(ref: IMDbListRef): Promise<IMDbWatchHistory>;
  findByIMDb(imdbID: string, kind: MediaKind): Promise<CatalogItem | undefined>; // throws when TMDB can't be reached
  details(kind: MediaKind, tmdbID: number): Promise<CatalogItem | undefined>;   // throws when TMDB can't be reached
  now(): number;
}
```

The snapshot is saved in `localStorage` under `pc.watchHistory.v1`:

```json
{
  "version": 1,
  "user": "watchlist:ur7000001",
  "imdb": [{"imdbID": "tt2692904", "title": "Locke", "type": "movie", "year": 2013, "rating": 8, "date": 1683280800000}],
  "loadedAt": 1797000000000,
  "lastSyncFailed": false,
  "problem": "private",
  "known": {"tt2692904": {"tmdbID": 210479, "kind": "movie", "title": "Locke", "year": 2013, "posterPath": "/a.jpg", "backdropPath": "/b.jpg", "genreIDs": [18]}},
  "misses": {"tt0000001": 1797000000000},
  "details": {"movie-949": {"tmdbID": 949, "kind": "movie", "title": "Heat", "year": 1995, "genreIDs": [80, 18, 53]}}
}
```

- **`user`** is `refKey(ref)`. `configure(link)` with a different `user` drops the snapshot, so "another user's
  isn't shown".
- **`imdb`** keeps the 2000 newest titles.
- **`known`** keeps only the ids in `imdb`.
- **`misses`** are kept for 7 days.
- **`details`** holds the TMDB facts (title, art and genres) of titles that came from the library or from marks. It
  is filled 100 a load and kept for the ids still in use.
- **`problem`** is `"private" | "list" | undefined`. The copy is in §1.

**Load order.** `load(played, seen, {force})`:

1. Fill `details` for played or seen titles without genres. At most 100 a load, 6 at a time. A failure is skipped
   and tried next load.
2. No link: no IMDb, no problem, stop.
3. A list link: `problem = "list"`, no IMDb, save, stop.
4. Not forced and read under 15 minutes ago: stop.
5. Read IMDb. On a failure, `lastSyncFailed = true` and the old titles stay.
6. Set `problem` to `"private"` or nothing. Keep the first 2000.
7. Map the unknown ids with `findByIMDb`, 6 at a time.
   - Found: `known`.
   - Not on TMDB: `misses`. Tried again after 7 days.
   - A thrown error: nothing kept, tried next load.
8. Save and notify.

A second `load` while one runs returns the running one. `whenLoaded(ms)` resolves when the running load ends, or
after `ms`, for Surprise's 3 s wait.

**`titles(played, seen)`** gives `WatchedTitle[]`. It merges three sources per `kind-tmdb`:

- the played titles, with their genres from `details`;
- the seen marks found in `details` (a mark whose title isn't known yet is left out);
- the known IMDb titles: `finished: true`, IMDb's rating, and lastSeen = IMDb's date.

The merge rules:

- `rating` is the first known: IMDb's.
- `lastSeen` is the latest.
- `finished` is true if any source says so.
- The title with a backdrop wins.

**`stats`** counts the known IMDb titles by kind. `rated` counts those with a rating.

**The IMDb ratings index.**

- The store writes `pc.imdbRatings.v1 = {user, ratings: {"movie-210479": 8, …}}` after each load.
- `src/lib/imdbRatings.ts` reads it at first load. It is a few lines, so the title page doesn't load the store.
- `useIMDbRating(kind, tmdbID)` shows the rating only when the index's `user` is the active profile's link key. A
  Kids profile has no link, so it gets nothing.

**Sync.**

- `useIMDbSync()` runs in `Routed`, next to `usePositionChecks`.
- With a link, it runs `syncIMDb` three ways:
  - right away;
  - every 15 minutes while the tab is visible;
  - when the tab becomes visible again.
- `syncIMDb` does three things:
  1. Configures the store with the link.
  2. Loads it with this browser's played titles and seen marks.
  3. Refreshes the watchlist.
     - On a plain run it calls `queryClient.invalidateQueries({ queryKey: ["imdb-list"], stale: true })`, so only
       a watchlist older than its 15-minute `staleTime` is read again.
     - Sync Now forces both the history and the watchlist.
- The module is dynamic-imported, so first load grows only by the hook.
- **Kids:** `applied` already blanks the link, so nothing is read from IMDb. Played titles and marks still count on
  the Surprise page.

**Settings → IMDb.** With a link, the page shows these rows under the existing watchlist row:

- "Watched": `watchedText`
- "Rated": `ratedText`, only when rated > 0
- "Last synced": `lastSyncedText`
- the problem, as a small note
- "Sync Now", a button, disabled while syncing

The footer is the existing one plus: "Your public ratings and check-ins tell Surprise me what you've watched, and
Blast from the past picks from them. The app only reads."

The Settings page is lazy already, so the store is loaded there through `useWatched()`.

**The title page.** `YourRating` gets the IMDb rating. When there is no rating of your own and IMDb has one, it shows
"★ 8 on IMDb" with `aria-label="Your IMDb rating, 8 out of 10"`. Tapping it opens the rating sheet, as "Rate" does
today. Episode rows don't show it, as native.

### Played here, marks and Seen it

- `playedTitles(lib)` follows native's rules (§1). It uses `lib.entries`, `lib.isWatched`, `lib.resumeSeconds`,
  `lib.lastSeen` and `putioDate(entry.createdAt)` as the fallback.
- A file put.io marks watched elsewhere (`start_from` 0 after ≥ 30 s) gets `watchedAt` from part 1's `markAfter`. If
  it has no position time, `lastSeen` falls back to the file's creation date, as native.
- `seenTitlesNotInLibrary(lib)` uses `lib.titleMarks()`, `parseTitleKey` and `lib.entries`.
- `LibraryIndex.markTitleSeen(key, at)` is new. It notes `{watched: true, at}` through the existing `noteMark` and
  `batch`, so the mark goes to `pc.titleMarks.v1` and leaves with the profile's next save. The profile check runs
  every 30 s, the same as native.
  - It accepts only `m:` and `t:` keys. Anything else is ignored.
  - It is a method on the singleton `library` (first load), a few lines.
- The profile file already keeps any `seen` key. A new fixture test (`sara-seen-show.json`) shows that a `t:` mark
  reads and writes back byte for byte.

### Surprise logic (`src/lib/surprise.ts`)

```ts
export interface SurpriseState { pick?: CatalogItem; alternatives: CatalogItem[]; reserve: CatalogItem[]; recent: string[]; empty: boolean; knowsNothing: boolean }
export async function roll(state, loadPage, random?, admit?, seen?: ReadonlySet<string>): Promise<SurpriseState>;
export function present(state, items, more, random?): SurpriseState;
export function refilter(state, seen: ReadonlySet<string>): SurpriseState;
export async function rollBlast(state, watched: WatchedTitle[], mood: Mood, kind: MediaKind, now: number, random?, admit?): Promise<SurpriseState>;
export function blastNote(w: WatchedTitle | undefined): string | undefined;
export function surpriseSeen(watched: WatchedTitle[], marks: Readonly<Record<string, TitleMark>>, ratings: Readonly<Record<string, TitleRating>>): Set<string>;
```

- `roll` keeps its current tests: page 1 tells how many pages there are, and a failed page falls back to page 1.
  With `seen`, it tries up to 3 random pages.
- `choose` is unchanged.
- Blast's year is a calendar year: `new Date(ms).getFullYear()`. Build 47 fixed the native year, which had come out
  a year off near New Year in some time zones.

### The Surprise page

- `src/pages/Surprise.tsx` keeps its structure (ticket, Kids admit, swipe, Space) and gains `mode`. The routes are:
  - `/surprise`: `<Surprise key="surprise" mode="surprise" />`
  - `/blast`: `<Surprise key="blast" mode="blast" />`
- `useWatched()` gives `{watched, seen, loading, problem, whenLoaded}`. Its load is the same as the sync's, without
  forcing, so a fresh history isn't read again.
- **The first roll:**
  - Surprise waits for `whenLoaded(3000)` when a load is running, then rolls with `seen`.
  - Blast with `knowsNothing` while a load runs waits for `whenLoaded(120_000)` and rolls again.
- **Refilter:** an effect on `seen` (a new `Set` when the history, marks or ratings change) applies `refilter` in
  Surprise mode.
- **Seen it on the pick:** a pill with the eye icon, labelled "Seen it", next to My List. It calls
  `library.markTitleSeen(showKey or movie key, Date.now())`. The seen set then changes, and refilter swaps the
  pick.
- **Seen it on an alternative:** the web has no context menu, so each alternative card gets a small round eye
  button in its corner. Its `aria-label` is "Seen it: {title}".
- **Neither Seen it is shown on Blast.**
- **Shuffle** leaves the pick's button row. It becomes a fixed button at the bottom right of the alternatives area,
  under "Not feeling it?", with the dice icon and the caption "Shuffle" (`aria-label="Shuffle"`). On a narrow screen
  it sits at the end of the alternatives row. Space and swipe still shuffle.
- **Copy:** everything as in §1. The Blast note has the history icon.
- The history problem shows under the moods, on Surprise only.

### Home

"Can't decide?" becomes a header with two cards, each a link:

- "Surprise Me" — "Pick a mood. Get a great movie or series." (dice) → `/surprise`
- "Blast from the Past" — "Pick a mood. Watch a favorite again." (history icon) → `/blast`

The CSS lays them out with `grid-template-columns: repeat(auto-fit, minmax(260px, 1fr))`, so they sit side by side
when there's room and stack on a phone.

### Browse

- `Browse` moves to `src/pages/Browse.tsx` and is lazy-loaded. It still imports `CatalogShelf`, `RowSlot`,
  `TmdbShelf`, `ChartShelf`, `LatestShelf` and `Hero` from `Home.tsx`.
- **The new order:**
  1. Hero
  2. Recently Added to put.io
  3. New to Stream / New Episodes This Week
  4. Latest
  5. Top 10 on Streaming Today
  6. Trending
  7. Top 250
  8. Most Anticipated
  9. Popular, the curated rows, Top Rated and the genres
  10. Lists

**New releases.**

- `tmdbListID.newReleases(kind)` = `"new-<kind>"`.
- Its spec has `dated: true` and the query from §1. The region comes from `browserRegion()` (part 2), else `US`.
- It has a `fallback` query (region `US`). The list hook uses it when page 1 is empty and the region isn't US.
- The titles are "New to Stream" (movies) and "New Episodes This Week" (TV).
- The row is a `TmdbShelf`, so Kids filtering and "See all" come for free.

### MDBList on the web

**CORS.** Checked on 2026-12-09 with unauthenticated `curl`:

- `GET https://api.mdblist.com/lists/top` without a key answers 401 with `access-control-allow-origin: *` and
  `cache-control: public, max-age=900`.
- `OPTIONS` answers 405, so a preflight would fail.

The browser calls MDBList directly, with a simple GET: the key goes in `?apikey=`, as native sends it. No
`Authorization` header and no custom header, so no preflight. No proxy is needed.

**The key.**

- AppSettings gains `mdblistKey: string | null`, kept in this browser's `localStorage` like `openSubtitlesKey`.
- It is shared by the profiles here, as native shares it.
- It is not in `PERSONAL_KEYS` and not in the profile file.
- Settings → Connected Services gets a row:
  - "MDBList": "Charts and lists on Movies and TV."
  - The value is "Connected", or a password field "MDBList API key".
  - The field is checked with `GET /lists/top` before it is saved.
  - On failure: "MDBList didn't accept that key." If MDBList can't be reached: "Couldn't reach MDBList. Try
    again."
  - Connected shows "Remove".
- The footer: "MDBList's charts and lists show on Movies and TV with your own free API key from mdblist.com. The key
  stays in this browser."
- The hub's Connected Services count adds 1 for MDBList.
- The web has no built-in key.
- With no key, the MDBList rows don't show, and there is no nag.

**Client** (`src/api/mdblist.ts`):

```ts
export type MDBChart = "justwatch-streaming-charts" | "trending" | "most-watched-week" | "anticipated" | "popular" | "moviemeter" | "most-watched" | "streaming-charts";
export interface MDBItem { item: CatalogItem; rank?: number; change?: number }
export interface MDBList { id: number; name: string; owner: string; kind?: MediaKind; count: number; likes?: number; summary?: string }
export async function mdbChart(key: string, chart: MDBChart, kind: MediaKind, get?: MDBGet): Promise<MDBItem[]>;
export async function mdbPopularLists(key: string, get?: MDBGet): Promise<MDBList[]>;
export async function mdbCuratedLists(key: string, get?: MDBGet): Promise<MDBList[]>;
export async function mdbListItems(key: string, id: number, offset: number, limit?: number, get?: MDBGet): Promise<{ items: MDBItem[]; rows: number; hasMore: boolean }>;
export async function checkMDBListKey(key: string, get?: MDBGet): Promise<boolean>;
```

- `MDBGet` is `(url: string) => Promise<Response>`, `fetch` by default. Tests pass a fake.
- Titles become `CatalogItem`s directly: TMDB id, kind, title, year and the poster path from MDBList. No TMDB lookup
  per title.
- **Errors:**
  - 401 or 403 throws `MDBListKeyError`.
  - 429 throws `MDBListBusyError`.
  - Anything else throws `Error("MDBList <status>")`.

**`src/lib/mdbLists.ts`** holds:

- the chart titles, sizes and credits;
- `ROW_CHARTS` and `PAGE_CHARTS`;
- `isAboutRips(text)`, using native's regular expression;
- `listsFor(kind, popular, curated)`.

`listsFor` keeps lists of the kind or of no kind, with a count above 0, and drops rip lists. The web always drops
rip lists, the App Store behaviour. It checks the name *and* the summary.

**Queries** (`src/api/lists/mdbQueries.ts`):

- `useMDBChart(chart, kind)` and `useMDBLists()` have `staleTime` 3 h. They are saved to `localStorage` with the same
  `saved`/`save` helpers the lists use:
  - `pc.lists.mdb.<chart>.<kind>.v1`
  - `pc.lists.mdb.lists.v1`
- `useMDBListItems(id)` is an infinite query, 60 a page.
- All three are enabled only with a key. A key error stops retries.

**Rows** (`src/components/MDBRows.tsx`):

- **`MDBChartShelf`:**
  - The first 20 titles.
  - Ranked cards: the big numeral is `RankedCard`'s, and it is also used for Top 250.
  - The rank change.
  - "See all" when there are more than 10, to `/mdblist/chart/<kind>/<chart>`.
  - The credit as a small line under the row.
- **`MDBListsShelf`:**
  - List cards: the name, then "Chart · updated daily", or "by owner · N titles".
  - "See all" to `/mdblist/<kind>`.
  - "Lists from MDBList" under the row.
- Both go through `useKids().visibleItems` for the titles.
- A list card has no titles to filter, so Kids sees the lists, and the list page filters what's in them.

**Pages** (`src/pages/MDBListPages.tsx`) are lazy and reuse `Heading`, `Status` and `MoreButton` from
`ListPage.tsx`:

- `/mdblist/:kind`: the lists page.
- `/mdblist/chart/:kind/:chart`: a chart page.
- `/mdblist/list/:id`: a list page.
  - It loads with `MoreButton` (auto-loading, as the other lists do).
  - In Kids, the count shows only once the list is fully loaded.

### Watchlist artwork and the poster retry

- **`src/api/lists/artwork.ts`:**
  - `refreshWatchlistArtwork(titles, now)` runs once a week. The stamp is `pc.lists.imdbArtworkAt.v1`.
  - It looks up again, 4 at a time, the IMDb watchlist titles whose saved match is from the last year (year ≥
    current − 1) or has no poster.
  - A found match replaces the old one in the match cache (`titles.ts` gains `replaceMatch`). A failure keeps the
    old one.
  - `useIMDbWatchlist` calls it after a successful read.
- **`Poster`** tries a failed image once more, after 2 s, with `?retry=1` added. A second failure shows the title
  tile, as today.

### Fake mode

`src/dev/fakeDiscovery.ts`:

- **`fakeIMDb(query)`** answers `POST /proxy/imdb/`:
  - `userProfile`: `ur7000001`.
  - `userRatings`: 8 titles, two of them shows (Doctor Who, Breaking Bad), ratings 6–10.
  - `CHECK_INS`: 4 titles, one an episode of Breaking Bad.
  - `WATCH_LIST`: 6 titles.
  - The titles are real IMDb ids, so the real TMDB matches them: Locke, Interstellar, Doctor Who, Breaking Bad,
    Heat, Arrival, Inside Out, Dune, Se7en, The Dark Knight, Inception and Parasite.
- **`fakeMDBList(url)`** answers `api.mdblist.com`:
  - Only the key `FAKE_MDBLIST_KEY` is accepted. Others get 401.
  - It has charts for movies and shows, ranks with changes (one zero-based chart), two popular lists, one curated
    list, one rip list (to show the filter works) and one private list.
  - The posters are null, so the title tiles show.
  - A list's items page by `offset`.
- **`FakePutio.owns`** covers `api.mdblist.com` and `<origin>/proxy/imdb/`, so nothing reaches the real hosts.
- **`installFakePutio`:**
  - Sets `mdblistKey` to `FAKE_MDBLIST_KEY` when none is set.
  - Prints which profile has IMDb.
- **The seed:**
  - Sam's profile gets `imdbLink: "https://www.imdb.com/user/ur7000001/"`, so Sam shows the stats and the IMDb
    ratings. The saved state version moves 2 → 3, so old fake data is seeded again.
  - Alex has no IMDb, so Surprise uses only what Alex played. Heat has a 1500 s position, so it counts as seen for
    Surprise. Alex has nothing finished, so Blast shows "Nothing watched yet".
  - Mia is Kids, so she has no IMDb.

### Screens and copy (verbatim)

**Home:**

- "Can't decide?"
- "Surprise Me", "Pick a mood. Get a great movie or series."
- "Blast from the Past", "Pick a mood. Watch a favorite again."

**Surprise:**

- **Eyebrows and labels:** "SURPRISE ME", "BLAST FROM THE PAST", "TONIGHT'S PICK · ", "FROM YOUR PAST · ".
- **Buttons:**
  - "Watch This", "Watch Again".
  - "Seen it"; on an alternative, `aria-label` "Seen it: {title}".
  - "Shuffle".
  - "Not feeling it?"
- **Empty titles:** "Nothing matched that mood", "Nothing watched yet", "Nothing you've watched fits that mood".
- **Empty detail:** "Try another mood or switch between movies and series.", "Blast from the past picks from what
  you've watched: your IMDb ratings and check-ins (connect your IMDb profile in Settings, with ratings public) and
  what you've played here."
- **Notes:** "You rated it {N} in {YYYY}", "You rated it {N}", "You watched it in {YYYY}", "You've seen it".
- **Problems:** the two problems in §1.

**Settings → IMDb:**

- **Rows:** "Watched", "Rated", "Last synced", "Sync Now".
- **Texts:**
  - "None yet", "{n} movie(s) · {n} show(s)", "{rated} of {total}".
  - "Syncing…", "Just now", "{n} min ago", "{n} h ago".
  - "Couldn't reach IMDb", "Couldn't reach IMDb (last: {…})", "Not yet".
- **The footer addition** in §2.

**Settings → Connected Services:** the group "Charts and lists", "MDBList", "Charts and lists on Movies and TV.",
"MDBList API key", "MDBList didn't accept that key.", "Couldn't reach MDBList. Try again.", "Checking…" (the Save
button while the key is checked), "Remove", and the footer in §2.

**Title:** "★ {N} on IMDb", with the label "Your IMDb rating, {N} out of 10".

**Browse:**

- Rows: "New to Stream", "New Episodes This Week", "Top 10 on Streaming Today", "Trending", "Most Anticipated",
  "Lists".
- Credits: "Daily US chart from JustWatch, via MDBList", "From MDBList", "Lists from MDBList".
- Cards: "Chart · updated daily", "by {owner} · {n} titles".
- Labels: "See all {title}", "See all lists", "Number {n}, {title}", "Up {n}", "Down {n}".

**MDBList pages:**

- Eyebrows and headings: "MDBLIST", "MDBLIST CHART", "Movie Lists", "TV Lists".
- Section titles: "Charts", "Popular Lists", "Curated".
- Subtitles: "Movies · {credit}", "Series · {credit}".
- Status texts: "Couldn't load MDBList's lists.", "Couldn't load more.", "Try Again", "Nothing in this list yet.",
  "From MDBList".

## 3. Data formats

| What | Where | Format |
|---|---|---|
| Watch history snapshot | `localStorage` `pc.watchHistory.v1` | §2 JSON, `version: 1` |
| IMDb ratings index | `localStorage` `pc.imdbRatings.v1` | `{user: string, ratings: {"<kind>-<tmdb>": 1–10}}` |
| Watchlist artwork stamp | `localStorage` `pc.lists.imdbArtworkAt.v1` | number (ms) |
| MDBList chart | `localStorage` `pc.lists.mdb.<chart>.<kind>.v1` | `{at, data: MDBItem[]}` (the `saved` helper) |
| MDBList lists | `localStorage` `pc.lists.mdb.lists.v1` | `{at, data: {popular: MDBList[], curated: MDBList[]}}` |
| MDBList key | `pc.settings` `mdblistKey` | string or null; shared; never in the profile |
| Seen it | profile file `seen["t:<tmdb>"]` / `seen["m:<tmdb>"]` | `{"watchedAt": ISO}`, native's, canonical JSON |
| `CatalogItem.genreIDs` | in memory, the lists' match cache | `number[]`; older cached matches lack it |

The profile file is unchanged in format. `t:` keys were already read and written. The new fixture proves the bytes
match.

## 4. Things a browser does differently

- **IMDb.** IMDb doesn't allow browser requests from other sites, so the GraphQL calls go through the existing
  fixed-host `/proxy/imdb/` target from part 1. No new host is needed. The proxy's job stays the same: one fixed
  IMDb address, POST only.
- **MDBList.** MDBList allows any origin (`*`) for GET. The key goes in the address, as native sends it. The browser
  calls it directly.
- **TMDB** is direct, as before.
- **Timers.** A tab in the background doesn't sync. The 15-minute timer skips hidden tabs, and `visibilitychange`
  catches up when the tab comes back. This matches native's "when the app comes back".
- **Storage.** `localStorage` is small. The history keeps 2000 titles, about 400 kB at worst. Saving goes through
  `writeJSON`, which swallows a full-storage error, so the app still works and only the offline copy is lost.
- **No context menus.** Seen it on an alternative is a visible button.
- **Lazy loading.** These now load lazily: Surprise, Browse, the MDBList pages, the history store and the IMDb
  client. The plan checks the first-load chunk stays under 500 kB, about 488 kB before this part.

## 5. Error handling

- **IMDb read fails** (network, proxy 5xx, IMDb errors):
  - `lastSyncFailed` is set and the old numbers stay.
  - "Last synced" says "Couldn't reach IMDb (last: …)".
  - Surprise uses what's saved.
- **Private ratings:** the check-ins still count, and the problem shows in Settings and on Surprise.
- **List link:** the problem shows, and IMDb isn't read.
- **TMDB `find` fails** for an id: that id is tried next load. Not on TMDB: tried after 7 days.
- **MDBList key refused** (401/403): the rows hide. Settings shows "Connected", but the next check of the field says
  "MDBList didn't accept that key." Nothing retries a key error.
- **MDBList rate limit** (429) or 5xx: the row shows its saved copy, or hides. TanStack's single retry applies.
- **MDBList list page fails:** "Couldn't load more." with "Try Again".
- **The whole lists request fails:** "Couldn't load MDBList's lists." on the lists page. The Lists row hides.
- **Surprise:**
  - Page 1 fails: "Couldn't get a pick", as today.
  - The history is still loading after 3 s: roll anyway, and refilter when it arrives.
- **Blast:** nothing finished gives "Nothing watched yet" with the detail text. If the history load is still
  running, Blast rolls again when it ends.
- **The artwork refresh fails:** the saved match stays, and the stamp is written only when the refresh ran.

## 6. Testing

Vitest, in the `node` environment. No test touches the network:

- The IMDb tests pass `send`.
- The MDBList tests pass `get`.
- The store tests pass deps.
- The TMDB helpers use the existing stubbed `fetch` pattern from `tmdb.test.ts`.
- The fake-mode tests use `useFake`, which fails on any real request.

| Area | Tests (ported from native where named) |
|---|---|
| IMDb client | **Ratings and check-ins merge** (ids [tt2692904, tt0816692, tt0436992], ratings [8, –, 9], Locke dated 2023-05-05, Doctor Who a show dated 2014-10-26T08:06:00.945Z). **Private ratings still give check-ins.** **A list makes no request.** **A profile link is looked up.** **Retryable once.** **Not-watchable types dropped.** |
| Watched model | **merged** (first rating, latest date, finished or). **watchedText / ratedText / lastSyncedText** in all branches. |
| Played | **Matched and watched or started (≥30 s).** **An episode stands for its show.** **lastSeen falls back to createdAt.** **seenTitlesNotInLibrary skips held titles.** |
| Store | **Matches and adds played.** **Stats.** **15 minutes fresh.** **Forced reads.** **A failed sync keeps numbers.** **Private and list explained.** **Saved history survives a reload.** **Another user's isn't shown.** **Misses retried after 7 days.** **Ratings index written.** **Details filled 100 a load.** |
| Surprise | Existing tests kept. **Seen pick replaced** (pick 2, alternatives [4,6,7,8,9]). **Seen at the first roll** (pick 3, alternatives [4]). **Three pages tried.** **admit.** **Blast never refiltered.** **Blast favorites** (pick and note). **Blast nothing watched → knowsNothing.** **Notes.** **surpriseSeen** (marks, episode → show, ratings with a value only). |
| Library | **markTitleSeen writes a `t:` mark that exportWatchState carries.** **Other keys ignored.** **recentlyAdded once per title.** |
| Profile file | `sara-seen-show.json` reads and writes back byte for byte. |
| New releases | **The TV and movie queries for a fixed day.** **The US fallback when the region's first page is empty.** |
| MDBList | **Chart parse** (The Invite 950028 rank 1 change 5 poster `/b7Dr8Chzse8VagexAporUu2RtLx.jpg`; Disclosure Day 444 change −2; Crystal Lake 555 a show). **limit 20 for the top 10.** **Zero-based ranks shift.** **Lists** (2194 and 223710; private dropped). **Items paging and query.** **apikey last.** **Rip filter** (true and false cases). **listsFor(kind).** **Key check.** |
| Artwork | **Weekly.** **Recent or posterless only.** **A failure keeps the match.** |
| Fake mode | **IMDb answers ratings, check-ins, watchlist and profile.** **MDBList refuses other keys.** **owns covers the new hosts.** **Sam's link.** |

No DOM tests: the repo has none.

**Visual check in fake mode:**

1. Home's two cards.
2. Surprise with Seen it.
3. Blast.
4. Settings → IMDb as Sam.
5. A title with "★ N on IMDb".
6. Movies and TV rows.
7. The MDBList pages.

## 7. Docs

**`docs/FEATURES.md`:**

- **Surprise Me** is rewritten: it skips what you've seen, has Seen it and the Shuffle corner.
- **New:**
  - Blast from the Past.
  - IMDb watch history (with Sync Now and the stats).
  - New to Stream / New Episodes This Week.
  - MDBList charts and lists.
- **"Not in the web version"** changes:
  - "MDBList ratings" stays, with the reason.
  - Lines are added for the built-in MDBList key, Ask Chill, Top Shelf, Control Center and iCloud My List.

**`docs/ARCHITECTURE.md`:**

- The new modules.
- MDBList called directly (CORS).
- IMDb history through the fixed proxy target.
- The new storage keys in the caching table.
- The lazy chunks.

**`docs/DEVELOPMENT.md`:** fake mode's IMDb and MDBList, and Sam's link.

**`README.md`:** one line under features.

## 8. Not in this part

- **MDBList ratings on title pages.** Native shows several sites' scores, Letterboxd among them, from MDBList. The
  brief scopes MDBList rows, and Letterboxd is ruled out.
- **A built-in MDBList key.** A key in a public web bundle is anyone's to take. The web asks for the person's own
  key.
- **Apple-only:** iCloud My List sync, Top Shelf, Control Center's Surprise, the Mac menu's Blast shortcut, widgets
  and Ask Chill.
- **Where to Watch.** Never, as the rules say. The JustWatch chart credit is a credit line, not a where-to-watch
  feature.
- **Renaming "Recently Added to put.io"** to "New in Your Library": part 5, with media servers.

## 9. Decisions made without the user

1. **IMDb ratings and check-ins go through the existing `/proxy/imdb/` target.** It is the same fixed IMDb host the
   watchlist uses. No new host and no new function. Part 1's proxy rule still holds.
2. **MDBList is called straight from the browser.** It sends `access-control-allow-origin: *`, and a simple GET with
   `?apikey=` needs no preflight. No proxy.
3. **The MDBList key is the person's own**, in this browser's settings (`mdblistKey`), shared by profiles, as native
   shares it through the keychain. It is not in the profile file. There is no built-in key on the web.
4. **The key is checked with `GET /lists/top`** before saving. Native checks with a ratings lookup, which the web
   doesn't use.
5. **With no MDBList key, the rows are hidden without a prompt**, as native does when it has no key.
6. **Rip lists are always hidden**, matching on the name and on the summary. The web follows the App Store build,
   and user-written summaries could otherwise show the forbidden word.
7. **The watch history snapshot lives in `localStorage`** (`pc.watchHistory.v1`), per browser, cleared at sign-out.
   A different IMDb user replaces it.
8. **A tiny ratings index** (`pc.imdbRatings.v1`) serves "★ N on IMDb", so the title page doesn't load the store.
9. **TMDB mapping uses the history's own `known` map**, not the lists' match cache. That cache's older entries lack
   genres, and it can't tell "not on TMDB" from "couldn't ask".
10. **`CatalogItem` gains `genreIDs`.** Played and marked titles get their genres from `tmdb.item`, at most 100 a
    load, as native.
11. **A seen mark whose title isn't known yet** counts as seen for Surprise but isn't offered by Blast until its
    details are in.
12. **Sync every 15 minutes, only while the tab is visible**, plus on becoming visible. A plain run refreshes only a
    stale watchlist. Sync Now forces both.
13. **"★ N on IMDb" opens the rating sheet** on tap, like "Rate", and isn't shown on episode rows. Native shows it as
    a line.
14. **Seen it on alternatives is a visible eye button on each card.** The web has no context menu.
15. **Shuffle moves to a fixed bottom-right spot under "Not feeling it?"**, and to the end of the row on a narrow
    screen.
16. **Blast has its own route, `/blast`**, sharing the Surprise page.
17. **Blast waits up to 120 s for a running history load** when it knows nothing, then rolls again, as native.
18. **Surprise, Browse and the MDBList pages become lazy** to stay under 500 kB. Browse moves out of `Home.tsx`.
19. **New to Stream uses `browserRegion()`** (part 2's), with the US fallback, as native uses the device region.
20. **MDBList titles become cards from MDBList's own data** (TMDB id, title, year, poster), without a TMDB lookup per
    title, as native.
21. **The JustWatch credit line is kept** on the top 10 row, as native. It credits the chart's source. It is not
    Where to Watch.
22. **Home keeps "Recently Added to put.io"** until part 5.
23. **The watchlist artwork refresh replaces matches in the lists' match cache** (`replaceMatch`). Its weekly stamp
    lives in `localStorage`.
24. **A failed poster is tried once more after 2 s** with a cache-busting query. Native retries once.
25. **IMDb show types follow the web's existing `isShowType`** (tvSpecial and tvShort count as movies), so the
    watchlist and the history agree.
26. **Fake mode:** Sam has the IMDb link, MDBList answers only the fake key, and the posters are null. The fake
    state version goes to 3, so old fake data is seeded again.
27. **Three small web-only strings** go with the MDBList key field, because the web checks the key over the network
    in the open: "Checking…" (the Save button while checking), "Couldn't reach MDBList. Try again." (as opposed to
    a refused key), and the Settings group title "Charts and lists".
28. **Blast's note uses the local calendar year** of the rating or watch date.
29. **The Settings → IMDb rows load lazily inside the lazy Settings chunk** (`IMDbHistoryRows`), so opening Settings
    doesn't load the history store until the IMDb page is opened.
