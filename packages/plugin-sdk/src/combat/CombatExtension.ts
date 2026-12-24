import { ValidationError } from "@campaignos/domain";
import type { EntityFieldValue } from "../entity/EntityFieldSchema";
import type { RollDiceInput, RollDiceResult } from "../dice";

// One combatant the host is about to put into a fight, described only in
// terms the host already has: which entity, what type it is, and the plugin
// field values it carries. Whichever of those actually decide turn order is
// the plugin's business — an attribute here, a rolled d20 there.
export interface CombatantOrderInput {
  // The combatant's identity WITHIN this encounter — what computeTurnOrder
  // must return, and what stays unique when the same entityId is spawned as
  // several instances (a horde of identical zombies still needs one order
  // slot per body). entityId names which stat block it reads.
  combatantId: string;
  entityId: string;
  entityType: string;
  extensionValues: Record<string, EntityFieldValue>;
}

export interface CombatTurnOrderContext {
  combatants: CombatantOrderInput[];
  // Supplied per-combatant because a system that ROLLS for initiative has to
  // roll once per participant — and those rolls must land in the campaign's
  // shared dice log like any other, never a local Math.random(). Same rule as
  // CharacterSheetSlotProps.onRollDice. Keyed by entityId (not combatantId):
  // the dice log is about the character being rolled for, so several
  // instances of one entity rolling initiative all log under that one
  // entity's identity, same as any other roll it makes mid-fight.
  rollDice(entityId: string, input: RollDiceInput): Promise<RollDiceResult>;
}

// What the host already knows about an entity it's about to spawn one or
// more instances of — enough for a system to pick out its own vitals
// fields, nothing more.
export interface SpawnSourceEntity {
  entityType: string;
  extensionValues: Record<string, EntityFieldValue>;
}

/**
 * What a plugin declares to say "my system has combat, and here is how it
 * starts a fight".
 *
 * The host owns the Combat window's shell — the roster, the round counter,
 * the turn pointer, reordering, and the per-participant card slot. This
 * extension is the small part of that shell that cannot be system-agnostic:
 * which state slot the encounter lives in, and what order the combatants act
 * in. Everything else a system needs during the fight belongs on its
 * COMBATANT_CARD component, not here.
 *
 * Resolved through KNOWN_PLUGINS the same way EntityExtension's
 * classifyDiceRollOutcome is, so the host reads it without importing any
 * plugin.
 */
export interface CombatExtension {
  // Which of this plugin's shared state slots holds the encounter. Must match
  // one of its own stateHandlers[].key — validatePlugin enforces that, since
  // a mismatch would leave the window talking to a slot nothing serves.
  stateKey: string;
  // The order the combatants act in, as combatant ids. Omit when the system
  // just uses the order they were picked/spawned in.
  computeTurnOrder?(ctx: CombatTurnOrderContext): Promise<string[]>;
  // The overrides patch an INSTANCE-tracked combatant should be seeded with
  // at spawn time (current/max HP, typically) — called only when the host is
  // about to spawn a combatant it WON'T track straight through to the entity
  // (a horde instance, or one the Storyteller is masking), never for a
  // plain SHEET-tracked spawn, since that reads its vitals from the entity
  // directly and needs no seed.
  //
  // Exists because the host must not know which extensionValues keys are
  // "vitals" for any given system — that's exactly the field-name coupling
  // the plugin boundary forbids in apps/web. Without a seed, a MASKED
  // combatant's overrides start empty, and its display would read straight
  // through to the entity's own (non-combat, possibly stale) fields until
  // its first hit — which is the one moment a mask most needs to already be
  // in effect. Omit when the system has no vitals worth seeding.
  initialVitalsOverrides?(
    entity: SpawnSourceEntity,
  ): Record<string, EntityFieldValue>;
  // Which of an INSTANCE-tracked combatant's overrides "Save to sheet" may
  // write back onto its source entity. That entity is the stat block every
  // future instance spawns from, so a state that belongs to this one body
  // (in Lanternfall: down, at 0 vigor) must not be copied onto it. Omit to write the
  // overrides back as they are.
  sheetCommitOverrides?(
    overrides: Record<string, EntityFieldValue>,
  ): Record<string, EntityFieldValue>;
}

export function validateCombatExtension(extension: CombatExtension): void {
  if (typeof extension.stateKey !== "string" || !extension.stateKey.trim()) {
    throw new ValidationError(
      "Plugin combat extension must name the state key its encounter lives in.",
    );
  }
}
