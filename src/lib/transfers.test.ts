import { describe, expect, it } from "vitest";
import type { PutioTransfer } from "../api/putio";
import type { PendingTransfer } from "./smartGet";
import {
  accountKey, airedEpisodes, busyFolders, episodeMark, wholeSeasonInPutio, hashOf, markFor, markText, pollInterval, POLL_IDLE_MS, POLL_RUNNING_MS, seasonMark, seasonTransfer, STALL_MS,
  stallStep, statusText, transferFor,
} from "./transfers";

const HASH = "c12fe1c06bba254a9dc9f519b335aa7c1367a88a";

const live = (id: number, extra: Partial<PutioTransfer> = {}): PutioTransfer => ({ id, status: "DOWNLOADING", percent_done: 42, ...extra });
const pend = (transferID: number, extra: Partial<PendingTransfer> = {}): PendingTransfer =>
  ({ transferID, tmdbID: 7, kind: "tv", title: "Show", releaseName: "Show.S03", addedAt: 1000 + transferID, ...extra });

describe("statusText", () => {
  it("says the percent and the speed (as the iPhone app's TransferMonitor.statusText)", () => {
    expect(statusText(live(1, { down_speed: 5_100_000 }))).toBe("42% · 5.1 MB/s");
  });
  it("leaves the speed out when unknown or 0", () => {
    expect(statusText(live(1))).toBe("42%");
    expect(statusText(live(1, { down_speed: 0 }))).toBe("42%");
    expect(statusText(live(1, { percent_done: undefined }))).toBe("0%");
  });
  it("says a stalled download has no peers", () => {
    expect(statusText(live(1, { down_speed: 0 }), true)).toBe("Stalled: no peers");
  });
});

describe("transferFor", () => {
  const season = pend(1, { season: 3, addedAt: 2000 });
  it("finds the episode's own download", () => {
    const own = pend(2, { season: 3, episode: 5 });
    expect(transferFor([own], [live(2)], 7, 3, 5)?.id).toBe(2);
    expect(transferFor([own], [live(2)], 7, 3, 6)).toBeUndefined();
    expect(transferFor([own], [live(2)], 8, 3, 5)).toBeUndefined();
  });
  it("lets a running season download cover every episode of that season", () => {
    expect(transferFor([season], [live(1)], 7, 3, 5)?.id).toBe(1);
    expect(transferFor([season], [live(1)], 7, 2, 5)).toBeUndefined();
  });
  it("takes the newer one: an exact episode download newer than the season's wins, an older one doesn't", () => {
    const newer = pend(2, { season: 3, episode: 5, addedAt: 3000 });
    const older = pend(3, { season: 3, episode: 5, addedAt: 1000 });
    expect(transferFor([season, newer], [live(1), live(2)], 7, 3, 5)?.id).toBe(2);
    expect(transferFor([season, older], [live(1), live(3, { status: "ERROR" })], 7, 3, 5)?.id).toBe(1);
  });
  it("doesn't count a finished or failed season download for its episodes", () => {
    expect(transferFor([season], [live(1, { status: "COMPLETED", percent_done: 100 })], 7, 3, 5)).toBeUndefined();
    expect(transferFor([season], [live(1, { status: "ERROR" })], 7, 3, 5)).toBeUndefined();
  });
  it("needs put.io to still list the transfer", () => {
    expect(transferFor([pend(2, { season: 3, episode: 5 })], [], 7, 3, 5)).toBeUndefined();
  });
  it("finds a movie's download", () => {
    const movie = pend(4, { kind: "movie", tmdbID: 9 });
    expect(transferFor([movie], [live(4)], 9)?.id).toBe(4);
  });
  it("takes the newest of several of the same thing", () => {
    const a = pend(5, { season: 3, episode: 5, addedAt: 10 });
    const b = pend(6, { season: 3, episode: 5, addedAt: 20 });
    expect(transferFor([a, b], [live(5), live(6)], 7, 3, 5)?.id).toBe(6);
  });
});

describe("seasonTransfer", () => {
  it("is the running download of the whole season", () => {
    const pending = [pend(1, { season: 3 }), pend(2, { season: 3, episode: 1 }), pend(3, { season: 4 })];
    const transfers = [live(1), live(2), live(3)];
    expect(seasonTransfer(pending, transfers, 7, 3)?.id).toBe(1);
    expect(seasonTransfer(pending, transfers, 7, 4)?.id).toBe(3);
    expect(seasonTransfer(pending, transfers, 7, 5)).toBeUndefined();
  });
  it("ignores finished and failed ones", () => {
    expect(seasonTransfer([pend(1, { season: 3 })], [live(1, { status: "SEEDING" })], 7, 3)).toBeUndefined();
    expect(seasonTransfer([pend(1, { season: 3 })], [live(1, { status: "ERROR" })], 7, 3)).toBeUndefined();
  });
});

