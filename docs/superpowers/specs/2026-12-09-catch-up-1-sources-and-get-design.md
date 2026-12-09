# Web catch-up, part 1: sources and Get — design

Date: 2026-12-09 · Status: approved in conversation, awaiting review of this document

## Where this fits

The web app was last changed on 2026-10-29, at about the native app's build 40. Bringing it up to build 60 is split into
five parts, each designed, built and tested before the next:

1. **Sources and Get** (this document): native builds 41, 46, 48 and 49.
2. Profiles and Kids profiles (builds 53–57).
3. Player: Skip Intro, Go to Time, controls that fade on pause, several subtitle languages, switching version partway
   through, rating after watching (builds 41, 55, 56, 59, 60).
4. Discovery: IMDb watch history and stats, Surprise Me and Blast from the Past, Seen it, age ratings, new rows,
   MDBList rows (builds 34, 41, 45, 56, 59).
5. Media servers and the welcome flow (builds 50–51).

Things only an Apple device can do stay out: AirPlay, the Apple TV screens, iPhone Duo, widgets, Ask Chill.

The native designs this part follows, in the native repo (`chill-ipad/docs/superpowers/specs/`):

- `2026-11-03-search-sources-file-design.md`
- `2026-11-02-get-says-why-design.md`
- `2026-11-04-get-status-and-one-version-design.md`

Where this document says "as native", the native design and code are the reference, and the web behaves the same.

## 1. Search sources come from search-sources.json

### What goes

- The six built-in providers: `src/api/sources/{yts,eztv,apibay,knaben,torrentscsv,torrentgalaxy}.ts`, the
  TorrentGalaxy fixtures that only test the old parser, and `sourceNames`.
- chill.institute everywhere: `src/api/chill.ts`, `src/api/lists/chillCatalog.ts`, the chill source, the chill account
  in Settings → Connected Services, and chill's Latest lists. MyMoviz's Latest lists stay. (Native build 41.)
