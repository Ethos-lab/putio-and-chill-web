import { describe, expect, it, vi } from "vitest";
import { memoryIntroCache } from "./introCache";
import { IntroTracker } from "./introTracker";
import { markChaptersKnown, nextIntroUI, SKIPPED_NOTICE_MS, theIntroLookup } from "./introUI";

describe("nextIntroUI", () => {
  it("an offer shows the button, nothing hides it", () => {
    expect(nextIntroUI(null, { type: "offer" })).toBe("offer");
    expect(nextIntroUI("offer", { type: "none" })).toBeNull();
  });
  it("an automatic skip shows the notice", () => {
    expect(nextIntroUI("offer", { type: "autoSkip", to: 90 })).toBe("skipped");
    expect(nextIntroUI(null, { type: "autoSkip", to: 90 })).toBe("skipped");
  });
  it("the notice stays until its own timer while nothing is offered", () => {
    expect(nextIntroUI("skipped", { type: "none" })).toBe("skipped");
  });
  it("a new offer replaces the notice", () => {
    expect(nextIntroUI("skipped", { type: "offer" })).toBe("offer");
  });
  it("the notice lasts 3 s", () => expect(SKIPPED_NOTICE_MS).toBe(3000));
});

describe("theIntroLookup", () => {
  it("passes the caller's abort on, and the 4 s limit", async () => {
    vi.useFakeTimers();
    try {
      let seen: AbortSignal | undefined;
      const fetchImpl = ((_url: string, init?: RequestInit) => {
        seen = init?.signal ?? undefined;
        return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
      }) as unknown as typeof fetch;
      const caller = new AbortController();
      const result = theIntroLookup(fetchImpl)(1, 2, 3, 1000, caller.signal);
      const settled = result.then(() => "resolved", () => "rejected");
      expect(seen?.aborted).toBe(false);
      caller.abort();
      expect(seen?.aborted).toBe(true);
      expect(await settled).toBe("rejected");
    } finally { vi.useRealTimers(); }
  });

  it("gives up after 4000 ms", async () => {
    vi.useFakeTimers();
    try {
      let seen: AbortSignal | undefined;
      const fetchImpl = ((_url: string, init?: RequestInit) => {
        seen = init?.signal ?? undefined;
        return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
      }) as unknown as typeof fetch;
      const settled = theIntroLookup(fetchImpl)(1, 2, 3, 1000).then(() => "resolved", () => "rejected");
      await vi.advanceTimersByTimeAsync(3999);
      expect(seen?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(seen?.aborted).toBe(true);
      expect(await settled).toBe("rejected");
    } finally { vi.useRealTimers(); }
  });
});

describe("markChaptersKnown", () => {
  const setup = () => {
    const asks: number[] = [];
    const t = new IntroTracker({ lookup: async (show) => { asks.push(show); return undefined; }, cache: memoryIntroCache(), now: () => 1 });
    t.start({ show: 1399, season: 1, episode: 2, duration: 2600 });
    return { t, asks };
  };
  it("gives the tracker the chapters first: a chapter naming the intro means no lookup", async () => {
    const { t, asks } = setup();
    markChaptersKnown(t, 2600, [{ name: "Intro", start: 10, duration: 60 }]);
    await t.settled();
    expect(asks).toEqual([]);
    expect(t.range).toMatchObject({ start: 10, end: 70, source: "chapter" });
  });
  it("asks TheIntroDB when the chapters name nothing", async () => {
    const { t, asks } = setup();
    markChaptersKnown(t, 2600, []);
    await t.settled();
    expect(asks).toEqual([1399]);
  });
});
