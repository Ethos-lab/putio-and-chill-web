import { describe, expect, it, vi } from "vitest";
import type { LibraryEntry } from "../library";
import type { SourceProgress } from "../mediaServers/types";
import { PLAYER_TIMEOUT_MS } from "../positionSync";
import { readResume } from "./resumeRead";

const putioEntry = (id: number) => ({ id, name: `${id}`, startFrom: 0 }) as LibraryEntry;
const serverEntry = { id: -7, name: "s", startFrom: 0, source: { kind: "plex", serverID: "m", ratingKey: "1", fileKey: "-1" } } as LibraryEntry;
const setup = (o: { main?: boolean; copies?: LibraryEntry[]; position?: SourceProgress | undefined; putio?: boolean } = {}) => {
  const noted: [Map<number, SourceProgress>, number, boolean][] = [];
  const lib = {
    followsSharedWatchState: o.main ?? true,
    otherCopies: vi.fn(() => o.copies ?? []),
    sources: vi.fn(async () => ({ noteSourceProgress: (v: Map<number, SourceProgress>, at: number, first: boolean) => { noted.push([v, at, first]); } })),
  };
  const fetchAll = vi.fn(async () => {});
  const position = vi.fn(async () => o.position);
  const deps = { lib, putio: o.putio === false ? undefined : ({} as never), fetchAll, stillCurrent: () => true, now: () => 1000 };
  return { lib, noted, fetchAll, position, deps };
};
const signal = new AbortController().signal;

describe("the resume read", () => {
  it("put.io: positionSync for the file and its put.io copies only, within PLAYER_TIMEOUT_MS", async () => {
    const { fetchAll, deps, position } = setup({ copies: [putioEntry(6), serverEntry, putioEntry(7)] });
    await readResume({ kind: "putio", position }, 5, putioEntry(5), signal, deps);
    expect(fetchAll).toHaveBeenCalledWith(deps.putio, [5, 6, 7], PLAYER_TIMEOUT_MS);
    expect(position).not.toHaveBeenCalled();
  });
  it("put.io without its client: nothing asked", async () => {
    const { fetchAll, deps, position } = setup({ putio: false });
    await readResume({ kind: "putio", position }, 5, undefined, signal, deps);
    expect(fetchAll).not.toHaveBeenCalled();
  });
  it("a server, main profile: its position merged as of the read's start, not a first read", async () => {
    const p = { seconds: 615, played: false, lastPlayedAt: 900 };
    const { noted, deps, position, fetchAll } = setup({ position: p });
    await readResume({ kind: "plex", position }, -7, serverEntry, signal, deps);
    expect(position).toHaveBeenCalledWith(signal);
    expect(noted).toEqual([[new Map([[-7, p]]), 1000, false]]);
    expect(fetchAll).not.toHaveBeenCalled();
  });
  it("another profile: the server isn't asked", async () => {
    const { noted, deps, position, lib } = setup({ main: false, position: { seconds: 615, played: false } });
    await readResume({ kind: "jellyfin", position }, -7, serverEntry, signal, deps);
    expect(position).not.toHaveBeenCalled();
    expect(lib.sources).not.toHaveBeenCalled();
    expect(noted).toEqual([]);
  });
  it("nothing merged: no answer, the player closed, the account changed, or the profile changed meanwhile", async () => {
    const none = setup({ position: undefined });
    await readResume({ kind: "plex", position: none.position }, -7, serverEntry, signal, none.deps);
    expect(none.noted).toEqual([]);
    const closed = setup({ position: { seconds: 5, played: false } });
    await readResume({ kind: "plex", position: closed.position }, -7, serverEntry, signal, { ...closed.deps, stillCurrent: () => false });
    expect(closed.noted).toEqual([]);
    const switched = setup({ position: { seconds: 5, played: false } });
    switched.position.mockImplementation(async () => { switched.lib.followsSharedWatchState = false; return { seconds: 5, played: false }; });
    await readResume({ kind: "plex", position: switched.position }, -7, serverEntry, signal, switched.deps);
    expect(switched.noted).toEqual([]);
  });
  it("the library's writes can't load: the play still starts", async () => {
    const { deps, position } = setup({ position: { seconds: 5, played: false } });
    deps.lib.sources.mockRejectedValueOnce(new Error("chunk"));
    await expect(readResume({ kind: "plex", position }, -7, serverEntry, signal, deps)).resolves.toBeUndefined();
  });
});
