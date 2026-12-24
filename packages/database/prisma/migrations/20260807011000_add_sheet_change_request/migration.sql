-- CreateEnum
CREATE TYPE "SheetChangeRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateTable
CREATE TABLE "SheetChangeRequest" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "requesterUserId" TEXT NOT NULL,
    "proposedExtensionValues" JSONB NOT NULL,
    "status" "SheetChangeRequestStatus" NOT NULL DEFAULT 'PENDING',
    "reviewerUserId" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SheetChangeRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SheetChangeRequest_campaignId_status_idx" ON "SheetChangeRequest"("campaignId", "status");

-- CreateIndex
CREATE INDEX "SheetChangeRequest_entityId_idx" ON "SheetChangeRequest"("entityId");

-- An entity may have at most one live PENDING request. Backs the
-- supersede-in-place semantics in SheetChangeRequestService (a resubmission
-- updates the existing PENDING row instead of stacking a queue) against
-- races, the same way migration 20260726023600_campaign_invite_pending_unique
-- backs the one-live-invite rule. Prisma's declarative @@unique can't
-- express a WHERE clause, hence the hand-written index.
CREATE UNIQUE INDEX "SheetChangeRequest_entityId_pending_key"
  ON "SheetChangeRequest"("entityId")
  WHERE "status" = 'PENDING'::"SheetChangeRequestStatus";

-- AddForeignKey
ALTER TABLE "SheetChangeRequest" ADD CONSTRAINT "SheetChangeRequest_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SheetChangeRequest" ADD CONSTRAINT "SheetChangeRequest_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "Entity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SheetChangeRequest" ADD CONSTRAINT "SheetChangeRequest_requesterUserId_fkey" FOREIGN KEY ("requesterUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SheetChangeRequest" ADD CONSTRAINT "SheetChangeRequest_reviewerUserId_fkey" FOREIGN KEY ("reviewerUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
