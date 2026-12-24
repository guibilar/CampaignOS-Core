-- Party chat: one row per message posted in a campaign.
CREATE TABLE "ChatMessage" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "authorUserId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatMessage_pkey" PRIMARY KEY ("id")
);

-- Covers the newest-first feed and its (createdAt, id) tuple cursor. The id
-- column is part of the index so the tiebreak comparison stays an index scan
-- rather than falling back to a sort — chat messages routinely share a
-- millisecond, and a createdAt-only cursor drops the ties.
CREATE INDEX "ChatMessage_campaignId_createdAt_id_idx" ON "ChatMessage"("campaignId", "createdAt", "id");

ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Cascade rather than SetNull: an authorless message is an anonymous quote in
-- a chat log, which is worse than no quote. Removing a user removes what they
-- said.
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
