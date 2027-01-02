/** Profiles in the app (port of native `AppModel+Profiles` and the PIN part of `AppModel+Kids`): which profile this
 * browser holds, the first main profile, a joining browser's history held aside until the first pick, switching,
 * the save and read triggers, and sign-out.
 *
 * Which profile the browser holds: `appliedID` / `appliedIsMain` / `appliedIsKids`, kept in `pc.profile.applied.v1`
 * (whose state, lists and settings the browser has; none yet: its own, as the main profile's). The profile picked is
 * `Profiles`' remembered one (per account). `unclaimed`: this browser's own history waits for the first pick
 * (`pc.profile.unclaimed.<account>`), nobody's meanwhile and out of put.io.
 *
 * Work that spans an `await` checks `generation` (bumped at sign-out, when let go or for another account: work for
 * before stops) and `applyGeneration` (bumped by every apply: a capture or switch that spanned one gives up). Capture
 * and apply are synchronous here, so the browser is never half one profile and half another while something reads it. */
import type { PutioAccount, PutioClient } from "../../api/putio";
import { loadAttempts, lockedFor, makePin, MAX_WRONG, pinMatches, recordAttempt, saveAttempts } from "../kids/kidsPin";
import { APPLIED_KEY, readApplied, writeApplied, type AppliedRecord } from "./appliedRecord";
import { browserKeyValue, type KeyValue } from "./keyValue";
import { clearRatings } from "../ratings";
import { mergeChanges, mergeRatings, mergeWatchLog, setOwn } from "./logs";
import { applied, capture, hasOwnHistory, personalFrom, withPersonal, type Applied, type PersonIO, type PersonState } from "./personState";
import {
  asSaved, clearedPin, defaultPersonalSettings, hasKidsPin, isKidsProfile, kidsAge, mergeHiddenCards, newProfile, sameContent, type KidsInfo, type Profile,
  type ProfileIconName, type TitleMark, type WatchProgressRecord,
} from "./profileFile";
import { SAVE_PROBLEM, type Profiles, type ProfilesSnapshot, type ProfileStoreLike } from "./profiles";
import type { PersonWatch } from "../library";

/** The save check while the app is open. */
export const SAVE_EVERY_MS = 30_000;
/** At most one save this often while a video plays. */
/** A save waits this long at most for the one before it (a put.io call that hangs mustn't stop every later save). */
export const SAVE_WAIT_MS = 15_000;
export const PLAYING_SAVE_MS = 60_000;
/** Reads when the tab comes back, at most this often (Who's watching? reads whenever it opens). */
export const REFRESH_EVERY_MS = 60_000;
/** Leaving the main profile sends its pending positions for at most this long; sign-out's save attempt too. */
export const LEAVE_SEND_MS = 5_000;
/** How long a pick waits for a start still reading put.io; then it goes ahead from the browser's copies. */
const PICK_WAITS_MS = 3_000;
/** How often a pick made while a video plays looks again. */
const PLAYING_POLL_MS = 1_000;

export { APPLIED_KEY, type AppliedRecord } from "./appliedRecord";

export const HISTORY_PROBLEM = "Couldn't move this browser's history. Try again.";

/** `pick` refused: a Kids profile is in use and the PIN wasn't entered (ask for it, then pick again). */
export const PIN_NEEDED: unique symbol = Symbol("PIN needed");

/** "1" while this browser's history waits for the first pick. */
export const unclaimedKey = (account: string) => `pc.profile.unclaimed.${keySafe(account)}`;
/** The main profile's positions put.io wasn't sent yet while another profile is the browser's (`{fileID: position}`). */
export const mainUnsentKey = (account: string) => `pc.profile.mainUnsent.${keySafe(account)}`;

/** user_id as text, else the lower-cased user name. */
export function profilesAccount(info: Pick<PutioAccount, "user_id" | "username">): string {
  return info.user_id !== undefined && info.user_id !== null ? String(info.user_id) : (info.username ?? "").toLowerCase();
}

/** Who's watching? shows: there are profiles, and none was picked in this browser for this account, or the active one
 * is gone. (Also with one profile.) */
export function needsPicker(input: { profiles: readonly Profile[]; rememberedID?: string; activeID?: string }): boolean {
  const { profiles, rememberedID, activeID } = input;
  if (profiles.length === 0) return false;
  if (rememberedID === undefined || !profiles.some((p) => p.id === rememberedID)) return true;
  return activeID === undefined || !profiles.some((p) => p.id === activeID);
}

/** Where the parent PIN stands (native `KidsPinState`). `notRead`: the main profile isn't here yet (nothing can be
 * checked or set); `notSet`: main has no PIN (no digits pass; one is made in an ordinary profile or another device);
 * `set`: a PIN exists, readable or not. */
export type KidsPinState = "notRead" | "notSet" | "set";

/** A PIN typed on the pad. `noPin`: nothing to check it against (`kidsPinState` isn't `set`), never a way through. */
export type PinCheck = { kind: "correct" } | { kind: "wrong"; triesLeft: number } | { kind: "locked"; seconds: number } | { kind: "noPin" };

export interface ControllerDeps {
  profiles: Profiles;
  /** put.io's profiles folder, for `profiles.configure` once the account is known. */
  store: ProfileStoreLike;
  person: PersonIO;
  putio: Pick<PutioClient, "account">;
  /** Sends main's pending positions to put.io (positionSync.sendPending). */
  sendPending(): Promise<void>;
  isPlaying(): boolean;
  kv?: KeyValue;
  now?: () => number;
}

/** What the screens show, one object per change. */
export interface ProfilesView {
  profiles: ProfilesSnapshot;
  active?: Profile;
  needsPicker: boolean;
  unclaimed: boolean;
  kidsAge?: number;
  /** The first start is over (put.io read, or it couldn't be): whether Who's watching? asks is known. */
  ready: boolean;
}

