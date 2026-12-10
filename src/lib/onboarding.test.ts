import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isOnboarded, markOnboarded, migrateOnboarded, needsWelcome, pathAfterWelcome, welcomeForced } from "./onboarding";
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

describe("settings and a revoked sign-in count too (review fix 1)", () => {
  beforeEach(() => { memoryLocalStorage(); });
  it("saved settings (left by a put.io sign-out) mark the browser at start-up", () => {
    migrateOnboarded({ putioToken: false, servers: false, library: false, settings: true });
    expect(isOnboarded()).toBe(true);
  });
  it("settings or a revoked sign-in skip the flow even when the flag couldn't be written", () => {
    expect(needsWelcome({ ...none, settings: true })).toBe(false);
    expect(needsWelcome({ ...none, revoked: true })).toBe(false);
  });
  it("the two agree: whatever marks a browser at start-up also skips the flow", () => {
    const signals = [{ putioToken: true }, { servers: true }, { library: true }, { settings: true }, { revoked: true }];
    for (const s of signals) {
      memoryLocalStorage();
      migrateOnboarded({ putioToken: false, servers: false, library: false, ...s });
      expect(isOnboarded(), JSON.stringify(s)).toBe(true);
      expect(needsWelcome({ ...none, ...s }), JSON.stringify(s)).toBe(false);
    }
  });
  it("?welcome still forces it in fake mode", () => {
    expect(needsWelcome({ ...none, settings: true, revoked: true, forced: true })).toBe(true);
  });
});

describe("where the flow ends", () => {
  it("the page the browser opened on, with its query", () => {
    expect(pathAfterWelcome("/title/movie/123", "")).toBe("/title/movie/123");
    expect(pathAfterWelcome("/search", "?q=heat")).toBe("/search?q=heat");
  });
  it("Home for the start page", () => {
    expect(pathAfterWelcome("/", "")).toBe("/");
  });
  it("without fake mode's ?welcome, which would show the flow again", () => {
    expect(pathAfterWelcome("/", "?welcome")).toBe("/");
    expect(pathAfterWelcome("/settings", "?welcome&page=media-servers")).toBe("/settings?page=media-servers");
    expect(pathAfterWelcome("/settings", "?page=media-servers&welcome=1")).toBe("/settings?page=media-servers");
  });
  it("only paths on this site", () => {
    expect(pathAfterWelcome("//evil.example/x", "")).toBe("/");
    expect(pathAfterWelcome("", "")).toBe("/");
  });
  it("never a path a browser reads as another site (backslashes, tabs, newlines)", () => {
    for (const p of ["/\\evil.com", "/\\/evil.com", "/\t/evil.com", "/\n/evil.com", "//evil.com", "/\t\\evil.com",
      // Dot segments that normalise to a path starting with "//".
      "/..//evil.com", "/.//evil.com", "/a/..//evil.com", "/%2e%2e//evil.com", "/.\\/evil.com", "//placeholder.invalid//evil.com"]) {
      expect(pathAfterWelcome(p, ""), JSON.stringify(p)).toBe("/");
      expect(pathAfterWelcome(p, "?welcome"), JSON.stringify(p)).toBe("/");
    }
  });
  it("an encoded backslash is an ordinary path; a hash is kept", () => {
    expect(pathAfterWelcome("/%5Cevil.com", "")).toBe("/%5Cevil.com");
    expect(pathAfterWelcome("/search", "?q=heat")).toBe("/search?q=heat");
    expect(pathAfterWelcome("/title/movie/1", "?welcome", "#cast")).toBe("/title/movie/1#cast");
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
