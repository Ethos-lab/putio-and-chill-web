# Web catch-up part 5: media servers and the welcome flow — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The web app catches up with native builds 50–51:

- Jellyfin servers, Plex accounts, WebDAV servers and folders on this computer are libraries next to put.io.
- put.io is optional: someone with only a Plex or Jellyfin server can use the app.
- The Get gate: every Get entry point shows only while Get can work.
- The welcome flow for new browsers.
- Part 3's leftovers: the credits tracker's generation counter, its kept server answer and a hold React can follow;
  Jellyfin and Plex intro and credits markers.
- The profile file keeps native's media-server ids exactly (a part 2 bug).

**Architecture:**

- Plain TypeScript ports of native's media-server code go in `src/lib/mediaServers/`, one client per server kind
  with an injected `fetch`. Each module has a Vitest test next to it.
- The browser talks to every server directly. There is no proxy and no new Pages Function.
- Secrets stay in this browser's localStorage, never in URLs, logs or the profile file.
- Jellyfin and Plex play their HLS through hls.js with header auth. WebDAV plays the file, with a tiny service worker
  adding Basic auth when a password is set. Folders play `blob:` URLs.
- Library entries gain an optional `source`. Ids of media-server entries are native's 64-bit ids shifted into safe
  negative integers, and the native digits are kept for the profile file.
- Every client, the refresh and the new UI are lazy chunks. The first load gains only the small store, the gate and
  the id helpers.

**Tech Stack:** React 18, TypeScript 5, Vite 6, Vitest 2 (node environment, no DOM), hls.js 1.5,
@tanstack/react-query 5.

**Spec:** `docs/superpowers/specs/2026-12-09-catch-up-5-media-servers-design.md`. Read it before any task. It is
copied into the repo from `/private/tmp/claude-501/s/856505815749/scratchpad/part5/` in Task 1, Step 0.

## Global Constraints

- **Repo and checks.**
  - Repo: `/Volumes/Dev/Projects/putio-chill-web`.
  - Work on a branch `catch-up-5-media-servers` made from `main` (part 4 is merged there). If `main` doesn't
    contain the commit "Sync IMDb right away again (scheduleSync); fix two comments", stop and ask.
  - Commands run from the repo root: `npm test` (vitest run), `npx tsc -b`, `npm run build`
    (tsc -b && vite build), `npm run check:names`.
  - `npx tsc -b` rewrites tsconfig.tsbuildinfo. Restore it with `git checkout tsconfig.tsbuildinfo` and never
    commit it. (`npm run build` runs `tsc -b`, so this holds after it too.)
  - Every task ends with `npm test`, `npx tsc -b`, `npm run build` and `npm run check:names` all clean, then
    `git checkout tsconfig.tsbuildinfo`, then the commit.
- **Native reference.** Read-only, at `/Volumes/Dev/Projects/chill-ipad`. "Port X" means X decides the behaviour:
  match it, in this repo's style (small pure functions with a `*.test.ts` next to them; thin components).
- **Words.**
  - Never use the word "torrent" in user-facing text.
  - Never name a source site in shipped code (`npm run check:names`). Plex, Jellyfin and WebDAV are fine.
  - No Letterboxd and no "Where to Watch".
- **App Store.** Every feature must be one that could ship in an App Store app. Media servers, folders and the
  welcome flow are (native ships them).
- **Secrets.**
  - Never read, print or copy put.io tokens, the MDBList key, the TMDB token, Config/Secrets.xcconfig, .env.local,
    credentials.txt or .p8 files. Find things by reading code structure only.
  - A media-server token or password is never put in a URL, a query key, a log line, an error message or the
    profile file. Task 5 adds a guard test that every client keeps to this.
- **Tests never call real servers.** Clients take an injected `fetch`. Browser checks use the dev fake mode
  (`VITE_FAKE_PUTIO=1 npm run dev`, port 5174, `src/dev/`), which Task 18 extends with fake Jellyfin, Plex, plex.tv,
  WebDAV and a fake folder picker. Never play a video on a real put.io account.
- **Never push and never deploy.**
- **The first-load JS chunk must stay under 500 kB.**
  - It is about 485.5 kB now.
  - After every `npm run build`, read the size of the largest `dist/assets/index-*.js` in Vite's output, and stop if
    it reaches 500 kB.
  - Lazy (dynamic `import()`): every client (`jellyfin/`, `plex/`, `webdav/`, `folders/source.ts`), `refresh.ts`,
    `registry.ts`, `mediaAuth.ts`, `playSource.ts`, the Media Servers page (inside the lazy Settings chunk), the Add
    dialogs, `Welcome.tsx`, `PosterWall.tsx` and `PutioCodeSignIn.tsx`.
  - On the first load, only these: `sourceID.ts`, `sourceKeys.ts`, `types.ts` (types only), `store.ts`, `getGate.ts`
    and `onboarding.ts`.
- **Commits** end with a blank line and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Profile files** must stay byte-compatible with native, in the "Putio & Chill Profiles" put.io folder. A file read
  and written again by the web is byte-identical (Task 1 pins this).
- **Exact values.**
  - Ids:
    - native id = `SourceID.stable(key)`: SHA-256 of the UTF-8 key, the first 8 bytes big-endian, OR 2⁶³, read as a
      signed Int64, with Int64.min becoming Int64.min + 1;
    - web id = `Number(native >> 11n)`;
    - keys `jf:<serverID>:<itemID>`, `px:<serverID>:<ratingKey>`, `dav:<id>:<path>`, `dir:<id>:<NFC relative path>`.
  - Jellyfin:
    - client name "Putio and Chill";
    - page size 500;
    - reach timeout 8000 ms;
    - Quick Connect polls every 3000 ms for at most 300 s, and gives up after 3 failed polls in a row;
    - 10 000 000 ticks a second;
    - `MediaSegments` 404 means none.
  - Plex:
    - PIN polls every 2000 ms for at most 600 s;
    - a probe times out after 5000 ms;
    - plain http is verified again after 600 s;
    - page size 500;
    - a library read times out after 8000 ms;
    - the scrobble is skipped once a timeline reached ≥ 90%;
    - relay: `maxVideoBitrate=2000` and `videoResolution=1280x720`;
    - the server list is read again from plex.tv after 24 h.
  - WebDAV:
    - depth 6, 20 000 videos, 5000 listings, 120 s, 4 listings at a time;
    - the top folder must answer within 15 000 ms;
    - subtitle files are read only up to 5 × 1 048 576 bytes.
  - Folders: at most 100 000 entries visited.
  - Markers: `sharedMarkers` keeps the last 20 items. The credits hold is 5000 ms (unchanged).
  - Player:
    - a source position is read within `PLAYER_TIMEOUT_MS` (2000);
    - progress is reported with each 10 s save;
    - `played` is reported once per play.
  - Media-auth service worker: a rule lives 6 h, and is posted again every 20 000 ms while playing.
- **User-facing strings** are verbatim in spec section 2.14. Copy them from there. Tests assert the important ones.

## File map

| File | Status | Job |
|---|---|---|
| `src/lib/mediaServers/sourceID.ts` | new (T1) | Native ids, web ids, keys |
| `src/lib/mediaServers/sourceKeys.ts` | new (T1) | Web id → native digits, kept |
| `src/lib/profiles/profileJSON.ts`, `profileFile.ts` | modify (T1) | `BigID`, exact big ids in and out |
| `src/lib/player/creditsTracker.ts`, `markers.ts` | modify (T2) | Generation, kept answer, reactive hold; `sharedMarkers` |
| `src/lib/mediaServers/types.ts` | new (T3) | `MediaSource`, `EntrySource`, `PlayStream`… |
| `src/lib/mediaServers/serverAddress.ts` | new (T3) | `normalizeAddress`, `isLocalHost`, `reachOf` |
| `src/lib/mediaServers/folderRules.ts`, `sidecarSubtitles.ts` | new (T3) | Ports |
| `src/lib/mediaServers/http.ts` | new (T3) | Requests with timeouts and errors without secrets |
| `src/lib/mediaServers/store.ts` | new (T4) | Saved servers, secrets, device id |
| `src/lib/storage.ts` | modify (T1, T4, T17) | New keys |
| `src/lib/mediaServers/jellyfin/{client,signIn,source}.ts` | new (T5) | Jellyfin |
| `src/lib/mediaServers/noSecretsInURLs.test.ts` | new (T5, grows in T6–T8) | The guard |
| `src/lib/mediaServers/plex/{plexTV,signIn}.ts` | new (T6) | plex.tv and the PIN |
| `src/lib/mediaServers/plex/{client,connector,source}.ts` | new (T7) | Plex Media Server |
| `src/lib/mediaServers/webdav/{client,source}.ts` | new (T8) | WebDAV |
| `src/lib/mediaServers/folders/{access,source}.ts` | new (T9) | Folders |
| `src/lib/library.ts`, `src/state/hooks.tsx` | modify (T10, T11) | Several sources |
| `src/lib/mediaServers/{registry,refresh}.ts` | new (T11) | Sources from the store; reading them |
| `src/state/session.tsx`, `src/App.tsx`, `src/lib/signOut.ts`, `src/lib/personClear.ts`, `src/pages/SignIn.tsx`, `src/components/PutioCodeSignIn.tsx` | modify / new (T11) | put.io optional |
| `src/lib/getGate.ts` | new (T12) | The gate |
| `src/components/GetAndWatch.tsx`, `src/pages/{Search,Title,Home,Browse,Library}.tsx`, `src/components/Hero.tsx`, `src/pages/Settings.tsx` | modify (T12) | Hidden Get, renamed shelves, put.io-only marks |
| `public/media-auth-sw.js`, `src/lib/mediaServers/mediaAuth.ts` | new (T13) | Basic auth for WebDAV video |
| `src/lib/player/playSource.ts` | new (T14) | One play's source: stream, reports, subtitles, chapters |
| `src/components/player/useSubtitles.ts`, `subtitles.ts` | modify (T14) | Track providers |
| `src/pages/Player.tsx` | modify (T15) | Wiring |
| `src/components/settings/MediaServersPage.tsx`, `src/components/mediaServers/*` | new (T16) | Settings and dialogs |
| `src/styles/mediaServers.css` | new (T16) | Styles |
| `src/lib/onboarding.ts`, `src/lib/mediaServers/libraryChoices.ts`, `src/pages/Welcome.tsx`, `src/components/PosterWall.tsx`, `src/styles/welcome.css` | new (T17) | The welcome flow |
| `src/dev/fakeMediaServers.ts`, `src/dev/fakePutio.ts`, `scripts/fake-media.mjs` | new / modify (T18) | Fake mode |
| `README.md`, `docs/FEATURES.md`, `docs/DEVELOPMENT.md`, `docs/ARCHITECTURE.md` | modify (T19) | Docs |

---

### Task 1: Profile files keep native media-server ids exactly

Native writes media-server positions, hidden cards and subtitle picks keyed by ids near −2⁶³, and watch-log entries
with such `fileID`s. Part 2's reader drops the keys and rounds the log ids, so the web corrupts the file on its next
save. This task fixes that first.

**Files:**
- Create: `src/lib/mediaServers/sourceID.ts`, `sourceID.test.ts`, `src/lib/mediaServers/sourceKeys.ts`,
  `sourceKeys.test.ts`
- Modify: `src/lib/profiles/profileJSON.ts`, `profileJSON.test.ts`, `src/lib/profiles/profileFile.ts`,
  `profileFile.test.ts`, `src/lib/storage.ts`
- Port: `AMDBKit/MediaServers/SourceID.swift`

**Interfaces:**

```ts
// sourceID.ts
export type SourceKey = string; // "jf:<serverID>", "px:<serverID>", "dav:<id>", "dir:<id>"
export const jellyfinItemKey: (serverID: string, itemID: string) => string;
export const plexItemKey: (serverID: string, ratingKey: string) => string;
export const webdavItemKey: (sourceID: string, path: string) => string;
export const folderItemKey: (sourceID: string, relativePath: string) => string; // NFC
/** Native's SourceID.stable. */
export function nativeSourceID(itemKey: string): Promise<bigint>;
/** A safe negative integer made from the native id alone. */
export function webIDOf(native: bigint): number;
/** The id and the native digits for an item key (remembered in sourceKeys). */
export function sourceEntryID(itemKey: string): Promise<{ id: number; fileKey: string }>;
export const isPutioID: (id: number) => boolean; // id >= 0

// sourceKeys.ts
export class SourceKeys {
  constructor(storageKey?: string);
  remember(webID: number, digits: string): void;
  /** The text a profile file uses for this id: native digits for a media-server id, else String(id). */
  fileKey(id: number): string;
  /** The app's id for a profile file's key or number text; undefined when it isn't a whole number in Int64. */
  idOf(digits: string): number | undefined;
}
export const sourceKeys: SourceKeys;

// profileJSON.ts
export class BigID { constructor(readonly digits: string); }
export function parseJSONKeepingIDs(text: string): unknown; // unsafe integer literals → BigID
// canonicalJSON writes a BigID as its digits.
```

- [ ] **Step 0: Branch and spec.**

```bash
cd /Volumes/Dev/Projects/putio-chill-web
git switch main && git log --oneline -1
git switch -c catch-up-5-media-servers
cp /private/tmp/claude-501/s/856505815749/scratchpad/part5/2026-12-09-catch-up-5-media-servers-design.md docs/superpowers/specs/
cp /private/tmp/claude-501/s/856505815749/scratchpad/part5/2026-12-09-catch-up-5-media-servers.md docs/superpowers/plans/
git add docs/superpowers && git commit -m "Part 5 (media servers): design and plan

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 1: Write the failing test** `src/lib/mediaServers/sourceID.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { folderItemKey, isPutioID, jellyfinItemKey, nativeSourceID, plexItemKey, webdavItemKey, webIDOf } from "./sourceID";

// Computed with native's SourceID.stable (chill-ipad, AMDBKit/MediaServers/SourceID.swift).
const VECTORS: [string, bigint, number][] = [
  ["jf:server-1:item-1", -3752880144382101901n, -1832461007999074],
  ["px:machine-1:501", -5227074416886181674n, -2552282430120206],
  ["dav:dav-1:/Movies/Sintel (2010)/Sintel (2010).mp4", -4068614987255442703n, -1986628411745822],
  ["dir:folder-1:Shows/Flash Gordon/Season 01/E01.mkv", -6531913534254766772n, -3189410905397836],
];

describe("source ids", () => {
  it.each(VECTORS)("%s is native's id", async (key, native, web) => {
    expect(await nativeSourceID(key)).toBe(native);
    expect(webIDOf(native)).toBe(web);
  });
  it("web ids are negative safe integers and never 0", () => {
    for (const n of [-(1n << 63n) + 1n, -1n, -2048n, -2049n, -3752880144382101901n]) {
      const id = webIDOf(n);
      expect(Number.isSafeInteger(id)).toBe(true);
      expect(id).toBeLessThan(0);
      expect(isPutioID(id)).toBe(false);
    }
    expect(isPutioID(0)).toBe(true);
  });
  it("keys", () => {
    expect(jellyfinItemKey("s", "i")).toBe("jf:s:i");
    expect(plexItemKey("m", "5")).toBe("px:m:5");
    expect(webdavItemKey("d", "/a b.mp4")).toBe("dav:d:/a b.mp4");
    // NFD "é" (e + U+0301) becomes NFC.
    expect(folderItemKey("f", "Ame\u0301lie.mkv")).toBe("dir:f:Am\u00e9lie.mkv");
  });
});
```

- [ ] **Step 2: Run** `npx vitest run src/lib/mediaServers/sourceID.test.ts`. Expected: FAIL ("Cannot find module './sourceID'").
- [ ] **Step 3: Implement** `src/lib/mediaServers/sourceID.ts`:

```ts
/** Ids of media-server entries, as native's SourceID: a hash of the source's own key for the item, always negative so
 * it never meets a put.io file id. The web keeps a safe-integer form (`webIDOf`); the native digits go into profile
 * files (sourceKeys.ts). */
import { sourceKeys } from "./sourceKeys";

export type SourceKey = string;

export const jellyfinItemKey = (serverID: string, itemID: string) => `jf:${serverID}:${itemID}`;
export const plexItemKey = (serverID: string, ratingKey: string) => `px:${serverID}:${ratingKey}`;
export const webdavItemKey = (sourceID: string, path: string) => `dav:${sourceID}:${path}`;
export const folderItemKey = (sourceID: string, relativePath: string) => `dir:${sourceID}:${relativePath.normalize("NFC")}`;

const INT64_MIN = -(1n << 63n);

export async function nativeSourceID(itemKey: string): Promise<bigint> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(itemKey)));
  let value = 0n;
  for (let i = 0; i < 8; i++) value = (value << 8n) | BigInt(digest[i]!);
  let signed = BigInt.asIntN(64, value | (1n << 63n));
  if (signed === INT64_MIN) signed += 1n;
  return signed;
}

/** Arithmetic shift: −2⁵² ≤ id ≤ −1, exact, and the same for the same native id everywhere. */
export const webIDOf = (native: bigint): number => Number(native >> 11n);

export async function sourceEntryID(itemKey: string): Promise<{ id: number; fileKey: string }> {
  const native = await nativeSourceID(itemKey);
  const id = webIDOf(native);
  const fileKey = native.toString();
  sourceKeys.remember(id, fileKey);
  return { id, fileKey };
}

export const isPutioID = (id: number): boolean => id >= 0;
```

- [ ] **Step 4: Run** the test again. Expected: PASS.
- [ ] **Step 5: Write the failing test** `src/lib/mediaServers/sourceKeys.test.ts`:

```ts
import { beforeEach, describe, expect, it } from "vitest";
import { memoryLocalStorage } from "../testStorage";
import { SourceKeys } from "./sourceKeys";

describe("source keys", () => {
  let store: Map<string, string>;
  beforeEach(() => { store = memoryLocalStorage(); });

  it("put.io ids are their own digits", () => {
    const k = new SourceKeys("t.keys");
    expect(k.fileKey(123)).toBe("123");
    expect(k.idOf("123")).toBe(123);
    expect(k.idOf("+7")).toBe(7);
  });
  it("native digits map to the web id and back, and are kept", () => {
    const k = new SourceKeys("t.keys");
    expect(k.idOf("-3752880144382101901")).toBe(-1832461007999074);
    expect(k.fileKey(-1832461007999074)).toBe("-3752880144382101901");
    expect(new SourceKeys("t.keys").fileKey(-1832461007999074)).toBe("-3752880144382101901");
    expect(JSON.parse(store.get("t.keys")!)).toEqual({ "-1832461007999074": "-3752880144382101901" });
  });
  it("refuses what isn't a whole number in Int64", () => {
    const k = new SourceKeys("t.keys");
    for (const bad of ["", "x", "1.5", "9223372036854775808", "-9223372036854775809", "12345678901234567890"]) expect(k.idOf(bad)).toBeUndefined();
  });
  it("an unsafe positive number isn't a media-server id", () => {
    expect(new SourceKeys("t.keys").idOf("9007199254740993")).toBeUndefined();
  });
});
```

- [ ] **Step 6: Run** `npx vitest run src/lib/mediaServers/sourceKeys.test.ts`. Expected: FAIL.
- [ ] **Step 7: Implement** `src/lib/mediaServers/sourceKeys.ts`, and add `sourceKeys: "pc.sourceKeys.v1"` (comment:
  "web id → native digits of media-server entries; never cleared: hashes only") to `keys` in `src/lib/storage.ts`:

```ts
/** Which native 64-bit id each media-server web id stands for, so profile files keep native's exact digits. Learned
 * from every source entry read and every big id a profile file holds; never cleared (hashes of item keys only). */
import { keys, readJSON, writeJSON } from "../storage";

const INT64_MIN = -(1n << 63n);
const INTEGER = /^[+-]?\d{1,20}$/;

export class SourceKeys {
  private map: Record<string, string>;
  constructor(private readonly storageKey: string = keys.sourceKeys) {
    this.map = readJSON<Record<string, string>>(storageKey, {});
  }

  remember(webID: number, digits: string): void {
    if (this.map[String(webID)] === digits) return;
    this.map[String(webID)] = digits;
    writeJSON(this.storageKey, this.map);
  }

  fileKey(id: number): string {
    return id < 0 ? this.map[String(id)] ?? String(id) : String(id);
  }

  idOf(digits: string): number | undefined {
    if (!INTEGER.test(digits)) return undefined;
    const n = Number(digits);
    if (Number.isSafeInteger(n)) return n;
    const big = BigInt(digits);
    if (big >= 0n || big < INT64_MIN) return undefined;
    const id = Number(big >> 11n);
    this.remember(id, big.toString());
    return id;
  }
}

export const sourceKeys = new SourceKeys();
```

- [ ] **Step 8: Run** the test. Expected: PASS.
- [ ] **Step 9: Write the failing tests.** Add to `src/lib/profiles/profileJSON.test.ts`:

```ts
import { BigID, canonicalJSON, parseJSONKeepingIDs } from "./profileJSON";

describe("big ids", () => {
  it("keeps integer literals outside the safe range exactly", () => {
    const v = parseJSONKeepingIDs('{"a":-3752880144382101901,"b":12,"c":"-3752880144382101901","d":[9007199254740993,1.5e300]}') as Record<string, unknown>;
    expect(v.a).toEqual(new BigID("-3752880144382101901"));
    expect(v.b).toBe(12);
    expect(v.c).toBe("-3752880144382101901");
    expect((v.d as unknown[])[0]).toEqual(new BigID("9007199254740993"));
    expect((v.d as unknown[])[1]).toBe(1.5e300);
  });
  it("leaves numbers inside strings and escaped quotes alone", () => {
    const v = parseJSONKeepingIDs('{"x":"say \\"12345678901234567890\\"","y":-1}') as Record<string, unknown>;
    expect(v.x).toBe('say "12345678901234567890"');
    expect(v.y).toBe(-1);
  });
  it("writes a BigID as its digits", () => {
    expect(canonicalJSON({ b: new BigID("-3752880144382101901"), a: 1 })).toBe('{"a":1,"b":-3752880144382101901}');
  });
});
```

  Create the fixture `src/lib/profiles/fixtures/main-media-servers.json`, one line, exactly as native writes one. It
  is `main-defaults.json` with a Jellyfin episode's position, hidden card, subtitle pick and play, a Plex episode
  watched to the end, and a put.io position:

```json
{"createdAt":"2027-01-15T08:00:00.000Z","followed":[],"id":"0b5f8a52-3c1e-4d7a-9f00-2a6c1b7e9d10","identityAt":"2027-01-15T08:00:00.000Z","imdbLinkAt":"2027-01-15T08:00:00.000Z","isMain":true,"myList":[],"name":"amir","picture":{"icon":"popcorn"},"recentSearches":[],"settings":{"askForRating":true,"autoPlayCountdown":true,"autoPlayNextEpisode":true,"episodeAlertHour":9,"episodeAlerts":true,"oneTapGet":true,"skipIntros":false,"smartGet":{"maxSizeGB":10,"resolution":1080},"subtitleLanguages":[],"subtitleStyle":{"background":"translucent","color":"white","size":"medium","typeface":"standard"}},"settingsAt":"2027-01-15T08:00:00.000Z","subtitleChoices":{"-3752880144382101901":{"isOff":false,"language":"en","offset":0,"release":"","subtitleFileID":0}},"updatedAt":"2027-01-15T08:00:00.000Z","version":1,"watch":{"hiddenCards":{"-3752880144382101901":1800000000},"log":[{"at":"2027-01-16T20:00:00.000Z","device":"iPad","fileID":-3752880144382101901,"name":"Bluey S01E02.mkv","seconds":615},{"at":"2027-01-16T21:00:00.000Z","device":"iPad","fileID":-5227074416886181674,"seconds":0,"watched":true}],"positions":{"-3752880144382101901":{"at":"2027-01-16T20:00:00.000Z","pending":false,"seconds":615,"source":"device","watchedAt":"2027-01-16T20:00:00.000Z"},"-5227074416886181674":{"at":"2027-01-16T21:00:00.000Z","finishedAt":"2027-01-16T21:00:00.000Z","pending":false,"seconds":0,"source":"putio","watchedAt":"2027-01-16T21:00:00.000Z"},"100":{"at":"2027-01-16T19:00:00.000Z","pending":false,"seconds":30,"source":"putio"}}}}
```

  Add to the "native files" `describe` in `src/lib/profiles/profileFile.test.ts`:

```ts
  it("main-media-servers.json reads and writes back byte for byte", () => {
    memoryLocalStorage();
    expect(encodeProfile(decodeProfile(fixture("main-media-servers.json")))).toBe(fixture("main-media-servers.json"));
  });
  it("native's media-server ids read as web ids", () => {
    memoryLocalStorage();
    const p = decodeProfile(fixture("main-media-servers.json"));
    expect(Object.keys(p.watch.positions).sort()).toEqual(["-1832461007999074", "-2552282430120206", "100"]);
    expect(p.watch.positions["-1832461007999074"]?.seconds).toBe(615);
    expect(p.watch.positions["-2552282430120206"]?.finishedAt).toBe(Date.parse("2027-01-16T21:00:00.000Z"));
    expect(p.watch.hiddenCards["-1832461007999074"]).toBe(1800000000);
    expect(p.subtitleChoices["-1832461007999074"]?.language).toBe("en");
    expect(p.watch.log.map((e) => e.fileID)).toEqual([-1832461007999074, -2552282430120206]);
  });
  it("a web id the browser never learned is written as itself", () => {
    memoryLocalStorage();
    const p = decodeProfile(fixture("main-defaults.json"));
    p.watch.hiddenCards["-42"] = 1;
    expect(encodeProfile(p)).toContain('"hiddenCards":{"-42":1}');
  });
```

  Import `memoryLocalStorage` from `../testStorage`. The fixture's keys are already sorted the way `canonicalJSON`
  sorts them: "-" sorts before digits, and the encoder converts the ids back before sorting.
- [ ] **Step 10: Run** `npx vitest run src/lib/profiles`. Expected: FAIL (`BigID` and `parseJSONKeepingIDs` don't
  exist; the positions read is `undefined`).
- [ ] **Step 11: Implement.** In `profileJSON.ts`:

```ts
/** A whole number JSON holds that a JavaScript number can't (native's media-server ids, near −2⁶³). */
export class BigID {
  constructor(readonly digits: string) {}
}

/** JSON.parse, except integer literals outside the safe range become BigID (their digits exactly). */
export function parseJSONKeepingIDs(text: string): unknown {
  const tag = `\u0000big${Math.random().toString(36).slice(2)}:`;
  let out = "";
  let i = 0;
  let changed = false;
  while (i < text.length) {
    const c = text[i]!;
    if (c === '"') {
      const start = i++;
      while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
      out += text.slice(start, ++i);
      continue;
    }
    if (c === "-" || (c >= "0" && c <= "9")) {
      const m = /^-?\d+(\.\d+)?([eE][+-]?\d+)?/.exec(text.slice(i, i + 400));
      if (m) {
        const token = m[0];
        if (m[1] === undefined && m[2] === undefined && !Number.isSafeInteger(Number(token))) {
          out += JSON.stringify(tag + token);
          changed = true;
        } else out += token;
        i += token.length;
        continue;
      }
    }
    out += c;
    i++;
  }
  if (!changed) return JSON.parse(text);
  return JSON.parse(out, (_key, value) => (typeof value === "string" && value.startsWith(tag) ? new BigID(value.slice(tag.length)) : value));
}
```

  In `canonicalJSON`, before `if (Array.isArray(value))` in the `"object"` case:
  `if (value instanceof BigID) return value.digits;`.

  In `profileFile.ts`:
  - `decodeProfile` parses with `parseJSONKeepingIDs(text)` instead of `JSON.parse(text)`.
  - `isInt` also accepts a `BigID` for fields that aren't ids, reading it as `Number(digits)` as before (no file
    fails that read before):

```ts
const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);
/** A whole number; a BigID outside an id field reads as the nearest number, as JSON.parse did before. */
const wholeOf = (v: unknown): number | undefined => (isInt(v) ? v : v instanceof BigID ? Number(v.digits) : undefined);
function int(o: Obj, k: string): number { const v = wholeOf(field(o, k)); return v !== undefined ? v : fail(`${k} isn't a whole number.`); }
function optInt(o: Obj, k: string): number | undefined { const raw = field(o, k); if (raw === undefined) return undefined; const v = wholeOf(raw); return v !== undefined ? v : fail(`${k} isn't a whole number.`); }
/** A file id: put.io's as they are, native's media-server ids as the app's web ids. */
function fileID(o: Obj, k: string): number {
  const v = field(o, k);
  const id = isInt(v) && Number.isSafeInteger(v) ? v : v instanceof BigID ? sourceKeys.idOf(v.digits) : undefined;
  return id !== undefined ? id : fail(`${k} isn't a file id.`);
}
```

  - `readLogEntry` reads `fileID: fileID(o, "fileID")`.
  - `fileIDMap` maps keys through `sourceKeys.idOf(key)` (skipping `undefined`) and stores under `String(id)`.
  - The hidden-card reader uses `wholeOf`.
  - `encodeProfile` writes map keys through `sourceKeys.fileKey(Number(k))`:
    - `positions`, `hiddenCards`: `for (const [k, v] of Object.entries(...)) setOwn(out, sourceKeys.fileKey(Number(k)), …)`;
    - `subtitleChoices`: the same;
    - log entries: `fileID: e.fileID < 0 ? new BigID(sourceKeys.fileKey(e.fileID)) : e.fileID`.
  - Import `BigID` and `parseJSONKeepingIDs` from `./profileJSON` and `sourceKeys` from `../mediaServers/sourceKeys`.
  - Update the comment on `fileIDMap`: "Maps keyed by file id: put.io's, and native's media-server ids (read as web
    ids). Keys that aren't whole numbers in Int64 are skipped."
- [ ] **Step 12: Run** `npx vitest run src/lib/profiles src/lib/mediaServers`. Expected: PASS. Then the whole suite,
  `npm test`. Expected: PASS (other profile tests unchanged).
- [ ] **Step 13: Checks and commit.**

```bash
npm test && npx tsc -b && npm run build && npm run check:names; git checkout tsconfig.tsbuildinfo
git add -A src && git commit -m "Profile files keep native media-server ids exactly