export class ProfileController {
  private readonly profiles: Profiles;
  private readonly kv: KeyValue;
  private readonly clock: () => number;
  private acct?: string;
  private generation = 0;
  private applyGeneration = 0;
  /** Applies under way: nothing is captured meanwhile. */
  private applying = 0;
  private started = false;
  private starting?: Promise<void>;
  /** The first start is over, whatever it found (`ProfilesView.ready`). */
  private settled = false;
  private disposed = false;
  /** Signing out (`leave`): nothing starts, reads or saves again here. */
  private left = false;
  /** Someone picked in this browser (a start under way then doesn't apply another profile). */
  private picked = false;
  private unclaimed = false;
  /** Given this session, so a start still running doesn't hold it again. */
  private historyClaimed = false;
  private appliedID?: string;
  private appliedIsMain = true;
  private appliedIsKids = false;
  /** The applied record was written as this tab holds it (false: the browser's storage refused it, so it can't tell
   * whether another tab changed it). */
  private recordStored = true;
  /** The copy last saved (or applied): a capture equal to it isn't uploaded. */
  private lastSaved?: Profile;
  private lastSaveAt?: number;
  private lastRefreshAt?: number;
  /** The parent PIN was entered (or a new one set) in this Kids profile: leaving it, managing profiles, Settings and
   * sign-out are open until `relockKids` or another Kids profile is applied. */
  private kidsPass = false;
  /** Profiles gone for good (`Profiles.onForget`): never captured into or saved again, so none comes back. */
  private forgotten = new Set<string>();
  private listeners = new Set<() => void>();
  private stopListening: () => void;
  private current: ProfilesView;

  constructor(private readonly deps: ControllerDeps) {
    this.profiles = deps.profiles;
    this.kv = deps.kv ?? browserKeyValue;
    this.clock = deps.now ?? Date.now;
    this.profiles.onForget = this.onForget;
    this.profiles.onMerged = this.onMerged;
    this.stopListening = this.profiles.subscribe(() => this.changed());
    // Before the account is known: a Kids profile applied last fails closed (`activeKidsAge`).
    const record = readApplied(this.kv);
    if (record) {
      this.appliedID = record.id;
      this.appliedIsMain = record.isMain;
      this.appliedIsKids = record.isKids;
    }
    this.current = this.makeView();
  }

  private readonly onForget = (id: string) => {
    this.forgotten.add(id);
  };

  /** put.io's profiles are merged while the first start still sends and fetches photos: whether this browser joins
   * (its history held) is known now, before Who's watching? can be used. */
  private readonly onMerged = () => {
    if (this.starting && !this.started && !this.stopped()) this.holdIfJoining();
    this.followUnwatched();
  };

  /** What another device marked unwatched in the profile the browser holds is cleared here before anything is captured:
   * put.io confirming a watched video's 0 makes its position here the newer one, and a save would mark it watched again. */
  private followUnwatched(): void {
    if (this.appliedID === undefined || this.unclaimed || this.applying > 0 || this.stopped() || this.heldElsewhere()) return;
    const profile = this.find(this.appliedID);
    if (profile) this.deps.person.followUnwatched(profile);
  }

  get account(): string | undefined {
    return this.acct;
  }

  /** Bound, for `useSyncExternalStore`. */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  /** What the screens show (the same object until something changes). */
  readonly view = (): ProfilesView => this.current;

  /** Who's watching? is needed. Never while a video plays: the player stays until playback stops, then it asks. */
  needsPicker(): boolean {
    if (this.deps.isPlaying()) return false;
    const snapshot = this.profiles.snapshot();
    // Until the start applies the profile picked here, the one this browser holds stands for it: a reload doesn't
    // show Who's watching? while put.io is read again.
    const activeID = snapshot.activeID ?? (this.started ? undefined : this.appliedID);
    return needsPicker({ profiles: snapshot.all, rememberedID: this.profiles.rememberedID(), activeID });
  }

  /** "Give the profile a name.", "Names can be up to 20 characters.", "There's already a profile called X." or
   * undefined. */
  nameProblem(name: string, excludingID?: string): string | undefined {
    return this.profiles.nameProblem(name, excludingID);
  }

  hasUnclaimedHistory(): boolean {
    return this.unclaimed;
  }

  activeProfile(): Profile | undefined {
    const id = this.profiles.snapshot().activeID ?? this.appliedID;
    return id === undefined ? undefined : this.find(id);
  }

  /** The Kids profile in use (fails closed: the applied record says Kids but its copy is missing → age 0). */
  activeKidsAge(now: number = this.clock()): number | undefined {
    const id = this.profiles.snapshot().activeID ?? this.appliedID;
    if (id === undefined) return undefined;
    const profile = this.find(id);
    if (profile) return kidsAge(profile, now);
    return id === this.appliedID && this.appliedIsKids ? 0 : undefined;
  }

  /** This controller's put.io is gone (signed out, another token): nothing more is done for it. */
  dispose(): void {
    this.disposed = true;
    this.generation += 1;
    this.stopListening();
    if (this.profiles.onForget === this.onForget) this.profiles.onForget = undefined;
    if (this.profiles.onMerged === this.onMerged) this.profiles.onMerged = undefined;
    this.listeners.clear();
  }

  // MARK: - Start

  /** Learns the account, reads put.io (or uses the local copies), makes the first main profile, holds a joining
   * browser's history, applies the remembered profile. Safe to call again: a start under way is joined, and one that
   * finished isn't repeated (one that couldn't read put.io is). */
  start(): Promise<void> {
    if (this.starting) return this.starting;
    if (this.started || this.stopped()) return Promise.resolve();
    const entry = this.startOnce(this.clock()).catch((error: unknown) => console.warn("Profiles: couldn't start.", error));
    this.starting = entry;
    void entry.finally(() => {
      if (this.starting === entry) this.starting = undefined;
      if (!this.settled) {
        this.settled = true;
        this.changed();
      }
    });
    return entry;
  }

