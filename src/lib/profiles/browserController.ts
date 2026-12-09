/** The profile controller over this browser's person, put.io's profiles folder and the player. Loaded on demand by
 * state/profiles.tsx, so the first page load doesn't carry the profile code. */
import type { PutioClient } from "../../api/putio";
import { playingFileID } from "../nowPlaying";
import { positionSync } from "../positionSync";
import { ProfileController } from "./controller";
import { browserPerson } from "./personState";
import { Profiles } from "./profiles";
import { ProfileStore } from "./profileStore";

export { SAVE_EVERY_MS } from "./controller";

/** One per page: the signed-in account's profile copies (configured once put.io names the account). */
const profiles = new Profiles();

export function browserController(putio: PutioClient): ProfileController {
  return new ProfileController({
    profiles, store: new ProfileStore(putio), person: browserPerson, putio,
    sendPending: () => positionSync.sendPending(putio),
    isPlaying: () => playingFileID() !== undefined,
  });
}
