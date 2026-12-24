import { Suspense } from "react";
import type { RollKindDescription } from "@campaignos/plugin-sdk";
import { cx } from "@campaignos/ui";

import { normalizeDiceRollGroups } from "../lib/diceRollGroups";
import type { WireDiceRoll } from "../lib/diceRollGroups";
import { TIER_LABELS } from "../lib/diceRollTiers";
import { DICE_LOG_COMPONENTS, describeRoll } from "../lib/pluginUI";
import styles from "./RollLabel.module.css";

export interface RollLabelRoll extends WireDiceRoll {
  kind?: string | null;
  metadataJson?: string | null;
}

// What every surface shows for a roll whose kind is registered but whose
// plugin contributed no renderer of its own. Built entirely from the kind's
// describe(), so a plugin gets a legible row for free the moment it declares
// a kind — registering a DICE_LOG_ENTRY component is an upgrade, not a
// requirement.
export function RollSummaryBadge({
  description,
  className,
}: {
  description: RollKindDescription;
  className?: string;
}) {
  return (
    <p className={cx(styles.badge, className)}>
      <span className={styles.summary}>{description.summary}</span>
      {description.detail ? (
        <span className={styles.detail}>{description.detail}</span>
      ) : null}
      {description.tier ? (
        <span className={styles.tier} data-tier={description.tier}>
          {TIER_LABELS[description.tier]}
        </span>
      ) : null}
    </p>
  );
}

/**
 * The label line of one dice-roll-log row, on every surface that has one.
 *
 * Three outcomes, in order:
 *
 *  1. No registered kind — an ad hoc "3d6", or a roll whose plugin is gone.
 *     Renders the roll's own `label`, which is prose, or `fallback` when
 *     there isn't one.
 *  2. A registered kind with no bespoke renderer — the generic badge above,
 *     built from that kind's describe().
 *  3. A registered kind with a renderer — the plugin's component, handed the
 *     parsed metadata AND the same description case 2 would have shown, so
 *     the two can present differently but never disagree.
 *
 * Case 2 is the one that matters most. Before roll kinds, a plugin's roll
 * carried its context as JSON inside `label`, and any surface without that
 * plugin's own component rendered the raw payload as the row's title — which
 * is exactly what the mobile drawer and status bar did for every roll kind
 * Lanternfall's classifier didn't cover. There is now no path that reaches a user
 * with an encoded payload in it.
 */
export function RollLabel({
  roll,
  className,
  systemId,
  fallback,
}: {
  roll: RollLabelRoll;
  className?: string;
  // The campaign's declared system — gates the lookup so a mismatched-system
  // roll (leftover data, or a campaign whose system changed) falls back to
  // the plain label instead of a foreign plugin's reading of it. Omitted
  // (not just null) means "don't scope", matching describeRoll's default.
  systemId?: string | null;
  // Shown for an unkinded roll that also carries no label — an ad hoc "3d6"
  // typed with no note. A surface that shows the notation elsewhere in the
  // row (the desktop feed puts it in the header) omits this and gets nothing,
  // which is right; a surface where this line is the only place the roll is
  // named passes the notation.
  fallback?: string;
}) {
  const described = describeRoll(roll, systemId);
  const plainText = roll.label || fallback;
  const plain = plainText ? <p className={className}>{plainText}</p> : null;

  if (!described) {
    return plain;
  }

  const badge = (
    <RollSummaryBadge
      description={described.description}
      className={className}
    />
  );
  const Component = DICE_LOG_COMPONENTS[described.kind];
  if (!Component) {
    return badge;
  }

  return (
    <Suspense fallback={badge}>
      <Component
        roll={{
          label: roll.label,
          groups: normalizeDiceRollGroups(roll.groups),
          modifier: roll.modifier,
          total: roll.total,
          metadata: described.metadata as Record<string, unknown>,
        }}
        description={described.description}
      />
    </Suspense>
  );
}