  private async startOnce(now: number): Promise<void> {
    let generation = this.generation;
    let info: PutioAccount;
    try {
      info = await this.deps.putio.account();
    } catch {
      // No account, no key for the copies: the app goes on as one person; the next trigger tries again.
      return;
    }
    if (generation !== this.generation) return;
    const account = profilesAccount(info);
    if (this.acct !== undefined && this.acct !== account) {
      // Another account behind the same controller (native `adopt(account:)`): work for the old one stops.
      this.resetForAccount();
      generation = this.generation;
    }
    this.acct = account;
    this.profiles.configure(account, this.deps.store);
    this.loadApplied(account);
    if (this.kv.read(unclaimedKey(account)) === "1") {
      this.unclaimed = true;
      this.deps.person.holdShared(true);
    }
    this.changed();

    const read = await this.profiles.refresh(now);
    if (generation !== this.generation) return;
    this.lastRefreshAt = now;
    this.followDemotedMain(now);

    let madeMain = false;
    if (this.all().length === 0) {
      // Unread, or put.io has a profile file this build can't read (maybe a main profile): none is made blind.
      if (!read || this.profiles.snapshot().unreadable.size > 0) return;
      const first = this.firstMain(info, now);
      this.profiles.keep(first);
      await this.profiles.save(first, now);
      if (generation !== this.generation) return;
      madeMain = true;
    } else if (this.appliedID !== undefined && this.find(this.appliedID)) {
      // What changed here since its last save (the tab may have closed first) goes into its profile.
      const local = this.find(this.appliedID)!;
      const captured = this.heldElsewhere() ? undefined : this.captureInto(local, this.deps.person.read(), now);
      if (captured && !sameContent(captured, local)) {
        this.profiles.keep(captured);
        await this.saveProfile(captured, now);
        if (generation !== this.generation) return;
      }
    } else {
      this.holdIfJoining();
    }
    if (generation !== this.generation || this.all().length === 0) return;

    // Picked on Who's watching? meanwhile: that pick stands. With the history held nothing is applied.
    if (!this.picked && !this.unclaimed) {
      const remembered = this.profiles.rememberedID();
      const main = this.mainProfile() ?? this.all()[0];
      const pick = madeMain ? main : (remembered !== undefined ? this.find(remembered) : undefined) ?? main;
      if (pick) {
        const remember = remembered !== undefined && !madeMain;
        if (remember) this.picked = true;
        const applyGeneration = this.applyGeneration;
        // Positions this browser played as the main profile that put.io wasn't sent yet: sent first.
        if (pick.isMain && this.appliedIsMain) await this.sendPendingBriefly();
        const latest = this.find(pick.id);
        if (latest && generation === this.generation && applyGeneration === this.applyGeneration) this.apply(latest, remember, now);
      }
    }
    if (generation !== this.generation) return;
    this.started = true;
    this.changed();
  }

  /** The main profile made from this browser: its lists, positions, personal settings, searches and IMDb link. */
  private firstMain(info: Pick<PutioAccount, "username">, now: number): Profile {
    const state = this.deps.person.read();
    const at = roundMs(now);
    const main = newProfile({
      name: info.username?.trim() || "Me", icon: "popcorn", isMain: true, settings: personalFrom(state.settings, defaultPersonalSettings), now: at,
    });
    if (state.settings.imdbWatchlist) main.imdbLink = state.settings.imdbWatchlist;
    main.recentSearches = [...state.recentSearches];
    return capture(state, main, at);
  }

  /** The record of another account's profile: a non-main one is never this account's (native
   * `resetStaleProfileAtLaunch`), so the browser starts clean before anything captures it. */
  private loadApplied(account: string): void {
    const record = readApplied(this.kv);
    if (record && record.account === account) {
      this.appliedID = record.id;
      this.appliedIsMain = record.isMain;
      this.appliedIsKids = record.isKids;
      return;
    }
    this.appliedID = undefined;
    this.appliedIsKids = false;
    this.appliedIsMain = true;
    if (record) {
      // Another account's profile: the defaults, nothing of its watch state (native resetStaleProfileAtLaunch).
      if (!record.isMain) this.deps.person.clear("none");
      // Ratings are an account's own: main's record from another account keeps the history but not these (native useAccountsRatings).
      else clearRatings();
      this.kv.write(APPLIED_KEY, null);
    }
  }

  private resetForAccount(): void {
    this.generation += 1;
    this.relock();
    this.started = false;
    this.picked = false;
    this.unclaimed = false;
    this.historyClaimed = false;
    this.lastSaved = undefined;
    this.lastSaveAt = undefined;
    this.lastRefreshAt = undefined;
    this.forgotten.clear();
  }

  // MARK: - Pick, switch

  /** Who's watching?: held history goes to main unless this is main; captures and saves the current profile; applies
   * and remembers this one. Waits while a video plays. Returns what to show when the pick can't be made (the held
   * history has nowhere to go: main can't be read), or `PIN_NEEDED` when leaving a Kids profile without the PIN. */
  async pick(id: string): Promise<string | typeof PIN_NEEDED | undefined> {
    if (!this.find(id) || this.stopped()) return undefined;
    // Leaving a Kids profile needs the PIN first; staying in it doesn't.
    if (this.kidsLocked() && id !== this.activeID()) return PIN_NEEDED;
    const generation = this.generation;
    // The player is another page: the switch waits until it closes (its positions would land in the next profile).
    while (this.deps.isPlaying()) {
      await sleep(PLAYING_POLL_MS);
      if (generation !== this.generation) return undefined;
    }
    const wasPicked = this.picked;
    // Before waiting: a start under way doesn't apply another profile when it finishes.
    this.picked = true;
    if (!this.started) await waitAtMost(this.start(), PICK_WAITS_MS);
    if (generation !== this.generation) return undefined;
    const problem = await this.switchTo(id, this.clock());
    if (this.profiles.snapshot().activeID !== id || this.appliedID !== id) this.picked = wasPicked;
    this.changed();
    return problem;
  }

  private async switchTo(id: string, now: number): Promise<string | undefined> {
    const generation = this.generation;
    if (!this.find(id)) return undefined;
    // A start still reading put.io may not have held a joining browser's history yet: held now, before anything is
    // applied over it.
    this.holdIfJoining();
    // This browser's history nobody took goes into the main profile, so nothing is lost; with main unreadable it
    // stays held here and the pick waits.
    let claimed: Profile | undefined;
    const main = this.mainProfile();
    if (this.unclaimed) {
      if (!main) return HISTORY_PROBLEM;
      claimed = this.claimNow(main.id, now);
      if (!claimed) return HISTORY_PROBLEM;
    }
    if (this.appliedIsMain && !this.find(id)!.isMain) {
      // Leaving main: what put.io doesn't have yet goes first (what's left waits in `mainUnsent`).
      const applyGeneration = this.applyGeneration;
      await this.sendPendingBriefly();
      if (generation !== this.generation || applyGeneration !== this.applyGeneration) return undefined;
    }
    // From here to the apply nothing waits: the capture is of the profile left, the apply of the next.
    now = Math.max(now, this.clock());
    const previous = this.keepActiveIfChanged(now);
    const target = this.find(id);
    if (!target) return undefined;
    this.apply(target, true, now);
    if (previous) await this.saveProfile(previous, now);
    if (claimed && claimed.id !== previous?.id && generation === this.generation) await this.saveProfile(claimed, now);
    return undefined;
  }

