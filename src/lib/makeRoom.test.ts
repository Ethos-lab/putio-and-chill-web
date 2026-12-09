import { describe, expect, it } from "vitest";
import { availableToFree, candidateDetail, chosen, freedBy, isOutOfSpace, planRoom, requiredSpace, roomCandidates, seenText, shortfall, type RoomRules } from "./makeRoom";
import { entries, episode, folder, folders, friend, friendsFolders, rules, video } from "./makeRoom.fixture";

const ids = (r: RoomRules = rules, e = entries, f = folders) => roomCandidates(e, f, r).map((c) => c.id);

describe("fit check", () => {
  it("adds 2%", () => {
    expect(requiredSpace(1000)).toBe(1020);
    expect(shortfall(1000, 1020)).toBeUndefined();
    expect(shortfall(1000, 1019)).toBe(1);
    expect(shortfall(7_400_000_000, 2_100_000_000)).toBe(7_548_000_000 - 2_100_000_000);
  });
  it("never checks an unknown size or free space", () => {
    expect(shortfall(undefined, 10)).toBeUndefined();
    expect(shortfall(0, 10)).toBeUndefined();
    expect(shortfall(1000, undefined)).toBeUndefined();
  });
  it("recognises put.io's out-of-space errors leniently", () => {
    for (const m of ["Not enough disk space", "There is not enough space in your account.", "Insufficient storage", "No space left on device",
      "Your disk is full", "Disk quota exceeded", "Storage full", "out of space", "The download exceeds your available storage"]) {
      expect(isOutOfSpace(m), m).toBe(true);
    }
    for (const m of [undefined, null, "", "Tracker error", "No peers", "Invalid torrent", "Transfer limit reached", "Space Jam.mkv not found"]) {
      expect(isOutOfSpace(m), String(m)).toBe(false);
    }
  });
});

