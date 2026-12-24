import {
  AdminInvite,
  AdminInviteId,
  AdminInviteStatus,
  UserId,
} from "@campaignos/domain";
import {
  decryptEmail,
  encryptEmail,
  hashEmailForLookup,
  type AdminInvite as PrismaAdminInvite,
} from "@campaignos/database";

export class AdminInviteMapper {
  static toDomain(record: PrismaAdminInvite): AdminInvite {
    return AdminInvite.rehydrate({
      id: AdminInviteId.fromString(record.id),
      email: decryptEmail(record.email),
      tokenHash: record.tokenHash,
      status: record.status as AdminInviteStatus,
      invitedByUserId: UserId.fromString(record.invitedByUserId),
      expiresAt: record.expiresAt,
      acceptedAt: record.acceptedAt,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    });
  }

  static toPersistence(invite: AdminInvite) {
    return {
      id: invite.Id.toString(),
      email: encryptEmail(invite.Email),
      emailHash: hashEmailForLookup(invite.Email),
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
