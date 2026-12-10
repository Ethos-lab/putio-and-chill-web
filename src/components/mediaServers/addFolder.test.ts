import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryLocalStorage } from "../../lib/testStorage";
import type { HandleStore } from "../../lib/mediaServers/folders/access";
import { FOLDER_FILES, fakeFolder } from "../../lib/mediaServers/folders/fakeHandles";
import { MediaServerStore } from "../../lib/mediaServers/store";
import { addFolder } from "./addFolder";

const K = { list: "t.list", secrets: "t.secrets", device: "t.device" };
const memory = (): HandleStore & { map: Map<string, FileSystemDirectoryHandle> } => {
  const map = new Map<string, FileSystemDirectoryHandle>();
  return { map, get: async (id) => map.get(id), put: async (id, h) => { map.set(id, h); }, delete: async (id) => { map.delete(id); }, all: async () => [...map] };
};

describe("Add Folder", () => {
  let store: MediaServerStore;
  beforeEach(() => {
    memoryLocalStorage();
    store = new MediaServerStore(K);
  });

  it("keeps the picked folder (record and handle) and reads only it", async () => {
    const handles = memory();
    const tree = fakeFolder("Home Videos", FOLDER_FILES);
    const refresh = vi.fn();
    const out = await addFolder({ store, handles, picker: async () => tree.root, refresh });
    if (!out || !("key" in out)) throw new Error("not added");
    const [record] = store.value.folders;
    expect(record!.name).toBe("Home Videos");
    expect(out.key).toBe(`dir:${record!.id}`);
    expect(handles.map.get(record!.id)).toBe(tree.root);
    expect(refresh).toHaveBeenCalledWith(out.key);
  });
  it("a folder already in the library, or holding one that is, is refused with native's words", async () => {
    const handles = memory();
    const tree = fakeFolder("Media", FOLDER_FILES);
    const refresh = vi.fn();
    await addFolder({ store, handles, picker: async () => tree.folder("Movies"), refresh });
    expect(await addFolder({ store, handles, picker: async () => tree.folder("Movies/Sintel (2010)"), refresh })).toEqual({ message: "This folder is already in your library." });
    expect(await addFolder({ store, handles, picker: async () => tree.root, refresh }))
      .toEqual({ message: "A folder inside this one is already in your library. Remove it first, then add this one." });
    expect(store.value.folders).toHaveLength(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });
  it("when the code that saves it can't load, the stored handle is taken away again and it says so", async () => {
    const handles = memory();
    const refresh = vi.fn();
    const out = await addFolder({
      store, handles, picker: async () => fakeFolder("Home Videos", FOLDER_FILES).root, refresh,
      loadWrites: () => Promise.reject(new Error("chunk")),
    });
    expect(out).toEqual({ message: "Can't add this folder" });
    expect(handles.map.size).toBe(0);
    expect(store.value.folders).toEqual([]);
    expect(refresh).not.toHaveBeenCalled();
  });
  it("closing the picker says nothing", async () => {
    const out = await addFolder({ store, handles: memory(), picker: async () => { throw new DOMException("closed", "AbortError"); }, refresh: vi.fn() });
    expect(out).toBeUndefined();
    expect(store.value.folders).toEqual([]);
  });
});