Native's Jellyfin, Plex, WebDAV and folder ids are 64-bit; they were dropped from
positions, hidden cards and subtitle picks, and rounded in the watch log.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: The credits tracker's leftovers and shared server markers

**Files:**
- Modify: `src/lib/player/creditsTracker.ts`, `creditsTracker.test.ts`, `src/lib/player/markers.ts`
- Create: `src/lib/player/markers.test.ts`
- Port: `AMDBKit/CreditsTracker.swift` (the hold), `PlexSource.swift` / `JellyfinSource.swift` (one request for
  both markers)

**Interfaces:**

```ts
// markers.ts (added)
export interface ServerMarkers { intro?: { start: number; end: number }; creditsStart?: number }
/** A MarkerSource that asks `load` once per item for both answers; keeps the last `keep` items; a failed ask is
 * forgotten (asked again next time). */
export function sharedMarkers(load: (itemID: string) => Promise<ServerMarkers>, keep?: number): MarkerSource;

// creditsTracker.ts (changed)
export interface HoldScheduler { set(run: () => void, ms: number): unknown; clear(handle: unknown): void }
export class CreditsTracker {
  constructor(now?: () => number, scheduler?: HoldScheduler);
  asks: number;                                   // marker requests made, for tests
  subscribe(listener: () => void): () => void;    // the hold or the server answer changed
  holding(): boolean;                             // same as isHolding, for useSyncExternalStore
  // start, isHolding, inCredits, resolve, watchCreditsChosen, learn, cancel, settled: as before
}
```

- [ ] **Step 1: Write the failing tests.** Add to `creditsTracker.test.ts`:

```ts
function fakeScheduler() {
  const timers: { run: () => void; ms: number; live: boolean }[] = [];
  return {
    timers,
    set: (run: () => void, ms: number) => { const t = { run, ms, live: true }; timers.push(t); return t; },
    clear: (h: unknown) => { (h as { live: boolean }).live = false; },
    fire() { for (const t of timers.splice(0)) if (t.live) t.run(); },
  };
}

describe("credits tracker across restarts", () => {
  it("a stale ask after a restart writes nothing", async () => {
    let releaseA!: () => void;
    const a = source(1000, new Promise<void>((r) => { releaseA = r; }));
    const t = new CreditsTracker(() => 0);
    t.start({ source: a, itemID: "a", isEpisode: true });
    t.start({ source: source(2300), itemID: "b", isEpisode: true });
    await t.settled();
    releaseA();
    await new Promise((r) => setTimeout(r, 0));
    expect(t.resolve(2400, [])).toEqual({ seconds: 2300, source: "server" });
  });
  it("a cancel then a late answer changes nothing", async () => {
    let release!: () => void;
    const t = new CreditsTracker(() => 0);
    t.start({ source: source(2300, new Promise<void>((r) => { release = r; })), itemID: "x", isEpisode: true });
    t.cancel();
    release();
    await t.settled();
    expect(t.resolve(2400, [])?.source).toBe("estimate");
  });
  it("the same item again reuses the answer: one ask, no hold", async () => {
    const s = source(2300);
    const t = new CreditsTracker(() => 0);
    t.start({ source: s, itemID: "x", isEpisode: true });
    await t.settled();
    t.start({ source: s, itemID: "x", isEpisode: true });
    expect(t.asks).toBe(1);
    expect(t.isHolding).toBe(false);
    expect(t.resolve(2400, [])).toEqual({ seconds: 2300, source: "server" });
  });
  it("the same item while its ask is under way: still one ask", async () => {
    let release!: () => void;
    const s = source(2300, new Promise<void>((r) => { release = r; }));
    const t = new CreditsTracker(() => 0);
    t.start({ source: s, itemID: "x", isEpisode: true });
    t.start({ source: s, itemID: "x", isEpisode: true });
    expect(t.asks).toBe(1);
    expect(t.isHolding).toBe(true);
    release();
    await t.settled();
    expect(t.resolve(2400, [])?.source).toBe("server");
  });
  it("another item asks again", async () => {
    const s = source(2300);
    const t = new CreditsTracker(() => 0);
    t.start({ source: s, itemID: "x", isEpisode: true });
    await t.settled();
    t.start({ source: s, itemID: "y", isEpisode: true });
    expect(t.asks).toBe(2);
  });
  it("tells subscribers when the hold ends and when the marker answers", async () => {
    let now = 0;
    let release!: () => void;
    const clock = fakeScheduler();
    const t = new CreditsTracker(() => now, clock);
    let calls = 0;
    const stop = t.subscribe(() => { calls++; });
    t.start({ source: source(2300, new Promise<void>((r) => { release = r; })), itemID: "x", isEpisode: true });
    const afterStart = calls;
    t.resolve(2400, []);
    expect(clock.timers.map((x) => x.ms)).toEqual([MARKER_WAIT_MS]);
    now = MARKER_WAIT_MS;
    clock.fire();
    expect(calls).toBe(afterStart + 1);
    expect(t.holding()).toBe(false);
    release();
    await t.settled();
    expect(calls).toBe(afterStart + 2);
    stop();
  });
});
```

  Create `src/lib/player/markers.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { sharedMarkers, type ServerMarkers } from "./markers";

describe("shared markers", () => {
  it("one request per item for both answers", async () => {
    const asked: string[] = [];
    const m = sharedMarkers(async (id) => { asked.push(id); return { intro: { start: 15, end: 45 }, creditsStart: 370 }; });
    expect(m.canHaveMarkers).toBe(true);
    expect(await m.introRange("a")).toEqual({ start: 15, end: 45 });
    expect(await m.creditsStart("a")).toBe(370);
    expect(asked).toEqual(["a"]);
  });
  it("keeps the last 20 items", async () => {
    const asked: string[] = [];
    const m = sharedMarkers(async (id): Promise<ServerMarkers> => { asked.push(id); return {}; });
    for (let i = 0; i < 21; i++) await m.creditsStart(String(i));
    await m.creditsStart("0");
    await m.creditsStart("20");
    expect(asked.filter((id) => id === "0")).toHaveLength(2);
    expect(asked.filter((id) => id === "20")).toHaveLength(1);
  });
  it("a failure answers nothing and is asked again", async () => {
    let n = 0;
    const m = sharedMarkers(async () => { n++; throw new Error("down"); });
    expect(await m.creditsStart("a")).toBeUndefined();
    expect(await m.introRange("a")).toBeUndefined();
    expect(n).toBe(2);
  });
});
```

- [ ] **Step 2: Run** `npx vitest run src/lib/player/creditsTracker.test.ts src/lib/player/markers.test.ts`.
  Expected: FAIL (`sharedMarkers` missing; the stale answer lands; `asks` undefined).
- [ ] **Step 3: Implement.** Append to `markers.ts`:

```ts
export interface ServerMarkers { intro?: { start: number; end: number }; creditsStart?: number }

export function sharedMarkers(load: (itemID: string) => Promise<ServerMarkers>, keep = 20): MarkerSource {
  const asked = new Map<string, Promise<ServerMarkers>>();
  const markersOf = (itemID: string): Promise<ServerMarkers> => {
    let answer = asked.get(itemID);
    if (!answer) {
      answer = load(itemID).catch(() => { asked.delete(itemID); return {}; });
      asked.set(itemID, answer);
      while (asked.size > keep) asked.delete(asked.keys().next().value!);
    }
    return answer;
  };
  return {
    canHaveMarkers: true,
    introRange: async (itemID) => (await markersOf(itemID)).intro,
    creditsStart: async (itemID) => (await markersOf(itemID)).creditsStart,
  };
}
```

  Replace the state and `start` / `isHolding` / `resolve` / `cancel` of `CreditsTracker` (the rest is unchanged):

```ts
export interface HoldScheduler { set(run: () => void, ms: number): unknown; clear(handle: unknown): void }
const browserTimers: HoldScheduler = { set: (run, ms) => setTimeout(run, ms), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) };

/** One item's server answer, kept while the same item plays again (a restart, StrictMode's second mount). */
interface AskedItem { source: MarkerSource; itemID: string; answer: Promise<number | undefined>; answered: boolean; serverStart?: number }

export class CreditsTracker {
  resolutions = 0;
  asks = 0;
  private hints: CreditsHints = { chapters: [], isEpisode: false };
  /** Moves on at every start and cancel: an answer for an older one is never applied. */
  private generation = 0;
  private waiting = false;
  private askedUntil?: number;
  private timer?: unknown;
  private item?: AskedItem;
  private marker?: Promise<void>;
  private listeners = new Set<() => void>();
  private choseWatchCredits = false;
  private learned = false;
  private last?: { duration: number; chapters: ChapterMark[]; serverStart?: number; start: CreditsStart | undefined };

  constructor(private readonly now: () => number = Date.now, private readonly scheduler: HoldScheduler = browserTimers) {}

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
  private emit() { for (const l of [...this.listeners]) l(); }
  private stopTimer() {
    if (this.timer !== undefined) this.scheduler.clear(this.timer);
    this.timer = undefined;
  }

  start(p: { source?: MarkerSource; itemID?: string; learned?: number; isEpisode: boolean }): void {
    const generation = ++this.generation;
    this.stopTimer();
    this.waiting = false;
    this.askedUntil = undefined;
    this.last = undefined; // the hints change, so the last answer no longer holds
    this.hints = { chapters: [], learnedLength: p.isEpisode ? p.learned : undefined, isEpisode: p.isEpisode };
    const { source, itemID } = p;
    if (!source?.canHaveMarkers || itemID === undefined) { this.emit(); return; }
    if (this.item?.source !== source || this.item.itemID !== itemID) {
      this.asks++;
      const item: AskedItem = { source, itemID, answered: false, answer: source.creditsStart(itemID).catch(() => undefined) };
      void item.answer.then((start) => { item.answered = true; item.serverStart = start; });
      this.item = item;
    }
    const item = this.item;
    if (item.answered) {
      this.hints = { ...this.hints, serverStart: item.serverStart };
      this.emit();
      return;
    }
    this.waiting = true;
    this.marker = item.answer.then((start) => {
      if (generation !== this.generation) return;
      this.hints = { ...this.hints, serverStart: start };
      this.waiting = false;
      this.stopTimer();
      this.emit();
    });
    this.emit();
  }

  /** Still waiting for the server's marker: until playback has a running time, then 5 s at most. */
  get isHolding(): boolean {
    if (!this.waiting) return false;
    return this.askedUntil === undefined || this.now() < this.askedUntil;
  }
  holding = (): boolean => this.isHolding;

  resolve(duration: number, chapters: ChapterMark[]): CreditsStart | undefined {
    // The first tick with a running time: the 5 s hold starts now, and its end is told to subscribers.
    if (this.waiting && this.askedUntil === undefined && Number.isFinite(duration) && duration > 0) {
      this.askedUntil = this.now() + MARKER_WAIT_MS;
      const generation = this.generation;
      this.timer = this.scheduler.set(() => { this.timer = undefined; if (generation === this.generation) this.emit(); }, MARKER_WAIT_MS);
    }
    const l = this.last;
    if (l && l.duration === duration && l.chapters === chapters && l.serverStart === this.hints.serverStart) return l.start;
    this.resolutions++;
    const start = creditsStart(duration, { ...this.hints, chapters });
    this.last = { duration, chapters, serverStart: this.hints.serverStart, start };
    return start;
  }

  // watchCreditsChosen, learn: unchanged.

  /** The player closed: a marker answering later changes nothing. */
  cancel(): void { this.generation++; this.waiting = false; this.stopTimer(); this.emit(); }

  async settled(): Promise<void> { await this.marker; }
}
```

  The `item.answered` flag is set by the first `.then`, which runs before the `marker` continuation, so a start right
  after `settled()` sees it. Update the class comment: "the marker hold (only with a source that can have markers),
  kept per item across restarts".
- [ ] **Step 4: Run** the two test files, then `npx vitest run src/lib/player`. Expected: PASS (the old tests too:
  "start after cancel" now goes through `generation`).
- [ ] **Step 5: Checks and commit** ("Credits tracker: generation counter, the server answer kept per item, a hold
  React can follow; shared server markers").

---

### Task 3: Media-server basics — types, addresses and reach, folder rules, sidecar subtitles, requests

**Files:**
- Create: `src/lib/mediaServers/types.ts`, `serverAddress.ts`, `serverAddress.test.ts`, `folderRules.ts`,
  `folderRules.test.ts`, `sidecarSubtitles.ts`, `sidecarSubtitles.test.ts`, `http.ts`, `http.test.ts`
- Modify: `src/lib/library.ts` (export `isSkippedFolder`)
- Port: `ServerAddress.swift` (+ `ServerAddressTests`), `FolderRules.swift`, `SidecarSubtitles.swift`
  (+ `SidecarSubtitlesTests`), `MediaSource.swift`, `EntrySource.swift`

**Interfaces:**

```ts
// types.ts: as spec 2.4, plus:
export interface MediaAuthRule { prefix: string; name: string; value: string }
export type PlayStream =
  | { type: "hls"; url: string; headers: Record<string, string> }
  | { type: "file"; url: string; auth?: MediaAuthRule; release?: () => void };
/** What part 3's fileChapters(file, originalURL, fetchImpl) needs: the file's address and a fetch that can read it
 * (with the server's auth header added, or Range reads served from a local File). */
export interface ChapterAccess { originalURL: () => Promise<string>; fetch: typeof fetch }
// MediaSource.rangeRead(entry): Promise<ChapterAccess | undefined>
export interface SourceSubtitle { id: string; language?: string; title: string; forced: boolean; sdh: boolean; embedded: boolean }

// serverAddress.ts
export type AddressProblem = "empty" | "invalid" | "insecureRemote";
export class AddressError extends Error { readonly problem: AddressProblem }
export function isLocalHost(host: string): boolean;
/** "http://192.168.1.20:8096", "https://jellyfin.example.com/jf": scheme added (http for home-network hosts),
 * user, password, query, fragment and trailing slashes dropped. Throws AddressError. */
export function normalizeAddress(text: string): string;
export type Reach = "direct" | "localNetwork" | "blocked";
export function reachOf(address: string, page: { protocol: string }, localNetworkAccess: boolean): Reach;
export function detectLocalNetworkAccess(): Promise<boolean>;
export const REACH_BLOCKED = "This browser can't reach http:// addresses from a secure page. Use the server's https:// address.";
export const REACH_ASKS = "This browser will ask to let Putio & Chill reach devices on your network. Allow it.";

// folderRules.ts
export const FOLDER_RULES: { maxDepth: 6; maxFiles: 20000; maxVisited: 100000; maxFolders: 5000; maxSubtitleBytes: 5242880 };
export function isVideoName(name: string): boolean;
export function skipsFolder(name: string): boolean;
export function skipsFile(name: string): boolean;
export function isSeasonFolder(name: string): boolean;
export function showFolderName(path: string): string | undefined;

// sidecarSubtitles.ts
export interface SidecarTags { language?: string; forced: boolean; sdh: boolean }
export function isSubtitleName(name: string): boolean;
export function sidecarTags(subtitle: string, video: string): SidecarTags | undefined;
export function sidecarsOf(video: string, names: string[]): string[];

// http.ts
export class HttpError extends Error { readonly service: string; readonly status: number }
export class ReachError extends Error { readonly service: string }
export class TimeoutError extends Error { readonly service: string }
export interface Requester { fetch: typeof fetch; service: string; timeoutMs: number }
export function request(r: Requester, url: string, init?: RequestInit, signal?: AbortSignal): Promise<Response>; // 2xx or throws
export function requestJSON<T>(r: Requester, url: string, init?: RequestInit, signal?: AbortSignal): Promise<T>;
```

- [ ] **Step 1: Write the failing tests.** `serverAddress.test.ts` (native `ServerAddressTests`, plus reach):

```ts
import { describe, expect, it } from "vitest";
import { AddressError, isLocalHost, normalizeAddress, reachOf } from "./serverAddress";

describe("server addresses", () => {
  it.each([
    ["192.168.1.20:8096", "http://192.168.1.20:8096"],
    ["jellyfin.example.com", "https://jellyfin.example.com"],
    ["nas", "http://nas"],
    ["nas.local:5005/", "http://nas.local:5005"],
    ["https://jellyfin.example.com/jf///", "https://jellyfin.example.com/jf"],
    ["http://10.0.0.2:8096/?x=1#y", "http://10.0.0.2:8096"],
    ["https://alex:secret@dav.example.com/share", "https://dav.example.com/share"],
    ["  HTTPS://Plex.Example.com  ", "https://plex.example.com"],
    ["[::1]:8096", "http://[::1]:8096"],
  ])("%s → %s", (text, address) => { expect(normalizeAddress(text)).toBe(address); });

  it.each([["", "empty"], ["   ", "empty"], ["ftp://x.com", "invalid"], ["http://", "invalid"], ["http://jellyfin.example.com", "insecureRemote"]])(
    "%j is refused (%s)", (text, problem) => {
      expect(() => normalizeAddress(text)).toThrow(AddressError);
      try { normalizeAddress(text); } catch (e) { expect((e as AddressError).problem).toBe(problem); }
    });

  it("home-network hosts", () => {
    for (const h of ["localhost", "nas", "nas.local", "127.0.0.1", "10.1.2.3", "192.168.0.9", "169.254.1.1", "172.16.0.1", "172.31.255.255", "[::1]", "[fe80::1]", "[fd00::5]"]) expect(isLocalHost(h)).toBe(true);
    for (const h of ["172.32.0.1", "8.8.8.8", "example.com", "[2001:db8::1]"]) expect(isLocalHost(h)).toBe(false);
  });

  it("reach from an https page", () => {
    const page = { protocol: "https:" };
    expect(reachOf("https://jellyfin.example.com", page, false)).toBe("direct");
    expect(reachOf("https://192-168-1-20.abc.plex.direct:32400", page, false)).toBe("direct");
    expect(reachOf("http://192.168.1.20:8096", page, true)).toBe("localNetwork");
    expect(reachOf("http://nas.local:5005", page, true)).toBe("localNetwork");
    expect(reachOf("http://192.168.1.20:8096", page, false)).toBe("blocked");
    expect(reachOf("http://nas:5005", page, true)).toBe("blocked");
  });
  it("reach from an http page (the dev server): everything is direct", () => {
    expect(reachOf("http://nas:5005", { protocol: "http:" }, false)).toBe("direct");
  });
});
```

  `folderRules.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { isSeasonFolder, isVideoName, showFolderName, skipsFile, skipsFolder } from "./folderRules";

describe("folder rules", () => {
  it("videos by extension, any case", () => {
    for (const n of ["a.mp4", "a.M4V", "a.mov", "a.mkv", "a.avi", "a.webm", "a.ts", "a.m2ts", "a.wmv", "a.flv", "a.mpg"]) expect(isVideoName(n)).toBe(true);
    for (const n of ["a.srt", "a.nfo", "a", "a.mp3"]) expect(isVideoName(n)).toBe(false);
  });
  it("skipped folders and files", () => {
    for (const n of [".git", ".Trashes", "@eaDir", "#recycle", "Sample", "Subs", "Screens"]) expect(skipsFolder(n)).toBe(true);
    expect(skipsFolder("Movies")).toBe(false);
    expect(skipsFile("._Movie.mp4")).toBe(true);
    expect(skipsFile("Movie.mp4")).toBe(false);
  });
  it("season folders", () => {
    for (const n of ["Season 01", "S2", "Series 3", "Staffel 1", "Saison 2", "Specials", "season1"]) expect(isSeasonFolder(n)).toBe(true);
    for (const n of ["Seasons", "Flash Gordon", "S", "Season"]) expect(isSeasonFolder(n)).toBe(false);
  });
  it("the show's folder", () => {
    expect(showFolderName("Shows/Flash Gordon/Season 01/E01.mkv")).toBe("Flash Gordon");
    expect(showFolderName("Season 01/E01.mkv")).toBe("Season 01");
    expect(showFolderName("E01.mkv")).toBeUndefined();
  });
});
```

  `sidecarSubtitles.test.ts` (native `SidecarSubtitlesTests`):

```ts
import { describe, expect, it } from "vitest";
import { sidecarsOf, sidecarTags } from "./sidecarSubtitles";

const V = "Sintel (2010).mkv";
describe("sidecar subtitles", () => {
  it.each([
    ["Sintel (2010).srt", { forced: false, sdh: false }],
    ["Sintel (2010).en.srt", { language: "en", forced: false, sdh: false }],
    ["sintel (2010).EN.vtt", { language: "EN", forced: false, sdh: false }],
    ["Sintel (2010).eng.forced.srt", { language: "eng", forced: true, sdh: false }],
    ["Sintel (2010).English.SDH.vtt", { language: "en", forced: false, sdh: true }],
    ["Sintel (2010).en.hi.srt", { language: "en", forced: false, sdh: true }],
    ["Sintel (2010).hi.srt", { language: "hi", forced: false, sdh: false }],
    ["Sintel (2010).pt-BR.srt", { language: "pt-BR", forced: false, sdh: false }],
    ["Sintel (2010).farsi.srt", { language: "fa", forced: false, sdh: false }],
    ["Sintel (2010).und.default.srt", { forced: false, sdh: false }],
    ["Sintel (2010).foreign.srt", { forced: true, sdh: false }],
  ])("%s", (name, tags) => { expect(sidecarTags(name, V)).toEqual(tags); });
  it.each(["Sintel (2010) Part 2.srt", "Sintel (2010).Director's Cut.srt", "Sintel (2010).en.fr.srt", ".Sintel (2010).srt", "Sintel (2010).en.ass", "Other.srt"])(
    "%s isn't the video's", (name) => { expect(sidecarTags(name, V)).toBeUndefined(); });
  it("finds them among a folder's names, in order", () => {
    expect(sidecarsOf(V, ["Sintel (2010).mkv", "Sintel (2010).fr.srt", "x.srt", "Sintel (2010).srt"])).toEqual(["Sintel (2010).fr.srt", "Sintel (2010).srt"]);
  });
});
```

  `http.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { HttpError, ReachError, request, requestJSON, TimeoutError } from "./http";

const r = (f: typeof fetch, timeoutMs = 1000) => ({ fetch: f, service: "Jellyfin", timeoutMs });

describe("requests", () => {
  it("JSON on 2xx", async () => {
    expect(await requestJSON(r(async () => new Response('{"a":1}')), "https://x/y")).toEqual({ a: 1 });
  });
  it("an HTTP error carries the service and status, never the URL", async () => {
    const e = await request(r(async () => new Response("", { status: 401 })), "https://x/y?token=SECRET").catch((x) => x);
    expect(e).toBeInstanceOf(HttpError);
    expect(e.status).toBe(401);
    expect(String(e.message)).not.toContain("SECRET");
    expect(String(e.message)).not.toContain("https://x");
  });
  it("a network or CORS failure is a ReachError", async () => {
    const e = await request(r(async () => { throw new TypeError("Failed to fetch"); }), "https://x").catch((x) => x);
    expect(e).toBeInstanceOf(ReachError);
  });
  it("too slow is a TimeoutError", async () => {
    const slow: typeof fetch = (_u, init) => new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
    expect(await request(r(slow, 10), "https://x").catch((x) => x)).toBeInstanceOf(TimeoutError);
  });
  it("the caller's abort passes through as an AbortError", async () => {
    const slow: typeof fetch = (_u, init) => new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
    const c = new AbortController();
    const p = request(r(slow, 1000), "https://x", undefined, c.signal);
    c.abort();
    expect((await p.catch((x) => x)).name).toBe("AbortError");
  });
});
```

- [ ] **Step 2: Run** `npx vitest run src/lib/mediaServers`. Expected: FAIL (modules missing).
- [ ] **Step 3: Implement.**

  `types.ts`: exactly the block in spec 2.4 plus the Interfaces above, except `SourceKey`, which it re-exports
  (`export type { SourceKey } from "./sourceID"`) so there is one definition. Import `LibraryEntry` as a type from
  `../library` and `MarkerSource` from `../player/markers` (type-only imports, so nothing joins the first load).

  `serverAddress.ts`:

```ts
/** Server addresses as native's ServerAddress, and whether this page can reach one (spec 2.1). */
export type AddressProblem = "empty" | "invalid" | "insecureRemote";
export class AddressError extends Error {
  constructor(readonly problem: AddressProblem) { super(problem); this.name = "AddressError"; }
}

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function privateIPv4(host: string): boolean {
  const m = IPV4.exec(host);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31);
}
function privateIPv6(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (!h.includes(":")) return false;
  if (h === "::1") return true;
  const first = parseInt(h.split(":")[0] || "0", 16);
  return (first & 0xffc0) === 0xfe80 || (first & 0xfe00) === 0xfc00;
}
/** A private IP literal or a `.local` name: what Chromium's Local Network Access lets an https page reach. */
function privateLiteralOrMDNS(host: string): boolean {
  return privateIPv4(host) || privateIPv6(host) || host.toLowerCase().endsWith(".local");
}

export function isLocalHost(host: string): boolean {
  const h = host.toLowerCase();
  if (h === "localhost" || privateLiteralOrMDNS(h)) return true;
  return !h.includes(".") && !h.includes(":") && !IPV4.test(h) && h.length > 0; // a single-label name: "nas"
}

export function normalizeAddress(text: string): string {
  const t = text.trim();
  if (!t) throw new AddressError("empty");
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(t);
  let url: URL;
  try {
    if (hasScheme) url = new URL(t);
    else {
      const probe = new URL(`http://${t}`);
      url = new URL(`${isLocalHost(probe.hostname) ? "http" : "https"}://${t}`);
    }
  } catch {
    throw new AddressError("invalid");
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname) throw new AddressError("invalid");
  if (url.protocol === "http:" && !isLocalHost(url.hostname)) throw new AddressError("insecureRemote");
  const path = url.pathname.replace(/\/+$/, "");
  return `${url.protocol}//${url.host}${path}`;
}

export type Reach = "direct" | "localNetwork" | "blocked";

export function reachOf(address: string, page: { protocol: string }, localNetworkAccess: boolean): Reach {
  const url = new URL(address);
  if (url.protocol === "https:" || page.protocol === "http:") return "direct";
  return localNetworkAccess && privateLiteralOrMDNS(url.hostname) ? "localNetwork" : "blocked";
}

let lna: Promise<boolean> | undefined;
/** Chromium's Local Network Access (Chrome 142+, Edge): the permission is known to the browser. */
export function detectLocalNetworkAccess(): Promise<boolean> {
  lna ??= (async () => {
    try {
      await navigator.permissions.query({ name: "local-network-access" as PermissionName });
      return true;
    } catch {
      return typeof Request !== "undefined" && "targetAddressSpace" in Request.prototype;
    }
  })();
  return lna;
}

export const REACH_BLOCKED = "This browser can't reach http:// addresses from a secure page. Use the server's https:// address.";
export const REACH_ASKS = "This browser will ask to let Putio & Chill reach devices on your network. Allow it.";
```

  `URL` lowercases the host and drops the default port. `url.host` keeps brackets for IPv6. A typed `user:pass@` is
  dropped because only `host` and `pathname` are used.

  `folderRules.ts`: a direct port of the Swift above. `skipsFolder` uses `isSkippedFolder` from `../library`. Export
  it there as `export const isSkippedFolder = (name: string) => SKIPPED_FOLDERS.has(name.trim().toLowerCase());` and
  use it where `library.ts` checks the set today.

```ts
import { isSkippedFolder } from "../library";

export const FOLDER_RULES = { maxDepth: 6, maxFiles: 20_000, maxVisited: 100_000, maxFolders: 5_000, maxSubtitleBytes: 5 * 1_048_576 } as const;
const VIDEO = new Set(["mp4", "m4v", "mov", "mkv", "avi", "webm", "ts", "m2ts", "wmv", "flv", "mpg"]);
const extensionOf = (name: string) => { const i = name.lastIndexOf("."); return i > 0 ? name.slice(i + 1).toLowerCase() : ""; };
export const isVideoName = (name: string) => VIDEO.has(extensionOf(name));
export function skipsFolder(name: string): boolean {
  const lowered = name.trim().toLowerCase();
  return lowered.startsWith(".") || lowered === "@eadir" || lowered === "#recycle" || isSkippedFolder(name);
}
export const skipsFile = (name: string) => name.startsWith(".");
export const isSeasonFolder = (name: string) => /^(season|series|staffel|saison|s)\s*\d+$|^specials$/i.test(name.trim());
export function showFolderName(path: string): string | undefined {
  const folders = path.split("/").filter(Boolean).slice(0, -1);
  return [...folders].reverse().find((f) => !isSeasonFolder(f)) ?? folders[folders.length - 1];
}
```

  `folderRules.ts` imports `library.ts`, so it is only ever imported from lazy chunks (the clients). Check this in
  Step 5.

  `sidecarSubtitles.ts`: a port of the Swift above. Language codes are checked with
  `new Intl.DisplayNames(["en"], { type: "language", fallback: "none" }).of(code)`, so an ISO code gives a name and
  anything else `undefined`. Bibliographic 3-letter codes ("ger", "fre", "per") canonicalize through `Intl` too.
  English names map from every 2-letter code `aa`…`zz` that `Intl` names, made once lazily, plus `farsi: "fa"`:

```ts
const EXTENSIONS = new Set(["srt", "vtt"]);
const NOT_LANGUAGES = new Set(["und", "zxx", "mul", "ext"]);
export interface SidecarTags { language?: string; forced: boolean; sdh: boolean }

const stemOf = (name: string) => { const i = name.lastIndexOf("."); return i > 0 ? name.slice(0, i) : name; };
export const isSubtitleName = (name: string) => !name.startsWith(".") && EXTENSIONS.has(name.slice(name.lastIndexOf(".") + 1).toLowerCase()) && name.lastIndexOf(".") > 0;

