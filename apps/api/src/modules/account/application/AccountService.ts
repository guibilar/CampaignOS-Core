import {
  AdminAuditEntry,
  AdminAuditRepository,
  AuthenticationError,
  CampaignMemberRepository,
  EmailChangeRequest,
  EmailChangeRequestRepository,
  isUploadOwnedBy,
  NotFoundError,
  User,
  UserId,
  UserRepository,
  RateLimitError,
  ValidationError,
} from "@campaignos/domain";
import { compare, hash } from "bcrypt-ts";

import { LOCKOUT_ATTEMPTS, LOCKOUT_MS, WEB_ORIGIN } from "../../../config/env";
import { EmailService } from "../../campaignInvite/application/EmailService";
import {
  hashCredentialToken,
  issueCredentialToken,
} from "../../../shared/credentialToken";
import type {
  AccountDeletionRepository,
  OrphanedUpload,
} from "./AccountDeletionRepository";

/** How long a confirmation link stays usable, matching password reset. */
const EMAIL_CHANGE_EXPIRY_MS = 60 * 60 * 1000;

/** Deletes a stored upload by its `/uploads/…` url. LocalImageStore satisfies it. */
export interface AvatarFileStore {
  delete(url: string): Promise<void>;
}

/**
 * Self-service operations a signed-in user performs on their own account.
 *
 * Deliberately separate from AuthenticationService: that one owns getting
 * *into* an account (login, invite redemption) and is reachable while logged
 * out. Everything here requires an authenticated caller acting on themselves.
 */
export class AccountService {
  constructor(
    private readonly userRepository: UserRepository & AccountDeletionRepository,
    private readonly campaignMemberRepository: CampaignMemberRepository,
    private readonly emailChangeRequestRepository: EmailChangeRequestRepository,
    private readonly emailService: EmailService,
    private readonly auditRepository: AdminAuditRepository,
    /**
     * Where a deleted account's avatar file goes. Optional so tests that do
     * not exercise deletion need not supply one.
     */
    private readonly avatarFiles?: AvatarFileStore,
  ) {}

  /**
   * Erasing an account erases its avatar too. The column is cleared by
   * markDeleted, but the file used to stay on disk and on /uploads for good.
   * Best effort and after the soft delete has committed: the account is gone
   * either way, and a file left behind is no longer served (the owner lookup
   * ignores deleted accounts). Pinned to the account's own directory, since
   * deleting whatever the column happened to name would be an
   * arbitrary-delete handle.
   */
  private async deleteAvatarFile(
    avatarUrl: string | null,
    userId: string,
  ): Promise<void> {
    if (
      !avatarUrl ||
      !this.avatarFiles ||
      !isUploadOwnedBy(avatarUrl, userId)
    ) {
      return;
    }
    try {
      await this.avatarFiles.delete(avatarUrl);
    } catch {
      // See above.
    }
  }

  /**
   * The files of the archived campaigns an account deletion took with it.
   * Best effort and after the commit, for the same reasons as the avatar: a
   * file left behind is no longer served, since its owner lookup now resolves
   * to nothing. Each is pinned to a record it belonged to.
   */
  private async deleteCampaignFiles(uploads: OrphanedUpload[]): Promise<void> {
    if (!this.avatarFiles) {
      return;
    }
    for (const upload of uploads) {
      if (!upload.ownerIds.some((id) => isUploadOwnedBy(upload.url, id))) {
        continue;
      }
      try {
        await this.avatarFiles.delete(upload.url);
      } catch {
        // See above.
      }
    }
  }

