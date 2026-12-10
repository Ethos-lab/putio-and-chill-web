import { beforeEach, describe, expect, it } from "vitest";
import { dismissRevoked, isDismissed, noteRevoked, noteSignedIn, showRevokedPage } from "./putioGate";
import { keys } from "./storage";
import { memoryLocalStorage } from "./testStorage";

describe("the revoked put.io page", () => {
  let session: Map<string, string>;
  beforeEach(() => {
    memoryLocalStorage();
    session = new Map();
    globalThis.sessionStorage = { getItem: (k: string) => session.get(k) ?? null, setItem: (k: string, v: string) => void session.set(k, v), removeItem: (k: string) => void session.delete(k) } as Storage;
  });

  it("shows only without put.io, after a revoked sign-in, until continued without put.io", () => {
    expect(showRevokedPage({ putio: false, revoked: false, dismissed: false })).toBe(false);
    expect(showRevokedPage({ putio: false, revoked: true, dismissed: false })).toBe(true);
    expect(showRevokedPage({ putio: false, revoked: true, dismissed: true })).toBe(false);
    expect(showRevokedPage({ putio: true, revoked: true, dismissed: false })).toBe(false);
  });
  it("a sign-in clears both the revoked flag and Continue without put.io, so a later revoke shows the page again", () => {
    noteRevoked();
    dismissRevoked();
    expect(localStorage.getItem(keys.putioRevoked)).toBe("1");
    expect(isDismissed()).toBe(true);
    noteSignedIn();
    expect(localStorage.getItem(keys.putioRevoked)).toBeNull();
    expect(isDismissed()).toBe(false);
    noteRevoked();
    expect(showRevokedPage({ putio: false, revoked: localStorage.getItem(keys.putioRevoked) === "1", dismissed: isDismissed() })).toBe(true);
  });
});
