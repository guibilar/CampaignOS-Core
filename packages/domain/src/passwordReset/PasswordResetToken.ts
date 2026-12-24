import { ValidationError } from "../shared";
import { isExpiredAt } from "../shared/expiry";
import { UserId } from "../user";
import { PasswordResetTokenId } from "./PasswordResetTokenId";

export interface CreatePasswordResetTokenProps {
  userId: UserId;
  tokenHash: string;
  expiresAt: Date;
}

export interface RehydratePasswordResetTokenProps {
  id: PasswordResetTokenId;
  userId: UserId;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export class PasswordResetToken {
  private constructor(
    private readonly idValue: PasswordResetTokenId,
    private readonly userIdValue: UserId,
    private tokenHashValue: string,
    private expiresAtValue: Date,
    private usedAtValue: Date | null,
    private readonly createdAtValue: Date,
    private updatedAtValue: Date,
  ) {}

  static create(props: CreatePasswordResetTokenProps): PasswordResetToken {
    return new PasswordResetToken(
      PasswordResetTokenId.create(),
      props.userId,
      props.tokenHash,
      props.expiresAt,
      null,
      new Date(),
      new Date(),
    );
  }

  static rehydrate(
    props: RehydratePasswordResetTokenProps,
  ): PasswordResetToken {
    return new PasswordResetToken(
      props.id,
      props.userId,
      props.tokenHash,
      props.expiresAt,
      props.usedAt,
      props.createdAt,
      props.updatedAt,
    );
  }

  get Id(): PasswordResetTokenId {
    return this.idValue;
  }

  get UserId(): UserId {
    return this.userIdValue;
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
   * True from expiresAt onwards (the expiry instant included), regardless of
   * usedAt — EXPIRED is derived, not stored.
   */
  isExpired(now: Date = new Date()): boolean {
    return isExpiredAt(this.expiresAtValue, now);
  }

  /** Unused and not yet expired — the only state a token can be used from. */
  isValid(now: Date = new Date()): boolean {
    return this.usedAtValue === null && !this.isExpired(now);
  }

  use(now: Date = new Date()): void {
    if (!this.isValid(now)) {
      throw new ValidationError("This reset link is no longer valid.");
    }

    this.usedAtValue = now;
    this.updatedAtValue = now;
  }

  /** Resend: reissues a new token/expiry onto this still-unused row instead of creating a duplicate. */
  reissue(tokenHash: string, expiresAt: Date, now: Date = new Date()): void {
    if (this.usedAtValue !== null) {
      throw new ValidationError("This reset link has already been used.");
    }

    this.tokenHashValue = tokenHash;
    this.expiresAtValue = expiresAt;
    this.updatedAtValue = now;
  }
}
