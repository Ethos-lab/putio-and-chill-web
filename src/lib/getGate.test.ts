import { describe, expect, it } from "vitest";
import { getGateOpen } from "./getGate";

describe("the Get gate (native's canGet)", () => {
  it.each([
    [{ putio: false, kids: false, providers: 2 }, false], // no put.io
    [{ putio: true, kids: false, providers: 0 }, false], // file not read, or every source off
    [{ putio: true, kids: false, providers: 1 }, true],
    [{ putio: true, kids: true, providers: 3 }, false], // a Kids profile
  ])("%j → %s", (g, open) => { expect(getGateOpen(g)).toBe(open); });
});
