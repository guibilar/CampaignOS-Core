import { EntityFieldValue } from "../entity/EntityFieldSchema";
import type { RollDiceInput, RollDiceResult } from "./CharacterSheetSlotProps";

// How much of a combatant's vitals the CURRENT viewer's client actually
// holds — the redacted-or-not outcome of the host's per-viewer projection
// (see plugin-sdk's PluginStateViewer, and lantern-plugin's
// EncounterStateHandler). "Vitals" here means
// whatever a system's own overrides consider vitals (vigor, for Lanternfall); which
// keys those are is entirely the plugin's business.
//
// A card never widens what it was sent — the redaction already happened
// server-side, on both the query and the subscription path, before this
// prop existed. A card branching on this value is choosing how to RENDER
// what it was given, not deciding what to disclose.
export type VitalsVisibility = "VISIBLE" | "MASKED" | "HIDDEN";

// Read-only mirror of one participant in the shared encounter. Whatever is
// true of a combatant only for the duration of a fight lives here rather than
// in `extensionValues`, which persists on the entity itself.
//
// `state` is deliberately opaque. It previously spelled out conditions, a
// delayed action, weapon-readiness and a per-turn action list — which is one
// specific game's turn economy (one action per round, weapons that need
// readying, a single queued reaction) wearing a system-neutral label. A d20
// system's action/bonus-action/reaction split, or a resource-spend economy,
// could not be expressed in it. The host passes this straight from the
// encounter to the card without reading a field of it, so the plugin that
// wrote it is free to shape it however its rules need.
export interface CombatParticipantView {
  // Identity WITHIN this encounter — stable and unique even when several
  // instances share one entityId (a horde of identical zombies). Every
  // encounter-scoped operation (targeting, conditions, turn order, pending
  // reactions) is keyed by this, never by entityId.
  combatantId: string;
  // The stat block this combatant reads from. Not necessarily fetchable by
  // every viewer — a STORYTELLER-visibility source entity is invisible to a
  // PLAYER even when the combatant itself is MASKED (not HIDDEN) in this
  // encounter, which is exactly why entityType/label are carried here too
  // rather than assumed to come from the entity.
  entityId: string;
  entityType: string;
  // Display name for this instance — auto-numbered ("Zombie 3") when more
  // than one instance of the same entity is in the fight, freely renamable
  // by a writer otherwise identical to the entity's own name.
  label: string;
  // Where this combatant's sheet-shaped values (HP, conditions the system
  // tracks as extensionValues keys, ...) actually live: "SHEET" reads/writes
  // straight through to the entity via onSaveCombatant, exactly like a
  // single named PC or NPC always has; "INSTANCE" keeps them in `overrides`
  // below instead, so they vanish with the encounter rather than mutating a
  // stat block shared by every other instance of it.
  tracking: "SHEET" | "INSTANCE";
  // A sparse patch over the source entity's extensionValues, in the same
  // shape — only present for "INSTANCE" tracking, and only holding what
  // actually differs per-instance (typically just current HP and a couple
  // of status flags), never a full copy of the sheet. Merged over
  // extensionValues by the host before this prop is built, so a card never
  // has to perform the merge itself.
  overrides: Record<string, EntityFieldValue>;
  vitalsVisibility: VitalsVisibility;
  // Set only when vitalsVisibility is "MASKED" for a viewer who does not see
  // real numbers: a coarse, system-defined severity band (see lantern-plugin's
  // vigorBand) computed server-side from the true HP, so the client that
  // renders it never held the real number to begin with. Null whenever the
  // viewer sees real vitals (unmasked) or the combatant is fully "HIDDEN"
  // (dropped from the roster entirely, so nothing renders it at all).
  vitalsBand: string | null;
  state: Record<string, unknown>;
}

