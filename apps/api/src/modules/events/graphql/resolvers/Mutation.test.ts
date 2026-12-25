import { LocalImageStore } from "../../../entities/infrastructure/LocalImageStore";
import { describe, expect, it, vi } from "vitest";
import {
  CampaignMember,
  Event,
  EventVisibility,
  User,
} from "@campaignos/domain";
import { Mutation } from "./Mutation";
import type { GraphQLContext } from "../../../../graphql/context";
import { RequestCache } from "../../../../graphql/requestCache";
import type { EventService } from "../../application/EventService";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";
import type { EntityService } from "../../../entities/application/EntityService";

function makeEventService(): EventService {
  return {
    createEvent: vi.fn(),
    updateEvent: vi.fn(),
    moveEvent: vi.fn(),
    setEventImage: vi.fn(),
    removeEventImage: vi.fn(),
    deleteEvent: vi.fn(),
    getEvent: vi.fn(),
    listEvents: vi.fn(),
    listEventsBySession: vi.fn(),
    attachParticipant: vi.fn(),
    detachParticipant: vi.fn(),
    listParticipants: vi.fn(),
  } as unknown as EventService;
}

function makeCampaignMemberService(): CampaignMemberService {
  return {
    getMembership: vi.fn(),
    // forceOpenEventWindow expands its "all players" target against the real
    // roster; every other mutation here ignores this.
    listMembers: vi.fn().mockResolvedValue([]),
  } as unknown as CampaignMemberService;
}

