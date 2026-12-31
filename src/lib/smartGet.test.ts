import { beforeEach, describe, expect, it, vi } from "vitest";
import { PutioError, type PutioFile, type PutioTransfer } from "../api/putio";
import type { ReleaseSnapshot } from "../api/sources";
import type { Release } from "../api/sources/types";
import { parseReleaseName } from "./releaseName";
import { defaultSettings, withoutOldFolderPicks } from "./settings";
import type { GetTarget } from "./releaseQuery";
import { destination, displayPath, ensureFolder, folderName, folderPath, PACK_SEEDER_FACTOR, pendingTransfers, pickRelease, placeRelease, seasonDecision, seasonQuestionText, sendToPutio, savePendingTransfers, smartGet, AlreadyAdded, GetRefused, checkAlreadyAdded, WEAK_SEEDERS, type SmartGetDeps } from "./smartGet";
import type { PutioClient } from "../api/putio";

const GB = 1_000_000_000;
const release = (name: string, seeders: number | undefined, sizeBytes?: number): Release => ({ name, link: name, seeders, sizeBytes, sources: ["test"], parsed: parseReleaseName(name) });
const rule = (resolution: number | null, maxSizeGB: number | null = null) => ({ resolution, maxSizeGB });

describe("pickRelease", () => {
  const all = [
    release("Dune.Part.Two.2024.2160p.WEB-DL", 400, 30 * GB),
    release("Dune.Part.Two.2024.1080p.WEB-DL", 120, 6 * GB),
    release("Dune.Part.Two.2024.1080p.BluRay", 300, 14 * GB),
    release("Dune.Part.Two.2024.720p.WEB", 900, 2 * GB),
    release("Dune.Part.Two.2024.HDCAM", 5000),
  ];

  it("takes the preferred quality with the most seeders", () => {
    expect(pickRelease(all, rule(1080))?.name).toBe("Dune.Part.Two.2024.1080p.BluRay");
  });

  it("keeps under the size cap; unknown sizes are allowed", () => {
    expect(pickRelease(all, rule(1080, 10))?.name).toBe("Dune.Part.Two.2024.1080p.WEB-DL");
    expect(pickRelease(all, rule(2160, 10))?.name).toBe("Dune.Part.Two.2024.1080p.WEB-DL");
    expect(pickRelease([release("X.2024.1080p.WEB", 5)], rule(1080, 1))?.name).toBe("X.2024.1080p.WEB");
  });

  it("falls back to lower before higher, and never a camera copy", () => {
    expect(pickRelease(all.filter((r) => !r.name.includes("1080p")), rule(1080))?.name).toBe("Dune.Part.Two.2024.720p.WEB");
    expect(pickRelease([all[4], all[0]], rule(720))?.name).toBe("Dune.Part.Two.2024.2160p.WEB-DL");
  });

  it("takes another poor copy only when there's nothing better, and never a recording", () => {
    const line = release("X.2024.1080p.HDRip.LiNE", 900), web = release("X.2024.720p.WEB", 5), cam = release("X.2024.HDCAM.1080p.WEB-DL", 9000);
    expect(pickRelease([cam, line, web], rule(1080))).toBe(web);
    expect(pickRelease([cam, line], rule(1080))).toBe(line);
    expect(pickRelease([cam], rule(1080))).toBeUndefined();
  });

  it("Best takes the highest quality there is", () => {
    expect(pickRelease(all, rule(null))?.name).toBe("Dune.Part.Two.2024.2160p.WEB-DL");
  });

  it("never sends a dead release, but allows unknown seeders when nothing says", () => {
    expect(pickRelease([release("A.1080p", 0), release("B.720p", 3)], rule(1080))?.name).toBe("B.720p");
    expect(pickRelease([release("A.1080p", 0)], rule(1080))).toBeUndefined();
    expect(pickRelease([release("A.1080p", undefined)], rule(1080))?.name).toBe("A.1080p");
  });
});

