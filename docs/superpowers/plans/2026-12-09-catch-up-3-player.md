# Web catch-up part 3: the player — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The web player catches up with the native apps:

- Skip Intro, with "Skip intros automatically" (chapters, then TheIntroDB).
- Go to Time.
- Controls that fade while paused too.
- Several subtitle languages and a subtitles list grouped by language.
- Switching version partway through keeps the position.
- Credits detected in layers (chapters, then learned per show, then an estimate), with native's watched point.
- "How was it?", a 1–10 rating after watching, saved in the profile.

These are native builds ~41, 55, 56, 59 and 60.

**Architecture:** Plain TypeScript ports of the native logic go in `src/lib/player/`:

- `TimeEntry`, `Intro`, `IntroCache`, `IntroTracker`, `Credits`, `CreditsMemory`, `CreditsTracker`, `RatingAsk`.
- A chapter reader for Matroska and MP4 that reads the original file with HTTP Range requests.

Library, settings and profile modules are extended next to them. Each module has a Vitest test next to it.
React only wires them into `Player.tsx` (lazy), the Settings pages (lazy), the title page and a lazy `RatingCard`.
A `MarkerSource` interface leaves room for part 5's Plex/Jellyfin markers.

**Tech Stack:** React 18, TypeScript 5, Vite 6, Vitest 2 (node environment, no DOM), hls.js, @tanstack/react-query 5.

**Spec:** `docs/superpowers/specs/2026-12-09-catch-up-3-player-design.md`. Read it before any task. Copy it into the
repo from `/private/tmp/claude-501/s/856505815749/scratchpad/part3/` in Task 1, Step 0.

## Global Constraints

- **Repo and checks.**
  - Repo: `/Volumes/Dev/Projects/putio-chill-web`. Work on a branch `catch-up-3-player` made from
    `catch-up-2-profiles`.
  - Commands run from the repo root: `npm test` (vitest run), `npx tsc -b`, `npm run build`
    (tsc -b && vite build), `npm run check:names`.
  - `npx tsc -b` rewrites tsconfig.tsbuildinfo. Restore it with `git checkout tsconfig.tsbuildinfo` and never
    commit it. (`npm run build` runs `tsc -b`, so this holds after it too.)
  - Every task ends with `npm test`, `npx tsc -b`, `npm run build` and `npm run check:names` all clean, then
    `git checkout tsconfig.tsbuildinfo`, then the commit.
- **Native reference.** Read-only, at `/Volumes/Dev/Projects/chill-ipad`. "Port X" means X decides the behaviour:
  match it, in this repo's style (small pure functions with a `*.test.ts` next to them; thin components).
- **Never use the word "torrent" in user-facing text.**
- **Never name a source site in shipped code.**
- **No Letterboxd and no "Where to Watch".**
- **Never read, print or commit secrets:** .env.local, tokens, keys, Config/Secrets.xcconfig.
- **Checks must never write to the user's real put.io.** Use the dev fake mode (`VITE_FAKE_PUTIO=1 npm run dev`,
  port 5174, src/dev/fakePutio.ts) or mocks. Tests use fakes and never the network. Don't play any video on a
  real put.io account: playing saves positions there.
- **Never push and never deploy.**
- **The first-load JS chunk must stay under 500 kB.** It is about 478 kB now, so new player code should be lazy
  where it can. Player, Settings, Files, Profiles and WhoIsWatching are already lazy. `RatingCard` becomes lazy
  in Task 10. After every `npm run build`, read the size of the largest `dist/assets/index-*.js` in Vite's output
  and stop if it reaches 500 kB.
- **Commits** end with a blank line and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Exact values.**
  - Intro:
    - plausible means 5–300 s long, start ≥ 0, and end ≤ 50% of the duration when the duration is > 0;
    - offer from the intro's start until 2 s before its end;
    - auto skip at most once per play, only up to 5 s before the end;
    - "Intro skipped" shows for 3 s.
  - TheIntroDB cache: 30 days when found, 3 days when none, and failures aren't cached. The request times out
    after 4 s.
  - Credits:
    - plausible means between 50% of the duration and the duration − 5 s;
    - learned lengths: the last 6 per show, each 10 s to min(5%, 150 s), the median from 2 samples and only
      when ≤ 180 s;
    - a close teaches nothing within 15 s after the start, and only after more than 5 s of play;
    - the estimate is min(90, max(30, 3.5%)) for an episode and min(60, max(20, 2.5%)) for a movie;
    - the marker hold lasts 5 s.
  - Watched point: duration − max(the movie estimate, min(10%, 600)), lowered to a found credits start that is
    at 80% or later and plausible.
  - Copies: a peek under 30 s doesn't count, and put.io is read for every copy within `PLAYER_TIMEOUT_MS`
    (2000).
  - Controls fade after 3000 ms.
  - Rating asks: the newest 500 per profile, a hold of at most 1800 s and only for the same show, values 1–10 or
    null.
  - Chapters:
    - Matroska: a 64 KiB head, then the Chapters element of at most 1 MiB;
    - MP4: at most 32 header reads, `udta` at most 1 MiB;
    - 8 s per read;
    - the cache keeps 200 files.
- User-facing strings, verbatim:
  - "Skip Intro" · "Intro skipped"
  - "Go to Time" · "Go" · "Cancel" · placeholder "1:05:30" · "Type a time like 1:05:30, or 45 for 45 minutes." · "Go to Time (G)"
  - Shortcuts: "Space play / pause · ← → 10 seconds · < > speed · G go to time · F full screen · Esc close", plus " · S skip intro" while Skip Intro shows
  - "Resumed at <time> from another version · Start over" (the existing "Resumed at <time> · Start over" otherwise)
  - "How was it?" · "Rate N out of 10" · "Save" · "Rate on IMDb" · "Not now" · "Cancel" · "Remove rating" · "You can turn this off in Settings."
  - "★ N Your rating" · "Rate" · "Rate…" · "Change Rating…" · "Your rating: N out of 10"
  - Settings → Playback: "Skip intros automatically" (footer below), "Ask for a rating after watching" (footer below)
    - "Skips the opening titles of TV episodes when their times are known. Otherwise a Skip Intro button shows while they play."
    - "When you finish a movie or an episode, the app asks how it was, once. Your ratings stay in your profile."
  - Settings → Subtitles: "Subtitle Languages" · "Off" · "Add Language" · "Move up" · "Move down" · "Remove" · footer "Subtitles turn on in the first of these that a video has. Use the arrows to change the order."
  - Subtitle menu: "In the File" · "put.io" · "OpenSubtitles" · "Other" · "Search OpenSubtitles" · "In sync" · "Reset" · "−5 s" "−1 s" "−0.5 s" "+0.5 s" "+1 s" "+5 s" · spoken "Show subtitles 1 second earlier" / "Show subtitles 0.5 seconds later"
  - About: "Intro times: TheIntroDB (theintrodb.org), community data, used read-only."

## File map

| File | Status | Job |
|---|---|---|
| `src/lib/player/timeEntry.ts` | new (T1) | Typed times to seconds |
| `src/components/player/GoToTime.tsx` | new (T1) | The Go to Time dialog |
| `src/lib/player/controlsFade.ts` | new (T2) | When controls may fade; the picture-tap rule |
| `src/lib/player/markers.ts` | new (T3) | `ChapterMark`, `IntroRange`, `MarkerSource` |
| `src/lib/player/chapters/{ebml,mkv,mp4,rangeReader,index,sampleFiles}.ts` | new (T3) | Chapters from the original file |
| `src/lib/storage.ts` | modify (T3, T4, T5, T9) | New keys |
| `src/lib/player/credits.ts`, `creditsMemory.ts`, `creditsTracker.ts` | new (T4) | Credits start in layers, learning |
| `src/lib/watched.ts`, `src/lib/positionSync.ts` | modify (T4) | Native's watched point, credits start passed in |
| `src/components/player/nextUp.ts` | modify (T4) | Card from the credits start, the hold |
| `src/lib/player/intro.ts`, `introCache.ts`, `introTracker.ts`, `startGate.ts` | new (T5) | Intro ranges, cache, one play's state |
| `src/api/theIntroDB.ts` | new (T5) | The request |
| `src/components/player/SkipIntro.tsx` | new (T6) | The pill and the notice |
| `src/lib/settings.ts`, `src/lib/profiles/personState.ts` | modify (T6, T8, T9) | `skipIntros`, `askForRating`, language list helpers, ratings |
| `src/components/settings/Pages.tsx`, `src/pages/Settings.tsx` | modify (T6, T8, T9) | Toggles, the language list, the About line |
| `src/lib/library.ts` | modify (T7) | Copies, `resumeSecondsForTitleOf` |
| `src/components/player/subtitles.ts`, `useSubtitles.ts`, `SubtitleMenu.tsx` | modify (T8) | Languages in order, groups by language, timing steps |
| `src/lib/ratings.ts`, `src/lib/personChanges.ts`, `src/lib/personClear.ts`, `src/lib/signOut.ts` | new / modify (T9) | Ratings store and asks |
| `src/lib/profiles/controller.ts` | modify (T9) | Ratings applied from the profile |
| `src/lib/player/ratingAsk.ts`, `src/state/ratingPrompt.ts` | new (T10) | When to ask; the pending ask |
| `src/components/RatingHost.tsx`, `src/components/RatingCard.tsx` | new (T10) | Host (first load) and the lazy card |
| `src/api/tmdb.ts`, `src/pages/Title.tsx`, `src/App.tsx` | modify (T10) | Episode IMDb id, your rating, the host |
| `src/pages/Player.tsx` | modify (T1, T2, T4, T6, T7, T8, T10) | Wiring |
| `src/styles.css` | modify (T1, T2, T6, T8, T10) | Styles |
| `src/dev/fakePutio.ts`, `scripts/fake-media.mjs`, `vite.config.ts`, `.gitignore`, `package.json` | modify / new (T11) | Fake mode |
| `README.md`, `docs/FEATURES.md`, `docs/DEVELOPMENT.md`, `docs/ARCHITECTURE.md` | modify (T11) | Docs |

---

### Task 1: Go to Time

**Files:**
- Create: `src/lib/player/timeEntry.ts`, `src/lib/player/timeEntry.test.ts`, `src/components/player/GoToTime.tsx`
- Modify: `src/pages/Player.tsx`, `src/styles.css`
- Port: `AMDBKit/TimeEntry.swift`; tests `TimeEntryTests.swift`.

**Interfaces:**
- Consumes: `Dialog` (`src/components/files/Dialog.tsx`: `{title, onClose, children, alert?, wide?, busy?}`).
- Produces:

```ts
// timeEntry.ts
/** Seconds for a typed time, as native's TimeEntry: "1:05:30", "65:30", "45" (minutes), "1h5m", "1h 5m 30s",
 * "90s"; undefined for anything else. */
export function timeEntrySeconds(text: string): number | undefined;
export const TIME_ENTRY_HINT = "Type a time like 1:05:30, or 45 for 45 minutes.";

// GoToTime.tsx
export function GoToTime(props: { duration: number; onGo: (seconds: number) => void; onClose: () => void }): JSX.Element;
```

- [ ] **Step 0: Branch and spec.**

```bash
cd /Volumes/Dev/Projects/putio-chill-web
git switch catch-up-2-profiles && git switch -c catch-up-3-player
cp /private/tmp/claude-501/s/856505815749/scratchpad/part3/2026-12-09-catch-up-3-player-design.md docs/superpowers/specs/
cp /private/tmp/claude-501/s/856505815749/scratchpad/part3/2026-12-09-catch-up-3-player.md docs/superpowers/plans/
git add docs/superpowers && git commit -m "Part 3 (the player): design and plan

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 1: Write the failing test** `src/lib/player/timeEntry.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { timeEntrySeconds } from "./timeEntry";

