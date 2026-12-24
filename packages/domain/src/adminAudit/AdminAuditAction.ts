/**
 * The privileged actions worth recording. A string union rather than a
 * Prisma enum so adding one needs no migration — the column is plain text.
 */
export type AdminAuditAction =
  | "BAN_USER"
  | "UNBAN_USER"
  | "PROMOTE_TO_SYSADMIN"
  | "DEMOTE_FROM_SYSADMIN"
  | "DELETE_USER"
  | "DELETE_ACCOUNT"
  | "CREATE_ADMIN_INVITE"
  | "REVOKE_ADMIN_INVITE"
  | "TRANSFER_CAMPAIGN_OWNERSHIP";
