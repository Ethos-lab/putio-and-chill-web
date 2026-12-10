# Web catch-up, part 3: the player — design

Date: 2026-12-09 · Status: written without the user (they approved the five-part scope and asked not to be asked);
the decisions made here are listed in section 9.

## Where this fits

Part 3 of the five-part catch-up (part 1: sources and Get; part 2: profiles, Kids profiles and the PIN). It brings
the native player work to the web player (`src/pages/Player.tsx`, lazy-loaded):

- Skip Intro and the per-profile setting "Skip intros automatically" (build 59).
- Go to Time (build 59).
- Controls that also fade while paused (build 60).
- Several subtitle languages, in order, and the subtitles list grouped by language (build 56).
- Switching to another copy of the same movie or episode partway through goes on from the same place (build ~41).
- Credits detection in layers (chapters, then what this browser learned for the show, then an estimate) and the
  watched point that follows it, plus "How was it?", a 1–10 rating after watching (build 55).

Part 4 keeps IMDb history, Surprise Me, Seen it and the new rows. Part 5 adds media servers (Plex, Jellyfin,
WebDAV, folders), whose intro and credits markers plug into the interface this part defines. Apple-only features
stay out: AirPlay, the tvOS screens, Duo, widgets and Ask Chill.

The native code this part follows (`chill-ipad`, read-only):

- `AMDBCore/Sources/AMDBKit/`: `Intro.swift`, `IntroCache.swift`, `IntroTracker.swift`, `Credits.swift`,
  `CreditsMemory.swift` (with `CreditsLearning`), `CreditsTracker.swift`, `NextUp.swift` (`creditsLength`),
  `Watched.swift`, `TimeEntry.swift`, `LibraryIndex+Copies.swift`, `RatingAsk.swift`, `AppModel+Ratings.swift`,
  `SubtitleMenu.swift` (`SubtitleLanguages`, `SubtitleMenu.groups`, `SubtitleTiming`).
- `AMDBCore/Sources/AMDBCore/IntroDB/TheIntroDBClient.swift`.
- The screens: `App/iOS/Player/PlayerScreen.swift`, `PlayerControls.swift`, `RatingCard.swift`, `GoToTime*`.
- Their tests: `IntroTests`, `IntroTrackerTests`, `CreditsTests`, `CreditsMemoryTests`, `WatchedTests`,
  `TimeEntryTests`, `SwitchVersionResumeTests`, `RatingAskTests`, `SubtitleMenuTests`.

Where this document says "as native", the native code is the reference and the web behaves the same.

## 1. What native does

**Intro times (build 59).** A TV episode's intro is found from, in order: the media server's marker (Plex,
Jellyfin), a chapter of the file named like an intro, then TheIntroDB (`api.theintrodb.org/v4/media`, community
data, no key, one episode per request, only for the episode playing). The first plausible range wins. A plausible
range is 5–300 s long, starts at 0 or later and ends by half the running time when that is known. Anything else
is dropped: skipping late, or not at all, beats skipping story. Intro chapter names: "Intro", "OP", "Opening"
alone, "Opening Credits/Titles/Theme/Sequence", "Title Sequence", "Main Titles". A name that also says recap,
previously, ending, outro, preview, cold, scene or teaser is never an intro, and neither is one that says credits
other than "opening credits". A chapter without a length ends where the next one starts. TheIntroDB answers
`{"intro":[{"start_ms":…,"end_ms":…}],…}`: the first intro entry with an `end_ms` is used, a null `start_ms`
means 0, and a 404 means none. Answers are cached per show, season and episode: a found range for 30 days, "none"
for 3 days, failures not at all. The database is asked once per play, and only when the server has answered and
nothing better is known. Movies are never looked up, and nor is an episode without a TMDB show id, season and
episode.

**Skip Intro.** The button shows from the intro's start until 2 s before its end. Pressing it seeks to the end and
hides it until playback leaves the intro and comes back. With "Skip intros automatically" (per profile, default
off) the first time playback is inside the intro, it skips once by itself, unless it's within the last 5 s, when
the button shows instead. That one automatic skip is spent on the first entry either way. A note "Intro skipped"
shows for 3 s. Nothing is offered or skipped until the resume seek has landed (`engine.startLanded`: the position
reached the target − 1 s), so the first ticks at 0:00, before a resume to 0:40 lands, don't count as entering
the intro and don't spend the automatic skip. Once landed inside the intro, it is the first entry and the usual
rules apply.

**Go to Time (build 59).** A field to type a time: "1:05:30", "65:30", "45" (minutes), "1h5m", "1h 5m 30s", "90s".
The rules are `TimeEntry.seconds`. An invalid entry says "Type a time like 1:05:30, or 45 for 45 minutes." A time
past the end goes to the end.

**Controls (build 60).** The controls fade after 3 s whether playing or paused. A tap toggles them, and pointer
hover shows them. They stay up while scrubbing, while a sheet or Go to Time is open, at the end, after a failure,
and with VoiceOver on.

**Credits (build 55).** Where the credits start, in order: the server's marker, then a chapter, then this show's
learned timing, then an estimate. The first plausible one wins, plausible meaning between half the running time
and 5 s before the end.

