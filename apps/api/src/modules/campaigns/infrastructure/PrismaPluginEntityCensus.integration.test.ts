import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "@campaignos/database";
import { PrismaPluginEntityCensus } from "./PrismaPluginEntityCensus";

const createdCampaignIds: string[] = [];

async function createCampaign(): Promise<string> {
  const campaign = await prisma.campaign.create({
    data: { id: randomUUID(), name: `test-campaign-${randomUUID()}` },
  });
  createdCampaignIds.push(campaign.id);
  return campaign.id;
}

async function createEntity(
  campaignId: string,
  type: string,
  deletedAt: Date | null = null,
): Promise<void> {
  await prisma.entity.create({
    data: {
      id: randomUUID(),
      campaignId,
      type,
      category: "CHARACTER",
      hiddenFromGraph: false,
      name: `test-entity-${randomUUID()}`,
      deletedAt,
    },
  });
}

afterEach(async () => {
  if (createdCampaignIds.length > 0) {
    await prisma.campaign.deleteMany({
      where: { id: { in: createdCampaignIds } },
    });
    createdCampaignIds.length = 0;
  }
});

describe("PrismaPluginEntityCensus", () => {
  const census = new PrismaPluginEntityCensus(
    new Map([
      ["alpha", ["Alpha Hero", "Alpha Foe"]],
      ["beta", ["Beta Hero"]],
    ]),
  );

  it("counts live entities whose type another system declares", async () => {
    const campaignId = await createCampaign();
    await createEntity(campaignId, "Alpha Hero");
    await createEntity(campaignId, "Alpha Foe");
    await createEntity(campaignId, "Alpha Foe", new Date()); // deleted
    await createEntity(campaignId, "Beta Hero");
    await createEntity(campaignId, "Tavern Storyteller"); // core type

    // Moving to beta strands the two live alpha entities.
    expect(await census.countEntitiesOfOtherSystems(campaignId, "beta")).toBe(
      2,
    );
    // Moving to "core only" strands every plugin-typed entity.
    expect(await census.countEntitiesOfOtherSystems(campaignId, null)).toBe(3);
  });

  it("scopes to the campaign", async () => {
    const a = await createCampaign();
    const b = await createCampaign();
    await createEntity(b, "Alpha Hero");

    expect(await census.countEntitiesOfOtherSystems(a, "beta")).toBe(0);
  });
});
