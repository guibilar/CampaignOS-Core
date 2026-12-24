import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  Session,
  SessionId,
  SessionVisibility,
  User,
} from "@campaignos/domain";
import { encryptEmail, hashEmailForLookup, prisma } from "@campaignos/database";
import { PrismaSessionRepository } from "./PrismaSessionRepository";

const repository = new PrismaSessionRepository();
const createdCampaignIds: string[] = [];
const createdUserIds: string[] = [];

async function createCampaign(): Promise<string> {
  const campaign = await prisma.campaign.create({
    data: { id: randomUUID(), name: `test-campaign-${randomUUID()}` },
  });
  createdCampaignIds.push(campaign.id);
  return campaign.id;
}

async function createUser(): Promise<string> {
  const rawEmail = `test-user-${randomUUID()}@example.com`;
  const user = await prisma.user.create({
    data: {
      id: randomUUID(),
      email: encryptEmail(rawEmail),
      emailHash: hashEmailForLookup(rawEmail),
      password: "hashed-password-placeholder",
      campaignOsNumber: User.generateCampaignOsNumber(),
      displayName: "test-user",
    },
  });
  createdUserIds.push(user.id);
  return user.id;
}

async function addMember(campaignId: string, userId: string): Promise<void> {
  await prisma.campaignMember.create({
    data: { campaignId, userId, role: "PLAYER" },
  });
}

afterEach(async () => {
  if (createdCampaignIds.length > 0) {
    await prisma.campaign.deleteMany({
      where: { id: { in: createdCampaignIds } },
    });
    createdCampaignIds.length = 0;
  }
  if (createdUserIds.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    createdUserIds.length = 0;
  }
});

