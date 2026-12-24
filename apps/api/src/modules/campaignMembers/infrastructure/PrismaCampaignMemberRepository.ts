import {
  AdminAuditEntry,
  CampaignMember,
  CampaignMemberRepository,
  CampaignRole,
  NotFoundError,
  UserId,
  ValidationError,
} from "@campaignos/domain";

import {
  closePendingSheetChangeRequests,
  prisma,
  writeAdminAuditEntry,
} from "@campaignos/database";
import { CampaignMemberMapper } from "./CampaignMemberMapper";
import { MAX_LIST_RESULTS, uniqueConstraintFields } from "@campaignos/database";

const OWNER_CONFLICT_MESSAGE =
  "This campaign already has an owner. Only one owner is allowed per campaign.";
const DUPLICATE_MEMBER_MESSAGE =
  "This user is already a member of this campaign.";

const ROLE_CHANGED_MESSAGE =
  "That member's role changed while you were editing it. Reload and try again.";

const UNAVAILABLE_OWNER_MESSAGE =
  "That member's account can't take ownership. Choose another member.";

const OWNER_CAN_SIGN_IN_MESSAGE =
  "This campaign's owner can still sign in. Only they can hand it on.";

const TRANSFER_CONFLICT_MESSAGE =
  "Ownership of this campaign changed while the transfer was in progress. Reload and try again.";

function conflictMessageFor(error: unknown): string | null {
  const fields = uniqueConstraintFields(error);
  if (fields === null) {
    return null;
  }
  // [campaignId, userId] is the duplicate-membership index; the one-OWNER
  // partial index names campaignId alone.
  return fields.some((field) => field.includes("userId"))
    ? DUPLICATE_MEMBER_MESSAGE
    : OWNER_CONFLICT_MESSAGE;
}

type TransferOptions = {
  onlyIfOwnerCannotSignIn?: boolean;
  audit?: (outgoingOwnerUserId: string | null) => AdminAuditEntry;
};

export class PrismaCampaignMemberRepository implements CampaignMemberRepository {
  async listByUser(userId: UserId): Promise<CampaignMember[]> {
    const records = await prisma.campaignMember.findMany({
      where: { userId: userId.toString() },
      orderBy: { createdAt: "asc" },
      take: MAX_LIST_RESULTS,
    });

    return records.map(CampaignMemberMapper.toDomain);
  }

  async listByCampaign(campaignId: string): Promise<CampaignMember[]> {
    const records = await prisma.campaignMember.findMany({
      where: { campaignId },
      orderBy: { createdAt: "asc" },
      take: MAX_LIST_RESULTS,
    });

    return records.map(CampaignMemberMapper.toDomain);
  }

  async findByCampaignAndUser(
    campaignId: string,
    userId: UserId,
  ): Promise<CampaignMember | null> {
    const record = await prisma.campaignMember.findUnique({
      where: {
        campaignId_userId: {
          campaignId,
          userId: userId.toString(),
        },
      },
    });

    if (!record) {
      return null;
    }

    return CampaignMemberMapper.toDomain(record);
  }

  async findByCampaignAndUsers(
    campaignId: string,
    userIds: UserId[],
  ): Promise<CampaignMember[]> {
    if (userIds.length === 0) {
      return [];
    }

    const records = await prisma.campaignMember.findMany({
      where: {
        campaignId,
        userId: { in: userIds.map((id) => id.toString()) },
      },
    });

    return records.map(CampaignMemberMapper.toDomain);
  }

  async create(member: CampaignMember): Promise<void> {
    try {
      await prisma.campaignMember.create({
        data: CampaignMemberMapper.toPersistence(member),
      });
    } catch (error) {
      const message = conflictMessageFor(error);
      if (message) {
        throw new ValidationError(message);
      }
      throw error;
    }
  }

  async update(
    member: CampaignMember,
    expectedRole: CampaignRole,
  ): Promise<void> {
    try {
      // updateMany: a member removed between the service's read and this
      // write is a NotFoundError, not Prisma's P2025 as an opaque 500. The
      // role condition is the compare-and-swap: an ownership transfer that
      // committed after the service's read must not be overwritten (it would
      // demote the new OWNER and leave the campaign with none).
      await prisma.$transaction(async (tx) => {
        const where = {
          campaignId: member.CampaignId,
          userId: member.UserId.toString(),
        };
        const { count } = await tx.campaignMember.updateMany({
          where: { ...where, role: expectedRole },
          data: CampaignMemberMapper.toPersistence(member),
        });
        if (count === 0) {
          const current = await tx.campaignMember.findUnique({
            where: { campaignId_userId: where },
            select: { role: true },
          });
          if (!current) {
            throw new NotFoundError(
              "That user is no longer a member of this campaign.",
            );
          }
          throw new ValidationError(ROLE_CHANGED_MESSAGE);
        }
        // Only a PLAYER may propose sheet changes (canActAsCharacterOwner),
        // so a move to any other role ends the proposals they have pending.
        if (member.Role !== "PLAYER") {
          await closePendingSheetChangeRequests(tx, {
            campaignId: member.CampaignId,
            requesterUserId: member.UserId.toString(),
          });
        }
      });
    } catch (error) {
      const message = conflictMessageFor(error);
      if (message) {
        throw new ValidationError(message);
      }
      throw error;
    }
  }