describe("folders", () => {
  const defaults = { moviesFolder: null, tvFolder: null, seasonFolders: true };

  it("matches the iPhone app's default folders: Movies and TV Series at the top of put.io", () => {
    expect(folderPath("movie", "Dune: Part Two")).toEqual(["Movies"]);
    expect(folderPath("tv", "Severance", 2)).toEqual(["TV Series", "Severance", "Season 2"]);
    expect(folderName(" AC/DC ")).toBe("AC-DC");
  });

  it("uses the folders picked in Settings, by id", () => {
    const picked = { moviesFolder: { id: 11, path: "Media/Films" }, tvFolder: { id: 22, path: "Media/Shows" }, seasonFolders: false };
    expect(destination(picked, "movie", "Dune")).toEqual({ rootID: 11, path: [] });
    expect(destination(picked, "tv", "Severance", 2)).toEqual({ rootID: 22, path: ["Severance"] });
    expect(destination(defaults, "tv", "Severance", 2)).toEqual({ rootID: 0, path: ["TV Series", "Severance", "Season 2"] });
    expect(displayPath(picked, "tv", "Severance", 2)).toBe("Media/Shows/Severance");
    expect(displayPath(defaults, "tv", "Severance", 2)).toBe("TV Series/Severance/Season 2");
    expect(displayPath({ ...defaults, seasonFolders: false }, "tv", "Severance", 2)).toBe("TV Series/Severance");
    expect(displayPath(defaults, "movie", "Dune")).toBe("Movies");
  });

  it("finds the user's own folders ignoring case instead of making new ones", async () => {
    const tree: Record<number, PutioFile[]> = { 0: [{ id: 5, name: "tv series ", file_type: "FOLDER" }, { id: 6, name: "Movies 4K", file_type: "FOLDER" }] };
    const created: string[] = [];
    let next = 100;
    const putio = {
      list: async (id: number) => ({ files: tree[id] ?? [] }),
      createFolder: async (name: string, parent: number) => {
        created.push(name);
        const folder = { id: next++, name, file_type: "FOLDER" };
        (tree[parent] ??= []).push(folder);
        return folder;
      },
    };
    const { rootID, path } = destination(defaults, "tv", "Severance", 2);
    const season = await ensureFolder(putio, rootID, path);
    expect(created).toEqual(["Severance", "Season 2"]);
    expect(tree[5].map((f) => f.name)).toEqual(["Severance"]);
    expect(season).toBe(101);
    await ensureFolder(putio, 0, ["Movies"]);
    expect(created.at(-1)).toBe("Movies"); // "Movies 4K" isn't "Movies"
  });

  it("sends a Settings pick of the old AMDB/Movies or AMDB/TV back to the default", () => {
    const old = { ...defaultSettings, moviesFolder: { id: 5, path: "AMDB/Movies" }, tvFolder: { id: 6, path: "amdb/TV" } };
    expect(withoutOldFolderPicks(old)).toMatchObject({ moviesFolder: null, tvFolder: null });
    const byID = { ...defaultSettings, moviesFolder: { id: 5, path: "Renamed" }, tvFolder: { id: 22, path: "Media/Shows" } };
    expect(withoutOldFolderPicks(byID, new Set([5]))).toMatchObject({ moviesFolder: null, tvFolder: { id: 22, path: "Media/Shows" } });
    const inside = { ...defaultSettings, moviesFolder: { id: 7, path: "AMDB/Movies/4K" } };
    expect(withoutOldFolderPicks(inside)).toBe(inside);
  });
});