describe("timeEntrySeconds", () => {
  it.each([
    ["1:05:30", 3930], ["65:30", 3930], ["45", 2700], ["1h5m", 3900], ["1h 5m 30s", 3930], ["5m", 300], ["90s", 90],
    ["  1:05:30  ", 3930], ["0:00:00", 0], ["0", 0], ["2:05", 125], ["1H 5M", 3900], ["2h", 7200], ["90m", 5400],
    ["00:59", 59],
  ])("reads %j as %d seconds", (text, seconds) => {
    expect(timeEntrySeconds(text)).toBe(seconds);
  });

  it.each([
    "", "   ", "abc", "1:60:00", "1:05:60", "65:60", "-5", "-1:00", "1:2:3:4", "1:", ":30", "1::30", "1.5", "5x", "h",
    "1h5", "5m 1h", "1:05:30s", "1 2", "1234567890", "1 h",
  ])("refuses %j", (text) => {
    expect(timeEntrySeconds(text)).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run** `npx vitest run src/lib/player/timeEntry.test.ts`. Expected: FAIL ("Cannot find module './timeEntry'").
- [ ] **Step 3: Implement** `src/lib/player/timeEntry.ts`:

```ts
/** Typed times for Go to Time, as native's TimeEntry. */
export const TIME_ENTRY_HINT = "Type a time like 1:05:30, or 45 for 45 minutes.";

const NUMBER = /^\d{1,9}$/;
const UNITS = /^(?:(\d{1,9})h)?(?:\s*(\d{1,9})m)?(?:\s*(\d{1,9})s)?$/;

export function timeEntrySeconds(text: string): number | undefined {
  const t = text.trim().toLowerCase();
  if (!t) return undefined;
  if (t.includes(":")) {
    const parts = t.split(":");
    if (parts.length < 2 || parts.length > 3 || !parts.every((p) => NUMBER.test(p))) return undefined;
    const n = parts.map(Number);
    const [h, m, s] = n.length === 3 ? n : [0, n[0], n[1]];
    if (s >= 60 || (n.length === 3 && m >= 60)) return undefined;
    return h * 3600 + m * 60 + s;
  }
  if (NUMBER.test(t)) return Number(t) * 60;
  const units = UNITS.exec(t);
  if (!units || (units[1] === undefined && units[2] === undefined && units[3] === undefined)) return undefined;
  // "1h5m" and "1h 5m": the pattern allows spaces only between units, never inside one.
  const [h, m, s] = [units[1], units[2], units[3]].map((v) => Number(v ?? 0));
  return h * 3600 + m * 60 + s;
}
```

- [ ] **Step 4: Run** `npx vitest run src/lib/player/timeEntry.test.ts`. Expected: PASS (36 tests).
- [ ] **Step 5: The dialog** `src/components/player/GoToTime.tsx`:

```tsx
import { useState, type FormEvent } from "react";
import { Dialog } from "../files/Dialog";
import { TIME_ENTRY_HINT, timeEntrySeconds } from "../../lib/player/timeEntry";

/** Go to Time: a typed time, then a seek (past the end: 1 s before it). */
export function GoToTime({ duration, onGo, onClose }: { duration: number; onGo: (seconds: number) => void; onClose: () => void }) {
  const [text, setText] = useState("");
  const [invalid, setInvalid] = useState(false);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const seconds = timeEntrySeconds(text);
    if (seconds === undefined) { setInvalid(true); return; }
    onGo(Number.isFinite(duration) && duration > 0 ? Math.min(seconds, Math.max(0, duration - 1)) : seconds);
  };
  return (
    <Dialog title="Go to Time" onClose={onClose}>
      <form className="stack-small" onSubmit={submit}>
        <input className="text-field tabular" data-autofocus aria-label="Time" placeholder="1:05:30" value={text}
          aria-invalid={invalid} aria-describedby={invalid ? "go-to-time-hint" : undefined} autoComplete="off" spellCheck={false}
          onChange={(e) => { setText(e.target.value); setInvalid(false); }} />
        {invalid && <p id="go-to-time-hint" className="files-dialog-error" role="alert">{TIME_ENTRY_HINT}</p>}
        <div className="files-dialog-actions">
          <button type="button" className="pill" onClick={onClose}>Cancel</button>
          <button type="submit" className="pill pill-primary">Go</button>
        </div>
      </form>
    </Dialog>
  );
}
```

Check `src/components/files/files.css` for the error-line class the other dialogs use (`grep -n "error" src/components/files/files.css`). If `files-dialog-error` isn't there, use that file's existing error class name instead.

- [ ] **Step 6: Wire it into `Player.tsx`.**
  - Add `const [goToTime, setGoToTime] = useState(false);` and `const goToTimeRef = useRef(false); goToTimeRef.current = goToTime;`.
  - In the `keydown` handler, return early while `goToTimeRef.current` is true (the dialog owns the keys). Add
    `case "g": e.preventDefault(); setGoToTime(true); break;`.
  - Replace `<span className="tabular">{clock(time)}</span>` with
    `<button type="button" className="player-time-button tabular" aria-label="Go to Time (G)" onClick={() => setGoToTime(true)}>{clock(time)}</button>`.
  - Change the shortcuts line to `Space play / pause · ← → 10 seconds · &lt; &gt; speed · G go to time · F full screen · Esc close`.
  - Render the dialog last inside the stage:
    `{goToTime && <GoToTime duration={duration} onGo={(s) => { seekTo(s); setTime(s); setGoToTime(false); poke(); }} onClose={() => { setGoToTime(false); poke(); }} />}`.
  - Import it with `import { GoToTime } from "../components/player/GoToTime";` (Player is already lazy).
  - The stage's `onClick` must ignore clicks inside the dialog: start it with
    `if (e.target instanceof Element && e.target.closest(".dialog-backdrop")) return;`.
- [ ] **Step 7: Style.** In `src/styles.css` next to `.player-times`:

```css
.player-time-button { background: none; border: 0; color: inherit; font: inherit; padding: 0; cursor: pointer; }
.player-time-button:hover, .player-time-button:focus-visible { text-decoration: underline; }
```

- [ ] **Step 8: Checks.** `npm test`: all pass. `npx tsc -b`: clean. `npm run build`: succeeds, first-load chunk
  < 500 kB. `npm run check:names`: exit 0. Then `git checkout tsconfig.tsbuildinfo`.
- [ ] **Step 9: Commit.** `git add -A src && git commit -m "Player: Go to Time (G, or the elapsed time)"` with the Co-Authored-By line.

---

### Task 2: Controls fade while paused too

**Files:**
- Create: `src/lib/player/controlsFade.ts`, `src/lib/player/controlsFade.test.ts`
- Modify: `src/pages/Player.tsx`, `src/styles.css`
- Port: `App/iOS/Player/PlayerControls.swift` (build 60 fade rules).

**Interfaces:**
- Consumes: nothing new.
- Produces:

```ts
export const CONTROLS_FADE_MS = 3000;
export interface FadeHolds {
  menuOpen: boolean; goToTimeOpen: boolean; scrubbing: boolean; ended: boolean; error: boolean;
  /** Keyboard focus is on a control (the browser's stand-in for a screen reader). */
  focusInside: boolean;
  /** A mouse pointer is over the top or bottom bar. */
  pointerOverControls: boolean;
}
export const noHolds: FadeHolds;
/** Whether the controls may fade now: none of the holds. Paused is not a hold. */
export function mayFade(h: FadeHolds): boolean;
export type PictureTap = "togglePlay" | "show" | "hide";
/** A click or tap on the picture: a mouse plays or pauses; touch and pen show or hide the controls. */
export function pictureTap(pointerType: string, controlsVisible: boolean): PictureTap;
```

- [ ] **Step 1: Write the failing test** `src/lib/player/controlsFade.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { mayFade, noHolds, pictureTap, type FadeHolds } from "./controlsFade";

describe("controls fade", () => {
  it("fades with nothing holding them, paused or not", () => {
    expect(mayFade(noHolds)).toBe(true);
  });
  it.each(Object.keys(noHolds) as (keyof FadeHolds)[])("%s holds them up", (hold) => {
    expect(mayFade({ ...noHolds, [hold]: true })).toBe(false);
  });
});

describe("a tap on the picture", () => {
  it("a mouse plays or pauses", () => {
    expect(pictureTap("mouse", true)).toBe("togglePlay");
    expect(pictureTap("mouse", false)).toBe("togglePlay");
    expect(pictureTap("", false)).toBe("togglePlay");
  });
  it("touch and pen toggle the controls", () => {
    expect(pictureTap("touch", true)).toBe("hide");
    expect(pictureTap("touch", false)).toBe("show");
    expect(pictureTap("pen", false)).toBe("show");
  });
});
```

- [ ] **Step 2: Run** `npx vitest run src/lib/player/controlsFade.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `src/lib/player/controlsFade.ts`:

```ts
/** When the player's controls fade (native build 60): after 3 s, playing or paused, unless something holds them. */
export const CONTROLS_FADE_MS = 3000;

export interface FadeHolds {
  menuOpen: boolean; goToTimeOpen: boolean; scrubbing: boolean; ended: boolean; error: boolean;
  focusInside: boolean; pointerOverControls: boolean;
}

export const noHolds: FadeHolds = {
  menuOpen: false, goToTimeOpen: false, scrubbing: false, ended: false, error: false, focusInside: false, pointerOverControls: false,
};

export const mayFade = (h: FadeHolds): boolean => !Object.values(h).some(Boolean);

export type PictureTap = "togglePlay" | "show" | "hide";

export function pictureTap(pointerType: string, controlsVisible: boolean): PictureTap {
  if (pointerType === "touch" || pointerType === "pen") return controlsVisible ? "hide" : "show";
  return "togglePlay";
}
```

- [ ] **Step 4: Run** the test. Expected: PASS (10 tests).
- [ ] **Step 5: Wire it into `Player.tsx`.**

  - **The holds.** Keep them in a ref, updated every render:

    ```tsx
    const [scrubbing, setScrubbing] = useState(false);
    const holds = useRef<FadeHolds>(noHolds);
    holds.current = { ...holds.current, menuOpen: menu !== null, goToTimeOpen: goToTime, scrubbing, ended, error: error !== null };
    ```

    Here `error` is the existing error state; use its real name and empty value.
  - **poke.** Replace it:

    ```tsx
    const poke = useCallback(() => {
      setChrome(true);
      window.clearTimeout(hideTimer.current);
      hideTimer.current = window.setTimeout(() => { if (mayFade(holds.current)) setChrome(false); }, CONTROLS_FADE_MS);
    }, []);
    ```

  - **Holds that end.** Add an effect that pokes when a hold ends, so the 3 s count starts again then:
    `useEffect(() => { if (mayFade(holds.current)) poke(); }, [menu, goToTime, scrubbing, ended, error, poke]);`.
    While a hold is on, it shows the controls:
    `useEffect(() => { if (!mayFade(holds.current)) setChrome(true); }, [menu, goToTime, scrubbing, ended, error]);`.
  - **Pause.** `onPause` stops forcing them up: `onPause={() => { setPlaying(false); poke(); save(true); }}`.
    `onPlay` already pokes.
  - **The stage.**
    - Swap `onMouseMove={poke}` for `onPointerMove={(e) => { if (e.pointerType === "mouse") poke(); }}`.
    - Add `onPointerDown={(e) => { lastPointer.current = e.pointerType; }}` with `const lastPointer = useRef("mouse");`.
    - Add `onKeyDown={poke}`.
  - **The stage's `onClick`**, after the swallow and dialog checks:

    ```tsx
    if (swallow || e.target !== video.current) return;
    const tap = pictureTap(lastPointer.current, chrome);
    if (tap === "togglePlay") { toggle(); poke(); }
    else if (tap === "show") poke();
    else { window.clearTimeout(hideTimer.current); if (mayFade(holds.current)) setChrome(false); }
    ```

  - **The bars.** On `.player-top`, `.player-bottom` and `.player-center` add:
    - `onPointerEnter={(e) => { if (e.pointerType === "mouse") holds.current.pointerOverControls = true; poke(); }}`
    - `onPointerLeave={() => { holds.current.pointerOverControls = false; poke(); }}`
  - **Focus.** On the stage:

    ```tsx
    onFocus={(e) => { if (inControls(e.target)) { holds.current.focusInside = true; poke(); } }}
    onBlur={(e) => { holds.current.focusInside = inControls(e.relatedTarget); poke(); }}
    ```

    with `const inControls = (el: EventTarget | null) => el instanceof Element && el.closest(".player-top, .player-bottom, .player-center") !== null;`.
    The `holds.current = {...holds.current, …}` line above keeps `focusInside` and `pointerOverControls`
    across renders.
  - **Scrubbing.** On the range input add `onPointerDown={() => setScrubbing(true)}`,
    `onPointerUp={() => setScrubbing(false)}` and `onBlur={() => setScrubbing(false)}`.
  - **Faded controls can't be focused.** Add refs `topBar` and `centerBar` (`bottomBar` exists) and:

    ```tsx
    useLayoutEffect(() => {
      for (const bar of [topBar.current, bottomBar.current, centerBar.current]) bar?.toggleAttribute("inert", !chrome);
    }, [chrome]);
    ```

  - **Tab while faded.** In the window `keydown` handler, before the menu check:
    `if (e.key === "Tab" && !chromeRef.current) flushSync(() => setChrome(true));`.
    Import `flushSync` from `react-dom` and add `const chromeRef = useRef(chrome); chromeRef.current = chrome;`.
    The layout effect then clears `inert` before the browser moves focus. Then `poke()`.
  - **Old comment.** Delete the comment "Controls hide while playing and the mouse is still (not while a menu is
    open)." and write "Controls fade after 3 s, playing or paused, unless something holds them (controlsFade.ts)."
- [ ] **Step 6: Style.** `.player-quiet` keeps `cursor: none`. Add `.player-quiet .player-video { cursor: none; }`
  only if it's not already covered. No other CSS changes.
- [ ] **Step 7: Checks.** Run the four checks as in Task 1, Step 8, then restore `tsconfig.tsbuildinfo`.
- [ ] **Step 8: Commit.** `git commit -am "Player: controls fade while paused too; touch taps toggle them; focus and hover hold them"`.

---

### Task 3: Chapters from the original file

**Files:**
- Create: `src/lib/player/markers.ts`, plus `src/lib/player/chapters/` with:
  - `ebml.ts`, `mkv.ts`, `mp4.ts`, `rangeReader.ts`, `index.ts`, `sampleFiles.ts`;
  - the tests `ebml.test.ts`, `mkv.test.ts`, `mp4.test.ts`, `rangeReader.test.ts`, `index.test.ts`.
- Modify: `src/lib/storage.ts` (key `chapters: "pc.chapters.v1"`), `src/lib/signOut.ts` (`forgetAccount` calls `clearChapters()`), `src/lib/signOut.test.ts` (the key is cleared).

**Interfaces:**
- Consumes: `readJSON`, `writeJSON`, `keys` (storage).
- Produces:

```ts
// markers.ts (shared by intro and credits; part 5 implements MarkerSource for Plex/Jellyfin)
export interface ChapterMark { name: string; start: number; /** seconds; 0 when unknown */ duration: number }
export interface IntroRange { start: number; end: number; source: "server" | "chapter" | "database" }
export interface MarkerSource {
  readonly canHaveMarkers: boolean;
  introRange(itemID: string): Promise<{ start: number; end: number } | undefined>;
  creditsStart(itemID: string): Promise<number | undefined>;
}

// chapters/rangeReader.ts
export type RangeRead = (offset: number, length: number) => Promise<Uint8Array>;
export class RangeRefused extends Error {}
export function rangeReader(url: string, fetchImpl?: typeof fetch, timeoutMs?: number): RangeRead;

// chapters/ebml.ts
export interface EbmlElement { id: number; headerStart: number; dataStart: number; size: number | undefined; end: number | undefined }
export function readHeader(b: Uint8Array, at: number): EbmlElement | undefined;
export function children(b: Uint8Array, start: number, end: number): Generator<EbmlElement>;
export function readUint(b: Uint8Array, start: number, size: number): number;
export function readUtf8(b: Uint8Array, start: number, size: number): string;

// chapters/mkv.ts and mp4.ts
export interface FileChapter { name: string; start: number; end?: number }   // seconds
export class BadFile extends Error {}
export const MKV_HEAD_BYTES = 65_536, MAX_CHAPTERS_BYTES = 1_048_576;
export function parseMkvChapters(b: Uint8Array, start: number, end: number): FileChapter[];
export function mkvChapters(read: RangeRead): Promise<FileChapter[]>;
export const MP4_MAX_STEPS = 32, MAX_UDTA_BYTES = 1_048_576;
export function parseChpl(b: Uint8Array): FileChapter[];
export function mp4Chapters(read: RangeRead): Promise<FileChapter[]>;

// chapters/index.ts
export type Container = "mkv" | "mp4";
export function containerOf(name: string, contentType?: string): Container | undefined;
/** Native ChapterMark: each chapter's length from its own end, else the next start, else the video's end, else 0. */
export function toMarks(chapters: FileChapter[], duration?: number): ChapterMark[];
export function cachedChapters(fileID: number): FileChapter[] | undefined;
/** The file's chapters, read once and cached; [] for none. Rejects on a failed read (not cached). */
export function fileChapters(file: { id: number; name: string; contentType?: string }, originalURL: () => Promise<string>,
  fetchImpl?: typeof fetch, now?: number): Promise<FileChapter[]>;
export function clearChapters(): void;
export const CHAPTER_CACHE_FILES = 200;

// chapters/sampleFiles.ts (tests and the fake put.io)
export interface SampleChapter { name: string; start: number; end?: number; hidden?: boolean }
export interface SampleEdition { chapters: SampleChapter[]; isDefault?: boolean; hidden?: boolean; ordered?: boolean }
export function mkvWithEditions(editions: SampleEdition[], opts?: { viaSeekHead?: boolean; padding?: number }): Uint8Array;
export function mkvWithChapters(chapters: SampleChapter[], opts?: { viaSeekHead?: boolean; padding?: number }): Uint8Array;
export function mp4WithChapters(chapters: { name: string; start: number }[], opts?: { version?: 0 | 1; mdatBytes?: number; largeMdat?: boolean }): Uint8Array;
/** A fetch that serves `bytes` at `url` with Range support (206), counting requests; `ignoreRange` answers 200. */
export function servingFetch(url: string, bytes: Uint8Array, opts?: { ignoreRange?: boolean }): typeof fetch & { requests: string[] };
```

- [ ] **Step 1: Builders first** (`sampleFiles.ts`). They are test support and also feed the fake put.io in
  Task 11:

```ts
/** Tiny Matroska and MP4 headers with chapters, for tests and the fake put.io. Sizes use 8-byte VINTs. */
import type { FileChapter } from "./mkv";

const enc = new TextEncoder();
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
const idBytes = (id: number) => {
  const n = id > 0xffffff ? 4 : id > 0xffff ? 3 : id > 0xff ? 2 : 1;
  return Uint8Array.from({ length: n }, (_, i) => (id >>> (8 * (n - 1 - i))) & 0xff);
};
const size8 = (n: number) => {
  const b = new Uint8Array(8);
  b[0] = 0x01;
  let v = n;
  for (let i = 7; i >= 1; i--) { b[i] = v % 256; v = Math.floor(v / 256); }
  return b;
};
const UNKNOWN_SIZE = Uint8Array.from([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
const el = (id: number, ...body: Uint8Array[]) => { const data = concat(...body); return concat(idBytes(id), size8(data.length), data); };
const uint = (id: number, v: number) => { const u = new Uint8Array(8); new DataView(u.buffer).setBigUint64(0, BigInt(v)); return el(id, u); };
const str = (id: number, s: string) => el(id, enc.encode(s));
const ns = (seconds: number) => Math.round(seconds * 1e9);

export interface SampleChapter { name: string; start: number; end?: number; hidden?: boolean }
export interface SampleEdition { chapters: SampleChapter[]; isDefault?: boolean; hidden?: boolean; ordered?: boolean }

const atom = (c: SampleChapter) => el(0xb6,
  uint(0x91, ns(c.start)),
  ...(c.end !== undefined ? [uint(0x92, ns(c.end))] : []),
  ...(c.hidden ? [uint(0x98, 1)] : []),
  el(0x80, str(0x85, c.name)));
const edition = (e: SampleEdition) => el(0x45b9,
  ...(e.hidden ? [uint(0x45bd, 1)] : []),
  ...(e.isDefault ? [uint(0x45db, 1)] : []),
  ...(e.ordered ? [uint(0x45dd, 1)] : []),
  ...e.chapters.map(atom));

export function mkvWithEditions(editions: SampleEdition[], opts: { viaSeekHead?: boolean; padding?: number } = {}): Uint8Array {
  const header = el(0x1a45dfa3, str(0x4282, "matroska"));
  const chapters = el(0x1043a770, ...editions.map(edition));
  const info = el(0x1549a966, uint(0x2ad7b1, 1_000_000));
  const voidEl = el(0xec, new Uint8Array(opts.padding ?? 0));
  let body: Uint8Array;
  if (opts.viaSeekHead) {
    const seekHead = (pos: number) => el(0x114d9b74, el(0x4dbb, el(0x53ab, idBytes(0x1043a770)), uint(0x53ac, pos)));
    const pos = seekHead(0).length + info.length + voidEl.length;
    body = concat(seekHead(pos), info, voidEl, chapters, el(0x1f43b675, new Uint8Array(16)));
  } else {
    body = concat(info, chapters, voidEl, el(0x1f43b675, new Uint8Array(16)));
  }
  // The Segment's size is unknown, as in streamed files.
  return concat(header, idBytes(0x18538067), UNKNOWN_SIZE, body);
}

export const mkvWithChapters = (chapters: SampleChapter[], opts: { viaSeekHead?: boolean; padding?: number } = {}) =>
  mkvWithEditions([{ chapters, isDefault: true }], opts);

const box = (type: string, ...body: Uint8Array[]) => {
  const data = concat(...body);
  const b = new Uint8Array(8);
  new DataView(b.buffer).setUint32(0, data.length + 8);
  b.set(enc.encode(type), 4);
  return concat(b, data);
};

export function mp4WithChapters(chapters: { name: string; start: number }[], opts: { version?: 0 | 1; mdatBytes?: number; largeMdat?: boolean } = {}): Uint8Array {
  const version = opts.version ?? 1;
  const entries = chapters.map((c) => {
    const name = enc.encode(c.name);
    const t = new Uint8Array(9);
    new DataView(t.buffer).setBigUint64(0, BigInt(Math.round(c.start * 1e7)));
    t[8] = name.length;
    return concat(t, name);
  });
  const chpl = box("chpl", Uint8Array.from([version, 0, 0, 0]), version >= 1 ? new Uint8Array(4) : new Uint8Array(0),
    Uint8Array.of(chapters.length), ...entries);
  const moov = box("moov", box("mvhd", new Uint8Array(100)), box("trak", new Uint8Array(64)), box("udta", chpl));
  const payload = new Uint8Array(opts.mdatBytes ?? 1024);
  let mdat: Uint8Array;
  if (opts.largeMdat) {
    const h = new Uint8Array(16);
    const v = new DataView(h.buffer);
    v.setUint32(0, 1);
    h.set(enc.encode("mdat"), 4);
    v.setBigUint64(8, BigInt(16 + payload.length));
    mdat = concat(h, payload);
  } else mdat = box("mdat", payload);
  return concat(box("ftyp", enc.encode("isom"), new Uint8Array(8)), mdat, moov);
}

export function servingFetch(url: string, bytes: Uint8Array, opts: { ignoreRange?: boolean } = {}) {
  const requests: string[] = [];
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const range = new Headers(init?.headers).get("Range") ?? "";
    requests.push(range);
    if (String(input) !== url) return new Response("Not found", { status: 404 });
    const m = /^bytes=(\d+)-(\d+)$/.exec(range);
    if (opts.ignoreRange || !m) return new Response(bytes as Uint8Array<ArrayBuffer>, { status: 200 });
    const [a, b] = [Number(m[1]), Math.min(Number(m[2]), bytes.length - 1)];
    return new Response(bytes.slice(a, b + 1) as Uint8Array<ArrayBuffer>, { status: 206, headers: { "content-range": `bytes ${a}-${b}/${bytes.length}` } });
  }) as typeof fetch & { requests: string[] };
  f.requests = requests;
  return f;
}

export type { FileChapter };
```

- [ ] **Step 2: Failing tests.**

```ts
// ebml.test.ts
import { describe, expect, it } from "vitest";
import { children, readHeader, readUint } from "./ebml";

describe("EBML", () => {
  it("reads IDs with their marker and sizes without it", () => {
    const b = Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 0x84, 1, 2, 3, 4]);
    expect(readHeader(b, 0)).toEqual({ id: 0x1a45dfa3, headerStart: 0, dataStart: 5, size: 4, end: 9 });
    expect(readUint(b, 5, 4)).toBe(0x01020304);
  });
  it("reads an 8-byte size and an unknown size", () => {
    expect(readHeader(Uint8Array.from([0xb6, 0x01, 0, 0, 0, 0, 0, 0, 3]), 0)?.size).toBe(3);
    expect(readHeader(Uint8Array.from([0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]), 0))
      .toMatchObject({ id: 0x18538067, size: undefined, end: undefined });
    expect(readHeader(Uint8Array.from([0xb6, 0xff]), 0)).toMatchObject({ size: undefined });
  });
  it("refuses a zero byte and a header cut off", () => {
    expect(readHeader(Uint8Array.from([0x00, 0x81]), 0)).toBeUndefined();
    expect(readHeader(Uint8Array.from([0x1a, 0x45]), 0)).toBeUndefined();
  });
  it("walks children and stops at the buffer's end", () => {
    const b = Uint8Array.from([0x91, 0x81, 5, 0x92, 0x81, 6, 0x80, 0x88, 1]);
    expect([...children(b, 0, b.length)].map((e) => e.id)).toEqual([0x91, 0x92, 0x80]);
  });
});
```

```ts
// mkv.test.ts
import { describe, expect, it } from "vitest";
import { mkvChapters } from "./mkv";
import { rangeReader } from "./rangeReader";
import { mkvWithChapters, mkvWithEditions, servingFetch } from "./sampleFiles";

const URL = "https://dl.example/v.mkv";
const read = (bytes: Uint8Array) => rangeReader(URL, servingFetch(URL, bytes));
const four = [{ name: "Intro", start: 20, end: 50 }, { name: "Part 1", start: 50 }, { name: "Part 2", start: 200 }, { name: "Credits", start: 380, end: 420 }];

describe("Matroska chapters", () => {
  it("reads Chapters inside the first 64 KiB", async () => {
    const chapters = await mkvChapters(read(mkvWithChapters(four)));
    expect(chapters).toEqual([{ name: "Intro", start: 20, end: 50 }, { name: "Part 1", start: 50 }, { name: "Part 2", start: 200 }, { name: "Credits", start: 380, end: 420 }]);
  });
  it("follows the SeekHead to Chapters past the head, reading only what it needs", async () => {
    const bytes = mkvWithChapters(four, { viaSeekHead: true, padding: 200_000 });
    const fetch = servingFetch(URL, bytes);
    expect((await mkvChapters(rangeReader(URL, fetch))).map((c) => c.name)).toEqual(["Intro", "Part 1", "Part 2", "Credits"]);
    expect(fetch.requests).toHaveLength(3);
    expect(fetch.requests[0]).toBe("bytes=0-65535");
  });
  it("uses the default edition and skips hidden and ordered ones and hidden chapters", async () => {
    const bytes = mkvWithEditions([
      { chapters: [{ name: "Ordered", start: 0 }], ordered: true, isDefault: true },
      { chapters: [{ name: "Hidden", start: 0 }], hidden: true },
      { chapters: [{ name: "First", start: 0 }] },
      { chapters: [{ name: "Default", start: 1 }, { name: "Secret", start: 2, hidden: true }], isDefault: true },
    ]);
    expect((await mkvChapters(read(bytes))).map((c) => c.name)).toEqual(["Default"]);
  });
  it("gives none without Chapters and without a SeekHead entry", async () => {
    expect(await mkvChapters(read(mkvWithEditions([])))).toEqual([]);
  });
  it("rejects what isn't Matroska", async () => {
    await expect(mkvChapters(read(new Uint8Array(100)))).rejects.toThrow();
  });
});
```

```ts
// mp4.test.ts
import { describe, expect, it } from "vitest";
import { mp4Chapters } from "./mp4";
import { rangeReader } from "./rangeReader";
import { mp4WithChapters, servingFetch } from "./sampleFiles";

const URL = "https://dl.example/v.mp4";
const marks = [{ name: "Opening", start: 0 }, { name: "Story", start: 90.5 }, { name: "End Credits", start: 2400 }];

describe("MP4 chapters (Nero chpl)", () => {
  it.each([0, 1] as const)("reads version %d", async (version) => {
    const chapters = await mp4Chapters(rangeReader(URL, servingFetch(URL, mp4WithChapters(marks, { version }))));
    expect(chapters).toEqual([{ name: "Opening", start: 0 }, { name: "Story", start: 90.5 }, { name: "End Credits", start: 2400 }]);
  });
  it("skips a large mdat by its 64-bit size without reading it", async () => {
    const fetch = servingFetch(URL, mp4WithChapters(marks, { largeMdat: true, mdatBytes: 300_000 }));
    expect(await mp4Chapters(rangeReader(URL, fetch))).toHaveLength(3);
    expect(fetch.requests.every((r) => { const [a, b] = r.slice(6).split("-").map(Number); return b - a < 1_048_576; })).toBe(true);
  });
  it("gives none without a chpl box", async () => {
    const bytes = mp4WithChapters([]);
    expect(await mp4Chapters(rangeReader(URL, servingFetch(URL, bytes)))).toEqual([]);
  });
});
```

```ts
// rangeReader.test.ts
import { describe, expect, it } from "vitest";
import { RangeRefused, rangeReader } from "./rangeReader";
import { servingFetch } from "./sampleFiles";

describe("rangeReader", () => {
  it("reads the bytes asked for", async () => {
    const read = rangeReader("u", servingFetch("u", Uint8Array.from([0, 1, 2, 3, 4, 5])));
    expect([...(await read(2, 3))]).toEqual([2, 3, 4]);
  });
  it("refuses a host that ignores Range", async () => {
    await expect(rangeReader("u", servingFetch("u", new Uint8Array(10), { ignoreRange: true }))(0, 4)).rejects.toBeInstanceOf(RangeRefused);
  });
  it("refuses an error status", async () => {
    await expect(rangeReader("u", servingFetch("other", new Uint8Array(10)))(0, 4)).rejects.toBeInstanceOf(RangeRefused);
  });
});
```

```ts
// index.test.ts
import { beforeEach, describe, expect, it } from "vitest";
import { memoryLocalStorage } from "../../testStorage";
import { CHAPTER_CACHE_FILES, cachedChapters, clearChapters, containerOf, fileChapters, toMarks } from "./index";
import { mkvWithChapters, servingFetch } from "./sampleFiles";

beforeEach(() => { memoryLocalStorage(); });

describe("file chapters", () => {
  it("knows the containers it reads", () => {
    expect(containerOf("Show.S01E01.mkv")).toBe("mkv");
    expect(containerOf("a.webm")).toBe("mkv");
    expect(containerOf("Movie.MP4")).toBe("mp4");
    expect(containerOf("a.m4v")).toBe("mp4");
    expect(containerOf("a.avi")).toBeUndefined();
    expect(containerOf("noext", "video/x-matroska")).toBe("mkv");
  });
  it("turns chapters into marks with lengths", () => {
    expect(toMarks([{ name: "A", start: 0, end: 30 }, { name: "B", start: 30 }, { name: "C", start: 100 }], 400))
      .toEqual([{ name: "A", start: 0, duration: 30 }, { name: "B", start: 30, duration: 70 }, { name: "C", start: 100, duration: 300 }]);
    expect(toMarks([{ name: "C", start: 100 }])).toEqual([{ name: "C", start: 100, duration: 0 }]);
  });
  it("reads once and caches; [] for a container it doesn't read", async () => {
    const fetch = servingFetch("u", mkvWithChapters([{ name: "Intro", start: 0, end: 30 }]));
    const file = { id: 7, name: "x.mkv" };
    expect(await fileChapters(file, async () => "u", fetch, 1)).toHaveLength(1);
    expect(await fileChapters(file, async () => { throw new Error("not asked"); }, fetch, 2)).toHaveLength(1);
    expect(await fileChapters({ id: 8, name: "x.avi" }, async () => { throw new Error("not asked"); })).toEqual([]);
    expect(cachedChapters(8)).toEqual([]);
  });
  it("doesn't cache a failure", async () => {
    await expect(fileChapters({ id: 9, name: "x.mkv" }, async () => "u", servingFetch("u", new Uint8Array(0), { ignoreRange: true }))).rejects.toThrow();
    expect(cachedChapters(9)).toBeUndefined();
  });
  it("keeps the newest 200 files and forgets them all at sign-out", async () => {
    for (let id = 1; id <= CHAPTER_CACHE_FILES + 1; id++) await fileChapters({ id, name: "x.avi" }, async () => "u", undefined, id);
    expect(cachedChapters(1)).toBeUndefined();
    expect(cachedChapters(CHAPTER_CACHE_FILES + 1)).toEqual([]);
    clearChapters();
    expect(cachedChapters(CHAPTER_CACHE_FILES + 1)).toBeUndefined();
  });
});
```

- [ ] **Step 3: Run** `npx vitest run src/lib/player/chapters`. Expected: FAIL (modules missing).
- [ ] **Step 4: Implement.**

```ts
// rangeReader.ts
/** HTTP Range reads of a file. Anything but 206 Partial Content is refused (and the download aborted at once), so
 * a host that ignores Range never streams a whole video. */
export type RangeRead = (offset: number, length: number) => Promise<Uint8Array>;
export class RangeRefused extends Error {}

export function rangeReader(url: string, fetchImpl: typeof fetch = fetch, timeoutMs = 8000): RangeRead {
  return async (offset, length) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, { headers: { Range: `bytes=${offset}-${offset + length - 1}` }, signal: controller.signal });
      if (response.status !== 206) {
        controller.abort();
        throw new RangeRefused(`HTTP ${response.status}`);
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      return bytes.length > length ? bytes.subarray(0, length) : bytes;
    } finally {
      clearTimeout(timer);
    }
  };
}
```

```ts
// ebml.ts
/** Just enough EBML (Matroska's encoding) to find chapters: element headers, unsigned ints, UTF-8 strings. */
export interface EbmlElement { id: number; headerStart: number; dataStart: number; size: number | undefined; end: number | undefined }

const vintLength = (first: number) => Math.clz32(first) - 23; // 0x80 → 1 … 0x01 → 8

export function readHeader(b: Uint8Array, at: number): EbmlElement | undefined {
  const first = b[at];
  if (first === undefined || first === 0) return undefined;
  const idLength = vintLength(first);
  if (idLength > 4 || at + idLength > b.length) return undefined;
  let id = 0;
  for (let i = 0; i < idLength; i++) id = id * 256 + b[at + i];
  const sizeAt = at + idLength;
  const sizeFirst = b[sizeAt];
  if (sizeFirst === undefined || sizeFirst === 0) return undefined;
  const sizeLength = vintLength(sizeFirst);
  if (sizeAt + sizeLength > b.length) return undefined;
  const mask = 0xff >> sizeLength;
  let value = sizeFirst & mask;
  let allOnes = value === mask;
  for (let i = 1; i < sizeLength; i++) {
    const byte = b[sizeAt + i];
    value = value * 256 + byte;
    if (byte !== 0xff) allOnes = false;
  }
  const size = allOnes || !Number.isSafeInteger(value) ? undefined : value;
  const dataStart = sizeAt + sizeLength;
  return { id, headerStart: at, dataStart, size, end: size === undefined ? undefined : dataStart + size };
}

/** The elements in [start, end) of `b`, stopping at a header cut off by the buffer or an unknown size (yielded). */
export function* children(b: Uint8Array, start: number, end: number): Generator<EbmlElement> {
  let at = start;
  while (at < end) {
    const el = readHeader(b, at);
    if (!el) return;
    yield el;
    if (el.end === undefined) return;
    at = el.end;
  }
}

export function readUint(b: Uint8Array, start: number, size: number): number {
  let v = 0;
  for (let i = 0; i < size && start + i < b.length; i++) v = v * 256 + b[start + i];
  return v;
}

const decoder = new TextDecoder();
export const readUtf8 = (b: Uint8Array, start: number, size: number) => decoder.decode(b.subarray(start, start + size)).replace(/\0+$/, "");
```

```ts
// mkv.ts
import { children, readHeader, readUint, readUtf8, type EbmlElement } from "./ebml";
import type { RangeRead } from "./rangeReader";

export interface FileChapter { name: string; start: number; end?: number }
export class BadFile extends Error {}
export const MKV_HEAD_BYTES = 65_536, MAX_CHAPTERS_BYTES = 1_048_576;

const ID = {
  EBML: 0x1a45dfa3, Segment: 0x18538067, SeekHead: 0x114d9b74, Seek: 0x4dbb, SeekID: 0x53ab, SeekPosition: 0x53ac,
  Chapters: 0x1043a770, Cluster: 0x1f43b675, EditionEntry: 0x45b9, EditionFlagHidden: 0x45bd, EditionFlagDefault: 0x45db,
  EditionFlagOrdered: 0x45dd, ChapterAtom: 0xb6, ChapterTimeStart: 0x91, ChapterTimeEnd: 0x92, ChapterFlagHidden: 0x98,
  ChapterFlagEnabled: 0x4598, ChapterDisplay: 0x80, ChapString: 0x85,
} as const;

const within = (b: Uint8Array, el: EbmlElement) => el.end !== undefined && el.end <= b.length;
const flag = (b: Uint8Array, parent: EbmlElement, id: number, fallback: number) => {
  for (const c of children(b, parent.dataStart, parent.end!)) if (c.id === id && c.size !== undefined) return readUint(b, c.dataStart, c.size);
  return fallback;
};

