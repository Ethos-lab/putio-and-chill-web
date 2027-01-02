/** The profiles of the signed-in put.io account (port of the native `Profiles`). put.io holds them (`ProfileStore`);
 * the browser keeps a copy per account so they work while put.io is slow or down, and merges with put.io's on
 * `refresh`. Also knows which one is active here and enforces the name rules. */
import { DELETED_FOR_MS } from "./forgetCopies";
import { browserKeyValue, type KeyValue } from "./keyValue";
import { asSaved, decodeProfile, encodeProfile, isKidsProfile, mergeProfiles, newestPin, sameContent, type KidsPinRecord, type Profile } from "./profileFile";
import { ProfileGone, type ProfileStore } from "./profileStore";

export const MAX_NAME_LENGTH = 20;
/** The native apps' built-in profile (native `Profile.guestName`). */
const GUEST_NAME = "Guest";
export const SAVE_PROBLEM = "Couldn't reach put.io to save profiles.";
export const READ_PROBLEM = "Couldn't read profiles from put.io.";
/** How long a deletion here is remembered. */
export { DELETED_FOR_MS };

/** What `Profiles` uses of the put.io folder (the real `ProfileStore`, or a fake in tests). */
export type ProfileStoreLike = Pick<ProfileStore, "listing" | "save" | "savePhoto" | "photo" | "delete" | "deletePhoto">;

export interface ProfilesSnapshot {
  /** Main first, then createdAt, then name. */
  all: readonly Profile[];
  activeID?: string;
  /** The last problem talking to put.io (shown in the editor); undefined when fine. */
  problem?: string;
  /** Profiles put.io has files of that the last read couldn't take. */
  unreadable: ReadonlySet<string>;
  /** Photos by profile id (JPEG), in memory only. */
  photos: ReadonlyMap<string, Blob>;
  /** Bumped on every change. */
  version: number;
}

/** The browser keys of one account's copies and pick. */
export const profilesKey = (account: string) => `pc.profiles.${account}.v1`;
export const activeProfileKey = (account: string) => `pc.profile.active.${account}`;

/** The local copy: `{ profiles: [file text], savedAt: {id: ms}, deleted: {id: ms}, missingOnce: [id], photoUnsent: [id] }`. */
interface LocalFile {
  profiles: string[];
  savedAt: Record<string, number>;
  deleted: Record<string, number>;
  missingOnce: string[];
  photoUnsent: string[];
}

export class Profiles {
  /** A profile gone for good (deleted here or elsewhere): what the app keeps of it elsewhere goes too. */
  onForget?: (id: string) => void;
  /** A read of put.io was merged into the copies (before its uploads and photo fetches, which may take long). */
  onMerged?: () => void;

  private readonly kv: KeyValue;
  private store?: ProfileStoreLike;
  /** The account the copies belong to (made safe for a key). */
  private account?: string;
  private all: Profile[] = [];
  private activeID?: string;
  private problem?: string;
  private unreadable: Set<string> = new Set();
  private photos = new Map<string, Blob>();
  /** The `picture.photoAt` of each photo held, so another version is fetched. */
  private photoAt = new Map<string, number>();
  /** Per profile, the `updatedAt` of the last copy known to be in put.io (uploaded from here, or read there). Only
   * these are dropped when put.io no longer has them (one made offline isn't there yet), and never when the local copy
   * changed since (an edit that didn't reach put.io isn't thrown away). */
  private savedAt = new Map<string, number>();
  /** Saved profiles one listing lacked. A second listing without them drops them: one listing can miss a file
   * (another device uploading a new copy and deleting the old one while it was read). */
  private missingOnce = new Set<string>();
  /** Profiles deleted here, and when. An upload already on its way, or a device that hadn't heard, can put one back in
   * put.io: it's deleted again rather than brought back. Kept for `DELETED_FOR_MS`. */
  private deleted = new Map<string, number>();
  /** Deletions waiting on put.io right now (not kept: one the app didn't finish is over, see `refreshOnce`). */
  private deleting = new Set<string>();
  /** Profiles whose photo change (a new photo, or a removal) hasn't reached put.io yet. */
  private photoUnsent = new Set<string>();
  /** Bumped by `configure`: work that was waiting on put.io for the previous account is dropped. */
  private generation = 0;
  /** The refresh under way: another call gets its answer instead of starting a second one. */
  private running?: { generation: number; promise: Promise<boolean> };
  private listeners = new Set<() => void>();
  private version = 0;
  private current: ProfilesSnapshot;