- The site-specific parts of `fileLists.ts` (apibay's file list format). File lists are read with the recipe's
  `fileList` paths instead.
- The proxy targets `apibay`, `knaben` and `torrentgalaxy`.

They are deleted only after the parity tests (section 5) pass.

### The recipe engine (new, `src/api/sources/recipes/`)

A TypeScript port of the native engine in `AMDBCore/SearchSources/`, one module per native file:

| Module | Native file | Job |
|---|---|---|
| `sourcesFile.ts` | `SourcesFile.swift` | The file and recipe model, validation, errors that name the source and key and give the line. |
| `template.ts` | `RecipeTemplate.swift` | `{variable|transform}` templates: `query`, `title`, `imdb`, `imdbDigits`, `year`, `season`, `episode`, `page`, result fields; `keywords`, `upper`, `default:<text>`; URL-encoding in URLs. |
| `jsonPicker.ts` | `JSONPicker.swift` | `a.b[]` paths, `parent.`, numbers given as strings. |
| `htmlPicker.ts` | `HTMLPicker` part of `RecipeProvider.swift` | Rows, regex fields, `text`, `after`, `firstWithText`, size from number and unit. |
| `recipeProvider.ts` | `RecipeProvider.swift` | A `SourceProvider` for `json` and `html` recipes: request lists with `when`, pages, `exclude`, `match`, `parsed`, detail pages, `fileList`. |
| `torznab.ts` | `TorznabProvider.swift` | A `SourceProvider` for `torznab` recipes. |

Rules kept from native: version 1 only; an unknown key is an error; HTTPS only; at most 30 sources; answers over 5 MB
are cut off and reported; one bad recipe drops only its own source; every source has the existing 12-second deadline.

Every request a recipe makes goes through the proxy route in section 2. Requests to put.io never do.

### The loader (new, `src/lib/sourcesFile.ts`)

- Finds `search-sources.json` by listing put.io's top folder (not put.io search), and downloads it from the file's
  download URL.
- Reads it after sign-in, at launch, when the tab comes back to the front at most once an hour, and on Reload.
- Keeps the last good copy in the browser (`storage.ts`), with the file's put.io id and `updated_at`.
- States, as native: no file (no sources); loaded (N sources, read at …); broken file (the last good copy is kept and
  the error is shown with its line number); one bad recipe (only that source is dropped, its error is shown next to
  its name); file deleted (sources removed at the next read).
- Published to the app through the session, so Get, Versions and Settings all see the same state.

### Settings → Search Sources

Replaces the Sources page.

- With a file: "6 sources from search-sources.json · read 2 min ago" (or the error), a Reload button, and for each
  source its name, an on/off switch and its last error.
- Without a file: a short explanation that sources come from a file named `search-sources.json` in the top folder of
  the user's put.io, and that the native app reads the same file.
- On/off choices are kept by source id, so the existing ones carry over. Saved settings for removed sources (`chill`)
  are dropped when settings are read.

### No sources

Get, Smart Get and Versions say "No search sources are set up. Add search-sources.json to your put.io." instead of
"No match". That message is for "no file" only: while the file is still being read they say "Still reading
search-sources.json…", and when it couldn't be read "search-sources.json couldn't be read. See Settings → Search
Sources."

## 2. The proxy only reaches hosts in the user's own file

Most search sites don't allow browser requests, so the web app reaches them through its Cloudflare Pages Function.
Today the function only reaches a fixed list of hosts in `proxyTargets.ts`. With sources in a file, that list can't
be in the code, and the proxy must still never be open.

### The route

`/proxy/source/<recipe id>?url=<encoded https URL>`, any method the recipe uses (GET, HEAD, POST). The browser sends
its put.io token in an `x-putio-token` header. Nothing else from the browser is forwarded except `content-type` and the
body of a POST.

### What the function does

1. No token → 401. A token put.io rejects → 401.
2. Load the account's `search-sources.json` (same lookup as the loader) and parse it with the same `sourcesFile.ts`
   module. No file, or no recipe with that id → 404.
3. The URL must be HTTPS, have no user name or password, and its host must be one of the recipe's own hosts: the
   hosts of its `request` URLs, its `detail.url` and its `fileList.url`. Otherwise → 403.
4. Fetch with the recipe's own headers (a browser User-Agent, for example, which a browser can't set) and the recipe's
   redirect rule: `redirects: false` returns the redirect as an error, as native. Otherwise at most three redirects,
   each checked by rule 3 again.
5. Return only the status, the body (cut off at 5 MB) and the content type, with `Cache-Control: no-store`, as today. Answers the
   proxy makes itself carry `x-proxy-error: 1` and a plain sentence the browser may show; problems on the way to a
   source are 502, never 500.

### Caching

The parsed file is cached in the Cloudflare Cache API for an hour. The key is a SHA-256 of the token plus the file's id
and `updated_at`, which the browser sends in `x-sources-version` (from its own loader), so a Reload in Settings takes
effect at once. Without that header the function looks the file up again. The token is never logged and never stored
except as part of that hash. A cache hit doesn't check the token with put.io again, so a revoked token keeps working
for up to an hour.

When the file in put.io is broken, the proxy uses the account's last good copy (kept under a SHA-256 of the token and
a fixed label, written on every good read), as the browser does; with none, it answers 502.

### What stays

The fixed targets that aren't search sources stay as they are: OpenSubtitles (and its file route), IMDb and MyMoviz.
The dev server (`vite.config.ts`) runs the same source route with the same code, so `npm run dev` behaves like the
deployed site.

## 3. Get says why, and offers the season

As native build 46 (`2026-11-02-get-says-why-design.md`).

### Smart Get result

`smartGet` returns one of:

- `sent(release)`;
- `noMatch(reason)`, where the reason is `noSources`, `sourcesDidNotAnswer(names)`, `nothingFound`, or
  `noneUsable({found, dead, tooBig, discImage, fake})`;
