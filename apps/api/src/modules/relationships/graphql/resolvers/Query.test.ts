import { describe, expect, it, vi } from "vitest";
import {
  CampaignMember,
  Entity,
  EntityVisibility,
  NotFoundError,
  Relationship,
  RelationshipEndpoint,
  User,
  canViewEntity,
  CampaignRole,
} from "@campaignos/domain";
import { Query } from "./Query";
import type { GraphQLContext } from "../../../../graphql/context";
import { RequestCache } from "../../../../graphql/requestCache";
import type { RelationshipService } from "../../application/RelationshipService";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";
import type { EntityService } from "../../../entities/application/EntityService";

function makeRelationshipService(): RelationshipService {
  return {
    createRelationship: vi.fn(),
    updateRelationship: vi.fn(),
    deleteRelationship: vi.fn(),
    getRelationship: vi.fn(),
    listVisibleRelationships: vi.fn(),
  } as unknown as RelationshipService;
}

function makeCampaignMemberService(): CampaignMemberService {
  return { getMembership: vi.fn() } as unknown as CampaignMemberService;
}

/** Fake of EntityService.listVisibleEntityIds over in-memory fixtures. */
function visibleIdsOf(entities: Entity[]) {
  return async (
    _campaignId: string,
    viewer: { userId: string; role: CampaignRole },
  ) =>
    new Set(
      entities
        .filter((entity) => canViewEntity(entity, viewer.role, viewer.userId))
        .map((entity) => entity.Id.toString()),
    );
}

// A relationship inherits visibility from the entities it connects, so the
// resolver needs the campaign's entity roster to decide what a player sees.
// findEntity backs the entity-scoped participation-oracle guard, which looks
// up the *supplied* entityId's own visibility before any relationship lookup.
function makeEntityService(
  entities: Entity[] = defaultEntities(),
): EntityService {
  return {
    listVisibleEntityIds: vi.fn(visibleIdsOf(entities)),
    findEntity: vi
      .fn()
      .mockImplementation(
        async (id: string) =>
          entities.find((entity) => entity.Id.toString() === id) ?? null,
      ),
  } as unknown as EntityService;
}

function makeEntity(id: string, visibility: EntityVisibility): Entity {
  const entity = Entity.create({
    campaignId: "campaign-1",
    type: "Character",
    category: "CHARACTER",
    name: `Entity ${id}`,
    visibility,
  });
  // The fixtures below are keyed by the ids the Relationship fixtures use.
  Object.defineProperty(entity, "Id", {
    value: { toString: () => id },
    configurable: true,
  });
  return entity;
}

function defaultEntities(): Entity[] {
  return [
    makeEntity("entity-1", EntityVisibility.PUBLIC),
    makeEntity("entity-2", EntityVisibility.PUBLIC),
  ];
}

function makeContext(
  relationshipService: RelationshipService,
  campaignMemberService: CampaignMemberService,
  currentUser: User | null,
  entityService: EntityService = makeEntityService(),
): GraphQLContext {
  return {
    relationshipService,
    campaignMemberService,
    entityService,
    requestCache: new RequestCache(entityService, campaignMemberService),
    currentUser,
  } as GraphQLContext;
}

const loggedOutUser = null;
const authenticatedUser = User.create({
  email: "user@example.com",
  password: "hashed-password-placeholder",
});

const membership = CampaignMember.create({
  campaignId: "campaign-1",
  userId: authenticatedUser.Id,
  role: "PLAYER",
});

const relationship = Relationship.create({
  campaignId: "campaign-1",
  sourceEntityId: "entity-1",
  targetEntityId: "entity-2",
  type: "ALLY",
});

