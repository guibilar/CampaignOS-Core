import {
  AdminAuditAction,
  AdminAuditEntry,
  AdminAuditEntryId,
  UserId,
} from "@campaignos/domain";
import { adminAuditRow } from "@campaignos/database";
import type { AdminAuditLog as PrismaAdminAuditLog } from "@campaignos/database";

export class AdminAuditEntryMapper {
  static toDomain(record: PrismaAdminAuditLog): AdminAuditEntry {
    return AdminAuditEntry.rehydrate({
      id: AdminAuditEntryId.fromString(record.id),
      actorUserId: record.actorUserId
        ? UserId.fromString(record.actorUserId)
        : null,
      action: record.action as AdminAuditAction,
      targetUserId: record.targetUserId
        ? UserId.fromString(record.targetUserId)
        : null,
      targetType: record.targetType,
      targetId: record.targetId,
      metadata: (record.metadata as Record<string, unknown> | null) ?? null,
      ip: record.ip,
      createdAt: record.createdAt,
    });
  }

  // One definition of the row, shared with the repositories in
  // packages/database that write audit rows inside their own transactions.
  static toPersistence(entry: AdminAuditEntry) {
    return adminAuditRow(entry);
  }
}
