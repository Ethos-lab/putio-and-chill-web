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
| `npm test` | Vitest: parser, matcher, library index, Smart Get, search-source engine, lists, subtitles, file logic, folder merge, proxy |
| `npm run typecheck` | `tsc -b`, strict |
| `npm run check:names` | Fails if a search site's name or host is in `dist/` or `functions/` (run it after `npm run build`) |
| `npm run build` | Typecheck, then a static site in `dist/` |
| `npm run preview` | Serves `dist/` locally (without the proxy; see below) |

## Testing

About 150 Vitest tests, next to the code they test (`*.test.ts`):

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

Checking a change in the real app: run `npm run dev`, open the page the change touches, and sign in with put.io.
There is no demo mode; a put.io account is needed to see the library, and a TMDB token to see anything at all.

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

## Code conventions

- TypeScript, strict; no `any`. Every request through TanStack Query; no fetches inside components.
- Logic without React in `src/lib` and `src/api`, each with a test. Pages compose hooks and components.
- One CSS file per area in `src/styles/`; shared tokens in `src/styles.css`.
- The web app follows the native app's behaviour (folder names, Smart Get rules, settings) so a put.io library works
  the same in both; when they differ, say so in a comment and in `docs/FEATURES.md`.
- Never commit secrets; `.env.local` is ignored, but check `git status` before committing.