// An action that has been taken and is waiting on its target to respond,
// where the system gives the target that choice. The two ids are the
// initiator's and target's combatantId — the host uses them for nothing but
// identity, and every system that has reactions at all has a "who acted" and
// a "who may respond".
//
// Everything needed to actually RESOLVE the reaction goes in `payload`, for
// the same reason as above: this used to carry a weapon id plus the
// attacker's rolled success tier and skill value, which encodes one specific
// opposed-check algorithm — compare tiers, break ties on skill. A system that
// resolves against a fixed difficulty, or by counting successes, has no tier
// to put there.
export interface PendingReactionView {
  initiatorCombatantId: string;
  targetCombatantId: string;
  payload: Record<string, unknown>;
}

// One row of the shared combatant roster — enough for a card to render a
// target picker and read another participant's stats (an opposed
// roll needs the target's own value) without every card independently re-fetching the whole
// campaign's entities.
export interface CombatantSummary {
  combatantId: string;
  entityId: string;
  entityType: string;
  // The instance's label during this encounter (participant.label), not
  // necessarily the entity's own name — see CombatParticipantView.label.
  entityName: string;
  // Already merged (sheet ⊕ overrides, then redacted for the current
  // viewer) by the host — a card reads this exactly like it always has and
  // never needs to know whether a value came from the entity or an
  // instance-scoped override.
  extensionValues: Record<string, EntityFieldValue>;
  vitalsVisibility: VitalsVisibility;
  vitalsBand: string | null;
  // True when the host files this combatant's rolls anonymously — no entity
  // attached — because naming it in the campaign's public dice log would
  // announce a combatant the players aren't being shown (HIDDEN, or MASKED
  // over an entity they can't see). A card rolling for it should keep its
  // name out of the roll's label and metadata too. Optional: absent reads as
  // false.
  rollsConcealed?: boolean;
  // True when the players are not shown this combatant at all — HIDDEN, or
  // an entity they can't see that the Storyteller did not MASK — so nothing it
  // takes part in (an attack waiting on a reaction, say) reaches a player's
  // screen either. Lets a writer's card tell "waiting on the player" from
  // "only the Storyteller can answer this". Errs toward true: a player who owns a
  // non-PUBLIC character does see it. Optional: absent reads as false.
  hiddenFromPlayers?: boolean;
  // The participant's opaque, plugin-owned encounter state — the same
  // CombatParticipantView.state the host already hands this combatant's own
  // card — so a card can read what its plugin recorded about the OTHER
  // combatants (a target's conditions, say) without the host learning what
  // any of it means. Already redacted for the viewer, like the rest of the
  // encounter. Optional: an older host reads as absent.
  state?: Record<string, unknown>;
}

// How the campaign wants THIS combat resolved — mirrors
// @campaignos/domain's Campaign.CombatMode, kept as a local plain-string
// union (not imported) for the same plugin-vocabulary-neutral reason
// CombatParticipantView's fields are plain strings, not the plugin's own
// unions: plugin-sdk stays framework/domain-import-free. AUTOMATED is the
// existing behavior (the app rolls attacks/damage/reactions); MANUAL asks
// the card to skip engine-resolved rolls and let the Storyteller drive
// outcomes directly instead, while keeping the shared turn tracker/action
// log. "Storyteller" is core's word for the role; a system that calls its
// own "Storyteller" or "DM" says so in its own UI, not in this contract.
export type CombatMode = "AUTOMATED" | "MANUAL";

