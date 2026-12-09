/** Shared by versionReplacer.test.ts and versionReplaceRun.test.ts. */
import type { LibraryEntry, LibraryMatch } from "./library";
import type { CopyPlaces } from "./versionReplacer";

// put.io: Movies (10) / Dune.1080p (11) / 111; Movies / 112 loose; Movies / Dune.2160p (90) / new 901.
// TV Series (20) / Show (21) / Season 1 (22) / Show.S01.720p (28), Show.S01.1080p (29).
export const folderNames: Record<number, string> = {
  10: "Movies", 11: "Dune.1080p", 90: "Dune.2160p", 20: "TV Series", 21: "Show", 22: "Season 1", 28: "Show.S01.720p", 29: "Show.S01.1080p", 40: "Elsewhere", 41: "Old.Movie",
};
export const folderParents: Record<number, number> = { 10: 0, 11: 10, 90: 10, 20: 0, 21: 20, 22: 21, 28: 22, 29: 22, 40: 0, 41: 40 };
export const places: CopyPlaces = { parents: folderParents, names: folderNames, movieRoots: [10], tvRoots: [20] };

export const movie = (tmdbID: number, confidence = 1): LibraryMatch => ({ tmdbID, kind: "movie", title: "Dune", confidence });
export const episode = (season: number, ep: number): LibraryMatch => ({ tmdbID: 77, kind: "tv", title: "Show", season, episode: ep, confidence: 1 });
export const entry = (id: number, parentID: number, match?: LibraryMatch): LibraryEntry =>
  ({ id, name: `${id}.mkv`, startFrom: 0, parentID, folderName: folderNames[parentID], match });
