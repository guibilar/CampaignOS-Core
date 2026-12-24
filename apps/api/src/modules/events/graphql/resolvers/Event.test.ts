import { describe, expect, it, vi } from "vitest";
import {
  CampaignMember,
  Event as DomainEvent,
  Session,
  SessionVisibility,
  User,
} from "@campaignos/domain";
import { Event } from "./Event";
import type { GraphQLContext } from "../../../../graphql/context";
import { RequestCache } from "../../../../graphql/requestCache";
import type { SessionService } from "../../../sessions/application/SessionService";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";
import type { EntityService } from "../../../entities/application/EntityService";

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

function makePrivateSession(): Session {
  const session = Session.create({
    campaignId: "campaign-1",
    sessionNumber: 1,
    date: new Date("2024-01-01T00:00:00Z"),
  });
  session.changeVisibility(SessionVisibility.PRIVATE);
  return session;
}

function makeEvent(sessionId: string | null): DomainEvent {
  return DomainEvent.create({
    campaignId: "campaign-1",
    sessionId,
    title: "Goblin ambush",
    occurredAt: "Day 1",
    sortOrder: 1,
  });
}

function makeContext({
  findSession = vi.fn(),
  listAttendeeUserIds = vi.fn().mockResolvedValue([]),
  getMembership = vi.fn().mockResolvedValue(membership),
  currentUser = authenticatedUser as User | null,
} = {}) {
  const campaignMemberService = {
    getMembership,
  } as unknown as CampaignMemberService;
  const sessionService = {
    findSession,
    listAttendeeUserIds,
  } as unknown as SessionService;

  return {
    context: {
      sessionService,
      campaignMemberService,
      requestCache: new RequestCache(
        {} as unknown as EntityService,
        campaignMemberService,
      ),
      currentUser,
    } as GraphQLContext,
    findSession,
    listAttendeeUserIds,
    getMembership,
  };
}

describe("events Event.session", () => {
  it("returns null when the event has no linked session", async () => {
    const event = makeEvent(null);
    const { context, findSession } = makeContext();

    await expect(Event.session(event, {}, context)).resolves.toBeNull();
    expect(findSession).not.toHaveBeenCalled();
  });

  it("returns null to a non-attendee PLAYER for a PRIVATE session", async () => {
    const session = makePrivateSession();
    const event = makeEvent(session.Id.toString());
    const { context } = makeContext({
      findSession: vi.fn().mockResolvedValue(session),
      listAttendeeUserIds: vi.fn().mockResolvedValue([]),
      getMembership: vi.fn().mockResolvedValue(membership),
    });

    await expect(Event.session(event, {}, context)).resolves.toBeNull();
  });

  it("returns the session to a STORYTELLER even when PRIVATE", async () => {
    const session = makePrivateSession();
    const event = makeEvent(session.Id.toString());
    const { context } = makeContext({
      findSession: vi.fn().mockResolvedValue(session),
      listAttendeeUserIds: vi.fn().mockResolvedValue([]),
      getMembership: vi.fn().mockResolvedValue(storytellerMembership),
    });

    await expect(Event.session(event, {}, context)).resolves.toBe(session);
  });

  it("returns the session to a PLAYER who is an attendee of a PRIVATE session", async () => {
    const session = makePrivateSession();
    const event = makeEvent(session.Id.toString());
    const { context } = makeContext({
      findSession: vi.fn().mockResolvedValue(session),
      listAttendeeUserIds: vi
        .fn()
        .mockResolvedValue([authenticatedUser.Id.toString()]),
      getMembership: vi.fn().mockResolvedValue(membership),
    });

    await expect(Event.session(event, {}, context)).resolves.toBe(session);
  });
});