// The prop contract for a PluginUISlot.COMBATANT_CARD component. apps/web's
// CombatWindow (the generic, entity-type-agnostic shell owning the
// roster/turn-order/round CRUD) mounts one of these per participant row,
// looked up by entityType the same way CHARACTER_SHEET_COMPONENTS is —
// falling back to a plain name+vitals row when no plugin registered one for
// that entityType. The card itself owns everything about resolving THIS
// combatant's actions: which weapon, which target, which roll, and what it
// grants/removes.
export interface CombatantCardSlotProps {
  combatantId: string;
  entityId: string;
  entityType: string;
  entityName: string;
  campaignId: string;
  extensionValues: Record<string, EntityFieldValue>;
  isWriter: boolean;
  // True when the viewer is not a writer but is the member who owns this
  // combatant's entity and may act at the table (a Player — never an
  // Observer). Such a viewer may invoke only the methods the plugin's state
  // registration lists as memberMethods; the card decides which of its
  // controls those are. Optional: an older host reads as false.
  viewerOwnsCombatant?: boolean;
  // For a writer's view: the display name of the player who owns this
  // combatant's entity and could act for it themselves, or null when no such
  // player does (an NPC, or a character a writer owns). Lets a card say it is
  // waiting on that player while still offering the writer the controls.
  ownerPlayerName?: string | null;
  isCurrentTurn: boolean;
  combatMode: CombatMode;
  participant: CombatParticipantView;
  participants: CombatantSummary[];
  pendingReaction: PendingReactionView | null;
  // Patches ANY participant's extensionValues (what a hit or a
  // recovery changes), keyed by combatantId rather than entityId — the host
  // routes the write to updateEntity for a "SHEET"-tracked combatant or to
  // an instance-scoped overrides patch for an "INSTANCE"-tracked one, a
  // decision the card has no business making itself. Takes an explicit
  // combatantId (not just `this` card's own) because resolving an attack
  // means the ATTACKER's card is the one applying damage to the TARGET's
  // HP — combat is inherently a cross-combatant write, unlike a character
  // sheet's onSave.
  onSaveCombatant: (
    combatantId: string,
    values: Record<string, EntityFieldValue>,
  ) => Promise<void>;
  // The read-modify-write form of onSaveCombatant, for a value computed FROM
  // the current one (HP after a hit, rounds left after a shot). onSaveCombatant
  // takes absolute values the card worked out from the snapshot it rendered
  // with, so two hits on one target landing close together each subtracted
  // from the same starting HP and the second overwrote the first. Here the
  // host calls `update` with the freshest values it knows for that
  // combatant at the moment the write goes out — after any earlier write to
  // the same combatant from this client has landed — and saves what it
  // returns. `update` may be called once per attempt and may throw to abort
  // the write (the rejection reaches the caller). Optional so an older host
  // still works; a card falls back to onSaveCombatant(update(snapshot)).
  onUpdateCombatant?: (
    combatantId: string,
    update: (
      latest: Record<string, EntityFieldValue>,
    ) => Record<string, EntityFieldValue>,
  ) => Promise<void>;
  onRollDice: (input: RollDiceInput) => Promise<RollDiceResult>;
  // Rolls on ANOTHER combatant's behalf (the target's half of an opposed
  // roll), filed under that combatant rather than this card's — so the log
  // doesn't credit the caster with the target's roll, and a concealed target
  // (CombatantSummary.rollsConcealed) is filed anonymously. Optional so an
  // older host still works; a card falls back to onRollDice without it.
  onRollDiceFor?: (
    combatantId: string,
    input: RollDiceInput,
  ) => Promise<RollDiceResult>;
  // Encounter-state side of an action. A dumb transport, deliberately: the
  // host forwards `method`/`args` verbatim to the plugin's OWN combat state
  // handler (the same one Plugin.stateHandlers registered), so the plugin
  // picks its method names and argument shapes on both ends and the host
  // never learns them. This used to be a typed `onApplyAction` whose input
  // spelled out conditions/delayed-action/weapon-readiness — one game's turn
  // economy in a neutral contract, the exact leak `state`'s and
  // PendingReactionView's comments above describe being removed.
  onCallCombatMethod: (
    method: string,
    args: Record<string, unknown>,
  ) => Promise<void>;
  // Every callback above and below REJECTS when the host's write was refused
  // (a locked sheet, a combatant already removed), so a card reports the
  // failure instead of the outcome it would have had.
  //
  // The reaction is a single slot, so both of these name the reaction the
  // card saw: `replacing` is what was pending when it acted (null: none),
  // `expected` the one being resolved. When something else is pending by the
  // time the write lands, a set is refused (rejects) and a clear leaves the
  // newer reaction alone. Omitted, both behave as they always did.
  onSetPendingReaction: (
    reaction: PendingReactionView,
    replacing?: PendingReactionView | null,
  ) => Promise<void>;
  onClearPendingReaction: (expected?: PendingReactionView) => Promise<void>;
}
