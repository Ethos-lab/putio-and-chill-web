import { theIntroDBRange } from "../../api/theIntroDB";
import type { IntroAction, IntroLookup, IntroTracker } from "./introTracker";
import type { ChapterMark } from "./markers";

/** What the Skip Intro pill shows: the button, or "Intro skipped" after an automatic skip. */
export type IntroUI = "offer" | "skipped" | null;
export const SKIPPED_NOTICE_MS = 3000;

/** The pill after a tick. "Intro skipped" is cleared by its own timer, not by the ticks that follow the skip. */
export function nextIntroUI(current: IntroUI, action: IntroAction): IntroUI {
  if (action.type === "autoSkip") return "skipped";
  if (action.type === "offer") return "offer"; // a new offer replaces the notice (native)
  return current === "skipped" ? current : null;
}

/** TheIntroDB behind the tracker's lookup shape (the signal is its fifth argument). */
export const theIntroLookup = (fetchImpl: typeof fetch = fetch): IntroLookup =>
  (show, season, episode, durationMs, signal) => theIntroDBRange(show, season, episode, durationMs, fetchImpl, 4000, signal);

/** The chapters are in (or will never come): the tracker gets them first, then asks TheIntroDB only if they name no intro. */
export function markChaptersKnown(intro: IntroTracker, duration: number, chapters: ChapterMark[]): void {
  intro.resolve(duration, chapters);
  intro.chaptersKnown();
}
