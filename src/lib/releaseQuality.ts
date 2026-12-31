/** What's poor about a version, read from its name and size, so nobody gets a cinema recording by mistake (port of the
 * iPhone app's ReleaseQuality). Only clear signs count: a version whose name says nothing isn't called poor. */
import type { ParsedRelease } from "./releaseName";

/** "camera": filmed in a cinema (CAM, HDCAM, TS, TELESYNC). "lowPicture": an early or old copy (screener, telecine,
 * VHS), or a file far too small for its resolution. "lowSound": sound taken in a cinema or from a line feed. */
export type QualityIssue = "camera" | "lowPicture" | "lowSound";

/** Words that mean a cinema recording wherever they stand. */
const camera = /\b(?:HD|HQ|NEW|CLEAN)?[ .-]?(?:CAM[ .-]?RIP)\b|\b(?:HD|HQ)[ .-]?CAM\b|\bHD[ .-]?TS(?:RIP)?\b|\bTS[ .-]?RIP\b|\bTELE[ .-]?SYNC\b|\bP(?:RE)?[ .-]?DVD(?:[ .-]?RIP)?\b/i;
/** Short ones that can be part of a title ("Cam" (2018)), so they only count after it. */
const cameraTag = /\b(?:CAM|Cam|TS|HDTS)\b/;
const early = /\b(?:DVD|BD|WEB|HD)[ .-]?SCR(?:EENER)?\b|\bTELECINE\b|\bHD[ .-]?TC\b|\bWORK[ .-]?PRINT\b|\bVHS[ .-]?RIP\b/i;
const earlyTag = /\b(?:TC|R5|SCR|SCREENER|Screener|VHS)\b/;
const sound = /\b(?:CAM|TS|LINE|MIC)[ .-]?(?:AUDIO|DUB(?:BED)?)\b|\b(?:CLEAN(?:ED)?|BAD|LOW)[ .-]?(?:QUALITY[ .-]?)?AUDIO\b/i;
const soundTag = /\b(?:LiNE|LINE|MiC|MD|LD)\b/;

/** Where the title ends: after the last year (a title can hold one too, "2012" (2009)), else the episode, else the
 * resolution. undefined: no telling. */
function titleEnd(name: string): number | undefined {
  const year = [...name.matchAll(/\b(?:19|20)\d{2}\b/g)].pop();
  if (year && year.index > 0) return year.index + year[0].length;
  for (const mark of [/\bS\d{1,2}(?:[ .]?E\d{1,3})?\b/i, /\b(?:2160|1080|720|480)[pi]\b/i]) {
    const hit = mark.exec(name);
    if (hit) return hit.index + hit[0].length;
  }
  return undefined;
}

/** `tag` is looked for only after the title. */
function has(raw: string, anywhere: RegExp, tag: RegExp): boolean {
  const name = raw.replace(/_/g, ".");
  if (anywhere.test(name)) return true;
  const start = titleEnd(name);
  if (start === undefined) return false;
  // The last word after a dash is who made it, not what it is.
  return tag.test(name.slice(start).replace(/-[A-Za-z0-9]+(?:\[[^\]]*\])?\s*$/, ""));
}

export const isCameraName = (name: string): boolean => has(name, camera, cameraTag);

/** A film squeezed far below what its resolution needs. Well under the small copies people do like (a 1080p film is
 * about 1.5 GB and up). Episodes and packs aren't judged: their length isn't known. */
function isTooSmall(parsed: ParsedRelease, sizeBytes: number | undefined): boolean {
  if (!sizeBytes || sizeBytes < 0 || parsed.season !== undefined || parsed.episode !== undefined) return false;
  const megabytes = parsed.resolution >= 2160 ? 2_500 : parsed.resolution === 1080 ? 800 : parsed.resolution === 720 ? 450 : 0;
  // The newer codecs need about a third less.
  const modern = parsed.codec === "H.265" || parsed.codec === "AV1";
  return sizeBytes < (modern ? (megabytes * 2) / 3 : megabytes) * 1_000_000;
}

export function qualityIssues(r: { name: string; parsed: ParsedRelease; sizeBytes?: number }): QualityIssue[] {
  // One word for a recording: its sound is as poor as its picture.
  if (r.parsed.source === "CAM" || isCameraName(r.name)) return ["camera"];
  const issues: QualityIssue[] = [];
  if (has(r.name, early, earlyTag) || isTooSmall(r.parsed, r.sizeBytes)) issues.push("lowPicture");
  if (has(r.name, sound, soundTag)) issues.push("lowSound");
  return issues;
}

export const issueBadge: Record<QualityIssue, string> = { camera: "CAM", lowPicture: "Low Quality", lowSound: "Low Quality Sound" };
export const issueExplanation: Record<QualityIssue, string> = {
  camera: "Filmed in a cinema: poor picture and sound.",
  lowPicture: "An early copy or a very small file: the picture is likely poor.",
  lowSound: "The sound was recorded in a cinema or over a line, so it's likely poor.",
};
