import { describe, expect, it } from "vitest";
import { seekTarget, timeEntrySeconds } from "./timeEntry";

describe("timeEntrySeconds", () => {
  it.each([
    ["1:05:30", 3930], ["65:30", 3930], ["45", 2700], ["1h5m", 3900], ["1h 5m 30s", 3930], ["5m", 300], ["90s", 90],
    ["  1:05:30  ", 3930], ["0:00:00", 0], ["0", 0], ["2:05", 125], ["1H 5M", 3900], ["2h", 7200], ["90m", 5400],
    ["00:59", 59],
  ])("reads %j as %d seconds", (text, seconds) => {
    expect(timeEntrySeconds(text)).toBe(seconds);
  });

  it.each([
    "", "   ", "abc", "1:60:00", "1:05:60", "65:60", "-5", "-1:00", "1:2:3:4", "1:", ":30", "1::30", "1.5", "5x", "h",
    "1h5", "5m 1h", "1:05:30s", "1 2", "1234567890", "1 h",
  ])("refuses %j", (text) => {
    expect(timeEntrySeconds(text)).toBeUndefined();
  });
});

describe("seekTarget", () => {
  it("clamps to 1 s before the end once the duration is known", () => {
    expect(seekTarget(5000, 3600)).toBe(3599);
    expect(seekTarget(120, 3600)).toBe(120);
    expect(seekTarget(-5, 3600)).toBe(0);
  });
  it("keeps the asked time while the duration is unknown (NaN, 0, Infinity)", () => {
    expect(seekTarget(3930, NaN)).toBe(3930);
    expect(seekTarget(3930, 0)).toBe(3930);
    expect(seekTarget(3930, Infinity)).toBe(3930);
    expect(seekTarget(-1, NaN)).toBe(0);
  });
});
