import { EntityCategory } from "@campaignos/domain";
import type { PluginSeed } from "@campaignos/plugin-sdk";
import {
  addSpawns,
  COMBAT_ENCOUNTER_STATE_KEY,
  type Encounter,
} from "../combat/encounter";
import {
  NPC_ENTITY_TYPE,
  RELIC_ENTITY_TYPE,
  WAYFARER_ENTITY_TYPE,
} from "../sheets/entityExtensions";

/** A demo campaign with full sheets and a fight that is already underway. */
export const lanternSeed: PluginSeed = {
  campaign: {
    name: "The Unlit Mile (Lanternfall showcase)",
    description:
      "Three travellers follow the north road to find out why its lamps go dark one by one.",
    combatMode: "AUTOMATED",
  },

  async run(ctx) {
    const [first, second, third] = ctx.playerUserIds;
    const wayfarer = (
      name: string,
      description: string,
      ownerUserId: string | undefined,
      extensionValues: Record<string, unknown>,
    ) =>
      ctx.createEntity({
        type: "wayfarer",
        entityType: WAYFARER_ENTITY_TYPE,
        category: EntityCategory.CHARACTER,
        isPlayerCharacter: true,
        name,
        description,
        ownerUserId,
        extensionValues,
      });

    const ines = await wayfarer(
      "Ines Calloway",
      "Trims every wick twice. Her mother kept the lamp at Mile Nine.",
      first,
      {
        calling: "Lamplighter",
        might: 2,
        wits: 3,
        nerve: 4,
        lore: 2,
        vigorCurrent: 10,
        vigorMax: 12,
        light: 4,
        harm: 3,
        gear: "Pole hook, oil flask, a spare glass chimney.",
      },
    );
    const tobin = await wayfarer(
      "Tobin Reed",
      "Knows the road by its potholes, and says so.",
      second,
      {
        calling: "Pathfinder",
        might: 3,
        wits: 4,
        nerve: 2,
        lore: 1,
        vigorCurrent: 14,
        vigorMax: 14,
        light: 2,
        harm: 4,
        gear: "Walking staff, forty feet of rope.",
      },
    );
    const oda = await wayfarer(
      "Oda Finch",
      "Writes down what the lamps saw. Nobody has asked how she knows.",
      third,
      {
        calling: "Chronicler",
        might: 1,
        wits: 2,
        nerve: 3,
        lore: 5,
        vigorCurrent: 9,
        vigorMax: 9,
        light: 5,
        harm: 1,
        gear: "Ledger, three pencils, a brass magnifier.",
      },
    );
    const moth = await ctx.createEntity({
      type: "beast",
      entityType: NPC_ENTITY_TYPE,
      category: EntityCategory.CHARACTER,
      name: "Wick Moth",
      description: "As big as a dog, and drawn to any open flame.",
      extensionValues: {
        isBeast: true,
        might: 2,
        wits: 5,
        nerve: 1,
        lore: 0,
        vigorCurrent: 6,
        vigorMax: 6,
        harm: 2,
        traits: "Puts out one light when it hits.",
      },
    });
    const snuffer = await ctx.createEntity({
      type: "stranger",
      entityType: NPC_ENTITY_TYPE,
      category: EntityCategory.CHARACTER,
      name: "The Snuffer",
      description: "Walks one mile ahead of the dark, with a long brass cap.",
      visibility: "STORYTELLER",
      extensionValues: {
        isBeast: false,
        might: 5,
        wits: 3,
        nerve: 7,
        lore: 6,
        vigorCurrent: 24,
        vigorMax: 24,
        harm: 5,
        traits: "Was a lamplighter once.",
      },
    });
    const lamp = await ctx.createEntity({
      type: "relic",
      entityType: RELIC_ENTITY_TYPE,
      category: EntityCategory.ITEM,
      name: "The Mile Nine Lamp",
      description: "The only lamp on the north road that relights itself.",
      extensionValues: { light: 6, effect: "Restores 1 Light at each dawn." },
    });

    await ctx.createRelationship({
      sourceEntityId: ines,
      targetEntityId: lamp,
      type: "KEEPS_LAMP_FOR",
      description: "Her mother's post, and now hers.",
    });
    await ctx.createRelationship({
      sourceEntityId: tobin,
      targetEntityId: oda,
      type: "TRAVELS_WITH",
    });
    await ctx.createRelationship({
      sourceEntityId: snuffer,
      targetEntityId: ines,
      type: "OWES_LIGHT_TO",
      description: "He put out the first lamp on her mother's last night.",
      visibility: "STORYTELLER",
    });

    let next = 1;
    const encounter: Encounter = addSpawns(
      {
        id: "seed-encounter",
        campaignId: ctx.campaignId,
        round: 1,
        currentIndex: 0,
        participants: [],
        pendingReaction: null,
        spawnCounts: {},
        maskStyle: "BAND",
        updatedAt: new Date().toISOString(),
      },
      [
        {
          entityId: tobin,
          entityType: WAYFARER_ENTITY_TYPE,
          name: "Tobin Reed",
          count: 1,
        },
        {
          entityId: moth,
          entityType: NPC_ENTITY_TYPE,
          name: "Wick Moth",
          count: 2,
          vitalsVisibility: "MASKED",
          initialOverrides: { vigorCurrent: 6, vigorMax: 6 },
        },
        {
          entityId: ines,
          entityType: WAYFARER_ENTITY_TYPE,
          name: "Ines Calloway",
          count: 1,
        },
      ],
      () => `seed-combatant-${next++}`,
    );
    await ctx.setPluginState(COMBAT_ENCOUNTER_STATE_KEY, encounter);
  },
};
