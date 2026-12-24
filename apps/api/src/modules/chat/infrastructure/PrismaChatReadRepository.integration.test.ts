import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { User } from "@campaignos/domain";
import { encryptEmail, hashEmailForLookup, prisma } from "@campaignos/database";
import { PrismaChatReadRepository } from "./PrismaChatReadRepository";

const repository = new PrismaChatReadRepository();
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

describe("PrismaChatReadRepository", () => {
  const older = {
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    id: "00000000-0000-4000-8000-000000000001",
  };
  const newer = {
    createdAt: new Date("2026-01-01T00:00:01.000Z"),
    id: "00000000-0000-4000-8000-000000000000",
  };
  const sameInstantHigherId = {
    createdAt: newer.createdAt,
    id: "00000000-0000-4000-8000-000000000009",
  };

  it("stores the first position and advances it", async () => {
    const campaignId = await createCampaign();
    const userId = await createUser();

    await repository.save(campaignId, userId, older);
    await repository.save(campaignId, userId, newer);
    await repository.save(campaignId, userId, sameInstantHigherId);

    expect(await repository.find(campaignId, userId)).toEqual(
      sameInstantHigherId,
    );
  });

  it("never moves the position backwards, even when saves race", async () => {
    const campaignId = await createCampaign();
    const userId = await createUser();

    await repository.save(campaignId, userId, newer);
    // An older position arriving after a newer one — a slow request, or a
    // second tab — must not win.
    await repository.save(campaignId, userId, older);
    expect(await repository.find(campaignId, userId)).toEqual(newer);

    await Promise.all([
      repository.save(campaignId, userId, older),
      repository.save(campaignId, userId, sameInstantHigherId),
      repository.save(campaignId, userId, older),
    ]);
    expect(await repository.find(campaignId, userId)).toEqual(
      sameInstantHigherId,
    );
  });
});
