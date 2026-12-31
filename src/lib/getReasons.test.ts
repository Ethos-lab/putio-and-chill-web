import { describe, expect, it } from "vitest";
import { PutioError } from "../api/putio";
import type { Release } from "../api/sources/types";
import { explain, reasonMessage, userMessage } from "./getReasons";
import { parseReleaseName } from "./releaseName";

const GB = 1_000_000_000;
const release = (name: string, seeders: number | undefined, gb = 2): Release => ({ name, link: name, seeders, sizeBytes: gb * GB, sources: ["test"], parsed: parseReleaseName(name) });
const rule = { resolution: 1080, maxSizeGB: 10 };

describe("explain", () => {
  it("says when only cinema recordings were found", () => {
    const counts = explain([release("X.2024.1080p.HDCAM", 900), release("X.2024.TS", 5)], { resolution: 1080, maxSizeGB: null }, 0);
    expect(counts).toEqual({ found: 2, dead: 0, tooBig: 0, discImage: 0, fake: 0, camera: 2 });
    expect(reasonMessage({ kind: "noneUsable", failed: [], ...counts }, "X")).toBe("Found 2 versions of X, but none can be used: 2 are cinema recordings.");
  });

  it("counts why releases were left out", () => {
    const releases = [
      release("X.2024.1080p.WEB", 0), release("X.2024.720p.WEB", 0), release("X.2024.2160p.WEB", 40, 30),
      release("X.2024.1080p.BluRay.iso", 9), release("X.2024.1080p.WEB-DL", 9),
    ];
    expect(explain(releases, rule, 0)).toEqual({ found: 5, dead: 2, tooBig: 1, discImage: 1, fake: 0 });
  });

  it("reports hidden fakes, and counts them as found", () => {
    expect(explain([release("X.2024.1080p.WEB", 0)], rule, 2)).toEqual({ found: 3, dead: 1, tooBig: 0, discImage: 0, fake: 2 });
  });

  it("has no size cap without a limit", () => {
    expect(explain([release("X.2024.2160p.WEB", 5, 80)], { resolution: null, maxSizeGB: null }, 0).tooBig).toBe(0);
  });
});

describe("reasonMessage", () => {
  const usable = { kind: "noneUsable" as const, found: 0, dead: 0, tooBig: 0, discImage: 0, fake: 0, failed: [] };

  it("says sources did not answer", () => {
    expect(reasonMessage({ kind: "sourcesDidNotAnswer", names: ["Knaben", "EZTV"] }, "S02E05")).toBe("No sources answered (Knaben, EZTV). Check your connection or VPN.");
  });
  it("says nothing was found", () => {
    expect(reasonMessage({ kind: "nothingFound", failed: [] }, "S02E05")).toBe("No source has S02E05.");
    expect(reasonMessage({ kind: "nothingFound", failed: ["knaben", "eztv"] }, "S02E05"))
      .toBe("Nothing found for S02E05, and knaben and eztv didn't answer. Check your connection or VPN, then try again.");
  });
  it("says why none is usable", () => {
    expect(reasonMessage({ ...usable, found: 3, dead: 2, tooBig: 1 }, "S02E05", { limitGB: 10 }))
      .toBe("Found 3 versions of S02E05, but none can be used: 2 have no seeders, 1 is over your 10 GB limit.");
    expect(reasonMessage({ ...usable, found: 1, fake: 1, failed: ["apibay"] }, "X"))
      .toBe("Found 1 version of X, but none can be used: 1 looks fake. apibay didn't answer.");
    expect(reasonMessage({ ...usable, found: 2, discImage: 2 }, "X"))
      .toBe("Found 2 versions of X, but none can be used: 2 are disc images put.io can't stream.");
    expect(reasonMessage({ ...usable, found: 2 }, "X")).toBe("Found 2 versions of X, but none can be used.");
    expect(reasonMessage({ ...usable, found: 2, tooBig: 2 }, "X")).toBe("Found 2 versions of X, but none can be used: 2 are over your size limit.");
  });
  it("adds that the season pack was no better", () => {
    expect(reasonMessage({ kind: "nothingFound", failed: [] }, "S01E01", { seasonChecked: true })).toBe("No source has S01E01. No usable season pack either.");
  });
});

describe("userMessage", () => {
  it("uses put.io's own words", () => {
    expect(userMessage(new PutioError(400, "Link is not a valid magnet"))).toBe("Link is not a valid magnet");
  });
  it("hides bare status codes", () => {
    for (const status of [400, 401, 403, 404, 429, 500, 503]) {
      const message = userMessage(new PutioError(status, `put.io ${status}`));
      expect(message).not.toContain(String(status));
      expect(message).not.toMatch(/http\(/i);
      expect(message.length).toBeGreaterThan(10);
    }
  });
  it("hides raw errors", () => {
    expect(userMessage(new TypeError("Failed to fetch"))).toBe("Couldn't reach put.io. Check your connection.");
    expect(userMessage(new Error("http(500)"))).not.toMatch(/http\(/);
    expect(userMessage("boom")).toBe("Something went wrong. Try again.");
    expect(userMessage(new Error("Knaben is not answering."))).toBe("Knaben is not answering.");
  });
});
