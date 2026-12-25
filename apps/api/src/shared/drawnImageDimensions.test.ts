import { describe, expect, it } from "vitest";
import { drawnImageDimensions } from "./drawnImageDimensions";

describe("drawnImageDimensions", () => {
  it.each([5, 6, 7, 8])("swaps a quarter-turned image (%i)", (orientation) => {
    expect(
      drawnImageDimensions({ width: 4032, height: 3024, orientation }),
    ).toEqual({ width: 3024, height: 4032 });
  });

  it.each([undefined, 1, 2, 3, 4])("keeps any other (%s)", (orientation) => {
    expect(
      drawnImageDimensions({ width: 4032, height: 3024, orientation }),
    ).toEqual({ width: 4032, height: 3024 });
  });
});
