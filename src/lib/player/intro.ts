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
