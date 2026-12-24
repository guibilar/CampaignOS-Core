-- Append-only record of privileged actions. Ban, unban, promote and invite
-- create/revoke were recorded nowhere: the only evidence was the resulting
-- state on the User row, which doesn't say who caused it. On an invite-only
-- platform where SysAdmins can ban accounts and mint registration invites,
-- that is the difference between an accountable system and an unaccountable
-- one.
--
-- Rows are written inside the same transaction as the action they describe,
-- and the repository interface exposes no update or delete: a log the
-- audited role can edit is not a log.
CREATE TABLE "AdminAuditLog" (
    "id" TEXT NOT NULL,
    -- Nullable: bootstrap and other system-initiated actions have no actor.
    "actorUserId" TEXT,
    "action" TEXT NOT NULL,
    "targetUserId" TEXT,
    "targetType" TEXT,
    "targetId" TEXT,
    "metadata" JSONB,
    "ip" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminAuditLog_pkey" PRIMARY KEY ("id")
);

-- createdAt drives the newest-first cursor pagination the query uses.
CREATE INDEX "AdminAuditLog_createdAt_idx" ON "AdminAuditLog"("createdAt");
CREATE INDEX "AdminAuditLog_actorUserId_idx" ON "AdminAuditLog"("actorUserId");

-- SetNull, not Cascade: deleting the actor must not erase what they did.
-- That is the entire purpose of the table.
ALTER TABLE "AdminAuditLog" ADD CONSTRAINT "AdminAuditLog_actorUserId_fkey"
    FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
