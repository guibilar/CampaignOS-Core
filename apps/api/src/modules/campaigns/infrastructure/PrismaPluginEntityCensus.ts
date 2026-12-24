import { prisma } from "@campaignos/database";
import type { PluginEntityCensus } from "../application/CampaignService";

/**
 * Counts a campaign's live entities whose type a plugin OTHER than
 * `systemId` declares. `typesBySystem` maps each registered plugin's
 * manifest id to the entity types it declares; it is built once at boot
 * from the plugin registry, so this file names no plugin.
 */
export class PrismaPluginEntityCensus implements PluginEntityCensus {
  constructor(
    private readonly typesBySystem: ReadonlyMap<string, readonly string[]>,
  ) {}

  async countEntitiesOfOtherSystems(
    campaignId: string,
    systemId: string | null,
  ): Promise<number> {
    const foreignTypes = [...this.typesBySystem]
      .filter(([pluginId]) => pluginId !== systemId)
      .flatMap(([, types]) => types);

    if (foreignTypes.length === 0) {
      return 0;
    }

    return prisma.entity.count({
      where: { campaignId, deletedAt: null, type: { in: foreignTypes } },
    });
  }
}
