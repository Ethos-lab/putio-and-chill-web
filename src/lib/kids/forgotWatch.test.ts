import { afterEach, describe, expect, it, vi } from "vitest";
import { FORGOT_READ_EVERY_MS, watchForReset } from "./forgotWatch";

afterEach(() => { vi.useRealTimers(); });

describe("watchForReset", () => {
  it("reads again on focus, when the tab shows, and every 20 seconds", () => {
    vi.useFakeTimers();
    const win = new EventTarget();
    const doc = new EventTarget();
    const read = vi.fn();
    watchForReset(read, { win, doc });
    expect(FORGOT_READ_EVERY_MS).toBe(20_000);
    win.dispatchEvent(new Event("focus"));
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(read).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(60_000);
    expect(read).toHaveBeenCalledTimes(5);
  });

  it("stops everything when stopped", () => {
    vi.useFakeTimers();
    const win = new EventTarget();
    const doc = new EventTarget();
    const read = vi.fn();
    const stop = watchForReset(read, { win, doc });
    stop();
    win.dispatchEvent(new Event("focus"));
    doc.dispatchEvent(new Event("visibilitychange"));
    vi.advanceTimersByTime(120_000);
    expect(read).not.toHaveBeenCalled();
  });
});
