import { EntityCategory } from "@campaignos/domain";
import type {
  EntityExtension,
  EntityFieldSchema,
} from "@campaignos/plugin-sdk";
import { attributeFields } from "./attributes";

export const WAYFARER_ENTITY_TYPE = "Lantern Wayfarer";
export const NPC_ENTITY_TYPE = "Lantern NPC";
export const RELIC_ENTITY_TYPE = "Lantern Relic";

function vigorFields(max: number): EntityFieldSchema[] {
  return [
    { key: "vigorCurrent", label: "Vigor", type: "number", min: 0, max },
    { key: "vigorMax", label: "Max vigor", type: "number", min: 0, max },
  ];
}

/** A player character. */
export const wayfarerExtension: EntityExtension = {
  entityType: WAYFARER_ENTITY_TYPE,
  category: EntityCategory.CHARACTER,
  fields: [
    {
      key: "calling",
      label: "Calling",
      type: "enum",
      options: ["Lamplighter", "Pathfinder", "Mender", "Chronicler"],
    },
    ...attributeFields(5),
    ...vigorFields(20),
    { key: "light", label: "Light", type: "number", min: 0, max: 6 },
    { key: "harm", label: "Harm", type: "number", min: 0, max: 10 },
    { key: "gear", label: "Gear", type: "text", maxLength: 2000 },
  ],
};

/** Everyone else, from a ferryman to a beast. */
export const npcExtension: EntityExtension = {
  entityType: NPC_ENTITY_TYPE,
  category: EntityCategory.CHARACTER,
  fields: [
    // What the entity is, so it is answered once, when it is created.
    { key: "isBeast", label: "Beast", type: "boolean", createOnly: true },
    ...attributeFields(10),
    ...vigorFields(200),
    { key: "harm", label: "Harm", type: "number", min: 0, max: 50 },
    { key: "traits", label: "Traits", type: "text", maxLength: 2000 },
  ],
};

export const relicExtension: EntityExtension = {
  entityType: RELIC_ENTITY_TYPE,
  category: EntityCategory.ITEM,
  fields: [
    { key: "light", label: "Stored light", type: "number", min: 0, max: 6 },
    { key: "effect", label: "Effect", type: "text", maxLength: 2000 },
  ],
};

export const LANTERN_ENTITY_EXTENSIONS: EntityExtension[] = [
  wayfarerExtension,
  npcExtension,
  relicExtension,
];
