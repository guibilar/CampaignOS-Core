import { normalizeDisplayText } from "../shared/displayName";
import { assertUploadedFileUrl, ValidationError } from "../shared";
import { UserId } from "./UserId";
import { UserRole } from "./UserRole";

export interface CreateUserProps {
  email: string;
  password: string;
  /**
   * Defaults to a freshly generated candidate when omitted, the same
   * fallback shape as displayName below. That default carries no
   * uniqueness guarantee, so a caller that's actually persisting the result
   * — registration is the only one today — should generate one itself via
   * User.generateCampaignOsNumber() and confirm it's unused
   * (existsByCampaignOsNumber) first, same as it already does for email.
   */
  campaignOsNumber?: string;
  role?: UserRole;
  /** Defaults to the email's local part when omitted. */
  displayName?: string;
  avatarUrl?: string | null;
}

export interface RehydrateUserProps {
  id: UserId;
  email: string;
  password: string;
  campaignOsNumber: string;
  role: UserRole;
  displayName: string;
  avatarUrl: string | null;
  bannedAt: Date | null;
  failedLoginAttempts: number;
  lockedUntil: Date | null;
  lastLoginAt: Date | null;
  deletedAt: Date | null;
  sessionsValidFrom: Date;
  createdAt: Date;
  updatedAt: Date;
  /**
   * Re-authentication's own lockout (see claimReauthAttempt). Optional so a
   * caller predating it rehydrates as "no failed re-auths".
   */
  failedReauthAttempts?: number;
  reauthLockedUntil?: Date | null;
}

export interface ChangeProfileProps {
  displayName?: string;
  avatarUrl?: string | null;
}

/** What a deleted account is called wherever its old rows still surface. */
export const DELETED_DISPLAY_NAME = "Deleted user";

/**
 * Kept in step with the migration that backfills displayName — that SQL
 * truncates to the same width, because a row the column accepts but this
 * rule rejects would fail to rehydrate and lock the account out.
 */
export const MAX_DISPLAY_NAME_LENGTH = 60;

/**
 * Raised from 6, which was short enough that a leaked hash would fall to a
 * dictionary run in minutes. Nothing else in the stack compensates for a
 * guessable password: login throttling and the per-account lockout bound
 * *online* attempts, and neither applies once someone has the bcrypt hash.
 */
export const MIN_PASSWORD_LENGTH = 12;

/**
 * Fixed width so a leading zero is preserved (it's stored as a string, not
 * an int) and every number reads the same length wherever it's displayed.
 */
export const CAMPAIGN_OS_NUMBER_LENGTH = 9;

export class User {
  private constructor(
    private readonly idValue: UserId,
    private emailValue: string,
    private passwordValue: string,
    private readonly campaignOsNumberValue: string,
    private roleValue: UserRole,
    private displayNameValue: string,
    private avatarUrlValue: string | null,
    private bannedAtValue: Date | null,
    private failedLoginAttemptsValue: number,
    private lockedUntilValue: Date | null,
    private lastLoginAtValue: Date | null,
    private deletedAtValue: Date | null,
    private sessionsValidFromValue: Date,
    private readonly createdAtValue: Date,
    private updatedAtValue: Date,
    private failedReauthAttemptsValue: number = 0,
    private reauthLockedUntilValue: Date | null = null,
  ) {
    this.emailValue = User.normalizeEmail(emailValue);
    this.campaignOsNumberValue = User.normalizeCampaignOsNumber(
      campaignOsNumberValue,
    );
    this.displayNameValue = User.normalizeDisplayName(displayNameValue);
    this.avatarUrlValue = User.normalizeAvatarUrl(avatarUrlValue);

    // A deleted row carries an intentionally unusable password (see
    // markDeleted), so the live-account rules can't apply to it — rehydrating
    // one still has to work, because CampaignMember.user resolves deleted
    // users to render a tombstone.
    if (deletedAtValue === null) {
      this.validatePassword(passwordValue);
    }
  }

  static create(props: CreateUserProps): User {
    const now = new Date();
    const email = User.normalizeEmail(props.email);

    return new User(
      UserId.create(),
      email,
      props.password,
      props.campaignOsNumber ?? User.generateCampaignOsNumber(),
      props.role ?? UserRole.USER,
      props.displayName ?? User.displayNameFromEmail(email),
      props.avatarUrl ?? null,
      null,
      0,
      null,
      null,
      null,
      now,
      now,
      now,
    );
  }

