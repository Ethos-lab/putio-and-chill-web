/** The subtitle picked per put.io file (like the iPhone app): put.io's track, an OpenSubtitles file, or off. */
import { readJSON, writeJSON } from "../../lib/storage";

export type SubtitleChoice =
  | { source: "off" }
  | { source: "putio"; key: string; label: string; language: string; offset: number }
  | { source: "opensubtitles"; fileID: number; label: string; language: string; offset: number };

const CHOICES = "pc.subtitle-choices.v1";
const MAX_CHOICES = 300;

export function savedChoice(fileID: number): SubtitleChoice | undefined {
  return readJSON<Record<string, SubtitleChoice>>(CHOICES, {})[fileID];
}

export function saveChoice(fileID: number, choice: SubtitleChoice) {
  const all = readJSON<Record<string, SubtitleChoice>>(CHOICES, {});
  delete all[fileID];
  all[fileID] = choice; // Re-inserted last, so the oldest go first when trimming.
  const ids = Object.keys(all);
  for (const id of ids.slice(0, Math.max(0, ids.length - MAX_CHOICES))) delete all[id];
  writeJSON(CHOICES, all);
}

/** Every file's pick (the person's, for their profile). */
export function allChoices(): Record<string, SubtitleChoice> {
  return readJSON<Record<string, SubtitleChoice>>(CHOICES, {});
}

/** Puts a profile's picks in place of this browser's. */
export function replaceChoices(all: Record<string, SubtitleChoice>): void {
  writeJSON(CHOICES, all);
}
