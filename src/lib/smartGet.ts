/** Get & Watch: picks the release Smart Get sends (the iPhone app's SmartPicker) and sends it to put.io, into the
 * folders picked in Settings (default Movies and TV Series/<Show>/Season N at the top of put.io, as in the iPhone
 * app). */
import type { Release } from "../api/sources/types";
import type { PutioClient, PutioTransfer } from "../api/putio";
import { defaultFolders, findFolder } from "./folders";
import type { MediaKind } from "../api/tmdb";
import { loadSettings, type AppSettings, type SmartGetRule } from "./settings";
import type { ReleaseSnapshot } from "../api/sources";
import { explain, userMessage, type NoMatchReason } from "./getReasons";
import type { GetTarget } from "./releaseQuery";
import { qualityIssues } from "./releaseQuality";
import { isDiscImage, type ReleaseRejection } from "./releaseSafety";
import { readJSON, writeJSON, writeString } from "./storage";
import { bytes } from "./format";
import { normalizeHash } from "../api/sources/magnet";
import { hashOf, isFailed, isDone, isRunning } from "./transfers";
import { coverageOf, transfersToCancel, type Coverage } from "./versionReplacer";

/** The preferred quality with the most seeders; else the nearest lower one; else the nearest higher one; unknown
 * quality last. Never a camera recording, never one bigger than the size cap (unknown sizes are allowed), never a
 * release nobody seeds (unless no release says how many seed it), never a disc image (put.io can't stream one). "Best"
 * (null) prefers 8K and works down. Another poor copy (an early one, bad sound, far too small: `qualityIssues`) is taken
 * only when there's nothing better in any resolution. */
export function pickRelease(releases: Release[], rule: SmartGetRule): Release | undefined {
  const cap = rule.maxSizeGB !== null ? rule.maxSizeGB * 1_000_000_000 : undefined;
  const usable = releases.filter((r) => r.parsed.source !== "CAM" && !isDiscImage(r.name) && (cap === undefined || r.sizeBytes === undefined || r.sizeBytes <= cap));
  const seeded = usable.filter((r) => (r.seeders ?? 0) > 0);
  const pool = seeded.length ? seeded : usable.filter((r) => r.seeders === undefined);
  const preferred = rule.resolution ?? 4320;
  const priority = (r: Release) => {
    const res = r.parsed.resolution;
    if (res === preferred) return 0;
    if (res === 0) return 10_000;
    return res < preferred ? 10 + (preferred - res) : 5_000 + (res - preferred);
  };
  const poor = (r: Release) => (qualityIssues(r).length ? 1 : 0);
  return [...pool].sort((a, b) => poor(a) - poor(b) || priority(a) - priority(b) || (b.seeders ?? 0) - (a.seeders ?? 0))[0];
}

/** `pickRelease`, then a look at the winner's files (`check`); a fake is set aside and the next best taken, up to
 * `attempts` times. Most winners were already checked by the search, so this rarely waits. */
export async function pickCheckedRelease(
  releases: Release[], rule: SmartGetRule, check: (r: Release) => Promise<ReleaseRejection | undefined>, attempts = 4,
): Promise<Release | undefined> {
  let pool = releases;
  for (let i = 0; i < Math.max(attempts, 1); i++) {
    const candidate = pickRelease(pool, rule);
    if (!candidate) return undefined;
    if (!(await check(candidate))) return candidate;
    pool = pool.filter((r) => r !== candidate);
  }
  return undefined;
}

type FolderSettings = Pick<AppSettings, "moviesFolder" | "tvFolder" | "seasonFolders">;
/** What a send reads from the settings: the folders, and Keep one version (off when not given). */
type SendSettings = FolderSettings & Partial<Pick<AppSettings, "keepOneVersion">>;

export const defaultMoviesPath: string[] = [defaultFolders.movies];
export const defaultTVPath: string[] = [defaultFolders.tv];

