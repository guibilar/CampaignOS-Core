import { describe, expect, it } from "vitest";
import { rollDice } from "./rollDice";

describe("rollDice", () => {
  it("returns one result per die, using the injected rng in order", () => {
    const sequence = [0, 0.5, 0.99];
    let index = 0;
    const rng = () => sequence[index++];

    const results = rollDice(10, 3, rng);

    expect(results).toEqual([1, 6, 10]);
  });

  it("returns an empty array for a zero count", () => {
    expect(rollDice(10, 0, () => 0)).toEqual([]);
  });

  it("stays within [1, sides] across many draws on the default CSPRNG path", () => {
    const results = rollDice(6, 500);

    expect(results).toHaveLength(500);
    for (const result of results) {
      expect(result).toBeGreaterThanOrEqual(1);
      expect(result).toBeLessThanOrEqual(6);
    }
  });

  it("covers the full [1, sides] range on the default path given enough draws", () => {
    const results = rollDice(6, 2000);
    const seen = new Set(results);

    for (let face = 1; face <= 6; face++) {
      expect(seen.has(face)).toBe(true);
    }
  });
});