describe("markFor", () => {
  it("is ready once put.io finished it (completed or seeding)", () => {
    expect(markFor(live(1, { status: "COMPLETED" }))).toEqual({ kind: "ready" });
    expect(markFor(live(1, { status: "SEEDING" }))).toEqual({ kind: "ready" });
  });
  it("is failed on an error", () => {
    expect(markFor(live(1, { status: "ERROR" }))).toEqual({ kind: "failed" });
  });
  it("carries the percent and the speed while downloading (queued counts too)", () => {
    expect(markFor(live(1, { down_speed: 5_100_000 }))).toEqual({ kind: "downloading", percent: 42, speed: 5_100_000, stalled: false });
    expect(markFor(live(1, { status: "IN_QUEUE", percent_done: undefined }))).toEqual({ kind: "downloading", percent: 0, speed: undefined, stalled: false });
    expect(markFor(live(1), true)).toMatchObject({ kind: "downloading", stalled: true });
  });
  it("is nothing without a transfer", () => {
    expect(markFor(undefined)).toBeUndefined();
  });
  it("has the same text as statusText", () => {
    const t = live(1, { down_speed: 5_100_000 });
    const mark = markFor(t);
    expect(mark?.kind === "downloading" && markText(mark)).toBe(statusText(t));
  });
});

describe("hashOf", () => {
  it("reads the info-hash from a magnet link, lowercased", () => {
    expect(hashOf(`magnet:?xt=urn:btih:${HASH.toUpperCase()}&dn=Show`)).toBe(HASH);
  });
  it("reads a base32 hash", () => {
    expect(hashOf("magnet:?xt=urn:btih:YEX6DQDLXISUVHOJ6UM3GNNKPQJWPKEK&dn=x")).toBe(HASH);
  });
  it("is undefined for anything that isn't a magnet link", () => {
    expect(hashOf("https://example.com/file.torrent")).toBeUndefined();
    expect(hashOf("magnet:?dn=nothing")).toBeUndefined();
  });
});

describe("stallStep (the iPhone app's StallDetector)", () => {
  const t = (extra: Partial<PutioTransfer> = {}) => live(1, { peers_connected: 0, down_speed: 0, ...extra });
  it("is stalled after 3 minutes downloading with no progress and no peers", () => {
    let step = stallStep(undefined, t(), 0);
    expect(step.stalled).toBe(false);
    step = stallStep(step.state, t(), STALL_MS - 1);
    expect(step.stalled).toBe(false);
    step = stallStep(step.state, t(), STALL_MS);
    expect(step.stalled).toBe(true);
  });
  it("starts over when it moves", () => {
    let step = stallStep(undefined, t(), 0);
    step = stallStep(step.state, t({ percent_done: 43 }), STALL_MS);
    expect(step.stalled).toBe(false);
    expect(stallStep(step.state, t({ percent_done: 43 }), STALL_MS * 2).stalled).toBe(true);
  });
  it("isn't stalled with peers connected or a speed", () => {
    const first = stallStep(undefined, t({ peers_connected: 2 }), 0);
    expect(stallStep(first.state, t({ peers_connected: 2 }), STALL_MS).stalled).toBe(false);
    const second = stallStep(undefined, t({ down_speed: 100 }), 0);
    expect(stallStep(second.state, t({ down_speed: 100 }), STALL_MS).stalled).toBe(false);
  });
  it("only counts while downloading", () => {
    const first = stallStep(undefined, t({ status: "IN_QUEUE" }), 0);
    expect(first.state).toBeUndefined();
    expect(stallStep(first.state, t({ status: "IN_QUEUE" }), STALL_MS).stalled).toBe(false);
  });
});

describe("pollInterval", () => {
  it("is 5 s while a download the app sent is running, else 60 s", () => {
    expect(pollInterval([pend(1)], [live(1)], 5000)).toBe(POLL_RUNNING_MS);
    expect(pollInterval([pend(1)], [live(1, { status: "COMPLETED" })], 5000)).toBe(POLL_IDLE_MS);
    expect(pollInterval([], [live(1)], 5000)).toBe(POLL_IDLE_MS);
  });
  it("with the Library open, is 5 s while any transfer runs, the app's or not", () => {
    expect(pollInterval([], [live(1)], 5000, true)).toBe(POLL_RUNNING_MS);
    expect(pollInterval([], [live(1, { status: "SEEDING" })], 5000, true)).toBe(POLL_IDLE_MS);
  });
  it("counts one just sent that put.io doesn't list yet", () => {
    expect(pollInterval([pend(1, { addedAt: 1000 })], [], 1000 + 30_000)).toBe(POLL_RUNNING_MS);
    expect(pollInterval([pend(1, { addedAt: 1000 })], [], 1000 + 120_000)).toBe(POLL_IDLE_MS);
  });
  it("looks again soon at one just tried again that still shows its old error", () => {
    const failed = [live(1, { status: "ERROR" })];
    expect(pollInterval([pend(1, { addedAt: 1000 })], failed, 1000 + 30_000)).toBe(POLL_RUNNING_MS);
    expect(pollInterval([pend(1, { addedAt: 1000 })], failed, 1000 + 120_000)).toBe(POLL_IDLE_MS);
  });
});