describe("events Event.sessionId", () => {
  it("returns null when the event has no linked session", async () => {
    const event = makeEvent(null);
    const { context, findSession } = makeContext();

    await expect(Event.sessionId(event, {}, context)).resolves.toBeNull();
    expect(findSession).not.toHaveBeenCalled();
  });

  it("hides the id of a PRIVATE session from a non-attendee PLAYER, so a non-viewer gets null for both the object and its id", async () => {
    const session = makePrivateSession();
    const event = makeEvent(session.Id.toString());
    const { context } = makeContext({
      findSession: vi.fn().mockResolvedValue(session),
      listAttendeeUserIds: vi.fn().mockResolvedValue([]),
      getMembership: vi.fn().mockResolvedValue(membership),
    });

    await expect(Event.session(event, {}, context)).resolves.toBeNull();
    await expect(Event.sessionId(event, {}, context)).resolves.toBeNull();
  });

  it("returns the id of a PRIVATE session to a STORYTELLER who can view it", async () => {
    const session = makePrivateSession();
    const event = makeEvent(session.Id.toString());
    const { context } = makeContext({
      findSession: vi.fn().mockResolvedValue(session),
      listAttendeeUserIds: vi.fn().mockResolvedValue([]),
      getMembership: vi.fn().mockResolvedValue(storytellerMembership),
    });

    await expect(Event.sessionId(event, {}, context)).resolves.toBe(
      session.Id.toString(),
    );
  });
});

// A timeline page asks for both `session` and `sessionId` on every event.
// They share one cached session read and one attendee read per distinct
// session, batched across the page — never per event.
describe("events Event.session across a page", () => {
  it("reads each distinct session and its attendees once, in one batch", async () => {
    const sessions = [makePrivateSession(), makePrivateSession()];
    const events = [
      makeEvent(sessions[0].Id.toString()),
      makeEvent(sessions[0].Id.toString()),
      makeEvent(sessions[1].Id.toString()),
    ];
    const findSessions = vi.fn(
      async (ids: string[]) =>
        new Map(
          sessions
            .filter((session) => ids.includes(session.Id.toString()))
            .map((session) => [session.Id.toString(), session]),
        ),
    );
    const listAttendeeUserIdsForSessions = vi.fn(
      async () =>
        new Map([
          [sessions[1].Id.toString(), [authenticatedUser.Id.toString()]],
        ]),
    );
    const { context, findSession, listAttendeeUserIds } = makeContext();
    Object.assign(context.sessionService, {
      findSessions,
      listAttendeeUserIdsForSessions,
    });

    const results = await Promise.all(
      events.flatMap((event) => [
        Event.session(event, {}, context),
        Event.sessionId(event, {}, context),
      ]),
    );

    // The player attended only the second PRIVATE session.
    expect(results).toEqual([
      null,
      null,
      null,
      null,
      sessions[1],
      sessions[1].Id.toString(),
    ]);
    expect(findSessions).toHaveBeenCalledTimes(1);
    expect(listAttendeeUserIdsForSessions).toHaveBeenCalledTimes(1);
    expect(findSession).not.toHaveBeenCalled();
    expect(listAttendeeUserIds).not.toHaveBeenCalled();
  });
});

// The stored sortOrder is renumbered across every event in the campaign, so
// passing it through would let a Player count the hidden events between two
// visible ones.
describe("events Event.sortOrder", () => {
  function eventAt(sortOrder: number): DomainEvent {
    return DomainEvent.create({
      campaignId: "campaign-1",
      sessionId: null,
      title: `Event ${sortOrder}`,
      occurredAt: "Day 1",
      sortOrder,
    });
  }

  it("gives a PLAYER contiguous ranks over the events they can read", async () => {
    // Stored 1, 2, 5: two Storyteller-only events sit at 3 and 4.
    const visible = [eventAt(1), eventAt(2), eventAt(5)];
    const listEvents = vi.fn().mockResolvedValue(visible);
    const { context } = makeContext();
    Object.assign(context, { eventService: { listEvents } });

    const ranks = await Promise.all(
      visible.map((event) => Event.sortOrder(event, {}, context)),
    );

    expect(ranks).toEqual([1, 2, 3]);
    expect(listEvents).toHaveBeenCalledTimes(1);
    expect(listEvents).toHaveBeenCalledWith("campaign-1", "PLAYER");
  });

  it("gives a STORYTELLER the stored value", async () => {
    const event = eventAt(5);
    const listEvents = vi.fn();
    const { context } = makeContext({
      getMembership: vi.fn().mockResolvedValue(storytellerMembership),
    });
    Object.assign(context, { eventService: { listEvents } });

    await expect(Event.sortOrder(event, {}, context)).resolves.toBe(5);
    expect(listEvents).not.toHaveBeenCalled();
  });
});
