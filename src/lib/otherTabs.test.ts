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
