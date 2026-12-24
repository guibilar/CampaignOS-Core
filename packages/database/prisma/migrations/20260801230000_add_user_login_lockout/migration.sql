-- The durable half of the brute-force defense. The in-process rate limiter
-- absorbs bursts but loses its counters on restart; these columns survive a
-- deploy, which is what actually stops a sustained attack on one account.
ALTER TABLE "User" ADD COLUMN "failedLoginAttempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "User" ADD COLUMN "lockedUntil" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN "lastLoginAt" TIMESTAMP(3);
