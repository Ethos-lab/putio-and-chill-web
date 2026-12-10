/** What one save tells a media server (native PlaybackSession.save, for a source other than put.io). The reporter sends
 * "started" first and nothing after "stopped", and nothing for another profile. */
import type { PlayReporter } from "./playSource";

export interface SaveReport {
  /** Whole seconds. */
  position: number;
  /** The save reached the watched point (or the end). */
  watched: boolean;
  paused: boolean;
  /** The player is closing (or the page is going away). */
  closing: boolean;
  /** A short rewatch of a watched video (under 30 s, not watched again): it stays watched, so nothing is saved. */
  peek: boolean;
}

export function reportSave(reporter: Pick<PlayReporter, "saved" | "watched" | "closed" | "closedIfStarted">, s: SaveReport): void {
  if (s.peek && !s.watched) {
    // The server keeps it watched: stopped without a position, and only if it heard this play start.
    if (s.closing) reporter.closedIfStarted(0);
    return;
  }
  // No "progress" at the watched point: "played", once.
  if (s.watched) reporter.watched();
  if (s.closing) reporter.closed(s.watched ? 0 : s.position);
  else if (!s.watched) reporter.saved(s.position, s.paused);
}
