-- Re-authentication gets a lockout of its own (User.claimReauthAttempt).
-- It used to share failedLoginAttempts/lockedUntil, which anyone who knows
-- the address can trip from the unauthenticated login form — and a tripped
-- login lock then refused the signed-in owner's password change, account
-- deletion, email change, token minting and OAuth approval too.
ALTER TABLE "User" ADD COLUMN "failedReauthAttempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "User" ADD COLUMN "reauthLockedUntil" TIMESTAMP(3);