function atom(b: Uint8Array, el: EbmlElement): FileChapter | undefined {
  let start: number | undefined, end: number | undefined, name = "";
  let hidden = 0, enabled = 1;
  for (const c of children(b, el.dataStart, el.end!)) {
    if (c.size === undefined) continue;
    if (c.id === ID.ChapterTimeStart) start = readUint(b, c.dataStart, c.size) / 1e9;
    else if (c.id === ID.ChapterTimeEnd) end = readUint(b, c.dataStart, c.size) / 1e9;
    else if (c.id === ID.ChapterFlagHidden) hidden = readUint(b, c.dataStart, c.size);
    else if (c.id === ID.ChapterFlagEnabled) enabled = readUint(b, c.dataStart, c.size);
    else if (c.id === ID.ChapterDisplay && !name) {
      for (const d of children(b, c.dataStart, c.end!)) if (d.id === ID.ChapString && d.size !== undefined) { name = readUtf8(b, d.dataStart, d.size); break; }
    }
  }
  if (start === undefined || hidden || !enabled) return undefined;
  return end !== undefined && end > start ? { name, start, end } : { name, start };
}

/** The chapters of a Chapters element's body: the default edition (else the first), not hidden, not ordered; its
 * top-level chapters that aren't hidden or disabled, by start. */
export function parseMkvChapters(b: Uint8Array, start: number, end: number): FileChapter[] {
  const editions = [...children(b, start, end)]
    .filter((e) => e.id === ID.EditionEntry && within(b, e))
    .filter((e) => !flag(b, e, ID.EditionFlagHidden, 0) && !flag(b, e, ID.EditionFlagOrdered, 0));
  const edition = editions.find((e) => flag(b, e, ID.EditionFlagDefault, 0)) ?? editions[0];
  if (!edition) return [];
  return [...children(b, edition.dataStart, edition.end!)]
    .filter((c) => c.id === ID.ChapterAtom && within(b, c))
    .map((c) => atom(b, c))
    .filter((c): c is FileChapter => c !== undefined)
    .sort((x, y) => x.start - y.start);
}

function seekPosition(b: Uint8Array, seekHead: EbmlElement, wanted: number): number | undefined {
  for (const seek of children(b, seekHead.dataStart, seekHead.end!)) {
    if (seek.id !== ID.Seek || !within(b, seek)) continue;
    let id: number | undefined, position: number | undefined;
    for (const c of children(b, seek.dataStart, seek.end!)) {
      if (c.size === undefined) continue;
      if (c.id === ID.SeekID) id = readUint(b, c.dataStart, c.size);
      if (c.id === ID.SeekPosition) position = readUint(b, c.dataStart, c.size);
    }
    if (id === wanted && position !== undefined) return position;
  }
  return undefined;
}

/** Chapters from the first 64 KiB, or from where the SeekHead says they are. Clusters are never scanned. */
export async function mkvChapters(read: RangeRead): Promise<FileChapter[]> {
  const head = await read(0, MKV_HEAD_BYTES);
  const ebml = readHeader(head, 0);
  if (!ebml || ebml.id !== ID.EBML || ebml.end === undefined) throw new BadFile("not Matroska");
  const segment = readHeader(head, ebml.end);
  if (!segment || segment.id !== ID.Segment) throw new BadFile("no Segment");
  let chaptersAt: number | undefined;
  for (const el of children(head, segment.dataStart, segment.end ?? Number.MAX_SAFE_INTEGER)) {
    if (el.id === ID.Cluster) break;
    if (el.id === ID.Chapters && within(head, el)) return parseMkvChapters(head, el.dataStart, el.end!);
    if (el.id === ID.SeekHead && within(head, el)) chaptersAt ??= seekPosition(head, el, ID.Chapters);
  }
  if (chaptersAt === undefined) return [];
  const at = segment.dataStart + chaptersAt;
  const header = readHeader(await read(at, 12), 0);
  if (!header || header.id !== ID.Chapters || header.size === undefined) throw new BadFile("SeekHead points elsewhere");
  if (header.size > MAX_CHAPTERS_BYTES) return [];
  const body = await read(at + header.dataStart, header.size);
  return parseMkvChapters(body, 0, body.length);
}
```

```ts
// mp4.ts
import type { FileChapter } from "./mkv";
import type { RangeRead } from "./rangeReader";

export const MP4_MAX_STEPS = 32, MAX_UDTA_BYTES = 1_048_576;
const decoder = new TextDecoder();

interface Box { type: string; start: number; dataStart: number; end: number | undefined }

function boxAt(b: Uint8Array, offset: number): Box | undefined {
  if (b.length < 8) return undefined;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const size32 = v.getUint32(0);
  const type = decoder.decode(b.subarray(4, 8));
  if (size32 === 1) {
    if (b.length < 16) return undefined;
    const size = Number(v.getBigUint64(8));
    return { type, start: offset, dataStart: offset + 16, end: offset + size };
  }
  if (size32 === 0) return { type, start: offset, dataStart: offset + 8, end: undefined };
  if (size32 < 8) return undefined;
  return { type, start: offset, dataStart: offset + 8, end: offset + size32 };
}

/** Nero chapters: version, flags, 4 more bytes from version 1, a count, then start (100 ns units), length, title. */
export function parseChpl(b: Uint8Array): FileChapter[] {
  if (b.length < 5) return [];
  let p = 4 + (b[0] >= 1 ? 4 : 0);
  const count = b[p++] ?? 0;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const out: FileChapter[] = [];
  for (let i = 0; i < count && p + 9 <= b.length; i++) {
    const start = Number(v.getBigUint64(p)) / 1e7;
    const length = b[p + 8];
    out.push({ name: decoder.decode(b.subarray(p + 9, p + 9 + length)), start });
    p += 9 + length;
  }
  return out.sort((x, y) => x.start - y.start);
}

/** moov → udta → chpl, reading 16-byte headers (at most 32 reads) and udta whole (at most 1 MiB). */
export async function mp4Chapters(read: RangeRead): Promise<FileChapter[]> {
  let steps = 0;
  const find = async (type: string, from: number, to: number | undefined): Promise<Box | undefined> => {
    let at = from;
    while ((to === undefined || at < to) && steps < MP4_MAX_STEPS) {
      steps++;
      const box = boxAt(await read(at, 16), at);
      if (!box) return undefined;
      if (box.type === type) return box;
      if (box.end === undefined) return undefined;
      at = box.end;
    }
    return undefined;
  };
  const moov = await find("moov", 0, undefined);
  if (!moov?.end) return [];
  const udta = await find("udta", moov.dataStart, moov.end);
  if (!udta?.end || udta.end - udta.dataStart > MAX_UDTA_BYTES) return [];
  const body = await read(udta.dataStart, udta.end - udta.dataStart);
  let at = 0;
  while (at + 8 <= body.length) {
    const box = boxAt(body.subarray(at), at);
    if (!box?.end) return [];
    if (box.type === "chpl") return parseChpl(body.subarray(box.dataStart, box.end));
    at = box.end;
  }
  return [];
}
```

```ts
// index.ts
import { keys, readJSON, writeJSON } from "../../storage";
import type { ChapterMark } from "../markers";
import { mkvChapters, type FileChapter } from "./mkv";
import { mp4Chapters } from "./mp4";
import { rangeReader } from "./rangeReader";

export type { FileChapter };
export type Container = "mkv" | "mp4";
export const CHAPTER_CACHE_FILES = 200;
type Cache = Record<string, { at: number; chapters: FileChapter[] }>;

export function containerOf(name: string, contentType?: string): Container | undefined {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  if (ext === "mkv" || ext === "webm") return "mkv";
  if (ext === "mp4" || ext === "m4v" || ext === "mov") return "mp4";
  if (contentType === "video/x-matroska" || contentType === "video/webm") return "mkv";
  if (contentType === "video/mp4" || contentType === "video/quicktime") return "mp4";
  return undefined;
}

export function toMarks(chapters: FileChapter[], duration?: number): ChapterMark[] {
  const sorted = [...chapters].sort((a, b) => a.start - b.start);
  return sorted.map((c, i) => {
    const end = c.end ?? sorted[i + 1]?.start ?? (duration !== undefined && Number.isFinite(duration) && duration > c.start ? duration : undefined);
    return { name: c.name, start: c.start, duration: end !== undefined && end > c.start ? end - c.start : 0 };
  });
}

const load = () => readJSON<Cache>(keys.chapters, {});

export function cachedChapters(fileID: number): FileChapter[] | undefined {
  const cache = load();
  return Object.prototype.hasOwnProperty.call(cache, String(fileID)) ? cache[fileID].chapters : undefined;
}

function store(fileID: number, chapters: FileChapter[], now: number) {
  const cache = load();
  cache[fileID] = { at: now, chapters };
  const kept = Object.entries(cache).sort((a, b) => b[1].at - a[1].at).slice(0, CHAPTER_CACHE_FILES);
  writeJSON(keys.chapters, Object.fromEntries(kept));
}

export async function fileChapters(file: { id: number; name: string; contentType?: string }, originalURL: () => Promise<string>,
  fetchImpl: typeof fetch = fetch, now = Date.now()): Promise<FileChapter[]> {
  const known = cachedChapters(file.id);
  if (known) return known;
  const container = containerOf(file.name, file.contentType);
  let chapters: FileChapter[] = [];
  if (container) {
    const read = rangeReader(await originalURL(), fetchImpl);
    chapters = container === "mkv" ? await mkvChapters(read) : await mp4Chapters(read);
  }
  store(file.id, chapters, now);
  return chapters;
}

export const clearChapters = () => writeJSON(keys.chapters, {});
```

`clearChapters` writes an empty cache rather than removing the key, so `readJSON` never sees a `null`.

```ts
// markers.ts
/** What intro and credits detection read: chapters of the video, the intro range found, and a media server's
 * markers (part 5: Plex, Jellyfin; put.io has none). */
export interface ChapterMark { name: string; start: number; duration: number }
export interface IntroRange { start: number; end: number; source: "server" | "chapter" | "database" }
export interface MarkerSource {
  readonly canHaveMarkers: boolean;
  introRange(itemID: string): Promise<{ start: number; end: number } | undefined>;
  creditsStart(itemID: string): Promise<number | undefined>;
}
```

  In `storage.ts` add `chapters: "pc.chapters.v1",` to `keys`. In `signOut.ts`, `forgetAccount()` calls
  `clearChapters()` after `clearPerson()`. Add one assertion to `signOut.test.ts` (in the test that checks what
  `forgetAccount` clears): `pc.chapters.v1` is gone afterwards.
- [ ] **Step 5: Run** `npx vitest run src/lib/player/chapters src/lib/signOut.test.ts`. Expected: PASS.
- [ ] **Step 6: Checks.** Run the four checks, then restore `tsconfig.tsbuildinfo`. Nothing imports `chapters/`
  from the first-load code yet, so the chunk is unchanged.
- [ ] **Step 7: Commit.** `git add -A src && git commit -m "Chapters from the original file: Matroska and MP4 by Range reads, cached"`.

---

### Task 4: Credits in layers and native's watched point

**Files:**
- Create: `src/lib/player/fold.ts`, `credits.ts`, `creditsMemory.ts`, `creditsTracker.ts`, a test for each of the last three
- Modify:
  - `src/lib/watched.ts` and `watched.test.ts`;
  - `src/components/player/nextUp.ts` and its test (if none, create `nextUp.test.ts`);
  - `src/lib/positionSync.ts` and `positionSync.test.ts`;
  - `src/lib/storage.ts` (`creditsSamples: "pc.creditsSamples.v1"`);
  - `src/pages/Player.tsx`;
  - any test that assumed the 95% rule.
- Port: `Credits.swift`, `CreditsMemory.swift` (with `CreditsLearning`), `CreditsTracker.swift`,
  `Watched.swift`, `NextUp.creditsLength`; tests `CreditsTests.swift`, `CreditsMemoryTests.swift`,
  `CreditsTrackerTests.swift`, `WatchedTests.swift`.

**Interfaces:**
- Consumes: `ChapterMark`, `MarkerSource` (Task 3); `readJSON`, `writeJSON`, `keys`.
- Produces:

```ts
// watched.ts
export function creditsLength(duration: number, isEpisode?: boolean): number;
export function isPlausibleCredits(start: number, duration: number): boolean;
export const WATCHED_CREDITS_SHARE = 0.8;
export function watchedThreshold(duration: number, creditsStart?: number): number;           // Infinity when unknown
export const reachedWatched: (position: number, duration: number | undefined, creditsStart?: number) => boolean;

// credits.ts
export type CreditsSource = "server" | "chapter" | "learned" | "estimate";
export interface CreditsStart { seconds: number; source: CreditsSource }
export interface CreditsHints { serverStart?: number; chapters: ChapterMark[]; learnedLength?: number; isEpisode: boolean }
export const MAXIMUM_LEARNED = 180;
export { isPlausibleCredits } from "../watched";
export const watchedFrom: (start: CreditsStart | undefined) => number | undefined;     // never the estimate
export function creditsStart(duration: number, hints: CreditsHints): CreditsStart | undefined;
export function chapterCreditsStart(chapters: ChapterMark[], duration: number, isEpisode?: boolean): number | undefined;
export function isCreditsName(name: string): boolean;
export function creditsSample(p: { position: number; duration: number; playStartedAt: number; credits: CreditsStart | undefined;
  pressedNext: boolean; choseWatchCredits: boolean; isEpisode: boolean }): number | undefined;

// creditsMemory.ts
export function learnedLength(showTMDBID: number): number | undefined;
export function recordCreditsSample(showTMDBID: number, position: number, duration: number): void;

// creditsTracker.ts
export const MARKER_WAIT_MS = 5000;
export class CreditsTracker {
  constructor(now?: () => number);
  resolutions: number;
  start(p: { source?: MarkerSource; itemID?: string; learned?: number; isEpisode: boolean }): void;
  readonly isHolding: boolean;
  inCredits(position: number, start: CreditsStart): boolean;
  resolve(duration: number, chapters: ChapterMark[]): CreditsStart | undefined;
  watchCreditsChosen(): void;
  learn(p: { position: number; duration: number; chapters: ChapterMark[]; playStartedAt: number; pressedNext: boolean }): number | undefined;
  cancel(): void;
  settled(): Promise<void>;
}

// nextUp.ts
export function nextUpCardState(position: number, duration: number, ended: boolean, creditsDismissed: boolean,
  creditsStart?: number, holding?: boolean): NextUpCardState;

// positionSync.ts
save(putio, fileID, position, duration?, creditsStart?): Promise<void>;
```

- [ ] **Step 1: Failing tests.** Replace the threshold block of `src/lib/watched.test.ts` (its 300 → 280,
  1320 → 1254 and 7200 → 6840 cases) with:

```ts
describe("watched point (native Watched.threshold)", () => {
  it.each([[300, 270], [1320, 1188], [3600, 3240], [7200, 6600], [120, 100]])("%d s → %d s", (duration, point) => {
    expect(watchedThreshold(duration)).toBe(point);
  });
  it("49 of 52 minutes is watched", () => {
    expect(reachedWatched(49 * 60, 52 * 60)).toBe(true);
  });
  it.each([[6480, 6480], [3000, 6600], [7198, 6600], [6900, 6600], [4320, 6600], [5759, 6600], [5760, 5760], [6120, 6120]])(
    "a credits start at %d on 7200 → %d", (start, point) => {
      expect(watchedThreshold(7200, start)).toBe(point);
    });
  it("unknown length is never watched", () => {
    expect(watchedThreshold(0)).toBe(Infinity);
    expect(reachedWatched(100, undefined)).toBe(false);
  });
  it("episode estimate", () => {
    expect(creditsLength(1500, true)).toBe(52.5);
    expect(creditsLength(600, true)).toBe(30);
    expect(creditsLength(3600, true)).toBe(90);
    expect(creditsLength(1320)).toBe(33);
  });
});
```

`credits.test.ts` ports `CreditsTests.swift` case for case. At least these are required (`m` builds a mark):

```ts
import { describe, expect, it } from "vitest";
import { chapterCreditsStart, creditsSample, creditsStart, isCreditsName, watchedFrom } from "./credits";

const m = (name: string, start: number, duration: number) => ({ name, start, duration });

describe("credits names", () => {
  it.each(["Credits", "End Credits", "Closing credits", "End Titles", "Générique", "Abspann", "Créditos", "Titoli di coda",
    "Aftiteling", "Napisy końcowe", "Титры", "Ending", "The Outro", "Chapter 12: Credits"])("%s is the credits", (n) => {
    expect(isCreditsName(n)).toBe(true);
  });
  it.each(["Opening Credits", "Intro", "Post-Credits Scene", "Mid-credits", "After Credits", "Stinger", "A Happy Ending", "Outro Song", "Part 3"])(
    "%s isn't", (n) => {
      expect(isCreditsName(n)).toBe(false);
    });
});

describe("credits start", () => {
  const D = 2400;
  it("a plausible server marker wins", () => {
    expect(creditsStart(D, { serverStart: 2300, chapters: [m("Credits", 2250, 150)], isEpisode: true })).toEqual({ seconds: 2300, source: "server" });
  });
  it("an implausible marker falls through to the chapter", () => {
    expect(creditsStart(D, { serverStart: 100, chapters: [m("Credits", 2250, 150)], isEpisode: true })).toEqual({ seconds: 2250, source: "chapter" });
  });
  it("a named chapter before half isn't the credits", () => {
    expect(chapterCreditsStart([m("Credits", 600, 60)], D)).toBeUndefined();
  });
  it("a short last chapter among uneven ones", () => {
    const chapters = [m("A", 0, 500), m("B", 500, 900), m("C", 1400, 880), m("D", 2280, 120)];
    expect(chapterCreditsStart(chapters, D, true)).toBe(2280);
    expect(chapterCreditsStart(chapters.slice(1), D, true)).toBeUndefined();
  });
  it("evenly spaced automatic chapters don't count", () => {
    const even = [m("1", 0, 600), m("2", 600, 600), m("3", 1200, 600), m("4", 2280, 120)];
    expect(chapterCreditsStart(even, D, true)).toBeUndefined();
  });
  it("an episode's last chapter over 3 minutes is its last act", () => {
    expect(chapterCreditsStart([m("A", 0, 500), m("B", 500, 900), m("C", 1400, 600), m("D", 2040, 200)], D, true)).toBeUndefined();
  });
  it("learned timing, at most 180 s", () => {
    expect(creditsStart(D, { chapters: [], learnedLength: 70, isEpisode: true })).toEqual({ seconds: 2330, source: "learned" });
    expect(creditsStart(D, { chapters: [], learnedLength: 200, isEpisode: true })?.source).toBe("estimate");
  });
  it("the estimate, which never counts towards watched", () => {
    const start = creditsStart(D, { chapters: [], isEpisode: true });
    expect(start).toEqual({ seconds: 2316, source: "estimate" });
    expect(watchedFrom(start)).toBeUndefined();
    expect(creditsStart(0, { chapters: [], isEpisode: true })).toBeUndefined();
  });
});

describe("what a play teaches", () => {
  const base = { duration: 2400, playStartedAt: 0, pressedNext: false, choseWatchCredits: false, isEpisode: true };
  const est = { seconds: 2316, source: "estimate" as const };
  it("a close before the card teaches", () => {
    expect(creditsSample({ ...base, position: 2290, credits: est })).toBe(2290);
  });
  it("a close within 15 s after the card's start teaches nothing", () => {
    expect(creditsSample({ ...base, position: 2320, credits: est })).toBeUndefined();
    expect(creditsSample({ ...base, position: 2332, credits: est })).toBe(2332);
  });
  it("Next pressed while the card shows teaches nothing; before it, it does", () => {
    expect(creditsSample({ ...base, position: 2320, credits: est, pressedNext: true })).toBeUndefined();
    expect(creditsSample({ ...base, position: 2300, credits: est, pressedNext: true })).toBe(2300);
  });
  it("movies, Watch Credits, chapter starts and a resume-and-close teach nothing", () => {
    expect(creditsSample({ ...base, position: 2290, credits: est, isEpisode: false })).toBeUndefined();
    expect(creditsSample({ ...base, position: 2290, credits: est, choseWatchCredits: true })).toBeUndefined();
    expect(creditsSample({ ...base, position: 2290, credits: { seconds: 2300, source: "chapter" } })).toBeUndefined();
    expect(creditsSample({ ...base, position: 2290, credits: est, playStartedAt: 2287 })).toBeUndefined();
  });
});
```

`creditsMemory.test.ts`:

```ts
import { beforeEach, describe, expect, it } from "vitest";
import { memoryLocalStorage } from "../testStorage";
import { learnedLength, recordCreditsSample } from "./creditsMemory";

beforeEach(() => { memoryLocalStorage(); });

describe("credits memory", () => {
  it("needs two samples and gives their median", () => {
    recordCreditsSample(1, 2330, 2400);
    expect(learnedLength(1)).toBeUndefined();
    recordCreditsSample(1, 2310, 2400);
    expect(learnedLength(1)).toBe(80);
    recordCreditsSample(1, 2340, 2400);
    expect(learnedLength(1)).toBe(70);
  });
  it("keeps only stops 10 s to min(5%, 150 s) before the end", () => {
    recordCreditsSample(2, 2395, 2400);
    recordCreditsSample(2, 2200, 2400);
    recordCreditsSample(2, 6900, 7200);
    expect(learnedLength(2)).toBeUndefined();
  });
  it("keeps the last six per show", () => {
    for (const p of [2390, 2390, 2300, 2300, 2300, 2300, 2300]) recordCreditsSample(3, p, 2400);
    expect(learnedLength(3)).toBe(100);
  });
});
```

`creditsTracker.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { CreditsTracker, MARKER_WAIT_MS } from "./creditsTracker";
import type { ChapterMark, MarkerSource } from "./markers";

const source = (answer: number | undefined, gate?: Promise<void>): MarkerSource => ({
  canHaveMarkers: true,
  introRange: async () => undefined,
  creditsStart: async () => { await gate; return answer; },
});

describe("credits tracker", () => {
  it("without a source: no hold, the estimate", () => {
    const t = new CreditsTracker(() => 0);
    t.start({ isEpisode: true });
    expect(t.isHolding).toBe(false);
    expect(t.resolve(2400, [])).toEqual({ seconds: 2316, source: "estimate" });
  });
  it("learned timing from the start", () => {
    const t = new CreditsTracker(() => 0);
    t.start({ isEpisode: true, learned: 70 });
    expect(t.resolve(2400, [])?.source).toBe("learned");
  });
  it("holds up to 5 s from the first tick with a running time while the server is asked", async () => {
    let now = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const t = new CreditsTracker(() => now);
    t.start({ source: source(2300, gate), itemID: "x", isEpisode: true });
    expect(t.isHolding).toBe(true);
    t.resolve(2400, []);
    now = MARKER_WAIT_MS - 1;
    expect(t.isHolding).toBe(true);
    now = MARKER_WAIT_MS;
    expect(t.isHolding).toBe(false);
    release();
    await t.settled();
    expect(t.resolve(2400, [])).toEqual({ seconds: 2300, source: "server" });
  });
  it("resolving the same again is cheap", () => {
    const none: ChapterMark[] = [];
    const t = new CreditsTracker(() => 0);
    t.start({ isEpisode: true });
    t.resolve(2400, none);
    const n = t.resolutions;
    for (let i = 0; i < 5; i++) t.resolve(2400, none);
    expect(t.resolutions).toBe(n);
  });
  it("one lesson per play; Watch Credits teaches nothing", () => {
    const t = new CreditsTracker(() => 0);
    t.start({ isEpisode: true });
    expect(t.learn({ position: 2290, duration: 2400, chapters: [], playStartedAt: 0, pressedNext: true })).toBe(2290);
    expect(t.learn({ position: 2290, duration: 2400, chapters: [], playStartedAt: 0, pressedNext: false })).toBeUndefined();
    const w = new CreditsTracker(() => 0);
    w.start({ isEpisode: true });
    w.watchCreditsChosen();
    expect(w.learn({ position: 2290, duration: 2400, chapters: [], playStartedAt: 0, pressedNext: false })).toBeUndefined();
  });
  it("an answer after cancel changes nothing", async () => {
    const t = new CreditsTracker(() => 0);
    t.start({ source: source(2300), itemID: "x", isEpisode: true });
    t.cancel();
    await t.settled();
    expect(t.resolve(2400, [])?.source).toBe("estimate");
  });
});
```

`nextUp.test.ts` (add to the existing describe, or create it):

```ts
import { describe, expect, it } from "vitest";
import { nextUpCardState } from "./nextUp";

describe("Next Episode card", () => {
  it("shows from the credits start", () => {
    expect(nextUpCardState(2279, 2400, false, false, 2280)).toBe("hidden");
    expect(nextUpCardState(2280, 2400, false, false, 2280)).toBe("credits");
    expect(nextUpCardState(2280, 2400, false, true, 2280)).toBe("hidden");
    expect(nextUpCardState(2399, 2400, false, false, 2280)).toBe("end");
  });
  it("waits while the server is asked", () => {
    expect(nextUpCardState(2300, 2400, false, false, 2280, true)).toBe("hidden");
  });
  it("without a start: the movie estimate as before", () => {
    expect(nextUpCardState(1320 - 33, 1320, false, false)).toBe("credits");
    expect(nextUpCardState(1320 - 34, 1320, false, false)).toBe("hidden");
  });
});
```

`positionSync.test.ts`: add a case where `save(putio, id, 6480, 7200, 6480)` finishes (`resetStartFrom` is
called), while `save(putio, id, 6480, 7200)` without a credits start saves 6480. Follow the file's existing
fakes.

- [ ] **Step 2: Run** `npx vitest run src/lib/watched.test.ts src/lib/player src/components/player/nextUp.test.ts src/lib/positionSync.test.ts`.
  Expected: FAIL.
- [ ] **Step 3: Implement.**

```ts
// watched.ts (replace creditsLength, watchedThreshold, reachedWatched; the rest stays)
/** Seconds before the end the credits are assumed to start (native NextUp.creditsLength). Movies: 2.5%, 20–60 s.
 * Episodes: 3.5%, 30–90 s. */
