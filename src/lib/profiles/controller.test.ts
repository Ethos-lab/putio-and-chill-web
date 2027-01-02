import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PutioAccount, PutioClient, PutioFile } from "../../api/putio";
import { library } from "../library";
import { defaultSettings, withoutPerson } from "../settings";
import { rate, ratingFor } from "../ratings";
import { memoryLocalStorage } from "../testStorage";
import {
  APPLIED_KEY, HISTORY_PROBLEM, LEAVE_SEND_MS, mainUnsentKey, needsPicker, PIN_NEEDED, PLAYING_SAVE_MS, ProfileController, SAVE_WAIT_MS, profilesAccount, unclaimedKey,
} from "./controller";
import { memoryKeyValue } from "./keyValue";
import { savedTitles } from "./logs";
import { browserPerson, type Applied, type PersonIO, type PersonState } from "./personState";
import {
  decodeProfile, defaultPersonalSettings, encodeProfile, isClearedPin, newProfile, type MyListChange, type Profile, type ProfileIconName,
  type WatchProgressRecord,
} from "./profileFile";
import { ProfileStore, PROFILES_FOLDER, type ProfilePutio } from "./profileStore";
import { activeProfileKey, Profiles, profilesKey } from "./profiles";

const t0 = 1_800_000_000_000;
const MIN = 60_000;
const ACCOUNT = "42";
const LINK = "https://www.imdb.com/user/ur1/watchlist";

type Stored = PutioFile & { data?: Uint8Array };

/** put.io in memory: files and folders, uploads, and the account. */
class FakePutio implements ProfilePutio {
  files = new Map<number, Stored>();
  uploads: string[] = [];
  listFails = false;
  /** Listings wait for this when set (a read still on its way). */
  listGate?: Promise<void>;
  info: PutioAccount = { username: "Amir", user_id: 42 } as PutioAccount;
  /** Uploads wait for this when set. */
  uploadGate?: Promise<void>;
  private nextID = 100;
  private clock = 0;

  add(name: string, parent: number, data?: string | Uint8Array): Stored {
    const id = this.nextID++;
    const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
    const file: Stored = { id, name, parent_id: parent, file_type: data === undefined ? "FOLDER" : "FILE", updated_at: `2026-12-01T00:00:${String(this.clock++).padStart(2, "0")}`, data: bytes };
    this.files.set(id, file);
    return file;
  }
  async account() { return this.info; }
  async list(parentID: number) {
    if (this.listFails) throw new Error("put.io is unreachable");
    await this.listGate;
    return { files: [...this.files.values()].filter((f) => f.parent_id === parentID).map(({ data: _data, ...f }) => f) };
  }
  async createFolder(name: string, parentID: number) {
    const { data: _data, ...folder } = this.add(name, parentID);
    return folder;
  }
  async deleteFiles(ids: number[]) { for (const id of ids) this.files.delete(id); }
  async deleteFromTrash() {}
  async upload(body: Blob, name: string, parentID: number) {
    await this.uploadGate;
    this.uploads.push(name);
    const { data: _data, ...file } = this.add(name, parentID, new Uint8Array(await body.arrayBuffer()));
    return file;
  }
  async fileBytes(id: number) { return this.files.get(id)?.data; }

  private folder() { return [...this.files.values()].find((f) => f.parent_id === 0 && f.name === PROFILES_FOLDER); }
  /** As another device: a profile file straight into put.io. */
  put(profile: Profile) {
    const folder = this.folder() ?? this.add(PROFILES_FOLDER, 0);
    for (const f of [...this.files.values()]) if (f.parent_id === folder.id && f.name === `${profile.id}.json`) this.files.delete(f.id);
    this.add(`${profile.id}.json`, folder.id, encodeProfile(profile));
  }
  putText(id: string, text: string) {
    const folder = this.folder() ?? this.add(PROFILES_FOLDER, 0);
    this.add(`${id}.json`, folder.id, text);
  }
  remove(id: string) {
    for (const f of [...this.files.values()]) if (f.name === `${id}.json`) this.files.delete(f.id);
  }
  /** What put.io has, newest copy per profile. */
  profiles(): Profile[] {
    const folder = this.folder();
    if (!folder) return [];
    const out = new Map<string, Profile>();
    for (const f of [...this.files.values()].filter((x) => x.parent_id === folder.id && x.name.endsWith(".json")).sort((a, b) => a.id - b.id)) {
      try {
        const p = decodeProfile(new TextDecoder().decode(f.data));
        out.set(p.id, p);
      } catch { /* not a profile */ }
    }
    return [...out.values()];
  }
  named(name: string): Profile | undefined { return this.profiles().find((p) => p.name === name); }
}

function emptyState(): PersonState {
  return {
    watch: { positions: {}, hiddenCards: {}, log: [], seen: {} }, settings: { ...defaultSettings }, changedAt: {}, myList: [],
    recentSearches: [], subtitleChoices: {}, ratings: {}, longGone: new Set(),
  };
}

/** The browser's person in memory. */
class FakePerson implements PersonIO {
  state = emptyState();
  follows = true;
  held = false;
  writes: { applied: Applied; profile: Profile }[] = [];
  clears = 0;
  /** What each clear kept of the media servers' watch state. */
  clearedWith: (string | undefined)[] = [];
  read(): PersonState { return structuredClone(this.state); }
  write(a: Applied, profile: Profile) {
    this.state = {
      ...this.state, watch: structuredClone(a.watch), settings: { ...a.settings }, changedAt: {}, myList: structuredClone(a.myList),
      recentSearches: [...a.recentSearches], subtitleChoices: structuredClone(a.subtitleChoices), ratings: structuredClone(a.ratings),
    };
    this.follows = a.followsShared;
    this.held = false;
    this.writes.push({ applied: a, profile });
  }
  clear(keep?: "current" | "none" | Profile) {
    this.clears += 1;
    this.clearedWith.push(typeof keep === "object" ? `profile:${keep.name}` : keep);
    this.state = { ...emptyState(), settings: withoutPerson(this.state.settings) };
    this.follows = true;
    this.held = false;
  }
  followUnwatched() {}
  holdShared(held: boolean) { this.held = held; }
  /** A play here (pending while main, as the library saves). */
  play(fileID: number, seconds: number, at: number) {
    const p: WatchProgressRecord = { seconds, at, source: "device", watchedAt: at, pending: this.follows };
    this.state.watch.positions[String(fileID)] = p;
  }
  save(tmdbID: number, title: string, at: number) {
    const change: MyListChange = { title: { tmdbID, kind: "movie", title }, at, removed: false };
    this.state.myList = [change, ...this.state.myList];
  }
}

const profile = (name: string, options: { isMain?: boolean; icon?: ProfileIconName; now?: number } = {}) =>
  newProfile({ name, icon: options.icon ?? "film", isMain: options.isMain ?? false, settings: defaultPersonalSettings, now: options.now ?? t0 - 10 * MIN });

function setup(options: { kv?: ReturnType<typeof memoryKeyValue>; person?: PersonIO } = {}) {
  const putio = new FakePutio();
  const kv = options.kv ?? memoryKeyValue();
  const person = new FakePerson();
  const clock = { now: t0, playing: false, sendFails: false };
  const sendPending = vi.fn(async () => {
    if (clock.sendFails || !person.follows || person.held) return;
    for (const p of Object.values(person.state.watch.positions)) p.pending = false;
  });
  const profiles = new Profiles({ kv });
  const make = () => new ProfileController({
    profiles, store: new ProfileStore(putio), person: options.person ?? person, putio, sendPending, isPlaying: () => clock.playing, kv, now: () => clock.now,
  });
  const controller = make();
  return { putio, kv, person, clock, sendPending, profiles, controller, make };
}

const titlesOf = (p: Profile | undefined) => savedTitles(p?.myList ?? []).map((t) => t.title);
const appliedRecord = (kv: ReturnType<typeof memoryKeyValue>) => JSON.parse(kv.read(APPLIED_KEY) ?? "null");

beforeEach(() => { memoryLocalStorage(); });

describe("profilesAccount", () => {
  it("is put.io's user id as text, else the lower-cased user name", () => {
    expect(profilesAccount({ user_id: 42, username: "Amir" })).toBe("42");
    expect(profilesAccount({ username: "Amir" })).toBe("amir");
  });
});

describe("needsPicker", () => {
  const two = [profile("Main", { isMain: true }), profile("Sara")];
  it("asks until a profile was picked here, and when the active one is gone", () => {
    expect(needsPicker({ profiles: [] })).toBe(false);
    expect(needsPicker({ profiles: two })).toBe(true);
    expect(needsPicker({ profiles: [two[0]] })).toBe(true);
    expect(needsPicker({ profiles: two, rememberedID: two[1].id, activeID: two[1].id })).toBe(false);
    expect(needsPicker({ profiles: two, rememberedID: two[1].id })).toBe(true);
    expect(needsPicker({ profiles: [two[0]], rememberedID: two[1].id, activeID: two[1].id })).toBe(true);
  });
});

