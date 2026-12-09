import { describe, expect, it } from "vitest";
import type { PutioFile } from "../../api/putio";
import { decodeProfile, defaultPersonalSettings, encodeProfile, newProfile } from "./profileFile";
import { isProfilesFolder, profileIDOf, ProfileGone, ProfileStore, PROFILES_FOLDER, type ProfilePutio } from "./profileStore";

type Stored = PutioFile & { data?: Uint8Array };

class FakePutio implements ProfilePutio {
  files = new Map<number, Stored>();
  trash = new Set<number>();
  calls: string[] = [];
  private nextID = 100;
  private clock = 0;

  add(name: string, parent: number, data?: string | Uint8Array, extra: Partial<PutioFile> = {}): Stored {
    const id = this.nextID++;
    const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
    const file: Stored = { id, name, parent_id: parent, file_type: data === undefined ? "FOLDER" : "FILE", updated_at: `2026-12-01T00:00:${String(this.clock++).padStart(2, "0")}`, data: bytes, ...extra };
    this.files.set(id, file);
    return file;
  }
  async list(parentID: number) {
    this.calls.push(`list ${parentID}`);
    return { files: [...this.files.values()].filter((f) => f.parent_id === parentID).map(({ data: _data, ...f }) => f) };
  }
  async createFolder(name: string, parentID: number) {
    this.calls.push(`createFolder ${name}`);
    const { data: _data, ...folder } = this.add(name, parentID);
    return folder;
  }
  async deleteFiles(ids: number[]) {
    this.calls.push(`delete ${ids.join(",")}`);
    for (const id of ids) { this.files.delete(id); this.trash.add(id); }
  }
  async deleteFromTrash(ids: number[]) {
    this.calls.push(`trash ${ids.join(",")}`);
    for (const id of ids) this.trash.delete(id);
  }
  async upload(body: Blob, name: string, parentID: number) {
    this.calls.push(`upload ${name}`);
    const { data: _data, ...file } = this.add(name, parentID, new Uint8Array(await body.arrayBuffer()));
    return file;
  }
  async fileBytes(id: number, maxBytes: number) {
    const data = this.files.get(id)?.data;
    return data === undefined || data.byteLength > maxBytes ? undefined : data;
  }
  names(parent: number) { return [...this.files.values()].filter((f) => f.parent_id === parent).map((f) => f.name); }
}

const idA = "0b5f8a52-3c1e-4d7a-9f00-2a6c1b7e9d10";
const idB = "1c6a9b63-4d2f-4e8b-8a11-3b7d2c8f0e21";
const make = (id: string, name = "Sara") => newProfile({ id, name, icon: "film", isMain: false, settings: defaultPersonalSettings, now: 1_800_000_000_000 });
const json = (id: string, name?: string) => encodeProfile(make(id, name));
const setup = () => {
  const putio = new FakePutio();
  return { putio, store: new ProfileStore(putio), folder: () => putio.add(PROFILES_FOLDER, 0) };
};

describe("names", () => {
  it("profileIDOf takes the lowercase UUID a name starts with", () => {
    expect(profileIDOf(`${idA.toUpperCase()}.json`)).toBe(idA);
    expect(profileIDOf(`${idA} (1).json`)).toBe(idA);
    expect(profileIDOf("notes.json")).toBeUndefined();
  });
  it("profileIDOf wants the whole name: the id, an optional put.io duplicate mark, .json or .jpg", () => {
    expect(profileIDOf(`${idA}.JPG`)).toBe(idA);
    for (const name of [`${idA}-keep.json`, `${idA}.txt`, `${idA} notes.jpg`, `${idA} (x).json`, `${idA}.json.bak`, `x${idA}.json`, `${idA}`]) {
      expect(profileIDOf(name)).toBeUndefined();
    }
  });
  it("the folder name matches ignoring case only", () => {
    expect(isProfilesFolder("putio & chill profiles")).toBe(true);
    expect(isProfilesFolder("Putio & Chill Profiles 2")).toBe(false);
  });
});

