-- PARTY is the level every existing message was sent at, so the column
-- default backfills them correctly with no data migration.
CREATE TYPE "ChatMessageVisibility" AS ENUM ('PARTY', 'STORYTELLER', 'WHISPER');

ALTER TABLE "ChatMessage" ADD COLUMN "visibility" "ChatMessageVisibility" NOT NULL DEFAULT 'PARTY';

-- Who a WHISPER was addressed to, resolved when it was sent. Both cascades:
-- the row is meaningless without either side.
CREATE TABLE "ChatMessageRecipient" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatMessageRecipient_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ChatMessageRecipient_messageId_userId_key" ON "ChatMessageRecipient"("messageId", "userId");

CREATE INDEX "ChatMessageRecipient_messageId_idx" ON "ChatMessageRecipient"("messageId");

-- Serves "whispers addressed to me", which the feed filter asks on every page
-- rather than once.
CREATE INDEX "ChatMessageRecipient_userId_idx" ON "ChatMessageRecipient"("userId");

ALTER TABLE "ChatMessageRecipient" ADD CONSTRAINT "ChatMessageRecipient_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "ChatMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ChatMessageRecipient" ADD CONSTRAINT "ChatMessageRecipient_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
