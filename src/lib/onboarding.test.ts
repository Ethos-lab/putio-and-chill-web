import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isOnboarded, markOnboarded, migrateOnboarded, needsWelcome, welcomeForced } from "./onboarding";
import { keys } from "./storage";
import { memoryLocalStorage } from "./testStorage";

const none = { onboarded: false, putioToken: false, servers: false, library: false, forced: false };

describe("onboarding", () => {
  beforeEach(() => { memoryLocalStorage(); });
  it("a new browser sees the welcome flow; a done one doesn't; fake mode can force it", () => {
    expect(needsWelcome({ onboarded: false, putioToken: false, servers: false, library: false, forced: false })).toBe(true);
    expect(needsWelcome({ onboarded: true, putioToken: false, servers: false, library: false, forced: false })).toBe(false);
    expect(needsWelcome({ onboarded: true, putioToken: true, servers: false, library: false, forced: true })).toBe(true);
  });
  it("existing users are marked at start-up", () => {
    migrateOnboarded({ putioToken: true, servers: false, library: false });
    expect(isOnboarded()).toBe(true);
  });
  it("a fresh browser isn't, until the flow ends", () => {
    migrateOnboarded({ putioToken: false, servers: false, library: false });
    expect(isOnboarded()).toBe(false);
    markOnboarded();
    expect(isOnboarded()).toBe(true);
  });
});

describe("existing users never see the welcome flow", () => {
  beforeEach(() => { memoryLocalStorage(); });
  it("a put.io token, a media server or a library each mark the browser at start-up", () => {
    for (const p of [{ putioToken: true }, { servers: true }, { library: true }]) {
      memoryLocalStorage();
      migrateOnboarded({ putioToken: false, servers: false, library: false, ...p });
      expect(isOnboarded(), JSON.stringify(p)).toBe(true);
    }
  });
  it("put.io signed this browser out (its token and library are gone): still an existing user, who sees the revoked page", () => {
    migrateOnboarded({ putioToken: false, servers: false, library: false, revoked: true });
    expect(isOnboarded()).toBe(true);
  });
  it("even before the flag is written, any of them skips the flow", () => {
    expect(needsWelcome({ ...none, putioToken: true })).toBe(false);
    expect(needsWelcome({ ...none, servers: true })).toBe(false);
    expect(needsWelcome({ ...none, library: true })).toBe(false);
  });
  it("the flag stays once set: signing out of everything later doesn't bring the flow back", () => {
    migrateOnboarded({ putioToken: true, servers: false, library: false });
    migrateOnboarded({ putioToken: false, servers: false, library: false });
    expect(isOnboarded()).toBe(true);
    expect(needsWelcome({ ...none, onboarded: isOnboarded() })).toBe(false);
  });
  it("stored as native's flag, \"1\" under pc.onboarded.v1", () => {
    const store = memoryLocalStorage();
    markOnboarded();
    expect(keys.onboarded).toBe("pc.onboarded.v1");
    expect(store.get("pc.onboarded.v1")).toBe("1");
  });
});

describe("?welcome", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
  it("shows the flow only in fake mode", () => {
    vi.stubGlobal("location", { search: "?welcome" });
    vi.stubEnv("VITE_FAKE_PUTIO", "1");
    expect(welcomeForced()).toBe(true);
    vi.stubEnv("VITE_FAKE_PUTIO", "");
    expect(welcomeForced()).toBe(false);
  });
  it("not without it", () => {
    vi.stubGlobal("location", { search: "?page=1" });
    vi.stubEnv("VITE_FAKE_PUTIO", "1");
    expect(welcomeForced()).toBe(false);
  });
});