describe("smartGet", () => {
  const sent: Release[] = [];
  const snap = (releases: Release[], extra: Partial<ReleaseSnapshot & { asked: number }> = {}) => ({ releases, failures: [], pending: [], asked: 2, ...extra });
  const base = (search: SmartGetDeps["search"], extra: Partial<SmartGetDeps> = {}): SmartGetDeps => ({
    search, sourceName: (id) => id.toUpperCase(), rule: rule(1080, 10), check: async () => undefined,
    send: async (r) => { sent.push(r); return { id: 7 } as PutioTransfer; }, ...extra,
  });
  const target = { item: { tmdbID: 1, kind: "movie", title: "X" } } as GetTarget;
  beforeEach(() => { sent.length = 0; });

  it("sends the best release", async () => {
    const result = await smartGet(target, base(async () => snap([release("X.2024.720p.WEB", 5), release("X.2024.1080p.WEB", 50)])));
    expect(result).toMatchObject({ kind: "sent", release: { name: "X.2024.1080p.WEB" }, transfer: { id: 7 } });
    expect(sent).toHaveLength(1);
  });

  it("a search that can't run (no source to ask) says why, in the search's own words", async () => {
    const result = await smartGet(target, base(async () => { throw new Error("Still reading search-sources.json…"); }));
    expect(result).toEqual({ kind: "failed", message: "Still reading search-sources.json…" });
  });

  it("names sources when every one failed and nothing came back", async () => {
    const failures = [{ source: "knaben", message: "x" }, { source: "eztv", message: "y" }];
    expect(await smartGet(target, base(async () => snap([], { failures })))).toEqual({ kind: "noMatch", reason: { kind: "sourcesDidNotAnswer", names: ["KNABEN", "EZTV"] } });
  });

  it("says nothing was found, naming the sources that failed", async () => {
    expect(await smartGet(target, base(async () => snap([], { failures: [{ source: "eztv", message: "y" }] }))))
      .toEqual({ kind: "noMatch", reason: { kind: "nothingFound", failed: ["EZTV"] } });
    expect(await smartGet(target, base(async () => snap([])))).toEqual({ kind: "noMatch", reason: { kind: "nothingFound", failed: [] } });
  });

  it("says why none is usable, counting hidden and checked-out fakes", async () => {
    const releases = [release("X.2024.1080p.WEB", 0), release("X.2024.1080p.BluRay", 9)];
    const result = await smartGet(target, base(async () => snap(releases, { hidden: 1, failures: [{ source: "eztv", message: "y" }] }), { check: async () => ({ kind: "knownBad" }) }));
    expect(result).toEqual({ kind: "noMatch", reason: { kind: "noneUsable", found: 3, dead: 1, tooBig: 0, discImage: 0, fake: 2, failed: ["EZTV"] } });
    expect(sent).toHaveLength(0);
  });

  it("is noneUsable when only hidden fakes were found", async () => {
    expect(await smartGet(target, base(async () => snap([], { hidden: 2 })))).toMatchObject({ kind: "noMatch", reason: { kind: "noneUsable", found: 2, fake: 2 } });
  });

  it("fails with a readable message when the search or put.io throws", async () => {
    expect(await smartGet(target, base(async () => { throw new Error("Pick a season or an episode to search for."); })))
      .toEqual({ kind: "failed", message: "Pick a season or an episode to search for." });
    const result = await smartGet(target, base(async () => snap([release("X.2024.1080p.WEB", 5)]), { send: async () => { throw new PutioError(400, "put.io 400"); } }));
    expect(result.kind).toBe("failed");
    expect(JSON.stringify(result)).not.toContain("400");
  });
});

describe("seasonDecision", () => {
  const ep = (seeders: number) => release("Old.Show.S01E01.720p.HDTV", seeders, 1 * GB);
  const pack = (seeders: number, gb = 8) => release("Old.Show.S01.720p.HDTV", seeders, gb * GB);

  it("uses the native thresholds", () => {
    expect(WEAK_SEEDERS).toBe(5);
    expect(PACK_SEEDER_FACTOR).toBe(3);
  });

  it("offers a healthy pack when the episode is missing", () => {
    expect(seasonDecision(undefined, [pack(180, 12)], rule(720, 10), 10)).toEqual({ kind: "offer", pack: pack(180, 12) });
  });

  it("offers the pack for a weak episode when it has at least 3× the seeders", () => {
    expect(seasonDecision(ep(2), [pack(7)], rule(720, 10), 10)).toMatchObject({ kind: "offer", pack: { seeders: 7 } });
    expect(seasonDecision(ep(2), [pack(6)], rule(720, 10), 10)).toMatchObject({ kind: "offer" });
  });

  it("keeps the weak episode when the pack isn't much better", () => {
    expect(seasonDecision(ep(2), [pack(4)], rule(720, 10), 10)).toEqual({ kind: "episode", release: ep(2) });
  });

  it("keeps a healthy episode whatever the pack", () => {
    expect(seasonDecision(ep(9), [pack(900)], rule(720, 10), 10)).toEqual({ kind: "episode", release: ep(9) });
  });

  it("multiplies the size cap by the season's episodes", () => {
    expect(seasonDecision(undefined, [pack(50, 95)], rule(720, 10), 10)).toMatchObject({ kind: "offer" });
    expect(seasonDecision(undefined, [pack(50, 120)], rule(720, 10), 10)).toEqual({ kind: "none" });
    expect(seasonDecision(undefined, [pack(50, 95)], rule(720, 10), 8)).toEqual({ kind: "none" });
  });

  it("has no pack cap when the episode count is unknown", () => {
    expect(seasonDecision(undefined, [pack(50, 200)], rule(720, 10), undefined)).toMatchObject({ kind: "offer" });
  });

  it("is none when there's neither", () => {
    expect(seasonDecision(undefined, [], rule(720, 10), 10)).toEqual({ kind: "none" });
  });
});

