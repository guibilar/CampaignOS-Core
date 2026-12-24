-- AlterTable
ALTER TABLE "Campaign" ADD COLUMN     "combatTurnSeconds" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "CampaignTimer" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'STOPWATCH',
    "state" TEXT NOT NULL DEFAULT 'IDLE',
    "durationSeconds" INTEGER,
    "elapsedSeconds" INTEGER NOT NULL DEFAULT 0,
    "startedAt" TIMESTAMP(3),
    "roundNumber" INTEGER NOT NULL DEFAULT 1,
    "visibleToPlayers" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CampaignTimer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CampaignTimer_campaignId_idx" ON "CampaignTimer"("campaignId");

-- A campaign may have at most one ROUND timer. Hand-written rather than a
-- Prisma @@unique because the constraint only applies to that one mode, and
-- @@unique cannot express a WHERE clause (same reason as
-- 20260716120000_campaign_member_single_owner's single-OWNER index). This is
-- what lets the Combat window resolve "the" turn clock for a campaign without
-- a pointer column, and what stops a second one being created behind a
-- concurrent request's back.
CREATE UNIQUE INDEX "CampaignTimer_campaignId_round_key" ON "CampaignTimer"("campaignId") WHERE "mode" = 'ROUND';

-- AddForeignKey
ALTER TABLE "CampaignTimer" ADD CONSTRAINT "CampaignTimer_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;
