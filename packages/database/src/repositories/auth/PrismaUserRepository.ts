import {
  AdminAuditEntry,
  User,
  UserRepository,
  UserId,
  UserPage,
  ValidationError,
  type ReauthAttemptClaim,
} from "@campaignos/domain";

import { prisma } from "../../client";
import { Prisma } from "../../generated/prisma/client";
import { hashEmailForLookup } from "../../crypto/emailCrypto";
import { UserMapper } from "./UserMapper";
import { closePendingSheetChangeRequests } from "../sheetChangeRequests/closePendingSheetChangeRequests";
import { writeAdminAuditEntry } from "../adminAudit/adminAuditRow";

type Tx = Prisma.TransactionClient;

const MAX_SERIALIZABLE_ATTEMPTS = 3;

function isSerializationFailure(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
    return false;
  }
  // A raw statement (the FOR UPDATE row locks below) reports Postgres's
  // 40001 as a generic P2010, with the driver adapter's cause underneath,
  // rather than as P2034.
  if (error.code === "P2034") {
    return true;
  }
  const cause = (
    error.meta as
      | { driverAdapterError?: { cause?: { originalCode?: unknown } } }
      | undefined
  )?.driverAdapterError?.cause;
  return error.code === "P2010" && cause?.originalCode === "40001";
}

// A banned admin cannot sign in, so they do not count toward the admins the
// platform still has.
const ACTIVE_SYSADMIN = {
  role: "SYSADMIN",
  deletedAt: null,
  bannedAt: null,
} as const;

// Exported for PrismaAdminAuditRepository's ban guard, so "active admin"
// has one definition rather than two that could drift.
export function countActiveSysAdmins(tx: Tx): Promise<number> {
  return tx.user.count({ where: ACTIVE_SYSADMIN });
}

export async function isActiveSysAdmin(tx: Tx, id: string): Promise<boolean> {
  const row = await tx.user.findFirst({
    where: { id, ...ACTIVE_SYSADMIN },
    select: { id: true },
  });
  return row !== null;
}

export class PrismaUserRepository implements UserRepository {
  async findById(id: UserId): Promise<User | null> {
    const record = await prisma.user.findUnique({
      where: {
        id: id.toString(),
      },
    });

    if (!record) {
      return null;
    }

    return UserMapper.toDomain(record);
  }

  async findByIds(ids: UserId[]): Promise<User[]> {
    if (ids.length === 0) {
      return [];
    }

    // Same rows as findById — deleted accounts included, as findById's are.
    const records = await prisma.user.findMany({
      where: { id: { in: ids.map((id) => id.toString()) } },
    });

    return records.map(UserMapper.toDomain);
  }

  // Excludes deleted rows so a deleted account can't be signed into, and so
  // its freed address reads as available. findById deliberately does *not*
  // filter — CampaignMember.user has to resolve a deleted user to render a
  // tombstone next to the notes and rolls they left behind.
  //
  // Queries emailHash, never the `email` column itself: `email` holds
  // AES-256-GCM ciphertext (see UserMapper/emailCrypto.ts), which never
  // repeats even for the same address twice, so it cannot back an equality
  // lookup. emailHash is the deterministic value that can.
  async findByEmail(email: string): Promise<User | null> {
    const record = await prisma.user.findFirst({
      where: {
        emailHash: hashEmailForLookup(email),
        deletedAt: null,
      },
    });

    if (!record) {
      return null;
    }

    return UserMapper.toDomain(record);
  }

  async existsByEmail(email: string): Promise<boolean> {
    const entity = await prisma.user.findFirst({
      where: {
        emailHash: hashEmailForLookup(email),
        deletedAt: null,
      },
      select: {
        id: true,
      },
    });

    return entity !== null;
  }

  // Not filtered by deletedAt: a CampaignOsNumber is never reassigned (see
  // User.CampaignOsNumber), so a deleted account's number should still be
  // reported as taken rather than freed for reuse.
  async findByCampaignOsNumber(campaignOsNumber: string): Promise<User | null> {
    const record = await prisma.user.findUnique({
      where: { campaignOsNumber },
    });

    if (!record) {
      return null;
    }

    return UserMapper.toDomain(record);
  }

  async existsByCampaignOsNumber(campaignOsNumber: string): Promise<boolean> {
    const entity = await prisma.user.findUnique({
      where: { campaignOsNumber },
      select: { id: true },
    });

    return entity !== null;
  }

  async create(entity: User): Promise<void> {
    await prisma.user.create({
      data: UserMapper.toPersistence(entity),
    });
  }

  async update(entity: User): Promise<void> {
    await prisma.user.update({
      where: {
        id: entity.Id.toString(),
      },
      data: UserMapper.toPersistence(entity),
    });
  }

