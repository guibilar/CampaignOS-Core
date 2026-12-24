import { cx } from "@campaignos/ui";

import { buildDiceChips } from "../lib/diceChips";
import type { DiceChipGroup } from "../lib/diceChips";
import styles from "./DiceChips.module.css";

export interface DiceChipsProps {
  groups: DiceChipGroup[];
  // How many dice to show before collapsing the rest into the "+N more"
  // marker. Pass Infinity for "all of them".
  limit: number;
  // The shade runs a tighter row than the window does.
  density?: "comfortable" | "compact";
  // Given together, the "+N more" becomes a button that toggles expansion.
  // Omitted, it stays a plain marker — which is what a surface with no room
  // for the expanded strip wants.
  expanded?: boolean;
  onToggleExpanded?: () => void;
}

/**
 * One roll's dice, as chips: max die filled with the accent, min die faded,
 * negative-group dice dashed, with a label chip at each group boundary so the
 * "-2d6" in "3d10-2d6+6" is distinguishable from the 3d10.
 *
 * `buildDiceChips` was already shared between the two dice surfaces; this is
 * the other half — the markup and the stylesheet, which were not, and which
 * had drifted apart in both padding and the filled chip's foreground token.
 */
export function DiceChips({
  groups,
  limit,
  density = "comfortable",
  expanded,
  onToggleExpanded,
}: DiceChipsProps) {
  const { chips, hiddenCount } = buildDiceChips(groups, limit);

  return (
    <div className={cx(styles.chips, density === "compact" && styles.compact)}>
      {chips.map((chip) =>
        chip.groupLabel !== null ? (
          <span key={chip.key} className={styles.groupLabel}>
            {chip.groupLabel}
          </span>
        ) : (
          <span
            key={chip.key}
            className={cx(
              styles.die,
              chip.isMax && styles.dieMax,
              chip.isMin && styles.dieMin,
              chip.negative && styles.dieNegative,
            )}
          >
            {chip.result}
          </span>
        ),
      )}

      {onToggleExpanded && (hiddenCount > 0 || expanded) ? (
        <button
          type="button"
          className={styles.moreButton}
          onClick={onToggleExpanded}
        >
          {expanded ? "Show less" : `+${hiddenCount} more`}
        </button>
      ) : hiddenCount > 0 ? (
        <span className={styles.more}>+{hiddenCount} more</span>
      ) : null}
    </div>
  );
}
