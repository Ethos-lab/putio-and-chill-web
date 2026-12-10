/** Add Folder (native's AddFolderFlow): the browser's folder picker, no dialog. A folder already in the library, or
 * one holding a folder that is, is refused with native's words; a picker closed without a choice says nothing. The
 * folder access code is small and loaded with the page, so the picker opens straight from the click that asked for
 * it (the browser needs that click). */
import { FOLDER_TEXT, indexedDBHandles, pickFolder, type HandleStore } from "../../lib/mediaServers/folders/access";
import { mediaServers, type MediaServerStore } from "../../lib/mediaServers/store";
import type { SourceKey } from "../../lib/mediaServers/types";
import { refreshAllLibraries } from "../../state/hooks";

const loadStoreWrites = () => import("../../lib/mediaServers/storeWrites");

/** Added (its key; its read has started), refused (the message, for a toast), or nothing picked. Never rejects. When
 * the folder can't be listed (the code that saves it didn't load), the handle the picker stored is taken away again. */
export async function addFolder(deps: {
  store?: MediaServerStore; handles?: HandleStore; picker?: () => Promise<FileSystemDirectoryHandle>; refresh?: (key: SourceKey) => void;
  loadWrites?: typeof loadStoreWrites;
} = {}): Promise<{ key: SourceKey } | { message: string } | undefined> {
  const handles = deps.handles ?? indexedDBHandles;
  const picked = await pickFolder({ store: handles, ...(deps.picker ? { picker: deps.picker } : {}) });
  if ("refused" in picked) return picked.refused ? { message: picked.refused } : undefined;
  let writes: Awaited<ReturnType<typeof loadStoreWrites>>;
  try {
    writes = await (deps.loadWrites ?? loadStoreWrites)();
  } catch {
    await handles.delete(picked.record.id).catch(() => {});
    return { message: FOLDER_TEXT.cantAdd };
  }
  writes.serverWrites(deps.store ?? mediaServers).addFolder(picked.record);
  const key: SourceKey = `dir:${picked.record.id}`;
  (deps.refresh ?? ((k: SourceKey) => void refreshAllLibraries(undefined, { only: k })))(key);
  return { key };
}
