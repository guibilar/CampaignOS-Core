import { afterEach, describe, expect, it } from "vitest";
import { randomInt, randomUUID } from "node:crypto";
import {
  Entity,
  EntityCategory,
  EntityFilter,
  EntityId,
  EntityPageCursor,
  EntityVisibility,
  ValidationError,
} from "@campaignos/domain";
import { prisma } from "../../client";
import { PrismaEntityRepository } from "./PrismaEntityRepository";

const repository = new PrismaEntityRepository();
const createdCampaignIds: string[] = [];

function uniqueName(): string {
  return `test-entity-${randomUUID()}`;
}

async function createCampaign(): Promise<string> {
  const campaign = await prisma.campaign.create({
    data: { id: randomUUID(), name: `test-campaign-${randomUUID()}` },
  });
  createdCampaignIds.push(campaign.id);
  return campaign.id;
}

const createdUserIds: string[] = [];

/**
 * `campaignOsNumber` is NOT NULL and UNIQUE, so every user this suite creates
 * needs one of its own. Nine digits, matching the shape
 * `User.generateCampaignOsNumber` produces.
 *
 * Drawn from the full nine-digit space and checked against the table before
 * use. The earlier per-run three-digit prefix gave a one-in-a-thousand chance
 * of reusing a prefix whose rows a crashed run had left behind — and every
 * other suite draws from the same space at random, so the check is what
 * actually keeps the insert from tripping the unique index.
 */
async function nextCampaignOsNumber(): Promise<string> {
  for (;;) {
    const candidate = String(randomInt(0, 1_000_000_000)).padStart(9, "0");
    const taken = await prisma.user.findFirst({
      where: { campaignOsNumber: candidate },
      select: { id: true },
    });

    if (!taken) {
      return candidate;
    }
  }
}

async function createUser(): Promise<string> {
  const user = await prisma.user.create({
    data: {
      id: randomUUID(),
      email: `test-${randomUUID()}@example.com`,
      emailHash: randomUUID(),
      password: "hashed-password-placeholder",
      campaignOsNumber: await nextCampaignOsNumber(),
      displayName: "Test User",
    },
  });
  createdUserIds.push(user.id);
  return user.id;
}

async function createTag(campaignId: string, name: string): Promise<string> {
  const tag = await prisma.tag.create({
    data: { id: randomUUID(), campaignId, name },
  });
  return tag.id;
}

