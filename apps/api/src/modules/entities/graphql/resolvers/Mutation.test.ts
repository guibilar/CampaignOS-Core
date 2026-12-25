import { describe, expect, it, vi } from "vitest";
import {
  CampaignMember,
  Entity,
  EntityCategory,
  EntityVisibility,
  User,
  ForbiddenError,
} from "@campaignos/domain";
import { Mutation, resolveForceOpenTargetUserIds } from "./Mutation";
import type { GraphQLContext } from "../../../../graphql/context";
import { RequestCache } from "../../../../graphql/requestCache";
import type { EntityService } from "../../application/EntityService";
import { LocalImageStore } from "../../infrastructure/LocalImageStore";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";
import type { PubSub } from "../../../../graphql/pubsub";

function makeEntityService(): EntityService {
  return {
    createEntity: vi.fn(),
    updateEntity: vi.fn(),
    updateEntityAsOwner: vi.fn(),
    deleteEntity: vi.fn(),
    getEntity: vi.fn(),
    setEntityImage: vi.fn(),
    listEntities: vi.fn(),
  } as unknown as EntityService;
}

function makeImageStorage(): LocalImageStore {
  return {
    save: vi.fn(),
    delete: vi.fn().mockResolvedValue(undefined),
    saveAndCommit: LocalImageStore.prototype.saveAndCommit,
  } as unknown as LocalImageStore;
}

function makeCampaignMemberService(): CampaignMemberService {
  return {
    getMembership: vi.fn(),
    listMembers: vi.fn(),
  } as unknown as CampaignMemberService;
}

function makePubSub(): PubSub {
  return { publish: vi.fn(), subscribe: vi.fn() } as unknown as PubSub;
}

