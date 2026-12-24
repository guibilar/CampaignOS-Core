import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { Attachment, NotFoundError, User } from "@campaignos/domain";
import { encryptEmail, hashEmailForLookup, prisma } from "@campaignos/database";
import { PrismaAttachmentRepository } from "./PrismaAttachmentRepository";

const repository = new PrismaAttachmentRepository();
const createdCampaignIds: string[] = [];
const createdUserIds: string[] = [];

async function createNote(): Promise<string> {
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
  const campaign = await prisma.campaign.create({
    data: { id: randomUUID(), name: `test-campaign-${randomUUID()}` },
  });
  createdCampaignIds.push(campaign.id);
  const note = await prisma.note.create({
    data: {
      id: randomUUID(),
      campaignId: campaign.id,
      authorId: user.id,
      title: "note",
      content: "",
    },
  });
  return note.id;
}

afterEach(async () => {
  await prisma.campaign.deleteMany({
    where: { id: { in: createdCampaignIds } },
  });
  createdCampaignIds.length = 0;
  await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  createdUserIds.length = 0;
});

describe("PrismaAttachmentRepository", () => {
  it("refuses an attachment onto a note deleted since it was loaded", async () => {
    const noteId = await createNote();
    await prisma.note.update({
      where: { id: noteId },
      data: { deletedAt: new Date() },
    });
    const attachment = Attachment.create({
      noteId,
      url: `/uploads/${noteId}/late.png`,
      fileName: "late.png",
      mimeType: "image/png",
      sizeBytes: 1024,
    });

    await expect(repository.create(attachment)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(await prisma.attachment.count({ where: { noteId } })).toBe(0);
  });

  it("reports a delete of an attachment that is already gone as NotFound", async () => {
    const noteId = await createNote();
    const attachment = Attachment.create({
      noteId,
      url: `/uploads/${noteId}/map.png`,
      fileName: "map.png",
      mimeType: "image/png",
      sizeBytes: 1024,
    });
    await repository.create(attachment);

    await repository.delete(attachment.Id);

    expect(await repository.findById(attachment.Id)).toBeNull();
    await expect(repository.delete(attachment.Id)).rejects.toThrow(
      NotFoundError,
    );
  });
});
