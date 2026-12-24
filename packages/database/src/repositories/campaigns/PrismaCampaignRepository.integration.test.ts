import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { Campaign, CampaignId, User, UserId } from "@campaignos/domain";
import { prisma } from "../../client";
import { encryptEmail, hashEmailForLookup } from "../../crypto/emailCrypto";
import { PrismaCampaignRepository } from "./PrismaCampaignRepository";
import { PrismaUserRepository } from "../auth/PrismaUserRepository";
import { claimOwnerAccount } from "../shared/claimOwnerAccount";

const repository = new PrismaCampaignRepository();
const createdIds: string[] = [];
const createdUserIds: string[] = [];

function uniqueName(): string {
  return `test-campaign-${randomUUID()}`;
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
  if (createdIds.length > 0) {
    await prisma.campaign.deleteMany({ where: { id: { in: createdIds } } });
    createdIds.length = 0;
  }
  if (createdUserIds.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    createdUserIds.length = 0;
  }
});

describe("PrismaCampaignRepository", () => {
  it("creates a campaign and finds it by id", async () => {
    const campaign = Campaign.create({
      name: uniqueName(),
      description: "desc",
    });
    createdIds.push(campaign.Id.toString());

    const created = await repository.create(campaign);
    const found = await repository.findById(created.Id);

    expect(found).not.toBeNull();
    expect(found?.Id.equals(created.Id)).toBe(true);
    expect(found?.Name).toBe(campaign.Name);
    expect(found?.Description).toBe("desc");
  });

  it("writes the OWNER membership with the campaign", async () => {
    const ownerId = await createUser();
    const campaign = Campaign.create({ name: uniqueName(), description: "" });
    createdIds.push(campaign.Id.toString());

    const created = await repository.create(campaign, {
      ownerUserId: UserId.fromString(ownerId),
    });

    const members = await prisma.campaignMember.findMany({
      where: { campaignId: created.Id.toString() },
    });
    expect(members).toEqual([
      expect.objectContaining({ userId: ownerId, role: "OWNER" }),
    ]);
  });

  it("leaves no ownerless campaign behind when the OWNER row can't be written", async () => {
    const campaign = Campaign.create({ name: uniqueName(), description: "" });
    createdIds.push(campaign.Id.toString());

    // No such user: the membership's foreign key fails, and with it the
    // campaign insert — they used to be two writes, and the first one stuck.
    await expect(
      repository.create(campaign, { ownerUserId: UserId.create() }),
    ).rejects.toThrow();

    expect(
      await prisma.campaign.findUnique({
        where: { id: campaign.Id.toString() },
      }),
    ).toBeNull();
  });

  it("returns null when the campaign does not exist", async () => {
    const found = await repository.findById(CampaignId.create());

    expect(found).toBeNull();
  });

  it("allows two different campaigns to share a name", async () => {
    const name = uniqueName();
    const first = Campaign.create({ name });
    const second = Campaign.create({ name });
    createdIds.push(first.Id.toString(), second.Id.toString());

    await repository.create(first);
    await expect(repository.create(second)).resolves.toBeDefined();
  });

  it("updates a campaign's name and description", async () => {
    const campaign = Campaign.create({
      name: uniqueName(),
      description: "old",
    });
    createdIds.push(campaign.Id.toString());
    const created = await repository.create(campaign);

    created.rename(uniqueName());
    created.changeDescription("new");
    const updated = await repository.update(created);

    expect(updated.Description).toBe("new");
    const found = await repository.findById(created.Id);
    expect(found?.Name).toBe(created.Name);
  });

  it("persists disabledWindows across create and update", async () => {
    const campaign = Campaign.create({ name: uniqueName() });
    createdIds.push(campaign.Id.toString());
    const created = await repository.create(campaign);
    expect(created.DisabledWindows).toEqual([]);

    created.setDisabledWindows(["timeline", "notes"]);
    const updated = await repository.update(created);

    expect(updated.DisabledWindows).toEqual(["timeline", "notes"]);
    const found = await repository.findById(created.Id);
    expect(found?.DisabledWindows).toEqual(["timeline", "notes"]);
  });

  it("does not let two saves from stale copies revert each other's setting", async () => {
    const campaign = Campaign.create({ name: uniqueName() });
    createdIds.push(campaign.Id.toString());
    await repository.create(campaign);
    const first = (await repository.findById(campaign.Id))!;
    const second = (await repository.findById(campaign.Id))!;

    first.setRequireSheetApproval(true);
    await repository.update(first);
    second.setDisabledWindows(["timeline"]);
    await repository.update(second);

    const found = await repository.findById(campaign.Id);
    expect(found?.RequireSheetApproval).toBe(true);
    expect(found?.DisabledWindows).toEqual(["timeline"]);
  });

  it("resets the theme keys a system change no longer offers, in the same write", async () => {
    const campaign = Campaign.create({
      name: uniqueName(),
      systemId: "old-system",
    });
    createdIds.push(campaign.Id.toString());
    await repository.create(campaign);
    const campaignId = campaign.Id.toString();
    await prisma.campaignTheme.create({
      data: {
        campaignId,
        presetKey: "old-system-dark",
        timerSoundKey: "old-system-bells",
      },
    });

    campaign.setSystemId("new-system");
    await repository.update(campaign, {
      systemChange: {
        keepsThemePresetKey: (key) => key === "default",
        keepsTimerSoundKey: (key) => key === "default",
      },
    });

    const theme = await prisma.campaignTheme.findUnique({
      where: { campaignId },
    });
    expect(theme?.presetKey).toBe("default");
    expect(theme?.timerSoundKey).toBe("default");
    expect((await repository.findById(campaign.Id))?.SystemId).toBe(
      "new-system",
    );
  });

  it("drops every other system's plugin state on a system change, so it can't resurrect", async () => {
    const campaign = Campaign.create({
      name: uniqueName(),
      systemId: "old-system",
    });
    createdIds.push(campaign.Id.toString());
    await repository.create(campaign);
    const campaignId = campaign.Id.toString();
    const other = Campaign.create({
      name: uniqueName(),
      systemId: "old-system",
    });
    createdIds.push(other.Id.toString());
    await repository.create(other);
    await prisma.pluginState.createMany({
      data: [
        { campaignId, pluginId: "old-system", key: "combat", state: "{}" },
        { campaignId, pluginId: "new-system", key: "combat", state: "{}" },
        {
          campaignId: other.Id.toString(),
          pluginId: "old-system",
          key: "combat",
          state: "{}",
        },
      ],
    });
    const keepAll = {
      keepsThemePresetKey: () => true,
      keepsTimerSoundKey: () => true,
    };

    campaign.setSystemId("new-system");
    await repository.update(campaign, { systemChange: keepAll });

    const remaining = await prisma.pluginState.findMany({
      where: { campaignId: { in: [campaignId, other.Id.toString()] } },
      select: { campaignId: true, pluginId: true },
    });
    expect(remaining).toHaveLength(2);
    expect(remaining).toEqual(
      expect.arrayContaining([
        { campaignId, pluginId: "new-system" },
        { campaignId: other.Id.toString(), pluginId: "old-system" },
      ]),
    );

    // Back to the old system: nothing of the earlier fight comes back, and a
    // change to core only clears what is left.
    campaign.setSystemId("old-system");
    await repository.update(campaign, { systemChange: keepAll });
    campaign.setSystemId(null);
    await repository.update(campaign, { systemChange: keepAll });
    expect(await prisma.pluginState.count({ where: { campaignId } })).toBe(0);
  });

  it("leaves plugin state alone on an update that isn't a system change", async () => {
    const campaign = Campaign.create({ name: uniqueName(), systemId: "sys" });
    createdIds.push(campaign.Id.toString());
    await repository.create(campaign);
    const campaignId = campaign.Id.toString();
    await prisma.pluginState.create({
      data: { campaignId, pluginId: "other", key: "k", state: "{}" },
    });

    campaign.rename(uniqueName());
    await repository.update(campaign);

    expect(await prisma.pluginState.count({ where: { campaignId } })).toBe(1);
  });

  it("keeps theme keys the new system still offers, and a missing theme row is fine", async () => {
    const campaign = Campaign.create({ name: uniqueName() });
    createdIds.push(campaign.Id.toString());
    await repository.create(campaign);
    const campaignId = campaign.Id.toString();

    campaign.setSystemId("new-system");
    await repository.update(campaign, {
      systemChange: {
        keepsThemePresetKey: () => true,
        keepsTimerSoundKey: () => true,
      },
    });
    expect(
      await prisma.campaignTheme.findUnique({ where: { campaignId } }),
    ).toBeNull();

    await prisma.campaignTheme.create({
      data: { campaignId, presetKey: "midnight", timerSoundKey: "wood" },
    });
    campaign.setSystemId(null);
    await repository.update(campaign, {
      systemChange: {
        keepsThemePresetKey: () => true,
        keepsTimerSoundKey: () => true,
      },
    });
    const theme = await prisma.campaignTheme.findUnique({
      where: { campaignId },
    });
    expect(theme?.presetKey).toBe("midnight");
    expect(theme?.timerSoundKey).toBe("wood");
  });

  it("reports an update or archive of a missing campaign as not found", async () => {
    const campaign = Campaign.create({ name: uniqueName() });

    await expect(repository.update(campaign)).rejects.toThrow(
      "Campaign not found.",
    );
    await expect(repository.archive(campaign)).rejects.toThrow(
      "Campaign not found.",
    );
  });

  it("hydrates campaign members on findById so the owner check can resolve", async () => {
    const ownerId = await createUser();

    const campaign = Campaign.create({ name: uniqueName() });
    createdIds.push(campaign.Id.toString());
    const created = await repository.create(campaign);
    await prisma.campaignMember.create({
      data: {
        id: randomUUID(),
        campaignId: created.Id.toString(),
        userId: ownerId,
        role: "OWNER",
      },
    });

    const found = await repository.findById(created.Id);

    expect(found?.Members).toHaveLength(1);
    expect(found?.Members[0].Role).toBe("OWNER");
    expect(found?.Members[0].UserId.toString()).toBe(ownerId);
    expect(found?.Members.some((m) => m.Role === "OWNER")).toBe(true);
  });

  it("archives a campaign", async () => {
    const campaign = Campaign.create({ name: uniqueName() });
    createdIds.push(campaign.Id.toString());
    const created = await repository.create(campaign);

    await repository.archive(created);

    const found = await repository.findById(created.Id);
    expect(found?.ArchivedAt).toBeInstanceOf(Date);
  });

  it("lists only campaigns the given user is a member of", async () => {
    const memberUserId = await createUser();
    const otherUserId = await createUser();

    const memberCampaign = Campaign.create({ name: uniqueName() });
    createdIds.push(memberCampaign.Id.toString());
    await repository.create(memberCampaign);
    await prisma.campaignMember.create({
      data: {
        id: randomUUID(),
        campaignId: memberCampaign.Id.toString(),
        userId: memberUserId,
        role: "OWNER",
      },
    });

    const otherCampaign = Campaign.create({ name: uniqueName() });
    createdIds.push(otherCampaign.Id.toString());
    await repository.create(otherCampaign);
    await prisma.campaignMember.create({
      data: {
        id: randomUUID(),
        campaignId: otherCampaign.Id.toString(),
        userId: otherUserId,
        role: "OWNER",
      },
    });

    const campaigns = await repository.listCampaigns(memberUserId);

    expect(campaigns.some((c) => c.Id.equals(memberCampaign.Id))).toBe(true);
    expect(campaigns.some((c) => c.Id.equals(otherCampaign.Id))).toBe(false);
  });

  it("excludes archived campaigns from the list", async () => {
    const memberUserId = await createUser();

    const campaign = Campaign.create({ name: uniqueName() });
    createdIds.push(campaign.Id.toString());
    await repository.create(campaign);
    await prisma.campaignMember.create({
      data: {
        id: randomUUID(),
        campaignId: campaign.Id.toString(),
        userId: memberUserId,
        role: "OWNER",
      },
    });

    await repository.archive(campaign);

    const campaigns = await repository.listCampaigns(memberUserId);

    expect(campaigns.some((c) => c.Id.equals(campaign.Id))).toBe(false);
  });
});

