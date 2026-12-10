import { describe, expect, it } from "vitest";
import { sharedMarkers, type ServerMarkers } from "./markers";

describe("shared markers", () => {
  it("one request per item for both answers", async () => {
    const asked: string[] = [];
    const m = sharedMarkers(async (id) => { asked.push(id); return { intro: { start: 15, end: 45 }, creditsStart: 370 }; });
    expect(m.canHaveMarkers).toBe(true);
    expect(await m.introRange("a")).toEqual({ start: 15, end: 45 });
    expect(await m.creditsStart("a")).toBe(370);
    expect(asked).toEqual(["a"]);
  });
  it("keeps the last 20 items", async () => {
    const asked: string[] = [];
    const m = sharedMarkers(async (id): Promise<ServerMarkers> => { asked.push(id); return {}; });
    for (let i = 0; i < 21; i++) await m.creditsStart(String(i));
    await m.creditsStart("0");
    await m.creditsStart("20");
    expect(asked.filter((id) => id === "0")).toHaveLength(2);
    expect(asked.filter((id) => id === "20")).toHaveLength(1);
  });
  it("a failure answers nothing and is asked again", async () => {
    let n = 0;
    const m = sharedMarkers(async () => { n++; throw new Error("down"); });
    expect(await m.creditsStart("a")).toBeUndefined();
    expect(await m.introRange("a")).toBeUndefined();
    expect(n).toBe(2);
  });
});
