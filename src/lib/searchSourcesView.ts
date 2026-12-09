/** The words on Settings → Search Sources (port of the native Search Sources screen): what the file gave, when it was
 * read, and what's wrong with it. */
import { SOURCES_FILE_NAME, type SourceProblem } from "../api/sources/recipes/sourcesFile";
import type { SourcesStatus } from "./sourcesFile";

export const NO_FILE_TEXT = `Search sources come from a file named ${SOURCES_FILE_NAME} in the top folder of your put.io (Your Files, not inside a folder). The Putio & Chill app on iPhone, iPad, Mac and Apple TV reads the same file. Upload it on put.io's website, then tap Reload.`;

/** "just now", "2 min ago", "3 h ago", "1 day ago". */
export function readAgo(time: number, now = Date.now()): string {
  if (!time) return "never";
  const minutes = Math.floor((now - time) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

/** "6 sources from search-sources.json · read 2 min ago". */
export function sourcesSummary(status: Extract<SourcesStatus, { state: "loaded" }>, now = Date.now()): string {
  const count = status.file.sources.length;
  return `${count} source${count === 1 ? "" : "s"} from ${SOURCES_FILE_NAME} · read ${readAgo(status.readAt, now)}`;
}

/** "Line 12 of search-sources.json", for an error that has one and doesn't already say "line 12". */
export function lineUnder(message: string, line: number | undefined): string | undefined {
  if (line === undefined || new RegExp(`\\bline ${line}\\b`, "i").test(message)) return undefined;
  return `Line ${line} of ${SOURCES_FILE_NAME}`;
}

/** A recipe that was left out: its id, why, and where it starts. */
export const problemText = (p: SourceProblem) => `${p.sourceID ? `${p.sourceID}: ` : ""}${p.message}${p.line === undefined ? "" : ` (line ${p.line})`}`;
