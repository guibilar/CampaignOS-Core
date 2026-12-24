import type {
  CampaignEntitySheets,
  CampaignEntitySheetsFactory,
  EntityFieldValue,
} from "@campaignos/plugin-sdk";

import { prisma } from "../../client";

// Entity ids are uuids; anything much longer is not one, and is refused before
// it reaches a query.
const MAX_ENTITY_ID_LENGTH = 64;

function isScalar(value: unknown): value is EntityFieldValue {
  return (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  );
}

/**
 * The host's implementation of @campaignos/plugin-sdk's CampaignEntitySheets,
 * built once per plugin from the entity types that plugin declares.
 *
 * Reads `extensionValues` and nothing else, of one live entity in one campaign
 * whose type is one of `entityTypes`. A plugin with no entity types of its own
 * reads nothing at all. Names no plugin: the types arrive from the plugin's own
 * EntityExtension declarations, through plugin-runtime.
 */
export const createCampaignEntitySheets: CampaignEntitySheetsFactory = (
  entityTypes: readonly string[],
): CampaignEntitySheets => {
  const types = [...new Set(entityTypes)];
  return {
    async sheetValues(
      campaignId: string,
      entityId: string,
    ): Promise<Record<string, EntityFieldValue> | null> {
      if (
        types.length === 0 ||
        entityId === "" ||
        entityId.length > MAX_ENTITY_ID_LENGTH
      ) {
        return null;
      }

      const row = await prisma.entity.findFirst({
        where: {
          id: entityId,
          campaignId,
          type: { in: types },
          deletedAt: null,
        },
        select: { extensionValues: true },
      });
      if (!row) return null;

      // A flat scalar map is what EntityService validates on the way in; a
      // value that is not one is dropped rather than handed over as a guess.
      const raw = row.extensionValues;
      if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
        return {};
      }
      const values: Record<string, EntityFieldValue> = {};
      for (const [key, value] of Object.entries(raw)) {
        if (isScalar(value)) values[key] = value;
      }
      return values;
    },
  };
};
