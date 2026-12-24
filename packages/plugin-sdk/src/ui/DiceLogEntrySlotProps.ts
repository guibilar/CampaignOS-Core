import type { RollKindDescription, RollKindView } from "../dice";

// The prop contract for a PluginUISlot.DICE_LOG_ENTRY component. apps/web
// mounts one in place of its own generic badge for any roll whose kind this
// plugin registered a renderer for (see PluginUIRegistration.rollKind).
//
// Both props are already resolved by the host: `roll.metadata` has been
// JSON-parsed and run through the kind's own `parseMetadata`, and
// `description` is what that kind's `describe` returned for this roll. A
// component that reaches this point is therefore guaranteed a roll it
// recognizes — the "is this one of mine?" question the old label-sniffing
// contract made every component answer for itself is settled before it
// mounts. It may present the outcome however it likes, but it is showing the
// same `describe` result every other surface is showing, so a rich desktop
// row and a compact mobile row can no longer disagree about how a roll went.
export interface DiceLogEntrySlotProps<TMetadata = Record<string, unknown>> {
  roll: RollKindView<TMetadata>;
  description: RollKindDescription;
}