  /**
   * Validates a plain-text (pre-hash) password. The instance-level
   * validatePassword only ever sees the already-hashed value (bcrypt output
   * is always 60 chars, so it passes every rule regardless of what the user
   * typed) — callers hashing a user-supplied password must run this against
   * the raw input first.
   */
  static validatePlainPassword(password: string): void {
    const trimmed = password.trim();

    if (!trimmed) {
      throw new ValidationError("Password cannot be empty.");
    }

    // Length is the only property here worth enforcing. Composition rules
    // ("one digit, one symbol") reliably produce Password1! and nothing
    // better, while length is what actually costs an offline attacker
    // something once a hash leaks.
    if (trimmed.length < MIN_PASSWORD_LENGTH) {
      throw new ValidationError(
        `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`,
      );
    }

    // bcrypt only hashes the first 72 bytes of its input and silently
    // truncates the rest — a longer cap would let two different passwords
    // sharing the first 72 bytes hash identically and both authenticate.
    // Measured on the raw input, not the trimmed copy: callers hash the
    // password as typed, so surrounding whitespace counts toward the 72.
    if (Buffer.byteLength(password, "utf8") > 72) {
      throw new ValidationError("Password cannot exceed 72 bytes.");
    }
  }

  static rehydrate(props: RehydrateUserProps): User {
    return new User(
      props.id,
      props.email,
      props.password,
      props.campaignOsNumber,
      props.role,
      props.displayName,
      props.avatarUrl,
      props.bannedAt,
      props.failedLoginAttempts,
      props.lockedUntil,
      props.lastLoginAt,
      props.deletedAt,
      props.sessionsValidFrom,
      props.createdAt,
      props.updatedAt,
      props.failedReauthAttempts ?? 0,
      props.reauthLockedUntil ?? null,
    );
  }

  get Id(): UserId {
    return this.idValue;
  }

  get Email(): string {
    return this.emailValue;
  }

  get Password(): string {
    return this.passwordValue;
  }

  /**
   * A shareable, non-email identifier for adding this account to a
   * campaign. Immutable: nothing generates or accepts a change to it, so a
   * campaign invite pointed at it can't be silently retargeted.
   */
  get CampaignOsNumber(): string {
    return this.campaignOsNumberValue;
  }

  get Role(): UserRole {
    return this.roleValue;
  }

  get DisplayName(): string {
    return this.displayNameValue;
  }

  get AvatarUrl(): string | null {
    return this.avatarUrlValue;
  }

  get BannedAt(): Date | null {
    return this.bannedAtValue;
  }

  get FailedLoginAttempts(): number {
    return this.failedLoginAttemptsValue;
  }

  get LockedUntil(): Date | null {
    return this.lockedUntilValue;
  }

  get FailedReauthAttempts(): number {
    return this.failedReauthAttemptsValue;
  }

  get ReauthLockedUntil(): Date | null {
    return this.reauthLockedUntilValue;
  }

  get LastLoginAt(): Date | null {
    return this.lastLoginAtValue;
  }

  get DeletedAt(): Date | null {
    return this.deletedAtValue;
  }

  get SessionsValidFrom(): Date {
    return this.sessionsValidFromValue;
  }

  get CreatedAt(): Date {
    return this.createdAtValue;
  }

  get UpdatedAt(): Date {
    return this.updatedAtValue;
  }

  /**
   * Partial update: an omitted key leaves that field alone, which is what
   * lets the profile form and the avatar uploader share one method without
   * either one clobbering the other's field. Passing `avatarUrl: null`
   * explicitly is how an avatar gets removed.
   */
  changeProfile(props: ChangeProfileProps): void {
    if (props.displayName !== undefined) {
      this.displayNameValue = User.normalizeDisplayName(props.displayName);
    }

    if (props.avatarUrl !== undefined) {
      this.avatarUrlValue = User.normalizeAvatarUrl(props.avatarUrl);
    }

    this.updatedAtValue = new Date();
  }

  /**
   * Bumps sessionsValidFrom alongside the address: email is the login
   * identifier *and* the password-reset destination, so moving it is a
   * credential change and every session issued before it has to stop being
   * honoured — same idiom as changePassword.
   */
  changeEmail(newEmail: string): void {
    const now = new Date();

    this.emailValue = User.normalizeEmail(newEmail);
    this.sessionsValidFromValue = now;
    this.updatedAtValue = now;
  }

