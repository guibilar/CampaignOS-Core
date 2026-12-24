-- Phase 1 of switching CampaignInvite from email-addressed to
-- user-addressed (see migration 20260808040000_campaign_invite_by_user and
-- packages/database/scripts/backfillCampaignInviteUsers.ts). Nullable for
-- now: existing rows only carry an email, and matching that email to a
-- User row requires computing the same keyed HMAC lookup hash the
-- application uses (see emailCrypto.ts) — not something plain SQL can
-- reproduce — so the backfill script has to run first.
ALTER TABLE "CampaignInvite" ADD COLUMN "invitedUserId" TEXT;

ALTER TABLE "CampaignInvite" ADD CONSTRAINT "CampaignInvite_invitedUserId_fkey"
    FOREIGN KEY ("invitedUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "CampaignInvite_invitedUserId_idx" ON "CampaignInvite"("invitedUserId");
