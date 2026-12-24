import { describe, expect, it, vi } from "vitest";
import {
  CampaignMember,
  Entity,
  EntityCategory,
  EntityVisibility,
  NotFoundError,
  User,
} from "@campaignos/domain";
import { Query } from "./Query";
import type { GraphQLContext } from "../../../../graphql/context";
import { RequestCache } from "../../../../graphql/requestCache";
import type { EntityService } from "../../application/EntityService";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";

function makeEntityService(): EntityService {
  return {
    createEntity: vi.fn(),
    updateEntity: vi.fn(),
    deleteEntity: vi.fn(),
    getEntity: vi.fn(),
    setEntityImage: vi.fn(),
    listVisibleEntities: vi.fn(),
  } as unknown as EntityService;
}

function makeCampaignMemberService(): CampaignMemberService {
  return { getMembership: vi.fn() } as unknown as CampaignMemberService;
}

function makeContext(
  entityService: EntityService,
  campaignMemberService: CampaignMemberService,
  currentUser: User | null,
): GraphQLContext {
  return {
    entityService,
    campaignMemberService,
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
  role: "STORYTELLER",
});

const playerMembership = CampaignMember.create({
  campaignId: "campaign-1",
  userId: authenticatedUser.Id,
  role: "PLAYER",
});

const observerMembership = CampaignMember.create({
  campaignId: "campaign-1",
  userId: authenticatedUser.Id,
  role: "OBSERVER",
});