  async revokeSessions(id: UserId, at: Date): Promise<void> {
    // One column, not UserMapper.toPersistence: the caller's User is a
    // request-start snapshot, and writing the whole row back would undo
    // anything committed since — a ban, a deletion, a password change.
    await prisma.user.updateMany({
      where: { id: id.toString() },
      data: { sessionsValidFrom: at },
    });
  }

  async recordSuccessfulLogin(entity: User): Promise<void> {
    await prisma.user.updateMany({
      where: { id: entity.Id.toString() },
      data: {
        lastLoginAt: entity.LastLoginAt,
        failedLoginAttempts: entity.FailedLoginAttempts,
        lockedUntil: entity.LockedUntil,
      },
    });
  }

  async changePasswordIfCurrent(
    entity: User,
    expectedHash: string,
  ): Promise<boolean> {
    // Thrown to roll the whole transaction back: a change that did not happen
    // must not retire the account's reset link.
    const superseded = new Error("The password is no longer the one verified.");
    const change = prisma.$transaction(async (tx) => {
      // A reset link mailed before this change could otherwise replace the
      // new password for the rest of its hour. Before the user row, the order
      // redeeming a link takes the two in; the other way round could deadlock
      // with one.
      await tx.passwordResetToken.updateMany({
        where: { userId: entity.Id.toString(), usedAt: null },
        data: { usedAt: new Date() },
      });
      const { count } = await tx.user.updateMany({
        where: {
          id: entity.Id.toString(),
          password: expectedHash,
          deletedAt: null,
        },
        data: {
          password: entity.Password,
          sessionsValidFrom: entity.SessionsValidFrom,
        },
      });

      if (count === 0) {
        throw superseded;
      }
    });

    try {
      await change;
      return true;
    } catch (error) {
      if (error === superseded) {
        return false;
      }
      throw error;
    }
  }

  async updateProfile(entity: User): Promise<void> {
    await prisma.user.updateMany({
      where: { id: entity.Id.toString(), deletedAt: null },
      data: {
        displayName: entity.DisplayName,
        avatarUrl: entity.AvatarUrl,
      },
    });
  }

