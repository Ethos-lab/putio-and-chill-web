import { describe, expect, it, vi } from "vitest";
import { memoryLocalStorage } from "../lib/testStorage";

describe("refreshAllLibraries", () => {
  it("never rejects: a failing put.io update is logged, not thrown", async () => {
    memoryLocalStorage();
    const { library } = await import("../lib/library");
    const { refreshAllLibraries } = await import("./hooks");
    vi.spyOn(library, "refresh").mockRejectedValue(new Error("put.io down"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(refreshAllLibraries({} as never)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
