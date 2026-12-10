/** Where a play resumes, asked of its source first (native's `freshResumeSeconds`), within PLAYER_TIMEOUT_MS: the
 * newest position then wins in the library. put.io's through positionSync, for the file and its put.io copies (native
 * `checkPositions` reads put.io's ids only); a Plex or Jellyfin server's own position, merged as native's
 * `noteSourceProgress`. Only the main profile asks a server: another profile's positions are only ever here. */
import type { PutioClient } from "../../api/putio";
import { isPutioEntry, type LibraryEntry } from "../library";
import type { SourceProgress } from "../mediaServers/types";
import { PLAYER_TIMEOUT_MS } from "../positionSync";
import type { PlaySource } from "./playSource";

type StartFromClient = Pick<PutioClient, "getStartFrom" | "setStartFrom" | "resetStartFrom">;

export interface ResumeReadDeps {
  lib: {
    readonly followsSharedWatchState: boolean;
    otherCopies(entry: LibraryEntry): LibraryEntry[];
    sources(): Promise<{ noteSourceProgress(values: Map<number, SourceProgress>, readAt: number, firstRead: boolean): void }>;
  };
  putio?: StartFromClient;
  fetchAll: (putio: StartFromClient, ids: number[], timeoutMs: number) => Promise<void>;
  /** The player is still open on this file, in the same account. */
  stillCurrent: () => boolean;
  now?: () => number;
}

/** Never rejects; resolves once the library has what was read (or nothing came in time). */
export async function readResume(play: Pick<PlaySource, "kind" | "position">, id: number, entry: LibraryEntry | undefined,
  signal: AbortSignal, deps: ResumeReadDeps): Promise<void> {
  const { lib } = deps;
  try {
    if (play.kind === "putio") {
      if (!deps.putio) return;
      const copies = entry ? lib.otherCopies(entry).filter(isPutioEntry).map((e) => e.id) : [];
      await deps.fetchAll(deps.putio, [id, ...copies], PLAYER_TIMEOUT_MS);
      return;
    }
    if (!lib.followsSharedWatchState) return;
    const readAt = (deps.now ?? Date.now)();
    // The library's writes (a lazy chunk) load while the server answers.
    const writes = lib.sources().catch(() => undefined);
    const progress = await play.position(signal);
    if (!progress) return;
    const w = await writes;
    if (deps.stillCurrent() && lib.followsSharedWatchState) w?.noteSourceProgress(new Map([[id, progress]]), readAt, false);
  } catch {
    // What's known here decides.
  }
}