function makeContext(
  eventService: EventService,
  campaignMemberService: CampaignMemberService,
  currentUser: User | null,
): GraphQLContext {
  return {
    eventService,
    campaignMemberService,
    // Only forceOpenEventWindow reads these two. Defaulting to a playable
    // campaign keeps every pre-existing test in this file unaffected.
    campaignService: {
      getCampaignById: vi.fn().mockResolvedValue({ IsScenario: false }),
    },
    pubSub: { publish: vi.fn() },
    requestCache: new RequestCache(
      {} as unknown as EntityService,
      campaignMemberService,
    ),
    currentUser,
    // Always-allow limiter: throttling has its own tests
    // (graphql/rateLimitGuard.test.ts, graphql/rateLimit.test.ts). What
    // matters here is only that uploadEventImage consults it at all.
    clientIp: "127.0.0.1",
    rateLimiter: {
      consume: vi.fn().mockResolvedValue({ allowed: true, retryAfterMs: 0 }),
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

function makeEvent(): Event {
  return Event.create({
    campaignId: "campaign-1",
    title: "Goblin ambush",
    occurredAt: "Day 1",
    sortOrder: 1,
  });
}

describe("events Mutation.createEvent", () => {
  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const eventService = makeEventService();
    const campaignMemberService = makeCampaignMemberService();
    const context = makeContext(
      eventService,
      campaignMemberService,
      loggedOutUser,
    );
    const input = {
      campaignId: "campaign-1",
      title: "Goblin ambush",
      occurredAt: "2024-01-01T00:00:00Z",
    };

    await expect(
      Mutation.createEvent(undefined, { input }, context),
    ).rejects.toMatchObject({
      extensions: { code: "UNAUTHENTICATED" },
    });
    expect(eventService.createEvent).not.toHaveBeenCalled();
  });

  it("rejects with FORBIDDEN when not a campaign member", async () => {
    const eventService = makeEventService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
    const context = makeContext(
      eventService,
      campaignMemberService,
      authenticatedUser,
    );
    const input = {
      campaignId: "campaign-1",
      title: "Goblin ambush",
      occurredAt: "2024-01-01T00:00:00Z",
    };

    await expect(
      Mutation.createEvent(undefined, { input }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(eventService.createEvent).not.toHaveBeenCalled();
  });

  it("rejects with FORBIDDEN when the member's role cannot write", async () => {
    const eventService = makeEventService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(
      eventService,
      campaignMemberService,
      authenticatedUser,
    );
    const input = {
      campaignId: "campaign-1",
      title: "Goblin ambush",
      occurredAt: "2024-01-01T00:00:00Z",
    };

    await expect(
      Mutation.createEvent(undefined, { input }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(eventService.createEvent).not.toHaveBeenCalled();
  });

  it("delegates to eventService when the user is a campaign member", async () => {
    const eventService = makeEventService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    const event = makeEvent();
    vi.mocked(eventService.createEvent).mockResolvedValue(event);
    const context = makeContext(
      eventService,
      campaignMemberService,
      authenticatedUser,
    );
    const input = {
      campaignId: "campaign-1",
      sessionId: "session-1",
      title: "Goblin ambush",
      description: "The party was ambushed on the road.",
      occurredAt: "2024-01-01T00:00:00.000Z",
    };

    const result = await Mutation.createEvent(undefined, { input }, context);

    expect(eventService.createEvent).toHaveBeenCalledWith({
      campaignId: "campaign-1",
      sessionId: "session-1",
      title: "Goblin ambush",
      description: "The party was ambushed on the road.",
      occurredAt: "2024-01-01T00:00:00.000Z",
      visibility: undefined,
    });
    expect(result).toBe(event);
  });

  it("passes an explicit visibility through", async () => {
    const eventService = makeEventService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    vi.mocked(eventService.createEvent).mockResolvedValue(makeEvent());
    const context = makeContext(
      eventService,
      campaignMemberService,
      authenticatedUser,
    );
    const input = {
      campaignId: "campaign-1",
      title: "Goblin ambush",
      occurredAt: "Day 1",
      visibility: EventVisibility.STORYTELLER,
    };

    await Mutation.createEvent(undefined, { input }, context);

    expect(eventService.createEvent).toHaveBeenCalledWith(
      expect.objectContaining({ visibility: EventVisibility.STORYTELLER }),
    );
  });

  it("rejects a null visibility rather than silently ignoring it", async () => {
    const eventService = makeEventService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    const context = makeContext(
      eventService,
      campaignMemberService,
      authenticatedUser,
    );
    const input = {
      campaignId: "campaign-1",
      title: "Goblin ambush",
      occurredAt: "Day 1",
      visibility: null,
    };

    await expect(
      Mutation.createEvent(undefined, { input }, context),
    ).rejects.toMatchObject({ extensions: { code: "BAD_USER_INPUT" } });
    expect(eventService.createEvent).not.toHaveBeenCalled();
  });
});

describe("events Mutation.updateEvent", () => {
  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const eventService = makeEventService();
    const campaignMemberService = makeCampaignMemberService();
    const context = makeContext(
      eventService,
      campaignMemberService,
      loggedOutUser,
    );
    const input = { id: "event-1", title: "Renamed" };

    await expect(
      Mutation.updateEvent(undefined, { input }, context),
    ).rejects.toMatchObject({
      extensions: { code: "UNAUTHENTICATED" },
    });
    expect(eventService.updateEvent).not.toHaveBeenCalled();
  });

  it("rejects with FORBIDDEN when not a member of the event's campaign", async () => {
    const eventService = makeEventService();
    const campaignMemberService = makeCampaignMemberService();
    const event = makeEvent();
    vi.mocked(eventService.getEvent).mockResolvedValue(event);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
    const context = makeContext(
      eventService,
      campaignMemberService,
      authenticatedUser,
    );
    const input = { id: "event-1", title: "Renamed" };

    await expect(
      Mutation.updateEvent(undefined, { input }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(eventService.updateEvent).not.toHaveBeenCalled();
  });

  it("delegates to eventService when the user is a campaign member", async () => {
    const eventService = makeEventService();
    const campaignMemberService = makeCampaignMemberService();
    const existing = makeEvent();
    vi.mocked(eventService.getEvent).mockResolvedValue(existing);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    const updated = makeEvent();
    vi.mocked(eventService.updateEvent).mockResolvedValue(updated);
    const context = makeContext(
      eventService,
      campaignMemberService,
      authenticatedUser,
    );
    const input = { id: "event-1", title: "Renamed" };

    const result = await Mutation.updateEvent(undefined, { input }, context);

    expect(eventService.updateEvent).toHaveBeenCalledWith({
      id: "event-1",
      sessionId: undefined,
      title: "Renamed",
      description: undefined,
      occurredAt: undefined,
      visibility: undefined,
    });
    expect(result).toBe(updated);
  });

  it("passes a visibility change through", async () => {
    const eventService = makeEventService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(eventService.getEvent).mockResolvedValue(makeEvent());
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    vi.mocked(eventService.updateEvent).mockResolvedValue(makeEvent());
    const context = makeContext(
      eventService,
      campaignMemberService,
      authenticatedUser,
    );
    const input = { id: "event-1", visibility: EventVisibility.STORYTELLER };

    await Mutation.updateEvent(undefined, { input }, context);

    expect(eventService.updateEvent).toHaveBeenCalledWith(
      expect.objectContaining({ visibility: EventVisibility.STORYTELLER }),
    );
  });
});

describe("events Mutation.moveEvent", () => {
  it("rejects with FORBIDDEN when the member's role cannot write", async () => {
    const eventService = makeEventService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(eventService.getEvent).mockResolvedValue(makeEvent());
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(
      eventService,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Mutation.moveEvent(
        undefined,
        { eventId: "event-1", afterEventId: "event-2" },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(eventService.moveEvent).not.toHaveBeenCalled();
  });

  it("delegates to eventService for a writer", async () => {
    const eventService = makeEventService();
    const campaignMemberService = makeCampaignMemberService();
    const moved = makeEvent();
    vi.mocked(eventService.getEvent).mockResolvedValue(moved);
    vi.mocked(eventService.moveEvent).mockResolvedValue(moved);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    const context = makeContext(
      eventService,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Mutation.moveEvent(
      undefined,
      { eventId: "event-1", afterEventId: "event-2" },
      context,
    );

    expect(eventService.moveEvent).toHaveBeenCalledWith({
      eventId: "event-1",
      afterEventId: "event-2",
    });
    expect(result).toBe(moved);
  });

  it("passes a missing anchor through as the move-to-front signal", async () => {
    const eventService = makeEventService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(eventService.getEvent).mockResolvedValue(makeEvent());
    vi.mocked(eventService.moveEvent).mockResolvedValue(makeEvent());
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    const context = makeContext(
      eventService,
      campaignMemberService,
      authenticatedUser,
    );

    await Mutation.moveEvent(undefined, { eventId: "event-1" }, context);

    expect(eventService.moveEvent).toHaveBeenCalledWith({
      eventId: "event-1",
      afterEventId: undefined,
    });
  });
});

describe("events Mutation.uploadEventImage", () => {
  function makeFile(): File {
    return {
      name: "scene.png",
      type: "image/png",
      size: 10,
    } as unknown as File;
  }

  it("rejects with FORBIDDEN when the member's role cannot write", async () => {
    const eventService = makeEventService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(eventService.getEvent).mockResolvedValue(makeEvent());
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const imageStorage = {
      save: vi.fn(),
      saveAndCommit: LocalImageStore.prototype.saveAndCommit,
    };
    const context = {
      ...makeContext(eventService, campaignMemberService, authenticatedUser),
      imageStorage,
    } as unknown as GraphQLContext;

    await expect(
      Mutation.uploadEventImage(
        undefined,
        { eventId: "event-1", file: makeFile() },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(imageStorage.save).not.toHaveBeenCalled();
  });

  it("saves under the event's id and stores the returned path", async () => {
    const eventService = makeEventService();
    const campaignMemberService = makeCampaignMemberService();
    const saved = makeEvent();
    vi.mocked(eventService.getEvent).mockResolvedValue(saved);
    vi.mocked(eventService.setEventImage).mockResolvedValue(saved);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    const imageStorage = {
      save: vi
        .fn()
        .mockResolvedValue({ url: "/uploads/event-1/a.png", sizeBytes: 8 }),
      saveAndCommit: LocalImageStore.prototype.saveAndCommit,
    };
    const context = {
      ...makeContext(eventService, campaignMemberService, authenticatedUser),
      imageStorage,
    } as unknown as GraphQLContext;

    const result = await Mutation.uploadEventImage(
      undefined,
      { eventId: "event-1", file: makeFile() },
      context,
    );

    // The first path segment must be the event's own id — that is what
    // uploadsStaticHandler's resolveUploadOwner looks the campaign up by.
    expect(imageStorage.save).toHaveBeenCalledWith(
      "event-1",
      expect.anything(),
    );
    expect(eventService.setEventImage).toHaveBeenCalledWith(
      "event-1",
      "/uploads/event-1/a.png",
    );
    expect(result).toBe(saved);
    // The shared "upload" bucket, not a bucket of its own: one policy across
    // every upload mutation is what stops a caller dodging it by rotating
    // between them.
    expect(context.rateLimiter.consume).toHaveBeenCalledWith(
      expect.stringMatching(/^upload:/),
      expect.any(Number),
      expect.any(Number),
    );
  });
});

describe("events Mutation.removeEventImage", () => {
  it("clears the image for a writer", async () => {
    const eventService = makeEventService();
    const campaignMemberService = makeCampaignMemberService();
    const cleared = makeEvent();
    vi.mocked(eventService.getEvent).mockResolvedValue(cleared);
    vi.mocked(eventService.removeEventImage).mockResolvedValue(cleared);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    const context = makeContext(
      eventService,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Mutation.removeEventImage(
      undefined,
      { eventId: "event-1" },
      context,
    );

    expect(eventService.removeEventImage).toHaveBeenCalledWith("event-1");
    expect(result).toBe(cleared);
  });

  it("rejects with FORBIDDEN for a Player", async () => {
    const eventService = makeEventService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(eventService.getEvent).mockResolvedValue(makeEvent());
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(
      eventService,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Mutation.removeEventImage(undefined, { eventId: "event-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(eventService.removeEventImage).not.toHaveBeenCalled();
  });
});

describe("events Mutation.deleteEvent", () => {
  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const eventService = makeEventService();
    const campaignMemberService = makeCampaignMemberService();
    const context = makeContext(
      eventService,
      campaignMemberService,
      loggedOutUser,
    );

    await expect(
      Mutation.deleteEvent(undefined, { id: "event-1" }, context),
    ).rejects.toMatchObject({
      extensions: { code: "UNAUTHENTICATED" },
    });
    expect(eventService.deleteEvent).not.toHaveBeenCalled();
  });

  it("rejects with FORBIDDEN when not a member of the event's campaign", async () => {
    const eventService = makeEventService();
    const campaignMemberService = makeCampaignMemberService();
    const event = makeEvent();
    vi.mocked(eventService.getEvent).mockResolvedValue(event);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
    const context = makeContext(
      eventService,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Mutation.deleteEvent(undefined, { id: "event-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(eventService.deleteEvent).not.toHaveBeenCalled();
  });

  it("delegates to eventService and returns true when the user is a campaign member", async () => {
    const eventService = makeEventService();
    const campaignMemberService = makeCampaignMemberService();
    const event = makeEvent();
    vi.mocked(eventService.getEvent).mockResolvedValue(event);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    vi.mocked(eventService.deleteEvent).mockResolvedValue(undefined);
    const context = makeContext(
      eventService,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Mutation.deleteEvent(
      undefined,
      { id: "event-1" },
      context,
    );

    expect(eventService.deleteEvent).toHaveBeenCalledWith("event-1");
    expect(result).toBe(true);
  });
});

describe("events Mutation.attachParticipant", () => {
  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const eventService = makeEventService();
    const campaignMemberService = makeCampaignMemberService();
    const context = makeContext(
      eventService,
      campaignMemberService,
      loggedOutUser,
    );

    await expect(
      Mutation.attachParticipant(
        undefined,
        { eventId: "event-1", entityId: "entity-1" },
        context,
      ),
    ).rejects.toMatchObject({
      extensions: { code: "UNAUTHENTICATED" },
    });
    expect(eventService.attachParticipant).not.toHaveBeenCalled();
  });

  it("rejects with FORBIDDEN when not a member of the event's campaign", async () => {
    const eventService = makeEventService();
    const campaignMemberService = makeCampaignMemberService();
    const event = makeEvent();
    vi.mocked(eventService.getEvent).mockResolvedValue(event);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
    const context = makeContext(
      eventService,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Mutation.attachParticipant(
        undefined,
        { eventId: "event-1", entityId: "entity-1" },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(eventService.attachParticipant).not.toHaveBeenCalled();
  });

  it("delegates to eventService when the user is a campaign member", async () => {
    const eventService = makeEventService();
    const campaignMemberService = makeCampaignMemberService();
    const event = makeEvent();
    vi.mocked(eventService.getEvent).mockResolvedValue(event);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    vi.mocked(eventService.attachParticipant).mockResolvedValue(event);
    const context = makeContext(
      eventService,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Mutation.attachParticipant(
      undefined,
      { eventId: "event-1", entityId: "entity-1", role: "witness" },
      context,
    );

    expect(eventService.attachParticipant).toHaveBeenCalledWith(
      "event-1",
      "entity-1",
      "witness",
    );
    expect(result).toBe(event);
  });
});

describe("events Mutation.detachParticipant", () => {
  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const eventService = makeEventService();
    const campaignMemberService = makeCampaignMemberService();
    const context = makeContext(
      eventService,
      campaignMemberService,
      loggedOutUser,
    );

    await expect(
      Mutation.detachParticipant(
        undefined,
        { eventId: "event-1", entityId: "entity-1" },
        context,
      ),
    ).rejects.toMatchObject({
      extensions: { code: "UNAUTHENTICATED" },
    });
    expect(eventService.detachParticipant).not.toHaveBeenCalled();
  });

  it("rejects with FORBIDDEN when not a member of the event's campaign", async () => {
    const eventService = makeEventService();
    const campaignMemberService = makeCampaignMemberService();
    const event = makeEvent();
    vi.mocked(eventService.getEvent).mockResolvedValue(event);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
    const context = makeContext(
      eventService,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Mutation.detachParticipant(
        undefined,
        { eventId: "event-1", entityId: "entity-1" },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(eventService.detachParticipant).not.toHaveBeenCalled();
  });

  it("delegates to eventService when the user is a campaign member", async () => {
    const eventService = makeEventService();
    const campaignMemberService = makeCampaignMemberService();
    const event = makeEvent();
    vi.mocked(eventService.getEvent).mockResolvedValue(event);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    vi.mocked(eventService.detachParticipant).mockResolvedValue(event);
    const context = makeContext(
      eventService,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Mutation.detachParticipant(
      undefined,
      { eventId: "event-1", entityId: "entity-1" },
      context,
    );

    expect(eventService.detachParticipant).toHaveBeenCalledWith(
      "event-1",
      "entity-1",
    );
    expect(result).toBe(event);
  });
});

describe("events Mutation.forceOpenEventWindow", () => {
  const allPlayers = { allPlayers: true, userIds: [] };

  const player = User.create({
    email: "player@example.com",
    password: "hashed-password-placeholder",
  });
  const observer = User.create({
    email: "observer@example.com",
    password: "hashed-password-placeholder",
  });

  const roster = [
    CampaignMember.create({
      campaignId: "campaign-1",
      userId: authenticatedUser.Id,
      role: "STORYTELLER",
    }),
    CampaignMember.create({
      campaignId: "campaign-1",
      userId: player.Id,
      role: "PLAYER",
    }),
    CampaignMember.create({
      campaignId: "campaign-1",
      userId: observer.Id,
      role: "OBSERVER",
    }),
  ];

  function makeHiddenEvent(): Event {
    return Event.create({
      campaignId: "campaign-1",
      title: "The Baron's real plan",
      occurredAt: "Day 3",
      sortOrder: 1,
      visibility: EventVisibility.STORYTELLER,
    });
  }

  function makePublicEvent(): Event {
    return Event.create({
      campaignId: "campaign-1",
      title: "The Baron's offer",
      occurredAt: "Day 3",
      sortOrder: 1,
      visibility: EventVisibility.PUBLIC,
    });
  }

  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const eventService = makeEventService();
    const campaignMemberService = makeCampaignMemberService();
    const context = makeContext(
      eventService,
      campaignMemberService,
      loggedOutUser,
    );

    await expect(
      Mutation.forceOpenEventWindow(
        undefined,
        {
          input: {
            campaignId: "campaign-1",
            eventId: "event-1",
            target: allPlayers,
          },
        },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
    expect(eventService.getEvent).not.toHaveBeenCalled();
    expect(context.pubSub.publish).not.toHaveBeenCalled();
  });

  it("rejects with FORBIDDEN for a Player, who lacks BROADCAST_TO_PLAYERS", async () => {
    const eventService = makeEventService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(
      eventService,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Mutation.forceOpenEventWindow(
        undefined,
        {
          input: {
            campaignId: "campaign-1",
            eventId: "event-1",
            target: allPlayers,
          },
        },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(eventService.getEvent).not.toHaveBeenCalled();
    expect(eventService.updateEvent).not.toHaveBeenCalled();
    expect(context.pubSub.publish).not.toHaveBeenCalled();
  });

  it("rejects with FORBIDDEN when the event belongs to another campaign", async () => {
    const eventService = makeEventService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    vi.mocked(eventService.getEvent).mockResolvedValue(
      Event.create({
        campaignId: "campaign-2",
        title: "Elsewhere",
        occurredAt: "Day 1",
        sortOrder: 1,
        visibility: EventVisibility.STORYTELLER,
      }),
    );
    const context = makeContext(
      eventService,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Mutation.forceOpenEventWindow(
        undefined,
        {
          input: {
            campaignId: "campaign-1",
            eventId: "event-1",
            target: allPlayers,
          },
        },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(eventService.updateEvent).not.toHaveBeenCalled();
    expect(context.pubSub.publish).not.toHaveBeenCalled();
  });

  // The guard with no analogue in forceOpenEntityWindow. There, a scenario
  // workspace just resolves to an empty target list and nothing happens.
  // Here, without this, the event would be permanently revealed to an
  // audience of nobody.
  it("rejects with FORBIDDEN in a scenario workspace", async () => {
    const eventService = makeEventService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    const context = makeContext(
      eventService,
      campaignMemberService,
      authenticatedUser,
    );
    vi.mocked(context.campaignService.getCampaignById).mockResolvedValue({
      IsScenario: true,
    } as never);

    await expect(
      Mutation.forceOpenEventWindow(
        undefined,
        {
          input: {
            campaignId: "campaign-1",
            eventId: "event-1",
            target: allPlayers,
          },
        },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(eventService.getEvent).not.toHaveBeenCalled();
    expect(eventService.updateEvent).not.toHaveBeenCalled();
    expect(context.pubSub.publish).not.toHaveBeenCalled();
  });

  it("flips a STORYTELLER event to PUBLIC and publishes the updated event", async () => {
    const eventService = makeEventService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    vi.mocked(campaignMemberService.listMembers).mockResolvedValue(roster);
    const hidden = makeHiddenEvent();
    const revealed = makePublicEvent();
    vi.mocked(eventService.getEvent).mockResolvedValue(hidden);
    vi.mocked(eventService.updateEvent).mockResolvedValue(revealed);
    const context = makeContext(
      eventService,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Mutation.forceOpenEventWindow(
      undefined,
      {
        input: {
          campaignId: "campaign-1",
          eventId: "event-1",
          target: allPlayers,
        },
      },
      context,
    );

    // Asserted as an exact object rather than objectContaining: a stray
    // `title: undefined` slipping into this DTO is precisely the bug worth
    // catching, since it would blank the event's title on every push.
    expect(eventService.updateEvent).toHaveBeenCalledWith({
      id: "event-1",
      visibility: EventVisibility.PUBLIC,
    });
    // The *updated* event is published, not the one getEvent returned — a
    // subscriber receiving the pre-flip object would see a stale
    // "Storyteller only" state for an event that is now public.
    expect(context.pubSub.publish).toHaveBeenCalledWith(
      "eventWindowForceOpened",
      "campaign-1",
      {
        event: revealed,
        targetUserIds: [player.Id.toString(), observer.Id.toString()],
      },
    );
    expect(result).toBe(revealed);
    expect(result.Visibility).toBe(EventVisibility.PUBLIC);
  });

  it("writes nothing for an already-PUBLIC event and publishes it as-is", async () => {
    const eventService = makeEventService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    vi.mocked(campaignMemberService.listMembers).mockResolvedValue(roster);
    const alreadyPublic = makePublicEvent();
    vi.mocked(eventService.getEvent).mockResolvedValue(alreadyPublic);
    const context = makeContext(
      eventService,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Mutation.forceOpenEventWindow(
      undefined,
      {
        input: {
          campaignId: "campaign-1",
          eventId: "event-1",
          target: allPlayers,
        },
      },
      context,
    );

    // No updatedAt churn: a push shouldn't make an untouched event look
    // edited, the same call moveEvent makes for a move that changes nothing.
    expect(eventService.updateEvent).not.toHaveBeenCalled();
    expect(context.pubSub.publish).toHaveBeenCalledWith(
      "eventWindowForceOpened",
      "campaign-1",
      expect.objectContaining({ event: alreadyPublic }),
    );
    expect(result).toBe(alreadyPublic);
  });

  // The test that pins the whole publish-then-push race answer: a receiving
  // client fetches the event through the normal event(id) query, so the row
  // has to be PUBLIC in the database before anything is published. If these
  // two ever swap order, a targeted Player gets a window that immediately
  // renders FORBIDDEN.
  it("persists the reveal before publishing it", async () => {
    const eventService = makeEventService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    vi.mocked(campaignMemberService.listMembers).mockResolvedValue(roster);
    vi.mocked(eventService.getEvent).mockResolvedValue(makeHiddenEvent());
    const context = makeContext(
      eventService,
      campaignMemberService,
      authenticatedUser,
    );

    const order: string[] = [];
    vi.mocked(eventService.updateEvent).mockImplementation(async () => {
      order.push("update");
      return makePublicEvent();
    });
    vi.mocked(context.pubSub.publish).mockImplementation(() => {
      order.push("publish");
    });

    await Mutation.forceOpenEventWindow(
      undefined,
      {
        input: {
          campaignId: "campaign-1",
          eventId: "event-1",
          target: allPlayers,
        },
      },
      context,
    );

    expect(order).toEqual(["update", "publish"]);
  });

  it("does not publish when the reveal fails to persist", async () => {
    const eventService = makeEventService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    vi.mocked(campaignMemberService.listMembers).mockResolvedValue(roster);
    vi.mocked(eventService.getEvent).mockResolvedValue(makeHiddenEvent());
    vi.mocked(eventService.updateEvent).mockRejectedValue(
      new Error("write failed"),
    );
    const context = makeContext(
      eventService,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Mutation.forceOpenEventWindow(
        undefined,
        {
          input: {
            campaignId: "campaign-1",
            eventId: "event-1",
            target: allPlayers,
          },
        },
        context,
      ),
    ).rejects.toThrow();
    // A failed reveal must not push a window at an event nobody can read.
    expect(context.pubSub.publish).not.toHaveBeenCalled();
  });

  it("targets a single player when given an explicit userId", async () => {
    const eventService = makeEventService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    vi.mocked(campaignMemberService.listMembers).mockResolvedValue(roster);
    const alreadyPublic = makePublicEvent();
    vi.mocked(eventService.getEvent).mockResolvedValue(alreadyPublic);
    const context = makeContext(
      eventService,
      campaignMemberService,
      authenticatedUser,
    );

    await Mutation.forceOpenEventWindow(
      undefined,
      {
        input: {
          campaignId: "campaign-1",
          eventId: "event-1",
          target: { allPlayers: false, userIds: [player.Id.toString()] },
        },
      },
      context,
    );

    expect(context.pubSub.publish).toHaveBeenCalledWith(
      "eventWindowForceOpened",
      "campaign-1",
      { event: alreadyPublic, targetUserIds: [player.Id.toString()] },
    );
  });
});
