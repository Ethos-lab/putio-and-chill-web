# Web catch-up part 2: profiles, Kids profiles and the PIN — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The web app gets the native profiles: files shared with the native apps in put.io's `Putio & Chill Profiles` folder, Who's watching?, per-profile watch state, lists, IMDb link and personal settings, the main profile linked to put.io's positions, seen per title, pruning of files known gone, Kids profiles with a 4-digit PIN, age ratings that fail closed, and no profile cap (native builds 53–57).

**Architecture:** A TypeScript port of native's profile file, store and merge rules (`chill-ipad/AMDBCore/Sources/AMDBKit/Profiles/`, `Kids/`) as plain modules under `src/lib/profiles/` and `src/lib/kids/`, each with Vitest tests against fakes and against files written by the native encoder. A controller applies a profile onto the browser's existing per-person state (library positions and marks, My List, searches, subtitle picks, personal settings, the IMDb link) and captures it back; React only wires it in.

**Tech Stack:** React 18, TypeScript 5, Vite 6, Vitest 2 (node environment, no DOM), @tanstack/react-query 5, WebCrypto.

**Spec:** `docs/superpowers/specs/2026-12-09-catch-up-2-profiles-design.md`. Read it before any task.

## Global Constraints

- Repo: `/Volumes/Dev/Projects/putio-chill-web`, branch `catch-up-2-profiles`. Commands from the repo root: `npm test` (vitest run), `npx tsc -b`, `npm run build` (tsc -b && vite build), `npm run check:names`.
- `npx tsc -b` and `npm run build` rewrite the tracked `tsconfig.tsbuildinfo`. After running them: `git checkout tsconfig.tsbuildinfo`. Never commit it.
- Every task ends with `npm test`, `npx tsc -b`, `npm run build` and `npm run check:names` all clean, then `git checkout tsconfig.tsbuildinfo`, then the commit.
- Native reference (read-only): `/Volumes/Dev/Projects/chill-ipad`. "Port X" means X decides behaviour; match it, in this repo's style (small pure functions with a `*.test.ts` next to them; components thin).
- **put.io safety**: read and write only through the signed-in user's own token in the browser. Tests use fakes, never the network. Browser checks only read: never add, edit, delete or save a profile, never set a PIN, never press Get.
- No Letterboxd and no "Where to Watch" anywhere. No user-facing "torrent". No search site names in shipped code. An App Store app could ship every feature.
- Never push or deploy. Commits end with a blank line and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Exact values: profiles folder `Putio & Chill Profiles` (found ignoring case; the lowest id wins); files `<id>.json` and `<id>.jpg`; ids are lowercase UUIDs; file `version` 1; profile file ≤ 5,000,000 bytes; photo 512 × 512 JPEG, quality 0.85, again at 0.7 when over 2,000,000 bytes, larger refused; names trimmed, 1–20 characters, unique ignoring case; PIN 4 ASCII digits, PBKDF2-HMAC-SHA256, 100,000 rounds, 16-byte salt, 32-byte hash, base64 with padding; 5 wrong in a row → 60 s lock (a lock further ahead than 60 s is no lock); save check every 30 s, at most once a minute while a video plays; reads on focus at most once a minute; leaving main sends pending positions for at most 5 s; sign-out save attempt at most 5 s; unwatched title marks kept 90 days; My List and followed removals kept 90 days; deleted-here profiles remembered 30 days; files known gone dropped after 30 days; at most 12 gone checks per library update, each file at most once a day; watch log keeps 40; age ratings kept 30 days, no rating 7 days, failed lookups retried after 60 s, 4 lookups at once; Kids birth years: this year back to 17 years ago.
- File text rules: keys sorted by UTF-16 code unit at every level, no whitespace, `/` not escaped, absent optionals left out, dates `YYYY-MM-DDTHH:MM:SS.mmmZ` rounded to the millisecond.
- User-facing strings, verbatim:
  - "Who's watching?" · "Add Profile" · "Edit Profile" · "Manage Profiles" · "Done" · "Save" · "Cancel" · "Switch profile" · "Edit <name>"
  - "Give the profile a name." · "Names can be up to 20 characters." · "There's already a profile called <name>."
  - "Name" · "Choose Photo" · "Remove Photo" · "Or pick an icon" · "Couldn't open that photo. Try another one."
  - Icon labels: Popcorn, Film, Clapperboard, Theater masks, TV, Game controller, Crown, Star, Flame, Moon and stars, Paw print, Headphones
  - "Start with this browser's watch history" · "Continue Watching, watched marks and My List from this browser go to this profile instead of <main name>." · "Couldn't move this browser's history. Try again."
  - "Delete Profile" · "Delete <name>?" · "Their watch history and lists will be gone from every device." · Kids additions: " The PIN is reset: set a new one for the other Kids profiles." / " The PIN is reset: the next Kids profile asks for a new one."
  - "Couldn't reach put.io to save profiles." · "Couldn't read profiles from put.io."
  - "Kids profile" · "Birth month" · "Birth year" · "Shows only movies and series rated for their age. Everything else is hidden."
  - PIN: "Enter PIN" · "Create a PIN" · "Enter a new PIN" · "Enter it again" · "Wrong PIN. Try again." · "The PINs didn't match. Try again." · "Too many tries. Try again in <n> seconds." · "No PIN is set yet. Use Forgot PIN? to sign in to put.io and make one." · "Forgot PIN?" · "That's a different put.io account. Sign in with the one this app uses." · "Couldn't reach put.io. Try again." · "Couldn't save the PIN. Try again." · "Change PIN" · "<n> of 4 digits" · "Delete"
  - Forgot PIN panel: "To set a new PIN, sign in to put.io with the account this app uses: go to put.io/link and enter <CODE>."
  - "Not available in this profile"
  - Settings: "Profiles" (value "1 profile" / "<n> profiles"), "IMDb" (value "Not connected" / "Connected"), "Each profile connects its own IMDb."

## Native fixtures

Written by the native `ProfileFile.encode` (a scratch build of `AMDBKit`, 2026-12-09). Task 1 saves each as
`src/lib/profiles/fixtures/<name>`, exactly the one line shown, with a newline at the end. Tests compare against
`text.trim()`. `t0` = 1_800_000_000_000 ms = `2027-01-15T08:00:00.000Z`.

`main-defaults.json` (main profile, `AppSettings.defaults.personal`, everything at t0):

```
{"createdAt":"2027-01-15T08:00:00.000Z","followed":[],"id":"0b5f8a52-3c1e-4d7a-9f00-2a6c1b7e9d10","identityAt":"2027-01-15T08:00:00.000Z","imdbLinkAt":"2027-01-15T08:00:00.000Z","isMain":true,"myList":[],"name":"amir","picture":{"icon":"popcorn"},"recentSearches":[],"settings":{"askForRating":true,"autoPlayCountdown":true,"autoPlayNextEpisode":true,"episodeAlertHour":9,"episodeAlerts":true,"oneTapGet":true,"skipIntros":false,"smartGet":{"maxSizeGB":10,"resolution":1080},"subtitleLanguages":[],"subtitleStyle":{"background":"translucent","color":"white","size":"medium","typeface":"standard"}},"settingsAt":"2027-01-15T08:00:00.000Z","subtitleChoices":{},"updatedAt":"2027-01-15T08:00:00.000Z","version":1,"watch":{"hiddenCards":{},"log":[],"positions":{}}}
```

`sara.json` (ordinary profile: photo, two positions keyed 42 and 100, a hidden card, a log entry, two seen marks, My List, IMDb link, searches, a subtitle pick, two subtitle languages, a Smart Get rule without a resolution):

```
{"createdAt":"2027-01-15T08:00:00.000Z","followed":[],"id":"5e2b9c4d-7a10-4f3e-8b21-c0ffee000001","identityAt":"2027-01-15T08:00:05.000Z","imdbLink":"https://www.imdb.com/user/ur1234567/watchlist","imdbLinkAt":"2027-01-15T08:00:20.000Z","isMain":false,"myList":[{"at":"2027-01-15T08:00:10.000Z","removed":false,"title":{"kind":"movie","posterPath":"/heat.jpg","title":"Heat","tmdbID":949,"year":1995}}],"name":"Sara","picture":{"icon":"star","photoAt":"2027-01-15T08:00:05.000Z"},"recentSearches":["heat","dune"],"seen":{"e:1396:1:2":{"unwatchedAt":"2027-01-15T08:02:10.000Z"},"m:949":{"watchedAt":"2027-01-15T08:02:00.000Z"}},"settings":{"askForRating":true,"autoPlayCountdown":true,"autoPlayNextEpisode":true,"episodeAlertHour":9,"episodeAlerts":true,"oneTapGet":true,"skipIntros":false,"smartGet":{"maxSizeGB":10},"subtitleLanguage":"fr","subtitleLanguages":["fr","en"],"subtitleStyle":{"background":"translucent","color":"white","size":"medium","typeface":"standard"}},"settingsAt":"2027-01-15T08:00:30.000Z","subtitleChoices":{"42":{"isOff":false,"language":"en","offset":-1.5,"putioKey":"k1","release":"English","subtitleFileID":0}},"updatedAt":"2027-01-15T08:02:10.000Z","version":1,"watch":{"hiddenCards":{"7":3},"log":[{"at":"2027-01-15T08:00:00.250Z","device":"iPhone","duration":10200,"fileID":42,"kind":"movie","name":"Heat.1995.1080p.mkv","posterPath":"/heat.jpg","seconds":600,"title":"Heat","tmdbID":949,"watched":false}],"positions":{"100":{"at":"2027-01-15T08:01:00.000Z","finishedAt":"2027-01-15T08:01:00.000Z","pending":false,"seconds":0,"source":"putio","watchedAt":"2027-01-15T08:01:00.000Z"},"42":{"at":"2027-01-15T08:00:00.250Z","pending":true,"seconds":600,"source":"device","watchedAt":"2027-01-15T08:00:00.250Z"}}}}
```

`kid.json` (Kids profile, born June 2018):

```
{"createdAt":"2027-01-15T08:00:00.000Z","followed":[],"id":"9a8b7c6d-5e4f-4a3b-8c2d-1e0f00000002","identityAt":"2027-01-15T08:00:00.000Z","imdbLinkAt":"2027-01-15T08:00:00.000Z","isMain":false,"kids":{"birthMonth":6,"birthYear":2018},"myList":[],"name":"Nika","picture":{"icon":"paw"},"recentSearches":[],"settings":{"askForRating":true,"autoPlayCountdown":true,"autoPlayNextEpisode":true,"episodeAlertHour":9,"episodeAlerts":true,"oneTapGet":true,"skipIntros":false,"smartGet":{"maxSizeGB":10,"resolution":1080},"subtitleLanguages":[],"subtitleStyle":{"background":"translucent","color":"white","size":"medium","typeface":"standard"}},"settingsAt":"2027-01-15T08:00:00.000Z","subtitleChoices":{},"updatedAt":"2027-01-15T08:00:00.000Z","version":1,"watch":{"hiddenCards":{},"log":[],"positions":{}}}
```

`main-pin.json` (main with PIN `1234`, salt bytes 0…15, set at t0 + 40 s):

```
{"createdAt":"2027-01-15T08:00:00.000Z","followed":[],"id":"0b5f8a52-3c1e-4d7a-9f00-2a6c1b7e9d10","identityAt":"2027-01-15T08:00:00.000Z","imdbLinkAt":"2027-01-15T08:00:00.000Z","isMain":true,"kidsPin":{"at":"2027-01-15T08:00:40.000Z","hash":"hp5sg1DFvrCsw5n7qsO2DSIEM4lrJqZHc00NjxWG4fo=","salt":"AAECAwQFBgcICQoLDA0ODw=="},"myList":[],"name":"amir","picture":{"icon":"popcorn"},"recentSearches":[],"settings":{"askForRating":true,"autoPlayCountdown":true,"autoPlayNextEpisode":true,"episodeAlertHour":9,"episodeAlerts":true,"oneTapGet":true,"skipIntros":false,"smartGet":{"maxSizeGB":10,"resolution":1080},"subtitleLanguages":[],"subtitleStyle":{"background":"translucent","color":"white","size":"medium","typeface":"standard"}},"settingsAt":"2027-01-15T08:00:00.000Z","subtitleChoices":{},"updatedAt":"2027-01-15T08:00:00.000Z","version":1,"watch":{"hiddenCards":{},"log":[],"positions":{}}}
```

