import { describe, expect, it, vi } from "vitest";
import { memoryKeyValue, type KeyValue } from "./keyValue";
import { decodeProfile, defaultPersonalSettings, encodeProfile, newProfile, type KidsPinRecord, type Profile, type ProfileIconName } from "./profileFile";
import { ProfileGone } from "./profileStore";
import { DELETED_FOR_MS, demotedMains, Profiles, READ_PROBLEM, SAVE_PROBLEM, sortProfiles, type ProfileStoreLike } from "./profiles";

const t0 = 1_800_000_000_000;
const DAY = 86_400_000;

type Op = "listing" | "save" | "delete";

/** put.io's profiles folder in memory: one file per profile (as text), one photo per profile. */
class FakeStore implements ProfileStoreLike {
  files = new Map<string, string>();
  photoFiles = new Map<string, Blob>();
  unreadable = new Set<string>();
  fails = false;
  calls: string[] = [];
  /** An operation waits for its gate (the listing is taken first, then answered). */
  gates: Partial<Record<Op, Promise<void>>> = {};

  private check(call: string) {
    this.calls.push(call);
    if (this.fails) throw new Error("put.io is unreachable");
  }
  async listing() {
    this.check("listing");
    const result = { profiles: [...this.files.values()].map(decodeProfile), unreadable: new Set(this.unreadable) };
    await this.gates.listing;
    return result;
  }
  async save(profile: Profile, options: { mustExist?: boolean } = {}) {
    this.check(`save ${profile.name}`);
    if (options.mustExist && !this.files.has(profile.id)) throw new ProfileGone();
    await this.gates.save;
    this.files.set(profile.id, encodeProfile(profile));
  }
  async savePhoto(id: string, jpeg: Blob) {
    this.check(`savePhoto ${id}`);
    this.photoFiles.set(id, jpeg);
  }
  async photo(id: string) {
    this.check(`photo ${id}`);
    return this.photoFiles.get(id);
  }
  async deletePhoto(id: string) {
    this.check(`deletePhoto ${id}`);
    this.photoFiles.delete(id);
  }
  async delete(id: string) {
    this.check(`delete ${id}`);
    await this.gates.delete;
    this.files.delete(id);
    this.photoFiles.delete(id);
  }
  /** As another device: straight into put.io. */
  put(profile: Profile) { this.files.set(profile.id, encodeProfile(profile)); }
  list(): Profile[] { return [...this.files.values()].map(decodeProfile); }
  names(): string[] { return this.list().map((p) => p.name).sort(); }
  saves(): number { return this.calls.filter((c) => c.startsWith("save ")).length; }
}

function gate() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => { open = resolve; });
  return { promise, open };
}

const make = (name: string, options: { isMain?: boolean; icon?: ProfileIconName; now?: number } = {}) =>
  newProfile({ name, icon: options.icon ?? "film", isMain: options.isMain ?? false, settings: defaultPersonalSettings, now: options.now ?? t0 });

function device(store: FakeStore, kv: KeyValue = memoryKeyValue(), account = "me"): Profiles {
  const profiles = new Profiles({ kv });
  profiles.configure(account, store);
  return profiles;
}

/** A browser store that refuses values longer than `limit` (localStorage full). */
function limitedKeyValue(limit = Infinity) {
  const inner = memoryKeyValue();
  const kv = {
    limit,
    data: inner.data,
    read: inner.read,
    write: (key: string, value: string | null) => (value !== null && value.length > kv.limit ? false : inner.write(key, value)),
  };
  return kv;
}

/** Repeatable "random" numbers in [0, 1). */
function seeded(seed: number) {
  let x = seed;
  return () => {
    x = (x * 1_103_515_245 + 12_345) % 2_147_483_648;
    return x / 2_147_483_648;
  };
}

const names = (p: Profiles) => p.snapshot().all.map((x) => x.name);
const jpeg = (n: number) => new Blob([new Uint8Array([0xff, 0xd8, n])], { type: "image/jpeg" });

const pin1111: KidsPinRecord = { salt: "AAECAwQFBgcICQoLDA0ODw==", hash: "hp5sg1DFvrCsw5n7qsO2DSIEM4lrJqZHc00NjxWG4fo=", at: t0 };
const pin2222: KidsPinRecord = { salt: "AAECAwQFBgcICQoLDA0ODw==", hash: "aS55LrsMVg+Dlele5It7ctBUzXJV2B2/FMilt+7ObRM=", at: t0 + 30_000 };