  /** Gives the held history to `id` (kept here; the caller saves): positions, plays, My List, marks, subtitle picks; a
   * profile other than main also the settings, searches and IMDb link (main keeps its own). Taken by main, its
   * positions are sent to put.io as before; taken by another, they're its own and never go there. */
  private claimNow(id: string, now: number): Profile | undefined {
    if (!this.unclaimed || this.applying > 0) return undefined;
    const target = this.find(id);
    if (!target || this.forgotten.has(id)) return undefined;
    const state = this.deps.person.read();
    // Nothing of what the browser shows counts as changed here: the profile's own settings, searches and link stay.
    let kept = capture({ ...state, changedAt: {} }, target, now);
    if (!target.isMain) {
      const at = roundMs(now);
      const mine = structuredClone(kept);
      const personal = personalFrom(state.settings, target.settings);
      if (JSON.stringify(personal) !== JSON.stringify(target.settings)) {
        mine.settings = personal;
        mine.settingsAt = Math.max(at, target.settingsAt);
      }
      mine.recentSearches = [...state.recentSearches];
      // The link the browser used was its own (a Kids profile has none).
      const link = state.settings.imdbWatchlist;
      if (!isKidsProfile(target) && mine.imdbLink === undefined && link) {
        mine.imdbLink = link;
        mine.imdbLinkAt = Math.max(at, target.imdbLinkAt);
      }
      kept = asSaved(mine);
      if (!sameContent(kept, target)) kept.updatedAt = Math.max(at, target.updatedAt);
    } else {
      // Main's IMDb link (native's is the synced token): a main that never had one takes the link this browser used,
      // as when main is applied here, so a pick of another profile doesn't drop it.
      const link = state.settings.imdbWatchlist;
      if (link && kept.imdbLink === undefined && kept.imdbLinkAt <= kept.createdAt) {
        const at = roundMs(now);
        kept = asSaved({ ...kept, imdbLink: link, imdbLinkAt: Math.max(at, kept.imdbLinkAt), updatedAt: Math.max(at, kept.updatedAt) });
      }
    }
    this.profiles.keep(kept);
    this.release();
    this.historyClaimed = true;
    if (kept.isMain) {
      this.deps.person.holdShared(false);
    } else {
      // The positions here are that profile's now: never sent to put.io, and not main's to keep if it's applied first.
      this.appliedIsMain = false;
    }
    this.changed();
    return kept;
  }

  /** A browser that never had profiles joins an account that has them: what it has waits for the first pick (which
   * gives it to a profile, main when nobody takes it). Asked by the start once put.io's profiles are merged, and again
   * by a pick or an add that came first, so nothing applied over the browser's own history before it's held. */
  private holdIfJoining(): void {
    if (this.acct === undefined || this.all().length === 0 || this.appliedID !== undefined) return;
    if (this.profiles.rememberedID() !== undefined || this.unclaimed || this.historyClaimed || this.applying > 0) return;
    if (hasOwnHistory(this.deps.person.read())) this.hold();
  }

  private hold(): void {
    this.unclaimed = true;
    if (this.acct !== undefined) this.kv.write(unclaimedKey(this.acct), "1");
    this.deps.person.holdShared(true);
    this.changed();
  }

  private release(): void {
    this.unclaimed = false;
    if (this.acct !== undefined) this.kv.write(unclaimedKey(this.acct), null);
  }

  // MARK: - Apply

  /** Makes `profile` the browser's: its watch state, personal settings, lists, IMDb link. `remember: false`: in use,
   * but not picked (Who's watching? asks again). */
  private apply(profile: Profile, remember: boolean, now: number): void {
    this.applyGeneration += 1;
    this.applying += 1;
    try {
      // Leaving the main profile: its positions put.io wasn't sent yet are kept until it has them.
      if (this.appliedIsMain && !profile.isMain) this.keepMainUnsent();
      const current = this.deps.person.read();
      let target = profile;
      // Main's IMDb link: native's is the synced token, so a main made elsewhere may have none. The link this browser
      // has as main stays, and goes into main's file.
      const link = current.settings.imdbWatchlist;
      if (profile.isMain && this.holds(profile) && profile.imdbLink === undefined && profile.imdbLinkAt <= profile.createdAt && link) {
        const at = roundMs(now);
        target = asSaved({ ...profile, imdbLink: link, imdbLinkAt: Math.max(at, profile.imdbLinkAt), updatedAt: Math.max(at, profile.updatedAt) });
        this.profiles.keep(target);
      }
      const restored = profile.isMain && Object.keys(this.mainUnsent()).length > 0;
      const watch = this.watchState(target, current);
      const result = applied({ ...target, watch: { positions: watch.positions, hiddenCards: watch.hiddenCards, log: watch.log }, seen: watch.seen }, current.settings);
      // The profile the browser holds already keeps the ratings made here that are newer.
      if (this.holds(target)) result.ratings = mergeRatings(target.ratings, current.ratings);
      this.deps.person.write(result, target);
      // Picked again after it was gone (put.io listed it again): it's in use, so it's saved again.
      this.forgotten.delete(target.id);
      const previousID = this.appliedID;
      this.appliedID = target.id;
      this.appliedIsMain = target.isMain;
      this.appliedIsKids = isKidsProfile(target);
      // Another Kids profile starts locked: what the PIN opened was for the one before. The same one applied again (a
      // page load's start finishing after the PIN was typed) keeps what was opened.
      if (this.appliedIsKids && previousID !== target.id) this.relock();
      this.recordApplied();
      if (target.isMain && this.acct !== undefined) this.kv.write(mainUnsentKey(this.acct), null);
      this.profiles.setActive(target.id, remember);
      // The copy as it was before anything here was added (a link moved in above is saved by the next check).
      this.lastSaved = profile;
      // Main's kept positions are pending again: sent now (best effort; the position checks retry).
      if (restored) void this.deps.sendPending().catch(() => undefined);
    } finally {
      this.applying -= 1;
    }
    this.changed();
  }

