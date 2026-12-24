import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { User } from "@campaignos/domain";
import { prisma } from "../src/client";
import { encryptEmail, hashEmailForLookup } from "../src/crypto/emailCrypto";
import { deleteSeedCampaigns, deleteSeedUsers } from "./seedReset";

const createdCampaignIds: string[] = [];
const createdUserIds: string[] = [];

async function createUser(): Promise<{ id: string; emailHash: string }> {
  const rawEmail = `test-user-${randomUUID()}@example.com`;
  const emailHash = hashEmailForLookup(rawEmail);
  const user = await prisma.user.create({
    data: {
      id: randomUUID(),
      email: encryptEmail(rawEmail),
      emailHash,
      password: "hashed-password-placeholder",
      campaignOsNumber: User.generateCampaignOsNumber(),
      displayName: "test-user",
    },
  });
  createdUserIds.push(user.id);
  return { id: user.id, emailHash };
}

async function createOwnedCampaign(name: string, ownerId: string) {
  const campaign = await prisma.campaign.create({
    data: {
      id: randomUUID(),
      name,
      members: { create: { userId: ownerId, role: "OWNER" } },
    },
  });
  createdCampaignIds.push(campaign.id);
  return campaign.id;
}

afterEach(async () => {
  await prisma.campaign.deleteMany({
    where: { id: { in: createdCampaignIds } },
  });
  createdCampaignIds.length = 0;
  await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  createdUserIds.length = 0;
});

describe("deleteSeedCampaigns", () => {
  it("deletes the seed's own campaign but not a real one with the same name", async () => {
    const name = `seed-reset-${randomUUID()}`;
    const seedOwner = await createUser();
    const realOwner = await createUser();
    const seedCampaign = await createOwnedCampaign(name, seedOwner.id);
    const realCampaign = await createOwnedCampaign(name, realOwner.id);

    const deleted = await deleteSeedCampaigns(prisma, name, [
      seedOwner.emailHash,
    ]);

    expect(deleted).toBe(1);
    expect(
      await prisma.campaign.findUnique({ where: { id: seedCampaign } }),
    ).toBeNull();
    expect(
      await prisma.campaign.findUnique({ where: { id: realCampaign } }),
    ).not.toBeNull();
  });
});

describe("deleteSeedUsers", () => {
  it("deletes a seed account nothing else depends on", async () => {
    const seedUser = await createUser();

    const deleted = await deleteSeedUsers(prisma, [seedUser.emailHash]);

    expect(deleted).toBe(1);
    expect(
      await prisma.user.findUnique({ where: { id: seedUser.id } }),
    ).toBeNull();
  });

  it("refuses while the account still owns a campaign the seed didn't create", async () => {
    const seedUser = await createUser();
    const campaignId = await createOwnedCampaign(
      `real-${randomUUID()}`,
      seedUser.id,
    );

    await expect(deleteSeedUsers(prisma, [seedUser.emailHash])).rejects.toThrow(
      /Refusing to reset seed account/,
    );
    expect(
      await prisma.user.findUnique({ where: { id: seedUser.id } }),
    ).not.toBeNull();
    expect(await prisma.campaignMember.count({ where: { campaignId } })).toBe(
      1,
    );
  });
});