export function creditsLength(duration: number, isEpisode = false): number {
  if (!Number.isFinite(duration) || duration <= 0) return 0;
  if (isEpisode) return Math.min(90, Math.max(30, (duration * 35) / 1000));
  return Math.min(60, Math.max(20, duration * 0.025));
}

/** A credits start between half the running time and 5 s before the end. */
export function isPlausibleCredits(start: number, duration: number): boolean {
  if (!Number.isFinite(start) || !Number.isFinite(duration) || duration <= 0) return false;
  return start >= duration * 0.5 && start <= duration - 5;
}

export const WATCHED_CREDITS_SHARE = 0.8;

/** Where a video becomes watched (native Watched.threshold): its last 10%, at most its last 10 minutes, never less
 * than a short video's credits; a found credits start (never the estimate) at 80% or later lowers it. */
export function watchedThreshold(duration: number, creditsStart?: number): number {
  if (!Number.isFinite(duration) || duration <= 0) return Infinity;
  const usual = duration - Math.max(creditsLength(duration), Math.min(duration * 0.1, 600));
  if (creditsStart !== undefined && creditsStart >= duration * WATCHED_CREDITS_SHARE && isPlausibleCredits(creditsStart, duration)) {
    return Math.min(usual, creditsStart);
  }
  return usual;
}

export const reachedWatched = (position: number, duration: number | undefined, creditsStart?: number) =>
  duration !== undefined && position >= watchedThreshold(duration, creditsStart);
```

```ts
// fold.ts (shared with intro.ts in Task 5): a name as " words ", lower case, accents and punctuation gone
export const foldWords = (text: string) =>
  ` ${text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(" ")} `;
```

```ts
// credits.ts
import type { ChapterMark } from "./markers";
import { foldWords as fold } from "./fold";
import { creditsLength, isPlausibleCredits } from "../watched";

export { isPlausibleCredits };
export type CreditsSource = "server" | "chapter" | "learned" | "estimate";
export interface CreditsStart { seconds: number; source: CreditsSource }
export interface CreditsHints { serverStart?: number; chapters: ChapterMark[]; learnedLength?: number; isEpisode: boolean }
export const MAXIMUM_LEARNED = 180;
const CLOSE_AFTER_CARD_GRACE = 15;
const MINIMUM_PLAYED = 5;

export const watchedFrom = (start: CreditsStart | undefined) => (start && start.source !== "estimate" ? start.seconds : undefined);

export function creditsStart(duration: number, hints: CreditsHints): CreditsStart | undefined {
  if (!Number.isFinite(duration) || duration <= 0) return undefined;
  if (hints.serverStart !== undefined && isPlausibleCredits(hints.serverStart, duration)) return { seconds: hints.serverStart, source: "server" };
  const chapter = chapterCreditsStart(hints.chapters, duration, hints.isEpisode);
  if (chapter !== undefined) return { seconds: chapter, source: "chapter" };
  const learned = hints.learnedLength;
  if (learned !== undefined && Number.isFinite(learned) && learned <= MAXIMUM_LEARNED && isPlausibleCredits(duration - learned, duration)) {
    return { seconds: duration - learned, source: "learned" };
  }
  return { seconds: duration - creditsLength(duration, hints.isEpisode), source: "estimate" };
}

export function chapterCreditsStart(unsorted: ChapterMark[], duration: number, isEpisode = false): number | undefined {
  if (!Number.isFinite(duration) || duration <= 0) return undefined;
  const chapters = [...unsorted].sort((a, b) => a.start - b.start);
  const named = chapters.find((c) => isCreditsName(c.name) && isPlausibleCredits(c.start, duration));
  if (named) return named.start;
  const last = chapters.at(-1);
  if (chapters.length < 4 || !last || last.start < duration * 0.85
    || last.duration > (isEpisode ? 180 : Math.min(480, duration * 0.12)) || !isPlausibleCredits(last.start, duration)) return undefined;
  const others = chapters.slice(0, -1).map((c) => c.duration);
  if (Math.max(...others) - Math.min(...others) <= 2) return undefined;
  return last.start;
}

const CREDITS_WORDS = ["credits", "end credits", "closing credits", "end titles", "generique", "abspann", "creditos",
  "titoli di coda", "aftiteling", "napisy koncowe", "титры"];
const WHOLE_NAME_WORDS = ["ending", "outro"];
const NOT_THE_CREDITS = [" opening ", " intro ", " post ", " mid ", " after ", " scene ", " stinger "];

export function isCreditsName(name: string): boolean {
  const text = fold(name);
  if (NOT_THE_CREDITS.some((w) => text.includes(w))) return false;
  const whole = text.trim();
  if (WHOLE_NAME_WORDS.some((w) => whole === w || whole === `the ${w}`)) return true;
  return CREDITS_WORDS.some((w) => text.includes(` ${fold(w).trim()} `));
}

export function creditsSample(p: { position: number; duration: number; playStartedAt: number; credits: CreditsStart | undefined;
  pressedNext: boolean; choseWatchCredits: boolean; isEpisode: boolean }): number | undefined {
  const { credits } = p;
  if (!p.isEpisode || p.choseWatchCredits || !credits || !Number.isFinite(p.position)
    || !(credits.source === "learned" || credits.source === "estimate") || !(p.position > p.playStartedAt + MINIMUM_PLAYED)) return undefined;
  if (p.pressedNext) return p.position < credits.seconds ? p.position : undefined;
  if (p.position >= credits.seconds && p.position - credits.seconds < CLOSE_AFTER_CARD_GRACE) return undefined;
  return p.position;
}
```

```ts
// creditsMemory.ts
/** Per show, how long before the end the credits start, learned in this browser (native CreditsMemory). */
import { keys, readJSON, writeJSON } from "../storage";
import { MAXIMUM_LEARNED } from "./credits";

const KEEP = 6, MINIMUM_LENGTH = 10, MAXIMUM_LENGTH = 150, MAXIMUM_SHARE = 0.05;
const kept = (l: number) => Number.isFinite(l) && l >= MINIMUM_LENGTH && l <= MAXIMUM_LENGTH;
const load = () => readJSON<Record<string, number[]>>(keys.creditsSamples, {});

export function learnedLength(showTMDBID: number): number | undefined {
  const list = (load()[showTMDBID] ?? []).filter(kept);
  if (list.length < 2) return undefined;
  const sorted = [...list].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
  return median <= MAXIMUM_LEARNED ? median : undefined;
}

export function recordCreditsSample(showTMDBID: number, position: number, duration: number): void {
  if (!Number.isFinite(duration) || !Number.isFinite(position) || duration <= 0) return;
  const length = duration - position;
  if (length < MINIMUM_LENGTH || length > Math.min(duration * MAXIMUM_SHARE, MAXIMUM_LENGTH)) return;
  const all = load();
  all[showTMDBID] = [...(all[showTMDBID] ?? []), length].slice(-KEEP);
  writeJSON(keys.creditsSamples, all);
}
```

```ts
// creditsTracker.ts
import { creditsSample, creditsStart, type CreditsHints, type CreditsStart } from "./credits";
import type { ChapterMark, MarkerSource } from "./markers";

export const MARKER_WAIT_MS = 5000;

/** One play's credits state (native CreditsTracker): the marker hold (only with a source that can have markers:
 * part 5), resolving, and the one lesson a play may teach. */
export class CreditsTracker {
  resolutions = 0;
  private hints: CreditsHints = { chapters: [], isEpisode: false };
  private asking = false;
  private askedUntil?: number;
  private marker?: Promise<void>;
  private cancelled = false;
  private choseWatchCredits = false;
  private learned = false;
  private last?: { duration: number; chapters: ChapterMark[]; serverStart?: number; start: CreditsStart | undefined };

  constructor(private readonly now: () => number = Date.now) {}

  start(p: { source?: MarkerSource; itemID?: string; learned?: number; isEpisode: boolean }): void {
    this.hints = { chapters: [], learnedLength: p.isEpisode ? p.learned : undefined, isEpisode: p.isEpisode };
    const { source, itemID } = p;
    if (!source?.canHaveMarkers || itemID === undefined) return;
    this.asking = true;
    this.marker = source.creditsStart(itemID).catch(() => undefined).then((start) => {
      if (this.cancelled) return;
      this.hints = { ...this.hints, serverStart: start };
      this.asking = false;
    });
  }

  get isHolding(): boolean {
    if (!this.asking) return false;
    return this.askedUntil === undefined || this.now() < this.askedUntil;
  }

  inCredits(position: number, start: CreditsStart): boolean {
    return position >= start.seconds && !this.isHolding;
  }

  resolve(duration: number, chapters: ChapterMark[]): CreditsStart | undefined {
    if (this.asking && this.askedUntil === undefined && Number.isFinite(duration) && duration > 0) this.askedUntil = this.now() + MARKER_WAIT_MS;
    const l = this.last;
    if (l && l.duration === duration && l.chapters === chapters && l.serverStart === this.hints.serverStart) return l.start;
    this.resolutions++;
    const start = creditsStart(duration, { ...this.hints, chapters });
    this.last = { duration, chapters, serverStart: this.hints.serverStart, start };
    return start;
  }

  watchCreditsChosen(): void { this.choseWatchCredits = true; }

  learn(p: { position: number; duration: number; chapters: ChapterMark[]; playStartedAt: number; pressedNext: boolean }): number | undefined {
    if (this.learned) return undefined;
    this.learned = true;
    return creditsSample({ position: p.position, duration: p.duration, playStartedAt: p.playStartedAt,
      credits: this.resolve(p.duration, p.chapters), pressedNext: p.pressedNext, choseWatchCredits: this.choseWatchCredits,
      isEpisode: this.hints.isEpisode });
  }

  cancel(): void { this.cancelled = true; this.asking = false; }

  async settled(): Promise<void> { await this.marker; }
}
```

The memo compares `chapters` by identity. The Player's `marks` come from a `useMemo`, so the array changes only
when the chapters or the running time do.

`nextUp.ts`:

```ts
export function nextUpCardState(position: number, duration: number, ended: boolean, creditsDismissed: boolean,
  creditsStart?: number, holding = false): NextUpCardState {
  if (!Number.isFinite(duration) || duration <= 0) return "hidden";
  const remaining = duration - position;
  if (ended || remaining < 1.5) return "end";
  const start = creditsStart ?? duration - creditsLength(duration);
  if (position >= start && !holding) return creditsDismissed ? "hidden" : "credits";
  return "hidden";
}
```

`positionSync.save(putio, fileID, position, duration?, creditsStart?)` passes `creditsStart` to
`reachedWatched`. Add `creditsSamples: "pc.creditsSamples.v1",` to `keys`.

- [ ] **Step 4: Run** the tests from Step 2. Expected: PASS. Then run `npm test` and fix every other test that
  assumed the 95% point. List them with
  `grep -rln "watchedThreshold\|reachedWatched\|0\.95\|creditsLength" src --include=*.test.ts`. For each failing
  assertion, recompute with the new rule (for example a 1320 s video is now watched from 1188 s, not 1254 s).
  Change only expected values or positions, never the behaviour under test. The `subtitles.test.ts` "next
  episode timing" case uses `creditsLength(duration)` (movie formula, unchanged) and should still pass.
- [ ] **Step 5: Wire into `Player.tsx`.**
  - **State.** The chapter read starts with the player and never delays it. The raw chapters are kept, and the
    marks are derived from the running time:

    ```tsx
    const [fileMarks, setFileMarks] = useState<FileChapter[]>([]);
    const [chaptersKnown, setChaptersKnown] = useState(false);   // Task 5 uses it
    const fileName = entry?.name ?? file.data?.name;
    useEffect(() => {
      if (!fileName) return;
      let live = true;
      void fileChapters({ id, name: fileName }, () => putio.originalURL(id))
        .then((list) => { if (live) setFileMarks(list); })
        .catch(() => {})
        .finally(() => { if (live) setChaptersKnown(true); });
      return () => { live = false; };
    }, [id, fileName, putio]);
    const marks = useMemo(() => toMarks(fileMarks, duration || entry?.duration), [fileMarks, duration, entry?.duration]);
    ```
  - **The tracker.** `const credits = useMemo(() => new CreditsTracker(), [id]);`. Start it once per id:

    ```tsx
    useEffect(() => {
      const isEpisode = entry?.match?.kind === "tv" && entry.match.episode !== undefined;
      credits.start({ isEpisode, learned: isEpisode ? learnedLength(entry!.match!.tmdbID) : undefined });
      return () => credits.cancel();
    }, [credits]);
    ```

  - **Each render.** `const start = duration ? credits.resolve(duration, marks) : undefined;` and
    `const watchedPoint = watchedFrom(start);`.
  - **`save`.** It passes `watchedPoint`:
    `lib.notePlay(id, position, el.duration, reachedWatched(position, el.duration, watchedPointRef.current))` and
    `positionSync.save(putio, id, position, el.duration, watchedPointRef.current)`, with
    `const watchedPointRef = useRef<number>(); watchedPointRef.current = watchedPoint;`.
  - **The card.** `nextUpCardState(time, duration, ended, creditsDismissed, start?.seconds, credits.isHolding)`.
    The reset effect becomes
    `if (creditsDismissed && start && time < start.seconds) setCreditsDismissed(false);`.
  - **Watch Credits.** `onWatchCredits={() => { setCreditsDismissed(true); credits.watchCreditsChosen(); }}`.
  - **Learning.** Keep `const playStartedAt = useRef<number>(0);`, set to `resumeAt` where `resumeAt` is
    computed. In `playNext()`, before `finish`:

    ```tsx
    const sample = credits.learn({ position: el.currentTime, duration: el.duration, chapters: marks, playStartedAt: playStartedAt.current, pressedNext: true });
    if (sample !== undefined && entry?.match) recordCreditsSample(entry.match.tmdbID, sample, el.duration);
    ```

    The unmount cleanup of the save effect does the same with `pressedNext: false`, reading `video.current`
    before it is gone. Use refs for `marks` and `entry` inside cleanups.
  - **Imports.** From `../lib/player/chapters`, `../lib/player/credits`, `../lib/player/creditsMemory` and
    `../lib/player/creditsTracker`. All of this stays in the lazy Player chunk.
- [ ] **Step 6: Checks.** Run the four checks and restore `tsconfig.tsbuildinfo`.
- [ ] **Step 7: Commit.** `git commit -am "Credits in layers (chapters, learned, estimate) and native's watched point"`
  (add new files with `git add -A src` first).

---

### Task 5: Intro ranges, TheIntroDB, its cache and the intro tracker

**Files:**
- Create: in `src/lib/player/`, `intro.ts`, `introCache.ts`, `introTracker.ts` and `startGate.ts`, plus
  `src/api/theIntroDB.ts`, each with a test.
- Modify: `src/lib/storage.ts` (`introTimes: "pc.introTimes.v1"`)
- Port: `Intro.swift`, `IntroCache.swift`, `IntroTracker.swift`, `TheIntroDBClient.swift`; tests `IntroTests.swift`, `IntroTrackerTests.swift`.

**Interfaces:**
- Consumes: `ChapterMark`, `IntroRange`, `MarkerSource` (Task 3); `readJSON`, `writeJSON`, `keys`.
- Produces:

```ts
// intro.ts
export const MINIMUM_INTRO = 5, MAXIMUM_INTRO = 300;
export function isPlausibleIntro(start: number, end: number, duration: number): boolean;
export function isIntroName(name: string): boolean;
export function chapterIntroRange(chapters: ChapterMark[], duration: number): IntroRange | undefined;
export function introRange(p: { server?: { start: number; end: number }; chapters: ChapterMark[]; database?: { start: number; end: number }; duration: number }): IntroRange | undefined;

// introCache.ts
export type IntroCacheEntry = { start: number; end: number } | "none";
export interface IntroCacheStore { fresh(key: string, now: number): IntroCacheEntry | undefined; store(entry: IntroCacheEntry, key: string, now: number): void }
export const FOUND_KEEP_MS = 30 * 86_400_000, NONE_KEEP_MS = 3 * 86_400_000;
export const introKey: (show: number, season: number, episode: number) => string;   // "1399-s1-e2"
export function introCache(io?: { read(): StoredIntroTimes; write(v: StoredIntroTimes): void }): IntroCacheStore;
export const browserIntroCache: IntroCacheStore;
export function memoryIntroCache(): IntroCacheStore;

// theIntroDB.ts
export const THE_INTRO_DB = "https://api.theintrodb.org/v4/media";
export class IntroDBError extends Error { readonly status: number }
/** The episode's intro in seconds (TMDB numbering), undefined on 404 or when none has an end; throws otherwise. */
export function theIntroDBRange(show: number, season: number, episode: number, durationMs?: number,
  fetchImpl?: typeof fetch, timeoutMs?: number): Promise<{ start: number; end: number } | undefined>;

// introTracker.ts
export type IntroAction = { type: "none" } | { type: "offer" } | { type: "autoSkip"; to: number };
export const OFFER_END_MARGIN = 2, AUTO_SKIP_END_MARGIN = 5;
export type IntroLookup = (show: number, season: number, episode: number, durationMs?: number) => Promise<{ start: number; end: number } | undefined>;
export class IntroTracker {
  constructor(deps: { lookup: IntroLookup; cache: IntroCacheStore; now?: () => number });
  range: IntroRange | undefined;
  resolutions: number;
  start(p: { source?: MarkerSource; itemID?: string; show?: number; season?: number; episode?: number; duration?: number }): void;
  resolve(duration: number, chapters: ChapterMark[]): void;
  /** The file's chapters were read (or the read failed): from now TheIntroDB may be asked. */
  chaptersKnown(): void;
  update(position: number, autoSkip: boolean): IntroAction;
  skipped(): void;
  cancel(): void;
  settled(): Promise<void>;
}

// startGate.ts
/** The resume seek has landed: no target, or within 1 s of it. */
export function startLanded(position: number, target: number | undefined): boolean;
```

- [ ] **Step 1: Failing tests.**

```ts
// intro.test.ts
import { describe, expect, it } from "vitest";
import { chapterIntroRange, introRange, isIntroName, isPlausibleIntro } from "./intro";

const m = (name: string, start: number, duration: number) => ({ name, start, duration });

describe("intro names", () => {
  it.each(["Intro", "OP", "Opening", "Opening Credits", "Opening Titles", "Opening Theme", "Opening Sequence", "Title Sequence",
    "Main Titles", "01 - Intro", "INTRO"])("%s is an intro", (n) => { expect(isIntroName(n)).toBe(true); });
  it.each(["Recap", "Previously on", "Cold Open / Intro", "Opening Scene", "Ending", "Outro", "Preview", "End Credits",
    "Intro Credits Scene", "Teaser", "Opening Night", "Chapter 1"])("%s isn't", (n) => { expect(isIntroName(n)).toBe(false); });
});

describe("plausible", () => {
  it("5–300 s, from 0 on, over by half the running time", () => {
    expect(isPlausibleIntro(0, 5, 0)).toBe(true);
    expect(isPlausibleIntro(0, 4.9, 0)).toBe(false);
    expect(isPlausibleIntro(10, 310, 0)).toBe(true);
    expect(isPlausibleIntro(10, 311, 0)).toBe(false);
    expect(isPlausibleIntro(-1, 30, 0)).toBe(false);
    expect(isPlausibleIntro(1000, 1060, 1800)).toBe(false);
    expect(isPlausibleIntro(1000, 1060, 0)).toBe(true);
  });
});

describe("intro range by source", () => {
  it("server, then chapter, then database", () => {
    const chapters = [m("Intro", 20, 60)];
    expect(introRange({ server: { start: 10, end: 70 }, chapters, database: { start: 30, end: 90 }, duration: 2600 })).toEqual({ start: 10, end: 70, source: "server" });
    expect(introRange({ server: { start: 0, end: 2 }, chapters, database: { start: 30, end: 90 }, duration: 2600 })).toEqual({ start: 20, end: 80, source: "chapter" });
    expect(introRange({ chapters: [], database: { start: 30, end: 90 }, duration: 2600 })).toEqual({ start: 30, end: 90, source: "database" });
    expect(introRange({ chapters: [], duration: 2600 })).toBeUndefined();
  });
  it("a chapter without a length ends at the next one; the last without a length is skipped", () => {
    expect(chapterIntroRange([m("Part 1", 90, 0), m("Intro", 30, 0)], 2600)).toEqual({ start: 30, end: 90, source: "chapter" });
    expect(chapterIntroRange([m("Intro", 30, 0)], 2600)).toBeUndefined();
  });
});
```

```ts
// introCache.test.ts
import { describe, expect, it } from "vitest";
import { FOUND_KEEP_MS, NONE_KEEP_MS, introCache, introKey, memoryIntroCache, type StoredIntroTimes } from "./introCache";

describe("intro cache", () => {
  it("keys by show, season and episode", () => { expect(introKey(1399, 1, 2)).toBe("1399-s1-e2"); });
  it("keeps a found range 30 days and none 3 days", () => {
    const c = memoryIntroCache();
    c.store({ start: 0, end: 45 }, "a", 0);
    c.store("none", "b", 0);
    expect(c.fresh("a", FOUND_KEEP_MS - 1)).toEqual({ start: 0, end: 45 });
    expect(c.fresh("a", FOUND_KEEP_MS)).toBeUndefined();
    expect(c.fresh("b", NONE_KEEP_MS - 1)).toBe("none");
    expect(c.fresh("b", NONE_KEEP_MS)).toBeUndefined();
  });
  it("prunes expired entries when storing", () => {
    let data: StoredIntroTimes = {};
    const c = introCache({ read: () => data, write: (v) => { data = v; } });
    c.store("none", "old", 0);
    c.store("none", "new", NONE_KEEP_MS + 1);
    expect(Object.keys(data)).toEqual(["new"]);
  });
});
```

```ts
// theIntroDB.test.ts (src/api/)
import { describe, expect, it } from "vitest";
import { IntroDBError, theIntroDBRange } from "./theIntroDB";

const answer = (status: number, body: unknown, seen: string[]) => (async (input: RequestInfo | URL, init?: RequestInit) => {
  seen.push(String(input));
  expect(new Headers(init?.headers).get("Accept")).toBe("application/json");
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}) as typeof fetch;

describe("TheIntroDB", () => {
  it("asks for the episode with its length and reads the first intro with an end", async () => {
    const seen: string[] = [];
    const range = await theIntroDBRange(1396, 1, 1, 2_600_000, answer(200, { intro: [{ start_ms: null, end_ms: null }, { start_ms: 228674, end_ms: 246134 }], credits: [{ start_ms: 1 }] }, seen));
    expect(range).toEqual({ start: 228.674, end: 246.134 });
    expect(seen[0]).toBe("https://api.theintrodb.org/v4/media?tmdb_id=1396&season=1&episode=1&duration_ms=2600000");
  });
  it("a null start is 0; an unknown length is left out", async () => {
    const seen: string[] = [];
    expect(await theIntroDBRange(82728, 1, 1, undefined, answer(200, { intro: [{ start_ms: null, end_ms: 26005 }] }, seen))).toEqual({ start: 0, end: 26.005 });
    expect(seen[0]).not.toContain("duration_ms");
  });
  it("404 is none; other errors throw", async () => {
    expect(await theIntroDBRange(1, 1, 1, 0, answer(404, { error: "media not found", code: "episode_not_found" }, []))).toBeUndefined();
    await expect(theIntroDBRange(1, 1, 1, 0, answer(429, {}, []))).rejects.toBeInstanceOf(IntroDBError);
  });
  it("no intro entry is none", async () => {
    expect(await theIntroDBRange(1, 1, 1, 0, answer(200, { intro: [] }, []))).toBeUndefined();
  });
});
```

```ts
// introTracker.test.ts (port of IntroTrackerTests; the web waits for chapters before asking TheIntroDB)
import { beforeEach, describe, expect, it } from "vitest";
import { memoryIntroCache, type IntroCacheStore } from "./introCache";
import { IntroTracker } from "./introTracker";
import type { ChapterMark, MarkerSource } from "./markers";

const D = 2600, DAY = 86_400_000, t0 = 1_000_000_000;
type Answer = { range?: { start: number; end: number } } | "failure";

