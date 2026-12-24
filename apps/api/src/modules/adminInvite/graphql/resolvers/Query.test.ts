import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminInvite, User } from "@campaignos/domain";
import { Query } from "./Query";
import type { GraphQLContext } from "../../../../graphql/context";
import type { AdminInviteService } from "../../application/AdminInviteService";

function makeAdminInviteService(): AdminInviteService {
  return {
    listInvites: vi.fn(),
    getInviteByToken: vi.fn(),
  } as unknown as AdminInviteService;
}

function makeContext(overrides: Partial<GraphQLContext>): GraphQLContext {
  return {
    // Always-allow limiter: throttling has its own tests
    // (graphql/rateLimitGuard.test.ts, graphql/rateLimit.test.ts).
    clientIp: "127.0.0.1",
    rateLimiter: {
      consume: vi.fn().mockResolvedValue({ allowed: true, retryAfterMs: 0 }),
    },
    adminInviteService: makeAdminInviteService(),
    currentUser: null,
    ...overrides,
  } as GraphQLContext;
}

const regularUser = User.create({
  email: "user@example.com",
  password: "hashed-password-placeholder",
});
const sysAdminUser = User.create({
  email: "admin@example.com",
  password: "hashed-password-placeholder",
});
sysAdminUser.promoteToSysAdmin();

describe("adminInvite Query", () => {
  let adminInviteService: AdminInviteService;

  beforeEach(() => {
    adminInviteService = makeAdminInviteService();
  });

  describe("adminInvites", () => {
    it("rejects with UNAUTHENTICATED when logged out", async () => {
      const context = makeContext({ adminInviteService, currentUser: null });

      await expect(
        Query.adminInvites(undefined, {}, context),
      ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
    });

    it("rejects with FORBIDDEN for a non-SysAdmin", async () => {
      const context = makeContext({
        adminInviteService,
        currentUser: regularUser,
      });

      await expect(
        Query.adminInvites(undefined, {}, context),
      ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    });

    it("delegates to adminInviteService when authorized", async () => {
      const invites: AdminInvite[] = [];
      vi.mocked(adminInviteService.listInvites).mockResolvedValue(invites);
      const context = makeContext({
        adminInviteService,
        currentUser: sysAdminUser,
      });

      const result = await Query.adminInvites(undefined, {}, context);

      expect(adminInviteService.listInvites).toHaveBeenCalled();
      expect(result).toBe(invites);
    });
  });

  describe("adminInviteByToken", () => {
    it("returns null when no invite matches the token", async () => {
      vi.mocked(adminInviteService.getInviteByToken).mockResolvedValue(null);
      const context = makeContext({ adminInviteService });

      await expect(
        Query.adminInviteByToken(undefined, { token: "missing" }, context),
      ).resolves.toBeNull();
    });

    it("returns a thin preview with just the email when valid", async () => {
      const invite = AdminInvite.create({
        email: "invitee@example.com",
        tokenHash: "hash",
        invitedByUserId: sysAdminUser.Id,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });
      vi.mocked(adminInviteService.getInviteByToken).mockResolvedValue(invite);
      const context = makeContext({ adminInviteService });

      const result = await Query.adminInviteByToken(
        undefined,
        { token: "token" },
        context,
      );

      expect(result).toEqual({ email: "invitee@example.com" });
    });
  });
});
