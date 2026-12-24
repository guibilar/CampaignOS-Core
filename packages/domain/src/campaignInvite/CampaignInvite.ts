import { InviteLifecycle } from "../shared/InviteLifecycle";
import { UserId } from "../user";
import { CampaignRole } from "../campaignMember";
import { CampaignInviteId } from "./CampaignInviteId";
import { CampaignInviteStatus } from "./CampaignInviteStatus";

export interface CreateCampaignInviteProps {
  campaignId: string;
  invitedUserId: UserId;
  role: CampaignRole;
  tokenHash: string;
  invitedByUserId: UserId;
  expiresAt: Date;
}

export interface RehydrateCampaignInviteProps {
  id: CampaignInviteId;
  campaignId: string;
  invitedUserId: UserId;
  role: CampaignRole;
  tokenHash: string;
  status: CampaignInviteStatus;
  invitedByUserId: UserId;
  expiresAt: Date;
  acceptedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export class CampaignInvite {
  private constructor(
    private readonly idValue: CampaignInviteId,
    private readonly campaignIdValue: string,
    private readonly invitedUserIdValue: UserId,
    private roleValue: CampaignRole,
    private readonly lifecycle: InviteLifecycle,
    private invitedByUserIdValue: UserId,
    private readonly createdAtValue: Date,
    private updatedAtValue: Date,
  ) {}

  static create(props: CreateCampaignInviteProps): CampaignInvite {
    return new CampaignInvite(
      CampaignInviteId.create(),
      props.campaignId,
      props.invitedUserId,
      props.role,
      InviteLifecycle.pending(props.tokenHash, props.expiresAt),
      props.invitedByUserId,
      new Date(),
      new Date(),
    );
  }

  static rehydrate(props: RehydrateCampaignInviteProps): CampaignInvite {
    return new CampaignInvite(
      props.id,
      props.campaignId,
      props.invitedUserId,
      props.role,
      InviteLifecycle.rehydrate(props),
      props.invitedByUserId,
      props.createdAt,
      props.updatedAt,
    );
  }

  get Id(): CampaignInviteId {
    return this.idValue;
  }

  get CampaignId(): string {
    return this.campaignIdValue;
  }

  get InvitedUserId(): UserId {
    return this.invitedUserIdValue;
  }

  get Role(): CampaignRole {
    return this.roleValue;
  }

  get TokenHash(): string {
    return this.lifecycle.TokenHash;
  }

  get Status(): CampaignInviteStatus {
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
   * Resend: reissues a new token/expiry/role onto this still-PENDING row
   * instead of creating a duplicate. The resending member becomes the inviter
   * of record — acceptance is only honoured while the inviter can still manage
   * members, so keeping the original one would let a resent link die at
   * submit whenever that member had since lost the right.
   */
  reissue(
    tokenHash: string,
    expiresAt: Date,
    role: CampaignRole,
    invitedByUserId: UserId,
    now: Date = new Date(),
  ): void {
    this.lifecycle.reissue(tokenHash, expiresAt);
    this.invitedByUserIdValue = invitedByUserId;
    this.roleValue = role;
    this.updatedAtValue = now;
  }
}