function makeContext(
  entityService: EntityService,
  imageStorage: LocalImageStore,
  campaignMemberService: CampaignMemberService,
  currentUser: User | null,
  pubSub: PubSub = makePubSub(),
): GraphQLContext {
  return {
    // Always-allow limiter: throttling has its own tests
    // (graphql/rateLimitGuard.test.ts, graphql/rateLimit.test.ts).
    clientIp: "127.0.0.1",
    rateLimiter: {
      consume: vi.fn().mockResolvedValue({ allowed: true, retryAfterMs: 0 }),
    },
    entityService,
    imageStorage,
    campaignMemberService,
    requestCache: new RequestCache(entityService, campaignMemberService),
    currentUser,
    pubSub,
    sharedImageService: {
      requireReadableUpload: vi.fn().mockResolvedValue(undefined),
    },
  } as unknown as GraphQLContext;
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

const coStorytellerMembership = CampaignMember.create({
  campaignId: "campaign-1",
  userId: authenticatedUser.Id,
  role: "CO_STORYTELLER",
});

const observerMembership = CampaignMember.create({
  campaignId: "campaign-1",
  userId: authenticatedUser.Id,
  role: "OBSERVER",
});

const file = {
  name: "portrait.png",
  type: "image/png",
  arrayBuffer: async () => new ArrayBuffer(8),
} as File;

describe("entities Mutation.createEntity", () => {
  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const entityService = makeEntityService();
    const imageStorage = makeImageStorage();
    const campaignMemberService = makeCampaignMemberService();
    const context = makeContext(
      entityService,
      imageStorage,
      campaignMemberService,
      loggedOutUser,
    );
    const input = {
      campaignId: "campaign-1",
      type: "npc",
      name: "Goblin",
      visibility: EntityVisibility.PUBLIC,
    };

    await expect(
      Mutation.createEntity(undefined, { input }, context),
    ).rejects.toMatchObject({
      extensions: { code: "UNAUTHENTICATED" },
    });
    expect(entityService.createEntity).not.toHaveBeenCalled();
  });

  it("rejects with FORBIDDEN when not a campaign member", async () => {
    const entityService = makeEntityService();
    const imageStorage = makeImageStorage();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
    const context = makeContext(
      entityService,
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );
    const input = {
      campaignId: "campaign-1",
      type: "npc",
      name: "Goblin",
      visibility: EntityVisibility.PUBLIC,
    };

    await expect(
      Mutation.createEntity(undefined, { input }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(entityService.createEntity).not.toHaveBeenCalled();
  });

  it("rejects with FORBIDDEN when the campaign member is a Player", async () => {
    const entityService = makeEntityService();
    const imageStorage = makeImageStorage();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(
      entityService,
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );
    const input = {
      campaignId: "campaign-1",
      type: "npc",
      name: "Goblin",
      visibility: EntityVisibility.PUBLIC,
    };

    await expect(
      Mutation.createEntity(undefined, { input }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(entityService.createEntity).not.toHaveBeenCalled();
  });

  it("delegates to entityService when the user is a campaign member", async () => {
    const entityService = makeEntityService();
    const imageStorage = makeImageStorage();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    const entity = Entity.create({
      campaignId: "campaign-1",
      type: "npc",
      category: EntityCategory.CHARACTER,
      name: "Goblin",
      visibility: EntityVisibility.PUBLIC,
    });
    vi.mocked(entityService.createEntity).mockResolvedValue(entity);
    const context = makeContext(
      entityService,
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );
    const input = {
      campaignId: "campaign-1",
      type: "npc",
      name: "Goblin",
      visibility: EntityVisibility.PUBLIC,
    };

    const result = await Mutation.createEntity(undefined, { input }, context);

    expect(entityService.createEntity).toHaveBeenCalledWith(input);
    expect(result).toBe(entity);
  });

  it("delegates to entityService when the campaign member is a Co-Storyteller", async () => {
    const entityService = makeEntityService();
    const imageStorage = makeImageStorage();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      coStorytellerMembership,
    );
    const entity = Entity.create({
      campaignId: "campaign-1",
      type: "npc",
      category: EntityCategory.CHARACTER,
      name: "Goblin",
      visibility: EntityVisibility.PUBLIC,
    });
    vi.mocked(entityService.createEntity).mockResolvedValue(entity);
    const context = makeContext(
      entityService,
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );
    const input = {
      campaignId: "campaign-1",
      type: "npc",
      name: "Goblin",
      visibility: EntityVisibility.PUBLIC,
    };

    const result = await Mutation.createEntity(undefined, { input }, context);

    expect(entityService.createEntity).toHaveBeenCalledWith(input);
    expect(result).toBe(entity);
  });

  it("rejects with FORBIDDEN when the campaign member is an Observer", async () => {
    const entityService = makeEntityService();
    const imageStorage = makeImageStorage();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      observerMembership,
    );
    const context = makeContext(
      entityService,
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );
    const input = {
      campaignId: "campaign-1",
      type: "npc",
      name: "Goblin",
      visibility: EntityVisibility.PUBLIC,
    };

    await expect(
      Mutation.createEntity(undefined, { input }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(entityService.createEntity).not.toHaveBeenCalled();
  });
});

describe("entities Mutation.updateEntity", () => {
  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const entityService = makeEntityService();
    const imageStorage = makeImageStorage();
    const campaignMemberService = makeCampaignMemberService();
    const context = makeContext(
      entityService,
      imageStorage,
      campaignMemberService,
      loggedOutUser,
    );
    const input = { id: "entity-1", name: "Renamed" };

    await expect(
      Mutation.updateEntity(undefined, { input }, context),
    ).rejects.toMatchObject({
      extensions: { code: "UNAUTHENTICATED" },
    });
    expect(entityService.updateEntity).not.toHaveBeenCalled();
  });

  it("rejects with FORBIDDEN when not a member of the entity's campaign", async () => {
    const entityService = makeEntityService();
    const imageStorage = makeImageStorage();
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
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );
    const input = { id: "entity-1", name: "Renamed" };

    await expect(
      Mutation.updateEntity(undefined, { input }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(entityService.updateEntity).not.toHaveBeenCalled();
  });

  it("rejects with FORBIDDEN when the campaign member is a Player", async () => {
    const entityService = makeEntityService();
    const imageStorage = makeImageStorage();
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
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );
    const input = { id: "entity-1", name: "Renamed" };

    await expect(
      Mutation.updateEntity(undefined, { input }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(entityService.updateEntity).not.toHaveBeenCalled();
  });

  it("delegates to entityService when the user is a campaign member", async () => {
    const entityService = makeEntityService();
    const imageStorage = makeImageStorage();
    const campaignMemberService = makeCampaignMemberService();
    const existing = Entity.create({
      campaignId: "campaign-1",
      type: "npc",
      category: EntityCategory.CHARACTER,
      name: "Goblin",
      visibility: EntityVisibility.PUBLIC,
    });
    vi.mocked(entityService.getEntity).mockResolvedValue(existing);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    const updated = Entity.create({
      campaignId: "campaign-1",
      type: "npc",
      category: EntityCategory.CHARACTER,
      name: "Renamed",
      visibility: EntityVisibility.PUBLIC,
    });
    vi.mocked(entityService.updateEntity).mockResolvedValue(updated);
    const context = makeContext(
      entityService,
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );
    const input = { id: "entity-1", name: "Renamed" };

    const result = await Mutation.updateEntity(undefined, { input }, context);

    expect(entityService.updateEntity).toHaveBeenCalledWith(input);
    expect(result).toBe(updated);
  });
});

describe("entities Mutation.updateEntity unpins a hidden entity", () => {
  function setup(from: EntityVisibility, to: EntityVisibility) {
    const entityService = makeEntityService();
    const campaignMemberService = makeCampaignMemberService();
    const existing = Entity.create({
      campaignId: "campaign-1",
      type: "npc",
      category: EntityCategory.CHARACTER,
      name: "The Stranger",
      visibility: from,
    });
    const updated = Entity.create({
      campaignId: "campaign-1",
      type: "npc",
      category: EntityCategory.CHARACTER,
      name: "The Stranger",
      visibility: to,
    });
    vi.mocked(entityService.getEntity).mockResolvedValue(existing);
    vi.mocked(entityService.updateEntity).mockResolvedValue(updated);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    const reconcileBacklinkPins = vi.fn().mockResolvedValue([]);
    const context = {
      ...makeContext(
        entityService,
        makeImageStorage(),
        campaignMemberService,
        authenticatedUser,
      ),
      noteService: { reconcileBacklinkPins },
    } as unknown as GraphQLContext;
    return { context, reconcileBacklinkPins, updated };
  }

  it("reconciles backlinking notes when an entity leaves PUBLIC", async () => {
    const { context, reconcileBacklinkPins, updated } = setup(
      EntityVisibility.PUBLIC,
      EntityVisibility.STORYTELLER,
    );

    await Mutation.updateEntity(
      undefined,
      { input: { id: "e", visibility: EntityVisibility.STORYTELLER } },
      context,
    );

    expect(reconcileBacklinkPins).toHaveBeenCalledWith("campaign-1", {
      entityId: updated.Id.toString(),
    });
  });

  it("does nothing when the entity stays or becomes PUBLIC", async () => {
    const { context, reconcileBacklinkPins } = setup(
      EntityVisibility.STORYTELLER,
      EntityVisibility.PUBLIC,
    );

    await Mutation.updateEntity(
      undefined,
      { input: { id: "e", visibility: EntityVisibility.PUBLIC } },
      context,
    );

    expect(reconcileBacklinkPins).not.toHaveBeenCalled();
  });

  it("keeps the committed update when reconciliation fails", async () => {
    const { context, reconcileBacklinkPins, updated } = setup(
      EntityVisibility.PUBLIC,
      EntityVisibility.PRIVATE,
    );
    reconcileBacklinkPins.mockRejectedValue(new Error("db down"));
    vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await Mutation.updateEntity(
      undefined,
      { input: { id: "e", visibility: EntityVisibility.PRIVATE } },
      context,
    );

    expect(result).toBe(updated);
  });
});

describe("entities Mutation.updateEntity (player-owner path)", () => {
  function makeOwnedPc() {
    return Entity.create({
      campaignId: "campaign-1",
      type: "Wayfarer",
      category: EntityCategory.CHARACTER,
      name: "Alice's PC",
      visibility: EntityVisibility.PUBLIC,
      isPlayerCharacter: true,
      ownerUserId: authenticatedUser.Id.toString(),
    });
  }

  it("routes an owner's allowed edit through updateEntityAsOwner", async () => {
    const entityService = makeEntityService();
    const imageStorage = makeImageStorage();
    const campaignMemberService = makeCampaignMemberService();
    const entity = makeOwnedPc();
    vi.mocked(entityService.getEntity).mockResolvedValue(entity);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    vi.mocked(entityService.updateEntityAsOwner).mockResolvedValue(entity);
    const context = makeContext(
      entityService,
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );
    const input = {
      id: "entity-1",
      description: "New backstory",
      extensionValues: { str: 60 },
    };

    const result = await Mutation.updateEntity(undefined, { input }, context);

    expect(entityService.updateEntityAsOwner).toHaveBeenCalledWith(
      {
        id: "entity-1",
        description: "New backstory",
        extensionValues: { str: 60 },
      },
      authenticatedUser.Id.toString(),
    );
    expect(entityService.updateEntity).not.toHaveBeenCalled();
    expect(result).toBe(entity);
  });

  it("forwards an owner's sheet patch through updateEntityAsOwner", async () => {
    const entityService = makeEntityService();
    const imageStorage = makeImageStorage();
    const campaignMemberService = makeCampaignMemberService();
    const entity = makeOwnedPc();
    vi.mocked(entityService.getEntity).mockResolvedValue(entity);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    vi.mocked(entityService.updateEntityAsOwner).mockResolvedValue(entity);
    const context = makeContext(
      entityService,
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );

    await Mutation.updateEntity(
      undefined,
      { input: { id: "entity-1", extensionValuesPatch: { str: 60 } } },
      context,
    );

    expect(entityService.updateEntityAsOwner).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "entity-1",
        extensionValuesPatch: { str: 60 },
      }),
      authenticatedUser.Id.toString(),
    );
  });

  it.each([
    ["name", { name: "Hijacked" }],
    ["visibility", { visibility: EntityVisibility.PUBLIC }],
    ["ownerUserId", { ownerUserId: null }],
    ["category", { category: EntityCategory.ITEM }],
  ])(
    "rejects an owner input carrying %s with FORBIDDEN",
    async (_field, extra) => {
      const entityService = makeEntityService();
      const imageStorage = makeImageStorage();
      const campaignMemberService = makeCampaignMemberService();
      vi.mocked(entityService.getEntity).mockResolvedValue(makeOwnedPc());
      vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
        playerMembership,
      );
      const context = makeContext(
        entityService,
        imageStorage,
        campaignMemberService,
        authenticatedUser,
      );
      const input = { id: "entity-1", ...extra };

      await expect(
        Mutation.updateEntity(undefined, { input }, context),
      ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
      expect(entityService.updateEntityAsOwner).not.toHaveBeenCalled();
      expect(entityService.updateEntity).not.toHaveBeenCalled();
    },
  );

  it("rejects a player who does not own the PC", async () => {
    const entityService = makeEntityService();
    const imageStorage = makeImageStorage();
    const campaignMemberService = makeCampaignMemberService();
    const entity = Entity.create({
      campaignId: "campaign-1",
      type: "Wayfarer",
      category: EntityCategory.CHARACTER,
      name: "Someone else's PC",
      visibility: EntityVisibility.PUBLIC,
      isPlayerCharacter: true,
      ownerUserId: "another-user",
    });
    vi.mocked(entityService.getEntity).mockResolvedValue(entity);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(
      entityService,
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );
    const input = { id: "entity-1", description: "mine now" };

    await expect(
      Mutation.updateEntity(undefined, { input }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(entityService.updateEntityAsOwner).not.toHaveBeenCalled();
  });

  it("keeps the writer path on updateEntity even for an owned PC", async () => {
    const entityService = makeEntityService();
    const imageStorage = makeImageStorage();
    const campaignMemberService = makeCampaignMemberService();
    const entity = makeOwnedPc();
    vi.mocked(entityService.getEntity).mockResolvedValue(entity);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    vi.mocked(entityService.updateEntity).mockResolvedValue(entity);
    const context = makeContext(
      entityService,
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );
    const input = { id: "entity-1", name: "Renamed by Storyteller" };

    await Mutation.updateEntity(undefined, { input }, context);

    expect(entityService.updateEntity).toHaveBeenCalledWith(input);
    expect(entityService.updateEntityAsOwner).not.toHaveBeenCalled();
  });
});

describe("entities Mutation.uploadEntityImage (player-owner path)", () => {
  it("lets the owning player upload their PC's portrait", async () => {
    const entityService = makeEntityService();
    const imageStorage = makeImageStorage();
    const campaignMemberService = makeCampaignMemberService();
    const entity = Entity.create({
      campaignId: "campaign-1",
      type: "Wayfarer",
      category: EntityCategory.CHARACTER,
      name: "Alice's PC",
      visibility: EntityVisibility.PUBLIC,
      isPlayerCharacter: true,
      ownerUserId: authenticatedUser.Id.toString(),
    });
    vi.mocked(entityService.getEntity).mockResolvedValue(entity);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    vi.mocked(imageStorage.save).mockResolvedValue({
      url: "/uploads/e/p.png",
      sizeBytes: 8,
    });
    vi.mocked(entityService.setEntityImage).mockResolvedValue(entity);
    const context = makeContext(
      entityService,
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Mutation.uploadEntityImage(
      undefined,
      { entityId: "entity-1", file },
      context,
    );

    expect(imageStorage.save).toHaveBeenCalled();
    expect(result).toBe(entity);
  });

  it("still rejects a player who does not own the entity", async () => {
    const entityService = makeEntityService();
    const imageStorage = makeImageStorage();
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
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Mutation.uploadEntityImage(
        undefined,
        { entityId: "entity-1", file },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(imageStorage.save).not.toHaveBeenCalled();
  });
});

describe("entities Mutation.deleteEntity", () => {
  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const entityService = makeEntityService();
    const imageStorage = makeImageStorage();
    const campaignMemberService = makeCampaignMemberService();
    const context = makeContext(
      entityService,
      imageStorage,
      campaignMemberService,
      loggedOutUser,
    );

    await expect(
      Mutation.deleteEntity(undefined, { id: "entity-1" }, context),
    ).rejects.toMatchObject({
      extensions: { code: "UNAUTHENTICATED" },
    });
    expect(entityService.deleteEntity).not.toHaveBeenCalled();
  });

  it("rejects with FORBIDDEN when not a member of the entity's campaign", async () => {
    const entityService = makeEntityService();
    const imageStorage = makeImageStorage();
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
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Mutation.deleteEntity(undefined, { id: "entity-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(entityService.deleteEntity).not.toHaveBeenCalled();
  });

  it("rejects with FORBIDDEN when the campaign member is a Player", async () => {
    const entityService = makeEntityService();
    const imageStorage = makeImageStorage();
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
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Mutation.deleteEntity(undefined, { id: "entity-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(entityService.deleteEntity).not.toHaveBeenCalled();
  });

  it("delegates to entityService and returns true when the user is a campaign member", async () => {
    const entityService = makeEntityService();
    const imageStorage = makeImageStorage();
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
    vi.mocked(entityService.deleteEntity).mockResolvedValue(undefined);
    const context = makeContext(
      entityService,
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Mutation.deleteEntity(
      undefined,
      { id: "entity-1" },
      context,
    );

    expect(entityService.deleteEntity).toHaveBeenCalledWith("entity-1");
    expect(result).toBe(true);
  });
});

describe("entities Mutation.uploadEntityImage", () => {
  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const entityService = makeEntityService();
    const imageStorage = makeImageStorage();
    const campaignMemberService = makeCampaignMemberService();
    const context = makeContext(
      entityService,
      imageStorage,
      campaignMemberService,
      loggedOutUser,
    );

    await expect(
      Mutation.uploadEntityImage(
        undefined,
        { entityId: "entity-1", file },
        context,
      ),
    ).rejects.toMatchObject({
      extensions: { code: "UNAUTHENTICATED" },
    });
    expect(imageStorage.save).not.toHaveBeenCalled();
    expect(entityService.setEntityImage).not.toHaveBeenCalled();
  });

  it("rejects with FORBIDDEN when not a member of the entity's campaign", async () => {
    const entityService = makeEntityService();
    const imageStorage = makeImageStorage();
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
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Mutation.uploadEntityImage(
        undefined,
        { entityId: "entity-1", file },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(imageStorage.save).not.toHaveBeenCalled();
    expect(entityService.setEntityImage).not.toHaveBeenCalled();
  });

  it("rejects with FORBIDDEN when the campaign member is a Player", async () => {
    const entityService = makeEntityService();
    const imageStorage = makeImageStorage();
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
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Mutation.uploadEntityImage(
        undefined,
        { entityId: "entity-1", file },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(imageStorage.save).not.toHaveBeenCalled();
    expect(entityService.setEntityImage).not.toHaveBeenCalled();
  });

  // 5MB a piece onto a docker volume nothing prunes, so the throttle is
  // about disk rather than CPU — and it has to bite before the write, not
  // after it.
  it("rejects with TOO_MANY_REQUESTS once the upload limit is exhausted", async () => {
    const entityService = makeEntityService();
    const imageStorage = makeImageStorage();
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
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );
    vi.mocked(context.rateLimiter.consume).mockResolvedValue({
      allowed: false,
      retryAfterMs: 1000,
    });

    await expect(
      Mutation.uploadEntityImage(
        undefined,
        { entityId: "entity-1", file },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "TOO_MANY_REQUESTS" } });
    expect(imageStorage.save).not.toHaveBeenCalled();
  });

  it("saves the file and updates the entity when the user is a campaign member", async () => {
    const entityService = makeEntityService();
    const imageStorage = makeImageStorage();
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
    vi.mocked(imageStorage.save).mockResolvedValue({
      url: "/uploads/entity-1/a.png",
      sizeBytes: 8,
    });
    const updated = Entity.create({
      campaignId: "campaign-1",
      type: "npc",
      category: EntityCategory.CHARACTER,
      name: "Goblin",
      image: "/uploads/entity-1/a.png",
      visibility: EntityVisibility.PUBLIC,
    });
    vi.mocked(entityService.setEntityImage).mockResolvedValue(updated);
    const context = makeContext(
      entityService,
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Mutation.uploadEntityImage(
      undefined,
      { entityId: "entity-1", file },
      context,
    );

    expect(imageStorage.save).toHaveBeenCalledWith("entity-1", file);
    expect(entityService.setEntityImage).toHaveBeenCalledWith(
      "entity-1",
      "/uploads/entity-1/a.png",
    );
    expect(result).toBe(updated);
  });
});

describe("resolveForceOpenTargetUserIds", () => {
  const storytellerUser = User.create({
    email: "storyteller@example.com",
    password: "hashed-password-placeholder",
  });
  const playerOneUser = User.create({
    email: "player-one@example.com",
    password: "hashed-password-placeholder",
  });
  const playerTwoUser = User.create({
    email: "player-two@example.com",
    password: "hashed-password-placeholder",
  });
  const observerUser = User.create({
    email: "observer@example.com",
    password: "hashed-password-placeholder",
  });

  const roster = [
    CampaignMember.create({
      campaignId: "campaign-1",
      userId: storytellerUser.Id,
      role: "STORYTELLER",
    }),
    CampaignMember.create({
      campaignId: "campaign-1",
      userId: playerOneUser.Id,
      role: "PLAYER",
    }),
    CampaignMember.create({
      campaignId: "campaign-1",
      userId: playerTwoUser.Id,
      role: "PLAYER",
    }),
    CampaignMember.create({
      campaignId: "campaign-1",
      userId: observerUser.Id,
      role: "OBSERVER",
    }),
  ];

  it("resolves allPlayers to every PLAYER/OBSERVER member, excluding the Storyteller", () => {
    const result = resolveForceOpenTargetUserIds(roster, {
      allPlayers: true,
      userIds: [],
    });

    expect(new Set(result)).toEqual(
      new Set([
        playerOneUser.Id.toString(),
        playerTwoUser.Id.toString(),
        observerUser.Id.toString(),
      ]),
    );
    expect(result).not.toContain(storytellerUser.Id.toString());
  });

  it("resolves an explicit userIds list to just that one targeted player", () => {
    const result = resolveForceOpenTargetUserIds(roster, {
      allPlayers: false,
      userIds: [playerOneUser.Id.toString()],
    });

    expect(result).toEqual([playerOneUser.Id.toString()]);
  });

  it("drops ids from the explicit list that aren't real campaign members", () => {
    const result = resolveForceOpenTargetUserIds(roster, {
      allPlayers: false,
      userIds: [playerOneUser.Id.toString(), "not-a-real-member"],
    });

    expect(result).toEqual([playerOneUser.Id.toString()]);
  });
});

describe("entities Mutation.forceOpenEntityWindow", () => {
  const playerUser = User.create({
    email: "player@example.com",
    password: "hashed-password-placeholder",
  });

  const storytellerMembership = CampaignMember.create({
    campaignId: "campaign-1",
    userId: authenticatedUser.Id,
    role: "STORYTELLER",
  });

  const roster = [
    storytellerMembership,
    CampaignMember.create({
      campaignId: "campaign-1",
      userId: playerUser.Id,
      role: "PLAYER",
    }),
  ];

  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const entityService = makeEntityService();
    const imageStorage = makeImageStorage();
    const campaignMemberService = makeCampaignMemberService();
    const context = makeContext(
      entityService,
      imageStorage,
      campaignMemberService,
      loggedOutUser,
    );
    const input = {
      campaignId: "campaign-1",
      entityId: "entity-1",
      target: { allPlayers: true, userIds: [] },
    };

    await expect(
      Mutation.forceOpenEntityWindow(undefined, { input }, context),
    ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
    expect(entityService.getEntity).not.toHaveBeenCalled();
    expect(context.pubSub.publish).not.toHaveBeenCalled();
  });

  it("rejects with FORBIDDEN when the campaign member is a Player (lacks BROADCAST_TO_PLAYERS)", async () => {
    const entityService = makeEntityService();
    const imageStorage = makeImageStorage();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(
      entityService,
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );
    const input = {
      campaignId: "campaign-1",
      entityId: "entity-1",
      target: { allPlayers: true, userIds: [] },
    };

    await expect(
      Mutation.forceOpenEntityWindow(undefined, { input }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(entityService.getEntity).not.toHaveBeenCalled();
    expect(context.pubSub.publish).not.toHaveBeenCalled();
  });

  it("publishes a PRIVATE-visibility entity to a targeted Player — the intentional visibility bypass", async () => {
    const entityService = makeEntityService();
    const imageStorage = makeImageStorage();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      storytellerMembership,
    );
    vi.mocked(campaignMemberService.listMembers).mockResolvedValue(roster);
    const secretEntity = Entity.create({
      campaignId: "campaign-1",
      type: "npc",
      category: EntityCategory.CHARACTER,
      name: "Secret Villain",
      visibility: EntityVisibility.PRIVATE,
    });
    vi.mocked(entityService.getEntity).mockResolvedValue(secretEntity);
    const context = makeContext(
      entityService,
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );
    const input = {
      campaignId: "campaign-1",
      entityId: "entity-1",
      target: { allPlayers: false, userIds: [playerUser.Id.toString()] },
    };

    const result = await Mutation.forceOpenEntityWindow(
      undefined,
      { input },
      context,
    );

    expect(result).toBe(true);
    // The published payload carries the resolved entity directly — with its
    // PRIVATE visibility unchanged/unfiltered — proving the visibility
    // filter that gates the normal `entity`/`entities` queries is
    // deliberately not applied here.
    expect(context.pubSub.publish).toHaveBeenCalledWith(
      "entityWindowForceOpened",
      "campaign-1",
      {
        entity: secretEntity,
        targetUserIds: [playerUser.Id.toString()],
      },
    );
    expect(secretEntity.Visibility).toBe(EntityVisibility.PRIVATE);
  });

  it("resolves allPlayers to the full PLAYER/OBSERVER roster", async () => {
    const entityService = makeEntityService();
    const imageStorage = makeImageStorage();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      storytellerMembership,
    );
    vi.mocked(campaignMemberService.listMembers).mockResolvedValue(roster);
    const entity = Entity.create({
      campaignId: "campaign-1",
      type: "npc",
      category: EntityCategory.CHARACTER,
      name: "Goblin",
      visibility: EntityVisibility.PUBLIC,
    });
    vi.mocked(entityService.getEntity).mockResolvedValue(entity);
    const context = makeContext(
      entityService,
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );
    const input = {
      campaignId: "campaign-1",
      entityId: "entity-1",
      target: { allPlayers: true, userIds: [] },
    };

    await Mutation.forceOpenEntityWindow(undefined, { input }, context);

    expect(context.pubSub.publish).toHaveBeenCalledWith(
      "entityWindowForceOpened",
      "campaign-1",
      {
        entity,
        targetUserIds: [playerUser.Id.toString()],
      },
    );
  });

  it("rejects with FORBIDDEN when the entity does not belong to the given campaign", async () => {
    const entityService = makeEntityService();
    const imageStorage = makeImageStorage();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      storytellerMembership,
    );
    const otherCampaignEntity = Entity.create({
      campaignId: "campaign-2",
      type: "npc",
      category: EntityCategory.CHARACTER,
      name: "Goblin",
      visibility: EntityVisibility.PUBLIC,
    });
    vi.mocked(entityService.getEntity).mockResolvedValue(otherCampaignEntity);
    const context = makeContext(
      entityService,
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );
    const input = {
      campaignId: "campaign-1",
      entityId: "entity-1",
      target: { allPlayers: true, userIds: [] },
    };

    await expect(
      Mutation.forceOpenEntityWindow(undefined, { input }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(context.pubSub.publish).not.toHaveBeenCalled();
  });
});

describe("entities Mutation — replaced portrait cleanup", () => {
  function entityWithImage(image: string | null) {
    const entity = Entity.create({
      campaignId: "campaign-1",
      type: "npc",
      category: EntityCategory.CHARACTER,
      name: "Goblin",
      visibility: EntityVisibility.PUBLIC,
    });
    if (image) {
      entity.changeImage(image);
    }
    return entity;
  }

  it("deletes the previous portrait file once a new upload has replaced it", async () => {
    const entityService = makeEntityService();
    const imageStorage = makeImageStorage();
    const campaignMemberService = makeCampaignMemberService();
    const before = entityWithImage(null);
    const id = before.Id.toString();
    before.changeImage(`/uploads/${id}/old.png`);
    const after = entityWithImage(null);
    vi.mocked(entityService.getEntity).mockResolvedValue(before);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    vi.mocked(imageStorage.save).mockResolvedValue({
      url: `/uploads/${id}/new.png`,
      sizeBytes: 8,
    });
    vi.mocked(entityService.setEntityImage).mockImplementation(
      async (_id, path) => {
        after.changeImage(path);
        return after;
      },
    );
    const context = makeContext(
      entityService,
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );

    await Mutation.uploadEntityImage(
      undefined,
      { entityId: id, file },
      context,
    );

    expect(imageStorage.delete).toHaveBeenCalledWith(`/uploads/${id}/old.png`);
  });

  it("deletes the portrait file when a writer clears the image", async () => {
    const entityService = makeEntityService();
    const imageStorage = makeImageStorage();
    const campaignMemberService = makeCampaignMemberService();
    const before = entityWithImage(null);
    const id = before.Id.toString();
    before.changeImage(`/uploads/${id}/old.png`);
    vi.mocked(entityService.getEntity).mockResolvedValue(before);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    vi.mocked(entityService.updateEntity).mockImplementation(async () => {
      before.changeImage(null);
      return before;
    });
    const context = makeContext(
      entityService,
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );

    await Mutation.updateEntity(
      undefined,
      { input: { id, image: null } },
      context,
    );

    expect(imageStorage.delete).toHaveBeenCalledWith(`/uploads/${id}/old.png`);
  });

  it("deletes the entity's own portrait file when the entity is deleted", async () => {
    const entityService = makeEntityService();
    const imageStorage = makeImageStorage();
    const campaignMemberService = makeCampaignMemberService();
    const entity = entityWithImage(null);
    const id = entity.Id.toString();
    entity.changeImage(`/uploads/${id}/portrait.png`);
    vi.mocked(entityService.getEntity).mockResolvedValue(entity);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    const context = makeContext(
      entityService,
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );

    await Mutation.deleteEntity(undefined, { id }, context);

    expect(entityService.deleteEntity).toHaveBeenCalledWith(id);
    expect(imageStorage.delete).toHaveBeenCalledWith(
      `/uploads/${id}/portrait.png`,
    );
  });

  it("never deletes a previous image that belongs to another record", async () => {
    const entityService = makeEntityService();
    const imageStorage = makeImageStorage();
    const campaignMemberService = makeCampaignMemberService();
    const before = entityWithImage("/uploads/note-9/handout.png");
    const id = before.Id.toString();
    vi.mocked(entityService.getEntity).mockResolvedValue(before);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    vi.mocked(entityService.updateEntity).mockImplementation(async () => {
      before.changeImage(null);
      return before;
    });
    const context = makeContext(
      entityService,
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );

    await Mutation.updateEntity(
      undefined,
      { input: { id, image: null } },
      context,
    );

    expect(imageStorage.delete).not.toHaveBeenCalled();
  });
});

describe("entities Mutation — image pointed at a stored file", () => {
  const image = "/uploads/other-npc/portrait.png";

  function setup(existing: string | null = null) {
    const entityService = makeEntityService();
    const campaignMemberService = makeCampaignMemberService();
    const entity = Entity.create({
      campaignId: "campaign-1",
      type: "npc",
      category: EntityCategory.CHARACTER,
      name: "Goblin",
      visibility: EntityVisibility.PUBLIC,
      image: existing,
    });
    vi.mocked(entityService.getEntity).mockResolvedValue(entity);
    vi.mocked(entityService.updateEntity).mockResolvedValue(entity);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      CampaignMember.create({
        campaignId: "campaign-1",
        userId: authenticatedUser.Id,
        role: "STORYTELLER",
      }),
    );
    const context = makeContext(
      entityService,
      makeImageStorage(),
      campaignMemberService,
      authenticatedUser,
    );
    const check = vi.mocked(context.sharedImageService.requireReadableUpload);
    return { context, entity, entityService, check };
  }

  it("refuses one the writer cannot read, on create and update", async () => {
    const { context, entity, entityService, check } = setup();
    check.mockRejectedValue(new ForbiddenError("no"));

    await expect(
      Mutation.createEntity(
        undefined,
        {
          input: {
            campaignId: "campaign-1",
            type: "npc",
            category: EntityCategory.CHARACTER,
            name: "Copy",
            visibility: EntityVisibility.PUBLIC,
            image,
          },
        },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    await expect(
      Mutation.updateEntity(
        undefined,
        { input: { id: entity.Id.toString(), image } },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });

    expect(entityService.createEntity).not.toHaveBeenCalled();
    expect(entityService.updateEntity).not.toHaveBeenCalled();
  });

  it("does not ask again about the image the entity already has", async () => {
    const { context, entity, check } = setup(image);

    await Mutation.updateEntity(
      undefined,
      { input: { id: entity.Id.toString(), image } },
      context,
    );

    expect(check).not.toHaveBeenCalled();
  });
});
