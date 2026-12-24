import { PasswordResetToken } from "./PasswordResetToken";
import { PasswordResetTokenId } from "./PasswordResetTokenId";
import { UserId } from "../user";

export interface PasswordResetTokenRepository {
  findById(id: PasswordResetTokenId): Promise<PasswordResetToken | null>;

  findByTokenHash(tokenHash: string): Promise<PasswordResetToken | null>;

  findActiveByUserId(userId: UserId): Promise<PasswordResetToken | null>;

  create(token: PasswordResetToken): Promise<void>;

  /**
   * Writes a reissued token, but only while the stored row is still unused.
   * A row consumed (or retired) after the caller read it is a
   * ValidationError rather than being brought back to life by the stale
   * snapshot's `usedAt: null`.
   */
  update(token: PasswordResetToken): Promise<void>;

  /** Retires every unused token of this user. */
  invalidateActiveForUser(userId: UserId): Promise<void>;

  /**
   * Transactionally re-validates the token is still unused, marks it used,
   * and updates the user's password — kept on the interface (rather than
   * composed from update() + a separate user-update call in the
   * application layer) so the application layer stays infra-agnostic while
   * the concurrency guard (re-check unused inside the transaction) lives at
   * the persistence boundary where it belongs. Same idiom as
   * AdminInviteRepository.acceptAndCreateUser.
   */
  /**
   * `tokenHash` is the hash of the link actually presented, re-checked
   * (with expiry) inside the transaction: a reissue rotates the hash on the
   * same row, and a link superseded between the caller's lookup and this
   * write must not still get in.
   */
  useAndChangePassword(
    tokenId: PasswordResetTokenId,
    tokenHash: string,
    newHashedPassword: string,
  ): Promise<void>;
}