let answer: Answer;
let asks: { show: number; season: number; episode: number; durationMs?: number }[];
let cache: IntroCacheStore;
const lookup = async (show: number, season: number, episode: number, durationMs?: number) => {
  asks.push({ show, season, episode, durationMs });
  if (answer === "failure") throw new Error("429");
  return answer.range;
};
beforeEach(() => { answer = {}; asks = []; cache = memoryIntroCache(); });

async function tracker(p: { source?: MarkerSource; show?: number; season?: number; episode?: number; duration?: number | null; now?: number } = {}) {
  const t = new IntroTracker({ lookup, cache, now: () => p.now ?? t0 });
  t.start({ source: p.source, itemID: p.source ? "item" : undefined, show: "show" in p ? p.show : 1399,
    season: "season" in p ? p.season : 1, episode: "episode" in p ? p.episode : 2, duration: p.duration === null ? undefined : p.duration ?? D });
  t.chaptersKnown();
  await t.settled();
  return t;
}
const fakeSource = (range?: { start: number; end: number }, gate?: Promise<void>): MarkerSource => ({
  canHaveMarkers: true, introRange: async () => { await gate; return range; }, creditsStart: async () => undefined,
});
const none: ChapterMark[] = [];

describe("the lookup", () => {
  it("movies are never looked up", async () => {
    answer = { range: { start: 0, end: 60 } };
    const t = await tracker({ show: 550, season: undefined, episode: undefined });
    t.resolve(D, [{ name: "Intro", start: 0, duration: 60 }]);
    expect(t.range).toBeUndefined();
    expect(asks).toEqual([]);
    expect(t.update(10, true)).toEqual({ type: "none" });
  });
  it("an unmatched episode isn't looked up", async () => {
    answer = { range: { start: 0, end: 60 } };
    expect((await tracker({ show: undefined })).range).toBeUndefined();
    expect(asks).toEqual([]);
  });
  it("the server marker wins and the database isn't asked", async () => {
    answer = { range: { start: 30, end: 90 } };
    const t = await tracker({ source: fakeSource({ start: 10, end: 70 }) });
    expect(t.range).toEqual({ start: 10, end: 70, source: "server" });
    t.resolve(D, [{ name: "Intro", start: 20, duration: 60 }]);
    expect(t.range?.source).toBe("server");
    expect(asks).toEqual([]);
  });
  it("a chapter beats the database", async () => {
    answer = { range: { start: 30, end: 90 } };
    const t = await tracker();
    expect(t.range).toEqual({ start: 30, end: 90, source: "database" });
    t.resolve(D, [{ name: "Intro", start: 20, duration: 60 }]);
    expect(t.range).toEqual({ start: 20, end: 80, source: "chapter" });
  });
  it("the web asks TheIntroDB only once the chapters are known, and not when they name the intro", async () => {
    answer = { range: { start: 30, end: 90 } };
    const t = new IntroTracker({ lookup, cache, now: () => t0 });
    t.start({ show: 1399, season: 1, episode: 2, duration: D });
    await t.settled();
    expect(asks).toEqual([]);
    t.resolve(D, [{ name: "Opening", start: 20, duration: 60 }]);
    t.chaptersKnown();
    await t.settled();
    expect(t.range).toEqual({ start: 20, end: 80, source: "chapter" });
    expect(asks).toEqual([]);
  });
  it("asks for the episode with its length; an unknown length is left out", async () => {
    answer = { range: { start: 0, end: 45 } };
    expect((await tracker({ season: 3, episode: 4 })).range).toEqual({ start: 0, end: 45, source: "database" });
    expect(asks).toEqual([{ show: 1399, season: 3, episode: 4, durationMs: 2_600_000 }]);
    asks = []; cache = memoryIntroCache();
    await tracker({ duration: null });
    expect(asks[0].durationMs).toBeUndefined();
  });
  it("an implausible server marker falls to the database", async () => {
    answer = { range: { start: 5, end: 65 } };
    expect((await tracker({ source: fakeSource({ start: 0, end: 2 }) })).range).toEqual({ start: 5, end: 65, source: "database" });
  });
  it("a range that turns out past half is dropped", async () => {
    answer = { range: { start: 1000, end: 1060 } };
    const t = await tracker({ duration: null });
    expect(t.range?.source).toBe("database");
    t.resolve(1800, none);
    expect(t.range).toBeUndefined();
  });
});

describe("the cache", () => {
  it("a found range is cached 30 days", async () => {
    answer = { range: { start: 0, end: 45 } };
    await tracker();
    expect(cache.fresh("1399-s1-e2", t0 + 29 * DAY)).toEqual({ start: 0, end: 45 });
    expect(cache.fresh("1399-s1-e2", t0 + 31 * DAY)).toBeUndefined();
    answer = "failure";
    expect((await tracker()).range).toEqual({ start: 0, end: 45, source: "database" });
    expect(asks).toHaveLength(1);
  });
  it("none is cached 3 days", async () => {
    const t = await tracker();
    expect(t.range).toBeUndefined();
    expect(cache.fresh("1399-s1-e2", t0 + 2 * DAY)).toBe("none");
    expect(cache.fresh("1399-s1-e2", t0 + 4 * DAY)).toBeUndefined();
    await tracker();
    expect(asks).toHaveLength(1);
  });
  it("a failure isn't cached", async () => {
    answer = "failure";
    expect((await tracker()).range).toBeUndefined();
    expect(cache.fresh("1399-s1-e2", t0)).toBeUndefined();
    answer = { range: { start: 0, end: 45 } };
    expect((await tracker()).range).toEqual({ start: 0, end: 45, source: "database" });
    expect(asks).toHaveLength(2);
  });
  it("a cancelled lookup changes nothing", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const t = new IntroTracker({ lookup, cache, now: () => t0 });
    t.start({ source: fakeSource({ start: 0, end: 60 }, gate), itemID: "item", show: 1399, season: 1, episode: 2, duration: D });
    t.chaptersKnown();
    t.cancel();
    release();
    await t.settled();
    expect(t.range).toBeUndefined();
    expect(asks).toEqual([]);
  });
});

describe("the Skip Intro window", () => {
  const found = async (range = { start: 10, end: 70 }) => { answer = { range }; return tracker(); };
  it("offered from the start to 2 s before the end", async () => {
    const t = await found();
    expect([9.9, 10, 40, 67.9, 68, 70].map((p) => t.update(p, false).type)).toEqual(["none", "offer", "offer", "offer", "none", "none"]);
  });
  it("nothing before the range is found", async () => {
    expect((await tracker()).update(20, true).type).toBe("none");
  });
  it("skipping hides the offer until the viewer goes back", async () => {
    const t = await found();
    expect(t.update(20, false).type).toBe("offer");
    t.skipped();
    expect(t.update(20.5, false).type).toBe("none");
    expect(t.update(70, false).type).toBe("none");
    expect(t.update(15, false).type).toBe("offer");
  });
  it("auto-skips once inside the intro", async () => {
    const t = await found();
    expect(t.update(5, true)).toEqual({ type: "none" });
    expect(t.update(10.5, true)).toEqual({ type: "autoSkip", to: 70 });
    expect(t.update(11, true).type).toBe("none");
    expect(t.update(70, true).type).toBe("none");
    expect(t.update(20, true).type).toBe("offer");
    expect(t.update(80, true).type).toBe("none");
    expect(t.update(12, true).type).toBe("offer");
  });
  it("no auto skip in the last 5 s, and it is spent on the first entry", async () => {
    const t = await found();
    expect(t.update(66, true).type).toBe("offer");
    expect(t.update(75, true).type).toBe("none");
    expect(t.update(20, true).type).toBe("offer");
  });
  it("auto skip off only offers", async () => {
    expect((await found()).update(10.5, false).type).toBe("offer");
  });
  it("a range found mid-intro auto-skips then", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const t = new IntroTracker({ lookup, cache, now: () => t0 });
    t.start({ source: fakeSource({ start: 10, end: 70 }, gate), itemID: "item", show: 1399, season: 1, episode: 2, duration: D });
    expect(t.update(20, true).type).toBe("none");
    release();
    await t.settled();
    expect(t.update(21, true)).toEqual({ type: "autoSkip", to: 70 });
  });
  it("resolving the same again is cheap", async () => {
    const t = await found();
    const chapters = [{ name: "Part 1", start: 0, duration: 1000 }];
    t.resolve(D, chapters);
    const before = t.resolutions;
    for (let i = 0; i < 10; i++) t.resolve(D, chapters);
    expect(t.resolutions).toBe(before);
  });
});
```

```ts
// startGate.test.ts
import { expect, it } from "vitest";
import { startLanded } from "./startGate";

it("the resume seek has landed within 1 s of the target", () => {
  expect(startLanded(0, undefined)).toBe(true);
  expect(startLanded(0, 0)).toBe(true);
  expect(startLanded(5, 40)).toBe(false);
  expect(startLanded(39, 40)).toBe(true);
});
```

- [ ] **Step 2: Run** `npx vitest run src/lib/player src/api/theIntroDB.test.ts`. Expected: the new files FAIL.
- [ ] **Step 3: Implement.**

```ts
// intro.ts
import { foldWords as fold } from "./fold";
import type { ChapterMark, IntroRange } from "./markers";

export const MINIMUM_INTRO = 5, MAXIMUM_INTRO = 300;

export function isPlausibleIntro(start: number, end: number, duration: number): boolean {
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0) return false;
  const length = end - start;
  if (length < MINIMUM_INTRO || length > MAXIMUM_INTRO) return false;
  return !(Number.isFinite(duration) && duration > 0 && end > duration * 0.5);
}

export function introRange(p: { server?: { start: number; end: number }; chapters: ChapterMark[]; database?: { start: number; end: number }; duration: number }): IntroRange | undefined {
  if (p.server && isPlausibleIntro(p.server.start, p.server.end, p.duration)) return { ...p.server, source: "server" };
  const chapter = chapterIntroRange(p.chapters, p.duration);
  if (chapter) return chapter;
  if (p.database && isPlausibleIntro(p.database.start, p.database.end, p.duration)) return { start: p.database.start, end: p.database.end, source: "database" };
  return undefined;
}

export function chapterIntroRange(unsorted: ChapterMark[], duration: number): IntroRange | undefined {
  const chapters = [...unsorted].sort((a, b) => a.start - b.start);
  for (const [i, c] of chapters.entries()) {
    if (!isIntroName(c.name)) continue;
    const end = Number.isFinite(c.duration) && c.duration > 0 ? c.start + c.duration : chapters[i + 1]?.start;
    if (end === undefined) continue;
    if (isPlausibleIntro(c.start, end, duration)) return { start: c.start, end, source: "chapter" };
  }
  return undefined;
}

const INTRO_PHRASES = ["intro", "opening credits", "opening titles", "opening theme", "opening sequence", "title sequence", "main titles", "op"];
const OTHER_WORDS = ["recap", "recaps", "previously", "ending", "outro", "preview", "previews", "cold", "scene", "scenes", "teaser", "teasers"];

export function isIntroName(name: string): boolean {
  const text = fold(name);
  if (OTHER_WORDS.some((w) => text.includes(` ${w} `))) return false;
  if (text.includes(" credits ") && !text.includes(" opening credits ")) return false;
  if (text === " opening ") return true;
  return INTRO_PHRASES.some((p) => text.includes(` ${p} `));
}
```

```ts
// introCache.ts
import { keys, readJSON, writeJSON } from "../storage";

export type IntroCacheEntry = { start: number; end: number } | "none";
export interface IntroCacheStore { fresh(key: string, now: number): IntroCacheEntry | undefined; store(entry: IntroCacheEntry, key: string, now: number): void }
export type StoredIntroTimes = Record<string, { at: number; start?: number; end?: number }>;
export const FOUND_KEEP_MS = 30 * 86_400_000, NONE_KEEP_MS = 3 * 86_400_000;
export const introKey = (show: number, season: number, episode: number) => `${show}-s${season}-e${episode}`;

const keepFor = (e: { start?: number; end?: number }) => (e.start !== undefined && e.end !== undefined ? FOUND_KEEP_MS : NONE_KEEP_MS);
const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

export function introCache(io: { read(): StoredIntroTimes; write(v: StoredIntroTimes): void } = {
  read: () => readJSON<StoredIntroTimes>(keys.introTimes, {}),
  write: (v) => writeJSON(keys.introTimes, v),
}): IntroCacheStore {
  return {
    fresh(key, now) {
      const all = io.read();
      if (!has(all, key)) return undefined;
      const e = all[key];
      if (now - e.at >= keepFor(e)) return undefined;
      return e.start !== undefined && e.end !== undefined ? { start: e.start, end: e.end } : "none";
    },
    store(entry, key, now) {
      const kept: StoredIntroTimes = {};
      for (const [k, e] of Object.entries(io.read())) if (now - e.at < keepFor(e)) kept[k] = e;
      kept[key] = entry === "none" ? { at: now } : { at: now, start: entry.start, end: entry.end };
      io.write(kept);
    },
  };
}

export const browserIntroCache = introCache();

export function memoryIntroCache(): IntroCacheStore {
  let data: StoredIntroTimes = {};
  return introCache({ read: () => data, write: (v) => { data = v; } });
}
```

```ts
// src/api/theIntroDB.ts
/** Community intro times from TheIntroDB (theintrodb.org): read-only, no key, one episode per request, only for the
 * episode playing. Its CORS allows any origin, so the browser asks it directly. */
export const THE_INTRO_DB = "https://api.theintrodb.org/v4/media";

export class IntroDBError extends Error {
  constructor(readonly status: number) { super(`TheIntroDB answered ${status}`); }
}

interface Segment { start_ms?: number | null; end_ms?: number | null }

export async function theIntroDBRange(show: number, season: number, episode: number, durationMs?: number,
  fetchImpl: typeof fetch = fetch, timeoutMs = 4000): Promise<{ start: number; end: number } | undefined> {
  const url = new URL(THE_INTRO_DB);
  url.searchParams.set("tmdb_id", String(show));
  url.searchParams.set("season", String(season));
  url.searchParams.set("episode", String(episode));
  if (durationMs !== undefined && durationMs > 0) url.searchParams.set("duration_ms", String(durationMs));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url.toString(), { headers: { Accept: "application/json" }, signal: controller.signal });
    if (response.status === 404) return undefined;
    if (!response.ok) throw new IntroDBError(response.status);
    const body = (await response.json()) as { intro?: Segment[] };
    for (const s of body.intro ?? []) {
      if (typeof s.end_ms !== "number") continue;
      return { start: (s.start_ms ?? 0) / 1000, end: s.end_ms / 1000 };
    }
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}
```

```ts
// introTracker.ts
import { introRange } from "./intro";
import { introKey, type IntroCacheStore } from "./introCache";
import type { ChapterMark, IntroRange, MarkerSource } from "./markers";

export type IntroAction = { type: "none" } | { type: "offer" } | { type: "autoSkip"; to: number };
export const OFFER_END_MARGIN = 2, AUTO_SKIP_END_MARGIN = 5;
export type IntroLookup = (show: number, season: number, episode: number, durationMs?: number) => Promise<{ start: number; end: number } | undefined>;
const NONE: IntroAction = { type: "none" }, OFFER: IntroAction = { type: "offer" };
type Span = { start: number; end: number };

/** One play's intro (native IntroTracker): the server's marker (part 5), the file's chapters, then TheIntroDB (asked
 * once the chapters are known, once per play, cache first); the offer window and the one automatic skip. */
export class IntroTracker {
  range: IntroRange | undefined;
  resolutions = 0;
  private episode?: { show: number; season: number; episode: number };
  private duration?: number;
  private chapters: ChapterMark[] = [];
  private server?: Span;
  private database?: Span;
  private serverSettled = false;
  private chaptersSettled = false;
  private askedDatabase = false;
  private cancelled = false;
  private holding = false;
  private autoSkipDone = false;
  private resolved?: { duration: number; chapters: ChapterMark[] };
  private tasks: Promise<void>[] = [];

  constructor(private readonly deps: { lookup: IntroLookup; cache: IntroCacheStore; now?: () => number }) {}

  start(p: { source?: MarkerSource; itemID?: string; show?: number; season?: number; episode?: number; duration?: number }): void {
    if (p.show === undefined || p.season === undefined || p.episode === undefined) return;
    this.episode = { show: p.show, season: p.season, episode: p.episode };
    if (p.duration !== undefined && Number.isFinite(p.duration) && p.duration > 0) this.duration = p.duration;
    const { source, itemID } = p;
    if (!source?.canHaveMarkers || itemID === undefined) {
      this.serverSettled = true;
      this.recompute();
      return;
    }
    this.tasks.push(source.introRange(itemID).catch(() => undefined).then((range) => {
      if (this.cancelled) return;
      this.server = range;
      this.serverSettled = true;
      this.recompute();
    }));
  }

  resolve(duration: number, chapters: ChapterMark[]): void {
    if (!this.episode) return;
    if (this.resolved && this.resolved.duration === duration && this.resolved.chapters === chapters) return;
    this.resolved = { duration, chapters };
    if (Number.isFinite(duration) && duration > 0) this.duration = duration;
    this.chapters = chapters;
    this.recompute();
  }

  chaptersKnown(): void {
    if (this.chaptersSettled) return;
    this.chaptersSettled = true;
    if (this.episode) this.recompute();
  }

  update(position: number, autoSkip: boolean): IntroAction {
    const range = this.range;
    if (!range || !Number.isFinite(position)) return NONE;
    if (position < range.start || position >= range.end - OFFER_END_MARGIN) {
      this.holding = false;
      return NONE;
    }
    if (this.holding) return NONE;
    if (autoSkip && !this.autoSkipDone) {
      this.autoSkipDone = true;
      if (position < range.end - AUTO_SKIP_END_MARGIN) {
        this.holding = true;
        return { type: "autoSkip", to: range.end };
      }
    }
    return OFFER;
  }

  skipped(): void { this.holding = true; }

  cancel(): void { this.cancelled = true; }

  async settled(): Promise<void> {
    for (let i = 0; i < this.tasks.length; i++) await this.tasks[i];
  }

  private recompute(): void {
    this.resolutions++;
    const found = introRange({ server: this.server, chapters: this.chapters, database: this.database, duration: this.duration ?? 0 });
    this.range = found;
    if (!found && this.serverSettled && this.chaptersSettled) this.askDatabase();
  }

  private askDatabase(): void {
    if (this.askedDatabase || this.cancelled || !this.episode) return;
    this.askedDatabase = true;
    const { show, season, episode } = this.episode;
    const key = introKey(show, season, episode);
    const durationMs = this.duration !== undefined ? Math.round(this.duration * 1000) : undefined;
    const now = this.deps.now ?? Date.now;
    this.tasks.push((async () => {
      let range: Span | undefined;
      const cached = this.deps.cache.fresh(key, now());
      if (cached !== undefined) range = cached === "none" ? undefined : cached;
      else {
        try { range = await this.deps.lookup(show, season, episode, durationMs); } catch { return; }
        this.deps.cache.store(range ? { start: range.start, end: range.end } : "none", key, now());
      }
      if (this.cancelled) return;
      this.database = range;
      this.recompute();
    })());
  }
}
```

`settled()` walks `tasks` by index, so a task added while it waits (the database ask after the server's answer)
is awaited too.

```ts
// startGate.ts
export const startLanded = (position: number, target: number | undefined) => target === undefined || target <= 0 || position >= target - 1;
```

  Add `introTimes: "pc.introTimes.v1",` to `keys`. The intro cache and credits samples are not account data:
  sign-out leaves them, as native.
- [ ] **Step 4: Run** the tests from Step 2. Expected: PASS.
- [ ] **Step 5: Checks.** Run the four checks and restore `tsconfig.tsbuildinfo`. Nothing in the first-load code
  imports these yet.
- [ ] **Step 6: Commit.** `git add -A src && git commit -m "Intro times: chapters, then TheIntroDB (cached), and the Skip Intro window"`.

---

### Task 6: Skip Intro in the player, and its setting

**Files:**
- Create: `src/components/player/SkipIntro.tsx`
- Modify:
  - `src/pages/Player.tsx`, `src/styles.css`;
  - `src/lib/settings.ts` and `settings.test.ts`;
  - `src/lib/profiles/personState.ts` and `personState.test.ts`;
  - `src/components/settings/Pages.tsx` (Playback toggle, About line).

**Interfaces:**
- Consumes: `IntroTracker`, `browserIntroCache`, `theIntroDBRange`, `startLanded` (Task 5); the chapter state
  `marks` / `chaptersKnown` (Task 4); `PersonalSettings.skipIntros` (part 2, already in the file).
- Produces:

```ts
// settings.ts
AppSettings.skipIntros: boolean   // default false; in PERSONAL_KEYS
// SkipIntro.tsx
export function SkipIntro(p: { state: "offer" | "skipped"; bottom: number; onSkip: () => void }): JSX.Element;
```

- [ ] **Step 1: Failing tests.**
  - `settings.test.ts`: the `PERSONAL_KEYS` list gains `"skipIntros"` (sorted:
    `["audioLanguage", "autoPlayCountdown", "autoPlayNextEpisode", "defaultResolution", "oneTapGet", "skipIntros", "smartGet", "subtitleLanguage", "subtitleLanguages", "subtitleStyle"]`).
    Add `it("skipIntros is off by default", …)` with `expect(loadSettings().skipIntros).toBe(false)` after
    `storage({})`.
  - `personState.test.ts`: a profile whose `settings.skipIntros` is `true` applies `skipIntros: true` to the
    browser (`applied(profile, defaultSettings).settings.skipIntros`). Turning it on here and capturing (with a
    settings change stamp newer than `settingsAt`) writes `true` into the profile. Use the file's `state()` and
    profile helpers.
- [ ] **Step 2: Run** `npx vitest run src/lib/settings.test.ts src/lib/profiles/personState.test.ts`. Expected:
  FAIL.
- [ ] **Step 3: Implement.**
  - `settings.ts`:
    - add `/** TV episodes skip their intro by themselves when its times are known (per profile). */ skipIntros: boolean;`
      to `AppSettings`;
    - add `skipIntros: false,` to `defaultSettings`;
    - add `"skipIntros"` to `PERSONAL_KEYS`.
  - `personState.ts`:
    - in `personalFrom` add `out.skipIntros = settings.skipIntros;`;
    - in `withPersonal` add `skipIntros: personal.skipIntros,`;
    - in `samePersonal` add `p.skipIntros` to the list.
- [ ] **Step 4: Run** the same tests. Expected: PASS.
- [ ] **Step 5: The pill** `src/components/player/SkipIntro.tsx`:

```tsx
/** Skip Intro (and, after an automatic skip, "Intro skipped" for 3 s). Shown even when the controls have faded. */
export function SkipIntro({ state, bottom, onSkip }: { state: "offer" | "skipped"; bottom: number; onSkip: () => void }) {
  if (state === "skipped") return <div className="pill pill-small skip-intro" role="status" style={{ bottom }}>Intro skipped</div>;
  return <button type="button" className="pill skip-intro" style={{ bottom }} onClick={(e) => { e.stopPropagation(); onSkip(); }}>Skip Intro</button>;
}
```

  In `styles.css`, next to `.resume-notice`:

```css
.skip-intro { position: absolute; right: 24px; z-index: 3; transition: bottom 0.2s ease; }
.player-quiet .skip-intro { opacity: 1; pointer-events: auto; }
```

- [ ] **Step 6: Wire into `Player.tsx`.**
  - **Setup.**

    ```tsx
    const intro = useMemo(() => new IntroTracker({ lookup: theIntroDBRange, cache: browserIntroCache }), [id]);
    const [introUI, setIntroUI] = useState<"offer" | "skipped" | null>(null);
    const introUIRef = useRef(introUI); introUIRef.current = introUI;
    const resumeTarget = useRef<number>();      // set to resumeAt where it is computed
    const landed = useRef(false);
    const marksRef = useRef(marks); marksRef.current = marks;
    const settingsRef = useRef(settings); settingsRef.current = settings;
    useEffect(() => {
      const m = entry?.match;
      intro.start({ show: m?.kind === "tv" ? m.tmdbID : undefined, season: m?.season, episode: m?.episode, duration: entry?.duration });
      return () => intro.cancel();
    }, [intro]);
    useEffect(() => { if (chaptersKnown) intro.chaptersKnown(); }, [intro, chaptersKnown]);
    ```

  - **Each tick.** A function the `onTimeUpdate` handler calls after `setTime`:

    ```tsx
    const tickIntro = (el: HTMLVideoElement) => {
      intro.resolve(el.duration, marksRef.current);
      if (!landed.current && !startLanded(el.currentTime, resumeTarget.current)) return;
      landed.current = true;
      const action = intro.update(el.currentTime, settingsRef.current.skipIntros);
      if (action.type === "autoSkip") {
        seekTo(action.to);
        setIntroUI("skipped");
        window.setTimeout(() => setIntroUI((s) => (s === "skipped" ? null : s)), 3000);
      } else {
        setIntroUI((s) => (s === "skipped" ? s : action.type === "offer" ? "offer" : null));
      }
    };
    const skipIntro = useCallback(() => {
      const r = intro.range;
      if (!r) return;
      intro.skipped();
      seekTo(r.end);
      setIntroUI(null);
      poke();
    }, [intro, poke]);
    ```

    Here `seekTo` is the Player's existing seek helper. If it's declared later in the component, define these
    after it.
  - **Render**, after the NextUpCard:
    `{introUI && !error && <SkipIntro state={introUI} bottom={chrome ? lift + 16 : 24} onSkip={skipIntro} />}`.
  - **Key.** `case "s": if (introUIRef.current === "offer") { e.preventDefault(); skipIntro(); } break;`.
  - **Shortcuts.** The line appends ` · S skip intro` when `introUI === "offer"`.
  - **Resume target.** Set `resumeTarget.current = resumeAt || undefined;` where `resumeAt` is computed, before
    playback starts.
- [ ] **Step 7: Settings.**
  - `PlaybackPage` wraps its `Group` in a fragment and adds a second group:

    ```tsx
    <Group footer="Skips the opening titles of TV episodes when their times are known. Otherwise a Skip Intro button shows while they play.">
      <ToggleRow label="Skip intros automatically" checked={s.skipIntros} onChange={(skipIntros) => updateSettings({ skipIntros })} />
    </Group>
    ```

  - `AboutPage` adds, after the TMDB line:
    `<p className="muted small">Intro times: TheIntroDB (theintrodb.org), community data, used read-only.</p>`.
- [ ] **Step 8: Checks.** Run the four checks and restore `tsconfig.tsbuildinfo`. The first-load chunk grows only
  by the settings key.
- [ ] **Step 9: Commit.** `git add -A src && git commit -m "Player: Skip Intro, and Skip intros automatically per profile"`.

---

### Task 7: Switching version partway through

**Files:**
- Create: `src/lib/library.copies.test.ts`
- Modify: `src/lib/library.ts`, `src/lib/positionSync.ts` and `positionSync.test.ts`, `src/pages/Player.tsx`
- Port: `LibraryIndex+Copies.swift`; tests `SwitchVersionResumeTests.swift`.

**Interfaces:**
- Consumes: `reachedWatched` (Task 4), `STARTED_SECONDS`.
- Produces:

```ts
// library.ts (LibraryIndex)
copies(match: Pick<LibraryMatch, "tmdbID" | "kind" | "season" | "episode">): LibraryEntry[];
otherCopies(entry: LibraryEntry): LibraryEntry[];
lastWatchedCopy(copies: LibraryEntry[]): LibraryEntry | undefined;
/** Where to start `entry` to resume, and the copy the position came from when it's another one. */
resumeForTitleOf(entry: LibraryEntry): { seconds: number; fromCopy?: number };
resumeSecondsForTitleOf(entry: LibraryEntry): number;
// positionSync.ts
fetchAll(putio: StartFromClient, fileIDs: number[], timeoutMs: number): Promise<void>;   // in parallel; never rejects
```

- [ ] **Step 1: Failing test** `src/lib/library.copies.test.ts`:

```ts
import { beforeEach, describe, expect, it } from "vitest";
import type { PutioClient, PutioFile } from "../api/putio";
import { LibraryIndex, type LibraryEntry } from "./library";
import { memoryLocalStorage } from "./testStorage";