describe("refresh", () => {
  it("the first one takes put.io's profiles, main first, and sends nothing", async () => {
    const store = new FakeStore();
    store.put(make("Sara", { now: t0 }));
    store.put(make("Me", { isMain: true, now: t0 + 1000 }));
    const here = device(store);
    expect(await here.refresh(t0)).toBe(true);
    expect(names(here)).toEqual(["Me", "Sara"]);
    expect(here.snapshot().problem).toBeUndefined();
    expect(store.saves()).toBe(0);
  });

  it("uploads a profile made here and never saved", async () => {
    const store = new FakeStore();
    const here = device(store);
    here.keep(make("Kid", { icon: "paw" }));
    expect(await here.refresh(t0)).toBe(true);
    expect(store.names()).toEqual(["Kid"]);
  });

  it("keeps a saved profile missing from one listing; two in a row drop it and call onForget", async () => {
    const store = new FakeStore();
    const here = device(store);
    const forgotten: string[] = [];
    here.onForget = (id) => forgotten.push(id);
    const sara = make("Sara", { icon: "star" });
    await here.add(sara);
    here.setActive(sara.id);
    store.files.delete(sara.id);
    expect(await here.refresh(t0)).toBe(true);
    expect(names(here)).toEqual(["Sara"]);
    expect(forgotten).toEqual([]);
    expect(await here.refresh(t0)).toBe(true);
    expect(names(here)).toEqual([]);
    expect(forgotten).toEqual([sara.id]);
    expect(here.snapshot().activeID).toBeUndefined();
  });

  it("a new copy arriving after one listing missed it resets the count, also across a reload", async () => {
    const store = new FakeStore();
    const kv = memoryKeyValue();
    const here = device(store, kv);
    const sara = make("Sara", { icon: "star" });
    await here.add(sara);
    store.files.delete(sara.id);
    await here.refresh(t0);
    store.put(sara);
    await here.refresh(t0);
    await here.refresh(t0);
    expect(names(here)).toEqual(["Sara"]);
    store.files.delete(sara.id);
    await here.refresh(t0);
    const reloaded = device(store, kv);
    expect(names(reloaded)).toEqual(["Sara"]);
    await reloaded.refresh(t0);
    expect(names(reloaded)).toEqual([]);
  });

  it("deletes again a profile deleted here that another device put back", async () => {
    const store = new FakeStore();
    const here = device(store);
    const sara = make("Sara", { icon: "star" });
    await here.add(sara);
    expect(await here.delete(sara.id, t0)).toBe(true);
    expect(names(here)).toEqual([]);
    expect(store.names()).toEqual([]);
    store.put(sara);
    expect(await here.refresh(t0)).toBe(true);
    expect(names(here)).toEqual([]);
    expect(store.names()).toEqual([]);
    // Saving it does nothing.
    expect(await here.save(sara, t0 + 120_000)).toBe(false);
    expect(names(here)).toEqual([]);
    expect(store.names()).toEqual([]);
  });

  it("remembers a deletion here for 30 days", async () => {
    const store = new FakeStore();
    const here = device(store);
    const sara = make("Sara", { icon: "star" });
    await here.add(sara);
    await here.delete(sara.id, t0);
    store.put(sara);
    expect(await here.refresh(t0 + 29 * DAY)).toBe(true);
    expect(names(here)).toEqual([]);
    store.put(sara);
    expect(await here.refresh(t0 + DELETED_FOR_MS + DAY)).toBe(true);
    expect(names(here)).toEqual(["Sara"]);
  });

  it("keeps the local copy of an unreadable id and doesn't upload it", async () => {
    const store = new FakeStore();
    const here = device(store);
    const sara = make("Sara");
    await here.add(sara);
    store.files.delete(sara.id);
    store.unreadable.add(sara.id);
    const saves = store.saves();
    for (let i = 0; i < 3; i++) expect(await here.refresh(t0)).toBe(true);
    expect(names(here)).toEqual(["Sara"]);
    expect(store.saves()).toBe(saves);
    expect(here.snapshot().unreadable.has(sara.id)).toBe(true);
  });

  it("uploads main again when it's missing, never drops it", async () => {
    const store = new FakeStore();
    const here = device(store);
    const me = make("Me", { isMain: true, icon: "popcorn" });
    await here.add(me);
    for (let i = 0; i < 2; i++) {
      store.files.delete(me.id);
      expect(await here.refresh(t0)).toBe(true);
      expect(names(here)).toEqual(["Me"]);
      expect(store.names()).toEqual(["Me"]);
    }
  });

  it("two mains: the earlier stays main, the other is ordinary with updatedAt bumped and uploaded; its newer PIN moves", async () => {
    const store = new FakeStore();
    const here = device(store);
    const first = { ...make("Me", { isMain: true, icon: "popcorn" }), kidsPin: pin1111 };
    const second = { ...make("Me too", { isMain: true, icon: "popcorn", now: t0 + 1000 }), kidsPin: pin2222 };
    second.watch.positions["5"] = { seconds: 700, at: t0, source: "device", pending: false };
    await here.add(first, t0);
    await here.add(second, t0 + 1000);
    expect(await here.refresh(t0 + 5000)).toBe(true);
    const all = here.snapshot().all;
    expect(all.filter((p) => p.isMain).map((p) => p.id)).toEqual([first.id]);
    expect(all[0].kidsPin).toEqual(pin2222);
    const demoted = all.find((p) => p.id === second.id)!;
    expect(demoted.isMain).toBe(false);
    expect(demoted.kidsPin).toBeUndefined();
    expect(demoted.updatedAt).toBe(t0 + 5000);
    const listed = store.list();
    expect(listed.filter((p) => p.isMain).map((p) => p.id)).toEqual([first.id]);
    expect(listed.find((p) => p.id === first.id)!.kidsPin).toEqual(pin2222);
    expect(listed.find((p) => p.id === second.id)!.kidsPin).toBeUndefined();
    expect(listed.find((p) => p.id === second.id)!.watch.positions["5"].seconds).toBe(700);
  });

  it("two devices that each made a main agree on the earlier one", async () => {
    const store = new FakeStore();
    const a = device(store);
    const b = device(store);
    const first = make("Me", { isMain: true });
    const second = make("Me too", { isMain: true, now: t0 + 1000 });
    await a.add(first, t0);
    await b.add(second, t0 + 1000);
    expect(await a.refresh(t0 + 5000)).toBe(true);
    expect(await b.refresh(t0 + 5000)).toBe(true);
    expect(await a.refresh(t0 + 6000)).toBe(true);
    for (const d of [a, b]) {
      expect(d.snapshot().all.filter((p) => p.isMain).map((p) => p.id)).toEqual([first.id]);
      expect(d.snapshot().all).toHaveLength(2);
    }
    expect(store.list().filter((p) => p.isMain).map((p) => p.id)).toEqual([first.id]);
  });

  it("a save while put.io is read isn't dropped by that listing", async () => {
    const store = new FakeStore();
    const here = device(store);
    await here.add(make("Me", { isMain: true }));
    const g = gate();
    store.gates.listing = g.promise;
    const refreshing = here.refresh(t0);
    await Promise.resolve();
    delete store.gates.listing;
    await here.add(make("Kid", { icon: "paw" }));
    g.open();
    expect(await refreshing).toBe(true);
    expect(names(here)).toEqual(["Me", "Kid"]);
    // Kept as it is: the listing is older than the save, so it isn't sent again either.
    expect(store.calls.filter((c) => c === "save Kid")).toHaveLength(1);
    expect(await here.refresh(t0)).toBe(true);
    expect(await here.refresh(t0)).toBe(true);
    expect(names(here)).toEqual(["Me", "Kid"]);
  });

  it("runs one at a time: a call during one gets its answer", async () => {
    const store = new FakeStore();
    const here = device(store);
    const g = gate();
    store.gates.listing = g.promise;
    const first = here.refresh(t0);
    const second = here.refresh(t0);
    g.open();
    expect(await Promise.all([first, second])).toEqual([true, true]);
    expect(store.calls.filter((c) => c === "listing")).toHaveLength(1);
  });

  it("shows READ_PROBLEM until put.io answers again", async () => {
    const store = new FakeStore();
    const here = device(store);
    store.fails = true;
    expect(await here.refresh(t0)).toBe(false);
    expect(here.snapshot().problem).toBe(READ_PROBLEM);
    store.fails = false;
    expect(await here.refresh(t0)).toBe(true);
    expect(here.snapshot().problem).toBeUndefined();
  });

  it("sends a field newer here once, even when put.io's copy is newer", async () => {
    const store = new FakeStore();
    const here = device(store);
    const sara = make("Sara", { icon: "star" });
    await here.add(sara);
    const there = device(store);
    await there.refresh(t0);
    store.fails = true;
    await here.save({ ...sara, name: "Sara K", identityAt: t0 + 60_000 }, t0 + 60_000);
    store.fails = false;
    const elsewhere = there.snapshot().all[0];
    await there.save({ ...elsewhere, settings: { ...elsewhere.settings, autoPlayNextEpisode: false }, settingsAt: t0 + 120_000 }, t0 + 120_000);
    expect(await here.refresh(t0 + 180_000)).toBe(true);
    const stored = store.list()[0];
    expect(stored.name).toBe("Sara K");
    expect(stored.settings.autoPlayNextEpisode).toBe(false);
    const saves = store.saves();
    await here.refresh(t0 + 240_000);
    await here.refresh(t0 + 300_000);
    expect(store.saves()).toBe(saves);
  });
});