- **Chapter.** The first chapter named like credits ("Credits", "End Credits", "Closing Credits", "End Titles",
  "Générique", "Abspann", "Créditos", "Titoli di coda", "Aftiteling", "Napisy końcowe", "Титры"; "Ending" or
  "Outro" only as the whole name). Names with opening, intro, post, mid, after, scene or stinger never count.
  Failing that, a short last chapter among uneven ones: at least 4 chapters, starting at 85% or later, lasting at
  most 180 s for an episode or min(480 s, 12%) for a movie. Evenly spaced automatic chapters don't count.
- **Learned.** Per show, on the device: the last 6 credits lengths (seconds before the end). A sample is kept only
  when it is 10 s to min(5% of the duration, 150 s) before the end. The median is used from 2 samples, and only
  when it is at most 180 s.
- **What a play teaches** (`CreditsLearning.sample`), once per play:
  - Only episodes teach, only when the start in use was learned or estimated, never after Watch Credits, and
    only when playback moved more than 5 s from where the play started.
  - Next Episode pressed teaches only when it was pressed before the card's start.
  - A close teaches nothing within 15 s after the card's start.
- **Estimate.** For an episode, 3.5% of the running time, 30–90 s. For a movie, 2.5%, 20–60 s.
- **Server marker.** With one, the Next Episode card waits up to 5 s for it.

The card shows from the credits start, whichever layer gave it.

**Watched (build 55).** A video is watched from its last 10% (at most 10 minutes), never less than the movie
estimate above. A found credits start (server, chapter or learned; never the estimate) lowers that point when it
is plausible and at 80% of the running time or later.

**Switching version partway through (~41).** Copies are the same movie, or the same episode of a show. Playing a
copy to resume starts from its own position, unless another copy was watched more recently; then it starts from
that copy's position:

- A short peek (under 30 s) at a copy doesn't count.
- A copy watched to the end more recently starts this one at 0.
- A carried position past this copy's end, or at its watched point, also starts at 0.
- Before playing, put.io's positions are read for every copy (2 s at most).

**Ratings (build 55).** After a movie or episode is watched, the player closes and asks "How was it?":

- It asks only when "Ask for a rating after watching" is on (per profile, default on), the title has no rating
  entry in the profile (a dated clear counts as one), and this title wasn't asked before for this profile on this
  device. The last 500 asks are kept per profile.
- If Next Episode starts, the ask is held for up to 30 minutes and only for the same show, and the last finished
  one is asked at the final close.
