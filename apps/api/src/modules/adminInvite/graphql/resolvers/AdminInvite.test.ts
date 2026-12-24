import { describe, expect, it, vi } from "vitest";
import { AdminInvite as DomainAdminInvite, User } from "@campaignos/domain";
import { AdminInvite } from "./AdminInvite";
import type { GraphQLContext } from "../../../../graphql/context";

function makeInvite(overrides: { expiresAt?: Date } = {}) {
  return DomainAdminInvite.create({
    email: "invitee@example.com",
    tokenHash: "hash",
    invitedByUserId: User.create({
      email: "admin@example.com",
      password: "hashed-password-placeholder",
    }).Id,
    expiresAt: overrides.expiresAt ?? new Date(Date.now() + 60 * 60 * 1000),
  });
}

describe("AdminInvite field resolvers", () => {
  it("resolves isExpired true for a past expiresAt", () => {
    const invite = makeInvite({ expiresAt: new Date(Date.now() - 1000) });

    expect(AdminInvite.isExpired(invite)).toBe(true);
  });

  it("resolves isExpired false for a future expiresAt", () => {
    const invite = makeInvite();

    expect(AdminInvite.isExpired(invite)).toBe(false);
  });

  it("resolves acceptedAt as null when not yet accepted", () => {
    const invite = makeInvite();

    expect(AdminInvite.acceptedAt(invite)).toBeNull();
  });

  it("resolves invitedBy via the user repository", async () => {
    const invite = makeInvite();
    const inviter = User.create({
      email: "admin@example.com",
      password: "hashed-password-placeholder",
    });
    const findById = vi.fn().mockResolvedValue(inviter);
    const context = {
      userRepository: { findById },
    } as unknown as GraphQLContext;

    const result = await AdminInvite.invitedBy(invite, {}, context);

    expect(findById).toHaveBeenCalledWith(invite.InvitedByUserId);
    expect(result).toBe(inviter);
  });
});
