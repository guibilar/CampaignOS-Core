import { describe, expect, it } from "vitest";
import { User as DomainUser, UserRole } from "@campaignos/domain";

import { User } from "./User";
import type { GraphQLContext } from "../../../../graphql/context";

function makeUser(role: UserRole = UserRole.USER): DomainUser {
  return DomainUser.create({
    email: "user@example.com",
    password: "secret1-long-enough",
    displayName: "Ada",
    role,
  });
}

function contextFor(currentUser: DomainUser | null): GraphQLContext {
  return { currentUser } as GraphQLContext;
}

describe("User field resolvers", () => {
  it("exposes identity fields to everyone", () => {
    const other = makeUser();

    expect(User.displayName(other)).toBe("Ada");
    expect(User.avatarUrl(other)).toBeNull();
    expect(User.id(other)).toBe(other.Id.toString());
  });

  it("shows role to the user themselves and to a SysAdmin only", () => {
    const admin = makeUser(UserRole.SYSADMIN);

    // A peer can't learn which accounts are SysAdmins.
    expect(User.role(admin, undefined, contextFor(makeUser()))).toBeNull();
    expect(User.role(admin, undefined, contextFor(null))).toBeNull();
    expect(User.role(admin, undefined, contextFor(admin))).toBe(
      UserRole.SYSADMIN,
    );
    expect(User.role(makeUser(), undefined, contextFor(admin))).toBe(
      UserRole.USER,
    );
  });

  it("returns the caller's own email and ban state", () => {
    const user = makeUser();
    const context = contextFor(user);

    expect(User.email(user, undefined, context)).toBe("user@example.com");
    expect(User.isBanned(user, undefined, context)).toBe(false);
    expect(User.createdAt(user, undefined, context)).not.toBeNull();
  });

  it("nulls another user's email and ban state", () => {
    const context = contextFor(makeUser());
    const other = makeUser();
    other.ban();

    expect(User.email(other, undefined, context)).toBeNull();
    expect(User.isBanned(other, undefined, context)).toBeNull();
    expect(User.bannedAt(other, undefined, context)).toBeNull();
    expect(User.createdAt(other, undefined, context)).toBeNull();
    expect(User.updatedAt(other, undefined, context)).toBeNull();
  });

  it("lets a SysAdmin read another user's email and ban state", () => {
    const context = contextFor(makeUser(UserRole.SYSADMIN));
    const other = makeUser();
    other.ban();

    expect(User.email(other, undefined, context)).toBe("user@example.com");
    expect(User.isBanned(other, undefined, context)).toBe(true);
    expect(User.bannedAt(other, undefined, context)).not.toBeNull();
  });

  describe("a deleted account", () => {
    it("renders as a tombstone to peers", () => {
      const context = contextFor(makeUser());
      const other = makeUser();
      other.changeProfile({ avatarUrl: "/uploads/a.png" });
      other.markDeleted();

      expect(User.isDeleted(other)).toBe(true);
      expect(User.displayName(other)).toBe("Deleted user");
      expect(User.avatarUrl(other)).toBeNull();
      expect(User.email(other, undefined, context)).toBeNull();
    });

    // The stored row was anonymized on deletion, so even the privileged
    // view has nothing identifying left to hand back.
    it("shows a SysAdmin the anonymized address, not the original", () => {
      const context = contextFor(makeUser(UserRole.SYSADMIN));
      const other = makeUser();
      other.markDeleted();

      expect(User.email(other, undefined, context)).not.toContain(
        "user@example.com",
      );
      expect(User.displayName(other)).toBe("Deleted user");
    });
  });

  it("nulls private fields for an unauthenticated caller", () => {
    const context = contextFor(null);
    const user = makeUser();

    expect(User.email(user, undefined, context)).toBeNull();
    expect(User.isBanned(user, undefined, context)).toBeNull();
  });
});