- The card has the title line ("Title · S2 E4 · Name"), ten choices in two rows of five, "Save" (disabled until a
  choice), "Rate on IMDb" (saves first, then opens the title's IMDb page: the episode's IMDb id, else the
  show's), "Not now" and the footer "You can turn this off in Settings."
- From a title page the same card edits a rating. There it says "Cancel" and "Remove rating", and has no footer.
- Ratings live in the profile file's top-level `ratings`, keyed like seen marks (`m:<tmdb>`, `e:<tmdb>:<s>:<e>`),
  each `{v: 1…10 | null, at}`. A newer `at` wins. When two have the same millisecond, a clear wins, and of two
  ratings the higher one wins.
- A movie's title page shows "★ 8 Your rating", or "Rate" when it is watched and unrated. Episode rows show "★ 8".

**Subtitles (build 56).** Settings keeps an ordered list of preferred languages ("Off" when empty), "Add Language"
(only languages not already listed) and the footer "Subtitles turn on in the first of these that a video has."
The player picks a track in the first listed language that has any. OpenSubtitles searches the listed languages
in order and stops at the first with results. The menu has Off first, then a section per language: listed ones
in order, the rest by name, and "Other" last for tracks with no language. Each row says where it comes from:
"In the File", the source's name ("put.io") or "OpenSubtitles". Timing moves −5, −1, −0.5, +0.5, +1 and +5 s,
plus Reset. The label reads "In sync", "+0.5 s" or "−10.0 s", and the spoken step is, for example, "Show
subtitles 1 second earlier".

## 2. The web design

### Modules

New pure modules under `src/lib/player/`, each with a `*.test.ts` next to it. They have no React and no DOM, so
the node Vitest environment runs them.

| Module | Job |
|---|---|
| `timeEntry.ts` | `timeEntrySeconds(text)`: native's `TimeEntry` |
| `controlsFade.ts` | When the controls may fade; what a tap on the picture does |
| `chapters/ebml.ts`, `mkv.ts`, `mp4.ts` | Chapter readers for Matroska (EBML) and MP4 (Nero `chpl`) |
| `chapters/rangeReader.ts` | HTTP Range reads, refusing a host that ignores Range |
| `chapters/index.ts` | `fileChapters(file, originalURL)`: container, reads, cache; `toMarks` to `ChapterMark`s |
| `chapters/sampleFiles.ts` | Test and fake-mode builders of tiny MKV/MP4 headers with chapters |
| `markers.ts` | `MarkerSource` (part 5's server markers), `ChapterMark`, `IntroRange` |
| `fold.ts` | Chapter names folded to words (shared by intro and credits names) |
| `intro.ts` | `introRange`, `isPlausibleIntro`, `chapterIntroRange`, `isIntroName` |
| `introCache.ts` | TheIntroDB answers, 30 days / 3 days (`pc.introTimes.v1`) |
| `introTracker.ts` | One play's intro state: lookups, offer window, the one auto skip |
| `startGate.ts` | Whether the resume seek has landed |
| `credits.ts` | `creditsStart`, `isPlausibleCredits`, `chapterCreditsStart`, `isCreditsName`, `creditsSample` |
| `creditsMemory.ts` | Learned lengths per show (`pc.creditsSamples.v1`) |
| `creditsTracker.ts` | One play's credits state: resolve, the (part-5) marker hold, one lesson per play |
| `ratingAsk.ts` | When a play earns a rating ask; the hold across Next Episode |
| `src/api/theIntroDB.ts` | The TheIntroDB request |
| `src/lib/ratings.ts` | The person's ratings (`pc.ratings.v1`), asks per profile (`pc.ratingAsks.v1`), `rate` |

Changed modules:

- `src/lib/watched.ts`: native's threshold, plus `creditsLength(duration, isEpisode)`.
- `src/lib/positionSync.ts`: `save` takes the credits start.
- `src/lib/library.ts`: copies and `resumeSecondsForTitleOf`.
- `src/lib/settings.ts`: `askForRating`, `skipIntros` and the language-list helpers.
- `src/lib/profiles/personState.ts`, `controller.ts`, `src/lib/personClear.ts`: ratings and the two settings.
- `src/components/player/*`: the subtitle grouping and timing, `useSubtitles`, `SubtitleMenu`, `nextUp`, and the
  new `GoToTime.tsx` and `SkipIntro.tsx`.
- New `src/components/RatingHost.tsx` (first load, small), `src/components/RatingCard.tsx` (lazy) and
  `src/state/ratingPrompt.ts` (the pending ask).
- `src/pages/Player.tsx`, `src/pages/Title.tsx`, `src/components/settings/Pages.tsx`, `src/App.tsx`.
- `src/api/tmdb.ts`: `episodeIMDbID`.
- `src/dev/fakePutio.ts`, `vite.config.ts`.

New UI code goes into chunks that are already lazy (Player, Settings) or into a new lazy chunk (`RatingCard`).
The first-load chunk takes only `ratings.ts`, a small `RatingHost`, the rating chip on the title page and
`tmdb.episodeIMDbID`.

### Chapters from the file

put.io's HLS stream has no chapters, so the web reads them from the original file. It asks put.io for the
download address (`putio.originalURL(id)`) and reads only the parts it needs with HTTP Range requests:

- **Matroska** (`.mkv`, `.webm`, or `content_type` `video/x-matroska` / `video/webm`). Read the first 64 KiB and
  check the EBML header. Inside the Segment, walk its children in that buffer, stopping at the first Cluster.
  When `Chapters` (0x1043A770) is there, parse it. Otherwise follow the SeekHead's entry for `Chapters` (offset
  from the Segment's data start): read 12 bytes for its header, then the element itself, at most 1 MiB. With no
  SeekHead entry, there are no chapters; clusters are never scanned. Chapter times are in nanoseconds
  (`ChapterTimeStart` 0x91, `ChapterTimeEnd` 0x92), whatever the TimestampScale.
  - The default edition is used (`EditionFlagDefault`), else the first edition.
  - Hidden editions, ordered editions (`EditionFlagOrdered`, whose chapters point into other segments) and hidden
    or disabled chapters are skipped.
  - The name is the first `ChapString`.
  - Nested chapter atoms are ignored; only the top level counts.
- **MP4** (`.mp4`, `.m4v`, `.mov`, or `content_type` `video/mp4` / `video/quicktime`). Walk the top-level boxes by
  reading 16-byte headers (sizes 1 = 64-bit, 0 = to the end), at most 32 reads, to find `moov`. Walk its children
  the same way to find `udta`, read it (at most 1 MiB), and find the Nero `chpl` box. Its layout is version (1),
  flags (3), 4 more bytes when version ≥ 1, a count (1), then per chapter an 8-byte start in 100 ns units, a
  1-byte title length and UTF-8 text. QuickTime chapter text tracks are not read.
- **Other containers** (AVI, TS and so on): no chapters.

The reader refuses a response that isn't `206 Partial Content`. On a `200` it aborts at once, so a host that
ignores Range never streams gigabytes. Any failure (CORS, network, a 4xx, a malformed file) means "no chapters",
silently. Results are cached per file id (`pc.chapters.v1`, the 200 most recent files, cleared at sign-out). A
failure is not cached, so the next play tries again. A file with no chapters is cached as `[]`.

`toMarks(chapters, duration)` turns the reader's `{name, startSeconds, endSeconds?}` into native's `ChapterMark
{name, start, duration}`. The duration is the chapter's own end, else the next chapter's start, else the video's
end, else 0 (unknown).

The read starts when the player opens, in parallel with the position read, and never delays playback. The
intro and credits trackers take the chapters whenever they arrive.

### Intro on the web

`IntroTracker` is a port of native's, with one change: on the web there is no server marker for put.io, so the
step that waits for the server waits for the file's chapters instead. TheIntroDB is asked only once chapters are
known (or the chapter read failed) and they gave no intro. This saves a request for files whose chapters name
the intro. The tracker is a plain class with a `now()` clock and an injected `fetchIntro` and cache, so it is
tested without timers.

TheIntroDB is called straight from the browser. It was checked on 2026-12-09:

- `OPTIONS` answers 204, echoes the `Origin` (also `http://localhost:5174`) and allows `Accept`.
- `GET` answers JSON.
- The rate limit is 30 requests per 10 s.

No proxy is needed and no key is sent. The request is
`GET https://api.theintrodb.org/v4/media?tmdb_id=<show>&season=<s>&episode=<e>[&duration_ms=<ms>]` with
`Accept: application/json`. `duration_ms` is sent when the running time is known and above 0. TheIntroDB's
`credits` field is not used, as native.

Season and episode come from the library match (TMDB numbering), and the show id from `entry.match.tmdbID` when
`kind` is `"tv"`. Kids profiles get Skip Intro too: intro times hold no content.

**Start gate.** `startLanded(position, target)` is true when there is no target (playing from 0) or when
`position ≥ target − 1`. The Player keeps the resume target and stops gating once it has landed once.

**The button.** A pill above the bottom controls, bottom right, as native: "Skip Intro". It shows even when the
controls have faded (it is the one control that does, as on native and every streaming service). The notice
"Intro skipped" replaces it for 3 s after an automatic skip. The `S` key presses it while it shows, and the
shortcuts line adds "S skip intro" only while the button shows.

### Credits on the web

`CreditsTracker` is a port with its marker hold. Without a `MarkerSource` (put.io) the hold never starts. The
Player calls `resolve(duration, chapters)` on each time update and gets `{seconds, source}`. The Next Episode card
uses it: `nextUpCardState(position, duration, ended, creditsDismissed, creditsStart, holding)` shows "credits"
from the start unless holding. Watched uses `watchedFrom` (the start unless it is the estimate):
`reachedWatched(position, duration, watchedFrom)`, also passed to `positionSync.save`.

Learning: on Next Episode the Player calls `tracker.learn(position, …, pressedNext: true)`. On close (unmount, or
the Close button) it calls `pressedNext: false`. A sample goes to `CreditsMemory.record(show, position,
duration)`. On the web "Watch Credits" is the card's dismiss button, so it calls `watchCreditsChosen()`.
`CreditsMemory` lives in this browser, not the profile, as native keeps it on the device.

`creditsDismissed` resets when playback goes back before the card's start. The same rule now uses the credits
start in place of `creditsLength`.

### Watched point

`watchedThreshold(duration, creditsStart?)` becomes native's `Watched.threshold`:
`duration − max(creditsLength(duration), min(10%, 600))`, lowered to `creditsStart` when that is plausible and at
80% or later. `creditsLength(duration, isEpisode = false)` gains native's episode formula. The watched point uses
the movie formula, as native.

This moves the web's point earlier, from min(95%, end − credits) to the last 10%: 1320 s → 1188 s and
7200 s → 6600 s. It now matches the native apps, so every device agrees.

Callers without a credits start (Continue Watching, the library, `positionSync` reads) keep working with the new
base rule.

### Switching version partway through

`LibraryIndex` gains `copies(match)`, `otherCopies(entry)`, `lastWatchedCopy(entries)` and
`resumeSecondsForTitleOf(entry)`, ported from native.

- **Order.** `watchOrder(id)` is `positions[id]?.watchedAt ?? −∞`. The web has no per-session `touchedOrder`. A
  device save already stamps `watchedAt = at` to the millisecond, so a tie only happens between put.io-only
  positions with no `watchedAt`, which native also orders by seconds. When the order is equal, the copy with more
  seconds wins, and the copy's own position wins over an equal other.
- **Length.** A copy's length is `durations[id] ?? entry.duration`.
- **Fresh read.** Before the player starts, `positionSync.fetchAll(putio, [id, …otherIDs], PLAYER_TIMEOUT_MS)`
  reads put.io's position for each copy. This happens only for the main profile, the same as today's single
  read; other profiles' positions come from their profile file. The Player then uses
  `lib.resumeSecondsForTitleOf(entry)` in place of `lib.resumeSeconds(entry)`.
- **Notice.** When the start came from another copy, the resume notice says "Resumed at 41:13 from another
  version · Start over".

`?from=` in the address still wins, so links into a time work as before.

### Controls fade

`mayFade({menuOpen, goToTimeOpen, scrubbing, ended, error, focusInside, pointerOverControls})` is true only when
all of these are false. Paused is not on the list. After 3 s with `mayFade` true the controls fade (the CSS class
`player-quiet`). Each of these brings them back and restarts the timer (`poke`):

- moving the mouse (`pointermove` with `pointerType === "mouse"`);
- a key press;
- play or pause changing;
- a seek;
- opening or closing a menu.

**A tap on the picture** (`pictureTap(pointerType, controlsVisible)`). A mouse click on the video plays or pauses,
as now, and shows the controls. A touch or pen tap only toggles the controls: shown → faded at once, faded →
shown. This is native's tap rule, since a tap on a touch screen that also paused would be a surprise.

**Hover.** While a mouse pointer is over the top or bottom bar the controls stay up (`pointerOverControls`).

**Assistive tech.** Browsers don't say whether a screen reader is on. Keyboard focus inside the controls
(`focusin` / `focusout` on the bars) holds them up. That covers screen-reader and keyboard users, who move focus
there. Faded controls also stop being focusable: they get the `inert` attribute along with `player-quiet`. Tab
from the video first shows them (the stage's `keydown` pokes before focus moves), so nothing hidden can hold focus.

**The end, an error, a menu, Go to Time and scrubbing** each hold the controls up, as native.

### Go to Time

`G` opens it, and so does clicking the elapsed time (now a button, label "Go to Time (G)"). It opens in the
existing `Dialog` (focus trapped, Escape closes). Its parts:

- Title "Go to Time".
- A text field (placeholder "1:05:30", `inputMode="numeric"` is not used because letters h/m/s are allowed).
- The error line "Type a time like 1:05:30, or 45 for 45 minutes.".
- The buttons "Cancel" and "Go".

Go seeks to `min(seconds, duration − 1)` and closes. While open, the Player's own key handler ignores keys (the
dialog stops Escape). The shortcuts line adds "G go to time".

### Subtitles

- **Settings.** The Subtitles page swaps its single "Language" select for "Subtitle Languages":
  - A list of the chosen languages, each with "Move up" and "Move down" buttons (icon buttons with those labels)
    and "Remove".
  - "Off" in place of the list when it is empty.
  - An "Add Language" select listing only languages not already chosen.
  - The footer "Subtitles turn on in the first of these that a video has. Use the arrows to change the order."
  - The Settings index shows the first language and "+ N more" ("English + 1 more").
- **Helpers.** `cleanLanguages` and `moveLanguage` port native's `SubtitleLanguages.clean` / `moving`.
  `subtitleLanguages` is set through `updateSettings`, which keeps `subtitleLanguage` as the list's first.
- **Choosing a track.** `bestTrackFor(tracks, languages)` uses the first language that has any track, and within
  it today's `bestTrack` order.
- **OpenSubtitles.** The search tries the listed languages in order (`searchInOrder`) and stops at the first with
  results. The language picker in the search section stays, for a manual search.
- **The menu.** `subtitleGroups(rows, preferred)` ports `SubtitleMenu.groups`:
  - Off first, then per language: preferred ones in order, the rest by `languageName`, then "Other".
  - Each row's second line is its origin: "In the File" for tracks inside the video (`source === "mkv"`),
    "put.io" for put.io's own tracks and the files next to the video. The OpenSubtitles results keep their own
    section under "Search OpenSubtitles", as today.
- **Timing.** The menu's first section ("Showing …") gets the native steps: −5, −1, −0.5, +0.5, +1, +5 s, plus
  Reset. Labels come from `timingLabel` and `stepTitle`, and `aria-label`s from `spokenStep`.

### Ratings

- **Store.** `src/lib/ratings.ts` keeps the current person's ratings (`pc.ratings.v1`, `Record<titleKey,
  TitleRating>`), with a change stamp (`PersonPart` `"ratings"`), like My List.
  - `rate(key, value | null, now)` follows native's rules: values 1–10 or null; the same value again is no
    change; `at = max(now, current.at + 1)`.
  - `ratingFor(key)` returns the value, or undefined when there is no entry or the entry is a clear.
- **Profiles.** `PersonState`, `capture` and `applied` carry `ratings`. Capture merges the browser's ratings into
  the profile with `mergeRatings`. Apply replaces the browser's ratings with the profile's. `rate` asks the
  profile controller to save soon, as native saves at once.
- **Asks.** `pc.ratingAsks.v1` maps profile id (`""` with no profiles yet) to the title keys asked, newest last,
  500 kept. Sign-out clears both keys (`clearPerson` clears ratings; `forgetAccount` clears asks).
- **Settings.** `askForRating` and `skipIntros` join `AppSettings` and `PERSONAL_KEYS`. They are read and written
  through `personalFrom` / `withPersonal` / `samePersonal`. Playback in Settings gets two toggles with native's
  text:
  - "Skip intros automatically", footer "Skips the opening titles of TV episodes when their times are known.
    Otherwise a Skip Intro button shows while they play."
  - "Ask for a rating after watching", footer "When you finish a movie or an episode, the app asks how it was,
    once. Your ratings stay in your profile."
- **When to ask** (`ratingAsk.ts`, ported):
  - The Player records `sawWatched` once `reachedWatched` is true during the play.
  - On close it decides through `onClose(finished, held, nextStarting)`; `playNext` closes with `nextStarting`
    true.
  - The pending ask lives in `src/state/ratingPrompt.ts`, a tiny module store:
    `{key, titleLine, imdb: {tmdbID, kind, season?, episode?}, heldAt}`. It is held 30 minutes at most, and only
    for the same show.
- **The card.** `RatingHost` sits in `App.tsx` inside the router. When a prompt is pending and the location is not
  `/play/…`, it renders the lazy `RatingCard` in the existing `Dialog`.
  - Its title is "How was it?" with the title line above it.
  - Ten toggle buttons 1–10, in two rows of five, each "★ N" with `aria-label` "Rate N out of 10" and
    `aria-pressed`.
  - "Save" is disabled until a choice is made.
  - "Rate on IMDb" is a plain `<a target="_blank" rel="noopener noreferrer">`. Its `onClick` saves the choice
    first (a synchronous local write) and lets the link open. It is shown only when the IMDb id is known and the
    profile isn't a Kids profile. The id comes from `tmdb.episodeIMDbID(show, s, e)` for an episode, else the
    show's or movie's from `tmdb.detail`, fetched when the card opens.
  - "Not now", and the footer "You can turn this off in Settings.".
  - The ask is marked as asked when the card shows.
- **Title line.** Native's `titleLine`: "Bluey · S1 E1 · The Magic Xylophone" when the episode name is known.
  The Player passes the name from TMDB's season data, read from React Query's cache if the title page loaded
  it; otherwise it's "Bluey · S1 E1".
- **Editing.** The title page meta row gets, for a movie, "★ 8 Your rating" (a button that opens the card in
  edit mode). When the movie is watched and unrated it shows "Rate" instead, and nothing otherwise. Episode rows
  show "★ 8" (class `your-rating`, `aria-label` "Your rating: 8 out of 10") next to TMDB's rating, and their ⋯
  menu gets "Rate…" ("Change Rating…" when rated). Edit mode says "Cancel" in place of "Not now", has "Remove
  rating" when rated, has no footer and doesn't mark an ask.

### Fake mode

`VITE_FAKE_PUTIO=1 npm run dev` (port 5174) gains enough to check this part without a real put.io:

- **A second copy.** "Bluey.S01E01.720p.WEB.mkv" sits next to the 1080p one, with a put.io position of 3:00
  (the 1080p copy has none). Playing the 1080p copy to resume starts at 3:00 "from another version".
- **Chapters.** The Bluey files' bytes become a tiny synthetic Matroska header (`sampleFiles.mkvWithChapters`):
  Intro 0:20–0:50, Part 1, Part 2, and Credits from 6:20 of 7:00. The fake download answers Range requests with
  `206`.
- **Subtitles.** `GET files/<id>/subtitles` lists four tracks for the Bluey files: English and French "inside"
  (`source: "mkv"`), English SDH and German from put.io, plus one without a language. `subtitleVTT` answers small
  VTT texts.
- **Video.** `npm run fake:media` (`scripts/fake-media.mjs`, ffmpeg) writes a 7-minute test-pattern HLS
  (`testsrc2` with a tone, 720p, 6 s segments) to the gitignored `.fake-media/bluey/`. A Vite dev-only middleware
  serves `/fake-media/` from it when `VITE_FAKE_PUTIO=1`. In fake mode `hlsURL` points the Bluey files there when
  `/fake-media/bluey/index.m3u8` exists (a `HEAD` request when the fake installs), and every other fake video
  keeps the failing address. That one is
  useful for checking that the controls stay up after an error.
- **TheIntroDB.** In fake mode it is still asked for real: it's a read-only public service. For Bluey (82728)
  S1E1 it answers 0–26 s, and the file's chapter (20–50 s) wins, which is a check that chapters win.

### Screens and copy (verbatim)

- "Skip Intro" · "Intro skipped"
- "Go to Time" · "Go" · "Cancel" · placeholder "1:05:30" · "Type a time like 1:05:30, or 45 for 45 minutes."
- "Go to Time (G)" (the elapsed-time button's label)
- Shortcuts line: "Space play / pause · ← → 10 seconds · < > speed · G go to time · F full screen · Esc close",
  plus " · S skip intro" while Skip Intro shows
- "Resumed at <time> from another version · Start over"
- "How was it?" · "Rate N out of 10" · "Save" · "Rate on IMDb" · "Not now" · "Cancel" · "Remove rating" ·
  "You can turn this off in Settings."
- "★ N Your rating" · "Rate" · "Rate…" · "Change Rating…" · "Your rating: N out of 10"
- Settings: "Skip intros automatically" and "Ask for a rating after watching" with the footers above;
  "Subtitle Languages" · "Off" · "Add Language" · "Move up" · "Move down" · "Remove" · "Subtitles turn on in the
  first of these that a video has. Use the arrows to change the order."
- Subtitle menu: "In the File" · "put.io" · "OpenSubtitles" · "Other" · "Search OpenSubtitles" · "In sync" ·
  "Reset" · step titles "−5 s" … "+5 s"
- About: "Intro times: TheIntroDB (theintrodb.org), community data, used read-only."

## 3. Data formats

| Key | Shape | Notes |
|---|---|---|
| `pc.chapters.v1` | `{ [fileID]: { at, chapters: {name, start, end?}[] } }` | 200 newest; seconds; `[]` = none |
| `pc.introTimes.v1` | `{ ["<show>-s<s>-e<e>"]: { at, start?, end? } }` | start/end absent = none; 30 days found, 3 days none; pruned on store; kept at sign-out (public data) |
| `pc.creditsSamples.v1` | `{ [showTMDBID]: number[] }` | last 6 lengths (seconds before the end), 10…150 kept; kept at sign-out |
| `pc.ratings.v1` | `{ [titleKey]: { value: number \| null, at } }` | current person; the profile's `ratings` |
| `pc.ratingAsks.v1` | `{ [profileID \| ""]: string[] }` | title keys, newest last, 500 per profile |
| `pc.personChanges.v1` | gains `ratings` | change stamp for capture |

The profile file's `ratings` is already read and written byte-compatibly (part 2: `{"v":8,"at":"…"}`). Part 3
only fills it from the web. `settings.askForRating` and `settings.skipIntros` are already in the file, and part 3
stops ignoring them.

TheIntroDB answer (only the used part): `{"intro":[{"start_ms":number|null,"end_ms":number|null}, …]}`.

## 4. Things a browser does differently

- **No chapters from the stream.** The HLS stream carries none, so they come from Range reads of the original
  file. If put.io's download host refuses cross-origin Range reads, chapters stay empty, and the intro falls back
  to TheIntroDB and the credits to learned timing and the estimate. This could not be checked without a token
  (no real account is used in checks). put.io's API itself allows the `Range` header from any origin, and a
  `Range: bytes=a-b` header is CORS-safelisted, so no preflight is expected.
- **No VoiceOver signal.** Focus inside the controls stands in for it (see Controls fade).
- **Touch vs mouse.** Pointer events tell them apart, so the picture-tap rule follows the input, not the device.
- **No per-session touch order.** Copies are ordered by `watchedAt` alone (see Switching version).
- **Rating card placement.** Native shows it over the screen the player returns to. The web shows it on
  whichever page the close lands on (the title page or Home, usually), after the player's route has left.
- **Rate on IMDb is a link.** The browser opens it in a new tab. Ratings are not sent to IMDb.

## 5. Error handling

- **Chapter read failures** (no CORS, 4xx/5xx, a `200` where `206` was asked, a bad header, a timeout of 8 s per
  read): no chapters, nothing shown, not cached.
- **TheIntroDB.**
  - A 404 means none, cached 3 days.
  - Any other non-2xx, a network error, malformed JSON or 429 means nothing is cached and no button shows.
  - A 4 s timeout.
- **A range that turns out implausible** once the running time is known is dropped (`resolve` recomputes).
- **Ratings.**
  - A save that fails in put.io stays in the profile's pending save, as every other profile change (part 2).
  - The IMDb id lookup failing hides "Rate on IMDb".
- **Go to Time.** An invalid entry shows the error line and keeps the dialog open. Before the duration is known,
  "Go" seeks anyway, and the video clamps it.
- **Switching versions.** If put.io doesn't answer within `PLAYER_TIMEOUT_MS`, the known positions decide, as
  today.
- **Storage full.** Every new store uses `writeJSON`, which already swallows quota errors.

## 6. Testing

All logic is in pure modules with Vitest tests (node, no DOM):

- `timeEntry.test.ts`: every native `TimeEntryTests` case (valid and invalid lists).
- `controlsFade.test.ts`: each hold reason, paused not holding, and the tap rule per pointer type.
- `chapters/*.test.ts`:
  - EBML VINTs (1–8 bytes, unknown size).
  - Matroska with Chapters inside the first 64 KiB and via SeekHead.
  - The default edition winning; hidden and ordered editions skipped; hidden chapters skipped.
  - MP4 `chpl` versions 0 and 1; `moov` after `mdat` (a 64-bit size).
  - The reader refusing a `200`.
  - Caching, and failures not cached.
  - Built with `sampleFiles.ts` builders and a fake `fetch`.
- `intro.test.ts`, `introCache.test.ts`, `introTracker.test.ts`, `theIntroDB.test.ts`: ports of `IntroTests` and
  `IntroTrackerTests` (every case that applies without a server source; the server cases run against a fake
  `MarkerSource`), plus the web's wait for chapters and the answer parsing (null start, 404, other errors).
- `startGate.test.ts`.
- `credits.test.ts`, `creditsMemory.test.ts`, `creditsTracker.test.ts`: ports of `CreditsTests`,
  `CreditsMemoryTests` and the tracker's tests.
- `watched.test.ts`: native's threshold table (300 → 270, 1320 → 1188, 3600 → 3240, 7200 → 6600, 120 → 100, 49 of
  52 minutes reached; credits-start cases on 7200). Existing tests that assumed 95% are updated.
- `nextUp.test.ts`: the card from a credits start, the hold, and the estimate when nothing else is known.
- `library.copies.test.ts`: every `SwitchVersionResumeTests` case.
- `subtitles.test.ts` additions: `bestTrackFor`, `subtitleGroups`, `cleanLanguages`, `moveLanguage`,
  `timingLabel`, `stepTitle`, `spokenStep`.
- `ratings.test.ts`, `ratingAsk.test.ts`: rate rules, should-ask, mark-asked (500), the hold (30 min, same show),
  `onClose`, the title line.
- `personState.test.ts`, `controller.test.ts`: ratings captured and applied; `askForRating` / `skipIntros`
  round-trip; `PERSONAL_KEYS` updated in `settings.test.ts`.
- `fakePutio.test.ts`: the second copy, Range answers (206 and the right bytes), the subtitle list.

Browser checks happen in fake mode only, against a checklist (Task 11). No check plays a video against the real
put.io, because playing writes positions.

## 7. Docs

- **FEATURES.md.**
  - Playback gains Skip Intro (and the setting), Go to Time, the controls fade, switching versions, credits
    detection and the watched point.
  - Subtitles gains the language list and the grouped menu.
  - A new "Ratings" section.
  - Settings gains the two toggles and the language list.
  - TheIntroDB is credited.
  - "Not in the web version" adds AirPlay, the Apple TV screens, Duo, widgets and Ask Chill, if not already
    listed.
- **DEVELOPMENT.md.** Fake mode's media (`npm run fake:media`, ffmpeg needed), its chapters and subtitles, and
  the player checklist.
- **ARCHITECTURE.md.** The `src/lib/player/` table, the storage keys, and a data-flow example: "A play's intro
  and credits".
- **README.md.** One sentence: Skip Intro, Go to Time and ratings.

## 8. Not in this part

- Server markers (Plex, Jellyfin intros and credits): part 5 plugs into `MarkerSource`.
- AirPlay, tvOS screens, Duo, widgets, Ask Chill (Apple-only).
- OpenSubtitles "matches this file" (the web doesn't hash files).
- Sleep timer and other player features not listed in the brief.
- IMDb history, Surprise Me, Seen it and the new rows (part 4).

## 9. Decisions made without the user

1. **TheIntroDB from the browser.** It's called directly, with no proxy and no key: its CORS allows any origin
   (checked 2026-12-09). It isn't added to the proxy allow-list.
2. **No credits data from TheIntroDB**, as native.
3. **Credit line.** TheIntroDB is credited on the About page with native's line, and in FEATURES.md.
4. **The web waits for chapters before asking TheIntroDB.** Native waits for the server's marker; the web has no
   marker for put.io, and a chapter that names the intro makes the request unnecessary.
5. **Chapters from the original file by Range reads.** Matroska via the first 64 KiB and the SeekHead (Chapters ≤
   1 MiB); MP4 via the Nero `chpl` box only (≤ 32 header reads, `udta` ≤ 1 MiB); QuickTime chapter tracks, AVI
   and TS not read.
6. **Matroska chapter details.** The default edition wins (else the first). Hidden and ordered editions are
   skipped, and so are hidden or disabled chapters. Only top-level atoms are read.
7. **The chapter reader never downloads a whole file.** It aborts on any non-206 answer.
8. **Chapter cache.** Per file, the 200 newest, cleared at sign-out. Failures aren't cached.
9. **Untested download-host CORS.** Range reads from put.io's download host couldn't be checked without using a
   real token. The design falls back silently, and the fake mode exercises the code path.
10. **`MarkerSource` for part 5.**

    ```ts
    MarkerSource {
      canHaveMarkers: boolean;
      introRange(itemID: string): Promise<{start, end} | undefined>;
      creditsStart(itemID: string): Promise<number | undefined>;
    }
    ```

    put.io passes none. The credits 5 s hold is ported but inactive until a source exists.
11. **Native's watched point** (last 10%, at most 10 minutes; a found credits start at 80% or later lowers it)
    replaces the web's 95% rule, so all devices agree. The tests are updated.
12. **Credits learning** is kept per browser (`pc.creditsSamples.v1`), not per profile, as native keeps it per
    device.
13. **Copies are ordered by `watchedAt`.** The web has no per-session touch order, so ties go to the copy with
    more seconds, and then to the copy being played.
14. **put.io is read for every copy before playing**, main profile only, within the existing player timeout.
15. **The resume notice names a carried position** ("from another version").
16. **Paused controls fade too, after 3 s.** A mouse click on the picture still plays or pauses (the web's
    habit). A touch or pen tap toggles the controls, as native.
17. **Hover and focus.** Mouse hover over the bars holds the controls up. Keyboard focus inside the controls
    holds them up, standing in for a screen reader. Faded controls are `inert`.
18. **Skip Intro shows over faded controls.** The `S` key presses it.
19. **Go to Time opens with `G` or by clicking the elapsed time.** A time past the end goes to 1 s before the end.
20. **Subtitle languages reorder with Move up / Move down buttons**, not dragging. The footer says "Use the
    arrows to change the order."
21. **The subtitle menu groups by language as native.** Origins are "In the File" and "put.io", and OpenSubtitles
    results keep their search section.
22. **OpenSubtitles goes through the listed languages in order** until one has results. The manual language
    picker stays.
23. **No "matches this file" for OpenSubtitles.** The web doesn't hash files.
24. **Subtitle timing steps** (−5 … +5 s and Reset) live in the menu's "Showing" section.
25. **Rating storage.** Ratings are per person in `pc.ratings.v1` and go into the profile's top-level `ratings`.
    Asks are per profile id in `pc.ratingAsks.v1`, the newest 500, with `""` before any profile.
26. **Sign-out clears ratings and asks.** Asks of deleted profiles stay (harmless, capped).
27. **Where the rating card shows.** It's a lazy chunk hosted at App level, shown after the player's route is
    left, on whatever page that is.
28. **The rating card's title line** includes the episode name only when TMDB's season data is already cached.
29. **"Rate on IMDb" is a plain link.** It saves first and opens in a new tab, and is hidden in Kids profiles.
    The episode's IMDb id comes from the new `tmdb.episodeIMDbID`.
30. **Ratings are asked in Kids profiles too**, as native, without the IMDb link.
31. **Your rating on the title page and episode rows.** The title page shows "★ 8 Your rating" or "Rate".
    Episode rows show "★ 8" with a "Rate…" / "Change Rating…" menu item.
32. **Fake mode extensions.**
    - A 720p second copy.
    - A synthetic Matroska header with chapters, served with Range support.
    - Fake subtitle tracks.
    - A 7-minute ffmpeg test-pattern HLS in a gitignored `.fake-media/`, served by a dev-only Vite middleware,
      used for the Bluey files.
    - Other fake videos keep failing on purpose.
33. **No player checks against the real put.io account.** Playing writes positions there.
