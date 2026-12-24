import { describe, expect, it, vi } from "vitest";
import { createPubSub } from "graphql-yoga";
import {
  Campaign,
  CampaignMember,
  Entity,
  EntityVisibility,
  User,
  canViewEntity,
  CampaignRole,
} from "@campaignos/domain";
import type { PluginStateHandlerRegistry } from "@campaignos/plugin-runtime";
import type { PluginStateViewer } from "@campaignos/plugin-sdk";
import { Subscription } from "./Subscription";
import type { GraphQLContext } from "../../../../graphql/context";
import { RequestCache } from "../../../../graphql/requestCache";
import type { PubSubChannels } from "../../../../graphql/pubsub";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";
import type { CampaignService } from "../../../campaigns/application/CampaignService";
import type { EntityService } from "../../../entities/application/EntityService";

function makeCampaignMemberService(): CampaignMemberService {
  return { getMembership: vi.fn() } as unknown as CampaignMemberService;
}

// Defaults to the same system every positive-path subscribe test's pluginId
// matches ("lanternfall"); the gate's own test overrides it.
function makeCampaignService(systemId: string | null = "lanternfall") {
  return {
    getCampaignById: vi
      .fn()
      .mockResolvedValue(Campaign.create({ name: "Table", systemId })),
  } as unknown as CampaignService;
}

function makeEntity(id: string, visibility: EntityVisibility): Entity {
  const entity = Entity.create({
    campaignId: "campaign-1",
    type: "Character",
    category: "CHARACTER",
    name: `Entity ${id}`,
    visibility,
  });
  Object.defineProperty(entity, "Id", {
    value: { toString: () => id },
    configurable: true,
  });
  return entity;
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

const partyEntity = makeEntity("pc-1", EntityVisibility.PUBLIC);
const monsterEntity = makeEntity("npc-1", EntityVisibility.STORYTELLER);

function makeEntityService(): EntityService {
  return {
    listVisibleEntityIds: vi.fn(visibleIdsOf([partyEntity, monsterEntity])),
    findEntity: vi.fn().mockResolvedValue(null),
  } as unknown as EntityService;
}

// Same stand-in the query's test uses: the handler reports back which ids the
// host said this subscriber may see.
function makeRegistry(): PluginStateHandlerRegistry {
  return {
    register: vi.fn(),
    isMemberMethod: vi.fn(),
    find: vi.fn().mockReturnValue({
      key: "combatEncounter",
      load: vi.fn(),
      invoke: vi.fn(),
      redactForViewer: (raw: string | null, viewer: PluginStateViewer) =>
        raw === null
          ? null
          : JSON.stringify(
              (
                JSON.parse(raw) as { participants: string[] }
              ).participants.filter((entityId) =>
                viewer.canSeeEntity(entityId),
              ),
            ),
    }),
  };
}

function makeContext(
  campaignMemberService: CampaignMemberService,
  currentUser: User | null,
  pubSub = createPubSub<PubSubChannels>(),
  pluginStateHandlerRegistry: PluginStateHandlerRegistry = makeRegistry(),
  entityService: EntityService = makeEntityService(),
  campaignService: CampaignService = makeCampaignService(),
): GraphQLContext {
  return {
    campaignMemberService,
    campaignService,
    entityService,
    pluginStateHandlerRegistry,
    requestCache: new RequestCache(entityService, campaignMemberService),
    currentUser,
    // The subscription re-derives the session per event rather than
    // trusting this snapshot, so the context has to carry what that check
    // reads: the claims to compare against sessionsValidFrom, and a
    // repository that still returns the user.
    currentUserId: currentUser?.Id.toString() ?? null,
    tokenClaims: currentUser
      ? {
          sub: currentUser.Id.toString(),
          issuedAt: Math.floor(Date.now() / 1000),
        }
      : null,
    userRepository: {
      findById: vi.fn().mockResolvedValue(currentUser),
    },
    pubSub,
    subscriptionCleanups: new Set<() => void>(),
  } as GraphQLContext;
}

const player = User.create({
  email: "player@example.com",
  password: "hashed-password-placeholder",
});
const playerMembership = CampaignMember.create({
  campaignId: "campaign-1",
  userId: player.Id,
  role: "PLAYER",
});
const storytellerMembership = CampaignMember.create({
  campaignId: "campaign-1",
  userId: player.Id,
  role: "STORYTELLER",
});

describe("pluginState Subscription.pluginStateChanged.subscribe", () => {
  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const campaignMemberService = makeCampaignMemberService();
    const context = makeContext(campaignMemberService, null);

    await expect(
      Subscription.pluginStateChanged.subscribe(
        undefined,
        {
          campaignId: "campaign-1",
          pluginId: "lanternfall",
          key: "combatEncounter",
        },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
  });

  it("lets any campaign member (not just a writer) subscribe", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(campaignMemberService, player);

    const source = await Subscription.pluginStateChanged.subscribe(
      undefined,
      {
        campaignId: "campaign-1",
        pluginId: "lanternfall",
        key: "combatEncounter",
      },
      context,
    );

    expect(source).toBeDefined();
  });

  it("rejects with BAD_USER_INPUT when the campaign doesn't declare this plugin's system", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(
      campaignMemberService,
      player,
      createPubSub<PubSubChannels>(),
      makeRegistry(),
      makeEntityService(),
      makeCampaignService(null),
    );

    await expect(
      Subscription.pluginStateChanged.subscribe(
        undefined,
        {
          campaignId: "campaign-1",
          pluginId: "lanternfall",
          key: "combatEncounter",
        },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "BAD_USER_INPUT" } });
  });
});

