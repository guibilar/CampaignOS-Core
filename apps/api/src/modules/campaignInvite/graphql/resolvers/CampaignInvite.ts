import type { CampaignInvite as DomainCampaignInvite } from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";

export const CampaignInvite = {
  id: (invite: DomainCampaignInvite) => invite.Id.toString(),
  campaignId: (invite: DomainCampaignInvite) => invite.CampaignId,
  invitedUserId: (invite: DomainCampaignInvite) =>
    invite.InvitedUserId.toString(),
  invitedUser: (
    invite: DomainCampaignInvite,
    _args: unknown,
    context: GraphQLContext,
  ) => context.userRepository.findById(invite.InvitedUserId),
  role: (invite: DomainCampaignInvite) => invite.Role,
  status: (invite: DomainCampaignInvite) => invite.Status,
  isExpired: (invite: DomainCampaignInvite) => invite.isExpired(),
  invitedByUserId: (invite: DomainCampaignInvite) =>
    invite.InvitedByUserId.toString(),
  invitedBy: (
    invite: DomainCampaignInvite,
    _args: unknown,
    context: GraphQLContext,
  ) => context.userRepository.findById(invite.InvitedByUserId),
  expiresAt: (invite: DomainCampaignInvite) => invite.ExpiresAt.toISOString(),
  acceptedAt: (invite: DomainCampaignInvite) =>
    invite.AcceptedAt ? invite.AcceptedAt.toISOString() : null,
  createdAt: (invite: DomainCampaignInvite) => invite.CreatedAt.toISOString(),
  updatedAt: (invite: DomainCampaignInvite) => invite.UpdatedAt.toISOString(),
};
