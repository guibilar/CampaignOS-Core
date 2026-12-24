import { AdminInvite } from "./AdminInvite";
import { AdminInviteId } from "./AdminInviteId";
import { User } from "../user";
import type { AdminAuditEntry } from "../adminAudit/AdminAuditEntry";

export interface AdminInviteRepository {
  findById(id: AdminInviteId): Promise<AdminInvite | null>;

  findByTokenHash(tokenHash: string): Promise<AdminInvite | null>;

  findPendingByEmail(email: string): Promise<AdminInvite | null>;

  listAll(): Promise<AdminInvite[]>;

  /**
   * With `audit`, the entry is written in the same transaction as the
   * invite, so a privileged act is never committed without its record.
   */
  create(invite: AdminInvite, audit?: AdminAuditEntry): Promise<void>;

  /**
   * Writes a revoke or reissue, but only over a row that is still PENDING —
   * a ValidationError otherwise. The invite was read before this write, and
   * an accept landing in between must not be overwritten back to
   * REVOKED/PENDING while the account it created stays.
   */
  update(invite: AdminInvite, audit?: AdminAuditEntry): Promise<void>;

  /**
   * Transactionally re-validates the invite is still PENDING, marks it
   * ACCEPTED, and creates the User row — kept on the interface (rather than
   * composed from update() + a separate user-create call in the
   * application layer) so the application layer stays infra-agnostic while
   * the concurrency guard (re-check PENDING inside the transaction) lives
   * at the persistence boundary where it belongs. Same idiom as
   * CampaignInviteRepository.acceptAndCreateMember.
   */
  // `tokenHash` is the presented link's hash; it and expiry are re-checked
  // with PENDING, as acceptAndCreateMember does.
  acceptAndCreateUser(
    inviteId: AdminInviteId,
    tokenHash: string,
    user: User,
  ): Promise<void>;
}
