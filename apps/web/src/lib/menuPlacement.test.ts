import { describe, expect, it } from "vitest";

import { placeOnAxis } from "./menuPlacement";

describe("placeOnAxis", () => {
  it("opens at the point when the menu fits", () => {
    expect(placeOnAxis(100, 200, 1000)).toBe(100);
  });

  it("flips to end at the point when the menu would overflow", () => {
    expect(placeOnAxis(900, 200, 1000)).toBe(700);
  });

  it("clamps inside the container when neither side fits", () => {
    expect(placeOnAxis(50, 200, 220)).toBe(4);
  });

  it("leaves the point alone before anything is measured", () => {
    expect(placeOnAxis(30, 0, 1000)).toBe(30);
  });
});