  /** The profile's watch state; main's positions put.io wasn't sent yet wait to be sent again; for the profile the
   * browser holds already, what's here and newer stays (native `watchState(for:)`). */
  private watchState(profile: Profile, current: PersonState): PersonWatch {
    const positions: Record<string, WatchProgressRecord> = structuredClone(profile.watch.positions);
    let hiddenCards = { ...profile.watch.hiddenCards };
    let log = profile.watch.log.map((e) => ({ ...e }));
    const seen: Record<string, TitleMark> = { ...profile.seen };
    const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
    if (profile.isMain) {
      for (const [id, unsent] of Object.entries(this.mainUnsent())) {
        const theirs = own(positions, id) ? positions[id] : undefined;
        if ((theirs?.at ?? -Infinity) > unsent.at + 1) continue;
        const position: WatchProgressRecord = { ...unsent, pending: true, source: "device" };
        const watchedAt = latest(unsent.watchedAt, theirs?.watchedAt);
        if (watchedAt === undefined) delete position.watchedAt;
        else position.watchedAt = watchedAt;
        setOwn(positions, id, position);
      }
    }
    if (this.holds(profile)) {
      const here = current.watch;
      // The profile's dates are to the millisecond; a position from here rounds to within half of one.
      for (const [id, mine] of Object.entries(here.positions)) {
        const theirs = own(positions, id) ? positions[id] : undefined;
        if ((theirs?.at ?? -Infinity) <= mine.at + 1) setOwn(positions, id, { ...mine });
      }
      hiddenCards = mergeHiddenCards(here.hiddenCards, hiddenCards, positions);
      for (const [key, mine] of Object.entries(here.seen)) {
        const theirs = own(seen, key) ? seen[key] : undefined;
        if (!theirs || mine.at >= theirs.at) setOwn(seen, key, { ...mine });
      }
      log = mergeWatchLog(log, here.log);
    }
    return { positions, hiddenCards, log, seen };
  }

  /** The browser holds `profile` already (its state here is that profile's). Main is what it held before any profile. */
  private holds(profile: Profile): boolean {
    return this.appliedID === profile.id || (this.appliedID === undefined && this.appliedIsMain && profile.isMain);
  }

  private recordApplied(): void {
    const record: AppliedRecord | undefined = this.acct === undefined || this.appliedID === undefined ? undefined
      : { account: this.acct, id: this.appliedID, isMain: this.appliedIsMain, isKids: this.appliedIsKids };
    this.recordStored = writeApplied(record, this.kv);
  }

  /** Another tab of this browser applied another profile, or signed out (the record shared through localStorage
   * isn't this tab's any more): the person this tab reads is someone else's, so nothing is captured from it or
   * written over it. That tab reloads this one (lib/otherTabs.ts); this is the backstop meanwhile. */
  private heldElsewhere(): boolean {
    if (!this.recordStored) return false;
    const stored = readApplied(this.kv);
    if (this.appliedID === undefined) return stored !== undefined;
    return stored === undefined || stored.id !== this.appliedID || stored.account !== this.acct;
  }

  // MARK: - Main's unsent positions

  private mainUnsent(): Record<string, WatchProgressRecord> {
    if (this.acct === undefined) return {};
    try {
      const parsed: unknown = JSON.parse(this.kv.read(mainUnsentKey(this.acct)) ?? "{}");
      if (!isObject(parsed)) return {};
      const out: Record<string, WatchProgressRecord> = {};
      for (const [id, p] of Object.entries(parsed)) if (isPosition(p)) setOwn(out, id, p);
      return out;
    } catch {
      return {};
    }
  }

  /** The main profile is leaving the browser: what put.io wasn't sent yet is kept (per account). */
  private keepMainUnsent(): void {
    if (this.acct === undefined) return;
    const pending = Object.entries(this.deps.person.read().watch.positions).filter(([, p]) => p.pending);
    if (pending.length === 0) return;
    const kept = this.mainUnsent();
    for (const [id, position] of pending) {
      const known = Object.prototype.hasOwnProperty.call(kept, id) ? kept[id] : undefined;
      if (position.at >= (known?.at ?? -Infinity)) setOwn(kept, id, { ...position });
    }
    this.kv.write(mainUnsentKey(this.acct), JSON.stringify(kept));
  }

  private async sendPendingBriefly(): Promise<void> {
    await waitAtMost(this.deps.sendPending().catch(() => undefined), LEAVE_SEND_MS);
  }

  // MARK: - Capture, save

  /** The person's state merged into `profile`; undefined while an apply is under way, or the profile is gone. */
  private captureInto(profile: Profile, state: PersonState, now: number): Profile | undefined {
    if (this.applying > 0 || this.forgotten.has(profile.id)) return undefined;
    try {
      return capture(state, profile, now);
    } catch (error) {
      console.warn("Profiles: couldn't capture the profile.", error);
      return undefined;
    }
  }

  /** Captures the applied profile into its local copy when it changed since its last save; returns that copy to
   * upload (undefined: nothing new). */
  private keepActiveIfChanged(now: number): Profile | undefined {
    const id = this.appliedID;
    if (id === undefined || this.unclaimed || this.disposed || this.heldElsewhere()) return undefined;
    const local = this.find(id);
    if (!local) return undefined;
    const captured = this.captureInto(local, this.deps.person.read(), now);
    if (!captured) return undefined;
    const base = this.lastSaved?.id === id ? this.lastSaved : local;
    if (sameContent(captured, base)) return undefined;
    this.profiles.keep(captured);
    return captured;
  }

  /** Saves a copy unless the profile went away meanwhile (a save never brings back one deleted elsewhere). */
  private async saveProfile(profile: Profile, now: number): Promise<boolean> {
    if (this.forgotten.has(profile.id) || !this.find(profile.id)) return false;
    return this.profiles.save(profile, now);
  }

  /** Captures; saves when it changed; `throttled` (the 30 s check): at most once a minute while playing. */
  saveIfChanged(options: { throttled?: boolean } = {}): Promise<void> {
    if (!this.saveRun) {
      const run = this.persistIfChanged(options);
      this.saveRun = run;
      const done = () => { if (this.saveRun === run) this.saveRun = undefined; };
      run.then(done, done);
      return run;
    }
    // One save at a time, in order: asked for while one runs, it runs once afterwards with the newest state (not
    // throttled when any of the asks wasn't).
    this.saveNextThrottled = (this.saveNext === undefined || this.saveNextThrottled) && options.throttled === true;
    this.saveNext ??= waitAtMost(this.saveRun, SAVE_WAIT_MS).then(() => {
      this.saveNext = undefined;
      // Gave up on a run still going: it no longer holds the queue.
      this.saveRun = undefined;
      return this.saveIfChanged({ throttled: this.saveNextThrottled });
    });
    return this.saveNext;
  }

  private saveRun?: Promise<void>;
  private saveNext?: Promise<void>;
  private saveNextThrottled = false;

