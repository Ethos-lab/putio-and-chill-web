/** Profiles as files in a put.io folder: `<id>.json` and `<id>.jpg` (port of the native ProfileStore). put.io is the
 * only place they live, so every device sees the same ones. All of it goes through the user's own token. */
import { isFolder, type PutioClient, type PutioFile } from "../../api/putio";
import { decodeProfile, encodeProfile, PROFILE_MAX_BYTES, type Profile } from "./profileFile";

export const PROFILES_FOLDER = "Putio & Chill Profiles";
export const MAX_PHOTO_BYTES = 2_000_000;

export type ProfilePutio = Pick<PutioClient, "list" | "createFolder" | "deleteFiles" | "deleteFromTrash" | "upload" | "fileBytes">;

/** put.io no longer has the profile a save was told must be there (`save(p, {mustExist: true})`): deleted elsewhere. */
export class ProfileGone extends Error {
  constructor() {
    super("That profile is gone from put.io.");
    this.name = "ProfileGone";
  }
}

export interface ProfileListing {
  profiles: Profile[];
  /** Profiles (by the id in the file name) with files of which none could be taken: undecodable, too big, vanished
   * while read, or holding another profile. Such a profile may exist (a newer format, the main one): it's neither
   * dropped nor taken for missing. */
  unreadable: Set<string>;
}

const UUID_PATTERN = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const UUID = new RegExp(`^${UUID_PATTERN}$`);
/** The whole name: the id, an optional " (n)" (put.io renames a duplicate upload that way), .json or .jpg. Nothing
 * else in the folder (the user's own files) is ever read or deleted. */
const PROFILE_FILE = new RegExp(`^(${UUID_PATTERN})(?: \\(\\d+\\))?\\.(?:json|jpg)$`, "i");

/** The lowercase UUID of a profile file name (`<id>.json`, `<id>.jpg`, or a put.io duplicate `<id> (1).json`). */
export function profileIDOf(fileName: string): string | undefined {
  return PROFILE_FILE.exec(fileName)?.[1].toLowerCase();
}

/** Uploads are named from the id, so it must be a UUID (lowercased, as native writes it). */
function uploadID(id: string): string {
  if (!UUID.test(id.toLowerCase())) throw new Error("A profile id is a UUID.");
  return id.toLowerCase();
}

/** Whether a folder name is the profiles folder (ignoring case). */
export const isProfilesFolder = (name: string): boolean => name.toLowerCase() === PROFILES_FOLDER.toLowerCase();

const isFileEnding = (file: PutioFile, suffix: string) => !isFolder(file) && file.name.toLowerCase().endsWith(suffix);
const filesOf = (id: string, suffix: string, files: PutioFile[]) =>
  files.filter((f) => isFileEnding(f, suffix) && profileIDOf(f.name) === id.toLowerCase());

/** ISO timestamps compare correctly as strings; put.io ids increase, so a higher id breaks a tie. */
function newestFirst(files: PutioFile[]): PutioFile[] {
  return [...files].sort((x, y) => {
    const a = x.updated_at ?? x.created_at ?? "";
    const b = y.updated_at ?? y.created_at ?? "";
    return a !== b ? (a > b ? -1 : 1) : y.id - x.id;
  });
}

export class ProfileStore {
  constructor(private readonly putio: ProfilePutio) {}

  /** Every profile in put.io (none when the folder doesn't exist), and the ones that couldn't be read. Per profile the
   * newest file that reads wins; only files older than the winner are deleted, so a copy is never deleted before a
   * newer one has decoded. put.io being unreachable throws. */
  async listing(): Promise<ProfileListing> {
    const folder = await this.folder();
    if (!folder) return { profiles: [], unreadable: new Set() };
    const files = (await this.putio.list(folder.id)).files;
    const groups = new Map<string, PutioFile[]>();
    for (const file of files) {
      if (!isFileEnding(file, ".json")) continue;
      const id = profileIDOf(file.name);
      if (id === undefined) continue;
      groups.set(id, [...(groups.get(id) ?? []), file]);
    }
    const profiles: Profile[] = [];
    const unreadable = new Set<string>();
    const extras: number[] = [];
    for (const [id, group] of groups) {
      const ordered = newestFirst(group);
      let found = false;
      for (const [index, file] of ordered.entries()) {
        const bytes = await this.putio.fileBytes(file.id, PROFILE_MAX_BYTES);
        if (bytes === undefined) continue;
        let profile: Profile;
        try {
          profile = decodeProfile(new TextDecoder().decode(bytes));
        } catch {
          continue;
        }
        // A file named for one profile that holds another (copied by hand) is neither's.
        if (profile.id.toLowerCase() !== id) continue;
        profiles.push(profile);
        extras.push(...ordered.slice(index + 1).map((f) => f.id));
        found = true;
        break;
      }
      if (!found) unreadable.add(id);
    }
    if (extras.length) await this.deleteSuperseded(extras);
    return { profiles, unreadable };
  }

