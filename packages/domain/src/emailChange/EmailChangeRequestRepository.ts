import { UserId } from "../user";
import { EmailChangeRequest } from "./EmailChangeRequest";
import { EmailChangeRequestId } from "./EmailChangeRequestId";

export interface EmailChangeRequestRepository {
  findByTokenHash(tokenHash: string): Promise<EmailChangeRequest | null>;

  findActiveByUserId(userId: UserId): Promise<EmailChangeRequest | null>;

  create(request: EmailChangeRequest): Promise<void>;

  /**
   * Writes a reissued request, but only while the stored row is still
   * unused. A row retired after the caller read it (a password reset or
   * change retires pending requests) is a ValidationError, never revived.
   */
  update(request: EmailChangeRequest): Promise<void>;

  /**
   * Marks the request used and moves the user's email in one transaction.
   *
   * Both halves belong together: a read-then-write in the service would let
   * two concurrent confirmations of the same link both succeed. Also the
   * only place the new address meets the unique constraint, so a P2002 here
   * is the "someone else took it first" case and is mapped to a readable
   * error rather than surfacing as a database fault.
   */
  // `tokenHash` is the presented link's hash, re-checked inside the
  // transaction so a link superseded by a reissue cannot still confirm.
  useAndChangeEmail(
    requestId: EmailChangeRequestId,
    tokenHash: string,
  ): Promise<void>;

  /**
   * Retires the user's unused request, if any. Called when the password
   * changes: a request made by someone holding the old password (and a live
   * session) must not outlive the owner taking the account back, or its
   * link — which needs no login — would still move the account's address,
   * and with it the password-reset destination, to the attacker.
   */
  invalidateActiveForUser(userId: UserId): Promise<void>;
}
