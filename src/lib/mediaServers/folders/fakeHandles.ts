/** In-memory File System Access handles, for tests and the dev fake mode. Nothing shipped imports it. */

export interface FakeFileSpec { bytes?: Uint8Array | string; modified?: number }
type Node = DirNode | FileNode;
interface DirNode { kind: "directory"; name: string; children: Map<string, Node> }
interface FileNode { kind: "file"; name: string; bytes: Uint8Array; modified: number }

const notFound = () => new DOMException("A requested file or directory could not be found.", "NotFoundError");
const mismatch = () => new DOMException("The path supplied exists, but was not an entry of requested type.", "TypeMismatchError");
const toBytes = (b: Uint8Array | string | undefined) => (typeof b === "string" ? new TextEncoder().encode(b) : b ?? new Uint8Array());

export interface FakeTree {
  root: FileSystemDirectoryHandle;
  /** What queryPermission answers, and what requestPermission settles to (when `grant` is true). */
  permission: { state: PermissionState; grant: boolean };
  /** A handle for a folder inside the tree ("Shows/Flash Gordon"). */
  folder(path: string): FileSystemDirectoryHandle;
  /** How many entries() iterations were started. */
  listings: () => number;
  /** Makes reading this folder fail ("Shows"). */
  failReading(path: string): void;
}

/** A folder tree from relative file paths ("Shows/Flash Gordon/E01.mkv"). A name ending in "/" is an empty folder. */
export function fakeFolder(name: string, files: Record<string, FakeFileSpec | string | undefined>): FakeTree {
  const root: DirNode = { kind: "directory", name, children: new Map() };
  const permission = { state: "granted" as PermissionState, grant: true };
  const failing = new Set<DirNode>();
  let listings = 0;
  const dirAt = (path: string, create: boolean): DirNode => {
    let dir = root;
    for (const part of path.split("/").filter(Boolean)) {
      let next = dir.children.get(part);
      if (!next && create) { next = { kind: "directory", name: part, children: new Map() }; dir.children.set(part, next); }
      if (!next || next.kind !== "directory") throw notFound();
      dir = next;
    }
    return dir;
  };
  for (const [path, spec] of Object.entries(files)) {
    if (path.endsWith("/")) { dirAt(path, true); continue; }
    const slash = path.lastIndexOf("/");
    const dir = dirAt(path.slice(0, Math.max(slash, 0)), true);
    const s: FakeFileSpec = typeof spec === "string" ? { bytes: spec } : spec ?? {};
    const file = path.slice(slash + 1);
    dir.children.set(file, { kind: "file", name: file, bytes: toBytes(s.bytes), modified: s.modified ?? 1_760_000_000_000 });
  }

  const wrap = (node: Node): FileSystemDirectoryHandle & FileSystemFileHandle => {
    const same = (other: unknown) => (other as { node?: Node } | undefined)?.node === node;
    const base = {
      node, kind: node.kind, name: node.name,
      isSameEntry: async (other: FileSystemHandle) => same(other),
      queryPermission: async () => permission.state,
      requestPermission: async () => { if (permission.grant) permission.state = "granted"; return permission.state; },
      resolve: async (target: FileSystemHandle) => {
        const find = (dir: Node, trail: string[]): string[] | null => {
          if (dir.kind !== "directory") return null;
          for (const child of dir.children.values()) {
            if ((target as unknown as { node?: Node }).node === child) return [...trail, child.name];
            const found = find(child, [...trail, child.name]);
            if (found) return found;
          }
          return null;
        };
        return find(node, []);
      },
    };
    if (node.kind === "file") {
      return Object.assign(base, { getFile: async () => new File([node.bytes as BlobPart], node.name, { lastModified: node.modified }) }) as never;
    }
    return Object.assign(base, {
      entries: async function* () {
        listings += 1;
        if (failing.has(node)) throw new DOMException("Not allowed.", "NotAllowedError");
        for (const child of [...node.children.values()]) yield [child.name, wrap(child)];
      },
      getFileHandle: async (n: string) => { const c = node.children.get(n); if (!c) throw notFound(); if (c.kind !== "file") throw mismatch(); return wrap(c); },
      getDirectoryHandle: async (n: string) => { const c = node.children.get(n); if (!c) throw notFound(); if (c.kind !== "directory") throw mismatch(); return wrap(c); },
    }) as never;
  };

  return {
    root: wrap(root), permission,
    folder: (path) => wrap(dirAt(path, false)),
    listings: () => listings,
    failReading: (path) => { failing.add(dirAt(path, false)); },
  };
}

/** The tree the folder tests share: two titles, things to leave out, and a video one folder too deep. */
export const FOLDER_FILES: Record<string, FakeFileSpec | string> = {
  "Movies/Sintel (2010)/Sintel (2010).mp4": { bytes: "0123456789abcdefghij" },
  "Movies/Sintel (2010)/Sintel (2010).en.srt": "1\n00:00:01,000 --> 00:00:03,000\nHello\n",
  "Movies/Sintel (2010)/Sintel (2010).nfo": "x",
  "Movies/.hidden/x.mp4": "x",
  "Movies/@eaDir/x.mp4": "x",
  "Movies/Sample/s.mp4": "x",
  "Shows/Flash Gordon/Season 01/Flash Gordon S01E01.mp4": { bytes: "flash", modified: 1_760_000_000_000 },
  "a/b/c/d/e/f/g/deep.mp4": "x",
};
