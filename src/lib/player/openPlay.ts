/** Opening a play (native PlayerModel's start for every source): the play source for the file, or the words to show
 * when it can't be built. The play source and the registry are lazy chunks, loaded here. */
import type { PutioClient } from "../../api/putio";
import type { LibraryEntry } from "../library";
import type { MediaSource } from "../mediaServers/types";
import type { PlaySource } from "./playSource";
import { FOLDER_ACCESS_TEXT, GONE_TEXT, NOT_NOW_TEXT, NOT_SIGNED_IN_PUTIO, SERVER_SIGNED_OUT_TEXT } from "./playerText";

export type Opened = { play: PlaySource } | { error: string };

export interface OpenDeps {
  putio?: PutioClient;
  /** The main profile, read at each report. */
  isMain: () => boolean;
  /** For tests: the play source module, and the app's source for an entry. */
  load?: () => Promise<Pick<typeof import("./playSource"), "playSourceFor">>;
  sourceFor?: (entry: LibraryEntry) => Promise<MediaSource | undefined>;
}

const appSourceFor = async (entry: LibraryEntry) => (await import("../mediaServers/registry")).sourceForEntryFromApp(entry);

/** put.io's ids are >= 0 (their play needs put.io), a media server's < 0 (its play needs its entry and its source). */
export async function openPlay(entry: LibraryEntry | undefined, id: number, deps: OpenDeps): Promise<Opened> {
  if (id >= 0 && !deps.putio) return { error: NOT_SIGNED_IN_PUTIO };
  const ref = id < 0 ? entry?.source : undefined;
  if (id < 0 && !ref) return { error: GONE_TEXT };
  try {
    const { playSourceFor } = await (deps.load ?? (() => import("./playSource")))();
    let source: MediaSource | undefined;
    if (ref && entry) {
      source = await (deps.sourceFor ?? appSourceFor)(entry);
      if (!source) return { error: ref.kind === "folder" ? FOLDER_ACCESS_TEXT.missing : SERVER_SIGNED_OUT_TEXT };
    }
    return { play: playSourceFor(entry, id, { putio: deps.putio, source, isMain: deps.isMain }) };
  } catch {
    // A chunk that didn't load (a stale deploy, offline), or the folder handles' store failing.
    return { error: NOT_NOW_TEXT };
  }
}

/** "Allow access" was pressed for a folder: asks the browser (at once, inside the click: the browser needs its user
 * gesture). "granted", or the words to show. */
export async function askFolderAccess(allow: (() => Promise<boolean>) | undefined): Promise<"granted" | string> {
  try {
    if (allow && (await allow())) return "granted";
  } catch {
    // No gesture, or the handle can't ask: as refused.
  }
  return FOLDER_ACCESS_TEXT.refused;
}