describe("PrismaSessionRepository", () => {
  it("creates a session and finds it by id", async () => {
    const campaignId = await createCampaign();
    const session = Session.create({
      campaignId,
      sessionNumber: 1,
      date: new Date("2024-01-01T00:00:00Z"),
      summary: "The party arrived in town.",
    });

    await repository.create(session);
    const found = await repository.findById(session.Id);

    expect(found).not.toBeNull();
    expect(found?.Id.equals(session.Id)).toBe(true);
    expect(found?.CampaignId).toBe(campaignId);
    expect(found?.SessionNumber).toBe(1);
  });

  it("returns null when the session does not exist", async () => {
    const found = await repository.findById(SessionId.create());

    expect(found).toBeNull();
  });

  it("lists sessions for a campaign ordered by sessionNumber", async () => {
    const campaignId = await createCampaign();
    const second = Session.create({
      campaignId,
      sessionNumber: 2,
      date: new Date("2024-01-08T00:00:00Z"),
    });
    const first = Session.create({
      campaignId,
      sessionNumber: 1,
      date: new Date("2024-01-01T00:00:00Z"),
    });
    await repository.create(second);
    await repository.create(first);

    const sessions = await repository.findByCampaign(campaignId);

    expect(sessions.map((s) => s.Id.toString())).toEqual([
      first.Id.toString(),
      second.Id.toString(),
    ]);
  });

  it("reports 0 as the max session number when no sessions exist", async () => {
    const campaignId = await createCampaign();

    await expect(repository.findMaxSessionNumber(campaignId)).resolves.toBe(0);
  });

  it("reports the highest session number for a campaign", async () => {
    const campaignId = await createCampaign();
    await repository.create(
      Session.create({
        campaignId,
        sessionNumber: 1,
        date: new Date("2024-01-01T00:00:00Z"),
      }),
    );
    await repository.create(
      Session.create({
        campaignId,
        sessionNumber: 3,
        date: new Date("2024-01-15T00:00:00Z"),
      }),
    );

    await expect(repository.findMaxSessionNumber(campaignId)).resolves.toBe(3);
  });

  it("updates a session", async () => {
    const campaignId = await createCampaign();
    const session = Session.create({
      campaignId,
      sessionNumber: 1,
      date: new Date("2024-01-01T00:00:00Z"),
    });
    await repository.create(session);

    session.changeSummary("Updated summary");
    await repository.update(session);

    const found = await repository.findById(session.Id);
    expect(found?.Summary).toBe("Updated summary");
  });

  it("deletes a session", async () => {
    const campaignId = await createCampaign();
    const session = Session.create({
      campaignId,
      sessionNumber: 1,
      date: new Date("2024-01-01T00:00:00Z"),
    });
    await repository.create(session);

    await repository.delete(session.Id);

    const found = await repository.findById(session.Id);
    expect(found).toBeNull();
  });

  it("deletes a PRIVATE session's dice rolls with it, but detaches a PUBLIC session's", async () => {
    const campaignId = await createCampaign();
    const rollerUserId = await createUser();
    const privateSession = Session.create({
      campaignId,
      sessionNumber: 1,
      date: new Date("2024-01-01T00:00:00Z"),
    });
    privateSession.changeVisibility(SessionVisibility.PRIVATE);
    const publicSession = Session.create({
      campaignId,
      sessionNumber: 2,
      date: new Date("2024-01-02T00:00:00Z"),
    });
    await repository.create(privateSession);
    await repository.create(publicSession);
    const rollFor = (sessionId: string) =>
      prisma.diceRoll.create({
        data: {
          id: randomUUID(),
          campaignId,
          sessionId,
          rollerUserId,
          groups: [{ count: 1, sides: 6, results: [3], sign: 1 }],
          total: 3,
        },
      });
    const privateRoll = await rollFor(privateSession.Id.toString());
    const publicRoll = await rollFor(publicSession.Id.toString());

    await repository.delete(privateSession.Id);
    await repository.delete(publicSession.Id);

    expect(
      await prisma.diceRoll.findUnique({ where: { id: privateRoll.id } }),
    ).toBeNull();
    const detached = await prisma.diceRoll.findUnique({
      where: { id: publicRoll.id },
    });
    expect(detached).not.toBeNull();
    expect(detached?.sessionId).toBeNull();
  });

  it("attaches and detaches an attendee idempotently", async () => {
    const campaignId = await createCampaign();
    const userId = await createUser();
    await addMember(campaignId, userId);
    const session = Session.create({
      campaignId,
      sessionNumber: 1,
      date: new Date("2024-01-01T00:00:00Z"),
    });
    await repository.create(session);

    await repository.attachAttendee(session.Id, userId);
    await repository.attachAttendee(session.Id, userId); // idempotent

    const attendees = await repository.listAttendeeUserIds(session.Id);
    expect(attendees).toEqual([userId]);

    await repository.detachAttendee(session.Id, userId);
    await repository.detachAttendee(session.Id, userId); // idempotent, no error

    await expect(repository.listAttendeeUserIds(session.Id)).resolves.toEqual(
      [],
    );
  });

  it("refuses to attach a user who is no longer a member", async () => {
    const campaignId = await createCampaign();
    const leaver = await createUser();
    await addMember(campaignId, leaver);
    const session = Session.create({
      campaignId,
      sessionNumber: 1,
      date: new Date("2024-01-01T00:00:00Z"),
    });
    session.changeVisibility(SessionVisibility.PRIVATE);
    await repository.create(session);

    // The removal commits after the service's membership read: the write
    // itself must still see that the member is gone.
    await prisma.campaignMember.deleteMany({
      where: { campaignId, userId: leaver },
    });

    await expect(repository.attachAttendee(session.Id, leaver)).rejects.toThrow(
      "User is not a member of this session's campaign.",
    );
    await expect(repository.listAttendeeUserIds(session.Id)).resolves.toEqual(
      [],
    );
  });

  it("refuses to attach a member of a different campaign", async () => {
    const campaignId = await createCampaign();
    const otherCampaignId = await createCampaign();
    const userId = await createUser();
    await addMember(otherCampaignId, userId);
    const session = Session.create({
      campaignId,
      sessionNumber: 1,
      date: new Date("2024-01-01T00:00:00Z"),
    });
    await repository.create(session);

    await expect(repository.attachAttendee(session.Id, userId)).rejects.toThrow(
      "User is not a member of this session's campaign.",
    );
  });

  it("reports attaching to a missing session as not found", async () => {
    const userId = await createUser();

    await expect(
      repository.attachAttendee(SessionId.create(), userId),
    ).rejects.toThrow("Session not found.");
  });
});

describe("PrismaSessionRepository stale writes", () => {
  async function seedSession(campaignId: string) {
    const session = Session.create({
      campaignId,
      sessionNumber: 1,
      date: new Date("2024-01-01T00:00:00Z"),
    });
    await repository.create(session);
    return session;
  }

  it("does not republish a session made PRIVATE after a recap save read it", async () => {
    const campaignId = await createCampaign();
    const session = await seedSession(campaignId);

    const recap = (await repository.findById(session.Id))!;
    const hiding = (await repository.findById(session.Id))!;
    hiding.changeVisibility(SessionVisibility.PRIVATE);
    await repository.update(hiding);

    recap.changeSummary("The party reached Kingsport.");
    await repository.update(recap);

    const found = await repository.findById(session.Id);
    expect(found?.Visibility).toBe(SessionVisibility.PRIVATE);
    expect(found?.Summary).toBe("The party reached Kingsport.");
  });

  it("does not let a stale pause overwrite a concurrent finalize", async () => {
    const campaignId = await createCampaign();
    const session = await seedSession(campaignId);
    session.start();
    await repository.update(session);

    const pausing = (await repository.findById(session.Id))!;
    const finalizing = (await repository.findById(session.Id))!;
    finalizing.finalize();
    await repository.update(finalizing);

    pausing.pause();
    await expect(repository.update(pausing)).rejects.toThrow(
      "This session was changed by someone else",
    );
    const found = await repository.findById(session.Id);
    expect(found?.Status).toBe("FINALIZED");
  });

  it("reports a second delete as not found rather than an opaque error", async () => {
    const campaignId = await createCampaign();
    const session = await seedSession(campaignId);

    await repository.delete(session.Id);
    await expect(repository.delete(session.Id)).rejects.toThrow(
      "Session not found.",
    );
  });
});