describe("entities Query.entity", () => {
  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const entityService = makeEntityService();
    const campaignMemberService = makeCampaignMemberService();
    const context = makeContext(
      entityService,
      campaignMemberService,
      loggedOutUser,
    );

    await expect(
      Query.entity(undefined, { id: "entity-1" }, context),
    ).rejects.toMatchObject({
      extensions: { code: "UNAUTHENTICATED" },
    });
    expect(entityService.getEntity).not.toHaveBeenCalled();
  });

  it("rejects with FORBIDDEN when not a member of the entity's campaign", async () => {
    const entityService = makeEntityService();
    const campaignMemberService = makeCampaignMemberService();
    const entity = Entity.create({
      campaignId: "campaign-1",
      type: "npc",
      category: EntityCategory.CHARACTER,
      name: "Goblin",
      visibility: EntityVisibility.PUBLIC,
    });
    vi.mocked(entityService.getEntity).mockResolvedValue(entity);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
    const context = makeContext(
      entityService,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Query.entity(undefined, { id: "entity-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
  });

  it("returns the entity when the user is a campaign member", async () => {
    const entityService = makeEntityService();
    const campaignMemberService = makeCampaignMemberService();
    const entity = Entity.create({
      campaignId: "campaign-1",
      type: "npc",
      category: EntityCategory.CHARACTER,
      name: "Goblin",
      visibility: EntityVisibility.PUBLIC,
    });
    vi.mocked(entityService.getEntity).mockResolvedValue(entity);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    const context = makeContext(
      entityService,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Query.entity(undefined, { id: "entity-1" }, context);

    expect(entityService.getEntity).toHaveBeenCalledWith("entity-1");
    expect(result).toBe(entity);
  });

  it("returns a PUBLIC entity when the user is a Player", async () => {
    const entityService = makeEntityService();
    const campaignMemberService = makeCampaignMemberService();
    const entity = Entity.create({
      campaignId: "campaign-1",
      type: "npc",
      category: EntityCategory.CHARACTER,
      name: "Goblin",
      visibility: EntityVisibility.PUBLIC,
    });
    vi.mocked(entityService.getEntity).mockResolvedValue(entity);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(
      entityService,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Query.entity(undefined, { id: "entity-1" }, context);

    expect(result).toBe(entity);
  });

  it("rejects with NOT_FOUND when a Player requests a non-PUBLIC entity", async () => {
    const entityService = makeEntityService();
    const campaignMemberService = makeCampaignMemberService();
    const entity = Entity.create({
      campaignId: "campaign-1",
      type: "npc",
      category: EntityCategory.CHARACTER,
      name: "Secret Goblin",
      visibility: EntityVisibility.PRIVATE,
    });
    vi.mocked(entityService.getEntity).mockResolvedValue(entity);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(
      entityService,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Query.entity(undefined, { id: "entity-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "NOT_FOUND" } });
  });

  it("returns a non-PUBLIC PC to its owning Player", async () => {
    const entityService = makeEntityService();
    const campaignMemberService = makeCampaignMemberService();
    const entity = Entity.create({
      campaignId: "campaign-1",
      type: "Wayfarer",
      category: EntityCategory.CHARACTER,
      name: "My Own PC",
      visibility: EntityVisibility.STORYTELLER,
      isPlayerCharacter: true,
      ownerUserId: authenticatedUser.Id.toString(),
    });
    vi.mocked(entityService.getEntity).mockResolvedValue(entity);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(
      entityService,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Query.entity(undefined, { id: "entity-1" }, context);

    expect(result).toBe(entity);
  });

  it("still hides another player's non-PUBLIC PC", async () => {
    const entityService = makeEntityService();
    const campaignMemberService = makeCampaignMemberService();
    const entity = Entity.create({
      campaignId: "campaign-1",
      type: "Wayfarer",
      category: EntityCategory.CHARACTER,
      name: "Someone else's PC",
      visibility: EntityVisibility.STORYTELLER,
      isPlayerCharacter: true,
      ownerUserId: "another-user",
    });
    vi.mocked(entityService.getEntity).mockResolvedValue(entity);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(
      entityService,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Query.entity(undefined, { id: "entity-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "NOT_FOUND" } });
  });

  it("translates domain errors into GraphQL errors", async () => {
    const entityService = makeEntityService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(entityService.getEntity).mockRejectedValue(
      new NotFoundError("Entity not found"),
    );
    const context = makeContext(
      entityService,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Query.entity(undefined, { id: "missing" }, context),
    ).rejects.toMatchObject({ extensions: { code: "NOT_FOUND" } });
  });

  it("returns a PUBLIC entity when the user is an Observer", async () => {
    const entityService = makeEntityService();
    const campaignMemberService = makeCampaignMemberService();
    const entity = Entity.create({
      campaignId: "campaign-1",
      type: "npc",
      category: EntityCategory.CHARACTER,
      name: "Goblin",
      visibility: EntityVisibility.PUBLIC,
    });
    vi.mocked(entityService.getEntity).mockResolvedValue(entity);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      observerMembership,
    );
    const context = makeContext(
      entityService,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Query.entity(undefined, { id: "entity-1" }, context);

    expect(result).toBe(entity);
  });

  it("rejects with NOT_FOUND when an Observer requests a non-PUBLIC entity", async () => {
    const entityService = makeEntityService();
    const campaignMemberService = makeCampaignMemberService();
    const entity = Entity.create({
      campaignId: "campaign-1",
      type: "npc",
      category: EntityCategory.CHARACTER,
      name: "Secret Goblin",
      visibility: EntityVisibility.STORYTELLER,
    });
    vi.mocked(entityService.getEntity).mockResolvedValue(entity);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      observerMembership,
    );
    const context = makeContext(
      entityService,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Query.entity(undefined, { id: "entity-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "NOT_FOUND" } });
  });
});

describe("entities Query.entities", () => {
  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const entityService = makeEntityService();
    const campaignMemberService = makeCampaignMemberService();
    const context = makeContext(
      entityService,
      campaignMemberService,
      loggedOutUser,
    );

    await expect(
      Query.entities(undefined, { campaignId: "campaign-1" }, context),
    ).rejects.toMatchObject({
      extensions: { code: "UNAUTHENTICATED" },
    });
    expect(entityService.listVisibleEntities).not.toHaveBeenCalled();
  });

  it("rejects with FORBIDDEN when not a campaign member", async () => {
    const entityService = makeEntityService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
    const context = makeContext(
      entityService,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Query.entities(undefined, { campaignId: "campaign-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(entityService.listVisibleEntities).not.toHaveBeenCalled();
  });

  it("delegates to the service without a filter", async () => {
    const entityService = makeEntityService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    const entities = [
      Entity.create({
        campaignId: "campaign-1",
        type: "npc",
        category: EntityCategory.CHARACTER,
        name: "Goblin",
        visibility: EntityVisibility.PUBLIC,
      }),
    ];
    vi.mocked(entityService.listVisibleEntities).mockResolvedValue(entities);
    const context = makeContext(
      entityService,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Query.entities(
      undefined,
      { campaignId: "campaign-1" },
      context,
    );

    // Unfiltered, so it goes through the request cache.
    expect(entityService.listVisibleEntities).toHaveBeenCalledWith(
      "campaign-1",
      { userId: authenticatedUser.Id.toString(), role: "STORYTELLER" },
      { limit: 500, afterId: undefined },
    );
    expect(result).toBe(entities);
  });

  it("passes the filter through to the service unchanged", async () => {
    const entityService = makeEntityService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    vi.mocked(entityService.listVisibleEntities).mockResolvedValue([]);
    const context = makeContext(
      entityService,
      campaignMemberService,
      authenticatedUser,
    );
    const filter = { type: "npc", nameContains: "gob", tagIds: ["tag-1"] };

    await Query.entities(
      undefined,
      { campaignId: "campaign-1", filter },
      context,
    );

    expect(entityService.listVisibleEntities).toHaveBeenCalledWith(
      "campaign-1",
      { userId: authenticatedUser.Id.toString(), role: "STORYTELLER" },
      { limit: 500, afterId: undefined },
      filter,
    );
  });

  it.each([
    ["PLAYER", playerMembership],
    ["OBSERVER", observerMembership],
  ] as const)(
    "tells the service who is reading as a %s and returns its page untouched",
    async (role, viewerMembership) => {
      // Visibility is applied by the repository inside the query, before the
      // page limit (covered by the repository integration tests). The resolver
      // must not filter the page again: a short page has to mean the end.
      const entityService = makeEntityService();
      const campaignMemberService = makeCampaignMemberService();
      vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
        viewerMembership,
      );
      const page = [
        Entity.create({
          campaignId: "campaign-1",
          type: "npc",
          category: EntityCategory.CHARACTER,
          name: "Goblin",
          visibility: EntityVisibility.PUBLIC,
        }),
      ];
      vi.mocked(entityService.listVisibleEntities).mockResolvedValue(page);
      const context = makeContext(
        entityService,
        campaignMemberService,
        authenticatedUser,
      );

      const result = await Query.entities(
        undefined,
        { campaignId: "campaign-1" },
        context,
      );

      expect(result).toBe(page);
      expect(entityService.listVisibleEntities).toHaveBeenCalledWith(
        "campaign-1",
        { userId: authenticatedUser.Id.toString(), role },
        { limit: 500, afterId: undefined },
      );
    },
  );

  it("passes first/after through and clamps the page size to the hard bound", async () => {
    const entityService = makeEntityService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    vi.mocked(entityService.listVisibleEntities).mockResolvedValue([]);
    const context = makeContext(
      entityService,
      campaignMemberService,
      authenticatedUser,
    );

    await Query.entities(
      undefined,
      { campaignId: "campaign-1", first: 20, after: "e-9" },
      context,
    );
    await Query.entities(
      undefined,
      { campaignId: "campaign-1", first: 100000 },
      context,
    );

    const viewer = {
      userId: authenticatedUser.Id.toString(),
      role: "STORYTELLER",
    };
    expect(entityService.listVisibleEntities).toHaveBeenNthCalledWith(
      1,
      "campaign-1",
      viewer,
      { limit: 20, afterId: "e-9" },
    );
    expect(entityService.listVisibleEntities).toHaveBeenNthCalledWith(
      2,
      "campaign-1",
      viewer,
      { limit: 500, afterId: undefined },
    );
  });

  it("reads the campaign's entities once however many times it is selected", async () => {
    const entityService = makeEntityService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    vi.mocked(entityService.listVisibleEntities).mockResolvedValue([]);
    const context = makeContext(
      entityService,
      campaignMemberService,
      authenticatedUser,
    );

    await Promise.all(
      Array.from({ length: 50 }, () =>
        Query.entities(undefined, { campaignId: "campaign-1" }, context),
      ),
    );

    expect(entityService.listVisibleEntities).toHaveBeenCalledTimes(1);
  });

  it("keeps a filtered read off the unfiltered page cache", async () => {
    const entityService = makeEntityService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    vi.mocked(entityService.listVisibleEntities).mockResolvedValue([]);
    const context = makeContext(
      entityService,
      campaignMemberService,
      authenticatedUser,
    );

    await Query.entities(undefined, { campaignId: "campaign-1" }, context);
    await Query.entities(
      undefined,
      { campaignId: "campaign-1", filter: { type: "npc" } },
      context,
    );

    // The cache key carries no filter, so a filtered call must go to the
    // service or a narrower result would be served for a broader request.
    expect(entityService.listVisibleEntities).toHaveBeenCalledTimes(2);
    expect(entityService.listVisibleEntities).toHaveBeenLastCalledWith(
      "campaign-1",
      { userId: authenticatedUser.Id.toString(), role: "STORYTELLER" },
      { limit: 500, afterId: undefined },
      { type: "npc" },
    );
  });
});
