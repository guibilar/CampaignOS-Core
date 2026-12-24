export interface RollNotationGroup {
  sides: number;
  count: number;
  sign: number;
}

// Groups are stored/rolled in expression order but flat modifier terms
// collapse into a single signed number (addition is commutative) — so a
// roll's notation reconstructs as its dice groups followed by that combined
// modifier, e.g. `3d10+1-2+7-2d6` redisplays as "3d10-2d6+6". Shared by
// DiceRollsWindow's log (KAN-104) and MobileStatusBar's roll toast, so the
// two surfaces can't drift on how a roll is worded.
export function formatRollNotation(
  groups: RollNotationGroup[],
  modifier: number,
): string {
  const parts = groups.map((group, index) => {
    const term = `${group.count}d${group.sides}`;
    if (index === 0) {
      return group.sign < 0 ? `-${term}` : term;
    }
    return group.sign < 0 ? `-${term}` : `+${term}`;
  });

  if (modifier !== 0) {
    parts.push(modifier > 0 ? `+${modifier}` : `${modifier}`);
  }

  return parts.join("");
}
