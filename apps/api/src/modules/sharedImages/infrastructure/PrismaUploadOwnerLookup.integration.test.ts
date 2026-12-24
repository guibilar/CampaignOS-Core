import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { User } from "@campaignos/domain";
import { encryptEmail, hashEmailForLookup, prisma } from "@campaignos/database";
import { PrismaUploadOwnerLookup } from "./PrismaUploadOwnerLookup";

const lookup = new PrismaUploadOwnerLookup();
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
  await prisma.campaign.deleteMany({
    where: { id: { in: createdCampaignIds } },
  });
  createdCampaignIds.length = 0;
  await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  createdUserIds.length = 0;
});

describe("PrismaUploadOwnerLookup", () => {
  it("resolves a live note to its campaign and a soft-deleted one to nothing", async () => {
    const campaignId = await createCampaign();
    const authorId = await createUser();
    const live = await prisma.note.create({
      data: {
        id: randomUUID(),
        campaignId,
        authorId,
        title: "live",
        content: "",
      },
    });
    const deleted = await prisma.note.create({
      data: {
        id: randomUUID(),
        campaignId,
        authorId,
        title: "gone",
        content: "",
        deletedAt: new Date(),
      },
    });

    expect(await lookup.findOwner(live.id)).toEqual({
      kind: "campaign",
      campaignId,
      gate: {
        kind: "note",
        authorId,
        visibility: "SHARED",
        recipientIds: [],
      },
    });
    expect(await lookup.findOwner(deleted.id)).toBeNull();
  });

  it("carries an event's visibility, so a hidden event takes its image with it", async () => {
    const campaignId = await createCampaign();
    const event = await prisma.event.create({
      data: {
        id: randomUUID(),
        campaignId,
        title: "Spoiler",
        occurredAt: "Day 1",
        visibility: "STORYTELLER",
        sortOrder: 1,
      },
    });

    expect(await lookup.findOwner(event.id)).toEqual({
      kind: "campaign",
      campaignId,
      gate: { kind: "event", visibility: "STORYTELLER" },
    });
  });

  it("resolves a soft-deleted entity to nothing", async () => {
    const campaignId = await createCampaign();
    const entity = await prisma.entity.create({
      data: {
        id: randomUUID(),
        campaignId,
        type: "NPC",
        category: "CHARACTER",
        hiddenFromGraph: false,
        name: `npc-${randomUUID()}`,
        visibility: "PUBLIC",
        deletedAt: new Date(),
      },
    });

    expect(await lookup.findOwner(entity.id)).toBeNull();
    expect(await lookup.campaignIdForUpload(entity.id)).toBeNull();
  });

  it("resolves a map with its visibility, so a hidden map's image can be gated", async () => {
    const campaignId = await createCampaign();
    const map = await prisma.map.create({
      data: {
        id: randomUUID(),
        campaignId,
        name: `map-${randomUUID()}`,
        visibility: "STORYTELLER",
      },
    });

    expect(await lookup.findOwner(map.id)).toEqual({
      kind: "campaign",
      campaignId,
      gate: { kind: "map", visibility: "STORYTELLER" },
    });
    // Sharing a hidden map's image through a grant still works: that path
    // only asks which campaign owns the file.
    expect(await lookup.campaignIdForUpload(map.id)).toBe(campaignId);
  });

  it("carries an entity's visibility and owner, so its portrait follows them", async () => {
    const campaignId = await createCampaign();
    const ownerUserId = await createUser();
    const entity = await prisma.entity.create({
      data: {
        id: randomUUID(),
        campaignId,
        type: "Character",
        category: "CHARACTER",
        hiddenFromGraph: false,
        name: `pc-${randomUUID()}`,
        visibility: "STORYTELLER",
        isPlayerCharacter: true,
        ownerUserId,
      },
    });

    expect(await lookup.findOwner(entity.id)).toEqual({
      kind: "campaign",
      campaignId,
      gate: { kind: "entity", visibility: "STORYTELLER", ownerUserId },
    });
  });

  it("carries a handout's recipients, so its attachments follow them", async () => {
    const campaignId = await createCampaign();
    const authorId = await createUser();
    const recipientId = await createUser();
    const note = await prisma.note.create({
      data: {
        id: randomUUID(),
        campaignId,
        authorId,
        title: "handout",
        content: "",
        visibility: "TARGETED",
        recipients: { create: [{ userId: recipientId }] },
      },
    });

    expect(await lookup.findOwner(note.id)).toEqual({
      kind: "campaign",
      campaignId,
      gate: {
        kind: "note",
        authorId,
        visibility: "TARGETED",
        recipientIds: [recipientId],
      },
    });
  });

  it("gates a map image still stored under its campaign's directory", async () => {
    const campaignId = await createCampaign();
    const legacyUrl = `/uploads/${campaignId}/${randomUUID()}.png`;
    await prisma.map.create({
      data: {
        id: randomUUID(),
        campaignId,
        name: `map-${randomUUID()}`,
        visibility: "STORYTELLER",
        imageUrl: legacyUrl,
        imageMimeType: "image/png",
        imageWidth: 10,
        imageHeight: 10,
      },
    });

    expect(await lookup.findOwner(campaignId, legacyUrl)).toEqual({
      kind: "campaign",
      campaignId,
      gate: { kind: "map", visibility: "STORYTELLER" },
    });
    // Any other file in the campaign's directory (its background) is plain
    // campaign content.
    expect(
      await lookup.findOwner(campaignId, `/uploads/${campaignId}/other.png`),
    ).toEqual({ kind: "campaign", campaignId });
  });

  it("resolves a deleted account's avatar to nothing", async () => {
    const userId = await createUser();
    await prisma.user.update({
      where: { id: userId },
      data: { deletedAt: new Date() },
    });

    expect(await lookup.findOwner(userId)).toBeNull();
  });

  it("still resolves campaigns and avatars", async () => {
    const campaignId = await createCampaign();
    const userId = await createUser();

    expect(await lookup.findOwner(campaignId)).toEqual({
      kind: "campaign",
      campaignId,
    });
    expect(await lookup.findOwner(userId)).toEqual({ kind: "avatar" });
  });
});