`main-pin-cleared.json` (main with a cleared PIN at t0 + 50 s):

```
{"createdAt":"2027-01-15T08:00:00.000Z","followed":[],"id":"0b5f8a52-3c1e-4d7a-9f00-2a6c1b7e9d10","identityAt":"2027-01-15T08:00:00.000Z","imdbLinkAt":"2027-01-15T08:00:00.000Z","isMain":true,"kidsPin":{"at":"2027-01-15T08:00:50.000Z","hash":"","salt":""},"myList":[],"name":"amir","picture":{"icon":"popcorn"},"recentSearches":[],"settings":{"askForRating":true,"autoPlayCountdown":true,"autoPlayNextEpisode":true,"episodeAlertHour":9,"episodeAlerts":true,"oneTapGet":true,"skipIntros":false,"smartGet":{"maxSizeGB":10,"resolution":1080},"subtitleLanguages":[],"subtitleStyle":{"background":"translucent","color":"white","size":"medium","typeface":"standard"}},"settingsAt":"2027-01-15T08:00:00.000Z","subtitleChoices":{},"updatedAt":"2027-01-15T08:00:00.000Z","version":1,"watch":{"hiddenCards":{},"log":[],"positions":{}}}
```

`sara-unknown.json` (`sara.json` plus `"futureThing":{"a":1}` and `settings.futureSetting: true`, re-written by native through `JSONSerialization`, so its key order differs: compare parsed, not text):

```
{"createdAt":"2027-01-15T08:00:00.000Z","followed":[],"futureThing":{"a":1},"id":"5e2b9c4d-7a10-4f3e-8b21-c0ffee000001","identityAt":"2027-01-15T08:00:05.000Z","imdbLink":"https://www.imdb.com/user/ur1234567/watchlist","imdbLinkAt":"2027-01-15T08:00:20.000Z","isMain":false,"myList":[{"at":"2027-01-15T08:00:10.000Z","removed":false,"title":{"kind":"movie","posterPath":"/heat.jpg","title":"Heat","tmdbID":949,"year":1995}}],"name":"Sara","picture":{"icon":"star","photoAt":"2027-01-15T08:00:05.000Z"},"recentSearches":["heat","dune"],"seen":{"e:1396:1:2":{"unwatchedAt":"2027-01-15T08:02:10.000Z"},"m:949":{"watchedAt":"2027-01-15T08:02:00.000Z"}},"settings":{"askForRating":true,"autoPlayCountdown":true,"autoPlayNextEpisode":true,"episodeAlertHour":9,"episodeAlerts":true,"futureSetting":true,"oneTapGet":true,"skipIntros":false,"smartGet":{"maxSizeGB":10},"subtitleLanguage":"fr","subtitleLanguages":["fr","en"],"subtitleStyle":{"background":"translucent","color":"white","size":"medium","typeface":"standard"}},"settingsAt":"2027-01-15T08:00:30.000Z","subtitleChoices":{"42":{"isOff":false,"language":"en","offset":-1.5,"putioKey":"k1","release":"English","subtitleFileID":0}},"updatedAt":"2027-01-15T08:02:10.000Z","version":1,"watch":{"hiddenCards":{"7":3},"log":[{"at":"2027-01-15T08:00:00.250Z","device":"iPhone","duration":10200,"fileID":42,"kind":"movie","name":"Heat.1995.1080p.mkv","posterPath":"/heat.jpg","seconds":600,"title":"Heat","tmdbID":949,"watched":false}],"positions":{"42":{"at":"2027-01-15T08:00:00.250Z","pending":true,"seconds":600,"source":"device","watchedAt":"2027-01-15T08:00:00.250Z"},"100":{"at":"2027-01-15T08:01:00.000Z","finishedAt":"2027-01-15T08:01:00.000Z","pending":false,"seconds":0,"source":"putio","watchedAt":"2027-01-15T08:01:00.000Z"}}}}
```

PBKDF2 check values (salt bytes 0…15, 100,000 rounds, 32 bytes): `1234` → `hp5sg1DFvrCsw5n7qsO2DSIEM4lrJqZHc00NjxWG4fo=`; `0000` → `aS55LrsMVg+Dlele5It7ctBUzXJV2B2/FMilt+7ObRM=`.

## File map

| File | Status | Job |
|---|---|---|
| `src/lib/profiles/profileJSON.ts` | new (T1) | Canonical JSON text, file dates, base64 |
| `src/lib/profiles/profileFile.ts` | new (T1) | `Profile` model, decode, encode, merge, defaults, Kids helpers |
| `src/lib/profiles/titleMarks.ts`, `logs.ts` | new (T1) | Title keys and marks; My List log, watch log and ratings merges |
| `src/lib/profiles/fixtures/*.json` | new (T1) | The native fixtures above (test-only) |
| `src/lib/kids/kidsPin.ts`, `kidsFilter.ts`, `ageRating.ts` | new (T2) | PIN hash and tries, the age table, age ratings from TMDB |
| `src/api/putio.ts` | modify (T3) | `upload`, `fileBytes` |
| `src/lib/profiles/profileStore.ts` | new (T3) | The put.io folder |
| `src/lib/libraryScope.ts` | modify (T3) | Never reads the profiles folder |
| `src/lib/profiles/profiles.ts`, `keyValue.ts` | new (T4) | Local copies, refresh/merge/save/delete/photo, the pick |
| `src/lib/positions.ts`, `watched.ts`, `library.ts`, `positionSync.ts`, `storage.ts` | modify (T5) | Title marks, other devices, log, files gone, follows put.io |
| `src/state/hooks.tsx` | modify (T5, T6) | Gone checks after a library update; My List over the log store |
| `src/lib/myList.ts`, `recentSearches.ts`, `personChanges.ts` | new (T6) | Person stores with change times |
| `src/lib/settings.ts`, `components/player/subtitles.ts` | modify (T6) | Personal keys, `subtitleLanguages`, choices export/replace |
| `src/lib/profiles/personState.ts` | new (T6) | Capture, apply, the browser IO |
| `src/lib/profiles/controller.ts` | new (T7) | Start, first main, held history, pick, switch, save, refresh, sign-out |
| `src/state/profiles.tsx`, `src/state/session.tsx`, `src/App.tsx` | new / modify (T7) | Provider, triggers, picker in place of the app |
| `src/components/profiles/*` | new (T8, T9) | Avatar, icons, Who's watching?, editor, photo, PIN pad |
| `src/pages/Profiles.tsx` | new (T8) | `/profiles` |
| `src/lib/profiles/photo.ts` | new (T8) | Square crop and JPEG |
| `src/components/TopBar.tsx`, `src/pages/Settings.tsx`, `components/settings/Pages.tsx` | modify (T8, T9) | Avatar, Profiles and IMDb pages, Change PIN |
| `src/lib/kids/pinEntry.ts`, `forgotPin.ts` | new (T9) | PIN pad states, account check |
| `src/lib/kids/certifications.ts`, `src/state/kids.tsx` | new (T10) | Rating store, `useKids` |
| `src/api/tmdb.ts` and the pages listed in T10 | modify (T10) | Ratings, badge, filtering, hiding |
| `README.md`, `docs/FEATURES.md`, `docs/DEVELOPMENT.md`, `docs/ARCHITECTURE.md` | modify (T11) | Docs |

---

### Task 1: The profile file, byte for byte

**Files:**
- Create: `src/lib/profiles/profileJSON.ts`, `profileFile.ts`, `titleMarks.ts`, `logs.ts`, a test file for each, `src/lib/profiles/fixtures/` (the six fixtures above)
- Port: `chill-ipad/AMDBCore/Sources/AMDBKit/Profiles/Profile.swift`, `ProfileFile.swift`, `TitleMarks.swift`; `TitleRatings.swift`; `WatchLog.swift` (`merged`); `Discovery.swift` (`MyListLog`); `Kids/KidsPin.swift` (`newest`, `cleared`); `Kids/KidsFilter.swift` (`KidsInfo.age`). Native tests to port: `ProfileFileTests.swift`, `TitleMarksTests.swift` (merge and `wins` cases), `ProfileWatchStateTests.swift` (file parts).

**Interfaces:**
- Consumes: `SubtitleStyle` from `src/lib/settings.ts`.
- Produces:

