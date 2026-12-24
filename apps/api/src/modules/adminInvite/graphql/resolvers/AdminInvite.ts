import type { AdminInvite as DomainAdminInvite } from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";

export const AdminInvite = {
  id: (invite: DomainAdminInvite) => invite.Id.toString(),
  email: (invite: DomainAdminInvite) => invite.Email,
  status: (invite: DomainAdminInvite) => invite.Status,
  isExpired: (invite: DomainAdminInvite) => invite.isExpired(),
  invitedByUserId: (invite: DomainAdminInvite) =>
    invite.InvitedByUserId.toString(),
  invitedBy: (
    invite: DomainAdminInvite,
    _args: unknown,
    context: GraphQLContext,
  ) => context.userRepository.findById(invite.InvitedByUserId),
  expiresAt: (invite: DomainAdminInvite) => invite.ExpiresAt.toISOString(),
  acceptedAt: (invite: DomainAdminInvite) =>
    invite.AcceptedAt ? invite.AcceptedAt.toISOString() : null,
  createdAt: (invite: DomainAdminInvite) => invite.CreatedAt.toISOString(),
  updatedAt: (invite: DomainAdminInvite) => invite.UpdatedAt.toISOString(),
};
