/** One play's credits state (native CreditsTracker): the marker hold (only with a source that can have markers:
 * part 5), resolving, and the one lesson a play may teach. */
import { creditsSample, creditsStart, type CreditsHints, type CreditsStart } from "./credits";
import type { ChapterMark, MarkerSource } from "./markers";

/** The longest the Next Episode offer waits for the server's marker. */
export const MARKER_WAIT_MS = 5000;

export class CreditsTracker {
  /** How often the start was worked out (not taken from the last one), for tests. */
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
    // A start after a cancel (StrictMode's mount, unmount, mount) begins afresh.
    this.cancelled = false;
    this.asking = false;
    this.askedUntil = undefined;
    this.last = undefined; // the hints change, so the last answer no longer holds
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

  /** Still waiting for the server's marker: until playback has a running time, then 5 s at most. */
  get isHolding(): boolean {
    if (!this.asking) return false;
    return this.askedUntil === undefined || this.now() < this.askedUntil;
  }

  inCredits(position: number, start: CreditsStart): boolean {
    return position >= start.seconds && !this.isHolding;
  }

  /** Where the credits start now. Worked out again only when the running time, the chapters (by identity) or the
   * marker change. */
  resolve(duration: number, chapters: ChapterMark[]): CreditsStart | undefined {
    // The first tick with a running time: the 5 s hold starts now.
    if (this.asking && this.askedUntil === undefined && Number.isFinite(duration) && duration > 0) this.askedUntil = this.now() + MARKER_WAIT_MS;
    const l = this.last;
    if (l && l.duration === duration && l.chapters === chapters && l.serverStart === this.hints.serverStart) return l.start;
    this.resolutions++;
    const start = creditsStart(duration, { ...this.hints, chapters });
    this.last = { duration, chapters, serverStart: this.hints.serverStart, start };
    return start;
  }

  watchCreditsChosen(): void { this.choseWatchCredits = true; }

  /** The position to record as "this show's credits start here", or undefined. Once per play. */
  learn(p: { position: number; duration: number; chapters: ChapterMark[]; playStartedAt: number; pressedNext: boolean }): number | undefined {
    if (this.learned) return undefined;
    this.learned = true;
    return creditsSample({ position: p.position, duration: p.duration, playStartedAt: p.playStartedAt,
      credits: this.resolve(p.duration, p.chapters), pressedNext: p.pressedNext, choseWatchCredits: this.choseWatchCredits,
      isEpisode: this.hints.isEpisode });
  }

  /** The player closed: a marker answering later changes nothing. */
  cancel(): void { this.cancelled = true; this.asking = false; }

  async settled(): Promise<void> { await this.marker; }
}