```ts
// profileJSON.ts
/** Keys sorted by UTF-16 code unit at every level, no whitespace, "/" unescaped, undefined values and keys left out. */
export function canonicalJSON(value: unknown): string;
/** "2027-01-15T08:00:00.123Z" (ms since 1970, rounded). */
export function fileDate(ms: number): string;
/** Any fraction digits or none, "Z" or ±hh:mm; rounded to the ms; undefined when not that shape. */
export function parseFileDate(text: string): number | undefined;
export function toBase64(bytes: Uint8Array): string;
/** undefined unless standard base64 with padding ("" → empty). */
export function fromBase64(text: string): Uint8Array | undefined;

// profileFile.ts
export const PROFILE_VERSION = 1;
export const PROFILE_MAX_BYTES = 5_000_000;
export const PROFILE_ICONS = ["popcorn", "film", "clapper", "masks", "tv", "game", "crown", "star", "flame", "moon", "paw", "headphones"] as const;
export type ProfileIconName = (typeof PROFILE_ICONS)[number];
/** Unknown names (a newer build's icon) are popcorn. */
export function iconNamed(name: string): ProfileIconName;
export interface ProfilePicture { icon: string; photoAt?: number }
export interface PersonalSettings {
  audioLanguage?: string; subtitleLanguages: string[]; subtitleStyle: SubtitleStyle;
  autoPlayNextEpisode: boolean; autoPlayCountdown: boolean; defaultResolution?: number; oneTapGet: boolean;
  smartGet: { resolution?: number; maxSizeGB?: number }; episodeAlerts: boolean; episodeAlertHour: number;
  askForRating: boolean; skipIntros: boolean;
  /** Settings this build doesn't know, written back unchanged. */
  extra?: Record<string, unknown>;
}
export const defaultPersonalSettings: PersonalSettings;
export interface WatchProgressRecord { seconds: number; at: number; source: "device" | "putio" | "otherDevice"; watchedAt?: number; pending: boolean; finishedAt?: number }
export interface WatchLogEntry { fileID: number; name?: string; tmdbID?: number; kind?: "movie" | "tv" | "person"; season?: number; episode?: number; title?: string; posterPath?: string; seconds: number; duration?: number; at: number; device?: string; watched?: boolean }
export interface TitleMark { watched: boolean; at: number }
export interface TitleRating { value: number | null; at: number }
export interface SavedTitle { tmdbID: number; kind: "movie" | "tv" | "person"; title: string; posterPath?: string; backdropPath?: string; year?: number }
export interface MyListChange { title: SavedTitle; at: number; removed: boolean }
export interface SubtitleChoiceRecord { subtitleFileID: number; putioKey?: string; language: string; release: string; offset: number; isOff: boolean }
export interface KidsInfo { birthYear: number; birthMonth: number }
/** salt and hash as the file has them (base64). */
export interface KidsPinRecord { salt: string; hash: string; at: number }
/** Maps keyed by put.io file id in decimal, as in the file. */
export interface ProfileWatchState { positions: Record<string, WatchProgressRecord>; hiddenCards: Record<string, number>; log: WatchLogEntry[] }
export interface Profile {
  version: number; id: string; name: string; picture: ProfilePicture; isMain: boolean;
  createdAt: number; identityAt: number; updatedAt: number;
  settings: PersonalSettings; settingsAt: number;
  watch: ProfileWatchState; seen: Record<string, TitleMark>; ratings: Record<string, TitleRating>;
  kids?: KidsInfo; kidsPin?: KidsPinRecord;
  myList: MyListChange[]; followed: MyListChange[];
  imdbLink?: string; imdbLinkAt: number; recentSearches: string[];
  subtitleChoices: Record<string, SubtitleChoiceRecord>;
  /** Kept as read and written back: unknown top-level fields; seen/ratings entries this build can't read; an
   * unreadable kids (non-main) or kidsPin (main). */
  extra?: Record<string, unknown>; unreadSeen?: Record<string, unknown>; unreadRatings?: Record<string, unknown>;
  unreadKids?: unknown; unreadKidsPin?: unknown;
}
export class ProfileFileError extends Error {}
export function decodeProfile(text: string): Profile;
export function encodeProfile(profile: Profile): string;
export function newProfile(input: { id?: string; name: string; icon: ProfileIconName; isMain: boolean; settings: PersonalSettings; now: number }): Profile;
/** Native Profile.merged: per part newest wins; ties keep a's. */
export function mergeProfiles(a: Profile, b: Profile, now: number): Profile;
/** Equal ignoring updatedAt (compares the encoded text). */
export function sameContent(a: Profile, b: Profile): boolean;
/** As put.io will have it: decode(encode(p)). */
export function asSaved(profile: Profile): Profile;
export function isKidsProfile(p: Profile): boolean;           // !isMain && (kids || unreadKids !== undefined)
export function kidsAgeOf(info: KidsInfo, now: number): number; // whole years from the 1st of the birth month, local time, ≥ 0
export function kidsAge(p: Profile, now: number): number | undefined; // undefined: not Kids; 0: unreadable kids
export function hasKidsPin(p: Profile): boolean;              // kidsPin not cleared, or unreadKidsPin present
export function clearedPin(at: number): KidsPinRecord;        // { salt: "", hash: "", at }
export function isClearedPin(pin: KidsPinRecord): boolean;
export function newestPin(a?: KidsPinRecord, b?: KidsPinRecord): KidsPinRecord | undefined; // b only when strictly newer

// titleMarks.ts
export const KEEP_UNWATCHED_MS = 90 * 86_400_000;
export function titleKey(t: { tmdbID: number; kind: string; season?: number; episode?: number }): string | undefined; // m:<id>; e:<id>:<s>:<e>; undefined for tv without both, or person
export const showKey: (tmdbID: number) => string;     // t:<id>
export function parseTitleKey(key: string): { tmdbID: number; kind: "movie" | "tv"; season?: number; episode?: number } | undefined;
/** Newer wins; the same ms: only unwatched over watched. */
export function markWins(next: TitleMark, current: TitleMark | undefined): boolean;
export function mergeMarks(a: Record<string, TitleMark>, b: Record<string, TitleMark>, now: number): Record<string, TitleMark>;
export function pruneMarks(marks: Record<string, TitleMark>, now: number): Record<string, TitleMark>;

// logs.ts
export const KEEP_REMOVALS_MS = 90 * 86_400_000;
export const WATCH_LOG_LIMIT = 40;
export const savedTitleID: (t: Pick<SavedTitle, "kind" | "tmdbID">) => string;   // "movie-949"
/** Newest change per title, newest first (then id descending), removals older than 90 days dropped. */
export function mergeChanges(a: MyListChange[], b: MyListChange[], now: number): MyListChange[];
export function savedTitles(log: MyListChange[]): SavedTitle[];
/** Titles the log never heard of, as saves long ago in their order: at = (count − index) × 1000 ms. */
export function untrackedChanges(items: SavedTitle[], log: MyListChange[]): MyListChange[];
/** One entry per file (its newest), newest first (then fileID descending), at most `limit`. */
export function mergeWatchLog(a: WatchLogEntry[], b: WatchLogEntry[], limit?: number): WatchLogEntry[];
export function mergeRatings(a: Record<string, TitleRating>, b: Record<string, TitleRating>): Record<string, TitleRating>;
```

