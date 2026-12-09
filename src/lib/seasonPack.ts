/** A season pack sent for one episode plays that episode (port of the iPhone app's EpisodeNumbering.packEpisodes and
 * TransferMonitor's pack handling). Pure parts first; `resolveFinishedPack` reads put.io, and `settleFinishedPacks`
 * settles each finished download once (the Library's transfers call it; so does the app-wide transfer watcher). */
import { isFolder, isVideo, type PutioClient } from "../api/putio";
import { parseReleaseName } from "./releaseName";
import type { PendingTransfer } from "./smartGet";
import { readJSON, writeJSON } from "./storage";

/** A video found in a finished download, and the folder it sits in. */
export interface PackVideo { id: number; name: string; folderName?: string }

/** A pack video's episode: season (when the name says) and episode, and the last episode of a double one. */
export interface PackEpisode { fileID: number; season: number; episode: number; episodeEnd?: number }

/** What Play should open once a download for a TV season or episode finished. `notPack`: one episode's own file (or
 * nothing numbered), played as before. */
export type PackPlay =
  | { kind: "notPack" }
  | { kind: "play"; fileID: number; episodes: number }
  | { kind: "missing"; message: string; episodes: number };

/** The season and episode a file name carries. Inside a season pack, "01 - Pilot.mkv", "Episode 3.mkv", "E04.mkv"
 * and "1x05.mkv" count too (the season then comes from the pack). */
export function episodeInPackName(fileName: string): { season?: number; episode: number; episodeEnd?: number } | undefined {
  const parsed = parseReleaseName(fileName);
  if (parsed.episode !== undefined) return { season: parsed.season, episode: parsed.episode, episodeEnd: parsed.episodeEnd };
  const base = fileName.replace(/\.[a-z0-9]{2,4}$/i, "");
  const cross = /\b(\d{1,2})x(\d{1,3})\b/i.exec(base);
  if (cross) return { season: Number(cross[1]), episode: Number(cross[2]) };
  for (const pattern of [/\bepisode[ ._-]*(\d{1,3})\b/i, /\bep?[ ._-]?(\d{1,3})\b/i, /^\s*(\d{1,3})\s*[-._ )]/]) {
    const number = Number(pattern.exec(base)?.[1]);
    if (number > 0) return { episode: number };
  }
  return undefined;
}

/** Every numbered video in a pack for `season`, in episode order. Unnumbered files are left to the library. */
export function packEpisodes(videos: PackVideo[], season: number): PackEpisode[] {
  return videos
    .flatMap((v) => {
      const found = episodeInPackName(v.name);
      return found ? [{ fileID: v.id, season: found.season ?? season, episode: found.episode, ...(found.episodeEnd !== undefined ? { episodeEnd: found.episodeEnd } : {}) }] : [];
    })
    .sort((a, b) => a.season - b.season || a.episode - b.episode);
}

export const packMissingMessage = (season: number, episode: number) =>
  `Season ${season} finished, but episode ${episode} wasn't in it. The other episodes are in your library.`;

/** Given a finished download's videos and its target, the file Play opens: the episode asked for when a pack was sent
 * for one episode (or the message when it isn't there), else the season's first episode. */
export function packPlay(videos: PackVideo[], target: { season?: number; episode?: number }): PackPlay {
  if (target.season === undefined) return { kind: "notPack" };
  const episodes = packEpisodes(videos, target.season);
  if (target.episode === undefined) return episodes.length ? { kind: "play", fileID: episodes[0].fileID, episodes: episodes.length } : { kind: "notPack" };
  if (episodes.length < 2) return { kind: "notPack" };
  const wanted = target.episode;
  const hit = episodes.find((e) => e.season === target.season && e.episode <= wanted && wanted <= (e.episodeEnd ?? e.episode));
  return hit ? { kind: "play", fileID: hit.fileID, episodes: episodes.length } : { kind: "missing", message: packMissingMessage(target.season, wanted), episodes: episodes.length };
}

const SKIPPED = /^(subs?|subtitles|samples?|screens|screenshots|proof|artwork|covers|extras|featurettes)$/i;

/** The videos in a finished download folder, two folder levels down (Show.S01/Season 1/…), skipping subtitle, sample
 * and extras folders and sample files. */
