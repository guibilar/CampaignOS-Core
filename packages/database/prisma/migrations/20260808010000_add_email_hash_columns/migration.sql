-- Phase 1 of encrypting email at rest (see packages/database/src/crypto/
-- emailCrypto.ts). Adds the lookup-hash columns login/uniqueness will run
-- against once the cutover is complete, without touching `email` itself
-- yet — it still holds plaintext at this point in the rollout.
--
-- Deliberately nullable and unconstrained: a hash can only be computed by
-- the application's crypto module (a keyed HMAC, not something plain SQL
-- can reproduce), so every existing row's `emailHash` starts NULL until
-- packages/database/scripts/backfillEmailEncryption.ts fills it in. That
-- script must run and complete before migration
-- 20260808020000_enforce_email_hash_uniqueness applies SET NOT NULL, or
-- that migration fails outright against any row the backfill hasn't
-- reached yet — the intended guardrail, not a bug. On a fresh database
-- (nothing to backfill) both migrations apply back to back with nothing in
-- between and just work; upgrading a database with existing rows needs the
-- backfill run manually first — see docker-compose.yml's `migrate` service
-- for the documented sequence.
ALTER TABLE "User" ADD COLUMN "emailHash" TEXT;
ALTER TABLE "AdminInvite" ADD COLUMN "emailHash" TEXT;
