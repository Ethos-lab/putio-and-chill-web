import { beforeEach, describe, expect, it } from "vitest";
import { memoryLocalStorage } from "../testStorage";
import { forgetProfileCopies } from "./forgetCopies";

const DAY = 86_400_000;
const now = 1_800_000_000_000;
let store: Map<string, string>;

beforeEach(() => {
  store = memoryLocalStorage({
    "pc.profiles.42.v1": JSON.stringify({ profiles: ["{\"name\":\"Sara\"}"], savedAt: { a: 1 }, deleted: { old: now - 31 * DAY, recent: now - DAY }, missingOnce: ["a"], photoUnsent: ["a"] }),
    "pc.profiles.amir.v1": JSON.stringify({ profiles: ["{\"name\":\"Nika\"}"], savedAt: {}, deleted: {}, missingOnce: [], photoUnsent: [] }),
    "pc.profiles.broken.v1": "not json",
    "pc.profile.active.42": "sara",
    "pc.profile.unclaimed.42": "1",
    "pc.profile.mainUnsent.42": "{}",
    "pc.profile.applied.v1": "{}",
    "pc.settings.v1": "{}",
    "pc.kids.pinAttempts.v1": "{}",
  });
});

describe("forgetProfileCopies (sign-out before the profile code loaded)", () => {
  it("drops every account's profile copies, pick, held history and main's unsent positions", () => {
    forgetProfileCopies(now);
    expect(store.has("pc.profiles.amir.v1")).toBe(false);
    expect(store.has("pc.profiles.broken.v1")).toBe(false);
    expect(store.has("pc.profile.active.42")).toBe(false);
    expect(store.has("pc.profile.unclaimed.42")).toBe(false);
    expect(store.has("pc.profile.mainUnsent.42")).toBe(false);
  });

  it("keeps only the deleted-here memory younger than 30 days", () => {
    forgetProfileCopies(now);
    expect(JSON.parse(store.get("pc.profiles.42.v1")!)).toEqual({ profiles: [], savedAt: {}, deleted: { recent: now - DAY }, missingOnce: [], photoUnsent: [] });
  });

  it("leaves everything else alone", () => {
    forgetProfileCopies(now);
    expect(store.get("pc.profile.applied.v1")).toBe("{}");
    expect(store.get("pc.settings.v1")).toBe("{}");
    expect(store.get("pc.kids.pinAttempts.v1")).toBe("{}");
  });
});