  async listPaginated(
    before: Date | null,
    limit: number,
    beforeId: string | null = null,
  ): Promise<UserPage> {
    const records = await prisma.user.findMany({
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
      users: records.slice(0, limit).map(UserMapper.toDomain),
      hasMore: records.length > limit,
    };
  }

  async registerFailedLogin(
    userId: UserId,
    maxAttempts: number,
    lockoutMs: number,
  ): Promise<void> {
    await prisma.$transaction(async (tx) => {
      // Row lock: a concurrent failed login (or any other writer taking the
      // same lock) waits here and then reads the committed counter, so no
      // attempt is lost.
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "User" WHERE "id" = ${userId.toString()} FOR UPDATE
      `;

      if (locked.length === 0) {
        return;
      }

      const record = await tx.user.findUniqueOrThrow({
        where: { id: userId.toString() },
      });

      const user = UserMapper.toDomain(record);
      user.registerFailedLogin(maxAttempts, lockoutMs);

      // Only the lockout columns: a full-row write here would overwrite a
      // ban, password change or role change committed since the caller read
      // the user.
      await tx.user.update({
        where: { id: userId.toString() },
        data: {
          failedLoginAttempts: user.FailedLoginAttempts,
          lockedUntil: user.LockedUntil,
        },
      });
    });
  }

  async claimReauthAttempt(
    userId: UserId,
    maxAttempts: number,
    lockoutMs: number,
  ): Promise<ReauthAttemptClaim> {
    return prisma.$transaction(async (tx) => {
      // Row lock, as registerFailedLogin: concurrent re-auth attempts queue
      // here and each sees the count the previous one committed, so the
      // number of attempts that get past this point is bounded by
      // maxAttempts no matter how many arrive at once.
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "User" WHERE "id" = ${userId.toString()} FOR UPDATE
      `;

      if (locked.length === 0) {
        return { granted: false, lockedUntil: null };
      }

      const record = await tx.user.findUniqueOrThrow({
        where: { id: userId.toString() },
      });
      const user = UserMapper.toDomain(record);
      const granted = user.claimReauthAttempt(maxAttempts, lockoutMs);

      if (granted) {
        // Only the re-auth columns, for the reason registerFailedLogin gives.
        await tx.user.update({
          where: { id: userId.toString() },
          data: {
            failedReauthAttempts: user.FailedReauthAttempts,
            reauthLockedUntil: user.ReauthLockedUntil,
          },
        });
      }

      return { granted, lockedUntil: user.ReauthLockedUntil };
    });
  }

  async clearReauthAttempts(userId: UserId): Promise<void> {
    await prisma.user.updateMany({
      where: { id: userId.toString() },
      data: { failedReauthAttempts: 0, reauthLockedUntil: null },
    });
  }

  async demoteIfNotLastSysAdmin(entity: User): Promise<boolean> {
    // Retried on a serialization abort, like softDeleteIfNotLastSysAdmin: the
    // active-admin count takes predicate locks over User, so any concurrent
    // user insert can abort this transaction, and the loser should re-run the
    // guard rather than surface Postgres's 40001 as a masked 500.
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.demoteOnce(entity);
      } catch (error) {
        if (!isSerializationFailure(error)) {
          throw error;
        }
        if (attempt >= MAX_SERIALIZABLE_ATTEMPTS) {
          throw new ValidationError(
            "Another change to this account landed at the same time. Try again.",
          );
        }
      }
    }
  }

  private async demoteOnce(entity: User): Promise<boolean> {
    // Serializable isolation is what actually makes the count-then-write
    // atomic against a concurrent sibling. Under Prisma's default Read
    // Committed, two demotes of the last two admins can each read
    // remaining=2, both pass the guard and both commit, leaving zero admins
    // (a classic write-skew). Serializable makes Postgres' SSI detect the
    // read/write dependency between the two transactions and abort one with a
    // serialization error, so at most one demote succeeds. The count read and
    // the update stay inside the same transaction so they share that
    // guarantee.
    return prisma.$transaction(
      async (tx) => {
        // The guard exists to keep one ACTIVE admin around, so it only binds
        // when the target is itself an active admin. Re-read fresh inside the
        // transaction (the caller's entity is already mutated). A banned or
        // deleted admin is not part of the active count, so removing them
        // cannot lower it and must not be refused just because exactly one
        // active admin happens to remain.
        if (await isActiveSysAdmin(tx, entity.Id.toString())) {
          if ((await countActiveSysAdmins(tx)) <= 1) {
            return false;
          }
        }

        // The role and nothing else. The caller's entity was read before
        // this transaction, so writing the whole row would put back whatever
        // it held then — un-banning someone banned a moment ago, or
        // restoring the password a reset just replaced.
        await tx.user.update({
          where: { id: entity.Id.toString() },
          data: { role: entity.Role },
        });

        return true;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async softDeleteIfNotLastSysAdmin(entity: User): Promise<boolean> {
    return (await this.softDeleteAccount(entity, [])).deleted;
  }

  /**
   * The archived campaigns `userId` owns and is the only member of — the ones
   * an account deletion takes with it (see softDeleteAccount). Advisory only:
   * softDeleteAccount re-checks each id inside its own transaction.
   */
  async listAbandonedArchivedCampaignIds(userId: string): Promise<string[]> {
    const rows = await prisma.campaign.findMany({
      where: {
        archivedAt: { not: null },
        members: { some: { userId, role: "OWNER" }, every: { userId } },
      },
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }

  /**
   * softDeleteIfNotLastSysAdmin, also hard-deleting `campaignIds` — archived
   * campaigns the account alone was left in — in the same transaction, so the
   * account is never deleted while one of them survives without an owner, and
   * none is deleted when the account delete is refused. Returns the upload
   * paths those campaigns' records held, for the caller to remove best effort
   * once this has committed.
   */
  async softDeleteAccount(
    entity: User,
    campaignIds: readonly string[],
    audit?: AdminAuditEntry,
  ): Promise<{
    deleted: boolean;
    orphanedUploads: { url: string; ownerIds: string[] }[];
  }> {
    // Retried on a serialization abort: the ownership read below conflicts
    // with a concurrent transfer of a campaign to this user (which writes
    // this user's row for exactly that reason), and the loser should re-run
    // and see the outcome rather than surface Postgres's 40001 as a 500.
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.softDeleteOnce(entity, campaignIds, audit);
      } catch (error) {
        if (!isSerializationFailure(error)) {
          throw error;
        }
        if (attempt >= MAX_SERIALIZABLE_ATTEMPTS) {
          throw new ValidationError(
            "Another change to this account landed at the same time. Try again.",
          );
        }
      }
    }
  }

  private async softDeleteOnce(
    entity: User,
    campaignIds: readonly string[],
    audit: AdminAuditEntry | undefined,
  ): Promise<{
    deleted: boolean;
    orphanedUploads: { url: string; ownerIds: string[] }[];
  }> {
    // Same write-skew hardening as demoteIfNotLastSysAdmin: Serializable
    // isolation makes the count-then-write serialize so two concurrent
    // last-two-admin deletes can't both slip past the guard.
    return prisma.$transaction(
      async (tx) => {
        // Lock the account first. A campaign creation (or clone) making this
        // account an OWNER locks the same row (claimOwnerAccount), so the two
        // are ordered: with this lock held, theirs waits and then refuses the
        // deleted account; with theirs held, this waits and then conflicts on
        // the row they wrote, and the retry loop re-runs to see the campaign.
        await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${entity.Id.toString()} FOR UPDATE`;

        // The services refuse to delete a campaign OWNER, but they check on a
        // read taken before this transaction. An ownership transfer to this
        // user committing in between would leave a campaign owned by an
        // account nobody can sign in to, so the check is repeated here.
        const userId = entity.Id.toString();
        let orphanedUploads: { url: string; ownerIds: string[] }[] = [];
        if (campaignIds.length > 0) {
          // Re-checked here, not trusted from the caller's earlier read: a
          // campaign restored, or joined by someone, since then is no longer
          // one nobody else would lose.
          const stillAbandoned = await tx.campaign.count({
            where: {
              id: { in: [...campaignIds] },
              archivedAt: { not: null },
              members: { some: { userId, role: "OWNER" }, every: { userId } },
            },
          });
          if (stillAbandoned !== new Set(campaignIds).size) {
            throw new ValidationError(
              "One of your archived campaigns changed while your account was being deleted. Try again.",
            );
          }
          orphanedUploads = await collectCampaignUploads(tx, campaignIds);
          await tx.campaign.deleteMany({
            where: { id: { in: [...campaignIds] } },
          });
        }

        const ownedCampaigns = await tx.campaignMember.count({
          where: { userId, role: "OWNER" },
        });
        if (ownedCampaigns > 0) {
          throw new ValidationError(
            "This account owns a campaign. Transfer ownership to another member first.",
          );
        }

        // Re-read inside the transaction rather than trusted from `entity`
        // (already mutated to a demoted, deleted state). Only an ACTIVE admin
        // is gated; a banned admin is not in the active count, so deleting
        // them cannot lower it.
        if (await isActiveSysAdmin(tx, entity.Id.toString())) {
          if ((await countActiveSysAdmins(tx)) <= 1) {
            return { deleted: false, orphanedUploads: [] };
          }
        }

        await tx.user.update({
          where: { id: entity.Id.toString() },
          data: UserMapper.toPersistence(entity),
        });
        // The requester FK cascades only on a hard delete; a soft-deleted
        // account's unreviewed proposals would otherwise keep their
        // characters' sheets locked.
        await closePendingSheetChangeRequests(tx, {
          requesterUserId: entity.Id.toString(),
        });
        // In the deletion's own transaction: recorded after the commit, a
        // failed audit write left an erased account with no trace of who
        // erased it (and surfaced as an error for a deletion that happened).
        if (audit) {
          await writeAdminAuditEntry(tx, audit);
        }

        return { deleted: true, orphanedUploads };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }
}

type TransactionClient = Prisma.TransactionClient;

/**
 * Every stored file the given campaigns' records point at, each with the
 * record ids its path may live under (its own record, and the campaign for
 * files stored at campaign level, like a pre-multi-map image).
 */
async function collectCampaignUploads(
  tx: TransactionClient,
  campaignIds: readonly string[],
): Promise<{ url: string; ownerIds: string[] }[]> {
  const inCampaigns = { campaignId: { in: [...campaignIds] } };
  const [entities, events, maps, themes, attachments, tracks] =
    await Promise.all([
      tx.entity.findMany({
        where: { ...inCampaigns, image: { not: null } },
        select: { id: true, campaignId: true, image: true },
      }),
      tx.event.findMany({
        where: { ...inCampaigns, image: { not: null } },
        select: { id: true, campaignId: true, image: true },
      }),
      tx.map.findMany({
        where: { ...inCampaigns, imageUrl: { not: null } },
        select: { id: true, campaignId: true, imageUrl: true },
      }),
      tx.campaignTheme.findMany({
        where: { ...inCampaigns, backgroundImageUrl: { not: null } },
        select: { campaignId: true, backgroundImageUrl: true },
      }),
      tx.attachment.findMany({
        where: { note: inCampaigns },
        select: {
          noteId: true,
          url: true,
          note: { select: { campaignId: true } },
        },
      }),
      tx.audioTrack.findMany({
        where: inCampaigns,
        select: { id: true, campaignId: true, url: true },
      }),
    ]);
  return [
    ...entities.map((row) => ({
      url: row.image!,
      ownerIds: [row.id, row.campaignId],
    })),
    ...events.map((row) => ({
      url: row.image!,
      ownerIds: [row.id, row.campaignId],
    })),
    ...maps.map((row) => ({
      url: row.imageUrl!,
      ownerIds: [row.id, row.campaignId],
    })),
    ...themes.map((row) => ({
      url: row.backgroundImageUrl!,
      ownerIds: [row.campaignId],
    })),
    ...attachments.map((row) => ({
      url: row.url,
      ownerIds: [row.noteId, row.note.campaignId],
    })),
    ...tracks.map((row) => ({
      url: row.url,
      ownerIds: [row.id, row.campaignId],
    })),
  ];
}