beforeEach(() => { memoryLocalStorage(); });

const t0 = 1_800_000_000_000;
const file = (id: number, name: string, extra: Partial<PutioFile> = {}): PutioFile => ({ id, name, file_type: "VIDEO", ...extra });

/** Movies 1, 2 (Dune, 693134); episodes 3, 4 (S01E01) and 5 (S01E02) of 95396; 6 is a show with Dune's TMDB id. */
async function library(starts: Record<number, number> = {}) {
  const tree: Record<number, PutioFile[]> = {
    0: [{ id: 90, name: "Movies", file_type: "FOLDER" }, { id: 91, name: "TV Series", file_type: "FOLDER" }],
    90: [file(1, "Dune.2021.1080p.mkv", { start_from: starts[1] }), file(2, "Dune.2021.2160p.mkv", { start_from: starts[2] })],
    91: [file(3, "Severance.S01E01.1080p.mkv"), file(4, "Severance.S01E01.720p.mkv"), file(5, "Severance.S01E02.1080p.mkv"), file(6, "Odd.S01E01.mkv")],
  };
  const putio = { list: async (id: number) => ({ files: tree[id] ?? [] }) } as unknown as PutioClient;
  const search = async (kind: "movie" | "tv", title: string) =>
    kind === "movie" ? [{ tmdbID: 693134, title: "Dune", year: 2021 }] : title.startsWith("Odd") ? [{ tmdbID: 693134, title: "Odd", year: 2020 }] : [{ tmdbID: 95396, title: "Severance", year: 2022 }];
  const index = new LibraryIndex();
  await index.refresh(putio, search);
  return index;
}
const entry = (lib: LibraryIndex, id: number) => lib.entries.find((e) => e.id === id)!;

describe("switching version partway through", () => {
  it("another copy starts where the first was left", async () => {
    const lib = await library();
    lib.noteProgress(1, 3733, 9000, t0);
    expect(lib.resumeForTitleOf(entry(lib, 2))).toEqual({ seconds: 3733, fromCopy: 1 });
  });
  it("the newest position wins", async () => {
    const lib = await library();
    lib.noteProgress(1, 3733, 9000, t0);
    lib.noteProgress(2, 1200, 9000, t0 + 60_000);
    expect(lib.resumeSecondsForTitleOf(entry(lib, 1))).toBe(1200);
  });
  it("a copy with its own newer position keeps it", async () => {
    const lib = await library();
    lib.noteProgress(1, 3733, 9000, t0);
    lib.noteProgress(2, 1200, 9000, t0 + 60_000);
    expect(lib.resumeForTitleOf(entry(lib, 2))).toEqual({ seconds: 1200 });
  });
  it("episodes carry only between copies of the same episode", async () => {
    const lib = await library();
    lib.noteProgress(3, 900, 3000, t0);
    expect(lib.resumeSecondsForTitleOf(entry(lib, 4))).toBe(900);
    expect(lib.resumeSecondsForTitleOf(entry(lib, 5))).toBe(0);
  });
  it("a movie and a show with the same TMDB id don't share", async () => {
    const lib = await library();
    lib.noteProgress(1, 3733, 9000, t0);
    expect(lib.resumeSecondsForTitleOf(entry(lib, 6))).toBe(0);
  });
  it("a copy watched to the end starts another at 0, not at its older position", async () => {
    const lib = await library();
    lib.noteProgress(1, 3000, 9000, t0);
    lib.noteWatched(2, 9000, t0 + 60_000);
    expect(lib.resumeSecondsForTitleOf(entry(lib, 1))).toBe(0);
  });
  it("a position in the credits counts as watched", async () => {
    const lib = await library();
    lib.noteProgress(2, 5, 7200, t0 - 1000);      // a peek: copy 2's length is known
    lib.noteProgress(1, 7000, 7200, t0);
    expect(lib.resumeSecondsForTitleOf(entry(lib, 2))).toBe(0);
  });
  it("a position past a shorter copy's end starts it over", async () => {
    const lib = await library();
    lib.noteProgress(2, 5, 3000, t0 - 1000);
    lib.noteProgress(1, 3500, 9000, t0);
    expect(lib.resumeSecondsForTitleOf(entry(lib, 2))).toBe(0);
  });
  it("a new copy not in the library yet carries too", async () => {
    const lib = await library();
    lib.noteProgress(1, 3733, 9000, t0);
    const fresh: LibraryEntry = { id: 9, name: "Dune.2021.REMUX.mkv", startFrom: 0, match: entry(lib, 1).match };
    expect(lib.resumeSecondsForTitleOf(fresh)).toBe(3733);
  });
  it("a short peek at another copy doesn't hide the real position", async () => {
    const lib = await library();
    lib.noteProgress(1, 3733, 9000, t0);
    lib.noteProgress(2, 5, 9000, t0 + 60_000);
    expect(lib.resumeSecondsForTitleOf(entry(lib, 1))).toBe(3733);
    expect(lib.resumeSecondsForTitleOf(entry(lib, 2))).toBe(3733);
  });
  it("put.io-only positions go by the furthest; a copy's own wins when none is stamped", async () => {
    const lib = await library({ 1: 3000, 2: 1200 });
    expect(lib.resumeSecondsForTitleOf(entry(lib, 1))).toBe(3000);
    expect(lib.resumeSecondsForTitleOf(entry(lib, 2))).toBe(1200);
  });
  it("a put.io-only short peek is ignored", async () => {
    const lib = await library({ 1: 3000, 2: 5 });
    expect(lib.resumeSecondsForTitleOf(entry(lib, 2))).toBe(3000);
  });
});
```

  - **Two checks before running.**
    - Check that `refresh` matches the Movies files as movies and the TV Series files as episodes with this
      `search` (see `library.test.ts`). If a folder name is needed for matching, adjust the tree and keep the
      ids.
    - If `LibraryEntry` requires more fields than the literal in "a new copy…", fill them from `entry(lib, 1)`
      with `{ ...entry(lib, 1), id: 9, name: … }`.
  - **No-stamp case.** Native also has a third copy at 0 that starts at 3000. Here copies 1 and 2 are the only
    Dune files, so the case "no position of its own" is covered by "another copy starts where…".
  - **positionSync.** In `positionSync.test.ts` add: `fetchAll` reads every id it is given, and one failing id
    doesn't stop the others or reject.
- [ ] **Step 2: Run** `npx vitest run src/lib/library.copies.test.ts src/lib/positionSync.test.ts`. Expected: FAIL
  (`resumeForTitleOf` is not a function).
- [ ] **Step 3: Implement** in `LibraryIndex` (next to `resumeSeconds`):

```ts
  /** The copies of a title in the library: the same movie, or the same episode of a show (none for a show file that
   * isn't one episode). */
  copies(match: Pick<LibraryMatch, "tmdbID" | "kind" | "season" | "episode">): LibraryEntry[] {
    if (match.kind === "tv" && (match.season === undefined || match.episode === undefined)) return [];
    return this.entries.filter((e) => e.match?.tmdbID === match.tmdbID && e.match.kind === match.kind
      && (match.kind === "movie" || (e.match.season === match.season && e.match.episode === match.episode)));
  }

  otherCopies(entry: LibraryEntry): LibraryEntry[] {
    return entry.match ? this.copies(entry.match).filter((e) => e.id !== entry.id) : [];
  }

  /** The copy watched most recently, else the furthest; a short peek (under 30 s) doesn't count. */
  lastWatchedCopy(copies: LibraryEntry[]): LibraryEntry | undefined {
    let best: { entry: LibraryEntry; order: number; seconds: number } | undefined;
    for (const copy of copies) {
      const seconds = this.resumeSeconds(copy);
      if (!this.hasCopyPosition(copy, seconds)) continue;
      const order = this.watchOrder(copy.id);
      if (best && (order !== best.order ? order < best.order : seconds < best.seconds)) continue;
      best = { entry: copy, order, seconds };
    }
    return best?.entry;
  }

  /** Its own position, unless another copy was watched more recently: then that one's (0 when that copy was watched
   * to the end, or when this copy is too short for it or it's at this copy's watched point). */
  resumeForTitleOf(entry: LibraryEntry): { seconds: number; fromCopy?: number } {
    const own = this.entryOf(entry.id) ?? entry;
    const ownSeconds = this.resumeSeconds(own);
    const latest = this.lastWatchedCopy(this.otherCopies(own));
    if (!latest) return { seconds: ownSeconds };
    if (this.hasCopyPosition(own, ownSeconds) && this.watchOrder(latest.id) <= this.watchOrder(own.id)) return { seconds: ownSeconds };
    if (this.isFileWatched(latest.id)) return { seconds: 0 };
    const carried = this.resumeSeconds(latest);
    const length = this.durations[own.id] ?? own.duration;
    if (length !== undefined && length > 0 && (carried >= length || reachedWatched(carried, length))) return { seconds: 0 };
    return { seconds: carried, fromCopy: latest.id };
  }

  resumeSecondsForTitleOf(entry: LibraryEntry): number { return this.resumeForTitleOf(entry).seconds; }

  private hasCopyPosition(entry: LibraryEntry, seconds: number): boolean { return seconds >= STARTED_SECONDS || this.isFileWatched(entry.id); }
  private watchOrder(id: number): number { return this.positions[id]?.watchedAt ?? -Infinity; }
```

  Import `reachedWatched` from `./watched` if `library.ts` doesn't already. `positionSync.ts`:

```ts
  /** put.io's positions for several files at once (a title's copies), each within `timeoutMs`; failures skipped. */
  async fetchAll(putio: StartFromClient, fileIDs: number[], timeoutMs: number): Promise<void> {
    await Promise.all([...new Set(fileIDs)].map((id) => this.fetch(putio, id, timeoutMs).catch(() => {})));
  }
```

- [ ] **Step 4: Run** the tests. Expected: PASS. Then `npm test`: all pass.
- [ ] **Step 5: The Player.**
  - The position read becomes
    `void positionSync.fetchAll(putio, [id, ...(entry ? lib.otherCopies(entry).map((e) => e.id) : [])], PLAYER_TIMEOUT_MS).finally(…)`
    (it never rejects, so drop the `.catch`).
  - `startAt` becomes:

    ```tsx
    const resume = from === null && entry ? lib.resumeForTitleOf(entry) : undefined;
    const startAt = from !== null ? Number(from)
      : resume ? resume.seconds : lib.position(id)?.seconds ?? (lib.followsSharedWatchState ? file.data?.start_from ?? 0 : 0);
    ```

  - Add `const [resumedFromCopy, setResumedFromCopy] = useState(false);` and set it next to `setResumedFrom`:
    `setResumedFromCopy(resumeAt > 0 && resume?.fromCopy !== undefined);`.
  - The notice text becomes
    `Resumed at {clock(resumedFrom)}{resumedFromCopy ? " from another version" : ""} · Start over`.
- [ ] **Step 6: Checks.** Run the four checks and restore `tsconfig.tsbuildinfo`.
- [ ] **Step 7: Commit.** `git add -A src && git commit -m "Switching version partway through starts where the other copy was left"`.

---

### Task 8: Several subtitle languages and the list grouped by language

**Files:**
- Modify:
  - `src/components/player/subtitles.ts` and `subtitles.test.ts`;
  - `src/components/player/useSubtitles.ts`, `src/components/player/SubtitleMenu.tsx`;
  - `src/lib/settings.ts` and `settings.test.ts`;
  - `src/components/settings/Pages.tsx`, `src/pages/Settings.tsx`, `src/styles.css`.
- Port: `SubtitleMenu.swift` (`SubtitleLanguages.clean` / `moving`, `SubtitleMenu.groups`, `SubtitleTiming`); tests `SubtitleMenuTests.swift`.

**Interfaces:**
- Consumes: `PutioSubtitle`; `languageName`, `normalizeLanguage`, `trackTags`, `trackOrigin` (existing).
- Produces:

```ts
// settings.ts
export function cleanLanguages(list: readonly string[]): string[];          // trimmed, no empties, each once
export function moveLanguage(list: readonly string[], index: number, offset: number): string[];   // unchanged past either end
// subtitles.ts
export function trackLanguageCode(track: PutioSubtitle): string | undefined;   // ISO 639-1, from the code or the name
export function bestTrackFor(tracks: PutioSubtitle[], languages: readonly string[]): PutioSubtitle | undefined;
export interface LanguageGroup { language?: string; name: string; rows: (TrackRow & { origin: string })[] }
export function subtitleGroups(tracks: PutioSubtitle[], preferred: readonly string[]): LanguageGroup[];
export const TIMING_STEPS: readonly number[];   // [-5, -1, -0.5, 0.5, 1, 5]
export function timingLabel(offset: number): string;   // "In sync", "+0.5 s", "−10.0 s"
export function stepTitle(step: number): string;      // "−5 s", "+0.5 s"
export function spokenStep(step: number): string;     // "Show subtitles 1 second earlier"
/** OpenSubtitles: the listed languages in order; the first with results. */
export function searchInOrder<T>(languages: readonly string[], search: (language: string) => Promise<T[]>): Promise<{ language?: string; results: T[] }>;
```

- [ ] **Step 1: Failing tests.** Add to `subtitles.test.ts` (`t` builds a `PutioSubtitle`):

```ts
const t = (key: string, language_code?: string, source?: string, name?: string, language?: string): PutioSubtitle => ({ key, language_code, source, name, language });

describe("several languages", () => {
  it("picks a track in the first language that has any", () => {
    const tracks = [t("de1", "de", "mkv"), t("en1", "en", "opensubtitles")];
    expect(bestTrackFor(tracks, ["fr", "en", "de"])?.key).toBe("en1");
    expect(bestTrackFor(tracks, ["fr"])).toBeUndefined();
    expect(bestTrackFor(tracks, [])).toBeUndefined();
  });
});

describe("groups by language", () => {
  it("preferred first in order, the rest by name, Other last; origins named", () => {
    const groups = subtitleGroups([t("a", "de", "mkv"), t("b", "en", "mkv"), t("c", "fr"), t("d", "en"), t("e")], ["fr", "en"]);
    expect(groups.map((g) => g.name)).toEqual(["French", "English", "German", "Other"]);
    expect(groups[1].rows.map((r) => r.origin)).toEqual(["In the File", "put.io"]);
  });
});

describe("timing", () => {
  it("labels and steps", () => {
    expect(timingLabel(0)).toBe("In sync");
    expect(timingLabel(0.04)).toBe("In sync");
    expect(timingLabel(0.5)).toBe("+0.5 s");
    expect(timingLabel(-10)).toBe("−10.0 s");
    expect(TIMING_STEPS.map(stepTitle)).toEqual(["−5 s", "−1 s", "−0.5 s", "+0.5 s", "+1 s", "+5 s"]);
    expect(spokenStep(-1)).toBe("Show subtitles 1 second earlier");
    expect(spokenStep(0.5)).toBe("Show subtitles 0.5 seconds later");
  });
});

describe("OpenSubtitles in order", () => {
  it("stops at the first language with results", async () => {
    const asked: string[] = [];
    const found = await searchInOrder(["fr", "en", "de"], async (l) => { asked.push(l); return l === "en" ? [1, 2] : []; });
    expect(found).toEqual({ language: "en", results: [1, 2] });
    expect(asked).toEqual(["fr", "en"]);
  });
  it("none anywhere", async () => {
    expect(await searchInOrder([], async () => [1])).toEqual({ results: [] });
  });
});
```

  - **`settings.test.ts`.** Add, importing from `./settings`:

    ```ts
    it("cleans and moves the subtitle language list", () => {
      expect(cleanLanguages([" en", "", "fr", "en"])).toEqual(["en", "fr"]);
      expect(moveLanguage(["en", "fr", "de"], 2, -1)).toEqual(["en", "de", "fr"]);
      expect(moveLanguage(["en", "fr"], 0, -1)).toEqual(["en", "fr"]);
    });
    ```
  - **`languageName`.** If `languageName("de")` doesn't give "German" in the node test environment (the `Intl`
    data), compare against `languageName("de")` rather than the literal.
- [ ] **Step 2: Run** `npx vitest run src/components/player/subtitles.test.ts src/lib/settings.test.ts`. Expected:
  FAIL.
- [ ] **Step 3: Implement.**

```ts
// settings.ts
export function cleanLanguages(list: readonly string[]): string[] {
  const seen = new Set<string>();
  return list.map((l) => l.trim()).filter((l) => l !== "" && !seen.has(l) && (seen.add(l), true));
}
export function moveLanguage(list: readonly string[], index: number, offset: number): string[] {
  const target = index + offset;
  if (index < 0 || index >= list.length || target < 0 || target >= list.length) return [...list];
  const out = [...list];
  [out[index], out[target]] = [out[target], out[index]];
  return out;
}
```

```ts
// subtitles.ts (additions)
export function trackLanguageCode(track: PutioSubtitle): string | undefined {
  const code = normalizeLanguage(track.language_code);
  if (code) return code;
  const name = (track.language ?? "").trim().toLowerCase();
  if (!name) return undefined;
  return SEARCH_LANGUAGES.find((c) => languageName(c).toLowerCase() === name);
}

export function bestTrackFor(tracks: PutioSubtitle[], languages: readonly string[]): PutioSubtitle | undefined {
  for (const language of languages) {
    const found = bestTrack(tracks, language);
    if (found) return found;
  }
  return undefined;
}

export interface LanguageGroup { language?: string; name: string; rows: (TrackRow & { origin: string })[] }

export function subtitleGroups(tracks: PutioSubtitle[], preferred: readonly string[]): LanguageGroup[] {
  const rows = groupTracks(tracks).flatMap((g) => g.rows).map((r) => ({ ...r, origin: r.track.source === "mkv" || trackOrigin(r.track) === "inside" ? "In the File" : "put.io" }));
  const byLanguage = new Map<string, typeof rows>();
  const unknown: typeof rows = [];
  for (const r of rows) {
    const code = trackLanguageCode(r.track);
    if (!code) unknown.push(r);
    else byLanguage.set(code, [...(byLanguage.get(code) ?? []), r]);
  }
  const first = [...new Set(preferred.map((p) => normalizeLanguage(p)).filter(Boolean))].filter((c) => byLanguage.has(c));
  const rest = [...byLanguage.keys()].filter((c) => !first.includes(c))
    .sort((a, b) => languageName(a).localeCompare(languageName(b)) || a.localeCompare(b));
  const groups: LanguageGroup[] = [...first, ...rest].map((c) => ({ language: c, name: languageName(c), rows: byLanguage.get(c)! }));
  if (unknown.length) groups.push({ name: "Other", rows: unknown });
  return groups;
}

export const TIMING_STEPS = [-5, -1, -0.5, 0.5, 1, 5] as const;
export function timingLabel(offset: number): string {
  const tenths = Math.round(offset * 10) / 10;
  if (tenths === 0) return "In sync";
  return `${tenths < 0 ? "−" : "+"}${Math.abs(tenths).toFixed(1)} s`;
}
export const stepTitle = (step: number) => `${step < 0 ? "−" : "+"}${Math.abs(step)} s`;
export function spokenStep(step: number): string {
  const amount = Math.abs(step);
  return `Show subtitles ${amount} ${amount === 1 ? "second" : "seconds"} ${step < 0 ? "earlier" : "later"}`;
}

export async function searchInOrder<T>(languages: readonly string[], search: (language: string) => Promise<T[]>): Promise<{ language?: string; results: T[] }> {
  for (const language of languages) {
    const results = await search(language);
    if (results.length) return { language, results };
  }
  return { results: [] };
}
```

  - **Imports.** `subtitles.ts` doesn't import `settings.ts`: the preferred list is de-duplicated in place with
    a `Set`, to avoid an import cycle.
  - **Ordering.** The existing `groupTracks` ordering (inside, folder, put.io) and its "Track N" numbering stay
    within each language.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: `useSubtitles`.**
  - **Restore.** Swap
    `const preferred = settings.subtitleLanguage ? bestTrack(list, settings.subtitleLanguage) : undefined;` for
    `const preferred = bestTrackFor(list, settings.subtitleLanguages);`. The effect's dependency
    `settings.subtitleLanguage` becomes `settings.subtitleLanguages.join(",")`.
  - **OpenSubtitles.** The search query, when the manual `language` hasn't been touched (track that with a
    `languageTouched` ref set by `setLanguage`), runs
    `searchInOrder(settings.subtitleLanguages.map(openSubtitlesCode), (l) => findSubtitles(apiKey!, { ...video, language: l }))`
    and shows the first language with results. With an empty list, or after a manual pick, it searches the one
    `language` as today. The query key gains `settings.subtitleLanguages.join(",")` and `languageTouched`.
    Expose the answering language as `openSubtitles.language` (the picker shows it).
  - **Return.** It also returns `groups: subtitleGroups(tracks, settings.subtitleLanguages)` in place of the
    origin groups, and `offset` (the current choice's offset).
- [ ] **Step 6: `SubtitleMenu.tsx`.**
  - **Showing.** In the "Showing" section, replace the ±0.5 pair with
    `TIMING_STEPS.map((step) => <button key={step} type="button" className="pill pill-small" aria-label={spokenStep(step)} onClick={() => shiftTiming(step)}>{stepTitle(step)}</button>)`,
    plus `<button type="button" className="pill pill-small" disabled={offset === 0} onClick={() => shiftTiming(-offset)}>Reset</button>`.
    The label uses `timingLabel(choice.offset)`; delete the local `timing` helper.
  - **put.io's tracks.** In place of the "On put.io" origin groups, render `groups`:
    - one section per group, its heading `group.name`;
    - each row's title as today (language, detail, tags) and a second muted line `row.origin`.
  - **Order.** "Off" stays first. The OpenSubtitles section stays below, headed "Search OpenSubtitles", with its
    rows' second line "OpenSubtitles".
- [ ] **Step 7: Settings → Subtitles.** Replace the single "Language" row with a "Subtitle Languages" group:

```tsx
function SubtitleLanguagesGroup() {
  const s = useSettings();
  const list = s.subtitleLanguages;
  const set = (next: string[]) => updateSettings((c) => ({ ...c, subtitleLanguages: cleanLanguages(next) }));
  const addable = languages.filter((l) => !list.includes(l.code));
  return (
    <Group title="Subtitle Languages" footer="Subtitles turn on in the first of these that a video has. Use the arrows to change the order.">
      {list.length === 0 && <Row label="Off" />}
      {list.map((code, i) => (
        <Row key={code} label={languageName(code) ?? code}>
          <span className="language-order" role="group" aria-label={languageName(code) ?? code}>
            <button type="button" className="icon-button" aria-label="Move up" disabled={i === 0} onClick={() => set(moveLanguage(list, i, -1))}>↑</button>
            <button type="button" className="icon-button" aria-label="Move down" disabled={i === list.length - 1} onClick={() => set(moveLanguage(list, i, 1))}>↓</button>
            <button type="button" className="pill pill-small" onClick={() => set(list.filter((c) => c !== code))}>Remove</button>
          </span>
        </Row>
      ))}
      <SelectRow label="Add Language" value={null} options={[{ value: null, label: "Choose…" }, ...addable.map((l) => ({ value: l.code, label: l.name }))]}
        onChange={(code) => { if (code) set([...list, code]); }} />
    </Group>
  );
}
```

  - **Fit the code to `settings.ts`.** Use the real shape of its `languages` list and `languageName` (for
    example `{ code, name }`; check with `grep -n "export const languages" -A 3 src/lib/settings.ts`). Use the
    up and down arrow icons the repo already has (`grep -n "Chevron\|Arrow" src/components/icons*`), if any, in
    place of ↑/↓. The group's label names the language, so screen readers hear "French, Move up". Add
    `.language-order { display: inline-flex; gap: 6px; align-items: center; }` to `styles.css`.
  - **Index.** On the Settings index (`src/pages/Settings.tsx`), the Subtitles NavRow's value becomes
    `s.subtitleLanguages.length === 0 ? "Off" : s.subtitleLanguages.length === 1 ? languageName(s.subtitleLanguages[0]) : \`${languageName(s.subtitleLanguages[0])} + ${s.subtitleLanguages.length - 1} more\``.
  - **Cleanup.** `pickSubtitleLanguage` stays (part 2 uses it). The old "Language" SelectRow and its footer go.