Decoding rules (native): the text must be a JSON object; required: `id`, `name`, `picture.icon`, `createdAt`, `identityAt`, `updatedAt`, `settings` (an object), `settingsAt`, `imdbLinkAt`; `version` defaults to 1, `isMain` to false, `watch`/lists/`recentSearches`/`subtitleChoices` to empty. A malformed position (`seconds` int, `at` date, `source` one of the three, `pending` bool), log entry (`fileID`, `seconds`, `at` required; `kind` one of movie/tv/person when present), list change or a required date throws `ProfileFileError`. File-id map keys that aren't integers are skipped. Settings fall back per field to `defaultPersonalSettings`; `episodeAlertHour` clamped 0–23; each unknown `subtitleStyle` value falls back alone; `subtitleLanguages` read with native's `SubtitleLanguages.read` (no list → `[subtitleLanguage]`; a list whose first isn't `subtitleLanguage` → that language moved to the front, or `[]` when `subtitleLanguage` is absent; trimmed, empties and repeats dropped). Encoding writes `subtitleLanguage` = first language (left out when none). A `seen` entry is `{watchedAt}` (watched) or else `{unwatchedAt}`; others go to `unreadSeen`. A rating needs `v` (null or 1–10) and `at` (a date, or ms as a number); others go to `unreadRatings`. `kids` is read only for non-main (needs integer `birthYear`; `birthMonth` missing or not an integer → 1, clamped 1–12), `kidsPin` only for main (`salt` and `hash` valid base64, `at` a date); an unreadable one is kept raw. Encoding leaves out `seen`/`ratings` when empty (after adding the unread entries whose keys this build has no entry for), `kids` on main and `kidsPin` on others, and adds back `extra` keys the profile doesn't already write and `settings.extra` keys the settings don't already write.

Merge rules (native `Profile.merged`, read it): newer = b when `b.updatedAt > a.updatedAt`; version max; createdAt min; updatedAt newer's; isMain a||b (Kids cleared on main); identity (name, picture, kids, unreadKids, identityAt) from b only when `b.identityAt > a.identityAt`; PIN on main = `newestPin` (a readable one beats unreadable); settings by `settingsAt` (b only when greater); IMDb link by `imdbLinkAt`; positions per file the greater `at`, `watchedAt` the later of both, then every position `pending: false, source: "otherDevice"`; hiddenCards a's then b's new keys; log `mergeWatchLog`; seen `mergeMarks`; ratings `mergeRatings`; myList and followed `mergeChanges`; recentSearches newer's; subtitleChoices newer's over older's; extra newer's ?? older's; unread seen/ratings union (newer's value for a key both have).

- [ ] **Step 1: Save the fixtures** under `src/lib/profiles/fixtures/` exactly as shown above.

- [ ] **Step 2: Write the failing tests.** Port every case of `ProfileFileTests.swift` and the merge/`wins`/prune cases of `TitleMarksTests.swift`, plus at least:

```ts
// profileFile.test.ts
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decodeProfile, encodeProfile, mergeProfiles, newProfile, defaultPersonalSettings, kidsAge, hasKidsPin, isKidsProfile, sameContent } from "./profileFile";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8").trim();
const t0 = 1_800_000_000_000;

describe("native files", () => {
  for (const name of ["main-defaults.json", "sara.json", "kid.json", "main-pin.json", "main-pin-cleared.json"]) {
    it(`${name} reads and writes back byte for byte`, () => {
      expect(encodeProfile(decodeProfile(fixture(name)))).toBe(fixture(name));
    });
  }
  it("a new main profile with the defaults is native's file", () => {
    const p = newProfile({ id: "0b5f8a52-3c1e-4d7a-9f00-2a6c1b7e9d10", name: "amir", icon: "popcorn", isMain: true, settings: defaultPersonalSettings, now: t0 });
    expect(encodeProfile(p)).toBe(fixture("main-defaults.json"));
  });
  it("keeps unknown fields and settings", () => {
    const text = encodeProfile(decodeProfile(fixture("sara-unknown.json")));
    expect(JSON.parse(text)).toEqual(JSON.parse(fixture("sara-unknown.json")));
    expect(text.indexOf('"100"')).toBeLessThan(text.indexOf('"42"'));
  });
  it("reads sara's parts", () => {
    const p = decodeProfile(fixture("sara.json"));
    expect(p.watch.positions["42"]).toEqual({ seconds: 600, at: t0 + 250, source: "device", watchedAt: t0 + 250, pending: true });
    expect(p.seen["e:1396:1:2"]).toEqual({ watched: false, at: t0 + 130_000 });
    expect(p.settings.subtitleLanguages).toEqual(["fr", "en"]);
    expect(p.settings.smartGet).toEqual({ maxSizeGB: 10 });
    expect(p.picture.photoAt).toBe(t0 + 5000);
  });
  it("kids and the PIN", () => {
    const kid = decodeProfile(fixture("kid.json"));
    expect(isKidsProfile(kid)).toBe(true);
    expect(kidsAge(kid, new Date(2026, 5, 1).getTime())).toBe(8);
    expect(kidsAge(kid, new Date(2026, 4, 31).getTime())).toBe(7);
    expect(hasKidsPin(decodeProfile(fixture("main-pin.json")))).toBe(true);
    expect(hasKidsPin(decodeProfile(fixture("main-pin-cleared.json")))).toBe(false);
  });
  it("an unreadable kids entry is kept and counts as age 0", () => {
    const raw = JSON.parse(fixture("kid.json")); raw.kids = { birthYear: "soon" };
    const p = decodeProfile(JSON.stringify(raw));
    expect(kidsAge(p, t0)).toBe(0);
    expect(JSON.parse(encodeProfile(p)).kids).toEqual({ birthYear: "soon" });
  });
  it("an unknown seen mark is kept unless this build has its own", () => {
    const raw = JSON.parse(fixture("sara.json")); raw.seen["m:1"] = { rewatchedAt: 5 };
    const p = decodeProfile(JSON.stringify(raw));
    expect(p.seen["m:1"]).toBeUndefined();
    expect(JSON.parse(encodeProfile(p)).seen["m:1"]).toEqual({ rewatchedAt: 5 });
  });
  it("refuses what isn't a profile", () => {
    expect(() => decodeProfile("[]")).toThrow();
    expect(() => decodeProfile('{"id":"x"}')).toThrow();
  });
});

describe("mergeProfiles", () => {
  it("takes the newest of each part", () => {
    const base = decodeProfile(fixture("sara.json"));
    const a = { ...base, name: "Sara A", identityAt: base.identityAt + 10_000 };
    const b = { ...base, settings: { ...base.settings, audioLanguage: "fr" }, settingsAt: base.settingsAt + 20_000 };
    const m = mergeProfiles(a, b, t0 + 600_000);
    expect(m.name).toBe("Sara A");
    expect(m.settings.audioLanguage).toBe("fr");
    expect(Object.values(m.watch.positions).every((p) => p.source === "otherDevice" && !p.pending)).toBe(true);
  });
  it("same-ms title marks: unwatched wins in either order", () => {
    const base = decodeProfile(fixture("main-defaults.json"));
    const a = { ...base, seen: { "m:1": { watched: true, at: t0 } } };
    const b = { ...base, seen: { "m:1": { watched: false, at: t0 } } };
    expect(mergeProfiles(a, b, t0).seen["m:1"].watched).toBe(false);
    expect(mergeProfiles(b, a, t0).seen["m:1"].watched).toBe(false);
  });
  it("a cleared PIN newer than a set one wins", () => {
    const set = decodeProfile(fixture("main-pin.json"));
    const cleared = decodeProfile(fixture("main-pin-cleared.json"));
    expect(hasKidsPin(mergeProfiles(set, cleared, t0))).toBe(false);
  });
  it("sameContent ignores only updatedAt", () => {
    const p = decodeProfile(fixture("sara.json"));
    expect(sameContent(p, { ...p, updatedAt: 1 })).toBe(true);
    expect(sameContent(p, { ...p, recentSearches: [] })).toBe(false);
  });
});
```

```ts
// profileJSON.test.ts: canonicalJSON({b: 1, a: {"100": 1, "42": 2}, u: undefined, s: "a/b"}) === '{"a":{"100":1,"42":2},"b":1,"s":"a/b"}';
// fileDate(1_800_000_000_000) === "2027-01-15T08:00:00.000Z"; fileDate(-250) === "1969-12-31T23:59:59.750Z";
// parseFileDate: "2027-01-15T08:00:00Z" → t0; ".5Z" → t0+500; ".123456Z" → t0+123; "2027-01-15T10:00:00.250+02:00" → t0+250;
//   "2027-01-15T08:00:00.Z" and "yesterday" → undefined; 1000 random ms values round-trip through fileDate/parseFileDate.
// toBase64(bytes 0..15) === "AAECAwQFBgcICQoLDA0ODw=="; fromBase64("") → empty; fromBase64("not base64!") → undefined.
```

```ts
// titleMarks.test.ts / logs.test.ts (beyond the native ports):
// titleKey({tmdbID: 7, kind: "tv", season: 1}) → undefined; parseTitleKey("t:5") → {tmdbID: 5, kind: "tv"};
// pruneMarks drops an unwatched mark 90 days old, keeps a watched one 10 years old;
// mergeChanges: removal at t+2 beats save at t+1 in both orders; a removal 91 days old is dropped;
// untrackedChanges([A, B], []) → A at 2000, B at 1000; mergeWatchLog keeps 40, newest first, one per file;
// mergeRatings: same ms, a clear beats a rating, of two ratings the higher.
```

- [ ] **Step 3: Run them to see them fail.** `npx vitest run src/lib/profiles` → FAIL (modules missing).
- [ ] **Step 4: Implement** the four modules.
- [ ] **Step 5: Run.** `npx vitest run src/lib/profiles` → PASS. Then the four checks from Global Constraints; `git checkout tsconfig.tsbuildinfo`.
- [ ] **Step 6: Commit.** `git add src/lib/profiles && git commit -m "Profiles: the native profile file, read and written byte for byte, and its merge rules"`

---

### Task 2: Kids rules: PIN, tries, age table, age ratings

**Files:**
- Create: `src/lib/kids/kidsPin.ts`, `kidsFilter.ts`, `ageRating.ts`, a test for each
- Modify: `src/lib/storage.ts` (key `kidsPinAttempts: "pc.kids.pinAttempts.v1"`)
- Port: `Kids/KidsPin.swift` (`make`, `matches`, `PinAttempts`), `Kids/KidsFilter.swift` (tables, `minimumAge`, `allows`, `birthYears`), `AMDBCore/Catalog/AgeRating.swift`; tests `KidsPinTests.swift`, `KidsFilterTests.swift`, `AgeRatingTests.swift`.

**Interfaces:**
- Consumes: `KidsPinRecord`, `isClearedPin` (Task 1); `toBase64`, `fromBase64` (Task 1); `readJSON`, `writeJSON`, `keys` (storage).
- Produces:

```ts
// kidsPin.ts
export const PIN_DIGITS = 4, PIN_ROUNDS = 100_000, PIN_SALT_BYTES = 16, PIN_HASH_BYTES = 32;
export const isValidPin: (pin: string) => boolean;                 // exactly 4 ASCII digits
/** A new PIN record (fresh random salt unless given); undefined for anything but 4 digits. WebCrypto PBKDF2. */
export function makePin(pin: string, now: number, salt?: Uint8Array): Promise<KidsPinRecord | undefined>;
/** False for a missing, cleared or odd-sized record (salt ≠ 16 or hash ≠ 32 bytes) and for invalid digits;
 * compares every byte. */
export function pinMatches(record: KidsPinRecord | undefined, pin: string): Promise<boolean>;
export interface PinAttempts { wrongInARow: number; lockedUntil?: number }
export const MAX_WRONG = 5, LOCKOUT_MS = 60_000;
/** ms left of the lock; undefined when none, or when it ends further ahead than LOCKOUT_MS (clock moved back). */
export function lockedFor(a: PinAttempts, now: number): number | undefined;
/** Correct → a fresh record; a try during a lock doesn't count; the 5th wrong locks for 60 s and resets the count. */
export function recordAttempt(a: PinAttempts, correct: boolean, now: number): PinAttempts;
export function loadAttempts(): PinAttempts;
export function saveAttempts(a: PinAttempts): void;

// ageRating.ts
export interface AgeRating { certification: string; country: string }   // trimmed; country upper-case
export function ageRating(certification: string, country: string): AgeRating;
/** "en-GB" → "GB"; "fr" or undefined → undefined. */
export function regionOf(language: string | undefined): string | undefined;
/** The region (when any), then "US", without repeats. */
export function ratingCountries(region: string | undefined): string[];
export interface ReleaseDatesRaw { results?: { iso_3166_1?: string; release_dates?: { certification?: string; type?: number }[] }[] }
export interface ContentRatingsRaw { results?: { iso_3166_1?: string; rating?: string }[] }
/** Per country in order: type 3, then 2, then any, non-empty certifications only. */
export function movieAgeRating(raw: ReleaseDatesRaw | undefined, region: string | undefined): AgeRating | undefined;
export function showAgeRating(raw: ContentRatingsRaw | undefined, region: string | undefined): AgeRating | undefined;

// kidsFilter.ts
export function minimumAge(rating: AgeRating): number | undefined;
export function kidsAllows(rating: AgeRating | undefined, age: number): boolean;
/** This year back to 17 years ago, newest first. */
export function birthYears(now: number): number[];
```

Tables exactly as `KidsFilter.swift` (US, GB, AU, FR, NL, CA, IE, NZ, ES, IT, BR, JP, SE, DK, NO, IN, KR); unrated codes `""`, `NR`, `UNRATED`, `NOT RATED` are never allowed; any other code uses its first run of digits (`FSK 12` → 12, `16+` → 16); none → unknown → not allowed.

- [ ] **Step 1: Failing tests.** Port the native tests, plus:

```ts
// kidsPin.test.ts
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decodeProfile } from "../profiles/profileFile";
import { lockedFor, makePin, pinMatches, recordAttempt, LOCKOUT_MS } from "./kidsPin";

const mainPin = decodeProfile(readFileSync(new URL("../profiles/fixtures/main-pin.json", import.meta.url), "utf8"));
const cleared = decodeProfile(readFileSync(new URL("../profiles/fixtures/main-pin-cleared.json", import.meta.url), "utf8"));

describe("PIN", () => {
  it("checks native's PIN", async () => {
    expect(await pinMatches(mainPin.kidsPin, "1234")).toBe(true);
    expect(await pinMatches(mainPin.kidsPin, "0000")).toBe(false);
  });
  it("makes the same hash as native for the same salt", async () => {
    const pin = await makePin("1234", 0, Uint8Array.from({ length: 16 }, (_, i) => i));
    expect(pin?.hash).toBe("hp5sg1DFvrCsw5n7qsO2DSIEM4lrJqZHc00NjxWG4fo=");
    expect(await makePin("12a4", 0)).toBeUndefined();
  });
  it("a cleared PIN matches nothing", async () => {
    expect(await pinMatches(cleared.kidsPin, "1234")).toBe(false);
    expect(await pinMatches(cleared.kidsPin, "")).toBe(false);
  });
  it("five wrong lock for a minute; a clock moved back is no lock", () => {
    let a = { wrongInARow: 0 };
    for (let i = 0; i < 5; i++) a = recordAttempt(a, false, 1000);
    expect(lockedFor(a, 1000)).toBe(LOCKOUT_MS);
    expect(recordAttempt(a, false, 2000)).toEqual(a);
    expect(lockedFor(a, 1000 + LOCKOUT_MS)).toBeUndefined();
    expect(lockedFor(a, 1000 - 10_000)).toBeUndefined();
  });
});
```

```ts
// kidsFilter.test.ts: PG (US) → 8, allowed at 8 not 7; TV-PG → 8; "FSK 12" (DE) → 12; "16+" → 16; "NR", "", "Unrated" → never;
//   "Banana" (US) → never; MA15+ (AU) → 15; U/A (IN) → 12; birthYears(new Date(2026, 11, 9).getTime()) → [2026 … 2009] (18 years).
// ageRating.test.ts: regionOf("en-GB") → "GB"; movieAgeRating picks GB type 3 over GB type 4, then US when GB is empty;
//   showAgeRating ignores an empty US rating and gives undefined; country codes upper-cased.
```

- [ ] **Step 2: Run** `npx vitest run src/lib/kids` → FAIL. **Step 3: Implement** (PBKDF2 via `crypto.subtle.importKey("raw", …, "PBKDF2")` + `deriveBits({name: "PBKDF2", hash: "SHA-256", salt, iterations: 100_000}, key, 256)`). **Step 4: Run** → PASS; the four checks; restore `tsconfig.tsbuildinfo`.
- [ ] **Step 5: Commit.** `git commit -m "Kids: the PIN as native hashes it, wrong tries, the age table and age ratings"`

---

### Task 3: put.io uploads and the profiles folder

**Files:**
- Modify: `src/api/putio.ts`, `src/api/putio.test.ts`, `src/lib/libraryScope.ts` (+ its test, or `library.test.ts`)
- Create: `src/lib/profiles/profileStore.ts`, `profileStore.test.ts`
- Port: `Profiles/ProfileStore.swift`; `PutioClient.swift` `uploadFile` and `fileData`; tests `ProfileStoreTests.swift`.

**Interfaces:**
- Consumes: Task 1 `decodeProfile`, `encodeProfile`, `Profile`, `PROFILE_MAX_BYTES`.
- Produces:

```ts
// putio.ts, on PutioClient
/** POST https://upload.put.io/v2/files/upload, multipart: parent_id, filename, file (name). put.io's `file` from the
 * answer; an answer without one is an error. */
async upload(body: Blob, name: string, parentID: number): Promise<PutioFile>;
/** The file's bytes through files/<id>/url; undefined when bigger than maxBytes or put.io answers 404 (vanished). */
async fileBytes(id: number, maxBytes: number): Promise<Uint8Array | undefined>;

// profileStore.ts
export const PROFILES_FOLDER = "Putio & Chill Profiles";
export const MAX_PHOTO_BYTES = 2_000_000;
export type ProfilePutio = Pick<PutioClient, "list" | "createFolder" | "deleteFiles" | "deleteFromTrash" | "upload" | "fileBytes">;
export class ProfileGone extends Error {}
export interface ProfileListing { profiles: Profile[]; unreadable: Set<string> }
/** The lowercase UUID a file name starts with. */
export function profileIDOf(fileName: string): string | undefined;
export const isProfilesFolder: (name: string) => boolean;
export class ProfileStore {
  constructor(putio: ProfilePutio);
  /** Per id the newest readable .json (updated_at, else created_at, then higher id); older ones deleted (then taken
   * out of the trash, best effort). Files of an id that none could be read (or that hold another id) → unreadable.
   * No folder → empty. put.io unreachable throws. */
  listing(): Promise<ProfileListing>;
  /** mustExist and no .json of the id → throws ProfileGone. Creates the folder when missing; uploads <id>.json; then
   * deletes that id's .json with a lower put.io id than the upload (and from the trash). */
  save(profile: Profile, options?: { mustExist?: boolean }): Promise<void>;
  delete(id: string): Promise<void>;                 // every .json and .jpg of the id
  savePhoto(id: string, jpeg: Blob): Promise<void>;  // upload <id>.jpg, delete older .jpg of the id
  photo(id: string): Promise<Blob | undefined>;      // newest readable .jpg ≤ 2 MB
  deletePhoto(id: string): Promise<void>;
}
```

`libraryScope`: a top-level folder whose name is `Putio & Chill Profiles` (ignoring case) is never read, even when picked.

- [ ] **Step 1: Failing tests** with an in-memory fake put.io (`class FakePutio implements ProfilePutio`: a `Map<number, PutioFile & {data?: Uint8Array}>`, increasing ids, `updated_at` from a counter, records calls):
  - `listing()` with no folder → `{profiles: [], unreadable: ∅}` and no folder created.
  - Two folders named `putio & chill profiles` → the lower id is used.
  - Two copies of one id, the newer readable → newer returned, older deleted then `deleteFromTrash`ed.
  - Newer copy unreadable (bad JSON), older readable → older returned, nothing deleted.
  - Only unreadable copies → id in `unreadable`; a file `notes.json` (no UUID) ignored; a `<idA>.json` holding id B → unreadable A.
  - `save()` on a fresh account creates the folder, uploads `<id>.json` (decodes to the profile), leaves one file.
  - `save()` twice → one file left; a copy uploaded meanwhile by "another device" with a higher id is kept.
  - `save(p, {mustExist: true})` with no file of p → `ProfileGone`; nothing uploaded.
  - `delete()` removes .json and .jpg; `savePhoto` + `photo` round-trip; `photo()` of a 3 MB file → undefined.
  - `putio.test.ts`: `upload` posts multipart to the upload host with `Authorization: token <t>` and returns `file`; an answer `{transfer: …}` throws; `fileBytes` returns undefined on 404 and when the body exceeds `maxBytes` (stub `fetch`).
  - `libraryScope`: a picked folder named like the profiles folder isn't included.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS; the four checks; restore `tsconfig.tsbuildinfo`.
- [ ] **Step 5: Commit.** `git commit -m "Profiles: put.io uploads and the Putio & Chill Profiles folder"`

---

### Task 4: Profiles kept here and in put.io

**Files:**
- Create: `src/lib/profiles/keyValue.ts`, `profiles.ts`, `profiles.test.ts`
- Port: `Profiles/Profiles.swift` (`refreshOnce`, `save`, `upload`, `delete`, `setPhoto`, `sendPhoto`, `fetchPhotos`, `nameProblem`, `demotedMains`, `sorted`, `setActive`, `rememberedID`); tests in `ProfilesTests.swift` about these.

**Interfaces:**
- Consumes: Task 1 (`Profile`, `mergeProfiles`, `sameContent`, `asSaved`, `encodeProfile`, `decodeProfile`, `newestPin`), Task 3 (`ProfileStore`, `ProfileGone`).
- Produces:

```ts
// keyValue.ts
export interface KeyValue { read(key: string): string | null; write(key: string, value: string | null): void }
export const browserKeyValue: KeyValue;           // readString/writeString from storage.ts
export function memoryKeyValue(): KeyValue & { data: Map<string, string> };

// profiles.ts
export const MAX_NAME_LENGTH = 20;
export const SAVE_PROBLEM = "Couldn't reach put.io to save profiles.";
export const READ_PROBLEM = "Couldn't read profiles from put.io.";
export const DELETED_FOR_MS = 30 * 86_400_000;
export interface ProfilesSnapshot {
  all: readonly Profile[];          // main first, then createdAt, then name
  activeID?: string;
  problem?: string;
  unreadable: ReadonlySet<string>;
  photos: ReadonlyMap<string, Blob>;
  version: number;                  // bumped on every change
}
export class Profiles {
  constructor(options?: { kv?: KeyValue });
  /** Another account (or none): this one's copies and pick are loaded from `pc.profiles.<account>.v1`, work for the
   * old one is dropped. */
  configure(account: string | undefined, store: ProfileStore | undefined): void;
  snapshot(): ProfilesSnapshot;
  subscribe(listener: () => void): () => void;
  /** One at a time (a call during one gets its answer). False when put.io couldn't be read. */
  refresh(now?: number): Promise<boolean>;
  keep(profile: Profile): void;
  /** Merged with the local copy, kept, uploaded; false when it didn't reach put.io (sent later). */
  save(profile: Profile, now?: number): Promise<boolean>;
  add(profile: Profile): Promise<void>;
  /** Not main. False when put.io couldn't be reached (the profile stays). */
  delete(id: string, now?: number): Promise<boolean>;
  setPhoto(id: string, jpeg: Blob | undefined, now?: number): Promise<void>;
  setActive(id: string | undefined, remember?: boolean): void;   // remembered in pc.profile.active.<account>
  rememberedID(): string | undefined;
  nameProblem(name: string, excludingID?: string): string | undefined;
  /** Sign-out: drops this account's copies, bookkeeping and pick from the browser. */
  forgetAccount(): void;
  /** A profile gone for good (deleted here or elsewhere). */
  onForget?: (id: string) => void;
}
export function demotedMains(all: readonly Profile[]): Set<string>;
export function sortProfiles(all: readonly Profile[]): Profile[];
```

Stored per account in `pc.profiles.<account>.v1`: `{ profiles: string[] /* encoded files */, savedAt: Record<id, ms>, deleted: Record<id, ms>, missingOnce: string[], photoUnsent: string[] }`. Photos stay in memory (`photos` map), fetched after each refresh when `picture.photoAt` changed.

- [ ] **Step 1: Failing tests** (fake `ProfileStore`-shaped object or the Task 3 `FakePutio` behind a real `ProfileStore`; `memoryKeyValue()`):
  - First refresh takes put.io's profiles; `snapshot().all` is main first.
  - A profile made here and never saved is uploaded by `refresh`.
  - A saved profile missing from one listing stays; missing from two in a row is dropped and `onForget` called.
  - A profile `delete`d here that another device puts back is deleted again at the next refresh.
  - An unreadable id keeps the local copy and isn't uploaded.
  - Main missing from the listing is uploaded again, never dropped.
  - Two mains: the earlier `createdAt` (then lower id) stays main; the other becomes ordinary with `updatedAt` bumped and is uploaded; the newer PIN of the demoted one moves to the kept main.
  - `save` of a profile another device deleted (`ProfileGone`) drops it here and clears `activeID` when it was active.
  - `save` while put.io fails → false, `problem` = SAVE_PROBLEM, kept locally; next `refresh` uploads it.
  - `delete(mainID)` → false and nothing deleted.
  - `nameProblem("  ")` → "Give the profile a name."; 21 letters → "Names can be up to 20 characters."; "sara" with "Sara" present → "There's already a profile called Sara."; the same name excluding its own id → undefined.
  - Two accounts: `configure("a")`, keep a profile, `configure("b")` → empty; back to `"a"` → it's there (same `memoryKeyValue`).
  - `setPhoto(id, blob)` uploads the photo before the profile, sets `photoAt` and `identityAt`; `setPhoto(id, undefined)` deletes the .jpg.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS; four checks; restore.
- [ ] **Step 5: Commit.** `git commit -m "Profiles: local copies merged with put.io's, saved, deleted and remembered per account"`

---

### Task 5: Seen per title, other devices' plays, files gone, and only main follows put.io

**Files:**
- Modify: `src/lib/positions.ts`, `src/lib/watched.ts`, `src/lib/library.ts`, `src/lib/positionSync.ts`, `src/lib/storage.ts`, `src/state/hooks.tsx` (gone checks after a library update), `src/pages/Player.tsx` (log plays), the places that show watched (`Cards.tsx`, `Title.tsx` episode rows) to use `watchedEpisodes`/`isWatched`; tests `positions.test.ts`, `library.test.ts`, `positionSync.test.ts` (create if missing)
- Port: `LibraryIndex+Positions.swift` (`isWatched`, `isSeenOnAnotherCopy`, `hasWatchedMark`, `watchedEpisodes`, `setPosition`, `noteTitleMark`, `recordTitleMarks`, `recordTitleMarks(fromLog:)`, `noteMissing` (put.io part), `confirmGone`, `longGone`, `pruneLongGone`, `noteOtherDevices`, `noteProfileCopy`); `WatchProgress.merged` (`otherDevice` case); tests in `TitleMarksTests.swift` and `ProfileWatchStateTests.swift` about the library.

**Interfaces:**
- Consumes: Task 1 (`WatchProgressRecord`, `WatchLogEntry`, `TitleMark`, `titleKey`, `parseTitleKey`, `markWins`, `mergeMarks`, `pruneMarks`, `mergeWatchLog`, `fileDate` not needed).
- Produces:

```ts
// positions.ts
export interface Position { seconds: number; at: number; source: "device" | "putio" | "otherDevice"; watchedAt?: number; pending: boolean }
/** Another device's position (a profile file or a watch log play): the newer `at` wins, watchedAt the later. */
export const otherDevicePosition: (seconds: number, at: number, watchedAt?: number) => Position;

// library.ts
export const FORGET_GONE_AFTER_MS = 30 * 86_400_000;
export const GONE_CHECKS_PER_UPDATE = 12;
/** One person's watch state as a profile file carries it (file ids in decimal). */
export interface PersonWatch { positions: Record<string, WatchProgressRecord>; hiddenCards: Record<string, number>; log: WatchLogEntry[]; seen: Record<string, TitleMark> }
// LibraryIndex gains:
get followsSharedWatchState(): boolean;
/** The file watched, or its title seen on another copy and this file not played again (30 s+) since. */
isWatched(fileID: number): boolean;
isFileWatched(fileID: number): boolean;
hasWatchedMark(t: { tmdbID: number; kind: string; season?: number; episode?: number }): boolean;
watchedEpisodes(tmdbID: number, season: number): Set<number>;
titleMarks(): Readonly<Record<string, TitleMark>>;
watchLog(): readonly WatchLogEntry[];
/** The player's play of a file: its log entry (device "Web", title from the match) is updated. */
notePlay(fileID: number, seconds: number, duration: number | undefined, watched: boolean, now?: number): void;
noteOtherDevices(log: readonly WatchLogEntry[], now?: number): void;
noteProfileCopy(state: Pick<PersonWatch, "positions" | "hiddenCards" | "seen">, now?: number): void;
/** Up to 12 put.io files the person holds a position or card of, not in the library, not asked today (this page
 * load): 404 → gone (clock starts); there → clock stops; other errors or 4 s → nothing. True when anything changed. */
confirmGone(putio: Pick<PutioClient, "file">, now?: number): Promise<boolean>;
longGone(now?: number): Set<number>;
pruneLongGone(now?: number): void;
exportWatchState(): PersonWatch;
/** Replaces the person's positions, marks, title marks, log and cards; `followsShared` false: put.io's positions
 * are neither read nor sent. */
adoptWatchState(state: PersonWatch, followsShared: boolean): void;
```

Rules: a position change that finishes a file marks its title watched at the finish time; a play of 30 s or more of a file that was watched, or any play from the player or another device's log, marks it unwatched at the play's time, replacing only a watched mark it wins over (`markWins`). `recordTitleMarks()` runs after each library update (finished files mark their title; a watched file with no mark marks it as of its `watchedAt`, else 0). `noteOtherDevices` skips long-gone files and records marks from watched plays. `library.forget(ids)` (deleted here) starts their clocks at once. The old 60-day cutoff in `notePositionsFromList` goes: positions and marks of files not in the library are kept until `pruneLongGone` (never a pending one). With `followsSharedWatchState` false: `notePositionsFromList` does nothing, `pendingPositions()` is empty, and `positionSync.check/sendPending/fetch` do nothing (saves still note locally). New storage keys: `titleMarks: "pc.titleMarks.v1"`, `watchLog: "pc.watchLog.v1"`, `goneFiles: "pc.goneFiles.v1"` (`{ missingSince: Record<id, ms>, gone: number[] }`), `hiddenCards: "pc.hiddenCards.v1"`. `clear()` (sign-out) clears them too. The follows flag is kept in `pc.library.followsShared.v1` (default true).

- [ ] **Step 1: Failing tests** (a `LibraryIndex` with entries set through its test helpers or a fake refresh, as `library.test.ts` does today):
  - Movie file A watched; a second copy B of the same movie shows `isWatched(B)`; B played 40 s after the mark → `isWatched(B)` false; B played 10 s → still true.
  - A watched, then A played 40 s later → title mark unwatched at that time; same ms as the watched mark → unwatched.
  - `watchedEpisodes(1396, 1)` includes an episode whose file is gone but whose mark is watched.
  - `noteOtherDevices` with a watched play of file 9 (not in the library) → `hasWatchedMark` for its title; a newer position from the log wins over an older one here; a long-gone file's play is ignored.
  - `mergePosition(current device at 10, otherDevice at 20)` → the other; `(… at 30, otherDevice at 20)` → current with the later watchedAt.
  - `confirmGone`: a position of file 5 not in the library, fake `file(5)` → 404 → in `missingSince`; 31 days later `longGone()` has 5 and `pruneLongGone` removes its position unless pending; `file()` answering 200 clears it; 13 due files → 12 asked; asked again the same day → not asked.
  - `forget([7])` with a position of 7 → clock starts now.
  - A refresh no longer drops a 61-day-old position of a file missing from the library.
  - `adoptWatchState(state, false)` then a library refresh whose entry has `startFrom` 300 → position unchanged; `pendingPositions()` → `[]`; a `PositionSync` with a stub put.io makes no calls on `check`.
  - `exportWatchState()` maps the watched mark to `finishedAt` and back through `adoptWatchState`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** In `hooks.tsx` `refreshLibrary`, after the refresh resolves: `library.recordTitleMarks(); await library.confirmGone(putio); library.pruneLongGone();`. In `Player.tsx`, where positions are saved and on finish, call `library.notePlay(...)`. Places that show a file's watched state use `isWatched`; the title page's episode list uses `watchedEpisodes`. **Step 4: Run** → PASS; four checks; restore.
- [ ] **Step 5: Commit.** `git commit -m "Library: seen per title, other devices' plays, files known gone after 30 days, put.io positions only for main"`

---

### Task 6: One person's state: capture into a profile, apply from one

**Files:**
- Create: `src/lib/myList.ts`, `src/lib/recentSearches.ts`, `src/lib/personChanges.ts`, `src/lib/profiles/personState.ts`, tests for each
- Modify: `src/lib/settings.ts` (+ test), `src/lib/storage.ts`, `src/components/player/subtitles.ts` (+ test), `src/state/hooks.tsx` (`MyListProvider` over `myList.ts`), `src/pages/Search.tsx` (recent searches over `recentSearches.ts`), `src/components/settings/Pages.tsx` (subtitle language through `pickSubtitleLanguage`), `src/components/MakeRoom.tsx` (My List from `myList.ts`)
- Port: `AppModel+Profiles.swift` `captured(_:into:baseline:now:)`, `applyNow`/`watchState(for:)`; `Profile.swift` `AppSettings.personal`; `SubtitleMenu.swift` `SubtitleLanguages.read`.

**Interfaces:**
- Consumes: Task 1 types and merges; Task 5 `PersonWatch`, `library.exportWatchState/adoptWatchState/longGone`.
- Produces:

```ts
// personChanges.ts: when this browser last changed a personal part (ms), in pc.person.changedAt.v1
export type PersonPart = "settings" | "searches" | "imdb";
export function stampChange(part: PersonPart, at?: number): void;
export function changedAt(): Partial<Record<PersonPart, number>>;
export function resetChanges(): void;

// settings.ts
export const PERSONAL_KEYS: readonly (keyof AppSettings)[]; // audioLanguage, subtitleLanguage, subtitleLanguages, subtitleStyle, autoPlayNextEpisode, autoPlayCountdown, defaultResolution, oneTapGet, smartGet
// AppSettings gains: subtitleLanguages: string[] (default []); subtitleLanguage stays (= subtitleLanguages[0] ?? null).
// updateSettings stamps "settings" when a PERSONAL_KEYS value changed and "imdb" when imdbWatchlist changed.
// replaceSettings(next: AppSettings): sets without stamping (applying a profile).
export function replaceSettings(next: AppSettings): void;

// myList.ts: My List as a log of dated changes (pc.mylist.log.v1); the old pc.mylist.v1 list is read once as untrackedChanges.
export function myListItems(): CatalogItem[];
export function myListChanges(): MyListChange[];
export function toggleMyList(item: CatalogItem, now?: number): void;
export function replaceMyList(changes: MyListChange[]): void;
export function subscribeMyList(listener: () => void): () => void;

// recentSearches.ts (pc.search.recent.v1; at most 8)
export function recentSearches(): string[];
export function noteSearch(query: string): void;          // stamps "searches"
export function replaceRecentSearches(list: string[]): void;

// subtitles.ts
export function allChoices(): Record<string, SubtitleChoice>;
export function replaceChoices(all: Record<string, SubtitleChoice>): void;

// personState.ts
export interface PersonState {
  watch: PersonWatch; settings: AppSettings; changedAt: Partial<Record<PersonPart, number>>;
  myList: MyListChange[]; recentSearches: string[]; subtitleChoices: Record<string, SubtitleChoiceRecord>;
  longGone: ReadonlySet<number>;
}
export interface Applied {
  watch: PersonWatch; settings: AppSettings; myList: MyListChange[]; recentSearches: string[];
  subtitleChoices: Record<string, SubtitleChoiceRecord>; followsShared: boolean;
}
/** The profile's settings with this browser's personal values on top (unknown and unused ones kept). */
export function personalFrom(settings: AppSettings, base: PersonalSettings): PersonalSettings;
/** The browser's settings with the profile's personal values (shared ones untouched). */
export function withPersonal(settings: AppSettings, personal: PersonalSettings, imdbLink: string | null): AppSettings;
/** Picking `code` moves it to the front (others kept); null empties the list. */
export function pickSubtitleLanguage(list: readonly string[], code: string | null): string[];
export function toChoiceRecord(choice: SubtitleChoice): SubtitleChoiceRecord;
export function fromChoiceRecord(record: SubtitleChoiceRecord): SubtitleChoice | undefined;
/** The person's state merged into `into` (as put.io will have it), updatedAt = now when anything changed. */
export function capture(state: PersonState, into: Profile, now: number): Profile;
/** What applying `profile` writes. Kids profiles have no IMDb link. */
export function applied(profile: Profile, current: AppSettings): Applied;
/** Positions played here or by another device, watched marks, title marks, the log, My List or recent searches. */
export function hasOwnHistory(state: PersonState): boolean;
export interface PersonIO { read(): PersonState; write(a: Applied, profile: Profile): void; clear(): void }
/** Over library, settings, myList, recentSearches, subtitle choices and personChanges. `write` resets the change
 * stamps; `clear` empties the person (sign-out). */
export const browserPerson: PersonIO;
```

`capture` rules: positions from `state.watch` (main: without `source: "putio"` ones; a position equal in seconds, watchedAt and finishedAt to the profile's keeps the profile's record); log `mergeWatchLog(profile, state)`; seen `mergeMarks`; hiddenCards from state; settings: when `changedAt.settings > into.settingsAt` → `personalFrom(state.settings, into.settings)` with `settingsAt = changedAt.settings`; myList `mergeChanges(into.myList, state.myList)`; recentSearches: state's when `changedAt.searches > into.updatedAt`, else the profile's; subtitleChoices: profile's with the state's over them; imdbLink: when `changedAt.imdb > into.imdbLinkAt` → `state.settings.imdbWatchlist ?? undefined`, `imdbLinkAt = changedAt.imdb`; ratings, followed, kids, pin untouched; then `mergeProfiles(into, mine)` with recentSearches and subtitleChoices kept as computed; positions and cards of `longGone` files dropped (never a pending position); `asSaved`; `updatedAt = max(now, into.updatedAt)` only when `!sameContent`.

Subtitle mapping: off ↔ `{subtitleFileID: 0, language: "", release: "", offset: 0, isOff: true}`; put.io ↔ `{subtitleFileID: 0, putioKey: key, language, release: label, offset, isOff: false}`; OpenSubtitles ↔ `{subtitleFileID: fileID, language, release: label, offset, isOff: false}`; a record with neither a key nor a file id and not off → undefined (dropped).

- [ ] **Step 1: Failing tests**, at least:
  - `personalFrom(settings with audioLanguage "fr", base with episodeAlertHour 20 and extra {x: 1})` keeps 20 and `extra`; `smartGet {resolution: null, maxSizeGB: 10}` → `{maxSizeGB: 10}`; `defaultResolution: null` → absent.
  - `pickSubtitleLanguage(["fr","en"], "en")` → `["en","fr"]`; `(…, null)` → `[]`; `(["fr"], "de")` → `["de","fr"]`.
  - Choice records round-trip for off, put.io and OpenSubtitles.
  - `capture` for main leaves out a `putio` position and keeps a `device` one; for Sara keeps both.
  - A setting changed here at t+5 s over a profile with `settingsAt` t → taken, `settingsAt` t+5 s; a profile with `settingsAt` t+9 s → the profile's stays.
  - My List: a removal here after the profile's save → the title is gone from `savedTitles(result.myList)`.
  - Nothing changed → `sameContent(result, into)` and `updatedAt` unchanged.
  - A long-gone file's position leaves; a pending one stays.
  - `applied(kid profile)` → `settings.imdbWatchlist` null; `applied(sara)` → `subtitleLanguages` `["fr","en"]`, `subtitleLanguage` "fr", `followsShared` false; `applied(main)` → `followsShared` true.
  - `myList.ts`: an old `pc.mylist.v1` list is read once as saves in order (use a `memoryKeyValue`-backed storage stub or test `untrackedChanges` use through an exported pure helper).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement**; move `MyListProvider` onto `myList.ts` (same `useMyList()` API), Search's recents onto `recentSearches.ts`, Settings → Subtitles language through `pickSubtitleLanguage` + `subtitleLanguages`. **Step 4: Run** → PASS; four checks; restore.
- [ ] **Step 5: Commit.** `git commit -m "Profiles: what one person holds, captured into a profile and applied from one"`

---

### Task 7: The profile controller and session wiring

**Files:**
- Create: `src/lib/profiles/controller.ts`, `controller.test.ts`, `src/state/profiles.tsx`
- Modify: `src/state/session.tsx`, `src/lib/signOut.ts`, `src/App.tsx` (provider; while `needsPicker`, render a placeholder `<div className="page" />` instead of the routes until Task 8 adds the page), `src/pages/Player.tsx` (save on close, `isPlaying` via `nowPlaying.ts`)
- Port: `AppModel+Profiles.swift` (`startProfilesOnce`, `pickProfile`, `switchProfile`, `claimHistory`, `deleteProfile`, `saveActiveProfileIfChanged`, `refreshProfiles`, `adoptChangesFromElsewhere`, `fallBackFromDeletedProfile`, `mainUnsent`, `leaveProfiles`, `needsPicker`); `AppModel+Kids.swift` (`setKidsPin`, `clearKidsPin`, `activeKids`).

**Interfaces:**
- Consumes: Tasks 1, 2 (`makePin`, `saveAttempts`), 4 (`Profiles`, `KeyValue`), 5 (`library`), 6 (`PersonIO`, `capture`, `applied`, `hasOwnHistory`).
- Produces:

```ts
export const SAVE_EVERY_MS = 30_000, PLAYING_SAVE_MS = 60_000, REFRESH_EVERY_MS = 60_000, LEAVE_SEND_MS = 5_000;
export interface AppliedRecord { account: string; id: string; isMain: boolean; isKids: boolean }  // pc.profile.applied.v1
/** user_id as text, else the lower-cased user name. */
export function profilesAccount(info: Pick<PutioAccount, "user_id" | "username">): string;
export function needsPicker(input: { profiles: readonly Profile[]; rememberedID?: string; activeID?: string }): boolean;
export interface ControllerDeps {
  profiles: Profiles;
  person: PersonIO;
  putio: Pick<PutioClient, "account">;
  /** Sends main's pending positions to put.io (positionSync.sendPending). */
  sendPending(): Promise<void>;
  isPlaying(): boolean;
  kv?: KeyValue;
  now?: () => number;
}
export class ProfileController {
  constructor(deps: ControllerDeps);
  /** Learns the account, reads put.io (or uses the local copies), makes the first main profile, holds a joining
   * browser's history, applies the remembered profile. Safe to call again. */
  start(): Promise<void>;
  get account(): string | undefined;
  needsPicker(): boolean;
  hasUnclaimedHistory(): boolean;
  activeProfile(): Profile | undefined;
  /** The Kids profile in use (fails closed: the applied record says Kids but its copy is missing → age 0). */
  activeKidsAge(now?: number): number | undefined;
  /** Who's watching?: held history goes to main unless this is main; captures and saves the current profile; applies
   * and remembers this one. Waits while a video plays. */
  pick(id: string): Promise<void>;
  /** A new profile (settings copied from the current ones); takeHistory gives it the held history. */
  add(input: { name: string; icon: ProfileIconName; kids?: KidsInfo; takeHistory: boolean; photo?: Blob }): Promise<{ id?: string; problem?: string }>;
  update(id: string, change: { name?: string; icon?: ProfileIconName; kids?: KidsInfo | null; photo?: Blob | null }): Promise<boolean>;
  /** Not main. The active one → main applied without remembering. resetsKidsPin (default true) and the profile was
   * Kids → main's kidsPin = clearedPin(now), tries reset. */
  deleteProfile(id: string, options?: { resetsKidsPin?: boolean }): Promise<boolean>;
  setKidsPin(pin: string): Promise<boolean>;
  /** Captures; saves when it changed; `throttled` (the 30 s check): at most once a minute while playing. */
  saveIfChanged(options?: { throttled?: boolean }): Promise<void>;
  /** Reads put.io (at most once a minute unless force) and puts in place what changed elsewhere in the active profile. */
  refresh(options?: { force?: boolean }): Promise<void>;
  /** Sign-out: capture, one save (≤ 5 s), then forget the account's copies, pick, held history and the person. */
  leave(): Promise<void>;
  subscribe(listener: () => void): () => void;
}

// src/state/profiles.tsx
export function ProfilesProvider({ children }: { children: ReactNode }): JSX.Element;  // creates the controller for the signed-in putio; runs start(); 30 s loop; visibilitychange/pagehide → saveIfChanged(); focus → refresh()
export function useProfiles(): { controller?: ProfileController; snapshot: ProfilesSnapshot; active?: Profile; needsPicker: boolean; kidsAge?: number };
```

Held history (`pc.profile.unclaimed.<account>` = "1"): set at start when profiles exist, nothing applied in this browser for the account, no remembered pick, and `hasOwnHistory(person.read())`. While held nothing is applied and nothing saved. Leaving main first awaits `sendPending()` (≤ 5 s); positions still pending go to `pc.profile.mainUnsent.<account>` and are restored as pending when main is applied again. Applying writes `pc.profile.applied.v1`.

- [ ] **Step 1: Failing tests** with a fake put.io behind a real `ProfileStore`, `memoryKeyValue()`, and a fake `PersonIO` holding a `PersonState` in memory:
  - No profiles in put.io → after `start()` one main profile named after `account().username`, icon popcorn, holding the person's My List; `needsPicker()` true (first time), applied record `isMain`.
  - put.io listing throws → no profile made, `needsPicker()` false, the app works as one person.
  - An unreadable profile file in put.io and no readable ones → no main made.
  - Profiles exist, browser has history, never picked → `hasUnclaimedHistory()`; `pick(main)` → main's file has the history; `pick(sara)` → main's file has it, Sara's doesn't; `add({takeHistory: true})` → the new profile has it (and the browser's settings), main unchanged.
  - Remembered pick → `start()` applies it, `needsPicker()` false.
  - `pick(sara)` from main: `sendPending` called; Sara's state applied with `followsShared` false.
  - `saveIfChanged({throttled: true})` while `isPlaying()` saves at most once per 60 s; without changes uploads nothing.
  - A newer settings change in put.io's copy of the active profile, then `refresh({force: true})` → the person's settings are the new ones.
  - Active profile deleted on another device → after two refreshes main is applied without remembering; `needsPicker()` true.
  - `deleteProfile(kidID)` with no other Kids profile → main's `kidsPin` is cleared (`isClearedPin`), dated now.
  - `activeKidsAge`: Kids profile born June 2018 on 2026-06-01 → 8; applied record `isKids` with no copy → 0.
  - `leave()` saves once, then the account's `pc.profiles.*` keys are gone and `person.clear` was called.
  - `needsPicker` pure cases: no profiles → false; profiles + no remembered → true; remembered + active present → false; active missing → true.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement**; wire `ProfilesProvider` inside `SessionProvider`; `signOut()` awaits `controller.leave()` before `forgetAccount()`; the player calls `saveIfChanged()` when it closes. **Step 4: Run** → PASS; four checks; restore.
- [ ] **Step 5: Commit.** `git commit -m "Profiles: start, the first main profile, held history, pick, switch, saves and sign-out"`

---

### Task 8: Who's watching?, avatars, the editor and Settings → Profiles

**Files:**
- Create: `src/components/profiles/Avatar.tsx`, `profileIcons.tsx`, `ProfileEditor.tsx`, `WhoIsWatching.tsx`; `src/pages/Profiles.tsx`; `src/lib/profiles/photo.ts`, `photo.test.ts`; `src/lib/profiles/editorRules.ts`, `editorRules.test.ts`; `src/styles/profiles.css`
- Modify: `src/App.tsx` (`/profiles` route; `needsPicker` renders `<WhoIsWatching />`), `src/components/TopBar.tsx` (avatar → `/profiles`, label "Switch profile"), `src/pages/Settings.tsx` (IMDb row in the first group, a Profiles group), `src/components/settings/Pages.tsx` (`ProfilesPage`, `IMDbPage`; IMDb out of `ServicesPage`), `src/styles.css` (import)
- Reference: `App/iOS/Profiles/ProfilePicker.swift`, `ProfileEditor.swift`, `App/SharedUI/AvatarView.swift` (gradients), the native photo crop (`ProfilePhoto.jpeg`).

**Interfaces:**
- Consumes: Task 7 `useProfiles`, `ProfileController.pick/add/update/deleteProfile/refresh/hasUnclaimedHistory`; Task 4 `nameProblem`, snapshot photos; Task 1 `PROFILE_ICONS`, `iconNamed`.
- Produces:

```ts
// profileIcons.tsx
export const ICON_GRADIENTS: Record<ProfileIconName, [string, string]>;
// popcorn #FF6B4D→#ED335C · film #6B5CF2→#4033B3 · clapper #33333D→#737385 · masks #D94DE6→#7333D9 · tv #26B3F2→#1A66D9
// game #40D980→#0D8C73 · crown #FFCC40→#F2801A · star #FF8CBF→#F24D80 · flame #FF8C26→#E6261A · moon #404D99→#1A1A4D
// paw #B3804D→#734D26 · headphones #4DE6D9→#1A80B3 (top-left → bottom-right)
export const ICON_LABELS: Record<ProfileIconName, string>;   // the verbatim labels in Global Constraints
export function ProfileGlyph(props: { icon: ProfileIconName; size: number }): JSX.Element;  // inline SVG, white, ~42% of the avatar

// Avatar.tsx
export function Avatar(props: { profile: Pick<Profile, "id" | "name" | "picture">; photo?: Blob; size: number }): JSX.Element; // aria-hidden

// photo.ts
export const PHOTO_SIZE = 512;
export function centreSquare(width: number, height: number): { sx: number; sy: number; size: number };
/** Decodes, centre-crops to 512 × 512, JPEG 0.85 (0.7 when over 2 MB); undefined when it can't be read or stays too big. Browser only. */
export function jpegFromFile(file: File): Promise<Blob | undefined>;

// editorRules.ts
/** The editor's delete message (spec strings), Kids additions included. */
export function deleteMessage(input: { isKids: boolean; otherKids: boolean }): string;
/** "Continue Watching, watched marks and My List from this browser go to this profile instead of <main>." */
export function historyLine(mainName: string): string;
export function profilesValue(count: number): string;     // "1 profile" / "3 profiles"
```

Screens (spec section 2): Who's watching? title, grid of avatars (120 px) with names, "Add Profile" tile, "Manage Profiles" ↔ "Done" (edit mode: pencil badges, each avatar a button labelled "Edit <name>"); opening it calls `refresh({force: true})`. Editor dialog: "Add Profile"/"Edit Profile", Name, picture preview, "Choose Photo" (hidden `<input type="file" accept="image/*">`), "Remove Photo" (when there is one), "Or pick an icon" grid with labels, history switch (adding, while history is held), "Delete Profile" (editing, not main) → confirm dialog "Delete <name>?" with `deleteMessage`, "Cancel"/"Save" (Save disabled while the name has a problem, which shows under the field). Settings hub: first group Playback, Subtitles, IMDb ("Not connected"/"Connected"); a group with Profiles (`profilesValue`) → `ProfilesPage` (Manage Profiles link to `/profiles?manage=1`). `IMDbPage` is the old IMDb part of `ServicesPage` with "Each profile connects its own IMDb." first; the hub's Connected Services count leaves IMDb out.

- [ ] **Step 1: Failing tests** (pure only; components aren't unit tested here): `centreSquare(1200, 800)` → `{sx: 200, sy: 0, size: 800}`; `(800, 1200)` → `{sx: 0, sy: 200, size: 800}`; `(512, 512)` → `{0, 0, 512}`; `deleteMessage` three cases match the verbatim strings; `historyLine("amir")`; `profilesValue(1)`/`(3)`; every `PROFILE_ICONS` entry has a gradient and a label.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** the modules and screens. **Step 4: Run** → PASS; four checks; restore.
- [ ] **Step 5: Browser look (read-only).** `npm run dev`; if signed in, open `http://localhost:5173/profiles` and Settings → Profiles. Look only: don't press Add Profile's Save, Manage Profiles' Save or Delete. Note what shows.
- [ ] **Step 6: Commit.** `git commit -m "Profiles: Who's watching?, avatars, the profile editor and Settings → Profiles and IMDb"`

---

### Task 9: Kids profiles and the PIN

**Files:**
- Create: `src/lib/kids/pinEntry.ts`, `pinEntry.test.ts`, `src/lib/kids/forgotPin.ts`, `forgotPin.test.ts`, `src/components/profiles/PinPad.tsx`, `PinGate.tsx`, `src/lib/putioApp.ts`
- Modify: `src/lib/profiles/controller.ts` (+ test: `kidsPinState`, `checkKidsPin`), `src/components/profiles/ProfileEditor.tsx` (Kids section; first Kids profile asks for a PIN; deleting a Kids profile with others left asks a new PIN first), `src/pages/Profiles.tsx` and `src/App.tsx` (gates), `src/components/settings/Pages.tsx` (`ProfilesPage`: Change PIN when set), `src/pages/SignIn.tsx` (APP_ID from `putioApp.ts`)
- Port: `Kids/AppModel+Kids.swift` (`kidsPinState`, `checkKidsPin`, `deletingNeedsNewKidsPin`, `checkPutioAccount`), `App/SharedUI/PinEntryModel.swift`, `App/iOS/Profiles/KidsPinViews.swift`, `ProfileEditor.swift` (`kidsSection`, save and delete flows); tests `KidsGateTests.swift`, `KidsPinTests.swift` (app parts).

**Interfaces:**
- Consumes: Task 2 (`makePin`, `pinMatches`, `lockedFor`, `recordAttempt`, `loadAttempts`, `saveAttempts`, `birthYears`), Task 7 controller, `requestDeviceCode`/`pollDeviceCode` and `PutioClient.account`.
- Produces:

```ts
// controller.ts additions
export type KidsPinState = "notRead" | "notSet" | "set";
export type PinCheck = { kind: "correct" } | { kind: "wrong"; triesLeft: number } | { kind: "locked"; seconds: number } | { kind: "noPin" };
kidsPinState(): KidsPinState;
checkKidsPin(pin: string, now?: number): Promise<PinCheck>;
/** Deleting this Kids profile leaves another Kids profile. */
deletingNeedsNewKidsPin(id: string): boolean;
clearPinAttempts(): void;

// putioApp.ts
export const PUTIO_APP_ID: string;   // import.meta.env.VITE_PUTIO_APP_ID ?? "9877" (moved from SignIn.tsx)

// forgotPin.ts
export type AccountCheck = "same" | "different" | "couldNotCheck";
/** user_id when both have one, else lower-cased user names; either missing → couldNotCheck. */
export function sameAccount(mine: PutioAccount | undefined, theirs: PutioAccount | undefined): AccountCheck;
/** Device-code sign-in: shows the code, polls; the token is only asked for its account, never stored. */
export function forgotPinSignIn(deps: { request(): Promise<{ code: string }>; poll(code: string): Promise<string | null>; accountFor(token: string): Promise<PutioAccount>; mine(): Promise<PutioAccount>; onCode(code: string): void; signal: AbortSignal }): Promise<AccountCheck>;

// pinEntry.ts
export type PinPurpose = "check" | "create" | "change";
export type PinStage = { kind: "current" } | { kind: "new" } | { kind: "again"; first: string };
export interface PinEntry { purpose: PinPurpose; stage: PinStage; digits: string; message?: string; busy: boolean; done: boolean }
export function startPin(purpose: PinPurpose): PinEntry;    // check/change → current; create → new
export function pinTitle(e: PinEntry): string;              // "Enter PIN" / "Create a PIN" / "Enter a new PIN" / "Enter it again"
export interface PinActions { check(pin: string): Promise<PinCheck>; set(pin: string): Promise<boolean>; problem(): string | undefined }
/** Adds a digit; the 4th submits (check, or new → again, or again → set / mismatch). */
export function typeDigit(e: PinEntry, digit: number, actions: PinActions): Promise<PinEntry>;
export function deleteDigit(e: PinEntry): PinEntry;
export function afterForgot(e: PinEntry, result: AccountCheck): PinEntry;   // same → new stage (tries reset by the caller)
export function lockedText(seconds: number): string;        // "Too many tries. Try again in <n> seconds."
```

Flow details (native): `check` stage, `PinCheck` correct → done (purpose check) or `new` (purpose change); wrong or noPin → "Wrong PIN. Try again."; locked → the lock text and keys off until it ends. `again` mismatch → "The PINs didn't match. Try again." and back to `new`; `set` false → `problem()` ?? "Couldn't save the PIN. Try again." With `kidsPinState() !== "set"` the pad shows "No PIN is set yet. Use Forgot PIN? to sign in to put.io and make one." and its keys are off. Forgot PIN shows the panel text with the code and a Cancel; `different` → "That's a different put.io account. Sign in with the one this app uses."; `couldNotCheck` → "Couldn't reach put.io. Try again."; `same` → tries reset, stage `new`. Gates: `PinGate` wraps `/settings`, and `/profiles` (Who's watching? and Manage Profiles) when the active profile is Kids; decided when the gate opens; Cancel goes back. Picking a Kids profile never asks. Editor Kids section (only for a non-main profile, only when the active profile isn't Kids): "Kids profile" switch, "Birth month" (month names from `Intl.DateTimeFormat(undefined, {month: "long"})`), "Birth year" (`birthYears`), the help line; saving the first Kids profile when `kidsPinState() !== "set"` opens the pad in `create` first. Deleting a Kids profile: `deletingNeedsNewKidsPin` → pad in `create`, then `deleteProfile(id, {resetsKidsPin: false})`; otherwise `deleteProfile(id)`.

- [ ] **Step 1: Failing tests:**
  - `pinEntry`: check correct on the 4th digit → done; wrong → message, digits cleared; locked → message from `lockedText`; create: 1234 then 1234 → `set("1234")` called once, done; 1234 then 4321 → mismatch message, stage new; set fails with a problem → that message; change: current correct → stage new; `deleteDigit` on empty is a no-op; `afterForgot("same")` → stage new, no message; `afterForgot("different")` → the message.
  - `sameAccount`: same user_id, different user names → same; different user_id → different; missing → couldNotCheck; no ids, names differ in case only → same.
  - `forgotPinSignIn`: `onCode` called with the code; poll null twice then a token → compares accounts; the token never appears in thrown errors; abort → rejects.
  - Controller: `checkKidsPin("1234")` against `main-pin.json` → correct; five wrong → `locked` 60; `kidsPinState()` "notRead" before start, "notSet" with a cleared PIN, "set" with `unreadKidsPin`; `checkKidsPin` with `notSet` → noPin and no try counted; `deletingNeedsNewKidsPin` true with two Kids profiles, false with one.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS; four checks; restore.
- [ ] **Step 5: Commit.** `git commit -m "Kids profiles: birth month and year, the parent PIN, its gates, Forgot PIN and the reset on delete"`

---

### Task 10: Age ratings and what a Kids profile sees

**Files:**
- Create: `src/lib/kids/certifications.ts`, `certifications.test.ts`, `src/lib/kids/kidsAccess.ts`, `kidsAccess.test.ts`, `src/state/kids.tsx`, `src/components/AgeBadge.tsx`, `src/components/NotAvailable.tsx`
- Modify: `src/api/tmdb.ts` (`ageRating`, `detail` appends `release_dates` / `content_ratings` → `TitleDetail.ageRating`), `src/pages/Title.tsx` (badge first in the meta line for everyone; in Kids: no Get/Versions/Get season/⋯ Choose a Version/trailer/IMDb link, More Like This filtered, not allowed → `NotAvailable`), `src/components/GetAndWatch.tsx` (nothing in Kids), `src/components/Hero.tsx`, `src/pages/Home.tsx` (every shelf, Continue Watching/Up Next, My List, Recently Added, no IMDb row in Kids), `src/pages/ListPage.tsx`, `src/pages/Search.tsx` (filtered; no "Search releases for …"), `src/pages/Person.tsx` (credits filtered), `src/pages/Surprise.tsx` (`ensure` then filter), `src/pages/ComingUp.tsx`, `src/pages/Library.tsx` (matched and allowed only; no delete, transfers, Make Room, Fix Match, Update Now stays), `src/pages/Files.tsx` and `src/pages/Trash.tsx` (`NotAvailable` in Kids), `src/pages/Player.tsx` (file's title not allowed → `NotAvailable`; Next Up never offers to get), `src/components/TopBar.tsx` (no Library link to Files in Kids if any)
- Port: `Kids/CertificationStore.swift`, `Kids/AppModel+Kids.swift` (`kidsAccess`, `kidsVisible`, `kidsChecking`, `kidsAllowed`); tests `CertificationStoreTests.swift`, `KidsGateTests.swift` (visibility parts).

**Interfaces:**
- Consumes: Task 2 (`AgeRating`, `kidsAllows`, `movieAgeRating`, `showAgeRating`, `regionOf`), Task 4 `KeyValue`, `browserKeyValue`, Task 7 `useProfiles().kidsAge`.
- Produces:

```ts
// certifications.ts
export interface TitleRef { tmdbID: number; kind: "movie" | "tv" }
export type RatingAnswer = { known: true; rating?: AgeRating } | { known: false };
export const KNOWN_FOR_MS = 30 * 86_400_000, UNKNOWN_FOR_MS = 7 * 86_400_000, RETRY_AFTER_MS = 60_000, MAX_LOOKUPS = 4;
export class CertificationStore {
  constructor(options?: { lookup?: (ref: TitleRef) => Promise<AgeRating | undefined>; now?: () => number; kv?: KeyValue | null }); // kv null: memory only; default pc.certifications.v1
  configure(lookup: ((ref: TitleRef) => Promise<AgeRating | undefined>) | undefined): void;
  /** Unknown or stale → queued (a stale answer is still returned). */
  answer(ref: TitleRef): RatingAnswer;
  note(ref: TitleRef, rating: AgeRating | undefined): void;
  /** Resolves when each ref has an answer or its lookup failed. */
  ensure(refs: TitleRef[]): Promise<void>;
  subscribe(listener: () => void): () => void;
  getVersion(): number;
}
export const certifications: CertificationStore;   // lookup = tmdb.ageRating with regionOf(navigator.language)

// kidsAccess.ts
export type KidsAccess = "allowed" | "checking" | "hidden";
export function kidsAccess(ref: TitleRef | undefined, age: number | undefined, answer: (ref: TitleRef) => RatingAnswer): KidsAccess; // age undefined → allowed; ref undefined → hidden
export function kidsVisible<T>(values: readonly T[], ref: (value: T) => TitleRef | undefined, age: number | undefined, answer: (ref: TitleRef) => RatingAnswer): T[];
export function kidsChecking<T>(values: readonly T[], ref: (value: T) => TitleRef | undefined, age: number | undefined, answer: (ref: TitleRef) => RatingAnswer): boolean;

// state/kids.tsx
export function useKids(): {
  active: boolean; age?: number;
  access(ref: TitleRef | undefined): KidsAccess;
  visible<T>(values: readonly T[], ref: (value: T) => TitleRef | undefined): T[];
  visibleItems(items: readonly CatalogItem[]): CatalogItem[];
  checking<T>(values: readonly T[], ref: (value: T) => TitleRef | undefined): boolean;
};

// tmdb.ts
ageRating(ref: TitleRef, region: string | undefined): Promise<AgeRating | undefined>;  // movie/{id}/release_dates or tv/{id}/content_ratings
// TitleDetail gains ageRating?: AgeRating (from the appended data; also noted in `certifications`).

// AgeBadge.tsx: <AgeBadge rating={…} /> → an outlined badge with the certification; nothing without a rating.
// NotAvailable.tsx: the page "Not available in this profile" with a link Home.
```

- [ ] **Step 1: Failing tests:**
  - Store: unknown → queued and `known: false`; the lookup's answer lands and `version` bumps; a rating 31 days old is returned and looked up again; a no-rating answer 8 days old is looked up again; a failed lookup isn't retried before 60 s; with 10 refs at most 4 lookups run at once; `ensure` waits for all; `note` answers without a lookup; `kv` round-trip keeps answers across instances.
  - `kidsAccess`: not Kids → allowed; Kids age 8 with PG → allowed, PG-13 → hidden, unknown → checking, known no rating → hidden, `NR` → hidden, ref undefined → hidden.
  - `kidsVisible` keeps only allowed, in order; `kidsChecking` true while any is unknown.
  - `tmdb.ageRating` (stub `fetch`): picks the region's theatrical rating; TV with only an empty US rating → undefined.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** and apply `useKids()` in each listed page (lists use `visibleItems`/`visible`; library entries by their match, unmatched hidden; Continue Watching cards by the file's match or the Up Next show). **Step 4: Run** → PASS; four checks; restore.
- [ ] **Step 5: Commit.** `git commit -m "Kids: age ratings from TMDB, the badge on title pages, and only titles rated for the child's age"`

---

### Task 11: Docs and final checks

**Files:**
- Modify: `README.md`, `docs/FEATURES.md`, `docs/DEVELOPMENT.md`, `docs/ARCHITECTURE.md`

- [ ] **Step 1: Docs.**
  - FEATURES: a **Profiles** section (Who's watching?, shared with the native apps through put.io's `Putio & Chill Profiles` folder, what is per profile and what is shared, the main profile and put.io positions, seen per title, photos and icons, no cap, the browser's history on joining); a **Kids profiles** section (birth month and year, age ratings and what is hidden, the PIN and where it's asked, Forgot PIN through put.io/link, Change PIN, deleting resets the PIN); title pages show the age rating; Settings gains Profiles and IMDb (per profile); in "Not in the web version", remove "Letterboxd" (write "MDBList ratings" without listing sites) and add episode alerts for followed shows. No "torrent", no "Where to Watch".
  - DEVELOPMENT: the profile file rules (byte-compatible with native, the fixtures and how they were made), tests use fakes, the read-only rule for browser checks against a real put.io account.
  - ARCHITECTURE: `src/lib/profiles/`, `src/lib/kids/` and `src/state/profiles.tsx`, `kids.tsx` in the module tables; the new storage keys in "Caching and refresh"; a data-flow example "Switching profile".
  - README: one sentence on profiles and Kids profiles.
- [ ] **Step 2: Full checks.** `npm test` → all pass. `npx tsc -b` → clean. `npm run build` → succeeds. `npm run check:names` → exit 0. `git checkout tsconfig.tsbuildinfo`. `grep -ni "letterboxd\|where to watch\|torrent" README.md docs/FEATURES.md` and `grep -rni "letterboxd\|where to watch\|torrent" src --include=*.tsx` show nothing user-facing.
- [ ] **Step 3: Browser check (read-only).** `npm run dev`. If signed in to put.io, open `http://localhost:5173/profiles`: Who's watching? lists the account's profiles with avatars (the user's put.io has native profiles). Open Settings → Profiles and Settings → IMDb. Open one title page and look for the age badge. Don't pick a profile in a way that saves, don't add, edit or delete, don't set a PIN, don't press Get. Check the console has no errors. Note what shows for the final report.
- [ ] **Step 4: Commit.** `git commit -m "Docs for profiles, Kids profiles and age ratings"`
