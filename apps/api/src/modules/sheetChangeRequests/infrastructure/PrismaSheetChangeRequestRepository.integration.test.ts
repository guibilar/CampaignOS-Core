import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  SheetChangeRequest,
  SheetChangeRequestStatus,
  User,
  ValidationError,
} from "@campaignos/domain";
import { encryptEmail, hashEmailForLookup, prisma } from "@campaignos/database";
import { PrismaSheetChangeRequestRepository } from "./PrismaSheetChangeRequestRepository";

const repository = new PrismaSheetChangeRequestRepository();
const createdCampaignIds: string[] = [];
const createdUserIds: string[] = [];

// SheetChangeRequest rows cascade off Campaign (and Entity cascades off
// Campaign too), so deleting the campaigns cleans up everything but users.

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

async function createEntity(
  campaignId: string,
  ownerUserId: string,
): Promise<string> {
  const entity = await prisma.entity.create({
    data: {
      id: randomUUID(),
      campaignId,
      type: "Wayfarer",
      category: "CHARACTER",
      hiddenFromGraph: false,
      isPlayerCharacter: true,
      ownerUserId,
      name: `test-entity-${randomUUID()}`,
    },
  });
  return entity.id;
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

describe("PrismaSheetChangeRequestRepository", () => {
  async function setup() {
    const campaignId = await createCampaign();
    const userId = await createUser();
    const entityId = await createEntity(campaignId, userId);
    return { campaignId, userId, entityId };
  }

  it("creates a request and finds it by id and by pending entity", async () => {
    const { campaignId, userId, entityId } = await setup();
    const request = SheetChangeRequest.create({
      campaignId,
      entityId,
      requesterUserId: userId,
      proposedExtensionValues: { str: 60 },
    });

    await repository.create(request);

    const byId = await repository.findById(request.Id.toString());
    expect(byId?.ProposedExtensionValues).toEqual({ str: 60 });
    expect(byId?.Status).toBe(SheetChangeRequestStatus.PENDING);

    const pending = await repository.findPendingByEntity(entityId);
    expect(pending?.Id.equals(request.Id)).toBe(true);
  });

  it("refuses to file a request against a deleted character", async () => {
    const { campaignId, userId, entityId } = await setup();
    await prisma.entity.update({
      where: { id: entityId },
      data: { deletedAt: new Date() },
    });

    await expect(
      repository.create(
        SheetChangeRequest.create({
          campaignId,
          entityId,
          requesterUserId: userId,
          proposedExtensionValues: { str: 60 },
        }),
      ),
    ).rejects.toThrow("Entity not found.");
    expect(await repository.findPendingByEntity(entityId)).toBeNull();
  });

  it("writes only when the row is still as loaded (compare-and-set)", async () => {
    const { campaignId, userId, entityId } = await setup();
    const reviewerId = await createUser();
    const request = SheetChangeRequest.create({
      campaignId,
      entityId,
      requesterUserId: userId,
      proposedExtensionValues: { str: 60 },
    });
    await repository.create(request);

    // The reviewer's copy, loaded before the player resubmits.
    const reviewerCopy = (await repository.findById(request.Id.toString()))!;
    const loadedAt = reviewerCopy.UpdatedAt;

    const playerCopy = (await repository.findById(request.Id.toString()))!;
    const playerLoadedAt = playerCopy.UpdatedAt;
    // The resubmission must carry a later updatedAt than the reviewer loaded,
    // or the reviewer's compare-and-set would match it. Wait on the clock
    // itself rather than a short sleep, which a timer firing early or a
    // millisecond-granular Date can leave on the same instant.
    while (Date.now() <= playerLoadedAt.getTime()) {
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    playerCopy.supersedeProposal({ str: 75 });
    expect(
      await repository.updateIfUnchanged(playerCopy, {
        status: SheetChangeRequestStatus.PENDING,
        updatedAt: playerLoadedAt,
      }),
    ).toBe(true);

    reviewerCopy.approve(reviewerId);
    expect(
      await repository.updateIfUnchanged(reviewerCopy, {
        status: SheetChangeRequestStatus.PENDING,
        updatedAt: loadedAt,
      }),
    ).toBe(false);

    // The resubmission survived, still pending.
    const stored = await repository.findById(request.Id.toString());
    expect(stored?.Status).toBe(SheetChangeRequestStatus.PENDING);
    expect(stored?.ProposedExtensionValues).toEqual({ str: 75 });
  });

  it("updates a reviewed request and drops it from the pending lookup", async () => {
    const { campaignId, userId, entityId } = await setup();
    const reviewerId = await createUser();
    const request = SheetChangeRequest.create({
      campaignId,
      entityId,
      requesterUserId: userId,
      proposedExtensionValues: { str: 60 },
    });
    await repository.create(request);

    request.approve(reviewerId);
    await repository.update(request);

    const stored = await repository.findById(request.Id.toString());
    expect(stored?.Status).toBe(SheetChangeRequestStatus.APPROVED);
    expect(stored?.ReviewerUserId).toBe(reviewerId);
    expect(stored?.ReviewedAt).toBeInstanceOf(Date);
    await expect(repository.findPendingByEntity(entityId)).resolves.toBeNull();
  });

  it("filters findByCampaign by status", async () => {
    const { campaignId, userId, entityId } = await setup();
    const otherEntityId = await createEntity(campaignId, userId);
    const pending = SheetChangeRequest.create({
      campaignId,
      entityId,
      requesterUserId: userId,
      proposedExtensionValues: { str: 60 },
    });
    const rejected = SheetChangeRequest.create({
      campaignId,
      entityId: otherEntityId,
      requesterUserId: userId,
      proposedExtensionValues: { str: 40 },
    });
    rejected.reject(userId);
    await repository.create(pending);
    await repository.create(rejected);

    const all = await repository.findByCampaign(campaignId);
    expect(all).toHaveLength(2);

    const onlyPending = await repository.findByCampaign(
      campaignId,
      SheetChangeRequestStatus.PENDING,
    );
    expect(onlyPending).toHaveLength(1);
    expect(onlyPending[0].Id.equals(pending.Id)).toBe(true);
  });

  it("enforces one live PENDING request per entity (partial unique index)", async () => {
    const { campaignId, userId, entityId } = await setup();
    const first = SheetChangeRequest.create({
      campaignId,
      entityId,
      requesterUserId: userId,
      proposedExtensionValues: { str: 60 },
    });
    await repository.create(first);

    const second = SheetChangeRequest.create({
      campaignId,
      entityId,
      requesterUserId: userId,
      proposedExtensionValues: { str: 70 },
    });

    // A ValidationError (a readable "already pending"), not a raw P2002 that
    // would reach a double-clicked Submit as a masked 500.
    await expect(repository.create(second)).rejects.toThrow(ValidationError);

    // A reviewed row releases the slot — the index only covers PENDING.
    first.reject(userId);
    await repository.update(first);
    await expect(repository.create(second)).resolves.toBeUndefined();
  });
});
