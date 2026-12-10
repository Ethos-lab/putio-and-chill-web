import { beforeEach, describe, expect, it } from "vitest";
import { LibraryIndex, isPutioEntry, sourceKeyOf, type LibraryEntry } from "./library";
import { saveChoice, savedChoice } from "../components/player/subtitleChoices";
import { resetSourceKeys, sourceKeys } from "./mediaServers/sourceKeys";
import type { SourceItem } from "./mediaServers/types";
import { keys } from "./storage";
import { memoryLocalStorage } from "./testStorage";

const jf = (id: number, itemID: string, extra: Partial<LibraryEntry> = {}): LibraryEntry => ({
  id, name: `${itemID}.mkv`, startFrom: 0,
  source: { kind: "jellyfin", serverID: "s1", itemID, fileKey: String(BigInt(id) << 11n) }, ...extra,
});
const putio = (id: number, name: string): LibraryEntry => ({ id, name, startFrom: 0 });
const deps = {
  search: async () => [{ tmdbID: 1, title: "Sintel", year: 2010 }],
  details: async (kind: "movie" | "tv", id: number) => ({ title: kind === "tv" ? "Bluey" : `Movie ${id}`, year: 2018, posterPath: "/p.jpg" }),
};

describe("library with media servers", () => {
  let lib: LibraryIndex;
  let store: Map<string, string>;
  beforeEach(() => { store = memoryLocalStorage(); resetSourceKeys(); lib = new LibraryIndex(); });

  it("a source's read: known matches from TMDB details, others by name", async () => {
    const items: SourceItem[] = [
      { entry: jf(-10, "a"), known: { tmdbID: 82728, kind: "tv", season: 1, episode: 2 } },
      { entry: jf(-11, "Sintel (2010)") },
    ];
    await (await lib.sources()).applySource("jf:s1", { items, complete: true }, deps, 1000);
    expect(lib.entries.find((e) => e.id === -10)?.match).toMatchObject({ tmdbID: 82728, kind: "tv", season: 1, episode: 2, title: "Bluey", confidence: 1 });
    expect(lib.entries.find((e) => e.id === -11)?.match).toMatchObject({ tmdbID: 1, kind: "movie" });
    expect(lib.sourceStatus("jf:s1")).toEqual({ readAt: 1000, count: 2, complete: true });
  });
  it("a known match's details are asked once per title and cached under id|kind|id", async () => {
    let asked = 0;
    const counting = { ...deps, details: async (kind: "movie" | "tv", id: number) => { asked++; return deps.details(kind, id); } };
    const items: SourceItem[] = [1, 2, 3, 4, 5].map((n) => ({ entry: jf(-n, `e${n}`), known: { tmdbID: 82728, kind: "tv" as const, season: 1, episode: n } }));
    await (await lib.sources()).applySource("jf:s1", { items, complete: true }, counting);
    expect(asked).toBe(1);
    expect(JSON.parse(store.get(keys.matches)!)["id|tv|82728"]).toMatchObject({ tmdbID: 82728, title: "Bluey" });
    expect(lib.entries.map((e) => e.match?.episode).sort()).toEqual([1, 2, 3, 4, 5]);
  });
  it("a known match whose details fail has no match (native: never matched by name instead), and is asked again next read", async () => {
    let fail = true;
    const flaky = { ...deps, details: async (kind: "movie" | "tv", id: number) => { if (fail) throw new Error("offline"); return deps.details(kind, id); } };
    const items: SourceItem[] = [{ entry: jf(-10, "Sintel (2010)"), known: { tmdbID: 5, kind: "movie" } }];
    await (await lib.sources()).applySource("jf:s1", { items, complete: true }, flaky);
    expect(lib.entries[0]?.match).toBeUndefined();
    fail = false;
    await (await lib.sources()).applySource("jf:s1", { items, complete: true }, flaky);
    expect(lib.entries[0]?.match).toMatchObject({ tmdbID: 5, title: "Movie 5" });
  });
  it("a Fix Match choice for the file wins over what the server knows", async () => {
    lib.fixMatch({ kind: "files", ids: [-10] }, { tmdbID: 77, mediaType: "movie", title: "Chosen" });
    await (await lib.sources()).applySource("jf:s1", { items: [{ entry: jf(-10, "a"), known: { tmdbID: 5, kind: "movie" } }], complete: true }, deps);
    expect(lib.entries[0]?.match).toMatchObject({ tmdbID: 77, title: "Chosen", confidence: 1 });
  });
  it("learns every entry's native id for profile files", async () => {
    const entry = jf(-10, "a", { source: { kind: "jellyfin", serverID: "s1", itemID: "a", fileKey: "-9223372036854775000" } });
    await (await lib.sources()).applySource("jf:s1", { items: [{ entry }], complete: true }, deps);
    expect(sourceKeys.fileKey(-10)).toBe("-9223372036854775000");
    expect(JSON.parse(store.get(keys.sourceKeys)!)["-10"]).toBe("-9223372036854775000");
  });
  it("a complete read replaces that source's entries; an incomplete one keeps those it didn't see", async () => {
    await (await lib.sources()).applySource("jf:s1", { items: [{ entry: jf(-10, "a") }, { entry: jf(-11, "b") }], complete: true }, deps);
    await (await lib.sources()).applySource("jf:s1", { items: [{ entry: jf(-10, "a") }], complete: false }, deps);
    expect(lib.entries.map((e) => e.id).sort((a, b) => a - b)).toEqual([-11, -10]);
    expect(lib.sourceStatus("jf:s1")).toMatchObject({ count: 2, complete: false });
    await (await lib.sources()).applySource("jf:s1", { items: [{ entry: jf(-10, "a") }], complete: true }, deps);
    expect(lib.entries.map((e) => e.id)).toEqual([-10]);
  });
  it("other sources and put.io are untouched; removeSource drops its entries and what's kept of them (native's dropState)", async () => {
    const other: LibraryEntry = { id: -20, name: "x.mkv", startFrom: 0, source: { kind: "webdav", sourceID: "d1", path: "/x.mkv", fileKey: "-40960" } };
    await (await lib.sources()).applySource("jf:s1", { items: [{ entry: jf(-10, "a") }], complete: true }, deps);
    await (await lib.sources()).applySource("dav:d1", { items: [{ entry: other }], complete: true }, deps);
    lib.noteProgress(-10, 300, 1200, 5000);
    lib.noteProgress(-20, 300, 1200, 5000);
    lib.noteProgress(7, 300, 1200, 5000);
    (await lib.sources()).removeSource("jf:s1");
    expect(lib.entries.map((e) => e.id)).toEqual([-20]);
    expect(lib.sourceStatus("jf:s1")).toBeUndefined();
    expect(lib.position(-10)).toBeUndefined();
    expect(lib.position(-20)?.seconds).toBe(300);
    expect(lib.position(7)?.seconds).toBe(300);
    expect(new LibraryIndex().entries.map((e) => e.id)).toEqual([-20]);
  });
  it("removeSource drops its files' subtitle choices (native's dropStored) and is shown once", async () => {
    const sources = await lib.sources();
    await sources.applySource("jf:s1", { items: [{ entry: jf(-10, "a") }], complete: true }, deps);
    lib.noteProgress(-10, 300, 1200, 5000);
    saveChoice(-10, { source: "off" });
    saveChoice(7, { source: "off" });
    let shown = 0;
    lib.subscribe(() => { shown++; });
    sources.removeSource("jf:s1");
    expect(shown).toBe(1);
    expect(savedChoice(-10)).toBeUndefined();
    expect(savedChoice(7)).toEqual({ source: "off" });
  });
  it("a played-only-on-the-server file marks its title seen when it has no mark (native's recordTitleMarks)", async () => {
    const known = { tmdbID: 5, kind: "movie" as const };
    await (await lib.sources()).applySource("jf:s1", { items: [{ entry: jf(-10, "a"), known, progress: { seconds: 0, played: true } }], complete: true }, deps, 1000);
    expect(lib.titleMarks()["m:5"]).toEqual({ watched: true, at: 0 });
    // A put.io copy of the same movie is seen too.
    lib.noteProgress(7, 0, 1200, 500);
    expect(lib.hasWatchedMark(known)).toBe(true);
    // A mark already there stays.
    lib.markTitleSeen("m:6", 4000);
    await (await lib.sources()).applySource("jf:s1", { items: [{ entry: jf(-10, "a"), known, progress: { seconds: 0, played: true } }, { entry: jf(-11, "b"), known: { tmdbID: 6, kind: "movie" }, progress: { seconds: 0, played: true } }], complete: true }, deps, 2000);
    expect(lib.titleMarks()["m:6"]).toEqual({ watched: true, at: 4000 });
  });
  it("a server position newer than a watched mark un-marks the file (a rewatch elsewhere); a peek doesn't", async () => {
    const sources = await lib.sources();
    lib.noteWatched(-10, 1200, 5000);
    sources.noteSourceProgress(new Map([[-10, { seconds: 20, played: false, lastPlayedAt: 7000 }]]), 7500, false);
    expect(lib.isFileWatched(-10)).toBe(true);
    sources.noteSourceProgress(new Map([[-10, { seconds: 600, played: false, lastPlayedAt: 8000 }]]), 9000, false);
    expect(lib.isFileWatched(-10)).toBe(false);
    expect(lib.position(-10)?.seconds).toBe(600);
  });
  it("bestCopyOf: the copy of an entry's title to play", async () => {
    const known = { tmdbID: 9, kind: "movie" as const };
    await (await lib.sources()).applySource("jf:s1", { items: [{ entry: jf(-10, "a"), known }, { entry: jf(-11, "b"), known }], complete: true }, deps);
    expect(lib.bestCopyOf(lib.entries[0]!)?.id).toBe(-10);
    lib.noteProgress(-11, 300, 1200, 5000);
    expect(lib.bestCopyOf(lib.entries[0]!)?.id).toBe(-11);
    const loose = putio(8, "loose.mkv");
    expect(lib.bestCopyOf(loose)).toBe(loose);
  });
  it("positions of media-server entries are never pending (nothing goes to put.io)", () => {
    lib.noteProgress(-10, 300, 1200, 5000);
    lib.noteProgress(7, 300, 1200, 5000);
    expect(lib.pendingPositions()).toEqual([7]);
  });
  it("put.io's position checks ask only about put.io files", async () => {
    await (await lib.sources()).applySource("jf:s1", { items: [{ entry: jf(-10, "a", { updatedAt: "2026-12-01" }) }], complete: true }, deps);
    lib.noteProgress(-10, 300, 1200, 5000);
    expect(lib.positionCandidates()).toEqual([]);
  });
  it("noteSourceProgress: native's three cases", async () => {
    // A position: newest wins, the server's play time is the time.
    (await lib.sources()).noteSourceProgress(new Map([[-10, { seconds: 615, played: false, lastPlayedAt: 9000 }]]), 10_000, false);
    expect(lib.position(-10)).toMatchObject({ seconds: 615, at: 9000, source: "putio", watchedAt: 9000 });
    // Played with 0 s: finished at the read, unless something newer was saved here.
    (await lib.sources()).noteSourceProgress(new Map([[-10, { seconds: 0, played: true, lastPlayedAt: 9500 }]]), 11_000, false);
    expect(lib.isWatched(-10)).toBe(true);
    expect(lib.watchedAt(-10)).toBe(11_000);
    expect(lib.position(-10)).toMatchObject({ seconds: 0, at: 11_000, watchedAt: 9500, pending: false });
    // Not played, 0 s, played on the server after our position: reset.
    lib.noteProgress(-12, 400, 1200, 1000);
    (await lib.sources()).noteSourceProgress(new Map([[-12, { seconds: 0, played: false, lastPlayedAt: 2000 }]]), 3000, false);
    expect(lib.position(-12)?.seconds).toBe(0);
  });
  it("noteSourceProgress keeps what was saved here after the read began, or after the server's last play", async () => {
    lib.noteProgress(-10, 900, 1200, 10_000);
    (await lib.sources()).noteSourceProgress(new Map([[-10, { seconds: 0, played: true, lastPlayedAt: 1000 }]]), 9_995, false);
    expect(lib.isWatched(-10)).toBe(false);
    expect(lib.position(-10)?.seconds).toBe(900);
    (await lib.sources()).noteSourceProgress(new Map([[-10, { seconds: 0, played: false, lastPlayedAt: 5000 }]]), 20_000, false);
    expect(lib.position(-10)?.seconds).toBe(900);
    (await lib.sources()).noteSourceProgress(new Map([[-10, { seconds: 0, played: false }]]), 20_000, false);
    expect(lib.position(-10)?.seconds).toBe(900);
  });
  it("a position with no play date is as of the read, undated on a source's first read", async () => {
    (await lib.sources()).noteSourceProgress(new Map([[-10, { seconds: 600, played: false }]]), 10_000, true);
    expect(lib.position(-10)).toMatchObject({ seconds: 600, at: 10_000, watchedAt: undefined });
    (await lib.sources()).noteSourceProgress(new Map([[-11, { seconds: 600, played: false }]]), 10_000, false);
    expect(lib.position(-11)).toMatchObject({ seconds: 600, at: 10_000, watchedAt: 10_000 });
  });
  it("played only on the server: watched, no Up Next card, and kept across a reload until the server says otherwise", async () => {
    const e1 = jf(-10, "e1");
    const known = { tmdbID: 1399, kind: "tv" as const, season: 1, episode: 1 };
    await (await lib.sources()).applySource("jf:s1", { items: [{ entry: e1, known, progress: { seconds: 0, played: true, lastPlayedAt: 500 } }], complete: true }, deps, 1000);
    expect(lib.isWatched(-10)).toBe(true);
    expect(lib.watchedAt(-10)).toBeUndefined();
    expect(lib.continueWatchingItems()).toEqual([]);
    expect(new LibraryIndex().isWatched(-10)).toBe(true);
    // Unmarked on the server (no progress at all in the read: native reads it as not played).
    lib.markTitleSeen("m:1"); // unrelated mark stays
    await (await lib.sources()).applySource("jf:s1", { items: [{ entry: e1, known }], complete: true }, deps, 2000);
    expect(lib.isWatched(-10)).toBe(false);
    expect(lib.titleMarks()["m:1"]?.watched).toBe(true);
  });
  it("another profile takes nothing from servers", async () => {
    lib.adoptWatchState({ positions: {}, hiddenCards: {}, log: [], seen: {} }, false);
    (await lib.sources()).noteSourceProgress(new Map([[-10, { seconds: 615, played: false, lastPlayedAt: 9000 }]]), 10_000, false);
    expect(lib.position(-10)).toBeUndefined();
  });
  it("best copy: last watched, then put.io, then the first", () => {
    const a = jf(-10, "a"), b = putio(5, "b.mkv"), c = jf(-11, "c");
    expect(lib.bestCopy([a, b, c])).toBe(b);
    lib.noteProgress(-11, 300, 1200, 5000);
    expect(lib.bestCopy([a, b, c])).toBe(c);
    expect(lib.bestCopy([a, c].slice(0, 1))).toBe(a);
    expect(lib.bestCopy([])).toBeUndefined();
  });
  it("put.io-only helpers", () => {
    expect(isPutioEntry(putio(5, "x"))).toBe(true);
    expect(isPutioEntry(jf(-10, "a"))).toBe(false);
    expect(sourceKeyOf(putio(5, "x"))).toBe("putio");
    expect(sourceKeyOf(jf(-10, "a"))).toBe("jf:s1");
    expect(sourceKeyOf({ id: -1, name: "x", startFrom: 0, source: { kind: "plex", serverID: "p", ratingKey: "1", fileKey: "-1" } })).toBe("px:p");
    expect(sourceKeyOf({ id: -1, name: "x", startFrom: 0, source: { kind: "webdav", sourceID: "d", path: "/x", fileKey: "-1" } })).toBe("dav:d");
    expect(sourceKeyOf({ id: -1, name: "x", startFrom: 0, source: { kind: "folder", sourceID: "f", relativePath: "x", fileKey: "-1" } })).toBe("dir:f");
  });
  it("clear({ keepSources }) keeps media-server entries and their watch state, drops put.io's", async () => {
    await (await lib.sources()).applySource("jf:s1", { items: [{ entry: jf(-10, "a") }], complete: true }, deps);
    lib.noteProgress(-10, 300, 1200, 5000);
    lib.noteProgress(7, 300, 1200, 5000);
    lib.notePlay(-10, 300, 1200, false, 5000);
    lib.notePlay(7, 300, 1200, false, 5000);
    lib.clear({ keepSources: true });
    expect(lib.entries.map((e) => e.id)).toEqual([-10]);
    expect(lib.sourceStatus("jf:s1")).toBeDefined();
    expect(lib.position(-10)?.seconds).toBe(300);
    expect(lib.position(7)).toBeUndefined();
    expect(lib.exportWatchState().log.map((e) => e.fileID)).toEqual([-10]);
    expect(new LibraryIndex().entries.map((e) => e.id)).toEqual([-10]);
    lib.clear();
    expect(lib.entries).toEqual([]);
    expect(lib.sourceStatus("jf:s1")).toBeUndefined();
  });
  it("clear({ keepSources }) keeps Fix Match choices of media-server files and re-marks their watched titles", async () => {
    lib.fixMatch({ kind: "files", ids: [-10] }, { tmdbID: 77, mediaType: "movie", title: "Chosen" });
    lib.fixMatch({ kind: "files", ids: [7] }, { tmdbID: 78, mediaType: "movie", title: "Put.io's" });
    await (await lib.sources()).applySource("jf:s1", { items: [{ entry: jf(-10, "a") }], complete: true }, deps);
    lib.noteWatched(-10, 1200, 5000);
    lib.clear({ keepSources: true });
    expect(lib.overrideOf({ id: -10, name: "a.mkv" })?.tmdbID).toBe(77);
    expect(lib.overrideOf({ id: 7, name: "b.mkv" })).toBeUndefined();
    expect(lib.hasWatchedMark({ tmdbID: 77, kind: "movie" })).toBe(true);
  });
  it("a read that ends after a sign-out writes nothing", async () => {
    let release!: () => void;
    const slow = { ...deps, details: (_kind: "movie" | "tv", id: number) => new Promise<{ title: string }>((r) => { release = () => r({ title: `Movie ${id}` }); }) };
    const read = (await lib.sources()).applySource("jf:s1", { items: [{ entry: jf(-10, "a"), known: { tmdbID: 5, kind: "movie" } }], complete: true }, slow);
    await Promise.resolve();
    lib.clear();
    release();
    await read;
    expect(lib.entries).toEqual([]);
    expect(lib.sourceStatus("jf:s1")).toBeUndefined();
  });
  it("a read of a source removed meanwhile writes nothing; other sources' reads still land", async () => {
    let release!: () => void;
    const slow = { ...deps, details: (_kind: "movie" | "tv", id: number) => new Promise<{ title: string }>((r) => { release = () => r({ title: `Movie ${id}` }); }) };
    const read = (await lib.sources()).applySource("jf:s1", { items: [{ entry: jf(-10, "a"), known: { tmdbID: 5, kind: "movie" } }], complete: true }, slow);
    await Promise.resolve();
    (await lib.sources()).removeSource("jf:s1");
    await (await lib.sources()).applySource("dav:d1", { items: [{ entry: { id: -20, name: "x.mkv", startFrom: 0, source: { kind: "webdav", sourceID: "d1", path: "/x.mkv", fileKey: "-40960" } } }], complete: true }, deps);
    release();
    await read;
    expect(lib.entries.map((e) => e.id)).toEqual([-20]);
    expect(lib.sourceStatus("jf:s1")).toBeUndefined();
  });
  it("the sign-out checkpoint is when the writes are handed out: a sign-out during the server's read drops it", async () => {
    const s = await lib.sources();
    // The server's network read runs here, after the writes were fetched; put.io is signed out meanwhile.
    lib.clear({ keepSources: true });
    await s.applySource("jf:s1", { items: [{ entry: jf(-10, "a") }], complete: true }, deps);
    expect(lib.entries).toEqual([]);
    expect(lib.sourceStatus("jf:s1")).toBeUndefined();
  });
  it("the removal checkpoint is when the writes are handed out: a source removed during its read writes nothing", async () => {
    const s = await lib.sources();
    (await lib.sources()).removeSource("jf:s1");
    await s.applySource("jf:s1", { items: [{ entry: jf(-10, "a") }], complete: true }, deps);
    await s.applySource("dav:d1", { items: [{ entry: { id: -20, name: "x.mkv", startFrom: 0, source: { kind: "webdav", sourceID: "d1", path: "/x.mkv", fileKey: "-40960" } } }], complete: true }, deps);
    expect(lib.entries.map((e) => e.id)).toEqual([-20]);
    // Writes fetched after the removal (the server added again) read it as usual.
    await (await lib.sources()).applySource("jf:s1", { items: [{ entry: jf(-10, "a") }], complete: true }, deps);
    expect(lib.entries.map((e) => e.id).sort((a, b) => a - b)).toEqual([-20, -10]);
  });
  it("sourcesReadAt: the oldest media-server read (0 when none); heldSourceKeys: the servers with entries or a read", async () => {
    expect(lib.sourcesReadAt()).toBe(0);
    expect(lib.heldSourceKeys()).toEqual([]);
    const s = await lib.sources();
    await s.applySource("jf:s1", { items: [{ entry: jf(-10, "a") }], complete: true }, deps, 3000);
    await s.applySource("dav:d1", { items: [], complete: true }, deps, 2000);
    expect(lib.sourcesReadAt()).toBe(2000);
    expect(lib.heldSourceKeys().sort()).toEqual(["dav:d1", "jf:s1"]);
  });
  it("touch shows a change made outside (media servers being read)", () => {
    let shown = 0;
    lib.subscribe(() => { shown++; });
    lib.touch();
    expect(shown).toBe(1);
  });
  it("a put.io update replaces only put.io's entries", async () => {
    await (await lib.sources()).applySource("jf:s1", { items: [{ entry: jf(-10, "a") }], complete: true }, deps);
    const fakePutio = { list: async () => ({ files: [], parent: { id: 0, name: "", file_type: "FOLDER" } }) } as unknown as import("../api/putio").PutioClient;
    await lib.refresh(fakePutio, deps.search);
    expect(lib.entries.map((e) => e.id)).toEqual([-10]);
    expect(lib.sourceStatus("jf:s1")).toBeDefined();
  });
});
