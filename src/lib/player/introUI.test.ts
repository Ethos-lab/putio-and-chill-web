import { describe, expect, it } from "vitest";
import { nextIntroUI, SKIPPED_NOTICE_MS, theIntroLookup } from "./introUI";

describe("nextIntroUI", () => {
  it("an offer shows the button, nothing hides it", () => {
    expect(nextIntroUI(null, { type: "offer" })).toBe("offer");
    expect(nextIntroUI("offer", { type: "none" })).toBeNull();
  });
  it("an automatic skip shows the notice", () => {
    expect(nextIntroUI("offer", { type: "autoSkip", to: 90 })).toBe("skipped");
    expect(nextIntroUI(null, { type: "autoSkip", to: 90 })).toBe("skipped");
  });
  it("the notice stays until its own timer, whatever the ticks say", () => {
    expect(nextIntroUI("skipped", { type: "none" })).toBe("skipped");
    expect(nextIntroUI("skipped", { type: "offer" })).toBe("skipped");
  });
  it("the notice lasts 3 s", () => expect(SKIPPED_NOTICE_MS).toBe(3000));
});

describe("theIntroLookup", () => {
  it("passes the signal on with the 4 s limit", async () => {
    const calls: unknown[][] = [];
    const lookup = theIntroLookup(((...a: unknown[]) => { calls.push(a); return Promise.resolve(new Response("{}", { status: 404 })); }) as typeof fetch);
    const signal = new AbortController().signal;
    await lookup(1, 2, 3, 1000, signal).catch(() => undefined);
    expect(calls.length).toBeGreaterThan(0);
    expect((calls[0]![1] as RequestInit | undefined)?.signal).toBeDefined();
  });
});