  /**
   * Takes an already-hashed password (same contract as CreateUserProps.password
   * — callers must run validatePlainPassword against the raw input first).
   * Bumps sessionsValidFrom so any JWT issued before this moment is rejected
   * on its very next request (see context.ts), the same "no session
   * blacklist needed" idiom the ban check already uses.
   */
  changePassword(newHashedPassword: string): void {
    this.passwordValue = newHashedPassword;
    const now = new Date();
    this.sessionsValidFromValue = now;
    this.updatedAtValue = now;
  }

  /**
   * Stops honouring every JWT issued before now, without touching a
   * credential.
   *
   * changePassword/changeEmail/markDeleted all bump sessionsValidFrom as a
   * consequence of the change they make; logging out is the same revocation
   * with nothing else attached. It needs its own method because the session
   * strategy is stateless (no session table to delete a row from), so
   * sessionsValidFrom is the only lever that makes a still-unexpired token
   * stop working — and clearing the cookie alone does not, since the same
   * token is also accepted from an Authorization header and is handed to the
   * client in AuthPayload.token.
   */
  revokeSessions(): void {
    const now = new Date();

    this.sessionsValidFromValue = now;
    this.updatedAtValue = now;
  }

  /**
   * Records a failed sign-in, locking the account once the threshold is
   * reached.
   *
   * The lockout is deliberately short-lived. A per-account lock is a
   * trade: it stops a sustained guessing run against one address, but it
   * also lets anyone who knows that address deny its owner service. The
   * IP-keyed rate limiter is the primary control; this is defense in depth,
   * so the window stays small enough that the denial is an inconvenience
   * rather than a lockout.
   */
  registerFailedLogin(maxAttempts: number, lockoutMs: number): void {
    const now = new Date();

    // An expired lock ends the run of failures that produced it.
    //
    // Without this the counter only ever goes up, and clearFailedLogins runs
    // exclusively on a *successful* login — which someone being locked out
    // cannot reach. Once the count passed the threshold, every later failure
    // found it still above maxAttempts and armed a fresh lock, so anyone who
    // knew the address could hold the account shut forever with one wrong
    // password per window. That is a permanent lockout, the exact outcome the
    // short window above is chosen to avoid.
    //
    // Serving the lock resets the streak instead: this failure starts a new
    // one at 1, and it takes another maxAttempts failures to lock again.
    if (this.lockedUntilValue !== null && !this.isLockedOut(now)) {
      this.failedLoginAttemptsValue = 1;
      this.lockedUntilValue = null;
    } else {
      this.failedLoginAttemptsValue += 1;
    }

    if (this.failedLoginAttemptsValue >= maxAttempts) {
      this.lockedUntilValue = new Date(now.getTime() + lockoutMs);
    }

    this.updatedAtValue = now;
  }

  clearFailedLogins(): void {
    this.failedLoginAttemptsValue = 0;
    this.lockedUntilValue = null;
    this.updatedAtValue = new Date();
  }

  /**
   * Reserves one re-authentication attempt (a current-password check made
   * by a caller already signed in as this user), BEFORE the password is
   * compared. Returns false, changing nothing, while re-auth is locked.
   *
   * Re-auth has its own lockout, separate from login's, because login's is
   * trippable by anyone who knows the address: sharing it meant an anonymous
   * attacker holding the login lock also blocked the signed-in owner from
   * changing their password, deleting the account or revoking access. This
   * one is reachable only with a live session for the account.
   *
   * Reserving before the compare (rather than counting after a miss) is what
   * bounds parallel guesses: the repository runs this under a row lock, so N
   * concurrent attempts claim slots 1..N in turn and only the first
   * maxAttempts are ever compared — counting after the compare let every
   * request already in flight be evaluated before the lock armed. The claim
   * that reaches maxAttempts arms the lock and is itself still compared, as
   * login's maxAttempts-th failure is. A correct password then clears the
   * count (clearReauthAttempts), which also releases its own reservation.
   *
   * An expired lock starts a fresh streak, for the reason registerFailedLogin
   * gives.
   */
  claimReauthAttempt(
    maxAttempts: number,
    lockoutMs: number,
    now: Date = new Date(),
  ): boolean {
    if (this.isReauthLockedOut(now)) {
      return false;
    }

    if (this.reauthLockedUntilValue !== null) {
      this.failedReauthAttemptsValue = 1;
      this.reauthLockedUntilValue = null;
    } else {
      this.failedReauthAttemptsValue += 1;
    }

    if (this.failedReauthAttemptsValue >= maxAttempts) {
      this.reauthLockedUntilValue = new Date(now.getTime() + lockoutMs);
    }

    this.updatedAtValue = now;
    return true;
  }