  constructor(options: { kv?: KeyValue } = {}) {
    this.kv = options.kv ?? browserKeyValue;
    this.current = this.makeSnapshot();
  }

  /** Another account (or none): this one's copies and pick are loaded from `pc.profiles.<account>.v1`, work for the
   * old one is dropped. No store: signed out (the browser's copies stay for the next sign-in). */
  configure(account: string | undefined, store: ProfileStoreLike | undefined): void {
    this.store = store;
    if (!store) {
      this.reset();
      return;
    }
    const safe = sanitized(account);
    if (safe === this.account) return;
    this.generation += 1;
    this.account = safe;
    this.activeID = undefined;
    this.problem = undefined;
    this.loadLocal();
    this.changed();
  }

  snapshot(): ProfilesSnapshot {
    return this.current;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  /** Reads put.io and merges every profile into the local copies. One at a time (a call during one gets its answer).
   * False when put.io couldn't be read. */
  refresh(now: number = Date.now()): Promise<boolean> {
    if (this.running && this.running.generation === this.generation) return this.running.promise;
    const entry = { generation: this.generation, promise: this.refreshOnce(now) };
    this.running = entry;
    // Bookkeeping only; the caller gets the answer (or the error) from `entry.promise`.
    entry.promise.finally(() => { if (this.running === entry) this.running = undefined; }).catch(() => undefined);
    return entry.promise;
  }

  private async refreshOnce(now: number): Promise<boolean> {
    const store = this.store;
    if (!store) return false;
    const generation = this.generation;
    for (const [id, at] of this.deleted) if (now - at >= DELETED_FOR_MS) this.deleted.delete(id);
    // What was known to be in put.io before the listing: a save that lands while it's read isn't in it.
    const savedBefore = new Map(this.savedAt);
    let remote: Profile[];
    let unreadable: Set<string>;
    try {
      ({ profiles: remote, unreadable } = await store.listing());
    } catch {
      if (generation === this.generation) {
        this.problem = READ_PROBLEM;
        this.changed();
      }
      return false;
    }
    if (generation !== this.generation) return false;
    this.problem = undefined;
    this.unreadable = new Set(unreadable);
    const remoteByID = new Map<string, Profile>();
    for (const p of remote) if (!remoteByID.has(p.id)) remoteByID.set(p.id, p);
    this.dropLostPhotos(remoteByID);

    const local = new Map<string, Profile>();
    for (const p of this.all) if (!local.has(p.id)) local.set(p.id, p);
    const remoteIDs = new Set(remote.map((p) => p.id));
    let merged: Profile[] = [];
    let unsent: Profile[] = [];
    const deleteAgain: string[] = [];
    // Profiles whose picture put.io's copy won (set later on another device): a photo change owed here is stale.
    const remotePictureWon = new Set<string>();
    for (const profile of remote) {
      // Deleted here; whatever put it back in put.io is undone.
      if (this.deleted.has(profile.id)) {
        deleteAgain.push(profile.id);
        const mine = local.get(profile.id);
        if (this.deleting.has(profile.id) && mine) merged.push(mine);
        else this.forget(profile.id);
        continue;
      }
      this.missingOnce.delete(profile.id);
      const mine = local.get(profile.id);
      if (!mine) {
        merged.push(profile);
        this.savedAt.set(profile.id, profile.updatedAt);
        continue;
      }
      if (profile.identityAt > mine.identityAt) remotePictureWon.add(profile.id);
      const both = savedForm(mergeProfiles(mine, profile, now));
      merged.push(both);
      if (sameContent(both, profile)) {
        this.savedAt.set(profile.id, Math.max(this.savedAt.get(profile.id) ?? -Infinity, both.updatedAt));
      } else {
        // Something here that put.io doesn't have (a save that never reached it, or a part that's newer here).
        unsent.push(both);
      }
    }
    for (const profile of this.all) {
      const id = profile.id;
      if (remoteIDs.has(id)) continue;
      const known = savedBefore.get(id);
      if (unreadable.has(id)) {
        // put.io has it, in a file this build can't read (a newer format, damaged): kept as it is here, not sent over it.
        this.missingOnce.delete(id);
        merged.push(profile);
      } else if (this.deleted.has(id)) {
        // Being deleted here: `delete` takes it out. One the app didn't finish (put.io no longer has it, and the user
        // meant it gone): forgotten here.
        if (this.deleting.has(id)) merged.push(profile);
        else this.forget(id);
      } else if (profile.isMain) {
        // Never dropped for being missing (a renamed folder lists nothing): sent again.
        this.missingOnce.delete(id);
        merged.push(profile);
        unsent.push(profile);
      } else if (this.savedAt.get(id) !== known) {
        // Saved while put.io was being read: the listing is older than the save.
        merged.push(profile);
      } else if (known !== undefined && profile.updatedAt <= known) {
        if (this.missingOnce.has(id)) {
          // Deleted on another device (gone from two listings in a row).
          this.forget(id);
        } else {
          this.missingOnce.add(id);
          merged.push(profile);
        }
      } else {
        // Never saved, or changed since the copy put.io had: sent (again).
        this.missingOnce.delete(id);
        merged.push(profile);
        unsent.push(profile);
      }
    }
    // Two main profiles (two devices made one at once, each finding none): the earliest stays main, the others become
    // ordinary profiles with their data, sent so every device agrees.
    const demoted = demotedMains(merged);
    if (demoted.size > 0) {
      // The PIN is the main profile's alone: the newest of the demoted ones' moves to the one that stays.
      let carried: KidsPinRecord | undefined;
      let carriedUnread: unknown;
      for (const p of merged) {
        if (!demoted.has(p.id)) continue;
        carried = newestPin(carried, p.kidsPin);
        if (carriedUnread === undefined) carriedUnread = p.unreadKidsPin;
      }
      const index = merged.findIndex((p) => p.isMain && !demoted.has(p.id));
      if (index >= 0) {
        const main = { ...merged[index] };
        let changed = false;
        if (carried && newestPin(main.kidsPin, carried) === carried && !samePin(main.kidsPin, carried)) {
          main.kidsPin = { ...carried };
          delete main.unreadKidsPin;
          changed = true;
        } else if (main.kidsPin === undefined && main.unreadKidsPin === undefined && carried === undefined && carriedUnread !== undefined) {
          main.unreadKidsPin = structuredClone(carriedUnread);
          changed = true;
        }
        if (changed) {
          main.updatedAt = Math.max(main.updatedAt, roundMs(now));
          merged[index] = main;
          unsent = unsent.filter((p) => p.id !== main.id);
          unsent.push(main);
        }
      }
      merged = merged.map((p) => {
        if (!demoted.has(p.id)) return p;
        const ordinary = { ...p, isMain: false, updatedAt: Math.max(p.updatedAt, roundMs(now)) };
        delete ordinary.kidsPin;
        delete ordinary.unreadKidsPin;
        return ordinary;
      });
      unsent = unsent.filter((p) => !demoted.has(p.id));
      for (const p of merged) {
        if (!demoted.has(p.id) || this.deleted.has(p.id)) continue;
        const theirs = remoteByID.get(p.id);
        if (!theirs || !sameContent(p, theirs)) unsent.push(p);
      }
    }
    this.all = sortProfiles(merged);
    if (this.activeID !== undefined && !this.all.some((p) => p.id === this.activeID)) this.activeID = undefined;
    // An owed photo change is sent only while this device's picture still wins the merge; a newer one set on another
    // device meanwhile wins instead, and `fetchPhotos` brings it here.
    for (const id of remotePictureWon) this.photoUnsent.delete(id);
    this.saveLocal();
    this.changed();
    this.onMerged?.();
    if (generation !== this.generation) return false;

    for (const id of deleteAgain) await store.delete(id).catch(() => undefined);
    if (generation !== this.generation) return false;
    // Photos before the profiles, so a profile isn't sent pointing to a photo put.io doesn't have.
    for (const id of [...this.photoUnsent].sort()) {
      await this.sendPhoto(id, store, generation);
      if (generation !== this.generation) return false;
    }
    for (const profile of unsent) {
      if (this.photoUnsent.has(profile.id)) continue;
      await this.upload(profile, store, generation);
      if (generation !== this.generation) return false;
    }
    this.saveLocal();
    this.changed();
    await this.fetchPhotos(store, generation);
    return true;
  }

  /** Replaces the local copy of `profile` (the app captured its current state into it), or adds it. */
  keep(profile: Profile): void {
    const index = this.all.findIndex((p) => p.id === profile.id);
    if (index >= 0) this.all = this.all.map((p, i) => (i === index ? profile : p));
    else this.all = sortProfiles([...this.all, profile]);
    this.saveLocal();
    this.changed();
  }

  /** Merged with the local copy, kept, uploaded; false when it didn't reach put.io (sent later). */
  async save(profile: Profile, now: number = Date.now()): Promise<boolean> {
    const store = this.store;
    if (!store || this.deleted.has(profile.id)) return false;
    const local = this.find(profile.id);
    const merged = local ? mergeProfiles(local, profile, now) : { ...profile };
    merged.updatedAt = Math.max(merged.updatedAt, now);
    // As put.io will have it (dates to the millisecond), so the next refresh compares like with like.
    const saving = savedForm(merged);
    // Kept before the upload, so a refresh meanwhile merges into it rather than being overwritten after.
    this.keep(saving);
    const generation = this.generation;
    // A photo change still owed: sending it blind could replace a newer photo from another device, so it waits for the
    // next refresh (which checks put.io's copy first), and so does the profile (not sent pointing to a photo put.io
    // doesn't have).
    if (this.photoUnsent.has(saving.id)) return false;
    const sent = await this.upload(saving, store, generation);
    if (generation === this.generation) {
      if (sent) this.problem = undefined;
      this.saveLocal();
      this.changed();
    }
    return sent;
  }

  /** Keeps and saves a new profile. There is no limit on how many. */
  async add(profile: Profile, now: number = Date.now()): Promise<void> {
    this.keep(profile);
    await this.save(profile, now);
  }

  /** Removes a profile from put.io, then here (its copy and photo). Not main. False when put.io couldn't be reached
   * (the profile stays). */
  async delete(id: string, now: number = Date.now()): Promise<boolean> {
    const store = this.store;
    const profile = this.find(id);
    if (!store || !profile || profile.isMain || this.deleting.has(id)) return false;
    const generation = this.generation;
    // Marked first: an upload of it that lands meanwhile is undone rather than recorded. One the app didn't finish
    // (still listed in `deleted`) can be tried again.
    if (!this.deleted.has(id)) this.deleted.set(id, now);
    this.deleting.add(id);
    this.saveLocal();
    try {
      await store.delete(id);
    } catch {
      // Left in place: put.io still has it, so it would come back on the next refresh anyway.
      if (generation === this.generation) {
        this.deleted.delete(id);
        this.saveLocal();
        this.problem = SAVE_PROBLEM;
        this.changed();
      }
      return false;
    } finally {
      this.deleting.delete(id);
    }
    if (generation !== this.generation) return false;
    this.problem = undefined;
    this.all = this.all.filter((p) => p.id !== id);
    this.forget(id);
    if (this.activeID === id) this.setActive(undefined);
    this.saveLocal();
    this.changed();
    return true;
  }

  /** Sets (or with undefined removes) the profile's photo: kept here at once, then sent to put.io (or deleted there),
   * then the profile. A change that can't be sent now is sent by the next `refresh`. */
  async setPhoto(id: string, jpeg: Blob | undefined, now: number = Date.now()): Promise<void> {
    const profile = this.find(id);
    if (!profile) return;
    // To the millisecond, as the profile file will carry it, so the held photo's date matches it.
    const at = roundMs(now);
    const updated: Profile = { ...profile, picture: { ...profile.picture }, identityAt: at };
    if (jpeg) updated.picture.photoAt = at;
    else delete updated.picture.photoAt;
    if (jpeg) this.storePhoto(id, jpeg, at);
    else this.removePhoto(id);
    this.photoUnsent.add(id);
    this.keep(updated);
    const store = this.store;
    if (!store) return;
    if (!(await this.sendPhoto(id, store, this.generation))) return;
    await this.save(updated, at);
  }

  /** Makes `id` this browser's profile; remembered per put.io account so another account doesn't inherit it.
   * `remember: false`: in use without being picked (Who's watching? still asks at the next load). */
  setActive(id: string | undefined, remember = true): void {
    if (id !== undefined && !this.find(id)) return;
    this.activeID = id;
    if (remember && this.account !== undefined) this.kv.write(activeProfileKey(this.account), id ?? null);
    this.changed();
  }

  /** The profile last picked in this browser for this account, if it still exists. */
  rememberedID(): string | undefined {
    if (this.account === undefined) return undefined;
    const id = this.kv.read(activeProfileKey(this.account));
    return id !== null && this.find(id) ? id : undefined;
  }

  /** "Give the profile a name.", "Names can be up to 20 characters.", "There's already a profile called X." or
   * undefined. "Guest" is the native apps' own: they delete any other profile with that name but the main one and a
   * Kids one (native `isOldGuest`), which keep it. */
  nameProblem(name: string, excludingID?: string): string | undefined {
    const trimmed = name.trim();
    if (trimmed === "") return "Give the profile a name.";
    if (letterCount(trimmed) > MAX_NAME_LENGTH) return `Names can be up to ${MAX_NAME_LENGTH} characters.`;
    const current = excludingID === undefined ? undefined : this.find(excludingID);
    const keepsGuest = current !== undefined && sameName(current.name.trim(), GUEST_NAME) && (current.isMain || isKidsProfile(current));
    if (sameName(trimmed, GUEST_NAME) && !keepsGuest) return "Guest is built into the Apple apps. Pick another name.";
    const other = this.all.find((p) => p.id !== excludingID && sameName(p.name.trim(), trimmed));
    return other ? `There's already a profile called ${other.name}.` : undefined;
  }

  /** Sign-out: drops this account's copies, bookkeeping and pick from the browser. The profiles deleted here (in the
   * last 30 days) stay remembered, so a device that hadn't heard can't bring one back after the next sign-in. */
  forgetAccount(now: number = Date.now()): void {
    if (this.account !== undefined) {
      const deleted = new Map([...this.deleted].filter(([, at]) => now - at < DELETED_FOR_MS));
      const key = profilesKey(this.account);
      this.kv.write(key, deleted.size > 0 ? JSON.stringify(localFile([], { deleted })) : null);
      this.kv.write(activeProfileKey(this.account), null);
    }
    this.store = undefined;
    this.reset();
  }

  // MARK: - put.io

  /** Uploads a copy and records it as being in put.io. A profile deleted here while the upload was on its way is
   * deleted from put.io again (best effort; `refresh` retries). False when it didn't stay in put.io. */
  private async upload(profile: Profile, store: ProfileStoreLike, generation: number): Promise<boolean> {
    // Once in put.io, a profile missing there was deleted on another device: not brought back. (Main can't be deleted:
    // a folder that lists nothing just gets it again.)
    const mustExist = this.savedAt.has(profile.id) && !profile.isMain;
    try {
      await store.save(profile, { mustExist });
    } catch (error) {
      if (generation === this.generation) {
        if (error instanceof ProfileGone) this.deletedElsewhere(profile.id);
        else {
          this.problem = SAVE_PROBLEM;
          this.changed();
        }
      }
      return false;
    }
    if (generation !== this.generation) return false;
    if (this.deleted.has(profile.id) || !this.find(profile.id)) {
      await store.delete(profile.id).catch(() => undefined);
      return false;
    }
    this.savedAt.set(profile.id, Math.max(this.savedAt.get(profile.id) ?? -Infinity, profile.updatedAt));
    this.missingOnce.delete(profile.id);
    return true;
  }

  /** Deleted on another device: gone here too (the app falls back from it if it held it). */
  private deletedElsewhere(id: string): void {
    this.all = this.all.filter((p) => p.id !== id);
    this.forget(id);
    if (this.activeID === id) this.setActive(undefined);
    this.saveLocal();
    this.changed();
  }

  /** Sends the photo change owed for `id`: uploads the held photo, or deletes put.io's when the profile has none. True
   * when nothing is owed any more. */
  private async sendPhoto(id: string, store: ProfileStoreLike, generation: number): Promise<boolean> {
    const profile = this.find(id);
    if (!profile || this.deleted.has(id)) {
      this.photoUnsent.delete(id);
      this.saveLocal();
      return true;
    }
    const jpeg = this.photos.get(id);
    if (!jpeg && profile.picture.photoAt !== undefined) {
      // The held photo is gone (a reload: nothing to send); the next refresh fetches put.io's.
      this.photoUnsent.delete(id);
      this.saveLocal();
      return true;
    }
    try {
      if (jpeg) await store.savePhoto(id, jpeg);
      else await store.deletePhoto(id);
    } catch {
      if (generation === this.generation) {
        this.problem = SAVE_PROBLEM;
        this.changed();
      }
      return false;
    }
    if (generation !== this.generation) return false;
    // Another photo set meanwhile is still owed (its own send clears it).
    if (this.photos.get(id) !== jpeg) return false;
    this.photoUnsent.delete(id);
    this.saveLocal();
    return true;
  }

  /** A new photo owed to put.io whose bytes this page no longer holds (set while put.io was unreachable, then the page
   * reloaded): the profile can't point to it. put.io's picture stands, or with no copy there the icon alone; the
   * name and `identityAt` stay, so a name changed here isn't lost. */
  private dropLostPhotos(remoteByID: ReadonlyMap<string, Profile>): void {
    for (const id of [...this.photoUnsent]) {
      const mine = this.find(id);
      if (!mine || this.photos.has(id) || mine.picture.photoAt === undefined) continue;
      const theirs = remoteByID.get(id);
      const picture = theirs ? structuredClone(theirs.picture) : { icon: mine.picture.icon };
      this.all = this.all.map((p) => (p.id === id ? { ...p, picture } : p));
      this.photoUnsent.delete(id);
    }
  }

  /** Fetches the photos whose `photoAt` differs from the one held; drops the ones a profile no longer has. */
  private async fetchPhotos(store: ProfileStoreLike, generation: number): Promise<void> {
    for (const profile of this.all) {
      const id = profile.id;
      if (this.photoUnsent.has(id)) continue;
      const wanted = profile.picture.photoAt;
      if (wanted === undefined) {
        if (this.photos.has(id) || this.photoAt.has(id)) this.removePhoto(id);
        continue;
      }
      // Another version than the one held (newer, or an older one that won the merge) is fetched.
      if (this.photoAt.get(id) === wanted) continue;
      // A photo that can't be fetched now is tried again on the next refresh.
      const data = await store.photo(id).catch(() => undefined);
      if (!data || generation !== this.generation || !this.find(id) || this.photoUnsent.has(id)) continue;
      this.storePhoto(id, data, wanted);
    }
    if (generation === this.generation) this.changed();
  }

  private storePhoto(id: string, jpeg: Blob, at: number): void {
    this.photos.set(id, jpeg);
    this.photoAt.set(id, at);
  }

  private removePhoto(id: string): void {
    this.photos.delete(id);
    this.photoAt.delete(id);
  }

  // MARK: - Local copies

  private find(id: string): Profile | undefined {
    return this.all.find((p) => p.id === id);
  }

  /** A profile gone for good (deleted here or elsewhere): its photo and bookkeeping go too. */
  private forget(id: string): void {
    this.savedAt.delete(id);
    this.missingOnce.delete(id);
    this.photoUnsent.delete(id);
    this.removePhoto(id);
    this.onForget?.(id);
  }

  /** Signed out: nothing held, work under way dropped. */
  private reset(): void {
    this.generation += 1;
    this.account = undefined;
    this.all = [];
    this.activeID = undefined;
    this.problem = undefined;
    this.clearState();
    this.changed();
  }

  private clearState(): void {
    this.photos = new Map();
    this.photoAt = new Map();
    this.savedAt = new Map();
    this.missingOnce = new Set();
    this.deleted = new Map();
    this.deleting = new Set();
    this.photoUnsent = new Set();
    this.unreadable = new Set();
  }

  private loadLocal(): void {
    this.all = [];
    this.clearState();
    if (this.account === undefined) return;
    const raw = this.kv.read(profilesKey(this.account));
    if (raw === null) return;
    let object: Partial<LocalFile>;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!isObject(parsed)) return;
      object = parsed as Partial<LocalFile>;
    } catch {
      return;
    }
    const profiles: Profile[] = [];
    for (const text of Array.isArray(object.profiles) ? object.profiles : []) {
      if (typeof text !== "string") continue;
      try {
        profiles.push(decodeProfile(text));
      } catch {
        // A copy this build can't read is dropped here; put.io's is read again.
      }
    }
    this.all = sortProfiles(profiles);
    this.savedAt = times(object.savedAt);
    this.deleted = times(object.deleted);
    this.missingOnce = new Set(strings(object.missingOnce));
    this.photoUnsent = new Set(strings(object.photoUnsent));
  }

  private saveLocal(): void {
    if (this.account === undefined) return;
    const key = profilesKey(this.account);
    const book = { savedAt: this.savedAt, deleted: this.deleted, missingOnce: this.missingOnce, photoUnsent: this.photoUnsent };
    if (this.kv.write(key, JSON.stringify(localFile(this.all, book)))) return;
    // Too big for the browser's storage: the bookkeeping, and only the profiles put.io doesn't have yet (the others are
    // read from put.io again).
    const unsent = this.all.filter((p) => p.updatedAt > (this.savedAt.get(p.id) ?? -Infinity));
    if (this.kv.write(key, JSON.stringify(localFile(unsent, book)))) return;
    if (!warnedFull) {
      warnedFull = true;
      console.warn("Profiles: the browser's storage is full, so the profile copies here weren't updated.");
    }
  }

  private makeSnapshot(): ProfilesSnapshot {
    const snapshot: ProfilesSnapshot = {
      all: this.all,
      unreadable: new Set(this.unreadable),
      photos: new Map(this.photos),
      version: this.version,
    };
    if (this.activeID !== undefined) snapshot.activeID = this.activeID;
    if (this.problem !== undefined) snapshot.problem = this.problem;
    return snapshot;
  }

  private changed(): void {
    this.version += 1;
    this.current = this.makeSnapshot();
    for (const listener of [...this.listeners]) listener();
  }
}