describe("save", () => {
  it("a local edit doesn't bring back a profile deleted elsewhere; one never sent is still sent", async () => {
    const store = new FakeStore();
    const here = device(store);
    const sara = make("Sara", { icon: "star" });
    await here.add(sara);
    here.setActive(sara.id);
    store.files.delete(sara.id);
    here.keep({ ...here.snapshot().all[0], name: "Sara K", identityAt: t0 + 60_000, updatedAt: t0 + 60_000 });
    expect(await here.refresh(t0)).toBe(true);
    expect(names(here)).toEqual([]);
    expect(here.snapshot().activeID).toBeUndefined();
    expect(store.names()).toEqual([]);

    const kid = make("Kid", { icon: "paw" });
    await here.add(kid);
    store.files.delete(kid.id);
    expect(await here.save({ ...kid, name: "Kid K" }, t0 + 70_000)).toBe(false);
    expect(names(here)).toEqual([]);
    expect(store.names()).toEqual([]);

    store.fails = true;
    await here.add(make("Sam", { icon: "moon" }));
    store.fails = false;
    expect(await here.refresh(t0)).toBe(true);
    expect(store.names()).toEqual(["Sam"]);
  });

  it("of a profile another device deleted drops it here and clears activeID", async () => {
    const store = new FakeStore();
    const here = device(store);
    const forgotten: string[] = [];
    here.onForget = (id) => forgotten.push(id);
    const kid = make("Kid", { icon: "paw" });
    await here.add(kid);
    here.setActive(kid.id);
    store.files.delete(kid.id);
    expect(await here.save({ ...kid, name: "Kid K", identityAt: t0 + 70_000 }, t0 + 70_000)).toBe(false);
    expect(names(here)).toEqual([]);
    expect(here.snapshot().activeID).toBeUndefined();
    expect(store.names()).toEqual([]);
    expect(forgotten).toEqual([kid.id]);
  });

  it("while put.io fails: false, SAVE_PROBLEM, kept here; the next refresh uploads it", async () => {
    const store = new FakeStore();
    const here = device(store);
    const sara = make("Sara", { icon: "star" });
    await here.add(sara);
    store.fails = true;
    expect(await here.save({ ...sara, name: "Sara K", identityAt: t0 + 60_000 }, t0 + 60_000)).toBe(false);
    expect(here.snapshot().problem).toBe(SAVE_PROBLEM);
    expect(names(here)).toEqual(["Sara K"]);
    store.fails = false;
    expect(await here.refresh(t0 + 120_000)).toBe(true);
    expect(store.names()).toEqual(["Sara K"]);
    expect(here.snapshot().problem).toBeUndefined();
  });

  it("a profile added offline is in the browser after a reload and sent by its refresh", async () => {
    const store = new FakeStore();
    const kv = memoryKeyValue();
    store.fails = true;
    const first = device(store, kv);
    await first.add(make("Kid", { icon: "paw" }));
    expect(first.snapshot().problem).toBe(SAVE_PROBLEM);
    store.fails = false;
    const second = device(store, kv);
    expect(names(second)).toEqual(["Kid"]);
    expect(await second.refresh(t0)).toBe(true);
    expect(store.names()).toEqual(["Kid"]);
    expect(second.snapshot().problem).toBeUndefined();
  });

  it("merges with the local copy: a newer part here isn't lost", async () => {
    const store = new FakeStore();
    const here = device(store);
    const sara = make("Sara");
    await here.add(sara);
    here.keep({ ...here.snapshot().all[0], settings: { ...sara.settings, oneTapGet: false }, settingsAt: t0 + 10_000 });
    await here.save({ ...sara, name: "Sara K", identityAt: t0 + 20_000 }, t0 + 20_000);
    const saved = store.list()[0];
    expect(saved.name).toBe("Sara K");
    expect(saved.settings.oneTapGet).toBe(false);
    expect(saved.updatedAt).toBe(t0 + 20_000);
  });
});