describe("smartGet for an episode", () => {
  const sent: Release[] = [];
  const target = { item: { tmdbID: 9, kind: "tv", title: "Old Show" }, season: 1, episode: 1 } as GetTarget;
  const snap = (releases: Release[]) => ({ releases, failures: [], pending: [], asked: 2 });
  const deps = (episode: Release[], season: Release[], extra: Partial<SmartGetDeps> = {}) => {
    const asked: GetTarget[] = [];
    const d: SmartGetDeps = {
      search: async (t) => { asked.push(t); return snap(t.episode !== undefined ? episode : season); },
      sourceName: (id) => id, rule: rule(720, 10), check: async () => undefined,
      send: async (r) => { sent.push(r); return { id: 8 } as PutioTransfer; },
      seasonEpisodes: async () => 10, ...extra,
    };
    return { d, asked };
  };
  beforeEach(() => { sent.length = 0; });

  it("never looks at the season for a healthy episode", async () => {
    const good = release("Old.Show.S01E01.720p.WEB", 9, GB);
    const { d, asked } = deps([good], [release("Old.Show.S01.720p.WEB", 900, 8 * GB)]);
    expect(await smartGet(target, d)).toMatchObject({ kind: "sent", release: good });
    expect(asked).toHaveLength(1);
  });

  it("offers the season for a missing episode and sends nothing", async () => {
    const pack = release("Old.Show.S01.1080p.WEB", 180, 12 * GB);
    const { d, asked } = deps([], [pack]);
    expect(await smartGet(target, d)).toEqual({ kind: "seasonOffer", offer: { pack, episode: undefined, season: 1, episodeNumber: 1, packEpisodes: 10 } });
    expect(asked.map((t) => t.episode)).toEqual([1, undefined]);
    expect(asked[1].season).toBe(1);
    expect(sent).toHaveLength(0);
  });

  it("offers a much better pack for a weak episode", async () => {
    const weak = release("Old.Show.S01E01.720p.HDTV", 2, GB);
    const pack = release("Old.Show.S01.720p.HDTV", 9, 8 * GB);
    expect(await smartGet(target, deps([weak], [pack]).d)).toMatchObject({ kind: "seasonOffer", offer: { pack, episode: weak } });
  });

  it("sends the weak episode when the pack isn't much better", async () => {
    const weak = release("Old.Show.S01E01.720p.HDTV", 2, GB);
    expect(await smartGet(target, deps([weak], [release("Old.Show.S01.720p.HDTV", 4, 8 * GB)]).d)).toMatchObject({ kind: "sent", release: weak });
    expect(sent).toEqual([weak]);
  });

  it("says the season was checked when neither is usable", async () => {
    const result = await smartGet(target, deps([], [release("Old.Show.S01.2160p.WEB", 180, 120 * GB)]).d);
    expect(result).toEqual({ kind: "noMatch", reason: { kind: "nothingFound", failed: [] }, seasonChecked: true });
  });

  it("checks the pack's files like any winner", async () => {
    const pack = release("Old.Show.S01.720p.HDTV", 90, 8 * GB);
    const result = await smartGet(target, deps([], [pack], { check: async (r) => (r === pack ? { kind: "knownBad" } : undefined) }).d);
    expect(result).toMatchObject({ kind: "noMatch", seasonChecked: true });
  });

  it("allows any pack size when the episode count is unknown", async () => {
    const pack = release("Old.Show.S01.2160p.WEB", 180, 200 * GB);
    expect(await smartGet(target, deps([], [pack], { seasonEpisodes: async () => undefined }).d)).toMatchObject({ kind: "seasonOffer", offer: { pack } });
  });
});

