import type { AdminAuditEntry } from "@campaignos/domain";

import type { Prisma } from "../../generated/prisma/client";

/**
 * The AdminAuditLog row for an entry. Lives here rather than only in
 * apps/api's mapper so the repositories in this package can write an audit
 * row inside the very transaction that makes the change it records (account
 * deletion, for one) — a record written after the commit can be lost to a
 * crash or a failed write, leaving exactly the untraceable change the log
 * exists to prevent.
 */
export function adminAuditRow(
  entry: AdminAuditEntry,
): Prisma.AdminAuditLogUncheckedCreateInput {
  return {
    id: entry.Id.toString(),
    actorUserId: entry.ActorUserId ? entry.ActorUserId.toString() : null,
    action: entry.Action,
    targetUserId: entry.TargetUserId ? entry.TargetUserId.toString() : null,
    targetType: entry.TargetType,
    targetId: entry.TargetId,
    // Omitted rather than sent as null: Prisma distinguishes a JSON null
    // from an absent value, and the domain has no use for the former.
    metadata: (entry.Metadata ?? undefined) as
      Prisma.InputJsonValue | undefined,
    ip: entry.Ip,
    createdAt: entry.CreatedAt,
  };
}

/** Writes `entry` through `tx`, so it commits or rolls back with the change. */
export async function writeAdminAuditEntry(
  tx: Prisma.TransactionClient,
  entry: AdminAuditEntry,
): Promise<void> {
  await tx.adminAuditLog.create({ data: adminAuditRow(entry) });
}