  // deleteMany rather than delete: the services look the member up first and
  // delete afterwards, so two concurrent leave/remove calls on the same member
  // both pass the lookup. `delete` throws P2025 for the loser and that reached
  // the client as a 500; the member being gone is the outcome both wanted, so
  // a second delete is simply a no-op.
  //
  // The player's Player Characters are unlinked in the same transaction.
  // Ownership is what the owner write path checks, so a removed (or departed)
  // player who was later re-invited — even as an OBSERVER — used to get write
  // access to their old PC back. A writer can re-link it deliberately.
  //
  // Their pending sheet change requests are closed with it: a departed
  // player's proposal would otherwise keep the sheet locked for everyone.
  async delete(campaignId: string, userId: UserId): Promise<void> {
    await prisma.$transaction(async (tx) => {
      // Never the OWNER row: the services refuse to remove an OWNER, but they
      // decide on a read taken before this write, and an ownership transfer
      // committing in between would otherwise let the new owner be deleted.
      const { count } = await tx.campaignMember.deleteMany({
        where: {
          campaignId,
          userId: userId.toString(),
          role: { not: "OWNER" },
        },
      });
      if (count === 0) {
        const remaining = await tx.campaignMember.findUnique({
          where: {
            campaignId_userId: { campaignId, userId: userId.toString() },
          },
          select: { role: true },
        });
        if (remaining) {
          throw new ValidationError(
            "That member now owns this campaign and can't be removed. Reload and try again.",
          );
        }
        return;
      }
      await tx.entity.updateMany({
        where: { campaignId, ownerUserId: userId.toString() },
        data: { ownerUserId: null },
      });
      await closePendingSheetChangeRequests(tx, {
        campaignId,
        requesterUserId: userId.toString(),
      });
      // Handout recipients go with the membership. Left behind, a stale
      // recipient made every later save of the note/relationship fail ("must
      // be members of the campaign") with no way to untick them, and a
      // re-invite silently restored their access.
      await tx.noteRecipient.deleteMany({
        where: { userId: userId.toString(), note: { campaignId } },
      });
      await tx.relationshipRecipient.deleteMany({
        where: {
          userId: userId.toString(),
          relationship: { campaignId },
        },
      });
      // A handout addressed to the departed member alone is now TARGETED at
      // nobody, a state the aggregates refuse ("needs at least one
      // recipient"). Narrow it to the Storyteller-only level instead of
      // leaving a row that breaks every list it appears in.
      // Raw SQL so this leaves `updatedAt` alone: it is the note's
      // edit-conflict stamp, and an author's open edit is not stale because
      // a member left (their save sends visibility only if they changed it).
      await tx.$executeRaw`
        UPDATE "Note" n SET visibility = 'PRIVATE'::"NoteVisibility"
        WHERE n."campaignId" = ${campaignId} AND n.visibility = 'TARGETED'
          AND NOT EXISTS (
            SELECT 1 FROM "NoteRecipient" r WHERE r."noteId" = n.id
          )
      `;
      await tx.relationship.updateMany({
        where: { campaignId, visibility: "TARGETED", recipients: { none: {} } },
        data: { visibility: "STORYTELLER" },
      });
      // Attendance goes too: a PRIVATE session is visible to its attendees,
      // so a re-invite would otherwise silently restore that access.
      await tx.sessionAttendee.deleteMany({
        where: { userId: userId.toString(), session: { campaignId } },
      });
    });
  }

