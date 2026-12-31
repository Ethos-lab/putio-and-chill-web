# Development

## Setup

1. **Install tools**: Node.js 20 or later and npm.
2. **Add your keys**: copy the template and fill it in. `.env.local` is gitignored; never commit it.
   ```bash
   cp .env.example .env.local
   ```
   | Key | Required | Notes |
   |---|---|---|
   | `VITE_TMDB_TOKEN` | yes | TMDB → Settings → API → *API Read Access Token* (the long JWT, not the short API key) |
   | `VITE_TRAKT_CLIENT_ID` | for Top 250 and box office | trakt.tv → Your API Apps → New Application |
   | `VITE_PUTIO_APP_ID` | no | The put.io OAuth app the sign-in code belongs to; the template has a working default |
3. **Install and run**:
   ```bash
   npm install
   npm run dev        # http://localhost:5173
   ```
   Vite restarts on its own for most changes; restart it by hand after editing `proxyTargets.ts`, because the
   dev-server proxy is built from that list when the server starts. Search sources need no setup here: the dev
   server reaches the hosts in your own `search-sources.json`, as the deployed site does.

### Scripts

| Script | Does |
|---|---|
| `npm run dev` | Dev server with hot reload and the development proxy |
| `VITE_FAKE_PUTIO=1 npm run dev` | The same with a pretend put.io, on port 5174 (see [Fake put.io](#fake-putio)) |
| `npm test` | Vitest: parser, matcher, library index, Smart Get, search-source engine, lists, subtitles, file logic, folder merge, proxy, profiles, Kids |
| `npm run typecheck` | `tsc -b`, strict |
| `npm run fake:media` | Makes a 7-minute test video in `.fake-media/` (needs ffmpeg) for the fake put.io's Bluey (see [Fake put.io](#fake-putio)) |
| `npm run check:names` | Fails if a search site's name or host is in `dist/` or `functions/` (run it after `npm run build`) |
| `npm run build` | Typecheck, then a static site in `dist/` |
| `npm run preview` | Serves `dist/` locally (without the proxy; see below) |

## Testing

Over 1,000 Vitest tests, next to the code they test (`*.test.ts`):

```bash
npm test
npx vitest            # watch mode
npx vitest src/api/sources   # one folder
```

- Clients and the search-source engine are tested against canned responses and sample recipes in
  `src/api/sources/recipes/fixtures/`. Test fixtures aren't shipped, so they may name sites; nothing else may.
- Logic that can be tested without the DOM goes in `src/lib` or `src/api` with a test; pages and components stay thin.
- The proxy rules (`proxyTargets.ts` and `sourceProxy.ts`) are tested too, since both the dev server and the Pages
  Function depend on them.
- Tests never use the network or a real put.io account. Code that talks to put.io or TMDB is tested against fakes:
  small in-memory stand-ins written in the test, or the fake put.io below.

### Checking in the browser

Use the fake put.io for anything that touches profiles, Kids or the PIN. Opening the app signed in to a real put.io
account starts the profile code, and that can write to put.io: an account with no profiles gets its first main
profile made from this browser's history and uploaded, and a picked profile is saved whenever something changes.

### The player checklist

Run `npm run fake:media` once, then `VITE_FAKE_PUTIO=1 npm run dev`, open `http://localhost:5174` and pick Alex. Never
play a video on a real account: playing saves positions to put.io.

1. **Carry.** Bluey, play the 1080p copy: "Resumed at 3:00 from another version · Start over".
2. **Chapter intro.** Start over. At 0:20 Skip Intro shows, bottom right, even after the controls fade; it goes at
   0:48. Pressing it (or S) jumps to 0:50. The Network panel shows no request to api.theintrodb.org.
3. **Auto skip.** Settings → Playback → Skip intros automatically on. Play `/play/<1080p id>?from=0`: at 0:20 it
   skips to 0:50 and "Intro skipped" shows for 3 s. With `?from=30` nothing happens until the seek lands, then it
   skips once.
4. **Fade.** Paused, the controls fade after 3 s and a mouse move brings them back. Hovering the bottom bar, focus
   inside the controls and an open subtitles menu each keep them.
5. **Touch.** In DevTools device mode, a tap on the picture shows or hides the controls and doesn't pause.
6. **Go to Time.** G opens it; `5:30` goes to 5:30; `abc` shows the hint; `99` goes to 6:59; Esc closes it;
   clicking the elapsed time opens it.
7. **Subtitles.** Settings → Subtitles: add French, then English, move English up (the index reads "English + 1
   more"). Playing Bluey turns English on. The menu lists English (In the File, put.io), French, German and Other,
   with −5 … +5 s, Reset and "In sync".
8. **Credits and watched.** Go to Time 6:25 and close: the episode shows as watched.
9. **Rating.** The title page shows "How was it?" with "Bluey · S1 E1", ten choices and Save disabled until one is
   picked, Not now and the footer (Rate on IMDb with a TMDB key). Save 8: the row shows "★ 8". Play and close past
   6:20 again: nothing is asked. ⋯ → Change Rating… opens the card with Cancel and Remove rating. Settings →
   Playback lists Ask for a rating after watching.
10. **Errors.** Play Heat: it fails and the controls stay up with the error.
11. **Console.** No errors apart from Heat's stream failure.
12. **Kids.** Switch to Mia (PIN 1234), finish Bluey, close: the card shows without Rate on IMDb.

With a real account, only look. Don't pick, add, edit or delete a profile, don't set or change a PIN, and never press
Get. A TMDB token is needed to see anything at all.

### Fake put.io

```bash
VITE_FAKE_PUTIO=1 npm run dev     # http://localhost:5174
```

The app then talks to a pretend put.io in the page (`src/dev/fakePutio.ts`) and never reaches api.put.io. TMDB is
still the real one (it is only read).

- **Signed in already**, as the account `alex-fake`. Sign Out and the code sign-in work: a code counts as entered at
  put.io/link after 6 seconds.
- **Profiles**: Alex (the main profile, popcorn), Sam (film) and Mia (a Kids profile, 8 years old, paw print). The
  Kids PIN is `1234`, made with the app's own PBKDF2 code.
- **Library**: Movies with *Inside Out* and *Heat* (Heat is started in put.io, so Alex's Continue Watching has it)
  and TV Series with *Bluey* S01E01 in two copies: 1080p and 720p. The 720p copy is started in put.io at 3:00, so
  playing the 1080p one says "Resumed at 3:00 from another version".
- **A playable Bluey**: `npm run fake:media` (needs ffmpeg; about 12 MB, git-ignored in `.fake-media/`) makes a
  7-minute test pattern with a clock and a tone as HLS, served only by the dev server at `/fake-media/`. Without it
  Bluey fails to play like the other videos.
- **Synthetic chapters**: Bluey's original file answers Range requests with a small header made on demand: Intro
  0:20–0:50, Part 1, Part 2 and Credits from 6:20 (to 7:00). Skip Intro, the credits start and the watched point
  all find these without asking anyone.
- **Fake subtitle tracks**: Bluey lists five: English and French inside the file, English SDH found by put.io,
  German from a folder and an untitled track. Each answers a cue that names its key, so you can tell which is on.
- **Other fake videos fail on purpose**: *Heat* and *Inside Out* have no stream, so the player shows its error.
- **TheIntroDB** is still asked for real (read-only and public) when an episode has no intro chapter. Bluey has one,
  so it never asks.
- **IMDb and MDBList**: Sam has the fake IMDb (ratings, check-ins, a watchlist), and his Settings → IMDb shows 9
  movies · 2 shows. This is the expected count if TMDB matches every fake title. MDBList answers made-up charts and
  lists to the fake key that fake mode saves; any other key is refused.
- **Old fake data** from before this part is seeded again, because the saved version moved to 3.
- **Get** answers that the fake doesn't download anything, and search sources aren't read.
- **Versions**: `VITE_FAKE_PUTIO=1 VITE_FAKE_PUTIO_VERSIONS=1 npm run dev` makes the two fake sources answer every search
  with a long made-up list (`fakeVersions.ts`), a CAM and poor sound among them. A browser that ran the fake before keeps
  its old sources file: clear the site data first.
- **Failed downloads**: `VITE_FAKE_PUTIO=1 VITE_FAKE_PUTIO_FAILED=1 npm run dev` adds three failed downloads, two of them
  for lack of space, with 1 GB free. Retry All asks once and deletes *Inside Out*; a reload starts the downloads over,
  but the movie stays deleted until the site data is cleared.
- **Its own port** (5174), so its browser storage never mixes with a real sign-in on 5173. On an address that holds a
  real put.io sign-in it refuses to start and says so.
- **Kept in this browser**: what you change is still there after a reload. To start over, clear the site data for
  `localhost:5174`.
- **Never in a build**: `main.tsx` loads the module only when `import.meta.env.DEV` is true and the variable is `1`, so
  `npm run build` leaves it out. To check, `grep -r fake-putio-dev-only dist` finds nothing after a build.

### Fake media servers

`VITE_FAKE_PUTIO=1 npm run dev` also pretends to be the media servers (`src/dev/fakeMediaServers.ts`), through the
same `fetch` hook, so nothing reaches a network. Run `npm run fake:media` first (needs ffmpeg): it writes the Bluey
HLS test pattern in `.fake-media/bluey/` and `.fake-media/sample.mp4` (7 minutes, 640x360, H.264 and AAC), both
git-ignored and served at `/fake-media/`. A file already there is kept. Without them the player fails, which checks
the error text.

| Server | Address | Sign in | What is in it |
|---|---|---|---|
| Jellyfin, "Fake Jellyfin" | `https://jellyfin.fake.invalid` | Quick Connect (approved after 6 s) or `alex` / `fake` | Arrival; Bluey S01E02 (Intro 0:15-0:45, Outro from 6:10, an English sidecar) and S01E03 |
| plex.tv | the code is `FAKE`, claimed after 6 s | the user is `alex-fake` | "Living Room" with a local `https://192-168-1-20.fake-plex.invalid:32400`, a remote and a relay address: Inside Out, and Bluey S01E04 with intro and credits markers |
| WebDAV | `https://dav.fake.invalid` | `alex` / `fake` | Sintel (2010) with an English `.srt`, and Flash Gordon S01E01 |
| Folder | Add Folder (Chrome or Edge) | none | "Home Videos": Big Buck Bunny (2008) with an English `.vtt`. After a reload its permission is `prompt` until "Allow access" |

- **`?welcome`**: `http://localhost:5174/?welcome` shows the welcome flow even though the fake is signed in (a
  production build ignores it).
- **Video**: Jellyfin's and Plex's HLS point at `/fake-media/bluey/index.m3u8`; WebDAV's file URL and the folder's files
  are `/fake-media/sample.mp4`.
- **Reports** to the fake Jellyfin and Plex are recorded in memory and change the items' user data. Another profile
  sends none.
- **The media-auth service worker** isn't used here (the fake WebDAV URLs are same-origin); its unit tests cover it.
- **Real servers**: tests never call one, and never add a real server while checking. Add real ones by hand only.

### The media servers checklist

Run `npm run fake:media`, then `VITE_FAKE_PUTIO=1 npm run dev`, and open `http://localhost:5174`.

1. **Welcome.** `/?welcome`: the wall drifts; Get started; five cards (four in Safari or Firefox, without Folder); add
   Jellyfin with Quick Connect (code shown, approved after 6 s); the card shows "Fake Jellyfin"; Start watching.
2. **Jellyfin.** Home shows "New in Your Library" with Arrival and Bluey. Bluey S01E02 from Jellyfin plays the test
   stream; Skip Intro shows at 0:15 (the server's segment); the Next Episode card shows at 6:10 with no hold delay; the
   subtitles menu shows the English sidecar under "Fake Jellyfin".
3. **Plex.** Settings → Media Servers → "Add Plex Account" shows code FAKE, and the account appears after 6 s. The
   server row reads "Living Room · Local". Hiding it removes Inside Out from Movies, and showing it brings it back.
4. **WebDAV.** "Add WebDAV Server" with `https://dav.fake.invalid`, alex / fake: Sintel and Flash Gordon appear. A wrong
   password says "Wrong username or password." `http://example.com` says "Use https:// for servers outside your home
   network."
5. **Folder.** In Chrome, "Add Folder" adds "Home Videos". Reload: the row says "Allow access"; press it and Big Buck
   Bunny comes back. Play it: `sample.mp4` plays, and the English sidecar is offered.
6. **Sign out of put.io.** The Jellyfin, Plex, WebDAV and folder titles stay, and their positions too. Files and Trash
   are gone from Library. Get & Watch is gone everywhere. Smart Get is gone from Settings.
7. **Sign in again** with the fake code: put.io's titles come back next to the servers.
8. **Profiles.** Switch to Sam. Play Arrival from Jellyfin and close: no report reaches the fake server (its log of
   reports shows only Alex's).

## Profile files

Profiles are files in the user's put.io (`Putio & Chill Profiles/<id>.json` and `<id>.jpg`), read and written by the
native apps too, so the web must write exactly what native writes:

- Keys sorted by UTF-16 code unit at every level (so `"100"` comes before `"42"`), no whitespace, `/` not escaped,
  absent optional fields left out, dates as `2027-01-15T08:00:00.123Z`. JavaScript can't be trusted with key order,
  so `src/lib/profiles/profileJSON.ts` writes the text itself.
- Fields this build doesn't know, and settings it doesn't use, are kept as read and written back.
- Ids are lowercase UUIDs; `version` is 1; a profile file is at most 5,000,000 bytes; a photo is a 512 × 512 JPEG of at
  most 2,000,000 bytes.
- The parent PIN is PBKDF2-HMAC-SHA256, 100,000 rounds, a 16-byte salt and a 32-byte hash, in base64, so either side
  checks the other's PIN.

The tests compare against files written by the native encoder: `src/lib/profiles/fixtures/` holds six, made with
native `ProfileFile.encode` from a scratch build of the native code (a main profile with defaults, a full ordinary
profile, a Kids profile, main with the PIN `1234`, main with a cleared PIN, and one with unknown fields, which native
rewrites in another key order). Decoding then encoding each must give the same bytes (the last one is compared parsed).
If the format changes, make new fixtures from the native code the same way; never edit them by hand.

## Search sources and the proxy

Search sources are not in the code. The app reads `search-sources.json` from the top folder of the user's put.io and
runs each recipe in it (`src/api/sources/recipes/`). Most search sites block browser requests, so every recipe
request goes through `/proxy/source/<recipe id>?url=<encoded https URL>`. The browser sends its put.io token in an
`x-putio-token` header, and the function:

1. Looks up the caller's own `search-sources.json` and finds the recipe. No token or a rejected token is 401; no file
   or no such recipe is 404.
2. Reaches only HTTPS addresses, with no user name or password, on the hosts and ports of that recipe's own
   addresses. Anything else is 403. Redirects are followed at most three times, each checked the same way (one to
   another host is 403). When the recipe says `redirects: false`, the redirect status itself is the answer.
3. Adds the recipe's own headers on the server, so a browser User-Agent can be set.
4. Returns only the status, the body (cut at 5 MB) and the content type.

Answers the proxy makes itself carry an `x-proxy-error: 1` header and a plain sentence, which the browser shows next
to the source's name. A source's own error answer is shown in plain words ("didn't answer", "refused the search"),
never its status number. The proxy answers 502 when put.io's file list or the file can't be read, when the file is
broken and there's no last good copy, when a source can't be reached, redirects more than three times or stops
answering partway, and for anything unexpected; it never answers a bare 500.

The file is cached for 1 hour under a SHA-256 of the token and the file version (id and `updated_at`), so a Reload in
Settings takes effect at once; a browser still sending an older version gets that entry too, so an edited file costs
one lookup. Each good read is also kept as the account's last good copy (for 30 days, under a SHA-256 of the token and
a fixed label): while the file in put.io is broken, the proxy uses it, as the browser keeps its own last good copy. A
cache hit doesn't check the token with put.io again, so a revoked token keeps working for up to an hour. The token is
never logged. The dev server runs the same code (`src/api/sources/sourceProxy.ts`).

`npm run check:names` keeps site names out of what ships. It scans `dist/` and `functions/` for a list of source
names and hosts (`scripts/check-no-source-names.mjs`) and exits 1 if one is found. Add new names to that list.

## Deploying

`npm run build` makes a static site in `dist/`; `public/_redirects` sends every path to the app.

Deploy to **Cloudflare Pages** so `functions/` runs too:

1. Create a Pages project from this repository.
2. Build command `npm run build`, output directory `dist`.
3. Set `VITE_TMDB_TOKEN` (and `VITE_TRAKT_CLIENT_ID`, `VITE_PUTIO_APP_ID` if you use your own) in the project's build
   environment variables.

Any static host works for everything else, but without the Pages Function search sources, OpenSubtitles search,
MyMoviz and the IMDb lists fail (put.io, TMDB and playback still work).

`VITE_` values are built into the page, so anyone can read the TMDB token from a deployed site. TMDB read tokens are
meant for apps like this, but use a token made for the web app (not the native app's) so it can be replaced on its
own.

## Troubleshooting

| Problem | Fix |
|---|---|
| Blank page, "TMDB" errors in the console | `VITE_TMDB_TOKEN` is missing or is the short API key; use the Read Access Token and restart `npm run dev` |
| Port 5173 is in use, Vite picks another | Another dev server is running; stop it, or use the port Vite printed |
| A source added to `proxyTargets` answers 404 in development | Restart the dev server; the proxy list is read at start |
| Search sources or OpenSubtitles fail on the deployed site | The host isn't running `functions/`; deploy to Cloudflare Pages |
| Signed out unexpectedly | put.io answered 401 (the sign-in was revoked or expired); sign in again |
| The library is empty after signing in | The first read is still matching; or the videos are in folders the library doesn't cover (Settings → put.io Folders), which still show in Files |
| Settings or the library reset on reload | localStorage is unavailable (private window, full storage); the app works but can't remember |
| The fake put.io says this address is signed in to a real account | Start it with `VITE_FAKE_PUTIO=1 npm run dev`, which uses port 5174; don't point it at a port a real sign-in uses |
| Port 5174 is in use with the fake put.io | Another fake dev server is running; stop it (the fake never moves to another port) |

## Code conventions

- TypeScript, strict; no `any`. Every request through TanStack Query; no fetches inside components.
- Logic without React in `src/lib` and `src/api`, each with a test. Pages compose hooks and components.
- One CSS file per area in `src/styles/`; shared tokens in `src/styles.css`.
- The web app follows the native app's behaviour (folder names, Smart Get rules, settings) so a put.io library works
  the same in both; when they differ, say so in a comment and in `docs/FEATURES.md`.
- Never commit secrets; `.env.local` is ignored, but check `git status` before committing.
