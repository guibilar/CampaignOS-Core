import {
  PluginUISlot,
  uiRegistration,
  type CharacterSheetSlotProps,
  type CombatantCardSlotProps,
  type DiceLogEntrySlotProps,
  type PluginUIRegistration,
} from "@campaignos/plugin-sdk/ui";
import { SKILL_CHECK_KIND, type SkillCheckMetadata } from "../dice/skillCheck";
import { LANTERN_ENTITY_EXTENSIONS } from "../sheets/entityExtensions";

export const LANTERN_PLUGIN_UI: PluginUIRegistration[] = [
  ...LANTERN_ENTITY_EXTENSIONS.map(({ entityType }) =>
    uiRegistration<CharacterSheetSlotProps>({
      slot: PluginUISlot.CHARACTER_SHEET,
      entityType,
      component: () =>
        import("./LanternSheet").then((mod) => ({ default: mod.LanternSheet })),
    }),
  ),
  uiRegistration<DiceLogEntrySlotProps<SkillCheckMetadata>>({
    slot: PluginUISlot.DICE_LOG_ENTRY,
    rollKind: SKILL_CHECK_KIND,
    component: () =>
      import("./SkillCheckLogEntry").then((mod) => ({
        default: mod.SkillCheckLogEntry,
      })),
  }),
  uiRegistration<CombatantCardSlotProps>({
    slot: PluginUISlot.COMBATANT_CARD,
    component: () =>
      import("../combat/ui/CombatantCard").then((mod) => ({
        default: mod.CombatantCard,
      })),
  }),
];
