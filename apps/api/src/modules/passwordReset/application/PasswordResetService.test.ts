import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ApiTokenRepository,
  PasswordResetToken,
  PasswordResetTokenRepository,
  User,
  UserId,
  UserRepository,
  ValidationError,
} from "@campaignos/domain";
import { PasswordResetService } from "./PasswordResetService";
import { MIN_RESPONSE_MS } from "../../../shared/responseFloor";
import { EmailService } from "../../campaignInvite/application/EmailService";

function makePasswordResetTokenRepository(): PasswordResetTokenRepository {
  return {
    findById: vi.fn(),
    findByTokenHash: vi.fn(),
    findActiveByUserId: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    invalidateActiveForUser: vi.fn(),
    useAndChangePassword: vi.fn(),
  };
}

function makeUserRepository(): UserRepository {
  return {
    findById: vi.fn(),
    findByEmail: vi.fn(),
    existsByEmail: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    listPaginated: vi.fn(),
  };
}

function makeApiTokenRepository(): ApiTokenRepository {
  return {
    findById: vi.fn(),
    findByTokenHash: vi.fn(),
    listByUser: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    touchLastUsedAt: vi.fn(),
    revokeAllForUser: vi.fn().mockResolvedValue(0),
  };
}

function makeEmailService(): EmailService {
  return {
    sendCampaignInvite: vi.fn(),
    sendAdminInvite: vi.fn(),
    sendPasswordReset: vi.fn(),
  };
}