/** The main profiles past the first (earliest made, then lowest id): the ones that stop being main. */
export function demotedMains(all: readonly Profile[]): Set<string> {
  const mains = all.filter((p) => p.isMain).sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return new Set(mains.slice(1).map((p) => p.id));
}

/** Main first, then by creation, then by name ignoring case. */
export function sortProfiles(all: readonly Profile[]): Profile[] {
  return [...all].sort((a, b) => {
    if (a.isMain !== b.isMain) return a.isMain ? -1 : 1;
    if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
    return a.name.localeCompare(b.name, undefined, { sensitivity: "accent" });
  });
}

/** Said once per page load. */
let warnedFull = false;

/** The local copy of `profiles` (file text; one this build can't encode is left out) and the bookkeeping. */
function localFile(
  profiles: readonly Profile[],
  book: { savedAt?: Map<string, number>; deleted?: Map<string, number>; missingOnce?: Set<string>; photoUnsent?: Set<string> },
): LocalFile {
  const texts: string[] = [];
  for (const p of profiles) {
    try {
      texts.push(encodeProfile(p));
    } catch {
      // Not kept (put.io's copy is read again).
    }
  }
  return {
    profiles: texts,
    savedAt: Object.fromEntries(book.savedAt ?? []),
    deleted: Object.fromEntries(book.deleted ?? []),
    missingOnce: [...(book.missingOnce ?? [])].sort(),
    photoUnsent: [...(book.photoUnsent ?? [])].sort(),
  };
}