- [ ] **Step 8: Checks.** Run the four checks and restore `tsconfig.tsbuildinfo`.
- [ ] **Step 9: Commit.** `git add -A src && git commit -m "Subtitles: several languages in order, the list grouped by language, finer timing"`.

---
### Task 9: Ratings in the profile, and "Ask for a rating after watching"

**Files:**
- Create: `src/lib/ratings.ts`, `src/lib/ratings.test.ts`
- Modify:
  - `src/lib/storage.ts` (`ratings: "pc.ratings.v1"`, `ratingAsks: "pc.ratingAsks.v1"`);
  - `src/lib/personChanges.ts` (part `"ratings"`), `src/lib/personClear.ts`, `src/lib/signOut.ts` and its test;
  - `src/lib/settings.ts` and its test;
  - `src/lib/profiles/personState.ts` and its test;
  - `src/lib/profiles/controller.ts` and its test;
  - `src/components/settings/Pages.tsx`.
- Port: `AppModel+Ratings.swift` (`rate`, `shouldAskToRate`, `markAsked`).

**Interfaces:**
- Consumes:
  - `TitleRating` and `mergeRatings` (`profileFile.ts`, `logs.ts`);
  - `parseTitleKey` (`titleMarks.ts`);
  - `stampChange` (`personChanges.ts`);
  - `PersonalSettings.askForRating` (part 2).
- Produces:

```ts
// ratings.ts
export const MAX_ASKS = 500;
export function allRatings(): Record<string, TitleRating>;
export function ratingEntry(key: string): TitleRating | undefined;        // a dated clear is an entry
export function ratingFor(key: string): number | undefined;               // the value; undefined when none or cleared
/** Native rate(): 1–10 or null, a valid title key, the same value again is no change; at = max(now, current.at + 1). */
export function rate(key: string, value: number | null, now?: number): boolean;
export function replaceRatings(ratings: Record<string, TitleRating>): void;  // applying a profile (no stamp)
export function clearRatings(): void;
export function subscribeRatings(listener: () => void): () => void;
export function wasAsked(profileID: string, key: string): boolean;
export function markAsked(profileID: string, key: string): void;          // newest last, 500 per profile
export function clearRatingAsks(): void;
// settings.ts
AppSettings.askForRating: boolean   // default true; in PERSONAL_KEYS
// personState.ts
PersonState.ratings: Record<string, TitleRating>; Applied.ratings: Record<string, TitleRating>;
```

- [ ] **Step 1: Failing tests** `src/lib/ratings.test.ts`:

```ts
import { beforeEach, describe, expect, it } from "vitest";
import { changedAt } from "./personChanges";
import { MAX_ASKS, markAsked, rate, ratingEntry, ratingFor, replaceRatings, wasAsked } from "./ratings";
import { memoryLocalStorage } from "./testStorage";

beforeEach(() => { memoryLocalStorage(); });

describe("rating a title", () => {
  it("saves 1–10 with a date and stamps the change", () => {
    expect(rate("m:949", 8, 1000)).toBe(true);
    expect(ratingEntry("m:949")).toEqual({ value: 8, at: 1000 });
    expect(ratingFor("m:949")).toBe(8);
    expect(changedAt().ratings).toBe(1000);
  });
  it("the same value again is no change; a newer one is dated after the last", () => {
    rate("m:949", 8, 1000);
    expect(rate("m:949", 8, 2000)).toBe(false);
    expect(rate("m:949", 9, 500)).toBe(true);
    expect(ratingEntry("m:949")).toEqual({ value: 9, at: 1001 });
  });
  it("a clear is a dated entry with no value", () => {
    rate("e:1396:1:2", 7, 1000);
    expect(rate("e:1396:1:2", null, 2000)).toBe(true);
    expect(ratingEntry("e:1396:1:2")).toEqual({ value: null, at: 2000 });
    expect(ratingFor("e:1396:1:2")).toBeUndefined();
    expect(rate("m:1", null, 1)).toBe(false);
  });
  it("refuses other values and keys", () => {
    for (const v of [0, 11, 7.5, Number.NaN]) expect(rate("m:949", v, 1)).toBe(false);
    expect(rate("nonsense", 5, 1)).toBe(false);
  });
  it("applying a profile replaces them without a stamp", () => {
    replaceRatings({ "m:603": { value: 10, at: 5 } });
    expect(ratingFor("m:603")).toBe(10);
    expect(changedAt().ratings).toBeUndefined();
  });
});

describe("asks", () => {
  it("per profile, the newest 500", () => {
    markAsked("p1", "m:1");
    expect(wasAsked("p1", "m:1")).toBe(true);
    expect(wasAsked("p2", "m:1")).toBe(false);
    for (let i = 2; i <= MAX_ASKS + 1; i++) markAsked("p1", `m:${i}`);
    expect(wasAsked("p1", "m:1")).toBe(false);
    expect(wasAsked("p1", `m:${MAX_ASKS + 1}`)).toBe(true);
  });
});
```

  - **`settings.test.ts`.** `PERSONAL_KEYS` gains `"askForRating"` (sorted first). `askForRating` defaults to
    `true`.
  - **`personState.test.ts`.**
    - Capture merges `state.ratings` into the profile, and the newer entry wins either way:
      `{ "m:949": { value: 8, at: 5 } }` into a profile with `{ "m:949": { value: 6, at: 10 } }` keeps 6, and
      into one with `{}` gives 8.
    - `applied(profile, …).ratings` equals the profile's.
    - `askForRating: false` round-trips like `skipIntros` in Task 6.
    - The file's `state()` helper gains `ratings: {}`.
  - **`controller.test.ts`.** `emptyState()` and `FakePerson` gain `ratings`. Add one case: switching to a
    profile whose file has `ratings: { "m:949": { value: 8, at: t0 } }` writes those ratings to the browser
    (`FakePerson`'s last `write`).
  - **`signOut.test.ts`.** `forgetAccount` clears `pc.ratings.v1` and `pc.ratingAsks.v1`.
- [ ] **Step 2: Run**
  `npx vitest run src/lib/ratings.test.ts src/lib/settings.test.ts src/lib/profiles src/lib/signOut.test.ts`.
  Expected: FAIL.
- [ ] **Step 3: Implement** `src/lib/ratings.ts`:

```ts
/** The person's ratings of movies and episodes (1–10), kept with the profile ("ratings" in its file), and which
 * titles this browser already asked "How was it?" about, per profile (native AppModel+Ratings). */
import type { TitleRating } from "./profiles/profileFile";
import { parseTitleKey } from "./profiles/titleMarks";
import { stampChange } from "./personChanges";
import { keys, readJSON, writeJSON } from "./storage";

export const MAX_ASKS = 500;
const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };

export const allRatings = () => readJSON<Record<string, TitleRating>>(keys.ratings, {});
export function ratingEntry(key: string): TitleRating | undefined {
  const all = allRatings();
  return has(all, key) ? all[key] : undefined;
}
export const ratingFor = (key: string) => ratingEntry(key)?.value ?? undefined;

export function rate(key: string, value: number | null, now = Date.now()): boolean {
  if (parseTitleKey(key) === undefined) return false;
  if (value !== null && !(Number.isInteger(value) && value >= 1 && value <= 10)) return false;
  const current = ratingEntry(key);
  if ((current?.value ?? null) === value) return false;
  const at = current ? Math.max(now, current.at + 1) : now;
  const all = allRatings();
  all[key] = { value, at };
  writeJSON(keys.ratings, all);
  stampChange("ratings", at);
  emit();
  return true;
}

export function replaceRatings(ratings: Record<string, TitleRating>): void { writeJSON(keys.ratings, ratings); emit(); }
export function clearRatings(): void { writeJSON(keys.ratings, {}); emit(); }
export function subscribeRatings(listener: () => void): () => void { listeners.add(listener); return () => listeners.delete(listener); }

const asks = () => readJSON<Record<string, string[]>>(keys.ratingAsks, {});
export const wasAsked = (profileID: string, key: string) => (asks()[profileID] ?? []).includes(key);
export function markAsked(profileID: string, key: string): void {
  const all = asks();
  all[profileID] = [...(all[profileID] ?? []).filter((k) => k !== key), key].slice(-MAX_ASKS);
  writeJSON(keys.ratingAsks, all);
}
export function clearRatingAsks(): void { writeJSON(keys.ratingAsks, {}); }
```

  - **Before writing.** Check `parseTitleKey`'s export and its return for a bad key
    (`grep -n "export function parseTitleKey" -A 6 src/lib/profiles/titleMarks.ts`), and adapt the guard.
  - **Rest of the wiring.**
    - `personChanges.ts`: `PersonPart` and `PARTS` gain `"ratings"`.
    - `personClear.ts`: `clearPerson()` calls `clearRatings()`.
    - `signOut.ts`: `forgetAccount()` calls `clearRatingAsks()`.
    - `settings.ts`: add
      `/** Ask "How was it?" after a movie or episode is watched (per profile). */ askForRating: boolean;`,
      default `true`, and add it to `PERSONAL_KEYS`.
    - `personState.ts`:
      - `personalFrom` sets `out.askForRating = settings.askForRating;`;
      - `withPersonal` adds `askForRating: personal.askForRating,`;
      - `samePersonal` lists `p.askForRating`;
      - `PersonState` and `Applied` gain `ratings`;
      - `capture` sets `mine.ratings = mergeRatings(into.ratings, state.ratings);` before `mergeProfiles`;
      - `applied` returns `ratings: p.ratings`;
      - `browserPerson.read` adds `ratings: allRatings()`;
      - `browserPerson.write` calls `replaceRatings(a.ratings)` before `resetChanges()`.
    - `controller.ts`: every `Applied` literal (around line 699, `adoptChangesFromElsewhere`) adds
      `ratings: profile.ratings` (or the merged profile's), and every `PersonState` built in code adds
      `ratings`. Run `npx tsc -b` to find them all.
  - **Settings → Playback.** Add a third group:

```tsx
<Group footer="When you finish a movie or an episode, the app asks how it was, once. Your ratings stay in your profile.">
  <ToggleRow label="Ask for a rating after watching" checked={s.askForRating} onChange={(askForRating) => updateSettings({ askForRating })} />
</Group>
```

- [ ] **Step 4: Run** the tests. Expected: PASS. Then `npm test`: all pass.
- [ ] **Step 5: Checks.** Run the four checks and restore `tsconfig.tsbuildinfo`. `ratings.ts` is first-load code
  (personState imports it): note the chunk size, which should grow by about 1 kB.
- [ ] **Step 6: Commit.** `git add -A src && git commit -m "Ratings kept in the profile; Ask for a rating after watching"`.

---

### Task 10: "How was it?" after watching, and your rating on title pages

**Files:**
- Create: `src/lib/player/ratingAsk.ts` and its test; `src/state/ratingPrompt.ts` and its test;
  `src/components/RatingHost.tsx`; `src/components/RatingCard.tsx`
- Modify: `src/App.tsx`, `src/pages/Player.tsx`, `src/pages/Title.tsx`, `src/api/tmdb.ts`, `src/styles.css`
- Port: `RatingAsk.swift` (`reachedWatched`, `onClose`, `isStillFor`, `titleLine`, `RatingHold`), `RatingCard.swift`, `YourRatingLine`; tests `RatingAskTests.swift`.

**Interfaces:**
- Consumes:
  - `watchedThreshold` (Task 4);
  - `rate`, `ratingFor`, `ratingEntry`, `wasAsked`, `markAsked`, `subscribeRatings` (Task 9);
  - `titleKey` (`titleMarks.ts`);
  - `Dialog`, `useProfiles`, `useKids`, `useSettings`.
- Produces:

```ts
// ratingAsk.ts
export const HOLD_MAX_MS = 1_800_000;
export interface RatingTitle { key: string; titleLine: string; profileID: string; tmdbID: number; kind: "movie" | "tv"; season?: number; episode?: number }
export function reachedWatchedThisPlay(p: { sawWatched: boolean; position: number; duration: number; creditsStart?: number; startedAt: number; watchedBefore: boolean }): boolean;
export function onClose<T>(finished: T | undefined, held: T | undefined, nextStarting: boolean): { ask?: T; hold?: T };
export interface Held<T> { title: T; show?: number; at: number }
export function heldFor<T>(held: Held<T> | undefined, show: number | undefined, now: number): T | undefined;
export function titleLine(title: string, season?: number, episode?: number, episodeName?: string): string;
export function shouldAskToRate(p: { askForRating: boolean; hasEntry: boolean; asked: boolean; sameProfile: boolean }): boolean;
// ratingPrompt.ts
export interface RatingPrompt { title: RatingTitle; editing: boolean; approved: boolean }
export function playerClosed(fileID: number, p: { finished?: RatingTitle; show?: number; nextStarting: boolean; now?: number }): void;  // decided on the next tick
export function cancelPlayerClose(fileID: number): void;          // a remount (StrictMode) cancels the close
export function openRatingEditor(title: RatingTitle): void;
export function approveRating(): void;
export function dismissRating(): void;
export function dropHeldRating(): void;
export function currentRatingPrompt(): RatingPrompt | undefined;
export function useRatingPrompt(): RatingPrompt | undefined;
export function useYourRating(key: string | undefined): number | undefined;
// tmdb.ts
tmdb.episodeIMDbID(showID: number, season: number, episode: number): Promise<string | undefined>;
```

- [ ] **Step 1: Failing tests.**

```ts
// src/lib/player/ratingAsk.test.ts
import { describe, expect, it } from "vitest";
import { HOLD_MAX_MS, heldFor, onClose, reachedWatchedThisPlay, shouldAskToRate, titleLine } from "./ratingAsk";

const base = { sawWatched: false, duration: 3600, startedAt: 0, watchedBefore: false };

describe("did this play reach watched?", () => {
  it("the session saw it, or the close is past the point", () => {
    expect(reachedWatchedThisPlay({ ...base, sawWatched: true, position: 100 })).toBe(true);
    expect(reachedWatchedThisPlay({ ...base, position: 3240 })).toBe(true);
    expect(reachedWatchedThisPlay({ ...base, position: 3239 })).toBe(false);
  });
  it("a found credits start lowers the point", () => {
    expect(reachedWatchedThisPlay({ ...base, position: 3000, creditsStart: 2900 })).toBe(true);
  });
  it("a title watched before counts only when this play started before the point", () => {
    expect(reachedWatchedThisPlay({ ...base, position: 3500, watchedBefore: true, startedAt: 3300 })).toBe(false);
    expect(reachedWatchedThisPlay({ ...base, position: 3500, watchedBefore: true, startedAt: 100 })).toBe(true);
  });
  it("an unknown length never counts unless the session saw it", () => {
    expect(reachedWatchedThisPlay({ ...base, duration: 0, position: 10 })).toBe(false);
  });
});

describe("the close", () => {
  it("next starting holds the newest finished; otherwise asks once", () => {
    expect(onClose("b", "a", true)).toEqual({ hold: "b" });
    expect(onClose(undefined, "a", true)).toEqual({ hold: "a" });
    expect(onClose("b", "a", false)).toEqual({ ask: "b" });
    expect(onClose(undefined, "a", false)).toEqual({ ask: "a" });
    expect(onClose(undefined, undefined, false)).toEqual({});
  });
  it("a held title goes only to the same show, within 30 minutes", () => {
    const held = { title: "a", show: 1, at: 0 };
    expect(heldFor(held, 1, HOLD_MAX_MS - 1)).toBe("a");
    expect(heldFor(held, 1, HOLD_MAX_MS)).toBeUndefined();
    expect(heldFor(held, 2, 10)).toBeUndefined();
    expect(heldFor({ title: "a", at: 0 }, undefined, 10)).toBeUndefined();
  });
});

describe("asking", () => {
  it("only when on, unrated, not asked before, for the same profile", () => {
    const ok = { askForRating: true, hasEntry: false, asked: false, sameProfile: true };
    expect(shouldAskToRate(ok)).toBe(true);
    expect(shouldAskToRate({ ...ok, askForRating: false })).toBe(false);
    expect(shouldAskToRate({ ...ok, hasEntry: true })).toBe(false);
    expect(shouldAskToRate({ ...ok, asked: true })).toBe(false);
    expect(shouldAskToRate({ ...ok, sameProfile: false })).toBe(false);
  });
  it("the title line", () => {
    expect(titleLine("Dune")).toBe("Dune");
    expect(titleLine("Severance", 2, 4, "Woe's Hollow")).toBe("Severance · S2 E4 · Woe's Hollow");
    expect(titleLine("Severance", 2, 4, "")).toBe("Severance · S2 E4");
  });
});
```

```ts
// src/state/ratingPrompt.test.ts
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RatingTitle } from "../lib/player/ratingAsk";
import { cancelPlayerClose, currentRatingPrompt, dismissRating, dropHeldRating, playerClosed } from "./ratingPrompt";

const ep = (n: number): RatingTitle => ({ key: `e:1:1:${n}`, titleLine: `Show · S1 E${n}`, profileID: "p", tmdbID: 1, kind: "tv", season: 1, episode: n });
beforeEach(() => { vi.useFakeTimers(); dismissRating(); dropHeldRating(); });
afterEach(() => { vi.useRealTimers(); });

describe("the rating prompt", () => {
  it("a close asks on the next tick", () => {
    playerClosed(10, { finished: ep(1), show: 1, nextStarting: false, now: 0 });
    expect(currentRatingPrompt()).toBeUndefined();
    vi.runAllTimers();
    expect(currentRatingPrompt()?.title.key).toBe("e:1:1:1");
  });
  it("a remount of the same player (StrictMode) cancels the close", () => {
    playerClosed(10, { finished: ep(1), show: 1, nextStarting: false, now: 0 });
    cancelPlayerClose(10);
    vi.runAllTimers();
    expect(currentRatingPrompt()).toBeUndefined();
  });
  it("autoplay holds the finished episode; the last close asks about the newest", () => {
    playerClosed(10, { finished: ep(1), show: 1, nextStarting: true, now: 0 });
    vi.runAllTimers();
    expect(currentRatingPrompt()).toBeUndefined();
    playerClosed(11, { show: 1, nextStarting: false, now: 1000 });
    vi.runAllTimers();
    expect(currentRatingPrompt()?.title.key).toBe("e:1:1:1");
  });
});
```

- [ ] **Step 2: Run** `npx vitest run src/lib/player/ratingAsk.test.ts src/state/ratingPrompt.test.ts`. Expected:
  FAIL.
- [ ] **Step 3: Implement.**

```ts
// ratingAsk.ts
import { watchedThreshold } from "../watched";

export const HOLD_MAX_MS = 1_800_000;
export interface RatingTitle { key: string; titleLine: string; profileID: string; tmdbID: number; kind: "movie" | "tv"; season?: number; episode?: number }

export function reachedWatchedThisPlay(p: { sawWatched: boolean; position: number; duration: number; creditsStart?: number; startedAt: number; watchedBefore: boolean }): boolean {
  const threshold = watchedThreshold(p.duration, p.creditsStart);
  const known = Number.isFinite(threshold);
  const reached = p.sawWatched || (known && Number.isFinite(p.position) && p.position >= threshold);
  if (!reached || !p.watchedBefore) return reached;
  return known && p.startedAt < threshold;
}

export function onClose<T>(finished: T | undefined, held: T | undefined, nextStarting: boolean): { ask?: T; hold?: T } {
  const title = finished ?? held;
  if (title === undefined) return {};
  return nextStarting ? { hold: title } : { ask: title };
}

export interface Held<T> { title: T; show?: number; at: number }
export function heldFor<T>(held: Held<T> | undefined, show: number | undefined, now: number): T | undefined {
  if (!held || held.show === undefined || held.show !== show || now - held.at >= HOLD_MAX_MS) return undefined;
  return held.title;
}

export function titleLine(title: string, season?: number, episode?: number, episodeName?: string): string {
  if (season === undefined || episode === undefined) return title;
  return [title, `S${season} E${episode}`, episodeName || undefined].filter(Boolean).join(" · ");
}

export const shouldAskToRate = (p: { askForRating: boolean; hasEntry: boolean; asked: boolean; sameProfile: boolean }) =>
  p.askForRating && !p.hasEntry && !p.asked && p.sameProfile;
```

```ts
// src/state/ratingPrompt.ts
/** The pending "How was it?": set when a player closes (decided a tick later, so StrictMode's test unmount is
 * undone by the remount), held across Next Episode, shown by RatingHost outside the player. */
import { useSyncExternalStore } from "react";
import { heldFor, onClose, type Held, type RatingTitle } from "../lib/player/ratingAsk";
import { ratingFor, subscribeRatings } from "../lib/ratings";

export interface RatingPrompt { title: RatingTitle; editing: boolean; approved: boolean }
let prompt: RatingPrompt | undefined;
let held: Held<RatingTitle> | undefined;
const closes = new Map<number, ReturnType<typeof setTimeout>>();
const listeners = new Set<() => void>();
const set = (next: RatingPrompt | undefined) => { prompt = next; for (const l of listeners) l(); };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export function cancelPlayerClose(fileID: number): void {
  const timer = closes.get(fileID);
  if (timer !== undefined) clearTimeout(timer);
  closes.delete(fileID);
}

export function playerClosed(fileID: number, p: { finished?: RatingTitle; show?: number; nextStarting: boolean; now?: number }): void {
  cancelPlayerClose(fileID);
  closes.set(fileID, setTimeout(() => {
    closes.delete(fileID);
    const now = p.now ?? Date.now();
    const kept = heldFor(held, p.show, now);
    held = undefined;
    const { ask, hold } = onClose(p.finished, kept, p.nextStarting);
    if (hold) held = { title: hold, show: p.show, at: now };
    if (ask) set({ title: ask, editing: false, approved: false });
  }, 0));
}

export const openRatingEditor = (title: RatingTitle) => set({ title, editing: true, approved: true });
export const approveRating = () => { if (prompt) set({ ...prompt, approved: true }); };
export const dismissRating = () => set(undefined);
export const dropHeldRating = () => { held = undefined; };
export const currentRatingPrompt = () => prompt;
export const useRatingPrompt = () => useSyncExternalStore(subscribe, () => prompt);
export const useYourRating = (key: string | undefined) => useSyncExternalStore(subscribeRatings, () => (key ? ratingFor(key) : undefined));
```

`tmdb.ts`, inside the `tmdb` object, after `season`:

```ts
  /** One episode's IMDb id (`tt…`), from TMDB's external_ids; undefined when TMDB doesn't know it. */
  async episodeIMDbID(id: number, season: number, episode: number): Promise<string | undefined> {
    const raw = await get<{ imdb_id?: string | null }>(`tv/${id}/season/${season}/episode/${episode}/external_ids`);
    return raw.imdb_id || undefined;
  },
```

- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: The card** `src/components/RatingCard.tsx` (lazy):

```tsx
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { tmdb } from "../api/tmdb";
import { Dialog } from "./files/Dialog";
import type { RatingTitle } from "../lib/player/ratingAsk";
import { rate, ratingFor } from "../lib/ratings";
import { useKids } from "../state/kids";
import { useProfiles } from "../state/profiles";

/** "How was it?": ten choices, Save, Rate on IMDb (a link; saves first), Not now. Editing from a title page: Cancel
 * and Remove rating, no footer. */
export function RatingCard({ title, editing, onClose }: { title: RatingTitle; editing: boolean; onClose: () => void }) {
  const current = ratingFor(title.key);
  const [choice, setChoice] = useState<number | undefined>(editing ? current : undefined);
  const kids = useKids().active;
  const { controller } = useProfiles();
  const imdb = useQuery({
    queryKey: ["rating-imdb", title.kind, title.tmdbID, title.season, title.episode],
    queryFn: async () => (title.kind === "tv" && title.season !== undefined && title.episode !== undefined
      ? await tmdb.episodeIMDbID(title.tmdbID, title.season, title.episode).catch(() => undefined) : undefined)
      ?? (await tmdb.detail(title.kind, title.tmdbID)).imdbID ?? null,
    enabled: !kids,
    staleTime: 24 * 60 * 60_000,
  });
  const save = (value: number | null) => { if (rate(title.key, value)) void controller?.saveIfChanged(); };
  return (
    <Dialog title="How was it?" onClose={onClose}>
      <div className="stack-small">
        <p className="muted">{title.titleLine}</p>
        <div className="rating-choices" role="group" aria-label="Rating">
          {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
            <button key={n} type="button" className="rating-choice" aria-pressed={choice === n} aria-label={`Rate ${n} out of 10`}
              data-autofocus={n === 1 || undefined} onClick={() => setChoice(n)}>★ {n}</button>
          ))}
        </div>
        <div className="files-dialog-actions">
          {editing && current !== undefined && <button type="button" className="pill pill-danger" onClick={() => { save(null); onClose(); }}>Remove rating</button>}
          {imdb.data && !kids && (
            <a className="pill" href={`https://www.imdb.com/title/${imdb.data}/`} target="_blank" rel="noopener noreferrer"
              onClick={() => { if (choice !== undefined) save(choice); onClose(); }}>Rate on IMDb</a>
          )}
          <button type="button" className="pill" onClick={onClose}>{editing ? "Cancel" : "Not now"}</button>
          <button type="button" className="pill pill-primary" disabled={choice === undefined} onClick={() => { save(choice!); onClose(); }}>Save</button>
        </div>
        {!editing && <p className="muted small">You can turn this off in Settings.</p>}
      </div>
    </Dialog>
  );
}
```

  `useKids` is in `src/state/kids.tsx` and `useProfiles` in `src/state/profiles.tsx` (its `controller` has
  `saveIfChanged()`, part 2).
- [ ] **Step 6: The host** `src/components/RatingHost.tsx` (first-load, small):

```tsx
import { lazy, Suspense, useEffect } from "react";
import { useLocation } from "react-router-dom";
import { shouldAskToRate } from "../lib/player/ratingAsk";
import { markAsked, ratingEntry, wasAsked } from "../lib/ratings";
import { useSettings } from "../lib/settings";
import { useProfiles } from "../state/profiles";
import { approveRating, dismissRating, useRatingPrompt } from "../state/ratingPrompt";

