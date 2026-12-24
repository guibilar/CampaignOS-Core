export interface DiceChipGroup {
  sides: number;
  count: number;
  sign: number;
  results: number[];
}

export interface DiceChip {
  key: string;
  result: number;
  isMax: boolean;
  isMin: boolean;
  negative: boolean;
  groupLabel: string | null;
}

// A Storyteller rolling a 100d10 pool shouldn't push the rest of the feed
// off-screen behind a wall of chips — collapse past this many per roll,
// expandable on demand.
export const DICE_CHIP_LIMIT = 24;

// Flattens a roll's groups into chips, highest die first WITHIN each group,
// applying the visibleCount truncation across the whole roll rather than per
// group. Multi-group rolls get a label chip at each group boundary so, e.g.,
// the "-2d6" in "3d10-2d6+6" is visually distinguishable from the 3d10 dice —
// dropped entirely for groups truncated down to zero visible dice. Shared by
// DiceRollsWindow's feed and MobileDiceDrawer's log, so the two surfaces
// can't drift on how dice render.
//
// Sorting is per group and display-only, and both halves of that matter.
//
// Per group, because the group boundary is the one thing the labels claim is
// real: sorting across groups would put a d6 under the "3d10" label. Within a
// group the order carries no meaning — rollDice draws independent uniform
// values — so reordering there loses nothing and makes a handful of dice
// readable at a glance.
//
// Display-only, because the PERSISTED results array is positional and read
// that way elsewhere: a plugin may give each die in a group its own meaning
// (units and tens, say). Sorting anywhere but here would silently change what
// such a check rolled.
export function buildDiceChips(
  groups: DiceChipGroup[],
  visibleCount: number,
): { chips: DiceChip[]; hiddenCount: number } {
  const totalDiceCount = groups.reduce(
    (sum, group) => sum + group.results.length,
    0,
  );
  const hiddenCount = totalDiceCount - visibleCount;
  let remaining = hiddenCount <= 0 ? Infinity : visibleCount;

  const chips: DiceChip[] = [];

  for (const [groupIndex, group] of groups.entries()) {
    if (remaining <= 0) {
      break;
    }

    const take = Math.min(group.results.length, remaining);
    remaining -= take;

    if (take === 0) {
      continue;
    }

    // Copied before sorting: `results` comes straight off the GraphQL cache,
    // and sorting in place would mutate the shared object every other reader
    // of this roll sees — including the positional reader noted above.
    //
    // Note this also changes WHICH dice the truncation hides. It takes the
    // first `take` of the array, so the dice dropped from a very large pool
    // are now the lowest rather than the last rolled — which is the more
    // useful half to keep when the display is already refusing to show
    // everything.
    const sorted = [...group.results].sort((a, b) => b - a);

    if (groups.length > 1) {
      chips.push({
        key: `label-${groupIndex}`,
        result: NaN,
        isMax: false,
        isMin: false,
        negative: false,
        groupLabel: `${group.sign < 0 ? "-" : groupIndex === 0 ? "" : "+"}${group.count}d${group.sides}`,
      });
    }

    for (let i = 0; i < take; i++) {
      chips.push({
        key: `${groupIndex}-${i}`,
        result: sorted[i],
        isMax: sorted[i] === group.sides,
        isMin: sorted[i] === 1,
        negative: group.sign < 0,
        groupLabel: null,
      });
    }
  }

  return { chips, hiddenCount };
}