describe("listing", () => {
  it("with no folder is empty and creates nothing", async () => {
    const { putio, store } = setup();
    expect(await store.listing()).toEqual({ profiles: [], unreadable: new Set() });
    expect(putio.calls.some((c) => c.startsWith("createFolder"))).toBe(false);
  });

  it("uses the lower-id folder when there are two", async () => {
    const { putio, store } = setup();
    const low = putio.add("putio & chill profiles", 0);
    const high = putio.add(PROFILES_FOLDER, 0);
    putio.add(`${idB}.json`, high.id, json(idB));
    putio.add(`${idA}.json`, low.id, json(idA));
    expect((await store.listing()).profiles.map((p) => p.id)).toEqual([idA]);
  });

  it("returns the newer readable copy and deletes the older, then clears it from the trash", async () => {
    const { putio, store, folder } = setup();
    const f = folder();
    const older = putio.add(`${idA}.json`, f.id, json(idA, "Old"));
    putio.add(`${idA}.json`, f.id, json(idA, "New"));
    const { profiles } = await store.listing();
    expect(profiles.map((p) => p.name)).toEqual(["New"]);
    expect(putio.calls.slice(-2)).toEqual([`delete ${older.id}`, `trash ${older.id}`]);
    expect(putio.trash.size).toBe(0);
  });

  it("falls back to the older copy when the newer is unreadable, deleting nothing", async () => {
    const { putio, store, folder } = setup();
    const f = folder();
    putio.add(`${idA}.json`, f.id, json(idA, "Old"));
    putio.add(`${idA} (1).json`, f.id, "{not json");
    const { profiles, unreadable } = await store.listing();
    expect(profiles.map((p) => p.name)).toEqual(["Old"]);
    expect(unreadable.size).toBe(0);
    expect(putio.calls.some((c) => c.startsWith("delete"))).toBe(false);
  });

  it("marks ids with no readable copy, ignores names without a UUID, and rejects a file holding another id", async () => {
    const { putio, store, folder } = setup();
    const f = folder();
    putio.add(`${idA}.json`, f.id, "garbage");
    putio.add("notes.json", f.id, "{}");
    putio.add(`${idB}.json`, f.id, json(idA));
    const { profiles, unreadable } = await store.listing();
    expect(profiles.map((p) => p.id)).toEqual([]);
    expect(unreadable).toEqual(new Set([idA, idB]));
  });

  it("a file too big to read counts as unreadable", async () => {
    const { putio, store, folder } = setup();
    putio.add(`${idA}.json`, folder().id, new Uint8Array(5_000_001));
    expect((await store.listing()).unreadable).toEqual(new Set([idA]));
  });
});

describe("save", () => {
  it("on a fresh account creates the folder and uploads the file", async () => {
    const { putio, store } = setup();
    const p = make(idA);
    await store.save(p);
    const folder = [...putio.files.values()].find((f) => f.name === PROFILES_FOLDER)!;
    const inside = [...putio.files.values()].filter((f) => f.parent_id === folder.id);
    expect(inside.map((f) => f.name)).toEqual([`${idA}.json`]);
    expect(decodeProfile(new TextDecoder().decode(inside[0].data))).toEqual(p);
  });

  it("twice leaves one file, and keeps a higher-id copy another device uploaded meanwhile", async () => {
    const { putio, store } = setup();
    await store.save(make(idA));
    await store.save(make(idA, "Sara 2"));
    const folder = [...putio.files.values()].find((f) => f.name === PROFILES_FOLDER)!;
    expect(putio.names(folder.id)).toEqual([`${idA}.json`]);

    const mine = putio.upload; // another device's copy lands between our upload and our clean-up
    putio.upload = async (body, name, parent) => {
      const uploaded = await mine.call(putio, body, name, parent);
      putio.add(`${idA} (1).json`, parent, json(idA, "Other"));
      return uploaded;
    };
    await store.save(make(idA, "Sara 3"));
    expect(putio.names(folder.id).sort()).toEqual([`${idA} (1).json`, `${idA}.json`]);
  });

  it("mustExist with no file of the profile throws ProfileGone and uploads nothing", async () => {
    const { putio, store, folder } = setup();
    folder();
    await expect(store.save(make(idA), { mustExist: true })).rejects.toBeInstanceOf(ProfileGone);
    expect(putio.calls.some((c) => c.startsWith("upload"))).toBe(false);
    const none = setup();
    await expect(none.store.save(make(idA), { mustExist: true })).rejects.toBeInstanceOf(ProfileGone);
    expect(none.putio.calls.some((c) => c.startsWith("createFolder") || c.startsWith("upload"))).toBe(false);
  });

  it("mustExist with a file saves", async () => {
    const { putio, store, folder } = setup();
    putio.add(`${idA}.json`, folder().id, json(idA));
    await store.save(make(idA, "Renamed"), { mustExist: true });
    expect((await store.listing()).profiles.map((p) => p.name)).toEqual(["Renamed"]);
  });
});