  /**
   * Soft-deletes the account together with the archived campaigns it alone was
   * left in (see AccountDeletionRepository for why those cannot block), after
   * refusing while it owns any other campaign. Returns false when refused as
   * the last SysAdmin.
   */
  private async softDelete(
    user: User,
    audit: AdminAuditEntry,
  ): Promise<boolean> {
    const abandoned = await this.assertNotSoleOwner(user);
    const avatarUrl = user.AvatarUrl;
    // demoteToUser() makes the persisted write a genuine demotion when the
    // target is an admin and a harmless no-op otherwise.
    user.demoteToUser();
    user.markDeleted();

    // The audit row commits with the deletion, never after it: recorded
    // separately, a failed write left an erased account untraced and threw
    // past the caller's session revocation for a deletion that had happened.
    const result = await this.userRepository.softDeleteAccount(
      user,
      abandoned,
      audit,
    );
    if (!result.deleted) {
      return false;
    }

    await this.deleteAvatarFile(avatarUrl, user.Id.toString());
    await this.deleteCampaignFiles(result.orphanedUploads);
    return true;
  }

  /**
   * Re-verifies the current password before accepting a new one. Holding a
   * valid session is not enough on its own — a borrowed or stolen cookie
   * must not be enough to lock the real owner out of their own account.
   *
   * Returns the updated user so the caller can re-issue a token: this bumps
   * sessionsValidFrom, which invalidates every JWT issued before now,
   * including the one that authorized this very request.
   */
  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<User> {
    const user = await this.findUserOrThrow(userId);

    await this.assertCurrentPassword(user, currentPassword);

    // Must run against the raw input: the stored value is a bcrypt hash
    // (always 60 chars), which satisfies the length rules for any input.
    User.validatePlainPassword(newPassword);

    // Checked after the rules so a user retyping their existing password
    // gets this message rather than a length complaint about it.
    if (await compare(newPassword, user.Password)) {
      throw new ValidationError(
        "Your new password must be different from your current one.",
      );
    }

    const verifiedHash = user.Password;
    user.changePassword(await hash(newPassword, 10));
    // Only if the row still holds the hash just verified. A reset or another
    // change committed during the compares above means the current password
    // checked here is no longer the account's, and writing over it would
    // hand back a password the owner has since replaced.
    const changed = await this.userRepository.changePasswordIfCurrent(
      user,
      verifiedHash,
    );
    if (!changed) {
      throw new ValidationError(
        "Your password was changed elsewhere while this request ran. Sign in again and retry.",
      );
    }
    // Retired with the old password — see invalidateActiveForUser.
    await this.emailChangeRequestRepository.invalidateActiveForUser(user.Id);

    return user;
  }

  /**
   * Partial by design — an omitted key leaves that field untouched, so the
   * profile form and the avatar uploader can share this without either
   * clobbering the other's field.
   *
   * `avatarUrl` must name a file in this account's *own* uploads directory.
   * User.normalizeAvatarUrl already refuses an off-origin URL, a `javascript:`
   * payload and a `..` traversal, but every `/uploads/<id>/<file>` path passes
   * it whoever's id that is — and the two callers that set this field
   * (uploadAvatar, removeAvatar) `unlink` whatever the *previous* value
   * pointed at once the new one is committed. Without this check, claiming
   * another record's path as your avatar and then removing it deletes that
   * file: an entity portrait, a note attachment, a map image, another user's
   * avatar. Campaign co-members read those paths out of ordinary queries, so
   * they are not secrets, and the /uploads/ route's membership check does not
   * help — the delete never goes through it.
   *
   * Enforced here rather than only at the resolver because this service is
   * the seam every caller comes through, GraphQL or otherwise, and the
   * resolver no longer accepts the field at all.
   */
  async updateProfile(
    userId: string,
    props: { displayName?: string; avatarUrl?: string | null },
  ): Promise<User> {
    const user = await this.findUserOrThrow(userId);

    // `null` is how an avatar is removed and carries no path to own.
    if (
      props.avatarUrl !== undefined &&
      props.avatarUrl !== null &&
      !isUploadOwnedBy(props.avatarUrl, userId)
    ) {
      throw new ValidationError(
        "An avatar must be an image uploaded to this account.",
      );
    }

    user.changeProfile(props);
    // displayName/avatarUrl only — see UserRepository.updateProfile.
    await this.userRepository.updateProfile(user);

    return user;
  }

