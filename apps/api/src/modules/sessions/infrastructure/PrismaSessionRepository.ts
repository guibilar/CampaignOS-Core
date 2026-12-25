import {
  Session,
  SessionId,
  SessionRepository,
  NotFoundError,
  ValidationError,
} from "@campaignos/domain";

import { prisma, Prisma } from "@campaignos/database";
import { SessionMapper } from "./SessionMapper";
import { MAX_LIST_RESULTS } from "@campaignos/database";
import { withMissingParentMapped } from "../../../shared/missingParent";
import { lockCampaignMembers } from "../../campaignMembers/infrastructure/lockCampaignMembers";

/**
 * The same refusal SessionService gives when its own membership read finds
 * no member, so the race and the ordinary case read alike to the caller.
 */
export const SESSION_ATTENDEE_NOT_MEMBER_MESSAGE =
  "User is not a member of this session's campaign.";

/**
 * canViewSession as a where-clause: everything for the Storyteller tier
 * (`visibleToUserId` null), otherwise PUBLIC sessions and the ones attended.
 */
function viewableBy(visibleToUserId: string | null) {
  return visibleToUserId === null
    ? {}
    : {
        OR: [
          { visibility: "PUBLIC" as const },
          { attendees: { some: { userId: visibleToUserId } } },
        ],
      };
}

export class PrismaSessionRepository implements SessionRepository {
  async findById(id: SessionId): Promise<Session | null> {
    const record = await prisma.session.findUnique({
      where: {
        id: id.toString(),
      },
    });

    if (!record) {
      return null;
    }

    return SessionMapper.toDomain(record);
  }

  async findByIds(ids: SessionId[]): Promise<Session[]> {
    if (ids.length === 0) {
      return [];
    }

    const records = await prisma.session.findMany({
      where: { id: { in: ids.map((id) => id.toString()) } },
    });

    return records.map(SessionMapper.toDomain);
  }

  async findLatestDate(
    campaignId: string,
    visibleToUserId: string | null,
  ): Promise<Date | null> {
    const result = await prisma.session.aggregate({
      where: { campaignId, ...viewableBy(visibleToUserId) },
      _max: { date: true },
    });

    return result._max.date ?? null;
  }

  async findByCampaign(
    campaignId: string,
    visibleToUserId: string | null = null,
  ): Promise<Session[]> {
    const records = await prisma.session.findMany({
      // Filtered before `take`, so the cap counts only sessions this viewer
      // may read.
      where: { campaignId, ...viewableBy(visibleToUserId) },
      orderBy: {
        sessionNumber: "asc",
      },
      take: MAX_LIST_RESULTS,
    });

    return records.map(SessionMapper.toDomain);
  }

  async findMaxSessionNumber(campaignId: string): Promise<number> {
    const result = await prisma.session.aggregate({
      where: {
        campaignId,
      },
      _max: {
        sessionNumber: true,
      },
    });

    return result._max.sessionNumber ?? 0;
  }

