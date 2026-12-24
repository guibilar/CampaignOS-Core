import { Session } from "./Session";
import { SessionId } from "./SessionId";

export interface SessionRepository {
  findById(id: SessionId): Promise<Session | null>;

  /** `findById` for many ids in one read; missing ids are simply absent. */
  findByIds(ids: SessionId[]): Promise<Session[]>;

  /**
   * Session-number order. `visibleToUserId` narrows to what a
   * non-Storyteller may see — PUBLIC sessions and those they attended, the
   * canViewSession rule — inside the query, so the row limit counts only
   * visible sessions; null (the default) reads every session. Filtering after
   * the limit instead let a campaign's hidden sessions crowd a Player's own
   * out of the list.
   */
  findByCampaign(
    campaignId: string,
    visibleToUserId?: string | null,
  ): Promise<Session[]>;

  findMaxSessionNumber(campaignId: string): Promise<number>;

  create(session: Session): Promise<void>;

  update(session: Session): Promise<void>;

  delete(id: SessionId): Promise<void>;

  attachAttendee(sessionId: SessionId, userId: string): Promise<void>;

  detachAttendee(sessionId: SessionId, userId: string): Promise<void>;

  listAttendeeUserIds(sessionId: SessionId): Promise<string[]>;

  /**
   * `listAttendeeUserIds` for many sessions in one read, keyed by session id.
   * A session with no attendees is absent from the map.
   */
  listAttendeeUserIdsForSessions(
    sessionIds: SessionId[],
  ): Promise<Map<string, string[]>>;

  /**
   * The latest session date in the campaign, or null when it has none.
   * `visibleToUserId` narrows to the sessions a non-Storyteller may see —
   * PUBLIC ones and those they attended — the same rule as canViewSession.
   */
  findLatestDate(
    campaignId: string,
    visibleToUserId: string | null,
  ): Promise<Date | null>;
}
