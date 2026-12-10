/** The welcome flow's cards, "Where are your movies?" (a port of native's LibraryChoices.make): one per kind of
 * library, added or not, and who or how many once added. Pure, with type imports only: it joins the Welcome chunk. */
import type { MediaServers } from "./store";

export type LibraryKind = "putio" | "plex" | "jellyfin" | "webdav" | "folder";
export interface LibraryChoice { kind: LibraryKind; isAdded: boolean; detail?: string }

/** Each card's name and what it is (spec 2.14). The Folder card's line is the web's own: folders on this computer. */
export const CHOICE_TEXT: Record<LibraryKind, { title: string; line: string }> = {
  putio: { title: "put.io", line: "Cloud downloads" },
  plex: { title: "Plex", line: "Your Plex servers" },
  jellyfin: { title: "Jellyfin", line: "Your Jellyfin server" },
  webdav: { title: "WebDAV", line: "A NAS or computer" },
  folder: { title: "Folder", line: "On this computer" },
};

/** `putio`: the account's name ("" while it's read), undefined when put.io isn't connected. `plex`: the Plex account's
 * name. The others: the names of what was added. Folders only where this browser can keep them. */
export function libraryChoices(p: { putio?: string; plex?: string; jellyfin: string[]; webdav: string[]; folders: string[]; includeFolders: boolean }): LibraryChoice[] {
  const single = (kind: LibraryKind, name: string | undefined): LibraryChoice =>
    name === undefined ? { kind, isAdded: false } : { kind, isAdded: true, detail: name === "" ? "Connected" : name };
  const many = (kind: LibraryKind, names: string[], noun: string): LibraryChoice =>
    names.length === 0 ? { kind, isAdded: false } : { kind, isAdded: true, detail: names.length === 1 ? names[0] : `${names.length} ${noun}` };
  const out = [single("putio", p.putio), single("plex", p.plex), many("jellyfin", p.jellyfin, "servers"), many("webdav", p.webdav, "servers")];
  if (p.includeFolders) out.push(many("folder", p.folders, "folders"));
  return out;
}

/** The cards' input for this browser (native's AppModel.libraryChoices): put.io's name once its account is read. */
export function choicesInput(list: MediaServers, putio: { signedIn: boolean; name?: string | undefined }, includeFolders: boolean): Parameters<typeof libraryChoices>[0] {
  return {
    ...(putio.signedIn ? { putio: putio.name ?? "" } : {}),
    ...(list.plexAccount ? { plex: list.plexAccount.username } : {}),
    jellyfin: list.jellyfin.map((s) => s.name),
    webdav: list.webdav.map((s) => s.name),
    folders: list.folders.map((f) => f.name),
    includeFolders,
  };
}

/** What a screen reader hears when a card was just added, or says more (a second server): "{title}, {detail}". Undefined
 * when nothing was added (put.io's name arriving after "Connected" isn't news). */
export function addedAnnouncement(before: LibraryChoice[], after: LibraryChoice[]): string | undefined {
  const was = new Map(before.map((c) => [c.kind, c]));
  const added = after.find((c) => {
    const old = was.get(c.kind);
    if (!c.isAdded) return false;
    if (!old?.isAdded) return true;
    // One account each: only the many-kinds say more when one more is added.
    return c.kind !== "putio" && c.kind !== "plex" && c.detail !== old.detail;
  });
  return added ? `${CHOICE_TEXT[added.kind].title}, ${added.detail ?? ""}` : undefined;
}

/** The welcome flow's other words (spec 2.14, verbatim). */
export const WELCOME_TEXT = {
  wordmark: "Putio & Chill",
  tagline: "Your movies and shows, from everywhere.",
  getStarted: "Get started",
  title: "Where are your movies?",
  subtitle: "Add as many as you like. You can change them later in Settings → Media Servers.",
  startWatching: "Start watching",
  justBrowse: "Just browse for now",
  back: "Back",
} as const;
