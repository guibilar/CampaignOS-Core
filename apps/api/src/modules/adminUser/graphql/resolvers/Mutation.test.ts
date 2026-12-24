import { beforeEach, describe, expect, it, vi } from "vitest";
import { User } from "@campaignos/domain";
import { Mutation } from "./Mutation";
import type { GraphQLContext } from "../../../../graphql/context";
import type { AdminUserService } from "../../application/AdminUserService";

function makeAdminUserService(): AdminUserService {
  return {
    banUser: vi.fn(),
    unbanUser: vi.fn(),
    promoteToSysAdmin: vi.fn(),
  } as unknown as AdminUserService;
}

function makeContext(
  adminUserService: AdminUserService,
  currentUser: User | null,
): GraphQLContext {
  return {
    adminUserService,
    currentUser,
    clientIp: "198.51.100.4",
    pubSub: { publish: vi.fn() },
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

describe("adminUser Mutation", () => {
  let adminUserService: AdminUserService;

  beforeEach(() => {
    adminUserService = makeAdminUserService();
  });

  describe("banUser", () => {
    const args = { userId: "target-1" };

    it("rejects with UNAUTHENTICATED when logged out", async () => {
      const context = makeContext(adminUserService, loggedOutUser);

      await expect(
        Mutation.banUser(undefined, args, context),
      ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
      expect(adminUserService.banUser).not.toHaveBeenCalled();
    });

    it("rejects with FORBIDDEN for a non-SysAdmin", async () => {
      const context = makeContext(adminUserService, regularUser);

      await expect(
        Mutation.banUser(undefined, args, context),
      ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
      expect(adminUserService.banUser).not.toHaveBeenCalled();
    });

    it("delegates to adminUserService with the caller's id", async () => {
      const banned = User.create({
        email: "target@example.com",
        password: "hashed-password-placeholder",
      });
      banned.ban();
      vi.mocked(adminUserService.banUser).mockResolvedValue(banned);
      const context = makeContext(adminUserService, sysAdminUser);

      const result = await Mutation.banUser(undefined, args, context);

      expect(adminUserService.banUser).toHaveBeenCalledWith(
        "target-1",
        sysAdminUser.Id.toString(),
        // The audit row records where the action came from.
        "198.51.100.4",
      );
      expect(result).toBe(banned);
    });
  });

  describe("unbanUser", () => {
    const args = { userId: "target-1" };

    it("rejects with FORBIDDEN for a non-SysAdmin", async () => {
      const context = makeContext(adminUserService, regularUser);

      await expect(
        Mutation.unbanUser(undefined, args, context),
      ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    });

    it("delegates to adminUserService", async () => {
      const user = User.create({
        email: "target@example.com",
        password: "hashed-password-placeholder",
      });
      vi.mocked(adminUserService.unbanUser).mockResolvedValue(user);
      const context = makeContext(adminUserService, sysAdminUser);

      const result = await Mutation.unbanUser(undefined, args, context);

      expect(adminUserService.unbanUser).toHaveBeenCalledWith(
        "target-1",
        sysAdminUser.Id.toString(),
        // The audit row records where the action came from.
        "198.51.100.4",
      );
      expect(result).toBe(user);
    });
  });

  describe("promoteToSysAdmin", () => {
    const args = { userId: "target-1" };

    it("rejects with FORBIDDEN for a non-SysAdmin", async () => {
      const context = makeContext(adminUserService, regularUser);

      await expect(
        Mutation.promoteToSysAdmin(undefined, args, context),
      ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    });

    it("delegates to adminUserService", async () => {
      const user = User.create({
        email: "target@example.com",
        password: "hashed-password-placeholder",
      });
      user.promoteToSysAdmin();
      vi.mocked(adminUserService.promoteToSysAdmin).mockResolvedValue(user);
      const context = makeContext(adminUserService, sysAdminUser);

      const result = await Mutation.promoteToSysAdmin(undefined, args, context);

      expect(adminUserService.promoteToSysAdmin).toHaveBeenCalledWith(
        "target-1",
        sysAdminUser.Id.toString(),
        // The audit row records where the action came from.
        "198.51.100.4",
      );
      expect(result).toBe(user);
    });
  });
});