  clearReauthAttempts(): void {
    this.failedReauthAttemptsValue = 0;
    this.reauthLockedUntilValue = null;
    this.updatedAtValue = new Date();
  }

  isReauthLockedOut(now: Date = new Date()): boolean {
    return (
      this.reauthLockedUntilValue !== null && this.reauthLockedUntilValue > now
    );
  }

  isLockedOut(now: Date = new Date()): boolean {
    return this.lockedUntilValue !== null && this.lockedUntilValue > now;
  }

  recordLogin(at: Date = new Date()): void {
    this.lastLoginAtValue = at;
    this.updatedAtValue = at;
  }

  isSysAdmin(): boolean {
    return this.roleValue === UserRole.SYSADMIN;
  }

  isBanned(): boolean {
    return this.bannedAtValue !== null;
  }

  isDeleted(): boolean {
    return this.deletedAtValue !== null;
  }

  /**
   * Soft-deletes and anonymizes in one step.
   *
   * The row has to survive: every back-reference is onDelete: Cascade, so a
   * hard delete would erase this user's notes, dice rolls and session
   * attendance — shared campaign history that belongs to the table, not
   * just to the person leaving.
   *
   * But the row must not keep identifying them. Overwriting the email both
   * removes the PII and releases the real address for re-registration
   * through the existing unique constraint, with no partial index needed.
   * The password is blanked to a value bcrypt can never match, so the
   * account cannot be signed into even if a code path forgot to check
   * deletedAt. sessionsValidFrom is bumped so any live JWT dies on its next
   * request.
   */
  markDeleted(): void {
    if (this.isDeleted()) {
      throw new ValidationError("This account has already been deleted.");
    }

    const now = new Date();

    this.deletedAtValue = now;
    // `.invalid` is reserved by RFC 2606 and can never resolve, so this can
    // never collide with a real address. The dot matters: normalizeEmail
    // requires one in the domain, and a rehydrated deleted row goes through
    // that same validation.
    this.emailValue = `deleted-${this.idValue.toString()}@deleted.invalid`;
    this.displayNameValue = DELETED_DISPLAY_NAME;
    this.avatarUrlValue = null;
    // Not a valid bcrypt hash, so compareSync can never return true for it.
    this.passwordValue = "";
    this.sessionsValidFromValue = now;
    this.updatedAtValue = now;
  }

  ban(): void {
    if (this.isBanned()) {
      throw new ValidationError("This user is already banned.");
    }

    this.bannedAtValue = new Date();
    this.updatedAtValue = new Date();
  }

  unban(): void {
    this.bannedAtValue = null;
    this.updatedAtValue = new Date();
  }

  promoteToSysAdmin(): void {
    this.roleValue = UserRole.SYSADMIN;
    this.updatedAtValue = new Date();
  }

  /**
   * No revocation work is needed alongside this: role is not carried in the
   * JWT, and context.ts re-fetches the user on every request, so a demoted
   * admin loses requireSysAdmin on their very next call.
   */
  demoteToUser(): void {
    this.roleValue = UserRole.USER;
    this.updatedAtValue = new Date();
  }

  /**
   * Emails are case-insensitive by spec (RFC 5321 makes the domain part
   * case-insensitive and virtually every provider treats the local part the
   * same way in practice). Storing a normalized lowercase form here — not
   * just at the call sites — means every code path that creates or
   * rehydrates a User ends up consistent, so "Test@Example.com" and
   * "test@example.com" can't register as two different accounts.
   */
  static normalizeEmail(email: string): string {
    const trimmed = email.trim().toLowerCase();

    if (!trimmed) {
      throw new ValidationError("Email cannot be empty.");
    }

    if (trimmed.length > 255) {
      throw new ValidationError("Email cannot exceed 255 characters.");
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      throw new ValidationError("Email format is invalid.");
    }

    return trimmed;
  }

