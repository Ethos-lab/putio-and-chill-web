/** Keep one version (Settings → Smart Get; port of the native apps' VersionReplacer): a Get cancels the downloads of
 * the same thing still running, and once the new one is ready the old copies go to put.io's Trash. The pure rules
 * come first; `replaceOldVersions` acts on put.io and is driven by the app-wide transfer watcher (state/transfers.tsx).
 * When anything is unclear (a likely match, a folder holding something else, a library not read since the download
 * finished), nothing goes, or only the old file itself. */
import { isFolder, isVideo, type PutioClient, type PutioTransfer } from "../api/putio";
import type { MediaKind } from "../api/tmdb";
import { defaultFolders, sameName } from "./folders";
import type { LibraryEntry } from "./library";
import { holdsOnly } from "./makeRoomRun";
import { packVideos, settledPacks } from "./seasonPack";
import type { AppSettings } from "./settings";
import type { PendingTransfer } from "./smartGet";
import { readJSON, writeJSON } from "./storage";

export interface Coverage { tmdbID: number; season?: number; episode?: number; kind: MediaKind }

export const replacedMessage = "Replaced the old version. It's in put.io's Trash.";

/** Running transfers the new target replaces: same movie; same episode; a season target covers its episodes;
 * an episode target never replaces a season download. A whole show covers all of its downloads. */
