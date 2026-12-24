import {
  CampaignInvite,
  CampaignInviteId,
  CampaignInviteStatus,
  UserId,
} from "@campaignos/domain";
import type { CampaignInvite as PrismaCampaignInvite } from "@campaignos/database";

export class CampaignInviteMapper {
  static toDomain(record: PrismaCampaignInvite): CampaignInvite {
    return CampaignInvite.rehydrate({
      id: CampaignInviteId.fromString(record.id),
      campaignId: record.campaignId,
      invitedUserId: UserId.fromString(record.invitedUserId),
      role: record.role,
      tokenHash: record.tokenHash,
      status: record.status as CampaignInviteStatus,
      invitedByUserId: UserId.fromString(record.invitedByUserId),
      expiresAt: record.expiresAt,
      acceptedAt: record.acceptedAt,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    });
  }

  static toPersistence(invite: CampaignInvite) {
    return {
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
    };
  }
}
