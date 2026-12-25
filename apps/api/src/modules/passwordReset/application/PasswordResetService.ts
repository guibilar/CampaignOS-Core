import { hash } from "bcrypt-ts";
import {
  ApiTokenRepository,
  PasswordResetToken,
  PasswordResetTokenRepository,
  User,
  UserRepository,
  ValidationError,
} from "@campaignos/domain";
import { WEB_ORIGIN } from "../../../config/env";
import { EmailService } from "../../campaignInvite/application/EmailService";
import { enforceResponseFloor } from "../../../shared/responseFloor";
import {
  hashCredentialToken,
  issueCredentialToken,
} from "../../../shared/credentialToken";

/** Time a reset link stays usable after being requested or re-requested. */
const RESET_EXPIRY_MS = 60 * 60 * 1000;

export class PasswordResetService {
  constructor(
    private readonly passwordResetTokenRepository: PasswordResetTokenRepository,
    private readonly userRepository: UserRepository,
    private readonly emailService: EmailService,
    private readonly apiTokenRepository: ApiTokenRepository,
  ) {}

  /**
   * Always resolves, whether or not the email matches an account — same
   * email-enumeration resistance concern AuthenticationService.login()
   * guards against with its DUMMY_PASSWORD_HASH comparison. Callers (the
   * GraphQL resolver) always report success regardless of this method's
   * internal branching.
   */
  async requestReset(email: string): Promise<void> {
    // Measured before any branching so the floor below spans the whole method
    // — the token write and the awaited email send included, not just a
    // bcrypt-sized slice of them.
    const startedAt = Date.now();

    try {
      const normalizedEmail = User.normalizeEmail(email);
      const user = await this.userRepository.findByEmail(normalizedEmail);
      // A banned account answers like an unknown address: same floor, no mail.
      if (!user || user.isBanned()) {
        // No equalizing busywork needed here anymore: the latency floor in the
        // finally block makes this branch indistinguishable from the one below
        // regardless of how much less work it does.
        return;
      }

      const { token, tokenHash } = issueCredentialToken();
      const expiresAt = new Date(Date.now() + RESET_EXPIRY_MS);

      // Resend semantics: reissue the existing active row instead of creating
      // a duplicate. The partial unique index on (userId) WHERE usedAt IS
      // NULL backs this up against concurrent double-creates.
      //
      // A failure here is swallowed to a log, for the same reason the mail
      // send below is: it can only happen for a real account. Two concurrent
      // requests for one address both see "no active token", and the loser's
      // insert trips that unique index — an error an unknown address can
      // never produce, so letting it out would be an existence oracle. No
      // token is stored in that case, so no link is mailed either.
      try {
        const existingToken =
          await this.passwordResetTokenRepository.findActiveByUserId(user.Id);

        if (existingToken) {
          existingToken.reissue(tokenHash, expiresAt);
          await this.passwordResetTokenRepository.update(existingToken);
        } else {
          const resetToken = PasswordResetToken.create({
            userId: user.Id,
            tokenHash,
            expiresAt,
          });
          await this.passwordResetTokenRepository.create(resetToken);
        }

        // The account was resolved by this address before the token was
        // written. An email change confirmed in between retires reset links
        // only if ours already existed; one written after it would mail a
        // live link to the address the owner just moved away from. Re-read
        // after the write and retire the token if the address no longer
        // belongs to this account — between the two, every interleaving is
        // covered.
        const current = await this.userRepository.findById(user.Id);
        if (
          !current ||
          current.isDeleted() ||
          current.isBanned() ||
          current.Email !== normalizedEmail
        ) {
          await this.passwordResetTokenRepository.invalidateActiveForUser(
            user.Id,
          );
          return;
        }
      } catch (error) {
        console.error(
          `Failed to store password reset token for user ${user.Id.toString()}`,
          error,
        );
        return;
      }

      // Fired OFF the response's critical path, deliberately not awaited.
      // Awaiting it — even wrapped in try/catch — would reopen two
      // enumeration oracles that the latency floor alone can't close:
      //
      //   (a) timing: a real SMTP send routinely exceeds the floor, so the
      //       account-exists branch would again be measurably slower than the
      //       unknown-email branch, which sends nothing;
      //   (b) success-vs-error: a mail-send REJECTION would propagate out as a
      //       GraphQL error for a real account whose send failed, while an
      //       unknown email always resolves successfully — an existence signal
      //       orthogonal to timing.
      //
      // Kicking the send off without awaiting, and swallowing any failure to a
      // log, equalizes both: every request returns success within the floor
      // whether or not the address has an account and whether or not the send
      // fails. The token is still written above, so a genuine requester whose
      // mail transiently fails can retry. The .catch is mandatory — an
      // unhandled promise rejection would otherwise escape this scope.
      void this.emailService
        .sendPasswordReset({
          to: normalizedEmail,
          resetUrl: `${WEB_ORIGIN}/reset-password#${token}`,
        })
        .catch((error) => {
          console.error(
            `Failed to send password reset email for user ${user.Id.toString()}`,
            error,
          );
        });
    } finally {
      // In finally so both the success paths and an email-send failure return
      // no earlier than the floor — an error's timing can't become an oracle
      // either.
      await enforceResponseFloor(startedAt);
    }
  }

  /** Resolves with the id of the account whose password was reset. */
  async resetPassword(token: string, newPassword: string): Promise<string> {
    // Must run against the raw input: hash only ever sees the raw
    // password here (no pre-existing hash to confuse it with).
    User.validatePlainPassword(newPassword);

    const resetToken = await this.passwordResetTokenRepository.findByTokenHash(
      hashCredentialToken(token),
    );
    if (!resetToken || !resetToken.isValid()) {
      throw new ValidationError("This reset link is no longer valid.");
    }

    const hashedPassword = await hash(newPassword, 10);

    // Delegated to the repository so the unused re-check and the password
    // update happen in one transaction — closes the TOCTOU race a plain
    // read-then-write here couldn't.
    await this.passwordResetTokenRepository.useAndChangePassword(
      resetToken.Id,
      resetToken.TokenHash,
      hashedPassword,
    );

    // A reset is the "I think I was compromised" signal, so it revokes the
    // account's API tokens too. An ordinary password change deliberately does
    // not (a standing integration credential should survive routine hygiene),
    // but without this there was no lever that reached them at all: an
    // attacker with a borrowed cookie could mint a never-expiring token, and
    // the victim doing everything right — reset, log out everywhere — would
    // not dislodge it.
    //
    // After the password write rather than before, and not in the same
    // transaction: the repositories share no unit of work, and revoking
    // tokens for a reset that then failed would be a worse outcome than the
    // reverse. If this throws, the password has still changed.
    await this.apiTokenRepository.revokeAllForUser(
      resetToken.UserId,
      new Date(),
    );

    // For the caller to end that account's open subscriptions at once.
    return resetToken.UserId.toString();
  }
}