// Account deletion counts the account's owned campaigns inside its own
// transaction; a campaign created for that account mid-deletion used to be
// invisible to the count, leaving a campaign whose OWNER can never sign in.
// Both sides now lock the account's row, so they are ordered.
describe("PrismaCampaignRepository.create racing an account deletion", () => {
  const users = new PrismaUserRepository();

  function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  }

  it("refuses an owner whose account is already deleted", async () => {
    const ownerId = await createUser();
    await prisma.user.update({
      where: { id: ownerId },
      data: { deletedAt: new Date() },
    });
    const campaign = Campaign.create({ name: uniqueName() });
    createdIds.push(campaign.Id.toString());

    await expect(
      repository.create(campaign, { ownerUserId: UserId.fromString(ownerId) }),
    ).rejects.toThrow("can no longer own a campaign");
    await expect(
      prisma.campaign.count({ where: { id: campaign.Id.toString() } }),
    ).resolves.toBe(0);
  });

  it("waits for a deletion holding the account, then refuses", async () => {
    const ownerId = await createUser();
    const release = deferred();
    const locked = deferred();
    const deletion = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${ownerId} FOR UPDATE`;
      await tx.user.update({
        where: { id: ownerId },
        data: { deletedAt: new Date() },
      });
      locked.resolve();
      await release.promise;
    });
    await locked.promise;

    const campaign = Campaign.create({ name: uniqueName() });
    createdIds.push(campaign.Id.toString());
    const creation = repository.create(campaign, {
      ownerUserId: UserId.fromString(ownerId),
    });
    const settled = creation.then(
      () => "created",
      (error: Error) => error.message,
    );
    await new Promise((resolve) => setTimeout(resolve, 200));
    release.resolve();
    await deletion;

    await expect(settled).resolves.toMatch("can no longer own a campaign");
  });

  it("makes a deletion that started second see the new campaign", async () => {
    const ownerId = await createUser();
    const owner = (await users.findById(UserId.fromString(ownerId)))!;
    const campaignId = randomUUID();
    createdIds.push(campaignId);
    const release = deferred();
    const locked = deferred();
    // A createCampaign holding the account's row, its OWNER row written but
    // not yet committed.
    const creation = prisma.$transaction(async (tx) => {
      await claimOwnerAccount(tx, ownerId);
      await tx.campaign.create({
        data: {
          id: campaignId,
          name: uniqueName(),
          members: { create: { userId: ownerId, role: "OWNER" } },
        },
      });
      locked.resolve();
      await release.promise;
    });
    await locked.promise;

    owner.markDeleted();
    const deletion = users.softDeleteAccount(owner, []).then(
      () => "deleted",
      (error: Error) => error.message,
    );
    await new Promise((resolve) => setTimeout(resolve, 200));
    release.resolve();
    await creation;

    await expect(deletion).resolves.toMatch("owns a campaign");
    const after = await prisma.user.findUniqueOrThrow({
      where: { id: ownerId },
    });
    expect(after.deletedAt).toBeNull();
  });
});
