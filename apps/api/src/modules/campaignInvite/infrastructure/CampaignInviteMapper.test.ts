import { describe, expect, it } from "vitest";
import { CampaignInvite, UserId } from "@campaignos/domain";
import type { CampaignInvite as PrismaCampaignInvite } from "@campaignos/database";
import { CampaignInviteMapper } from "./CampaignInviteMapper";

describe("CampaignInviteMapper", () => {
  it("maps a persistence record to a domain campaign invite", () => {
    const record: PrismaCampaignInvite = {
      id: "11111111-1111-1111-1111-111111111111",
      campaignId: "22222222-2222-2222-2222-222222222222",
      invitedUserId: "44444444-4444-4444-4444-444444444444",
      role: "STORYTELLER",
      tokenHash: "hash-value",
      status: "PENDING",
      invitedByUserId: "33333333-3333-3333-3333-333333333333",
      expiresAt: new Date("2024-01-08T00:00:00Z"),
      acceptedAt: null,
      createdAt: new Date("2024-01-01T00:00:00Z"),
      updatedAt: new Date("2024-01-01T00:00:00Z"),
    };

    const invite = CampaignInviteMapper.toDomain(record);

    expect(invite.Id.toString()).toBe(record.id);
    expect(invite.CampaignId).toBe(record.campaignId);
    expect(invite.InvitedUserId.toString()).toBe(record.invitedUserId);
    expect(invite.Role).toBe("STORYTELLER");
    expect(invite.TokenHash).toBe(record.tokenHash);
    expect(invite.Status).toBe("PENDING");
    expect(invite.InvitedByUserId.toString()).toBe(record.invitedByUserId);
    expect(invite.ExpiresAt).toEqual(record.expiresAt);
    expect(invite.AcceptedAt).toBeNull();
    expect(invite.CreatedAt).toEqual(record.createdAt);
    expect(invite.UpdatedAt).toEqual(record.updatedAt);
  });

  it("maps a domain campaign invite to a persistence shape", () => {
    const invite = CampaignInvite.create({
      campaignId: "22222222-2222-2222-2222-222222222222",
      invitedUserId: UserId.fromString("44444444-4444-4444-4444-444444444444"),
      role: "PLAYER",
      tokenHash: "hash-value",
      invitedByUserId: UserId.fromString(
        "33333333-3333-3333-3333-333333333333",
      ),
      expiresAt: new Date("2024-01-08T00:00:00Z"),
    });

    const record = CampaignInviteMapper.toPersistence(invite);

    expect(record).toEqual({
      id: invite.Id.toString(),
      campaignId: invite.CampaignId,
      invitedUserId: invite.InvitedUserId.toString(),
      role: invite.Role,
      tokenHash: invite.TokenHash,
      status: invite.Status,
      invitedByUserId: invite.InvitedByUserId.toString(),
      expiresAt: invite.ExpiresAt,
      acceptedAt: invite.AcceptedAt,
      createdAt: invite.CreatedAt,
      updatedAt: invite.UpdatedAt,
    });
  });
});