export async function packVideos(putio: Pick<PutioClient, "list">, folderID: number): Promise<PackVideo[]> {
  const videos: PackVideo[] = [];
  let level: { id: number; name?: string }[] = [{ id: folderID }];
  for (let depth = 0; depth < 2 && level.length; depth++) {
    const next: { id: number; name: string }[] = [];
    for (const folder of level) {
      for (const f of (await putio.list(folder.id)).files) {
        if (isFolder(f)) { if (!SKIPPED.test(f.name.trim())) next.push({ id: f.id, name: f.name }); }
        else if (isVideo(f) && !/\bsample\b/i.test(f.name)) videos.push({ id: f.id, name: f.name, folderName: folder.name });
      }
    }
    level = next;
  }
  return videos;
}

/** For a finished download of a TV season or episode: what Play opens. A single file (not a folder) is `notPack`. */
export async function resolveFinishedPack(putio: Pick<PutioClient, "file" | "list">, fileID: number, target: { season?: number; episode?: number }): Promise<PackPlay> {
  if (target.season === undefined) return { kind: "notPack" };
  const root = await putio.file(fileID);
  if (!isFolder(root)) return { kind: "notPack" };
  return packPlay(await packVideos(putio, root.id), target);
}

const SETTLED_KEY = "pc.packs.settled.v1";
/** How many settled transfers are remembered (the newest; put.io's transfer ids grow). */
const SETTLED_KEEP = 200;

/** Finished TV downloads already settled, transfer id → what Play opens. Kept across loads, so each is settled once. */
export const settledPacks = (): Record<string, PackPlay> => readJSON<Record<string, PackPlay>>(SETTLED_KEY, {});

function saveSettled(id: number, play: PackPlay) {
  const all: Record<string, PackPlay> = { ...settledPacks(), [id]: play };
  const newest = Object.keys(all).sort((a, b) => Number(b) - Number(a)).slice(0, SETTLED_KEEP);
  writeJSON(SETTLED_KEY, Object.fromEntries(newest.map((k) => [k, all[k]])));
}

/** Being read right now (two pollers never read the same one twice at once). */
const settling = new Set<number>();

export interface PackSettleDeps {
  putio: Pick<PutioClient, "file" | "list">;
  /** Records a pack under the show it was sent for unless its folder already has a match choice; true when recorded. */
  recordPack: (folder: { id: number; name: string }, show: PendingTransfer) => boolean;
  /** Reads the library again (once per call, when anything was recorded). */
  refresh: () => void;
  toast: (message: string) => void;
  /** The account that asked is still signed in (default: yes). After a switch nothing is recorded or read again: the
   * old client would put the old account's files into the new one's library. */
  stillCurrent?: () => boolean;
}

/** Settles finished downloads the app sent for a TV season or episode, each once (kept across loads): a pack's
 * episodes go into the library under the show, Play opens the episode it was sent for, and a pack without that
 * episode says so. A put.io error leaves the download for the next try. Returns how many were settled. */
export async function settleFinishedPacks(items: { transfer: { id: number; file_id?: number; name?: string }; pending: PendingTransfer }[], deps: PackSettleDeps): Promise<number> {
  const done = settledPacks();
  const todo = items.filter(({ transfer: t, pending: p }) => t.file_id && p.kind === "tv" && p.season !== undefined && !(t.id in done) && !settling.has(t.id));
  todo.forEach(({ transfer }) => settling.add(transfer.id));
  const stillCurrent = deps.stillCurrent ?? (() => true);
  let recorded = false;
  let settled = 0;
  for (const { transfer: t, pending: p } of todo) {
    let play: PackPlay;
    try {
      play = await resolveFinishedPack(deps.putio, t.file_id!, p);
    } catch {
      continue;
    } finally {
      settling.delete(t.id);
    }
    if (!stillCurrent()) continue;
    saveSettled(t.id, play);
    settled += 1;
    if (play.kind === "notPack") continue;
    if (p.tmdbID > 0 && deps.recordPack({ id: t.file_id!, name: t.name ?? p.title }, p)) recorded = true;
    if (play.kind === "missing") deps.toast(play.message);
  }
  if (recorded && stillCurrent()) deps.refresh();
  return settled;
}
