import { introRange } from "./intro";
import { introKey, type IntroCacheStore } from "./introCache";
import type { ChapterMark, IntroRange, MarkerSource } from "./markers";

export type IntroAction = { type: "none" } | { type: "offer" } | { type: "autoSkip"; to: number };
export const OFFER_END_MARGIN = 2, AUTO_SKIP_END_MARGIN = 5;
export type IntroLookup = (show: number, season: number, episode: number, durationMs?: number, signal?: AbortSignal) => Promise<{ start: number; end: number } | undefined>;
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
  private generation = 0;
  private abort = new AbortController();

  constructor(private readonly deps: { lookup: IntroLookup; cache: IntroCacheStore; now?: () => number }) {}

  start(p: { source?: MarkerSource; itemID?: string; show?: number; season?: number; episode?: number; duration?: number }): void {
    // A start begins a play afresh (also after a cancel: StrictMode's mount, unmount, mount); answers still on their
    // way from the last play see another generation and change nothing.
    const generation = ++this.generation;
    this.abort.abort();
    this.abort = new AbortController();
    this.range = undefined;
    this.resolutions = 0;
    this.episode = undefined;
    this.duration = undefined;
    this.chapters = [];
    this.server = undefined;
    this.database = undefined;
    this.serverSettled = false;
    this.chaptersSettled = false;
    this.askedDatabase = false;
    this.cancelled = false;
    this.holding = false;
    this.autoSkipDone = false;
    this.resolved = undefined;
    this.tasks = [];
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
      if (this.cancelled || generation !== this.generation) return;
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

  cancel(): void { this.cancelled = true; this.abort.abort(); }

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
    const generation = this.generation;
    const { signal } = this.abort;
    this.tasks.push((async () => {
      let range: Span | undefined;
      const cached = this.deps.cache.fresh(key, now());
      if (cached !== undefined) range = cached === "none" ? undefined : cached;
      else {
        try { range = await this.deps.lookup(show, season, episode, durationMs, signal); } catch { return; }
        if (signal.aborted) return; // the play ended or restarted: neither used nor cached
        this.deps.cache.store(range ? { start: range.start, end: range.end } : "none", key, now());
      }
      if (this.cancelled || generation !== this.generation) return;
      this.database = range;
      this.recompute();
    })());
  }
}