describe("what can go", () => {
  const T = Date.parse("2026-11-01T00:00:00Z");

  it("goes longest unseen first: the added date when never watched, then by id", () => {
    // No watch dates: everything orders by when put.io got it. The Collection folder is one download.
    expect(ids()).toEqual([22, 23, 211, 212, 15, 11, 12]);
  });

  it("puts what has no date at all (never watched, no added date) last, by id", () => {
    const undated = folders.map((f) => (f.id === 22 || f.id === 23 ? { ...f, created_at: undefined } : f));
    const list = roomCandidates(entries, undated, rules);
    expect(list.map((c) => c.id)).toEqual([211, 212, 15, 11, 12, 22, 23]);
    expect(list.find((c) => c.id === 22)).toMatchObject({ lastSeen: undefined });
  });

  it("orders by when it was last watched, whether it was finished or not", () => {
    // Season 1 watched recently goes last; the never-watched loose movie (Feb '26) is now before it.
    const list = roomCandidates(entries, folders, { ...rules, lastSeen: new Map([[222, T]]) });
    expect(list.map((c) => c.id)).toEqual([23, 211, 212, 15, 11, 12, 22]);
    expect(list.find((c) => c.id === 22)).toMatchObject({ seenAt: T, lastSeen: T });
    expect(list.find((c) => c.id === 12)).toMatchObject({ seenAt: undefined, lastSeen: Date.parse("2026-02-01T00:00:00Z") });
    // The latest of a download's videos counts.
    const later = roomCandidates(entries, folders, { ...rules, lastSeen: new Map([[221, T - 1000], [222, T]]) });
    expect(later.find((c) => c.id === 22)?.seenAt).toBe(T);
  });

  it("offers a whole-series download as one, and keeps it whole while any episode is in progress", () => {
    const all = [...entries, friend(411, 1), friend(412, 2)];
    const withFriends = [...folders, ...friendsFolders];
    const pack = roomCandidates(all, withFriends, rules).find((c) => c.id === 41)!;
    expect(pack).toMatchObject({ isFolder: true, kind: "season", seasons: [1, 2], size: 5000, title: "Friends", season: undefined });
    expect(pack.fileIDs.sort()).toEqual([411, 412]);
    expect(candidateDetail(pack)).toBe("Seasons 1–2");
    const watching = roomCandidates(all, withFriends, { ...rules, positions: new Map([...rules.positions, [412, 600]]) }).flatMap((c) => [c.id, ...c.fileIDs]);
    for (const id of [40, 41, 411, 412]) expect(watching).not.toContain(id);
  });

  it("skips the show folder and a Season folder: the download inside goes whole", () => {
    const pack = [folder(26, "Season 4", 21), folder(27, "Show.S04.Pack", 26, 2100)];
    const episodes = [video(271, "S04E01.mkv", 27, 1000, "2025-09-01T00:00:00", episode(4, 1)), video(272, "S04E02.mkv", 27, 1000, "2025-09-01T00:00:00", episode(4, 2))];
    const list = roomCandidates([...entries, ...episodes], [...folders, ...pack], rules);
    const got = list.find((c) => c.id === 27)!;
    expect(got.fileIDs.sort()).toEqual([271, 272]);
    expect(got).toMatchObject({ size: 2100, seasons: [4], season: 4 });
    expect(candidateDetail(got)).toBe("Season 4");
    expect(list.some((c) => c.id === 26 || c.id === 21)).toBe(false);
  });

  it("offers a download under Movies whole, even with several movies in it", () => {
    const collection = roomCandidates(entries, folders, rules).find((c) => c.id === 15)!;
    expect(collection).toMatchObject({ isFolder: true, kind: "other", title: "Collection", posterPath: undefined, size: 2000 });
    expect(collection.fileIDs.sort()).toEqual([151, 152]);
  });

  it("falls back to the videos when a download folder is busy or holds an unknown folder", () => {
    // A download saving into the Collection folder: its movies go one by one.
    expect(ids({ ...rules, busyFolders: new Set([15]) })).toEqual([22, 23, 211, 212, 151, 152, 11, 12]);
    // A folder the library knows nothing about inside it: the same.
    expect(ids(rules, entries, [...folders, folder(16, "Extras", 15)])).toEqual([22, 23, 211, 212, 151, 152, 11, 12]);
    // A whole-series download being saved into goes episode by episode.
    const all = [...entries, friend(411, 1), friend(412, 2)];
    const busy = roomCandidates(all, [...folders, ...friendsFolders], { ...rules, busyFolders: new Set([41]) }).map((c) => c.id);
    expect(busy).toContain(411);
    expect(busy).toContain(412);
    expect(busy).not.toContain(41);
  });

  it("keeps what's being watched, on My List, and outside Movies and TV Series", () => {
    const all = new Set(roomCandidates(entries, folders, rules).flatMap((c) => [c.id, ...c.fileIDs]));
    for (const id of [13, 131, 14, 141, 30, 301, 5, 10, 20, 21]) expect(all.has(id), String(id)).toBe(false);
  });

  it("keeps the download with the file that is playing", () => {
    expect(ids({ ...rules, playing: 221 })).not.toContain(22);
    expect(ids({ ...rules, playing: 12 })).not.toContain(12);
    expect(ids({ ...rules, playing: 151 })).not.toContain(15);
  });

  it("counts a video as being watched from 30 s, unless it was watched to the end", () => {
    expect(ids({ ...rules, positions: new Map([[131, 29]]) })).toContain(13);
    expect(ids({ ...rules, positions: new Map([[131, 30]]) })).not.toContain(13);
    expect(ids({ ...rules, positions: new Map([[131, 30]]), watched: new Set([...rules.watched, 131]) })).toContain(13);
  });

  it("takes season folders whole and loose episodes alone", () => {
    const list = roomCandidates(entries, folders, rules);
    const season1 = list.find((c) => c.id === 22)!;
    expect(season1).toMatchObject({ isFolder: true, kind: "season", season: 1, seasons: [1], size: 6000, watched: true });
    expect(season1.fileIDs.sort()).toEqual([221, 222]);
    expect(candidateDetail(season1)).toBe("Season 1");
    const ep = list.find((c) => c.id === 211)!;
    expect(ep).toMatchObject({ isFolder: false, kind: "episode", watched: false, seasons: [] });
    expect(candidateDetail(ep)).toBe("S3 E1");
    expect(list.find((c) => c.id === 11)).toMatchObject({ kind: "movie", size: 4100 });
    expect(list.find((c) => c.id === 12)?.isFolder).toBe(false);
  });

  it("never takes a folder whole that holds an unknown folder or one a download saves into", () => {
    const s1 = entries.filter((e) => e.match?.season === 1);
    const without2 = folders.filter((f) => f.id !== 23);
    expect(ids(rules, s1, without2)).toEqual([21]);
    expect(ids(rules, s1, [...without2, folder(24, "Season 3", 21)])).toEqual([22]);
    expect(ids({ ...rules, busyFolders: new Set([21]) }, s1, without2)).toEqual([22]);
    expect(ids(rules, s1, [...without2, folder(25, "Subs", 22)])).toEqual([21]);
  });

  it("keeps the season being got, but not the show's other seasons", () => {
    expect(ids({ ...rules, target: { tmdbID: 100, kind: "tv", season: 3 } })).toEqual([22, 23, 15, 11, 12]);
    expect(ids({ ...rules, target: { tmdbID: 100, kind: "tv" } })).toEqual([15, 11, 12]);
    expect(ids({ ...rules, target: { tmdbID: 1, kind: "movie" } })).not.toContain(11);
  });

  it("suggests the fewest from the front", () => {
    const plan = planRoom(7000, entries, folders, rules);
    expect(plan.suggested).toEqual([22, 23]);
    expect(freedBy(plan, new Set(plan.suggested))).toBe(8500);
    expect(planRoom(1, entries, folders, rules).suggested).toEqual([22]);
    expect(freedBy(plan, new Set([23, 999, 13]))).toBe(2500);
    expect(chosen(plan, new Set([12, 22])).map((c) => c.id)).toEqual([22, 12]);
  });

  it("suggests nothing when even everything isn't enough", () => {
    const plan = planRoom(1_000_000, entries, folders, rules);
    expect(plan.suggested).toEqual([]);
    expect(availableToFree(plan)).toBe(6000 + 2500 + 4100 + 1000 + 1000 + 2000 + 1500);
  });

  it("leaves out unknown sizes; a folder without one counts its videos", () => {
    expect(ids(rules, entries.map((e) => (e.id === 12 ? { ...e, size: undefined } : e)))).not.toContain(12);
    const sizeless = folders.map((f) => (f.id === 11 ? { ...f, size: undefined } : f));
    expect(roomCandidates(entries, sizeless, rules).find((c) => c.id === 11)?.size).toBe(4000);
  });
});

describe("row text", () => {
  const now = Date.parse("2026-12-09T12:00:00Z");

  it("names the seasons: one, a run, or how many when they aren't consecutive", () => {
    expect(candidateDetail({ seasons: [2], season: 2 })).toBe("Season 2");
    expect(candidateDetail({ seasons: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] })).toBe("Seasons 1–10");
    expect(candidateDetail({ seasons: [1, 3, 4] })).toBe("3 seasons");
    expect(candidateDetail({ seasons: [], season: 2, episode: 4 })).toBe("S2 E4");
    expect(candidateDetail({ seasons: [] })).toBeUndefined();
  });

  it("says when it was last watched, or that it never was and when it was added", () => {
    expect(seenText({ seenAt: now - 92 * 86_400_000, addedAt: 1 }, now, "en")).toBe("Last watched 3 months ago");
    expect(seenText({ addedAt: Date.parse("2026-03-12T10:00:00Z") }, now, "en-GB")).toBe("Never watched · added 12 Mar");
    expect(seenText({ addedAt: Date.parse("2025-03-12T10:00:00Z") }, now, "en-GB")).toBe("Never watched · added 12 Mar 2025");
    expect(seenText({}, now, "en")).toBe("Never watched");
  });
});
