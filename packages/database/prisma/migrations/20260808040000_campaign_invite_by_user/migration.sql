-- Phase 3 of switching CampaignInvite from email-addressed to
-- user-addressed — see migrations 20260808030000_add_campaign_invite_
-- invited_user and packages/database/scripts/backfillCampaignInviteUsers.ts,
-- which must have already run (every row either matched an existing User
-- and got invitedUserId set, or was deleted for matching none) before this
-- applies. SET NOT NULL below fails outright on any row the backfill hasn't
-- reached yet, which is the intended guardrail rather than a bug — see
-- docker-compose.yml's `migrate` service for the documented sequence an
-- upgrade with existing data has to follow.
ALTER TABLE "CampaignInvite" ALTER COLUMN "invitedUserId" SET NOT NULL;

-- Replaces the email-keyed partial unique index from migration
-- 20260726023600_campaign_invite_pending_unique — same "one live PENDING
-- invite per campaign+target" rule, now keyed on the account instead of an
-- address that account may no longer even use.
DROP INDEX "CampaignInvite_campaignId_email_pending_key";
CREATE UNIQUE INDEX "CampaignInvite_campaignId_invitedUserId_pending_key"
  ON "CampaignInvite"("campaignId", "invitedUserId")
  WHERE "status" = 'PENDING'::"CampaignInviteStatus";

DROP INDEX "CampaignInvite_email_idx";
ALTER TABLE "CampaignInvite" DROP COLUMN "email";