describe("the first main profile", () => {
  it("is made from this browser when put.io has no profiles: its lists, settings, searches and IMDb link", async () => {
    const { putio, person, controller, kv } = setup();
    person.save(949, "Heat", t0 - MIN);
    person.play(7, 600, t0 - MIN);
    person.state.settings = { ...defaultSettings, audioLanguage: "fr", imdbWatchlist: LINK };
    person.state.recentSearches = ["dune"];
    await controller.start();
    const all = putio.profiles();
    expect(all).toHaveLength(1);
    const main = all[0];
    expect(main).toMatchObject({ name: "Amir", isMain: true, picture: { icon: "popcorn" }, imdbLink: LINK, recentSearches: ["dune"] });
    expect(main.settings.audioLanguage).toBe("fr");
    expect(titlesOf(main)).toEqual(["Heat"]);
    expect(main.watch.positions["7"]).toMatchObject({ seconds: 600 });
    expect(controller.needsPicker()).toBe(true);
    expect(appliedRecord(kv)).toEqual({ account: ACCOUNT, id: main.id, isMain: true, isKids: false });
    // Applying it changed nothing the browser had.
    expect(person.state.settings).toMatchObject({ audioLanguage: "fr", imdbWatchlist: LINK });
    expect(savedTitles(person.state.myList).map((t) => t.title)).toEqual(["Heat"]);
    expect(person.follows).toBe(true);
  });

  it("isn't made when put.io can't be read: the app goes on as one person, and the next start tries again", async () => {
    const { putio, controller } = setup();
    putio.listFails = true;
    await controller.start();
    expect(putio.profiles()).toEqual([]);
    expect(putio.uploads).toEqual([]);
    expect(controller.needsPicker()).toBe(false);
    expect(controller.activeProfile()).toBeUndefined();
    putio.listFails = false;
    await controller.refresh();
    expect(putio.profiles().map((p) => p.name)).toEqual(["Amir"]);
  });

  it("isn't made when put.io has a profile file this build can't read", async () => {
    const { putio, controller } = setup();
    putio.putText("0b5f8a52-3c1e-4d7a-9f00-2a6c1b7e9d10", "{\"not\":\"a profile\"}");
    await controller.start();
    expect(putio.uploads).toEqual([]);
    expect(controller.needsPicker()).toBe(false);
  });

  it("isn't made when put.io can't be read and the browser's copy lacks main (a full store kept only Sara)", async () => {
    const { putio, controller, kv } = setup();
    const sara = profile("Sara");
    kv.write(profilesKey(ACCOUNT), JSON.stringify({ profiles: [encodeProfile(sara)], savedAt: {}, deleted: {}, missingOnce: [], photoUnsent: [] }));
    putio.listFails = true;
    await controller.start();
    expect(putio.uploads).toEqual([]);
    expect(controller.activeProfile()?.isMain ?? false).toBe(false);
  });

  it("put.io's account can't be read: nothing starts (no account to keep copies under)", async () => {
    const { putio, controller } = setup();
    putio.account = async () => { throw new Error("offline"); };
    await controller.start();
    expect(controller.account).toBeUndefined();
    expect(putio.uploads).toEqual([]);
  });
});

describe("a browser joining an account with profiles", () => {
  async function joining() {
    const s = setup();
    const main = profile("Amir", { isMain: true, icon: "popcorn" });
    const sara = profile("Sara");
    s.putio.put(main);
    s.putio.put(sara);
    s.person.save(949, "Heat", t0 - MIN);
    s.person.play(7, 600, t0 - MIN);
    s.person.state.settings = { ...defaultSettings, audioLanguage: "de" };
    s.person.state.recentSearches = ["heat"];
    await s.controller.start();
    return { ...s, main, sara };
  }

  it("holds its history aside: nothing applied or saved, out of put.io, Who's watching? asks", async () => {
    const { controller, person, putio, kv } = await joining();
    expect(controller.hasUnclaimedHistory()).toBe(true);
    expect(controller.needsPicker()).toBe(true);
    expect(person.writes).toEqual([]);
    expect(person.held).toBe(true);
    expect(putio.uploads).toEqual([]);
    expect(kv.read(unclaimedKey(ACCOUNT))).toBe("1");
    await controller.saveIfChanged();
    expect(putio.uploads).toEqual([]);
  });

  it("is held again after a reload until the first pick", async () => {
    const { kv, putio, person, make } = await joining();
    const again = make();
    await again.start();
    expect(again.hasUnclaimedHistory()).toBe(true);
    expect(person.held).toBe(true);
    expect(putio.uploads).toEqual([]);
    expect(kv.read(unclaimedKey(ACCOUNT))).toBe("1");
  });

  it("picking main gives main the history", async () => {
    const { controller, putio, main } = await joining();
    await controller.pick(main.id);
    const saved = putio.named("Amir");
    expect(titlesOf(saved)).toEqual(["Heat"]);
    expect(saved?.watch.positions["7"]).toMatchObject({ seconds: 600 });
    // Main keeps its own settings and searches.
    expect(saved?.settings.audioLanguage).toBeUndefined();
    expect(saved?.recentSearches).toEqual([]);
    expect(controller.hasUnclaimedHistory()).toBe(false);
    expect(controller.needsPicker()).toBe(false);
    expect(controller.activeProfile()?.id).toBe(main.id);
  });

  it("switching to a profile writes its ratings to the browser", async () => {
    const s = setup();
    const main = profile("Amir", { isMain: true });
    const sara = { ...profile("Sara"), ratings: { "m:949": { value: 8, at: t0 } } };
    s.putio.put(main);
    s.putio.put(sara);
    s.kv.write(activeProfileKey(ACCOUNT), main.id);
    s.kv.write(APPLIED_KEY, JSON.stringify({ account: ACCOUNT, id: main.id, isMain: true, isKids: false }));
    await s.controller.start();
    s.person.state.ratings = { "m:603": { value: 9, at: t0 } };
    await s.controller.pick(sara.id);
    expect(s.person.writes.at(-1)?.applied.ratings).toEqual({ "m:949": { value: 8, at: t0 } });
    expect(s.person.state.ratings).toEqual({ "m:949": { value: 8, at: t0 } });
  });

  it("applying the held profile again keeps a newer rating made here and takes a newer one from the profile", async () => {
    const s = setup();
    const main = { ...profile("Amir", { isMain: true }), ratings: { "m:1": { value: 5, at: t0 - 5 * MIN }, "m:2": { value: 4, at: t0 - MIN } } };
    s.putio.put(main);
    s.kv.write(activeProfileKey(ACCOUNT), main.id);
    s.kv.write(APPLIED_KEY, JSON.stringify({ account: ACCOUNT, id: main.id, isMain: true, isKids: false }));
    await s.controller.start();
    s.person.state.ratings = { "m:1": { value: 9, at: t0 - MIN }, "m:2": { value: 1, at: t0 - 9 * MIN } };
    await s.controller.pick(main.id);
    expect(s.person.state.ratings).toEqual({ "m:1": { value: 9, at: t0 - MIN }, "m:2": { value: 4, at: t0 - MIN } });
  });

  it("picking another profile gives main the history first; Sara's file doesn't get it", async () => {
    const { controller, putio, person, sara, sendPending } = await joining();
    await controller.pick(sara.id);
    expect(titlesOf(putio.named("Amir"))).toEqual(["Heat"]);
    expect(putio.named("Amir")?.watch.positions["7"]).toMatchObject({ seconds: 600 });
    expect(titlesOf(putio.named("Sara"))).toEqual([]);
    expect(putio.named("Sara")?.watch.positions["7"]).toBeUndefined();
    expect(sendPending).toHaveBeenCalled();
    expect(person.follows).toBe(false);
    expect(person.state.watch.positions["7"]).toBeUndefined();
    expect(controller.activeProfile()?.id).toBe(sara.id);
  });

  it("adding a profile with the history gives it all to that profile (settings, searches, IMDb link); main stays as it was", async () => {
    const { controller, putio, person } = await joining();
    person.state.settings = { ...person.state.settings, imdbWatchlist: LINK };
    const before = putio.named("Amir");
    const { id, problem } = await controller.add({ name: "Nika", icon: "star", takeHistory: true });
    expect(problem).toBeUndefined();
    const nika = putio.named("Nika");
    expect(nika?.id).toBe(id);
    expect(titlesOf(nika)).toEqual(["Heat"]);
    expect(nika?.watch.positions["7"]).toMatchObject({ seconds: 600 });
    expect(nika?.settings.audioLanguage).toBe("de");
    expect(nika?.recentSearches).toEqual(["heat"]);
    expect(nika?.imdbLink).toBe(LINK);
    expect(putio.named("Amir")).toEqual(before);
    expect(controller.hasUnclaimedHistory()).toBe(false);
    // Picking main now: the history stays Nika's.
    await controller.pick(putio.named("Amir")!.id);
    expect(titlesOf(putio.named("Amir"))).toEqual([]);
    expect(person.state.watch.positions["7"]).toBeUndefined();
  });

  it("claimHistory gives the held history to a profile added without it (the editor's Save again)", async () => {
    const { controller, putio } = await joining();
    const { id } = await controller.add({ name: "Nika", icon: "star", takeHistory: false });
    expect(titlesOf(putio.named("Nika"))).toEqual([]);
    expect(await controller.claimHistory(id!)).toBe(true);
    expect(titlesOf(putio.named("Nika"))).toEqual(["Heat"]);
    expect(putio.named("Nika")?.recentSearches).toEqual(["heat"]);
    expect(controller.hasUnclaimedHistory()).toBe(false);
    expect(controller.view().unclaimed).toBe(false);
    // Nothing held any more.
    expect(await controller.claimHistory(id!)).toBe(false);
  });

  it("with main unreadable, a pick doesn't throw the held history away: it says so and keeps it", async () => {
    const s = setup();
    s.putio.putText("0b5f8a52-3c1e-4d7a-9f00-2a6c1b7e9d10", "{\"not\":\"a profile\"}");
    const sara = profile("Sara");
    s.putio.put(sara);
    s.person.save(949, "Heat", t0 - MIN);
    await s.controller.start();
    expect(s.controller.hasUnclaimedHistory()).toBe(true);
    expect(await s.controller.pick(sara.id)).toBe(HISTORY_PROBLEM);
    expect(s.controller.hasUnclaimedHistory()).toBe(true);
    expect(s.person.writes).toEqual([]);
    expect(savedTitles(s.person.state.myList).map((t) => t.title)).toEqual(["Heat"]);
    expect(s.controller.needsPicker()).toBe(true);
  });

  /** put.io with main and Sara, both with photos whose download never answers; this browser with its own history. */
  function joiningWithSlowPhotos() {
    const s = setup();
    const main = { ...profile("Amir", { isMain: true, icon: "popcorn" }), picture: { icon: "popcorn" as const, photoAt: t0 - 10 * MIN } };
    const sara = { ...profile("Sara"), picture: { icon: "film" as const, photoAt: t0 - 10 * MIN } };
    s.putio.put(main);
    s.putio.put(sara);
    const folder = [...s.putio.files.values()].find((f) => f.name === PROFILES_FOLDER)!;
    s.putio.add(`${main.id}.jpg`, folder.id, new Uint8Array([0xff, 0xd8]));
    s.putio.add(`${sara.id}.jpg`, folder.id, new Uint8Array([0xff, 0xd8]));
    const bytes = s.putio.fileBytes.bind(s.putio);
    s.putio.fileBytes = (id: number) => (s.putio.files.get(id)?.name.endsWith(".jpg") ? new Promise<undefined>(() => {}) : bytes(id));
    s.person.save(949, "Heat", t0 - MIN);
    s.person.play(7, 600, t0 - MIN);
    s.person.state.watch.seen["m:949"] = { watched: true, at: t0 - MIN };
    s.person.state.watch.log = [{ fileID: 7, name: "Heat.1995.mkv", tmdbID: 949, kind: "movie", title: "Heat", seconds: 600, at: t0 - MIN, device: "Web" }];
    s.person.state.subtitleChoices = { 7: { subtitleFileID: 0, language: "en", release: "English", offset: 0, isOff: false } };
    s.person.state.settings = { ...defaultSettings, audioLanguage: "de", imdbWatchlist: LINK };
    s.person.state.recentSearches = ["heat"];
    return { ...s, main, sara };
  }

  it("a pick made while the first start still fetches photos holds the history for main first: nothing is lost", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { controller, putio, person, main, sara } = joiningWithSlowPhotos();
      void controller.start();
      // Who's watching? has the profiles; the start still waits on the photos.
      await vi.waitFor(() => expect(controller.view().profiles.all).toHaveLength(2));
      const picking = controller.pick(sara.id);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await picking).toBeUndefined();
      const saved = putio.named("Amir")!;
      expect(saved.id).toBe(main.id);
      expect(titlesOf(saved)).toEqual(["Heat"]);
      expect(saved.watch.positions["7"]).toMatchObject({ seconds: 600 });
      expect(saved.seen["m:949"]).toEqual({ watched: true, at: t0 - MIN });
      expect(saved.watch.log.map((e) => e.fileID)).toEqual([7]);
      expect(saved.subtitleChoices["7"]).toMatchObject({ language: "en" });
      // Main has no IMDb link of its own: the one this browser used is main's (as when main is applied here).
      expect(saved.imdbLink).toBe(LINK);
      // Sara's file doesn't get it, and Sara is in use.
      expect(titlesOf(putio.named("Sara"))).toEqual([]);
      expect(putio.named("Sara")?.watch.positions["7"]).toBeUndefined();
      expect(controller.activeProfile()?.id).toBe(sara.id);
      expect(controller.hasUnclaimedHistory()).toBe(false);
      expect(person.state.watch.positions["7"]).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("the history is held as soon as put.io's profiles are merged, before the photos come", async () => {
    const { controller, person, kv } = joiningWithSlowPhotos();
    void controller.start();
    await vi.waitFor(() => expect(controller.view().unclaimed).toBe(true));
    expect(controller.view().ready).toBe(false);
    expect(person.held).toBe(true);
    expect(kv.read(unclaimedKey(ACCOUNT))).toBe("1");
  });

  it("only marks kept from before positions carried them (maybe put.io's) aren't history to hold", async () => {
    const s = setup();
    s.putio.put(profile("Amir", { isMain: true }));
    s.person.state.watch.positions["5"] = { seconds: 0, at: t0 - MIN, source: "device", watchedAt: t0 - MIN, pending: false, finishedAt: t0 - MIN };
    s.person.state.marksOnly = new Set([5]);
    await s.controller.start();
    expect(s.controller.hasUnclaimedHistory()).toBe(false);
  });
});

