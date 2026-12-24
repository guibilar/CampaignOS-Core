-- A user may have at most one live (unused) password reset token. This
-- backs the "resend" semantics in PasswordResetService (reissue the
-- existing active row instead of creating a duplicate) against races, the
-- same way migration 20260726161300_admin_invite_pending_unique backs the
-- admin-invite version. Prisma's declarative @@unique can't express a
-- WHERE clause, hence the hand-written index.
CREATE UNIQUE INDEX "PasswordResetToken_userId_active_key"
  ON "PasswordResetToken"("userId")
  WHERE "usedAt" IS NULL;
