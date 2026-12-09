import { beforeEach, describe, expect, it } from "vitest";
import { decodeProfile } from "../profiles/profileFile";
import { keys } from "../storage";
import {
  LOCKOUT_MS, isValidPin, loadAttempts, lockedFor, makePin, pinMatches, recordAttempt, saveAttempts,
} from "./kidsPin";

const files = import.meta.glob<string>("../profiles/fixtures/*.json", { query: "?raw", import: "default", eager: true });
const read = (n: string) => decodeProfile(files[`../profiles/fixtures/${n}`]!);
const mainPin = read("main-pin.json");
const cleared = read("main-pin-cleared.json");
const salt = Uint8Array.from({ length: 16 }, (_, i) => i);

describe("PIN", () => {
  it("checks native's PIN", async () => {
    expect(await pinMatches(mainPin.kidsPin, "1234")).toBe(true);
    expect(await pinMatches(mainPin.kidsPin, "0000")).toBe(false);
  });
  it("makes the same hash as native for the same salt", async () => {
    const pin = await makePin("1234", 0, salt);
    expect(pin?.hash).toBe("hp5sg1DFvrCsw5n7qsO2DSIEM4lrJqZHc00NjxWG4fo=");
    expect(await makePin("12a4", 0)).toBeUndefined();
    expect(await makePin("123", 0)).toBeUndefined();
  });
  it("makes and checks a four digit PIN with a fresh salt each time", async () => {
    const pin = await makePin("1234", 5);
    expect(pin?.at).toBe(5);
    expect(await pinMatches(pin, "1234")).toBe(true);
    expect(await pinMatches(pin, "1235")).toBe(false);
    expect(await pinMatches(pin, "12345")).toBe(false);
    expect((await makePin("1234", 5))?.salt).not.toBe(pin?.salt);
  });
  it("accepts exactly four ASCII digits", () => {
    expect(isValidPin("0123")).toBe(true);
    for (const bad of ["", "123", "12345", "12a4", "１２３４", "123\n"]) expect(isValidPin(bad)).toBe(false);
  });
  it("a cleared or missing PIN matches nothing", async () => {
    expect(await pinMatches(cleared.kidsPin, "1234")).toBe(false);
    expect(await pinMatches(cleared.kidsPin, "")).toBe(false);
    expect(await pinMatches(undefined, "1234")).toBe(false);
  });
  it("a salt or hash of the wrong size never matches", async () => {
    const pin = (await makePin("1234", 0, salt))!;
    expect(await pinMatches({ ...pin, hash: btoa("short") }, "1234")).toBe(false);
    expect(await pinMatches({ ...pin, salt: btoa("short") }, "1234")).toBe(false);
    expect(await pinMatches({ ...pin, salt: "!!" }, "1234")).toBe(false);
  });
});

describe("attempts", () => {
  it("five wrong lock for a minute; a clock moved back is no lock", () => {
    let a = { wrongInARow: 0 };
    for (let i = 0; i < 5; i++) a = recordAttempt(a, false, 1000);
    expect(lockedFor(a, 1000)).toBe(LOCKOUT_MS);
    expect(recordAttempt(a, false, 2000)).toEqual(a);
    expect(lockedFor(a, 1000 + LOCKOUT_MS)).toBeUndefined();
    expect(lockedFor(a, 1000 - 10_000)).toBeUndefined();
  });
  it("a right PIN starts counting again", () => {
    let a = { wrongInARow: 0 };
    for (let i = 0; i < 4; i++) a = recordAttempt(a, false, 0);
    a = recordAttempt(a, true, 0);
    a = recordAttempt(a, false, 0);
    expect(a).toEqual({ wrongInARow: 1 });
  });
  it("five more tries after the wait, and tries during the lock don't count", () => {
    let a = { wrongInARow: 0 } as ReturnType<typeof recordAttempt>;
    for (let i = 0; i < 5; i++) a = recordAttempt(a, false, 0);
    for (let i = 0; i < 10; i++) a = recordAttempt(a, false, 10_000);
    expect(a.wrongInARow).toBe(0);
    for (let i = 0; i < 4; i++) a = recordAttempt(a, false, 61_000);
    expect(lockedFor(a, 61_000)).toBeUndefined();
    a = recordAttempt(a, false, 61_000);
    expect(lockedFor(a, 61_000)).toBe(LOCKOUT_MS);
  });
  it("after the clock moved back tries count again", () => {
    let a = { wrongInARow: 0 } as ReturnType<typeof recordAttempt>;
    for (let i = 0; i < 5; i++) a = recordAttempt(a, false, 1_000_000);
    const before = 1_000_000 - 86_400_000;
    for (let i = 0; i < 4; i++) a = recordAttempt(a, false, before);
    expect(lockedFor(a, before)).toBeUndefined();
    a = recordAttempt(a, false, before);
    expect(lockedFor(a, before)).toBe(LOCKOUT_MS);
  });
  describe("storage", () => {
    beforeEach(() => {
      const store = new Map<string, string>();
      globalThis.localStorage = {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
        clear: () => store.clear(),
        key: () => null,
        length: 0,
      } as Storage;
    });
    it("survives a relaunch and reads junk as none", () => {
      saveAttempts({ wrongInARow: 0, lockedUntil: 5 });
      expect(loadAttempts()).toEqual({ wrongInARow: 0, lockedUntil: 5 });
      localStorage.setItem(keys.kidsPinAttempts, "{\"wrongInARow\":\"x\"}");
      expect(loadAttempts()).toEqual({ wrongInARow: 0 });
      localStorage.setItem(keys.kidsPinAttempts, "nope");
      expect(loadAttempts()).toEqual({ wrongInARow: 0 });
    });
  });
});
