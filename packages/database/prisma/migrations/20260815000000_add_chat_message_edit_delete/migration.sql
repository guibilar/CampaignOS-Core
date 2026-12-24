-- AlterTable
ALTER TABLE "ChatMessage" ADD COLUMN     "editedAt" TIMESTAMP(3),
ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "revisedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "ChatMessage_campaignId_revisedAt_idx" ON "ChatMessage"("campaignId", "revisedAt");