describe("delete", () => {
  it("of main is refused and deletes nothing", async () => {
    const store = new FakeStore();
    const here = device(store);
    const me = make("Me", { isMain: true });
    await here.add(me);
    expect(await here.delete(me.id, t0)).toBe(false);
    expect(names(here)).toEqual(["Me"]);
    expect(store.names()).toEqual(["Me"]);
    expect(store.calls.some((c) => c.startsWith("delete"))).toBe(false);
  });

  it("while put.io fails: false, the profile stays, SAVE_PROBLEM", async () => {
    const store = new FakeStore();
    const here = device(store);
    const sara = make("Sara");
    await here.add(sara);
    store.fails = true;
    expect(await here.delete(sara.id, t0)).toBe(false);
    expect(names(here)).toEqual(["Sara"]);
    expect(here.snapshot().problem).toBe(SAVE_PROBLEM);
    store.fails = false;
    expect(await here.refresh(t0)).toBe(true);
    expect(names(here)).toEqual(["Sara"]);
  });

  it("isn't undone by an upload on its way", async () => {
    const store = new FakeStore();
    const here = device(store);
    const sara = make("Sara", { icon: "star" });
    await here.add(sara);
    const g = gate();
    store.gates.save = g.promise;
    const saving = here.save({ ...sara, name: "Sara K", identityAt: t0 + 60_000 }, t0 + 60_000);
    await Promise.resolve();
    delete store.gates.save;
    expect(await here.delete(sara.id, t0)).toBe(true);
    expect(names(here)).toEqual([]);
    g.open();
    expect(await saving).toBe(false);
    expect(names(here)).toEqual([]);
    expect(store.names()).toEqual([]);
  });

  it("one the app didn't finish (another account meanwhile) is completed by the next refresh", async () => {
    const store = new FakeStore();
    const kv = memoryKeyValue();
    const sara = make("Sara", { icon: "star" });
    await device(store, kv).add(sara);
    const here = device(store, kv);
    const g = gate();
    store.gates.delete = g.promise;
    const deleting = here.delete(sara.id, t0);
    await Promise.resolve();
    here.configure("someone else", store);
    g.open();
    expect(await deleting).toBe(false);
    delete store.gates.delete;
    // A device that hadn't heard puts her back.
    store.put(sara);
    const again = device(store, kv);
    expect(names(again)).toEqual(["Sara"]);
    expect(await again.refresh(t0)).toBe(true);
    expect(names(again)).toEqual([]);
    expect(store.names()).toEqual([]);
    expect(names(device(store, kv))).toEqual([]);
  });
});