  /**
   * Validates the fixed-width digit string a CampaignOsNumber must be,
   * whether it arrived from a fresh generateCampaignOsNumber() call, a
   * rehydrated row, or a campaign owner typing one into an invite form.
   */
  static normalizeCampaignOsNumber(campaignOsNumber: string): string {
    const trimmed = campaignOsNumber.trim();

    if (!new RegExp(`^\\d{${CAMPAIGN_OS_NUMBER_LENGTH}}$`).test(trimmed)) {
      throw new ValidationError(
        `CampaignOS number must be exactly ${CAMPAIGN_OS_NUMBER_LENGTH} digits.`,
      );
    }

    return trimmed;
  }

  /**
   * A fresh candidate CampaignOS number. Not guaranteed unique — the caller
   * must check existsByCampaignOsNumber (and retry on a collision) before
   * handing this to User.create, the same contract normalizeEmail's callers
   * follow for existsByEmail.
   *
   * Randomly generated rather than sequential on purpose: a sequential ID
   * would let anyone enumerate every account by counting up from 1, which
   * defeats the point of a number meant to be shared as a public handle.
   *
   * Drawn from the Web Crypto API (globalThis.crypto) rather than
   * node:crypto's randomInt, same reasoning as rollDice.ts: this package
   * reaches a browser bundle, and node:crypto throws there. Rejection
   * sampling over a Uint32 keeps the draw free of modulo bias.
   */
  static generateCampaignOsNumber(): string {
    const range = 10 ** CAMPAIGN_OS_NUMBER_LENGTH;
    const maxUint32 = 0xffffffff;
    const rejectionCeiling = maxUint32 - (maxUint32 % range);
    const buffer = new Uint32Array(1);

    let value: number;
    do {
      crypto.getRandomValues(buffer);
      value = buffer[0];
    } while (value >= rejectionCeiling);

    return (value % range).toString().padStart(CAMPAIGN_OS_NUMBER_LENGTH, "0");
  }

  /**
   * A label, not an identifier — deliberately not unique. Two players may
   * legitimately both call themselves "Sam"; `id` is what distinguishes
   * them. Enforcing uniqueness would buy a collision UX and a rename
   * conflict path for no benefit the id doesn't already provide.
   */
  static normalizeDisplayName(displayName: string): string {
    const trimmed = normalizeDisplayText(displayName);

    if (!trimmed) {
      throw new ValidationError("Display name cannot be empty.");
    }

    if (trimmed.length > MAX_DISPLAY_NAME_LENGTH) {
      throw new ValidationError(
        `Display name cannot exceed ${MAX_DISPLAY_NAME_LENGTH} characters.`,
      );
    }

    return trimmed;
  }

  /**
   * Guards the one field on a User that is (a) attacker-controlled and (b)
   * broadcast to other users. Accepts only null (no avatar / avatar removed)
   * or a same-origin root-relative uploads path — the exact shape
   * LocalImageStore.save produces. Absolute `http(s)://`, protocol-relative
   * `//host`, `javascript:`, `data:`, and anything else are rejected, since
   * the shared guard's `UPLOADED_FILE_URL_PATTERN` neither starts the
   * required `/uploads/` prefix for them nor permits the `:` a scheme needs.
   */
  static normalizeAvatarUrl(avatarUrl: string | null): string | null {
    // Through the shared guard rather than a private copy of its two regexes.
    // The copy had already drifted: shared/uploadedFileUrl.ts caps the value
    // at 2048 characters and this did not, despite the module's own docblock
    // claiming User was one of its callers precisely so the three could not
    // "drift apart".
    assertUploadedFileUrl(avatarUrl, "Avatar");

    return avatarUrl;
  }

  /**
   * The default display name for an account that never picked one. Mirrors
   * the migration's backfill, so accounts created before and after the
   * column landed read the same way.
   *
   * Truncated rather than validated: an address's local part may be longer
   * than a display name is allowed to be (RFC 5321 permits 64 characters,
   * and normalizeEmail only caps the whole address at 255). Left unhandled,
   * registering with a long address would fail with "Display name cannot
   * exceed 60 characters" — about a field the user never filled in.
   */
  static displayNameFromEmail(email: string): string {
    const localPart = User.normalizeEmail(email).split("@")[0];

    return localPart.slice(0, MAX_DISPLAY_NAME_LENGTH);
  }

  private validatePassword(password: string): void {
    User.validatePlainPassword(password);
  }
}
