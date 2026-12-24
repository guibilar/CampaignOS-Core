-- Phase 2 (contract) of encrypting email at rest — see migration
-- 20260808010000_add_email_hash_columns and packages/database/scripts/
-- backfillEmailEncryption.ts. Must only run after that backfill has
-- populated `emailHash` on every existing row; SET NOT NULL below fails
-- outright otherwise, which is the intended guardrail rather than a bug —
-- see docker-compose.yml's `migrate` service for the documented sequence
-- an upgrade with existing data has to follow.
ALTER TABLE "User" ALTER COLUMN "emailHash" SET NOT NULL;
CREATE UNIQUE INDEX "User_emailHash_key" ON "User"("emailHash");
-- The plaintext-era uniqueness guarantee. Now redundant with the index
-- above (and, post-backfill, meaningless anyway: `email` holds AES-GCM
-- ciphertext with a random nonce per row, so two encryptions of the same
-- address never collide regardless of a constraint).
DROP INDEX "User_email_key";

ALTER TABLE "AdminInvite" ALTER COLUMN "emailHash" SET NOT NULL;
-- Replaces the plaintext-email partial unique index from migration
-- 20260726161300_admin_invite_pending_unique — same "one live PENDING
-- invite" rule, now keyed on the hash that's actually queryable.
DROP INDEX "AdminInvite_email_pending_key";
CREATE UNIQUE INDEX "AdminInvite_emailHash_pending_key"
  ON "AdminInvite"("emailHash")
  WHERE "status" = 'PENDING'::"AdminInviteStatus";