  private async persistIfChanged(options: { throttled?: boolean }): Promise<void> {
    const now = this.clock();
    const id = this.appliedID;
    if (this.stopped()) return;
    // Playback stopped: Who's watching?, held back while it played, shows now.
    if (this.current.needsPicker !== this.needsPicker()) this.changed();
    if (this.acct === undefined || id === undefined || this.unclaimed) return;
    // Deleted on another device (and not left yet: a video was playing): left now if nothing plays.
    if (this.isGone(id)) {
      this.fallBackFromDeleted(now);
      return;
    }
    if (options.throttled && this.deps.isPlaying() && this.lastSaveAt !== undefined && now - this.lastSaveAt < PLAYING_SAVE_MS) return;
    const generation = this.generation;
    const kept = this.keepActiveIfChanged(now);
    if (!kept) return;
    this.lastSaveAt = now;
    const sent = await this.saveProfile(kept, now);
    if (generation !== this.generation) return;
    // Not sent (put.io unreachable): the next check tries again.
    if (sent && this.appliedID === kept.id) this.lastSaved = this.find(kept.id);
    this.fallBackFromDeleted(now);
  }

  // MARK: - Read

  /** Reads put.io (at most once a minute unless force) and puts in place what changed elsewhere in the active profile. */
  async refresh(options: { force?: boolean } = {}): Promise<void> {
    if (this.stopped()) return;
    if (!this.started) {
      await this.start();
      return;
    }
    const now = this.clock();
    if (!options.force && this.lastRefreshAt !== undefined && now - this.lastRefreshAt < REFRESH_EVERY_MS) return;
    this.lastRefreshAt = now;
    const generation = this.generation;
    // This browser's changes go into its copy first: what the read brings on top changed elsewhere.
    this.keepActiveIfChanged(now);
    const id = this.appliedID;
    const before = id === undefined ? undefined : this.find(id);
    const applyGeneration = this.applyGeneration;
    if (!(await this.profiles.refresh(now)) || generation !== this.generation || this.heldElsewhere()) return;
    this.followDemotedMain(now);
    this.fallBackFromDeleted(now);
    if (applyGeneration !== this.applyGeneration || id === undefined || this.appliedID !== id || !before) return;
    const read = this.find(id);
    if (!read) return;
    // The read sent what put.io didn't have of it (or tries again next time): no need to upload it once more.
    this.lastSaved = read;
    // Changes made here while put.io was read go into the copy too (they're newer than the capture above), so
    // putting the read's changes in place keeps them; the next save sends them.
    this.keepActiveIfChanged(Math.max(now, this.clock()));
    const after = this.find(id) ?? read;
    // Made a Kids profile (or no longer one) elsewhere: the next page load fails closed on the right age.
    if (isKidsProfile(after) !== this.appliedIsKids) {
      this.appliedIsKids = isKidsProfile(after);
      this.recordApplied();
      this.changed();
    }
    if (after === before || sameEncoded(after, before)) return;
    this.adoptChangesFromElsewhere(before, after);
  }

  /** The browser's profile changed elsewhere (`before` → `after`): settings and the IMDb link are the copy's now; lists
   * merge (My List per title; searches unless changed here); positions, cards and marks merge, newest wins. */
  private adoptChangesFromElsewhere(before: Profile, after: Profile): void {
    const current = this.deps.person.read();
    const watch = this.watchState(after, current);
    let settings = current.settings;
    if (JSON.stringify(after.settings) !== JSON.stringify(before.settings)) settings = withPersonal(settings, after.settings, settings.imdbWatchlist);
    if (after.imdbLink !== before.imdbLink) settings = { ...settings, imdbWatchlist: isKidsProfile(after) ? null : after.imdbLink ?? null };
    const choices = { ...current.subtitleChoices };
    for (const [id, choice] of Object.entries(after.subtitleChoices)) {
      const old = Object.prototype.hasOwnProperty.call(before.subtitleChoices, id) ? before.subtitleChoices[id] : undefined;
      if (JSON.stringify(old) !== JSON.stringify(choice)) setOwn(choices, id, { ...choice });
    }
    const unchangedHere = JSON.stringify(current.recentSearches) === JSON.stringify(before.recentSearches);
    const result: Applied = {
      watch, settings, myList: mergeChanges(after.myList, current.myList, this.clock()),
      recentSearches: unchangedHere ? [...after.recentSearches] : current.recentSearches, subtitleChoices: choices,
      ratings: mergeRatings(after.ratings, current.ratings), followsShared: after.isMain,
    };
    this.applying += 1;
    try {
      this.deps.person.write(result, after);
    } finally {
      this.applying -= 1;
    }
    this.changed();
  }

  /** The profile the browser holds was deleted on another device: main takes over, applied without remembering, so
   * Who's watching? asks. Never while a video plays (its plays would become main's): a later check does it. */
  private fallBackFromDeleted(now: number): void {
    if (!this.started || this.applying > 0 || this.deps.isPlaying() || this.heldElsewhere()) return;
    const id = this.appliedID;
    if (id === undefined || !this.isGone(id)) return;
    const main = this.mainProfile();
    if (main) this.apply(main, false, now);
  }

  /** The main profile the browser holds lost to another device's made at the same time: it's an ordinary profile now
   * (put.io's watch state is main's), and Who's watching? decides again. */
  private followDemotedMain(now: number): void {
    if (!this.appliedIsMain || this.applying > 0 || this.deps.isPlaying() || this.appliedID === undefined || this.heldElsewhere()) return;
    const profile = this.find(this.appliedID);
    if (!profile || profile.isMain) return;
    this.picked = false;
    this.profiles.setActive(undefined);
    this.apply(profile, false, now);
  }

  // MARK: - Editing

  /** Gives the held history to `id` and saves it: a profile added without it (the editor's Save again after
   * `HISTORY_PROBLEM`). False when nothing is held or it can't be given now. */
  async claimHistory(id: string): Promise<boolean> {
    if (this.stopped() || this.kidsLocked()) return false;
    const now = this.clock();
    const claimed = this.claimNow(id, now);
    if (!claimed) return false;
    await this.saveProfile(claimed, now);
    this.changed();
    return true;
  }

