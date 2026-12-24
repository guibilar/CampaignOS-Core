import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminInvite, User } from "@campaignos/domain";
import { Mutation } from "./Mutation";
import type { GraphQLContext } from "../../../../graphql/context";
import type { AdminInviteService } from "../../application/AdminInviteService";

function makeAdminInviteService(): AdminInviteService {
  return {
    createInvite: vi.fn(),
    listInvites: vi.fn(),
    revokeInvite: vi.fn(),
    getInviteByToken: vi.fn(),
  } as unknown as AdminInviteService;
}

function makeContext(
  adminInviteService: AdminInviteService,
  currentUser: User | null,
): GraphQLContext {
  return {
    adminInviteService,
    currentUser,
    // Always-allow limiter: throttling has its own tests
    // (graphql/rateLimitGuard.test.ts, graphql/rateLimit.test.ts).
    clientIp: "127.0.0.1",
    rateLimiter: {
      consume: vi.fn().mockResolvedValue({ allowed: true, retryAfterMs: 0 }),
    },
  } as unknown as GraphQLContext;
}

const loggedOutUser = null;
const regularUser = User.create({
  email: "user@example.com",
  password: "hashed-password-placeholder",
});
const sysAdminUser = User.create({
  email: "admin@example.com",
  password: "hashed-password-placeholder",
});
sysAdminUser.promoteToSysAdmin();

describe("adminInvite Mutation", () => {
  let adminInviteService: AdminInviteService;

  beforeEach(() => {
    adminInviteService = makeAdminInviteService();
  });

  describe("createAdminInvite", () => {
    const args = { input: { email: "invitee@example.com" } };

    it("rejects with UNAUTHENTICATED when logged out", async () => {
      const context = makeContext(adminInviteService, loggedOutUser);

      await expect(
        Mutation.createAdminInvite(undefined, args, context),
      ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
      expect(adminInviteService.createInvite).not.toHaveBeenCalled();
    });

    it("rejects with FORBIDDEN for a non-SysAdmin", async () => {
      const context = makeContext(adminInviteService, regularUser);

      await expect(
        Mutation.createAdminInvite(undefined, args, context),
      ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
      expect(adminInviteService.createInvite).not.toHaveBeenCalled();
    });

    it("delegates to adminInviteService with the caller's id when authorized", async () => {
      const invite = AdminInvite.create({
        email: args.input.email,
        tokenHash: "hash",
        invitedByUserId: sysAdminUser.Id,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });
      vi.mocked(adminInviteService.createInvite).mockResolvedValue(invite);
      const context = makeContext(adminInviteService, sysAdminUser);

      const result = await Mutation.createAdminInvite(undefined, args, context);

      expect(adminInviteService.createInvite).toHaveBeenCalledWith(
        args.input,
        sysAdminUser.Id.toString(),
        "127.0.0.1",
      );
      expect(result).toBe(invite);
    });
  });

  describe("revokeAdminInvite", () => {
    const args = { inviteId: "invite-1" };

    it("rejects with UNAUTHENTICATED when logged out", async () => {
      const context = makeContext(adminInviteService, loggedOutUser);

      await expect(
        Mutation.revokeAdminInvite(undefined, args, context),
      ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
      expect(adminInviteService.revokeInvite).not.toHaveBeenCalled();
    });

    it("rejects with FORBIDDEN for a non-SysAdmin", async () => {
      const context = makeContext(adminInviteService, regularUser);

      await expect(
        Mutation.revokeAdminInvite(undefined, args, context),
      ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
      expect(adminInviteService.revokeInvite).not.toHaveBeenCalled();
    });

    it("delegates to adminInviteService and returns true when authorized", async () => {
      vi.mocked(adminInviteService.revokeInvite).mockResolvedValue(undefined);
      const context = makeContext(adminInviteService, sysAdminUser);

      const result = await Mutation.revokeAdminInvite(undefined, args, context);

      expect(adminInviteService.revokeInvite).toHaveBeenCalledWith(
        "invite-1",
        sysAdminUser.Id.toString(),
        "127.0.0.1",
      );
      expect(result).toBe(true);
    });
  });
});
