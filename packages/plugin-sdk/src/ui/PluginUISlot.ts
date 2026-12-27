import { ValidationError } from "@campaignos/domain";

// Named UI slots apps/web knows how to mount a plugin component into. Not a
// closed union — a plugin can register against a slot name apps/web doesn't
// recognize yet (it just won't be mounted anywhere until apps/web adds a
// mount point for it), so these are well-known constants, not an enum.
export const PluginUISlot = {
  CHARACTER_SHEET: "characterSheet",
  NPC_STAT_BLOCK: "npcStatBlock",
  DICE_ROLLER: "diceRoller",
  // A plugin-contributed renderer for one dice-roll-log entry, mounted in
  // place of the host's generic badge for rolls of one registered roll kind
  // (see `rollKind` below). Optional enrichment, not the mechanism: a kind's
  // own describe() already gives every surface a summary and an outcome
  // tier, and this slot only changes how that is PRESENTED — it is handed
  // the same description, so it cannot contradict it.
  DICE_LOG_ENTRY: "diceLogEntry",
  // A plugin-contributed renderer for one row of a shared combat roster
  // (CombatWindow) — same entityType-keyed lookup as CHARACTER_SHEET,
  // mounted per participant so the plugin decides how that combatant's
  // stats/weapons/actions render, while the window itself stays
  // entity-type-agnostic (round/turn/roster CRUD only).
  COMBATANT_CARD: "combatantCard",
  // One plugin-contributed view of the whole fight, mounted above the roster
  // (a battle map, an animation, a range track). Looked up by the campaign's
  // system rather than by entityType, because it belongs to no one combatant.
  // It only adds to the window: the roster below it stays complete without it.
  COMBAT_SCENE: "combatScene",
} as const;

// The `string & {}` intersection widens this to plain `string` for
// assignability while keeping autocomplete for the named constants above.
export type PluginUISlot =
  (typeof PluginUISlot)[keyof typeof PluginUISlot] | (string & {});

// A plugin registers a lazily-loaded component against a slot. Kept
// React-free here (see README): `TProps` and the component's return type
// are `unknown` in this package, apps/web's registry supplies the real
// React types when it consumes this.
export interface PluginUIRegistration<TProps = Record<string, unknown>> {
  slot: PluginUISlot;
  // Scopes this registration to one of the plugin's entityExtensions —
  // needed once a plugin declares more than one entityType that both want a
  // component in the SAME slot (e.g. Lanternfall's "Wayfarer" full sheet vs
  // "NPC" stat block, both CHARACTER_SHEET). Omit when a plugin has only one
  // entityType per slot, or wants one component to serve every entityType it
  // declares (e.g. a DICE_LOG_ENTRY renderer generic enough for all of
  // them) — the consuming registry (apps/web's pluginUI.ts) falls back to
  // an entityType-less registration for any entityType with no exact match.
  entityType?: string;
  // Scopes a DICE_LOG_ENTRY registration to one of the plugin's own roll
  // kinds, unqualified ("skillCheck") exactly as RollKindDefinition declares
  // it. This slot is keyed by roll kind rather than by entityType, because a
  // roll's kind is what says how to read it — the same skill check made by an
  // NPC and by a player character is one kind and gets one renderer, and an
  // ad hoc roll against either gets none. Omit to serve every kind the plugin
  // declares with one component.
  rollKind?: string;
  component: () => Promise<{ default: (props: TProps) => unknown }>;
}

// A plugin's registration array spans several slot prop shapes, so each
// entry is built against its own real props type and erased to the array's
// framework-free element type here — the mirror image of the host registry,
// which casts back up to the concrete type at each lookup site. Keeps every
// `component` loader type-checked against the slot it registers for. The
// same erasure, for the same variance reason, as dice's `rollKind()`.
export function uiRegistration<TProps>(
  registration: PluginUIRegistration<TProps>,
): PluginUIRegistration {
  return registration as unknown as PluginUIRegistration;
}

export function validatePluginUIRegistration(
  registration: PluginUIRegistration,
): void {
  if (!registration.slot.trim()) {
    throw new ValidationError("Plugin UI registration's slot is required.");
  }
}
