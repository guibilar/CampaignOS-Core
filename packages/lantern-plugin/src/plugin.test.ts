import {
  validateEntityFieldValues,
  validatePlugin,
  type EntityFieldValue,
} from "@campaignos/plugin-sdk";
import { expect, it } from "vitest";
import { lanternPlugin } from "./plugin";
import { lanternCombatExtension } from "./combat/combatExtension";
import { LANTERN_ENTITY_EXTENSIONS } from "./sheets/entityExtensions";

it("is a valid plugin", () => {
  expect(() => validatePlugin(lanternPlugin)).not.toThrow();
});

it("orders turns by Wits, and a wayfarer wins a tie", async () => {
  const combatant = (id: string, entityType: string, wits: number) => ({
    combatantId: id,
    entityId: id,
    entityType,
    extensionValues: { wits },
  });
  const order = await lanternCombatExtension.computeTurnOrder!({
    combatants: [
      combatant("slow", "Lantern NPC", 1),
      combatant("npc", "Lantern NPC", 4),
      combatant("pc", "Lantern Wayfarer", 4),
    ],
    rollDice: () => Promise.reject(new Error("nothing is rolled")),
  });
  expect(order).toEqual(["pc", "npc", "slow"]);
});

it("seeds sheets that its own schema accepts", async () => {
  let created = 0;
  await lanternPlugin.seed!.run({
    campaignId: "c",
    playerUserIds: ["1", "2", "3"],
    storytellerUserId: "st",
    createEntity: async (input) => {
      const extension = LANTERN_ENTITY_EXTENSIONS.find(
        (e) => e.entityType === input.entityType,
      )!;
      const values = input.extensionValues as Record<string, EntityFieldValue>;
      validateEntityFieldValues(extension, values);
      const known = new Set(extension.fields.map((field) => field.key));
      expect(Object.keys(values).filter((key) => !known.has(key))).toEqual([]);
      return `entity-${created++}`;
    },
    createRelationship: async () => {},
    setPluginState: async (key) => {
      expect(key).toBe(lanternCombatExtension.stateKey);
    },
  });
  expect(created).toBe(6);
});
