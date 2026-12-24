import { describe, expect, it, vi } from "vitest";
import { Campaign, CampaignMember, User } from "@campaignos/domain";
import type { PluginStateHandlerRegistry } from "@campaignos/plugin-runtime";
import { Mutation } from "./Mutation";
import { pluginStateScope } from "../guards";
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
// ("lanternfall"), so the campaign-system gate added to
// Mutation.mutatePluginState doesn't affect existing coverage; the gate's own
// test overrides it.
function makeCampaignService(systemId: string | null = "lanternfall") {
  return {
    getCampaignById: vi
      .fn()
      .mockResolvedValue(Campaign.create({ name: "Table", systemId })),
  } as unknown as CampaignService;
}

function makeContext(
  pluginStateHandlerRegistry: PluginStateHandlerRegistry,
  campaignMemberService: CampaignMemberService,
  currentUser: User | null,
  campaignService: CampaignService = makeCampaignService(),
): GraphQLContext {
  return {
    pluginStateHandlerRegistry,
    campaignMemberService,
    campaignService,
    requestCache: new RequestCache(
      {} as unknown as EntityService,
      campaignMemberService,
    ),
    currentUser,
    pubSub: { publish: vi.fn() },
  } as unknown as GraphQLContext;
}

const authenticatedUser = User.create({
  email: "user@example.com",
  password: "hashed-password-placeholder",
});

function makeMembership(role: CampaignMember["Role"]) {
  return CampaignMember.create({
    campaignId: "campaign-1",
    userId: authenticatedUser.Id,
    role,
  });
}

