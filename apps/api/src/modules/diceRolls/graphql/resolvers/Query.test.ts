import { describe, expect, it, vi } from "vitest";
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
  EntityCategory,
} from "@campaignos/domain";
import { Query } from "./Query";
import {
  isSealedCursor,
  sealCursor,
  unsealCursor,
} from "../../../../graphql/sealedCursor";
import type { GraphQLContext } from "../../../../graphql/context";
import { RequestCache } from "../../../../graphql/requestCache";
import { ExecutionBudget } from "../../../../graphql/executionBudget";
import { DiceRollService } from "../../application/DiceRollService";
import type { SessionService } from "../../../sessions/application/SessionService";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";
import type { EntityService } from "../../../entities/application/EntityService";

// The real service, with only its unfiltered page read (and the deleted-entity
// lookup) stubbed: these tests drive the query end to end — guards, cursor
// unsealing, the service's visibility scan, cursor sealing — and assert on the
// reads it makes.
function makeDiceRollService(): DiceRollService {
  const service = new DiceRollService(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  vi.spyOn(service, "listCampaignRolls").mockImplementation(vi.fn());
  vi.spyOn(service, "findLinkedEntityAccess").mockResolvedValue(null);
  return service;
}

function makeSessionService(): SessionService {
  return {
    findSession: vi.fn(),
    listAttendeeUserIds: vi.fn().mockResolvedValue([]),
  } as unknown as SessionService;
}

function makeCampaignMemberService(): CampaignMemberService {
  return { getMembership: vi.fn() } as unknown as CampaignMemberService;
}

function makeEntity(id: string, visibility: EntityVisibility): Entity {
  const entity = Entity.create({
    campaignId: "campaign-1",
    type: "Character",
    category: "CHARACTER",
    name: `Entity ${id}`,
    visibility,
  });
  // The roll fixtures below reference entities by these fixed ids.
  Object.defineProperty(entity, "Id", {
    value: { toString: () => id },
    configurable: true,
  });
  return entity;
}

const publicEntity = makeEntity("entity-public", EntityVisibility.PUBLIC);
const hiddenEntity = makeEntity("entity-hidden", EntityVisibility.STORYTELLER);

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

// The entity-scoped guard reads the *supplied* entityId through findEntity;
// the per-roll guard reads the visible entity ids.
function makeEntityService(
  entities: Entity[] = [publicEntity, hiddenEntity],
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

function makeContext(
  diceRollService: DiceRollService,
  sessionService: SessionService,
  campaignMemberService: CampaignMemberService,
  currentUser: User | null,
  entityService: EntityService = makeEntityService(),
): GraphQLContext {
  return {
    diceRollService,
    sessionService,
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

const playerMembership = CampaignMember.create({
  campaignId: "campaign-1",
  userId: authenticatedUser.Id,
  role: "PLAYER",
});
const storytellerMembership = CampaignMember.create({
  campaignId: "campaign-1",
  userId: authenticatedUser.Id,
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

// Rolls with a pinned createdAt, so the cursor the resolver hands to the next
// round can be asserted exactly. DiceRoll.roll() stamps Date.now(), which ties
// several fixtures to the same millisecond.
function makeRollAt(isoDate: string, entityId: string | null = null) {
  const roll = makeRoll(null, entityId);
  Object.defineProperty(roll, "CreatedAt", {
    value: new Date(isoDate),
    configurable: true,
  });
  return roll;
}

describe("diceRolls Query.campaignDiceRolls", () => {
  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const diceRollService = makeDiceRollService();
    const sessionService = makeSessionService();
    const campaignMemberService = makeCampaignMemberService();
    const context = makeContext(
      diceRollService,
      sessionService,
      campaignMemberService,
      loggedOutUser,
    );

    await expect(
      Query.campaignDiceRolls(undefined, { campaignId: "campaign-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
    expect(diceRollService.listCampaignRolls).not.toHaveBeenCalled();
  });

  it("rejects with FORBIDDEN when not a campaign member", async () => {
    const diceRollService = makeDiceRollService();
    const sessionService = makeSessionService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
    const context = makeContext(
      diceRollService,
      sessionService,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Query.campaignDiceRolls(undefined, { campaignId: "campaign-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(diceRollService.listCampaignRolls).not.toHaveBeenCalled();
  });

  it("rejects an unparseable before cursor as a validation error, not an Invalid Date query", async () => {
    const diceRollService = makeDiceRollService();
    const sessionService = makeSessionService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(
      diceRollService,
      sessionService,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Query.campaignDiceRolls(
        undefined,
        { campaignId: "campaign-1", before: "not-a-date" },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "BAD_USER_INPUT" } });
    expect(diceRollService.listCampaignRolls).not.toHaveBeenCalled();
  });

  it("delegates paging to the service, reading a fixed scan page", async () => {
    const diceRollService = makeDiceRollService();
    const sessionService = makeSessionService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const publicRoll = makeRoll(null);
    vi.mocked(diceRollService.listCampaignRolls).mockResolvedValue({
      rolls: [publicRoll],
      hasMore: false,
    });
    const context = makeContext(
      diceRollService,
      sessionService,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Query.campaignDiceRolls(
      undefined,
      { campaignId: "campaign-1" },
      context,
    );

    expect(diceRollService.listCampaignRolls).toHaveBeenCalledWith(
      "campaign-1",
      null,
      100,
      undefined,
    );
    expect(result).toMatchObject({ rolls: [publicRoll], hasMore: false });
  });

  it("passes through an explicit before cursor and limit", async () => {
    const diceRollService = makeDiceRollService();
    const sessionService = makeSessionService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    vi.mocked(diceRollService.listCampaignRolls).mockResolvedValue({
      rolls: [],
      hasMore: false,
    });
    const context = makeContext(
      diceRollService,
      sessionService,
      campaignMemberService,
      authenticatedUser,
    );

    await Query.campaignDiceRolls(
      undefined,
      {
        campaignId: "campaign-1",
        before: "2026-01-01T00:00:00.000Z",
        limit: 10,
      },
      context,
    );

    // A bare timestamp is the legacy cursor: decoded with no id half, so the
    // repository keeps the old strict-`<` meaning for it.
    expect(diceRollService.listCampaignRolls).toHaveBeenCalledWith(
      "campaign-1",
      { createdAt: new Date("2026-01-01T00:00:00.000Z"), id: null },
      100,
      undefined,
    );
  });

  it("clamps an over-large limit to the max page size (DoS backstop)", async () => {
    const diceRollService = makeDiceRollService();
    const sessionService = makeSessionService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    vi.mocked(diceRollService.listCampaignRolls).mockResolvedValue({
      rolls: [],
      hasMore: false,
    });
    const context = makeContext(
      diceRollService,
      sessionService,
      campaignMemberService,
      authenticatedUser,
    );

    await Query.campaignDiceRolls(
      undefined,
      { campaignId: "campaign-1", limit: 100000000 },
      context,
    );

    expect(diceRollService.listCampaignRolls).toHaveBeenCalledWith(
      "campaign-1",
      null,
      100,
      undefined,
    );
  });

  it("floors a zero or negative limit to at least one", async () => {
    const diceRollService = makeDiceRollService();
    const sessionService = makeSessionService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const first = makeRollAt("2026-01-01T00:00:02.000Z");
    const second = makeRollAt("2026-01-01T00:00:01.000Z");
    vi.mocked(diceRollService.listCampaignRolls).mockResolvedValue({
      rolls: [first, second],
      hasMore: false,
    });
    const context = makeContext(
      diceRollService,
      sessionService,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Query.campaignDiceRolls(
      undefined,
      { campaignId: "campaign-1", limit: -5 },
      context,
    );

    expect(result).toMatchObject({ rolls: [first], hasMore: true });
  });

  it("narrows the feed to one entity when entityId is given", async () => {
    const diceRollService = makeDiceRollService();
    const sessionService = makeSessionService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    vi.mocked(diceRollService.listCampaignRolls).mockResolvedValue({
      rolls: [],
      hasMore: false,
    });
    const context = makeContext(
      diceRollService,
      sessionService,
      campaignMemberService,
      authenticatedUser,
    );

    await Query.campaignDiceRolls(
      undefined,
      { campaignId: "campaign-1", entityId: "entity-public" },
      context,
    );

    expect(diceRollService.listCampaignRolls).toHaveBeenCalledWith(
      "campaign-1",
      null,
      100,
      "entity-public",
    );
  });

  // Existence oracle: the per-roll redaction only blanks attribution, so an
  // entity-scoped page would otherwise hand a player a hidden NPC's whole
  // roll history — and confirm the id it was given is real.
  it("returns an empty page when a player scopes the feed to a STORYTELLER entity", async () => {
    const diceRollService = makeDiceRollService();
    const sessionService = makeSessionService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(
      diceRollService,
      sessionService,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Query.campaignDiceRolls(
      undefined,
      { campaignId: "campaign-1", entityId: "entity-hidden" },
      context,
    );

    expect(result).toMatchObject({ rolls: [], hasMore: false });
    expect(diceRollService.listCampaignRolls).not.toHaveBeenCalled();
  });

  it("returns an empty page when a player scopes the feed to an unknown entity id", async () => {
    const diceRollService = makeDiceRollService();
    const sessionService = makeSessionService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(
      diceRollService,
      sessionService,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Query.campaignDiceRolls(
      undefined,
      { campaignId: "campaign-1", entityId: "entity-nonexistent" },
      context,
    );

    expect(result).toMatchObject({ rolls: [], hasMore: false });
    expect(diceRollService.listCampaignRolls).not.toHaveBeenCalled();
  });

  describe("scoped to a soft-deleted entity", () => {
    async function scopedFeed(access: {
      Visibility: EntityVisibility;
      OwnerUserId: string | null;
    }) {
      const diceRollService = makeDiceRollService();
      vi.mocked(diceRollService.findLinkedEntityAccess).mockResolvedValue({
        ...access,
        Category: EntityCategory.CHARACTER,
        SheetPublic: false,
      });
      const roll = makeRoll(null, "entity-gone");
      vi.mocked(diceRollService.listCampaignRolls).mockResolvedValue({
        rolls: [roll],
        hasMore: false,
      });
      const campaignMemberService = makeCampaignMemberService();
      vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
        playerMembership,
      );
      const context = makeContext(
        diceRollService,
        makeSessionService(),
        campaignMemberService,
        authenticatedUser,
      );
      const result = await Query.campaignDiceRolls(
        undefined,
        { campaignId: "campaign-1", entityId: "entity-gone" },
        context,
      );
      return { result, roll, diceRollService };
    }

    it("serves the owner their retired character's roll history", async () => {
      const { result, roll } = await scopedFeed({
        Visibility: EntityVisibility.PRIVATE,
        OwnerUserId: playerMembership.UserId.toString(),
      });

      expect(result).toMatchObject({ rolls: [roll], hasMore: false });
    });

    it("still refuses a deleted entity the player could not see", async () => {
      const { result, diceRollService } = await scopedFeed({
        Visibility: EntityVisibility.STORYTELLER,
        OwnerUserId: null,
      });

      expect(result).toMatchObject({ rolls: [], hasMore: false });
      expect(diceRollService.listCampaignRolls).not.toHaveBeenCalled();
    });
  });

  it("still serves a STORYTELLER entity's roll history to a Storyteller", async () => {
    const diceRollService = makeDiceRollService();
    const sessionService = makeSessionService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      storytellerMembership,
    );
    const roll = makeRoll(null, "entity-hidden");
    vi.mocked(diceRollService.listCampaignRolls).mockResolvedValue({
      rolls: [roll],
      hasMore: false,
    });
    const context = makeContext(
      diceRollService,
      sessionService,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Query.campaignDiceRolls(
      undefined,
      { campaignId: "campaign-1", entityId: "entity-hidden" },
      context,
    );

    expect(result).toMatchObject({ rolls: [roll], hasMore: false });
    expect(diceRollService.listCampaignRolls).toHaveBeenCalledWith(
      "campaign-1",
      null,
      100,
      "entity-hidden",
    );
  });

  // The unfiltered feed needs the same rule: a roll linked to a hidden entity
  // carries a free-text label that is itself GM-only content, so blanking the
  // link (DiceRoll.entityId) is not enough — the row has to go.
  it("drops a roll linked to a STORYTELLER entity from the unfiltered feed", async () => {
    const diceRollService = makeDiceRollService();
    const sessionService = makeSessionService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const visibleRoll = makeRoll(null, "entity-public");
    const unlinkedRoll = makeRoll(null);
    const hiddenRoll = makeRoll(null, "entity-hidden");
    vi.mocked(diceRollService.listCampaignRolls).mockResolvedValue({
      rolls: [visibleRoll, unlinkedRoll, hiddenRoll],
      hasMore: false,
    });
    const context = makeContext(
      diceRollService,
      sessionService,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Query.campaignDiceRolls(
      undefined,
      { campaignId: "campaign-1" },
      context,
    );

    expect(result).toEqual({
      rolls: [visibleRoll, unlinkedRoll],
      hasMore: false,
      nextBefore: null,
    });
    // One roster read for the whole page, not one lookup per roll.
    expect(context.entityService.listVisibleEntityIds).toHaveBeenCalledTimes(1);
  });

  it("keeps every linked roll in the unfiltered feed for a Storyteller", async () => {
    const diceRollService = makeDiceRollService();
    const sessionService = makeSessionService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      storytellerMembership,
    );
    const visibleRoll = makeRoll(null, "entity-public");
    const hiddenRoll = makeRoll(null, "entity-hidden");
    vi.mocked(diceRollService.listCampaignRolls).mockResolvedValue({
      rolls: [visibleRoll, hiddenRoll],
      hasMore: false,
      nextBefore: null,
    });
    const context = makeContext(
      diceRollService,
      sessionService,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Query.campaignDiceRolls(
      undefined,
      { campaignId: "campaign-1" },
      context,
    );

    expect(result).toEqual({
      rolls: [visibleRoll, hiddenRoll],
      hasMore: false,
      nextBefore: null,
    });
    // Storyteller-tier sees every entity, so the roster is never read.
    expect(context.entityService.listVisibleEntityIds).not.toHaveBeenCalled();
  });

  // A miss on the cached roster falls back to a live read so an NPC created
  // after a subscription opened doesn't have its rolls silently dropped.
  it("falls back to a live lookup for a roll whose entity is not in the cached roster", async () => {
    const diceRollService = makeDiceRollService();
    const sessionService = makeSessionService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const freshEntity = makeEntity("entity-fresh", EntityVisibility.PUBLIC);
    const entityService = makeEntityService([publicEntity, hiddenEntity]);
    vi.mocked(entityService.findEntity).mockResolvedValue(freshEntity);
    const roll = makeRoll(null, "entity-fresh");
    vi.mocked(diceRollService.listCampaignRolls).mockResolvedValue({
      rolls: [roll],
      hasMore: false,
    });
    const context = makeContext(
      diceRollService,
      sessionService,
      campaignMemberService,
      authenticatedUser,
      entityService,
    );

    const result = await Query.campaignDiceRolls(
      undefined,
      { campaignId: "campaign-1" },
      context,
    );

    expect(result).toMatchObject({ rolls: [roll], hasMore: false });
  });

  describe("a roll whose linked entity was soft-deleted", () => {
    async function readFeed(
      access: {
        Visibility: EntityVisibility;
        OwnerUserId: string | null;
      } | null,
    ) {
      const diceRollService = makeDiceRollService();
      const findLinkedEntityAccess = vi.fn().mockResolvedValue(access);
      Object.assign(diceRollService, { findLinkedEntityAccess });
      const sessionService = makeSessionService();
      const campaignMemberService = makeCampaignMemberService();
      vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
        playerMembership,
      );
      const entityService = makeEntityService([publicEntity, hiddenEntity]);
      // Live reads skip deleted rows.
      vi.mocked(entityService.findEntity).mockResolvedValue(null);
      const rolls = [
        makeRoll(null, "entity-gone"),
        makeRoll(null, "entity-gone"),
      ];
      vi.mocked(diceRollService.listCampaignRolls).mockResolvedValue({
        rolls,
        hasMore: false,
      });
      const context = makeContext(
        diceRollService,
        sessionService,
        campaignMemberService,
        authenticatedUser,
        entityService,
      );

      const result = await Query.campaignDiceRolls(
        undefined,
        { campaignId: "campaign-1" },
        context,
      );

      return { result, rolls, findLinkedEntityAccess };
    }

    it("keeps the rolls when the viewer could see the entity", async () => {
      const { result, rolls, findLinkedEntityAccess } = await readFeed({
        Visibility: EntityVisibility.PUBLIC,
        OwnerUserId: null,
      });

      expect(result).toMatchObject({ rolls, hasMore: false });
      // Memoized per request: one lookup for both rolls.
      expect(findLinkedEntityAccess).toHaveBeenCalledTimes(1);
    });

    it("still hides the rolls of a deleted entity the viewer could not see", async () => {
      const { result } = await readFeed({
        Visibility: EntityVisibility.STORYTELLER,
        OwnerUserId: null,
      });

      expect(result).toMatchObject({ rolls: [], hasMore: false });
    });

    it("keeps a player's rolls for their own deleted private character", async () => {
      const { result, rolls } = await readFeed({
        Visibility: EntityVisibility.PRIVATE,
        OwnerUserId: playerMembership.UserId.toString(),
      });

      expect(result).toMatchObject({ rolls, hasMore: false });
    });

    it("fails closed when the entity row is gone entirely", async () => {
      const { result } = await readFeed(null);

      expect(result).toMatchObject({ rolls: [], hasMore: false });
    });
  });

  it("keeps a session-less roll for any campaign member", async () => {
    const diceRollService = makeDiceRollService();
    const sessionService = makeSessionService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const roll = makeRoll(null);
    vi.mocked(diceRollService.listCampaignRolls).mockResolvedValue({
      rolls: [roll],
      hasMore: false,
    });
    const context = makeContext(
      diceRollService,
      sessionService,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Query.campaignDiceRolls(
      undefined,
      { campaignId: "campaign-1" },
      context,
    );

    expect(result).toMatchObject({ rolls: [roll], hasMore: false });
    expect(sessionService.findSession).not.toHaveBeenCalled();
  });

  it("filters out a roll tied to a PRIVATE session the member cannot view", async () => {
    const diceRollService = makeDiceRollService();
    const sessionService = makeSessionService();
    const campaignMemberService = makeCampaignMemberService();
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
    const visibleRoll = makeRoll(null);
    const hiddenRoll = makeRoll(privateSession.Id.toString());
    vi.mocked(diceRollService.listCampaignRolls).mockResolvedValue({
      rolls: [visibleRoll, hiddenRoll],
      hasMore: false,
      nextBefore: null,
    });
    const context = makeContext(
      diceRollService,
      sessionService,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Query.campaignDiceRolls(
      undefined,
      { campaignId: "campaign-1" },
      context,
    );

    expect(result).toMatchObject({ rolls: [visibleRoll], hasMore: false });
  });

  it("reads each session once per request however many rolls it has, and charges every examined row", async () => {
    const diceRollService = makeDiceRollService();
    const sessionService = makeSessionService();
    const campaignMemberService = makeCampaignMemberService();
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
    const rolls = Array.from({ length: 5 }, () =>
      makeRoll(privateSession.Id.toString()),
    );
    vi.mocked(diceRollService.listCampaignRolls).mockResolvedValue({
      rolls,
      hasMore: false,
    });
    const context = makeContext(
      diceRollService,
      sessionService,
      campaignMemberService,
      authenticatedUser,
    );
    const executionBudget = new ExecutionBudget(1_000);
    (context as { executionBudget: ExecutionBudget }).executionBudget =
      executionBudget;

    const first = await Query.campaignDiceRolls(
      undefined,
      { campaignId: "campaign-1" },
      context,
    );
    // A second alias in the same request shares the cache.
    await Query.campaignDiceRolls(
      undefined,
      { campaignId: "campaign-1" },
      context,
    );

    expect(first).toEqual({ rolls: [], hasMore: false, nextBefore: null });
    expect(sessionService.findSession).toHaveBeenCalledTimes(1);
    expect(sessionService.listAttendeeUserIds).toHaveBeenCalledTimes(1);
    // All five refused rows were paid for, twice.
    expect(executionBudget.spent).toBe(10);
  });

  it("keeps a PRIVATE session's roll for an attendee", async () => {
    const diceRollService = makeDiceRollService();
    const sessionService = makeSessionService();
    const campaignMemberService = makeCampaignMemberService();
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
      authenticatedUser.Id.toString(),
    ]);
    const roll = makeRoll(privateSession.Id.toString());
    vi.mocked(diceRollService.listCampaignRolls).mockResolvedValue({
      rolls: [roll],
      hasMore: false,
    });
    const context = makeContext(
      diceRollService,
      sessionService,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Query.campaignDiceRolls(
      undefined,
      { campaignId: "campaign-1" },
      context,
    );

    expect(result).toMatchObject({ rolls: [roll], hasMore: false });
  });

  /**
   * `hasMore` used to be lifted straight off the unfiltered page while `rolls`
   * was the filtered one, so the pair counted hidden rolls: ask for 100, get 3
   * with `hasMore: true`, and you know 97 rolls in that window were withheld.
   * Both halves must now describe the same, filtered feed.
   */
  describe("hidden-roll count leakage", () => {
    function playerContext(diceRollService: DiceRollService) {
      const campaignMemberService = makeCampaignMemberService();
      vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
        playerMembership,
      );

      return makeContext(
        diceRollService,
        makeSessionService(),
        campaignMemberService,
        authenticatedUser,
      );
    }

    it("does not report hasMore just because the unfiltered page was full", async () => {
      const diceRollService = makeDiceRollService();
      const visible = makeRollAt("2026-01-01T00:00:03.000Z");
      // Two rolls for a STORYTELLER entity: readable rows to the repository,
      // invisible to this player.
      const hiddenA = makeRollAt("2026-01-01T00:00:02.000Z", "entity-hidden");
      const hiddenB = makeRollAt("2026-01-01T00:00:01.000Z", "entity-hidden");
      vi.mocked(diceRollService.listCampaignRolls)
        .mockResolvedValueOnce({
          rolls: [visible, hiddenA, hiddenB],
          hasMore: true,
        })
        // Round two reaches the end of history.
        .mockResolvedValueOnce({ rolls: [], hasMore: false });
      const context = playerContext(diceRollService);

      const result = await Query.campaignDiceRolls(
        undefined,
        { campaignId: "campaign-1", limit: 3 },
        context,
      );

      // The old code answered `hasMore: true` here — the tell that two rolls
      // in this window existed and were withheld. There is genuinely nothing
      // further to page to.
      expect(result).toMatchObject({ rolls: [visible], hasMore: false });
    });

    it("keeps reading until the filtered page is full, so the page size is honest", async () => {
      const diceRollService = makeDiceRollService();
      const hidden = makeRollAt("2026-01-01T00:00:04.000Z", "entity-hidden");
      const first = makeRollAt("2026-01-01T00:00:03.000Z");
      const second = makeRollAt("2026-01-01T00:00:02.000Z");
      vi.mocked(diceRollService.listCampaignRolls)
        .mockResolvedValueOnce({ rolls: [hidden, first], hasMore: true })
        .mockResolvedValueOnce({ rolls: [second], hasMore: false });
      const context = playerContext(diceRollService);

      const result = await Query.campaignDiceRolls(
        undefined,
        { campaignId: "campaign-1", limit: 2 },
        context,
      );

      expect(result).toMatchObject({ rolls: [first, second], hasMore: false });
    });

    it("advances the cursor past every roll examined, not just the visible ones", async () => {
      const diceRollService = makeDiceRollService();
      const visible = makeRollAt("2026-01-01T00:00:03.000Z");
      const hidden = makeRollAt("2026-01-01T00:00:02.000Z", "entity-hidden");
      vi.mocked(diceRollService.listCampaignRolls)
        .mockResolvedValueOnce({ rolls: [visible, hidden], hasMore: true })
        .mockResolvedValueOnce({ rolls: [], hasMore: false });
      const context = playerContext(diceRollService);

      await Query.campaignDiceRolls(
        undefined,
        { campaignId: "campaign-1", limit: 2 },
        context,
      );

      // Resuming from the last *visible* roll would re-read the hidden one
      // forever; the cursor is the last row read.
      expect(diceRollService.listCampaignRolls).toHaveBeenNthCalledWith(
        2,
        "campaign-1",
        {
          createdAt: new Date("2026-01-01T00:00:02.000Z"),
          id: hidden.Id.toString(),
        },
        100,
        undefined,
      );
    });

    it("stops after a bounded number of rows rather than scanning forever", async () => {
      const diceRollService = makeDiceRollService();
      // Every roll hidden and history that never ends: without the row budget
      // this would walk the whole campaign, at a session lookup per roll.
      vi.mocked(diceRollService.listCampaignRolls).mockImplementation(
        async () => ({
          rolls: Array.from({ length: 100 }, () =>
            makeRollAt("2026-01-01T00:00:01.000Z", "entity-hidden"),
          ),
          hasMore: true,
        }),
      );
      const context = playerContext(diceRollService);

      const result = await Query.campaignDiceRolls(
        undefined,
        { campaignId: "campaign-1", limit: 5 },
        context,
      );

      expect(diceRollService.listCampaignRolls).toHaveBeenCalledTimes(4);
      // Honest: rows really do remain past where this request stopped reading.
      // And the cursor points past the hidden run already read, so the next
      // request makes progress instead of re-reading it — an empty page with
      // hasMore used to stall the client for good.
      expect(result).toMatchObject({ rolls: [], hasMore: true });
      // ...sealed, because that position is a hidden roll: in the clear it
      // named a roll this player may not see and when it was made.
      const nextBefore = result?.nextBefore ?? "";
      expect(isSealedCursor(nextBefore)).toBe(true);
      expect(nextBefore).not.toContain("2026");
      expect(
        unsealCursor(nextBefore, {
          feed: "diceRolls",
          campaignId: "campaign-1",
          viewerId: authenticatedUser.Id.toString(),
        }),
      ).toMatch(/^2026-01-01T00:00:01\.000Z\|/);
    });

    it("accepts its own sealed nextBefore as the next request's cursor", async () => {
      const diceRollService = makeDiceRollService();
      vi.mocked(diceRollService.listCampaignRolls).mockResolvedValueOnce({
        rolls: [],
        hasMore: false,
      });
      const context = playerContext(diceRollService);
      const sealed = sealCursor("2026-01-01T00:00:02.000Z|roll-9", {
        feed: "diceRolls",
        campaignId: "campaign-1",
        viewerId: authenticatedUser.Id.toString(),
      });

      await Query.campaignDiceRolls(
        undefined,
        { campaignId: "campaign-1", before: sealed, limit: 3 },
        context,
      );

      expect(diceRollService.listCampaignRolls).toHaveBeenCalledWith(
        "campaign-1",
        { createdAt: new Date("2026-01-01T00:00:02.000Z"), id: "roll-9" },
        100,
        undefined,
      );
    });

    it("rejects a sealed cursor minted for another viewer, feed or campaign", async () => {
      const scopes = [
        {
          feed: "diceRolls" as const,
          campaignId: "campaign-1",
          viewerId: "someone-else",
        },
        {
          feed: "chat" as const,
          campaignId: "campaign-1",
          viewerId: authenticatedUser.Id.toString(),
        },
        {
          feed: "diceRolls" as const,
          campaignId: "campaign-2",
          viewerId: authenticatedUser.Id.toString(),
        },
      ];
      for (const scope of scopes) {
        const diceRollService = makeDiceRollService();
        const context = playerContext(diceRollService);
        const sealed = sealCursor("2026-01-01T00:00:02.000Z|roll-9", scope);

        await expect(
          Query.campaignDiceRolls(
            undefined,
            { campaignId: "campaign-1", before: sealed, limit: 3 },
            context,
          ),
        ).rejects.toMatchObject({ extensions: { code: "BAD_USER_INPUT" } });
        expect(diceRollService.listCampaignRolls).not.toHaveBeenCalled();
      }
    });

    it("pages from the last roll returned, never a hidden roll read past it", async () => {
      const diceRollService = makeDiceRollService();
      const visible = makeRollAt("2026-01-01T00:00:03.000Z");
      const hidden = makeRollAt("2026-01-01T00:00:02.000Z", "entity-hidden");
      vi.mocked(diceRollService.listCampaignRolls).mockResolvedValueOnce({
        rolls: [visible, hidden],
        hasMore: true,
      });
      const context = playerContext(diceRollService);

      const result = await Query.campaignDiceRolls(
        undefined,
        { campaignId: "campaign-1", limit: 1 },
        context,
      );

      // The hidden roll's own `createdAt|id` used to come back here, telling
      // the player a roll they cannot see exists and exactly when. Paging from
      // the visible roll re-reads it next time, which is harmless.
      expect(result).toEqual({
        rolls: [visible],
        hasMore: true,
        nextBefore: `2026-01-01T00:00:03.000Z|${visible.Id.toString()}`,
      });
      expect(result?.nextBefore).not.toContain(hidden.Id.toString());
    });

    it("accepts an encoded nextBefore as the next request's cursor", async () => {
      const diceRollService = makeDiceRollService();
      vi.mocked(diceRollService.listCampaignRolls).mockResolvedValueOnce({
        rolls: [],
        hasMore: false,
      });
      const context = playerContext(diceRollService);

      await Query.campaignDiceRolls(
        undefined,
        {
          campaignId: "campaign-1",
          before: "2026-01-01T00:00:02.000Z|roll-9",
          limit: 3,
        },
        context,
      );

      expect(diceRollService.listCampaignRolls).toHaveBeenCalledWith(
        "campaign-1",
        { createdAt: new Date("2026-01-01T00:00:02.000Z"), id: "roll-9" },
        100,
        undefined,
      );
    });

    it("does not fetch a second round once the filtered page is full", async () => {
      const diceRollService = makeDiceRollService();
      const first = makeRollAt("2026-01-01T00:00:02.000Z");
      const second = makeRollAt("2026-01-01T00:00:01.000Z");
      vi.mocked(diceRollService.listCampaignRolls).mockResolvedValue({
        rolls: [first, second],
        hasMore: true,
      });
      const context = playerContext(diceRollService);

      const result = await Query.campaignDiceRolls(
        undefined,
        { campaignId: "campaign-1", limit: 2 },
        context,
      );

      expect(diceRollService.listCampaignRolls).toHaveBeenCalledTimes(1);
      expect(result).toMatchObject({ rolls: [first, second], hasMore: true });
    });

    it("trims a round that overshoots the requested limit and reports the surplus as hasMore", async () => {
      const diceRollService = makeDiceRollService();
      const hidden = makeRollAt("2026-01-01T00:00:04.000Z", "entity-hidden");
      const first = makeRollAt("2026-01-01T00:00:03.000Z");
      const second = makeRollAt("2026-01-01T00:00:02.000Z");
      const third = makeRollAt("2026-01-01T00:00:01.000Z");
      vi.mocked(diceRollService.listCampaignRolls)
        .mockResolvedValueOnce({ rolls: [hidden, first], hasMore: true })
        // Round two returns two visible rolls where only one was still needed.
        .mockResolvedValueOnce({ rolls: [second, third], hasMore: false });
      const context = playerContext(diceRollService);

      const result = await Query.campaignDiceRolls(
        undefined,
        { campaignId: "campaign-1", limit: 2 },
        context,
      );

      // `third` is dropped, and hasMore says so even though the repository
      // reported the end of history. The next page starts after `second`, the
      // last roll returned, so `third` is read again rather than skipped.
      expect(result).toEqual({
        rolls: [first, second],
        hasMore: true,
        nextBefore: `2026-01-01T00:00:02.000Z|${second.Id.toString()}`,
      });
    });

    /**
     * The scan used to read `limit` rows per round for four rounds, so at
     * `limit: 1` every four consecutive hidden rolls produced one empty sealed
     * page: paging between two visible rolls counted the hidden ones between
     * them to within four. The scan is now a fixed size, so a hidden run short
     * of the row budget never shows up as an empty page at all.
     */
    it("does not let the number of empty pages at limit 1 track the hidden count", async () => {
      async function emptyPagesBetweenTwoVisibleRolls(hiddenCount: number) {
        // Newest first: a visible roll, the hidden run, a visible roll.
        let millis = Date.parse("2026-01-01T00:10:00.000Z");
        const at = (entityId: string | null) =>
          makeRollAt(new Date(millis--).toISOString(), entityId);
        const rows = [
          at(null),
          ...Array.from({ length: hiddenCount }, () => at("entity-hidden")),
          at(null),
        ];
        const diceRollService = makeDiceRollService();
        vi.mocked(diceRollService.listCampaignRolls).mockImplementation(
          async (_campaignId, before, pageSize) => {
            const after = before
              ? rows.filter(
                  (roll) =>
                    roll.CreatedAt.getTime() < before.createdAt.getTime(),
                )
              : rows;
            return {
              rolls: after.slice(0, pageSize),
              hasMore: after.length > pageSize,
            };
          },
        );

        let before: string | null = null;
        let received = 0;
        let emptyPages = 0;
        for (let request = 0; request < 100; request++) {
          const result = await Query.campaignDiceRolls(
            undefined,
            { campaignId: "campaign-1", before, limit: 1 },
            playerContext(diceRollService),
          );
          received += result?.rolls.length ?? 0;
          if (result?.rolls.length === 0 && result.hasMore) {
            emptyPages++;
          }
          if (!result?.hasMore) {
            break;
          }
          before = result.nextBefore ?? null;
        }
        expect(received).toBe(2);
        return emptyPages;
      }

      for (const hiddenCount of [3, 8, 40]) {
        expect(await emptyPagesBetweenTwoVisibleRolls(hiddenCount)).toBe(0);
      }
    });
  });
});