  /** Uploads the profile, then deletes its older file(s). `mustExist`: the profile was in put.io, so a save finding no
   * file of it (another device deleted it) throws `ProfileGone` rather than bringing it back. A copy is replaced by
   * uploading the new one first, so a profile being saved elsewhere always has a file. */
  async save(profile: Profile, options: { mustExist?: boolean } = {}): Promise<void> {
    const id = uploadID(profile.id);
    const body = new Blob([encodeProfile(profile)], { type: "application/octet-stream" });
    if (options.mustExist) {
      const existing = await this.folder();
      if (!existing || filesOf(id, ".json", (await this.putio.list(existing.id)).files).length === 0) throw new ProfileGone();
    }
    const folder = await this.folderCreatingIfNeeded();
    const uploaded = await this.putio.upload(body, `${id}.json`, folder.id);
    await this.deleteOthers(id, ".json", uploaded.id, folder);
  }

  async savePhoto(profileID: string, jpeg: Blob): Promise<void> {
    const id = uploadID(profileID);
    const folder = await this.folderCreatingIfNeeded();
    const uploaded = await this.putio.upload(jpeg, `${id}.jpg`, folder.id);
    await this.deleteOthers(id, ".jpg", uploaded.id, folder);
  }

  /** The newest .jpg of the profile that reads, at most 2 MB. */
  async photo(id: string): Promise<Blob | undefined> {
    const folder = await this.folder();
    if (!folder) return undefined;
    const files = (await this.putio.list(folder.id)).files;
    for (const file of newestFirst(filesOf(id, ".jpg", files))) {
      const bytes = await this.putio.fileBytes(file.id, MAX_PHOTO_BYTES);
      if (bytes !== undefined) return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "image/jpeg" });
    }
    return undefined;
  }

  /** Deletes the profile's photo (every .jpg of it), so a removed photo doesn't stay in put.io. */
  async deletePhoto(id: string): Promise<void> {
    const folder = await this.folder();
    if (!folder) return;
    const ids = filesOf(id, ".jpg", (await this.putio.list(folder.id)).files).map((f) => f.id);
    if (ids.length) await this.putio.deleteFiles(ids);
  }

  /** Deletes the profile's file and photo (every .json and .jpg of it). */
  async delete(id: string): Promise<void> {
    const folder = await this.folder();
    if (!folder) return;
    const files = (await this.putio.list(folder.id)).files;
    const ids = [...filesOf(id, ".json", files), ...filesOf(id, ".jpg", files)].map((f) => f.id);
    if (ids.length) await this.putio.deleteFiles(ids);
  }

  /** Deletes copies a newer one replaced (best effort). Not left in put.io's trash, where a copy per save would pile
   * up: files/delete has no way to skip the trash, so they're removed from the trash right after (nothing is there
   * when the trash is off). */
  private async deleteSuperseded(ids: number[]): Promise<void> {
    try {
      await this.putio.deleteFiles(ids);
    } catch {
      return;
    }
    await this.putio.deleteFromTrash(ids).catch(() => undefined);
  }

  /** The profiles folder; with two (two devices made one at once), the oldest (lowest id), so every device agrees. */
  private async folder(): Promise<PutioFile | undefined> {
    const top = (await this.putio.list(0)).files;
    return top.filter((f) => isFolder(f) && isProfilesFolder(f.name)).sort((a, b) => a.id - b.id)[0];
  }

  private async folderCreatingIfNeeded(): Promise<PutioFile> {
    return (await this.folder()) ?? (await this.putio.createFolder(PROFILES_FOLDER, 0));
  }

  /** Deletes the copies of this profile older than the file just uploaded (put.io ids increase; the listing is taken
   * after the upload, so a duplicate that put.io renamed is included). A newer copy, uploaded meanwhile by another
   * device, stays. A failed delete leaves a stale copy that `listing` resolves later, so it isn't fatal. */
  private async deleteOthers(id: string, suffix: string, keptID: number, folder: PutioFile): Promise<void> {
    const files = (await this.putio.list(folder.id)).files;
    const stale = filesOf(id, suffix, files).map((f) => f.id).filter((fid) => fid < keptID);
    if (stale.length) await this.deleteSuperseded(stale);
  }
}