async function attachTag(entityId: string, tagId: string): Promise<void> {
  await prisma.entityTag.create({
    data: { id: randomUUID(), entityId, tagId },
  });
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

const STORYTELLER = {
  userId: "storyteller-user",
  role: "STORYTELLER",
} as const;

/** Every entity a Storyteller sees, via the paged read. */
async function listAll(
  campaignId: string,
  filter?: EntityFilter,
): Promise<Entity[]> {
  return repository.findVisiblePage({
    campaignId,
    viewer: STORYTELLER,
    filter,
    limit: 500,
  });
}

describe("PrismaEntityRepository", () => {
  it("creates an entity and finds it by id", async () => {
    const campaignId = await createCampaign();
    const entity = Entity.create({
      campaignId,
      type: "npc",
      category: EntityCategory.CHARACTER,
      name: uniqueName(),
      visibility: EntityVisibility.PUBLIC,
    });

    await repository.create(entity);
    const found = await repository.findById(entity.Id);

    expect(found).not.toBeNull();
    expect(found?.Id.equals(entity.Id)).toBe(true);
    expect(found?.CampaignId).toBe(campaignId);
  });

  it("returns null when the entity does not exist", async () => {
    const found = await repository.findById(EntityId.create());

    expect(found).toBeNull();
  });

  it("returns null for a soft-deleted entity", async () => {
    const campaignId = await createCampaign();
    const entity = Entity.create({
      campaignId,
      type: "npc",
      category: EntityCategory.CHARACTER,
      name: uniqueName(),
      visibility: EntityVisibility.PUBLIC,
    });
    await repository.create(entity);
    entity.delete();
    await repository.softDeleteWithCascade(entity);

    const found = await repository.findById(entity.Id);

    expect(found).toBeNull();
  });

  it("lists entities for a campaign, excluding soft-deleted ones", async () => {
    const campaignId = await createCampaign();
    const kept = Entity.create({
      campaignId,
      type: "npc",
      category: EntityCategory.CHARACTER,
      name: uniqueName(),
      visibility: EntityVisibility.PUBLIC,
    });
    const deleted = Entity.create({
      campaignId,
      type: "npc",
      category: EntityCategory.CHARACTER,
      name: uniqueName(),
      visibility: EntityVisibility.PUBLIC,
    });
    deleted.delete();
    await repository.create(kept);
    await repository.create(deleted);

    const entities = await listAll(campaignId);

    expect(entities.some((e) => e.Id.equals(kept.Id))).toBe(true);
    expect(entities.some((e) => e.Id.equals(deleted.Id))).toBe(false);
  });

  it("reports whether a name already exists in the campaign", async () => {
    const campaignId = await createCampaign();
    const name = uniqueName();
    const entity = Entity.create({
      campaignId,
      type: "npc",
      category: EntityCategory.CHARACTER,
      name,
      visibility: EntityVisibility.PUBLIC,
    });
    await repository.create(entity);

    await expect(repository.existsByName(campaignId, name)).resolves.toBe(true);
    await expect(
      repository.existsByName(campaignId, uniqueName()),
    ).resolves.toBe(false);
  });

  it("allows recreating a name that only a soft-deleted entity holds", async () => {
    const campaignId = await createCampaign();
    const name = uniqueName();
    const deleted = Entity.create({
      campaignId,
      type: "npc",
      category: EntityCategory.CHARACTER,
      name,
      visibility: EntityVisibility.PUBLIC,
    });
    await repository.create(deleted);
    deleted.delete();
    await repository.softDeleteWithCascade(deleted);

    await expect(repository.existsByName(campaignId, name)).resolves.toBe(
      false,
    );

    const recreated = Entity.create({
      campaignId,
      type: "npc",
      category: EntityCategory.CHARACTER,
      name,
      visibility: EntityVisibility.PUBLIC,
    });
    await expect(repository.create(recreated)).resolves.not.toThrow();
  });

  it("updates an entity", async () => {
    const campaignId = await createCampaign();
    const entity = Entity.create({
      campaignId,
      type: "npc",
      category: EntityCategory.CHARACTER,
      name: uniqueName(),
      visibility: EntityVisibility.PUBLIC,
    });
    await repository.create(entity);

    entity.rename(uniqueName());
    entity.changeVisibility(EntityVisibility.PRIVATE);
    await repository.update(entity);

    const found = await repository.findById(entity.Id);
    expect(found?.Name).toBe(entity.Name);
    expect(found?.Visibility).toBe(EntityVisibility.PRIVATE);
  });

  describe("findByCampaign filtering", () => {
    it("filters by type", async () => {
      const campaignId = await createCampaign();
      const npc = Entity.create({
        campaignId,
        type: "npc",
        category: EntityCategory.CHARACTER,
        name: uniqueName(),
        visibility: EntityVisibility.PUBLIC,
      });
      const location = Entity.create({
        campaignId,
        type: "location",
        category: EntityCategory.LOCATION,
        name: uniqueName(),
        visibility: EntityVisibility.PUBLIC,
      });
      await repository.create(npc);
      await repository.create(location);

      const entities = await listAll(campaignId, {
        type: "npc",
      });

      expect(entities.map((e) => e.Id.toString())).toEqual([npc.Id.toString()]);
    });

    it("treats an explicit null filter field as no filter rather than a Prisma error", async () => {
      const campaignId = await createCampaign();
      const npc = Entity.create({
        campaignId,
        type: "npc",
        category: EntityCategory.CHARACTER,
        name: uniqueName(),
        visibility: EntityVisibility.PUBLIC,
      });
      await repository.create(npc);

      // GraphQL's EntityFilter fields are all nullable, so a raw caller can
      // send these; isPlayerCharacter: null used to reach Prisma and 500.
      const entities = await listAll(campaignId, {
        type: null,
        category: null,
        isPlayerCharacter: null,
        nameContains: null,
        tagIds: null,
      } as unknown as EntityFilter);

      expect(entities.map((e) => e.Id.toString())).toEqual([npc.Id.toString()]);
    });

    it("filters by nameContains, case-insensitively", async () => {
      const campaignId = await createCampaign();
      const goblin = Entity.create({
        campaignId,
        type: "npc",
        category: EntityCategory.CHARACTER,
        name: `Goblin-${randomUUID()}`,
        visibility: EntityVisibility.PUBLIC,
      });
      const orc = Entity.create({
        campaignId,
        type: "npc",
        category: EntityCategory.CHARACTER,
        name: `Orc-${randomUUID()}`,
        visibility: EntityVisibility.PUBLIC,
      });
      await repository.create(goblin);
      await repository.create(orc);

      const matches = await listAll(campaignId, {
        nameContains: "OBL",
      });
      const noMatches = await listAll(campaignId, {
        nameContains: "zzz-no-match",
      });

      expect(matches.map((e) => e.Id.toString())).toEqual([
        goblin.Id.toString(),
      ]);
      expect(noMatches).toEqual([]);
    });

    it("filters by tagIds with any-match semantics and no duplicates", async () => {
      const campaignId = await createCampaign();
      const tag1 = await createTag(campaignId, `tag1-${randomUUID()}`);
      const tag2 = await createTag(campaignId, `tag2-${randomUUID()}`);
      const taggedWithBoth = Entity.create({
        campaignId,
        type: "npc",
        category: EntityCategory.CHARACTER,
        name: uniqueName(),
        visibility: EntityVisibility.PUBLIC,
      });
      const taggedWithOther = Entity.create({
        campaignId,
        type: "npc",
        category: EntityCategory.CHARACTER,
        name: uniqueName(),
        visibility: EntityVisibility.PUBLIC,
      });
      const untagged = Entity.create({
        campaignId,
        type: "npc",
        category: EntityCategory.CHARACTER,
        name: uniqueName(),
        visibility: EntityVisibility.PUBLIC,
      });
      await repository.create(taggedWithBoth);
      await repository.create(taggedWithOther);
      await repository.create(untagged);
      await attachTag(taggedWithBoth.Id.toString(), tag1);
      await attachTag(taggedWithBoth.Id.toString(), tag2);
      await attachTag(taggedWithOther.Id.toString(), tag2);

      const entities = await listAll(campaignId, {
        tagIds: [tag1],
      });

      expect(entities.map((e) => e.Id.toString())).toEqual([
        taggedWithBoth.Id.toString(),
      ]);
    });

    it("combines type and nameContains with AND semantics", async () => {
      const campaignId = await createCampaign();
      const matching = Entity.create({
        campaignId,
        type: "npc",
        category: EntityCategory.CHARACTER,
        name: `Goblin-${randomUUID()}`,
        visibility: EntityVisibility.PUBLIC,
      });
      const wrongType = Entity.create({
        campaignId,
        type: "location",
        category: EntityCategory.LOCATION,
        name: `Goblin-${randomUUID()}`,
        visibility: EntityVisibility.PUBLIC,
      });
      const wrongName = Entity.create({
        campaignId,
        type: "npc",
        category: EntityCategory.CHARACTER,
        name: `Orc-${randomUUID()}`,
        visibility: EntityVisibility.PUBLIC,
      });
      await repository.create(matching);
      await repository.create(wrongType);
      await repository.create(wrongName);

      const entities = await listAll(campaignId, {
        type: "npc",
        nameContains: "goblin",
      });

      expect(entities.map((e) => e.Id.toString())).toEqual([
        matching.Id.toString(),
      ]);
    });

    it("excludes soft-deleted entities even when a filter is applied", async () => {
      const campaignId = await createCampaign();
      const deleted = Entity.create({
        campaignId,
        type: "npc",
        category: EntityCategory.CHARACTER,
        name: uniqueName(),
        visibility: EntityVisibility.PUBLIC,
      });
      deleted.delete();
      await repository.create(deleted);

      const entities = await listAll(campaignId, {
        type: "npc",
      });

      expect(entities.some((e) => e.Id.equals(deleted.Id))).toBe(false);
    });
  });

  describe("softDeleteWithCascade", () => {
    // The cascade exists because the delete is soft: no ON DELETE CASCADE rule
    // fires, so every referencing row would stay live and point at an entity
    // that no longer resolves. It runs in one transaction because it used to
    // be five sequential writes from EntityService — deletedAt stamped first,
    // event participations detached last — and a failure in between left a
    // deleted entity still rendering on the timeline with its full sheet.
    it("stamps deletedAt and clears every referencing row together", async () => {
      const campaignId = await createCampaign();
      const entity = Entity.create({
        campaignId,
        type: "npc",
        category: EntityCategory.CHARACTER,
        name: uniqueName(),
        visibility: EntityVisibility.PUBLIC,
      });
      await repository.create(entity);
      const entityId = entity.Id.toString();

      const other = Entity.create({
        campaignId,
        type: "npc",
        category: EntityCategory.CHARACTER,
        name: uniqueName(),
        visibility: EntityVisibility.PUBLIC,
      });
      await repository.create(other);

      const tag = await prisma.tag.create({
        data: { campaignId, name: uniqueName() },
      });
      await prisma.entityTag.create({ data: { entityId, tagId: tag.id } });

      const note = await prisma.note.create({
        data: {
          campaignId,
          authorId: await createUser(),
          title: uniqueName(),
          content: "",
        },
      });
      await prisma.noteLink.create({
        data: { noteId: note.id, targetEntityId: entityId },
      });

      const event = await prisma.event.create({
        // `occurredAt` is required and free text — an in-world date, not a
        // timestamp, and nothing sorts by it (see the schema comment).
        data: {
          campaignId,
          title: uniqueName(),
          occurredAt: "Day 1",
          sortOrder: 1,
        },
      });
      await prisma.eventParticipant.create({
        data: { eventId: event.id, entityId },
      });

      const relationship = await prisma.relationship.create({
        data: {
          campaignId,
          sourceEntityId: entityId,
          targetEntityId: other.Id.toString(),
          type: "ALLY",
        },
      });

      entity.delete();
      await repository.softDeleteWithCascade(entity);

      expect(await repository.findById(entity.Id)).toBeNull();
      expect(await prisma.entityTag.count({ where: { entityId } })).toBe(0);
      expect(
        await prisma.noteLink.count({ where: { targetEntityId: entityId } }),
      ).toBe(0);
      expect(await prisma.eventParticipant.count({ where: { entityId } })).toBe(
        0,
      );

      const softDeletedEdge = await prisma.relationship.findUnique({
        where: { id: relationship.id },
      });
      expect(softDeletedEdge?.deletedAt).not.toBeNull();
    });
  });
});

describe("PrismaEntityRepository.findVisiblePage / findVisibleIds", () => {
  const BASE = Date.parse("2026-01-01T00:00:00.000Z");

  /** Bulk-seeds entities with strictly increasing createdAt (index = age). */
  async function seed(
    campaignId: string,
    rows: Array<{
      visibility: "PUBLIC" | "STORYTELLER" | "PRIVATE";
      ownerUserId?: string;
    }>,
  ): Promise<string[]> {
    const ids = rows.map(() => randomUUID());
    await prisma.entity.createMany({
      data: rows.map((row, i) => ({
        id: ids[i],
        campaignId,
        ownerUserId: row.ownerUserId ?? null,
        isPlayerCharacter: row.ownerUserId !== undefined,
        type: "npc",
        category: "CHARACTER" as const,
        hiddenFromGraph: false,
        name: `entity-${i}`,
        visibility: row.visibility,
        createdAt: new Date(BASE + i * 1000),
      })),
    });
    return ids;
  }

  async function drain(
    campaignId: string,
    viewer: { userId: string; role: "PLAYER" | "STORYTELLER" },
    limit: number,
  ): Promise<string[]> {
    const out: string[] = [];
    let afterId: string | undefined;
    for (let guard = 0; guard < 50; guard += 1) {
      const page = await repository.findVisiblePage({
        campaignId,
        viewer,
        limit,
        afterId,
      });
      out.push(...page.map((e) => e.Id.toString()));
      if (page.length < limit) {
        return out;
      }
      afterId = page[page.length - 1].Id.toString();
    }
    throw new Error("did not terminate");
  }

  it("does not drop the newest entities of a campaign with more than 500", async () => {
    const campaignId = await createCampaign();
    const ids = await seed(
      campaignId,
      Array.from({ length: 620 }, () => ({ visibility: "PUBLIC" as const })),
    );

    const first = await repository.findVisiblePage({
      campaignId,
      viewer: STORYTELLER,
      limit: 500,
    });
    expect(first).toHaveLength(500);

    expect(await drain(campaignId, STORYTELLER, 500)).toEqual(ids);
  });

  it("does not let hidden entities eat a Player's page", async () => {
    const campaignId = await createCampaign();
    const player = await createUser();
    const rows = [
      ...Array.from({ length: 450 }, () => ({
        visibility: "STORYTELLER" as const,
      })),
      ...Array.from({ length: 120 }, () => ({ visibility: "PUBLIC" as const })),
    ];
    const ids = await seed(campaignId, rows);

    const page = await repository.findVisiblePage({
      campaignId,
      viewer: { userId: player, role: "PLAYER" },
      limit: 500,
    });

    expect(page.map((e) => e.Id.toString())).toEqual(ids.slice(450));
  });

  it("matches canViewEntity: PUBLIC plus the viewer's own entities", async () => {
    const campaignId = await createCampaign();
    const player = await createUser();
    const other = await createUser();
    const ids = await seed(campaignId, [
      { visibility: "PUBLIC" }, // 0
      { visibility: "STORYTELLER" }, // 1 hidden
      { visibility: "STORYTELLER", ownerUserId: player }, // 2 own PC
      { visibility: "PRIVATE", ownerUserId: other }, // 3 hidden
      { visibility: "PUBLIC", ownerUserId: other }, // 4
    ]);

    const viewer = { userId: player, role: "PLAYER" } as const;
    expect(await drain(campaignId, viewer, 500)).toEqual([
      ids[0],
      ids[2],
      ids[4],
    ]);
    expect(
      (await repository.findVisibleIds(campaignId, viewer)).sort(),
    ).toEqual([ids[0], ids[2], ids[4]].sort());
    expect(await drain(campaignId, STORYTELLER, 500)).toEqual(ids);
  });

  it("findVisibleIds has no 500 cap", async () => {
    const campaignId = await createCampaign();
    const player = await createUser();
    const ids = await seed(
      campaignId,
      Array.from({ length: 620 }, () => ({ visibility: "PUBLIC" as const })),
    );

    const visible = await repository.findVisibleIds(campaignId, {
      userId: player,
      role: "PLAYER",
    });

    expect(visible).toHaveLength(620);
    expect(new Set(visible)).toEqual(new Set(ids));
  });

  it("applies filters together with visibility and the cursor", async () => {
    const campaignId = await createCampaign();
    const player = await createUser();
    const ids = await seed(campaignId, [
      { visibility: "PUBLIC" },
      { visibility: "STORYTELLER" },
      { visibility: "PUBLIC" },
    ]);

    const page = await repository.findVisiblePage({
      campaignId,
      viewer: { userId: player, role: "PLAYER" },
      filter: { type: "npc" },
      afterId: ids[0],
      limit: 10,
    });

    expect(page.map((e) => e.Id.toString())).toEqual([ids[2]]);
  });

  it("pages stably across entities sharing one createdAt", async () => {
    const campaignId = await createCampaign();
    const ids = Array.from({ length: 25 }, () => randomUUID());
    await prisma.entity.createMany({
      data: ids.map((id) => ({
        id,
        campaignId,
        type: "npc",
        category: "CHARACTER" as const,
        hiddenFromGraph: false,
        name: `tie-${id}`,
        visibility: "PUBLIC" as const,
        createdAt: new Date(BASE),
      })),
    });

    const got = await drain(campaignId, STORYTELLER, 7);

    expect(got).toHaveLength(25);
    expect(new Set(got).size).toBe(25);
  });

  it("rejects a cursor that is not an entity of the campaign", async () => {
    const campaignId = await createCampaign();

    await expect(
      repository.findVisiblePage({
        campaignId,
        viewer: STORYTELLER,
        limit: 10,
        afterId: randomUUID(),
      }),
    ).rejects.toThrow(/cursor/i);
  });

  // A cursor is checked through the same visibility as the page, so a
  // Player cannot tell a hidden live entity from one that does not exist.
  it("treats a cursor the viewer cannot see like a missing one", async () => {
    const campaignId = await createCampaign();
    const player = await createUser();
    const [hidden] = await seed(campaignId, [{ visibility: "STORYTELLER" }]);

    await expect(
      repository.findVisiblePage({
        campaignId,
        viewer: { userId: player, role: "PLAYER" },
        limit: 10,
        afterId: hidden,
      }),
    ).rejects.toThrow(/cursor/i);
  });

  // Deleting the row a client is paging after (or refreshing just after a
  // delete) must not wedge the list on "Invalid pagination cursor".
  it("keeps paging after a cursor row that has since been soft-deleted", async () => {
    const campaignId = await createCampaign();
    const ids = await seed(
      campaignId,
      Array.from({ length: 3 }, () => ({ visibility: "PUBLIC" as const })),
    );
    await prisma.entity.update({
      where: { id: ids[0] },
      data: { deletedAt: new Date() },
    });

    const page = await repository.findVisiblePage({
      campaignId,
      viewer: STORYTELLER,
      limit: 10,
      afterId: ids[0],
    });

    expect(page.map((e) => e.Id.toString())).toEqual([ids[1], ids[2]]);
  });

  describe("encoded (createdAt, id) cursor", () => {
    const cursorOf = (entity: Entity) =>
      EntityPageCursor.encode({
        createdAt: entity.CreatedAt,
        id: entity.Id.toString(),
      });

    it("drains a list sharing one createdAt without repeats or gaps", async () => {
      const campaignId = await createCampaign();
      const ids = Array.from({ length: 13 }, () => randomUUID());
      await prisma.entity.createMany({
        data: ids.map((id) => ({
          id,
          campaignId,
          type: "npc",
          category: "CHARACTER" as const,
          hiddenFromGraph: false,
          name: `tie-${id}`,
          visibility: "PUBLIC" as const,
          createdAt: new Date(BASE),
        })),
      });

      const got: string[] = [];
      let afterId: string | undefined;
      for (let guard = 0; guard < 10; guard += 1) {
        const page = await repository.findVisiblePage({
          campaignId,
          viewer: STORYTELLER,
          limit: 5,
          afterId,
        });
        got.push(...page.map((e) => e.Id.toString()));
        if (page.length < 5) break;
        afterId = cursorOf(page[page.length - 1]);
      }

      expect(got).toEqual([...ids].sort());
    });

    // The Storyteller hides the row a Player's page ended on: the bare-id
    // cursor would now be refused, the encoded one carries on.
    it("keeps paging after the cursor row is hidden from the viewer", async () => {
      const campaignId = await createCampaign();
      const player = await createUser();
      const viewer = { userId: player, role: "PLAYER" as const };
      const ids = await seed(
        campaignId,
        Array.from({ length: 3 }, () => ({ visibility: "PUBLIC" as const })),
      );
      const [first] = await repository.findVisiblePage({
        campaignId,
        viewer,
        limit: 1,
      });
      await prisma.entity.update({
        where: { id: ids[0] },
        data: { visibility: "STORYTELLER" },
      });

      const page = await repository.findVisiblePage({
        campaignId,
        viewer,
        limit: 10,
        afterId: cursorOf(first),
      });

      expect(page.map((e) => e.Id.toString())).toEqual([ids[1], ids[2]]);
    });

    // Unprobeable: no row is read, so a cursor naming a hidden entity and
    // one naming nothing at the same position answer identically.
    it("answers a hidden entity's position exactly like an empty one", async () => {
      const campaignId = await createCampaign();
      const player = await createUser();
      const viewer = { userId: player, role: "PLAYER" as const };
      const [, hidden, after] = await seed(campaignId, [
        { visibility: "PUBLIC" },
        { visibility: "STORYTELLER" },
        { visibility: "PUBLIC" },
      ]);
      const at = new Date(BASE + 1000);

      const viaHidden = await repository.findVisiblePage({
        campaignId,
        viewer,
        limit: 10,
        afterId: EntityPageCursor.encode({ createdAt: at, id: hidden }),
      });
      const viaNothing = await repository.findVisiblePage({
        campaignId,
        viewer,
        limit: 10,
        afterId: EntityPageCursor.encode({ createdAt: at, id: randomUUID() }),
      });

      expect(viaHidden.map((e) => e.Id.toString())).toEqual([after]);
      expect(viaNothing.map((e) => e.Id.toString())).toEqual([after]);
    });
  });
});

describe("PrismaEntityRepository stale writes", () => {
  async function seedEntity(campaignId: string) {
    const entity = Entity.create({
      campaignId,
      type: "npc",
      category: EntityCategory.CHARACTER,
      name: uniqueName(),
      visibility: EntityVisibility.PUBLIC,
    });
    await repository.create(entity);
    return entity;
  }

  it("does not bring back an entity deleted after the save read it", async () => {
    const campaignId = await createCampaign();
    const entity = await seedEntity(campaignId);

    const stale = (await repository.findById(entity.Id))!;
    const deleting = (await repository.findById(entity.Id))!;
    deleting.delete();
    await repository.softDeleteWithCascade(deleting);

    stale.changeDescription("saved after the delete");
    await expect(repository.update(stale)).rejects.toThrow("Entity not found.");
    expect(await repository.findById(entity.Id)).toBeNull();
  });

  it("does not put back a visibility changed after the save read it", async () => {
    const campaignId = await createCampaign();
    const entity = await seedEntity(campaignId);

    // The owner's description save reads the entity as PUBLIC...
    const descriptionSave = (await repository.findById(entity.Id))!;
    // ...a writer hides it...
    const hiding = (await repository.findById(entity.Id))!;
    hiding.changeVisibility(EntityVisibility.STORYTELLER);
    await repository.update(hiding);
    // ...and the description save lands.
    descriptionSave.changeDescription("new backstory");
    await repository.update(descriptionSave);

    const found = await repository.findById(entity.Id);
    expect(found?.Visibility).toBe(EntityVisibility.STORYTELLER);
    expect(found?.Description).toBe("new backstory");
  });
  it("writes the category group together, so two saves can't leave a LOCATION flagged as a PC", async () => {
    const campaignId = await createCampaign();
    const entity = await seedEntity(campaignId);

    const toLocation = (await repository.findById(entity.Id))!;
    const makePc = (await repository.findById(entity.Id))!;
    makePc.changeIsPlayerCharacter(true);
    await repository.update(makePc);
    // Writing only `category` here stored LOCATION + isPlayerCharacter, which
    // the aggregate refuses — every entity list in the campaign then failed.
    toLocation.changeCategory(EntityCategory.LOCATION);
    await repository.update(toLocation);

    const found = await repository.findById(entity.Id);
    expect(found?.Category).toBe(EntityCategory.LOCATION);
    expect(found?.IsPlayerCharacter).toBe(false);
  });

  it("writes the category group together, so a CHARACTER can't end up hidden from the graph", async () => {
    const campaignId = await createCampaign();
    const location = Entity.create({
      campaignId,
      type: "place",
      category: EntityCategory.LOCATION,
      name: uniqueName(),
      visibility: EntityVisibility.PUBLIC,
      hiddenFromGraph: false,
    });
    await repository.create(location);

    const toCharacter = (await repository.findById(location.Id))!;
    const hide = (await repository.findById(location.Id))!;
    hide.changeHiddenFromGraph(true);
    await repository.update(hide);
    toCharacter.changeCategory(EntityCategory.CHARACTER);
    await repository.update(toCharacter);

    const found = await repository.findById(location.Id);
    expect(found?.Category).toBe(EntityCategory.CHARACTER);
    expect(found?.HiddenFromGraph).toBe(false);
  });

  it("refuses an invalid category pair at the database even if a write path missed it", async () => {
    const campaignId = await createCampaign();
    const entity = await seedEntity(campaignId);

    await expect(
      prisma.entity.update({
        where: { id: entity.Id.toString() },
        data: { category: "LOCATION", isPlayerCharacter: true },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.entity.update({
        where: { id: entity.Id.toString() },
        data: { hiddenFromGraph: true },
      }),
    ).rejects.toThrow();
  });
});

describe("PrismaEntityRepository sheet change requests", () => {
  async function seedPc(campaignId: string, ownerUserId: string) {
    const entity = Entity.create({
      campaignId,
      type: "npc",
      category: EntityCategory.CHARACTER,
      name: uniqueName(),
      visibility: EntityVisibility.PUBLIC,
      isPlayerCharacter: true,
      ownerUserId,
    });
    await repository.create(entity);
    return entity;
  }

  async function seedPending(
    campaignId: string,
    entityId: string,
    requesterUserId: string,
  ) {
    return prisma.sheetChangeRequest.create({
      data: {
        id: randomUUID(),
        campaignId,
        entityId,
        requesterUserId,
        proposedExtensionValues: { str: 60 },
      },
    });
  }

  async function statusOf(id: string) {
    return (
      await prisma.sheetChangeRequest.findUniqueOrThrow({ where: { id } })
    ).status;
  }

  it("refuses a locked sheet write inside the write's own transaction", async () => {
    const campaignId = await createCampaign();
    const owner = await createUser();
    const pc = await seedPc(campaignId, owner);
    // The save read the entity before the submit landed (its service-level
    // check passed); the request is filed between that check and the write.
    const save = (await repository.findById(pc.Id))!;
    await seedPending(campaignId, pc.Id.toString(), owner);

    save.setExtensionValues({ hitPointsCurrent: 3 });
    await expect(
      repository.update(save, { sheet: { kind: "unlocked" } }),
    ).rejects.toThrow(/locked while a change request/);
    expect((await repository.findById(pc.Id))!.ExtensionValues).toEqual({});
  });

  describe("extensionValuesPatch", () => {
    const accept = () => {};

    it("merges over the sheet as stored now, keeping a concurrent edit to other keys", async () => {
      const campaignId = await createCampaign();
      const owner = await createUser();
      const pc = await seedPc(campaignId, owner);
      const start = (await repository.findById(pc.Id))!;
      start.setExtensionValues({ hitPointsCurrent: 10, luck: 50 });
      await repository.update(start, { sheet: { kind: "unlocked" } });

      // The Storyteller's damage reads the sheet...
      const damage = (await repository.findById(pc.Id))!;
      // ...the player spends Luck meanwhile...
      const luck = (await repository.findById(pc.Id))!;
      luck.setExtensionValues({ hitPointsCurrent: 10, luck: 40 });
      await repository.update(luck, { sheet: { kind: "unlocked" } });
      // ...and the damage lands as a patch.
      await repository.update(damage, {
        sheet: { kind: "unlocked" },
        extensionValuesPatch: {
          patch: { hitPointsCurrent: 4 },
          validate: accept,
        },
      });

      expect((await repository.findById(pc.Id))!.ExtensionValues).toEqual({
        hitPointsCurrent: 4,
        luck: 40,
      });
    });

    it("refuses a patch whose sheet was retyped after the request loaded it", async () => {
      const campaignId = await createCampaign();
      const owner = await createUser();
      const pc = await seedPc(campaignId, owner);

      // The damage request loads the sheet as an "npc"...
      const damage = (await repository.findById(pc.Id))!;
      // ...a Storyteller retypes the entity meanwhile...
      const retype = (await repository.findById(pc.Id))!;
      retype.changeType("Wayfarer");
      await repository.update(retype, { sheet: { kind: "unlocked" } });

      // ...and the patch, validated against the old schema, is refused.
      await expect(
        repository.update(damage, {
          sheet: { kind: "unlocked" },
          extensionValuesPatch: {
            patch: { hitPointsCurrent: 4 },
            validate: accept,
          },
        }),
      ).rejects.toThrow("This sheet changed type; reload and try again");
      const stored = (await repository.findById(pc.Id))!;
      expect(stored.Type).toBe("Wayfarer");
      expect(stored.ExtensionValues).toEqual({});
    });

    it("accepts a patch that is itself the retype", async () => {
      const campaignId = await createCampaign();
      const owner = await createUser();
      const pc = await seedPc(campaignId, owner);

      const save = (await repository.findById(pc.Id))!;
      save.changeType("Wayfarer");
      await repository.update(save, {
        sheet: { kind: "unlocked" },
        extensionValuesPatch: {
          patch: { hitPointsCurrent: 4 },
          validate: accept,
        },
      });

      const stored = (await repository.findById(pc.Id))!;
      expect(stored.Type).toBe("Wayfarer");
      expect(stored.ExtensionValues).toEqual({ hitPointsCurrent: 4 });
    });

    it("writes the merge even when it equals the copy the request loaded", async () => {
      const campaignId = await createCampaign();
      const owner = await createUser();
      const pc = await seedPc(campaignId, owner);
      const first = (await repository.findById(pc.Id))!;
      first.setExtensionValues({ hitPointsCurrent: 10 });
      await repository.update(first, { sheet: { kind: "unlocked" } });

      const stale = (await repository.findById(pc.Id))!; // reads 10
      const other = (await repository.findById(pc.Id))!;
      other.setExtensionValues({ hitPointsCurrent: 7 });
      await repository.update(other, { sheet: { kind: "unlocked" } });
      await repository.update(stale, {
        sheet: { kind: "unlocked" },
        extensionValuesPatch: {
          patch: { hitPointsCurrent: 10 },
          validate: accept,
        },
      });

      expect((await repository.findById(pc.Id))!.ExtensionValues).toEqual({
        hitPointsCurrent: 10,
      });
    });

    it("validates the merged sheet and writes nothing when it is refused", async () => {
      const campaignId = await createCampaign();
      const owner = await createUser();
      const pc = await seedPc(campaignId, owner);
      const save = (await repository.findById(pc.Id))!;

      await expect(
        repository.update(save, {
          sheet: { kind: "unlocked" },
          extensionValuesPatch: {
            patch: { hitPointsCurrent: 3 },
            validate: (merged) => {
              if (merged.hitPointsCurrent === 3) {
                throw new ValidationError("nope");
              }
            },
          },
        }),
      ).rejects.toThrow("nope");
      expect((await repository.findById(pc.Id))!.ExtensionValues).toEqual({});
    });

    it("respects the sheet lock", async () => {
      const campaignId = await createCampaign();
      const owner = await createUser();
      const pc = await seedPc(campaignId, owner);
      const save = (await repository.findById(pc.Id))!;
      await seedPending(campaignId, pc.Id.toString(), owner);

      await expect(
        repository.update(save, {
          sheet: { kind: "unlocked" },
          extensionValuesPatch: {
            patch: { hitPointsCurrent: 3 },
            validate: accept,
          },
        }),
      ).rejects.toThrow(/locked while a change request/);
      expect((await repository.findById(pc.Id))!.ExtensionValues).toEqual({});
    });
  });

  describe("validateAgainstStoredSheet", () => {
    it("checks a whole-sheet write against the sheet as stored now", async () => {
      const campaignId = await createCampaign();
      const owner = await createUser();
      const pc = await seedPc(campaignId, owner);

      // Request B loads the sheet while the createOnly key is still unset...
      const full = (await repository.findById(pc.Id))!;
      // ...request A answers it with a patch...
      const answer = (await repository.findById(pc.Id))!;
      await repository.update(answer, {
        sheet: { kind: "unlocked" },
        extensionValuesPatch: {
          patch: { isMonster: true },
          validate: () => {},
        },
      });
      // ...and B's whole-sheet save is checked against what is stored now.
      full.setExtensionValues({ isMonster: false });
      await expect(
        repository.update(full, {
          sheet: { kind: "unlocked" },
          validateAgainstStoredSheet: (stored) => {
            if (stored.isMonster !== undefined && stored.isMonster !== false) {
              throw new ValidationError("already answered");
            }
          },
        }),
      ).rejects.toThrow("already answered");
      expect((await repository.findById(pc.Id))!.ExtensionValues).toEqual({
        isMonster: true,
      });
    });

    it("refuses a whole-sheet write whose entity changed category after it loaded", async () => {
      const campaignId = await createCampaign();
      const owner = await createUser();
      const pc = await seedPc(campaignId, owner);

      const full = (await repository.findById(pc.Id))!;
      const retype = (await repository.findById(pc.Id))!;
      retype.changeIsPlayerCharacter(false);
      retype.changeCategory(EntityCategory.ITEM);
      await repository.update(retype);

      full.setExtensionValues({ str: 60 });
      await expect(
        repository.update(full, {
          sheet: { kind: "unlocked" },
          validateAgainstStoredSheet: () => {},
        }),
      ).rejects.toThrow("This sheet changed type; reload and try again");
      expect((await repository.findById(pc.Id))!.ExtensionValues).toEqual({});
    });

    it("requires the sheet lock", async () => {
      const campaignId = await createCampaign();
      const owner = await createUser();
      const pc = await seedPc(campaignId, owner);
      const save = (await repository.findById(pc.Id))!;
      await expect(
        repository.update(save, { validateAgainstStoredSheet: () => {} }),
      ).rejects.toThrow(/sheet lock/);
    });
  });

  it("approves the request and writes the sheet in one transaction", async () => {
    const campaignId = await createCampaign();
    const owner = await createUser();
    const reviewer = await createUser();
    const pc = await seedPc(campaignId, owner);
    const request = await seedPending(campaignId, pc.Id.toString(), owner);

    const applying = (await repository.findById(pc.Id))!;
    applying.setExtensionValues({ str: 60 });
    const now = new Date();
    await repository.update(applying, {
      sheet: {
        kind: "approve",
        requestId: request.id,
        expectedUpdatedAt: request.updatedAt,
        reviewerUserId: reviewer,
        reviewedAt: now,
        updatedAt: now,
      },
    });

    expect(await statusOf(request.id)).toBe("APPROVED");
    expect((await repository.findById(pc.Id))!.ExtensionValues).toEqual({
      str: 60,
    });
  });

  it("writes nothing when the approved request changed since it was loaded", async () => {
    const campaignId = await createCampaign();
    const owner = await createUser();
    const reviewer = await createUser();
    const pc = await seedPc(campaignId, owner);
    const request = await seedPending(campaignId, pc.Id.toString(), owner);

    const applying = (await repository.findById(pc.Id))!;
    applying.setExtensionValues({ str: 60 });
    const now = new Date();
    await expect(
      repository.update(applying, {
        sheet: {
          kind: "approve",
          requestId: request.id,
          // A resubmission moved it on since the reviewer loaded it.
          expectedUpdatedAt: new Date(request.updatedAt.getTime() - 1000),
          reviewerUserId: reviewer,
          reviewedAt: now,
          updatedAt: now,
        },
      }),
    ).rejects.toThrow(/changed while you were reviewing/);

    expect(await statusOf(request.id)).toBe("PENDING");
    expect((await repository.findById(pc.Id))!.ExtensionValues).toEqual({});
  });

  it("closes the old owner's pending request when the character is relinked", async () => {
    const campaignId = await createCampaign();
    const oldOwner = await createUser();
    const newOwner = await createUser();
    await prisma.campaignMember.createMany({
      data: [
        { campaignId, userId: oldOwner, role: "PLAYER" },
        { campaignId, userId: newOwner, role: "PLAYER" },
      ],
    });
    const pc = await seedPc(campaignId, oldOwner);
    const request = await seedPending(campaignId, pc.Id.toString(), oldOwner);

    const relinking = (await repository.findById(pc.Id))!;
    relinking.linkOwner(newOwner);
    await repository.update(relinking);

    expect(await statusOf(request.id)).toBe("REJECTED");
  });

  it("closes the pending request when the character stops being a PC", async () => {
    const campaignId = await createCampaign();
    const owner = await createUser();
    const pc = await seedPc(campaignId, owner);
    const request = await seedPending(campaignId, pc.Id.toString(), owner);

    const demoting = (await repository.findById(pc.Id))!;
    demoting.changeIsPlayerCharacter(false);
    await repository.update(demoting);

    expect(await statusOf(request.id)).toBe("REJECTED");
  });

  it("leaves the current owner's request alone on an unrelated write", async () => {
    const campaignId = await createCampaign();
    const owner = await createUser();
    const pc = await seedPc(campaignId, owner);
    const request = await seedPending(campaignId, pc.Id.toString(), owner);

    const renaming = (await repository.findById(pc.Id))!;
    renaming.rename(uniqueName());
    await repository.update(renaming);

    expect(await statusOf(request.id)).toBe("PENDING");
  });

  it("closes the pending request when the character is deleted", async () => {
    const campaignId = await createCampaign();
    const owner = await createUser();
    const pc = await seedPc(campaignId, owner);
    const request = await seedPending(campaignId, pc.Id.toString(), owner);

    const deleting = (await repository.findById(pc.Id))!;
    deleting.delete();
    await repository.softDeleteWithCascade(deleting);

    expect(await statusOf(request.id)).toBe("REJECTED");
  });
});

it("refuses a type change made against a category that has since changed", async () => {
  const campaignId = await createCampaign();
  const entity = Entity.create({
    campaignId,
    type: "npc",
    category: EntityCategory.CHARACTER,
    name: uniqueName(),
    visibility: EntityVisibility.PUBLIC,
  });
  await repository.create(entity);

  const retyping = (await repository.findById(entity.Id))!;
  const moving = (await repository.findById(entity.Id))!;
  moving.changeCategory(EntityCategory.LOCATION);
  await repository.update(moving);

  retyping.changeType("Lantern Wayfarer");
  await expect(repository.update(retyping)).rejects.toThrow(
    "type or category changed",
  );

  // A write that sets neither is not held up by it.
  const renaming = (await repository.findById(entity.Id))!;
  const again = (await repository.findById(entity.Id))!;
  again.changeType("Harbour");
  await repository.update(again);
  renaming.changeDescription("By the sea.");
  await repository.update(renaming);
  const found = await repository.findById(entity.Id);
  expect(found?.Type).toBe("Harbour");
  expect(found?.Description).toBe("By the sea.");
});