describe("relationships Query.relationship", () => {
  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const relationshipService = makeRelationshipService();
    const campaignMemberService = makeCampaignMemberService();
    const context = makeContext(
      relationshipService,
      campaignMemberService,
      loggedOutUser,
    );

    await expect(
      Query.relationship(undefined, { id: "relationship-1" }, context),
    ).rejects.toMatchObject({
      extensions: { code: "UNAUTHENTICATED" },
    });
    expect(relationshipService.getRelationship).not.toHaveBeenCalled();
  });

  it("rejects with FORBIDDEN when not a member of the relationship's campaign", async () => {
    const relationshipService = makeRelationshipService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(relationshipService.getRelationship).mockResolvedValue(
      relationship,
    );
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
    const context = makeContext(
      relationshipService,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Query.relationship(undefined, { id: "relationship-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
  });

  it("returns the relationship when the user is a campaign member", async () => {
    const relationshipService = makeRelationshipService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(relationshipService.getRelationship).mockResolvedValue(
      relationship,
    );
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    const context = makeContext(
      relationshipService,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Query.relationship(
      undefined,
      { id: "relationship-1" },
      context,
    );

    expect(relationshipService.getRelationship).toHaveBeenCalledWith(
      "relationship-1",
    );
    expect(result).toBe(relationship);
  });

  it("translates domain errors into GraphQL errors", async () => {
    const relationshipService = makeRelationshipService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(relationshipService.getRelationship).mockRejectedValue(
      new NotFoundError("Relationship not found"),
    );
    const context = makeContext(
      relationshipService,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Query.relationship(undefined, { id: "missing" }, context),
    ).rejects.toMatchObject({ extensions: { code: "NOT_FOUND" } });
  });
});

const viewer = (role: string) => ({
  userId: authenticatedUser.Id.toString(),
  role,
});

function setupRole(
  role: "PLAYER" | "OBSERVER" | "STORYTELLER",
  entities?: Entity[],
) {
  const relationshipService = makeRelationshipService();
  const campaignMemberService = makeCampaignMemberService();
  vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
    CampaignMember.create({
      campaignId: "campaign-1",
      userId: authenticatedUser.Id,
      role,
    }),
  );
  vi.mocked(relationshipService.listVisibleRelationships).mockResolvedValue([
    relationship,
  ]);
  const context = makeContext(
    relationshipService,
    campaignMemberService,
    authenticatedUser,
    makeEntityService(entities),
  );
  return { relationshipService, context };
}

describe("relationships Query.relationships", () => {
  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const relationshipService = makeRelationshipService();
    const campaignMemberService = makeCampaignMemberService();
    const context = makeContext(
      relationshipService,
      campaignMemberService,
      loggedOutUser,
    );

    await expect(
      Query.relationships(undefined, { campaignId: "campaign-1" }, context),
    ).rejects.toMatchObject({
      extensions: { code: "UNAUTHENTICATED" },
    });
    expect(relationshipService.listVisibleRelationships).not.toHaveBeenCalled();
  });

  it("rejects with FORBIDDEN when not a campaign member", async () => {
    const relationshipService = makeRelationshipService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
    const context = makeContext(
      relationshipService,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Query.relationships(undefined, { campaignId: "campaign-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(relationshipService.listVisibleRelationships).not.toHaveBeenCalled();
  });

  it("asks the service for the viewer's page without an entity scope", async () => {
    const { relationshipService, context } = setupRole("PLAYER");

    const result = await Query.relationships(
      undefined,
      { campaignId: "campaign-1" },
      context,
    );

    expect(relationshipService.listVisibleRelationships).toHaveBeenCalledWith(
      "campaign-1",
      viewer("PLAYER"),
      { limit: 500, afterId: undefined, entityId: undefined },
    );
    expect(result).toEqual([relationship]);
  });

  it("scopes the page to the entity when entityId is given", async () => {
    const { relationshipService, context } = setupRole("PLAYER");

    const result = await Query.relationships(
      undefined,
      { campaignId: "campaign-1", entityId: "entity-1" },
      context,
    );

    expect(relationshipService.listVisibleRelationships).toHaveBeenCalledWith(
      "campaign-1",
      viewer("PLAYER"),
      { limit: 500, afterId: undefined, entityId: "entity-1" },
    );
    expect(result).toEqual([relationship]);
  });

  it("returns the service's page untouched (visibility is applied in the query, not after it)", async () => {
    // Filtering after the page limit is the bug this guards against: even
    // with a roster that hides an endpoint, the resolver must not drop rows,
    // so that a short page can only mean the end of the list.
    const { context } = setupRole("PLAYER", [
      makeEntity("entity-1", EntityVisibility.PUBLIC),
      makeEntity("entity-2", EntityVisibility.STORYTELLER),
    ]);

    const result = await Query.relationships(
      undefined,
      { campaignId: "campaign-1" },
      context,
    );

    expect(result).toEqual([relationship]);
  });

  it("passes first/after through and clamps the page size to the hard bound", async () => {
    const { relationshipService, context } = setupRole("STORYTELLER");

    await Query.relationships(
      undefined,
      { campaignId: "campaign-1", first: 20, after: "r-9" },
      context,
    );
    await Query.relationships(
      undefined,
      { campaignId: "campaign-1", first: 100000 },
      context,
    );

    expect(
      relationshipService.listVisibleRelationships,
    ).toHaveBeenNthCalledWith(1, "campaign-1", viewer("STORYTELLER"), {
      limit: 20,
      afterId: "r-9",
      entityId: undefined,
    });
    expect(
      relationshipService.listVisibleRelationships,
    ).toHaveBeenNthCalledWith(2, "campaign-1", viewer("STORYTELLER"), {
      limit: 500,
      afterId: undefined,
      entityId: undefined,
    });
  });
});

describe("relationship visibility derives from its endpoints", () => {
  it("rejects fetching a hidden relationship by id", async () => {
    const { relationshipService, context } = setupRole("PLAYER", [
      makeEntity("entity-1", EntityVisibility.PUBLIC),
      makeEntity("entity-2", EntityVisibility.STORYTELLER),
    ]);
    vi.mocked(relationshipService.getRelationship).mockResolvedValue(
      relationship,
    );

    await expect(
      Query.relationship(undefined, { id: "relationship-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "NOT_FOUND" } });
  });

  it("returns a relationship whose endpoints the player can see", async () => {
    const { relationshipService, context } = setupRole("PLAYER");
    vi.mocked(relationshipService.getRelationship).mockResolvedValue(
      relationship,
    );

    await expect(
      Query.relationship(undefined, { id: "relationship-1" }, context),
    ).resolves.toBe(relationship);
  });
});

describe("entity-scoped list does not leak a hidden entity's participation", () => {
  const concealedTargetRelationship = Relationship.create({
    campaignId: "campaign-1",
    sourceEntityId: "entity-1",
    targetEntityId: "entity-2",
    type: "BLACKMAILS",
    concealedEndpoint: RelationshipEndpoint.TARGET,
  });

  // entity-2 is STORYTELLER-only and is the concealed side, so the row itself
  // stays visible campaign-wide (with that side blanked out). The leak the
  // guard closes: a player who happens to hold entity-2's id could otherwise
  // scope the query to it and - because the concealed endpoint survives the
  // endpoint rule - confirm the hidden entity participates.
  const roster = [
    makeEntity("entity-1", EntityVisibility.PUBLIC),
    makeEntity("entity-2", EntityVisibility.STORYTELLER),
  ];

  function setup(role: "PLAYER" | "OBSERVER" | "STORYTELLER") {
    const { relationshipService, context } = setupRole(role, roster);
    vi.mocked(relationshipService.listVisibleRelationships).mockResolvedValue([
      concealedTargetRelationship,
    ]);
    return { relationshipService, context };
  }

  it("returns empty for a player scoping to an entity they cannot see, without hitting the lookup", async () => {
    const { relationshipService, context } = setup("PLAYER");

    const result = await Query.relationships(
      undefined,
      { campaignId: "campaign-1", entityId: "entity-2" },
      context,
    );

    expect(result).toEqual([]);
    // Gated before the endpoint rule could confirm participation.
    expect(relationshipService.listVisibleRelationships).not.toHaveBeenCalled();
  });

  it("returns empty for an observer too", async () => {
    const { relationshipService, context } = setup("OBSERVER");

    const result = await Query.relationships(
      undefined,
      { campaignId: "campaign-1", entityId: "entity-2" },
      context,
    );

    expect(result).toEqual([]);
    expect(relationshipService.listVisibleRelationships).not.toHaveBeenCalled();
  });

  it("still serves a player scoping to an entity they can see", async () => {
    const { relationshipService, context } = setup("PLAYER");

    const result = await Query.relationships(
      undefined,
      { campaignId: "campaign-1", entityId: "entity-1" },
      context,
    );

    // entity-1 is public, so the guard passes and the concealed-target row
    // is served (its hidden side is concealed).
    expect(relationshipService.listVisibleRelationships).toHaveBeenCalledWith(
      "campaign-1",
      viewer("PLAYER"),
      { limit: 500, afterId: undefined, entityId: "entity-1" },
    );
    expect(result).toEqual([concealedTargetRelationship]);
  });

  it("returns empty when the scoped entity does not exist", async () => {
    const { relationshipService, context } = setup("PLAYER");

    const result = await Query.relationships(
      undefined,
      { campaignId: "campaign-1", entityId: "missing" },
      context,
    );

    expect(result).toEqual([]);
    expect(relationshipService.listVisibleRelationships).not.toHaveBeenCalled();
  });

  it("leaves Storyteller entity-scoped lookups unchanged, without an entity check", async () => {
    const { relationshipService, context } = setup("STORYTELLER");

    const result = await Query.relationships(
      undefined,
      { campaignId: "campaign-1", entityId: "entity-2" },
      context,
    );

    expect(relationshipService.listVisibleRelationships).toHaveBeenCalledWith(
      "campaign-1",
      viewer("STORYTELLER"),
      { limit: 500, afterId: undefined, entityId: "entity-2" },
    );
    expect(result).toEqual([concealedTargetRelationship]);
    // Storyteller sees every entity, so the guard never loads the entity.
    expect(context.entityService.findEntity).not.toHaveBeenCalled();
  });
});

/**
 * Aliased root-list reads: each alias is its own resolver call. Memoized per
 * (campaign, viewer, entity scope, page) in the request cache - see
 * requestCache.listNotes.
 */
describe("relationships Query.relationships memoization", () => {
  it("reads the campaign's relationships once however many times it is selected", async () => {
    const { relationshipService, context } = setupRole("PLAYER");

    await Promise.all(
      Array.from({ length: 50 }, () =>
        Query.relationships(undefined, { campaignId: "campaign-1" }, context),
      ),
    );

    expect(relationshipService.listVisibleRelationships).toHaveBeenCalledTimes(
      1,
    );
  });

  it("does not memoize the entity-scoped lookup as if it were the campaign's", async () => {
    const { relationshipService, context } = setupRole("PLAYER");

    await Query.relationships(
      undefined,
      { campaignId: "campaign-1", entityId: "entity-1" },
      context,
    );
    await Query.relationships(undefined, { campaignId: "campaign-1" }, context);

    // A narrower result must never be handed back for the broader question.
    expect(relationshipService.listVisibleRelationships).toHaveBeenCalledTimes(
      2,
    );
  });
});