describe("seasonQuestionText", () => {
  const pack = release("Old.Show.S01.1080p.WEB", 180, 12_400_000_000);
  it("words a missing episode as the spec", () => {
    expect(seasonQuestionText({ pack, season: 1, episodeNumber: 1 })).toBe("Episode 1 isn't available. Download all of Season 1 instead? (12.4 GB · 180 seeders)");
  });
  it("words a weak episode as the spec", () => {
    expect(seasonQuestionText({ pack, episode: release("Old.Show.S01E01.720p", 2), season: 1, episodeNumber: 1 }))
      .toBe("Episode 1 has only 2 seeders and may not finish. Download all of Season 1 instead? (12.4 GB · 180 seeders)");
    expect(seasonQuestionText({ pack, episode: release("Old.Show.S01E01.720p", 1), season: 1, episodeNumber: 1 })).toContain("only 1 seeder and");
  });
});

describe("sendToPutio", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    globalThis.localStorage = {
      getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k), clear: () => store.clear(), key: () => null, length: 0,
    } as Storage;
  });
  const putio = (id: number) => ({
    list: async () => ({ files: [] }), createFolder: async (name: string) => ({ id: name.length, name, file_type: "FOLDER" }),
    addTransfer: async () => ({ id }),
  }) as unknown as PutioClient;
  const folders = { moviesFolder: null, tvFolder: null, seasonFolders: true };
  const target = { tmdbID: 7, kind: "tv" as const, title: "Show", season: 3 };

  it("keeps the info-hash of the magnet link sent, for the marks", async () => {
    const hash = "c12fe1c06bba254a9dc9f519b335aa7c1367a88a";
    await sendToPutio(putio(11), { ...release("Show.S03.1080p", 9), link: `magnet:?xt=urn:btih:${hash.toUpperCase()}&dn=x` }, target, folders);
    expect(pendingTransfers()[0]).toMatchObject({ transferID: 11, infoHash: hash });
  });
  it("falls back to the release's own hash for a link that isn't a magnet", async () => {
    await sendToPutio(putio(12), { ...release("Show.S03.1080p", 9), link: "https://example.com/x.torrent", infoHash: "abc" }, target, folders);
    expect(pendingTransfers()[0]).toMatchObject({ transferID: 12, infoHash: "abc" });
  });
});

