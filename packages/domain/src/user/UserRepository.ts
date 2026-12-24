import { User } from "./User";
import { UserId } from "./UserId";
import { UserPage } from "./UserPage";

export interface ReauthAttemptClaim {
  granted: boolean;
  lockedUntil: Date | null;
}

export interface UserRepository {
  findById(id: UserId): Promise<User | null>;

  /** `findById` for many ids in one read; missing ids are simply absent. */
  findByIds(ids: UserId[]): Promise<User[]>;

  findByEmail(email: string): Promise<User | null>;

  existsByEmail(email: string): Promise<boolean>;

  findByCampaignOsNumber(campaignOsNumber: string): Promise<User | null>;

  existsByCampaignOsNumber(campaignOsNumber: string): Promise<boolean>;

  create(entity: User): Promise<void>;

  update(entity: User): Promise<void>;

  /**
   * Records one failed sign-in against the account, atomically and touching
   * only the lockout columns (failedLoginAttempts, lockedUntil).
   *
   * Login used to bump the counter on the in-memory user and persist the
   * whole row with update(). Two concurrent failures then read the same
   * count and wrote back the same +1 (lost attempts, so the lockout
   * threshold slid), and the full-row write could overwrite a ban, a
   * password change or a role change committed in between. The counter
   * rules stay in User.registerFailedLogin; the repository only guarantees
   * they run against the row's current values under a row lock.
   *
   * A no-op when the user no longer exists.
   */
  registerFailedLogin(
    userId: UserId,
    maxAttempts: number,
    lockoutMs: number,
  ): Promise<void>;

  /**
   * Atomically reserves one re-authentication attempt (User.claimReauthAttempt)
   * under a row lock, touching only failedReauthAttempts/reauthLockedUntil,
   * and returns the row's state AFTER the claim: `granted` is false when
   * re-auth was already locked, and `lockedUntil` is the lock (if any) as it
   * now stands. Callers must decide from this result, never from a copy of
   * the user read earlier — that copy is what let parallel guesses through.
   *
   * Resolves `{ granted: false, lockedUntil: null }` when the user no longer
   * exists.
   */
  claimReauthAttempt(
    userId: UserId,
    maxAttempts: number,
    lockoutMs: number,
  ): Promise<ReauthAttemptClaim>;

  /** Clears the re-auth lockout columns and nothing else. */
  clearReauthAttempts(userId: UserId): Promise<void>;

  /**
   * Sets sessionsValidFrom and nothing else (logout). Deliberately not
   * update(): that writes the whole row from whatever the caller read.
   */
  revokeSessions(id: UserId, at: Date): Promise<void>;

  /**
   * Stamps a successful sign-in: lastLoginAt, and the lockout counters
   * cleared. Nothing else — login holds a copy of the row read before a
   * ~100ms bcrypt compare, and writing that copy back whole (as update()
   * would) undid a password reset, ban, deletion or email change committed
   * in the meantime, reviving the old password hash and every JWT the reset
   * had just revoked.
   */
  recordSuccessfulLogin(entity: User): Promise<void>;

  /**
   * Replaces the password hash and sessionsValidFrom, but only while the row
   * still holds `expectedHash` (the hash the caller just verified the
   * current password against) and is not deleted. Returns false when it was
   * stale: a concurrent reset or change got there first, and this write
   * must not silently overwrite it with a password the owner never set.
   */
  changePasswordIfCurrent(entity: User, expectedHash: string): Promise<boolean>;

  /**
   * Writes displayName and avatarUrl only (and only on a live account), for
   * the same stale-snapshot reason as recordSuccessfulLogin.
   */
  updateProfile(entity: User): Promise<void>;

  // Newest-first, cursor-paginated feed of every registered user — same
  // idiom as DiceRollRepository.findByCampaignPage. `before`, when given,
  // excludes users at or after that timestamp (the createdAt of the oldest
  // user already loaded). `beforeId` (the oldest loaded user's id) makes the
  // cursor a (createdAt, id) tuple, so users sharing the boundary instant are
  // neither dropped nor repeated — the same shape the chat feed uses.
  listPaginated(
    before: Date | null,
    limit: number,
    beforeId?: string | null,
  ): Promise<UserPage>;

  /**
   * Demotes a SysAdmin, unless they are the last one.
   *
   * The count and the write have to happen in one transaction, so this
   * lives here rather than as a countSysAdmins() the service reads first: a
   * read-then-write in application code loses the race. Two concurrent
   * demotes would both observe two remaining admins, both proceed, and the
   * platform would be left with none — recoverable only by re-running the
   * bootstrap script against the database.
   *
   * Returns false when the demotion was refused because the user was the
   * last SysAdmin.
   */
  demoteIfNotLastSysAdmin(entity: User): Promise<boolean>;

  /**
   * Persists a soft-delete of `entity`, refusing only when doing so would
   * remove the platform's last SysAdmin.
   *
   * The last-admin invariant is checked against the target's *current* role
   * read inside the same transaction as the write — not the caller's
   * (possibly stale) in-memory `entity`. That closes the race where a
   * concurrent promote-to-SysAdmin lands between the caller's read and this
   * write: the in-transaction read sees the fresh role and gates accordingly.
   * Crucially the gate only applies when the target actually is a SysAdmin, so
   * deleting an ordinary user never depends on how many admins exist.
   *
   * Returns false when the delete was refused because the target is the last
   * SysAdmin.
   */
  softDeleteIfNotLastSysAdmin(entity: User): Promise<boolean>;
}
