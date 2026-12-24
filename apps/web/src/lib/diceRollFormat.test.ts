import { describe, expect, it } from "vitest";

import { formatRollNotation } from "./diceRollFormat";

describe("formatRollNotation", () => {
  it("formats a single group with no modifier", () => {
    expect(formatRollNotation([{ sides: 6, count: 2, sign: 1 }], 0)).toBe(
      "2d6",
    );
  });

  it("appends a positive modifier", () => {
    expect(formatRollNotation([{ sides: 6, count: 2, sign: 1 }], 3)).toBe(
      "2d6+3",
    );
  });

  it("appends a negative modifier", () => {
    expect(formatRollNotation([{ sides: 6, count: 2, sign: 1 }], -3)).toBe(
      "2d6-3",
    );
  });

  it("signs a negative first group without a leading +", () => {
    expect(formatRollNotation([{ sides: 6, count: 2, sign: -1 }], 0)).toBe(
      "-2d6",
    );
  });

  it("joins multiple groups in rolled order with their own signs", () => {
    expect(
      formatRollNotation(
        [
          { sides: 10, count: 3, sign: 1 },
          { sides: 6, count: 2, sign: -1 },
        ],
        6,
      ),
    ).toBe("3d10-2d6+6");
  });

  it("omits a zero modifier entirely", () => {
    expect(formatRollNotation([{ sides: 20, count: 1, sign: 1 }], 0)).toBe(
      "1d20",
    );
  });
});