- `seasonOffer({pack, episode?, season, episodeNumber})`, for episodes only;
- `failed(message)`.

A pure `explain(releases, rule)` counts why releases were left out, so the reason is tested without the network.
`reasonMessage(reason)` gives the sentence every screen shows, worded as native: "No sources answered (Knaben, EZTV).
Check your connection or VPN." / "Found 3 versions of S02E05; none has seeders." Sources that failed while others
answered are mentioned only when nothing usable came back.

### The season offer

For an episode:

- **Weak** means no usable episode release, or the best one has fewer than 5 seeders.
- Only when weak, search the season and pick with the Smart Get rule. The size cap is multiplied by the season's
  episode count from TMDB; when the count is unknown, packs have no cap.
- Offer the pack when there's no usable episode, or when it has at least 3× the episode's seeders.
- When nothing better is found, send the weak episode if there is one, or return `noMatch` with "No usable season pack
  either."

Nothing is sent with a `seasonOffer`. The page asks, in a dialog:

- Missing: "Episode 1 isn't available. Download all of Season 1 instead? (12.4 GB · 180 seeders)"
- Weak: "Episode 1 has only 2 seeders and may not finish. Download all of Season 1 instead? (12.4 GB · 180 seeders)"

Buttons: **Download Season 1**, **Download Episode Anyway** (weak only), **Choose Version** (opens Versions), Cancel.
Choosing the season sends the pack with the **episode's** target, so Continue Watching and next-up find it by episode.
It never switches to the season by itself.

The player's Next Episode doesn't ask: a weak episode is sent as before, and a missing one says "Episode 6 isn't
available on its own. Season 2 is: get it from the show's page."

### A pack got for one episode plays that episode

When a finished transfer's target is a TV season or episode and put.io's item is a folder of videos, every episode in
it is matched and recorded in the library. Play opens the target episode. If that episode isn't in the pack:
"Season 1 finished, but episode 1 wasn't in it. The other episodes are in your library."

### Versions for an episode

Versions for an episode also searches the season. Season packs appear under a **Whole season** heading after the
episode's releases. Sending one uses the episode's target. "No versions of this episode" shows only when both sections
are empty.

### Errors

Every screen that sends shows the reason or put.io's own message. No screen shows an HTTP code or a raw error.

## 4. Status, already added, one version, Make Room

As native build 49 (`2026-11-04-get-status-and-one-version-design.md`).

### Marks

One `DownloadMark` component:

| State | Mark | Text |
|---|---|---|
| ready | green check | none |
| downloading | orange clock | `42% · 5.1 MB/s` (no speed when unknown or 0); "Stalled: no peers" when stalled |
| failed | red exclamation | none |

It appears on episode rows, season buttons and Versions rows. A season download covers every episode of that season.
A season button shows the check when the whole season is in put.io, and the clock with a % while a season download
runs. While a season download runs, a line under the season buttons says "Getting Season 3 · 42% · 5.1 MB/s". In
Versions, a release whose hash is a finished download gets the check (the "In put.io" text stays), and one whose hash
is downloading gets the clock.

`PendingTransfer` keeps the release's info-hash, so the marks and the checks below can match by hash.

### Already added

Before sending, compare the release's hash with the tracked transfers and with put.io's transfer list (one call; on
error, skip the check):

- downloading → "Already downloading: 42%." Versions stays open and the row shows its clock. The transfer is tracked if
  it wasn't (it may come from another device).
- finished → "Already in your put.io."

If put.io answers 400, read the transfer list again: the hash there means the same messages; otherwise "put.io refused
this version. Try another one." The folder-retry path retries only on 404 or 410, never on 400.

### Keep one version

Setting `keepOneVersion` in Settings → Smart Get, on by default: "Keep one version: getting another version replaces the
one you have."

A pure `versionReplacer.ts` decides; the transfer code acts.

- **When sending**, after the space check and the already-added check pass: running tracked transfers whose content
  the new target covers are cancelled (same movie; same episode; a season target covers that season and its episodes;
  an episode target never cancels a season download). A partial file or folder put.io left is deleted.
