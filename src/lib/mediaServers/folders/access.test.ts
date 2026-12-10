import { describe, expect, it } from "vitest";
import { FOLDER_TEXT, askPermission, folderAccessSupported, overlapWith, permissionOf, pickFolder, type HandleStore } from "./access";
import { FOLDER_FILES, fakeFolder } from "./fakeHandles";

const memory = (): HandleStore & { map: Map<string, FileSystemDirectoryHandle> } => {
  const map = new Map<string, FileSystemDirectoryHandle>();
  return { map, get: async (id) => map.get(id), put: async (id, h) => { map.set(id, h); }, delete: async (id) => { map.delete(id); }, all: async () => [...map] };
};

describe("overlapWith", () => {
  const tree = fakeFolder("Media", FOLDER_FILES);
  it("the same folder", async () => { expect(await overlapWith(tree.root, [tree.root])).toBe("same"); expect(await overlapWith(tree.folder("Movies"), [tree.folder("Movies")])).toBe("same"); });
  it("a folder inside an added one", async () => { expect(await overlapWith(tree.folder("Movies/Sintel (2010)"), [tree.root])).toBe("inside"); });
  it("an added folder inside the picked one", async () => { expect(await overlapWith(tree.root, [tree.folder("Shows/Flash Gordon")])).toBe("holds"); });
  it("unrelated folders, and none", async () => {
    expect(await overlapWith(tree.folder("Movies"), [tree.folder("Shows")])).toBeUndefined();
    expect(await overlapWith(tree.root, [])).toBeUndefined();
  });
});

describe("pickFolder", () => {
  it("stores the handle under a new id", async () => {
    const store = memory();
    const tree = fakeFolder("Media", FOLDER_FILES);
    const out = await pickFolder({ store, picker: async () => tree.root });
    if (!("record" in out)) throw new Error("refused");
    expect(out.record.name).toBe("Media");
    expect(out.record.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(store.map.get(out.record.id)).toBe(tree.root);
  });
  it("refuses the same folder, one inside, and one that holds an added folder", async () => {
    const store = memory();
    const tree = fakeFolder("Media", FOLDER_FILES);
    store.map.set("a", tree.folder("Movies"));
    expect(await pickFolder({ store, picker: async () => tree.folder("Movies") })).toEqual({ refused: FOLDER_TEXT.same });
    expect(await pickFolder({ store, picker: async () => tree.folder("Movies/Sintel (2010)") })).toEqual({ refused: FOLDER_TEXT.same });
    expect(await pickFolder({ store, picker: async () => tree.root })).toEqual({ refused: FOLDER_TEXT.holds });
    expect(store.map.size).toBe(1);
  });
  it("closing the picker shows nothing; a failed put can't add", async () => {
    const store = memory();
    expect(await pickFolder({ store, picker: async () => { throw new DOMException("x", "AbortError"); } })).toEqual({ refused: "" });
    const failing = { ...store, put: async () => { throw new Error("quota"); } };
    expect(await pickFolder({ store: failing, picker: async () => fakeFolder("M", {}).root })).toEqual({ refused: FOLDER_TEXT.cantAdd });
  });
});

describe("permission", () => {
  it("queries, and asks", async () => {
    const tree = fakeFolder("Media", {});
    tree.permission.state = "prompt";
    expect(await permissionOf(tree.root)).toBe("prompt");
    expect(await askPermission(tree.root)).toBe(true);
    expect(await permissionOf(tree.root)).toBe("granted");
    tree.permission.state = "prompt";
    tree.permission.grant = false;
    expect(await askPermission(tree.root)).toBe(false);
  });
  it("is unsupported in node", () => { expect(folderAccessSupported()).toBe(false); });
  it("the words", () => {
    expect(FOLDER_TEXT.same).toBe("This folder is already in your library.");
    expect(FOLDER_TEXT.holds).toBe("A folder inside this one is already in your library. Remove it first, then add this one.");
  });
});
