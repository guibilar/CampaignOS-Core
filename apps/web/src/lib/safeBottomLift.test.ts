import { describe, expect, it } from "vitest";

import { resolveSafeBottomLift } from "./safeBottomLift";

describe("resolveSafeBottomLift", () => {
  it("passes through a genuine overlay inset unchanged", () => {
    // iOS's home indicator.
    expect(resolveSafeBottomLift(34)).toBe(34);
    // Android's gesture pill.
    expect(resolveSafeBottomLift(24)).toBe(24);
  });

  it("zeroes out a reading taller than any genuine overlay", () => {
    // Chrome's phantom report of a non-overlaying 3-button nav bar.
    expect(resolveSafeBottomLift(48)).toBe(0);
  });

  it("returns 0 for no inset at all", () => {
    expect(resolveSafeBottomLift(0)).toBe(0);
  });

  it("treats a negative or non-finite reading as no inset", () => {
    expect(resolveSafeBottomLift(-5)).toBe(0);
    expect(resolveSafeBottomLift(NaN)).toBe(0);
  });
});
