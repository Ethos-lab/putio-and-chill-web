/** Folders on this computer: the File System Access API (Chrome and Edge), the handles kept in IndexedDB, and the rules
 * for overlapping folders (native's SourceRegistry.checkNewFolder). Small: the walk and the source are in source.ts. */
import type { FolderRecord } from "../store";

declare global {
  interface Window {
    showDirectoryPicker?: (o?: { mode?: "read" | "readwrite"; id?: string }) => Promise<FileSystemDirectoryHandle>;
  }
  interface FileSystemHandle {
    queryPermission?(d?: { mode?: "read" | "readwrite" }): Promise<PermissionState>;
    requestPermission?(d?: { mode?: "read" | "readwrite" }): Promise<PermissionState>;
  }
  interface FileSystemDirectoryHandle {
    entries(): AsyncIterableIterator<[string, FileSystemHandle]>;
  }
}

/** Spec 2.14's folder lines, and the ones around them. */
export const FOLDER_TEXT = {
  same: "This folder is already in your library.",
  holds: "A folder inside this one is already in your library. Remove it first, then add this one.",
  unsupported: "Folders need Chrome or Edge on a computer. Other browsers can't keep access to a folder.",
  allow: "Allow access",
  cantAdd: "Can't add this folder",
  unreachable: "Can't reach this folder",
};

export const folderAccessSupported = (): boolean => typeof window !== "undefined" && "showDirectoryPicker" in window;

export interface HandleStore {
  get(id: string): Promise<FileSystemDirectoryHandle | undefined>;
  put(id: string, h: FileSystemDirectoryHandle): Promise<void>;
  delete(id: string): Promise<void>;
  all(): Promise<[string, FileSystemDirectoryHandle][]>;
}

const DB = "pc-folders";
const STORE = "handles";

const request = <T,>(r: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error ?? new Error("IndexedDB failed"));
});

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open(DB, 1);
    opening.onupgradeneeded = () => { opening.result.createObjectStore(STORE); };
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () => reject(opening.error ?? new Error("IndexedDB failed"));
  });
}

async function withStore<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => Promise<T>): Promise<T> {
  const db = await open();
  try { return await run(db.transaction(STORE, mode).objectStore(STORE)); } finally { db.close(); }
}

/** A directory handle is structured-cloneable: IndexedDB keeps it as it is, under the folder's id. */
export const indexedDBHandles: HandleStore = {
  get: (id) => withStore("readonly", (s) => request<FileSystemDirectoryHandle | undefined>(s.get(id))),
  put: (id, h) => withStore("readwrite", async (s) => { await request(s.put(h, id)); }),
  delete: (id) => withStore("readwrite", async (s) => { await request(s.delete(id)); }),
  all: () => withStore("readonly", async (s) => {
    const [keys, values] = await Promise.all([request(s.getAllKeys()), request<FileSystemDirectoryHandle[]>(s.getAll())]);
    return keys.map((k, i) => [String(k), values[i]!] as [string, FileSystemDirectoryHandle]);
  }),
};

export type Overlap = "same" | "inside" | "holds" | undefined;

/** As native: against each added folder in turn, the first that overlaps decides. The same folder, or one inside an
 * added folder, is "same"/"inside"; an added folder inside the picked one is "holds". */
export async function overlapWith(picked: FileSystemDirectoryHandle, added: FileSystemDirectoryHandle[]): Promise<Overlap> {
  for (const other of added) {
    if (await picked.isSameEntry(other)) return "same";
    if (Array.isArray(await other.resolve(picked))) return "inside";
    if (Array.isArray(await picked.resolve(other))) return "holds";
  }
  return undefined;
}

export async function pickFolder(deps: { store: HandleStore; picker?: () => Promise<FileSystemDirectoryHandle> }): Promise<{ record: FolderRecord } | { refused: string }> {
  let handle: FileSystemDirectoryHandle;
  try {
    handle = await (deps.picker ?? (() => {
      if (!window.showDirectoryPicker) throw new Error(FOLDER_TEXT.unsupported);
      return window.showDirectoryPicker({ mode: "read", id: "pc-folder" });
    }))();
  } catch (error) {
    // The person closed the picker: nothing to show.
    if (error instanceof DOMException && error.name === "AbortError") return { refused: "" };
    return { refused: FOLDER_TEXT.cantAdd };
  }
  try {
    const overlap = await overlapWith(handle, (await deps.store.all()).map(([, h]) => h));
    if (overlap === "same" || overlap === "inside") return { refused: FOLDER_TEXT.same };
    if (overlap === "holds") return { refused: FOLDER_TEXT.holds };
    const id = crypto.randomUUID();
    await deps.store.put(id, handle);
    return { record: { id, name: handle.name } };
  } catch {
    return { refused: FOLDER_TEXT.cantAdd };
  }
}

export async function permissionOf(h: FileSystemDirectoryHandle): Promise<PermissionState> {
  return (await h.queryPermission?.({ mode: "read" })) ?? "prompt";
}

/** Needs a click (a user gesture). */
export async function askPermission(h: FileSystemDirectoryHandle): Promise<boolean> {
  return (await h.requestPermission?.({ mode: "read" })) === "granted";
}
