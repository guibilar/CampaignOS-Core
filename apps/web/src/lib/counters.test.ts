import { describe, expect, it } from "vitest";
import { clampStepCount, progressForSegmentClick } from "./counters";

describe("clampStepCount", () => {
  it.each([
    [0, 1],
    [-4, 1],
    [1, 1],
    [7, 7],
    [24, 24],
    [99, 24],
    [3.7, 3],
  ])("clamps %s to %s", (input, expected) => {
    expect(clampStepCount(input)).toBe(expected);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY])(
    "falls back to the default for %s",
    (input) => {
      expect(clampStepCount(input)).toBe(6);
    },
  );
});

describe("progressForSegmentClick", () => {
  it("jumps to the clicked step", () => {
    expect(progressForSegmentClick(5, 2)).toBe(5);
  });

  it("jumps backwards to a step below the current progress", () => {
    expect(progressForSegmentClick(1, 4)).toBe(1);
  });

  it("un-ticks when the currently-last-filled step is clicked", () => {
    expect(progressForSegmentClick(2, 2)).toBe(1);
  });

  it("empties the counter when its only filled step is clicked", () => {
    expect(progressForSegmentClick(1, 1)).toBe(0);
  });
});
