# Architecture

Arcana on the web is a single-page React app: pages and components on top of a logic layer ported from the
native app's Swift package, talking to put.io, TMDB and the user's own search sources straight from the browser, with a small
same-origin proxy for the few services that don't allow that.

```
┌──────────────── Pages and components ───────────────┐
│ Home · Movies · TV · Coming Up · Search · Library     │  React 18, React Router,
│ Files · Trash · Title · Person · Surprise · Player    │  TanStack Query, hls.js
│ Settings · Sign in · Who's watching? · Profiles       │
└──────────────────────────┬──────────────────────────┘
                           │
┌──────────────── State (src/state) ──────────────────┐
│ Session (put.io sign-in) · account, search sources,   │  Hooks over Query and
│ library, transfers, My List, toasts, old-folder merge │  localStorage
│ Profiles (the controller) · Kids (what may show)      │
└──────────────────────────┬──────────────────────────┘
                           │
┌──────────────── Logic (src/lib, src/api) ───────────┐
│ putio · tmdb · lists · people · opensubtitles         │  Clients, source engine,
│ sources/ (recipe engine; aggregator; proxy rules)     │  parsers, matcher, library
│ sourcesFile (reads search-sources.json from put.io)   │  index, Smart Get, settings
│ releaseName · matcher · library · smartGet · folders  │
│ profiles/ (files, put.io folder, switching, saving)   │
│ kids/ (age ratings, the filter, the parent PIN)       │
└──────────────────────────┬──────────────────────────┘
                           │  /proxy/<name>/…
┌──────────────── Proxy ──────────────────────────────┐
│ vite.config.ts (dev) · functions/proxy (production)  │  Same code and rules
└─────────────────────────────────────────────────────┘
```

- **TypeScript throughout**, strict. Logic modules are plain functions and small classes with no React in them, so
  they are tested directly with Vitest.
- **No backend**: every request goes from the browser to the service (or through the proxy for the ones that block
  browsers). Sign-ins and settings are in the visitor's localStorage; profiles are files in the user's own put.io.
- **Vite** builds a static site; the only server code is the Cloudflare Pages Function for the proxy.

## Modules

### `src/api`