  async transferOwnership(
    campaignId: string,
    // Who the caller believes is the OWNER — the caller themselves, on the
    // owner-initiated path. Never used to choose the row to demote (that is
    // resolved inside the transaction below), only checked against it: two
    // tabs of the same owner each passed the guard, and once the first had
    // handed the campaign to B, the second demoted B and promoted C, taking
    // the campaign from B without B's consent. null skips the check (the
    // SysAdmin recovery path, which acts on whoever holds it).
    expectedOwnerUserId: UserId | null,
    newOwnerUserId: UserId,
    demotedRole: CampaignRole,
    options: TransferOptions = {},
  ): Promise<void> {
    try {
      await this.transferOwnershipInTransaction(
        campaignId,
        expectedOwnerUserId,
        newOwnerUserId,
        demotedRole,
        options,
      );
    } catch (error) {
      // The losing side of two concurrent transfers fails its promote on the
      // one-OWNER partial unique index (see below). That is the correct
      // outcome, but as a raw P2002 it reached the client as a masked 500.
      if (conflictMessageFor(error)) {
        throw new ValidationError(TRANSFER_CONFLICT_MESSAGE);
      }
      throw error;
    }
  }

  private async transferOwnershipInTransaction(
    campaignId: string,
    expectedOwnerUserId: UserId | null,
    newOwnerUserId: UserId,
    demotedRole: CampaignRole,
    options: TransferOptions,
  ): Promise<void> {
    await prisma.$transaction(async (tx) => {
      // Read the OWNER in the same transaction as the writes, so the row we
      // demote is the one that is actually OWNER at write time. Combined with
      // the partial unique index (at most one OWNER per campaign), a losing
      // concurrent transfer fails on its promote rather than leaving two.
      // Locked, so two transfers of the same campaign serialize here and the
      // second sees the first's outcome rather than a pre-transfer snapshot.
      const [currentOwner] = await tx.$queryRaw<{ userId: string }[]>`
        SELECT "userId" FROM "CampaignMember"
        WHERE "campaignId" = ${campaignId} AND "role" = 'OWNER'
        FOR UPDATE`;

      if (
        expectedOwnerUserId &&
        currentOwner?.userId !== expectedOwnerUserId.toString()
      ) {
        throw new ValidationError(TRANSFER_CONFLICT_MESSAGE);
      }

      // The SysAdmin recovery path may only take a campaign from an owner who
      // cannot sign in. Re-checked here, with the row locked, because an
      // unban landing between the service's read and this write would
      // otherwise hand away a campaign whose owner is back.
      if (options.onlyIfOwnerCannotSignIn && currentOwner) {
        const [outgoing] = await tx.$queryRaw<
          { deletedAt: Date | null; bannedAt: Date | null }[]
        >`SELECT "deletedAt", "bannedAt" FROM "User" WHERE "id" = ${currentOwner.userId} FOR UPDATE`;
        if (outgoing && !outgoing.deletedAt && !outgoing.bannedAt) {
          throw new ValidationError(OWNER_CAN_SIGN_IN_MESSAGE);
        }
      }

      // Re-check the incoming owner's account here, not only in the service:
      // an account deleted or banned after the service's read would otherwise
      // become the OWNER, leaving a campaign nobody can sign in to manage.
      // The row is locked and then written (updatedAt) so a concurrent
      // account deletion conflicts with this transfer: its serializable
      // transaction either aborts and re-runs (and then sees the ownership)
      // or commits first (and then this read sees deletedAt).
      const [account] = await tx.$queryRaw<
        { deletedAt: Date | null; bannedAt: Date | null }[]
      >`SELECT "deletedAt", "bannedAt" FROM "User" WHERE "id" = ${newOwnerUserId.toString()} FOR UPDATE`;
      if (!account || account.deletedAt || account.bannedAt) {
        throw new ValidationError(UNAVAILABLE_OWNER_MESSAGE);
      }
      await tx.user.update({
        where: { id: newOwnerUserId.toString() },
        data: { updatedAt: new Date() },
      });

      if (currentOwner && currentOwner.userId !== newOwnerUserId.toString()) {
        await tx.campaignMember.update({
          where: {
            campaignId_userId: {
              campaignId,
              userId: currentOwner.userId,
            },
          },
          data: { role: demotedRole },
        });
      }

      // updateMany: a target removed after the service read them makes the
      // whole transfer a NotFoundError (rolling back the demote above) rather
      // than an opaque P2025.
      const { count } = await tx.campaignMember.updateMany({
        where: { campaignId, userId: newOwnerUserId.toString() },
        data: { role: "OWNER" },
      });
      if (count === 0) {
        throw new NotFoundError(
          "That user is no longer a member of this campaign.",
        );
      }
      // The new owner is no longer a PLAYER, so their proposals end here.
      await closePendingSheetChangeRequests(tx, {
        campaignId,
        requesterUserId: newOwnerUserId.toString(),
      });
      // The SysAdmin recovery path's record commits with the transfer, and
      // names the owner actually demoted here rather than one read earlier.
      if (options.audit) {
        await writeAdminAuditEntry(
          tx,
          options.audit(currentOwner?.userId ?? null),
        );
      }
    });
  }
}
