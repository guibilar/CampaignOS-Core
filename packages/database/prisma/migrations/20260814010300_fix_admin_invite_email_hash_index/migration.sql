-- Realigns AdminInvite's plain index with what the schema has declared since
-- emails were encrypted at rest.
--
-- 20260726161200_add_admin_invite created AdminInvite_email_idx on `email`.
-- 20260808010000_encrypt_email_at_rest then turned that column into AES-256-GCM
-- ciphertext and added `emailHash` (a deterministic HMAC) as the thing lookups
-- key on, and the model's @@index moved with it -- but no migration ever
-- carried the index across. So the database has been indexing the ciphertext,
-- which no query can ever use, while findPendingByEmail's actual predicate on
-- emailHash has had no plain index behind it at all.
--
-- Split out from the audio-track migration that surfaced it: `prisma migrate
-- dev` folds outstanding drift into whatever migration is being generated, so
-- left unfixed this would keep attaching itself to unrelated changes.
--
-- Note this is the *plain* index only. The partial unique index that enforces
-- one live PENDING invite per address was correctly carried over already, by
-- 20260808020000_enforce_email_hash_uniqueness.

-- DropIndex
DROP INDEX IF EXISTS "AdminInvite_email_idx";

-- CreateIndex
CREATE INDEX IF NOT EXISTS "AdminInvite_emailHash_idx" ON "AdminInvite"("emailHash");
