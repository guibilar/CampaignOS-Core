import {
  AdminAuditEntry,
  AdminInvite,
  AdminInviteId,
  AdminInviteRepository,
  NotFoundError,
  User,
  ValidationError,
} from "@campaignos/domain";
import {
  hashEmailForLookup,
  prisma,
  Prisma,
  UserMapper,
  writeAdminAuditEntry,
} from "@campaignos/database";
import { AdminInviteMapper } from "./AdminInviteMapper";
import {
  isActiveSysAdmin,
  isUniqueViolationOn,
  MAX_LIST_RESULTS,
} from "@campaignos/database";

// Same disambiguation idiom as PrismaCampaignMemberRepository's
// conflictMessageFor: a P2002 here can come from either of User's two
// unique columns, and the two failures need different messages — a
// campaignOsNumber collision is this method's caller's bug (it should have
// retried a fresh number), not the registrant's.
function isCampaignOsNumberConflict(error: unknown): boolean {
  return isUniqueViolationOn(error, "campaignOsNumber");
}

const PENDING_CONFLICT_MESSAGE =
  "An invite to this email is already pending. Reload to see it.";
const NO_LONGER_PENDING_MESSAGE =
  "This invite is no longer pending. Reload to see its current state.";

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

export class PrismaAdminInviteRepository implements AdminInviteRepository {
  async findById(id: AdminInviteId): Promise<AdminInvite | null> {
    const record = await prisma.adminInvite.findUnique({
      where: { id: id.toString() },
    });

    return record ? AdminInviteMapper.toDomain(record) : null;
  }

  async findByTokenHash(tokenHash: string): Promise<AdminInvite | null> {
    const record = await prisma.adminInvite.findUnique({
      where: { tokenHash },
    });

    return record ? AdminInviteMapper.toDomain(record) : null;
  }

  async findPendingByEmail(email: string): Promise<AdminInvite | null> {
    const record = await prisma.adminInvite.findFirst({
      where: { emailHash: hashEmailForLookup(email), status: "PENDING" },
    });

    return record ? AdminInviteMapper.toDomain(record) : null;
  }

  async listAll(): Promise<AdminInvite[]> {
    const records = await prisma.adminInvite.findMany({
      orderBy: { createdAt: "desc" },
      take: MAX_LIST_RESULTS,
    });

    return records.map(AdminInviteMapper.toDomain);
  }

  async create(invite: AdminInvite, audit?: AdminAuditEntry): Promise<void> {
    try {
      // The audit row shares the invite's transaction: recorded after the
      // fact, a failed write left a live registration invite untraced.
      await prisma.$transaction(async (tx) => {
        await tx.adminInvite.create({
          data: AdminInviteMapper.toPersistence(invite),
        });
        if (audit) {
          await writeAdminAuditEntry(tx, audit);
        }
      });
    } catch (error) {
      // The partial unique index on (emailHash) WHERE status = 'PENDING':
      // two concurrent invites to one address both missed the service's
      // findPendingByEmail. Readable, rather than a masked 500.
      if (isUniqueViolation(error)) {
        throw new ValidationError(PENDING_CONFLICT_MESSAGE);
      }
      throw error;
    }
  }

  async update(invite: AdminInvite, audit?: AdminAuditEntry): Promise<void> {
    await prisma.$transaction(async (tx) => {
      // Conditional on PENDING: the invite was read before this write, and
      // an accept in between must not be overwritten back to
      // REVOKED/PENDING.
      const { count } = await tx.adminInvite.updateMany({
        where: { id: invite.Id.toString(), status: "PENDING" },
        data: AdminInviteMapper.toPersistence(invite),
      });

      if (count === 0) {
        throw new ValidationError(NO_LONGER_PENDING_MESSAGE);
      }
      // Committed with the change it records, or not at all.
      if (audit) {
        await writeAdminAuditEntry(tx, audit);
      }
    });
  }

  async acceptAndCreateUser(
    inviteId: AdminInviteId,
    tokenHash: string,
    user: User,
  ): Promise<void> {
    try {
      await prisma.$transaction(async (tx) => {
        // Re-validates PENDING *inside* the transaction — closes the TOCTOU
        // race a plain read-then-write in the application layer couldn't:
        // only one of two concurrent accepts can flip this row. The token
        // and expiry are re-checked too, as acceptAndCreateMember does: a
        // reissue in between replaces the token, and the superseded link
        // must not still get in.
        const now = new Date();
        const { count } = await tx.adminInvite.updateMany({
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

        // The invite is only as good as the authority that issued it. A
        // SysAdmin banned, demoted or deleted since issuing it could
        // otherwise still mint accounts through invites already in flight
        // for up to their seven-day life. Same message as any other dead
        // invite, so the refusal says nothing about the inviter. Throwing
        // here rolls back the ACCEPTED flip above.
        const accepted = await tx.adminInvite.findUniqueOrThrow({
          where: { id: inviteId.toString() },
          select: { invitedByUserId: true },
        });
        if (!(await isActiveSysAdmin(tx, accepted.invitedByUserId))) {
          throw new NotFoundError("This invite is no longer valid.");
        }

        await tx.user.create({ data: UserMapper.toPersistence(user) });
      });
    } catch (error) {
      if (isCampaignOsNumberConflict(error)) {
        throw new ValidationError(
          "Could not assign a CampaignOS number. Please try again.",
        );
      }
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ValidationError("An account with this email already exists.");
      }
      throw error;
    }
  }
}