export function transfersToCancel(newTarget: Coverage, running: PendingTransfer[]): PendingTransfer[] {
  if (!(newTarget.tmdbID > 0)) return [];
  return running.filter((p) => {
    if (p.tmdbID !== newTarget.tmdbID || p.kind !== newTarget.kind) return false;
    if (newTarget.kind !== "tv" || newTarget.season === undefined) return true;
    if (newTarget.episode === undefined) return p.season === newTarget.season;
    return p.season === newTarget.season && p.episode === newTarget.episode;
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
}

/** The library's folder tree, with Movies and TV Series at the top of put.io (any case) and the folders picked in
 * Settings as the roots. */
export function placesFrom(tree: { parents: Record<number, number>; names: Record<number, string> }, settings: Pick<AppSettings, "moviesFolder" | "tvFolder">): CopyPlaces {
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
 * folder are skipped and the next folder is the download. Undefined: the file sits loose (it is its own download). */
export function downloadFolder(parentID: number | undefined, places: CopyPlaces): number | undefined {
  const chain = chainToRoot(parentID, places);
  if (!chain) return undefined;
  const top = chain.slice(0, -1).reverse();
  const root = chain[chain.length - 1];
  if (!places.tvRoots.includes(root)) return top[0];
  let index = 1;
  if (index < top.length && isSeasonFolder(places.names[top[index]])) index += 1;
  return top[index];
}

/** Whether `folder` is `parentID` or above it. */
function isInside(parentID: number | undefined, folder: number, parents: Record<number, number>): boolean {
  let current = parentID;
  for (let i = 0; current !== undefined && current !== 0 && i < 64; i++) {
    if (current === folder) return true;
    current = parents[current];
  }
  return false;
}

/** The new download's files that count: those the library matched to the target. A pack sent for one episode brings
 * the whole season; a single file sent for an episode must be that episode. */
function agrees(entry: LibraryEntry, target: Coverage, newCount: number): boolean {
  const m = entry.match;
  if (!m || m.tmdbID !== target.tmdbID || m.kind !== target.kind) return false;
  if (target.kind !== "tv") return true;
  if (target.season !== undefined && m.season !== target.season) return false;
  return target.episode === undefined || newCount > 1 || m.episode === target.episode;
}

/** Old library copies the finished transfer replaces, and whether each goes as a whole download or one file.
 * `newFileID`: the new file its watch state goes to. Only surely matched copies count (a likely match is kept); a
 * download goes whole only when every library video in it is such a copy (and it isn't a folder to keep); the file
 * playing now is skipped, with the rest of its download. Without `places` only files go. */
export function oldCopies(newIDs: number[], target: Coverage, library: LibraryEntry[], playingFileID?: number, places?: CopyPlaces):
  { fileID: number; deleteID: number; wholeDownload: boolean; newFileID: number }[] {
  if (!(target.tmdbID > 0)) return [];
  const ids = new Set(newIDs);
  const fresh = library.filter((e) => ids.has(e.id));
  const newByKey = new Map<string, number>();
  for (const e of fresh) {
    const key = copyKey(e.match);
    if (key && agrees(e, target, fresh.length) && !newByKey.has(key)) newByKey.set(key, e.id);
  }
  if (!newByKey.size) return [];
  const old = library.filter((e) => !ids.has(e.id) && (e.match?.confidence ?? 1) >= 1 && newByKey.has(copyKey(e.match) ?? ""));
  if (!old.length) return [];

  const oldIDs = new Set(old.map((e) => e.id));
  const keep = new Set(places?.keep ?? []);
  const wholeOf = new Map<number, number | undefined>();
  const whole = (e: LibraryEntry): number | undefined => {
    if (!places || e.parentID === undefined) return undefined;
    if (wholeOf.has(e.parentID)) return wholeOf.get(e.parentID);
    const folder = downloadFolder(e.parentID, places);
    const ok = folder !== undefined && !keep.has(folder)
      && library.every((other) => !isInside(other.parentID, folder, places.parents) || oldIDs.has(other.id));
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

// MARK: Acting on put.io

const REPLACED_KEY = "pc.versions.replaced.v1";
/** How many handled transfers are remembered (the newest; put.io's transfer ids grow). */
const REPLACED_KEEP = 200;
/** A new download the library still doesn't show after this long is left alone. */
const GIVE_UP_MS = 30 * 60_000;

/** Finished transfers already handled (replaced, or nothing to do), so each is handled once, across loads. */
export const versionsReplaced = (): number[] => readJSON<number[]>(REPLACED_KEY, []);

function markReplaced(id: number) {
  const all = [...new Set([id, ...versionsReplaced()])].sort((a, b) => b - a).slice(0, REPLACED_KEEP);
  writeJSON(REPLACED_KEY, all);
}

/** The first time this runs, downloads already finished count as handled: Keep one version starts with the
 * downloads that finish from now on, never an old pair the user kept on purpose. */
export function seedReplaced(finishedIDs: number[]) {
  if (readJSON<number[] | null>(REPLACED_KEY, null) !== null) return;
  writeJSON(REPLACED_KEY, [...new Set(finishedIDs)].sort((a, b) => b - a).slice(0, REPLACED_KEEP));
}

/** Being handled now; the new download's videos as put.io listed them; when the wait began; a library read asked. */
const replacing = new Set<number>();
const newVideos = new Map<number, number[]>();
const waitingSince = new Map<number, number>();
const refreshAsked = new Set<number>();

export interface ReplaceDeps {
  putio: Pick<PutioClient, "file" | "list" | "deleteFiles">;
  /** The setting, read when the download is ready. */
  keepOneVersion: () => boolean;
  entries: () => LibraryEntry[];
  isRefreshing: () => boolean;
  places: () => CopyPlaces;
  playingFileID: () => number | undefined;
  /** Copies a later position and the watched state from the old file to the new one (pending, for put.io). */
  carry: (from: number, to: number) => void;
  /** Drops files from the library. */
  forget: (ids: number[]) => void;
  /** Sends the carried positions to put.io. */
  sendPositions: () => void;
  /** Reads the library again. */
  refresh: () => void;
  toast: (message: string) => void;
  /** The account that started this is still signed in. */
  stillCurrent: () => boolean;
  now?: () => number;
}

/** The videos in a finished download, from put.io: the file itself, or those in its folder. */
async function readNewVideos(putio: ReplaceDeps["putio"], fileID: number): Promise<number[]> {
  const root = await putio.file(fileID);
  if (isFolder(root)) return (await packVideos(putio, root.id)).map((v) => v.id);
  return isVideo(root) ? [root.id] : [];
}

type Step = "done" | "wait";

async function handle(t: PutioTransfer, p: PendingTransfer, deps: ReplaceDeps): Promise<{ step: Step; replaced: number }> {
  const now = deps.now?.() ?? Date.now();
  if (!deps.keepOneVersion() || !(p.tmdbID > 0) || !t.file_id) return { step: "done", replaced: 0 };
  // A season's download is settled first (its episodes recorded under the show).
  if (p.kind === "tv" && p.season !== undefined && !(t.id in settledPacks())) return { step: "wait", replaced: 0 };
  if (deps.isRefreshing()) return { step: "wait", replaced: 0 };
  if (!waitingSince.has(t.id)) waitingSince.set(t.id, now);
  if (now - waitingSince.get(t.id)! > GIVE_UP_MS) return { step: "done", replaced: 0 };

  let listed = newVideos.get(t.id);
  if (!listed) {
    try {
      listed = await readNewVideos(deps.putio, t.file_id);
    } catch {
      return { step: "wait", replaced: 0 };
    }
    newVideos.set(t.id, listed);
  }
  if (!listed.length) return { step: "done", replaced: 0 };
  const entries = deps.entries();
  const known = new Set(entries.map((e) => e.id));
  if (!listed.every((id) => known.has(id))) {
    // The library was read before the download finished: read it again, and act once it shows the new files.
    if (!refreshAsked.has(t.id)) { refreshAsked.add(t.id); deps.refresh(); }
    return { step: "wait", replaced: 0 };
  }
  const base = deps.places();
  const places = { ...base, keep: [...(base.keep ?? []), t.file_id, ...(t.save_parent_id ? [t.save_parent_id] : [])] };
  // Anything the library shows inside the new download is new too (an extra matched as the movie is no old copy).
  const inside = entries.filter((e) => e.id === t.file_id || isInside(e.parentID, t.file_id!, places.parents)).map((e) => e.id);
  const copies = oldCopies([...new Set([...listed, ...inside])], p, entries, deps.playingFileID(), places);
  // Signed out or into another account meanwhile: nothing is done for this one now.
  if (!deps.stillCurrent()) return { step: "wait", replaced: 0 };
  if (!copies.length) return { step: "done", replaced: 0 };
  markReplaced(t.id);

  const groups = new Map<number, typeof copies>();
  for (const c of copies) groups.set(c.deleteID, [...(groups.get(c.deleteID) ?? []), c]);
  let replaced = 0;
  for (const [deleteID, group] of groups) {
    if (!deps.stillCurrent()) break;
    // A whole download goes only when put.io, read now, shows nothing else in it; else its old files go one by one.
    const whole = group[0].wholeDownload && await holdsOnly(deps.putio, deleteID, group.map((c) => c.fileID));
    const removals = whole ? [{ id: deleteID, files: group }] : group.map((c) => ({ id: c.fileID, files: [c] }));
    for (const removal of removals) {
      if (!deps.stillCurrent()) break;
      removal.files.forEach((c) => deps.carry(c.fileID, c.newFileID));
      try {
        await deps.putio.deleteFiles([removal.id]);
      } catch (error) {
        console.warn(`Keep one version: couldn't delete the old version ${removal.id}`, error);
        continue;
      }
      deps.forget(removal.files.map((c) => c.fileID));
      replaced += 1;
    }
  }
  return { step: "done", replaced };
}

/** For finished downloads the app sent (checked genuine): once the new version is in the library, its old copies go to
 * put.io's Trash, each transfer once. Errors while deleting are logged and change nothing else. Returns how many
 * old copies went (one toast says so). */
export async function replaceOldVersions(items: { transfer: PutioTransfer; pending: PendingTransfer }[], deps: ReplaceDeps): Promise<number> {
  const handled = new Set(versionsReplaced());
  const todo = items.filter(({ transfer }) => !handled.has(transfer.id) && !replacing.has(transfer.id));
  todo.forEach(({ transfer }) => replacing.add(transfer.id));
  let replaced = 0;
  for (const { transfer, pending } of todo) {
    try {
      const result = await handle(transfer, pending, deps);
      if (result.step === "done") {
        markReplaced(transfer.id);
        newVideos.delete(transfer.id);
        waitingSince.delete(transfer.id);
      }
      replaced += result.replaced;
    } finally {
      replacing.delete(transfer.id);
    }
  }
  if (replaced > 0 && deps.stillCurrent()) {
    deps.sendPositions();
    deps.toast(replacedMessage);
  }
  return replaced;
}
