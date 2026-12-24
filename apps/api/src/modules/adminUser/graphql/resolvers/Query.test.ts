import { beforeEach, describe, expect, it, vi } from "vitest";
import { User } from "@campaignos/domain";
import { Query } from "./Query";
import type { GraphQLContext } from "../../../../graphql/context";
import type { AdminUserService } from "../../application/AdminUserService";

function makeAdminUserService(): AdminUserService {
  return {
    listUsers: vi.fn(),
    listAuditLog: vi.fn(),
  } as unknown as AdminUserService;
}

function makeContext(overrides: Partial<GraphQLContext>): GraphQLContext {
  return {
    adminUserService: makeAdminUserService(),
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

describe("adminUser Query.adminUsers", () => {
  let adminUserService: AdminUserService;

  beforeEach(() => {
    adminUserService = makeAdminUserService();
  });

  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const context = makeContext({ adminUserService, currentUser: null });

    await expect(
      Query.adminUsers(undefined, {}, context),
    ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
  });

  it("rejects with FORBIDDEN for a non-SysAdmin", async () => {
    const context = makeContext({
      adminUserService,
      currentUser: regularUser,
    });

    await expect(
      Query.adminUsers(undefined, {}, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
  });

  it("defaults to a page size of 30 and a null cursor", async () => {
    const page = { users: [], hasMore: false };
    vi.mocked(adminUserService.listUsers).mockResolvedValue(page);
    const context = makeContext({
      adminUserService,
      currentUser: sysAdminUser,
    });

    const result = await Query.adminUsers(undefined, {}, context);

    expect(adminUserService.listUsers).toHaveBeenCalledWith(null, 30, null);
    expect(result).toBe(page);
  });

  it("parses the before cursor and passes through a custom limit", async () => {
    const page = { users: [], hasMore: true };
    vi.mocked(adminUserService.listUsers).mockResolvedValue(page);
    const context = makeContext({
      adminUserService,
      currentUser: sysAdminUser,
    });
    const before = "2024-01-01T00:00:00.000Z";

    await Query.adminUsers(undefined, { before, limit: 10 }, context);

    expect(adminUserService.listUsers).toHaveBeenCalledWith(
      new Date(before),
      10,
      null,
    );
  });

  it("passes beforeId through as the tuple cursor's tie-break", async () => {
    const context = makeContext({
      adminUserService,
      currentUser: sysAdminUser,
    });
    const before = "2024-01-01T00:00:00.000Z";

    await Query.adminUsers(
      undefined,
      { before, beforeId: "user-9", limit: 10 },
      context,
    );

    expect(adminUserService.listUsers).toHaveBeenCalledWith(
      new Date(before),
      10,
      "user-9",
    );
  });

  it.each([
    ["adminUsers", "listUsers"],
    ["adminAuditLog", "listAuditLog"],
  ] as const)(
    "rejects an unparseable %s cursor as a validation error, not an Invalid Date query",
    async (field, serviceMethod) => {
      const context = makeContext({
        adminUserService,
        currentUser: sysAdminUser,
      });

      await expect(
        Query[field](undefined, { before: "not-a-date" }, context),
      ).rejects.toMatchObject({ extensions: { code: "BAD_USER_INPUT" } });
      expect(adminUserService[serviceMethod]).not.toHaveBeenCalled();
    },
  );

  it("clamps an over-large limit to the max page size", async () => {
    vi.mocked(adminUserService.listUsers).mockResolvedValue({
      users: [],
      hasMore: false,
    });
    const context = makeContext({
      adminUserService,
      currentUser: sysAdminUser,
    });

    await Query.adminUsers(undefined, { limit: 100000000 }, context);

    expect(adminUserService.listUsers).toHaveBeenCalledWith(null, 100, null);
  });

  it("floors a zero or negative limit to at least one", async () => {
    vi.mocked(adminUserService.listUsers).mockResolvedValue({
      users: [],
      hasMore: false,
    });
    const context = makeContext({
      adminUserService,
      currentUser: sysAdminUser,
    });

    await Query.adminUsers(undefined, { limit: -5 }, context);

    expect(adminUserService.listUsers).toHaveBeenCalledWith(null, 1, null);
  });
});

describe("adminUser Query.adminAuditLog", () => {
  let adminUserService: AdminUserService;

  beforeEach(() => {
    adminUserService = makeAdminUserService();
  });

  it("defaults to a page size of 30 and a null cursor", async () => {
    const page = { entries: [], hasMore: false };
    vi.mocked(adminUserService.listAuditLog).mockResolvedValue(page);
    const context = makeContext({
      adminUserService,
      currentUser: sysAdminUser,
    });

    const result = await Query.adminAuditLog(undefined, {}, context);

    expect(adminUserService.listAuditLog).toHaveBeenCalledWith(null, 30, null);
    expect(result).toBe(page);
  });

  it("clamps an over-large limit to the max page size", async () => {
    vi.mocked(adminUserService.listAuditLog).mockResolvedValue({
      entries: [],
      hasMore: false,
    });
    const context = makeContext({
      adminUserService,
      currentUser: sysAdminUser,
    });

    await Query.adminAuditLog(undefined, { limit: 100000000 }, context);

    expect(adminUserService.listAuditLog).toHaveBeenCalledWith(null, 100, null);
  });

  it("floors a zero or negative limit to at least one", async () => {
    vi.mocked(adminUserService.listAuditLog).mockResolvedValue({
      entries: [],
      hasMore: false,
    });
    const context = makeContext({
      adminUserService,
      currentUser: sysAdminUser,
    });

    await Query.adminAuditLog(undefined, { limit: -5 }, context);

    expect(adminUserService.listAuditLog).toHaveBeenCalledWith(null, 1, null);
  });
});