  async create(session: Session): Promise<void> {
    try {
      await prisma.session.create({
        data: SessionMapper.toPersistence(session),
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ValidationError(
          "Another session was logged for this campaign at the same time. Please try again.",
        );
      }
      throw error;
    }
  }

  /**
   * Writes only what this request changed. The whole-row write it replaces
   * let a recap save that read the session as PUBLIC put PUBLIC back over a
   * Storyteller's concurrent switch to PRIVATE — publishing the session, its
   * summary and its rolls — and let a pause or start overwrite a concurrent
   * finalize. A status change additionally applies only if the status is
   * still the one this request read, since that is a state machine whose
   * transitions were validated against it.
   */
  async update(session: Session): Promise<void> {
    const id = session.Id.toString();
    const columns = SessionMapper.toUpdatableColumns(session);
    const changed = SessionMapper.snapshots.changed(session, columns);
    const where: Prisma.SessionWhereInput = { id };
    if (changed.status !== undefined) {
      const previous = SessionMapper.snapshots.previous(session, "status");
      if (previous !== undefined) {
        where.status = previous as typeof changed.status;
      }
    }

    const { count } = await prisma.session.updateMany({
      where,
      data: { ...changed, updatedAt: session.UpdatedAt },
    });
    if (count === 0) {
      const exists = await prisma.session.count({ where: { id } });
      if (exists === 0) {
        throw new NotFoundError("Session not found.");
      }
      throw new ValidationError(
        "This session was changed by someone else. Reload it and try again.",
      );
    }
    SessionMapper.snapshots.remember(session, columns);
  }

  async delete(id: SessionId): Promise<void> {
    // DiceRoll.session is onDelete: SetNull, which detaches a deleted
    // session's rolls into session-less history — and a session-less roll is
    // readable by every campaign member (canViewDiceRollForMember). For a
    // PUBLIC session that loses nothing; for a PRIVATE one it would publish
    // rolls only its attendees could see. So a private session takes its
    // rolls with it.
    //
    // The row is locked before anything else. A plain read inside the
    // transaction was not enough: a PUBLIC -> PRIVATE flip committing after it
    // skipped the purge, and a roll inserted into the session between the
    // purge and the delete was caught by SetNull and published campaign-wide.
    // FOR UPDATE makes the flip wait for us, and conflicts with the key-share
    // lock a roll's foreign-key insert takes, so an in-flight roll either
    // commits first (and is purged here) or fails against the deleted row.
    await prisma.$transaction(async (tx) => {
      const [session] = await tx.$queryRaw<{ visibility: string }[]>`
        SELECT "visibility" FROM "Session" WHERE "id" = ${id.toString()} FOR UPDATE
      `;

      if (session?.visibility === "PRIVATE") {
        await tx.diceRoll.deleteMany({ where: { sessionId: id.toString() } });
      }

      // deleteMany: a concurrent delete that got there first is a
      // NotFoundError, not Prisma's P2025 surfacing as an opaque 500.
      const { count } = await tx.session.deleteMany({
        where: {
          id: id.toString(),
        },
      });
      if (count === 0) {
        throw new NotFoundError("Session not found.");
      }
    });
  }

  async attachAttendee(sessionId: SessionId, userId: string): Promise<void> {
    // SessionService checks membership on a read taken before this write, and
    // a member removal committing in between used to leave an attendee row
    // for someone who had just left — which a re-invite then turned back into
    // access to every PRIVATE session they "attended" (and its dice rolls).
    // Holding the membership row FOR SHARE for the upsert closes that window:
    // a removal that already committed makes the lock find nothing, and one
    // that comes after waits for us and then deletes what we wrote
    // (PrismaCampaignMemberRepository.delete clears SessionAttendee rows in
    // the same transaction as the member row).
    await prisma.$transaction(async (tx) => {
      const session = await tx.session.findUnique({
        where: { id: sessionId.toString() },
        select: { campaignId: true },
      });
      if (!session) {
        throw new NotFoundError("Session not found.");
      }

      await lockCampaignMembers(
        tx,
        session.campaignId,
        [userId],
        SESSION_ATTENDEE_NOT_MEMBER_MESSAGE,
      );

      await withMissingParentMapped(
        () =>
          tx.sessionAttendee.upsert({
            where: {
              sessionId_userId: { sessionId: sessionId.toString(), userId },
            },
            create: { sessionId: sessionId.toString(), userId },
            update: {},
          }),
        "Session not found.",
      );
    });
  }

  async detachAttendee(sessionId: SessionId, userId: string): Promise<void> {
    await prisma.sessionAttendee.deleteMany({
      where: { sessionId: sessionId.toString(), userId },
    });
  }

  async listAttendeeUserIds(sessionId: SessionId): Promise<string[]> {
    const records = await prisma.sessionAttendee.findMany({
      where: { sessionId: sessionId.toString() },
      orderBy: { createdAt: "asc" },
      take: MAX_LIST_RESULTS,
    });

    return records.map((record) => record.userId);
  }

  async listAttendeeUserIdsForSessions(
    sessionIds: SessionId[],
  ): Promise<Map<string, string[]>> {
    const bySession = new Map<string, string[]>();

    if (sessionIds.length === 0) {
      return bySession;
    }

    const records = await prisma.sessionAttendee.findMany({
      where: { sessionId: { in: sessionIds.map((id) => id.toString()) } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });

    for (const record of records) {
      const userIds = bySession.get(record.sessionId) ?? [];

      if (userIds.length < MAX_LIST_RESULTS) {
        userIds.push(record.userId);
      }
      bySession.set(record.sessionId, userIds);
    }

    return bySession;
  }
}
