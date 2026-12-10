import { describe, expect, it } from "vitest";
import { afterPosterError, posterSrc } from "./posterRetry";

describe("a poster that fails", () => {
  it("is tried once more, then gives way to the title", () => {
    expect(afterPosterError("first")).toBe("waiting");
    expect(afterPosterError("retry")).toBe("failed");
  });

  it("asks again past the browser's cache", () => {
    const base = "https://image.tmdb.org/t/p/w342/a.jpg";
    expect(posterSrc(base, "first")).toBe(base);
    expect(posterSrc(base, "waiting")).toBeUndefined();
    expect(posterSrc(base, "retry")).toBe(`${base}?retry=1`);
    expect(posterSrc(base, "failed")).toBeUndefined();
    expect(posterSrc(undefined, "first")).toBeUndefined();
  });
});
