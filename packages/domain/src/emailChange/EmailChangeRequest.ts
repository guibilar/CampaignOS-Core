import { ValidationError } from "../shared";
import { isExpiredAt } from "../shared/expiry";
import { UserId } from "../user";
import { EmailChangeRequestId } from "./EmailChangeRequestId";

export interface CreateEmailChangeRequestProps {
  userId: UserId;
  newEmail: string;
  tokenHash: string;
  expiresAt: Date;
}

export interface RehydrateEmailChangeRequestProps {
  id: EmailChangeRequestId;
  userId: UserId;
  newEmail: string;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * A pending email change, confirmed by a token mailed to the *new* address.
 *
 * Same token/hash/single-use shape as PasswordResetToken, plus the address
 * being moved to — that has to be captured at request time so confirming
 * applies the change the user actually asked for, not whatever they might
 * have typed since.
 */
export class EmailChangeRequest {
  private constructor(
    private readonly idValue: EmailChangeRequestId,
    private readonly userIdValue: UserId,
    private newEmailValue: string,
    private tokenHashValue: string,
    private expiresAtValue: Date,
    private usedAtValue: Date | null,
    private readonly createdAtValue: Date,
    private updatedAtValue: Date,
  ) {}

  static create(props: CreateEmailChangeRequestProps): EmailChangeRequest {
    const now = new Date();

    return new EmailChangeRequest(
      EmailChangeRequestId.create(),
      props.userId,
      props.newEmail,
      props.tokenHash,
      props.expiresAt,
      null,
      now,
      now,
    );
  }

  static rehydrate(
    props: RehydrateEmailChangeRequestProps,
  ): EmailChangeRequest {
    return new EmailChangeRequest(
      props.id,
      props.userId,
      props.newEmail,
      props.tokenHash,
      props.expiresAt,
      props.usedAt,
      props.createdAt,
      props.updatedAt,
    );
  }

  get Id(): EmailChangeRequestId {
    return this.idValue;
  }

  get UserId(): UserId {
    return this.userIdValue;
  }

  get NewEmail(): string {
    return this.newEmailValue;
  }

  get TokenHash(): string {
    return this.tokenHashValue;
  }

  get ExpiresAt(): Date {
    return this.expiresAtValue;
  }

  get UsedAt(): Date | null {
    return this.usedAtValue;
  }

  get CreatedAt(): Date {
    return this.createdAtValue;
  }

  get UpdatedAt(): Date {
    return this.updatedAtValue;
  }

  /**
   * Derived, never stored — no background job has to expire anything. True
   * from expiresAt onwards, the expiry instant included.
   */
  isExpired(now: Date = new Date()): boolean {
    return isExpiredAt(this.expiresAtValue, now);
  }

  isValid(now: Date = new Date()): boolean {
    return this.usedAtValue === null && !this.isExpired(now);
  }

  /**
   * Reissues onto the still-unused row rather than inserting a duplicate,
   * so re-requesting a change doesn't leave several live links pointing at
   * different addresses.
   */
  reissue(
    newEmail: string,
    tokenHash: string,
    expiresAt: Date,
    now: Date = new Date(),
  ): void {
    if (this.usedAtValue !== null) {
      throw new ValidationError(
        "This confirmation link has already been used.",
      );
    }

    this.newEmailValue = newEmail;
    this.tokenHashValue = tokenHash;
    this.expiresAtValue = expiresAt;
    this.updatedAtValue = now;
  }
}
