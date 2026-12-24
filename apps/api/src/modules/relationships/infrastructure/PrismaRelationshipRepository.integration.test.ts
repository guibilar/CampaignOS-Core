import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  Relationship,
  RelationshipId,
  RelationshipPageCursor,
  User,
  UserId,
} from "@campaignos/domain";
import { encryptEmail, hashEmailForLookup, prisma } from "@campaignos/database";
import { PrismaRelationshipRepository } from "./PrismaRelationshipRepository";

const repository = new PrismaRelationshipRepository();
const createdCampaignIds: string[] = [];

async function createCampaign(): Promise<string> {
  const campaign = await prisma.campaign.create({
    data: { id: randomUUID(), name: `test-campaign-${randomUUID()}` },
  });
  createdCampaignIds.push(campaign.id);
  return campaign.id;
}

async function createEntity(campaignId: string): Promise<string> {
  const entity = await prisma.entity.create({
    data: {
      id: randomUUID(),
      campaignId,
      type: "npc",
      category: "CHARACTER",
      hiddenFromGraph: false,
      name: `test-entity-${randomUUID()}`,
      visibility: "PUBLIC",
    },
  });
  return entity.id;
}

const createdUserIds: string[] = [];

async function createUser(): Promise<string> {
  const rawEmail = `test-${randomUUID()}@example.com`;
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

const STORYTELLER = {
  userId: "storyteller-user",
  role: "STORYTELLER",
} as const;

/** Every relationship a Storyteller sees (optionally for one entity). */
async function listAll(
  campaignId: string,
  entityId?: string,
): Promise<Relationship[]> {
  return repository.findVisiblePage({
    campaignId,
    viewer: STORYTELLER,
    entityId,
    limit: 500,
  });
}

afterEach(async () => {
  if (createdUserIds.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    createdUserIds.length = 0;
  }
  if (createdCampaignIds.length > 0) {
    await prisma.campaign.deleteMany({
      where: { id: { in: createdCampaignIds } },
    });
    createdCampaignIds.length = 0;
  }
});

describe("PrismaRelationshipRepository", () => {
  it("creates a relationship and finds it by id", async () => {
    const campaignId = await createCampaign();
    const sourceEntityId = await createEntity(campaignId);
    const targetEntityId = await createEntity(campaignId);
    const relationship = Relationship.create({
      campaignId,
      sourceEntityId,
      targetEntityId,
      type: "ALLY",
    });

    await repository.create(relationship);
    const found = await repository.findById(relationship.Id);

    expect(found).not.toBeNull();
    expect(found?.Id.equals(relationship.Id)).toBe(true);
    expect(found?.CampaignId).toBe(campaignId);
    expect(found?.Type).toBe("ALLY");
  });

  it("returns null when the relationship does not exist", async () => {
    const found = await repository.findById(RelationshipId.create());

    expect(found).toBeNull();
  });

  it("returns null for a soft-deleted relationship", async () => {
    const campaignId = await createCampaign();
    const a = await createEntity(campaignId);
    const b = await createEntity(campaignId);
    const relationship = Relationship.create({
      campaignId,
      sourceEntityId: a,
      targetEntityId: b,
      type: "ALLY",
    });
    await repository.create(relationship);
    relationship.delete();
    await repository.softDelete(relationship);

    const found = await repository.findById(relationship.Id);

    expect(found).toBeNull();
  });

  it("lists relationships for a campaign, excluding soft-deleted ones", async () => {
    const campaignId = await createCampaign();
    const a = await createEntity(campaignId);
    const b = await createEntity(campaignId);
    const c = await createEntity(campaignId);
    const kept = Relationship.create({
      campaignId,
      sourceEntityId: a,
      targetEntityId: b,
      type: "ALLY",
    });
    const deleted = Relationship.create({
      campaignId,
      sourceEntityId: a,
      targetEntityId: c,
      type: "ENEMY",
    });
    deleted.delete();
    await repository.create(kept);
    await repository.create(deleted);

    const relationships = await listAll(campaignId);

    expect(relationships.some((r) => r.Id.equals(kept.Id))).toBe(true);
    expect(relationships.some((r) => r.Id.equals(deleted.Id))).toBe(false);
  });

  it("finds relationships by entity, matching either source or target", async () => {
    const campaignId = await createCampaign();
    const a = await createEntity(campaignId);
    const b = await createEntity(campaignId);
    const c = await createEntity(campaignId);
    const asSource = Relationship.create({
      campaignId,
      sourceEntityId: a,
      targetEntityId: b,
      type: "MEMBER_OF",
    });
    const asTarget = Relationship.create({
      campaignId,
      sourceEntityId: c,
      targetEntityId: a,
      type: "OWNS",
    });
    const unrelated = Relationship.create({
      campaignId,
      sourceEntityId: b,
      targetEntityId: c,
      type: "PARENT",
    });
    await repository.create(asSource);
    await repository.create(asTarget);
    await repository.create(unrelated);

    const relationships = await listAll(campaignId, a);

    expect(relationships.map((r) => r.Id.toString()).sort()).toEqual(
      [asSource.Id.toString(), asTarget.Id.toString()].sort(),
    );
  });

  it("does not return relationships from a different campaign for the same entity id", async () => {
    const campaignId = await createCampaign();
    const otherCampaignId = await createCampaign();
    const a = await createEntity(campaignId);
    const b = await createEntity(campaignId);
    const relationship = Relationship.create({
      campaignId,
      sourceEntityId: a,
      targetEntityId: b,
      type: "MEMBER_OF",
    });
    await repository.create(relationship);

    const relationships = await listAll(otherCampaignId, a);

    expect(relationships).toEqual([]);
  });

  it("reports whether an edge already exists", async () => {
    const campaignId = await createCampaign();
    const a = await createEntity(campaignId);
    const b = await createEntity(campaignId);
    const relationship = Relationship.create({
      campaignId,
      sourceEntityId: a,
      targetEntityId: b,
      type: "CHILD",
    });
    await repository.create(relationship);

    await expect(
      repository.existsByEdge(campaignId, a, b, "CHILD"),
    ).resolves.toBe(true);
    await expect(
      repository.existsByEdge(campaignId, a, b, "ALLY"),
    ).resolves.toBe(false);
  });

  it("treats a type differing only in case as the same edge", async () => {
    const campaignId = await createCampaign();
    const a = await createEntity(campaignId);
    const b = await createEntity(campaignId);
    await repository.create(
      Relationship.create({
        campaignId,
        sourceEntityId: a,
        targetEntityId: b,
        type: "Ally",
      }),
    );

    await expect(
      repository.existsByEdge(campaignId, a, b, "ally"),
    ).resolves.toBe(true);
    // And the database agrees, for a caller that skipped the check (or raced
    // past it): the partial unique index is on LOWER(type).
    await expect(
      repository.create(
        Relationship.create({
          campaignId,
          sourceEntityId: a,
          targetEntityId: b,
          type: "ALLY",
        }),
      ),
    ).rejects.toThrow(
      "A relationship of this type already exists between these entities.",
    );
  });

  it("skips the excluded relationship when checking for a duplicate edge", async () => {
    const campaignId = await createCampaign();
    const a = await createEntity(campaignId);
    const b = await createEntity(campaignId);
    const relationship = Relationship.create({
      campaignId,
      sourceEntityId: a,
      targetEntityId: b,
      type: "ALLY",
    });
    await repository.create(relationship);

    await expect(
      repository.existsByEdge(campaignId, a, b, "ALLY"),
    ).resolves.toBe(true);
    // The row being edited must not count as its own duplicate, or an update
    // that leaves the edge where it is would be rejected by the row itself.
    await expect(
      repository.existsByEdge(campaignId, a, b, "ALLY", relationship.Id),
    ).resolves.toBe(false);
  });

  it("still finds a duplicate held by a different relationship", async () => {
    const campaignId = await createCampaign();
    const a = await createEntity(campaignId);
    const b = await createEntity(campaignId);
    const c = await createEntity(campaignId);
    const held = Relationship.create({
      campaignId,
      sourceEntityId: a,
      targetEntityId: b,
      type: "ALLY",
    });
    const editing = Relationship.create({
      campaignId,
      sourceEntityId: a,
      targetEntityId: c,
      type: "ALLY",
    });
    await repository.create(held);
    await repository.create(editing);

    await expect(
      repository.existsByEdge(campaignId, a, b, "ALLY", editing.Id),
    ).resolves.toBe(true);
  });

  it("maps a conflicting update to a validation error rather than a Prisma error", async () => {
    const campaignId = await createCampaign();
    const a = await createEntity(campaignId);
    const b = await createEntity(campaignId);
    await repository.create(
      Relationship.create({
        campaignId,
        sourceEntityId: a,
        targetEntityId: b,
        type: "ALLY",
      }),
    );
    const other = Relationship.create({
      campaignId,
      sourceEntityId: a,
      targetEntityId: b,
      type: "ENEMY",
    });
    await repository.create(other);

    // Renaming this one onto the slot the first already holds trips the
    // partial unique index; create() has always mapped that, update() used to
    // let the raw Prisma error escape.
    other.changeType("ALLY");

    await expect(repository.update(other)).rejects.toThrow(
      "A relationship of this type already exists between these entities.",
    );
  });

  it("ignores a soft-deleted edge, allowing the same edge to be recreated", async () => {
    const campaignId = await createCampaign();
    const a = await createEntity(campaignId);
    const b = await createEntity(campaignId);
    const relationship = Relationship.create({
      campaignId,
      sourceEntityId: a,
      targetEntityId: b,
      type: "ALLY",
    });
    await repository.create(relationship);
    relationship.delete();
    await repository.softDelete(relationship);

    await expect(
      repository.existsByEdge(campaignId, a, b, "ALLY"),
    ).resolves.toBe(false);

    const recreated = Relationship.create({
      campaignId,
      sourceEntityId: a,
      targetEntityId: b,
      type: "ALLY",
    });
    await expect(repository.create(recreated)).resolves.not.toThrow();
  });

  it("updates a relationship", async () => {
    const campaignId = await createCampaign();
    const a = await createEntity(campaignId);
    const b = await createEntity(campaignId);
    const relationship = Relationship.create({
      campaignId,
      sourceEntityId: a,
      targetEntityId: b,
      type: "ALLY",
    });
    await repository.create(relationship);

    relationship.changeType("ENEMY");
    relationship.changeDescription("Turned hostile");
    await repository.update(relationship);

    const found = await repository.findById(relationship.Id);
    expect(found?.Type).toBe("ENEMY");
    expect(found?.Description).toBe("Turned hostile");
  });

  it("excludes a soft-deleted relationship from findByCampaign", async () => {
    const campaignId = await createCampaign();
    const a = await createEntity(campaignId);
    const b = await createEntity(campaignId);
    const relationship = Relationship.create({
      campaignId,
      sourceEntityId: a,
      targetEntityId: b,
      type: "ALLY",
    });
    await repository.create(relationship);
    relationship.delete();
    await repository.softDelete(relationship);

    const relationships = await listAll(campaignId);

    expect(relationships.some((r) => r.Id.equals(relationship.Id))).toBe(false);
  });
});

describe("PrismaRelationshipRepository.findVisiblePage", () => {
  const BASE = Date.parse("2026-01-01T00:00:00.000Z");

  async function createEntityWith(
    campaignId: string,
    visibility: "PUBLIC" | "STORYTELLER" | "PRIVATE",
    ownerUserId?: string,
  ): Promise<string> {
    const entity = await prisma.entity.create({
      data: {
        id: randomUUID(),
        campaignId,
        ownerUserId: ownerUserId ?? null,
        isPlayerCharacter: ownerUserId !== undefined,
        type: "npc",
        category: "CHARACTER",
        hiddenFromGraph: false,
        name: `test-entity-${randomUUID()}`,
        visibility,
      },
    });
    return entity.id;
  }

  /** Bulk-seeds relationships with strictly increasing createdAt (index = age). */
  async function seed(
    campaignId: string,
    rows: Array<{
      source: string;
      target: string;
      visibility?: "PUBLIC" | "STORYTELLER" | "TARGETED";
      concealedEndpoint?: "SOURCE" | "TARGET";
    }>,
  ): Promise<string[]> {
    const ids = rows.map(() => randomUUID());
    await prisma.relationship.createMany({
      data: rows.map((row, i) => ({
        id: ids[i],
        campaignId,
        sourceEntityId: row.source,
        targetEntityId: row.target,
        type: `T${i}`,
        visibility: row.visibility ?? "PUBLIC",
        concealedEndpoint: row.concealedEndpoint ?? null,
        createdAt: new Date(BASE + i * 1000),
      })),
    });
    return ids;
  }

  async function drain(
    campaignId: string,
    viewer: { userId: string; role: "PLAYER" | "OBSERVER" | "STORYTELLER" },
    limit: number,
    entityId?: string,
  ): Promise<string[]> {
    const out: string[] = [];
    let afterId: string | undefined;
    for (let guard = 0; guard < 50; guard += 1) {
      const page = await repository.findVisiblePage({
        campaignId,
        viewer,
        entityId,
        limit,
        afterId,
      });
      out.push(...page.map((r) => r.Id.toString()));
      if (page.length < limit) {
        return out;
      }
      afterId = page[page.length - 1].Id.toString();
    }
    throw new Error("did not terminate");
  }

  it("does not drop the newest relationships of a campaign with more than 500", async () => {
    const campaignId = await createCampaign();
    const a = await createEntity(campaignId);
    const b = await createEntity(campaignId);
    const ids = await seed(
      campaignId,
      Array.from({ length: 620 }, () => ({ source: a, target: b })),
    );

    const first = await repository.findVisiblePage({
      campaignId,
      viewer: STORYTELLER,
      limit: 500,
    });
    expect(first).toHaveLength(500);

    expect(await drain(campaignId, STORYTELLER, 500)).toEqual(ids);
  });

  it("does not let hidden relationships eat a Player's page", async () => {
    const campaignId = await createCampaign();
    const player = await createUser();
    const a = await createEntity(campaignId);
    const b = await createEntity(campaignId);
    const ids = await seed(campaignId, [
      ...Array.from({ length: 450 }, () => ({
        source: a,
        target: b,
        visibility: "STORYTELLER" as const,
      })),
      ...Array.from({ length: 120 }, () => ({ source: a, target: b })),
    ]);

    const page = await repository.findVisiblePage({
      campaignId,
      viewer: { userId: player, role: "PLAYER" },
      limit: 500,
    });

    expect(page.map((r) => r.Id.toString())).toEqual(ids.slice(450));
  });

  it("keeps relationships to entities past the 500th visible to a Player (no truncated roster)", async () => {
    const campaignId = await createCampaign();
    const player = await createUser();
    const hub = await createEntity(campaignId);
    // 520 public entities, oldest first, so the last ones sit past any
    // 500-row roster; each is the target of one relationship.
    const targets: string[] = [];
    for (let i = 0; i < 520; i += 1) {
      targets.push(randomUUID());
    }
    await prisma.entity.createMany({
      data: targets.map((id, i) => ({
        id,
        campaignId,
        type: "npc",
        category: "CHARACTER" as const,
        hiddenFromGraph: false,
        name: `bulk-${i}`,
        visibility: "PUBLIC" as const,
        createdAt: new Date(BASE + i * 1000),
      })),
    });
    const ids = await seed(
      campaignId,
      targets.map((target) => ({ source: hub, target })),
    );

    const got = await drain(
      campaignId,
      { userId: player, role: "PLAYER" },
      500,
    );

    expect(got).toEqual(ids);
    // Seeds 520 rows: well past the 5s default on a loaded database.
  }, 30_000);

  it("applies both halves of the rule: own level and each endpoint", async () => {
    const campaignId = await createCampaign();
    const player = await createUser();
    const other = await createUser();
    const pub = await createEntity(campaignId);
    const pub2 = await createEntity(campaignId);
    const hidden = await createEntityWith(campaignId, "STORYTELLER");
    const ownPc = await createEntityWith(campaignId, "STORYTELLER", player);
    const ids = await seed(campaignId, [
      { source: pub, target: pub2 }, // 0 visible
      { source: pub, target: hidden }, // 1 hidden endpoint
      { source: pub, target: ownPc }, // 2 own PC endpoint -> visible
      { source: pub, target: pub2, visibility: "STORYTELLER" }, // 3 own level
      { source: pub, target: pub2, visibility: "TARGETED" }, // 4 targeted at other
      { source: pub, target: pub2, visibility: "TARGETED" }, // 5 targeted at player
      { source: pub, target: hidden, concealedEndpoint: "TARGET" }, // 6 concealed -> visible
      { source: pub, target: hidden, concealedEndpoint: "SOURCE" }, // 7 real target hidden
    ]);
    await prisma.relationshipRecipient.create({
      data: { relationshipId: ids[4], userId: other },
    });
    await prisma.relationshipRecipient.create({
      data: { relationshipId: ids[5], userId: player },
    });

    const asPlayer = await drain(
      campaignId,
      { userId: player, role: "PLAYER" },
      500,
    );
    expect(asPlayer).toEqual([ids[0], ids[2], ids[5], ids[6]]);

    const asObserver = await drain(
      campaignId,
      { userId: other, role: "OBSERVER" },
      500,
    );
    expect(asObserver).toEqual([ids[0], ids[4], ids[6]]);

    expect(await drain(campaignId, STORYTELLER, 500)).toEqual(ids);
  });

  it("scopes to an entity at either end, with the cursor", async () => {
    const campaignId = await createCampaign();
    const a = await createEntity(campaignId);
    const b = await createEntity(campaignId);
    const c = await createEntity(campaignId);
    const ids = await seed(campaignId, [
      { source: a, target: b },
      { source: b, target: c },
      { source: c, target: a },
      { source: a, target: c },
    ]);

    expect(await drain(campaignId, STORYTELLER, 1, a)).toEqual([
      ids[0],
      ids[2],
      ids[3],
    ]);
  });

  it("does not match a Player's entity filter on a concealed side", async () => {
    const campaignId = await createCampaign();
    const player = await createUser();
    const x = await createEntity(campaignId);
    const a = await createEntity(campaignId);
    const ids = await seed(campaignId, [
      { source: x, target: a, concealedEndpoint: "TARGET" }, // a is the secret
      { source: a, target: x, concealedEndpoint: "TARGET" }, // a in the open
    ]);
    const asPlayer = { userId: player, role: "PLAYER" as const };

    // Asking about `a` must not return the edge whose hidden side is `a`.
    expect(await drain(campaignId, asPlayer, 500, a)).toEqual([ids[1]]);
    // And symmetrically for `x`, the hidden side of the second edge.
    expect(await drain(campaignId, asPlayer, 500, x)).toEqual([ids[0]]);
    // The Storyteller sees through concealment.
    expect(await drain(campaignId, STORYTELLER, 500, a)).toEqual(ids);
  });

  it("pages stably across relationships sharing one createdAt", async () => {
    const campaignId = await createCampaign();
    const a = await createEntity(campaignId);
    const b = await createEntity(campaignId);
    const ids = Array.from({ length: 25 }, () => randomUUID());
    await prisma.relationship.createMany({
      data: ids.map((id, i) => ({
        id,
        campaignId,
        sourceEntityId: a,
        targetEntityId: b,
        type: `tie-${i}`,
        createdAt: new Date(BASE),
      })),
    });

    const got = await drain(campaignId, STORYTELLER, 7);

    expect(got).toHaveLength(25);
    expect(new Set(got).size).toBe(25);
  });

  it("rejects a cursor that is not a relationship of the campaign", async () => {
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

  describe("encoded (createdAt, id) cursor", () => {
    const cursorOf = (relationship: Relationship) =>
      RelationshipPageCursor.encode({
        createdAt: relationship.CreatedAt,
        id: relationship.Id.toString(),
      });

    it("drains a list sharing one createdAt without repeats or gaps", async () => {
      const campaignId = await createCampaign();
      const a = await createEntity(campaignId);
      const b = await createEntity(campaignId);
      const ids = Array.from({ length: 13 }, () => randomUUID());
      await prisma.relationship.createMany({
        data: ids.map((id, i) => ({
          id,
          campaignId,
          sourceEntityId: a,
          targetEntityId: b,
          type: `tie-${i}`,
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
        got.push(...page.map((r) => r.Id.toString()));
        if (page.length < 5) break;
        afterId = cursorOf(page[page.length - 1]);
      }

      expect(got).toEqual([...ids].sort());
    });

    // The Storyteller hides an endpoint of the edge a Player's page ended on,
    // which hides the edge: the bare-id cursor is now refused, the encoded
    // one carries on.
    it("keeps paging after the cursor edge is hidden from the viewer", async () => {
      const campaignId = await createCampaign();
      const player = await createUser();
      const viewer = { userId: player, role: "PLAYER" as const };
      const a = await createEntityWith(campaignId, "PUBLIC");
      const b = await createEntityWith(campaignId, "PUBLIC");
      const c = await createEntityWith(campaignId, "PUBLIC");
      const ids = await seed(campaignId, [
        { source: a, target: c },
        { source: a, target: b },
        { source: a, target: b },
      ]);
      const [first] = await repository.findVisiblePage({
        campaignId,
        viewer,
        limit: 1,
      });
      await prisma.entity.update({
        where: { id: c },
        data: { visibility: "STORYTELLER" },
      });

      await expect(
        repository.findVisiblePage({
          campaignId,
          viewer,
          limit: 10,
          afterId: first.Id.toString(),
        }),
      ).rejects.toThrow(/cursor/i);
      const page = await repository.findVisiblePage({
        campaignId,
        viewer,
        limit: 10,
        afterId: cursorOf(first),
      });

      expect(page.map((r) => r.Id.toString())).toEqual([ids[1], ids[2]]);
    });

    it("answers a hidden edge's position exactly like an empty one", async () => {
      const campaignId = await createCampaign();
      const player = await createUser();
      const viewer = { userId: player, role: "PLAYER" as const };
      const a = await createEntityWith(campaignId, "PUBLIC");
      const b = await createEntityWith(campaignId, "PUBLIC");
      const [, hidden, after] = await seed(campaignId, [
        { source: a, target: b },
        { source: a, target: b, visibility: "STORYTELLER" },
        { source: a, target: b },
      ]);
      const at = new Date(BASE + 1000);

      const viaHidden = await repository.findVisiblePage({
        campaignId,
        viewer,
        limit: 10,
        afterId: RelationshipPageCursor.encode({ createdAt: at, id: hidden }),
      });
      const viaNothing = await repository.findVisiblePage({
        campaignId,
        viewer,
        limit: 10,
        afterId: RelationshipPageCursor.encode({
          createdAt: at,
          id: randomUUID(),
        }),
      });

      expect(viaHidden.map((r) => r.Id.toString())).toEqual([after]);
      expect(viaNothing.map((r) => r.Id.toString())).toEqual([after]);
    });
  });
});

describe("PrismaRelationshipRepository stale writes", () => {
  it("does not revive an edge an endpoint's delete cascade removed", async () => {
    const campaignId = await createCampaign();
    const sourceEntityId = await createEntity(campaignId);
    const targetEntityId = await createEntity(campaignId);
    const relationship = Relationship.create({
      campaignId,
      sourceEntityId,
      targetEntityId,
      type: "ALLY",
    });
    await repository.create(relationship);

    const stale = (await repository.findById(relationship.Id))!;
    // The target entity is deleted; its cascade soft-deletes the edge.
    await repository.deleteByEntity(targetEntityId);

    stale.changeDescription("edited after the cascade");
    await expect(repository.update(stale)).rejects.toThrow(
      "Relationship not found.",
    );
    expect(await repository.findById(relationship.Id)).toBeNull();
  });

  it("does not put back a visibility changed after the edit read it", async () => {
    const campaignId = await createCampaign();
    const sourceEntityId = await createEntity(campaignId);
    const targetEntityId = await createEntity(campaignId);
    const relationship = Relationship.create({
      campaignId,
      sourceEntityId,
      targetEntityId,
      type: "ALLY",
    });
    await repository.create(relationship);

    const descriptionEdit = (await repository.findById(relationship.Id))!;
    const hiding = (await repository.findById(relationship.Id))!;
    hiding.changeVisibility("STORYTELLER" as never);
    await repository.update(hiding);
    descriptionEdit.changeDescription("they met in Harrow");
    await repository.update(descriptionEdit);

    const found = await repository.findById(relationship.Id);
    expect(found?.Visibility).toBe("STORYTELLER");
    expect(found?.Description).toBe("they met in Harrow");
  });
  it("writes both endpoints together, so repointing opposite ends can't store a self-edge", async () => {
    const campaignId = await createCampaign();
    const source = await createEntity(campaignId);
    const target = await createEntity(campaignId);
    const other = await createEntity(campaignId);
    const relationship = Relationship.create({
      campaignId,
      sourceEntityId: source,
      targetEntityId: target,
      type: "ALLY",
    });
    await repository.create(relationship);

    // Each request moves one end onto `other`, and each passed the
    // self-relationship check against its own read.
    const movesSource = (await repository.findById(relationship.Id))!;
    const movesTarget = (await repository.findById(relationship.Id))!;
    movesSource.repoint(other, target);
    await repository.update(movesSource);
    movesTarget.repoint(source, other);
    await repository.update(movesTarget);

    // The last writer's pair wins whole; an edge from `other` to `other`
    // would have failed every relationship read in the campaign.
    const found = await repository.findById(relationship.Id);
    expect(found?.SourceEntityId).toBe(source);
    expect(found?.TargetEntityId).toBe(other);
  });

  it("writes visibility and recipients together", async () => {
    const campaignId = await createCampaign();
    const sourceEntityId = await createEntity(campaignId);
    const targetEntityId = await createEntity(campaignId);
    const alice = await createUser();
    const bob = await createUser();
    // Recipients are locked as members when written (lockCampaignMembers).
    await prisma.campaignMember.createMany({
      data: [alice, bob].map((userId) => ({
        campaignId,
        userId,
        role: "PLAYER" as const,
      })),
    });
    const relationship = Relationship.create({
      campaignId,
      sourceEntityId,
      targetEntityId,
      type: "ALLY",
      visibility: "TARGETED" as never,
      recipientIds: [UserId.fromString(alice)],
    });
    await repository.create(relationship);

    const addsBob = (await repository.findById(relationship.Id))!;
    const makesPublic = (await repository.findById(relationship.Id))!;
    makesPublic.changeVisibility("PUBLIC" as never);
    await repository.update(makesPublic);
    addsBob.changeVisibility("TARGETED" as never, [
      UserId.fromString(alice),
      UserId.fromString(bob),
    ]);
    await repository.update(addsBob);

    const found = await repository.findById(relationship.Id);
    expect(found?.Visibility).toBe("TARGETED");
    expect(found?.RecipientIds).toHaveLength(2);
  });

  it("refuses a self-edge at the database even if a write path missed it", async () => {
    const campaignId = await createCampaign();
    const sourceEntityId = await createEntity(campaignId);
    const targetEntityId = await createEntity(campaignId);
    const relationship = Relationship.create({
      campaignId,
      sourceEntityId,
      targetEntityId,
      type: "ALLY",
    });
    await repository.create(relationship);

    await expect(
      prisma.relationship.update({
        where: { id: relationship.Id.toString() },
        data: { targetEntityId: sourceEntityId },
      }),
    ).rejects.toThrow();
  });
});

describe("PrismaRelationshipRepository recipients and membership", () => {
  it("refuses a TARGETED edge addressed to someone who is no longer a member", async () => {
    const campaignId = await createCampaign();
    const sourceEntityId = await createEntity(campaignId);
    const targetEntityId = await createEntity(campaignId);
    const leaver = await createUser();
    await prisma.campaignMember.create({
      data: { campaignId, userId: leaver, role: "PLAYER" },
    });
    const relationship = Relationship.create({
      campaignId,
      sourceEntityId,
      targetEntityId,
      type: "ALLY",
      visibility: "TARGETED" as never,
      recipientIds: [UserId.fromString(leaver)],
    });
    // The service checked membership already; the member is removed before
    // the write lands.
    await prisma.campaignMember.delete({
      where: { campaignId_userId: { campaignId, userId: leaver } },
    });

    await expect(repository.create(relationship)).rejects.toThrow(
      "All relationship recipients must be members of the campaign.",
    );
    expect(
      await prisma.relationship.count({
        where: { id: relationship.Id.toString() },
      }),
    ).toBe(0);
  });
});