let names: Map<string, string> | undefined;
const display = () => new Intl.DisplayNames(["en"], { type: "language", fallback: "none" });
function englishNames(): Map<string, string> {
  if (names) return names;
  names = new Map([["farsi", "fa"]]);
  const d = display();
  const letters = "abcdefghijklmnopqrstuvwxyz";
  for (const a of letters) for (const b of letters) {
    const name = d.of(a + b)?.toLowerCase();
    if (name && /^\p{L}+$/u.test(name) && !names.has(name)) names.set(name, a + b);
  }
  return names;
}
function languageCode(tag: string): string | undefined {
  const parts = tag.split(/[-_]/);
  const first = parts[0]!;
  if (/^[A-Za-z]{2,3}$/.test(first) && parts.length <= 2) {
    try { if (display().of(first.toLowerCase())) return tag; } catch { /* not a language tag */ }
  }
  if (tag.length > 3 && /^\p{L}+$/u.test(tag)) return englishNames().get(tag.toLowerCase());
  return undefined;
}

export function sidecarTags(subtitle: string, video: string): SidecarTags | undefined {
  if (!isSubtitleName(subtitle)) return undefined;
  const base = stemOf(video);
  const stem = stemOf(subtitle);
  if (!base || stem.length < base.length || stem.slice(0, base.length).toLowerCase() !== base.toLowerCase()) return undefined;
  const rest = stem.slice(base.length);
  if (!rest) return { forced: false, sdh: false };
  if (!rest.startsWith(".")) return undefined;
  let language: string | undefined;
  let forced = false, sdh = false;
  for (const tag of rest.slice(1).split(".")) {
    const t = tag.toLowerCase();
    if (t === "forced" || t === "foreign") forced = true;
    else if (t === "sdh" || t === "cc") sdh = true;
    else if (t === "default" || NOT_LANGUAGES.has(t)) continue;
    else if (t === "hi" && language !== undefined) sdh = true;
    else {
      const code = language === undefined ? languageCode(tag) : undefined;
      if (code === undefined) return undefined;
      language = code;
    }
  }
  return language === undefined ? { forced, sdh } : { language, forced, sdh };
}
export const sidecarsOf = (video: string, names: string[]) => names.filter((n) => sidecarTags(n, video) !== undefined);
```

  If Node's ICU names "per" or "ger" differently from Safari's, the test above doesn't depend on it. Leave those
  cases to `Intl`, as native leaves them to `Locale`.

  `http.ts`:

```ts
/** Requests to media servers: a timeout per request, the caller's abort, and errors that name only the service and
 * the status (never a URL or a header: they can hold a token). */
export class HttpError extends Error {
  constructor(readonly service: string, readonly status: number) { super(`${service} answered ${status}.`); this.name = "HttpError"; }
}
export class ReachError extends Error {
  constructor(readonly service: string) { super(`Couldn't reach ${service}.`); this.name = "ReachError"; }
}
export class TimeoutError extends Error {
  constructor(readonly service: string) { super(`${service} took too long.`); this.name = "TimeoutError"; }
}
export interface Requester { fetch: typeof fetch; service: string; timeoutMs: number }

export async function request(r: Requester, url: string, init: RequestInit = {}, signal?: AbortSignal): Promise<Response> {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), r.timeoutMs);
  const onAbort = () => timeout.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const response = await r.fetch(url, { ...init, signal: timeout.signal, credentials: "omit" });
    if (!response.ok) throw new HttpError(r.service, response.status);
    return response;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    if (timeout.signal.aborted) throw new TimeoutError(r.service);
    throw new ReachError(r.service);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

export async function requestJSON<T>(r: Requester, url: string, init: RequestInit = {}, signal?: AbortSignal): Promise<T> {
  const response = await request(r, url, { ...init, headers: { Accept: "application/json", ...(init.headers as Record<string, string> | undefined) } }, signal);
  const text = await response.text();
  return (text ? JSON.parse(text) : {}) as T;
}

/** fetch's option for Chromium's Local Network Access; ignored elsewhere. */
export const localNetworkInit = (reach: "direct" | "localNetwork" | "blocked"): RequestInit =>
  reach === "localNetwork" ? ({ targetAddressSpace: "local" } as RequestInit) : {};
```

- [ ] **Step 4: Run** `npx vitest run src/lib/mediaServers`. Expected: PASS.
- [ ] **Step 5: Checks and commit** ("Media servers: addresses and reach, folder rules, sidecar subtitles,
  requests"). Before committing, confirm `grep -rn "mediaServers/folderRules\|mediaServers/sidecar" src --include=*.tsx`
  finds nothing (no first-load import).

---

### Task 4: The saved servers and their secrets

**Files:**
- Create: `src/lib/mediaServers/store.ts`, `store.test.ts`
- Modify: `src/lib/storage.ts` (`mediaServers: "pc.mediaServers.v1"`, `mediaServerSecrets: "pc.mediaServerSecrets.v1"`,
  `deviceID: "pc.deviceID.v1"`)
- Port: `SourceRegistry.swift` (records, secrets' account names, the Plex server merge), `WebDAVSetup.swift` (edit
  rules)

**Interfaces:**

```ts
export interface JellyfinServer { serverID: string; name: string; address: string; userID: string; userName: string }
export interface PlexConnection { uri: string; isLocal: boolean; isRelay: boolean }
export interface PlexServerRecord { serverID: string; name: string; connections: PlexConnection[]; connection?: string; isHidden: boolean }
export interface WebDAVServer { id: string; name: string; address: string; username?: string; hasPassword: boolean }
export interface FolderRecord { id: string; name: string }
export interface MediaServers {
  version: 1; jellyfin: JellyfinServer[]; plexAccount?: { username: string; uuid: string }; plexServers: PlexServerRecord[];
  plexCheckedAt?: number; webdav: WebDAVServer[]; folders: FolderRecord[];
}
export type SecretName = `jellyfin.${string}` | "plex.account" | `plex.${string}` | `webdav.${string}`;

export class MediaServerStore {
  constructor(storageKeys?: { list: string; secrets: string; device: string });
  get value(): MediaServers;
  subscribe(listener: () => void): () => void;
  deviceID(): string;
  secret(name: SecretName): string | undefined;
  hasAny(): boolean;
  libraryCount(putio: boolean): number; // the hub row: put.io + Jellyfin + shown Plex servers + WebDAV + folders
  addJellyfin(server: JellyfinServer, token: string): void;      // same serverID: replaced
  removeJellyfin(serverID: string): void;
  setPlexAccount(account: { username: string; uuid: string }, token: string): void;
  setPlexServers(servers: { serverID: string; name: string; connections: PlexConnection[]; accessToken: string }[], now: number): void;
  setPlexHidden(serverID: string, hidden: boolean): void;
  setPlexConnection(serverID: string, uri: string | undefined): void;
  removePlex(): void;                                            // account, servers, every plex.* secret
  addWebDAV(server: Omit<WebDAVServer, "hasPassword">, password: string | undefined): void;
  updateWebDAV(server: Omit<WebDAVServer, "hasPassword">, password: string | undefined): void; // empty: keep for the same user
  removeWebDAV(id: string): void;
  addFolder(folder: FolderRecord): void;
  removeFolder(id: string): void;
}
export const mediaServers: MediaServerStore;
export function useMediaServers(): MediaServers; // useSyncExternalStore
```

- [ ] **Step 1: Write the failing test** `store.test.ts`:

```ts
import { beforeEach, describe, expect, it } from "vitest";
import { memoryLocalStorage } from "../testStorage";
import { MediaServerStore } from "./store";

const K = { list: "t.list", secrets: "t.secrets", device: "t.device" };
const jf = { serverID: "s1", name: "Home", address: "http://192.168.1.20:8096", userID: "u1", userName: "alex" };

describe("media server store", () => {
  let disk: Map<string, string>;
  beforeEach(() => { disk = memoryLocalStorage(); });

  it("keeps secrets apart from the list, under native's names", () => {
    const s = new MediaServerStore(K);
    s.addJellyfin(jf, "TOKEN-1");
    expect(disk.get("t.list")).not.toContain("TOKEN-1");
    expect(JSON.parse(disk.get("t.secrets")!)).toEqual({ "jellyfin.s1": "TOKEN-1" });
    expect(new MediaServerStore(K).secret("jellyfin.s1")).toBe("TOKEN-1");
    s.removeJellyfin("s1");
    expect(s.secret("jellyfin.s1")).toBeUndefined();
    expect(s.value.jellyfin).toEqual([]);
  });
  it("one device id, made once", () => {
    const id = new MediaServerStore(K).deviceID();
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(new MediaServerStore(K).deviceID()).toBe(id);
  });
  it("Plex servers replaced, keeping hidden flags and the address in use; an empty list never wipes known servers", () => {
    const s = new MediaServerStore(K);
    s.setPlexAccount({ username: "alex", uuid: "u" }, "ACCOUNT");
    const conn = [{ uri: "https://a.plex.direct:32400", isLocal: true, isRelay: false }];
    s.setPlexServers([{ serverID: "m1", name: "Living Room", connections: conn, accessToken: "T1" }], 1);
    s.setPlexHidden("m1", true);
    s.setPlexConnection("m1", conn[0]!.uri);
    s.setPlexServers([{ serverID: "m1", name: "Living Room 2", connections: conn, accessToken: "T2" }, { serverID: "m2", name: "Office", connections: [], accessToken: "T3" }], 2);
    expect(s.value.plexServers).toEqual([
      { serverID: "m1", name: "Living Room 2", connections: conn, connection: conn[0]!.uri, isHidden: true },
      { serverID: "m2", name: "Office", connections: [], isHidden: false },
    ]);
    expect(s.secret("plex.m1")).toBe("T2");
    s.setPlexServers([], 3);
    expect(s.value.plexServers).toHaveLength(2);
    expect(s.value.plexCheckedAt).toBe(3);
    s.removePlex();
    expect(s.value.plexAccount).toBeUndefined();
    expect(s.value.plexServers).toEqual([]);
    expect(s.secret("plex.account")).toBeUndefined();
    expect(s.secret("plex.m1")).toBeUndefined();
  });
  it("a WebDAV edit keeps the password for the same user and drops it for another", () => {
    const s = new MediaServerStore(K);
    const dav = { id: "d1", name: "NAS", address: "https://dav.example.com", username: "alex" };
    s.addWebDAV(dav, "PW");
    s.updateWebDAV({ ...dav, name: "My NAS" }, "");
    expect(s.secret("webdav.d1")).toBe("PW");
    expect(s.value.webdav[0]).toMatchObject({ name: "My NAS", hasPassword: true });
    s.updateWebDAV({ ...dav, username: "sam" }, "");
    expect(s.secret("webdav.d1")).toBeUndefined();
    expect(s.value.webdav[0]?.hasPassword).toBe(false);
  });
  it("counts libraries and tells listeners", () => {
    const s = new MediaServerStore(K);
    let told = 0;
    s.subscribe(() => { told++; });
    expect(s.hasAny()).toBe(false);
    s.addFolder({ id: "f1", name: "Home Videos" });
    expect(s.hasAny()).toBe(true);
    expect(s.libraryCount(true)).toBe(2);
    expect(told).toBe(1);
  });
  it("reads an older or broken record as empty", () => {
    disk.set("t.list", "{not json");
    expect(new MediaServerStore(K).value.jellyfin).toEqual([]);
  });
});
```

- [ ] **Step 2: Run** `npx vitest run src/lib/mediaServers/store.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `store.ts`. It is small and on the first load (the App asks `hasAny()` and the hub row
  counts):

```ts
/** The media servers added in this browser (native: LocalStore lists + the device-only keychain). Secrets live under
 * their own key with native's keychain account names; neither key is ever in a profile file. Kept across a put.io
 * sign-out: they are this browser's. */
import { useSyncExternalStore } from "react";
import { keys, readJSON, writeJSON } from "../storage";
// (the interfaces above)

const EMPTY: MediaServers = { version: 1, jellyfin: [], plexServers: [], webdav: [], folders: [] };

function readList(key: string): MediaServers {
  const raw = readJSON<Partial<MediaServers> | null>(key, null);
  if (!raw || typeof raw !== "object") return { ...EMPTY };
  return {
    version: 1,
    jellyfin: Array.isArray(raw.jellyfin) ? raw.jellyfin : [],
    plexAccount: raw.plexAccount,
    plexServers: Array.isArray(raw.plexServers) ? raw.plexServers : [],
    plexCheckedAt: raw.plexCheckedAt,
    webdav: Array.isArray(raw.webdav) ? raw.webdav : [],
    folders: Array.isArray(raw.folders) ? raw.folders : [],
  };
}

export class MediaServerStore {
  private list: MediaServers;
  private secrets: Record<string, string>;
  private listeners = new Set<() => void>();
  constructor(private readonly k = { list: keys.mediaServers, secrets: keys.mediaServerSecrets, device: keys.deviceID }) {
    this.list = readList(k.list);
    this.secrets = readJSON<Record<string, string>>(k.secrets, {});
  }
  get value(): MediaServers { return this.list; }
  subscribe(listener: () => void): () => void { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  /** Another tab changed the servers: read them again. */
  reload(): void { this.list = readList(this.k.list); this.secrets = readJSON(this.k.secrets, {}); this.emit(); }

  private save(list: MediaServers, secrets?: Record<string, string>) {
    this.list = list;
    writeJSON(this.k.list, list);
    if (secrets) { this.secrets = secrets; writeJSON(this.k.secrets, secrets); }
    this.emit();
  }
  private emit() { for (const l of [...this.listeners]) l(); }
  private withSecret(name: string, value: string | undefined): Record<string, string> {
    const next = { ...this.secrets };
    if (value === undefined) delete next[name]; else next[name] = value;
    return next;
  }

  deviceID(): string {
    let id = readJSON<string | null>(this.k.device, null);
    if (typeof id !== "string") { id = crypto.randomUUID(); writeJSON(this.k.device, id); }
    return id;
  }
  secret(name: SecretName): string | undefined { return this.secrets[name]; }
  hasAny(): boolean {
    const l = this.list;
    return l.jellyfin.length + l.plexServers.length + l.webdav.length + l.folders.length > 0 || l.plexAccount !== undefined;
  }
  libraryCount(putio: boolean): number {
    const l = this.list;
    return (putio ? 1 : 0) + l.jellyfin.length + l.plexServers.filter((s) => !s.isHidden).length + l.webdav.length + l.folders.length;
  }

  addJellyfin(server: JellyfinServer, token: string): void {
    this.save({ ...this.list, jellyfin: [...this.list.jellyfin.filter((s) => s.serverID !== server.serverID), server] },
      this.withSecret(`jellyfin.${server.serverID}`, token));
  }
  removeJellyfin(serverID: string): void {
    this.save({ ...this.list, jellyfin: this.list.jellyfin.filter((s) => s.serverID !== serverID) }, this.withSecret(`jellyfin.${serverID}`, undefined));
  }
  setPlexAccount(account: { username: string; uuid: string }, token: string): void {
    this.save({ ...this.list, plexAccount: account }, this.withSecret("plex.account", token));
  }
  setPlexServers(servers: { serverID: string; name: string; connections: PlexConnection[]; accessToken: string }[], now: number): void {
    if (servers.length === 0 && this.list.plexServers.length > 0) { this.save({ ...this.list, plexCheckedAt: now }); return; }
    const before = new Map(this.list.plexServers.map((s) => [s.serverID, s]));
    let secrets = { ...this.secrets };
    for (const s of this.list.plexServers) delete secrets[`plex.${s.serverID}`];
    const plexServers = servers.map((s): PlexServerRecord => {
      secrets = { ...secrets, [`plex.${s.serverID}`]: s.accessToken };
      const old = before.get(s.serverID);
      const record: PlexServerRecord = { serverID: s.serverID, name: s.name, connections: s.connections, isHidden: old?.isHidden ?? false };
      if (old?.connection && s.connections.some((c) => c.uri === old.connection)) record.connection = old.connection;
      return record;
    });
    this.save({ ...this.list, plexServers, plexCheckedAt: now }, secrets);
  }
  setPlexHidden(serverID: string, hidden: boolean): void {
    this.save({ ...this.list, plexServers: this.list.plexServers.map((s) => (s.serverID === serverID ? { ...s, isHidden: hidden } : s)) });
  }
  setPlexConnection(serverID: string, uri: string | undefined): void {
    const current = this.list.plexServers.find((s) => s.serverID === serverID);
    if (!current || current.connection === uri) return;
    this.save({ ...this.list, plexServers: this.list.plexServers.map((s) => (s.serverID === serverID ? { ...s, connection: uri } : s)) });
  }
  removePlex(): void {
    const secrets = Object.fromEntries(Object.entries(this.secrets).filter(([k]) => !k.startsWith("plex.")));
    const { plexAccount: _gone, plexCheckedAt: _at, ...rest } = this.list;
    this.save({ ...rest, plexServers: [] }, secrets);
  }
  addWebDAV(server: Omit<WebDAVServer, "hasPassword">, password: string | undefined): void {
    const has = Boolean(password);
    this.save({ ...this.list, webdav: [...this.list.webdav.filter((s) => s.id !== server.id), { ...server, hasPassword: has }] },
      this.withSecret(`webdav.${server.id}`, has ? password : undefined));
  }
  updateWebDAV(server: Omit<WebDAVServer, "hasPassword">, password: string | undefined): void {
    const old = this.list.webdav.find((s) => s.id === server.id);
    const keep = !password && old?.hasPassword === true && old.username === server.username;
    const value = password ? password : keep ? this.secrets[`webdav.${server.id}`] : undefined;
    this.save({ ...this.list, webdav: this.list.webdav.map((s) => (s.id === server.id ? { ...server, hasPassword: value !== undefined } : s)) },
      this.withSecret(`webdav.${server.id}`, value));
  }
  removeWebDAV(id: string): void {
    this.save({ ...this.list, webdav: this.list.webdav.filter((s) => s.id !== id) }, this.withSecret(`webdav.${id}`, undefined));
  }
  addFolder(folder: FolderRecord): void { this.save({ ...this.list, folders: [...this.list.folders.filter((f) => f.id !== folder.id), folder] }); }
  removeFolder(id: string): void { this.save({ ...this.list, folders: this.list.folders.filter((f) => f.id !== id) }); }
}

export const mediaServers = new MediaServerStore();
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => { if (e.key === keys.mediaServers || e.key === keys.mediaServerSecrets) mediaServers.reload(); });
}
export function useMediaServers(): MediaServers {
  return useSyncExternalStore((l) => mediaServers.subscribe(l), () => mediaServers.value);
}
```

  If `noUnusedLocals` flags the `_gone` / `_at` destructuring, build `rest` with
  `const rest = { ...this.list }; delete rest.plexAccount; delete rest.plexCheckedAt;` instead.
- [ ] **Step 4: Run** the test. Expected: PASS.
- [ ] **Step 5: Checks and commit** ("Media servers: the saved servers and their secrets, per browser"). Read the
  first-load size in the build output; the store adds about 1.5 kB.

---

### Task 5: Jellyfin

**Files:**
- Create: `src/lib/mediaServers/jellyfin/client.ts`, `client.test.ts`, `signIn.ts`, `signIn.test.ts`, `source.ts`,
  `source.test.ts`, `src/lib/mediaServers/noSecretsInURLs.test.ts`
- Modify: `src/lib/mediaServers/http.ts` (`CLIENT_NAME = "Putio and Chill"`, `CLIENT_VERSION = "5.0"`)
- Port: `AMDBCore/Jellyfin/JellyfinClient.swift`, `JellyfinModels.swift`, `AMDBKit/MediaServers/JellyfinSignIn.swift`,
  `JellyfinSource.swift`; tests `JellyfinClientTests.swift`, `JellyfinSourceTests.swift`

**Interfaces:**

```ts
// client.ts
export interface JellyfinAuth { accessToken: string; userID: string; userName: string; serverID: string }
export interface JellyfinItem {
  Id: string; Name?: string; Type?: string; SeriesId?: string; SeriesName?: string; ParentIndexNumber?: number; IndexNumber?: number;
  ProviderIds?: Record<string, string>; Path?: string; Container?: string; RunTimeTicks?: number; DateCreated?: string;
  MediaSources?: { Id?: string; Container?: string; Size?: number; MediaStreams?: JellyfinStream[] }[];
  UserData?: { PlaybackPositionTicks?: number; Played?: boolean; LastPlayedDate?: string };
}
export interface JellyfinStream { Type?: string; Index?: number; Codec?: string; Language?: string; DisplayTitle?: string; IsForced?: boolean; IsHearingImpaired?: boolean; IsExternal?: boolean; IsTextSubtitleStream?: boolean }
export class JellyfinClient {
  constructor(p: { address: string; deviceID: string; token?: string; fetch: typeof fetch; timeoutMs?: number; localNetwork?: boolean });
  authorization(): string;                                // the MediaBrowser header value
  publicInfo(signal?: AbortSignal): Promise<{ name: string; serverID: string; version?: string }>;
  signIn(username: string, password: string): Promise<JellyfinAuth>;
  quickConnectEnabled(): Promise<boolean>;
  quickConnectStart(): Promise<{ secret: string; code: string }>;
  quickConnectApproved(secret: string): Promise<boolean>;
  quickConnectSignIn(secret: string): Promise<JellyfinAuth>;
  signOut(): Promise<void>;                               // Sessions/Logout, never throws
  views(userID: string, signal?: AbortSignal): Promise<{ id: string; kind: "movies" | "tvshows" }[]>;
  items(userID: string, parentID: string, types: string, signal?: AbortSignal): Promise<JellyfinItem[]>; // every page
  item(userID: string, itemID: string): Promise<JellyfinItem>;
  segments(itemID: string): Promise<{ intro?: { start: number; end: number }; creditsStart?: number }>;
  report(kind: "Playing" | "Progress" | "Stopped", body: { itemID: string; mediaSourceID?: string; playSessionID: string; seconds: number; paused?: boolean }): Promise<void>;
  setPlayed(userID: string, itemID: string, played: boolean): Promise<void>;
  hlsURL(itemID: string, mediaSourceID: string | undefined, playSessionID: string): string;
  originalURL(itemID: string): string;
  subtitleURL(itemID: string, mediaSourceID: string, index: number): string;
}
export const ticksToSeconds: (ticks: number) => number; // floor(ticks / 1e7)

// signIn.ts
export type JellyfinSignInState =
  | { step: "address" } | { step: "checking" }
  | { step: "choose"; address: string; serverName: string; quickConnect: boolean; reach: Reach }
  | { step: "waiting"; address: string; serverName: string; code: string }
  | { step: "signingIn" }
  | { step: "done"; server: JellyfinServer; token: string }
  | { step: "failed"; message: string; back: "address" | "choose" };
export class JellyfinSignIn {
  constructor(deps: { fetch: typeof fetch; deviceID: string; page: { protocol: string }; localNetworkAccess: () => Promise<boolean>; sleep?: (ms: number) => Promise<void>; now?: () => number });
  state: JellyfinSignInState;
  onChange?: (s: JellyfinSignInState) => void;
  check(addressText: string): Promise<void>;
  withPassword(username: string, password: string): Promise<void>;
  withQuickConnect(): Promise<void>;
  cancel(): void;
}
export const JELLYFIN_TEXT: { badAddress: string; insecure: string; unreachable: string; wrongPassword: string; couldntSignIn: string; codeTimedOut: string; quickConnectFailed: string; noIdentity: string };

// source.ts
export class JellyfinSource implements MediaSource {
  constructor(p: { server: JellyfinServer; token: string; deviceID: string; fetch: typeof fetch; localNetwork: boolean });
  // MediaSource members (types.ts), plus markers through sharedMarkers(client.segments)
}
export function jellyfinItems(serverID: string, items: JellyfinItem[], series: Map<string, JellyfinItem>): Promise<SourceItem[]>;
```

- [ ] **Step 1: Write the failing tests.** `client.test.ts` drives `JellyfinClient` with a recording fake `fetch`:

```ts
import { describe, expect, it } from "vitest";
import { JellyfinClient, ticksToSeconds } from "./client";

function recorder(answers: Record<string, unknown | ((req: Request) => Response)>) {
  const seen: Request[] = [];
  const f: typeof fetch = async (input, init) => {
    const req = new Request(input as string, init);
    seen.push(req);
    const u = new URL(req.url);
    const key = `${req.method} ${u.pathname}`;
    const a = answers[key];
    if (a === undefined) return new Response("", { status: 404 });
    return typeof a === "function" ? (a as (r: Request) => Response)(req) : new Response(JSON.stringify(a), { headers: { "content-type": "application/json" } });
  };
  return { f, seen };
}
const client = (f: typeof fetch, token?: string) => new JellyfinClient({ address: "http://192.168.1.20:8096", deviceID: "dev-1", token, fetch: f });

describe("Jellyfin client", () => {
  it("sends native's header, with the token only in it", async () => {
    const { f, seen } = recorder({ "GET /System/Info/Public": { ServerName: "Home", Id: "s1", Version: "10.10.3" } });
    expect(await client(f, "TOKEN").publicInfo()).toEqual({ name: "Home", serverID: "s1", version: "10.10.3" });
    expect(seen[0]!.headers.get("authorization")).toBe('MediaBrowser Client="Putio and Chill", Device="Web browser", DeviceId="dev-1", Version="5.0", Token="TOKEN"');
    expect(seen[0]!.url).not.toContain("TOKEN");
  });
  it("signs in by name", async () => {
    const { f, seen } = recorder({ "POST /Users/AuthenticateByName": { AccessToken: "T", User: { Id: "u1", Name: "alex" }, ServerId: "s1" } });
    expect(await client(f).signIn("alex", "pw")).toEqual({ accessToken: "T", userID: "u1", userName: "alex", serverID: "s1" });
    expect(await seen[0]!.json()).toEqual({ Username: "alex", Pw: "pw" });
  });
  it("reads every page of items", async () => {
    const pages: Request[] = [];
    const { f } = recorder({
      "GET /Items": (req) => {
        pages.push(req);
        const start = Number(new URL(req.url).searchParams.get("startIndex"));
        const n = start === 0 ? 500 : 3;
        return new Response(JSON.stringify({ Items: Array.from({ length: n }, (_, i) => ({ Id: `i${start + i}` })), TotalRecordCount: 503 }));
      },
    });
    expect(await client(f, "T").items("u1", "v1", "Movie,Episode")).toHaveLength(503);
    const q = new URL(pages[0]!.url).searchParams;
    expect(Object.fromEntries(q)).toMatchObject({ userId: "u1", parentId: "v1", recursive: "true", includeItemTypes: "Movie,Episode", fields: "ProviderIds,MediaSources,DateCreated,Path", enableUserData: "true", sortBy: "SortName", startIndex: "0", limit: "500" });
  });
  it("segments: the earliest intro with an end after its start, the latest outro start; 404 is none", async () => {
    const { f } = recorder({ "GET /MediaSegments/e1": { Items: [
      { Type: "Intro", StartTicks: 450_000_000, EndTicks: 450_000_000 },
      { Type: "Intro", StartTicks: 150_000_000, EndTicks: 450_000_000 },
      { Type: "Outro", StartTicks: 3_000_000_000, EndTicks: 3_100_000_000 },
      { Type: "Outro", StartTicks: 3_700_000_000, EndTicks: 3_900_000_000 },
    ] } });
    expect(await client(f, "T").segments("e1")).toEqual({ intro: { start: 15, end: 45 }, creditsStart: 370 });
    expect(await client(f, "T").segments("nope")).toEqual({});
  });
  it("reports in ticks", async () => {
    const { f, seen } = recorder({ "POST /Sessions/Playing/Progress": {} });
    await client(f, "T").report("Progress", { itemID: "e1", mediaSourceID: "m1", playSessionID: "p1", seconds: 61.9, paused: true });
    expect(await seen[0]!.json()).toEqual({ ItemId: "e1", MediaSourceId: "m1", PlaySessionId: "p1", PositionTicks: 610_000_000, IsPaused: true });
  });
  it("stream addresses carry no token", () => {
    const c = client(async () => new Response(""), "TOKEN");
    expect(c.hlsURL("e1", "m1", "p1")).toBe("http://192.168.1.20:8096/Videos/e1/master.m3u8?mediaSourceId=m1&videoCodec=h264&audioCodec=aac&playSessionId=p1");
    expect(c.originalURL("e1")).toBe("http://192.168.1.20:8096/Videos/e1/stream?static=true");
    expect(c.subtitleURL("e1", "m1", 3)).toBe("http://192.168.1.20:8096/Videos/e1/m1/Subtitles/3/0/Stream.vtt");
  });
  it("ticks", () => { expect(ticksToSeconds(615_400_0000)).toBe(615); });
});
```

  `signIn.test.ts` drives the state machine with an injected `sleep` that resolves at once and a clock you move:

