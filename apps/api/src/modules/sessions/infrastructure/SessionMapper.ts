import {
  Session,
  SessionId,
  SessionStatus,
  SessionVisibility,
} from "@campaignos/domain";
import { PersistedSnapshots } from "@campaignos/database";
import type { Session as PrismaSession } from "@campaignos/database";

export class SessionMapper {
  /** See PersistedSnapshots: lets an update write only what it changed. */
  static readonly snapshots = new PersistedSnapshots<Session>();

  static toDomain(record: PrismaSession): Session {
    const session = Session.rehydrate({
      id: SessionId.fromString(record.id),
      campaignId: record.campaignId,
      sessionNumber: record.sessionNumber,
      date: record.date,
      summary: record.summary,
      status: record.status as SessionStatus,
      visibility: record.visibility as SessionVisibility,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    });
    return SessionMapper.snapshots.remember(
      session,
      SessionMapper.toUpdatableColumns(session),
    );
  }

  /** What an update may write: never the identity or the session number. */
  static toUpdatableColumns(session: Session) {
    return {
      date: session.Date,
      summary: session.Summary,
      status: session.Status,
      visibility: session.Visibility,
    };
  }

  static toPersistence(session: Session) {
    return {
      id: session.Id.toString(),
      campaignId: session.CampaignId,
      sessionNumber: session.SessionNumber,
      date: session.Date,
      summary: session.Summary,
      status: session.Status,
      visibility: session.Visibility,
      createdAt: session.CreatedAt,
      updatedAt: session.UpdatedAt,
    };
  }
}