describe("pluginState Mutation.mutatePluginState", () => {
  it("rejects a PLAYER — writing plugin state is Storyteller-tier only, same as updateEntity", async () => {
    const registry = makeRegistry();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      makeMembership("PLAYER"),
    );
    const context = makeContext(
      registry,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Mutation.mutatePluginState(
        undefined,
        {
          campaignId: "campaign-1",
          pluginId: "lanternfall",
          key: "combatEncounter",
          method: "start",
          argsJson: "{}",
        },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(registry.find).not.toHaveBeenCalled();
  });

  it("throws NOT_FOUND when no handler is registered", async () => {
    const registry = makeRegistry();
    vi.mocked(registry.find).mockReturnValue(undefined);
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      makeMembership("OWNER"),
    );
    const context = makeContext(
      registry,
      campaignMemberService,
      authenticatedUser,
      makeCampaignService("unknown-plugin"),
    );

    await expect(
      Mutation.mutatePluginState(
        undefined,
        {
          campaignId: "campaign-1",
          pluginId: "unknown-plugin",
          key: "x",
          method: "start",
          argsJson: "{}",
        },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "NOT_FOUND" } });
  });

  it("rejects with BAD_USER_INPUT when the campaign doesn't declare this plugin's system", async () => {
    const registry = makeRegistry();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      makeMembership("OWNER"),
    );
    const context = makeContext(
      registry,
      campaignMemberService,
      authenticatedUser,
      makeCampaignService(null),
    );

    await expect(
      Mutation.mutatePluginState(
        undefined,
        {
          campaignId: "campaign-1",
          pluginId: "lanternfall",
          key: "combatEncounter",
          method: "start",
          argsJson: "{}",
        },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "BAD_USER_INPUT" } });
    expect(registry.find).not.toHaveBeenCalled();
  });

  it("invokes the handler, publishes the change, and returns the wrapped state", async () => {
    const registry = makeRegistry();
    const invoke = vi.fn().mockResolvedValue('{"round":2}');
    vi.mocked(registry.find).mockReturnValue({
      key: "combatEncounter",
      load: vi.fn(),
      invoke,
      // The write path publishes what invoke returned; narrowing to a viewer
      // happens on the read paths, per reader.
      redactForViewer: (state: string | null) => state,
    });
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      makeMembership("STORYTELLER"),
    );
    const context = makeContext(
      registry,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Mutation.mutatePluginState(
      undefined,
      {
        campaignId: "campaign-1",
        pluginId: "lanternfall",
        key: "combatEncounter",
        method: "advanceTurn",
        argsJson: "{}",
      },
      context,
    );

    expect(invoke).toHaveBeenCalledWith("campaign-1", "advanceTurn", "{}", {
      userId: authenticatedUser.Id.toString(),
      isWriter: true,
    });
    expect(result).toEqual({
      campaignId: "campaign-1",
      pluginId: "lanternfall",
      key: "combatEncounter",
      state: '{"round":2}',
    });
    expect(context.pubSub.publish).toHaveBeenCalledWith(
      "pluginStateChanged",
      // Built by pluginStateScope, which the subscriber also calls — the two
      // must agree exactly or events are published to a channel nobody is
      // listening on, silently. Length-prefixed so a ":" inside a
      // caller-supplied key cannot collide with another slot.
      pluginStateScope("campaign-1", "lanternfall", "combatEncounter"),
      result,
    );
  });

  // The one mutation whose payload size is content-controlled, and its result
  // fans out over NOTIFY, which has a hard 8000-byte ceiling. Bounding the
  // input here is what stops the transport having to drop — or, before this,
  // throw on — a write that had already committed.
  it("rejects an oversize argsJson before it reaches the handler", async () => {
    const registry = makeRegistry();
    const invoke = vi.fn();
    vi.mocked(registry.find).mockReturnValue({
      key: "combatEncounter",
      load: vi.fn(),
      invoke,
      redactForViewer: (state: string | null) => state,
    });
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      makeMembership("STORYTELLER"),
    );
    const context = makeContext(
      registry,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Mutation.mutatePluginState(
        undefined,
        {
          campaignId: "campaign-1",
          pluginId: "lanternfall",
          key: "combatEncounter",
          method: "advanceTurn",
          argsJson: "x".repeat(50_001),
        },
        context,
      ),
    ).rejects.toThrow(/too large/i);

    expect(invoke).not.toHaveBeenCalled();
    expect(context.pubSub.publish).not.toHaveBeenCalled();
  });

  // A large state is a large fight, not an error. The handler has already
  // committed by the time it returns, so refusing here reported a saved
  // action as a failure and left the table unbroadcast; the payload now
  // travels by reference on the Postgres driver, so its size is no concern.
  it("publishes a state past NOTIFY's size instead of failing the saved write", async () => {
    const big = "Ñ".repeat(12_000);
    const registry = makeRegistry();
    vi.mocked(registry.find).mockReturnValue({
      key: "combatEncounter",
      load: vi.fn(),
      invoke: vi.fn().mockResolvedValue(big),
      redactForViewer: (state: string | null) => state,
    });
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      makeMembership("STORYTELLER"),
    );
    const context = makeContext(
      registry,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Mutation.mutatePluginState(
      undefined,
      {
        campaignId: "campaign-1",
        pluginId: "lanternfall",
        key: "combatEncounter",
        method: "advanceTurn",
        argsJson: "{}",
      },
      context,
    );

    expect(result?.state).toBe(big);
    expect(context.pubSub.publish).toHaveBeenCalledWith(
      "pluginStateChanged",
      expect.any(String),
      expect.objectContaining({ state: big }),
    );
  });

  describe("member methods", () => {
    const memberArgs = {
      campaignId: "campaign-1",
      pluginId: "lanternfall",
      key: "combatEncounter",
      method: "answerReaction",
      argsJson: '{"kind":"dodge"}',
    };

    function memberContext(
      role: CampaignMember["Role"],
      options: {
        isMemberMethod?: boolean;
        scenario?: boolean;
        visibleIds?: string[];
      } = {},
    ) {
      const registry = makeRegistry();
      vi.mocked(registry.isMemberMethod).mockReturnValue(
        options.isMemberMethod ?? true,
      );
      const invoke = vi.fn().mockResolvedValue('{"full":true}');
      const redactForViewer = vi.fn(
        (state: string | null, viewer: { canSeeEntity(id: string): boolean }) =>
          `${state}|redacted:${viewer.canSeeEntity("pc-1")}`,
      );
      vi.mocked(registry.find).mockReturnValue({
        load: vi.fn(),
        invoke,
        redactForViewer,
      });
      const campaignMemberService = makeCampaignMemberService();
      vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
        makeMembership(role),
      );
      const campaignService = {
        getCampaignById: vi.fn().mockResolvedValue(
          Campaign.create({
            name: "Table",
            systemId: "lanternfall",
            ...(options.scenario ? { kind: "SCENARIO" as const } : {}),
          }),
        ),
      } as unknown as CampaignService;
      const entityService = {
        listVisibleEntityIds: vi
          .fn()
          .mockResolvedValue(new Set(options.visibleIds ?? ["pc-1"])),
      } as unknown as EntityService;
      const context = {
        ...makeContext(
          registry,
          campaignMemberService,
          authenticatedUser,
          campaignService,
        ),
        entityService,
        requestCache: new RequestCache(entityService, campaignMemberService),
      } as unknown as GraphQLContext;
      return { context, registry, invoke, redactForViewer };
    }

    it("lets a PLAYER invoke a method the registration lists, as a non-writer actor", async () => {
      const { context, registry, invoke } = memberContext("PLAYER");

      await Mutation.mutatePluginState(undefined, memberArgs, context);

      expect(registry.isMemberMethod).toHaveBeenCalledWith(
        "lanternfall",
        "combatEncounter",
        "answerReaction",
      );
      expect(invoke).toHaveBeenCalledWith(
        "campaign-1",
        "answerReaction",
        '{"kind":"dodge"}',
        { userId: authenticatedUser.Id.toString(), isWriter: false },
      );
    });

    it("returns a PLAYER the state redacted for them, and publishes the full state", async () => {
      const { context, redactForViewer } = memberContext("PLAYER");

      const result = await Mutation.mutatePluginState(
        undefined,
        memberArgs,
        context,
      );

      expect(redactForViewer).toHaveBeenCalledTimes(1);
      expect(result?.state).toBe('{"full":true}|redacted:true');
      expect(context.pubSub.publish).toHaveBeenCalledWith(
        "pluginStateChanged",
        expect.any(String),
        expect.objectContaining({ state: '{"full":true}' }),
      );
    });

    it("refuses a PLAYER a method the registration does not list", async () => {
      const { context, invoke } = memberContext("PLAYER", {
        isMemberMethod: false,
      });

      await expect(
        Mutation.mutatePluginState(
          undefined,
          { ...memberArgs, method: "setPendingReaction" },
          context,
        ),
      ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
      expect(invoke).not.toHaveBeenCalled();
    });

    it("refuses an OBSERVER even a member method", async () => {
      const { context, invoke } = memberContext("OBSERVER");

      await expect(
        Mutation.mutatePluginState(undefined, memberArgs, context),
      ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
      expect(invoke).not.toHaveBeenCalled();
    });

    it("refuses a PLAYER's member method in a scenario workspace", async () => {
      const { context, invoke } = memberContext("PLAYER", { scenario: true });

      await expect(
        Mutation.mutatePluginState(undefined, memberArgs, context),
      ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
      expect(invoke).not.toHaveBeenCalled();
    });

    it("still refuses a PLAYER a member method of a plugin the campaign doesn't use", async () => {
      const { context, invoke } = memberContext("PLAYER");

      await expect(
        Mutation.mutatePluginState(
          undefined,
          { ...memberArgs, pluginId: "otherworld" },
          context,
        ),
      ).rejects.toMatchObject({ extensions: { code: "BAD_USER_INPUT" } });
      expect(invoke).not.toHaveBeenCalled();
    });

    it("hands a writer the unredacted state and a writer actor", async () => {
      const { context, invoke, redactForViewer } =
        memberContext("CO_STORYTELLER");

      const result = await Mutation.mutatePluginState(
        undefined,
        memberArgs,
        context,
      );

      expect(invoke).toHaveBeenCalledWith(
        "campaign-1",
        "answerReaction",
        '{"kind":"dodge"}',
        { userId: authenticatedUser.Id.toString(), isWriter: true },
      );
      expect(redactForViewer).not.toHaveBeenCalled();
      expect(result?.state).toBe('{"full":true}');
    });
  });
});