describe("PasswordResetService", () => {
  let passwordResetTokenRepository: PasswordResetTokenRepository;
  let userRepository: UserRepository;
  let emailService: EmailService;
  let apiTokenRepository: ApiTokenRepository;
  let service: PasswordResetService;

  beforeEach(() => {
    passwordResetTokenRepository = makePasswordResetTokenRepository();
    userRepository = makeUserRepository();
    // The post-write re-read sees the same account findByEmail returned,
    // unless a test says otherwise.
    vi.mocked(userRepository.findById).mockImplementation(
      async () =>
        (await vi.mocked(userRepository.findByEmail).mock.results.at(-1)
          ?.value) ?? null,
    );
    emailService = makeEmailService();
    apiTokenRepository = makeApiTokenRepository();
    service = new PasswordResetService(
      passwordResetTokenRepository,
      userRepository,
      emailService,
      apiTokenRepository,
    );

    vi.mocked(
      passwordResetTokenRepository.findActiveByUserId,
    ).mockResolvedValue(null);

    // The real EmailService.sendPasswordReset returns a Promise; the service
    // now fires it off the critical path with a `.catch`, so the default mock
    // must resolve to a promise rather than the bare `undefined` vi.fn()
    // returns. Individual tests override this to reject.
    vi.mocked(emailService.sendPasswordReset).mockResolvedValue(undefined);
  });

  // requestReset holds every response to a fixed latency floor so the two
  // branches can't be told apart by wall-clock. Fake timers let each test
  // drive that floor deterministically instead of waiting real milliseconds.
  describe("requestReset", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    // Runs the branch work, then advances past the floor so the finally-block
    // timer fires and the method resolves.
    async function settle(promise: Promise<void>): Promise<void> {
      await vi.advanceTimersByTimeAsync(MIN_RESPONSE_MS);
      await promise;
    }

    it("silently no-ops when no account matches the email", async () => {
      vi.mocked(userRepository.findByEmail).mockResolvedValue(null);

      await settle(service.requestReset("nobody@example.com"));

      expect(passwordResetTokenRepository.create).not.toHaveBeenCalled();
      expect(emailService.sendPasswordReset).not.toHaveBeenCalled();
    });

    // Wall-clock can't be asserted precisely, so pin the equalization
    // mechanism instead: whichever branch runs, the response is withheld until
    // the floor elapses. A branch that resolved earlier would be a timing
    // oracle for which addresses have accounts.
    it.each([
      ["no account matches", null as User | null],
      [
        "the account exists",
        User.create({
          email: "user@example.com",
          password: "hashed-password-placeholder",
        }),
      ],
    ])(
      "withholds the response until the floor elapses when %s",
      async (_label, found) => {
        vi.mocked(userRepository.findByEmail).mockResolvedValue(found);

        const promise = service.requestReset("user@example.com");
        let settled = false;
        void promise.then(() => {
          settled = true;
        });

        // Let every awaited step (lookup, DB write, email send) drain without
        // advancing the clock — the method must still be waiting on the floor.
        await vi.advanceTimersByTimeAsync(MIN_RESPONSE_MS - 1);
        expect(settled).toBe(false);

        await vi.advanceTimersByTimeAsync(1);
        await promise;
        expect(settled).toBe(true);
      },
    );

    it("creates a new token and sends the email when the account exists", async () => {
      const user = User.create({
        email: "user@example.com",
        password: "hashed-password-placeholder",
      });
      vi.mocked(userRepository.findByEmail).mockResolvedValue(user);

      await settle(service.requestReset("user@example.com"));

      expect(passwordResetTokenRepository.create).toHaveBeenCalled();
      // The send is now fired off the critical path (not awaited), but it is
      // still kicked off synchronously with the reset URL, so it has been
      // called by the time the method returns.
      expect(emailService.sendPasswordReset).toHaveBeenCalledWith(
        expect.objectContaining({
          to: "user@example.com",
          // In the fragment, so it never reaches an access log.
          resetUrl: expect.stringMatching(/\/reset-password#[^/]+$/),
        }),
      );
    });

    // Two concurrent requests for the same account both see "no active token"
    // and both try to create one; the partial unique index rejects the loser.
    // That rejection exists only for real accounts, so letting it escape as a
    // GraphQL error would let a caller send two parallel requests and read
    // account existence off the error — the same oracle as a mail failure.
    it("resolves successfully even when the token write is rejected", async () => {
      const user = User.create({
        email: "user@example.com",
        password: "hashed-password-placeholder",
      });
      vi.mocked(userRepository.findByEmail).mockResolvedValue(user);
      vi.mocked(passwordResetTokenRepository.create).mockRejectedValue(
        new Error("Unique constraint failed on the fields: (`userId`)"),
      );
      const errorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);

      await expect(
        settle(service.requestReset("user@example.com")),
      ).resolves.toBeUndefined();

      // No token was stored, so no link may be mailed.
      expect(emailService.sendPasswordReset).not.toHaveBeenCalled();
      expect(errorSpy).toHaveBeenCalled();
      // Addresses are encrypted at rest; the log must not undo that.
      expect(String(errorSpy.mock.calls[0]?.[0])).not.toContain(
        "user@example.com",
      );
      expect(String(errorSpy.mock.calls[0]?.[0])).toContain(user.Id.toString());

      errorSpy.mockRestore();
    });

    // The account-exists branch now resolves successfully whether the account
    // is found or not (covered above and in the no-op test) — this pins the
    // other half of the equalization: a mail-send REJECTION must not surface
    // as an error, or a real account whose send fails would return an error
    // while an unknown email returns success — an enumeration oracle.
    it("retires the token and sends nothing when the address changed meanwhile", async () => {
      const user = User.create({
        email: "old@example.com",
        password: "secret1-long-enough",
      });
      vi.mocked(userRepository.findByEmail).mockResolvedValue(user);
      const moved = User.create({
        email: "new@example.com",
        password: "secret1-long-enough",
      });
      vi.mocked(userRepository.findById).mockResolvedValue(moved);
      vi.mocked(
        passwordResetTokenRepository.findActiveByUserId,
      ).mockResolvedValue(null);

      await settle(service.requestReset("old@example.com"));

      expect(passwordResetTokenRepository.create).toHaveBeenCalled();
      expect(
        passwordResetTokenRepository.invalidateActiveForUser,
      ).toHaveBeenCalledWith(user.Id);
      expect(emailService.sendPasswordReset).not.toHaveBeenCalled();
    });

    it("resolves successfully even when the email send rejects", async () => {
      const user = User.create({
        email: "user@example.com",
        password: "hashed-password-placeholder",
      });
      vi.mocked(userRepository.findByEmail).mockResolvedValue(user);
      vi.mocked(emailService.sendPasswordReset).mockRejectedValue(
        new Error("SMTP unavailable"),
      );
      // The service logs the swallowed failure; silence it so the rejected
      // send doesn't print a stack during the run.
      const errorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);

      // Must not reject — the send failure is swallowed off the critical path.
      await expect(
        settle(service.requestReset("user@example.com")),
      ).resolves.toBeUndefined();

      // The token was still written, so a genuine requester can retry.
      expect(passwordResetTokenRepository.create).toHaveBeenCalled();
      // And the failure was logged rather than propagated.
      expect(errorSpy).toHaveBeenCalled();

      errorSpy.mockRestore();
    });

    it("reissues an existing active token for the same user instead of creating a duplicate", async () => {
      const user = User.create({
        email: "user@example.com",
        password: "hashed-password-placeholder",
      });
      vi.mocked(userRepository.findByEmail).mockResolvedValue(user);
      const existing = PasswordResetToken.create({
        userId: user.Id,
        tokenHash: "old-hash",
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });
      vi.mocked(
        passwordResetTokenRepository.findActiveByUserId,
      ).mockResolvedValue(existing);

      await settle(service.requestReset("user@example.com"));

      expect(passwordResetTokenRepository.update).toHaveBeenCalledWith(
        existing,
      );
      expect(passwordResetTokenRepository.create).not.toHaveBeenCalled();
    });
  });

  describe("resetPassword", () => {
    it("rejects an invalid raw password before looking up the token", async () => {
      await expect(
        service.resetPassword("some-token", "short"),
      ).rejects.toThrow(ValidationError);
      expect(
        passwordResetTokenRepository.findByTokenHash,
      ).not.toHaveBeenCalled();
    });

    it("rejects when no token matches", async () => {
      vi.mocked(passwordResetTokenRepository.findByTokenHash).mockResolvedValue(
        null,
      );

      await expect(
        service.resetPassword("bogus-token", "newpassword1"),
      ).rejects.toThrow("This reset link is no longer valid.");
      expect(
        passwordResetTokenRepository.useAndChangePassword,
      ).not.toHaveBeenCalled();
    });

    it("rejects an expired token", async () => {
      const token = PasswordResetToken.create({
        userId: UserId.create(),
        tokenHash: "hash",
        expiresAt: new Date(Date.now() - 1000),
      });
      vi.mocked(passwordResetTokenRepository.findByTokenHash).mockResolvedValue(
        token,
      );

      await expect(
        service.resetPassword("expired-token", "newpassword1"),
      ).rejects.toThrow("This reset link is no longer valid.");
    });

    it("consumes a valid token and changes the password", async () => {
      const token = PasswordResetToken.create({
        userId: UserId.create(),
        tokenHash: "hash",
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });
      vi.mocked(passwordResetTokenRepository.findByTokenHash).mockResolvedValue(
        token,
      );

      // The account's id, so the resolver can end its open subscriptions.
      await expect(
        service.resetPassword("valid-token", "newpassword1"),
      ).resolves.toBe(token.UserId.toString());

      expect(
        passwordResetTokenRepository.useAndChangePassword,
      ).toHaveBeenCalledWith(token.Id, token.TokenHash, expect.any(String));
      const [, , hashedPassword] = vi.mocked(
        passwordResetTokenRepository.useAndChangePassword,
      ).mock.calls[0];
      expect(hashedPassword).not.toBe("newpassword1");
    });

    // The reset path is the only lever that reaches API tokens. Without this,
    // an attacker who minted one from a borrowed session kept full API access
    // through every remediation the product offers — the victim resetting
    // their password and logging out everywhere would not dislodge it.
    it("revokes the account's API tokens — a reset means 'I was compromised'", async () => {
      const userId = UserId.create();
      const token = PasswordResetToken.create({
        userId,
        tokenHash: "hash",
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });
      vi.mocked(passwordResetTokenRepository.findByTokenHash).mockResolvedValue(
        token,
      );

      await service.resetPassword("valid-token", "newpassword1");

      expect(apiTokenRepository.revokeAllForUser).toHaveBeenCalledWith(
        userId,
        expect.any(Date),
      );
    });

    it("revokes only after the password write, so a failed reset costs nothing", async () => {
      const token = PasswordResetToken.create({
        userId: UserId.create(),
        tokenHash: "hash",
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });
      vi.mocked(passwordResetTokenRepository.findByTokenHash).mockResolvedValue(
        token,
      );
      vi.mocked(
        passwordResetTokenRepository.useAndChangePassword,
      ).mockRejectedValue(new Error("row already consumed"));

      await expect(
        service.resetPassword("valid-token", "newpassword1"),
      ).rejects.toThrow();

      expect(apiTokenRepository.revokeAllForUser).not.toHaveBeenCalled();
    });
  });
});