describe("delete and photos", () => {
  it("delete removes the .json and .jpg of the id only", async () => {
    const { putio, store } = setup();
    await store.save(make(idA));
    await store.save(make(idB));
    await store.savePhoto(idA, new Blob([new Uint8Array([1])]));
    await store.delete(idA);
    const folder = [...putio.files.values()].find((f) => f.name === PROFILES_FOLDER)!;
    expect(putio.names(folder.id)).toEqual([`${idB}.json`]);
  });

  it("delete with no folder does nothing", async () => {
    const { putio, store } = setup();
    await store.delete(idA);
    expect(putio.calls).toEqual(["list 0"]);
  });

  it("savePhoto and photo round-trip, the older photo replaced", async () => {
    const { putio, store } = setup();
    await store.savePhoto(idA, new Blob([new Uint8Array([1, 2])]));
    await store.savePhoto(idA, new Blob([new Uint8Array([3, 4, 5])]));
    const folder = [...putio.files.values()].find((f) => f.name === PROFILES_FOLDER)!;
    expect(putio.names(folder.id)).toEqual([`${idA}.jpg`]);
    const photo = await store.photo(idA);
    expect([...new Uint8Array(await photo!.arrayBuffer())]).toEqual([3, 4, 5]);
    expect(photo!.type).toBe("image/jpeg");
  });

  it("photo of a 3 MB file is undefined, and of an unknown id too", async () => {
    const { putio, store, folder } = setup();
    putio.add(`${idA}.jpg`, folder().id, new Uint8Array(3_000_000));
    expect(await store.photo(idA)).toBeUndefined();
    expect(await store.photo(idB)).toBeUndefined();
  });

  it("deletePhoto removes every .jpg and leaves the .json", async () => {
    const { putio, store } = setup();
    await store.save(make(idA));
    await store.savePhoto(idA, new Blob([new Uint8Array([1])]));
    await store.deletePhoto(idA);
    const folder = [...putio.files.values()].find((f) => f.name === PROFILES_FOLDER)!;
    expect(putio.names(folder.id)).toEqual([`${idA}.json`]);
  });
});

describe("only exact profile file names are touched", () => {
  const strangers = (id: string) => [`notes.json`, `${id}-keep.json`, `${id}.txt`, `${id} notes.jpg`];
  function seed() {
    const { putio, store, folder } = setup();
    const f = folder();
    const other = putio.add("Other", 0);
    const keep: number[] = [];
    for (const parent of [f.id, other.id, 0]) {
      for (const name of strangers(idA)) keep.push(putio.add(name, parent, "keep me").id);
    }
    keep.push(putio.add(`${idA}.json`, f.id).id); // a subfolder named like a profile file
    keep.push(putio.add(`${idA}.json`, other.id, json(idA)).id); // the same name outside the folder
    keep.push(putio.add(`${idA}.jpg`, other.id, new Uint8Array([9])).id);
    return { putio, store, f, keep };
  }
  const deletedIDs = (putio: FakePutio) => putio.calls.filter((c) => c.startsWith("delete ")).flatMap((c) => c.slice(7).split(",").map(Number));

  it("delete, deletePhoto, save and listing leave every other file alone", async () => {
    const { putio, store, f, keep } = seed();
    await store.save(make(idA));
    await store.savePhoto(idA, new Blob([new Uint8Array([1])]));
    await store.savePhoto(idA, new Blob([new Uint8Array([2])]));
    await store.listing();
    await store.deletePhoto(idA);
    await store.delete(idA);
    for (const id of keep) expect(putio.files.has(id)).toBe(true);
    const real = putio.calls.filter((c) => c.startsWith("upload")).length;
    expect(real).toBe(3);
    expect(deletedIDs(putio).every((id) => !keep.includes(id))).toBe(true);
    expect(putio.names(f.id).filter((n) => n === `${idA}.json` || n === `${idA}.jpg`)).toEqual([`${idA}.json`]); // only the subfolder
  });

  it("listing ignores them and does not report their id", async () => {
    const { store } = seed();
    expect(await store.listing()).toEqual({ profiles: [], unreadable: new Set() });
  });
});

describe("upload guard", () => {
  it("save and savePhoto refuse an id that isn't a UUID, uploading nothing", async () => {
    const { putio, store } = setup();
    await expect(store.save({ ...make(idA), id: "../x" })).rejects.toThrow();
    await expect(store.savePhoto("notes", new Blob(["x"]))).rejects.toThrow();
    expect(putio.calls).toEqual([]);
  });

  it("lowercases the id it uploads under", async () => {
    const { putio, store } = setup();
    await store.savePhoto(idA.toUpperCase(), new Blob(["x"]));
    const folder = [...putio.files.values()].find((f) => f.name === PROFILES_FOLDER)!;
    expect(putio.names(folder.id)).toEqual([`${idA}.jpg`]);
  });
});