const roundMs = (ms: number) => Math.sign(ms) * Math.round(Math.abs(ms));

/** The profile as put.io will have it after a save (dates to the millisecond). */
function savedForm(profile: Profile): Profile {
  try {
    return asSaved(profile);
  } catch {
    return profile;
  }
}

function samePin(a: KidsPinRecord | undefined, b: KidsPinRecord | undefined): boolean {
  return a === b || (a !== undefined && b !== undefined && a.salt === b.salt && a.hash === b.hash && a.at === b.at);
}

/** Ignoring case, not accents (as native's localized case-insensitive compare). */
const sameName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "accent" }) === 0;

/** Letters as people see them (an emoji made of several code points is one). */
function letterCount(text: string): number {
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) return [...new Intl.Segmenter().segment(text)].length;
  return Array.from(text).length;
}

/** Safe in a key: anything but letters, digits, `.`, `_` and `-` becomes `_`; empty is "default". */
function sanitized(text: string | undefined): string {
  const clean = (text ?? "").replace(/[^A-Za-z0-9._-]/gu, "_");
  return clean === "" ? "default" : clean;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function times(value: unknown): Map<string, number> {
  const out = new Map<string, number>();
  if (!isObject(value)) return out;
  for (const [k, v] of Object.entries(value)) if (typeof v === "number" && Number.isFinite(v)) out.set(k, v);
  return out;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}
