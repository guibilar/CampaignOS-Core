import type { CombatExtension } from "@campaignos/plugin-sdk";
import { numberOf, vigorOf } from "../sheets/attributes";
import { WAYFARER_ENTITY_TYPE } from "../sheets/entityExtensions";
import { COMBAT_ENCOUNTER_STATE_KEY } from "./encounter";

export const lanternCombatExtension: CombatExtension = {
  stateKey: COMBAT_ENCOUNTER_STATE_KEY,

  // Highest Wits first. A wayfarer wins a tie; otherwise the order stays.
  async computeTurnOrder({ combatants }) {
    const isWayfarer = (type: string) =>
      type === WAYFARER_ENTITY_TYPE ? 1 : 0;
    return [...combatants]
      .sort(
        (a, b) =>
          numberOf(b.extensionValues.wits) - numberOf(a.extensionValues.wits) ||
          isWayfarer(b.entityType) - isWayfarer(a.entityType),
      )
      .map((combatant) => combatant.combatantId);
  },

  initialVitalsOverrides: ({ extensionValues }) => ({
    vigorCurrent: vigorOf(extensionValues),
    vigorMax: numberOf(extensionValues.vigorMax),
  }),

  // Every later copy spawns from the sheet, so one that fell must not leave
  // the sheet at 0.
  sheetCommitOverrides: ({ vigorCurrent, ...rest }) =>
    vigorCurrent === undefined || numberOf(vigorCurrent) <= 0
      ? rest
      : { ...rest, vigorCurrent },
};