describe("picking and switching", () => {
  async function twoProfiles(options: { remembered?: "main" | "sara" } = {}) {
    const s = setup();
    const main = profile("Amir", { isMain: true, icon: "popcorn" });
    const sara = { ...profile("Sara"), imdbLink: "https://www.imdb.com/user/ur2/watchlist", myList: [{ title: { tmdbID: 1, kind: "movie" as const, title: "Dune" }, at: t0 - 5 * MIN, removed: false }] };
    sara.watch.positions["9"] = { seconds: 300, at: t0 - 5 * MIN, source: "otherDevice", watchedAt: t0 - 5 * MIN, pending: false };
    s.putio.put(main);
    s.putio.put(sara);
    if (options.remembered) {
      const id = options.remembered === "main" ? main.id : sara.id;
      s.kv.write(activeProfileKey(ACCOUNT), id);
      s.kv.write(APPLIED_KEY, JSON.stringify({ account: ACCOUNT, id, isMain: options.remembered === "main", isKids: false }));
    }
    await s.controller.start();
    return { ...s, main, sara };
  }

  it("a remembered pick is applied at start and Who's watching? doesn't ask", async () => {
    const { controller, person, sara } = await twoProfiles({ remembered: "sara" });
    expect(controller.needsPicker()).toBe(false);
    expect(controller.activeProfile()?.id).toBe(sara.id);
    expect(person.follows).toBe(false);
    expect(savedTitles(person.state.myList).map((t) => t.title)).toEqual(["Dune"]);
  });

  it("a reload with the pick made here: Who's watching? doesn't ask while put.io is read again (the browser's copies decide)", async () => {
    const { kv, putio, person, sendPending, clock, sara } = await twoProfiles({ remembered: "sara" });
    let open!: () => void;
    putio.listGate = new Promise<void>((resolve) => { open = resolve; });
    // A new page: its own copies object, the same browser storage.
    const again = new ProfileController({
      profiles: new Profiles({ kv }), store: new ProfileStore(putio), person, putio, sendPending, isPlaying: () => clock.playing, kv, now: () => clock.now,
    });
    expect(again.view().ready).toBe(false);
    const started = again.start();
    await vi.waitFor(() => expect(again.view().profiles.all).toHaveLength(2));
    expect(again.view().needsPicker).toBe(false);
    expect(again.view().ready).toBe(false);
    open();
    await started;
    expect(again.view().ready).toBe(true);
    expect(again.view().needsPicker).toBe(false);
    expect(again.activeProfile()?.id).toBe(sara.id);
  });

  it("a reload without a pick made here asks as soon as the copies are read, before put.io answers", async () => {
    const { kv, putio, person, sendPending, clock } = await twoProfiles();
    expect(kv.read(activeProfileKey(ACCOUNT))).toBeNull();
    putio.listGate = new Promise<void>(() => {});
    const again = new ProfileController({
      profiles: new Profiles({ kv }), store: new ProfileStore(putio), person, putio, sendPending, isPlaying: () => clock.playing, kv, now: () => clock.now,
    });
    void again.start();
    await vi.waitFor(() => expect(again.view().profiles.all).toHaveLength(2));
    expect(again.view().needsPicker).toBe(true);
  });

  it("ready once the first start is over, also when put.io couldn't be read", async () => {
    const { putio, controller } = setup();
    putio.listFails = true;
    expect(controller.view().ready).toBe(false);
    await controller.start();
    expect(controller.view().ready).toBe(true);
  });

  it("nameProblem checks a name against the other profiles", async () => {
    const { controller, sara } = await twoProfiles();
    expect(controller.nameProblem("sara")).toBe("There's already a profile called Sara.");
    expect(controller.nameProblem("sara", sara.id)).toBeUndefined();
    expect(controller.nameProblem("  ")).toBe("Give the profile a name.");
  });

  it("switching from main sends main's positions first, keeps main's changes in main, and applies Sara's (not following put.io)", async () => {
    const { controller, person, putio, sara, sendPending, clock } = await twoProfiles({ remembered: "main" });
    clock.now += MIN;
    person.play(7, 900, clock.now);
    person.save(949, "Heat", clock.now);
    await controller.pick(sara.id);
    expect(sendPending).toHaveBeenCalled();
    const applied = person.writes.at(-1)!;
    expect(applied.profile.id).toBe(sara.id);
    expect(applied.applied.followsShared).toBe(false);
    expect(person.state.settings.imdbWatchlist).toBe("https://www.imdb.com/user/ur2/watchlist");
    expect(titlesOf(putio.named("Amir"))).toEqual(["Heat"]);
    expect(putio.named("Amir")?.watch.positions["7"]).toMatchObject({ seconds: 900 });
    expect(titlesOf(putio.named("Sara"))).toEqual(["Dune"]);
    expect(putio.named("Sara")?.watch.positions["7"]).toBeUndefined();
    // And back: Sara's changes stay Sara's.
    clock.now += MIN;
    person.play(9, 1200, clock.now);
    await controller.pick(putio.named("Amir")!.id);
    expect(putio.named("Sara")?.watch.positions["9"]).toMatchObject({ seconds: 1200 });
    expect(putio.named("Amir")?.watch.positions["9"]).toBeUndefined();
    expect(person.state.settings.imdbWatchlist).toBeNull();
    expect(person.follows).toBe(true);
  });

  it("a change made while main's positions are being sent lands in main, not in the next profile", async () => {
    const { controller, person, putio, sara, sendPending, clock } = await twoProfiles({ remembered: "main" });
    let release!: () => void;
    sendPending.mockImplementationOnce(() => new Promise<void>((resolve) => { release = resolve; }));
    const switching = controller.pick(sara.id);
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
    person.save(550, "Fight Club", clock.now);
    release();
    await switching;
    expect(titlesOf(putio.named("Amir"))).toEqual(["Fight Club"]);
    expect(titlesOf(putio.named("Sara"))).toEqual(["Dune"]);
  });

  it("positions put.io didn't take in 5 s wait per account, and are pending again when main comes back", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { controller, person, putio, sara, sendPending, clock, kv } = await twoProfiles({ remembered: "main" });
      person.play(7, 900, clock.now + 1);
      sendPending.mockImplementationOnce(() => new Promise<void>(() => {}));
      const switching = controller.pick(sara.id);
      await vi.advanceTimersByTimeAsync(LEAVE_SEND_MS);
      await switching;
      expect(controller.activeProfile()?.id).toBe(sara.id);
      expect(JSON.parse(kv.read(mainUnsentKey(ACCOUNT)) ?? "{}")["7"]).toMatchObject({ seconds: 900, pending: true });
      clock.sendFails = true;
      await controller.pick(putio.named("Amir")!.id);
      expect(person.state.watch.positions["7"]).toMatchObject({ seconds: 900, pending: true, source: "device" });
      expect(kv.read(mainUnsentKey(ACCOUNT))).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("applying the profile the browser holds keeps its newer positions, cards and marks", async () => {
    const s = setup();
    const main = profile("Amir", { isMain: true });
    main.watch.positions["7"] = { seconds: 100, at: t0 - 9 * MIN, source: "otherDevice", watchedAt: t0 - 9 * MIN, pending: false };
    main.seen = { "m:1": { watched: true, at: t0 - 9 * MIN } };
    s.putio.put(main);
    s.kv.write(activeProfileKey(ACCOUNT), main.id);
    s.kv.write(APPLIED_KEY, JSON.stringify({ account: ACCOUNT, id: main.id, isMain: true, isKids: false }));
    s.person.state = { ...emptyState(), watch: { positions: { 7: { seconds: 800, at: t0 - MIN, source: "device", watchedAt: t0 - MIN, pending: true } }, hiddenCards: { 3: 1 }, log: [], seen: { "m:1": { watched: false, at: t0 - MIN } } } };
    s.clock.sendFails = true;
    await s.controller.start();
    expect(s.person.state.watch.positions["7"]).toMatchObject({ seconds: 800, pending: true });
    expect(s.person.state.watch.hiddenCards).toEqual({ 3: 1 });
    expect(s.person.state.watch.seen["m:1"]).toEqual({ watched: false, at: t0 - MIN });
  });

  it("main's IMDb link: one this browser has stays when main never had one, and moves into main's file", async () => {
    const s = setup();
    const main = profile("Amir", { isMain: true });
    s.putio.put(main);
    s.kv.write(activeProfileKey(ACCOUNT), main.id);
    s.kv.write(APPLIED_KEY, JSON.stringify({ account: ACCOUNT, id: main.id, isMain: true, isKids: false }));
    s.person.state.settings = { ...defaultSettings, imdbWatchlist: LINK };
    await s.controller.start();
    expect(s.person.state.settings.imdbWatchlist).toBe(LINK);
    expect(s.controller.activeProfile()?.imdbLink).toBe(LINK);
    await s.controller.saveIfChanged();
    expect(s.putio.named("Amir")?.imdbLink).toBe(LINK);
  });

  it("pick waits while a video plays", async () => {
    const { controller, sara, clock } = await twoProfiles({ remembered: "main" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      clock.playing = true;
      const picking = controller.pick(sara.id);
      await vi.advanceTimersByTimeAsync(3000);
      expect(controller.activeProfile()?.isMain).toBe(true);
      clock.playing = false;
      await vi.advanceTimersByTimeAsync(1000);
      await picking;
      expect(controller.activeProfile()?.id).toBe(sara.id);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("saving and reading", () => {
  async function asSara() {
    const s = setup();
    const main = profile("Amir", { isMain: true });
    const sara = profile("Sara");
    s.putio.put(main);
    s.putio.put(sara);
    s.kv.write(activeProfileKey(ACCOUNT), sara.id);
    s.kv.write(APPLIED_KEY, JSON.stringify({ account: ACCOUNT, id: sara.id, isMain: false, isKids: false }));
    await s.controller.start();
    s.putio.uploads = [];
    return { ...s, main, sara };
  }

  it("a save asked for while one runs waits, then runs once with the newest state (never out of order)", async () => {
    const { controller, person, putio, clock } = await asSara();
    let release!: () => void;
    putio.uploadGate = new Promise<void>((r) => { release = r; });
    person.state.recentSearches = ["one"];
    person.state.changedAt = { ...person.state.changedAt, searches: clock.now + 1 };
    const first = controller.saveIfChanged();
    await new Promise((r) => setTimeout(r, 0));
    // The second upload would finish at once; running beside the first it would be overwritten by it.
    putio.uploadGate = undefined;
    clock.now += 10;
    person.state.recentSearches = ["two"];
    person.state.changedAt = { ...person.state.changedAt, searches: clock.now };
    const second = controller.saveIfChanged();
    const third = controller.saveIfChanged();
    await new Promise((r) => setTimeout(r, 0));
    expect(putio.uploads).toEqual([]);
    release();
    await Promise.all([first, second, third]);
    expect(putio.uploads).toHaveLength(2);
    expect(putio.named("Sara")?.recentSearches).toEqual(["two"]);
  });

  it("a stalled upload holds the next save for 15 s at most", async () => {
    const { controller, person, putio, clock } = await asSara();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      putio.uploadGate = new Promise<void>(() => {});
      person.state.recentSearches = ["one"];
      person.state.changedAt = { ...person.state.changedAt, searches: clock.now + 1 };
      void controller.saveIfChanged();
      await vi.advanceTimersByTimeAsync(10);
      putio.uploadGate = undefined;
      clock.now += 10;
      person.state.recentSearches = ["two"];
      person.state.changedAt = { ...person.state.changedAt, searches: clock.now };
      const second = controller.saveIfChanged();
      await vi.advanceTimersByTimeAsync(SAVE_WAIT_MS - 100);
      expect(putio.uploads).toEqual([]);
      await vi.advanceTimersByTimeAsync(200);
      await second;
      expect(putio.uploads).toHaveLength(1);
      expect(putio.named("Sara")?.recentSearches).toEqual(["two"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a run that fails still lets the queued save go", async () => {
    const { controller, person, putio, clock } = await asSara();
    const real = (controller as unknown as { persistIfChanged: (o: object) => Promise<void> }).persistIfChanged.bind(controller);
    let calls = 0;
    vi.spyOn(controller as unknown as { persistIfChanged: () => Promise<void> }, "persistIfChanged").mockImplementation(async () => {
      calls += 1;
      if (calls === 1) { await new Promise((r) => setTimeout(r, 5)); throw new Error("boom"); }
      return real({});
    });
    person.state.recentSearches = ["one"];
    person.state.changedAt = { ...person.state.changedAt, searches: clock.now + 1 };
    const first = controller.saveIfChanged();
    const second = controller.saveIfChanged();
    await expect(first).rejects.toThrow("boom");
    await second;
    expect(calls).toBe(2);
    expect(putio.named("Sara")?.recentSearches).toEqual(["one"]);
  });

  it("without changes uploads nothing; while a video plays, at most once a minute", async () => {
    const { controller, person, putio, clock } = await asSara();
    await controller.saveIfChanged({ throttled: true });
    expect(putio.uploads).toEqual([]);
    clock.playing = true;
    person.play(9, 100, clock.now);
    await controller.saveIfChanged({ throttled: true });
    expect(putio.uploads).toHaveLength(1);
    clock.now += 30_000;
    person.play(9, 130, clock.now);
    await controller.saveIfChanged({ throttled: true });
    expect(putio.uploads).toHaveLength(1);
    clock.now += PLAYING_SAVE_MS - 30_000;
    await controller.saveIfChanged({ throttled: true });
    expect(putio.uploads).toHaveLength(2);
    expect(putio.named("Sara")?.watch.positions["9"]).toMatchObject({ seconds: 130 });
    // Not throttled (the player closed): at once.
    clock.now += 1000;
    person.play(9, 140, clock.now);
    await controller.saveIfChanged();
    expect(putio.uploads).toHaveLength(3);
    await controller.saveIfChanged();
    expect(putio.uploads).toHaveLength(3);
  });

  it("a newer settings change in put.io's copy of the active profile is put in place", async () => {
    const { controller, person, putio, sara, clock } = await asSara();
    clock.now += 2 * MIN;
    const changed = { ...putio.named("Sara")!, settings: { ...defaultPersonalSettings, audioLanguage: "es", subtitleLanguages: ["es"] }, settingsAt: clock.now - MIN, updatedAt: clock.now - MIN };
    putio.put(changed);
    person.save(1, "Dune", clock.now);
    await controller.refresh({ force: true });
    expect(person.state.settings).toMatchObject({ audioLanguage: "es", subtitleLanguages: ["es"], subtitleLanguage: "es" });
    // A list changed here meanwhile stays.
    expect(savedTitles(person.state.myList).map((t) => t.title)).toEqual(["Dune"]);
    expect(controller.activeProfile()?.id).toBe(sara.id);
  });

  it("a change made here while put.io is read isn't lost when the read's changes are put in place", async () => {
    const { controller, person, putio, clock } = await asSara();
    clock.now += 2 * MIN;
    putio.put({ ...putio.named("Sara")!, settings: { ...defaultPersonalSettings, audioLanguage: "es" }, settingsAt: clock.now - MIN, updatedAt: clock.now - MIN });
    let release!: () => void;
    putio.listGate = new Promise((resolve) => { release = resolve; });
    const reading = controller.refresh({ force: true });
    await new Promise((r) => setTimeout(r, 0));
    clock.now += 1000;
    person.state.recentSearches = ["arrival"];
    person.state.changedAt = { ...person.state.changedAt, searches: clock.now };
    release();
    putio.listGate = undefined;
    await reading;
    expect(person.state.settings.audioLanguage).toBe("es");
    expect(person.state.recentSearches).toEqual(["arrival"]);
    await controller.saveIfChanged();
    expect(putio.named("Sara")?.recentSearches).toEqual(["arrival"]);
    expect(putio.named("Sara")?.settings.audioLanguage).toBe("es");
  });

  it("the active profile made a Kids profile elsewhere: the applied record says so, for the next page load", async () => {
    const { controller, putio, kv, clock } = await asSara();
    clock.now += MIN;
    putio.put({ ...putio.named("Sara")!, kids: { birthYear: 2018, birthMonth: 6 }, identityAt: clock.now, updatedAt: clock.now });
    await controller.refresh({ force: true });
    expect(appliedRecord(kv)).toMatchObject({ isKids: true });
    expect(controller.activeKidsAge()).toBeDefined();
  });

  it("reads put.io at most once a minute unless forced", async () => {
    const { controller, putio, clock } = await asSara();
    const changed = { ...putio.named("Sara")!, name: "Sara B", identityAt: clock.now, updatedAt: clock.now };
    putio.put(changed);
    clock.now += 10_000;
    await controller.refresh();
    expect(controller.activeProfile()?.name).toBe("Sara");
    clock.now += MIN;
    await controller.refresh();
    expect(controller.activeProfile()?.name).toBe("Sara B");
  });

  it("the active profile deleted on another device: after two reads main is applied without remembering, and Who's watching? asks", async () => {
    const { controller, person, putio, sara, main } = await asSara();
    putio.remove(sara.id);
    await controller.refresh({ force: true });
    expect(controller.activeProfile()?.id).toBe(sara.id);
    await controller.refresh({ force: true });
    expect(controller.activeProfile()?.id).toBe(main.id);
    expect(person.follows).toBe(true);
    expect(controller.needsPicker()).toBe(true);
    expect(putio.named("Sara")).toBeUndefined();
  });

  it("Who's watching? never replaces a video playing; it asks once playback stops", async () => {
    const { controller, putio, sara, main, clock } = await asSara();
    clock.playing = true;
    putio.remove(sara.id);
    await controller.refresh({ force: true });
    await controller.refresh({ force: true });
    expect(controller.needsPicker()).toBe(false);
    expect(controller.view().needsPicker).toBe(false);
    clock.playing = false;
    await controller.saveIfChanged();
    expect(controller.activeProfile()?.id).toBe(main.id);
    expect(controller.needsPicker()).toBe(true);
    expect(controller.view().needsPicker).toBe(true);
  });

  it("a profile deleted elsewhere while a video plays isn't saved back; main takes over once it stops", async () => {
    const { controller, person, putio, sara, main, clock } = await asSara();
    clock.playing = true;
    putio.remove(sara.id);
    await controller.refresh({ force: true });
    await controller.refresh({ force: true });
    expect(controller.activeProfile()?.id ?? sara.id).toBe(sara.id);
    person.play(9, 500, clock.now);
    await controller.saveIfChanged({ throttled: true });
    await controller.saveIfChanged();
    expect(putio.named("Sara")).toBeUndefined();
    expect(putio.uploads).toEqual([]);
    // A device that hadn't heard puts its old copy back: the browser still doesn't save into it.
    putio.put(sara);
    await controller.refresh({ force: true });
    clock.now += 2 * MIN;
    person.play(9, 600, clock.now);
    await controller.saveIfChanged();
    await controller.refresh({ force: true });
    expect(putio.uploads).toEqual([]);
    putio.remove(sara.id);
    clock.playing = false;
    await controller.saveIfChanged();
    expect(controller.activeProfile()?.id).toBe(main.id);
    expect(putio.named("Sara")).toBeUndefined();
    expect(putio.named("Amir")?.watch.positions["9"]).toBeUndefined();
  });
});

describe("what the Apple apps mark and remove, over the real library", () => {
  const MOVIE = 40;
  const DAY = 24 * 60 * MIN;

  /** This browser holding main, with The Matrix in its library. */
  async function asMain(main: Profile) {
    library.clear();
    const putioFiles = { list: async () => ({ files: [{ id: MOVIE, name: "The.Matrix.1999.mkv", file_type: "VIDEO" }] }) } as unknown as PutioClient;
    await library.refresh(putioFiles, async () => [{ tmdbID: 603, title: "The Matrix", year: 1999 }]);
    const s = setup({ person: browserPerson });
    s.putio.put(main);
    await s.controller.start();
    await s.controller.pick(main.id);
    return s;
  }

  /** Main as an iPhone saved it, The Matrix watched at `at`. */
  function watchedOnIPhone(at: number): Profile {
    const main = profile("Amir", { isMain: true });
    main.watch.positions[MOVIE] = { seconds: 0, at, source: "device", watchedAt: at, pending: false, finishedAt: at };
    main.watch.log = [{ fileID: MOVIE, tmdbID: 603, kind: "movie", title: "The Matrix", seconds: 0, at, device: "iPhone", watched: true }];
    main.seen = { "m:603": { watched: true, at } };
    return main;
  }

  /** The same profile after Mark as Unwatched on the iPhone at `at` (native's `setWatched(false)`). */
  function markedUnwatched(before: Profile, at: number): Profile {
    const after = structuredClone(before);
    after.watch.positions[MOVIE] = { seconds: 0, at, source: "device", watchedAt: before.watch.positions[MOVIE]?.watchedAt, pending: false };
    after.watch.log = [{ fileID: MOVIE, tmdbID: 603, kind: "movie", title: "The Matrix", seconds: 0, at, device: "iPhone", unwatched: true }];
    after.seen = { "m:603": { watched: false, at } };
    after.updatedAt = at;
    return after;
  }

  it("Mark as Unwatched clears the web's Watched, and the web's save keeps it", async () => {
    const s = await asMain(watchedOnIPhone(t0 - DAY));
    expect(library.isWatched(MOVIE)).toBe(true);
    s.putio.put(markedUnwatched(s.putio.named("Amir")!, t0 + MIN));
    // The tab comes back: put.io's reset position is read before the profile is.
    s.clock.now = t0 + 5 * MIN;
    library.notePutioPosition(MOVIE, 0, s.clock.now);
    await s.controller.refresh({ force: true });
    expect(library.isWatched(MOVIE)).toBe(false);
    // Something else changes here, so the web saves the profile.
    library.markTitleSeen("m:1", s.clock.now);
    await s.controller.saveIfChanged();
    const saved = s.putio.named("Amir")!;
    expect(saved.seen).toEqual({ "m:603": { watched: false, at: t0 + MIN }, "m:1": { watched: true, at: t0 + 5 * MIN } });
    expect(saved.watch.positions[MOVIE]).toMatchObject({ seconds: 0, at: t0 + MIN });
    expect(saved.watch.positions[MOVIE]?.finishedAt).toBeUndefined();
    expect(saved.watch.log[0]).toMatchObject({ fileID: MOVIE, at: t0 + MIN, unwatched: true });
  });

  it("a page opened after the unwatch follows it too, before it saves anything", async () => {
    const first = await asMain(watchedOnIPhone(t0 - DAY));
    first.controller.dispose();
    first.putio.put(markedUnwatched(first.putio.named("Amir")!, t0 + MIN));
    first.clock.now = t0 + 5 * MIN;
    library.notePutioPosition(MOVIE, 0, first.clock.now);
    await first.make().start();
    expect(library.isWatched(MOVIE)).toBe(false);
    expect(first.putio.named("Amir")?.watch.positions[MOVIE]?.finishedAt).toBeUndefined();
    expect(first.putio.named("Amir")?.seen["m:603"]).toEqual({ watched: false, at: t0 + MIN });
  });

  it("a card removed on the iPhone leaves Continue Watching, also when it's removed a second time", async () => {
    const main = profile("Amir", { isMain: true });
    main.watch.positions[MOVIE] = { seconds: 600, at: t0 - DAY, source: "device", watchedAt: t0 - DAY, pending: false };
    const s = await asMain(main);
    expect(library.continueWatching().map((e) => e.id)).toEqual([MOVIE]);
    const removeOnIPhone = async (seconds: number, at: number) => {
      const copy = structuredClone(s.putio.named("Amir")!);
      copy.watch.positions[MOVIE] = { seconds, at, source: "device", watchedAt: at, pending: false };
      copy.watch.hiddenCards[MOVIE] = seconds;
      copy.updatedAt = at;
      s.putio.put(copy);
      s.clock.now = at + MIN;
      await s.controller.refresh({ force: true });
      await s.controller.saveIfChanged();
    };
    await removeOnIPhone(600, t0 + MIN);
    expect(library.continueWatching()).toEqual([]);
    await removeOnIPhone(900, t0 + 5 * MIN);
    expect(library.continueWatching()).toEqual([]);
    expect(s.putio.named("Amir")?.watch.hiddenCards).toEqual({ [MOVIE]: 900 });
  });
});

describe("another tab of this browser", () => {
  /** Tab A (this controller) holds main; tab B picks Sara: the shared applied record and person are Sara's now. */
  async function switchedInAnotherTab() {
    const s = setup();
    const main = profile("Amir", { isMain: true, icon: "popcorn" });
    const sara = profile("Sara");
    s.putio.put(main);
    s.putio.put(sara);
    s.kv.write(activeProfileKey(ACCOUNT), main.id);
    s.kv.write(APPLIED_KEY, JSON.stringify({ account: ACCOUNT, id: main.id, isMain: true, isKids: false }));
    await s.controller.start();
    expect(s.controller.activeProfile()?.id).toBe(main.id);
    s.putio.uploads = [];
    // Tab B: Sara applied, and her state in the shared storage (the person this tab reads).
    s.kv.write(APPLIED_KEY, JSON.stringify({ account: ACCOUNT, id: sara.id, isMain: false, isKids: false }));
    s.clock.now += MIN;
    s.person.follows = false;
    s.person.play(9, 1200, s.clock.now);
    s.person.save(1, "Dune", s.clock.now);
    return { ...s, main, sara };
  }

  it("this tab captures nothing into its profile and saves nothing: Sara's state never goes into main", async () => {
    const { controller, putio } = await switchedInAnotherTab();
    await controller.saveIfChanged();
    await controller.refresh({ force: true });
    expect(putio.uploads).toEqual([]);
    expect(putio.named("Amir")?.watch.positions["9"]).toBeUndefined();
    expect(titlesOf(putio.named("Amir"))).toEqual([]);
  });

  it("a read of put.io doesn't write main's changes over the person either", async () => {
    const { controller, putio, person, main } = await switchedInAnotherTab();
    const changed = { ...putio.named("Amir")!, myList: [{ title: { tmdbID: 2, kind: "movie" as const, title: "Alien" }, at: t0 + 2 * MIN, removed: false }], updatedAt: t0 + 2 * MIN };
    putio.put(changed);
    const writes = person.writes.length;
    await controller.refresh({ force: true });
    expect(person.writes).toHaveLength(writes);
    expect(savedTitles(person.state.myList).map((t) => t.title)).toEqual(["Dune"]);
    expect(main.id).toBe(changed.id);
  });

  it("a profile changed elsewhere brings its ratings in; the newer entry wins per title", async () => {
    const s = setup();
    const main = profile("Amir", { isMain: true });
    s.putio.put(main);
    s.kv.write(activeProfileKey(ACCOUNT), main.id);
    s.kv.write(APPLIED_KEY, JSON.stringify({ account: ACCOUNT, id: main.id, isMain: true, isKids: false }));
    await s.controller.start();
    s.person.state.ratings = { "m:1": { value: 9, at: t0 + 5 * MIN }, "m:3": { value: 2, at: t0 - MIN } };
    s.putio.put({ ...main, ratings: { "m:1": { value: 5, at: t0 + MIN }, "m:2": { value: 7, at: t0 + MIN }, "m:3": { value: 6, at: t0 + MIN } }, updatedAt: t0 + 2 * MIN });
    await s.controller.refresh({ force: true });
    expect(s.person.state.ratings).toEqual({ "m:1": { value: 9, at: t0 + 5 * MIN }, "m:2": { value: 7, at: t0 + MIN }, "m:3": { value: 6, at: t0 + MIN } });
  });

  it("signed out in another tab: the person here isn't captured (the record is gone)", async () => {
    const { controller, putio, kv } = await switchedInAnotherTab();
    kv.write(APPLIED_KEY, null);
    await controller.saveIfChanged();
    expect(putio.uploads).toEqual([]);
  });

  it("the same profile still applied: saves go on as before", async () => {
    const s = setup();
    const main = profile("Amir", { isMain: true, icon: "popcorn" });
    s.putio.put(main);
    s.kv.write(activeProfileKey(ACCOUNT), main.id);
    s.kv.write(APPLIED_KEY, JSON.stringify({ account: ACCOUNT, id: main.id, isMain: true, isKids: false }));
    await s.controller.start();
    s.clock.now += MIN;
    s.person.save(949, "Heat", s.clock.now);
    await s.controller.saveIfChanged();
    expect(titlesOf(s.putio.named("Amir"))).toEqual(["Heat"]);
  });
});

describe("Kids", () => {
  it("deleting the last Kids profile clears the PIN, dated now; the active one → main", async () => {
    const s = setup();
    const main = profile("Amir", { isMain: true });
    const kid = { ...profile("Nika", { icon: "paw" }), kids: { birthYear: 2018, birthMonth: 6 } };
    s.putio.put(main);
    s.putio.put(kid);
    s.kv.write(activeProfileKey(ACCOUNT), kid.id);
    s.kv.write(APPLIED_KEY, JSON.stringify({ account: ACCOUNT, id: kid.id, isMain: false, isKids: true }));
    await s.controller.start();
    // Inside the Kids profile, no PIN yet: none can be set here.
    expect(await s.controller.setKidsPin("1234")).toBe(false);
    // Set on another device; read here, it opens the gate.
    s.putio.put({ ...main, kidsPin: { salt: "AAECAwQFBgcICQoLDA0ODw==", hash: "hp5sg1DFvrCsw5n7qsO2DSIEM4lrJqZHc00NjxWG4fo=", at: t0 }, updatedAt: t0 });
    await s.controller.refresh({ force: true });
    expect(await s.controller.checkKidsPin("1234")).toEqual({ kind: "correct" });
    expect(s.putio.named("Amir")?.kidsPin?.hash).not.toBe("");
    s.clock.now += MIN;
    expect(await s.controller.deleteProfile(kid.id)).toBe(true);
    const pin = s.putio.named("Amir")?.kidsPin;
    expect(pin && isClearedPin(pin)).toBe(true);
    expect(pin?.at).toBe(s.clock.now);
    expect(s.putio.named("Nika")).toBeUndefined();
    expect(s.controller.activeProfile()?.id).toBe(main.id);
    expect(s.controller.needsPicker()).toBe(true);
    expect(s.controller.activeKidsAge()).toBeUndefined();
  });

  it("deleting a Kids profile with resetsKidsPin false keeps the PIN", async () => {
    const s = setup();
    const main = profile("Amir", { isMain: true });
    const kid = { ...profile("Nika"), kids: { birthYear: 2018, birthMonth: 6 } };
    s.putio.put(main);
    s.putio.put(kid);
    await s.controller.start();
    await s.controller.setKidsPin("1234");
    await s.controller.deleteProfile(kid.id, { resetsKidsPin: false });
    expect(isClearedPin(s.putio.named("Amir")!.kidsPin!)).toBe(false);
    expect(await s.controller.deleteProfile(main.id)).toBe(false);
  });

  it("activeKidsAge: whole years from the birth month; a Kids profile not read yet counts as age 0", async () => {
    const s = setup();
    const kid = { ...profile("Nika"), kids: { birthYear: 2018, birthMonth: 6 } };
    s.putio.put(profile("Amir", { isMain: true }));
    s.putio.put(kid);
    s.kv.write(activeProfileKey(ACCOUNT), kid.id);
    s.kv.write(APPLIED_KEY, JSON.stringify({ account: ACCOUNT, id: kid.id, isMain: false, isKids: true }));
    // A page load: before put.io's account and copies are known, it fails closed.
    const controller = s.make();
    expect(controller.activeKidsAge()).toBe(0);
    expect(controller.view().kidsAge).toBe(0);
    await controller.start();
    expect(controller.activeKidsAge(new Date(2026, 5, 1).getTime())).toBe(8);
    expect(controller.activeKidsAge(new Date(2026, 4, 31).getTime())).toBe(7);
    // A Kids profile has no IMDb link.
    expect(s.person.state.settings.imdbWatchlist).toBeNull();
  });

  it("add and update: names checked, a Kids profile made and turned back", async () => {
    const s = setup();
    s.putio.put(profile("Amir", { isMain: true }));
    await s.controller.start();
    expect(await s.controller.add({ name: " ", icon: "star", takeHistory: false })).toEqual({ problem: "Give the profile a name." });
    expect(await s.controller.add({ name: "amir", icon: "star", takeHistory: false })).toEqual({ problem: "There's already a profile called Amir." });
    const { id } = await s.controller.add({ name: "Nika", icon: "paw", takeHistory: false, kids: { birthYear: 2019, birthMonth: 2 } });
    expect(s.putio.named("Nika")?.kids).toEqual({ birthYear: 2019, birthMonth: 2 });
    s.clock.now += MIN;
    expect(await s.controller.update(id!, { name: "Nik", kids: null })).toBe(true);
    expect(s.putio.named("Nik")?.kids).toBeUndefined();
    expect(await s.controller.update(id!, { name: "Amir" })).toBe(false);
  });
});

const fixtures = import.meta.glob<string>("./fixtures/*.json", { query: "?raw", import: "default", eager: true });
const fixture = (name: string) => fixtures[`./fixtures/${name}`]!.trim();
const MAIN_ID = "0b5f8a52-3c1e-4d7a-9f00-2a6c1b7e9d10";
/** PIN 0000 with salt bytes 0…15 (constraints' PBKDF2 check value). */
const PIN_0000 = "aS55LrsMVg+Dlele5It7ctBUzXJV2B2/FMilt+7ObRM=";
const KID_ID = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f00000002";

/** put.io with `main` (a fixture's text) and Nika (kid.json); `inKids`: Nika is the profile picked in this browser. */
async function withPin(mainFixture: string, options: { inKids?: boolean; start?: boolean } = {}) {
  const s = setup();
  s.putio.putText(MAIN_ID, fixture(mainFixture));
  s.putio.putText(KID_ID, fixture("kid.json"));
  if (options.inKids) {
    s.kv.write(activeProfileKey(ACCOUNT), KID_ID);
    s.kv.write(APPLIED_KEY, JSON.stringify({ account: ACCOUNT, id: KID_ID, isMain: false, isKids: true }));
  } else {
    s.kv.write(activeProfileKey(ACCOUNT), MAIN_ID);
    s.kv.write(APPLIED_KEY, JSON.stringify({ account: ACCOUNT, id: MAIN_ID, isMain: true, isKids: false }));
  }
  // A page load: the controller reads the applied record as it's made.
  s.controller.dispose();
  const controller = s.make();
  if (options.start ?? true) await controller.start();
  return { ...s, controller };
}

describe("the parent PIN", () => {
  it("checks native's PIN (main-pin.json: 1234)", async () => {
    const { controller } = await withPin("main-pin.json");
    expect(controller.kidsPinState()).toBe("set");
    expect(await controller.checkKidsPin("1234", t0)).toEqual({ kind: "correct" });
    expect(await controller.checkKidsPin("0000", t0)).toEqual({ kind: "wrong", triesLeft: 4 });
  });

  it("five wrong in a row lock it for 60 s, even for the right PIN; the lock survives a reload", async () => {
    const s = await withPin("main-pin.json");
    for (const left of [4, 3, 2, 1]) expect(await s.controller.checkKidsPin("0000", t0)).toEqual({ kind: "wrong", triesLeft: left });
    expect(await s.controller.checkKidsPin("0000", t0)).toEqual({ kind: "locked", seconds: 60 });
    expect(await s.controller.checkKidsPin("1234", t0 + 10_000)).toEqual({ kind: "locked", seconds: 50 });
    expect(s.make().kidsPinLockedSeconds(t0 + 30_000)).toBe(30);
    expect(s.controller.kidsPinLockedSeconds(t0 + 59_500)).toBe(1);
    expect(await s.controller.checkKidsPin("1234", t0 + 61_000)).toEqual({ kind: "correct" });
    expect(s.controller.kidsPinLockedSeconds(t0 + 61_000)).toBeUndefined();
  });

  it("the clock moved back during a lock: a lock further ahead than 60 s is none, and tries count again", async () => {
    const s = await withPin("main-pin.json");
    for (let i = 0; i < 5; i++) await s.controller.checkKidsPin("0000", t0);
    expect(s.controller.kidsPinLockedSeconds(t0)).toBe(60);
    const back = t0 - 10 * MIN;
    expect(s.controller.kidsPinLockedSeconds(back)).toBeUndefined();
    expect(await s.controller.checkKidsPin("0000", back)).toEqual({ kind: "wrong", triesLeft: 4 });
    expect(await s.controller.checkKidsPin("1234", back)).toEqual({ kind: "correct" });
  });

  it("kidsPinState: notRead before the profiles are read, notSet with a cleared PIN, set with one this build can't read", async () => {
    const cleared = await withPin("main-pin-cleared.json", { start: false });
    expect(cleared.controller.kidsPinState()).toBe("notRead");
    expect(await cleared.controller.checkKidsPin("1234", t0)).toEqual({ kind: "noPin" });
    await cleared.controller.start();
    expect(cleared.controller.kidsPinState()).toBe("notSet");

    memoryLocalStorage();
    const s = setup();
    const unreadable = JSON.parse(fixture("main-pin.json"));
    unreadable.kidsPin = { salt: 7, hash: [], at: "soon" };
    s.putio.putText(MAIN_ID, JSON.stringify(unreadable));
    await s.controller.start();
    expect(s.controller.activeProfile()?.unreadKidsPin).toBeDefined();
    expect(s.controller.kidsPinState()).toBe("set");
    // A PIN that can't be read matches nothing, and the tries count: only a new PIN from another device goes on.
    for (const left of [4, 3, 2, 1]) expect(await s.controller.checkKidsPin("1234", t0)).toEqual({ kind: "wrong", triesLeft: left });
    expect(await s.controller.checkKidsPin("1234", t0)).toEqual({ kind: "locked", seconds: 60 });
  });

  it("no PIN set: no digits pass and none count as wrong tries", async () => {
    const s = await withPin("main-pin-cleared.json");
    for (const pin of ["0000", "1234", "9999", "5555", "1111", "2222"]) expect(await s.controller.checkKidsPin(pin, t0)).toEqual({ kind: "noPin" });
    expect(s.controller.kidsPinLockedSeconds(t0)).toBeUndefined();
    expect(JSON.parse(localStorage.getItem("pc.kids.pinAttempts.v1") ?? "null")?.wrongInARow ?? 0).toBe(0);
  });

  it("a PIN changed on another device works here once put.io is read again; the old one no longer does", async () => {
    const s = await withPin("main-pin.json", { inKids: true });
    const elsewhere = { ...s.putio.named("amir")!, kidsPin: { salt: "AAECAwQFBgcICQoLDA0ODw==", hash: PIN_0000, at: t0 + MIN }, updatedAt: t0 + MIN };
    s.putio.put(elsewhere);
    // Not read yet: the old PIN still is the one here.
    expect(await s.controller.checkKidsPin("0000")).toMatchObject({ kind: "wrong" });
    await s.controller.refresh({ force: true });
    expect(await s.controller.checkKidsPin("1234")).toMatchObject({ kind: "wrong" });
    expect(await s.controller.checkKidsPin("0000")).toEqual({ kind: "correct" });
    expect(s.controller.kidsLocked()).toBe(false);
  });

  it("a PIN cleared on another device (its last Kids profile deleted) is cleared here too", async () => {
    const s = await withPin("main-pin.json");
    s.putio.put({ ...s.putio.named("amir")!, kidsPin: { salt: "", hash: "", at: t0 + MIN }, updatedAt: t0 + MIN });
    await s.controller.refresh({ force: true });
    expect(s.controller.kidsPinState()).toBe("notSet");
  });

  it("deletingNeedsNewKidsPin: only for a Kids profile with another Kids profile left", async () => {
    const s = await withPin("main-pin.json");
    expect(s.controller.deletingNeedsNewKidsPin(KID_ID)).toBe(false);
    expect(s.controller.deletingNeedsNewKidsPin(MAIN_ID)).toBe(false);
    const { id: mia } = await s.controller.add({ name: "Mia", icon: "star", takeHistory: false, kids: { birthYear: 2019, birthMonth: 3 } });
    const { id: sam } = await s.controller.add({ name: "Sam", icon: "film", takeHistory: false });
    expect(s.controller.deletingNeedsNewKidsPin(KID_ID)).toBe(true);
    expect(s.controller.deletingNeedsNewKidsPin(mia!)).toBe(true);
    expect(s.controller.deletingNeedsNewKidsPin(sam!)).toBe(false);
    // The editor sets a new PIN first, then deletes keeping it.
    expect(await s.controller.setKidsPin("5678")).toBe(true);
    expect(await s.controller.deleteProfile(KID_ID, { resetsKidsPin: false })).toBe(true);
    expect(await s.controller.checkKidsPin("5678")).toEqual({ kind: "correct" });
    expect(await s.controller.checkKidsPin("1234")).not.toEqual({ kind: "correct" });
    // The last Kids profile: the PIN is reset everywhere, and the next Kids profile asks for a new one.
    expect(await s.controller.deleteProfile(mia!)).toBe(true);
    expect(s.controller.kidsPinState()).toBe("notSet");
    expect(isClearedPin(s.putio.named("amir")!.kidsPin!)).toBe(true);
    expect(await s.controller.checkKidsPin("5678")).toEqual({ kind: "noPin" });
  });
});

describe("a Kids profile can't be left without the PIN", () => {
  it("picking another profile, deleting, editing, adding, a new PIN and signing out are refused while it's locked", async () => {
    const s = await withPin("main-pin.json", { inKids: true });
    const { controller } = s;
    expect(controller.activeKidsAge()).toBeDefined();
    expect(controller.kidsLocked()).toBe(true);
    s.putio.uploads = [];
    // Refused, and said so: not taken for a switch that happened.
    expect(await controller.pick(MAIN_ID)).toBe(PIN_NEEDED);
    expect(controller.activeProfile()?.id).toBe(KID_ID);
    expect(await controller.deleteProfile(KID_ID)).toBe(false);
    expect(await controller.update(KID_ID, { kids: null })).toBe(false);
    expect(await controller.update(KID_ID, { name: "Nika!" })).toBe(false);
    expect((await controller.add({ name: "Mia", icon: "star", takeHistory: false })).id).toBeUndefined();
    expect(await controller.setKidsPin("0000")).toBe(false);
    expect(await controller.leave()).toBe(false);
    expect(controller.account).toBe(ACCOUNT);
    expect(s.person.clears).toBe(0);
    expect(s.putio.uploads).toEqual([]);
    expect(s.putio.named("Nika")?.kids).toEqual({ birthYear: 2018, birthMonth: 6 });
    // Staying in it needs no PIN.
    expect(await controller.pick(KID_ID)).toBeUndefined();
    expect(controller.activeProfile()?.id).toBe(KID_ID);
  });

  it("a wrong PIN doesn't open it; the right one does, until it's locked again", async () => {
    const s = await withPin("main-pin.json", { inKids: true });
    await s.controller.checkKidsPin("0000");
    expect(s.controller.kidsLocked()).toBe(true);
    expect(await s.controller.checkKidsPin("1234")).toEqual({ kind: "correct" });
    expect(s.controller.kidsLocked()).toBe(false);
    s.controller.relockKids();
    expect(s.controller.kidsLocked()).toBe(true);
    await s.controller.pick(MAIN_ID);
    expect(s.controller.activeProfile()?.id).toBe(KID_ID);
    await s.controller.checkKidsPin("1234");
    await s.controller.pick(MAIN_ID);
    expect(s.controller.activeProfile()?.id).toBe(MAIN_ID);
    expect(s.controller.activeKidsAge()).toBeUndefined();
  });

  it("locking again tells the listeners (an open PIN gate closes), only when it was open", async () => {
    const s = await withPin("main-pin.json", { inKids: true });
    const listener = vi.fn();
    s.controller.subscribe(listener);
    s.controller.relockKids();
    expect(listener).not.toHaveBeenCalled();
    await s.controller.checkKidsPin("1234");
    listener.mockClear();
    s.controller.relockKids();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(s.controller.kidsLocked()).toBe(true);
  });

  it("picking a Kids profile never asks; going into another Kids profile locks it again", async () => {
    const s = await withPin("main-pin.json");
    const { id: mia } = await s.controller.add({ name: "Mia", icon: "star", takeHistory: false, kids: { birthYear: 2019, birthMonth: 3 } });
    expect(s.controller.kidsLocked()).toBe(false);
    await s.controller.pick(KID_ID);
    expect(s.controller.activeProfile()?.id).toBe(KID_ID);
    expect(s.controller.kidsLocked()).toBe(true);
    await s.controller.checkKidsPin("1234");
    await s.controller.pick(mia!);
    expect(s.controller.activeProfile()?.id).toBe(mia);
    expect(s.controller.kidsLocked()).toBe(true);
    await s.controller.pick(MAIN_ID);
    expect(s.controller.activeProfile()?.id).toBe(mia);
  });

  it("the PIN typed while a page load is still starting stays: the same Kids profile applied again doesn't lock it", async () => {
    const first = await withPin("main-pin.json", { inKids: true });
    first.controller.dispose();
    // A reload: the browser's copies have main (and its PIN) before put.io is read again.
    const controller = first.make();
    expect(controller.kidsLocked()).toBe(true);
    expect(await controller.checkKidsPin("1234")).toEqual({ kind: "correct" });
    expect(controller.kidsLocked()).toBe(false);
    await controller.start();
    expect(controller.activeProfile()?.id).toBe(KID_ID);
    expect(controller.kidsLocked()).toBe(false);
  });

  it("a page load into a Kids profile is locked before put.io is read (fails closed)", async () => {
    const s = await withPin("main-pin.json", { inKids: true, start: false });
    expect(s.controller.kidsLocked()).toBe(true);
    expect(await s.controller.leave()).toBe(false);
    expect(s.person.clears).toBe(0);
  });

  it("no PIN set in the Kids profile: none can be set from inside it; one made on another device opens it once read", async () => {
    const s = await withPin("main-pin-cleared.json", { inKids: true });
    expect(s.controller.kidsPinState()).toBe("notSet");
    expect(await s.controller.setKidsPin("4321")).toBe(false);
    expect(s.controller.kidsLocked()).toBe(true);
    // Made on another device after the clear (main-pin-cleared.json clears at t0 + 50 s).
    s.putio.put({ ...s.putio.named("amir")!, kidsPin: { salt: "AAECAwQFBgcICQoLDA0ODw==", hash: PIN_0000, at: t0 + MIN }, updatedAt: t0 + MIN });
    await s.controller.refresh({ force: true });
    expect(s.controller.kidsPinState()).toBe("set");
    expect(await s.controller.checkKidsPin("0000")).toEqual({ kind: "correct" });
    expect(s.controller.kidsLocked()).toBe(false);
  });

  it("signing out after the PIN, or because put.io dropped the sign-in, goes ahead", async () => {
    const s = await withPin("main-pin.json", { inKids: true });
    await s.controller.checkKidsPin("1234");
    expect(await s.controller.leave()).toBe(true);
    expect(s.controller.account).toBeUndefined();

    memoryLocalStorage();
    const r = await withPin("main-pin.json", { inKids: true });
    expect(await r.controller.leave({ force: true })).toBe(true);
    expect(r.person.clears).toBe(1);
  });

  it("outside a Kids profile nothing is locked", async () => {
    const s = await withPin("main-pin.json");
    expect(s.controller.kidsLocked()).toBe(false);
    expect(await s.controller.update(KID_ID, { kids: null })).toBe(true);
    expect(s.putio.named("Nika")?.kids).toBeUndefined();
  });
});

describe("sign-out and account changes", () => {
  it("leave saves once, then forgets the account's copies, pick, held history and the person", async () => {
    const s = setup();
    const main = profile("Amir", { isMain: true });
    const sara = profile("Sara");
    s.putio.put(main);
    s.putio.put(sara);
    s.kv.write(activeProfileKey(ACCOUNT), sara.id);
    s.kv.write(APPLIED_KEY, JSON.stringify({ account: ACCOUNT, id: sara.id, isMain: false, isKids: false }));
    await s.controller.start();
    s.putio.uploads = [];
    s.person.play(9, 700, s.clock.now);
    await s.controller.leave();
    expect(s.putio.uploads).toHaveLength(1);
    expect(s.putio.named("Sara")?.watch.positions["9"]).toMatchObject({ seconds: 700 });
    expect([...s.kv.data.keys()].filter((k) => k.startsWith("pc.profiles.") || k.startsWith("pc.profile."))).toEqual([]);
    expect(s.person.clears).toBe(1);
    expect(s.controller.account).toBeUndefined();
    expect(s.controller.activeProfile()).toBeUndefined();
    // The profiles stay in put.io.
    expect(s.putio.profiles()).toHaveLength(2);
    // Nothing starts again for it (the tab coming back while signing out).
    await s.controller.refresh({ force: true });
    await s.controller.start();
    expect(s.controller.account).toBeUndefined();
    expect(s.person.writes).toHaveLength(1);
  });

  it("leaving as another profile resets to main's copy (native resetToMainOrDefaults); as main, the person stays main", async () => {
    const s = setup();
    const main = profile("Amir", { isMain: true });
    const sara = profile("Sara");
    s.putio.put(main);
    s.putio.put(sara);
    s.kv.write(activeProfileKey(ACCOUNT), sara.id);
    s.kv.write(APPLIED_KEY, JSON.stringify({ account: ACCOUNT, id: sara.id, isMain: false, isKids: false }));
    await s.controller.start();
    await s.controller.leave();
    expect(s.person.clearedWith).toEqual(["profile:Amir"]);

    memoryLocalStorage();
    const m = setup();
    m.putio.put(profile("Amir", { isMain: true }));
    await m.controller.start();
    await m.controller.leave();
    expect(m.person.clearedWith).toEqual(["current"]);
  });

  it("a read while signing out doesn't start the account again", async () => {
    const s = setup();
    s.putio.put(profile("Amir", { isMain: true }));
    await s.controller.start();
    let release!: () => void;
    s.sendPending.mockImplementationOnce(() => new Promise<void>((resolve) => { release = resolve; }));
    s.person.play(9, 700, s.clock.now);
    const leaving = s.controller.leave();
    await s.controller.refresh({ force: true });
    await s.controller.start();
    release();
    await leaving;
    expect(s.controller.account).toBeUndefined();
    expect([...s.kv.data.keys()].filter((k) => k.startsWith("pc.profiles.") || k.startsWith("pc.profile.applied"))).toEqual([]);
  });

  it("leave keeps only the deleted-here memory (30 days): main's unsent positions go too; it gives up on put.io after 5 s", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const s = setup();
      const main = profile("Amir", { isMain: true });
      const sara = profile("Sara");
      s.putio.put(main);
      s.putio.put(sara);
      s.kv.write(activeProfileKey(ACCOUNT), main.id);
      s.kv.write(APPLIED_KEY, JSON.stringify({ account: ACCOUNT, id: main.id, isMain: true, isKids: false }));
      await s.controller.start();
      await s.controller.deleteProfile(sara.id);
      s.person.play(9, 700, s.clock.now);
      s.clock.sendFails = true;
      s.putio.uploadGate = new Promise(() => {});
      const leaving = s.controller.leave();
      await vi.advanceTimersByTimeAsync(LEAVE_SEND_MS);
      await leaving;
      const left = [...s.kv.data.keys()].filter((k) => k.startsWith("pc.profiles.") || k.startsWith("pc.profile."));
      expect(left).toEqual([profilesKey(ACCOUNT)]);
      expect(JSON.parse(s.kv.read(profilesKey(ACCOUNT))!)).toMatchObject({ profiles: [], deleted: { [sara.id]: s.clock.now } });
      expect(s.person.clears).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("after signing out, the next account's first main has none of the last person's IMDb link or settings", async () => {
    const s = setup();
    s.person.state.settings = { ...defaultSettings, audioLanguage: "fr", subtitleLanguages: ["fr"], subtitleLanguage: "fr", imdbWatchlist: LINK, makeRoom: false };
    await s.controller.start();
    expect(s.putio.named("Amir")?.imdbLink).toBe(LINK);
    await s.controller.leave();
    // Another account signs in, in the same browser.
    s.putio.info = { username: "Bob", user_id: 7 } as PutioAccount;
    s.putio.files.clear();
    const next = s.make();
    await next.start();
    const bob = s.putio.named("Bob");
    expect(bob?.imdbLink).toBeUndefined();
    expect(bob?.settings).toEqual(defaultPersonalSettings);
    expect(s.person.state.settings).toMatchObject({ imdbWatchlist: null, audioLanguage: null, subtitleLanguages: [], makeRoom: false });
  });

  it("a browser holding another account's other profile starts clean for this account", async () => {
    const s = setup();
    s.kv.write(APPLIED_KEY, JSON.stringify({ account: "7", id: "x", isMain: false, isKids: true }));
    s.person.save(949, "Heat", t0);
    await s.controller.start();
    expect(s.person.clears).toBe(1);
    // Another account's profile: nothing of its watch state stays, not even its media servers' (native: the defaults).
    expect(s.person.clearedWith).toEqual(["none"]);
    const main = s.putio.named("Amir");
    expect(titlesOf(main)).toEqual([]);
    expect(s.controller.activeKidsAge()).toBeUndefined();
  });

  it("main's record from another account clears the ratings (they never move between accounts)", async () => {
    const s = setup();
    s.kv.write(APPLIED_KEY, JSON.stringify({ account: "7", id: "x", isMain: true, isKids: false }));
    rate("m:949", 8, t0);
    await s.controller.start();
    expect(ratingFor("m:949")).toBeUndefined();
  });

  it("a controller let go (signed out, another account) does nothing more", async () => {
    const s = setup();
    s.putio.put(profile("Amir", { isMain: true }));
    const started = s.controller.start();
    s.controller.dispose();
    await started;
    expect(s.person.writes).toEqual([]);
    s.person.play(9, 700, s.clock.now);
    await s.controller.saveIfChanged();
    expect(s.putio.uploads).toEqual([]);
  });
});
