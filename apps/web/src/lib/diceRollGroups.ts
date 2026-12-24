import type {
  DiceRollGroupResult,
  DiceRollGroupSign,
} from "@campaignos/domain";

// GraphQL types `DiceRollGroup.sign` as a plain `Int`, so a roll read back
// off the wire arrives with `sign: number` while everything downstream — the
// domain aggregate, the plugin SDK, every plugin that reads a roll result —
// works in the domain's `1 | -1`. This is the one place that gap is closed,
// rather than widening the shared type (and with it every plugin's view of a
// roll) to `number` just because one boundary is loose.
//
// A sign that is neither 1 nor -1 can only come from data that disagrees
// with the schema it was written under. Coerced to 1 rather than dropped —
// the roll's dice are still real and still worth showing — but warned about,
// since silently reading a subtraction as an addition would misreport a
// total with no trace of why.
function normalizeSign(sign: number): DiceRollGroupSign {
  if (sign === 1 || sign === -1) {
    return sign;
  }
  console.warn(
    `Dice roll group has an out-of-range sign (${sign}); reading it as +1.`,
  );
  return 1;
}

// A roll as it arrives from GraphQL — `sign` still a plain `Int`. The loose
// counterpart of the plugin SDK's strict roll view; every host surface that
// renders the dice-roll feed works in this shape and normalizes only at the
// point it hands a roll to a plugin.
export interface WireDiceRoll {
  label: string | null;
  groups: readonly {
    sides: number;
    count: number;
    sign: number;
    results: readonly number[];
  }[];
  modifier: number;
  total: number;
}

export function normalizeDiceRollGroups(
  groups: readonly {
    sides: number;
    count: number;
    sign: number;
    results: readonly number[];
  }[],
): DiceRollGroupResult[] {
  return groups.map((group) => ({
    sides: group.sides,
    count: group.count,
    sign: normalizeSign(group.sign),
    results: [...group.results],
  }));
}
