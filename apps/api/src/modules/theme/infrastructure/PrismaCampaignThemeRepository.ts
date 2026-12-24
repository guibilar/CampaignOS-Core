import { CampaignTheme, CampaignThemeRepository } from "@campaignos/domain";

import { prisma } from "@campaignos/database";
import { CampaignThemeMapper } from "./CampaignThemeMapper";

export class PrismaCampaignThemeRepository implements CampaignThemeRepository {
  async findByCampaign(campaignId: string): Promise<CampaignTheme | null> {
    const record = await prisma.campaignTheme.findUnique({
      where: { campaignId },
    });

    if (!record) {
      return null;
    }

    return CampaignThemeMapper.toDomain(record);
  }

  async upsert(theme: CampaignTheme): Promise<void> {
    await this.write(prisma, theme);
  }

  /**
   * Serialized per campaign with a transaction-scoped advisory lock (the row
   * may not exist yet, so a row lock has nothing to hold), and the row read
   * inside it. The read-then-upsert it replaces let a preset change that read
   * background A write A back over a concurrent upload of B — after B's
   * upload had already deleted A's file — so the campaign pointed at a
   * missing image and B was orphaned on disk.
   */
  async modify(
    campaignId: string,
    mutate: (current: CampaignTheme | null) => CampaignTheme,
  ): Promise<CampaignTheme> {
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        SELECT pg_advisory_xact_lock(hashtext(${`campaign-theme:${campaignId}`}))
      `;
      const record = await tx.campaignTheme.findUnique({
        where: { campaignId },
      });
      const next = mutate(record ? CampaignThemeMapper.toDomain(record) : null);
      await this.write(tx, next);
      return next;
    });
  }

  private async write(
    client: Pick<typeof prisma, "campaignTheme">,
    theme: CampaignTheme,
  ): Promise<void> {
    const data = CampaignThemeMapper.toPersistence(theme);

    await client.campaignTheme.upsert({
      where: { campaignId: data.campaignId },
      create: data,
      update: {
        presetKey: data.presetKey,
        timerSoundKey: data.timerSoundKey,
        backgroundImageUrl: data.backgroundImageUrl,
        backgroundImageFileName: data.backgroundImageFileName,
        backgroundImageMimeType: data.backgroundImageMimeType,
        backgroundImageSizeBytes: data.backgroundImageSizeBytes,
        backgroundImageWidth: data.backgroundImageWidth,
        backgroundImageHeight: data.backgroundImageHeight,
        updatedAt: data.updatedAt,
      },
    });
  }
}
