import { describe, expect, it, vi } from "vitest";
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
import { Query } from "./Query";
import type { GraphQLContext } from "../../../../graphql/context";
import { RequestCache } from "../../../../graphql/requestCache";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";
import type { CampaignService } from "../../../campaigns/application/CampaignService";
import type { EntityService } from "../../../entities/application/EntityService";

function makeRegistry(): PluginStateHandlerRegistry {
  return { register: vi.fn(), find: vi.fn(), isMemberMethod: vi.fn() };
}

function makeCampaignMemberService(): CampaignMemberService {
  return { getMembership: vi.fn() } as unknown as CampaignMemberService;
}

// Defaults to the same system every positive-path test's pluginId matches
// ("lanternfall"), so the campaign-system gate added to Query.pluginState
// doesn't affect existing coverage; tests for the gate itself override it.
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

// Stand-in for a plugin's handler: it reports which entity ids the host said
// this viewer may see, which is exactly what the real Lanternfall handler filters its
// participant list by.
function makeHandler(state: string | null) {
  return {
    key: "combatEncounter",
    load: vi.fn().mockResolvedValue(state),
    invoke: vi.fn(),
    redactForViewer: vi.fn((raw: string | null, viewer: PluginStateViewer) =>
      raw === null
        ? null
        : JSON.stringify(
            (JSON.parse(raw) as { participants: string[] }).participants.filter(
              (entityId) => viewer.canSeeEntity(entityId),
            ),
          ),
    ),
  };
}

const authenticatedUser = User.create({
  email: "user@example.com",
  password: "hashed-password-placeholder",
});
const membership = CampaignMember.create({
  campaignId: "campaign-1",
  userId: authenticatedUser.Id,
  role: "PLAYER",
});
const storytellerMembership = CampaignMember.create({
  campaignId: "campaign-1",
  userId: authenticatedUser.Id,
  role: "STORYTELLER",
});

function makeContext(
  pluginStateHandlerRegistry: PluginStateHandlerRegistry,
  campaignMemberService: CampaignMemberService,
  currentUser: User | null,
  entityService: EntityService = makeEntityService(),
  campaignService: CampaignService = makeCampaignService(),
): GraphQLContext {
  return {
    pluginStateHandlerRegistry,
    campaignMemberService,
    campaignService,
    entityService,
    requestCache: new RequestCache(entityService, campaignMemberService),
    currentUser,
  } as GraphQLContext;
}

describe("pluginState Query.pluginState", () => {
  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const registry = makeRegistry();
    const campaignMemberService = makeCampaignMemberService();
    const context = makeContext(registry, campaignMemberService, null);

    await expect(
      Query.pluginState(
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

  it("returns null when no handler is registered for that plugin/key", async () => {
    const registry = makeRegistry();
    vi.mocked(registry.find).mockReturnValue(undefined);
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    const context = makeContext(
      registry,
      campaignMemberService,
      authenticatedUser,
      undefined,
      makeCampaignService("unknown-plugin"),
    );

    const result = await Query.pluginState(
      undefined,
      { campaignId: "campaign-1", pluginId: "unknown-plugin", key: "x" },
      context,
    );

    expect(result).toBeNull();
  });

  it("rejects with BAD_USER_INPUT when the campaign doesn't declare this plugin's system", async () => {
    const registry = makeRegistry();
    const handler = makeHandler('{"participants":["pc-1"]}');
    vi.mocked(registry.find).mockReturnValue(handler);
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    const context = makeContext(
      registry,
      campaignMemberService,
      authenticatedUser,
      undefined,
      makeCampaignService(null),
    );

    await expect(
      Query.pluginState(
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

  it("loads and wraps the handler's opaque state", async () => {
    const registry = makeRegistry();
    const handler = makeHandler('{"participants":["pc-1"]}');
    vi.mocked(registry.find).mockReturnValue(handler);
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    const context = makeContext(
      registry,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Query.pluginState(
      undefined,
      {
        campaignId: "campaign-1",
        pluginId: "lanternfall",
        key: "combatEncounter",
      },
      context,
    );

    expect(result).toEqual({
      campaignId: "campaign-1",
      pluginId: "lanternfall",
      key: "combatEncounter",
      state: '["pc-1"]',
    });
  });

  // The Combat window is player-facing on purpose, so the fix isn't a role
  // gate — it's that the ids inside the payload depend on who is reading.
  it("tells the handler a player cannot see a STORYTELLER entity", async () => {
    const registry = makeRegistry();
    const handler = makeHandler('{"participants":["pc-1","npc-1"]}');
    vi.mocked(registry.find).mockReturnValue(handler);
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    const context = makeContext(
      registry,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Query.pluginState(
      undefined,
      {
        campaignId: "campaign-1",
        pluginId: "lanternfall",
        key: "combatEncounter",
      },
      context,
    );

    expect(result).toMatchObject({ state: '["pc-1"]' });
    expect(result?.state).not.toContain("npc-1");
  });

  it("still hands a Storyteller every participant", async () => {
    const registry = makeRegistry();
    const handler = makeHandler('{"participants":["pc-1","npc-1"]}');
    vi.mocked(registry.find).mockReturnValue(handler);
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      storytellerMembership,
    );
    const context = makeContext(
      registry,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Query.pluginState(
      undefined,
      {
        campaignId: "campaign-1",
        pluginId: "lanternfall",
        key: "combatEncounter",
      },
      context,
    );

    expect(result).toMatchObject({ state: '["pc-1","npc-1"]' });
    // Storyteller-tier sees every entity, so the roster is never read.
    expect(context.entityService.listVisibleEntityIds).not.toHaveBeenCalled();
  });

  it("passes a cleared slot through without asking the roster", async () => {
    const registry = makeRegistry();
    const handler = makeHandler(null);
    vi.mocked(registry.find).mockReturnValue(handler);
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    const context = makeContext(
      registry,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Query.pluginState(
      undefined,
      {
        campaignId: "campaign-1",
        pluginId: "lanternfall",
        key: "combatEncounter",
      },
      context,
    );

    expect(result).toMatchObject({ state: null });
  });
});
