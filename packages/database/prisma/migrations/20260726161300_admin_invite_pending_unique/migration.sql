-- An email may have at most one live PENDING admin invite. This backs the
-- "resend" semantics in AdminInviteService (reissue the existing PENDING
-- row instead of creating a duplicate) against races, the same way
-- migration 20260726023600_campaign_invite_pending_unique backs the
-- per-campaign version. Prisma's declarative @@unique can't express a
-- WHERE clause, hence the hand-written index.
CREATE UNIQUE INDEX "AdminInvite_email_pending_key"
  ON "AdminInvite"("email")
  WHERE "status" = 'PENDING'::"AdminInviteStatus";