const RatingCard = lazy(() => import("./RatingCard").then((m) => ({ default: m.RatingCard })));

/** Shows "How was it?" once the player's route has been left. */
export function RatingHost() {
  const prompt = useRatingPrompt();
  const { pathname } = useLocation();
  const settings = useSettings();
  const profileID = useProfiles().active?.id ?? "";
  const inPlayer = pathname.startsWith("/play/");
  useEffect(() => {
    if (!prompt || prompt.approved || inPlayer) return;
    const { key } = prompt.title;
    if (shouldAskToRate({ askForRating: settings.askForRating, hasEntry: ratingEntry(key) !== undefined, asked: wasAsked(profileID, key), sameProfile: prompt.title.profileID === profileID })) {
      markAsked(profileID, key);
      approveRating();
    } else dismissRating();
  }, [prompt, inPlayer, settings.askForRating, profileID]);
  if (!prompt?.approved || inPlayer) return null;
  return <Suspense fallback={null}><RatingCard title={prompt.title} editing={prompt.editing} onClose={dismissRating} /></Suspense>;
}
```

  - **App.** Render `<RatingHost />` inside the router, next to `<Routed />` (`src/App.tsx` around line 102).
  - **Profile id.** `RatingTitle.profileID` comes from the same `useProfiles().active?.id ?? ""` (`active` is
    the `Profile`, with `id`).
  - **Profile switch.** Call `dropHeldRating()` and `dismissRating()` where the profile controller switches
    profiles: find the switch in `src/state/profiles.tsx` and call both after a successful switch.
- [ ] **Step 7: The Player's close.** In `PlayerScreen`:
  - **Refs.**

    ```tsx
    const sawWatched = useRef(false);
    const watchedBefore = useRef(lib.isWatched(id));
    const nextStarting = useRef(false);
    const entryRef = useRef(entry); entryRef.current = entry;
    const activeID = useProfiles().active?.id ?? "";
    const activeIDRef = useRef(activeID); activeIDRef.current = activeID;
    const queryClient = useQueryClient();
    useEffect(() => { cancelPlayerClose(id); }, [id]);
    ```

  - **`save`.** Compute `const watchedNow = reachedWatched(position, el.duration, watchedPointRef.current);`,
    set `if (watchedNow) sawWatched.current = true;` and pass `watchedNow` to `notePlay`.
  - **`finish`.** Sets `sawWatched.current = true;`.
  - **`playNext`.** Sets `nextStarting.current = true;` before `navigate`.
  - **The close effect.** A new effect, declared after the save-on-unmount effect so it runs after it:

    ```tsx
    useEffect(() => {
      const el = video.current;
      return () => {
        const m = entryRef.current?.match;
        const key = m ? titleKey(m) : undefined;
        const duration = el?.duration ?? 0;
        const reached = Boolean(el) && reachedWatchedThisPlay({ sawWatched: sawWatched.current, position: el!.currentTime, duration: Number.isFinite(duration) ? duration : 0,
          creditsStart: watchedPointRef.current, startedAt: playStartedAt.current, watchedBefore: watchedBefore.current });
        const name = m?.kind === "tv" ? queryClient.getQueryData<Episode[]>(["season", m.tmdbID, m.season])?.find((e) => e.number === m.episode)?.name : undefined;
        const finished = m && key && reached ? { key, titleLine: titleLine(m.title, m.season, m.episode, name), profileID: activeIDRef.current,
          tmdbID: m.tmdbID, kind: m.kind, season: m.season, episode: m.episode } : undefined;
        playerClosed(id, { finished, show: m?.kind === "tv" ? m.tmdbID : undefined, nextStarting: nextStarting.current });
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    ```

    Here `titleKey` comes from `../lib/profiles/titleMarks` and `Episode` from `../api/tmdb`. If `m.kind`'s type
    is wider than `"movie" | "tv"`, skip (`finished = undefined`) for other kinds.
- [ ] **Step 8: Your rating on the title page** (`Title.tsx`, first-load, small):
  - **Movie.** In the hero `meta-row`, after the IMDb badge:

    ```tsx
    {item.kind === "movie" && movieKey && <YourRating titleKey={movieKey} watched={files.some((f) => lib.isWatched(f.id)) || lib.hasWatchedMark({ tmdbID: item.tmdbID, kind: "movie" })}
      onRate={() => openRatingEditor({ key: movieKey, titleLine: item.title, profileID, tmdbID: item.tmdbID, kind: "movie" })} />}
    ```

    with, in the same file:

    ```tsx
    function YourRating({ titleKey, watched, onRate }: { titleKey: string; watched: boolean; onRate: () => void }) {
      const value = useYourRating(titleKey);
      if (value !== undefined) return <button type="button" className="your-rating" onClick={onRate}>★ {value} Your rating</button>;
      return watched ? <button type="button" className="your-rating" onClick={onRate}>Rate</button> : null;
    }
    ```

    Here `profileID` is `useProfiles().active?.id ?? ""` and
    `const movieKey = titleKey({ tmdbID: item.tmdbID, kind: "movie" });` (`titleMarks.ts`, which returns
    `string | undefined`), declared with the component's other hooks.
  - **Episode rows** (`EpisodeRow`). Use `const key = titleKey({ tmdbID: detail.item.tmdbID, kind: "tv", season, episode: episode.number });`
    and `const yours = useYourRating(key);`. Render the menu item only when `key` is defined.
    - In the meta row, after TMDB's rating:
      `{yours !== undefined && <span className="your-rating" aria-label={`Your rating: ${yours} out of 10`}>★ {yours}</span>}`.
    - In its ⋯ menu, add an item in the same markup as the existing items
      (`grep -n 'role="menuitem"' src/pages/Title.tsx`). Its text is `yours !== undefined ? "Change Rating…" : "Rate…"`,
      and it calls
      `openRatingEditor({ key, titleLine: titleLine(detail.item.title, season, episode.number, episode.name), profileID, tmdbID: detail.item.tmdbID, kind: "tv", season, episode: episode.number })`,
      then closes the menu.
- [ ] **Step 9: Styles.**

```css
.rating-choices { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; }
.rating-choice { padding: 10px 0; border-radius: 10px; border: 1px solid var(--line, rgba(255,255,255,0.16)); background: none; color: inherit; font: inherit; cursor: pointer; }
.rating-choice[aria-pressed="true"] { background: var(--accent); color: var(--on-accent, #000); border-color: transparent; }
.your-rating { background: none; border: 0; color: var(--accent); font: inherit; padding: 0; cursor: pointer; }
span.your-rating { cursor: default; }
```

  Use the repo's real colour variables (`grep -n "^  --" src/styles.css | head -30`), in place of the
  fallbacks.
- [ ] **Step 10: Checks.** Run the four checks and restore `tsconfig.tsbuildinfo`. In the build output, check
  that a separate `RatingCard-*.js` chunk exists and that the first-load chunk is still < 500 kB.
- [ ] **Step 11: Commit.** `git add -A src && git commit -m "How was it? after watching, and your rating on title pages"`.

---

### Task 11: Fake mode for the player, docs, final checks and the visual checklist

**Files:**
- Create: `scripts/fake-media.mjs`
- Modify:
  - `src/dev/fakePutio.ts` and `fakePutio.test.ts`;
  - `vite.config.ts`, `.gitignore`, `package.json`;
  - `README.md`, `docs/FEATURES.md`, `docs/DEVELOPMENT.md`, `docs/ARCHITECTURE.md`.

**Interfaces:**
- Consumes: `mkvWithChapters` (Task 3).
- Produces: in fake mode, a second Bluey copy, Range answers, subtitles, and a playable test stream for the
  Bluey files.

- [ ] **Step 1: Failing tests** in `fakePutio.test.ts`, with the file's existing helpers for a seeded fake and an
  authorized request:
  - The seed has "Bluey.S01E01.720p.WEB.mkv" next to the 1080p one, with `GET files/<id>/start-from` → 180.
  - `GET files/<1080p id>/url` gives the download address. A `GET` of it with `Range: bytes=0-15` answers `206`
    and 16 bytes starting with `1a 45 df a3`. Without `Range` it answers `200` with the whole synthetic header.
  - `mkvChapters(rangeReader(url, fake.fetchWith(fetch)))` gives Intro 20–50, Part 1, Part 2 and Credits from
    380 (to 420).
  - `GET files/<id>/subtitles` lists 5 tracks for a Bluey file and none for Heat. `GET files/<id>/subtitles/en-mkv?format=webvtt`
    answers text starting with `WEBVTT`.
- [ ] **Step 2: Run** `npx vitest run src/dev/fakePutio.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement in `fakePutio.ts`.**
  - **Seed.** After the 1080p Bluey: `const bluey720 = video("Bluey.S01E01.720p.WEB.mkv", show.id, 7); fake.startFrom.set(bluey720.id, 180);`.
    Bump the saved state's `version` to 2 (in `serialize`, `SavedState` and `restore`'s check), so a browser with
    an older fake state gets the new seed.
  - **Synthetic bytes.** For files whose name starts with `Bluey.S01E01`, made on demand and not stored:

    ```ts
    const BLUEY_CHAPTERS = [{ name: "Intro", start: 20, end: 50 }, { name: "Part 1", start: 50 }, { name: "Part 2", start: 200 }, { name: "Credits", start: 380, end: 420 }];
    const synthetic = (file: PutioFile) => (file.name.startsWith("Bluey.S01E01") ? mkvWithChapters(BLUEY_CHAPTERS, { viaSeekHead: true, padding: 70_000 }) : undefined);
    ```

  - **`download(url, request)`.** Its data is `this.bytes.get(id) ?? synthetic(file)`. With
    `Range: bytes=a-b` it answers `206` with `data.slice(a, b + 1)` and `content-range`; otherwise `200`.
    `handle` passes `request`.
  - **Subtitles.** For Bluey files `GET subtitles` answers:

    ```ts
    [{ key: "en-mkv", language: "English", language_code: "eng", name: "English", source: "mkv" },
     { key: "fr-mkv", language: "French", language_code: "fre", name: "Français", source: "mkv" },
     { key: "en-sdh", language: "English", language_code: "eng", name: "English SDH", source: "opensubtitles" },
     { key: "de", language: "German", language_code: "ger", name: "Deutsch", source: "folder" },
     { key: "x", name: "Track 5" }]
    ```

    Match the `source` values to what `trackOrigin` reads (`grep -n "export function trackOrigin" -A 20 src/components/player/subtitles.ts`)
    so that the two `mkv` tracks are "inside" and the rest are not. Before the `switch` on `rest`, handle
    `GET subtitles/<key>`: answer a VTT whose cues say which track it is:
    `WEBVTT\n\n00:00:01.000 --> 00:06:59.000\n[<key>] Fake subtitles\n`.
  - **Stream.** In `installFakePutio`, before wrapping `fetch`:

    ```ts
    const hasMedia = await fetch("/fake-media/bluey/index.m3u8", { method: "HEAD" }).then((r) => r.ok, () => false);
    PutioClient.prototype.hlsURL = function (fileID: number) {
      return hasMedia && fake.isBlueyEpisode(fileID) ? "/fake-media/bluey/index.m3u8" : `https://${DOWNLOAD_HOST}/hls/${fileID}.m3u8`;
    };
    ```

    Add the small method `isBlueyEpisode(id)` (`this.files.get(id)?.name.startsWith("Bluey.S01E01") === true`).
    Update the `console.info` line to mention: "Bluey plays a test stream when `npm run fake:media` has been run."
- [ ] **Step 4: The media script and the dev server.**

```js
// scripts/fake-media.mjs: a 7-minute test pattern with a clock and a tone, as HLS, for the fake put.io's Bluey files.
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";

const out = ".fake-media/bluey";
mkdirSync(out, { recursive: true });
const result = spawnSync("ffmpeg", [
  "-y", "-f", "lavfi", "-i", "testsrc=size=1280x720:rate=25:duration=420", "-f", "lavfi", "-i", "sine=frequency=440:duration=420",
  "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-g", "150", "-c:a", "aac", "-b:a", "96k",
  "-f", "hls", "-hls_time", "6", "-hls_playlist_type", "vod", "-hls_segment_filename", `${out}/seg%03d.ts`, `${out}/index.m3u8`,
], { stdio: "inherit" });
process.exit(result.status ?? 1);
```

  - **package.json** `scripts` gets `"fake:media": "node scripts/fake-media.mjs"`. **.gitignore** gets
    `.fake-media/`.
  - **vite.config.ts.** Add a dev-only plugin, used only when `fakePutio` is true:

```ts
import { createReadStream, existsSync } from "node:fs";
import { resolve, sep } from "node:path";
import type { Plugin } from "vite";

/** Serves .fake-media/ at /fake-media/ for the fake put.io's test stream (dev only, VITE_FAKE_PUTIO=1). */
function fakeMedia(): Plugin {
  const root = resolve(".fake-media");
  return {
    name: "fake-media",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/fake-media", (req, res) => {
        const path = resolve(root, `.${decodeURIComponent((req.url ?? "/").split("?")[0])}`);
        if (!path.startsWith(root + sep) || !existsSync(path)) { res.statusCode = 404; res.end(); return; }
        res.setHeader("content-type", path.endsWith(".m3u8") ? "application/vnd.apple.mpegurl" : "video/mp2t");
        createReadStream(path).pipe(res);
      });
    },
  };
}
```

  and in `plugins`: `...(fakePutio ? [fakeMedia()] : [])`.
- [ ] **Step 5: Run** `npx vitest run src/dev/fakePutio.test.ts`. Expected: PASS. Then run `npm run fake:media`
  (ffmpeg is at /opt/homebrew/bin). Expected: `.fake-media/bluey/index.m3u8` and about 70 segments. Run
  `git status --short` and check that `.fake-media` isn't listed.
- [ ] **Step 6: Docs.**
  - **FEATURES.md.**
    - Under Playback, add:
      - Skip Intro: chapters, then TheIntroDB; the setting; "Intro skipped".
      - Go to Time (G, or click the time; the formats).
      - Controls fade after 3 s, paused too. Touch taps toggle them; hover and keyboard focus hold them.
      - Switching to another copy goes on from where the other was left.
      - The Next Episode card from the credits: chapters, then learned per show in this browser, then an
        estimate.
      - When a video counts as watched (the last 10%, at most 10 minutes, or a credits chapter from 80% on).
    - Under Subtitles: several languages in order, the list grouped by language, timing steps.
    - A new "Ratings" section: "How was it?" after watching, once per title and profile in this browser; ratings
      in the profile; Rate on IMDb is a link; your rating on title pages and episode rows; the setting.
    - Under Settings: the two toggles and Subtitle Languages.
    - Credit: "Intro times: TheIntroDB (theintrodb.org), community data, used read-only."
    - Under "Not in the web version", make sure these are listed: AirPlay, the Apple TV app, iPhone Duo, widgets
      and Ask Chill.
    - No "torrent", no "Where to Watch", no Letterboxd.
  - **DEVELOPMENT.md.** Under "Fake put.io":
    - `npm run fake:media` (needs ffmpeg) for a playable Bluey.
    - The 720p copy at 3:00.
    - The synthetic chapters (Intro 0:20–0:50, Credits from 6:20).
    - The fake subtitle tracks.
    - Other fake videos fail on purpose.
    - TheIntroDB is still asked for real (read-only, public).

    Under "Checking in the browser", add "The player checklist" (Step 8 below, as a list).
  - **ARCHITECTURE.md.**
    - A `src/lib/player/` table (one line per module from the File map).
    - `src/state/ratingPrompt.ts` and `src/components/RatingHost.tsx` / `RatingCard.tsx` in the module tables.
    - The storage keys `pc.chapters.v1`, `pc.introTimes.v1`, `pc.creditsSamples.v1`, `pc.ratings.v1` and
      `pc.ratingAsks.v1`, saying which are cleared at sign-out (chapters, ratings, asks).
    - A data-flow example, "A play's intro and credits": open → position read for every copy → chapters by Range
      reads → intro (chapter, else TheIntroDB) and credits (chapter, learned, estimate) → Skip Intro, the card
      and the watched point → close → learning, then the rating ask.
  - **README.md.** One sentence: "The player has Skip Intro, Go to Time and asks how a movie or episode was when
    you finish it."
- [ ] **Step 7: Full checks.**
  - `npm test`: all pass.
  - `npx tsc -b`: clean.
  - `npm run build`: succeeds. Note the first-load chunk size from the output (< 500 kB) and that `Player-*.js`
    and `RatingCard-*.js` are separate chunks.
  - `npm run check:names`: exit 0.
  - `git checkout tsconfig.tsbuildinfo`.
  - `grep -rni "torrent\|letterboxd\|where to watch" README.md docs/FEATURES.md src --include=*.tsx --include=*.md`
    shows nothing user-facing new.
- [ ] **Step 8: Visual checklist** (fake mode only, never a real put.io account). Run `npm run fake:media` once,
  then `VITE_FAKE_PUTIO=1 npm run dev`. Open `http://localhost:5174`, pick Alex, and check each item:
  1. **Carry.** Bluey → play the 1080p copy. It shows "Resumed at 3:00 from another version · Start over".
  2. **Chapter intro, no request.** Start over. At 0:20 "Skip Intro" appears, bottom right, and it shows even
     when the controls have faded. It goes at 0:48. Pressing it (or S) jumps to 0:50. In the Network panel
     there is no request to api.theintrodb.org: the chapter named the intro.
  3. **Auto skip.** Settings → Playback → "Skip intros automatically" on. Play `/play/<1080p id>?from=0`: at
     0:20 it skips to 0:50 and "Intro skipped" shows for 3 s. With `?from=30` nothing happens before the seek
     lands, then it skips once.
  4. **Fade.**
     - Paused, the controls fade after 3 s, and moving the mouse brings them back.
     - Hovering the bottom bar keeps them.
     - Tab into the controls keeps them while focus is there.
     - An open subtitles menu keeps them.
  5. **Touch.** DevTools device mode (touch): a tap on the picture shows or hides the controls and doesn't
     pause.
  6. **Go to Time.**
     - G opens it.
     - "5:30" goes to 5:30.
     - "abc" shows "Type a time like 1:05:30, or 45 for 45 minutes."
     - "99" goes to 6:59.
     - Esc closes it.
     - Clicking the elapsed time opens it.
  7. **Subtitles.**
     - Settings → Subtitles: add French, then English, and move English up. On the Settings index the value
       reads "English + 1 more".
     - Play Bluey: English turns on by itself.
     - The menu lists English (In the File, put.io), French, German and Other in that order, with the steps
       −5 … +5 s, Reset and the "In sync" label.
  8. **Credits and watched.** Go to Time 6:25, then close. The episode shows as watched (the credits chapter
     from 6:20).
  9. **Rating.**
     - On the title page "How was it?" shows with "Bluey · S1 E1" (or with the episode name), ten choices,
       Save disabled until a choice is made, "Rate on IMDb" (when a TMDB key is set), "Not now" and the footer.
     - Save 8: the episode row shows "★ 8".
     - Play and close past 6:20 again: nothing is asked.
     - The episode's ⋯ menu → "Change Rating…" opens the card with Cancel and Remove rating.
     - Settings → Playback → "Ask for a rating after watching" is listed.
  10. **Errors.** Play Heat: it fails (no fake stream), and the controls stay up with the error.
  11. **Console.** No errors, apart from Heat's expected stream failure.
  12. **Kids.** Switch to Mia (PIN 1234), finish Bluey and close: the card shows without "Rate on IMDb".

  Note anything that differs for the final report, fix what is a bug (with a test where the logic is pure), and
  re-run Step 7.
- [ ] **Step 9: Commit.** `git add -A && git commit -m "Fake put.io plays a test stream with chapters and subtitles; docs for the player"`.
  Check that `git status` is clean apart from nothing (tsbuildinfo restored, `.fake-media` ignored).

---

## Self-review

- **Spec coverage.**

  | Spec item | Task |
  |---|---|
  | Skip Intro and the setting | T5, T6 |
  | Intro sources (chapters → TheIntroDB, credited; `MarkerSource` for part 5) | T3, T5, T6 |
  | Intro cache (30 days found / 3 days none, failures not cached) | T5 |
  | Implausible ranges dropped | T5 |
  | Waiting for the resume seek | T5 `startLanded`, T6 |
  | TheIntroDB CORS (direct, no proxy) | T5, spec §2 |
  | Go to Time | T1 |
  | Controls fade while paused (3 s, taps, hover, focus as the assistive-tech stand-in) | T2 |
  | Controls stay up at the end, on error, with a menu or Go to Time open, and while scrubbing | T2 |
  | Several subtitle languages and grouped subtitles | T8 |
  | Switching version partway through | T7 |
  | Credits detection (chapters, learned, estimate) and the watched point | T3, T4 |
  | The rating after watching (once per title, profile and device; `askForRating`; top-level `ratings`; Rate on IMDb as a link) | T9, T10 |
  | Docs, fake mode and the visual checklist | T11 |
  | Apple-only items listed as not in the web version | T11 |

- **Placeholder scan.** No "TBD" and no "similar to Task N".
  - Where a step depends on code this plan can't see in full, it names the exact `grep` to run and the rule to
    follow: storage helpers, `parseTitleKey`, the Settings `languages` shape, menu item markup, colour
    variables and the fake's `trackOrigin` values.
- **Type consistency.**
  - `ChapterMark {name, start, duration}`, `IntroRange {start, end, source}`, `MarkerSource` and
    `CreditsStart {seconds, source}` are defined once (T3, T4) and used with the same names in T5–T7 and T10.
  - `reachedWatched(position, duration, creditsStart?)` and `watchedThreshold(duration, creditsStart?)` keep
    their old two-argument calls working.
  - `nextUpCardState` adds trailing optional parameters only.
  - `resumeForTitleOf` returns `{seconds, fromCopy?}` and `resumeSecondsForTitleOf` returns a number.
  - `RatingTitle` is defined in `ratingAsk.ts` and imported by `ratingPrompt.ts`, `RatingCard.tsx`,
    `RatingHost.tsx`, `Player.tsx` and `Title.tsx`.