describe("already added", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    globalThis.localStorage = {
      getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k), clear: () => store.clear(), key: () => null, length: 0,
    } as Storage;
  });
  const hex = "c12fe1c06bba254a9dc9f519b335aa7c1367a88a";
  const magnet = (h: string) => `magnet:?xt=urn:btih:${h}&dn=x`;
  const rel = { ...release("Show.S03.1080p", 9), link: magnet(hex.toUpperCase()) };
  const folders = { moviesFolder: null, tvFolder: null, seasonFolders: true };
  const target = { tmdbID: 7, kind: "tv" as const, title: "Show", season: 3 };
  interface Fake { transfers?: () => Promise<PutioTransfer[]>; addTransfer?: () => Promise<PutioTransfer> }
  const fake = (f: Fake = {}) => {
    const calls = { add: 0, list: 0, transfers: 0 };
    const client = {
      list: async () => { calls.list += 1; return { files: [] }; }, createFolder: async (name: string) => ({ id: name.length, name, file_type: "FOLDER" }),
      transfers: async () => { calls.transfers += 1; return f.transfers ? f.transfers() : []; },
      addTransfer: async () => { calls.add += 1; return f.addTransfer ? f.addTransfer() : { id: 1 }; },
    } as unknown as PutioClient;
    return { client, calls };
  };

  it("a running transfer with the hash: AlreadyAdded downloading, and it is tracked with the target", async () => {
    const { client, calls } = fake({ transfers: async () => [{ id: 77, status: "DOWNLOADING", percent_done: 41.6, hash: hex }] });
    const error = await sendToPutio(client, rel, target, folders).catch((e) => e);
    expect(error).toBeInstanceOf(AlreadyAdded);
    expect(error).toMatchObject({ state: "downloading", message: "Already downloading: 42%." });
    expect(calls.add).toBe(0);
    expect(pendingTransfers()[0]).toMatchObject({ transferID: 77, tmdbID: 7, season: 3, infoHash: hex });
  });
  it("one already followed is not saved twice", async () => {
    const { client } = fake({ transfers: async () => [{ id: 77, status: "DOWNLOADING", hash: hex.toUpperCase() }] });
    await sendToPutio(client, rel, target, folders).catch(() => {});
    await sendToPutio(client, rel, target, folders).catch(() => {});
    expect(pendingTransfers()).toHaveLength(1);
  });
  it("a completed transfer: AlreadyAdded inPutio", async () => {
    const { client } = fake({ transfers: async () => [{ id: 5, status: "COMPLETED", hash: hex }] });
    const error = await sendToPutio(client, rel, target, folders).catch((e) => e);
    expect(error).toMatchObject({ state: "inPutio", message: "Already in your put.io." });
    expect(pendingTransfers()).toHaveLength(0);
  });
  it("a failed transfer with the hash does not block", async () => {
    const { client, calls } = fake({ transfers: async () => [{ id: 5, status: "ERROR", hash: hex }] });
    await sendToPutio(client, rel, target, folders);
    expect(calls.add).toBe(1);
  });
  it("base32 hashes compare equal to hex", async () => {
    const base32 = "YEX6DQDLXISUVHOJ6UM3GNNKPQJWPKEK";
    const { client } = fake({ transfers: async () => [{ id: 9, status: "COMPLETED", hash: hex }] });
    const error = await sendToPutio(client, { ...rel, link: magnet(base32) }, target, folders).catch((e) => e);
    expect(error).toBeInstanceOf(AlreadyAdded);
  });
  it("transfers() failing skips the check and sends", async () => {
    const { client, calls } = fake({ transfers: async () => { throw new Error("offline"); } });
    await sendToPutio(client, rel, target, folders);
    expect(calls.add).toBe(1);
  });
  it("a 400 with the hash in put.io: AlreadyAdded", async () => {
    let n = 0;
    const { client } = fake({
      transfers: async () => (n++ === 0 ? [] : [{ id: 8, status: "COMPLETED", hash: hex }]),
      addTransfer: async () => { throw new PutioError(400, "bad"); },
    });
    expect(await sendToPutio(client, rel, target, folders).catch((e) => e)).toMatchObject({ state: "inPutio" });
  });
  it("a 400 without it: GetRefused, no folder retry", async () => {
    const { client, calls } = fake({ addTransfer: async () => { throw new PutioError(400, "bad"); } });
    const error = await sendToPutio(client, rel, target, folders).catch((e) => e);
    expect(error).toBeInstanceOf(GetRefused);
    expect(error.message).toBe("put.io refused this version. Try another one.");
    expect(calls.add).toBe(1);
    expect(calls.list).toBe(3); // one walk down the folders, not a second
  });
  it("checkAlreadyAdded finds a tracked transfer by id when the list lacks its hash", async () => {
    const putio = { transfers: async () => [{ id: 3, status: "DOWNLOADING", percent_done: 10 }] };
    const tracked = [{ transferID: 3, infoHash: hex, tmdbID: 1, kind: "movie" as const, title: "x", releaseName: "x", addedAt: 0 }];
    await expect(checkAlreadyAdded(putio, hex, tracked)).rejects.toMatchObject({ state: "downloading" });
    await expect(checkAlreadyAdded(putio, undefined, tracked)).resolves.toBeUndefined();
  });
});

