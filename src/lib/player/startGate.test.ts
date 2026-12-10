// startGate.test.ts
import { expect, it } from "vitest";
import { startLanded } from "./startGate";

it("the resume seek has landed within 1 s of the target", () => {
  expect(startLanded(0, undefined)).toBe(true);
  expect(startLanded(0, 0)).toBe(true);
  expect(startLanded(5, 40)).toBe(false);
  expect(startLanded(39, 40)).toBe(true);
});