describe("names", () => {
  it("nameProblem", async () => {
    const store = new FakeStore();
    const here = device(store);
    const sara = make("Sara");
    await here.add(sara);
    expect(here.nameProblem("  ")).toBe("Give the profile a name.");
    expect(here.nameProblem("")).toBe("Give the profile a name.");
    expect(here.nameProblem("a".repeat(21))).toBe("Names can be up to 20 characters.");
    expect(here.nameProblem("a".repeat(20))).toBeUndefined();
    expect(here.nameProblem("sara")).toBe("There's already a profile called Sara.");
    expect(here.nameProblem(" SARA ")).toBe("There's already a profile called Sara.");
    expect(here.nameProblem("sara", sara.id)).toBeUndefined();
    expect(here.nameProblem("Sára")).toBeUndefined();
  });

  it("refuses Guest, the native apps' built-in profile", async () => {
    const here = device(new FakeStore());
    const taken = "Guest is built into the Apple apps. Pick another name.";
    for (const name of ["Guest", "guest", " GUEST "]) expect(here.nameProblem(name)).toBe(taken);
    expect(here.nameProblem("Guests")).toBeUndefined();
    const sara = make("Sara");
    await here.add(sara);
    expect(here.nameProblem("Guest", sara.id)).toBe(taken);
  });

  it("a Guest the native apps keep (main, a Kids profile) keeps its name; one they delete is asked for another", () => {
    const here: Profiles[] = [];
    const main = make("guest", { isMain: true });
    const kid = make("Guest");
    kid.kids = { birthYear: 2019, birthMonth: 5 };
    const old = make("Guest");
    for (const p of [main, kid, old]) {
      const one = device(new FakeStore());
      one.keep(p);
      here.push(one);
    }
    expect(here[0]!.nameProblem("guest", main.id)).toBeUndefined();
    expect(here[1]!.nameProblem("Guest", kid.id)).toBeUndefined();
    expect(here[2]!.nameProblem("Guest", old.id)).toBe("Guest is built into the Apple apps. Pick another name.");
    expect(here[2]!.nameProblem("Visitors", old.id)).toBeUndefined();
  });

  it("counts letters as people see them", () => {
    const here = new Profiles({ kv: memoryKeyValue() });
    expect(here.nameProblem("👩‍👩‍👧".repeat(20))).toBeUndefined();
    expect(here.nameProblem("é".repeat(21))).toBe("Names can be up to 20 characters.");
  });
});

