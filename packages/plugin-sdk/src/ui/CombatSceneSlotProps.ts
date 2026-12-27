import type { CombatantSummary } from "./CombatantCardSlotProps";

// The prop contract for a PluginUISlot.COMBAT_SCENE component: one view of the
// whole encounter, which CombatWindow mounts above its roster while a fight is
// running. Everything here is already redacted for the current viewer, by the
// same server-side projection the cards read through, so a scene draws what it
// is given and never has to decide what to hide.
//
// The host renders nothing in place of a scene that is still loading or that
// failed: the roster is the fight's real interface, and a decoration must not
// be able to take it away.
export interface CombatSceneSlotProps {
  campaignId: string;
  // The encounter's own id: a new fight in the same window is a new id.
  encounterId: string;
  isWriter: boolean;
  // In turn order, the same summaries every combatant card receives.
  participants: CombatantSummary[];
  // Null while the acting combatant is one this viewer isn't shown.
  currentCombatantId: string | null;
  // The same transport as CombatantCardSlotProps.onCallCombatMethod: forwarded
  // verbatim to the plugin's own combat state handler, which decides what a
  // non-writer may call.
  onCallCombatMethod: (
    method: string,
    args: Record<string, unknown>,
  ) => Promise<void>;
}