describe("PrismaSessionRepository batched reads", () => {
  async function seed() {
    const campaignId = await createCampaign();
    const [attendee, outsider] = [await createUser(), await createUser()];
    await addMember(campaignId, attendee);
    await addMember(campaignId, outsider);
    const make = async (
      sessionNumber: number,
      date: string,
      visibility: SessionVisibility,
    ) => {
      const session = Session.create({
        campaignId,
        sessionNumber,
        date: new Date(date),
      });
      session.changeVisibility(visibility);
      await repository.create(session);
      return session;
    };
    const publicEarly = await make(
      1,
      "2024-01-01T00:00:00Z",
      SessionVisibility.PUBLIC,
    );
    const privateAttended = await make(
      2,
      "2024-03-01T00:00:00Z",
      SessionVisibility.PRIVATE,
    );
    const privateLatest = await make(
      3,
      "2024-06-01T00:00:00Z",
      SessionVisibility.PRIVATE,
    );
    await repository.attachAttendee(privateAttended.Id, attendee);
    await repository.attachAttendee(privateLatest.Id, outsider);

    return {
      campaignId,
      attendee,
      outsider,
      sessions: [publicEarly, privateAttended, privateLatest],
    };
  }

  it("findByIds returns the sessions it finds and skips the rest", async () => {
    const { sessions } = await seed();

    const found = await repository.findByIds([
      sessions[0].Id,
      SessionId.create(),
      sessions[2].Id,
    ]);

    expect(found.map((session) => session.Id.toString()).sort()).toEqual(
      [sessions[0].Id.toString(), sessions[2].Id.toString()].sort(),
    );
  });

  it("lists attendees for many sessions exactly as the single read does", async () => {
    const { sessions } = await seed();

    const batched = await repository.listAttendeeUserIdsForSessions(
      sessions.map((session) => session.Id),
    );

    for (const session of sessions) {
      expect(batched.get(session.Id.toString()) ?? []).toEqual(
        await repository.listAttendeeUserIds(session.Id),
      );
    }
  });

  // findLatestDate replaces Campaign.lastSessionAt's old read-everything-and-
  // filter: pinned against that exact computation (canViewSession over every
  // session and its attendees) for each kind of viewer.
  it("agrees with filtering every session through canViewSession", async () => {
    const { campaignId, attendee, outsider } = await seed();
    const stranger = await createUser();

    const oldComputation = async (userId: string | null) => {
      const sessions = await repository.findByCampaign(campaignId);
      const viewable = [];
      for (const session of sessions) {
        const attendees = await repository.listAttendeeUserIds(session.Id);
        const visible =
          userId === null ||
          session.Visibility === SessionVisibility.PUBLIC ||
          attendees.includes(userId);
        if (visible) {
          viewable.push(session.Date.getTime());
        }
      }
      return viewable.length === 0 ? null : new Date(Math.max(...viewable));
    };

    for (const viewer of [null, attendee, outsider, stranger]) {
      expect(await repository.findLatestDate(campaignId, viewer)).toEqual(
        await oldComputation(viewer),
      );
    }
    // And the values themselves, so the comparison can't pass vacuously.
    expect(await repository.findLatestDate(campaignId, stranger)).toEqual(
      new Date("2024-01-01T00:00:00Z"),
    );
    expect(await repository.findLatestDate(campaignId, attendee)).toEqual(
      new Date("2024-03-01T00:00:00Z"),
    );
    expect(await repository.findLatestDate(campaignId, null)).toEqual(
      new Date("2024-06-01T00:00:00Z"),
    );
  });

  // The list's cap applies after this where-clause, so a non-Storyteller's
  // list is narrowed in the query rather than by the resolver afterwards.
  it("narrows findByCampaign to the sessions a viewer may see", async () => {
    const { campaignId, attendee, outsider } = await seed();
    const stranger = await createUser();

    for (const viewer of [attendee, outsider, stranger]) {
      const all = await repository.findByCampaign(campaignId);
      const expected = [];
      for (const session of all) {
        const attendees = await repository.listAttendeeUserIds(session.Id);
        if (
          session.Visibility === SessionVisibility.PUBLIC ||
          attendees.includes(viewer)
        ) {
          expected.push(session.Id.toString());
        }
      }

      const narrowed = await repository.findByCampaign(campaignId, viewer);
      expect(narrowed.map((session) => session.Id.toString())).toEqual(
        expected,
      );
    }

    // Not vacuous: the stranger sees strictly fewer than the Storyteller.
    expect(
      (await repository.findByCampaign(campaignId, stranger)).length,
    ).toBeLessThan((await repository.findByCampaign(campaignId, null)).length);
  });

  it("is null for a campaign with no sessions", async () => {
    const campaignId = await createCampaign();

    expect(await repository.findLatestDate(campaignId, null)).toBeNull();
  });
});
