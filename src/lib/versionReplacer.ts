/** Keep one version (Settings → Smart Get; port of the native apps' VersionReplacer): a Get cancels the downloads of
 * the same thing still running, and once the new one is ready the old copies go to put.io's Trash. Pure: these
 * rules decide; smartGet.ts (on send) and versionReplaceRun.ts (on ready) act. When anything is unclear (a likely
 * match, a folder holding something else, a folder tree without names), nothing goes, or only the old file itself. */
import type { MediaKind } from "../api/tmdb";
import { defaultFolders, sameName } from "./folders";
import type { LibraryEntry } from "./library";
import { parseReleaseName } from "./releaseName";
import type { AppSettings } from "./settings";
import type { PendingTransfer } from "./smartGet";

export interface Coverage { tmdbID: number; season?: number; episode?: number; kind: MediaKind }

export const replacedMessage = "Replaced the old version. It's in put.io's Trash.";

/** A season pack: sent as one (the season offer keeps the episode it was offered for), or, for records saved before
 * `pack` existed, a TV download whose release names a season and no episode. A name with neither tag isn't one. */
export function isPack(p: Pick<PendingTransfer, "kind" | "season" | "releaseName" | "pack">): boolean {
  if (p.pack !== undefined) return p.pack;
  if (p.kind !== "tv" || p.season === undefined) return false;
  const parsed = parseReleaseName(p.releaseName ?? "");
  return parsed.season !== undefined && parsed.episode === undefined;
}

/** What a download covers: a pack covers its whole season, whatever episode it was sent for. */
export function coverageOf(p: Pick<PendingTransfer, "tmdbID" | "kind" | "season" | "episode" | "releaseName" | "pack">): Coverage {
  return { tmdbID: p.tmdbID, kind: p.kind, season: p.season, episode: isPack(p) ? undefined : p.episode };
}

/** Running transfers the new target replaces: same movie; same episode; a season target covers its episodes;
 * an episode target never replaces a season download (a pack is one, whatever episode it was sent for). A whole
 * show covers all of its downloads. `newTarget` is the new download's coverage (`coverageOf`). */
export function transfersToCancel(newTarget: Coverage, running: PendingTransfer[]): PendingTransfer[] {
  if (!(newTarget.tmdbID > 0)) return [];
  return running.filter((p) => {
    const other = coverageOf(p);
    if (other.tmdbID !== newTarget.tmdbID || other.kind !== newTarget.kind) return false;
    if (newTarget.kind !== "tv" || newTarget.season === undefined) return true;
    if (newTarget.episode === undefined) return other.season === newTarget.season;
    return other.season === newTarget.season && other.episode === newTarget.episode;
  });
}

/** Where library videos sit, to find the download each came in. From the library's last walk. */
export interface CopyPlaces {
  /** Folder id → the folder it's in (0: the top of put.io). */
  parents: Record<number, number>;
  names: Record<number, string>;
  /** The Movies and TV Series folders downloads are saved into (by default at the top of put.io). */
  movieRoots: number[];
  tvRoots: number[];
  /** Folders never deleted whole (the folder the new download was saved into, the new download itself). */
  keep?: number[];
  /** Files and folders whose videos are never old copies: other downloads, newer or still running. */
  newer?: number[];
}

/** The library's folder tree, with Movies and TV Series at the top of put.io (any case) and the folders picked in
 * Settings as the roots. A tree without names (a cache from before they were kept) has no roots: files go one by one. */
export function placesFrom(tree: { parents: Record<number, number>; names: Record<number, string> }, settings: Pick<AppSettings, "moviesFolder" | "tvFolder">): CopyPlaces {
  if (!Object.keys(tree.names).length) return { ...tree, movieRoots: [], tvRoots: [] };
  const top = (name: string) => Object.keys(tree.parents).map(Number).filter((id) => tree.parents[id] === 0 && sameName(tree.names[id] ?? "", name));
  return {
    ...tree,
    movieRoots: [...top(defaultFolders.movies), ...(settings.moviesFolder ? [settings.moviesFolder.id] : [])],
    tvRoots: [...top(defaultFolders.tv), ...(settings.tvFolder ? [settings.tvFolder.id] : [])],
  };
}

/** A movie, or one episode of a show; undefined for what can't be told apart (no match, a show without an episode). */
function copyKey(match: LibraryEntry["match"]): string | undefined {
  if (!match || !(match.tmdbID > 0)) return undefined;
  if (match.kind === "movie") return `movie-${match.tmdbID}`;
  if (match.season === undefined || match.episode === undefined) return undefined;
  return `tv-${match.tmdbID}-s${match.season}e${match.episode}`;
}

const isSeasonFolder = (name: string | undefined) => name !== undefined && /^season\s*\d+$/i.test(name.trim());

