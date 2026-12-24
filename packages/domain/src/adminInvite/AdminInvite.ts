import { InviteLifecycle } from "../shared/InviteLifecycle";
import { UserId } from "../user";
import { AdminInviteId } from "./AdminInviteId";
import { AdminInviteStatus } from "./AdminInviteStatus";

export interface CreateAdminInviteProps {
  email: string;
  tokenHash: string;
  invitedByUserId: UserId;
  expiresAt: Date;
}

export interface RehydrateAdminInviteProps {
  id: AdminInviteId;
  email: string;
  tokenHash: string;
  status: AdminInviteStatus;
  invitedByUserId: UserId;
  expiresAt: Date;
  acceptedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export class AdminInvite {
  private constructor(
    private readonly idValue: AdminInviteId,
    private emailValue: string,
    private readonly lifecycle: InviteLifecycle,
    private invitedByUserIdValue: UserId,
    private readonly createdAtValue: Date,
    private updatedAtValue: Date,
  ) {}

  static create(props: CreateAdminInviteProps): AdminInvite {
    return new AdminInvite(
      AdminInviteId.create(),
      props.email,
      InviteLifecycle.pending(props.tokenHash, props.expiresAt),
      props.invitedByUserId,
      new Date(),
      new Date(),
    );
  }

  static rehydrate(props: RehydrateAdminInviteProps): AdminInvite {
    return new AdminInvite(
      props.id,
      props.email,
      InviteLifecycle.rehydrate(props),
      props.invitedByUserId,
      props.createdAt,
      props.updatedAt,
    );
  }

  get Id(): AdminInviteId {
    return this.idValue;
  }

  get Email(): string {
    return this.emailValue;
  }

  get TokenHash(): string {
    return this.lifecycle.TokenHash;
  }

  get Status(): AdminInviteStatus {
    return this.lifecycle.Status;
  }

  get InvitedByUserId(): UserId {
    return this.invitedByUserIdValue;
  }

  get ExpiresAt(): Date {
    return this.lifecycle.ExpiresAt;
  }

  get AcceptedAt(): Date | null {
    return this.lifecycle.AcceptedAt;
  }

  get CreatedAt(): Date {
    return this.createdAtValue;
  }

  get UpdatedAt(): Date {
    return this.updatedAtValue;
  }

  /**
   * True from expiresAt onwards (the expiry instant included), regardless of
   * stored status — EXPIRED is derived, not stored.
   */
  isExpired(now: Date = new Date()): boolean {
    return this.lifecycle.isExpired(now);
  }

  /** PENDING and not yet expired — the only state an invite can be accepted from. */
  isPending(now: Date = new Date()): boolean {
    return this.lifecycle.isPending(now);
  }

  accept(now: Date = new Date()): void {
    this.lifecycle.accept(now);
    this.updatedAtValue = now;
  }

  revoke(now: Date = new Date()): void {
    this.lifecycle.revoke();
    this.updatedAtValue = now;
  }

  /**
   * Resend: reissues a new token/expiry onto this still-PENDING row instead of
   * creating a duplicate. The resending admin becomes the inviter of record:
   * acceptance is only honoured while the inviter is still an active
   * SysAdmin, so keeping the original one would let a resent link die at
   * submit whenever that admin had since been demoted, banned or deleted.
   */
  reissue(
    tokenHash: string,
    expiresAt: Date,
    invitedByUserId: UserId,
    now: Date = new Date(),
  ): void {
    this.lifecycle.reissue(tokenHash, expiresAt);
    this.invitedByUserIdValue = invitedByUserId;
    this.updatedAtValue = now;
  }
}