describe("episodeMark", () => {
  const ready = { kind: "ready" };
  it("shows a running download first (a new version on its way)", () => {
    expect(episodeMark(live(1), { inPutio: true })).toMatchObject({ kind: "downloading" });
  });
  it("is ready when the episode is in put.io, even after an older failed download", () => {
    expect(episodeMark(undefined, { inPutio: true })).toEqual(ready);
    expect(episodeMark(live(1, { status: "ERROR" }), { inPutio: true })).toEqual(ready);
  });
  it("is failed for a failed or fake download", () => {
    expect(episodeMark(live(1, { status: "ERROR" }), { inPutio: false })).toEqual({ kind: "failed" });
    expect(episodeMark(live(1, { status: "COMPLETED" }), { inPutio: false, fake: true })).toEqual({ kind: "failed" });
  });
  it("is ready for a finished one the library hasn't read yet, but not when the pack lacked the episode", () => {
    expect(episodeMark(live(1, { status: "COMPLETED" }), { inPutio: false })).toEqual(ready);
    expect(episodeMark(live(1, { status: "COMPLETED" }), { inPutio: false, packMissing: true })).toBeUndefined();
  });
  it("is nothing otherwise", () => {
    expect(episodeMark(undefined, { inPutio: false })).toBeUndefined();
  });
});

describe("seasonMark", () => {
  it("shows a season download's clock with its text", () => {
    const mark = seasonMark([pend(1, { season: 3 })], [live(1, { down_speed: 5_100_000 })], 7, 3, false);
    expect(mark).toEqual({ state: { kind: "downloading", percent: 42, speed: 5_100_000, stalled: false }, text: "42% · 5.1 MB/s" });
  });
  it("shows the clock without text while only episodes of it download", () => {
    expect(seasonMark([pend(2, { season: 3, episode: 1 })], [live(2)], 7, 3, false)).toEqual({ state: { kind: "downloading", percent: 42, speed: undefined, stalled: false } });
  });
  it("shows the check when the whole season is in put.io", () => {
    expect(seasonMark([], [], 7, 3, true)).toEqual({ state: { kind: "ready" } });
  });
  it("is nothing otherwise (a finished or failed episode download doesn't count)", () => {
    expect(seasonMark([pend(2, { season: 3, episode: 1 })], [live(2, { status: "ERROR" })], 7, 3, false)).toBeUndefined();
    expect(seasonMark([], [], 7, 3, false)).toBeUndefined();
  });
});

describe("accountKey", () => {
  it("is the same for the same token and differs between accounts, without the token in it", () => {
    expect(accountKey("token-a")).toBe(accountKey("token-a"));
    expect(accountKey("token-a")).not.toBe(accountKey("token-b"));
    expect(accountKey("token-a")).not.toContain("token");
    expect(accountKey(undefined)).toBe("signed-out");
  });
});

describe("airedEpisodes", () => {
  const today = "2026-12-09";
  it("takes the loaded episode list: aired today or earlier, or with no date", () => {
    const episodes = [{ number: 1, airDate: "2026-01-01" }, { number: 2, airDate: today }, { number: 3 }, { number: 4, airDate: "2027-01-01" }];
    expect(airedEpisodes(3, { episodes, today })).toEqual([1, 2, 3]);
  });
  it("else uses TMDB's last aired episode and the season's episode count", () => {
    const lastAired = { season: 3, episode: 4 };
    expect(airedEpisodes(2, { episodeCount: 8, lastAired, today })).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(airedEpisodes(3, { episodeCount: 10, lastAired, today })).toEqual([1, 2, 3, 4]);
    expect(airedEpisodes(4, { episodeCount: 10, lastAired, today })).toEqual([]);
  });
  it("counts every episode when TMDB says nothing aired-wise", () => {
    expect(airedEpisodes(2, { episodeCount: 3, today })).toEqual([1, 2, 3]);
    expect(airedEpisodes(2, { today })).toEqual([]);
  });
});

describe("wholeSeasonInPutio", () => {
  it("needs every aired episode, and at least one", () => {
    expect(wholeSeasonInPutio([1, 2, 3, 9], [1, 2, 3])).toBe(true);
    expect(wholeSeasonInPutio([1, 3], [1, 2, 3])).toBe(false);
    expect(wholeSeasonInPutio([1], [])).toBe(false);
  });
});

describe("busyFolders", () => {
  it("names the folders queued or running downloads save into, never finished or failed ones", () => {
    const list = [live(1, { save_parent_id: 21 }), live(2, { status: "IN_QUEUE", save_parent_id: 22 }), live(3, { status: "COMPLETED", save_parent_id: 23 }),
      live(4, { status: "seeding", save_parent_id: 24 }), live(5, { status: "ERROR", save_parent_id: 25 }), live(6)];
    expect(busyFolders(list)).toEqual([21, 22]);
  });
});