  /**
   * Self-service account deletion. Requires the password, like every other
   * destructive account operation here — a stolen cookie must not be enough
   * to erase someone's account.
   *
   * Refuses while the caller solely owns a campaign. That is the same
   * invariant CampaignMemberService.removeMember and leaveCampaign enforce
   * ("a campaign must always have an owner"); deletion must not become the
   * back door around it that leaves a campaign nobody can administer. The one
   * exception is an archived campaign the caller is the only member of: it is
   * deleted with the account, since nobody could ever have taken it over.
   */
  async deleteMyAccount(
    userId: string,
    currentPassword: string,
    ip: string | null = null,
  ): Promise<User> {
    const user = await this.findUserOrThrow(userId);

    await this.assertCurrentPassword(user, currentPassword);

    // The same last-SysAdmin invariant deleteUser honours, and through the
    // same race-free write: self-deletion was the one path that skipped it,
    // so the only SysAdmin deleting their own account left the platform with
    // nobody able to issue an invite — and therefore no way to create
    // accounts at all.
    //
    // Actor and target are the same account here — this is someone acting
    // on themselves, recorded for the same reason the admin actions are.
    const audit = AdminAuditEntry.create({
      actorUserId: user.Id,
      action: "DELETE_ACCOUNT",
      targetUserId: user.Id,
      ip,
    });
    if (!(await this.softDelete(user, audit))) {
      throw new ValidationError(
        "You are the last SysAdmin — promote another account before deleting yours.",
      );
    }

    return user;
  }

  /** SysAdmin-initiated deletion. Same soft-delete and the same blocker. */
  async deleteUser(
    userId: string,
    actingUserId: string,
    ip: string | null = null,
  ): Promise<User> {
    // Deleting yourself here would strip your own access without the handoff a
    // demotion forces, and is the fastest way an admin could accidentally
    // remove the last SysAdmin. Block it the same way banUser blocks self-ban;
    // stepping down is demoteFromSysAdmin's job, not this one.
    if (userId === actingUserId) {
      throw new ValidationError("You cannot delete your own account here.");
    }

    const user = await this.findUserOrThrow(userId);

    // Deleting a SysAdmin removes them from the admin pool exactly as demoting
    // them would, so it has to honour the same last-SysAdmin invariant: the
    // platform must never be left with zero admins.
    //
    // Branching on user.isSysAdmin() here to decide *whether* to honour it is
    // the race: that flag reflects the row as findUserOrThrow read it, and a
    // concurrent promote-to-SysAdmin landing between the read and the write
    // would route a fresh admin down an unguarded soft-delete that erased the
    // last one. softDeleteIfNotLastSysAdmin instead re-reads the target's role
    // inside the write transaction and gates *only* when that fresh role is
    // SYSADMIN — so an ordinary user is deleted regardless of the admin count,
    // while the last admin (however they got there) is refused. demoteToUser()
    // makes the persisted write a genuine demotion when the target is an admin
    // and a harmless no-op otherwise.
    const audit = AdminAuditEntry.create({
      actorUserId: UserId.fromString(actingUserId),
      action: "DELETE_USER",
      targetUserId: user.Id,
      ip,
    });
    if (!(await this.softDelete(user, audit))) {
      throw new ValidationError(
        "You cannot delete the last SysAdmin — promote another account first.",
      );
    }

    return user;
  }

