import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { CampaignTheme } from "@campaignos/domain";
import { prisma } from "@campaignos/database";
import { PrismaCampaignThemeRepository } from "./PrismaCampaignThemeRepository";

const repository = new PrismaCampaignThemeRepository();
const createdCampaignIds: string[] = [];

async function createCampaign(): Promise<string> {
  const campaign = await prisma.campaign.create({
    data: { id: randomUUID(), name: `test-campaign-${randomUUID()}` },
  });
  createdCampaignIds.push(campaign.id);
  return campaign.id;
}

function background(url: string) {
  return {
    url,
    fileName: "bg.png",
    mimeType: "image/png",
    sizeBytes: 100,
    width: 1600,
    height: 900,
  };
}

afterEach(async () => {
  if (createdCampaignIds.length > 0) {
    await prisma.campaign.deleteMany({
      where: { id: { in: createdCampaignIds } },
    });
    createdCampaignIds.length = 0;
  }
});

describe("PrismaCampaignThemeRepository.modify", () => {
  it("creates the row when the campaign has none", async () => {
    const campaignId = await createCampaign();

    await repository.modify(campaignId, (current) => {
      expect(current).toBeNull();
      return CampaignTheme.create({ campaignId, presetKey: "midnight" });
    });

    expect((await repository.findByCampaign(campaignId))?.PresetKey).toBe(
      "midnight",
    );
  });

  it("hands each writer the row as the previous writer left it", async () => {
    // Also what keeps a preset change from writing back a background a
    // concurrent upload replaced: both run as modify() calls.
    const campaignId = await createCampaign();
    await repository.modify(campaignId, () =>
      CampaignTheme.create({ campaignId }),
    );

    // Ten concurrent uploads. Serialized, each sees the one before it, so
    // every upload but the last is observed as "previous" exactly once — the
    // file the service then deletes. Unserialized, two writers read the same
    // previous image and one upload's file is never deleted (orphaned).
    const seenPrevious: (string | null)[] = [];
    await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        repository.modify(campaignId, (current) => {
          seenPrevious.push(current!.BackgroundImage?.url ?? null);
          current!.replaceBackgroundImage(background(`/uploads/c/${i}.png`));
          return current!;
        }),
      ),
    );

    const final = (await repository.findByCampaign(campaignId))!
      .BackgroundImage!.url;
    const replaced = seenPrevious.filter((url) => url !== null);
    expect(new Set(replaced).size).toBe(9);
    expect(replaced).not.toContain(final);
  });
});
