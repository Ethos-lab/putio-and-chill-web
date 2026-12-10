import { describe, expect, it } from "vitest";
import { gridHeading } from "./libraryText";

describe("the Library grid's heading", () => {
  it("names put.io only when put.io is the one library; with media servers there's none, as native (just the filter)", () => {
    expect(gridHeading({ putio: true, mediaServers: false })).toBe("In your put.io");
    expect(gridHeading({ putio: true, mediaServers: true })).toBeUndefined();
    expect(gridHeading({ putio: false, mediaServers: true })).toBeUndefined();
    expect(gridHeading({ putio: false, mediaServers: false })).toBeUndefined();
  });
});
