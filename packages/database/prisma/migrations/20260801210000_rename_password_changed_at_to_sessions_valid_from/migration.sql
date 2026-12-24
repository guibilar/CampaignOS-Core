-- The column is bumped by more than a password change (email change and
-- account deletion also need to invalidate live sessions), so the name now
-- describes what it actually gates: the earliest `iat` a JWT may carry and
-- still be honoured. Pure rename; the default and NOT NULL are preserved.
ALTER TABLE "User" RENAME COLUMN "passwordChangedAt" TO "sessionsValidFrom";
