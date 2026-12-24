import { ValidationError } from "./errors";
import { isExpiredAt } from "./expiry";
import { InviteStatus } from "./InviteStatus";

export interface InviteLifecycleState {
  status: InviteStatus;
  tokenHash: string;
  expiresAt: Date;
  acceptedAt: Date | null;
}

/**
 * The token/status/expiry state machine `AdminInvite` and `CampaignInvite`
 * share: PENDING → ACCEPTED or REVOKED, with expiry derived rather than
 * stored, and a reissue that swaps the token and expiry of a still-PENDING
 * invite in place.
 *
 * Held by composition. Each aggregate keeps what is its own — who was
 * invited, to what, by whom, and its `updatedAt` — and delegates the
 * transitions here, so the rules and their messages exist once.
 */
export class InviteLifecycle {
  private constructor(
    private statusValue: InviteStatus,
    private tokenHashValue: string,
    private expiresAtValue: Date,
    private acceptedAtValue: Date | null,
  ) {}

  static pending(tokenHash: string, expiresAt: Date): InviteLifecycle {
    return new InviteLifecycle(
      InviteStatus.PENDING,
      tokenHash,
      expiresAt,
      null,
    );
  }

  static rehydrate(state: InviteLifecycleState): InviteLifecycle {
    return new InviteLifecycle(
      state.status,
      state.tokenHash,
      state.expiresAt,
      state.acceptedAt,
    );
  }

  get Status(): InviteStatus {
    return this.statusValue;
  }

  get TokenHash(): string {
    return this.tokenHashValue;
  }

  get ExpiresAt(): Date {
    return this.expiresAtValue;
  }

  get AcceptedAt(): Date | null {
    return this.acceptedAtValue;
  }

  /** True from expiresAt onwards, regardless of stored status. */
  isExpired(now: Date): boolean {
    return isExpiredAt(this.expiresAtValue, now);
  }

  /** PENDING and not yet expired — the only state an invite can be accepted from. */
  isPending(now: Date): boolean {
    return this.statusValue === InviteStatus.PENDING && !this.isExpired(now);
  }

  accept(now: Date): void {
    if (!this.isPending(now)) {
      throw new ValidationError(
        "Only a pending, non-expired invite can be accepted.",
      );
    }

    this.statusValue = InviteStatus.ACCEPTED;
    this.acceptedAtValue = now;
  }

  revoke(): void {
    if (this.statusValue !== InviteStatus.PENDING) {
      throw new ValidationError("Only a pending invite can be revoked.");
    }

    this.statusValue = InviteStatus.REVOKED;
  }

  /** Allowed on an expired invite: only the stored status has to be PENDING. */
  reissue(tokenHash: string, expiresAt: Date): void {
    if (this.statusValue !== InviteStatus.PENDING) {
      throw new ValidationError("Only a pending invite can be reissued.");
    }

    this.tokenHashValue = tokenHash;
    this.expiresAtValue = expiresAt;
  }
}
