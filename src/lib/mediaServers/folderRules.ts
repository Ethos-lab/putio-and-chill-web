import { isSkippedFolder } from "../library";

export const FOLDER_RULES = { maxDepth: 6, maxFiles: 20_000, maxVisited: 100_000, maxFolders: 5_000, maxSubtitleBytes: 5 * 1_048_576 } as const;
const VIDEO = new Set(["mp4", "m4v", "mov", "mkv", "avi", "webm", "ts", "m2ts", "wmv", "flv", "mpg"]);
const extensionOf = (name: string) => { const i = name.lastIndexOf("."); return i > 0 ? name.slice(i + 1).toLowerCase() : ""; };
export const isVideoName = (name: string) => VIDEO.has(extensionOf(name));
export function skipsFolder(name: string): boolean {
  const lowered = name.trim().toLowerCase();
  return lowered.startsWith(".") || lowered === "@eadir" || lowered === "#recycle" || isSkippedFolder(name);
}
export const skipsFile = (name: string) => name.startsWith(".");
export const isSeasonFolder = (name: string) => /^(season|series|staffel|saison|s)\s*\d+$|^specials$/i.test(name.trim());
export function showFolderName(path: string): string | undefined {
  const folders = path.split("/").filter(Boolean).slice(0, -1);
  return [...folders].reverse().find((f) => !isSeasonFolder(f)) ?? folders[folders.length - 1];
}
