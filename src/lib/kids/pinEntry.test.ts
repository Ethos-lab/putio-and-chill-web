import { describe, expect, it, vi } from "vitest";
import type { PinCheck } from "../profiles/controller";
import {
  afterForgot, canForget, deleteDigit, keysEnabled, lockedText, pinNotice, pinTitle, startPin, tickLock, typeDigit, type PinActions, type PinEntry,
} from "./pinEntry";

function actions(checks: PinCheck[] = [], options: { set?: boolean; problem?: string } = {}) {
  const queue = [...checks];
  const a = {
    check: vi.fn(async (_pin: string): Promise<PinCheck> => queue.shift() ?? { kind: "wrong", triesLeft: 4 }),
    set: vi.fn(async (_pin: string) => options.set ?? true),
    problem: vi.fn(() => options.problem),
  } satisfies PinActions;
  return a;
}

async function type(e: PinEntry, pin: string, a: PinActions): Promise<PinEntry> {
  for (const d of pin) e = await typeDigit(e, Number(d), a);
  return e;
}

describe("the PIN pad", () => {
  it("starts on the current PIN to check or change it, and on a new one to create it", () => {
    expect(startPin("check").stage).toEqual({ kind: "current" });
    expect(startPin("change").stage).toEqual({ kind: "current" });
    expect(startPin("create").stage).toEqual({ kind: "new" });
    expect(pinTitle(startPin("check"))).toBe("Enter PIN");
    expect(pinTitle(startPin("create"))).toBe("Create a PIN");
    expect(pinTitle({ ...startPin("change"), stage: { kind: "new" } })).toBe("Enter a new PIN");
    expect(pinTitle({ ...startPin("create"), stage: { kind: "again", first: "1234" } })).toBe("Enter it again");
  });

  it("check: the 4th digit checks it; correct → done", async () => {
    const a = actions([{ kind: "correct" }]);
    let e = await type(startPin("check"), "123", a);
    expect(e.digits).toBe("123");
    expect(a.check).not.toHaveBeenCalled();
    e = await typeDigit(e, 4, a);
    expect(a.check).toHaveBeenCalledWith("1234");
    expect(e.done).toBe(true);
    expect(e.digits).toBe("");
  });

  it("check: wrong → the message and the digits cleared; the next digit clears the message", async () => {
    const a = actions([{ kind: "wrong", triesLeft: 3 }]);
    let e = await type(startPin("check"), "0000", a);
    expect(e.done).toBe(false);
    expect(e.digits).toBe("");
    expect(e.message).toBe("Wrong PIN. Try again.");
    e = await typeDigit(e, 1, a);
    expect(e.message).toBeUndefined();
  });

  it("check: no PIN to check against is never a way through", async () => {
    const e = await type(startPin("check"), "1234", actions([{ kind: "noPin" }]));
    expect(e.done).toBe(false);
    expect(e.message).toBe("Wrong PIN. Try again.");
  });

  it("check: locked → the lock text, keys off until it ends", async () => {
    const a = actions([{ kind: "locked", seconds: 60 }]);
    let e = await type(startPin("check"), "0000", a);
    expect(e.message).toBe(lockedText(60));
    expect(lockedText(42)).toBe("Too many tries. Try again in 42 seconds.");
    expect(e.lockedSeconds).toBe(60);
    expect(keysEnabled(e, "set")).toBe(false);
    // A digit while locked does nothing.
    expect(await typeDigit(e, 1, a)).toBe(e);
    e = tickLock(e, 59);
    expect(pinNotice(e, "set")).toBe("Too many tries. Try again in 59 seconds.");
    e = tickLock(e, undefined);
    expect(e.lockedSeconds).toBeUndefined();
    expect(pinNotice(e, "set")).toBeUndefined();
    expect(keysEnabled(e, "set")).toBe(true);
  });

  it("opened during a lock: keys off from the start", () => {
    const e = startPin("check", 30);
    expect(keysEnabled(e, "set")).toBe(false);
    expect(pinNotice(e, "set")).toBe("Too many tries. Try again in 30 seconds.");
  });

  it("create: 1234 then 1234 → set once, done", async () => {
    const a = actions();
    let e = await type(startPin("create"), "1234", a);
    expect(e.stage).toEqual({ kind: "again", first: "1234" });
    expect(e.digits).toBe("");
    e = await type(e, "1234", a);
    expect(a.set).toHaveBeenCalledTimes(1);
    expect(a.set).toHaveBeenCalledWith("1234");
    expect(e.done).toBe(true);
    expect(a.check).not.toHaveBeenCalled();
  });

  it("create: 1234 then 4321 → mismatch, back to a new PIN", async () => {
    const a = actions();
    const e = await type(startPin("create"), "12344321", a);
    expect(e.message).toBe("The PINs didn't match. Try again.");
    expect(e.stage).toEqual({ kind: "new" });
    expect(a.set).not.toHaveBeenCalled();
  });

  it("create: a set that fails says the problem, else that the PIN wasn't saved; asked again", async () => {
    let e = await type(startPin("create"), "12341234", actions([], { set: false, problem: "Couldn't reach put.io to save profiles." }));
    expect(e.message).toBe("Couldn't reach put.io to save profiles.");
    expect(e.stage).toEqual({ kind: "new" });
    expect(e.done).toBe(false);
    e = await type(startPin("create"), "12341234", actions([], { set: false }));
    expect(e.message).toBe("Couldn't save the PIN. Try again.");
  });

  it("change: the current PIN correct → a new PIN, twice, then done", async () => {
    const a = actions([{ kind: "correct" }]);
    let e = await type(startPin("change"), "1234", a);
    expect(e.done).toBe(false);
    expect(e.stage).toEqual({ kind: "new" });
    expect(pinTitle(e)).toBe("Enter a new PIN");
    e = await type(e, "56785678", a);
    expect(a.set).toHaveBeenCalledWith("5678");
    expect(e.done).toBe(true);
  });

  it("deleteDigit removes the last; on none it's a no-op", () => {
    const e = startPin("check");
    expect(deleteDigit(e)).toBe(e);
    expect(deleteDigit({ ...e, digits: "12" }).digits).toBe("1");
    const busy = { ...e, digits: "12", busy: true };
    expect(deleteDigit(busy)).toBe(busy);
  });

  it("ignores anything but one digit, and a 5th", async () => {
    const a = actions();
    const e = startPin("check");
    expect(await typeDigit(e, 10, a)).toBe(e);
    expect(await typeDigit(e, 1.5, a)).toBe(e);
    expect(await typeDigit(e, -1, a)).toBe(e);
    const full = { ...e, digits: "1234" };
    expect(await typeDigit(full, 1, a)).toBe(full);
  });

  it("no PIN set: the keys are off while the current one is asked, and only Forgot PIN? goes on", () => {
    const e = startPin("check");
    expect(keysEnabled(e, "notSet")).toBe(false);
    expect(pinNotice(e, "notSet")).toBe("No PIN is set yet. Use Forgot PIN? to sign in to put.io and make one.");
    expect(canForget(e, "notSet")).toBe(true);
    // Making one needs no PIN first.
    expect(keysEnabled(startPin("create"), "notSet")).toBe(true);
    expect(pinNotice(startPin("create"), "notSet")).toBeUndefined();
  });

  it("profiles not read yet: Forgot PIN? waits (nowhere to keep a new PIN); digits are checked and never pass", () => {
    const e = startPin("check");
    expect(canForget(e, "notRead")).toBe(false);
    expect(keysEnabled(e, "notRead")).toBe(true);
    expect(canForget(e, "set")).toBe(true);
    expect(canForget({ ...e, stage: { kind: "new" } }, "set")).toBe(false);
  });

  it("afterForgot: the same account → a new PIN, no message, the lock gone", () => {
    const e = { ...startPin("check", 40), digits: "12" };
    const same = afterForgot(e, "same");
    expect(same.stage).toEqual({ kind: "new" });
    expect(same.message).toBeUndefined();
    expect(same.lockedSeconds).toBeUndefined();
    expect(same.digits).toBe("");
    expect(pinTitle(same)).toBe("Create a PIN");
  });

  it("afterForgot: another account or put.io unreachable says so and stays", () => {
    const e = startPin("check");
    expect(afterForgot(e, "different")).toMatchObject({ stage: { kind: "current" }, message: "That's a different put.io account. Sign in with the one this app uses." });
    expect(afterForgot(e, "couldNotCheck")).toMatchObject({ stage: { kind: "current" }, message: "Couldn't reach put.io. Try again." });
  });
});