  /** A new profile (settings copied from the current ones); takeHistory gives it the held history. `id`: added (kept
   * here, sent now or with the next read); `problem`: what to show. */
  async add(input: { name: string; icon: ProfileIconName; kids?: KidsInfo; takeHistory: boolean; photo?: Blob }): Promise<{ id?: string; problem?: string }> {
    // Inside a Kids profile Add Profile is behind the PIN.
    if (this.kidsLocked()) return {};
    const nameProblem = this.profiles.nameProblem(input.name);
    if (nameProblem) return { problem: nameProblem };
    if (this.acct === undefined || this.stopped()) return { problem: SAVE_PROBLEM };
    this.holdIfJoining();
    const now = this.clock();
    const at = roundMs(now);
    const base = this.activeProfile() ?? this.mainProfile();
    const profile = newProfile({
      name: input.name.trim(), icon: input.icon, isMain: false,
      settings: personalFrom(this.deps.person.read().settings, base?.settings ?? defaultPersonalSettings), now: at,
    });
    if (input.kids) profile.kids = { ...input.kids };
    this.profiles.keep(profile);
    let saving = profile;
    let problem: string | undefined;
    if (input.takeHistory && this.unclaimed) {
      const claimed = this.claimNow(profile.id, now);
      if (claimed) saving = claimed;
      else problem = HISTORY_PROBLEM;
    }
    const sent = await this.saveProfile(saving, now);
    if (input.photo) await this.profiles.setPhoto(profile.id, input.photo, now);
    if (!sent && problem === undefined) problem = this.profiles.snapshot().problem;
    this.changed();
    return problem === undefined ? { id: profile.id } : { id: profile.id, problem };
  }

  /** Name, icon, Kids (null: no longer one; never on main) and photo (null: removed). False for a name the rules
   * refuse, a profile that isn't here, or inside a Kids profile without the PIN. */
  async update(id: string, change: { name?: string; icon?: ProfileIconName; kids?: KidsInfo | null; photo?: Blob | null }): Promise<boolean> {
    const profile = this.find(id);
    if (!profile || this.stopped() || this.kidsLocked()) return false;
    if (change.name !== undefined && this.profiles.nameProblem(change.name, id)) return false;
    const now = this.clock();
    const at = roundMs(now);
    const next = structuredClone(profile);
    let identity = false;
    if (change.name !== undefined && change.name.trim() !== profile.name) { next.name = change.name.trim(); identity = true; }
    if (change.icon !== undefined && change.icon !== profile.picture.icon) { next.picture.icon = change.icon; identity = true; }
    if (change.kids !== undefined && !profile.isMain) {
      if (change.kids === null) {
        if (profile.kids !== undefined || profile.unreadKids !== undefined) {
          delete next.kids;
          delete next.unreadKids;
          identity = true;
        }
      } else if (JSON.stringify(change.kids) !== JSON.stringify(profile.kids)) {
        next.kids = { ...change.kids };
        delete next.unreadKids;
        identity = true;
      }
    }
    if (identity) {
      next.identityAt = Math.max(at, profile.identityAt);
      next.updatedAt = Math.max(at, profile.updatedAt);
      this.profiles.keep(next);
      await this.saveProfile(next, now);
    }
    if (change.photo !== undefined) await this.profiles.setPhoto(id, change.photo ?? undefined, now);
    if (id === this.appliedID && this.find(id)) {
      this.appliedIsKids = isKidsProfile(this.find(id)!);
      this.recordApplied();
    }
    this.changed();
    return true;
  }

  /** Not main. The active one → main applied without remembering. resetsKidsPin (default true) and the profile was
   * Kids → main's kidsPin = clearedPin(now), tries reset. False inside a Kids profile without the PIN. */
  async deleteProfile(id: string, options: { resetsKidsPin?: boolean } = {}): Promise<boolean> {
    const profile = this.find(id);
    if (!profile || profile.isMain || this.stopped() || this.kidsLocked()) return false;
    const held = this.appliedID === id || this.profiles.snapshot().activeID === id;
    const wasKids = isKidsProfile(profile);
    const generation = this.generation;
    const now = this.clock();
    if (!(await this.profiles.delete(id, now)) || generation !== this.generation) return false;
    if (wasKids && (options.resetsKidsPin ?? true)) await this.clearKidsPin(now);
    if (generation !== this.generation) return true;
    const main = this.mainProfile();
    if (held && main && !this.deps.isPlaying()) this.apply(main, false, now);
    return true;
  }

  /** Sets (or replaces) the parent PIN in the main profile and saves it; wrong tries start over, and a Kids profile in
   * use is open (the parent just proved who they are). False: not 4 digits, no main profile yet, or inside a Kids
   * profile without the PIN. On the web a forgotten PIN is reset in the iPhone, iPad or Mac app (its Forgot PIN? asks
   * for the put.io password); the new one arrives with the next read of put.io. */
  async setKidsPin(pin: string): Promise<boolean> {
    const now = this.clock();
    if (!this.mainProfile() || this.kidsLocked()) return false;
    const record = await makePin(pin, roundMs(now));
    // Read again after the hashing: a read meanwhile may have changed main's copy.
    const main = this.mainProfile();
    if (!record || !main || this.stopped() || this.kidsLocked()) return false;
    this.kidsPass = true;
    const next = structuredClone(main);
    next.kidsPin = record;
    delete next.unreadKidsPin;
    next.updatedAt = Math.max(roundMs(now), main.updatedAt);
    this.profiles.keep(next);
    saveAttempts({ wrongInARow: 0 });
    await this.profiles.save(next, now);
    return true;
  }

  /** The PIN and its wrong tries are gone, on every device: a dated clear, which wins over any older PIN. */
  private async clearKidsPin(now: number): Promise<void> {
    saveAttempts({ wrongInARow: 0 });
    const main = this.mainProfile();
    if (!main || (main.kidsPin === undefined && main.unreadKidsPin === undefined)) return;
    const next = structuredClone(main);
    next.kidsPin = clearedPin(roundMs(now));
    delete next.unreadKidsPin;
    next.updatedAt = Math.max(roundMs(now), main.updatedAt);
    this.profiles.keep(next);
    await this.profiles.save(next, now);
  }

  // MARK: - The PIN

  kidsPinState(): KidsPinState {
    const main = this.mainProfile();
    if (!main) return "notRead";
    return hasKidsPin(main) ? "set" : "notSet";
  }

