-- A shareable, non-email identifier for adding a user to a campaign (see
-- CampaignInvite). Backfilled here rather than by a separate script: unlike
-- email encryption, generating this needs no key material or app code, so
-- the whole expand/backfill/contract can live in one migration, the same
-- shape as the displayName backfill.
ALTER TABLE "User" ADD COLUMN "campaignOsNumber" TEXT;

-- Randomly drawn per row (not derived from id/createdAt), so a number
-- assigned here reads no differently from one AuthenticationService.register
-- generates post-migration — nothing about it should hint at "this account
-- predates the feature". Collisions are checked against the whole table on
-- every draw and retried; astronomically unlikely at 10^9 codes and any
-- realistic user count, but the loop makes correctness independent of that.
DO $$
DECLARE
  target_user RECORD;
  candidate TEXT;
BEGIN
  FOR target_user IN SELECT "id" FROM "User" WHERE "campaignOsNumber" IS NULL LOOP
    LOOP
      candidate := LPAD(FLOOR(RANDOM() * 1000000000)::TEXT, 9, '0');
      EXIT WHEN NOT EXISTS (
        SELECT 1 FROM "User" WHERE "campaignOsNumber" = candidate
      );
    END LOOP;

    UPDATE "User" SET "campaignOsNumber" = candidate WHERE "id" = target_user."id";
  END LOOP;
END $$;

ALTER TABLE "User" ALTER COLUMN "campaignOsNumber" SET NOT NULL;

CREATE UNIQUE INDEX "User_campaignOsNumber_key" ON "User"("campaignOsNumber");
