import {
  AdminAuditEntry,
  AdminAuditPage,
  AdminAuditRepository,
  NotFoundError,
  User,
  ValidationError,
} from "@campaignos/domain";
import type { AdminAuditAction } from "@campaignos/domain";
import {
  countActiveSysAdmins,
  isActiveSysAdmin,
  Prisma,
  prisma,
} from "@campaignos/database";

import { AdminAuditEntryMapper } from "./AdminAuditEntryMapper";

export class PrismaAdminAuditRepository implements AdminAuditRepository {
  async record(entry: AdminAuditEntry): Promise<void> {
    await prisma.adminAuditLog.create({
      data: AdminAuditEntryMapper.toPersistence(entry),
    });
  }

  async recordWithUserUpdate(
    user: User,
    entry: AdminAuditEntry,
    options: { guardLastActiveSysAdmin?: boolean } = {},
  ): Promise<boolean> {
    // Serializable transactions can be aborted by Postgres when they race
    // (P2034) — two SysAdmins acting at the same moment, both entirely
    // valid. Retried a few times before giving up, rather than surfacing the
    // abort as a masked "Unexpected error."
    return withSerializationRetry(() =>
      this.recordWithUserUpdateOnce(user, entry, options),
    );
  }

  private async recordWithUserUpdateOnce(
    user: User,
    entry: AdminAuditEntry,
    options: { guardLastActiveSysAdmin?: boolean },
  ): Promise<boolean> {
    // Both writes or neither. Recording after the user update leaves a
    // window where the process can die in between, producing precisely the
    // untraceable change this table exists to prevent.
    return prisma.$transaction(
      async (tx) => {
        // Same write-skew guard as demoteIfNotLastSysAdmin: two admins
        // banning each other at once would otherwise both commit and leave
        // the platform with none.
        if (
          options.guardLastActiveSysAdmin &&
          (await isActiveSysAdmin(tx, user.Id.toString())) &&
          (await countActiveSysAdmins(tx)) <= 1
        ) {
          return false;
        }

        // Only the column this action owns, and never on a deleted row:
        // writing the whole snapshot back resurrected an account deleted
        // while the ban was in flight (old email, deletedAt null) — and
        // writing both admin columns let a demote carry back the bannedAt it
        // read before a concurrent ban, un-banning the account.
        const { count } = await tx.user.updateMany({
          where: { id: user.Id.toString(), deletedAt: null },
          data: {
            ...columnsOwnedBy(entry.Action, user),
            updatedAt: user.UpdatedAt,
          },
        });
        if (count === 0) {
          throw new NotFoundError(`No user found with ID "${user.Id}".`);
        }

        // A ban ends every credential the account holds, not just its
        // ability to use them while banned: without this an unban revived
        // every unexpired JWT and every API/OAuth token issued before the
        // ban — including ones an attacker minted on a compromised account.
        if (entry.Action === "BAN_USER") {
          const now = new Date();
          await tx.user.updateMany({
            where: { id: user.Id.toString() },
            data: { sessionsValidFrom: now, updatedAt: user.UpdatedAt },
          });
          await tx.apiToken.updateMany({
            where: { userId: user.Id.toString(), revokedAt: null },
            data: { revokedAt: now },
          });
          // Mailed links are credentials too, and neither needs a login.
          await tx.emailChangeRequest.updateMany({
            where: { userId: user.Id.toString(), usedAt: null },
            data: { usedAt: now },
          });
          await tx.passwordResetToken.updateMany({
            where: { userId: user.Id.toString(), usedAt: null },
            data: { usedAt: now },
          });
        }

        await tx.adminAuditLog.create({
          data: AdminAuditEntryMapper.toPersistence(entry),
        });

        return true;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async listPaginated(
    before: Date | null,
    limit: number,
    beforeId: string | null = null,
  ): Promise<AdminAuditPage> {
    const records = await prisma.adminAuditLog.findMany({
      where: before
        ? beforeId
          ? {
              OR: [
                { createdAt: { lt: before } },
                { createdAt: before, id: { lt: beforeId } },
              ],
            }
          : { createdAt: { lt: before } }
        : {},
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
    });

    return {
      entries: records.slice(0, limit).map(AdminAuditEntryMapper.toDomain),
      hasMore: records.length > limit,
    };
  }
}

const MAX_SERIALIZATION_ATTEMPTS = 3;

/**
 * Runs a serializable transaction, retrying when Postgres aborts it for a
 * serialization conflict. After the last attempt the conflict becomes a
 * ValidationError the admin can act on ("try again"), never a masked 500.
 */
export async function withSerializationRetry<T>(
  run: () => Promise<T>,
  attempts: number = MAX_SERIALIZATION_ATTEMPTS,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      if (!isSerializationFailure(error)) {
        throw error;
      }
      if (attempt >= attempts) {
        throw new ValidationError(
          "Another admin change landed at the same time. Try again.",
        );
      }
    }
  }
}

function isSerializationFailure(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2034"
  );
}

function columnsOwnedBy(
  action: AdminAuditAction,
  user: User,
): { role?: User["Role"]; bannedAt?: Date | null } {
  switch (action) {
    case "BAN_USER":
    case "UNBAN_USER":
      return { bannedAt: user.BannedAt };
    case "PROMOTE_TO_SYSADMIN":
    case "DEMOTE_FROM_SYSADMIN":
      return { role: user.Role };
    default:
      // Every other action is recorded on its own, not with a user write.
      return { role: user.Role, bannedAt: user.BannedAt };
  }
}
