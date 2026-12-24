import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { EntityVisibility, User } from "@campaignos/domain";
import { encryptEmail, hashEmailForLookup, prisma } from "@campaignos/database";
import { PrismaDiceRollRepository } from "./PrismaDiceRollRepository";

const repository = new PrismaDiceRollRepository();
const createdCampaignIds: string[] = [];
const createdUserIds: string[] = [];

async function createCampaign(): Promise<string> {
  const campaign = await prisma.campaign.create({
    data: { id: randomUUID(), name: `test-campaign-${randomUUID()}` },
  });
  createdCampaignIds.push(campaign.id);
  return campaign.id;
}

async function createUser(): Promise<string> {
  const rawEmail = `test-user-${randomUUID()}@example.com`;
  const user = await prisma.user.create({
    data: {
      id: randomUUID(),
      email: encryptEmail(rawEmail),
      emailHash: hashEmailForLookup(rawEmail),
      password: "hashed-password-placeholder",
      campaignOsNumber: User.generateCampaignOsNumber(),
      displayName: "test-user",
    },
  });
  createdUserIds.push(user.id);
  return user.id;
}

async function createRoll(
  campaignId: string,
  rollerUserId: string,
  createdAt: Date,
): Promise<string> {
  const roll = await prisma.diceRoll.create({
    data: {
      id: randomUUID(),
      campaignId,
      rollerUserId,
      groups: [{ sides: 6, count: 1, sign: 1, results: [3] }],
      total: 3,
      createdAt,
    },
  });
  return roll.id;
}

afterEach(async () => {
  if (createdCampaignIds.length > 0) {
    await prisma.campaign.deleteMany({
      where: { id: { in: createdCampaignIds } },
    });
    createdCampaignIds.length = 0;
  }
  if (createdUserIds.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    createdUserIds.length = 0;
  }
});

describe("PrismaDiceRollRepository", () => {
  it("pages through rolls sharing one timestamp without dropping or repeating any", async () => {
    const campaignId = await createCampaign();
    const userId = await createUser();
    const instant = new Date("2026-03-01T12:00:00.000Z");
    const ids = await Promise.all(
      Array.from({ length: 5 }, () => createRoll(campaignId, userId, instant)),
    );

    const seen: string[] = [];
    let before: { createdAt: Date; id: string } | null = null;

    for (let guard = 0; guard < 10; guard++) {
      const page = await repository.findByCampaignPage(campaignId, before, 2);
      seen.push(...page.rolls.map((roll) => roll.Id.toString()));

      if (!page.hasMore) {
        break;
      }

      const last = page.rolls[page.rolls.length - 1];
      before = { createdAt: last.CreatedAt, id: last.Id.toString() };
    }

    expect([...seen].sort()).toEqual([...ids].sort());
    expect(new Set(seen).size).toBe(ids.length);
    // Newest-first with the id breaking the tie, descending.
    expect(seen).toEqual([...ids].sort().reverse());
  });

  it("keeps the strict-before meaning for a legacy id-less cursor", async () => {
    const campaignId = await createCampaign();
    const userId = await createUser();
    const older = await createRoll(
      campaignId,
      userId,
      new Date("2026-03-01T11:00:00.000Z"),
    );
    await createRoll(campaignId, userId, new Date("2026-03-01T12:00:00.000Z"));

    const page = await repository.findByCampaignPage(
      campaignId,
      { createdAt: new Date("2026-03-01T12:00:00.000Z"), id: null },
      10,
    );

    expect(page.rolls.map((roll) => roll.Id.toString())).toEqual([older]);
  });

  it("reports a soft-deleted entity's access fields", async () => {
    const campaignId = await createCampaign();
    const userId = await createUser();
    const entity = await prisma.entity.create({
      data: {
        id: randomUUID(),
        campaignId,
        name: `gone-${randomUUID()}`,
        type: "NPC",
        category: "CHARACTER",
        isPlayerCharacter: true,
        hiddenFromGraph: false,
        visibility: "STORYTELLER",
        ownerUserId: userId,
        deletedAt: new Date(),
      },
    });

    await expect(repository.findLinkedEntityAccess(entity.id)).resolves.toEqual(
      {
        Visibility: EntityVisibility.STORYTELLER,
        OwnerUserId: userId,
        Category: "CHARACTER",
        SheetPublic: false,
      },
    );
    await expect(
      repository.findLinkedEntityAccess(randomUUID()),
    ).resolves.toBeNull();
  });
});
