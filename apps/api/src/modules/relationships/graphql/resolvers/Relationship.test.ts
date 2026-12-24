import { describe, expect, it, vi } from "vitest";
import {
  CampaignMember,
  Entity as DomainEntity,
  EntityCategory,
  EntityVisibility,
  Relationship as DomainRelationship,
  RelationshipEndpoint,
  RelationshipPageCursor,
  User,
} from "@campaignos/domain";
import { Relationship } from "./Relationship";
import type { GraphQLContext } from "../../../../graphql/context";
import { RequestCache } from "../../../../graphql/requestCache";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";
import type { EntityService } from "../../../entities/application/EntityService";

const authenticatedUser = User.create({
  email: "user@example.com",
  password: "hashed-password-placeholder",
});

const sourceEntity = DomainEntity.create({
  campaignId: "campaign-1",
  type: "NPC",
  category: EntityCategory.CHARACTER,
  name: "Source",
  visibility: EntityVisibility.PUBLIC,
});

const targetEntity = DomainEntity.create({
  campaignId: "campaign-1",
  type: "NPC",
  category: EntityCategory.CHARACTER,
  name: "Target",
  visibility: EntityVisibility.PUBLIC,
});

function makeContext(
  role: "PLAYER" | "STORYTELLER",
  findEntity: EntityService["findEntity"] = vi.fn(),
): GraphQLContext {
  const campaignMemberService = {
    getMembership: vi.fn().mockResolvedValue(
      CampaignMember.create({
        campaignId: "campaign-1",
        userId: authenticatedUser.Id,
        role,
      }),
    ),
  } as unknown as CampaignMemberService;

  return {
    campaignMemberService,
    requestCache: new RequestCache(
      { findEntity } as unknown as EntityService,
      campaignMemberService,
    ),
    currentUser: authenticatedUser,
  } as GraphQLContext;
}

function makeRelationship(
  concealedEndpoint: RelationshipEndpoint | null,
): DomainRelationship {
  return DomainRelationship.create({
    campaignId: "campaign-1",
    sourceEntityId: "entity-1",
    targetEntityId: "entity-2",
    type: "BLACKMAILS",
    concealedEndpoint,
  });
}

describe("Relationship.sourceEntityId / targetEntityId redaction", () => {
  it("returns both real ids to a Storyteller regardless of concealment", async () => {
    const relationship = makeRelationship(RelationshipEndpoint.TARGET);
    const context = makeContext("STORYTELLER");

    await expect(
      Relationship.sourceEntityId(relationship, {}, context),
    ).resolves.toBe("entity-1");
    await expect(
      Relationship.targetEntityId(relationship, {}, context),
    ).resolves.toBe("entity-2");
  });

  it("nulls out the concealed side for a Player, keeps the other real", async () => {
    const relationship = makeRelationship(RelationshipEndpoint.TARGET);
    const context = makeContext("PLAYER");

    await expect(
      Relationship.sourceEntityId(relationship, {}, context),
    ).resolves.toBe("entity-1");
    await expect(
      Relationship.targetEntityId(relationship, {}, context),
    ).resolves.toBeNull();
  });

  it("nulls out the source instead when that's the concealed side", async () => {
    const relationship = makeRelationship(RelationshipEndpoint.SOURCE);
    const context = makeContext("PLAYER");

    await expect(
      Relationship.sourceEntityId(relationship, {}, context),
    ).resolves.toBeNull();
    await expect(
      Relationship.targetEntityId(relationship, {}, context),
    ).resolves.toBe("entity-2");
  });

  it("returns both real ids to a Player when nothing is concealed", async () => {
    const relationship = makeRelationship(null);
    const context = makeContext("PLAYER");

    await expect(
      Relationship.sourceEntityId(relationship, {}, context),
    ).resolves.toBe("entity-1");
    await expect(
      Relationship.targetEntityId(relationship, {}, context),
    ).resolves.toBe("entity-2");
  });
});

describe("Relationship.sourceEntity / targetEntity", () => {
  function makeFindEntity() {
    return vi.fn().mockImplementation((id: string) => {
      if (id === "entity-1") return Promise.resolve(sourceEntity);
      if (id === "entity-2") return Promise.resolve(targetEntity);
      return Promise.resolve(null);
    });
  }

  it("resolves both real entities to a Storyteller regardless of concealment", async () => {
    const relationship = makeRelationship(RelationshipEndpoint.TARGET);
    const findEntity = makeFindEntity();
    const context = makeContext("STORYTELLER", findEntity);

    await expect(
      Relationship.sourceEntity(relationship, {}, context),
    ).resolves.toBe(sourceEntity);
    await expect(
      Relationship.targetEntity(relationship, {}, context),
    ).resolves.toBe(targetEntity);
  });

  it("nulls out the concealed side's entity for a Player without looking it up", async () => {
    const relationship = makeRelationship(RelationshipEndpoint.TARGET);
    const findEntity = makeFindEntity();
    const context = makeContext("PLAYER", findEntity);

    await expect(
      Relationship.sourceEntity(relationship, {}, context),
    ).resolves.toBe(sourceEntity);
    await expect(
      Relationship.targetEntity(relationship, {}, context),
    ).resolves.toBeNull();
    expect(findEntity).not.toHaveBeenCalledWith("entity-2");
  });

  it("nulls out the source entity instead when that's the concealed side", async () => {
    const relationship = makeRelationship(RelationshipEndpoint.SOURCE);
    const findEntity = makeFindEntity();
    const context = makeContext("PLAYER", findEntity);

    await expect(
      Relationship.sourceEntity(relationship, {}, context),
    ).resolves.toBeNull();
    await expect(
      Relationship.targetEntity(relationship, {}, context),
    ).resolves.toBe(targetEntity);
  });

  it("resolves both real entities to a Player when nothing is concealed", async () => {
    const relationship = makeRelationship(null);
    const findEntity = makeFindEntity();
    const context = makeContext("PLAYER", findEntity);

    await expect(
      Relationship.sourceEntity(relationship, {}, context),
    ).resolves.toBe(sourceEntity);
    await expect(
      Relationship.targetEntity(relationship, {}, context),
    ).resolves.toBe(targetEntity);
  });
});

describe("Relationship.concealedEndpoint", () => {
  it("always passes the field through, never redacted", () => {
    const relationship = makeRelationship(RelationshipEndpoint.SOURCE);

    expect(Relationship.concealedEndpoint(relationship)).toBe(
      RelationshipEndpoint.SOURCE,
    );
  });

  it("is null when fully revealed", () => {
    const relationship = makeRelationship(null);

    expect(Relationship.concealedEndpoint(relationship)).toBeNull();
  });
});

describe("Relationship.pageCursor", () => {
  it("encodes the edge's own (createdAt, id) position, no lookup needed", () => {
    const relationship = makeRelationship(null);

    expect(
      RelationshipPageCursor.tryDecode(Relationship.pageCursor(relationship)),
    ).toEqual({
      createdAt: relationship.CreatedAt,
      id: relationship.Id.toString(),
    });
  });
});
