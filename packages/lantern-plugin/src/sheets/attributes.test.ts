import { expect, it } from "vitest";
import { changeVigor } from "./attributes";

it.each([
  ["a loss", 6, 10, -1, 5],
  ["a loss below 0", 2, 10, -5, 0],
  ["a recovery past the maximum", 9, 10, 5, 10],
  ["a loss with no maximum", 6, null, -1, 5],
  ["a recovery with no maximum", 6, 0, 1, 7],
  ["a loss from above the maximum", 20, 5, -1, 19],
  ["a recovery from above the maximum", 20, 5, 1, 20],
])("changes vigor by %s", (_name, vigorCurrent, vigorMax, change, expected) => {
  expect(changeVigor({ vigorCurrent, vigorMax }, change).vigorCurrent).toBe(
    expected,
  );
});
