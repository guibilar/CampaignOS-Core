import { beforeEach, describe, expect, it, vi } from "vitest";
import { Mutation } from "./Mutation";
import type { GraphQLContext } from "../../../../graphql/context";
import type { PasswordResetService } from "../../application/PasswordResetService";

function makePasswordResetService(): PasswordResetService {
  return {
    requestReset: vi.fn(),
    resetPassword: vi.fn(),
  } as unknown as PasswordResetService;
}

function makeContext(
  passwordResetService: PasswordResetService,
): GraphQLContext {
  return {
    passwordResetService,
    // Always-allow limiter: throttling has its own tests
    // (graphql/rateLimitGuard.test.ts).
    clientIp: "127.0.0.1",
    rateLimiter: {
      consume: vi.fn().mockResolvedValue({ allowed: true, retryAfterMs: 0 }),
    },
  } as unknown as GraphQLContext;
}

describe("passwordReset Mutation", () => {
  let passwordResetService: PasswordResetService;

  beforeEach(() => {
    passwordResetService = makePasswordResetService();
  });

  describe("requestPasswordReset", () => {
    it("delegates to passwordResetService and returns true", async () => {
      vi.mocked(passwordResetService.requestReset).mockResolvedValue(undefined);
      const context = makeContext(passwordResetService);

      const result = await Mutation.requestPasswordReset(
        undefined,
        { email: "user@example.com" },
        context,
      );

      expect(passwordResetService.requestReset).toHaveBeenCalledWith(
        "user@example.com",
      );
      expect(result).toBe(true);
    });

    it("still returns true when the service silently no-ops for an unknown email", async () => {
      vi.mocked(passwordResetService.requestReset).mockResolvedValue(undefined);
      const context = makeContext(passwordResetService);

      const result = await Mutation.requestPasswordReset(
        undefined,
        { email: "nobody@example.com" },
        context,
      );

      expect(result).toBe(true);
    });
  });

  describe("resetPassword", () => {
    it("delegates to passwordResetService and returns true", async () => {
      vi.mocked(passwordResetService.resetPassword).mockResolvedValue(
        undefined,
      );
      const context = makeContext(passwordResetService);

      const result = await Mutation.resetPassword(
        undefined,
        { token: "token-1", newPassword: "newpassword1" },
        context,
      );

      expect(passwordResetService.resetPassword).toHaveBeenCalledWith(
        "token-1",
        "newpassword1",
      );
      expect(result).toBe(true);
    });

    it("surfaces an invalid-token error", async () => {
      vi.mocked(passwordResetService.resetPassword).mockRejectedValue(
        new Error("This reset link is no longer valid."),
      );
      const context = makeContext(passwordResetService);

      await expect(
        Mutation.resetPassword(
          undefined,
          { token: "bogus", newPassword: "newpassword1" },
          context,
        ),
      ).rejects.toThrow();
    });
  });
});
