-- A campaign+email pair may have at most one live PENDING invite. This backs
-- the "resend" semantics in CampaignInviteService (reissue the existing
-- PENDING row instead of creating a duplicate) against races, the same way
-- migration 20260716120000_campaign_member_single_owner backs the
-- single-OWNER rule. Prisma's declarative @@unique can't express a WHERE
-- clause, hence the hand-written index.
CREATE UNIQUE INDEX "CampaignInvite_campaignId_email_pending_key"
  ON "CampaignInvite"("campaignId", "email")
  WHERE "status" = 'PENDING'::"CampaignInviteStatus";
