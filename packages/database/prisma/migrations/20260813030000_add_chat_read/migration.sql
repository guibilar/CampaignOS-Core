-- Where each member has read up to in a campaign's chat. One cursor per
-- (campaign, user), not a row per message read: the feed is totally ordered,
-- so a single position answers "what is new for me" exactly.
CREATE TABLE "ChatRead" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    -- The encoded `<iso>|<id>` cursor of the newest message this member has
    -- seen. Read whole, compared in the domain, written back — nothing
    -- queries it by range, so it stays one column.
    "cursor" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChatRead_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ChatRead_campaignId_userId_key" ON "ChatRead"("campaignId", "userId");

CREATE INDEX "ChatRead_userId_idx" ON "ChatRead"("userId");

ALTER TABLE "ChatRead" ADD CONSTRAINT "ChatRead_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ChatRead" ADD CONSTRAINT "ChatRead_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
