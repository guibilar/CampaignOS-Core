import { UserId } from "../user";
import { AdminAuditAction } from "./AdminAuditAction";
import { AdminAuditEntryId } from "./AdminAuditEntryId";

export interface CreateAdminAuditEntryProps {
  /** Null for bootstrap or other system-initiated actions. */
  actorUserId: UserId | null;
  action: AdminAuditAction;
  targetUserId?: UserId | null;
  targetType?: string | null;
  targetId?: string | null;
  metadata?: Record<string, unknown> | null;
  ip?: string | null;
}

export interface RehydrateAdminAuditEntryProps {
  id: AdminAuditEntryId;
  actorUserId: UserId | null;
  action: AdminAuditAction;
  targetUserId: UserId | null;
  targetType: string | null;
  targetId: string | null;
  metadata: Record<string, unknown> | null;
  ip: string | null;
  createdAt: Date;
}

/**
 * One recorded privileged action.
 *
 * Deliberately immutable: there are no mutators, and the repository offers
 * no update or delete. A log that the audited role can edit after the fact
 * isn't evidence of anything.
 */
export class AdminAuditEntry {
  private constructor(
    private readonly idValue: AdminAuditEntryId,
    private readonly actorUserIdValue: UserId | null,
    private readonly actionValue: AdminAuditAction,
    private readonly targetUserIdValue: UserId | null,
    private readonly targetTypeValue: string | null,
    private readonly targetIdValue: string | null,
    private readonly metadataValue: Record<string, unknown> | null,
    private readonly ipValue: string | null,
    private readonly createdAtValue: Date,
  ) {}

  static create(props: CreateAdminAuditEntryProps): AdminAuditEntry {
    return new AdminAuditEntry(
      AdminAuditEntryId.create(),
      props.actorUserId,
      props.action,
      props.targetUserId ?? null,
      props.targetType ?? null,
      props.targetId ?? null,
      props.metadata ?? null,
      props.ip ?? null,
      new Date(),
    );
  }

  static rehydrate(props: RehydrateAdminAuditEntryProps): AdminAuditEntry {
    return new AdminAuditEntry(
      props.id,
      props.actorUserId,
      props.action,
      props.targetUserId,
      props.targetType,
      props.targetId,
      props.metadata,
      props.ip,
      props.createdAt,
    );
  }

  get Id(): AdminAuditEntryId {
    return this.idValue;
  }

  get ActorUserId(): UserId | null {
    return this.actorUserIdValue;
  }

  get Action(): AdminAuditAction {
    return this.actionValue;
  }

  get TargetUserId(): UserId | null {
    return this.targetUserIdValue;
  }

  get TargetType(): string | null {
    return this.targetTypeValue;
  }

  get TargetId(): string | null {
    return this.targetIdValue;
  }

  // Copied on read. This class documents itself as immutable because "a log
  // the audited role can edit after the fact isn't evidence of anything" —
  // and then handed out a live, mutable object.
  get Metadata(): Record<string, unknown> | null {
    return this.metadataValue ? { ...this.metadataValue } : null;
  }

  get Ip(): string | null {
    return this.ipValue;
  }

  get CreatedAt(): Date {
    return this.createdAtValue;
  }
}
