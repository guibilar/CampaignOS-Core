import { describe, expect, it, vi } from "vitest";
import { createPubSub } from "graphql-yoga";
import {
  CampaignMember,
  DiceRoll,
  Entity,
  EntityVisibility,
  Session,
  SessionVisibility,
  User,
  canViewEntity,
  CampaignRole,
} from "@campaignos/domain";
import { Subscription } from "./Subscription";
import type { GraphQLContext } from "../../../../graphql/context";
import { RequestCache } from "../../../../graphql/requestCache";
import {
  ExecutionBudget,
  withExecutionBudget,
} from "../../../../graphql/executionBudget";
import type { DiceRolledPayload } from "../../../../graphql/pubsub";
import type { PubSubChannels } from "../../../../graphql/pubsub";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";
import type { SessionService } from "../../../sessions/application/SessionService";
import type { EntityService } from "../../../entities/application/EntityService";

function makeCampaignMemberService(): CampaignMemberService {
  return { getMembership: vi.fn() } as unknown as CampaignMemberService;
}

function makeSessionService(): SessionService {
  return {
    findSession: vi.fn(),
    listAttendeeUserIds: vi.fn().mockResolvedValue([]),
  } as unknown as SessionService;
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

const publicEntity = makeEntity("entity-public", EntityVisibility.PUBLIC);
const hiddenEntity = makeEntity("entity-hidden", EntityVisibility.STORYTELLER);

function makeEntityService(): EntityService {
  const entities = [publicEntity, hiddenEntity];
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

function makeContext(
  campaignMemberService: CampaignMemberService,
  sessionService: SessionService,
  currentUser: User | null,
  pubSub = createPubSub<PubSubChannels>(),
  entityService: EntityService = makeEntityService(),
): GraphQLContext {
  return {
    campaignMemberService,
    sessionService,
    entityService,
    requestCache: new RequestCache(entityService, campaignMemberService),
    // What the per-event reset in graphql/executionBudget.ts uses to give
    // each published event a cache of its own — see the "across events"
    // block at the bottom of this file.
    createRequestCache: () =>
      new RequestCache(entityService, campaignMemberService),
    executionBudget: new ExecutionBudget(),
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

const loggedOutUser = null;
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

function makeRoll(sessionId: string | null, entityId: string | null = null) {
  return DiceRoll.roll({
    campaignId: "campaign-1",
    sessionId,
    rollerUserId: "roller-1",
    entityId,
    label: "Keen Eyes",
    groups: [{ sides: 10, count: 1 }],
  });
}

describe("diceRolls Subscription.campaignDiceRolled.subscribe", () => {
  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const campaignMemberService = makeCampaignMemberService();
    const sessionService = makeSessionService();
    const context = makeContext(
      campaignMemberService,
      sessionService,
      loggedOutUser,
    );

    await expect(
      Subscription.campaignDiceRolled.subscribe(
        undefined,
        { campaignId: "campaign-1" },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
  });

  it("rejects with FORBIDDEN when not a campaign member", async () => {
    const campaignMemberService = makeCampaignMemberService();
    const sessionService = makeSessionService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
    const context = makeContext(campaignMemberService, sessionService, player);

    await expect(
      Subscription.campaignDiceRolled.subscribe(
        undefined,
        { campaignId: "campaign-1" },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
  });

  it("subscribes to the campaign's channel for a member and delivers a published roll", async () => {
    const campaignMemberService = makeCampaignMemberService();
    const sessionService = makeSessionService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(campaignMemberService, sessionService, player);

    const source = await Subscription.campaignDiceRolled.subscribe(
      undefined,
      { campaignId: "campaign-1" },
      context,
    );
    const iterator = source[Symbol.asyncIterator]();

    const nextPromise = iterator.next();
    const roll = makeRoll(null);
    context.pubSub.publish("campaignDiceRolled", "campaign-1", {
      diceRoll: roll,
    });

    const { value, done } = await nextPromise;
    expect(done).toBe(false);
    await expect(
      Subscription.campaignDiceRolled.resolve(value, undefined, context),
    ).resolves.toBe(roll);

    await iterator.return?.();
  });
});

describe("diceRolls Subscription.campaignDiceRolled.resolve", () => {
  it("returns null when the subscriber is logged out", async () => {
    const campaignMemberService = makeCampaignMemberService();
    const sessionService = makeSessionService();
    const context = makeContext(
      campaignMemberService,
      sessionService,
      loggedOutUser,
    );

    await expect(
      Subscription.campaignDiceRolled.resolve(
        { diceRoll: makeRoll(null) },
        undefined,
        context,
      ),
    ).resolves.toBeNull();
  });

  it("returns null when the subscriber is not a member of the roll's campaign", async () => {
    const campaignMemberService = makeCampaignMemberService();
    const sessionService = makeSessionService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
    const context = makeContext(campaignMemberService, sessionService, player);

    await expect(
      Subscription.campaignDiceRolled.resolve(
        { diceRoll: makeRoll(null) },
        undefined,
        context,
      ),
    ).resolves.toBeNull();
  });

  it("returns a session-less roll to any campaign member", async () => {
    const campaignMemberService = makeCampaignMemberService();
    const sessionService = makeSessionService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(campaignMemberService, sessionService, player);
    const roll = makeRoll(null);

    await expect(
      Subscription.campaignDiceRolled.resolve(
        { diceRoll: roll },
        undefined,
        context,
      ),
    ).resolves.toBe(roll);
  });

  it("returns null for a PRIVATE session's roll when the subscriber isn't an attendee", async () => {
    const campaignMemberService = makeCampaignMemberService();
    const sessionService = makeSessionService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const privateSession = Session.create({
      campaignId: "campaign-1",
      sessionNumber: 1,
      date: new Date("2024-01-01T00:00:00Z"),
    });
    privateSession.changeVisibility(SessionVisibility.PRIVATE);
    vi.mocked(sessionService.findSession).mockResolvedValue(privateSession);
    vi.mocked(sessionService.listAttendeeUserIds).mockResolvedValue([]);
    const context = makeContext(campaignMemberService, sessionService, player);
    const roll = makeRoll(privateSession.Id.toString());

    await expect(
      Subscription.campaignDiceRolled.resolve(
        { diceRoll: roll },
        undefined,
        context,
      ),
    ).resolves.toBeNull();
  });

  it("returns a PRIVATE session's roll to an attendee", async () => {
    const campaignMemberService = makeCampaignMemberService();
    const sessionService = makeSessionService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const privateSession = Session.create({
      campaignId: "campaign-1",
      sessionNumber: 1,
      date: new Date("2024-01-01T00:00:00Z"),
    });
    privateSession.changeVisibility(SessionVisibility.PRIVATE);
    vi.mocked(sessionService.findSession).mockResolvedValue(privateSession);
    vi.mocked(sessionService.listAttendeeUserIds).mockResolvedValue([
      player.Id.toString(),
    ]);
    const context = makeContext(campaignMemberService, sessionService, player);
    const roll = makeRoll(privateSession.Id.toString());

    await expect(
      Subscription.campaignDiceRolled.resolve(
        { diceRoll: roll },
        undefined,
        context,
      ),
    ).resolves.toBe(roll);
  });

  // The live feed carries the same GM-only labels the paged query does, so
  // the linked entity's visibility has to gate delivery here too.
  it("returns null for a roll linked to a STORYTELLER entity", async () => {
    const campaignMemberService = makeCampaignMemberService();
    const sessionService = makeSessionService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(campaignMemberService, sessionService, player);

    await expect(
      Subscription.campaignDiceRolled.resolve(
        { diceRoll: makeRoll(null, "entity-hidden") },
        undefined,
        context,
      ),
    ).resolves.toBeNull();
  });

  it("returns a roll linked to a PUBLIC entity to a player", async () => {
    const campaignMemberService = makeCampaignMemberService();
    const sessionService = makeSessionService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(campaignMemberService, sessionService, player);
    const roll = makeRoll(null, "entity-public");

    await expect(
      Subscription.campaignDiceRolled.resolve(
        { diceRoll: roll },
        undefined,
        context,
      ),
    ).resolves.toBe(roll);
  });

  // Exercises the resolver the way graphql-js actually calls it on a live
  // connection: through the wrapper schema.ts installs, against one context
  // object reused for every published event. That wrapper is where a new
  // execution begins, and where the per-event RequestCache replacement lives —
  // calling Subscription.campaignDiceRolled.resolve directly (as every test
  // above does) bypasses it, which is precisely how this leak survived
  // round 1.
  describe("across events on one connection", () => {
    /**
     * The subscription resolve as the schema exposes it: budget-wrapped, and
     * taking the fourth `info` argument graphql-js always supplies.
     */
    function wrappedResolve() {
      const [wrapped] = withExecutionBudget([{ Subscription }]);

      return wrapped.Subscription.campaignDiceRolled.resolve as unknown as (
        payload: DiceRolledPayload,
        args: unknown,
        context: GraphQLContext,
        info: unknown,
      ) => Promise<DiceRoll | null>;
    }

    // Only the wrapper's leaf check reads `info`, and a scalar-shaped return
    // type is enough to make it skip charging and get on with the reset.
    const leafInfo = { returnType: { name: "String" } };

    it("re-reads entity visibility per event rather than reusing the first event's roster", async () => {
      const campaignMemberService = makeCampaignMemberService();
      const sessionService = makeSessionService();
      vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
        playerMembership,
      );

      // The same NPC, before and after the Storyteller hides it. Two objects
      // rather than a mutation so the test cannot pass by accident through a
      // shared reference the cache happens to hold.
      const npcWhileVisible = makeEntity("entity-npc", EntityVisibility.PUBLIC);
      const npcOnceHidden = makeEntity(
        "entity-npc",
        EntityVisibility.STORYTELLER,
      );
      const entityService = {
        listVisibleEntityIds: vi.fn(visibleIdsOf([npcWhileVisible])),
        findEntity: vi.fn().mockResolvedValue(npcWhileVisible),
      } as unknown as EntityService;
      const context = makeContext(
        campaignMemberService,
        sessionService,
        player,
        createPubSub<PubSubChannels>(),
        entityService,
      );
      const resolve = wrappedResolve();

      // First roll: the NPC is PUBLIC, so the player sees it. This is also
      // what populated the connection-lifetime cache.
      const firstRoll = makeRoll(null, "entity-npc");
      await expect(
        resolve({ diceRoll: firstRoll }, undefined, context, leafInfo),
      ).resolves.toBe(firstRoll);

      // The Storyteller flips the NPC to STORYTELLER mid-session.
      vi.mocked(entityService.listVisibleEntityIds).mockImplementation(
        visibleIdsOf([npcOnceHidden]),
      );
      vi.mocked(entityService.findEntity).mockResolvedValue(npcOnceHidden);

      // Every later roll for that NPC — label, dice and totals — must stop
      // reaching the player who already had the feed open. Before the
      // per-event cache reset this resolved to the roll for the life of the
      // SSE connection.
      const secondRoll = makeRoll(null, "entity-npc");
      await expect(
        resolve({ diceRoll: secondRoll }, undefined, context, leafInfo),
      ).resolves.toBeNull();

      // Re-read, not re-used: one roster query per event.
      expect(entityService.listVisibleEntityIds).toHaveBeenCalledTimes(2);
    });

    it("keeps memoizing within a single event", async () => {
      const campaignMemberService = makeCampaignMemberService();
      const sessionService = makeSessionService();
      vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
        playerMembership,
      );
      const entityService = makeEntityService();
      const context = makeContext(
        campaignMemberService,
        sessionService,
        player,
        createPubSub<PubSubChannels>(),
        entityService,
      );
      const resolve = wrappedResolve();

      await resolve(
        { diceRoll: makeRoll(null, "entity-public") },
        undefined,
        context,
        leafInfo,
      );

      // The point of the fix is a fresh cache per event, not no cache: within
      // one event the roster is still fetched once, however many resolvers ask
      // for it.
      const cache = context.requestCache;
      const viewer = { userId: player.Id.toString(), role: "PLAYER" as const };
      await cache.visibleEntityIds(entityService, "campaign-1", viewer);
      await cache.visibleEntityIds(entityService, "campaign-1", viewer);

      expect(entityService.listVisibleEntityIds).toHaveBeenCalledTimes(1);
    });
  });

  it("returns a roll linked to a STORYTELLER entity to a Storyteller", async () => {
    const campaignMemberService = makeCampaignMemberService();
    const sessionService = makeSessionService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      storytellerMembership,
    );
    const context = makeContext(campaignMemberService, sessionService, player);
    const roll = makeRoll(null, "entity-hidden");

    await expect(
      Subscription.campaignDiceRolled.resolve(
        { diceRoll: roll },
        undefined,
        context,
      ),
    ).resolves.toBe(roll);
  });
});