describe("keep one version when sending", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    globalThis.localStorage = {
      getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k), clear: () => store.clear(), key: () => null, length: 0,
    } as Storage;
  });
  const hex = "c12fe1c06bba254a9dc9f519b335aa7c1367a88a";
  const rel = { ...release("Dune.Part.Two.2160p", 9), link: `magnet:?xt=urn:btih:${hex}&dn=x` };
  const dune = { tmdbID: 5, kind: "movie" as const, title: "Dune" };
  const settings = { moviesFolder: null, tvFolder: null, seasonFolders: true, keepOneVersion: true };
  const tracked = (transferID: number, tmdbID: number, kind: "movie" | "tv" = "movie", season?: number, episode?: number) =>
    ({ transferID, tmdbID, kind, title: "T", season, episode, releaseName: "old", addedAt: 1 });
  const fake = (live: PutioTransfer[] | (() => Promise<PutioTransfer[]>), fail: { cancel?: boolean } = {}) => {
    const calls: string[] = [];
    const client = {
      list: async () => ({ files: [] }), createFolder: async (name: string) => ({ id: name.length, name, file_type: "FOLDER" }),
      transfers: async () => { calls.push("transfers"); return typeof live === "function" ? live() : live; },
      cancelTransfers: async (ids: number[]) => { calls.push(`cancel ${ids}`); if (fail.cancel) throw new Error("offline"); },
      deleteFiles: async (ids: number[]) => { calls.push(`delete ${ids}`); },
      addTransfer: async () => { calls.push("add"); return { id: 99 }; },
    } as unknown as PutioClient;
    return { client, calls };
  };

  it("cancels the same title's running download and deletes what it saved, right before sending", async () => {
    savePendingTransfers([tracked(70, 5), tracked(71, 6)]);
    const { client, calls } = fake([
      { id: 70, status: "DOWNLOADING", file_id: 700, save_parent_id: 10 },
      { id: 71, status: "DOWNLOADING", file_id: 710 },
    ]);
    await sendToPutio(client, rel, dune, settings);
    expect(calls).toEqual(["transfers", "cancel 70", "delete 700", "add"]);
    expect(pendingTransfers().map((p) => p.transferID)).toEqual([99, 71]);
  });

  it("turned off, nothing is cancelled", async () => {
    savePendingTransfers([tracked(70, 5)]);
    const { client, calls } = fake([{ id: 70, status: "DOWNLOADING", file_id: 700 }]);
    await sendToPutio(client, rel, dune, { ...settings, keepOneVersion: false });
    expect(calls).toEqual(["transfers", "add"]);
    expect(pendingTransfers().map((p) => p.transferID)).toEqual([99, 70]);
  });

  it("a refused Get cancels nothing", async () => {
    savePendingTransfers([tracked(70, 5)]);
    const { client, calls } = fake([{ id: 70, status: "DOWNLOADING", file_id: 700 }, { id: 72, status: "COMPLETED", hash: hex }]);
    await expect(sendToPutio(client, rel, dune, settings)).rejects.toBeInstanceOf(AlreadyAdded);
    expect(calls).toEqual(["transfers"]);
  });

  it("a finished download is never cancelled or deleted, nor a running one it doesn't cover", async () => {
    savePendingTransfers([tracked(70, 5), tracked(73, 9, "tv", 2)]);
    const { client, calls } = fake([{ id: 70, status: "COMPLETED", file_id: 700 }, { id: 73, status: "DOWNLOADING", file_id: 730 }]);
    await sendToPutio(client, rel, dune, settings);
    await sendToPutio(client, { ...release("Show.S02E03.1080p", 9), link: "magnet:?xt=urn:btih:aaaa&dn=e" }, { tmdbID: 9, kind: "tv", title: "Show", season: 2, episode: 3 }, settings);
    expect(calls.filter((c) => c.startsWith("cancel") || c.startsWith("delete"))).toEqual([]);
  });

  it("a season pack sent for an episode is recorded as a pack; a single episode isn't", async () => {
    const { client } = fake([]);
    await sendToPutio(client, { ...release("Show.S02.1080p", 9), link: "magnet:?xt=urn:btih:bbbb&dn=p" }, { tmdbID: 9, kind: "tv", title: "Show", season: 2, episode: 2 }, settings);
    expect(pendingTransfers()[0]).toMatchObject({ season: 2, episode: 2, pack: true });
    await sendToPutio(client, { ...release("Show.S02E02.1080p", 9), link: "magnet:?xt=urn:btih:cccc&dn=e" }, { tmdbID: 9, kind: "tv", title: "Show", season: 2, episode: 2 }, settings);
    expect(pendingTransfers()[0].pack).toBeUndefined();
  });

  it("a name with neither a season nor an episode tag stays one episode: it cancels nothing beyond its own episode", async () => {
    savePendingTransfers([tracked(81, 9, "tv", 2, 4), { ...tracked(82, 9, "tv", 2, 3), releaseName: "Show.S02E03.720p" }]);
    const { client, calls } = fake([{ id: 81, status: "DOWNLOADING", file_id: 810 }, { id: 82, status: "DOWNLOADING", file_id: 820 }]);
    await sendToPutio(client, { ...release("Show - 203 [1080p]", 9), link: "magnet:?xt=urn:btih:ffff&dn=t" }, { tmdbID: 9, kind: "tv", title: "Show", season: 2, episode: 3 }, settings);
    expect(pendingTransfers()[0].pack).toBeUndefined();
    expect(calls.filter((c) => c.startsWith("cancel") || c.startsWith("delete"))).toEqual(["cancel 82", "delete 820"]);
  });

  it("another E2 while a pack sent for E2 runs cancels nothing; a season Get cancels that pack", async () => {
    savePendingTransfers([{ ...tracked(80, 9, "tv", 2, 2), releaseName: "Show.S02.1080p", pack: true }]);
    const { client, calls } = fake([{ id: 80, status: "DOWNLOADING", file_id: 800 }]);
    await sendToPutio(client, { ...release("Show.S02E02.720p", 9), link: "magnet:?xt=urn:btih:dddd&dn=e" }, { tmdbID: 9, kind: "tv", title: "Show", season: 2, episode: 2 }, settings);
    expect(calls.filter((c) => c.startsWith("cancel") || c.startsWith("delete"))).toEqual([]);
    await sendToPutio(client, { ...release("Show.S02.2160p", 9), link: "magnet:?xt=urn:btih:eeee&dn=p" }, { tmdbID: 9, kind: "tv", title: "Show", season: 2 }, settings);
    expect(calls.filter((c) => c.startsWith("cancel") || c.startsWith("delete"))).toEqual(["cancel 80", "delete 800"]);
  });

  it("with put.io's transfer list unreadable, nothing is cancelled and the Get still goes", async () => {
    savePendingTransfers([tracked(70, 5)]);
    const { client, calls } = fake(async () => { throw new Error("offline"); });
    await sendToPutio(client, rel, dune, settings);
    expect(calls).toEqual(["transfers", "add"]);
  });

  it("a cancel put.io refuses leaves that download as it is", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    savePendingTransfers([tracked(70, 5)]);
    const { client, calls } = fake([{ id: 70, status: "DOWNLOADING", file_id: 700 }], { cancel: true });
    await sendToPutio(client, rel, dune, settings);
    expect(calls).toEqual(["transfers", "cancel 70", "add"]);
    expect(pendingTransfers().map((p) => p.transferID)).toEqual([99, 70]);
    warn.mockRestore();
  });

  it("a release without a hash still reads the list once to cancel", async () => {
    savePendingTransfers([tracked(70, 5)]);
    const { client, calls } = fake([{ id: 70, status: "IN_QUEUE" }]);
    await sendToPutio(client, { ...rel, link: "https://example.com/x.torrent" }, dune, settings);
    expect(calls).toEqual(["transfers", "cancel 70", "add"]);
  });
});