- **When the new one is ready:** old library copies with the same content (movie, or show + season + episode) go to
  put.io's Trash. When every video in an old download is replaced, the whole download goes; otherwise only the old
  file. Before that, a later watch position and the watched state are copied to the new file and sent to put.io. A
  file playing now is skipped. One toast: "Replaced the old version. It's in put.io's Trash." Errors while deleting are
  logged and don't stop the new download counting as ready.

### Make Room: longest unseen download first

Changes to `makeRoom.ts`:

- **The unit is the download.** Below the top-level Movies or TV Series folder, skip the show folder and a `Season N`
  folder (TV only); the next folder is the download; with none, the video file itself. A download with a running
  transfer or unknown content falls back to its videos one by one.
- **Order:** by last seen, the latest watch position time, finish time, or play time over its videos, else when it was
  added; oldest first, then by id. Watched or not no longer decides the order.
- **Kept:** a download with any video in progress (30 s or more, not watched), anything on My List, the title being
  got (for a show, the season), busy folders.
- **Rows:** "Last watched 3 months ago" or "Never watched · added 12 Mar"; a download with several seasons says
  "Seasons 1–10" (or "3 seasons" when they aren't consecutive).
- Nothing is deleted without confirming the list, as today.

## 5. Testing

1. **Parity first.** The canned answers come from the web's own provider tests (`sources.test.ts`: the JSON answers
   and file lists) and its TorrentGalaxy pages (`src/api/sources/fixtures/`, the same pages as the native
   `AMDBCoreTests/Fixtures/torrentgalaxy-*.html`). The native `sources/search-sources.json` is copied to
   `src/api/sources/recipes/fixtures/` (test-only). While the old providers still exist, each canned answer goes
   through the old provider and through the engine with that file. The releases must match field by field: name,
   link, hash, size, seeders, parsed values, source tag, files, file-list URL. Only then are the old providers deleted
   and their tests moved onto recipes.
2. **Engine units:** every template transform; path cases; HTML `after` and `firstWithText`; detail limits and order;
   Torznab XML; every validation error; the 5 MB cut-off.
3. **Loader:** no file, a good file, a broken file with a good copy kept, the file deleted, the hourly refresh.
4. **Proxy:** no token, a rejected token, unknown recipe, a host not in the recipe, `http:`, a user name in the URL, a
   redirect off the recipe's hosts, `redirects: false`, the recipe's headers applied, the 5 MB cut-off, the cache key
   changing with `x-sources-version`.
5. **Get:** `explain` counts; each `noMatch` reason; the season offer cases (missing with a healthy pack, weak with a
   pack 3× better, weak with a pack not better, healthy episode means no season search); pack cap scaling; a pack
   recorded for its target episode and the missing-episode message.
6. **Status and versions:** season coverage of marks; already added (running, finished, 400 with the hash, 400
   without it); no folder retry on 400; the cancel coverage rules; replacement after ready (whole download vs one
   file, playing file skipped, position moved, setting off does nothing).
7. **Make Room:** download grouping, order by last seen with the added-date fallback, an in-progress episode keeping
   the whole pack, a busy folder falling back to videos.
8. **Checks before calling it done:** `npm test`, `npm run build` (which runs `tsc`), and a grep of `dist/` and
   `functions/` that finds none of `apibay`, `eztv`, `knaben`, `torrentgalaxy`, `torrents-csv`, `tgxtablerow`,
   `chill.institute`.
9. **In the browser** (`npm run dev`): Settings → Search Sources with and without the file, and the "No search sources"
   message. Get is never pressed on the user's account.

## Docs

`README.md`, `docs/FEATURES.md` (Getting started, Getting releases, Settings, Not in the web version) and
`docs/DEVELOPMENT.md` (the proxy, deploying) are updated to match.

## Not in this part

Profiles, the player, discovery and media servers (parts 2–5). Deploying or pushing, which happens only when the user
asks.
