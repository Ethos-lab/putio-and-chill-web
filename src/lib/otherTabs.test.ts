import { afterEach, describe, expect, it, vi } from "vitest";
import { changedWhoElsewhere, watchOtherTabs } from "./otherTabs";
import { APPLIED_KEY } from "./profiles/appliedRecord";
import { freezeStorage, keys, readString, writeJSON, writeString } from "./storage";
import { memoryLocalStorage } from "./testStorage";

const storageEvent = (key: string | null, oldValue: string | null, newValue: string | null) =>
  Object.assign(new Event("storage"), { key, oldValue, newValue });

afterEach(() => { freezeStorage(false); });

describe("changedWhoElsewhere", () => {
  it("is the profile applied or the put.io sign-in changing, or the storage cleared", () => {
    expect(changedWhoElsewhere({ key: APPLIED_KEY, oldValue: "{\"id\":\"a\"}", newValue: "{\"id\":\"b\"}" })).toBe(true);
    expect(changedWhoElsewhere({ key: APPLIED_KEY, oldValue: "{\"id\":\"a\"}", newValue: null })).toBe(true);
    expect(changedWhoElsewhere({ key: keys.putioToken, oldValue: "t", newValue: null })).toBe(true);
    expect(changedWhoElsewhere({ key: keys.putioToken, oldValue: null, newValue: "t" })).toBe(true);
    expect(changedWhoElsewhere({ key: null, oldValue: null, newValue: null })).toBe(true);
  });

  it("isn't the person's own state, or the same value again", () => {
    expect(changedWhoElsewhere({ key: keys.positions, oldValue: "{}", newValue: "{\"1\":{}}" })).toBe(false);
    expect(changedWhoElsewhere({ key: keys.myListLog, oldValue: "[]", newValue: "[1]" })).toBe(false);
    expect(changedWhoElsewhere({ key: APPLIED_KEY, oldValue: "x", newValue: "x" })).toBe(false);
  });
});

describe("watchOtherTabs", () => {
  it("another tab applying another profile: writes stop, the controller stops, the tab loads again (once)", () => {
    const store = memoryLocalStorage({ [keys.positions]: "{}" });
    const target = new EventTarget();
    const order: string[] = [];
    const stop = vi.fn(() => { order.push("stop"); });
    const reload = vi.fn(() => { order.push("reload"); });
    const unwatch = watchOtherTabs({ stop, reload, target });
    target.dispatchEvent(storageEvent(keys.positions, "{}", "{\"7\":{}}"));
    expect(stop).not.toHaveBeenCalled();
    target.dispatchEvent(storageEvent(APPLIED_KEY, "{\"id\":\"main\"}", "{\"id\":\"sara\"}"));
    target.dispatchEvent(storageEvent(keys.putioToken, "t", null));
    expect(order).toEqual(["stop", "reload"]);
    // This tab's stale person never lands over the other tab's.
    writeJSON(keys.positions, { 9: { seconds: 1 } });
    expect(writeString(keys.watchLog, "[]")).toBe(false);
    expect(store.get(keys.positions)).toBe("{}");
    expect(readString(keys.watchLog)).toBeNull();
    unwatch();
  });

  it("stops listening when asked", () => {
    const target = new EventTarget();
    const stop = vi.fn();
    const reload = vi.fn();
    watchOtherTabs({ stop, reload, target })();
    target.dispatchEvent(storageEvent(keys.putioToken, "t", null));
    expect(stop).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });
});

describe("watchOtherTabs: a tab brought back", () => {
  const pageshow = (persisted: boolean) => Object.assign(new Event("pageshow"), { persisted });
  const setup = (visibility: DocumentVisibilityState = "visible") => {
    const store = memoryLocalStorage({ [APPLIED_KEY]: "{\"id\":\"main\"}", [keys.putioToken]: "t1" });
    const target = new EventTarget();
    const doc = Object.assign(new EventTarget(), { visibilityState: visibility });
    const stop = vi.fn();
    const reload = vi.fn();
    const unwatch = watchOtherTabs({ stop, reload, target, doc });
    return { store, target, doc, stop, reload, unwatch };
  };

  it("restored from the back/forward cache after another tab changed the profile or the sign-in: it loads again", () => {
    const a = setup();
    a.store.set(APPLIED_KEY, "{\"id\":\"sara\"}");
    a.target.dispatchEvent(pageshow(true));
    expect(a.stop).toHaveBeenCalledTimes(1);
    expect(a.reload).toHaveBeenCalledTimes(1);
    a.target.dispatchEvent(pageshow(true));
    expect(a.reload).toHaveBeenCalledTimes(1);
    const b = setup();
    b.store.delete(keys.putioToken);
    b.target.dispatchEvent(pageshow(true));
    expect(b.reload).toHaveBeenCalledTimes(1);
  });

  it("a normal page show, or nothing changed, does nothing", () => {
    const a = setup();
    a.store.set(APPLIED_KEY, "{\"id\":\"sara\"}");
    a.target.dispatchEvent(pageshow(false));
    expect(a.reload).not.toHaveBeenCalled();
    const b = setup();
    b.target.dispatchEvent(pageshow(true));
    b.doc.dispatchEvent(new Event("visibilitychange"));
    expect(b.reload).not.toHaveBeenCalled();
  });

  it("showing again after another tab changed who the browser is: it loads again; hidden does nothing", () => {
    const a = setup();
    a.store.set(keys.putioToken, "t2");
    a.doc.visibilityState = "hidden";
    a.doc.dispatchEvent(new Event("visibilitychange"));
    expect(a.reload).not.toHaveBeenCalled();
    a.doc.visibilityState = "visible";
    a.doc.dispatchEvent(new Event("visibilitychange"));
    expect(a.reload).toHaveBeenCalledTimes(1);
    expect(a.stop).toHaveBeenCalledTimes(1);
  });

  it("this tab's own change of the profile or sign-in isn't another tab's", () => {
    const a = setup();
    writeString(APPLIED_KEY, "{\"id\":\"mia\"}");
    writeString(keys.putioToken, "t2");
    a.doc.dispatchEvent(new Event("visibilitychange"));
    a.target.dispatchEvent(pageshow(true));
    expect(a.reload).not.toHaveBeenCalled();
    // Then another tab changes it.
    a.store.set(APPLIED_KEY, "{\"id\":\"sara\"}");
    a.doc.dispatchEvent(new Event("visibilitychange"));
    expect(a.reload).toHaveBeenCalledTimes(1);
  });

  it("stops listening when asked", () => {
    const a = setup();
    a.unwatch();
    a.store.set(APPLIED_KEY, "x");
    a.target.dispatchEvent(pageshow(true));
    a.doc.dispatchEvent(new Event("visibilitychange"));
    expect(a.reload).not.toHaveBeenCalled();
  });
});