/** The folders above a file, nearest first, up to a Movies or TV Series folder (the root, last); undefined when it
 * isn't inside one, or the walk didn't record its folders. */
function chainToRoot(parentID: number | undefined, places: CopyPlaces): number[] | undefined {
  const roots = new Set([...places.movieRoots, ...places.tvRoots]);
  const chain: number[] = [];
  let current = parentID;
  while (current !== undefined && current !== 0 && chain.length < 64) {
    chain.push(current);
    if (roots.has(current)) return chain;
    current = places.parents[current];
  }
  return undefined;
}

/** The download a file came in: below Movies, the next folder; below TV Series, the show folder and a "Season N"
 * folder are skipped and the next folder is the download. Undefined: the file sits loose (it is its own download), or
 * a folder on the way has no known name. */
export function downloadFolder(parentID: number | undefined, places: CopyPlaces): number | undefined {
  const chain = chainToRoot(parentID, places);
  if (!chain) return undefined;
  const top = chain.slice(0, -1).reverse();
  if (top.some((id) => places.names[id] === undefined)) return undefined;
  const root = chain[chain.length - 1];
  if (!places.tvRoots.includes(root)) return top[0];
  let index = 1;
  if (index < top.length && isSeasonFolder(places.names[top[index]])) index += 1;
  return top[index];
}

/** Whether a file whose folder is `parentID` sits in `folder` (at any depth). */
export function isInside(parentID: number | undefined, folder: number, parents: Record<number, number>): boolean {
  let current = parentID;
  for (let i = 0; current !== undefined && current !== 0 && i < 64; i++) {
    if (current === folder) return true;
    current = parents[current];
  }
  return false;
}

/** The new download's files that count: those the library matched to the target. A season target (a pack, whatever
 * episode it was sent for) brings any episode of its season; an episode target only that episode. */
function agrees(entry: LibraryEntry, target: Coverage): boolean {
  const m = entry.match;
  if (!m || m.tmdbID !== target.tmdbID || m.kind !== target.kind) return false;
  if (target.kind !== "tv") return true;
  if (target.season !== undefined && m.season !== target.season) return false;
  return target.episode === undefined || m.episode === target.episode;
}

/** Old library copies the finished transfer replaces, and whether each goes as a whole download or one file.
 * `target` is the finished download's coverage (`coverageOf`). `newFileID`: the new file its watch state goes to.
 * Only surely matched copies count (a likely match is kept), never one in another download that is newer or still
 * running (`places.newer`); a download goes whole only when every library video in it is such a copy (and it isn't
 * a folder to keep); the file playing now is skipped, with the rest of its download. Without `places` only files go. */
export function oldCopies(newIDs: number[], target: Coverage, library: LibraryEntry[], playingFileID?: number, places?: CopyPlaces):
  { fileID: number; deleteID: number; wholeDownload: boolean; newFileID: number }[] {
  if (!(target.tmdbID > 0)) return [];
  const ids = new Set(newIDs);
  const newByKey = new Map<string, number>();
  for (const e of library.filter((x) => ids.has(x.id))) {
    const key = copyKey(e.match);
    if (key && agrees(e, target) && !newByKey.has(key)) newByKey.set(key, e.id);
  }
  if (!newByKey.size) return [];
  const parents = places?.parents ?? {};
  const newer = places?.newer ?? [];
  const inNewer = (e: LibraryEntry) => newer.some((id) => e.id === id || isInside(e.parentID, id, parents));
  const old = library.filter((e) => !ids.has(e.id) && (e.match?.confidence ?? 1) >= 1 && newByKey.has(copyKey(e.match) ?? "") && !inNewer(e));
  if (!old.length) return [];

  const oldIDs = new Set(old.map((e) => e.id));
  const keep = new Set(places?.keep ?? []);
  const wholeOf = new Map<number, number | undefined>();
  const whole = (e: LibraryEntry): number | undefined => {
    if (!places || e.parentID === undefined) return undefined;
    if (wholeOf.has(e.parentID)) return wholeOf.get(e.parentID);
    const folder = downloadFolder(e.parentID, places);
    const ok = folder !== undefined && !keep.has(folder)
      && library.every((other) => !isInside(other.parentID, folder, parents) || oldIDs.has(other.id));
    wholeOf.set(e.parentID, ok ? folder : undefined);
    return ok ? folder : undefined;
  };

  const copies = old.map((e) => {
    const folder = whole(e);
    return { fileID: e.id, deleteID: folder ?? e.id, wholeDownload: folder !== undefined, newFileID: newByKey.get(copyKey(e.match)!)! };
  });
  if (playingFileID === undefined) return copies;
  const playing = copies.find((c) => c.fileID === playingFileID);
  return playing ? copies.filter((c) => c.deleteID !== playing.deleteID) : copies;
}
