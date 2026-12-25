import { describe, expect, it } from "vitest";
import { parseRollCommand } from "./rollCommand";

describe("parseRollCommand", () => {
  it("parses a plain pool", () => {
    const result = parseRollCommand("6d10");
    expect(result).toEqual({
      ok: true,
      value: {
        groups: [{ count: 6, sides: 10, sign: 1 }],
        modifier: 0,
        label: null,
      },
    });
  });

  it("parses a positive modifier", () => {
    const result = parseRollCommand("6d10+2");
    expect(result).toEqual({
      ok: true,
      value: {
        groups: [{ count: 6, sides: 10, sign: 1 }],
        modifier: 2,
        label: null,
      },
    });
  });

  it("parses a negative modifier", () => {
    const result = parseRollCommand("1d20-1");
    expect(result).toEqual({
      ok: true,
      value: {
        groups: [{ count: 1, sides: 20, sign: 1 }],
        modifier: -1,
        label: null,
      },
    });
  });

  it("parses a trailing label", () => {
    const result = parseRollCommand("6d10+2 Perception check");
    expect(result).toEqual({
      ok: true,
      value: {
        groups: [{ count: 6, sides: 10, sign: 1 }],
        modifier: 2,
        label: "Perception check",
      },
    });
  });

  it("parses a label with no modifier", () => {
    const result = parseRollCommand("2d20 Advantage save");
    expect(result).toEqual({
      ok: true,
      value: {
        groups: [{ count: 2, sides: 20, sign: 1 }],
        modifier: 0,
        label: "Advantage save",
      },
    });
  });

  it("parses a complex multi-group expression", () => {
    const result = parseRollCommand("3d10+1-2+7-2d6");
    expect(result).toEqual({
      ok: true,
      value: {
        groups: [
          { count: 3, sides: 10, sign: 1 },
          { count: 2, sides: 6, sign: -1 },
        ],
        modifier: 6,
        label: null,
      },
    });
  });

  it("parses multiple dice groups with a trailing label", () => {
    const result = parseRollCommand("1d20+2d6+3 Sneak attack");
    expect(result).toEqual({
      ok: true,
      value: {
        groups: [
          { count: 1, sides: 20, sign: 1 },
          { count: 2, sides: 6, sign: 1 },
        ],
        modifier: 3,
        label: "Sneak attack",
      },
    });
  });

  it("is case-insensitive on the dice notation", () => {
    expect(parseRollCommand("1D100").ok).toBe(true);
  });

  it.each([
    ["1d20 + 5", 5, null],
    ["1d20 +5", 5, null],
    ["1d20+ 5", 5, null],
    ["1d20 - 2 Stealth", -2, "Stealth"],
    ["1d20 +5 Attack", 5, "Attack"],
    ["1d20 5 goblins", 0, "5 goblins"],
    ["1d20 +2nd attack", 0, "+2nd attack"],
    ["1d20 - perception", 0, "- perception"],
  ])("reads %j as modifier %d, label %j", (input, modifier, label) => {
    expect(parseRollCommand(input)).toEqual({
      ok: true,
      value: { groups: [{ count: 1, sides: 20, sign: 1 }], modifier, label },
    });
  });

  it("allows spaces between dice groups", () => {
    expect(parseRollCommand("2d6 + 1d4 fire")).toEqual({
      ok: true,
      value: {
        groups: [
          { count: 2, sides: 6, sign: 1 },
          { count: 1, sides: 4, sign: 1 },
        ],
        modifier: 0,
        label: "fire",
      },
    });
  });

  it.each([
    ["d20", 0],
    ["D20+3", 3],
  ])("reads a missing count as one die in %j", (input, modifier) => {
    expect(parseRollCommand(input)).toEqual({
      ok: true,
      value: {
        groups: [{ count: 1, sides: 20, sign: 1 }],
        modifier,
        label: null,
      },
    });
  });

  it("trims surrounding whitespace", () => {
    const result = parseRollCommand("  6d10  ");
    expect(result).toEqual({
      ok: true,
      value: {
        groups: [{ count: 6, sides: 10, sign: 1 }],
        modifier: 0,
        label: null,
      },
    });
  });

  it.each([
    "",
    "6d",
    "6x10",
    "not a roll",
    "+5",
    "5+3",
    "d",
    "6d10+",
    "6d10 +",
    "6d10+x",
    "6d10x label",
  ])("rejects a malformed or dice-less command %j", (input) => {
    const result = parseRollCommand(input);
    expect(result.ok).toBe(false);
  });

  it("rejects a dice count out of bounds", () => {
    const result = parseRollCommand("0d10");
    expect(result).toEqual({
      ok: false,
      error: "Dice count must be between 1 and 100.",
    });
  });

  it("rejects a dice count above the max", () => {
    const result = parseRollCommand("101d10");
    expect(result).toEqual({
      ok: false,
      error: "Dice count must be between 1 and 100.",
    });
  });

  it("rejects dice sides out of bounds", () => {
    const result = parseRollCommand("6d1");
    expect(result).toEqual({
      ok: false,
      error: "Dice sides must be between 2 and 1000.",
    });
  });

  it("rejects dice sides above the max", () => {
    const result = parseRollCommand("6d1001");
    expect(result).toEqual({
      ok: false,
      error: "Dice sides must be between 2 and 1000.",
    });
  });

  it("rejects a total dice count across groups above the max", () => {
    const result = parseRollCommand("60d10+60d6");
    expect(result).toEqual({
      ok: false,
      error: "Total dice rolled across all groups cannot exceed 100.",
    });
  });

  it("rejects more than 10 dice groups", () => {
    const result = parseRollCommand(Array(11).fill("1d6").join("+"));
    expect(result).toEqual({
      ok: false,
      error: "A roll can have at most 10 dice groups.",
    });
  });

  it.each(["1d20 \u2212 2", "1d20 \u2013 2", "1d20\u20122"])(
    "reads the dash in %s as a minus",
    (input) => {
      expect(parseRollCommand(input)).toMatchObject({
        ok: true,
        value: { modifier: -2, label: null },
      });
    },
  );

  it.each(["2d6 * 2", "2d6 x 2 damage", "1d20 +-2", "1d20 \u2013"])(
    "refuses %s instead of logging the arithmetic as a label",
    (input) => {
      expect(parseRollCommand(input).ok).toBe(false);
    },
  );

  it.each(["\u2014 the vault door", "+2nd attack", "x-ray", "5"])(
    "keeps %s as a label",
    (label) => {
      expect(parseRollCommand(`1d20 ${label}`)).toMatchObject({
        ok: true,
        value: { modifier: 0, label },
      });
    },
  );
});
