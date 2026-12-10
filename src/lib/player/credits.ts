/** Where a video's credits start: the first layer that gives a plausible start wins (server marker, chapter, learned
 * timing, then an estimate). Ports native Credits.swift. */
import type { ChapterMark } from "./markers";
import { foldWords as fold } from "./fold";
import { creditsLength, isPlausibleCredits } from "../watched";

export { isPlausibleCredits };
export type CreditsSource = "server" | "chapter" | "learned" | "estimate";
export interface CreditsStart { seconds: number; source: CreditsSource }
export interface CreditsHints { serverStart?: number; chapters: ChapterMark[]; learnedLength?: number; isEpisode: boolean }
/** The most a learned credits length can be. */
export const MAXIMUM_LEARNED = 180;
const CLOSE_AFTER_CARD_GRACE = 15;
const MINIMUM_PLAYED = 5;

/** The start to count a video as watched from: a found one, never the estimate. */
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

/** The credits chapter: the first one named like credits (a post-credits scene comes after them), else a short last
 * chapter among uneven ones: an episode's at most 3 minutes, a movie's at most min(8 minutes, 12%). */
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
/** Words that name the credits only as the whole chapter name ("Ending", "The Outro"). */
const WHOLE_NAME_WORDS = ["ending", "outro"];
const NOT_THE_CREDITS = [" opening ", " intro ", " post ", " mid ", " after ", " scene ", " stinger "];

export function isCreditsName(name: string): boolean {
  const text = fold(name);
  if (NOT_THE_CREDITS.some((w) => text.includes(w))) return false;
  const whole = text.trim();
  if (WHOLE_NAME_WORDS.some((w) => whole === w || whole === `the ${w}`)) return true;
  return CREDITS_WORDS.some((w) => text.includes(` ${fold(w).trim()} `));
}

/** What one play teaches about where a show's credits start (native CreditsLearning.sample): the position to record,
 * or undefined when the play teaches nothing. */
export function creditsSample(p: { position: number; duration: number; playStartedAt: number; credits: CreditsStart | undefined;
  pressedNext: boolean; choseWatchCredits: boolean; isEpisode: boolean }): number | undefined {
  const { credits } = p;
  if (!p.isEpisode || p.choseWatchCredits || !credits || !Number.isFinite(p.position)
    || !(credits.source === "learned" || credits.source === "estimate") || !(p.position > p.playStartedAt + MINIMUM_PLAYED)) return undefined;
  if (p.pressedNext) return p.position < credits.seconds ? p.position : undefined;
  if (p.position >= credits.seconds && p.position - credits.seconds < CLOSE_AFTER_CARD_GRACE) return undefined;
  return p.position;
}
