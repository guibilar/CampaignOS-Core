import { rollKind, type Plugin } from "@campaignos/plugin-sdk";
import { LANTERN_RELATIONSHIP_TYPES } from "./campaign/relationshipTypes";
import { lanternSeed } from "./campaign/seed";
import { lanternCombatExtension } from "./combat/combatExtension";
import { COMBAT_ENCOUNTER_STATE_KEY } from "./combat/encounter";
import { createEncounterStateHandler } from "./combat/EncounterStateHandler";
import { skillCheckRollKind } from "./dice/skillCheck";
import { lanternManifest } from "./manifest";
import { LANTERN_THEMES } from "./presentation/themes";
import { LANTERN_TIMER_SOUND_PACKS } from "./presentation/timerSounds";
import { LANTERN_ENTITY_EXTENSIONS } from "./sheets/entityExtensions";

export const lanternPlugin: Plugin = {
  manifest: lanternManifest,
  entityExtensions: LANTERN_ENTITY_EXTENSIONS,
  rollKinds: [rollKind(skillCheckRollKind)],
  relationshipTypes: LANTERN_RELATIONSHIP_TYPES,
  themes: LANTERN_THEMES,
  timerSoundPacks: LANTERN_TIMER_SOUND_PACKS,
  stateHandlers: [
    { key: COMBAT_ENCOUNTER_STATE_KEY, create: createEncounterStateHandler },
  ],
  combat: lanternCombatExtension,
  seed: lanternSeed,
};
