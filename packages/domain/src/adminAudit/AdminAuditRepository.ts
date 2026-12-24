import { User } from "../user";
import { AdminAuditEntry } from "./AdminAuditEntry";
import { AdminAuditPage } from "./AdminAuditPage";

/**
 * Append-only. There is deliberately no update and no delete: the role this
 * table audits is the same role that would be able to call them.
 */
export interface AdminAuditRepository {
  record(entry: AdminAuditEntry): Promise<void>;

  /**
   * Persists a User change and its audit entry in one transaction.
   *
   * Recording after the fact leaves a window where the process can die
   * between the action and its record, producing exactly the untraceable
   * change the log exists to prevent.
   */
  /**
   * Writes only the columns an admin action changes (role, bannedAt) — not
   * the whole row read at the start of the request, which would undo a
   * deletion or ban committed in between. Refuses a deleted account.
   *
   * With `guardLastActiveSysAdmin`, the write is refused (returns false)
   * when the target is the platform's last active SysAdmin, checked in the
   * same serializable transaction — the ban counterpart of
   * UserRepository.demoteIfNotLastSysAdmin.
   */
  recordWithUserUpdate(
    user: User,
    entry: AdminAuditEntry,
    options?: { guardLastActiveSysAdmin?: boolean },
  ): Promise<boolean>;

  /** Newest-first cursor pagination, same idiom as UserRepository. */
  listPaginated(
    before: Date | null,
    limit: number,
    beforeId?: string | null,
  ): Promise<AdminAuditPage>;
}
