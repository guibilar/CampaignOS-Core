import {
  CampaignInvite,
  CampaignInviteId,
  CampaignInviteRepository,
  CampaignMember,
  CampaignRole,
  hasPermission,
  NotFoundError,
  UserId,
  ValidationError,
} from "@campaignos/domain";
import { prisma, Prisma } from "@campaignos/database";
import { CampaignInviteMapper } from "./CampaignInviteMapper";
import { CampaignMemberMapper } from "../../campaignMembers/infrastructure/CampaignMemberMapper";
import { MAX_LIST_RESULTS } from "@campaignos/database";

const PENDING_CONFLICT_MESSAGE =
  "An invite to this user is already pending. Reload to see it.";
const NO_LONGER_PENDING_MESSAGE =
  "This invite is no longer pending. Reload to see its current state.";
const ALREADY_MEMBER_MESSAGE = "You are already a member of this campaign.";

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

export class PrismaCampaignInviteRepository implements CampaignInviteRepository {
  async findById(id: CampaignInviteId): Promise<CampaignInvite | null> {
    const record = await prisma.campaignInvite.findUnique({
      where: { id: id.toString() },
    });

    return record ? CampaignInviteMapper.toDomain(record) : null;
  }

  async findByTokenHash(tokenHash: string): Promise<CampaignInvite | null> {
    const record = await prisma.campaignInvite.findUnique({
      where: { tokenHash },
    });

    return record ? CampaignInviteMapper.toDomain(record) : null;
  }

  async findPendingByCampaignAndUser(
    campaignId: string,
    userId: UserId,
  ): Promise<CampaignInvite | null> {
    const record = await prisma.campaignInvite.findFirst({
      where: {
        campaignId,
        invitedUserId: userId.toString(),
        status: "PENDING",
      },
    });

    return record ? CampaignInviteMapper.toDomain(record) : null;
  }

  async listByCampaign(campaignId: string): Promise<CampaignInvite[]> {
    const records = await prisma.campaignInvite.findMany({
      where: { campaignId },
      orderBy: { createdAt: "desc" },
      take: MAX_LIST_RESULTS,
    });

    return records.map(CampaignInviteMapper.toDomain);
  }

  async create(invite: CampaignInvite): Promise<void> {
    try {
      await prisma.campaignInvite.create({
        data: CampaignInviteMapper.toPersistence(invite),
      });
    } catch (error) {
      // The partial unique index on (campaignId, invitedUserId) WHERE status
      // = 'PENDING': two concurrent invites to one user both missed the
      // service's findPendingByCampaignAndUser. Readable, not a masked 500.
      if (isUniqueViolation(error)) {
        throw new ValidationError(PENDING_CONFLICT_MESSAGE);
      }
      throw error;
    }
  }

  async update(invite: CampaignInvite): Promise<void> {
    // Conditional on PENDING: the invite was read before this write, and an
    // accept in between must not be overwritten back to REVOKED/PENDING
    // while the membership it created stays.
    const { count } = await prisma.campaignInvite.updateMany({
      where: { id: invite.Id.toString(), status: "PENDING" },
      data: CampaignInviteMapper.toPersistence(invite),
    });

    if (count === 0) {
      throw new ValidationError(NO_LONGER_PENDING_MESSAGE);
    }
  }

  async acceptAndCreateMember(
    inviteId: CampaignInviteId,
    tokenHash: string,
    userId: UserId,
  ): Promise<CampaignMember> {
    return prisma.$transaction(async (tx) => {
      // Re-validates PENDING *inside* the transaction — closes the TOCTOU
      // race a plain read-then-write in the application layer couldn't:
      // only one of two concurrent accepts can flip this row. The token and
      // expiry are re-checked too: a reissue in between replaces the token,
      // and the superseded link must not still get in.
      const now = new Date();
      const { count } = await tx.campaignInvite.updateMany({
        where: {
          id: inviteId.toString(),
          status: "PENDING",
          tokenHash,
          expiresAt: { gt: now },
        },
        data: { status: "ACCEPTED", acceptedAt: now },
      });

      if (count === 0) {
        throw new NotFoundError("This invite is no longer valid.");
      }

      const invite = await tx.campaignInvite.findUniqueOrThrow({
        where: { id: inviteId.toString() },
      });

      // An archived campaign takes no new members: the dashboard hides it,
      // so a membership minted now would be one nobody can reach or manage.
      // Same message as any other dead invite. Re-checked here rather than
      // only in the service, so an archive landing mid-accept still wins;
      // throwing rolls the ACCEPTED flip back.
      const campaign = await tx.campaign.findUnique({
        where: { id: invite.campaignId },
        select: { archivedAt: true },
      });
      if (!campaign || campaign.archivedAt) {
        throw new NotFoundError("This invite is no longer valid.");
      }

      // The invite is only as good as the authority that issued it. An
      // inviter who has since been removed, demoted below MANAGE_MEMBERS,
      // banned or deleted could otherwise still add members through invites
      // already in flight for up to their seven-day life — the same rule
      // PrismaAdminInviteRepository applies to a SysAdmin's invites. Same
      // message as any other dead invite, so the refusal says nothing about
      // the inviter; throwing rolls the ACCEPTED flip back.
      const inviterMembership = await tx.campaignMember.findUnique({
        where: {
          campaignId_userId: {
            campaignId: invite.campaignId,
            userId: invite.invitedByUserId,
          },
        },
        select: {
          role: true,
          user: { select: { bannedAt: true, deletedAt: true } },
        },
      });
      if (
        !inviterMembership ||
        inviterMembership.user.bannedAt !== null ||
        inviterMembership.user.deletedAt !== null ||
        !hasPermission(inviterMembership.role as CampaignRole, "MANAGE_MEMBERS")
      ) {
        throw new NotFoundError("This invite is no longer valid.");
      }

      try {
        const record = await tx.campaignMember.create({
          data: {
            campaignId: invite.campaignId,
            userId: userId.toString(),
            // The row's role as of the check above, not the caller's earlier
            // read — a reissue can change it.
            role: invite.role,
          },
        });

        return CampaignMemberMapper.toDomain(record);
      } catch (error) {
        // The service's "already a member" check runs before this
        // transaction, so a manager adding the same user directly while the
        // accept is in flight lands here, on (campaignId, userId).
        if (isUniqueViolation(error)) {
          throw new ValidationError(ALREADY_MEMBER_MESSAGE);
        }
        throw error;
      }
    });
  }
}