/** put.io folder names can't contain "/" (the iPhone app's rule, so both apps find the same show folder). */
export function folderName(title: string): string {
  const cleaned = title.replace(/\//g, "-").trim();
  return cleaned || "Untitled";
}

/** Where a download goes: a base folder (picked in Settings by id, else created from the root) and the folders
 * below it, the show and, when season folders are on, "Season N". */
export function destination(folders: FolderSettings, kind: MediaKind, title: string, season?: number): { rootID: number; path: string[] } {
  const below = kind === "tv" ? (folders.seasonFolders && season !== undefined ? [folderName(title), `Season ${season}`] : [folderName(title)]) : [];
  const picked = kind === "tv" ? folders.tvFolder : folders.moviesFolder;
  if (picked) return { rootID: picked.id, path: below };
  return { rootID: 0, path: [...(kind === "tv" ? defaultTVPath : defaultMoviesPath), ...below] };
}

/** "TV Series/Severance/Season 2", for Settings and messages. */
export function displayPath(folders: FolderSettings, kind: MediaKind, title: string, season?: number): string {
  const picked = kind === "tv" ? folders.tvFolder : folders.moviesFolder;
  const defaultPath = kind === "tv" ? defaultTVPath : defaultMoviesPath;
  const base = picked?.path ?? defaultPath.join("/");
  return [base, ...destination(folders, kind, title, season).path.slice(picked ? 0 : defaultPath.length)].join("/");
}

/** The default folders, for code that only knows a kind and title. */
export function folderPath(kind: MediaKind, title: string, season?: number): string[] {
  return destination({ moviesFolder: null, tvFolder: null, seasonFolders: true }, kind, title, season).path;
}

/** Finds or creates `path` inside folder `rootID` and returns the last folder's id. Existing folders are found
 * ignoring case ("tv series" counts as "TV Series"). */
export async function ensureFolder(putio: Pick<PutioClient, "list" | "createFolder">, rootID: number, path: string[]): Promise<number> {
  let parent = rootID;
  for (const name of path) {
    const { files } = await putio.list(parent);
    const existing = findFolder(files, name);
    parent = existing ? existing.id : (await putio.createFolder(name, parent)).id;
  }
  return parent;
}

export interface PendingTransfer {
  transferID: number;
  tmdbID: number;
  kind: MediaKind;
  title: string;
  season?: number;
  episode?: number;
  posterPath?: string | null;
  backdropPath?: string | null;
  releaseName: string;
  /** The magnet or torrent link sent, so a download that turns out fake can be remembered (older saves lack it). */
  link?: string;
  /** The release's info-hash (lowercase hex when read from a magnet link), so marks match it by hash. */
  infoHash?: string;
  /** A whole season's download, even when sent for one episode (the season offer): it covers the season. Older saves
   * lack it (versionReplacer's isPack reads the release name then). */
  pack?: boolean;
  addedAt: number;
}

const PENDING_KEY = "pc.transfers.v1";
export const pendingTransfers = (): PendingTransfer[] => readJSON<PendingTransfer[]>(PENDING_KEY, []);
export const savePendingTransfers = (list: PendingTransfer[]) => writeJSON(PENDING_KEY, list);
/** Sign-out: the next account starts with none. */
export const clearPendingTransfers = () => writeString(PENDING_KEY, null);

/** put.io already has this version: running (`downloading`) or finished (`inPutio`). */
export class AlreadyAdded extends Error {
  constructor(readonly state: "downloading" | "inPutio", readonly transfer: PutioTransfer) {
    super(state === "downloading" ? `Already downloading: ${Math.round(transfer.percent_done ?? 0)}%.` : "Already in your put.io.");
  }
}

/** put.io refused the version (a 400) and doesn't have it. */
export class GetRefused extends Error {
  constructor() { super("put.io refused this version. Try another one."); }
}

/** Throws `AlreadyAdded` when put.io has a transfer with this info-hash (or one followed here with it): running or
 * finished. A failed one doesn't count. A transfer list that can't be read means no check. Returns the list it read
 * (undefined when it read none). */
export async function checkAlreadyAdded(putio: Pick<PutioClient, "transfers">, hash: string | undefined, tracked: PendingTransfer[]): Promise<PutioTransfer[] | undefined> {
  const want = normalizeHash(hash);
  if (!want) return undefined;
  let list: PutioTransfer[];
  try { list = await putio.transfers(); } catch { return undefined; }
  throwIfListed(list, want, tracked);
  return list;
}

/** Keep one version, as a Get is sent: the running downloads the app follows that `target` (the new download's
 * coverage, `coverageOf`: a pack covers its season) replaces are cancelled,
 * and anything they saved so far is deleted; they are no longer followed. `live` is put.io's transfer list, read
 * just now; without it nothing is cancelled (a finished download must never be taken for a running one). A cancel
 * put.io refuses leaves that download as it is. Returns the transfers cancelled. */
export async function cancelReplaced(putio: Pick<PutioClient, "cancelTransfers" | "deleteFiles">, target: Coverage, live: PutioTransfer[] | undefined): Promise<number[]> {
  if (!live) return [];
  const running = pendingTransfers().filter((p) => live.some((t) => t.id === p.transferID && isRunning(t)));
  const cancelled: number[] = [];
  for (const p of transfersToCancel(target, running)) {
    const t = live.find((x) => x.id === p.transferID)!;
    try {
      await putio.cancelTransfers([t.id]);
    } catch (error) {
      console.warn(`Keep one version: couldn't cancel transfer ${t.id}`, error);
      continue;
    }
    cancelled.push(t.id);
    // What it saved so far (never the folder it was saving into).
    if (t.file_id && t.file_id !== t.save_parent_id) {
      await putio.deleteFiles([t.file_id]).catch((error) => console.warn(`Keep one version: couldn't delete the partial download ${t.file_id}`, error));
    }
  }
  if (cancelled.length) savePendingTransfers(pendingTransfers().filter((p) => !cancelled.includes(p.transferID)));
  return cancelled;
}

function throwIfListed(list: PutioTransfer[], want: string, tracked: PendingTransfer[]): void {
  const followed = new Set(tracked.filter((p) => normalizeHash(p.infoHash) === want).map((p) => p.transferID));
  const found = [...list].reverse().find((t) => normalizeHash(t.hash) === want || followed.has(t.id));
  if (!found || isFailed(found)) return;
  throw new AlreadyAdded(isDone(found) ? "inPutio" : "downloading", found);
}

/** The release's info-hash (from its magnet link, else its own), and whether it's a season pack for the target: a
 * name with a season and no episode covers the season, even when it was sent for one episode. A name with neither
 * tag ("Show - 103", a date) stays one episode. */
function sendFacts(release: Release, target: GetTargetForSend): { hash: string | undefined; pack: boolean } {
  const hash = hashOf(release.link) ?? normalizeHash(release.infoHash);
  const pack = target.kind === "tv" && target.season !== undefined && release.parsed?.season !== undefined && release.parsed.episode === undefined;
  return { hash, pack };
}

/** Throws `AlreadyAdded` when put.io has the release, running or finished (a running one from another device starts
 * being followed here). Returns put.io's transfer list it read, as `checkAlreadyAdded`. */
export async function ensureNotAlreadyAdded(putio: Pick<PutioClient, "transfers">, release: Release, target: GetTargetForSend): Promise<PutioTransfer[] | undefined> {
  const { hash, pack } = sendFacts(release, target);
  const tracked = pendingTransfers();
  try {
    return await checkAlreadyAdded(putio, hash, tracked);
  } catch (error) {
    follow(error, tracked, target, release, hash, pack);
    throw error;
  }
}

export async function sendToPutio(
  putio: PutioClient,
  release: Release,
  target: GetTargetForSend,
  folders: SendSettings = loadSettings(),
): Promise<PutioTransfer> {
  const { rootID, path } = destination(folders, target.kind, target.title, target.season);
  const { hash, pack } = sendFacts(release, target);
  const tracked = pendingTransfers();
  let live = await ensureNotAlreadyAdded(putio, release, target);
  let parent: number;
  try {
    parent = await ensureFolder(putio, rootID, path);
  } catch (error) {
    // The folder picked in Settings was deleted or moved out of reach.
    if (rootID !== 0 && error instanceof Error && "status" in error && (error as { status: number }).status === 404) {
      throw new Error(`The ${target.kind === "tv" ? "TV" : "Movies"} folder picked in Settings is gone. Pick another in Settings → put.io Folders.`);
    }
    throw error;
  }
  // The space check (the page, before sending) and the already-added check passed: the old version still
  // downloading goes now, right before the new one is added.
  if (folders.keepOneVersion === true) {
    // The already-added check read the list unless the release has no hash (a failed read isn't tried again).
    if (!live && !normalizeHash(hash)) live = await putio.transfers().catch(() => undefined);
    await cancelReplaced(putio, coverageOf({ ...target, releaseName: release.name, pack }), live);
  }
  let transfer: PutioTransfer;
  try {
    transfer = await putio.addTransfer(release.link, parent);
  } catch (error) {
    if (!(error instanceof Error && "status" in error && (error as { status: number }).status === 400)) throw error;
    // A 400 is put.io refusing it: already there (another device added it a moment ago), or not taken at all.
    const list = await putio.transfers().catch(() => undefined);
    if (hash && list) {
      try {
        throwIfListed(list, hash, tracked);
      } catch (already) {
        follow(already, tracked, target, release, hash, pack);
        throw already;
      }
    }
    throw new GetRefused();
  }
  const infoHash = hash ?? release.infoHash;
  savePendingTransfers([{ ...target, transferID: transfer.id, releaseName: release.name, link: release.link, infoHash, ...(pack ? { pack } : {}), addedAt: Date.now() }, ...pendingTransfers()].slice(0, 50));
  return transfer;
}

/** A running transfer from another device starts being followed here (marks, pack settling) with this target. */
function follow(error: unknown, tracked: PendingTransfer[], target: GetTargetForSend, release: Release, hash: string | undefined, pack: boolean) {
  if (!(error instanceof AlreadyAdded) || error.state !== "downloading" || tracked.some((p) => p.transferID === error.transfer.id)) return;
  savePendingTransfers([{ ...target, transferID: error.transfer.id, releaseName: release.name, link: release.link, infoHash: hash, ...(pack ? { pack } : {}), addedAt: Date.now() }, ...tracked].slice(0, 50));
}

/** Fewer seeders than this and an episode may never finish: its season is searched too. */
export const WEAK_SEEDERS = 5;
/** How many times the episode's seeders a pack needs to be worth offering the whole season. */
export const PACK_SEEDER_FACTOR = 3;

/** No usable episode, or the best has fewer than `WEAK_SEEDERS` (unknown counts as none). */
export const isWeak = (episode: Release | undefined) => (episode?.seeders ?? 0) < WEAK_SEEDERS;

/** The Smart Get rule for a whole season: the size limit is per episode, so it's multiplied by the season's episode
 * count; with the count unknown, packs have no limit. */
export function packRule(rule: SmartGetRule, seasonEpisodes: number | undefined): SmartGetRule {
  return { ...rule, maxSizeGB: rule.maxSizeGB !== null && seasonEpisodes && seasonEpisodes > 0 ? rule.maxSizeGB * seasonEpisodes : null };
}

/** Pure: given the episode pick (or none) and the season search, what to do. A healthy episode is kept; otherwise the
 * pack Smart Get picks is offered when there's no episode or it has at least `PACK_SEEDER_FACTOR`× its seeders. */
export function seasonDecision(episode: Release | undefined, packs: Release[], rule: SmartGetRule, seasonEpisodes: number | undefined):
  | { kind: "episode"; release: Release } | { kind: "offer"; pack: Release } | { kind: "none" } {
  if (episode && !isWeak(episode)) return { kind: "episode", release: episode };
  const pack = pickRelease(packs, packRule(rule, seasonEpisodes));
  if (pack && (!episode || (pack.seeders ?? 0) >= PACK_SEEDER_FACTOR * Math.max(episode.seeders ?? 0, 1))) return { kind: "offer", pack };
  return episode ? { kind: "episode", release: episode } : { kind: "none" };
}

/** What a send records for a download: the title, and the season and episode it was asked for (a pack sent for one
 * episode keeps the episode, so Continue Watching and next-up find it). */
export type GetTargetForSend = Omit<PendingTransfer, "transferID" | "releaseName" | "link" | "infoHash" | "addedAt" | "pack">;

/** One release to put.io, making room first when it doesn't fit (asking, unless Settings says not to). put.io is
 * checked for the version before that, so nothing is deleted for a version put.io already has. Throws `declined(offer)` when the user says no (nothing is sent). */
export async function placeRelease<Offer>(steps: {
  /** The make-room offer; undefined when the download fits. */
  roomOffer: () => Promise<Offer | undefined>;
  /** Throws AlreadyAdded when put.io has the version. */
  checkAlreadyAdded: () => Promise<unknown>;
  /** Makes room (asking first, by default) and runs `send`; resolves with what to tell the user ("" when there's
   * nothing to add), undefined when declined. */
  makeRoom: (offer: Offer, send: () => Promise<void>) => Promise<string | undefined>;
  send: () => Promise<PutioTransfer>;
  declined: (offer: Offer) => Error;
}): Promise<{ transfer: PutioTransfer; note?: string }> {
  const offer = await steps.roomOffer();
  if (offer === undefined) return { transfer: await steps.send() };
  await steps.checkAlreadyAdded();
  let sent: PutioTransfer | undefined;
  const note = await steps.makeRoom(offer, async () => { sent = await steps.send(); });
  if (note === undefined || !sent) throw steps.declined(offer);
  return { transfer: sent, ...(note ? { note } : {}) };
}

/** The send half: one release to put.io for the target. The page makes room first (placeRelease). */
export function sendRelease(putio: PutioClient, release: Release, target: GetTargetForSend): Promise<PutioTransfer> {
  return sendToPutio(putio, release, target);
}

/** A season pack offered for an episode that's missing or weak; nothing is sent with one. `packEpisodes` is the
 * season's episode count from TMDB, when known. */
export interface SeasonOffer { pack: Release; episode?: Release; season: number; episodeNumber: number; packEpisodes?: number }

/** "Episode 1 isn't available. Download all of Season 1 instead? (12.4 GB · 180 seeders)", or, for a weak one,
 * "Episode 1 has only 2 seeders and may not finish. …". */
export function seasonQuestionText(offer: SeasonOffer): string {
  const { pack, episode, season, episodeNumber } = offer;
  const seeders = episode?.seeders ?? 0;
  const lead = episode
    ? `Episode ${episodeNumber} has only ${seeders} ${seeders === 1 ? "seeder" : "seeders"} and may not finish.`
    : `Episode ${episodeNumber} isn't available.`;
  const detail = [pack.sizeBytes !== undefined ? bytes(pack.sizeBytes) : "", pack.seeders !== undefined ? `${pack.seeders} seeders` : ""].filter(Boolean).join(" · ");
  return `${lead} Download all of Season ${season} instead?${detail ? ` (${detail})` : ""}`;
}

export type SmartGetResult =
  | { kind: "sent"; release: Release; transfer: PutioTransfer }
  /** `seasonChecked`: an episode whose season was searched too, with nothing better. */
  | { kind: "noMatch"; reason: NoMatchReason; seasonChecked?: boolean }
  | { kind: "seasonOffer"; offer: SeasonOffer }
  | { kind: "failed"; message: string };

/** What `smartGet` needs, so it runs without React or the network. */
export interface SmartGetDeps {
  /** The finished search; `asked` is how many sources were asked. Throws, with the words to show, when it can't search
   * (no query, or no source to ask). */
  search: (target: GetTarget) => Promise<ReleaseSnapshot & { asked: number }>;
  sourceName: (id: string) => string;
  rule: SmartGetRule;
  /** A look at a winner's files (and the bad-release list); a rejection sets the release aside. */
  check: (release: Release) => Promise<ReleaseRejection | undefined>;
  /** Sends one release to put.io for the target. */
  send: (release: Release) => Promise<PutioTransfer>;
  /** The episode's season's episode count (TMDB), for the pack's size limit; asked only when the season is searched. */
  seasonEpisodes?: () => Promise<number | undefined>;
}

/** The checked pick from a finished search, and why there's none. */
async function pickFrom(snapshot: ReleaseSnapshot & { asked: number }, rule: SmartGetRule, deps: SmartGetDeps): Promise<{ release?: Release; reason: NoMatchReason }> {
  const failed = snapshot.failures.map((f) => deps.sourceName(f.source));
  const hidden = snapshot.hidden ?? 0;
  let rejected = 0;
  const release = await pickCheckedRelease(snapshot.releases, rule, async (r) => {
    const rejection = await deps.check(r);
    if (rejection) rejected += 1;
    return rejection;
  });
  if (!snapshot.releases.length && !hidden) {
    return { release, reason: failed.length >= snapshot.asked ? { kind: "sourcesDidNotAnswer", names: failed } : { kind: "nothingFound", failed } };
  }
  const counts = explain(snapshot.releases, rule, hidden);
  return { release, reason: { kind: "noneUsable", ...counts, fake: counts.fake + rejected, failed } };
}

const isEpisode = (t: GetTarget): t is GetTarget & { season: number; episode: number } =>
  !t.text && t.item.kind === "tv" && t.season !== undefined && t.episode !== undefined;

/** Searches, picks with the Smart Get rule, and sends; or says why nothing was sent. Failed sources are named only
 * when nothing usable came back. For an episode that's missing or weak, its season is searched too, and a better pack
 * comes back as a `seasonOffer` (nothing sent) for the page to ask about. */
export async function smartGet(target: GetTarget, deps: SmartGetDeps): Promise<SmartGetResult> {
  let snapshot: ReleaseSnapshot & { asked: number };
  try {
    snapshot = await deps.search(target);
  } catch (error) {
    return { kind: "failed", message: userMessage(error) };
  }
  const found = await pickFrom(snapshot, deps.rule, deps);
  let seasonChecked = false;
  if (isEpisode(target) && isWeak(found.release)) {
    const season = await deps.search({ ...target, episode: undefined }).catch(() => undefined);
    if (season && season.asked > 0) {
      seasonChecked = true;
      const episodes = await deps.seasonEpisodes?.().catch(() => undefined);
      const pack = (await pickFrom(season, packRule(deps.rule, episodes), deps)).release;
      const decision = seasonDecision(found.release, pack ? [pack] : [], deps.rule, episodes);
      if (decision.kind === "offer") {
        return { kind: "seasonOffer", offer: { pack: decision.pack, episode: found.release, season: target.season, episodeNumber: target.episode, packEpisodes: episodes } };
      }
    }
  }
  if (found.release) {
    try {
      return { kind: "sent", release: found.release, transfer: await deps.send(found.release) };
    } catch (error) {
      return { kind: "failed", message: userMessage(error) };
    }
  }
  return seasonChecked ? { kind: "noMatch", reason: found.reason, seasonChecked } : { kind: "noMatch", reason: found.reason };
}
