import { describe, expect, it, vi } from "vitest";
import {
  CampaignMember,
  Entity as DomainEntity,
  EntityCategory,
  EntityVisibility,
  ForbiddenError,
  Note as DomainNote,
  NoteVisibility,
  User,
} from "@campaignos/domain";

import { Entity } from "./Entity";
import type { GraphQLContext } from "../../../../graphql/context";
import { RequestCache } from "../../../../graphql/requestCache";
import {
  ExecutionBudget,
  withExecutionBudget,
} from "../../../../graphql/executionBudget";
import type { NoteService } from "../../../notes/application/NoteService";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";
import type { EntityService } from "../../../entities/application/EntityService";

const viewer = User.create({
  email: "keeper@example.com",
  password: "hashed-password-placeholder",
});

const membership = CampaignMember.create({
  campaignId: "campaign-1",
  userId: viewer.Id,
  role: "STORYTELLER",
});

function makeEntity(): DomainEntity {
  return DomainEntity.create({
    campaignId: "campaign-1",
    type: "NPC",
    category: EntityCategory.CHARACTER,
    name: "Professor Armitage",
    visibility: EntityVisibility.PUBLIC,
  });
}

function makeContext(listEntityBacklinks = vi.fn().mockResolvedValue([])) {
  const campaignMemberService = {
    getMembership: vi.fn().mockResolvedValue(membership),
  } as unknown as CampaignMemberService;

  return {
    context: {
      noteService: { listEntityBacklinks } as unknown as NoteService,
      campaignMemberService,
      currentUser: viewer,
      requestCache: new RequestCache(
        {} as unknown as EntityService,
        campaignMemberService,
      ),
    } as GraphQLContext,
    listEntityBacklinks,
  };
}

describe("noteLinks Entity.backlinks", () => {
  it("lists the notes that link to the entity", async () => {
    const entity = makeEntity();
    const note = DomainNote.create({
      campaignId: "campaign-1",
      authorId: viewer.Id,
      title: "Session 3 Recap",
      visibility: NoteVisibility.SHARED,
    });
    const { context, listEntityBacklinks } = makeContext(
      vi.fn().mockResolvedValue([note]),
    );

    await expect(Entity.backlinks(entity, {}, context)).resolves.toEqual([
      note,
    ]);
    expect(listEntityBacklinks).toHaveBeenCalledWith(
      "campaign-1",
      entity.Id.toString(),
      { userId: viewer.Id, role: membership.Role },
      { limit: 500, afterId: undefined },
    );
  });

  // Note.linkedEntities -> Entity.backlinks -> Note is the second cycle the
  // finding names; memoizing here is what keeps a traversal of it from
  // re-reading the same entity's backlinks once per path that reaches it.
  it("reads an entity's backlinks once per request however many paths reach it", async () => {
    const entity = makeEntity();
    const { context, listEntityBacklinks } = makeContext();

    await Promise.all([
      Entity.backlinks(entity, {}, context),
      Entity.backlinks(entity, {}, context),
      Entity.backlinks(entity, {}, context),
    ]);

    expect(listEntityBacklinks).toHaveBeenCalledTimes(1);
  });

  it("still reads once per distinct entity", async () => {
    const { context, listEntityBacklinks } = makeContext();

    await Entity.backlinks(makeEntity(), {}, context);
    await Entity.backlinks(makeEntity(), {}, context);

    expect(listEntityBacklinks).toHaveBeenCalledTimes(2);
  });
});

/**
 * The memoization above is per *request*, and a subscription is one request
 * for the whole life of its SSE connection — so on the entityWindowForceOpened
 * channel, which reaches this resolver through `Entity.backlinks`, "per
 * request" meant "for hours". Both halves of the answer this resolver gives
 * were frozen at the first event: the Note objects (carrying the visibility
 * they had when they were first fetched) and the membership row
 * filterViewableNotes checks them against.
 *
 * graphql/executionBudget.ts now replaces the cache at the start of every
 * published event. These tests drive that same wrapper — a synthetic
 * subscription field standing in for the real channel, since what is being
 * tested is what happens *between* two events, not which channel they arrived
 * on — around the real resolver, the real RequestCache and the real guards.
 */
