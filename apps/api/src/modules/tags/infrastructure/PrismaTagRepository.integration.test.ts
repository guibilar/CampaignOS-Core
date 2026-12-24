import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  Entity,
  EntityCategory,
  EntityVisibility,
  Tag,
  TagId,
  User,
} from "@campaignos/domain";
import {
  encryptEmail,
  hashEmailForLookup,
  prisma,
  PrismaEntityRepository,
} from "@campaignos/database";
import { PrismaTagRepository } from "./PrismaTagRepository";

const repository = new PrismaTagRepository();
const entityRepository = new PrismaEntityRepository();
const createdCampaignIds: string[] = [];
const createdUserIds: string[] = [];

function uniqueName(prefix: string): string {
  return `${prefix}-${randomUUID()}`;
}

async function createCampaign(): Promise<string> {
  const campaign = await prisma.campaign.create({
    data: { id: randomUUID(), name: uniqueName("test-campaign") },
  });
  createdCampaignIds.push(campaign.id);
  return campaign.id;
}

async function createEntity(
  campaignId: string,
  visibility: EntityVisibility = EntityVisibility.PUBLIC,
) {
  const entity = Entity.create({
    campaignId,
    type: "npc",
    category: EntityCategory.CHARACTER,
    name: uniqueName("test-entity"),
    visibility,
  });
  await entityRepository.create(entity);
  return entity;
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

async function createTag(campaignId: string, name: string) {
  const tag = Tag.create({ campaignId, name });
  await repository.create(tag);
  return tag;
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

describe("PrismaTagRepository", () => {
  describe("findVisibleByCampaign", () => {
    it("shows a player only tags worn by an entity they can see", async () => {
      const campaignId = await createCampaign();
      const playerId = await createUser();
      const publicEntity = await createEntity(campaignId);
      const hidden = await createEntity(
        campaignId,
        EntityVisibility.STORYTELLER,
      );
      const owned = await createEntity(campaignId, EntityVisibility.PRIVATE);
      await prisma.entity.update({
        where: { id: owned.Id.toString() },
        data: { isPlayerCharacter: true, ownerUserId: playerId },
      });
      const deleted = await createEntity(campaignId);
      await prisma.entity.update({
        where: { id: deleted.Id.toString() },
        data: { deletedAt: new Date() },
      });

      const shared = await createTag(campaignId, "ally");
      const secret = await createTag(campaignId, "faction:the-betrayer");
      const mine = await createTag(campaignId, "my-pc");
      const gone = await createTag(campaignId, "deleted-only");
      await createTag(campaignId, "unused");
      await repository.attachToEntity(shared.Id, publicEntity.Id.toString());
      await repository.attachToEntity(shared.Id, hidden.Id.toString());
      await repository.attachToEntity(secret.Id, hidden.Id.toString());
      await repository.attachToEntity(mine.Id, owned.Id.toString());
      await repository.attachToEntity(gone.Id, deleted.Id.toString());

      const forPlayer = await repository.findVisibleByCampaign(campaignId, {
        userId: playerId,
        role: "PLAYER",
      });
      expect(forPlayer.map((tag) => tag.Name)).toEqual(["ally", "my-pc"]);

      const forStoryteller = await repository.findVisibleByCampaign(
        campaignId,
        { userId: randomUUID(), role: "STORYTELLER" },
      );
      expect(forStoryteller).toHaveLength(5);
    });
  });

  it("creates a tag and finds it by id", async () => {
    const campaignId = await createCampaign();
    const tag = Tag.create({ campaignId, name: uniqueName("tag") });

    await repository.create(tag);
    const found = await repository.findById(tag.Id);

    expect(found).not.toBeNull();
    expect(found?.Id.equals(tag.Id)).toBe(true);
    expect(found?.CampaignId).toBe(campaignId);
  });

  it("returns null when the tag does not exist", async () => {
    const found = await repository.findById(TagId.create());

    expect(found).toBeNull();
  });

  it("lists tags for a campaign", async () => {
    const campaignId = await createCampaign();
    const tag = Tag.create({ campaignId, name: uniqueName("tag") });
    await repository.create(tag);

    const tags = await repository.findByCampaign(campaignId);

    expect(tags.some((t) => t.Id.equals(tag.Id))).toBe(true);
  });

  it("finds a tag by campaign and name", async () => {
    const campaignId = await createCampaign();
    const name = uniqueName("tag");
    const tag = Tag.create({ campaignId, name });
    await repository.create(tag);

    const found = await repository.findByCampaignAndName(campaignId, name);

    expect(found?.Id.equals(tag.Id)).toBe(true);
    await expect(
      repository.findByCampaignAndName(campaignId, uniqueName("tag")),
    ).resolves.toBeNull();
  });

  it("attaches and detaches a tag from an entity idempotently", async () => {
    const campaignId = await createCampaign();
    const entity = await createEntity(campaignId);
    const tag = Tag.create({ campaignId, name: uniqueName("tag") });
    await repository.create(tag);

    await repository.attachToEntity(tag.Id, entity.Id.toString());
    await repository.attachToEntity(tag.Id, entity.Id.toString()); // idempotent, no duplicate link

    const tagsForEntity = await repository.findByEntity(entity.Id.toString());
    expect(tagsForEntity.filter((t) => t.Id.equals(tag.Id))).toHaveLength(1);

    await repository.detachFromEntity(tag.Id, entity.Id.toString());
    await repository.detachFromEntity(tag.Id, entity.Id.toString()); // idempotent, no error

    const afterDetach = await repository.findByEntity(entity.Id.toString());
    expect(afterDetach.some((t) => t.Id.equals(tag.Id))).toBe(false);
  });

  it("create is idempotent when another tag already has the same campaign+name", async () => {
    const campaignId = await createCampaign();
    const name = uniqueName("tag");
    const first = Tag.create({ campaignId, name });
    await repository.create(first);
    const second = Tag.create({ campaignId, name });

    await expect(repository.create(second)).resolves.toBeUndefined();

    const tags = await repository.findByCampaign(campaignId);
    expect(tags.filter((t) => t.Name === name)).toHaveLength(1);
  });
});

describe("PrismaTagRepository.findByEntities", () => {
  it("returns, per entity, exactly what findByEntity returns", async () => {
    const campaignId = await createCampaign();
    const entities = await Promise.all(
      [0, 1, 2].map(() => createEntity(campaignId)),
    );
    const zebra = await createTag(campaignId, uniqueName("zebra"));
    const alpha = await createTag(campaignId, uniqueName("alpha"));
    await repository.attachToEntity(zebra.Id, entities[0].Id.toString());
    await repository.attachToEntity(alpha.Id, entities[0].Id.toString());
    await repository.attachToEntity(zebra.Id, entities[1].Id.toString());

    const batched = await repository.findByEntities(
      entities.map((entity) => entity.Id.toString()),
    );

    for (const entity of entities) {
      const id = entity.Id.toString();
      expect((batched.get(id) ?? []).map((tag) => tag.Name)).toEqual(
        (await repository.findByEntity(id)).map((tag) => tag.Name),
      );
    }
    expect(batched.get(entities[0].Id.toString())).toHaveLength(2);
    expect(batched.has(entities[2].Id.toString())).toBe(false);
  });
});
