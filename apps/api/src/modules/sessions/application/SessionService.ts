import {
  type CampaignRole,
  CampaignMemberRepository,
  isStorytellerTier,
  NotFoundError,
  Session,
  SessionId,
  SessionRepository,
  SessionVisibility,
  UserId,
  ValidationError,
} from "@campaignos/domain";

export interface CreateSessionDto {
  campaignId: string;
  date: Date;
  summary?: string | null;
}

export interface UpdateSessionDto {
  id: string;
  date?: Date;
  summary?: string | null;
}

/** How many times a number taken by a concurrent create is retried. */
const MAX_CREATE_ATTEMPTS = 3;

export class SessionService {
  constructor(
    private readonly repository: SessionRepository,
    private readonly campaignMemberRepository: CampaignMemberRepository,
  ) {}

  async createSession(dto: CreateSessionDto): Promise<Session> {
    // Numbers are max + 1, read before the insert, so two Storytellers logging
    // a session at the same moment both pick the same number and the unique
    // index refuses the second. That is a collision neither of them caused,
    // so it is retried with a fresh number rather than reported; only a
    // refusal that is not about the number (it is still free) surfaces.
    for (let attempt = 1; ; attempt += 1) {
      const maxSessionNumber = await this.repository.findMaxSessionNumber(
        dto.campaignId,
      );
      const session = Session.create({
        ...dto,
        sessionNumber: maxSessionNumber + 1,
      });

      try {
        await this.repository.create(session);
        return session;
      } catch (error) {
        if (attempt >= MAX_CREATE_ATTEMPTS) {
          throw error;
        }

        const latest = await this.repository.findMaxSessionNumber(
          dto.campaignId,
        );

        if (latest <= maxSessionNumber) {
          throw error;
        }
      }
    }
  }

  async updateSession(dto: UpdateSessionDto): Promise<Session> {
    const session = await this.repository.findById(
      SessionId.fromString(dto.id),
    );

    if (!session) {
      throw new NotFoundError("Session not found.");
    }

    if (dto.date !== undefined) {
      session.changeDate(dto.date);
    }

    if (dto.summary !== undefined) {
      session.changeSummary(dto.summary);
    }

    await this.repository.update(session);

    return session;
  }

  async deleteSession(id: string): Promise<void> {
    const sessionId = SessionId.fromString(id);
    const session = await this.repository.findById(sessionId);

    if (!session) {
      throw new NotFoundError("Session not found.");
    }

    await this.repository.delete(sessionId);
  }

  async getSession(id: string): Promise<Session> {
    const session = await this.repository.findById(SessionId.fromString(id));

    if (!session) {
      throw new NotFoundError("Session not found.");
    }

    return session;
  }

  async findSession(id: string): Promise<Session | null> {
    return this.repository.findById(SessionId.fromString(id));
  }

  /** `findSession` for many ids in one read, keyed by id. */
  async findSessions(ids: string[]): Promise<Map<string, Session>> {
    const sessions = await this.repository.findByIds(
      ids.map((id) => SessionId.fromString(id)),
    );

    return new Map(sessions.map((session) => [session.Id.toString(), session]));
  }

  /** `listAttendeeUserIds` for many sessions in one read, keyed by id. */
  async listAttendeeUserIdsForSessions(
    sessionIds: string[],
  ): Promise<Map<string, string[]>> {
    return this.repository.listAttendeeUserIdsForSessions(
      sessionIds.map((id) => SessionId.fromString(id)),
    );
  }

  /**
   * The date of the latest session `viewer` may see (canViewSession: every
   * session for the Storyteller tier, otherwise PUBLIC ones and those they
   * attended), or null. One aggregate instead of reading every session and
   * every attendee list to reduce them in memory.
   */
  async findLatestViewableSessionDate(
    campaignId: string,
    viewer: { userId: UserId; role: CampaignRole },
  ): Promise<Date | null> {
    return this.repository.findLatestDate(
      campaignId,
      isStorytellerTier(viewer.role) ? null : viewer.userId.toString(),
    );
  }

  /**
   * Every session `viewer` may see (canViewSession), or every session when no
   * viewer is given. The narrowing happens in the query so the list cap
   * counts visible sessions only.
   */
  async listSessions(
    campaignId: string,
    viewer?: { userId: UserId; role: CampaignRole },
  ): Promise<Session[]> {
    return this.repository.findByCampaign(
      campaignId,
      !viewer || isStorytellerTier(viewer.role)
        ? null
        : viewer.userId.toString(),
    );
  }

  async attachAttendee(sessionId: string, userId: string): Promise<Session> {
    const session = await this.getSession(sessionId);

    const membership =
      await this.campaignMemberRepository.findByCampaignAndUser(
        session.CampaignId,
        UserId.fromString(userId),
      );

    if (!membership) {
      throw new ValidationError(
        "User is not a member of this session's campaign.",
      );
    }

    // The read above is a fast, friendly refusal, not the guarantee: a
    // removal can commit between it and the write, so the repository
    // re-checks membership under a FOR SHARE lock and refuses with the same
    // message (PrismaSessionRepository.attachAttendee).
    await this.repository.attachAttendee(session.Id, userId);

    return session;
  }

  async detachAttendee(sessionId: string, userId: string): Promise<Session> {
    const session = await this.getSession(sessionId);

    await this.repository.detachAttendee(session.Id, userId);

    return session;
  }

  async listAttendeeUserIds(sessionId: string): Promise<string[]> {
    return this.repository.listAttendeeUserIds(SessionId.fromString(sessionId));
  }

  async startSession(id: string): Promise<Session> {
    const session = await this.getSession(id);

    session.start();
    await this.repository.update(session);

    return session;
  }

  async pauseSession(id: string): Promise<Session> {
    const session = await this.getSession(id);

    session.pause();
    await this.repository.update(session);

    return session;
  }

  async finalizeSession(id: string): Promise<Session> {
    const session = await this.getSession(id);

    session.finalize();
    await this.repository.update(session);

    return session;
  }

  async setVisibility(
    id: string,
    visibility: SessionVisibility,
  ): Promise<Session> {
    const session = await this.getSession(id);

    session.changeVisibility(visibility);
    await this.repository.update(session);

    return session;
  }
}
