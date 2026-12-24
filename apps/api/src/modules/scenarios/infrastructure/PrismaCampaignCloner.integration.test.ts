import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { User } from "@campaignos/domain";
import { encryptEmail, hashEmailForLookup, prisma } from "@campaignos/database";
import { CloneFileStore } from "./CloneFileStore";
import { PrismaCampaignCloner } from "./PrismaCampaignCloner";

const service = new PrismaCampaignCloner(new CloneFileStore());
const createdCampaignIds: string[] = [];
const createdUserIds: string[] = [];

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

describe("PrismaCampaignCloner", () => {
  it("carries the audio library into the clone, under the new campaign", async () => {
    const ownerId = await createUser();
    const sourceId = randomUUID();
    await prisma.campaign.create({
      data: {
        id: sourceId,
        name: `clone-source-${randomUUID()}`,
        members: { create: { userId: ownerId, role: "OWNER" } },
        audioTracks: {
          create: {
            name: "Rain",
            // No file on disk: the copy tolerates a missing source, so the
            // row is still carried exactly as broken as the original.
            url: `/uploads/${sourceId}/${randomUUID()}.ogg`,
            fileName: "rain.ogg",
            mimeType: "audio/ogg",
            sizeBytes: 10,
            durationSeconds: 10.4,
          },
        },
      },
    });
    createdCampaignIds.push(sourceId);

    const cloneId = await service.cloneCampaign({
      sourceCampaignId: sourceId,
      targetName: "Clone",
      targetKind: "SCENARIO",
      cloningUserId: ownerId,
    });
    createdCampaignIds.push(cloneId);

    const tracks = await prisma.audioTrack.findMany({
      where: { campaignId: cloneId },
    });
    expect(tracks).toHaveLength(1);
    expect(tracks[0]).toMatchObject({ name: "Rain", durationSeconds: 10.4 });
    expect(tracks[0].url.startsWith(`/uploads/${cloneId}/`)).toBe(true);
  });

  it("keeps Storyteller-tier PRIVATE prep and drops player journals", async () => {
    const ownerId = await createUser();
    const coStorytellerId = await createUser();
    const playerId = await createUser();
    const sourceId = randomUUID();
    await prisma.campaign.create({
      data: {
        id: sourceId,
        name: `clone-source-${randomUUID()}`,
        members: {
          create: [
            { userId: ownerId, role: "OWNER" },
            { userId: coStorytellerId, role: "CO_STORYTELLER" },
            { userId: playerId, role: "PLAYER" },
          ],
        },
        notes: {
          create: [
            {
              title: "Solution",
              content: "",
              visibility: "PRIVATE",
              authorId: coStorytellerId,
            },
            {
              title: "Journal",
              content: "",
              visibility: "PRIVATE",
              authorId: playerId,
            },
          ],
        },
      },
    });
    createdCampaignIds.push(sourceId);

    const cloneId = await service.cloneCampaign({
      sourceCampaignId: sourceId,
      targetName: "Clone",
      targetKind: "SCENARIO",
      cloningUserId: ownerId,
    });
    createdCampaignIds.push(cloneId);

    const notes = await prisma.note.findMany({
      where: { campaignId: cloneId },
    });
    expect(notes.map((note) => note.title)).toEqual(["Solution"]);
    expect(notes[0].authorId).toBe(ownerId);
  });
});
