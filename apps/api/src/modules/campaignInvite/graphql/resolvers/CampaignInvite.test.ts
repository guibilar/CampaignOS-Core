import { describe, expect, it, vi } from "vitest";
import {
  CampaignInvite as DomainCampaignInvite,
  User,
  UserId,
} from "@campaignos/domain";
import { CampaignInvite } from "./CampaignInvite";
import type { GraphQLContext } from "../../../../graphql/context";

function makeInvite(overrides: { expiresAt?: Date } = {}) {
  return DomainCampaignInvite.create({
    campaignId: "campaign-1",
    invitedUserId: UserId.create(),
    role: "PLAYER",
    tokenHash: "hash",
    invitedByUserId: User.create({
      email: "owner@example.com",
      password: "hashed-password-placeholder",
    }).Id,
    expiresAt: overrides.expiresAt ?? new Date(Date.now() + 60 * 60 * 1000),
  });
}

describe("CampaignInvite field resolvers", () => {
  it("resolves isExpired true for a past expiresAt", () => {
    const invite = makeInvite({ expiresAt: new Date(Date.now() - 1000) });

    expect(CampaignInvite.isExpired(invite)).toBe(true);
  });

  it("resolves isExpired false for a future expiresAt", () => {
    const invite = makeInvite();

    expect(CampaignInvite.isExpired(invite)).toBe(false);
  });

  it("resolves acceptedAt as null when not yet accepted", () => {
    const invite = makeInvite();

    expect(CampaignInvite.acceptedAt(invite)).toBeNull();
  });

  it("resolves invitedBy via the user repository", async () => {
    const invite = makeInvite();
    const inviter = User.create({
      email: "owner@example.com",
      password: "hashed-password-placeholder",
    });
    const findById = vi.fn().mockResolvedValue(inviter);
    const context = {
      userRepository: { findById },
    } as unknown as GraphQLContext;

    const result = await CampaignInvite.invitedBy(invite, {}, context);

    expect(findById).toHaveBeenCalledWith(invite.InvitedByUserId);
    expect(result).toBe(inviter);
  });

  it("resolves invitedUser via the user repository", async () => {
    const invite = makeInvite();
    const invitee = User.create({
      email: "invitee@example.com",
      password: "hashed-password-placeholder",
    });
    const findById = vi.fn().mockResolvedValue(invitee);
    const context = {
      userRepository: { findById },
    } as unknown as GraphQLContext;

    const result = await CampaignInvite.invitedUser(invite, {}, context);

    expect(findById).toHaveBeenCalledWith(invite.InvitedUserId);
    expect(result).toBe(invitee);
  });
});
