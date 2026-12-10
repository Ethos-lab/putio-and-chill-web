import { theIntroDBRange } from "../../api/theIntroDB";
import type { IntroAction, IntroLookup } from "./introTracker";

/** What the Skip Intro pill shows: the button, or "Intro skipped" after an automatic skip. */
export type IntroUI = "offer" | "skipped" | null;
export const SKIPPED_NOTICE_MS = 3000;

/** The pill after a tick. "Intro skipped" is cleared by its own timer, not by the ticks that follow the skip. */
export function nextIntroUI(current: IntroUI, action: IntroAction): IntroUI {
  if (action.type === "autoSkip") return "skipped";
  if (current === "skipped") return current;
  return action.type === "offer" ? "offer" : null;
}

/** TheIntroDB behind the tracker's lookup shape (the signal is its fifth argument). */
export const theIntroLookup = (fetchImpl: typeof fetch = fetch): IntroLookup =>
  (show, season, episode, durationMs, signal) => theIntroDBRange(show, season, episode, durationMs, fetchImpl, 4000, signal);
