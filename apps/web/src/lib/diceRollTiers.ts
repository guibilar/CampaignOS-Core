import type { DiceRollOutcomeTier } from "@campaignos/plugin-sdk";

/**
 * What each of plugin-sdk's four cross-system outcome tiers is called on
 * screen.
 *
 * The tier is an enum, and an enum is not copy: the dice log used to render
 * `description.tier` straight into its badge (so a reader saw the literal
 * "FUMBLE") while the mobile banner kept its own separate wording. One map,
 * so the same roll can't be worded two ways — and so a future
 * `RollKindDescription.tierLabel` has exactly one default to override.
 */
export const TIER_LABELS: Record<DiceRollOutcomeTier, string> = {
  critical: "Critical",
  success: "Success",
  failure: "Failure",
  fumble: "Fumble",
};

/**
 * The same labels for the mobile heads-up banner, where the two decisive
 * outcomes shout.
 *
 * Derived from TIER_LABELS rather than retyped: the wording is one decision
 * and the punctuation is another, and only the second one differs by surface.
 */
export const TIER_ALERT_LABELS: Record<DiceRollOutcomeTier, string> = {
  ...TIER_LABELS,
  critical: `${TIER_LABELS.critical}!`,
  fumble: `${TIER_LABELS.fumble}!`,
};
