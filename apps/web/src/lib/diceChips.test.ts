import { describe, expect, it } from "vitest";

import { buildDiceChips } from "./diceChips";
import type { DiceChipGroup } from "./diceChips";

function group(
  sides: number,
  results: number[],
  sign: 1 | -1 = 1,
): DiceChipGroup {
  return { sides, count: results.length, sign, results };
}

describe("buildDiceChips", () => {
  it("emits one chip per die for a single group, highest first", () => {
    const { chips, hiddenCount } = buildDiceChips([group(6, [3, 5, 1])], 24);
    expect(hiddenCount).toBeLessThanOrEqual(0);
    expect(chips).toHaveLength(3);
    expect(chips.every((chip) => chip.groupLabel === null)).toBe(true);
    expect(chips.map((chip) => chip.result)).toEqual([5, 3, 1]);
  });

  it("marks max and min dice", () => {
    const { chips } = buildDiceChips([group(6, [6, 1, 4])], 24);
    expect(chips[0]).toMatchObject({ result: 6, isMax: true, isMin: false });
    expect(chips[1]).toMatchObject({ result: 4, isMax: false, isMin: false });
    expect(chips[2]).toMatchObject({ result: 1, isMax: false, isMin: true });
  });

  // The sort is per group: a group's label claims its dice are that group's,
  // so a d6 must never sort up among the d10s under a "3d10" label.
  it("sorts within each group, never across groups", () => {
    const { chips } = buildDiceChips(
      [group(10, [2, 9, 4]), group(6, [1, 6])],
      24,
    );

    expect(chips.map((chip) => chip.groupLabel ?? chip.result)).toEqual([
      "3d10",
      9,
      4,
      2,
      "+2d6",
      6,
      1,
    ]);
  });

  // The array the caller passes is the one urql is caching, and lantern-plugin
  // reads a percentile roll out of it positionally — so it must come back
  // exactly as it went in.
  it("does not mutate the results it was given", () => {
    const results = [3, 5, 1];

    buildDiceChips([group(6, results)], 24);

    expect(results).toEqual([3, 5, 1]);
  });

  it("labels each group boundary on multi-group rolls, signing correctly", () => {
    const { chips } = buildDiceChips(
      [group(10, [7, 2, 9]), group(6, [4, 4], -1)],
      24,
    );
    const labels = chips
      .filter((chip) => chip.groupLabel !== null)
      .map((chip) => chip.groupLabel);
    expect(labels).toEqual(["3d10", "-2d6"]);
    expect(
      chips.filter((chip) => chip.groupLabel === null && chip.negative),
    ).toHaveLength(2);
  });

  it("signs a later positive group with a leading +", () => {
    const { chips } = buildDiceChips([group(10, [7]), group(6, [4])], 24);
    const labels = chips
      .filter((chip) => chip.groupLabel !== null)
      .map((chip) => chip.groupLabel);
    expect(labels).toEqual(["1d10", "+1d6"]);
  });

  // Truncation still walks groups in order and still counts across the whole
  // roll — but within a group it now keeps the highest dice, since those are
  // the ones worth showing when the display has already given up on showing
  // all of them.
  it("truncates across the whole roll, not per group, keeping the highest", () => {
    const { chips, hiddenCount } = buildDiceChips(
      [group(10, [1, 2, 3, 4]), group(6, [5, 6])],
      5,
    );
    expect(hiddenCount).toBe(1);
    const dice = chips.filter((chip) => chip.groupLabel === null);
    expect(dice).toHaveLength(5);
    expect(dice.map((chip) => chip.result)).toEqual([4, 3, 2, 1, 6]);
  });

  it("drops the label of a group truncated to zero visible dice", () => {
    const { chips, hiddenCount } = buildDiceChips(
      [group(10, [1, 2, 3]), group(6, [5, 6])],
      3,
    );
    expect(hiddenCount).toBe(2);
    const labels = chips
      .filter((chip) => chip.groupLabel !== null)
      .map((chip) => chip.groupLabel);
    expect(labels).toEqual(["3d10"]);
  });

  it("shows everything when the limit is not exceeded", () => {
    const { chips, hiddenCount } = buildDiceChips(
      [group(20, [12, 20])],
      Infinity,
    );
    expect(hiddenCount).toBeLessThanOrEqual(0);
    expect(chips).toHaveLength(2);
  });
});