describe("accounts and the pick", () => {
  it("keeps each account's copies apart in one browser", () => {
    const store = new FakeStore();
    const kv = memoryKeyValue();
    const profiles = new Profiles({ kv });
    profiles.configure("a", store);
    profiles.keep(make("Sara"));
    profiles.configure("b", store);
    expect(names(profiles)).toEqual([]);
    profiles.configure("a", store);
    expect(names(profiles)).toEqual(["Sara"]);
    profiles.configure(undefined, undefined);
    expect(names(profiles)).toEqual([]);
    expect([...kv.data.keys()]).toContain("pc.profiles.a.v1");
  });

  it("remembers the active profile per account", async () => {
    const store = new FakeStore();
    const kv = memoryKeyValue();
    const here = device(store, kv);
    const sara = make("Sara", { icon: "star" });
    await here.add(sara);
    expect(here.rememberedID()).toBeUndefined();
    here.setActive(sara.id);
    expect(here.snapshot().activeID).toBe(sara.id);
    expect(here.rememberedID()).toBe(sara.id);
    expect(kv.read("pc.profile.active.me")).toBe(sara.id);
    const reloaded = device(store, kv);
    expect(reloaded.rememberedID()).toBe(sara.id);
    expect(reloaded.snapshot().activeID).toBeUndefined();
    const other = device(store, kv, "other");
    await other.refresh(t0);
    expect(names(other)).toEqual(["Sara"]);
    expect(other.rememberedID()).toBeUndefined();
    await here.delete(sara.id, t0);
    expect(here.snapshot().activeID).toBeUndefined();
    expect(here.rememberedID()).toBeUndefined();
  });

  it("setActive ignores an unknown id; remember: false leaves the pick alone", async () => {
    const store = new FakeStore();
    const kv = memoryKeyValue();
    const here = device(store, kv);
    const me = make("Me", { isMain: true });
    const sara = make("Sara");
    await here.add(me);
    await here.add(sara);
    here.setActive("0b5f8a52-3c1e-4d7a-9f00-000000000000");
    expect(here.snapshot().activeID).toBeUndefined();
    here.setActive(sara.id);
    here.setActive(me.id, false);
    expect(here.snapshot().activeID).toBe(me.id);
    expect(here.rememberedID()).toBe(sara.id);
  });

  it("forgetAccount drops the account's copies, bookkeeping and pick from the browser", async () => {
    const store = new FakeStore();
    const kv = memoryKeyValue();
    const here = device(store, kv, "a");
    const sara = make("Sara");
    await here.add(sara);
    here.setActive(sara.id);
    const other = device(store, kv, "b");
    other.keep(make("Kid"));
    here.forgetAccount();
    expect(names(here)).toEqual([]);
    expect(kv.read("pc.profiles.a.v1")).toBeNull();
    expect(kv.read("pc.profile.active.a")).toBeNull();
    expect(kv.read("pc.profiles.b.v1")).not.toBeNull();
    expect(names(device(store, kv, "a"))).toEqual([]);
  });

  it("forgetAccount keeps the deletions made here (30 days), so a device that hadn't heard can't bring one back", async () => {
    const store = new FakeStore();
    const kv = memoryKeyValue();
    const here = device(store, kv, "a");
    const sara = make("Sara", { icon: "star" });
    const kid = make("Kid", { icon: "paw" });
    await here.add(sara);
    await here.add(kid);
    await here.delete(sara.id, t0);
    here.forgetAccount(t0 + DAY);
    expect(kv.read("pc.profile.active.a")).toBeNull();
    const back = device(store, kv, "a");
    expect(names(back)).toEqual([]);
    store.put(sara);
    expect(await back.refresh(t0 + 2 * DAY)).toBe(true);
    expect(names(back)).toEqual(["Kid"]);
    expect(store.names()).toEqual(["Kid"]);
    // Older than 30 days: nothing is kept.
    back.forgetAccount(t0 + DELETED_FOR_MS + DAY);
    expect(kv.read("pc.profiles.a.v1")).toBeNull();
  });

  it("a full browser store keeps the bookkeeping and the profiles put.io doesn't have yet", async () => {
    const store = new FakeStore();
    const kv = limitedKeyValue();
    const here = device(store, kv);
    const sara = { ...make("Sara", { icon: "star" }), recentSearches: ["x".repeat(5000)] };
    const kid = make("Kid", { icon: "paw" });
    const gone = make("Gone");
    await here.add(sara);
    await here.add(kid);
    await here.add(gone);
    await here.delete(gone.id, t0);
    store.fails = true;
    await here.add(make("Sam", { icon: "moon" }));
    store.fails = false;
    kv.limit = 4000;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    here.setActive(kid.id);
    here.keep({ ...here.snapshot().all.find((p) => p.name === "Kid")! });
    expect(warn).not.toHaveBeenCalled();

    const reloaded = device(store, kv);
    expect(names(reloaded)).toEqual(["Sam"]);
    store.put(gone);
    expect(await reloaded.refresh(t0)).toBe(true);
    expect(names(reloaded).sort()).toEqual(["Kid", "Sam", "Sara"]);
    expect(store.names()).toEqual(["Kid", "Sam", "Sara"]);

    // Not even that fits: said once, in the console only.
    kv.limit = 10;
    reloaded.keep({ ...reloaded.snapshot().all[0] });
    reloaded.keep({ ...reloaded.snapshot().all[0] });
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("an account name is made safe for a key", () => {
    const kv = memoryKeyValue();
    const profiles = new Profiles({ kv });
    profiles.configure("me@x.com/1", new FakeStore());
    profiles.keep(make("Sara"));
    expect([...kv.data.keys()]).toEqual(["pc.profiles.me_x.com_1.v1"]);
  });
});

describe("photos", () => {
  it("setPhoto uploads the photo before the profile, sets photoAt and identityAt; undefined deletes the .jpg", async () => {
    const store = new FakeStore();
    const here = device(store);
    const kid = make("Kid", { icon: "paw" });
    await here.add(kid);
    store.calls = [];
    const photo = jpeg(1);
    await here.setPhoto(kid.id, photo, t0 + 10_000.4);
    expect(store.calls).toEqual([`savePhoto ${kid.id}`, "save Kid"]);
    const mine = here.snapshot().all[0];
    expect(mine.picture.photoAt).toBe(t0 + 10_000);
    expect(mine.identityAt).toBe(t0 + 10_000);
    expect(here.snapshot().photos.get(kid.id)).toBe(photo);
    expect(store.photoFiles.get(kid.id)).toBe(photo);
    expect(store.list()[0].picture.photoAt).toBe(t0 + 10_000);

    const there = device(store);
    expect(await there.refresh(t0)).toBe(true);
    expect(there.snapshot().photos.get(kid.id)).toBe(photo);

    store.calls = [];
    await here.setPhoto(kid.id, undefined, t0 + 20_000);
    expect(store.calls).toEqual([`deletePhoto ${kid.id}`, "save Kid"]);
    expect(store.photoFiles.has(kid.id)).toBe(false);
    expect(here.snapshot().photos.has(kid.id)).toBe(false);
    expect(store.list()[0].picture.photoAt).toBeUndefined();
    expect(await there.refresh(t0)).toBe(true);
    expect(there.snapshot().photos.has(kid.id)).toBe(false);
  });

  it("a photo that failed to upload is sent by the next refresh, before the profile", async () => {
    const store = new FakeStore();
    const here = device(store);
    const kid = make("Kid", { icon: "paw" });
    await here.add(kid);
    const photo = jpeg(9);
    store.fails = true;
    await here.setPhoto(kid.id, photo, t0 + 10_000);
    expect(here.snapshot().problem).toBe(SAVE_PROBLEM);
    expect(here.snapshot().photos.get(kid.id)).toBe(photo);
    store.fails = false;
    // A save meanwhile doesn't send the owed photo blind, nor the profile pointing to it.
    const saves = store.saves();
    expect(await here.save(here.snapshot().all[0], t0 + 15_000)).toBe(false);
    expect(store.saves()).toBe(saves);
    store.calls = [];
    expect(await here.refresh(t0 + 20_000)).toBe(true);
    expect(store.calls.filter((c) => c !== "listing" && !c.startsWith("photo "))).toEqual([`savePhoto ${kid.id}`, "save Kid"]);
    expect(store.photoFiles.get(kid.id)).toBe(photo);
    expect(store.list()[0].picture.photoAt).toBe(t0 + 10_000);
  });

  it("an owed photo doesn't replace a newer one from another device", async () => {
    const store = new FakeStore();
    const here = device(store);
    const kid = make("Kid", { icon: "paw" });
    await here.add(kid);
    const there = device(store);
    await there.refresh(t0);
    const mine = jpeg(1), theirs = jpeg(2);
    store.fails = true;
    await here.setPhoto(kid.id, mine, t0 + 10_000);
    store.fails = false;
    await there.setPhoto(kid.id, theirs, t0 + 20_000);
    expect(await here.refresh(t0 + 30_000)).toBe(true);
    expect(here.snapshot().photos.get(kid.id)).toBe(theirs);
    expect(here.snapshot().all[0].picture.photoAt).toBe(t0 + 20_000);
    expect(store.photoFiles.get(kid.id)).toBe(theirs);
    expect(await here.refresh(t0 + 50_000)).toBe(true);
    expect(store.photoFiles.get(kid.id)).toBe(theirs);
  });

  it("an owed removal doesn't delete a newer photo from another device", async () => {
    const store = new FakeStore();
    const here = device(store);
    const kid = make("Kid", { icon: "paw" });
    await here.add(kid);
    await here.setPhoto(kid.id, jpeg(1), t0 + 5_000.9);
    const there = device(store);
    expect(await there.refresh(t0)).toBe(true);
    store.fails = true;
    await here.setPhoto(kid.id, undefined, t0 + 10_000.4);
    store.fails = false;
    const theirs = jpeg(2);
    await there.setPhoto(kid.id, theirs, t0 + 20_000.6);
    expect(await here.refresh(t0 + 30_000)).toBe(true);
    expect(here.snapshot().photos.get(kid.id)).toBe(theirs);
    expect(store.photoFiles.get(kid.id)).toBe(theirs);
    expect(store.list()[0].picture.photoAt).toBe(t0 + 20_001);
  });

  it("owed photos are sent whatever their date", async () => {
    const store = new FakeStore();
    const here = device(store);
    const kid = make("Kid", { icon: "paw" });
    await here.add(kid);
    const there = device(store);
    const random = seeded(7);
    let at = t0;
    for (let i = 0; i < 25; i++) {
      // Real clocks: sub-millisecond dates.
      at += 1000 + random() * 999_000;
      const photo = jpeg(i);
      store.fails = true;
      await here.setPhoto(kid.id, photo, at);
      store.fails = false;
      expect(await here.refresh(at + 1000)).toBe(true);
      expect(here.snapshot().photos.get(kid.id)).toBe(photo);
      expect(store.photoFiles.get(kid.id)).toBe(photo);
      expect(await there.refresh(at + 2000)).toBe(true);
      expect(there.snapshot().photos.get(kid.id)).toBe(photo);
    }
  });

  it("an owed photo lost on reload falls back to put.io's picture, keeping a name changed here", async () => {
    const store = new FakeStore();
    const kv = memoryKeyValue();
    const here = device(store, kv);
    const kid = make("Kid", { icon: "paw" });
    await here.add(kid);
    const first = jpeg(1);
    await here.setPhoto(kid.id, first, t0 + 5_000);
    store.fails = true;
    await here.setPhoto(kid.id, jpeg(2), t0 + 10_000);
    await here.save({ ...here.snapshot().all[0], name: "Kid K", identityAt: t0 + 12_000 }, t0 + 12_000);
    store.fails = false;
    const reloaded = device(store, kv);
    expect(await reloaded.refresh(t0 + 20_000)).toBe(true);
    expect(await reloaded.refresh(t0 + 30_000)).toBe(true);
    const stored = store.list()[0];
    expect(stored.name).toBe("Kid K");
    expect(stored.picture).toEqual({ icon: "paw", photoAt: t0 + 5_000 });
    expect(store.photoFiles.get(kid.id)).toBe(first);
    expect(reloaded.snapshot().all[0].picture.photoAt).toBe(t0 + 5_000);
    expect(reloaded.snapshot().photos.get(kid.id)).toBe(first);
  });

  it("an owed photo lost on reload with no copy in put.io leaves the icon", async () => {
    const store = new FakeStore();
    const kv = memoryKeyValue();
    store.fails = true;
    const here = device(store, kv);
    const kid = make("Kid", { icon: "paw" });
    await here.add(kid);
    await here.setPhoto(kid.id, jpeg(1), t0 + 10_000);
    store.fails = false;
    const reloaded = device(store, kv);
    expect(await reloaded.refresh(t0 + 20_000)).toBe(true);
    expect(store.list()[0].picture).toEqual({ icon: "paw" });
    expect(store.photoFiles.size).toBe(0);
    expect(reloaded.snapshot().all[0].picture).toEqual({ icon: "paw" });
  });
});

describe("snapshot", () => {
  it("bumps version and tells listeners on a change", () => {
    const here = device(new FakeStore());
    const listener = vi.fn();
    const stop = here.subscribe(listener);
    const before = here.snapshot();
    here.keep(make("Sara"));
    const after = here.snapshot();
    expect(after.version).toBeGreaterThan(before.version);
    expect(after).not.toBe(before);
    expect(listener).toHaveBeenCalled();
    stop();
    listener.mockClear();
    here.keep(make("Kid"));
    expect(listener).not.toHaveBeenCalled();
    expect(here.snapshot()).toBe(here.snapshot());
  });
});

describe("pure helpers", () => {
  it("demotedMains: all but the earliest main (then lowest id)", () => {
    const a = { ...make("A", { isMain: true, now: t0 }), id: "bbbbbbbb-0000-4000-8000-000000000000" };
    const b = { ...make("B", { isMain: true, now: t0 }), id: "aaaaaaaa-0000-4000-8000-000000000000" };
    const c = { ...make("C", { isMain: true, now: t0 - 1 }), id: "cccccccc-0000-4000-8000-000000000000" };
    const d = make("D");
    expect(demotedMains([a, b, d])).toEqual(new Set([a.id]));
    expect(demotedMains([a, b, c, d])).toEqual(new Set([a.id, b.id]));
    expect(demotedMains([d])).toEqual(new Set());
  });

  it("sortProfiles: main first, then createdAt, then name ignoring case", () => {
    const list = [make("zed", { now: t0 }), make("Amy", { now: t0 }), make("Old", { now: t0 - 5 }), make("Me", { isMain: true, now: t0 + 9 }), make("bob", { now: t0 })];
    expect(sortProfiles(list).map((p) => p.name)).toEqual(["Me", "Old", "Amy", "bob", "zed"]);
  });
});
