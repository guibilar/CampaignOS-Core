import type { CampaignEntityDirectory } from "@campaignos/plugin-sdk";

import { prisma } from "../../client";

/**
 * The host's implementation of @campaignos/plugin-sdk's
 * CampaignEntityDirectory.
 *
 * Answers only "which of these ids are entities in this campaign", never
 * anything about the entities themselves — a plugin has no route to entity
 * contents that would skip the visibility filter.
 *
 * Soft-deleted entities are excluded. A deleted entity is not a valid
 * participant in anything, and treating it as one would let a plugin's state
 * keep naming records the rest of the system considers gone.
 */
export const campaignEntityDirectory: CampaignEntityDirectory = {
  async entityIdsIn(
    campaignId: string,
    entityIds: readonly string[],
  ): Promise<string[]> {
    if (entityIds.length === 0) {
      return [];
    }

    const rows = await prisma.entity.findMany({
      where: {
        campaignId,
        id: { in: [...entityIds] },
        deletedAt: null,
      },
      select: { id: true },
    });

    return rows.map((row) => row.id);
  },

  async entityIdsOwnedBy(
    campaignId: string,
    userId: string,
    entityIds: readonly string[],
  ): Promise<string[]> {
    if (entityIds.length === 0 || userId === "") {
      return [];
    }

    const rows = await prisma.entity.findMany({
      where: {
        campaignId,
        id: { in: [...entityIds] },
        ownerUserId: userId,
        deletedAt: null,
      },
      select: { id: true },
    });

    return rows.map((row) => row.id);
  },
};