| File | What's in it |
|---|---|
| `putio.ts` | put.io API: files, folders, search, transfers, streaming URLs (HLS), subtitles, account, trash, OAuth device codes, uploads (profile files and photos) and reading a file's bytes |
| `tmdb.ts` | TMDB: search, details with credits and videos, seasons, discover, trending, images, age ratings (release dates and content ratings) |
| `people.ts` | TMDB people: details, Known For, filmography |
| `lists/` | `tmdbLists.ts` (curated lists: New on Netflix, Returning This Week, …; genres; dated releases), `trakt.ts` (IMDb Top 250 and the box office), `mymoviz.ts` (Latest Movies / Shows), `imdb.ts` (watchlist), `queries.ts` (the Query hooks over them), `titles.ts` (resolving names to TMDB titles) |
| `imdbHistory.ts` | Your IMDb ratings and check-ins, read through the IMDb proxy target |
| `mdblist.ts` | MDBList charts and lists, called directly (it allows any site; the key travels in the address, like native's) |
| `surprise.ts` | Surprise Me picks from TMDB discover |
| `opensubtitles.ts` | OpenSubtitles search and download (through the proxy), file hash |
| `sources/` | `recipes/` (the engine that runs the recipes in search-sources.json: file model and checks, templates, JSON and HTML pickers, Torznab), `fileLists.ts`, `magnet.ts` (magnet links from info-hashes), `types.ts`, `index.ts` (the aggregator), `sourceProxy.ts` (the source proxy rule, shared with the server), `proxyTargets.ts` (the fixed proxy hosts and header rules, shared with the server) |

### `src/lib`

| File | Role |
|---|---|
| `releaseName.ts` | Title, year, season/episode, resolution, codec and source from release and file names |
| `matcher.ts` | Matches a parsed name to TMDB search results with a confidence score |
| `library.ts`, `libraryScope.ts` | The library index: which put.io folders count, walking them, matching each video once, watch positions and durations, Continue Watching |
| `watched.ts`, `upNext.ts` | When a video counts as watched (its last 10%, at most its last 10 minutes, or a found credits start at 80% or later) and how positions move the watched mark; the episode after a finished one, for Up Next |
| `positions.ts`, `positionSync.ts` | Watch positions: one record per file merged so the newest wins (the native apps' rules), saves that wait until put.io has them, and the check for other devices' positions when the app comes to the front |
| `sourcesFile.ts`, `sourcesFileLookup.ts`, `searchSourcesView.ts` | Finding and reading `search-sources.json` in put.io, keeping the last good copy, and the state Settings shows |
| `smartGet.ts`, `getReasons.ts`, `seasonPack.ts` | The Get & Watch rule: which version to send, why nothing was sent, and the season offer |
| `transfers.ts`, `versionReplacer.ts`, `versionReplaceRun.ts` | Tracking downloads and marks, the already-added check, and Keep one version: what to cancel and what to delete when a new version is ready |
| `makeRoom.ts`, `makeRoomRun.ts` | Make Room: whole downloads ordered by last seen, and the deletes (asked once, or without asking) |
| `retryDownloads.ts` | Retry and Retry All: which failed downloads can be tried again, and trying them |
| `sizeLimit.ts`, `versionFilter.ts` | The max size bar's scale, and the resolutions Versions lists |
| `versionText.ts`, `releaseQuality.ts` | A version in plain words and the groups Versions shows; what marks one as CAM or low quality |
| `folders.ts` | put.io folder layout (`Movies`, `TV Series/<Show>/Season N`), finding or creating folders |
| `folderMerge.ts`, `folderMergeRun.ts` | The one-time merge of the old `AMDB/…` folders: a pure planner and the runner that calls put.io |
| `settings.ts` | The settings model and store (the native app's AppSettings, minus what only a device can do); which ones are personal |
| `myList.ts`, `recentSearches.ts`, `personChanges.ts`, `personClear.ts` | The person's My List (dated changes, so a removal elsewhere isn't undone), recent searches, when this browser last changed undated parts, and forgetting the person at sign-out |
| `storage.ts` | Typed localStorage wrappers that never throw; the storage keys |
| `format.ts` | Formatting helpers |
| `watchHistory/` | What the person has watched: `watched`, `played`, `store`, `sync`, `useWatched` |
| `imdbRatings.ts`, `imdbSync.ts`, `mdbLists.ts`, `posterRetry.ts` | The IMDb ratings index, the 15-minute IMDb sync, MDBList list rules, one retry for a failed poster |
| `surprise.ts` | Surprise Me moods and thresholds, now with Blast from the Past and refilter |

### `src/lib/player`

| File | Role |
|---|---|
| `timeEntry.ts` | Typed times for Go to Time (`5:30`, `1:05:30`, minutes) and its hint |
| `controlsFade.ts` | The 3 s fade of the controls, and what holds them |
| `startGate.ts` | Whether the resume seek has landed (intro skipping waits for it) |
| `chapters/` | Chapters from put.io's original file by Range reads: `rangeReader.ts` (capped, 206 only), `ebml.ts` and `mkv.ts` (Matroska), `mp4.ts` (`chpl`), `cache.ts` (200 files), `index.ts`; `sampleFiles.ts` builds tiny files for tests and the fake put.io |
| `markers.ts`, `fold.ts` | The chapter, intro range and marker-source types; name folding shared by intro and credits |
| `intro.ts`, `introCache.ts`, `introTracker.ts`, `introUI.ts` | The intro range (a chapter, else TheIntroDB through `api/theIntroDB.ts`), its cache, one play's offer and auto skip, and the wiring the player uses |
| `credits.ts`, `creditsMemory.ts`, `creditsTracker.ts` | Where credits start (chapter, learned per show, estimate), the learned lengths, one play's state and the lesson it teaches |
| `ratingAsk.ts` | When "How was it?" is asked: reached watched, what a close asks or holds |

### `src/lib/profiles`

| File | Role |
|---|---|
| `profileJSON.ts`, `profileFile.ts` | The profile file, byte for byte as native writes it: the canonical JSON writer, the `Profile` model, decode, encode, merge, defaults and the Kids helpers |
| `titleMarks.ts`, `logs.ts` | Watched marks per title (`m:<tmdb>`, `e:<tmdb>:<season>:<episode>`); the My List log, the watch log and ratings merges |
| `profilesFolder.ts`, `profileStore.ts` | The `Putio & Chill Profiles` folder in put.io: list, save (upload, then delete older copies), delete, photos |
| `profiles.ts`, `keyValue.ts` | The account's profiles: local copies per account, merged with put.io's on refresh; add, save, delete, photos, the name rules, the pick |
| `personState.ts` | What the browser holds of one person, captured into a profile and applied from one |
| `controller.ts`, `browserController.ts`, `appliedRecord.ts` | Start, the first main profile, a joining browser's held history, pick and switch, the save and read triggers, the PIN, sign-out; which profile the browser holds |
| `editorRules.ts`, `editorSave.ts`, `photo.ts`, `iconNames.ts` | The editor's words and choices, what it does after a save, the 512 × 512 JPEG photo, the 12 icon names |
| `playerGate.ts`, `waitingView.ts` | The player on a page load waits until it's known whether Who's watching? is needed; what screens show before the profile code loads |

### `src/lib/kids`

| File | Role |
|---|---|
| `ageRating.ts`, `certifications.ts` | A title's age rating from TMDB for the browser's region (else the US), and the rating store: kept 30 days (no rating, 7), four lookups at a time, failed ones retried after 60 s |
| `kidsFilter.ts`, `kidsAccess.ts` | The minimum age per rating and country; what a Kids profile may see (fails closed: unknown, unrated or not looked up is hidden) |
| `kidsPin.ts`, `pinEntry.ts` | The parent PIN (PBKDF2, tries and the 60 s lock) and the PIN pad's states; Forgot PIN? on the web only points to the apps |

### `src/lib/mediaServers`

Libraries other than put.io (a port of native's `MediaServers/`). The browser talks to each server directly: no proxy,
and no new proxy target.

| File | Role |
|---|---|
| `types.ts` | The model: `MediaSource`, `EntrySource`, `SourceItem`, `SourceLibrary`, `SourceProgress`, `PlayStream`, `MediaAuthRule` (types only) |
| `sourceID.ts`, `sourceKeys.ts` | The id scheme (below) and the map from web ids to native digits, so profile files keep native's exact numbers |
| `store.ts`, `storeWrites.ts` | The saved servers and their secrets. `store.ts` is the reads, in the first load; writes go through the lazy `serverWrites(store)` |
| `serverAddress.ts` | Normalising an address, home-network detection, and `reachOf` (direct, local network or blocked) |
| `http.ts` | A request with a timeout and abort, and errors that name only the service and the status |
| `jellyfin/`, `plex/`, `webdav/`, `folders/` | One client and one `MediaSource` per kind; `plex/` also has plex.tv and the connector that picks an address; `folders/` has the handle store and the picker rules |
| `registry.ts`, `refresh.ts` | One source instance per server, and reading every source at once (each with its own abort; a failed one keeps its last entries) |
| `librarySources.ts` | The library's media-server writes, through the lazy `library.sources()`: `applySource`, `removeSource`, `noteSourceProgress` |
| `libraryChoices.ts` | The cards of the welcome flow (a port of `LibraryChoices.make`) |
| `folderRules.ts`, `sidecarSubtitles.ts` | Which files a walk keeps, and the subtitles next to a video |
| `mediaAuth.ts` | The page's side of the media-auth service worker |

Also here: `src/lib/getGate.ts` (when Get can work) and `src/lib/onboarding.ts` (who sees the welcome flow) are tiny
and in the first load; `src/lib/player/playSource.ts`, `sourceReports.ts` and `nextEpisode.ts` play and report from a
source.

**Storage keys** (never in the profile file; kept across a put.io sign-out):

| Key | What |
|---|---|
| `pc.mediaServers.v1` | Jellyfin servers, the Plex account and servers, WebDAV servers, folder records. No secrets |
| `pc.mediaServerSecrets.v1` | Tokens and passwords, by native's keychain names (`jellyfin.<id>`, `plex.account`, `plex.<id>`, `webdav.<id>`) |
| `pc.deviceID.v1` | A UUID made once: Jellyfin's `DeviceId`, Plex's client identifier |
| `pc.sourceKeys.v1` | Web id to native digits (hashes of item keys only) |
| `pc.onboarded.v1` | `"1"` once the welcome flow was done or an existing user was seen |
| IndexedDB `pc-folders` | Folder handles by folder id (they can't go in localStorage) |

**The id scheme.** A media-server entry's native id is the first 8 bytes of SHA-256 of its key, with the top bit set
(near -2^63), which doesn't fit a JavaScript number. The web id is `Number(native >> 11n)`, exact and negative, and
`pc.sourceKeys.v1` keeps the native digits for the profile file. Keys are `jf:<serverID>:<itemID>`,
`px:<serverID>:<ratingKey>`, `dav:<id>:<path>` and `dir:<id>:<NFC relative path>`. put.io ids are never negative.

**What was decided on the way**

- **Sign-out** (`library.clear({ keepSources: true })`): media servers and their entries stay, and non-main profile state is
  reset to main's. `removeSource` drops a server's watch state (positions, marks, lengths, Fix Match and subtitle choices
  of its files), as native does.
- **Next Episode** prefers a copy from the same source as the current one, then the best copy of all (decision 13, a
  departure from native).
- **Existing users** are those with a put.io token, a server, a library, saved settings (`pc.settings.v1`), or a pending put.io sign-out (revoked), so
  they skip the welcome flow.

**The service worker.** A `<video src>` can't send a header, so for a WebDAV server with a password
`public/media-auth-sw.js` (plain JS, no cache, no log) adds `Authorization` to requests under the server's address. The
page registers it at scope `/` on the first such play and posts the rule (kept 6 h, posted again every 20 s while
playing); the rule lives in the worker's memory only. Jellyfin and Plex use hls.js and send their tokens as headers on
every playlist and segment request instead.

### `src/state`

- `session.tsx`: the put.io token and the search-sources state, sign in and out (the profile in use is saved first). A
  put.io 401 anywhere signs the visitor out.
- `profiles.tsx`: the profile controller for the signed-in account (its code loads on demand), the active profile,
  whether Who's watching? must show, and the triggers that save and read (a timer, the tab hiding or coming back, the
  player closing).
- `kids.tsx`: `useKids()`, the Kids profile's age (or none), and the filtering of lists through the rating store.
- `ratingPrompt.ts`: the pending "How was it?", set when a player closes, held across Next Episode.
- `hooks.tsx`: account, library, transfers, My List, toasts, and the old-folder merge.
- `continueWatching.ts`: Continue Watching's cards, with Up Next worked out from TMDB's seasons.
- `oldFolderMerge.ts`: runs the merge once per put.io account, remembering where it stopped.

### Pages and components

- `pages/`: one file per route (see `App.tsx`). `Browse.tsx` (lazy) is the Movies and TV pages, `MDBListPages.tsx` (lazy) the MDBList pages, and Surprise is lazy too. The player is
  lazy-loaded so hls.js is only fetched when something plays.
- `components/`: `Hero`, `Shelf` and `Cards` (every row on every page), `GetAndWatch` (the Get & Watch hook), `Versions` (the
  Versions list), `TopBar`, `player/` (subtitle menu and overlay, audio/speed menus, Next Up card, Skip Intro, Go to Time),
  `RatingHost` and `RatingCard` (the "How was it?" card, shown outside the player; the card loads on demand),
  `files/` (dialogs, menus, folder picker, the pure list logic), `settings/` (the pages, controls, subtitle style
  editor, folder picker), `profiles/` (Who's watching?, the avatar and icons, the profile editor, the PIN pad and the
  gate in front of Settings and `/profiles`), `AgeBadge` and `NotAvailable` (a Kids profile's "Not available in this
  profile").
- `dev/fakePutio.ts`: a pretend put.io for `VITE_FAKE_PUTIO=1 npm run dev`, loaded only in development (see
  [Development](DEVELOPMENT.md#fake-putio)).
- `dev/fakeDiscovery.ts`: a pretend IMDb and MDBList for the same fake mode.
- `dev/fakeMediaServers.ts`: pretend Jellyfin, Plex, plex.tv, WebDAV and a folder (see
  [Development](DEVELOPMENT.md#fake-media-servers)).
- `components/mediaServers/` and `pages/Welcome.tsx`: the add dialogs and the welcome flow, all lazy.

## The proxy

Some services don't allow browser requests. For those, the site has a same-origin proxy with two kinds of route.

**Fixed services** (OpenSubtitles, IMDb's GraphQL API, MyMoviz): `/proxy/<name>/<path>` goes to that name's address
in `src/api/sources/proxyTargets.ts`, and nowhere else. The `imdb` target also carries the watch-history queries, with no new host.

- Only GET, HEAD and POST (GET and HEAD for MyMoviz) and a few headers (Accept, Accept-Language, Content-Type,
  Authorization, plus each target's own) are passed on; cookies, origin and referrer are not.
- Only the body, status and content type come back; `Set-Cookie` is dropped, so it can't set cookies on this site.
- `/proxy/opensubtitles/file?url=…` fetches one subtitle file, only from https links on opensubtitles.com /
  opensubtitles.org (400 otherwise).
- Unknown names answer 404, disallowed methods 405, in both environments.

**Search sources**: `/proxy/source/<recipe id>?url=<encoded https URL>`. The hosts can't be listed in the code, so
the rule comes from the caller's own `search-sources.json` (`src/api/sources/sourceProxy.ts`):

- The browser sends its put.io token in `x-putio-token`. No token, or one put.io rejects, is 401. The function loads
  the caller's file; no file or no such recipe is 404.
- The address must be HTTPS, with no user name or password, on a host and port of that recipe's own addresses.
  Otherwise 403. Redirects are followed at most three times, each checked again (one to another host is 403). When the
  recipe says `redirects: false`, the redirect status itself is the answer, without where it points.
- The recipe's own headers are added on the server. Only the status, the body (cut at 5 MB) and the content type come
  back.
- The parsed file is cached for 1 hour under a SHA-256 of the token and the file version. The token is never logged.

Two implementations, one set of rules: `vite.config.ts` sets it up on the dev server (restart it after changing
`proxyTargets`); `functions/proxy/[[path]].ts` is the Cloudflare Pages Function doing the same in production. To add a
fixed service, add a name and base address to `proxyTargets` (and any headers it needs).

## Data flow examples

**Opening the app**
1. `library.ts` shows the saved library from localStorage immediately.
2. If automatic updates are on and the last load is older than the Settings interval, put.io is read again:
   Movies, TV Series, the picked folders and the loose videos at the top.
3. New file names are parsed and matched to TMDB (once per name); matched titles appear as they are found.
4. The pages load their TMDB, Trakt and MyMoviz rows through TanStack Query.

**Get & Watch**
1. The title page builds a target (TMDB item, IMDb id, season/episode).
2. `sources/index.ts` asks every enabled source from `search-sources.json` in parallel (12 s each) through the
   source proxy, builds magnet links, merges duplicates and filters to the episode, season pack or movie asked for.
3. `smartGet.ts` picks a version by the rule, or says why it can't (`getReasons.ts`) or offers the season
   (`seasonPack.ts`); `putio.ts` adds it to the right folder (`folders.ts`) after the already-added check.
   Keep one version later replaces older copies (`versionReplacer.ts`).
4. Library polls put.io every 5 seconds while open; when the transfer finishes it refreshes the library and shows a toast, and the open title page counts
   down and plays when Auto-play when ready is on.

**Playing**
1. The player fetches put.io's HLS URL and plays it with hls.js (native HLS where the browser has it).
2. Progress is saved locally at once and sent to put.io's start-from (pending, and sent again later, if put.io can't
   be reached), so resume works here and in the native app. Before resuming, the player asks put.io for the file's
   position (2 s at most) and the newest one wins. When the app opens or comes back to the front (at most every
   30 s), positions of the started and latest changed videos are read from put.io, so another device's progress
   shows without reading the whole library.
3. `player/useSubtitles.ts` lists put.io's tracks and OpenSubtitles results, restores the file's choice and timing,
   and `SubtitleOverlay` draws the cues in the chosen style.

**A play's intro and credits**
1. The player opens and reads the file's position for every copy (2 s at most), so a copy left elsewhere is carried.
2. Chapters are read from put.io's original file by Range requests (a Matroska head and its Chapters element, or
   MP4 `udta`), capped in bytes and cached.
3. The intro comes from a chapter, else from TheIntroDB (asked straight from the browser, no referrer and no
   credentials, cached). The credits start comes from a chapter, else a start learned for the show, else an estimate.
4. Skip Intro (or the automatic skip), the Next Episode card and the watched point use those times.
5. On close, the play teaches the show's credits length when it qualifies, then the rating ask is decided
   (`ratingAsk.ts`) and `RatingHost` shows "How was it?" outside the player.

**A Plex episode plays**
1. The entry says where it is (`EntrySource` with the server and rating key); `playSource.ts` asks the registry for
   that Plex source and gets an HLS stream plus the `X-Plex-Token` header, never a token in the URL.
2. The server's position is read (2 s at most, main profile only) and `library.noteSourceProgress` merges it; part 3's
   copy rule decides where to resume.
3. hls.js sends the header on every playlist and segment request. Intro and credits markers come from
   `metadata?includeMarkers=1`; subtitles from the stream's key.
4. `sourceReports.ts` sends `timeline` with each 10 s save, `scrobble` once (skipped past 90%), and stops the transcode on
   close. Another profile sends nothing. Next Episode looks first for a copy on the same server.

**Signing out of put.io with a Jellyfin server**
1. Sign Out asks "Sign out of put.io? ... Your media servers stay."
2. `leaveAccount` saves the profile in use, then `forgetAccount` clears the put.io token and its library with
   `keepSources`: Jellyfin's entries, positions and marks stay, and state of other profiles is reset to main's.
3. `mediaServers` and their secrets aren't touched; Library hides Files and Trash, and the Get gate closes (no put.io).
4. Signing in again with a code brings put.io's titles back next to the server's.

**Switching profile**
1. Who's watching? calls the controller's `pick`. Inside a Kids profile, leaving it needs the PIN first; while a
   video plays, the switch waits until the player closes.
2. History this browser held aside (a browser that joined an account with profiles) goes to the main profile first,
   unless it was given to a new profile.
3. Leaving the main profile sends the positions put.io doesn't have yet (5 s at most); what's left waits for main to
   come back.
4. The profile in use is captured (`personState.ts`): positions, marks, the watch log, My List, searches, subtitle
   picks, personal settings and the IMDb link merge into its local copy.
5. The picked profile is applied: those same places in the browser are overwritten from its file, and only the main
   profile follows put.io's positions. The pick is remembered for this account.
6. The profile left is saved to put.io (`profileStore.ts` uploads the new file, then deletes the older copy).

## Caching and refresh

| Data | Stored | Refreshed |
|---|---|---|
| put.io library, matches, durations, watch positions, watched marks | localStorage (`pc.library.v1`, `pc.matches.v1`, `pc.durations.v1`, `pc.positions.v1`, `pc.watched.v1`) | At load if older than the Settings interval (default 1 h); Update Now; when a transfer finishes |
| Settings, My List, recent searches, sign-ins | localStorage (`pc.settings.v1`, `pc.mylist.log.v1`, `pc.search.recent.v1`, …) | On change |
| The person's title marks, watch log, hidden cards, files known gone, change stamps | localStorage (`pc.titleMarks.v1`, `pc.watchLog.v1`, `pc.hiddenCards.v1`, `pc.goneFiles.v1`, `pc.person.changedAt.v1`) | On change; replaced when a profile is applied |
| Profiles of each put.io account | localStorage: copies as file text (`pc.profiles.<account>.v1`), the pick (`pc.profile.active.<account>`), held history (`pc.profile.unclaimed.<account>`), main's positions not yet sent (`pc.profile.mainUnsent.<account>`); the profile the browser holds (`pc.profile.applied.v1`); whether put.io's positions are followed (`pc.library.followsShared.v1`) | Saved to put.io every 30 s when changed, when the tab hides or closes and when the player closes (once a minute while playing); read at start, when the tab comes back (once a minute at most) and when Who's watching? opens |
| Media servers, their secrets, folder handles, native ids | localStorage (`pc.mediaServers.v1`, `pc.mediaServerSecrets.v1`, `pc.sourceKeys.v1`), IndexedDB `pc-folders` | On change; kept at put.io sign-out; each server is read again with the library, and Plex's server list daily |
| Profile photos | Memory | Read from put.io on each page load |
| Chapters of files | localStorage (`pc.chapters.v1`): 200 files | Kept; cleared at sign-out |
| Intro times | localStorage (`pc.introTimes.v1`): TheIntroDB answers per episode | 30 days when found, 3 days when none; failures aren't cached |
| Learned credits lengths | localStorage (`pc.creditsSamples.v1`): the last 6 per show | Learned from closes; kept at sign-out |
| Ratings and asks | localStorage (`pc.ratings.v1`, the person's ratings, also in the profile; `pc.ratingAsks.v1`, titles already asked, per profile) | Ratings replaced when a profile is applied; ratings and asks cleared at sign-out |
| Age ratings | localStorage (`pc.certifications.v1`) | Kept 30 days (no rating, 7 days); a failed lookup is retried after 60 s |
| Wrong PIN tries | localStorage (`pc.kids.pinAttempts.v1`) | Five wrong in a row lock the pad for 60 s |
| TMDB rows, charts, Coming Up, Latest | TanStack Query (memory) | Per query `staleTime`: trending and lists a day, recommendations an hour, account 30 s |
| Watch history | localStorage (`pc.watchHistory.v1`) | 15 min while the tab is open; cleared at sign-out |
| IMDb ratings index | localStorage (`pc.imdbRatings.v1`) | With the sync; cleared at sign-out |
| MDBList charts and lists | localStorage (`pc.lists.mdb.*`) | 3 h |
| Watchlist artwork | localStorage (`pc.lists.imdbArtworkAt.v1`) | Weekly |
| Transfers | Query, polled | Every 5 seconds while Library is open |
| Subtitles and per-file choices | localStorage | Kept; re-watching never spends another download |
| Artwork | Browser HTTP cache | Browser-managed |

localStorage can be unavailable (private windows, full storage); every read falls back to a default and every write
is best-effort, so the app still works and just forgets on reload.

## Platform notes

- **Secrets**: `VITE_` values are built into the page, so anyone can read the TMDB token and Trakt client id from a
  deployed site. Both are read-only keys meant for client apps; use ones made for the web app so they can be replaced
  on their own. The put.io sign-in never leaves the visitor's browser.
- **Routing**: `public/_redirects` sends every path to `index.html`, so deep links work on Cloudflare Pages.
- **Layout**: one CSS file per area, responsive down to phone widths; shelf arrows hide on touch screens and the hero
  animation respects reduced motion.