  /** Checks a PIN typed on the pad. Five wrong in a row lock it for 60 s (per browser, even for the right one).
   * `noPin` (nothing to check against) never counts as a try and never opens anything. The right PIN opens a Kids
   * profile in use (`kidsLocked`). */
  async checkKidsPin(pin: string, now: number = this.clock()): Promise<PinCheck> {
    const main = this.mainProfile();
    if (!main || this.kidsPinState() !== "set") return { kind: "noPin" };
    const locked = lockedFor(loadAttempts(), now);
    if (locked !== undefined) return { kind: "locked", seconds: Math.ceil(locked / 1000) };
    const correct = await pinMatches(main.kidsPin, pin);
    // Read again after the hashing: another check may have counted meanwhile.
    const attempts = recordAttempt(loadAttempts(), correct, now);
    saveAttempts(attempts);
    if (correct) {
      this.kidsPass = true;
      return { kind: "correct" };
    }
    const wait = lockedFor(attempts, now);
    if (wait !== undefined) return { kind: "locked", seconds: Math.ceil(wait / 1000) };
    return { kind: "wrong", triesLeft: MAX_WRONG - attempts.wrongInARow };
  }

  /** Seconds left of the lock after five wrong tries; undefined: none. */
  kidsPinLockedSeconds(now: number = this.clock()): number | undefined {
    const left = lockedFor(loadAttempts(), now);
    return left === undefined ? undefined : Math.ceil(left / 1000);
  }

  /** Deleting this Kids profile leaves another Kids profile. */
  deletingNeedsNewKidsPin(id: string): boolean {
    const profile = this.find(id);
    if (!profile || !isKidsProfile(profile)) return false;
    return this.all().some((p) => p.id !== id && isKidsProfile(p));
  }

  /** A Kids profile is in use (or was, and isn't read yet) and the PIN wasn't entered: it can't be left, profiles can't
   * be added, changed or deleted, and the account can't be signed out of. */
  kidsLocked(): boolean {
    return this.activeKidsAge() !== undefined && !this.kidsPass;
  }

  /** What the PIN opened closes again (the app left Settings and Who's watching?). */
  relockKids(): void {
    const wasOpen = this.kidsPass;
    this.relock();
    // An open PIN gate (a screen's `kidsLocked`) closes again.
    if (wasOpen) this.changed();
  }

  private relock(): void {
    this.kidsPass = false;
  }

  private activeID(): string | undefined {
    return this.profiles.snapshot().activeID ?? this.appliedID;
  }

  // MARK: - Sign-out

  /** Sign-out: capture, one save (≤ 5 s), then forget the account's copies, pick, held history, main's positions put.io
   * didn't take, and the person. Only the deleted-here memory stays (30 days). False (nothing done): a Kids profile is
   * in use and the PIN wasn't entered, unless `force` (put.io no longer accepts the sign-in). */
  async leave(options: { force?: boolean } = {}): Promise<boolean> {
    if (this.disposed) return true;
    if (!options.force && this.kidsLocked()) return false;
    const now = this.clock();
    const account = this.acct;
    // Other work for this account stops here (a start or switch still waiting gives up), and none starts again.
    this.left = true;
    this.generation += 1;
    this.started = false;
    this.starting = undefined;
    const kept = account === undefined ? undefined : this.keepActiveIfChanged(now);
    const work: Promise<unknown>[] = [];
    if (kept) work.push(this.profiles.save(kept, now));
    const asMain = account !== undefined && this.appliedIsMain && !this.unclaimed;
    if (asMain) work.push(this.deps.sendPending());
    await waitAtMost(Promise.allSettled(work), LEAVE_SEND_MS);
    // Who's left is the main profile (native leaveProfiles → resetToMainOrDefaults): what main had of the media servers'
    // watch state, never another profile's. Its copy is read before the copies are forgotten.
    const keep = this.appliedIsMain ? "current" : this.profiles.snapshot().all.find((p) => p.isMain) ?? "none";
    this.profiles.forgetAccount(now);
    if (account !== undefined) {
      this.kv.write(unclaimedKey(account), null);
      this.kv.write(mainUnsentKey(account), null);
    }
    this.kv.write(APPLIED_KEY, null);
    this.deps.person.clear(keep);
    this.acct = undefined;
    this.appliedID = undefined;
    this.appliedIsMain = true;
    this.appliedIsKids = false;
    this.picked = false;
    this.unclaimed = false;
    this.historyClaimed = false;
    this.lastSaved = undefined;
    this.lastSaveAt = undefined;
    this.lastRefreshAt = undefined;
    this.forgotten.clear();
    this.relock();
    this.changed();
    return true;
  }

  // MARK: - Helpers

  private stopped(): boolean {
    return this.disposed || this.left;
  }

  private all(): readonly Profile[] {
    return this.profiles.snapshot().all;
  }

  private find(id: string): Profile | undefined {
    return this.all().find((p) => p.id === id);
  }

  /** Gone for good here: not in the copies, or forgotten (one listed again later isn't the browser's to save). */
  private isGone(id: string): boolean {
    return this.forgotten.has(id) || !this.find(id);
  }

  private mainProfile(): Profile | undefined {
    return this.all().find((p) => p.isMain);
  }

  private makeView(): ProfilesView {
    const view: ProfilesView = { profiles: this.profiles.snapshot(), needsPicker: this.needsPicker(), unclaimed: this.unclaimed, ready: this.settled };
    const active = this.activeProfile();
    if (active) view.active = active;
    const age = this.activeKidsAge();
    if (age !== undefined) view.kidsAge = age;
    return view;
  }

  private changed(): void {
    if (this.disposed) return;
    this.current = this.makeView();
    for (const listener of [...this.listeners]) listener();
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function isPosition(v: unknown): v is WatchProgressRecord {
  return isObject(v) && typeof v.seconds === "number" && typeof v.at === "number" && typeof v.pending === "boolean"
    && (v.source === "device" || v.source === "putio" || v.source === "otherDevice");
}

const latest = (a?: number, b?: number) => (a === undefined ? b : b === undefined ? a : Math.max(a, b));

const roundMs = (ms: number) => Math.sign(ms) * Math.round(Math.abs(ms));

/** As `Profiles` keys an account (anything but letters, digits, `.`, `_` and `-` becomes `_`). */
function keySafe(account: string): string {
  const clean = account.replace(/[^A-Za-z0-9._-]/gu, "_");
  return clean === "" ? "default" : clean;
}

function sameEncoded(a: Profile, b: Profile): boolean {
  try {
    return sameContent(a, b) && a.updatedAt === b.updatedAt;
  } catch {
    return false;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Waits for `promise`, or `ms` at most (the promise goes on). */
function waitAtMost(promise: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<void>((resolve) => { timer = setTimeout(resolve, ms); });
  return Promise.race([promise.then(() => undefined, () => undefined), limit]).finally(() => clearTimeout(timer));
}