  /**
   * Starts an email change. The address is *not* moved here — a token goes
   * to the new address and only confirming it applies the change.
   *
   * That round trip isn't ceremony. Email is both the login identifier and
   * the password-reset destination, so applying an unverified address
   * (a typo, or an attacker holding a stolen cookie) would permanently lock
   * the real owner out and hand account recovery to whoever owns it.
   * Registration is invite-only precisely so every address is proven;
   * skipping confirmation here would quietly drop that guarantee.
   */
  async requestEmailChange(
    userId: string,
    newEmail: string,
    currentPassword: string,
  ): Promise<void> {
    const user = await this.findUserOrThrow(userId);

    await this.assertCurrentPassword(user, currentPassword);

    const normalized = User.normalizeEmail(newEmail);

    if (normalized === user.Email) {
      throw new ValidationError("That is already your email address.");
    }

    // No existence pre-check here on purpose. It could only ever be
    // best-effort — the address may be claimed between this call and
    // confirmation, so the unique constraint inside useAndChangeEmail has to
    // be the authority regardless, and it already maps P2002 to this same
    // "That email is already in use." message. What the check *did* add was
    // an oracle: any authenticated user could submit addresses one at a time
    // and learn from the error which ones have accounts here — the same
    // enumeration that login and requestReset go to some length to deny,
    // reachable by anyone with one account. Confirmation now goes to the
    // submitted address whether or not it is taken, which tells the caller
    // nothing.
    const { token, tokenHash } = issueCredentialToken();
    const expiresAt = new Date(Date.now() + EMAIL_CHANGE_EXPIRY_MS);

    // Reissue onto the live row rather than inserting a second one, so
    // re-requesting doesn't leave multiple valid links pointing at
    // different addresses. Backed by the partial unique index on
    // (userId) WHERE usedAt IS NULL.
    const existing = await this.emailChangeRequestRepository.findActiveByUserId(
      user.Id,
    );

    if (existing) {
      existing.reissue(normalized, tokenHash, expiresAt);
      await this.emailChangeRequestRepository.update(existing);
    } else {
      await this.emailChangeRequestRepository.create(
        EmailChangeRequest.create({
          userId: user.Id,
          newEmail: normalized,
          tokenHash,
          expiresAt,
        }),
      );
    }

    // The password was verified on a read taken before the write above. A
    // password reset or change committed in between retires pending
    // requests only if ours already existed, so one written just after it
    // would survive the owner's recovery — and its confirmation link needs no
    // login. Re-read after the write: if the credentials moved, retire what
    // was just written. Between the two, every interleaving is covered.
    const current = await this.userRepository.findById(user.Id);
    if (
      !current ||
      current.isDeleted() ||
      current.Password !== user.Password ||
      current.SessionsValidFrom.getTime() !== user.SessionsValidFrom.getTime()
    ) {
      await this.emailChangeRequestRepository.invalidateActiveForUser(user.Id);
      throw new AuthenticationError(
        "Your password was changed while this request ran. Sign in again and retry.",
      );
    }

    // Awaited, not queued — same convention as the invite and reset flows:
    // a send failure should fail the mutation rather than leave a live
    // token the requester never hears about.
    await this.emailService.sendEmailChangeConfirmation({
      to: normalized,
      confirmUrl: `${WEB_ORIGIN}/confirm-email#${token}`,
    });

    // The old address is the only place the real owner would find out about
    // a change they didn't make, while they still control the account.
    await this.emailService.sendEmailChangedNotice({
      to: user.Email,
      newEmail: normalized,
    });
  }

  /**
   * Unguarded at the resolver by design — the token *is* the credential,
   * exactly like resetPassword. The address swap and marking the request
   * used happen together in the repository transaction.
   */
  /** Resolves with the id of the account whose email changed. */
  async confirmEmailChange(token: string): Promise<string> {
    const request = await this.emailChangeRequestRepository.findByTokenHash(
      hashCredentialToken(token),
    );

    if (!request || !request.isValid()) {
      throw new ValidationError("This confirmation link is no longer valid.");
    }

    await this.emailChangeRequestRepository.useAndChangeEmail(
      request.Id,
      request.TokenHash,
    );

    return request.UserId.toString();
  }