```ts
import { describe, expect, it } from "vitest";
import { JELLYFIN_TEXT, JellyfinSignIn } from "./signIn";

function server(o: { approveAfterPolls?: number; failPolls?: number; password?: string } = {}) {
  let polls = 0;
  const f: typeof fetch = async (input, init) => {
    const req = new Request(input as string, init);
    const p = new URL(req.url).pathname;
    const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
    if (p === "/System/Info/Public") return json({ ServerName: "Home", Id: "s1" });
    if (p === "/QuickConnect/Enabled") return json(true);
    if (p === "/QuickConnect/Initiate") return json({ Secret: "SEC", Code: "123456" });
    if (p === "/QuickConnect/Connect") {
      polls++;
      if (polls <= (o.failPolls ?? 0)) return json({}, 500);
      return json({ Authenticated: polls >= (o.approveAfterPolls ?? 1) });
    }
    if (p === "/Users/AuthenticateWithQuickConnect") return json({ AccessToken: "T", User: { Id: "u1", Name: "alex" }, ServerId: "s1" });
    if (p === "/Users/AuthenticateByName") {
      const body = await req.json() as { Pw: string };
      return body.Pw === (o.password ?? "pw") ? json({ AccessToken: "T", User: { Id: "u1", Name: "alex" }, ServerId: "s1" }) : json({}, 401);
    }
    return json({}, 404);
  };
  return { f, polls: () => polls };
}
const make = (f: typeof fetch, now = () => 0) => new JellyfinSignIn({ fetch: f, deviceID: "d", page: { protocol: "https:" }, localNetworkAccess: async () => true, sleep: async () => {}, now });

describe("Jellyfin sign-in", () => {
  it("address → choose (with the reach) → password → done", async () => {
    const s = make(server().f);
    await s.check("192.168.1.20:8096");
    expect(s.state).toEqual({ step: "choose", address: "http://192.168.1.20:8096", serverName: "Home", quickConnect: true, reach: "localNetwork" });
    await s.withPassword("alex", "pw");
    expect(s.state).toEqual({ step: "done", token: "T", server: { serverID: "s1", name: "Home", address: "http://192.168.1.20:8096", userID: "u1", userName: "alex" } });
  });
  it("a wrong password", async () => {
    const s = make(server().f);
    await s.check("https://jf.example.com");
    await s.withPassword("alex", "nope");
    expect(s.state).toEqual({ step: "failed", message: JELLYFIN_TEXT.wrongPassword, back: "choose" });
  });
  it("blocked addresses are refused before any request", async () => {
    let asked = 0;
    const s = new JellyfinSignIn({ fetch: async () => { asked++; return new Response("{}"); }, deviceID: "d", page: { protocol: "https:" }, localNetworkAccess: async () => false });
    await s.check("192.168.1.20:8096");
    expect(s.state).toMatchObject({ step: "failed", back: "address" });
    expect(asked).toBe(0);
  });
  it("Quick Connect: the code, then approval", async () => {
    const srv = server({ approveAfterPolls: 3 });
    const s = make(srv.f);
    const seen: string[] = [];
    s.onChange = (st) => seen.push(st.step);
    await s.check("https://jf.example.com");
    await s.withQuickConnect();
    expect(seen).toContain("waiting");
    expect(s.state).toMatchObject({ step: "done", token: "T" });
    expect(srv.polls()).toBe(3);
  });
  it("Quick Connect tolerates 2 failed polls, not 3", async () => {
    const a = make(server({ failPolls: 2, approveAfterPolls: 3 }).f);
    await a.check("https://jf.example.com");
    await a.withQuickConnect();
    expect(a.state.step).toBe("done");
    const b = make(server({ failPolls: 3 }).f);
    await b.check("https://jf.example.com");
    await b.withQuickConnect();
    expect(b.state).toEqual({ step: "failed", message: JELLYFIN_TEXT.quickConnectFailed, back: "choose" });
  });
  it("Quick Connect gives up after 300 s", async () => {
    let now = 0;
    const s = new JellyfinSignIn({ fetch: server({ approveAfterPolls: 1e9 }).f, deviceID: "d", page: { protocol: "https:" }, localNetworkAccess: async () => true, sleep: async () => { now += 3000; }, now: () => now });
    await s.check("https://jf.example.com");
    await s.withQuickConnect();
    expect(s.state).toEqual({ step: "failed", message: JELLYFIN_TEXT.codeTimedOut, back: "choose" });
  });
  it("a new address stops a running poll (generation)", async () => {
    const s = make(server({ approveAfterPolls: 1e9 }).f);
    await s.check("https://jf.example.com");
    const running = s.withQuickConnect();
    await Promise.resolve();
    await s.check("https://other.example.com");
    await running;
    expect(s.state).toMatchObject({ step: "choose", address: "https://other.example.com" });
  });
});
```

  The poll loop calls `sleep(3000)` and checks the generation after every `await`, so the last test ends. If the fake
  `sleep` never yields, give it `() => new Promise((r) => setTimeout(r, 0))` in that test.

  `source.test.ts` (port of `JellyfinSourceTests`): with a fake server holding one Movies view and one Shows view,
  `libraryRead` returns:
  - "Arrival" with `known {tmdbID: 329865, kind: "movie"}`, `entry.name` = the last part of `Path`, and
    `entry.source.kind` "jellyfin";
  - Bluey S01E02 with `known {tmdbID: 82728, kind: "tv", season: 1, episode: 2}` (from the series' ProviderIds) and
    `progress {seconds: 615, played: false, lastPlayedAt}`;
  - an item without `Path`, named `"<Name>.<Container>"`;
  - `complete: true`, and each entry's `id` = `webIDOf(nativeSourceID("jf:s1:<Id>"))`;
  - `stream(entry)` = `{ type: "hls", url: <hlsURL without token>, headers: { Authorization: 'MediaBrowser …Token="T"' } }`;
  - `report` sends `Playing`, `Progress`, `Stopped` with one play session id, and `played` → POST `UserPlayedItems`;
  - `position(entry)` reads `Items/<id>?userId` → `{ seconds, played, lastPlayedAt }`;
  - `subtitles(entry)` lists the text subtitle streams: id = the stream index, the language, the title from
    `DisplayTitle`, forced, `sdh` = `IsHearingImpaired`, embedded = `!IsExternal`;
  - `rangeRead(entry)` gives `{ originalURL: async () => client.originalURL(itemID), fetch }`, whose `fetch` adds the `Authorization` header and keeps the `Range` header;
  - `creditsStart` / `introRange` make one `MediaSegments` request between them.

```ts
import { describe, expect, it } from "vitest";
import { memoryLocalStorage } from "../../testStorage";
import { nativeSourceID, webIDOf } from "../sourceID";
import { JellyfinSource } from "./source";
// fakeJellyfin(): a fetch answering System/Info/Public, UserViews, Items (Movie,Episode and Series), Items/{id},
// MediaSegments/{id}, Sessions/Playing[/Progress|/Stopped], UserPlayedItems/{id}; it records requests.
import { fakeJellyfin } from "./testServer";

describe("Jellyfin source", () => {
  it("reads movies and episodes with their TMDB ids and watch state", async () => {
    memoryLocalStorage();
    const srv = fakeJellyfin();
    const s = new JellyfinSource({ server: { serverID: "s1", name: "Home", address: "https://jf.example.com", userID: "u1", userName: "alex" }, token: "T", deviceID: "d", fetch: srv.fetch, localNetwork: false });
    const read = await s.libraryRead(new AbortController().signal);
    expect(read.complete).toBe(true);
    const arrival = read.items.find((i) => i.known?.tmdbID === 329865)!;
    expect(arrival.entry.id).toBe(webIDOf(await nativeSourceID("jf:s1:movie-1")));
    expect(arrival.entry.name).toBe("Arrival (2016).mkv");
    const ep = read.items.find((i) => i.known?.kind === "tv")!;
    expect(ep.known).toEqual({ tmdbID: 82728, kind: "tv", season: 1, episode: 2 });
    expect(ep.progress).toEqual({ seconds: 615, played: false, lastPlayedAt: Date.parse("2026-11-20T20:00:00.000Z") });
  });
  it("one MediaSegments request answers both markers", async () => {
    const srv = fakeJellyfin();
    const s = new JellyfinSource({ server: { serverID: "s1", name: "Home", address: "https://jf.example.com", userID: "u1", userName: "alex" }, token: "T", deviceID: "d", fetch: srv.fetch, localNetwork: false });
    expect(await s.introRange("ep-2")).toEqual({ start: 15, end: 45 });
    expect(await s.creditsStart("ep-2")).toBe(370);
    expect(srv.requests.filter((r) => r.path.startsWith("/MediaSegments/"))).toHaveLength(1);
  });
});
```

  Put `fakeJellyfin` in `src/lib/mediaServers/jellyfin/testServer.ts`. It is test-only, imported only by tests and,
  in Task 18, by `src/dev/fakeMediaServers.ts`, which reuses it as the dev fake's Jellyfin. Its data: the "Movies"
  view (`movies`) holding `movie-1` "Arrival", Path `/media/Movies/Arrival (2016)/Arrival (2016).mkv`, ProviderIds
  Tmdb 329865, RunTimeTicks 6 960 000 000, H.264/AAC. The "Shows" view (`tvshows`) holds series `series-1` "Bluey"
  (Tmdb 82728), with `ep-2` S01E02 (UserData position 6 150 000 000 ticks, LastPlayedDate
  "2026-11-20T20:00:00.0000000Z", an English SRT stream at index 2, IsExternal true) and `ep-3` S01E03. One movie
  `movie-2` "Home Video" has no Path, Container "mp4". `MediaSegments/ep-2` holds Intro 150 000 000–450 000 000 and
  Outro from 3 700 000 000.

  `noSecretsInURLs.test.ts` (grows in Tasks 6–8):

```ts
import { describe, expect, it } from "vitest";
import { memoryLocalStorage } from "../testStorage";
import { fakeJellyfin } from "./jellyfin/testServer";
import { JellyfinSource } from "./jellyfin/source";

const SECRET = "SECRET-123";
/** Every URL a source makes, and every URL it hands out, while it reads, plays, reports and lists subtitles. */
async function exercise(source: import("./types").MediaSource, urls: string[]) {
  const read = await source.libraryRead(new AbortController().signal);
  for (const item of read.items.slice(0, 3)) {
    const stream = await source.stream(item.entry);
    urls.push(stream.url);
    await source.report({ type: "started", seconds: 1 }, item.entry);
    await source.report({ type: "progress", seconds: 11, paused: false }, item.entry);
    await source.report({ type: "played" }, item.entry);
    await source.report({ type: "stopped", seconds: 20 }, item.entry);
    await source.position(item.entry, new AbortController().signal);
    for (const sub of await source.subtitles(item.entry)) await source.subtitleText(item.entry, sub.id).catch(() => "");
    await source.creditsStart(item.entry.source && "itemID" in item.entry.source ? item.entry.source.itemID : "x");
  }
}

describe("no secret in any URL", () => {
  it("Jellyfin", async () => {
    memoryLocalStorage();
    const srv = fakeJellyfin({ token: SECRET });
    const urls: string[] = [];
    await exercise(new JellyfinSource({ server: { serverID: "s1", name: "Home", address: "https://jf.example.com", userID: "u1", userName: "alex" }, token: SECRET, deviceID: "d", fetch: srv.fetch, localNetwork: false }), urls);
    urls.push(...srv.requests.map((r) => r.url));
    expect(urls.length).toBeGreaterThan(5);
    for (const u of urls) expect(u).not.toContain(SECRET);
  });
});
```

- [ ] **Step 2: Run** `npx vitest run src/lib/mediaServers`. Expected: FAIL (modules missing).
- [ ] **Step 3: Implement** `client.ts`:

```ts
/** Jellyfin's HTTP API, as native's JellyfinClient: the header carries the token (never a URL). */
import { CLIENT_NAME, CLIENT_VERSION, localNetworkInit, request, requestJSON, type Requester } from "../http";
import { parseFileDate } from "../../profiles/profileJSON";

const TICKS = 10_000_000;
export const ticksToSeconds = (ticks: number) => Math.floor(ticks / TICKS);
const quote = (s: string) => s.replace(/["\\\r\n]/g, "");

export class JellyfinClient {
  private readonly r: Requester;
  private readonly base: string;
  private readonly init: RequestInit;
  constructor(private readonly p: { address: string; deviceID: string; token?: string; fetch: typeof fetch; timeoutMs?: number; localNetwork?: boolean }) {
    this.base = p.address.replace(/\/+$/, "");
    this.r = { fetch: p.fetch, service: "Jellyfin", timeoutMs: p.timeoutMs ?? 8000 };
    this.init = localNetworkInit(p.localNetwork ? "localNetwork" : "direct");
  }
  authorization(): string {
    const parts = [`Client="${CLIENT_NAME}"`, `Device="Web browser"`, `DeviceId="${quote(this.p.deviceID)}"`, `Version="${CLIENT_VERSION}"`];
    if (this.p.token) parts.push(`Token="${quote(this.p.token)}"`);
    return `MediaBrowser ${parts.join(", ")}`;
  }
  private url(path: string, query: Record<string, string | undefined> = {}): string {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) if (v !== undefined) q.append(k, v);
    const s = q.toString();
    return `${this.base}/${path}${s ? `?${s}` : ""}`;
  }
  private headers(json = false): Record<string, string> {
    return { Authorization: this.authorization(), ...(json ? { "Content-Type": "application/json" } : {}) };
  }
  private get<T>(path: string, query?: Record<string, string | undefined>, signal?: AbortSignal) {
    return requestJSON<T>(this.r, this.url(path, query), { ...this.init, headers: this.headers() }, signal);
  }
  private post<T>(path: string, body?: unknown, query?: Record<string, string | undefined>) {
    return requestJSON<T>(this.r, this.url(path, query), { ...this.init, method: "POST", headers: this.headers(body !== undefined), body: body === undefined ? undefined : JSON.stringify(body) });
  }

  async publicInfo(signal?: AbortSignal) {
    const v = await this.get<{ ServerName?: string; Id?: string; Version?: string }>("System/Info/Public", undefined, signal);
    if (!v.Id) throw new Error("noIdentity");
    return { name: v.ServerName?.trim() || "Jellyfin", serverID: v.Id, version: v.Version };
  }
  private auth(v: { AccessToken?: string; User?: { Id?: string; Name?: string }; ServerId?: string }): JellyfinAuth {
    if (!v.AccessToken || !v.User?.Id) throw new Error("noToken");
    return { accessToken: v.AccessToken, userID: v.User.Id, userName: v.User.Name ?? "", serverID: v.ServerId ?? "" };
  }
  async signIn(username: string, password: string) { return this.auth(await this.post("Users/AuthenticateByName", { Username: username, Pw: password })); }
  async quickConnectEnabled() { return (await this.get<boolean>("QuickConnect/Enabled")) === true; }
  async quickConnectStart() { const v = await this.post<{ Secret: string; Code: string }>("QuickConnect/Initiate"); return { secret: v.Secret, code: v.Code }; }
  /** Jellyfin's API takes the one-time Quick Connect secret in the query (it is not a sign-in: it expires with the code). */
  async quickConnectApproved(secret: string) { return (await this.get<{ Authenticated?: boolean }>("QuickConnect/Connect", { secret })).Authenticated === true; }
  async quickConnectSignIn(secret: string) { return this.auth(await this.post("Users/AuthenticateWithQuickConnect", { Secret: secret })); }
  async signOut() { await request(this.r, this.url("Sessions/Logout"), { ...this.init, method: "POST", headers: this.headers() }).catch(() => undefined); }

  async views(userID: string, signal?: AbortSignal) {
    const v = await this.get<{ Items?: { Id: string; CollectionType?: string }[] }>("UserViews", { userId: userID }, signal);
    return (v.Items ?? []).flatMap((i) => (i.CollectionType === "movies" || i.CollectionType === "tvshows" ? [{ id: i.Id, kind: i.CollectionType }] : []));
  }
  async items(userID: string, parentID: string, types: string, signal?: AbortSignal): Promise<JellyfinItem[]> {
    const out: JellyfinItem[] = [];
    for (let start = 0; ; start += 500) {
      const page = await this.get<{ Items?: JellyfinItem[]; TotalRecordCount?: number }>("Items", {
        userId: userID, parentId: parentID, recursive: "true", includeItemTypes: types, fields: "ProviderIds,MediaSources,DateCreated,Path",
        enableUserData: "true", sortBy: "SortName", startIndex: String(start), limit: "500",
      }, signal);
      const items = page.Items ?? [];
      out.push(...items);
      if (items.length < 500 || (page.TotalRecordCount !== undefined && out.length >= page.TotalRecordCount)) return out;
    }
  }
  item(userID: string, itemID: string) { return this.get<JellyfinItem>(`Items/${encodeURIComponent(itemID)}`, { userId: userID }); }
  async segments(itemID: string) {
    let v: { Items?: { Type?: string; StartTicks?: number; EndTicks?: number }[] };
    try {
      v = await requestJSON(this.r, `${this.url(`MediaSegments/${encodeURIComponent(itemID)}`)}?includeSegmentTypes=Intro&includeSegmentTypes=Outro`, { ...this.init, headers: this.headers() });
    } catch (e) {
      if ((e as { status?: number }).status === 404) return {};
      throw e;
    }
    const s = (v.Items ?? []).map((x) => ({ type: x.Type, start: (x.StartTicks ?? 0) / TICKS, end: (x.EndTicks ?? 0) / TICKS }));
    const intro = s.filter((x) => x.type === "Intro" && x.end > x.start).sort((a, b) => a.start - b.start)[0];
    const outro = s.filter((x) => x.type === "Outro").sort((a, b) => b.start - a.start)[0];
    const out: { intro?: { start: number; end: number }; creditsStart?: number } = {};
    if (intro) out.intro = { start: intro.start, end: intro.end };
    if (outro) out.creditsStart = outro.start;
    return out;
  }
  async report(kind: "Playing" | "Progress" | "Stopped", b: { itemID: string; mediaSourceID?: string; playSessionID: string; seconds: number; paused?: boolean }) {
    const path = kind === "Playing" ? "Sessions/Playing" : `Sessions/Playing/${kind}`;
    const body: Record<string, unknown> = { ItemId: b.itemID, PlaySessionId: b.playSessionID, PositionTicks: Math.floor(b.seconds) * TICKS };
    if (b.mediaSourceID) body.MediaSourceId = b.mediaSourceID;
    if (b.paused !== undefined) body.IsPaused = b.paused;
    await request(this.r, this.url(path), { ...this.init, method: "POST", headers: this.headers(true), body: JSON.stringify(body), keepalive: kind === "Stopped" });
  }
  async setPlayed(userID: string, itemID: string, played: boolean) {
    await request(this.r, this.url(`UserPlayedItems/${encodeURIComponent(itemID)}`, { userId: userID }), { ...this.init, method: played ? "POST" : "DELETE", headers: this.headers() });
  }
  hlsURL(itemID: string, mediaSourceID: string | undefined, playSessionID: string) {
    return this.url(`Videos/${encodeURIComponent(itemID)}/master.m3u8`, { mediaSourceId: mediaSourceID, videoCodec: "h264", audioCodec: "aac", playSessionId: playSessionID });
  }
  originalURL(itemID: string) { return this.url(`Videos/${encodeURIComponent(itemID)}/stream`, { static: "true" }); }
  subtitleURL(itemID: string, mediaSourceID: string, index: number) {
    return this.url(`Videos/${encodeURIComponent(itemID)}/${encodeURIComponent(mediaSourceID)}/Subtitles/${index}/0/Stream.vtt`);
  }
}
export const jellyfinDate = (text: string | undefined) => (text ? parseFileDate(text) : undefined);
```

  `signIn.ts`: a port of `JellyfinSignIn.swift` with the states above.
  - `check` normalizes the address and maps an `AddressError` to `badAddress` / `insecure`. It then works out the
    reach (blocked → `REACH_BLOCKED`, `back: "address"`), asks `publicInfo` (a `ReachError` or `TimeoutError` gives
    `unreachable`, a missing id gives `noIdentity`) and `quickConnectEnabled` (false when it fails).
  - `withPassword` maps 401 to `wrongPassword` and anything else to `couldntSignIn`.
  - `withQuickConnect` starts and polls every 3000 ms (`sleep`) until 300 000 ms (`now`), resets the failure count
    on every good poll, fails after 3 in a row (`quickConnectFailed`) and times out with `codeTimedOut`.
  - Every async step captures `const g = ++this.generation` and returns quietly when `g !== this.generation` after
    each `await`. `check` and `cancel` bump it.
  - `done` carries `server: { serverID: auth.serverID || info.serverID, name: info.name, address, userID, userName }`
    and `token`.
  - The texts are spec 2.14's Jellyfin lines.

  `source.ts`:
  - `libraryRead`: `views`, then for each view `items(…, "Movie,Episode")`, plus once for TV views
    `items(…, "Series")` for the series' TMDB ids. Then `jellyfinItems(serverID, items, seriesByID)`.
  - `jellyfinItems` makes the `SourceItem`s as the test describes, with `sourceEntryID(jellyfinItemKey(serverID, Id))`:
    - `folderName` / `grandparentName` from the last two folders of `Path`;
    - `createdAt: DateCreated`;
    - `duration: RunTimeTicks / 1e7`;
    - `size` and the codecs from the first media source.
  - `stream` makes a play session id with `crypto.randomUUID()`, kept per item id in a `Map` until `stopped`.
  - `report` maps `started` → `Playing`, `progress` → `Progress`, and `stopped` → `Stopped` (then the session
    forgotten). `played` → `setPlayed(…, true)`. It catches everything.
  - `position` reads `item`, within the signal.
  - `subtitleText` fetches `subtitleURL` with the header and returns the text.
  - The markers come through `sharedMarkers((id) => client.segments(id))`.
- [ ] **Step 4: Run** `npx vitest run src/lib/mediaServers`. Expected: PASS.
- [ ] **Step 5: Checks and commit** ("Jellyfin: client, sign-in (password, Quick Connect) and library source").

---

### Task 6: Plex — plex.tv and the PIN sign-in

**Files:**
- Create: `src/lib/mediaServers/plex/plexTV.ts`, `plexTV.test.ts`, `signIn.ts`, `signIn.test.ts`, `plexHeaders.ts`
- Modify: `src/lib/mediaServers/noSecretsInURLs.test.ts`
- Port: `AMDBCore/Plex/PlexClient.swift` (the plex.tv half, `PlexModels.swift`), `AMDBKit/MediaServers/PlexSignIn.swift`;
  tests `PlexClientTests.swift`

**Interfaces:**

```ts
// plexHeaders.ts
/** X-Plex-* headers, ASCII only (native sanitizes them). Product "Putio and Chill", platform "Web", device "Web browser". */
export function plexHeaders(deviceID: string, token?: string): Record<string, string>;

// plexTV.ts
export interface PlexResource { serverID: string; name: string; accessToken: string; connections: PlexConnection[] }
export class PlexTV {
  constructor(p: { deviceID: string; fetch: typeof fetch; base?: string /* https://plex.tv/api/v2 */ });
  createPin(): Promise<{ id: number; code: string }>;
  pinToken(id: number): Promise<string | undefined | "expired">; // authToken, undefined while waiting, "expired" on 404
  user(token: string): Promise<{ username: string; uuid: string }>;
  servers(token: string): Promise<PlexResource[]>;                // resources?includeHttps=1&includeRelay=1, servers only
}

// signIn.ts
export type PlexSignInState =
  | { step: "asking" } | { step: "code"; code: string } | { step: "signingIn" }
  | { step: "done"; account: { username: string; uuid: string }; token: string; servers: PlexResource[] }
  | { step: "failed"; message: string };
export class PlexPinSignIn {
  constructor(deps: { tv: PlexTV; sleep?: (ms: number) => Promise<void>; now?: () => number });
  state: PlexSignInState;
  onChange?: (s: PlexSignInState) => void;
  start(): Promise<void>;
  cancel(): void;
}
export const PLEX_TEXT: { asking: string; enterCode: string; openLink: string; waiting: string; expired: string; failed: string; link: "https://plex.tv/link" };
```

- [ ] **Step 1: Write the failing tests.** `plexTV.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { PlexTV } from "./plexTV";

function tv(answer: (path: string, req: Request) => Response) {
  const seen: Request[] = [];
  const f: typeof fetch = async (input, init) => { const r = new Request(input as string, init); seen.push(r); return answer(new URL(r.url).pathname, r); };
  return { client: new PlexTV({ deviceID: "dev-1", fetch: f }), seen };
}
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });

describe("plex.tv", () => {
  it("a PIN, with the X-Plex headers", async () => {
    const { client, seen } = tv(() => json({ id: 7, code: "ABCD" }));
    expect(await client.createPin()).toEqual({ id: 7, code: "ABCD" });
    expect(seen[0]!.method).toBe("POST");
    expect(seen[0]!.url).toBe("https://plex.tv/api/v2/pins");
    expect(seen[0]!.headers.get("x-plex-product")).toBe("Putio and Chill");
    expect(seen[0]!.headers.get("x-plex-client-identifier")).toBe("dev-1");
    expect(seen[0]!.headers.get("x-plex-platform")).toBe("Web");
    expect(seen[0]!.headers.get("accept")).toBe("application/json");
  });
  it("the PIN's token: waiting, claimed, expired", async () => {
    expect(await tv(() => json({ authToken: null })).client.pinToken(7)).toBeUndefined();
    expect(await tv(() => json({ authToken: "TOK" })).client.pinToken(7)).toBe("TOK");
    expect(await tv(() => json({}, 404)).client.pinToken(7)).toBe("expired");
  });
  it("servers only, with their connections and tokens; the account token in a header", async () => {
    const { client, seen } = tv(() => json([
      { name: "Living Room", clientIdentifier: "m1", provides: "server", accessToken: "T1", connections: [
        { uri: "https://192-168-1-20.abc.plex.direct:32400", local: true, relay: false },
        { uri: "http://192.168.1.20:32400", local: true, relay: false },
        { uri: "https://1-2-3-4.abc.plex.direct:32400", local: false, relay: false },
        { uri: "https://relay.plex.direct:8443", local: false, relay: true },
      ] },
      { name: "Phone", clientIdentifier: "p1", provides: "player" },
    ]));
    const servers = await client.servers("ACCOUNT");
    expect(servers.map((s) => s.serverID)).toEqual(["m1"]);
    expect(servers[0]!.connections[3]).toEqual({ uri: "https://relay.plex.direct:8443", isLocal: false, isRelay: true });
    expect(seen[0]!.url).toBe("https://plex.tv/api/v2/resources?includeHttps=1&includeRelay=1");
    expect(seen[0]!.headers.get("x-plex-token")).toBe("ACCOUNT");
  });
});
```

  `signIn.test.ts`: `start` → `asking` → `code {ABCD}` → (poll every 2000 ms; claimed on the 3rd) → `signingIn` →
  `done` with the user and servers. A 404 while polling → `failed {expired}`. Past 600 000 ms → `failed {expired}`.
  A `cancel` during the poll stops it (no state change after). Three failed polls in a row (500) → `failed {failed}`.
  Fewer are tolerated. Use the same injected `sleep` / `now` pattern as Task 5.

  `noSecretsInURLs.test.ts`: add a case that runs `PlexPinSignIn` against a fake plex.tv whose PIN token is `SECRET`.
  Then it calls `user` and `servers`, and asserts no recorded URL contains it.
- [ ] **Step 2: Run** `npx vitest run src/lib/mediaServers/plex`. Expected: FAIL.
- [ ] **Step 3: Implement.** `plexHeaders.ts`:

```ts
import { CLIENT_NAME, CLIENT_VERSION } from "../http";
const ascii = (s: string) => s.replace(/[^\x20-\x7e]/g, "").trim() || "-";
export function plexHeaders(deviceID: string, token?: string): Record<string, string> {
  const h: Record<string, string> = {
    Accept: "application/json",
    "X-Plex-Product": ascii(CLIENT_NAME), "X-Plex-Version": ascii(CLIENT_VERSION), "X-Plex-Client-Identifier": ascii(deviceID),
    "X-Plex-Platform": "Web", "X-Plex-Device-Name": "Web browser",
  };
  if (token) h["X-Plex-Token"] = token;
  return h;
}
```

  `plexTV.ts`:
  - A `Requester` with service "Plex" and an 8000 ms timeout.
  - `createPin` → `POST pins` (no body; native sends `strong=false`, the default).
  - `pinToken` → `GET pins/{id}`. A 404 gives `"expired"`; an empty or null `authToken` gives `undefined`.
  - `user` → `GET user` → `{ username: v.username ?? v.title ?? "", uuid: v.uuid }`.
  - `servers` → `GET resources?includeHttps=1&includeRelay=1`, keeping `provides` that includes "server" and has
    an `accessToken`. Each connection maps to `{ uri, isLocal: local === true && relay !== true, isRelay: relay === true }`.

  `signIn.ts`: a port of `PlexSignIn.swift`.
  - Poll every 2000 ms for at most 600 000 ms, with 3 failed polls in a row tolerated as Jellyfin.
  - A generation counter, as in Task 5.
  - `done` reads `user` and `servers` with the token.
  - Texts from spec 2.14: "Asking Plex for a code" · "Go to plex.tv/link and enter this code." ·
    "Open plex.tv/link" · "Waiting for you to enter it" · "The code expired. Try again." · "Couldn't sign in to
    Plex. Try again."
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Checks and commit** ("Plex: plex.tv and the PIN sign-in").

---

### Task 7: Plex — the server, the connector and the source

**Files:**
- Create: `src/lib/mediaServers/plex/client.ts`, `client.test.ts`, `connector.ts`, `connector.test.ts`, `source.ts`,
  `source.test.ts`, `testServer.ts`
- Modify: `src/lib/mediaServers/noSecretsInURLs.test.ts`
- Port: `AMDBCore/Plex/PlexClient.swift` (the server half), `AMDBKit/MediaServers/PlexSource.swift` (`PlexConnector`,
  `preferredConnections`, playback, reports); tests `PlexClientTests.swift`, `PlexSourceTests.swift`,
  `PlexPlaybackTests.swift`

**Interfaces:**

```ts
// client.ts
export interface PlexMetadata {
  ratingKey: string; key?: string; type?: "movie" | "episode" | "show"; title?: string; grandparentTitle?: string; grandparentRatingKey?: string;
  parentIndex?: number; index?: number; year?: number; duration?: number; addedAt?: number; viewOffset?: number; viewCount?: number; lastViewedAt?: number;
  Guid?: { id: string }[]; Media?: { container?: string; videoCodec?: string; audioCodec?: string; Part?: { key?: string; file?: string; size?: number; Stream?: PlexStream[] }[] }[];
  Marker?: { type?: string; startTimeOffset?: number; endTimeOffset?: number; final?: boolean }[];
}
export interface PlexStream { id?: number; streamType?: number; key?: string; codec?: string; languageCode?: string; displayTitle?: string; forced?: boolean; hearingImpaired?: boolean }
export class PlexServerClient {
  constructor(p: { uri: string; token: string; deviceID: string; fetch: typeof fetch; timeoutMs?: number; localNetwork?: boolean });
  identity(signal?: AbortSignal): Promise<string>;                         // machineIdentifier, tokenless
  sections(signal?: AbortSignal): Promise<{ key: string; type: "movie" | "show" }[]>;
  all(section: string, type: 1 | 2 | 4, signal?: AbortSignal): Promise<PlexMetadata[]>; // every page
  metadata(ratingKey: string, markers?: boolean): Promise<PlexMetadata>;
  timeline(p: { ratingKey: string; key: string; state: "playing" | "paused" | "stopped"; seconds: number; duration: number; session: string }): Promise<void>;
  stopTranscode(session: string): Promise<void>;
  scrobble(ratingKey: string, played: boolean): Promise<void>;               // :/scrobble or :/unscrobble
  hlsURL(p: { key: string; session: string; directStreamVideo: boolean; relay: boolean }): string;
  partURL(partKey: string): string;
  headers(): Record<string, string>;                                         // plexHeaders(deviceID, token)
}
export function plexMarkers(m: PlexMetadata): ServerMarkers;
export const tmdbOfGuids: (guids: { id: string }[] | undefined) => number | undefined;

// connector.ts
export interface PlexEndpoint { uri: string; kind: "local" | "remote" | "relay"; isHTTPS: boolean }
export function preferredConnections(record: PlexServerRecord, reach: (uri: string) => Reach): PlexEndpoint[];
export class PlexConnector {
  constructor(p: { serverID: string; endpoints: PlexEndpoint[]; current?: string; probeTimeoutMs?: number; reverifyAfterMs?: number;
    makeClient: (uri: string) => PlexServerClient; onChange?: (uri: string | undefined) => void; now?: () => number });
  /** Runs `use` with a verified client; a failure picks another address and runs it once more. */
  run<T>(use: (client: PlexServerClient, endpoint: PlexEndpoint) => Promise<T>): Promise<T>;
  get current(): PlexEndpoint | undefined;
}

// source.ts
export class PlexSource implements MediaSource {
  constructor(p: { record: PlexServerRecord; token: string; deviceID: string; fetch: typeof fetch; page: { protocol: string }; localNetworkAccess: boolean;
    onConnection?: (uri: string | undefined) => void; now?: () => number });
}
```

- [ ] **Step 1: Write the failing tests.**

  `client.test.ts`:
  - `identity` sends no `X-Plex-Token`.
  - `all` asks `library/sections/{key}/all?type=1&includeGuids=1&X-Plex-Container-Start=0&X-Plex-Container-Size=500`
    and pages until a short page.
  - `tmdbOfGuids([{id:"imdb://tt1"},{id:"tmdb://329865"}])` is 329865.
  - `plexMarkers`:
    - the credits marker flagged `final` wins over a later one;
    - without a final one, the latest start;
    - the intro is the first with an end after its start;
    - times are ms → s.
  - `timeline` sends `identifier=com.plexapp.plugins.library`, `ratingKey`, `key`, `state`, `time` (ms), `duration`
    (ms) and `X-Plex-Session-Identifier`.
  - `hlsURL({key:"/library/metadata/501", session:"S", directStreamVideo:true, relay:false})` equals native's query.
    It has no `X-Plex-Token`, and contains `protocol=hls`, `directPlay=0`, `directStream=1`, `directStreamAudio=1`,
    `videoCodec=h264`, `audioCodec=aac`, `X-Plex-Platform=iOS` and the profile extra, and no `maxVideoBitrate`. With
    `relay: true` it carries `maxVideoBitrate=2000&videoResolution=1280x720`.

```ts
const PROFILE_EXTRA = "add-transcode-target(type=videoProfile&context=streaming&protocol=hls&container=mpegts&videoCodec=h264&audioCodec=aac)+add-limitation(scope=videoCodec&scopeName=*&type=upperBound&name=video.bitDepth&value=8)";
it("the HLS address is native's, without a token", () => {
  const c = new PlexServerClient({ uri: "https://a.plex.direct:32400", token: "TOKEN", deviceID: "d", fetch: async () => new Response("") });
  const u = new URL(c.hlsURL({ key: "/library/metadata/501", session: "S", directStreamVideo: true, relay: false }));
  expect(u.pathname).toBe("/video/:/transcode/universal/start.m3u8");
  expect(Object.fromEntries(u.searchParams)).toEqual({
    path: "/library/metadata/501", mediaIndex: "0", partIndex: "0", protocol: "hls", fastSeek: "1", directPlay: "0",
    directStream: "1", directStreamAudio: "1", videoCodec: "h264", audioCodec: "aac", session: "S",
    "X-Plex-Session-Identifier": "S", "X-Plex-Product": "Putio and Chill", "X-Plex-Platform": "iOS",
    "X-Plex-Client-Identifier": "d", "X-Plex-Client-Profile-Extra": PROFILE_EXTRA,
  });
  expect(u.href).not.toContain("TOKEN");
});
```

  `connector.test.ts` (port of the connector cases in `PlexSourceTests`):

```ts
import { describe, expect, it } from "vitest";
import { PlexConnector, preferredConnections, type PlexEndpoint } from "./connector";

const rec = (uris: [string, boolean, boolean][]) => ({ serverID: "m1", name: "Living Room", isHidden: false, connections: uris.map(([uri, isLocal, isRelay]) => ({ uri, isLocal, isRelay })) });

describe("Plex addresses", () => {
  it("local (https, then http), remote https, relay https; http only on the home network; blocked ones left out", () => {
    const r = rec([
      ["http://192.168.1.20:32400", true, false], ["https://192-168-1-20.x.plex.direct:32400", true, false],
      ["http://1.2.3.4:32400", false, false], ["https://1-2-3-4.x.plex.direct:32400", false, false], ["https://relay.x.plex.direct:8443", false, true],
    ]);
    const all = preferredConnections(r, () => "direct").map((e) => e.uri);
    expect(all).toEqual(["https://192-168-1-20.x.plex.direct:32400", "http://192.168.1.20:32400", "https://1-2-3-4.x.plex.direct:32400", "https://relay.x.plex.direct:8443"]);
    const fromHttps = preferredConnections(r, (u) => (u.startsWith("http:") ? "blocked" : "direct")).map((e) => e.uri);
    expect(fromHttps).not.toContain("http://192.168.1.20:32400");
  });
});

function fakeClients(answers: Record<string, string | "down">) {
  const asked: string[] = [];
  const make = (uri: string) => ({
    identity: async () => { asked.push(`identity ${uri}`); const a = answers[uri]; if (!a || a === "down") throw new Error("down"); return a; },
    uri,
  }) as unknown as import("./client").PlexServerClient;
  return { make, asked };
}
const ep = (uri: string, kind: PlexEndpoint["kind"] = "local"): PlexEndpoint => ({ uri, kind, isHTTPS: uri.startsWith("https") });

describe("Plex connector", () => {
  it("checks identity before any token is used, and skips a server that isn't this one", async () => {
    const { make, asked } = fakeClients({ "https://a": "other", "https://b": "m1" });
    const c = new PlexConnector({ serverID: "m1", endpoints: [ep("https://a"), ep("https://b", "remote")], makeClient: make });
    const used = await c.run(async (_client, e) => e.uri);
    expect(used).toBe("https://b");
    expect(asked).toEqual(["identity https://a", "identity https://b"]);
  });
  it("a failed request picks again and retries once", async () => {
    const { make } = fakeClients({ "https://a": "m1", "https://b": "m1" });
    const c = new PlexConnector({ serverID: "m1", endpoints: [ep("https://a"), ep("https://b", "remote")], current: "https://a", makeClient: make });
    let n = 0;
    expect(await c.run(async (_x, e) => { n++; if (e.uri === "https://a") throw new Error("gone"); return e.uri; })).toBe("https://b");
    expect(n).toBe(2);
  });
  it("plain http is verified again after 600 s", async () => {
    let now = 0;
    const { make, asked } = fakeClients({ "http://192.168.1.20:32400": "m1" });
    const c = new PlexConnector({ serverID: "m1", endpoints: [ep("http://192.168.1.20:32400")], makeClient: make, now: () => now });
    await c.run(async () => 1);
    await c.run(async () => 1);
    now = 600_001;
    await c.run(async () => 1);
    expect(asked.filter((a) => a.startsWith("identity"))).toHaveLength(2);
  });
});
```

  `source.test.ts` (with `testServer.ts`: a fake PMS holding the "Movies" section with "Inside Out" (`tmdb://150540`)
  and the "TV Shows" section with Bluey S01E04 (show `tmdb://82728`) carrying intro and credits markers):
  - `libraryRead` gives known matches, the watch state (`viewOffset` ms → s; `viewCount > 0` → played; `lastViewedAt`
    s → ms) and `complete: true`, with ids = `webIDOf(nativeSourceID("px:m1:<ratingKey>"))`.
  - `stream` is HLS, with the `X-Plex-Token` header and the URL from `hlsURL`. `directStreamVideo` is true when the
    item's `videoCodec` is h264, and `relay` when the connector is on a relay address.
  - Reports:
    - `started` → timeline playing;
    - `progress` → timeline playing or paused;
    - `stopped` → timeline stopped, then `stopTranscode`;
    - `played` → `scrobble` once, and not at all when a timeline already reached ≥ 90% of the duration.
  - `position` reads `metadata`.
  - `subtitles` lists streams with `streamType === 3` and a `key`, whose codec is `srt` or `webvtt` (native).
  - One `metadata?includeMarkers=1` request answers both markers.
  - The `onConnection` callback fires with the address that worked.

- [ ] **Step 2: Run** `npx vitest run src/lib/mediaServers/plex`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - **`client.ts`.** Every request carries `plexHeaders(deviceID, token)` except `identity`, which carries
    `plexHeaders(deviceID)`. Answers are `{ MediaContainer: {...} }`: read `MediaContainer.Metadata`,
    `MediaContainer.Directory` and `MediaContainer.machineIdentifier`. Use `request` (no body) for `timeline`,
    `scrobble` (`identifier=com.plexapp.plugins.library&key=<ratingKey>`) and `stopTranscode`.
  - **`hlsURL`** builds the query in the test's order with `URLSearchParams`, adding the relay pair when `relay`. A
    `Part.key` is a path, so `partURL` is `${uri}${partKey}`.
  - **`plexMarkers`:**

```ts
export function plexMarkers(m: PlexMetadata): ServerMarkers {
  const marks = (m.Marker ?? []).map((x) => ({ type: x.type, start: (x.startTimeOffset ?? 0) / 1000, end: (x.endTimeOffset ?? 0) / 1000, final: x.final === true }));
  const intro = marks.find((x) => x.type === "intro" && x.end > x.start);
  const credits = marks.filter((x) => x.type === "credits");
  const chosen = credits.find((x) => x.final) ?? [...credits].sort((a, b) => b.start - a.start)[0];
  const out: ServerMarkers = {};
  if (intro) out.intro = { start: intro.start, end: intro.end };
  if (chosen) out.creditsStart = chosen.start;
  return out;
}
export const tmdbOfGuids = (guids: { id: string }[] | undefined) => {
  const id = guids?.find((g) => g.id.startsWith("tmdb://"))?.id.slice(7);
  return id && /^\d+$/.test(id) ? Number(id) : undefined;
};
```

  - **`connector.ts`:**
    - `preferredConnections` is native's order (local: https then http; remote: https; relay: https), with the
      blocked ones dropped.
    - `PlexConnector.run` verifies the current endpoint:
      - an https one is verified once per connector;
      - an http one again after `reverifyAfterMs` (600 000).
    - Verifying runs `identity()` with a 5000 ms probe timeout. It must equal `serverID`, or the endpoint is skipped.
    - `run` calls `use`. A throw clears the current endpoint and picks the next verified one in order, then runs
      `use` once more. It calls `onChange(uri)` when the endpoint changes.
    - The background upgrade: after a read on a worse kind, probe the better ones without awaiting, and switch when
      one verifies.
  - **`source.ts`:**
    - `libraryRead` goes through `connector.run`. It reads `sections`, then `all(movie, 1)` and `all(show, 4)`
      (episodes), plus `all(show, 2)` (shows, for their TMDB guids through `grandparentRatingKey`). It times out
      after 8000 ms for the first answer.
    - Items are made as Task 5's: the name is the last part of `Part.file`, else `"<title>.<container>"`; folders
      come from the file path.
    - The play session id per item is a `crypto.randomUUID()`.
    - The scrobble rule uses `reachedTimeline = Math.max(seen, seconds / duration)` per play.
    - `rangeRead` gives `partURL` and a `fetch` adding the Plex headers (through the connector's current address).
    - Markers come through `sharedMarkers(async (rk) => plexMarkers(await connector.run((c) => c.metadata(rk, true))))`.
- [ ] **Step 4: Run** the tests, and add a Plex case to `noSecretsInURLs.test.ts` (token `SECRET-123` as the
  server's access token). Expected: PASS.
- [ ] **Step 5: Checks and commit** ("Plex: server client, connector and library source").

---

### Task 8: WebDAV

**Files:**
- Create: `src/lib/mediaServers/webdav/client.ts`, `client.test.ts`, `source.ts`, `source.test.ts`, `testServer.ts`
- Modify: `src/lib/mediaServers/noSecretsInURLs.test.ts`
- Port: `AMDBCore/WebDAV/WebDAVClient.swift`, `AMDBKit/MediaServers/WebDAVSource.swift`, `WebDAVSetup.swift`; tests
  `WebDAVClientTests.swift`, `WebDAVSourceTests.swift`

**Interfaces:**

```ts
// client.ts
export interface DAVEntry { path: string; name: string; isFolder: boolean; size?: number; modified?: number }
export const PROPFIND_BODY = '<?xml version="1.0" encoding="utf-8"?><D:propfind xmlns:D="DAV:"><D:prop><D:resourcetype/><D:getcontentlength/><D:getlastmodified/><D:getcontenttype/></D:prop></D:propfind>';
/** A 207 answer's entries below `folderPath` (the folder itself left out), paths decoded and relative to the server's base. */
export function parseMultistatus(xml: string, basePath: string, folderPath: string): DAVEntry[];
export class WebDAVClient {
  constructor(p: { address: string; username?: string; password?: string; fetch: typeof fetch; localNetwork?: boolean });
  authorization(): string | undefined;                     // "Basic …" when a user or password is set
  list(folderPath: string, timeoutMs: number, signal?: AbortSignal): Promise<DAVEntry[]>;
  fileURL(path: string): string;                           // address + encoded path; never user:pass@
  readText(path: string, maxBytes: number): Promise<string>;
  chapterAccess(path: string): ChapterAccess;          // fileURL + a fetch adding Authorization
}

// source.ts
export const WEBDAV_LIMITS: { maxDepth: 6; maxFiles: 20000; maxFolders: 5000; budgetMs: 120000; parallel: 4; topTimeoutMs: 15000; folderTimeoutMs: 15000 };
export function walkWebDAV(client: Pick<WebDAVClient, "list">, deps?: { now?: () => number; limits?: Partial<typeof WEBDAV_LIMITS> }): Promise<{ videos: { entry: DAVEntry; subtitles: string[] }[]; complete: boolean }>;
export class WebDAVSource implements MediaSource {
  constructor(p: { server: WebDAVServer; password?: string; fetch: typeof fetch; localNetwork: boolean });
}
export const WEBDAV_TEXT: { cors: string; wrongPassword: string; badAddress: string };
```

- [ ] **Step 1: Write the failing tests.** `client.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { parseMultistatus, PROPFIND_BODY, WebDAVClient } from "./client";

const XML = `<?xml version="1.0"?>
<d:multistatus xmlns:d="DAV:">
 <d:response><d:href>/dav/Movies/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
 <d:response><d:href>/dav/Movies/Sintel%20(2010)/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
 <d:response><d:href>https://nas.example.com/dav/Movies/Big%20Buck%20Bunny.mp4</d:href><d:propstat><d:prop><d:resourcetype/><d:getcontentlength>1234</d:getcontentlength></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
   <d:propstat><d:prop><d:getcontenttype/></d:prop><d:status>HTTP/1.1 404 Not Found</d:status></d:propstat></d:response>
 <D:response xmlns:D="DAV:"><D:href>/dav/Movies/caf%C3%A9.mkv</D:href><D:propstat><D:prop><D:resourcetype/></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>
</d:multistatus>`;

describe("WebDAV", () => {
  it("parses a listing under any prefix, decoding names and leaving out the folder itself", () => {
    expect(parseMultistatus(XML, "/dav", "/Movies")).toEqual([
      { path: "/Movies/Sintel (2010)", name: "Sintel (2010)", isFolder: true },
      { path: "/Movies/Big Buck Bunny.mp4", name: "Big Buck Bunny.mp4", isFolder: false, size: 1234 },
      { path: "/Movies/café.mkv", name: "café.mkv", isFolder: false },
    ]);
  });
  it("PROPFIND with Depth 1, Basic auth and native's body; the address never carries the password", async () => {
    const seen: Request[] = [];
    const c = new WebDAVClient({ address: "https://nas.example.com/dav", username: "alex", password: "PW", fetch: async (i, init) => { seen.push(new Request(i as string, init)); return new Response(XML, { status: 207 }); } });
    await c.list("/Movies", 15000);
    expect(seen[0]!.method).toBe("PROPFIND");
    expect(seen[0]!.url).toBe("https://nas.example.com/dav/Movies/");
    expect(seen[0]!.headers.get("depth")).toBe("1");
    expect(seen[0]!.headers.get("authorization")).toBe(`Basic ${btoa("alex:PW")}`);
    expect(await seen[0]!.text()).toBe(PROPFIND_BODY);
    expect(c.fileURL("/Movies/Sintel (2010)/Sintel (2010).mp4")).toBe("https://nas.example.com/dav/Movies/Sintel%20(2010)/Sintel%20(2010).mp4");
  });
  it("Basic auth encodes UTF-8", () => {
    const c = new WebDAVClient({ address: "https://n", username: "zoë", password: "pässword", fetch: async () => new Response("") });
    expect(c.authorization()).toBe(`Basic ${btoa(String.fromCharCode(...new TextEncoder().encode("zoë:pässword")))}`);
  });
  it("a subtitle file bigger than the limit isn't read", async () => {
    const c = new WebDAVClient({ address: "https://n", fetch: async () => new Response("x".repeat(20), { headers: { "content-length": "20" } }) });
    await expect(c.readText("/a.srt", 10)).rejects.toThrow();
  });
});
```

  `source.test.ts` (with `testServer.ts`: a fake server holding the tree below, answering PROPFIND per folder):

```
/Movies/Sintel (2010)/Sintel (2010).mp4, Sintel (2010).en.srt, Sintel (2010).nfo
/Movies/.hidden/x.mp4, /Movies/@eaDir/x.mp4, /Movies/Sample/s.mp4
/Shows/Flash Gordon/Season 01/Flash Gordon S01E01.mp4
/a/b/c/d/e/f/g/deep.mp4        (depth 7: not read)
```

  Expected:
  - the walk finds the Sintel and Flash Gordon videos, with Sintel's subtitle;
  - `deep.mp4` and the hidden or skipped ones are left out;
  - `complete: true`;
  - a subfolder answering 500 makes `complete: false` and keeps the others;
  - a top folder that fails throws;
  - `limits: { maxFiles: 1 }` stops at 1 video with `complete: false`;
  - ids = `webIDOf(nativeSourceID("dav:d1:/Movies/Sintel (2010)/Sintel (2010).mp4"))`;
  - `stream` is `{ type: "file", url: fileURL, auth: { prefix: "https://dav.example.com/", name: "Authorization", value: "Basic …" } }`
    with a password, and no `auth` without one;
  - `subtitles` lists the sidecar with `language: "en"`, and `subtitleText` reads it with the header;
  - `position` is `undefined` (watch state stays in the library);
  - `report` does nothing;
  - `canHaveMarkers` is false.
- [ ] **Step 2: Run** `npx vitest run src/lib/mediaServers/webdav`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - **`parseMultistatus`** is a tokenizer over `<…>` tags that ignores the namespace prefix (`/<\/?([\w-]+:)?(\w+)[^>]*>/g`).
    It collects each `response`'s `href` text and, per `propstat`, the `status` and whether `collection` or
    `getcontentlength` appeared. Props only count from a propstat whose status is 2xx.
    - For each href: `new URL(href, "https://x").pathname`, then `decodeURIComponent` per segment, then strip
      `basePath`, then strip a trailing `/`.
    - Leave out the one equal to `folderPath`.
    - Decode `&amp;`, `&lt;`, `&gt;`, `&quot;` and `&#39;` in text.
  - **`WebDAVClient`:**
    - `authorization` is `Basic base64(utf8(user:pass))` when either is set.
    - `list` sends `PROPFIND` to `fileURL(folder) + "/"` with `Depth: 1`, `Content-Type: application/xml` and the
      body, through `request` with the given timeout. It expects 207 (any 2xx passes).
    - `fileURL` encodes each path segment with `encodeURIComponent`, keeping `(` and `)` as native does.
    - `readText` refuses a `content-length` above `maxBytes`, and also stops reading the body past `maxBytes`.
  - **`walkWebDAV`:** breadth first from `/`, at most 4 listings at a time.
    - Respect depth (the top is 0; folders are read while depth ≤ 6), `maxFolders`, `maxFiles` and the time budget
      (`now`).
    - Skip folders with `skipsFolder` and files with `skipsFile`.
    - Videos are `isVideoName`. Sidecars come from the same listing through `sidecarsOf`.
    - The top folder's failure is thrown; below it, a failure makes the read incomplete.
  - **`WebDAVSource`:**
    - `kind: "webdav"`, `key: "dav:<id>"` and `canTranscode: false`; `canHaveMarkers: false` (markers answer
      `undefined`).
    - Entries: `name` = the file name; `folderName` = `showFolderName(path)`, or the parent folder when it isn't a
      season folder; `grandparentName` = the folder above; `size`; `createdAt` from `modified`.
    - `source: { kind: "webdav", sourceID, path, subtitles, fileKey }`.
    - `subtitleText` is `readText(path, FOLDER_RULES.maxSubtitleBytes)`.
    - `rangeRead(entry)` is `client.chapterAccess(path)`.
  - **`WEBDAV_TEXT.cors`:** "Couldn't read this server from the browser. It may be off, on another network, or not
    allow this site (CORS)."
- [ ] **Step 4: Run** the tests, and add a WebDAV case (password `SECRET-123`) to `noSecretsInURLs.test.ts`. Also
  assert that no `PlayStream.url` contains `@`. Expected: PASS.
- [ ] **Step 5: Checks and commit** ("WebDAV: listing, walk with native's limits, sidecar subtitles").

---

### Task 9: Folders on this computer

**Files:**
- Create: `src/lib/mediaServers/folders/access.ts`, `access.test.ts`, `source.ts`, `source.test.ts`,
  `fakeHandles.ts` (test and dev helper)
- Port: `AMDBKit/MediaServers/FolderSource.swift`, `App/iOS/Settings/AddFolderFlow.swift` (the overlap rules); tests
  `FolderSourceTests.swift`

**Interfaces:**

```ts
// access.ts
export const folderAccessSupported: () => boolean;     // "showDirectoryPicker" in window
export interface HandleStore { get(id: string): Promise<FileSystemDirectoryHandle | undefined>; put(id: string, h: FileSystemDirectoryHandle): Promise<void>; delete(id: string): Promise<void>; all(): Promise<[string, FileSystemDirectoryHandle][]> }
export const indexedDBHandles: HandleStore;            // database "pc-folders" v1, store "handles"
export type Overlap = "same" | "inside" | "holds" | undefined;
export function overlapWith(picked: FileSystemDirectoryHandle, added: FileSystemDirectoryHandle[]): Promise<Overlap>;
export function pickFolder(deps: { store: HandleStore; picker?: () => Promise<FileSystemDirectoryHandle> }): Promise<{ record: FolderRecord } | { refused: string }>;
export function permissionOf(h: FileSystemDirectoryHandle): Promise<PermissionState>;    // queryPermission({ mode: "read" })
export function askPermission(h: FileSystemDirectoryHandle): Promise<boolean>;           // requestPermission (needs a click)
export const FOLDER_TEXT: { same: string; holds: string; unsupported: string; allow: string; cantAdd: string; unreachable: string };

// source.ts
export function walkFolder(root: FileSystemDirectoryHandle, limits?: { maxDepth?: number; maxFiles?: number; maxVisited?: number }):
  Promise<{ videos: { path: string; file: () => Promise<File>; size?: number; modified?: number; subtitles: string[] }[]; complete: boolean }>;
export class FolderSource implements MediaSource {
  constructor(p: { record: FolderRecord; handle: FileSystemDirectoryHandle });
  // libraryRead throws FolderPermissionError when permission isn't "granted".
}
export class FolderPermissionError extends Error {}
```

- [ ] **Step 1: Write the failing tests.** `fakeHandles.ts` builds in-memory `FileSystemDirectoryHandle` /
  `FileSystemFileHandle` objects. Each has `kind`, `name`, `entries()` (an async iterator), `getFileHandle`,
  `getDirectoryHandle`, `isSameEntry`, `resolve`, `queryPermission`, `requestPermission` (a settable state), and
  `getFile()` returning a `File` from given bytes and `lastModified`.

  `source.test.ts`:
  - `walkFolder` over the Task 8 tree finds the same videos and subtitles, and leaves out the hidden, skipped and too
    deep ones.
  - `maxVisited: 3` stops with `complete: false`.
  - `FolderSource.libraryRead`:
    - ids = `webIDOf(nativeSourceID("dir:f1:Shows/Flash Gordon/Season 01/Flash Gordon S01E01.mp4"))` (no leading
      "/", NFC);
    - entries have `source.kind === "folder"`;
    - with permission `"prompt"` it rejects with `FolderPermissionError`.
  - `stream(entry)` is `{ type: "file", url: "blob:…", release }`. Stub `URL.createObjectURL` / `revokeObjectURL` in
    the test, and check that `release` revokes.
  - `rangeRead` gives a `fetch` that answers a `Range: bytes=a-b` request with a 206 from `File.slice`.
  - `subtitleText` reads the sidecar's text.

  `access.test.ts`:
  - `overlapWith`:
    - the same handle → "same";
    - a picked folder inside an added one (`added.resolve(picked)` is an array) → "inside";
    - an added one inside the picked (`picked.resolve(added)` is an array) → "holds".
  - `pickFolder` with the `picker` stub:
    - stores the handle under a new UUID and returns `{ record: { id, name } }`;
    - refuses "same"/"inside" with `FOLDER_TEXT.same` and "holds" with `FOLDER_TEXT.holds`;
    - a picker that throws `AbortError` returns `{ refused: "" }` (the person cancelled: nothing shown).
  - The `HandleStore` passed in is an in-memory map. `indexedDBHandles` isn't run in node.
- [ ] **Step 2: Run** `npx vitest run src/lib/mediaServers/folders`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - **`access.ts`.** `indexedDBHandles` opens `indexedDB.open("pc-folders", 1)`, creating the object store `handles`
    on upgrade, and wraps get, put, delete and `getAll` / `getAllKeys` in promises.
  - **`pickFolder`:**
    - calls `(picker ?? (() => window.showDirectoryPicker({ mode: "read", id: "pc-folder" })))()`;
    - reads every stored handle, runs `overlapWith`, and refuses when it overlaps;
    - otherwise stores the handle under `crypto.randomUUID()`;
    - a failed `put` → `{ refused: FOLDER_TEXT.cantAdd }`.
    - Type `showDirectoryPicker` with a local `declare global { interface Window { showDirectoryPicker?: (o?: { mode?: "read" | "readwrite"; id?: string }) => Promise<FileSystemDirectoryHandle> } }`.
      Likewise, declare `queryPermission` / `requestPermission` on `FileSystemHandle` if the DOM lib lacks them.
  - **`walkFolder`:** breadth first, with a visit counter (every entry seen counts), depth from the root (0), and
    native's skip rules.
    - Collect the file names per folder to find sidecars.
    - Paths are relative, without a leading "/", joined with "/".
    - Keep the `FileSystemFileHandle` for `file()`.
  - **`FolderSource`:**
    - `kind: "folder"`, `key: "dir:<id>"`, `canTranscode: false`, no markers.
    - Entries as WebDAV's, `source: { kind: "folder", sourceID, relativePath, subtitles, fileKey }`.
    - `stream` resolves the file by walking `getDirectoryHandle` for each segment, then `getFileHandle`.
    - `rangeRead(entry)` is `{ originalURL: async () => "folder://local/" + encodeURI(relativePath), fetch }`, where
      `fetch` reads the request's `Range: bytes=a-b` and answers `new Response(file.slice(a, b + 1), { status: 206,
      headers: { "Content-Range": `bytes ${a}-${b}/${file.size}` } })`.
    - `FOLDER_TEXT` is spec 2.14's folder lines, plus `unsupported` ("Folders need Chrome or Edge on a computer. Other
      browsers can't keep access to a folder."), `allow` ("Allow access"), `cantAdd` ("Can't add this folder") and
      `unreachable` ("Can't reach this folder").
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Checks and commit** ("Folders on this computer: File System Access, overlap rules, the walk").

---

### Task 10: The library with several sources

**Files:**
- Modify: `src/lib/library.ts`
- Create: `src/lib/library.sources.test.ts`
- Port: `AMDBKit/LibraryIndex.swift` (`apply(source:)`, `remove(source:)`), `LibraryIndex+Positions.swift`
  (`noteSourceProgress`, `playedOnlyOnServer`), `LibraryIndex.resetToMainOrDefaults(withoutPutio:)`

**Interfaces:**

```ts
// library.ts (added or changed)
export interface LibraryEntry { /* …as before… */ source?: EntrySource }
interface Snapshot { /* …as before… */ sources?: Record<SourceKey, { readAt: number; count: number; complete: boolean }> }
export const isPutioEntry: (e: LibraryEntry) => boolean;             // !e.source && e.id >= 0
export const sourceKeyOf: (e: LibraryEntry) => SourceKey;            // "putio" | "jf:<id>" | "px:<id>" | "dav:<id>" | "dir:<id>"
export interface SourceMatchDeps { search: Searcher; details: (kind: MediaKind, tmdbID: number) => Promise<{ title: string; year?: number; posterPath?: string | null; backdropPath?: string | null } | undefined>; seasonCount?: SeasonCounter }
class LibraryIndex {
  applySource(key: SourceKey, read: SourceLibrary, deps: SourceMatchDeps, readAt?: number): Promise<void>;
  removeSource(key: SourceKey): void;
  sourceStatus(key: SourceKey): { readAt: number; count: number; complete: boolean } | undefined;
  noteSourceProgress(values: Map<number, SourceProgress>, readAt: number, firstRead: boolean): void;
  bestCopy(copies: LibraryEntry[]): LibraryEntry | undefined;
  clear(options?: { keepSources?: boolean }): void;
  sourcesRefreshing: boolean;                                          // set by refresh.ts; the busy state reads it too
}
```

- [ ] **Step 1: Write the failing test** `src/lib/library.sources.test.ts`:

```ts
import { beforeEach, describe, expect, it } from "vitest";
import { LibraryIndex, isPutioEntry, type LibraryEntry } from "./library";
import type { SourceItem } from "./mediaServers/types";
import { memoryLocalStorage } from "./testStorage";

const jf = (id: number, itemID: string, extra: Partial<LibraryEntry> = {}): LibraryEntry => ({
  id, name: `${itemID}.mkv`, startFrom: 0,
  source: { kind: "jellyfin", serverID: "s1", itemID, fileKey: String(BigInt(id) << 11n) }, ...extra,
});
const putio = (id: number, name: string): LibraryEntry => ({ id, name, startFrom: 0 });
const deps = {
  search: async () => [{ tmdbID: 1, title: "Sintel", year: 2010 }],
  details: async (kind: "movie" | "tv", id: number) => ({ title: kind === "tv" ? "Bluey" : `Movie ${id}`, year: 2018, posterPath: "/p.jpg" }),
};

describe("library with media servers", () => {
  let lib: LibraryIndex;
  beforeEach(() => { memoryLocalStorage(); lib = new LibraryIndex(); });

  it("a source's read: known matches from TMDB details, others by name", async () => {
    const items: SourceItem[] = [
      { entry: jf(-10, "a"), known: { tmdbID: 82728, kind: "tv", season: 1, episode: 2 } },
      { entry: jf(-11, "Sintel (2010)") },
    ];
    await lib.applySource("jf:s1", { items, complete: true }, deps, 1000);
    expect(lib.entries.find((e) => e.id === -10)?.match).toMatchObject({ tmdbID: 82728, kind: "tv", season: 1, episode: 2, title: "Bluey", confidence: 1 });
    expect(lib.entries.find((e) => e.id === -11)?.match).toMatchObject({ tmdbID: 1, kind: "movie" });
    expect(lib.sourceStatus("jf:s1")).toEqual({ readAt: 1000, count: 2, complete: true });
  });
  it("a complete read replaces that source's entries; an incomplete one keeps those it didn't see", async () => {
    await lib.applySource("jf:s1", { items: [{ entry: jf(-10, "a") }, { entry: jf(-11, "b") }], complete: true }, deps);
    await lib.applySource("jf:s1", { items: [{ entry: jf(-10, "a") }], complete: false }, deps);
    expect(lib.entries.map((e) => e.id).sort()).toEqual([-11, -10]);
    await lib.applySource("jf:s1", { items: [{ entry: jf(-10, "a") }], complete: true }, deps);
    expect(lib.entries.map((e) => e.id)).toEqual([-10]);
  });
  it("other sources and put.io are untouched; removeSource drops only its entries, positions stay", async () => {
    await lib.applySource("jf:s1", { items: [{ entry: jf(-10, "a") }], complete: true }, deps);
    lib.noteProgress(-10, 300, 1200, 5000);
    lib.removeSource("jf:s1");
    expect(lib.entries).toEqual([]);
    expect(lib.position(-10)?.seconds).toBe(300);
  });
  it("positions of media-server entries are never pending (nothing goes to put.io)", () => {
    lib.noteProgress(-10, 300, 1200, 5000);
    lib.noteProgress(7, 300, 1200, 5000);
    expect(lib.pendingPositions()).toEqual([7]);
  });
  it("noteSourceProgress: native's three cases", () => {
    // A position: newest wins, the server's play time is the time.
    lib.noteSourceProgress(new Map([[-10, { seconds: 615, played: false, lastPlayedAt: 9000 }]]), 10_000, false);
    expect(lib.position(-10)).toMatchObject({ seconds: 615, at: 9000, source: "putio", watchedAt: 9000 });
    // Played with 0 s: finished at the read, unless something newer was saved here.
    lib.noteSourceProgress(new Map([[-10, { seconds: 0, played: true, lastPlayedAt: 9500 }]]), 11_000, false);
    expect(lib.isWatched(-10)).toBe(true);
    // Not played, 0 s, played on the server after our position: reset.
    lib.noteProgress(-12, 400, 1200, 1000);
    lib.noteSourceProgress(new Map([[-12, { seconds: 0, played: false, lastPlayedAt: 2000 }]]), 3000, false);
    expect(lib.position(-12)?.seconds).toBe(0);
  });
  it("another profile takes nothing from servers", () => {
    lib.adoptWatchState({ positions: {}, hiddenCards: {}, log: [], seen: {} }, false);
    lib.noteSourceProgress(new Map([[-10, { seconds: 615, played: false, lastPlayedAt: 9000 }]]), 10_000, false);
    expect(lib.position(-10)).toBeUndefined();
  });
  it("best copy: last watched, then put.io, then the first", () => {
    const a = jf(-10, "a"), b = putio(5, "b.mkv"), c = jf(-11, "c");
    expect(lib.bestCopy([a, b, c])).toBe(b);
    lib.noteProgress(-11, 300, 1200, 5000);
    expect(lib.bestCopy([a, b, c])).toBe(c);
    expect(lib.bestCopy([a, c].slice(0, 1))).toBe(a);
  });
  it("put.io-only helpers", () => {
    expect(isPutioEntry(putio(5, "x"))).toBe(true);
    expect(isPutioEntry(jf(-10, "a"))).toBe(false);
  });
  it("clear({ keepSources }) keeps media-server entries and their watch state, drops put.io's", async () => {
    await lib.applySource("jf:s1", { items: [{ entry: jf(-10, "a") }], complete: true }, deps);
    lib.noteProgress(-10, 300, 1200, 5000);
    lib.noteProgress(7, 300, 1200, 5000);
    lib.notePlay(-10, 300, 1200, false, 5000);
    lib.notePlay(7, 300, 1200, false, 5000);
    lib.clear({ keepSources: true });
    expect(lib.entries.map((e) => e.id)).toEqual([-10]);
    expect(lib.position(-10)?.seconds).toBe(300);
    expect(lib.position(7)).toBeUndefined();
    expect(lib.exportWatchState().log.map((e) => e.fileID)).toEqual([-10]);
    lib.clear();
    expect(lib.entries).toEqual([]);
  });
  it("a put.io update replaces only put.io's entries", async () => {
    await lib.applySource("jf:s1", { items: [{ entry: jf(-10, "a") }], complete: true }, deps);
    const fakePutio = { list: async () => ({ files: [], parent: { id: 0, name: "", file_type: "FOLDER" } }) } as unknown as import("../api/putio").PutioClient;
    await lib.refresh(fakePutio, deps.search);
    expect(lib.entries.map((e) => e.id)).toEqual([-10]);
  });
});
```

  `lib.position(id)` is the existing reader (Player uses `lib.position(id)?.seconds`). If the put.io walk fake needs
  more of `PutioClient` than `list`, copy the fake used in `library.test.ts`.
- [ ] **Step 2: Run** `npx vitest run src/lib/library.sources.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** in `library.ts`:

```ts
import type { EntrySource, SourceKey, SourceLibrary, SourceProgress, SourceItem } from "./mediaServers/types";

export const isPutioEntry = (e: LibraryEntry): boolean => !e.source && e.id >= 0;
export function sourceKeyOf(e: LibraryEntry): SourceKey {
  const s = e.source;
  if (!s) return "putio";
  switch (s.kind) {
    case "jellyfin": return `jf:${s.serverID}`;
    case "plex": return `px:${s.serverID}`;
    case "webdav": return `dav:${s.sourceID}`;
    case "folder": return `dir:${s.sourceID}`;
  }
}
```

  In the class:
  - **`ownSave`:** `pending: this.follows && fileID >= 0`. Give it the file id: `ownSave(fileID, seconds, at)` at its
    two callers.
  - **`pendingPositions` and `positionCandidates`:** filter `id >= 0`. In `positionCandidates`, also only
    `isPutioEntry` entries.
  - **`heldIDs` and `noteMissing`:** only ids ≥ 0. Media-server entries are never "missing": a source read decides.
  - **`run`:** after building `entries`, `this.snapshot = { …, entries: [...this.withOverrides(entries, folders),
    ...this.snapshot.entries.filter((e) => !isPutioEntry(e))], sources: this.snapshot.sources }`. Today it
    replaces them all.
  - **`notePositionsFromList`** is only given put.io entries (unchanged: it gets the walk's `entries`).
  - **`sourceMatch`:**

```ts
  /** A source item's match: a Fix Match choice, else TMDB's details for an id the server knows, else by name. */
  private async sourceMatch(item: SourceItem, deps: SourceMatchDeps): Promise<LibraryMatch | undefined> {
    const e = item.entry;
    const chosen = overrideFor(this.overrides, { id: e.id, name: e.name }, []);
    if (chosen) return applyOverride(chosen, e.name, e.folderName, e.grandparentName);
    const k = item.known;
    if (k) {
      const key = `id|${k.kind}|${k.tmdbID}`;
      let cached = this.matches[key];
      if (cached === undefined) {
        const d = await deps.details(k.kind, k.tmdbID).catch(() => undefined);
        if (d) this.matches[key] = cached = { tmdbID: k.tmdbID, kind: k.kind, title: d.title, year: d.year, posterPath: d.posterPath, backdropPath: d.backdropPath, confidence: 1 };
      }
      if (cached) return { ...cached, season: k.season, episode: k.episode };
    }
    return this.match(e.name, e.folderName, e.grandparentName, deps.search, deps.seasonCount);
  }
```

  `overrideFor`'s signature takes the file and its folder chain. Pass `[]`: source entries have no put.io folders.
  - **`applySource`:**

```ts
  async applySource(key: SourceKey, read: SourceLibrary, deps: SourceMatchDeps, readAt = Date.now()): Promise<void> {
    const generation = this.generation;
    const firstRead = this.snapshot.sources?.[key] === undefined;
    const matched: LibraryEntry[] = new Array(read.items.length);
    let next = 0;
    const worker = async () => {
      while (next < read.items.length) {
        const i = next++;
        const item = read.items[i]!;
        matched[i] = { ...item.entry, match: await this.sourceMatch(item, deps) };
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
    if (generation !== this.generation) return; // signed out or cleared meanwhile
    const seen = new Set(matched.map((e) => e.id));
    const others = this.snapshot.entries.filter((e) => sourceKeyOf(e) !== key);
    const unseen = read.complete ? [] : this.snapshot.entries.filter((e) => sourceKeyOf(e) === key && !seen.has(e.id));
    const mine = [...matched, ...unseen];
    this.snapshot = { ...this.snapshot, entries: [...others, ...mine], sources: { ...this.snapshot.sources, [key]: { readAt, count: mine.length, complete: read.complete } } };
    writeJSON(keys.library, this.snapshot);
    writeJSON(keys.matches, this.matches);
    const progress = new Map<number, SourceProgress>();
    for (const item of read.items) if (item.progress) progress.set(item.entry.id, item.progress);
    this.noteSourceProgress(progress, readAt, firstRead);
    this.emit();
  }

  removeSource(key: SourceKey): void {
    const { [key]: _gone, ...sources } = this.snapshot.sources ?? {};
    this.snapshot = { ...this.snapshot, entries: this.snapshot.entries.filter((e) => sourceKeyOf(e) !== key), sources };
    writeJSON(keys.library, this.snapshot);
    this.emit();
  }

  sourceStatus(key: SourceKey) { return this.snapshot.sources?.[key]; }
```

  - **`noteSourceProgress`:** a port of the Swift shown in the spec, on the web's `positions` / `watched` maps:
    - `played` with 0 s → `this.watched[id] = readAt` and position `{ seconds: 0, at: readAt, source: "putio",
      watchedAt: latest(current.watchedAt, progress.lastPlayedAt), pending: false }`, through `setPosition`;
    - the title-mark branch → `noteMark(titleKey, { watched: false, at: … })` through `titleKeyOf(id)`;
    - `sourcePlayed` is a private `Set<number>` in memory;
    - everything inside one `this.batch(() => …)`;
    - return at once unless `followsSharedWatchState`.
  - **`bestCopy`:**

```ts
  bestCopy(copies: LibraryEntry[]): LibraryEntry | undefined {
    return this.lastWatchedCopy(copies) ?? copies.find(isPutioEntry) ?? copies[0];
  }
```

  Title pages and Hero use `bestCopy(lib.copies(match))` wherever they pick the copy to play today. Search for
  `copies(` in `src/pages/Title.tsx` and `src/components/Hero.tsx`, and replace their pick with it.
  - **`clear({ keepSources })`:** with `keepSources`, keep:
    - entries where `!isPutioEntry(e)`;
    - `sources`;
    - positions, `watched` and `hiddenCards` with id < 0;
    - log entries with `fileID < 0`.

    Everything else as today. Without it, today's behaviour (everything goes).
  - **`isRefreshing` users:** add a public `sourcesRefreshing = false`, and make the Library page's "Updating…"
    state read `lib.isRefreshing || lib.sourcesRefreshing`. Find it with `grep -n "isRefreshing" src/pages`.
- [ ] **Step 4: Run** `npx vitest run src/lib`. Expected: PASS (existing library tests too).
- [ ] **Step 5: Checks and commit** ("Library: several sources, native's source progress, best copy, put.io-only
  helpers").

---

### Task 11: Reading the sources; put.io optional

**Files:**
- Create: `src/lib/mediaServers/registry.ts`, `registry.test.ts`, `refresh.ts`, `refresh.test.ts`,
  `src/components/PutioCodeSignIn.tsx`
- Modify: `src/state/hooks.tsx`, `src/state/session.tsx`, `src/App.tsx`, `src/pages/SignIn.tsx`,
  `src/lib/personClear.ts`, `src/lib/signOut.ts`, `src/pages/Library.tsx`, `src/pages/Settings.tsx` (AccountCard)
- Port: `SourceRegistry.swift` (building sources), `AppModel` source refresh; `App/iOS` sign-out without put.io

**Interfaces:**

```ts
// registry.ts (lazy)
export interface RegistryDeps { fetch: typeof fetch; page: { protocol: string }; localNetworkAccess: boolean; handles: HandleStore; now?: () => number }
/** The sources to read now: signed-in Jellyfin servers, shown Plex servers, WebDAV servers, folders with a handle. */
export function buildSources(store: MediaServerStore, deps: RegistryDeps): Promise<MediaSource[]>;
/** The one instance for an entry's source (kept per key, so markers and play sessions are shared). */
export function sourceForEntry(entry: LibraryEntry, store: MediaServerStore, deps: RegistryDeps): Promise<MediaSource | undefined>;
export function forgetSource(key: SourceKey): void;

// refresh.ts (lazy)
export type SourceReadStatus = { state: "reading" } | { state: "read"; at: number } | { state: "failed"; reason: "unreachable" | "signIn" | "permission"; at: number };
export const sourceReadStatus: { get(key: SourceKey): SourceReadStatus | undefined; subscribe(l: () => void): () => void };
export function refreshMediaServers(p: { library: LibraryIndex; store: MediaServerStore; deps: RegistryDeps; match: SourceMatchDeps; only?: SourceKey; now?: () => number; build?: () => Promise<MediaSource[]> }): Promise<void>;
/** Plex's server list again from plex.tv when 24 h old (an empty answer is ignored). */
export function refreshPlexServers(store: MediaServerStore, tv: PlexTV, now: number): Promise<void>;

// hooks.tsx
export function refreshAllLibraries(putio: PutioClient | undefined, options?: { afterChanges?: boolean; only?: SourceKey }): Promise<void>;
```

- [ ] **Step 1: Write the failing tests.**

  `registry.test.ts`:
  - A Jellyfin server without its secret isn't built.
  - A hidden Plex server isn't built.
  - A WebDAV server with `hasPassword` but no secret isn't built (it needs "Sign in again").
  - A folder without a stored handle isn't built.
  - `sourceForEntry` returns the same instance twice for one key.
  - `forgetSource` drops the instance.

  `refresh.test.ts`:
  - With two fake `MediaSource`s:
    - each read goes to `library.applySource` with its key;
    - a source that throws `ReachError` keeps its entries and gets `failed: unreachable`;
    - `FolderPermissionError` gives `failed: permission`;
    - `only` reads just that key;
    - a source whose key no longer exists in the store is `removeSource`d.
  - `library.sourcesRefreshing` is true while reading and false after.
  - `refreshPlexServers`:
    - isn't called again before 24 h;
    - after 24 h it calls `store.setPlexServers`;
    - with no `plex.account` secret it does nothing.

```ts
import { describe, expect, it, vi } from "vitest";
import { ReachError } from "./http";
import { refreshMediaServers, sourceReadStatus } from "./refresh";

const lib = () => ({ applySource: vi.fn(async () => {}), removeSource: vi.fn(), sourcesRefreshing: false, entries: [] as { source?: unknown }[], touch: vi.fn() });
const src = (key: string, read: () => Promise<unknown>) => ({ key, kind: "jellyfin", libraryRead: read }) as never;

describe("refresh", () => {
  it("reads each source; a failure keeps its entries", async () => {
    const l = lib();
    await refreshMediaServers({
      library: l as never, store: {} as never, deps: {} as never, match: {} as never,
      build: async () => [src("jf:a", async () => ({ items: [], complete: true })), src("jf:b", async () => { throw new ReachError("Jellyfin"); })],
    } as never);
    expect(l.applySource).toHaveBeenCalledTimes(1);
    expect(sourceReadStatus.get("jf:b")).toMatchObject({ state: "failed", reason: "unreachable" });
  });
});
```

  (`refreshMediaServers` takes an optional `build` that defaults to `buildSources(store, deps)`, so the test needn't
  build real clients.)

- [ ] **Step 2: Run** `npx vitest run src/lib/mediaServers/registry.test.ts src/lib/mediaServers/refresh.test.ts`.
  Expected: FAIL.
- [ ] **Step 3: Implement.**
  - **`registry.ts`:**
    - Builds `JellyfinSource`, `PlexSource`, `WebDAVSource` and `FolderSource` from the store and its secrets.
    - Each `localNetwork` is `reachOf(address, page, lna) === "localNetwork"`. A `blocked` one isn't built.
    - Instances are cached in a `Map<SourceKey, { source: MediaSource; record: string; secret?: string }>` and
      rebuilt when the record's JSON or its secret changed. The comparison is in memory only, and nothing is
      logged.
    - `PlexSource`'s `onConnection` calls `store.setPlexConnection`.
  - **`refresh.ts`:**
    - One run at a time: a second call while running waits for it, then runs `only` if given.
    - It sets `library.sourcesRefreshing = true` (emitting through a new `library.touch()` that calls `emit()`).
    - It reads every source with `Promise.allSettled`, giving each its own `AbortController`.
    - It applies each read with `match = { search: catalogSearch, details: (k, id) => tmdb.item(k, id), seasonCount:
      catalogSeasonCount }`, passed in from hooks.
    - Status per key goes in the exported store.
    - Entries whose `sourceKeyOf` isn't among the store's keys are removed (`removeSource`), so a server removed in
      another tab goes.
    - `finally`: `sourcesRefreshing = false`, then `touch()`.
  - **`hooks.tsx`:**

```ts
/** put.io's library (when signed in) and every media server, side by side. */
export function refreshAllLibraries(putio: PutioClient | undefined, options: { afterChanges?: boolean; only?: SourceKey } = {}): Promise<void> {
  const jobs: Promise<unknown>[] = [];
  if (putio && !options.only) jobs.push(refreshLibrary(putio, options.afterChanges));
  if (mediaServers.hasAny()) jobs.push(import("../lib/mediaServers/refresh").then((m) => m.refreshFromApp(options.only)));
  return Promise.all(jobs).then(() => {});
}
```

  `refreshFromApp(only?)` in `refresh.ts` fills in the deps:
  - `fetch: window.fetch.bind(window)`;
  - `page: location`;
  - `localNetworkAccess: await detectLocalNetworkAccess()`;
  - `handles: indexedDBHandles`;
  - `match` from `hooks.tsx`'s `catalogSearch` / `catalogSeasonCount` and `tmdb.item`, passed by a small
    `setMatchDeps()` that `hooks.tsx` calls at import, so `refresh.ts` doesn't import `hooks.tsx`.

  It also runs `refreshPlexServers` when `plexCheckedAt` is over 24 h old.
  - **`useLibrary`'s effect** runs without put.io too:

```ts
  useEffect(() => {
    const check = () => {
      const due = (since: number) => since === 0 || (libraryAutoUpdate && Date.now() - since > libraryUpdateMinutes * 60_000);
      if (putio && (due(library.updatedAt) || library.needsRescan(libraryScope(loadSettings())))) void refreshLibrary(putio);
      if (mediaServers.hasAny() && due(library.sourcesReadAt())) void refreshAllLibraries(undefined);
    };
    check();
    return everyMinute(check);
  }, [putio, libraryAutoUpdate, libraryUpdateMinutes, moviesFolder, tvFolder]);
```

  `library.sourcesReadAt()` is the oldest `readAt` among `snapshot.sources`, or 0 when none. Keep `isStale` for
  put.io. Library's "Update Now" calls `refreshAllLibraries(putio)`.
  - **`session.tsx`:** unchanged API. `usePutio()` still throws without put.io: only put.io-only screens use it
    (Files, Trash, Library's Downloads section). The Player stops using it in Task 15.
  - **`PutioCodeSignIn.tsx`:** move the device-code panel out of `SignIn.tsx`, unchanged (the request, the 3 s poll,
    the token-paste fallback, the TMDB message). Props: `{ onSignedIn?: () => void; compact?: boolean }`.
    `SignIn.tsx` becomes the revoked-token page: "put.io signed you out." with the panel and a "Continue without
    put.io" button, which sets `sessionStorage["pc.putioDismissed"] = "1"` and renders the app.
  - **`App.tsx`:**
    - `if (!putio) return <SignIn />` becomes `if (!putio && revoked && !dismissed) return <SignIn />`. `revoked`
      comes from a `pc.putio.revoked` flag that `signOut({ revoked: true })` sets and a sign-in clears; add it to
      `keys` as `putioRevoked`.
    - Lazy-load `PutioCodeSignIn` in `SignIn` so the panel isn't in the first chunk.
    - Routes `/files`, `/files/:folderID` and `/trash` render `<Navigate to="/settings?page=media-servers" replace />`
      when `!putio`.
    - `useAccount()` and `usePositionChecks` already return early without put.io. Check each hook used in
      `Routed()` for a `usePutio()` call, and switch those to `useSession().putio` with an early return.
  - **`Library.tsx`:** the Files link and the Downloads section render only with `putio`.
  - **`personClear.ts`:** `clearPerson()` calls `library.clear({ keepSources: true })`.
  - **`signOut.ts`:** unchanged otherwise. Update its comment: "Media servers and their sign-ins stay: they are this
    browser's, not the put.io account's."
  - **AccountCard in `Settings.tsx`:**
    - Without put.io: "Not signed in to put.io" and a "Sign In" button opening `PutioCodeSignIn` in a `Dialog`.
    - With put.io, the confirm text becomes "Sign out of put.io? This browser forgets your put.io library and
      profiles. Your media servers stay."
- [ ] **Step 4: Run** `npm test`. Expected: PASS. Then `VITE_FAKE_PUTIO=1 npm run dev` and open
  http://localhost:5174. Sign out in Settings. The app shows Home, not the sign-in page. Settings shows "Not signed
  in to put.io". `/files` goes to Settings. Sign in again through the fake code (about 6 s).
- [ ] **Step 5: Checks and commit** ("put.io optional: media servers read on their own, sign-out keeps them").

---

### Task 12: The Get gate, the renamed shelves and put.io-only marks

**Files:**
- Create: `src/lib/getGate.ts`, `getGate.test.ts`
- Modify: `src/components/GetAndWatch.tsx`, `src/pages/Search.tsx`, `src/pages/Title.tsx`, `src/components/Hero.tsx`,
  `src/pages/Home.tsx`, `src/pages/Browse.tsx`, `src/pages/Settings.tsx`, plus wherever "In put.io" is shown
  (`grep -rn "In put.io" src`)
- Port: `AppModel.canGet`, `MediaServers` spec "Get gate"

**Interfaces:**

```ts
export interface GateInputs { putio: boolean; kids: boolean; providers: number }
export const getGateOpen: (g: GateInputs) => boolean;
```

- [ ] **Step 1: Write the failing test** `src/lib/getGate.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { getGateOpen } from "./getGate";

describe("the Get gate (native's canGet)", () => {
  it.each([
    [{ putio: false, kids: false, providers: 2 }, false], // no put.io
    [{ putio: true, kids: false, providers: 0 }, false],  // file not read, or every source off
    [{ putio: true, kids: false, providers: 1 }, true],
    [{ putio: true, kids: true, providers: 3 }, false],   // a Kids profile
  ])("%j → %s", (g, open) => { expect(getGateOpen(g)).toBe(open); });
});
```

- [ ] **Step 2: Run** `npx vitest run src/lib/getGate.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**

```ts
/** Whether Get can work now (native AppModel.canGet): put.io is signed in, search-sources.json was read from it and
 * at least one source in it is on; never for a Kids profile. Every Get entry point is hidden while it's closed. */
export interface GateInputs { putio: boolean; kids: boolean; providers: number }
export const getGateOpen = (g: GateInputs): boolean => g.putio && !g.kids && g.providers > 0;
```

  - **`GetAndWatch.tsx`:**
    - `const canGet = getGateOpen({ putio: Boolean(putio), kids, providers: enabledProviders(settings, status, fetcher).length });`
    - Remove `cantGet` from the hook's return value, and remove its tooltip use.
  - **`Search.tsx`:** render the Get pill only when `get.canGet`, instead of `disabled={!get.canGet} title={get.cantGet}`.
  - **`Title.tsx`:** Get & Watch, Versions, Get season, the episode rows' Get and the "Choose a Version…" menu item
    render only when `canGet`. Some already hide for Kids; make them all use `canGet`. When the title has no copy
    and the gate is closed, neither Play nor Get shows.
  - **`Hero.tsx`:** Get & Watch only when `canGet`.
  - **Settings hub:** the Smart Get row renders only when the gate is open. The Search Sources and put.io Folders
    rows render only with put.io. A `?page=smart-get` reached by URL while closed still renders (harmless).
  - **`Home.tsx:183` and `Browse.tsx:30`:** "Recently Added to put.io" becomes "New in Your Library".
    `library.recentlyAdded()` already covers every entry. Sort by `createdAt`, which every source fills.
  - **"In put.io" marks** use `copies.some(isPutioEntry)` instead of `copies.length > 0`.
  - **Make Room / Keep one version:** `replaceVersions`' `entries: () => library.entries.filter(isPutioEntry)` in
    `hooks.tsx`. Make Room reads put.io itself (unchanged).
- [ ] **Step 4: Run** `npm test`, and add assertions where page tests exist (`grep -rln "Recently Added" src`
  should find none afterwards). Expected: PASS. In fake mode, turn every search source off in Settings → Search
  Sources. Get & Watch disappears on Hero and Title, the Smart Get row goes, and Search's results show no Get pill.
- [ ] **Step 5: Checks and commit** ("The Get gate hides Get while it can't work; New in Your Library; put.io-only
  marks").

---

### Task 13: The media-auth service worker

**Files:**
- Create: `public/media-auth-sw.js`, `src/lib/mediaServers/mediaAuth.ts`, `src/lib/mediaServers/mediaAuthSW.test.ts`

**Interfaces:**

```ts
// mediaAuth.ts (lazy)
export const mediaAuthSupported: () => boolean;                       // "serviceWorker" in navigator && isSecureContext
/** Registers /media-auth-sw.js (scope "/") once and posts the rule; again every 20 s until the returned stop. */
export function holdMediaAuth(rule: MediaAuthRule): Promise<{ stop: () => void; repost: () => Promise<void> }>;
// Messages to the worker: { type: "media-auth:set", prefix, name, value, until } and { type: "media-auth:clear", prefix }.
```

- [ ] **Step 1: Write the failing test** `src/lib/mediaServers/mediaAuthSW.test.ts`. It evaluates the real file with a
  fake `self`:

```ts
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

function loadWorker(now = () => 1000) {
  const listeners: Record<string, (e: any) => void> = {};
  const fetched: Request[] = [];
  const self = {
    addEventListener: (type: string, fn: (e: any) => void) => { listeners[type] = fn; },
    skipWaiting: () => Promise.resolve(),
    clients: { claim: () => Promise.resolve() },
  };
  const fetchImpl = async (req: Request) => { fetched.push(req); return new Response("ok"); };
  new Function("self", "fetch", "Date", readFileSync("public/media-auth-sw.js", "utf8"))(self, fetchImpl, { now });
  const fetchEvent = (url: string, headers: Record<string, string> = {}) => {
    let responded: Promise<Response> | undefined;
    listeners.fetch!({ request: new Request(url, { headers }), respondWith: (p: Promise<Response>) => { responded = p; } });
    return responded;
  };
  const message = (data: unknown) => listeners.message!({ data });
  return { fetchEvent, message, fetched };
}

describe("media-auth service worker", () => {
  it("adds the header only under a live rule's prefix, passing Range through", async () => {
    const w = loadWorker();
    w.message({ type: "media-auth:set", prefix: "https://dav.example.com/", name: "Authorization", value: "Basic abc", until: 5000 });
    await w.fetchEvent("https://dav.example.com/Movies/a.mp4", { Range: "bytes=0-99" });
    expect(w.fetched[0]!.headers.get("authorization")).toBe("Basic abc");
    expect(w.fetched[0]!.headers.get("range")).toBe("bytes=0-99");
    expect(w.fetched[0]!.credentials).toBe("omit");
    expect(w.fetchEvent("https://other.example.com/a.mp4")).toBeUndefined();
  });
  it("an expired rule doesn't apply; clear empties it", () => {
    let t = 1000;
    const w = loadWorker(() => t);
    w.message({ type: "media-auth:set", prefix: "https://dav.example.com/", name: "Authorization", value: "Basic abc", until: 2000 });
    t = 2001;
    expect(w.fetchEvent("https://dav.example.com/a.mp4")).toBeUndefined();
    t = 1000;
    w.message({ type: "media-auth:set", prefix: "https://dav.example.com/", name: "Authorization", value: "Basic abc", until: 2000 });
    w.message({ type: "media-auth:clear", prefix: "https://dav.example.com/" });
    expect(w.fetchEvent("https://dav.example.com/a.mp4")).toBeUndefined();
  });
  it("ignores messages that aren't its own and headers it doesn't allow", () => {
    const w = loadWorker();
    w.message({ type: "media-auth:set", prefix: "https://dav.example.com/", name: "Cookie", value: "x", until: 5000 });
    w.message("hello");
    expect(w.fetchEvent("https://dav.example.com/a.mp4")).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run** `npx vitest run src/lib/mediaServers/mediaAuthSW.test.ts`. Expected: FAIL (no file).
- [ ] **Step 3: Implement** `public/media-auth-sw.js`:

```js
// Putio & Chill: adds a WebDAV server's sign-in to the video requests the page asked for (a <video> can't send
// headers). Rules live in memory only, for a few hours; nothing is cached or logged. Everything else passes untouched.
const rules = new Map();
self.addEventListener("install", () => { self.skipWaiting(); });
self.addEventListener("activate", (event) => { event.waitUntil?.(self.clients.claim()); });
self.addEventListener("message", (event) => {
  const d = event.data;
  if (!d || typeof d !== "object" || typeof d.prefix !== "string") return;
  if (d.type === "media-auth:set" && d.name === "Authorization" && typeof d.value === "string" && typeof d.until === "number") {
    rules.set(d.prefix, { value: d.value, until: d.until });
  } else if (d.type === "media-auth:clear") {
    rules.delete(d.prefix);
  }
});
self.addEventListener("fetch", (event) => {
  const url = event.request.url;
  let rule;
  for (const [prefix, r] of rules) {
    if (!url.startsWith(prefix)) continue;
    if (r.until <= Date.now()) { rules.delete(prefix); continue; }
    rule = r;
  }
  if (!rule) return;
  const headers = new Headers(event.request.headers);
  headers.set("Authorization", rule.value);
  event.respondWith(fetch(new Request(url, { method: event.request.method, headers, mode: "cors", credentials: "omit", redirect: "follow" })));
});
```

  `mediaAuth.ts`:

```ts
import type { MediaAuthRule } from "./types";
const LIFE_MS = 6 * 3_600_000;
const REPOST_MS = 20_000;
export const mediaAuthSupported = () => typeof navigator !== "undefined" && "serviceWorker" in navigator && window.isSecureContext;

let registration: Promise<ServiceWorkerRegistration> | undefined;
async function worker(): Promise<ServiceWorker> {
  registration ??= navigator.serviceWorker.register("/media-auth-sw.js", { scope: "/" });
  const reg = await registration;
  const sw = reg.active ?? reg.waiting ?? reg.installing;
  if (sw?.state === "activated") return sw;
  await navigator.serviceWorker.ready;
  return (await navigator.serviceWorker.ready).active!;
}
export async function holdMediaAuth(rule: MediaAuthRule) {
  const post = async () => (await worker()).postMessage({ type: "media-auth:set", prefix: rule.prefix, name: rule.name, value: rule.value, until: Date.now() + LIFE_MS });
  await post();
  // Until the worker controls this page, its fetch handler doesn't see the video's requests.
  if (!navigator.serviceWorker.controller) await new Promise<void>((r) => navigator.serviceWorker.addEventListener("controllerchange", () => r(), { once: true }));
  const timer = setInterval(() => { void post(); }, REPOST_MS);
  return {
    repost: post,
    stop: () => { clearInterval(timer); void worker().then((w) => w.postMessage({ type: "media-auth:clear", prefix: rule.prefix })); },
  };
}
```

  The `controllerchange` wait only happens on the very first use, since `clients.claim()` makes the worker control
  open pages. Vite serves `public/` as is, and `npm run build` copies it to `dist/`. `public/_redirects` must not
  rewrite `/media-auth-sw.js`; check that it only rewrites to `index.html` for unknown paths (static files win on
  Pages).
- [ ] **Step 4: Run** the test. Expected: PASS.
- [ ] **Step 5: Checks and commit** ("Media-auth service worker: Basic auth for WebDAV video, rules in memory only").

---

### Task 14: One play's source — streams, reports, subtitles, chapters

**Files:**
- Create: `src/lib/player/playSource.ts`, `playSource.test.ts`
- Modify: `src/components/player/useSubtitles.ts`, `src/components/player/subtitles.ts`, `subtitles.test.ts`
- Port: `App/SharedUI/PlayerModel` source playback (`PlaybackReporter`), `JellyfinSource` / `PlexSource` subtitles

**Interfaces:**

```ts
// playSource.ts (lazy, imported by Player.tsx only)
export interface SubtitleProvider { name: string; list(): Promise<PutioSubtitle[]>; text(key: string): Promise<string> }
export interface PlaySource {
  kind: SourceKind;
  name: string;                                   // "put.io", or the server's name
  stream(): Promise<PlayStream>;                  // put.io: { type: "hls", url: putio.hlsURL(id), headers: {} }
  /** The server's position, within PLAYER_TIMEOUT_MS; undefined for put.io (positionSync reads it) and plain files. */
  position(signal: AbortSignal): Promise<SourceProgress | undefined>;
  reporter: PlayReporter;
  subtitles: SubtitleProvider;
  chapters(): Promise<ChapterAccess | undefined>;
  markers?: { source: MarkerSource; itemID: string };
}
export class PlayReporter {
  constructor(p: { report: (e: PlaybackReport) => Promise<void>; enabled: () => boolean });
  playing(seconds: number): void;                       // "started" once, on the first playing
  saved(seconds: number, paused: boolean): void;        // "progress" with each 10 s save
  watched(): void;                                      // "played" once per play
  closed(seconds: number): void;                        // "stopped" once; nothing after
}
export function playSourceFor(entry: LibraryEntry | undefined, id: number, deps: {
  putio?: PutioClient; source?: MediaSource; isMain: () => boolean;
}): PlaySource;
export function mediaSubtitles(source: MediaSource, entry: LibraryEntry): SubtitleProvider; // SourceSubtitle → PutioSubtitle shape

// subtitles.ts
export function subtitleGroups(tracks: PutioSubtitle[], preferred: readonly string[], sourceName?: string /* "put.io" */): LanguageGroup[];

// useSubtitles.ts
interface Options { fileID: number; fileName?: string; entry?: LibraryEntry; provider: SubtitleProvider; settings: AppSettings; searching: boolean }
```

- [ ] **Step 1: Write the failing tests.** `playSource.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { mediaSubtitles, playSourceFor, PlayReporter } from "./playSource";
import type { PlaybackReport } from "../mediaServers/types";

describe("play reporter", () => {
  it("started once, progress with saves, played once, stopped once", () => {
    const sent: PlaybackReport[] = [];
    const r = new PlayReporter({ report: async (e) => { sent.push(e); }, enabled: () => true });
    r.playing(0); r.playing(5);
    r.saved(10, false); r.saved(20, true);
    r.watched(); r.watched();
    r.closed(30); r.closed(31); r.saved(40, false);
    expect(sent).toEqual([
      { type: "started", seconds: 0 }, { type: "progress", seconds: 10, paused: false }, { type: "progress", seconds: 20, paused: true },
      { type: "played" }, { type: "stopped", seconds: 30 },
    ]);
  });
  it("another profile reports nothing", () => {
    const sent: PlaybackReport[] = [];
    const r = new PlayReporter({ report: async (e) => { sent.push(e); }, enabled: () => false });
    r.playing(0); r.saved(10, false); r.watched(); r.closed(20);
    expect(sent).toEqual([]);
  });
  it("a report that fails never throws", () => {
    const r = new PlayReporter({ report: async () => { throw new Error("down"); }, enabled: () => true });
    expect(() => { r.playing(0); r.closed(1); }).not.toThrow();
  });
});

describe("play sources", () => {
  it("put.io: its HLS, no source position, put.io's subtitles", async () => {
    const putio = { hlsURL: (id: number) => `https://x/hls/${id}.m3u8`, subtitles: async () => [{ key: "k", language: "English" }], subtitleVTT: async () => "WEBVTT", originalURL: async () => "https://x/orig" } as never;
    const p = playSourceFor({ id: 5, name: "a.mkv", startFrom: 0 }, 5, { putio, isMain: () => true });
    expect(p.kind).toBe("putio");
    expect(await p.stream()).toEqual({ type: "hls", url: "https://x/hls/5.m3u8", headers: {} });
    expect(await p.position(new AbortController().signal)).toBeUndefined();
    expect(p.subtitles.name).toBe("put.io");
    expect(p.markers).toBeUndefined();
  });
  it("a media server: its stream, position, reports, subtitles under its name, markers by item id", async () => {
    const reports: PlaybackReport[] = [];
    const source = {
      key: "jf:s1", kind: "jellyfin", displayName: "Home", canTranscode: true, canHaveMarkers: true,
      stream: async () => ({ type: "hls", url: "https://jf/master.m3u8", headers: { Authorization: "MediaBrowser …" } }),
      position: async () => ({ seconds: 615, played: false }), report: async (e: PlaybackReport) => { reports.push(e); },
      subtitles: async () => [{ id: "2", language: "en", title: "English", forced: true, sdh: false, embedded: false }],
      subtitleText: async () => "WEBVTT", rangeRead: async () => undefined, introRange: async () => undefined, creditsStart: async () => 370,
    } as never;
    const entry = { id: -10, name: "e.mkv", startFrom: 0, source: { kind: "jellyfin", serverID: "s1", itemID: "ep-2", fileKey: "-1" } } as never;
    const p = playSourceFor(entry, -10, { source, isMain: () => true });
    expect(p.name).toBe("Home");
    expect(p.markers?.itemID).toBe("ep-2");
    expect(await p.position(new AbortController().signal)).toEqual({ seconds: 615, played: false });
    expect(await p.subtitles.list()).toEqual([{ key: "2", language: "English", language_code: "en", name: "English Forced", source: "folder" }]);
    p.reporter.playing(0);
    expect(reports).toEqual([{ type: "started", seconds: 0 }]);
  });
  it("embedded server subtitles count as inside the file", async () => {
    const source = { subtitles: async () => [{ id: "1", language: "fr", title: "Français", forced: false, sdh: true, embedded: true }], subtitleText: async () => "" } as never;
    expect((await mediaSubtitles(source, {} as never).list())[0]).toMatchObject({ source: "embedded", name: "Français SDH" });
  });
});
```

  Add to `subtitles.test.ts`:

```ts
it("the origin line names the source", () => {
  const groups = subtitleGroups([{ key: "a", language_code: "en", source: "folder" }, { key: "b", language_code: "en", source: "embedded" }], ["en"], "Living Room");
  expect(groups[0]!.rows.map((r) => r.origin)).toEqual(["In the File", "Living Room"]);
});
```

  (Adjust `groups[0]!.rows` to the shape `LanguageGroup` has. The row origin field is the one line 220 sets.)
- [ ] **Step 2: Run** `npx vitest run src/lib/player/playSource.test.ts src/components/player`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - **`playSource.ts`:**
    - `PlayReporter` keeps `started`, `played` and `closed` flags. Each send is
      `if (enabled()) void report(e).catch(() => {})`.
    - `playSourceFor`:
      - Without `entry?.source` (put.io), it needs `deps.putio`. Its stream is `putio.hlsURL(id)`. The reporter
        sends nothing (put.io's positions go through `positionSync`). Subtitles are put.io's.
        `chapters = { originalURL: () => putio.originalURL(id), fetch }`, as `Player.tsx` does today.
      - With a source: `stream = source.stream(entry)`;
        `position = source.position(entry, signal)` raced against a 2000 ms timer that resolves `undefined`;
        `reporter.report = (e) => source.report(e, entry)` with `enabled = deps.isMain`;
        `subtitles = mediaSubtitles(source, entry)`; `chapters = source.rangeRead(entry)`;
        `markers = source.canHaveMarkers ? { source, itemID } : undefined`, where `itemID` is `itemID` or
        `ratingKey` from `entry.source`.
    - `mediaSubtitles` maps each `SourceSubtitle` to the `PutioSubtitle` shape the menu already handles:
      - `key: id`;
      - `language_code: language`;
      - `language: new Intl.DisplayNames(["en"], { type: "language" }).of(language)`, or `undefined` without one;
      - `name: [title, forced ? "Forced" : "", sdh ? "SDH" : ""].filter(Boolean).join(" ")`;
      - `source: embedded ? "embedded" : "folder"`.

      `text(key)` is `source.subtitleText(entry, key)`, and SRT text goes through the existing SRT→VTT helper (find
      it with `grep -rn "srtToVtt\|toWebVTT" src`).
  - **`subtitles.ts`:** `subtitleGroups(tracks, preferred, sourceName = "put.io")`. On line 220, use
    `trackOrigin(r.track) === "inside" ? "In the File" : sourceName`.
  - **`useSubtitles.ts`:**
    - Replace `putio: PutioClient` with `provider: SubtitleProvider`.
    - The query becomes `useQuery({ queryKey: ["subtitles", fileID, provider.name], queryFn: () => provider.list() })`.
      `fileID` is a web id, so a media-server key never holds a token.
    - `putioText` becomes `provider.text`.
    - Pass `provider.name` to `subtitleGroups`.
    - Keep the choice `source: "putio"` for these tracks: the key is per file id, so a server's key can't be
      confused with put.io's.
- [ ] **Step 4: Run** `npx vitest run src/lib/player src/components/player`. Expected: PASS.
- [ ] **Step 5: Checks and commit** ("Play sources: streams, reports, subtitles and chapters for every library").

---

### Task 15: Player wiring

**Files:**
- Modify: `src/pages/Player.tsx`, `src/components/player/nextUp.ts` (only if `nextEpisode` lives there; otherwise in
  `Player.tsx`)
- Create: `src/pages/playerSource.test.ts` (for `nextEpisode`'s same-source rule, if it is exported from a `.ts`
  module; move it to `src/lib/player/nextEpisode.ts` if needed)
- Port: native `PlayerModel` start and close for sources; `LibraryIndex.nextEpisode` preferring the same source

**Interfaces:**

```ts
// src/lib/player/nextEpisode.ts (moved from Player.tsx, behaviour extended)
export function nextEpisode(entries: LibraryEntry[], current: LibraryEntry | undefined, best: (copies: LibraryEntry[]) => LibraryEntry | undefined): LibraryEntry | undefined;
```

- [ ] **Step 1: Write the failing test** `src/lib/player/nextEpisode.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { nextEpisode } from "./nextEpisode";

const ep = (id: number, e: number, source?: string, season = 1) => ({
  id, name: `${id}`, startFrom: 0, match: { tmdbID: 9, kind: "tv" as const, title: "Bluey", season, episode: e },
  ...(source ? { source: { kind: "jellyfin" as const, serverID: source, itemID: `${id}`, fileKey: "-1" } } : {}),
});
describe("next episode", () => {
  it("prefers the same source, then the best copy", () => {
    const cur = ep(-1, 2, "s1");
    const entries = [cur, ep(5, 3), ep(-2, 3, "s1"), ep(-3, 3, "s2")];
    expect(nextEpisode(entries, cur, (c) => c[0])?.id).toBe(-2);
    expect(nextEpisode([ep(5, 2), ep(6, 3), ep(-3, 3, "s2")], ep(5, 2), (c) => c[c.length - 1])?.id).toBe(6);
    expect(nextEpisode([ep(-1, 2, "s1"), ep(-3, 3, "s2"), ep(7, 3)], ep(-1, 2, "s1"), (c) => c.find((x) => x.id === 7))?.id).toBe(7);
  });
  it("the next season's first episode", () => {
    const cur = ep(1, 9);
    expect(nextEpisode([cur, ep(2, 1, undefined, 2), ep(3, 2, undefined, 2)], cur, (c) => c[0])?.id).toBe(2);
  });
});
```

  The same-source rule compares `sourceKeyOf`, so put.io → put.io counts as the same source.
- [ ] **Step 2: Run** `npx vitest run src/lib/player/nextEpisode.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `nextEpisode.ts`. Find the episode (same show, then episode + 1, or the next season's
  lowest). Among its copies, pick the one with the same `sourceKeyOf` as `current`, else `best(copies)`. Then wire
  `Player.tsx`:
  - **The `PlayerScreen` top.** `const putio = useSession().putio` (not `usePutio()`). The `file` query runs only for
    put.io entries: `enabled: Boolean(putio) && id >= 0`.
  - **The play source:**

```ts
  const [play, setPlay] = useState<PlaySource>();
  const isMainRef = useRef(lib.followsSharedWatchState);
  isMainRef.current = lib.followsSharedWatchState;
  useEffect(() => {
    let live = true;
    void (async () => {
      const { playSourceFor } = await import("../lib/player/playSource");
      let source: MediaSource | undefined;
      if (entry?.source) {
        const { sourceForEntryFromApp } = await import("../lib/mediaServers/registry");
        source = await sourceForEntryFromApp(entry);
        if (!source) { if (live) setError("This library isn't signed in. Sign in again in Settings → Media Servers."); return; }
      }
      if (live) setPlay(playSourceFor(entry, id, { putio, source, isMain: () => isMainRef.current }));
    })();
    return () => { live = false; };
    // Once per file; the entry arriving late (id known) starts it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, Boolean(entry), Boolean(putio)]);
```

  `sourceForEntryFromApp(entry)` is `sourceForEntry` with the app's deps (Task 11's `refreshFromApp` deps). An entry
  missing from the library with `id < 0` shows "This video isn't in your library any more."
  - **Chapters.** The chapters effect waits for `play` and calls
    `const access = await play.chapters(); if (access) await fileChapters({ id, name: fileName, contentType }, access.originalURL, access.fetch, undefined, abort.signal)`.
    `fileChapters(file, originalURL, fetchImpl, now, signal)` already takes both, and its cache is keyed by `id`,
    which is a web id for media servers, so put.io's and the servers' chapters never meet. No access means no
    chapters, which are then known.
  - **Markers:**
    `credits.start({ source: play?.markers?.source, itemID: play?.markers?.itemID, isEpisode, learned })` and
    `intro.start({ source: play?.markers?.source, itemID: play?.markers?.itemID, show, season, episode, duration })`.
    Add `play` to both effects' dependencies. Thanks to Task 2, a second start for the same item doesn't ask again.
  - **The reactive hold:**
    `const holding = useSyncExternalStore((l) => credits.subscribe(l), credits.holding);`. Pass `holding` to
    `nextUpCardState` instead of `credits.isHolding`.
  - **The position.** The `positionSync.fetchAll` effect runs only when `play?.kind === "putio"` (and `putio`).
    Otherwise:

```ts
    void play.position(controller.signal).then((p) => {
      if (p && lib.followsSharedWatchState) lib.noteSourceProgress(new Map([[id, p]]), readAt, false);
    }).finally(() => { if (live) setPositionChecked(true); });
```

  - **The stream.** It waits for `play`. In place of `putio.hlsURL(id)`:

```ts
    const stream = await play.stream();
    if (stream.type === "hls") {
      if (play.kind !== "putio" && !Hls.isSupported()) { setError(`This browser can't play from ${play.kind === "plex" ? "Plex" : "Jellyfin"}.`); return; }
      const player = new Hls({
        startPosition: resumeAt || -1,
        xhrSetup: (xhr) => { for (const [k, v] of Object.entries(stream.headers)) xhr.setRequestHeader(k, v); },
      });
      // …as today; the network error text: play.kind === "putio" ? "put.io couldn't stream this video right now." : `${play.name} couldn't stream this video right now.`
    } else {
      let auth: { stop: () => void; repost: () => Promise<void> } | undefined;
      if (stream.auth) {
        const m = await import("../lib/mediaServers/mediaAuth");
        if (!m.mediaAuthSupported()) { setError("This browser can't sign in to this WebDAV server for video. Try Chrome, Edge or Safari, or allow reading without a password on your home network."); return; }
        auth = await m.holdMediaAuth(stream.auth);
      }
      el.src = stream.url;
      el.addEventListener("loadedmetadata", seekAndPlay, { once: true });
      let retried = false;
      el.addEventListener("error", () => {
        if (auth && !retried) { retried = true; void auth.repost().then(() => { el.load(); }); return; }
        setError("This file's format doesn't play in a browser. Plex and Jellyfin convert videos; plain files play only in formats the browser knows, like MP4.");
      });
      cleanup = () => { auth?.stop(); stream.release?.(); el.removeAttribute("src"); el.load(); };
    }
```

  Safari's own HLS path stays for put.io only (`play.kind === "putio" && !Hls.isSupported() && canPlayType(...)`).
  The effect becomes `async` inside (an IIFE with a `live` flag), and its cleanup runs the stored cleanup.
  - **`save`:** `lib.notePlay(...)` as today. Then for put.io `positionSync.save(putio, …)`; for a source,
    `lib.noteProgress(id, position, length)` (or `lib.noteWatched` when `watchedNow`), plus
    `play.reporter.saved(position, el.paused)`. When `watchedNow`, also `play.reporter.watched()`.
  - **`finish`:** for put.io as today; for a source, `lib.noteWatched(id, length)` and `play.reporter.watched()`.
  - **Reporting started and stopped.** The first `playing` event calls `play.reporter.playing(el.currentTime)`. The
    unmount cleanup and a `pagehide` listener call `play.reporter.closed(lastSeen.current.position)`. Jellyfin's
    `Stopped` report uses `keepalive`.
  - **Subtitles.** `useSubtitles({ …, provider: play?.subtitles ?? emptyProvider })`, where
    `emptyProvider = { name: "put.io", list: async () => [], text: async () => "" }` is used until `play` is set.
  - **Next episode.** `const next = nextEpisode(lib.entries, entry, (c) => lib.bestCopy(c))`.
  - **Every remaining `putio.` use** in `Player.tsx` (`grep -n "putio\." src/pages/Player.tsx`) is either inside a
    `play.kind === "putio"` branch or goes through `play`.
- [ ] **Step 4: Run** `npm test`. Then check in fake mode (after Task 18 these entries exist; for now, check that put.io
  playback is unchanged): open Bluey from Home. It plays, resumes, Skip Intro and Next Episode work as before, and
  the subtitles menu shows "put.io" rows.
- [ ] **Step 5: Checks and commit** ("Player: plays every library; server reports, markers and a hold React
  follows").

---

### Task 16: Settings → Media Servers and the Add dialogs

**Files:**
- Create: `src/components/settings/MediaServersPage.tsx`, `src/components/mediaServers/AddJellyfin.tsx`,
  `AddPlex.tsx`, `AddWebDAV.tsx`, `addFolder.ts`, `PutioSignInDialog.tsx`, `src/components/mediaServers/text.ts`,
  `text.test.ts`, `src/styles/mediaServers.css`
- Modify: `src/pages/Settings.tsx` (the page and its hub row), `src/components/settings/Pages.tsx` (export)
- Port: `App/iOS/Settings/MediaServersView.swift`, `AddJellyfinView.swift`, `AddPlexView.swift`, `AddWebDAVView.swift`,
  `AddFolderFlow.swift`, `App/SharedUI/PlexServerText.swift`, `WebDAVFormText.swift`

**Interfaces:**

```ts
// text.ts (pure, tested)
export const librariesValue: (n: number) => string;                      // "1 library" / "3 libraries"
export const videosValue: (n: number) => string;                         // "1 video" / "12 videos"
export const plexConnectionName: (kind: "local" | "remote" | "relay" | undefined) => string; // "Local" | "Remote" | "Relay" | "Not connected yet"
export function serverRowDetail(p: { userName?: string; count?: number; status?: SourceReadStatus; signedIn: boolean; kind: "jellyfin" | "webdav" | "folder"; host?: string }): string;
export const MEDIA_SERVERS_TEXT: { /* every Media Servers string in spec 2.14, verbatim */ };

// Each dialog: { onClose: () => void; onAdded?: (key: SourceKey) => void; edit?: WebDAVServer /* AddWebDAV only */; address?: string /* AddJellyfin: Sign in again */ }
export function AddJellyfin(p: { onClose: () => void; onAdded?: (key: SourceKey) => void; address?: string }): JSX.Element;
export function AddPlex(p: { onClose: () => void; onAdded?: (key: SourceKey) => void }): JSX.Element;
export function AddWebDAV(p: { onClose: () => void; onAdded?: (key: SourceKey) => void; edit?: WebDAVServer }): JSX.Element;
export function addFolder(): Promise<{ key: SourceKey } | { message: string } | undefined>;
export function PutioSignInDialog(p: { onClose: () => void }): JSX.Element;
```

- [ ] **Step 1: Write the failing test** `src/components/mediaServers/text.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { librariesValue, MEDIA_SERVERS_TEXT, plexConnectionName, serverRowDetail, videosValue } from "./text";

describe("Media Servers text", () => {
  it("counts", () => {
    expect(librariesValue(1)).toBe("1 library");
    expect(librariesValue(3)).toBe("3 libraries");
    expect(videosValue(1)).toBe("1 video");
    expect(videosValue(0)).toBe("0 videos");
  });
  it("Plex connections", () => {
    expect([plexConnectionName("local"), plexConnectionName("remote"), plexConnectionName("relay"), plexConnectionName(undefined)]).toEqual(["Local", "Remote", "Relay", "Not connected yet"]);
  });
  it("a row's detail", () => {
    expect(serverRowDetail({ kind: "jellyfin", userName: "alex", count: 12, signedIn: true })).toBe("alex · 12 videos");
    expect(serverRowDetail({ kind: "jellyfin", userName: "alex", count: 12, signedIn: false })).toBe("Not signed in. Sign in again.");
    expect(serverRowDetail({ kind: "jellyfin", userName: "alex", count: 12, signedIn: true, status: { state: "failed", reason: "unreachable", at: 1 } })).toBe("Can't reach this server");
    expect(serverRowDetail({ kind: "webdav", host: "dav.example.com", count: 2, signedIn: false })).toBe("Not signed in. Tap to sign in.");
    expect(serverRowDetail({ kind: "folder", count: 3, signedIn: true, status: { state: "failed", reason: "permission", at: 1 } })).toBe("Allow access");
  });
  it("native's texts, verbatim", () => {
    expect(MEDIA_SERVERS_TEXT.footer).toBe("Titles in more than one library play from the one you watched last.");
    expect(MEDIA_SERVERS_TEXT.plexFooter).toBe("Hidden servers leave your library; their watch progress comes back from Plex when you show them again.");
    expect(MEDIA_SERVERS_TEXT.removePlexTitle).toBe("Remove your Plex account?");
    expect(MEDIA_SERVERS_TEXT.removeFolderBody).toBe("Its videos leave your library. Files stay where they are.");
    expect(MEDIA_SERVERS_TEXT.webdavSecurity).toBe("On your home network http:// works; your password is sent unencrypted there. Use https:// when you can.");
  });
});
```

- [ ] **Step 2: Run** `npx vitest run src/components/mediaServers`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - **`text.ts`:** the functions and every string from spec 2.11 and 2.14, keys named after their place: `footer`,
    `plexFooter`, `browserFooter`, `foldersUnsupported`, `removeTitle(name)`, `removeBody`, `removeFolderBody`,
    `removePlexTitle`, `removePlexBody`, `addJellyfin`, `addPlex`, `addWebDAV`, `addFolder`, `showInLibrary`,
    `removeAccount`, `allowAccess`, `webdavSecurity`, `webdavKeepPassword` (" Leave the password empty to keep the
    saved one."), `jellyfinAddressFooter`, `webdavAddressFooter`.
  - **`MediaServersPage.tsx`**, registered in `Settings.tsx`'s `pages` as
    `"media-servers": { title: "Media Servers", render: () => <MediaServersPage /> }`. It reads `useMediaServers()`,
    `useSession()`, `useLibrary()` (counts per source from `library.sourceStatus(key)?.count`) and
    `sourceReadStatus` through `useSyncExternalStore`, the last loaded lazily the first time the page shows. It uses
    the existing `Group`, `Row`, `ToggleRow`, `NavRow`-style controls from `src/components/settings/`. The sections
    follow spec 2.11 in order:
    1. **put.io and Jellyfin.**
       - The put.io row opens `PutioSignInDialog` or the existing sign-out confirm.
       - Each Jellyfin row has a Remove button: confirm, then `JellyfinClient.signOut()` (lazy import, best effort),
         `mediaServers.removeJellyfin(id)`, `forgetSource(key)` and `library.removeSource(key)`.
       - A row without a token opens `AddJellyfin` with its `address`.
    2. **Plex** (once an account exists).
       - "Signed in as …".
       - A `ToggleRow` "Show in Library" per server: `setPlexHidden`. Hiding removes the source's entries; showing
         runs `refreshAllLibraries(undefined, { only: key })`.
       - "Remove Account" → confirm → `removePlex()` and `removeSource` for each server.
    3. **WebDAV:** rows with Edit (opens `AddWebDAV` with `edit`) and Remove.
    4. **Folders:** rows with "Allow access" when the status is `permission`. It calls `askPermission(handle)`
       inside the click handler, then refreshes `only` that key. Remove deletes the handle from IndexedDB too.
    5. **The Add buttons.** "Add Folder" only when `folderAccessSupported()`, else the `foldersUnsupported` footer.
    6. **The browser footer.** "WebDAV servers must allow this site (see Help)" links to the FEATURES.md anchor on
       the repo's docs. If no public docs URL exists, drop the "(see Help)" part and the link, and add the CORS lines
       to the WebDAV dialog's error instead.
  - **The hub row** goes first in the Library group of `Settings.tsx`'s `Hub`:
    `<NavRow page="media-servers" icon={glyphs.server} color="#10b981" label="Media Servers" value={librariesValue(mediaServers.libraryCount(Boolean(putio)))} />`.
    Add a `server` glyph to `glyphs` (a simple stacked-boxes SVG path, in the style of the others).
  - **`AddJellyfin.tsx`** drives `JellyfinSignIn` (lazy-imported when the dialog opens):

```tsx
export function AddJellyfin({ onClose, onAdded, address }: { onClose: () => void; onAdded?: (key: SourceKey) => void; address?: string }) {
  const flow = useRef<JellyfinSignIn>();
  const [state, setState] = useState<JellyfinSignInState>({ step: "address" });
  const [text, setText] = useState(address ?? "");
  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  useEffect(() => {
    let live = true;
    void Promise.all([import("../../lib/mediaServers/jellyfin/signIn"), import("../../lib/mediaServers/serverAddress")]).then(([m, a]) => {
      if (!live) return;
      const f = new m.JellyfinSignIn({ fetch: window.fetch.bind(window), deviceID: mediaServers.deviceID(), page: window.location, localNetworkAccess: a.detectLocalNetworkAccess });
      f.onChange = setState;
      flow.current = f;
    });
    return () => { live = false; flow.current?.cancel(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (state.step !== "done") return;
    mediaServers.addJellyfin(state.server, state.token);
    const key = `jf:${state.server.serverID}`;
    void refreshAllLibraries(undefined, { only: key });
    onAdded?.(key);
    onClose();
  }, [state, onAdded, onClose]);
  // Renders, by state.step:
  //  address/failed(back address): "Server address" field (autoFocus, inputMode "url", autoComplete "url"), the footer
  //    MEDIA_SERVERS_TEXT.jellyfinAddressFooter, the failure message, "Continue" → flow.current?.check(text)
  //    (disabled until the flow has loaded).
  //  checking/signingIn: a spinner line.
  //  choose/failed(back choose): the server's name; REACH_ASKS when state.reach === "localNetwork"; "Use Quick Connect"
  //    (when state.quickConnect) → flow.current?.withQuickConnect(); "Sign in with password" reveals Username,
  //    Password, "Sign In" → flow.current?.withPassword(user, password).
  //  waiting: the 6-digit code large, "In Jellyfin, open your profile → Quick Connect and enter this code.",
  //    "Waiting for approval".
  return <Dialog title="Add Jellyfin Server" onClose={onClose} busy={state.step === "checking" || state.step === "signingIn"}>{/* as above */}</Dialog>;
}
```

  The password field has `autoComplete="current-password"` and is cleared once the sign-in finishes. The component
  never logs. `refreshAllLibraries` is imported from `../../state/hooks`.
  - **`AddPlex.tsx`** drives `PlexPinSignIn`. It shows the code in large letters, with "Open plex.tv/link"
    (`<a href="https://plex.tv/link" target="_blank" rel="noopener noreferrer">`). On `done` it calls
    `setPlexAccount` and `setPlexServers(servers, Date.now())`, then refreshes each shown server.
  - **`AddWebDAV.tsx`:**
    - Fields: "Server address", "Name (optional)", "Username (optional)" and "Password", with
      `MEDIA_SERVERS_TEXT.webdavSecurity` (plus `webdavKeepPassword` when editing).
    - Save:
      - normalizes the address (`AddressError` → the address message);
      - checks reach (blocked → `REACH_BLOCKED`);
      - lists `/` with a 15 000 ms timeout through a `WebDAVClient` (lazy);
      - maps 401/403 → "Wrong username or password.", and `ReachError` / `TimeoutError` → `WEBDAV_TEXT.cors`;
      - on success, `addWebDAV` or `updateWebDAV`, with a new id from `crypto.randomUUID()` when adding. The name
        defaults to the host.
  - **`addFolder.ts`** lazy-imports `folders/access` and runs `pickFolder({ store: indexedDBHandles })`. It adds the
    record to the store and refreshes `only` its key. A refusal message is shown as a toast by the caller.
  - **`PutioSignInDialog.tsx`:** a `Dialog` titled "Sign in to put.io" around the lazy `PutioCodeSignIn`, closing on
    success.
  - **`mediaServers.css`**, imported by `MediaServersPage.tsx` and the dialogs. It styles the code display
    (`.ms-code`: large monospace letters with letter spacing), the server rows' detail line and the reach note. Use
    the existing CSS variables from `src/styles.css`; no new colours except the hub glyph's.
- [ ] **Step 4: Run** `npm test`. Expected: PASS. Then run `npm run build` and confirm the first-load chunk didn't grow
  by more than the store (the page and dialogs are in the Settings chunk or their own).
- [ ] **Step 5: Checks and commit** ("Settings → Media Servers: add, sign in, hide, edit and remove libraries").

---

### Task 17: The welcome flow

**Files:**
- Create: `src/lib/onboarding.ts`, `onboarding.test.ts`, `src/lib/mediaServers/libraryChoices.ts`,
  `libraryChoices.test.ts`, `src/pages/Welcome.tsx`, `src/components/PosterWall.tsx`, `src/styles/welcome.css`
- Modify: `src/App.tsx`, `src/lib/storage.ts` (`onboarded: "pc.onboarded.v1"`)
- Port: `AMDBKit/LibraryChoices.swift` (+ `LibraryChoicesTests`), `App/iOS/Onboarding/WelcomeFlow.swift`,
  `App/SharedUI/PosterWall.swift`

**Interfaces:**

```ts
// libraryChoices.ts (no imports beyond types; it may join the Welcome chunk)
export type LibraryKind = "putio" | "plex" | "jellyfin" | "webdav" | "folder";
export interface LibraryChoice { kind: LibraryKind; isAdded: boolean; detail?: string }
export function libraryChoices(p: { putio?: string; plex?: string; jellyfin: string[]; webdav: string[]; folders: string[]; includeFolders: boolean }): LibraryChoice[];
export const CHOICE_TEXT: Record<LibraryKind, { title: string; line: string }>;

// onboarding.ts (first load: tiny)
export function needsWelcome(p: { onboarded: boolean; putioToken: boolean; servers: boolean; library: boolean; forced: boolean }): boolean;
export const isOnboarded: () => boolean;
export const markOnboarded: () => void;
/** Existing users never see the flow: a token, a server or a library at start-up sets the flag. */
export function migrateOnboarded(p: { putioToken: boolean; servers: boolean; library: boolean }): void;
export const welcomeForced: () => boolean;  // import.meta.env.VITE_FAKE_PUTIO === "1" && new URLSearchParams(location.search).has("welcome")
```

- [ ] **Step 1: Write the failing tests.** `libraryChoices.test.ts` (native `LibraryChoicesTests`):

```ts
import { describe, expect, it } from "vitest";
import { CHOICE_TEXT, libraryChoices } from "./libraryChoices";

describe("library choices", () => {
  it("nothing added", () => {
    expect(libraryChoices({ jellyfin: [], webdav: [], folders: [], includeFolders: true })).toEqual([
      { kind: "putio", isAdded: false }, { kind: "plex", isAdded: false }, { kind: "jellyfin", isAdded: false },
      { kind: "webdav", isAdded: false }, { kind: "folder", isAdded: false },
    ]);
  });
  it("names, Connected, and counts", () => {
    const c = libraryChoices({ putio: "", plex: "alex-plex", jellyfin: ["Home"], webdav: ["NAS", "Pi"], folders: ["A", "B", "C"], includeFolders: true });
    expect(c.map((x) => x.detail)).toEqual(["Connected", "alex-plex", "Home", "2 servers", "3 folders"]);
    expect(c.every((x) => x.isAdded)).toBe(true);
  });
  it("no folder card where folders can't be kept", () => {
    expect(libraryChoices({ jellyfin: [], webdav: [], folders: [], includeFolders: false }).map((x) => x.kind)).toEqual(["putio", "plex", "jellyfin", "webdav"]);
  });
  it("card lines", () => {
    expect(CHOICE_TEXT.putio).toEqual({ title: "put.io", line: "Cloud downloads" });
    expect(CHOICE_TEXT.plex.line).toBe("Your Plex servers");
    expect(CHOICE_TEXT.jellyfin.line).toBe("Your Jellyfin server");
    expect(CHOICE_TEXT.webdav.line).toBe("A NAS or computer");
    expect(CHOICE_TEXT.folder).toEqual({ title: "Folder", line: "On this computer" });
  });
});
```

  `onboarding.test.ts`:

```ts
import { beforeEach, describe, expect, it } from "vitest";
import { isOnboarded, markOnboarded, migrateOnboarded, needsWelcome } from "./onboarding";
import { memoryLocalStorage } from "./testStorage";

describe("onboarding", () => {
  beforeEach(() => { memoryLocalStorage(); });
  it("a new browser sees the welcome flow; a done one doesn't; fake mode can force it", () => {
    expect(needsWelcome({ onboarded: false, putioToken: false, servers: false, library: false, forced: false })).toBe(true);
    expect(needsWelcome({ onboarded: true, putioToken: false, servers: false, library: false, forced: false })).toBe(false);
    expect(needsWelcome({ onboarded: true, putioToken: true, servers: false, library: false, forced: true })).toBe(true);
  });
  it("existing users are marked at start-up", () => {
    migrateOnboarded({ putioToken: true, servers: false, library: false });
    expect(isOnboarded()).toBe(true);
  });
  it("a fresh browser isn't, until the flow ends", () => {
    migrateOnboarded({ putioToken: false, servers: false, library: false });
    expect(isOnboarded()).toBe(false);
    markOnboarded();
    expect(isOnboarded()).toBe(true);
  });
});
```

- [ ] **Step 2: Run** `npx vitest run src/lib/onboarding.test.ts src/lib/mediaServers/libraryChoices.test.ts`.
  Expected: FAIL.
- [ ] **Step 3: Implement.** `libraryChoices.ts`:

```ts
export type LibraryKind = "putio" | "plex" | "jellyfin" | "webdav" | "folder";
export interface LibraryChoice { kind: LibraryKind; isAdded: boolean; detail?: string }

export const CHOICE_TEXT: Record<LibraryKind, { title: string; line: string }> = {
  putio: { title: "put.io", line: "Cloud downloads" },
  plex: { title: "Plex", line: "Your Plex servers" },
  jellyfin: { title: "Jellyfin", line: "Your Jellyfin server" },
  webdav: { title: "WebDAV", line: "A NAS or computer" },
  folder: { title: "Folder", line: "On this computer" },
};

export function libraryChoices(p: { putio?: string; plex?: string; jellyfin: string[]; webdav: string[]; folders: string[]; includeFolders: boolean }): LibraryChoice[] {
  const single = (kind: LibraryKind, name: string | undefined): LibraryChoice =>
    name === undefined ? { kind, isAdded: false } : { kind, isAdded: true, detail: name === "" ? "Connected" : name };
  const many = (kind: LibraryKind, names: string[], noun: string): LibraryChoice =>
    names.length === 0 ? { kind, isAdded: false } : { kind, isAdded: true, detail: names.length === 1 ? names[0] : `${names.length} ${noun}` };
  const out = [single("putio", p.putio), single("plex", p.plex), many("jellyfin", p.jellyfin, "servers"), many("webdav", p.webdav, "servers")];
  if (p.includeFolders) out.push(many("folder", p.folders, "folders"));
  return out;
}
```

  `onboarding.ts`:

```ts
import { keys, readString, writeString } from "./storage";
export const isOnboarded = () => readString(keys.onboarded) === "1";
export const markOnboarded = () => { writeString(keys.onboarded, "1"); };
export function migrateOnboarded(p: { putioToken: boolean; servers: boolean; library: boolean }): void {
  if (!isOnboarded() && (p.putioToken || p.servers || p.library)) markOnboarded();
}
export const needsWelcome = (p: { onboarded: boolean; putioToken: boolean; servers: boolean; library: boolean; forced: boolean }) =>
  p.forced || (!p.onboarded && !p.putioToken && !p.servers && !p.library);
export const welcomeForced = () => import.meta.env.VITE_FAKE_PUTIO === "1" && new URLSearchParams(window.location.search).has("welcome");
```

  - **`App.tsx`:** at module load (before the first render), call
    `migrateOnboarded({ putioToken: readString(keys.putioToken) !== null, servers: mediaServers.hasAny(), library: library.entries.length > 0 })`.
    In `Routed()`, before the revoked check:

```tsx
  const [welcome, setWelcome] = useState(() => needsWelcome({ onboarded: isOnboarded(), putioToken: Boolean(putio), servers: mediaServers.hasAny(), library: library.entries.length > 0, forced: welcomeForced() }));
  if (welcome) return <Suspense fallback={<div className="welcome" />}><Welcome onDone={() => { markOnboarded(); setWelcome(false); navigate("/", { replace: true }); }} /></Suspense>;
```

  `const Welcome = lazy(() => import("./pages/Welcome").then((m) => ({ default: m.Welcome })));`

  - **`Welcome.tsx`:** two pages in one component (`useState<1 | 2>`).
    - **Page 1:** `<PosterWall />`, the wordmark "Putio & Chill" (the app's existing wordmark style from the top
      bar), "Your movies and shows, from everywhere.", and a primary "Get started" button. When
      `import.meta.env.VITE_TMDB_TOKEN` is empty, show the sign-in page's TMDB message (reuse its constant from
      `PutioCodeSignIn.tsx`).
    - **Page 2:**
      - The title "Where are your movies?" and the subtitle "Add as many as you like. You can change them later in
        Settings → Media Servers."
      - The cards come from `libraryChoices({...})`, fed by `useSession()` (the put.io name from `useAccount()`
        when signed in, `""` while loading) and `useMediaServers()`, with `includeFolders: folderAccessSupported()`.
        Import that one function from `folders/access` in the Welcome chunk.
      - Each card is a `<button>` with a generic inline SVG icon (cloud, play-in-square, server, hard drive, folder),
        the title, the line, and the detail or a check when added.
      - Tapping opens `PutioSignInDialog`, `AddPlex`, `AddJellyfin`, `AddWebDAV` or `addFolder()`, as spec 2.12
        describes. An added put.io or Plex card does nothing.
      - Back returns to page 1. The bottom button reads "Start watching" when any card is added, else "Just browse
        for now", and calls `onDone`.
  - **`PosterWall.tsx`:**
    - `useQuery({ queryKey: ["welcome", "trending"], queryFn: () => tmdb.trending("all"), staleTime: 3_600_000 })`.
    - The posters (`image(posterPath, "w185")`) are laid out in 5 columns (3 under 600 px), each column twice its
      list long, so the loop is seamless.
    - Each column drifts by a CSS `@keyframes` translateY over 90–140 s, alternating direction, with
      `@media (prefers-reduced-motion: reduce) { animation: none }`.
    - Under a dark gradient. `aria-hidden="true"`. `alt=""` on images.
  - **`welcome.css`:** the layout from spec 2.12: cards 2 columns under 600 px and 3 above, max 900 px wide,
    centered. The page fills the viewport with safe-area padding.
- [ ] **Step 4: Run** `npm test`. Expected: PASS. In fake mode open http://localhost:5174/?welcome: the wall drifts
  (still with Reduce Motion on in the OS), "Get started" leads to the cards, and the put.io card shows "Alex" or
  "Connected". "Start watching" goes Home. Reloading without `?welcome` doesn't show it.
- [ ] **Step 5: Checks and commit** ("Welcome flow: poster wall, Where are your movies?, existing browsers skip it").

---

### Task 18: Fake mode — media servers you can see

**Files:**
- Create: `src/dev/fakeMediaServers.ts`, `src/dev/fakeMediaServers.test.ts`
- Modify: `src/dev/fakePutio.ts` (`owns` and `handle` delegate; install hook), `scripts/fake-media.mjs`
  (`sample.mp4`), `src/lib/mediaServers/jellyfin/testServer.ts`, `plex/testServer.ts`, `webdav/testServer.ts`
  (shared with tests), `src/lib/mediaServers/folders/fakeHandles.ts`

**Interfaces:**

```ts
// fakeMediaServers.ts (dev only, dynamically imported by installFakePutio)
export const FAKE_HOSTS: { jellyfin: "jellyfin.fake.invalid"; plexServer: "192-168-1-20.fake-plex.invalid"; plexRemote: "1-2-3-4.fake-plex.invalid"; plexRelay: "relay.fake-plex.invalid"; webdav: "dav.fake.invalid" };
export const ownsMediaServer: (url: URL) => boolean;    // the .invalid hosts above and plex.tv
export function handleMediaServer(request: Request, now: () => number): Promise<Response>;
export function installFakeMediaServers(hasMedia: { hls: boolean; mp4: boolean }): void; // stream URL overrides, the folder picker
```

- [ ] **Step 1: Write the failing test** `src/dev/fakeMediaServers.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { handleMediaServer, ownsMediaServer } from "./fakeMediaServers";

const call = (url: string, init?: RequestInit, now = () => 0) => handleMediaServer(new Request(url, init), now);

describe("fake media servers", () => {
  it("owns only its .invalid hosts and plex.tv", () => {
    expect(ownsMediaServer(new URL("https://jellyfin.fake.invalid/System/Info/Public"))).toBe(true);
    expect(ownsMediaServer(new URL("https://plex.tv/api/v2/pins"))).toBe(true);
    expect(ownsMediaServer(new URL("https://dav.fake.invalid/"))).toBe(true);
    expect(ownsMediaServer(new URL("https://example.com/"))).toBe(false);
    expect(ownsMediaServer(new URL("https://jellyfin.example.com/"))).toBe(false);
  });
  it("Jellyfin: Quick Connect approves after 6 s; the password is alex / fake", async () => {
    const start = await (await call("https://jellyfin.fake.invalid/QuickConnect/Initiate", { method: "POST" })).json();
    expect((await (await call(`https://jellyfin.fake.invalid/QuickConnect/Connect?secret=${start.Secret}`, undefined, () => 5999)).json()).Authenticated).toBe(false);
    expect((await (await call(`https://jellyfin.fake.invalid/QuickConnect/Connect?secret=${start.Secret}`, undefined, () => 6000)).json()).Authenticated).toBe(true);
    expect((await call("https://jellyfin.fake.invalid/Users/AuthenticateByName", { method: "POST", body: JSON.stringify({ Username: "alex", Pw: "nope" }) })).status).toBe(401);
  });
  it("Plex: the PIN is claimed after 6 s, and the server answers identity", async () => {
    const pin = await (await call("https://plex.tv/api/v2/pins", { method: "POST" })).json();
    expect(pin.code).toBe("FAKE");
    expect((await (await call(`https://plex.tv/api/v2/pins/${pin.id}`, undefined, () => 6000)).json()).authToken).toBeTruthy();
    const id = await (await call("https://192-168-1-20.fake-plex.invalid:32400/identity")).json();
    expect(id.MediaContainer.machineIdentifier).toBe("fake-plex-1");
  });
  it("WebDAV: PROPFIND needs alex:fake; preflights are allowed", async () => {
    expect((await call("https://dav.fake.invalid/", { method: "PROPFIND", headers: { Depth: "1" } })).status).toBe(401);
    const ok = await call("https://dav.fake.invalid/Movies/", { method: "PROPFIND", headers: { Depth: "1", Authorization: `Basic ${btoa("alex:fake")}` } });
    expect(ok.status).toBe(207);
    expect(await ok.text()).toContain("Sintel%20(2010)");
    expect((await call("https://dav.fake.invalid/", { method: "OPTIONS" })).headers.get("access-control-allow-methods")).toContain("PROPFIND");
  });
});
```

- [ ] **Step 2: Run** `npx vitest run src/dev/fakeMediaServers.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - **`fakeMediaServers.ts`** routes by host to the three `testServer.ts` fakes (Tasks 5, 7 and 8), extended for
    sign-in and with a clock:
    - **Jellyfin** (`https://jellyfin.fake.invalid`): server "Fake Jellyfin", Quick Connect approval at `now() ≥
      started + 6000`, and the password `alex` / `fake`.
    - **Plex.** plex.tv (`/api/v2/pins`, `pins/{id}` claimed after 6000 ms, `user` → `alex-fake`, `resources` →
      "Living Room" `fake-plex-1` with connections local `https://192-168-1-20.fake-plex.invalid:32400`, remote
      `https://1-2-3-4.fake-plex.invalid:32400` and relay `https://relay.fake-plex.invalid:8443`). The server holds
      "Inside Out" (150540) and Bluey S01E04 with intro 0:20–0:50 and credits from 6:15.
    - **WebDAV** (`https://dav.fake.invalid`, Basic `alex:fake`): the Task 8 tree's Sintel and Flash Gordon, with
      `OPTIONS` answered with `Access-Control-Allow-Origin: *`, `-Methods: GET, PROPFIND, OPTIONS` and `-Headers:
      Authorization, Depth, Content-Type, Range`.

    State (reports, played marks, positions) lives in memory and is lost on reload; the fakes' data is fixed.
  - **`installFakeMediaServers(hasMedia)`:**
    - Patch `JellyfinClient.prototype.hlsURL` and `PlexServerClient.prototype.hlsURL` to return
      `/fake-media/bluey/index.m3u8` when `hasMedia.hls`, else `https://jellyfin.fake.invalid/missing.m3u8` (the
      player fails, which checks the error text). The headers still go to the dev server, which ignores them.
    - Patch `WebDAVClient.prototype.fileURL` to `/fake-media/sample.mp4` for video paths when `hasMedia.mp4`, and
      remove `auth` from the stream (same origin, so no worker is needed).
    - Set `window.showDirectoryPicker` to a function returning `fakeHandles.directory("Home Videos", { "Big Buck
      Bunny (2008).mp4": sampleFile, "Big Buck Bunny (2008).en.vtt": vttText })`.
      - `sampleFile` is fetched from `/fake-media/sample.mp4` when present, else 1 KB of zeros.
      - Its permission is `prompt` after a reload until `requestPermission`.
      - The fake handle store keeps handles in memory, so after a reload the folder needs "Allow access" with the
        fake handle re-made. Make `indexedDBHandles` in dev fake mode fall back to an in-memory map, since IndexedDB
        can't store the fake objects.
  - **`fakePutio.ts`:**
    - `FakePutio.owns` returns true for `ownsMediaServer(url)`.
    - `handle` sends those requests to `handleMediaServer(request, Date.now)` first.
    - `installFakePutio` awaits `import("./fakeMediaServers")`, checks `HEAD /fake-media/sample.mp4`, and calls
      `installFakeMediaServers`.
    - The console line adds: "Fake Jellyfin (Quick Connect approves after 6 s; alex / fake), Plex (code FAKE), WebDAV
      at dav.fake.invalid (alex / fake) and a Home Videos folder."
    - Hosts end in `.invalid`, so `reachOf` sees https and calls them direct; `detectLocalNetworkAccess` is not
      involved.
  - **`scripts/fake-media.mjs`** also writes `.fake-media/sample.mp4` with ffmpeg: 7 minutes, 640×360, H.264 + AAC,
    `testsrc2` and a 440 Hz tone. It uses the same ffmpeg check as for Bluey, and skips the file when it exists.
- [ ] **Step 4: Run** `npm test` (the fake tests and every client test, which share the test servers). Expected:
  PASS. Then the checklist in Task 19, Step 3.
- [ ] **Step 5: Checks and commit** ("Fake mode: Jellyfin, Plex, plex.tv, WebDAV and a folder to check by eye").

---

### Task 19: Docs and final checks

**Files:**
- Modify: `README.md`, `docs/FEATURES.md`, `docs/DEVELOPMENT.md`, `docs/ARCHITECTURE.md`

- [ ] **Step 1: Write the docs** (spec section 7):
  - **FEATURES.md:**
    - a "Libraries" section: each kind, what it needs, the reach table, and "WebDAV and CORS" with three examples:
      - rclone: `rclone serve webdav --allow-origin https://<this site>`;
      - nginx: `add_header Access-Control-Allow-Origin https://<this site> always; add_header Access-Control-Allow-Methods "GET, PROPFIND, OPTIONS" always; add_header Access-Control-Allow-Headers "Authorization, Depth, Content-Type, Range" always;`
        plus answering `OPTIONS` with 204;
      - Apache: `Header always set Access-Control-Allow-Origin …` with the same three lines.
    - the welcome flow, and the Get gate;
    - "Not in the web version" gains spec section 8's lines.
  - **DEVELOPMENT.md:** the fake servers and their sign-ins, `?welcome`, `npm run fake:media` writing `sample.mp4`,
    and the checklist below.
  - **ARCHITECTURE.md:**
    - the `src/lib/mediaServers/` table;
    - the storage keys (`pc.mediaServers.v1`, `pc.mediaServerSecrets.v1`, `pc.deviceID.v1`, `pc.sourceKeys.v1`,
      `pc.onboarded.v1`, IndexedDB `pc-folders`);
    - the id scheme, and the service worker;
    - the two data-flow examples.
  - **README.md:** one sentence in the feature list: "Play from put.io, Plex, Jellyfin, a WebDAV server or a folder on
    this computer."
- [ ] **Step 2: Run every check.**

```bash
npm test && npx tsc -b && npm run build && npm run check:names; git checkout tsconfig.tsbuildinfo
grep -rn "torrent" src --include=*.tsx --include=*.ts -i | grep -v "\.test\." | grep -iv "// " | head
grep -rnE "X-Plex-Token=|api_key=|ApiKey=|oauth_token=.*(jellyfin|plex)" src | grep -v "\.test\." | head
ls -l dist/assets/index-*.js
```

  Expected:
  - every check is clean;
  - no user-facing "torrent";
  - no token query parameter added by this part (put.io's existing `oauth_token` in `PutioClient.hlsURL` is
    unchanged);
  - the largest `index-*.js` is under 500 kB.
- [ ] **Step 3: The fake-mode checklist.** Run `npm run fake:media`, then `VITE_FAKE_PUTIO=1 npm run dev`, and open
  http://localhost:5174.
  1. `/?welcome`: the wall drifts; Get started; five cards (four in Safari or Firefox, without Folder); add Jellyfin
     with Quick Connect (code shown, approved after 6 s); the card shows "Fake Jellyfin"; Start watching.
  2. Home shows "New in Your Library" with Arrival and Bluey. Bluey S01E02 from Jellyfin:
     - plays the test stream;
     - Skip Intro shows at 0:15 (the server's segment);
     - the Next Episode card shows at 6:10 with no hold delay;
     - the subtitles menu shows the English sidecar under "Fake Jellyfin".
  3. Settings → Media Servers:
     - "Add Plex Account" shows code FAKE, and the account appears after 6 s;
     - "Living Room · Local";
     - hiding it removes Inside Out from Movies, and showing it brings it back.
  4. "Add WebDAV Server" with `https://dav.fake.invalid`, alex / fake: Sintel and Flash Gordon appear. A wrong password
     says "Wrong username or password." `http://example.com` says "Use https:// for servers outside your home
     network."
  5. In Chrome, "Add Folder" adds "Home Videos". Reload: the row says "Allow access"; press it and Big Buck Bunny
     comes back. Play it: `sample.mp4` plays, and the English sidecar is offered.
  6. Sign out of put.io: the Jellyfin, Plex, WebDAV and folder titles stay, and their positions too. Files and Trash
     are gone from Library. Get & Watch is gone everywhere. Smart Get is gone from Settings.
  7. Sign in again with the fake code: put.io's titles come back next to the servers.
  8. Profiles: switch to Sam. Play Arrival from Jellyfin and close: no report reaches the fake server (the fake's log
     of reports shows only Alex's).
- [ ] **Step 4: Commit** ("Docs: libraries, media servers, the welcome flow and fake mode"). Do not push.

## Self-review

- **Spec coverage.**
  - 2.1 reach (T3, T5–T8, T16)
  - 2.2 credentials (T4, T5–T8 guard)
  - 2.3 ids and profile (T1)
  - 2.4 model (T3)
  - 2.5 sources (T5–T9)
  - 2.6 playback (T13–T15)
  - 2.7 credits tracker (T2, T15)
  - 2.8 library (T10, T11)
  - 2.9 put.io optional (T11)
  - 2.10 Get gate (T12)
  - 2.11 Settings (T16)
  - 2.12 welcome (T17)
  - 2.13 fake mode (T18)
  - 2.14 copy (T5–T9, T11, T12, T15–T17)
  - 7 docs (T19)
- **Names used across tasks:**
  - `sourceEntryID`, `webIDOf`, `nativeSourceID`, `sourceKeys.fileKey` / `idOf`
  - `MediaServerStore` / `mediaServers`, `MediaSource`, `PlayStream`, `MediaAuthRule`, `SourceItem`,
    `SourceLibrary`, `SourceProgress`
  - `sharedMarkers`, `ServerMarkers`
  - `applySource`, `removeSource`, `noteSourceProgress`, `bestCopy`, `isPutioEntry`, `sourceKeyOf`
  - `refreshAllLibraries`, `refreshMediaServers`, `sourceForEntry`, `playSourceFor`, `PlayReporter`
  - `getGateOpen`, `libraryChoices`, `needsWelcome`
- **Known soft spots for the implementer** (check against the code, don't guess):
  - `fileChapters`' parameters (T15);
  - the SRT→VTT helper's name (T14);
  - the Library page's "Updating" state (T10);
  - where Title and Hero pick the copy to play (T10).
