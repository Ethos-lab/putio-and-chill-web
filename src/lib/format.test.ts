import { describe, expect, it } from "vitest";
import { relativeTime } from "./format";

describe("relativeTime", () => {
  const now = Date.parse("2026-12-09T12:00:00Z");
  const ago = (ms: number) => relativeTime(now - ms, now, "en");
  it("says how long ago, in the largest whole unit (as the native apps' relative dates)", () => {
    expect(ago(20_000)).toBe("20 seconds ago");
    expect(ago(5 * 60_000)).toBe("5 minutes ago");
    expect(ago(3 * 3_600_000)).toBe("3 hours ago");
    expect(ago(86_400_000)).toBe("1 day ago");
    expect(ago(10 * 86_400_000)).toBe("1 week ago");
    expect(ago(92 * 86_400_000)).toBe("3 months ago");
    expect(ago(800 * 86_400_000)).toBe("2 years ago");
  });
  it("never says a time to come", () => {
    expect(relativeTime(now + 60_000, now, "en")).toBe("0 seconds ago");
  });
});