  /**
   * Refuses while the account owns a campaign it could hand to someone.
   * Returns the archived campaigns it owns alone, which do not block: nobody
   * can be invited into an archived campaign, so "transfer first" was a
   * condition such an owner could never meet.
   */
  private async assertNotSoleOwner(user: User): Promise<string[]> {
    const memberships = await this.campaignMemberRepository.listByUser(user.Id);
    const abandoned = new Set(
      await this.userRepository.listAbandonedArchivedCampaignIds(
        user.Id.toString(),
      ),
    );
    const owned = memberships.filter(
      (membership) =>
        membership.Role === "OWNER" && !abandoned.has(membership.CampaignId),
    );

    if (owned.length > 0) {
      throw new ValidationError(
        `You still own ${owned.length} campaign${owned.length === 1 ? "" : "s"}. ` +
          "Transfer ownership to another member before deleting your account.",
      );
    }
    return [...abandoned];
  }

  /**
   * Re-authentication for acts a session alone must not be enough for:
   * minting a long-lived API token, or granting an OAuth client one. Those
   * credentials deliberately outlive a password change and a sign-out
   * everywhere, so without this a borrowed cookie could leave behind access
   * the owner's own recovery steps would not remove.
   */
  async verifyCurrentPassword(
    userId: string,
    currentPassword: string,
  ): Promise<void> {
    const user = await this.findUserOrThrow(userId);

    await this.assertCurrentPassword(user, currentPassword);
  }

  /**
   * The one current-password check every re-authentication goes through
   * (changePassword, requestEmailChange, deleteMyAccount, and
   * verifyCurrentPassword behind createApiToken / OAuth approval).
   *
   * Re-auth has a lockout of its own (failedReauthAttempts /
   * reauthLockedUntil), and login's lockout does not block it. It used to
   * share login's and refuse while login was locked — but login is
   * unauthenticated, so anyone who knew the address could hold that lock and
   * thereby stop the signed-in owner from changing their password, deleting
   * the account, changing their email, minting tokens or approving OAuth:
   * the very steps an owner takes when someone is attacking the account.
   * The re-auth lock can only be tripped by a caller holding a live session
   * for this account, so it denies nothing an attacker could not already do.
   *
   * Each failure here still counts toward login's lockout as well, so a
   * stolen session's guesses are not free at either door. That direction is
   * harmless: tripping login's lock no longer touches re-auth, and the
   * session holder could trip it from the login form anyway.
   *
   * The attempt is reserved under a row lock BEFORE the password is compared
   * (UserRepository.claimReauthAttempt), and the decision is made from the
   * state that claim returns — never from the user read at the start of the
   * request. Checking a pre-read copy let any number of parallel requests
   * all pass the lock check and all be compared; now at most
   * LOCKOUT_ATTEMPTS per window are ever compared, however many arrive at
   * once.
   *
   * A correct password clears the re-auth counter (releasing its own
   * reservation too) and deliberately leaves login's alone: login's counter
   * measures guesses made at the login form by whoever is making them, and
   * the owner re-authenticating proves nothing about that. Clearing it would
   * hand an ongoing anonymous guessing run a fresh budget every time the
   * owner re-entered their password. Only a successful login clears it.
   *
   * Unlike login, the caller is already signed in to this account, so naming
   * the lock leaks nothing and the writes can be awaited.
   */
  private async assertCurrentPassword(
    user: User,
    currentPassword: string,
  ): Promise<void> {
    const claim = await this.userRepository.claimReauthAttempt(
      user.Id,
      LOCKOUT_ATTEMPTS,
      LOCKOUT_MS,
    );

    if (!claim.granted) {
      throw new RateLimitError(
        "Too many incorrect password attempts. Please try again later.",
        Math.max(0, (claim.lockedUntil?.getTime() ?? 0) - Date.now()),
      );
    }

    if (!(await compare(currentPassword, user.Password))) {
      await this.userRepository.registerFailedLogin(
        user.Id,
        LOCKOUT_ATTEMPTS,
        LOCKOUT_MS,
      );
      throw new AuthenticationError("Your current password is incorrect.");
    }

    await this.userRepository.clearReauthAttempts(user.Id);
  }

  private async findUserOrThrow(userId: string): Promise<User> {
    const user = await this.userRepository.findById(UserId.fromString(userId));
    if (!user) {
      throw new NotFoundError(`No user found with ID "${userId}".`);
    }

    return user;
  }
}