describe("pluginState Subscription.pluginStateChanged.resolve", () => {
  const payload = {
    campaignId: "campaign-1",
    pluginId: "lanternfall",
    key: "combatEncounter",
    state: null,
  };

  it("passes the payload through as-is, including a null state", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(campaignMemberService, player);

    await expect(
      Subscription.pluginStateChanged.resolve(payload, undefined, context),
    ).resolves.toEqual(payload);
  });

  // The guard in subscribe() ran once, when the connection opened. Without
  // a per-event re-check, an ejected member keeps receiving table state for
  // as long as they hold the stream open.
  it("drops the event once the subscriber is no longer a member", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
    const context = makeContext(campaignMemberService, player);

    await expect(
      Subscription.pluginStateChanged.resolve(payload, undefined, context),
    ).resolves.toBeNull();
  });

  it("drops the event once the subscriber is banned", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(campaignMemberService, player);
    const banned = User.create({
      email: "player@example.com",
      password: "hashed-password-placeholder",
    });
    banned.ban();
    vi.mocked(context.userRepository.findById).mockResolvedValue(banned);

    await expect(
      Subscription.pluginStateChanged.resolve(payload, undefined, context),
    ).resolves.toBeNull();
  });

  // One event is published per mutation and fanned out to the whole table, so
  // without per-subscriber narrowing the live channel simply re-opens what
  // Query.pluginState closes.
  it("narrows the streamed state to what the subscriber may see", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(campaignMemberService, player);

    await expect(
      Subscription.pluginStateChanged.resolve(
        { ...payload, state: '{"participants":["pc-1","npc-1"]}' },
        undefined,
        context,
      ),
    ).resolves.toEqual({ ...payload, state: '["pc-1"]' });
  });

  it("streams every participant to a Storyteller", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      storytellerMembership,
    );
    const context = makeContext(campaignMemberService, player);

    await expect(
      Subscription.pluginStateChanged.resolve(
        { ...payload, state: '{"participants":["pc-1","npc-1"]}' },
        undefined,
        context,
      ),
    ).resolves.toEqual({ ...payload, state: '["pc-1","npc-1"]' });
  });

  // Re-derived per event, not read from the connection-scoped request cache:
  // an SSE connection is one request for its whole life, so a cached roster
  // would freeze visibility at whenever the first event arrived.
  it("re-reads the entity roster on every event", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(campaignMemberService, player);
    const event = { ...payload, state: '{"participants":["pc-1"]}' };

    await Subscription.pluginStateChanged.resolve(event, undefined, context);
    await Subscription.pluginStateChanged.resolve(event, undefined, context);

    expect(context.entityService.listVisibleEntityIds).toHaveBeenCalledTimes(2);
  });

  // The Postgres driver carries plugin state by reference — a large fight is
  // past NOTIFY's 8000 bytes — so the resolver re-loads the slot and still
  // narrows it per subscriber.
  it("re-loads a by-reference payload through the handler, then narrows it", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const registry = makeRegistry();
    const handler = vi.mocked(registry.find)("lanternfall", "x")!;
    vi.mocked(handler.load).mockResolvedValue(
      '{"participants":["pc-1","npc-1"]}',
    );
    vi.mocked(registry.find).mockReturnValue(handler);
    const context = makeContext(
      campaignMemberService,
      player,
      createPubSub<PubSubChannels>(),
      registry,
    );

    await expect(
      Subscription.pluginStateChanged.resolve(
        { ...payload, state: null, stateByReference: true },
        undefined,
        context,
      ),
    ).resolves.toEqual({ ...payload, state: '["pc-1"]' });
    expect(handler.load).toHaveBeenCalledWith("campaign-1");
  });

  it("reports a by-reference slot that has since been cleared as cleared", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const registry = makeRegistry();
    const handler = vi.mocked(registry.find)("lanternfall", "x")!;
    vi.mocked(handler.load).mockResolvedValue(null);
    vi.mocked(registry.find).mockReturnValue(handler);
    const context = makeContext(
      campaignMemberService,
      player,
      createPubSub<PubSubChannels>(),
      registry,
    );

    await expect(
      Subscription.pluginStateChanged.resolve(
        { ...payload, stateByReference: true },
        undefined,
        context,
      ),
    ).resolves.toEqual({ ...payload, state: null });
  });

  it("drops an event whose plugin has no registered handler to redact it", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const registry = makeRegistry();
    vi.mocked(registry.find).mockReturnValue(undefined);
    const context = makeContext(
      campaignMemberService,
      player,
      createPubSub<PubSubChannels>(),
      registry,
    );

    await expect(
      Subscription.pluginStateChanged.resolve(
        { ...payload, state: '{"participants":["npc-1"]}' },
        undefined,
        context,
      ),
    ).resolves.toBeNull();
  });
});
