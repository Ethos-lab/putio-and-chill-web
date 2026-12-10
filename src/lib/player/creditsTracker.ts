/** One play's credits state (native CreditsTracker): the marker hold (only with a source that can have markers),
 * kept per item across restarts, resolving, and the one lesson a play may teach. */
import { creditsSample, creditsStart, type CreditsHints, type CreditsStart } from "./credits";
import type { ChapterMark, MarkerSource } from "./markers";

/** The longest the Next Episode offer waits for the server's marker. */
export const MARKER_WAIT_MS = 5000;

export interface HoldScheduler { set(run: () => void, ms: number): unknown; clear(handle: unknown): void }
const browserTimers: HoldScheduler = { set: (run, ms) => setTimeout(run, ms), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) };

/** One item's server answer, kept while the same item plays again (a restart, StrictMode's second mount). */
interface AskedItem { source: MarkerSource; itemID: string; answer: Promise<number | undefined>; answered: boolean; serverStart?: number }

export class CreditsTracker {
  /** How often the start was worked out (not taken from the last one), for tests. */
  resolutions = 0;
  /** Marker requests made, for tests. */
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

  /** Tells `listener` when the hold or the server answer changed. Returns the unsubscribe. */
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
  /** Same as isHolding, for useSyncExternalStore. */
  holding = (): boolean => this.isHolding;

  inCredits(position: number, start: CreditsStart): boolean {
    return position >= start.seconds && !this.isHolding;
  }

  /** Where the credits start now. Worked out again only when the running time, the chapters (by identity) or the
   * marker change. */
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
  cancel(): void { this.generation++; this.waiting = false; this.stopTimer(); this.emit(); }

  async settled(): Promise<void> { await this.marker; }
}