describe("placeRelease", () => {
  const sentTransfer = { id: 3 } as PutioTransfer;
  const steps = (log: string[], extra: Partial<Parameters<typeof placeRelease<string>>[0]> = {}) => ({
    roomOffer: async () => { log.push("offer"); return "offer" as string | undefined; },
    checkAlreadyAdded: async () => { log.push("check"); },
    makeRoom: async (_offer: string, run: () => Promise<void>) => { log.push("ask"); await run(); return "Made room."; },
    send: async () => { log.push("send"); return sentTransfer; },
    declined: (offer: string) => new Error(`declined ${offer}`),
    ...extra,
  });

  it("checks put.io for the version before asking to make room, and never asks when it's there", async () => {
    const log: string[] = [];
    const already = new AlreadyAdded("inPutio", { id: 9 } as PutioTransfer);
    const error = await placeRelease(steps(log, { checkAlreadyAdded: async () => { log.push("check"); throw already; } })).catch((e) => e);
    expect(error).toBe(already);
    expect(log).toEqual(["offer", "check"]);
  });

  it("then asks (the confirm step stays) and sends", async () => {
    const log: string[] = [];
    expect(await placeRelease(steps(log))).toEqual({ transfer: sentTransfer, note: "Made room." });
    expect(log).toEqual(["offer", "check", "ask", "send"]);
  });

  it("a download that fits is sent without a question", async () => {
    const log: string[] = [];
    expect(await placeRelease(steps(log, { roomOffer: async () => { log.push("offer"); return undefined; } }))).toEqual({ transfer: sentTransfer });
    expect(log).toEqual(["offer", "send"]);
  });

  it("sent without a question or a deletion after all: there's nothing to add", async () => {
    expect(await placeRelease(steps([], { makeRoom: async (_offer, run) => { await run(); return ""; } }))).toEqual({ transfer: sentTransfer });
  });

  it("a declined question sends nothing", async () => {
    const log: string[] = [];
    const error = await placeRelease(steps(log, { makeRoom: async () => { log.push("ask"); return undefined; } })).catch((e) => e);
    expect(error).toEqual(new Error("declined offer"));
    expect(log).toEqual(["offer", "check", "ask"]);
  });
});