describe("noteLinks Entity.backlinks across subscription events", () => {
  const author = User.create({
    email: "keeper@example.com",
    password: "hashed-password-placeholder",
  });
  const player = User.create({
    email: "player@example.com",
    password: "hashed-password-placeholder",
  });

  function playerMembership() {
    return CampaignMember.create({
      campaignId: "campaign-1",
      userId: player.Id,
      role: "PLAYER",
    });
  }

  function makeNote(visibility: NoteVisibility): DomainNote {
    return DomainNote.create({
      campaignId: "campaign-1",
      authorId: author.Id,
      title: "Session 3 Recap",
      visibility,
    });
  }

  /**
   * Starts a new event on the connection: the wrapper graphql-js calls first
   * for every published payload, and the only place a subscription gets the
   * clean slate an ordinary request gets from createContext.
   */
  function beginEvent(context: GraphQLContext): void {
    const [wrapped] = withExecutionBudget([
      {
        Subscription: {
          entityWindowForceOpened: {
            subscribe: () => undefined,
            resolve: () => null,
          },
        },
      } as Record<string, unknown>,
    ]);
    const field = (
      wrapped.Subscription as Record<
        string,
        { resolve: (...args: never[]) => unknown }
      >
    ).entityWindowForceOpened;

    // A scalar-shaped return type is all the wrapper's leaf check reads.
    field.resolve(
      {} as never,
      {} as never,
      context as never,
      { returnType: { name: "String" } } as never,
    );
  }

  function makeSubscriptionContext(
    listEntityBacklinks: ReturnType<typeof vi.fn>,
    getMembership: ReturnType<typeof vi.fn>,
  ) {
    const campaignMemberService = {
      getMembership,
    } as unknown as CampaignMemberService;
    const noteService = { listEntityBacklinks } as unknown as NoteService;
    const createRequestCache = () =>
      new RequestCache({} as unknown as EntityService, campaignMemberService);

    return {
      noteService,
      campaignMemberService,
      currentUser: player,
      currentUserId: player.Id.toString(),
      requestCache: createRequestCache(),
      createRequestCache,
      executionBudget: new ExecutionBudget(),
    } as unknown as GraphQLContext;
  }

  it("re-reads a note whose visibility was tightened mid-stream", async () => {
    const entity = makeEntity();
    const shared = makeNote(NoteVisibility.SHARED);
    const listEntityBacklinks = vi.fn().mockResolvedValue([shared]);
    const context = makeSubscriptionContext(
      listEntityBacklinks,
      vi.fn().mockResolvedValue(playerMembership()),
    );

    beginEvent(context);
    await expect(Entity.backlinks(entity, {}, context)).resolves.toEqual([
      shared,
    ]);

    // The author tightens the note to PRIVATE while the stream is open, so
    // the query (which applies visibility itself) no longer returns it. The
    // test can only pass if the page is re-read rather than served from the
    // first event's cache.
    listEntityBacklinks.mockResolvedValue([]);

    beginEvent(context);
    await expect(Entity.backlinks(entity, {}, context)).resolves.toEqual([]);
    expect(listEntityBacklinks).toHaveBeenCalledTimes(2);
  });

  it("re-reads the membership when the subscriber is demoted mid-stream", async () => {
    const entity = makeEntity();
    const shared = makeNote(NoteVisibility.SHARED);
    const listEntityBacklinks = vi.fn().mockResolvedValue([shared]);
    const getMembership = vi.fn().mockResolvedValue(playerMembership());
    const context = makeSubscriptionContext(listEntityBacklinks, getMembership);

    beginEvent(context);
    await expect(Entity.backlinks(entity, {}, context)).resolves.toEqual([
      shared,
    ]);

    // Removed from the campaign entirely. The guard has to see that on the
    // next event rather than the membership it cached on the first one.
    getMembership.mockResolvedValue(null);

    beginEvent(context);
    await expect(Entity.backlinks(entity, {}, context)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(getMembership).toHaveBeenCalledTimes(2);
  });
});
