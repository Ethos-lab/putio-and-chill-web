/** A version in plain words, read from its file name: "Web · Dolby Vision" over "H.265 · Dolby Atmos · FLUX", and the
 * groups the Versions list shows (port of the iPhone app's VersionText and VersionGroup). The name itself is shown only
 * on request. */
import type { Release, ReleaseQuery } from "../api/sources/types";
import { parseReleaseName, resolutionLabel, type ParsedRelease } from "./releaseName";
import { qualityIssues, type QualityIssue } from "./releaseQuality";
import { searchTitle } from "./showTitle";

export interface VersionText {
  /** The line read first: what kind of copy it is. The title comes first when it isn't the one asked for. */
  headline: string;
  /** Video format, sound and who made it; undefined when the name says none of it. */
  detail?: string;
  issues: QualityIssue[];
}

const sourceWords: Record<string, string> = {
  REMUX: "Blu-ray Remux", BluRay: "Blu-ray", "WEB-DL": "Web", WEB: "Web", WEBRip: "Web Rip", HDTV: "TV", DVDRip: "DVD",
  HDRip: "HD Rip", CAM: "Cinema Recording",
};
const audioWords: Record<string, string> = { "DD+": "Dolby Digital+", DD: "Dolby Digital", Atmos: "Dolby Atmos" };

const line = (parts: (string | undefined)[]) => parts.filter(Boolean).join(" · ");

/** "S01-S04", "S01-04", "Season 1-4": the last season of a pack with several. */
function lastSeason(name: string, parsed: ParsedRelease): number | undefined {
  if (parsed.season === undefined || parsed.episode !== undefined) return undefined;
  const hit = /\b(?:S|Seasons?[ .]?)\d{1,2}[ .]?-[ .]?S?(\d{1,2})\b/i.exec(name);
  const last = hit ? Number(hit[1]) : undefined;
  return last !== undefined && last > parsed.season ? last : undefined;
}

/** The maker at the end in brackets ("… [1080p] [WEB] [ABC]"), when it isn't a word about quality or sound. */
function bracketedGroup(name: string): string | undefined {
  const word = /\[([A-Za-z][A-Za-z0-9.]{1,11})\]\s*$/.exec(name)?.[1];
  if (!word) return undefined;
  const read = parseReleaseName(`Title 2000 ${word}`);
  return read.resolution || read.source || read.codec || read.audio || read.hdr.length ? undefined : word;
}

const folded = (title: string) => searchTitle(title).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const two = (n: number) => String(n).padStart(2, "0");

/** The title, year and episode in the name when they aren't what `query` asks for; always for a search by words.
 * undefined: it's the one asked for. */
function otherTitle(name: string, p: ParsedRelease, query: ReleaseQuery): string | undefined {
  if (!p.title) return name;
  const last = lastSeason(name, p);
  const place = p.season === undefined ? undefined
    : p.episode !== undefined ? `S${two(p.season)}E${two(p.episode)}`
    : last === undefined ? `Season ${p.season}` : undefined;
  const full = line([p.year !== undefined ? `${p.title} (${p.year})` : p.title, place]);
  if (query.kind === "text" || folded(query.title) !== folded(p.title)) return full;
  const within = (first: number, end: number | undefined, wanted: number) => wanted >= first && wanted <= Math.max(first, end ?? first);
  const fits = query.kind === "movie"
    ? p.season === undefined && (query.year === undefined || p.year === undefined || Math.abs(query.year - p.year) <= 1)
    : query.kind === "episode"
      ? p.season === query.season && (p.episode === undefined || within(p.episode, p.episodeEnd, query.episode))
      : p.episode === undefined && (p.season === undefined || within(p.season, last, query.season));
  return fits ? undefined : full;
}

/** `query`: what was searched for, so a different title, season or episode is named. `showsResolution`: the resolution
 * leads (lists that aren't grouped by it). */
export function versionText(
  release: { name: string; parsed?: ParsedRelease; sizeBytes?: number }, query?: ReleaseQuery, showsResolution = false,
): VersionText {
  const { name } = release;
  const parsed = release.parsed ?? parseReleaseName(name);
  const issues = qualityIssues({ name, parsed, sizeBytes: release.sizeBytes });
  const last = lastSeason(name, parsed);
  const kind = [
    showsResolution ? resolutionLabel(parsed.resolution) : undefined, parsed.source && (sourceWords[parsed.source] ?? parsed.source),
    ...parsed.hdr.map((h) => (h === "DV" ? "Dolby Vision" : h)),
    parsed.isExtended ? "Extended" : undefined, last !== undefined ? `Seasons ${parsed.season}–${last}` : undefined,
  ];
  const format = [parsed.codec, parsed.audio && (audioWords[parsed.audio] ?? parsed.audio), parsed.group ?? bracketedGroup(name)];
  const other = query && otherTitle(name, parsed, query);
  if (other) return { headline: other, detail: line([...kind, ...format]) || undefined, issues };
  // With nothing to say about it in words, its name is all there is.
  return { headline: line(kind) || name, detail: line(format) || undefined, issues };
}

/** The versions in one resolution, or ("poor") the cinema recordings and other poor copies of every resolution. */
export interface VersionGroup { id: string; title: string; releases: Release[]; isPoor: boolean }

/** `releases`, in their order, by resolution: the highest first, the unknown ones after them, the poor ones last. */
export function versionGroups(releases: Release[]): VersionGroup[] {
  const good = new Map<number, Release[]>();
  const poor: Release[] = [];
  for (const r of releases) {
    if (qualityIssues(r).length) poor.push(r);
    else good.set(r.parsed.resolution, [...(good.get(r.parsed.resolution) ?? []), r]);
  }
  const groups = [...good].sort(([a], [b]) => b - a)
    .map(([resolution, list]) => ({ id: String(resolution), title: resolutionLabel(resolution as ParsedRelease["resolution"]) || "Unknown Quality", releases: list, isPoor: false }));
  return poor.length ? [...groups, { id: "poor", title: "CAM & Low Quality", releases: poor, isPoor: true }] : groups;
}

/** Cinema recordings and other poor copies after the rest, for a list of several resolutions. */
export const poorLast = (releases: Release[]): Release[] =>
  [...releases.filter((r) => !qualityIssues(r).length), ...releases.filter((r) => qualityIssues(r).length)];

/** How many a list shows of one group before "Show 9 More". */
export const SHOWN_AT_FIRST = 4;

/** The first few of a list, unless it's open. One left over is shown rather than hidden behind a button. */
export const shownVersions = (releases: Release[], isOpen: boolean): Release[] =>
  (isOpen || releases.length <= SHOWN_AT_FIRST + 1 ? releases : releases.slice(0, SHOWN_AT_FIRST));

/** How alive a version is: 50 seeders and up, 10 and up, or fewer (and unknown). */
export const seedersLevel = (seeders: number | undefined): "good" | "okay" | "poor" =>
  ((seeders ?? 0) >= 50 ? "good" : (seeders ?? 0) >= 10 ? "okay" : "poor");
