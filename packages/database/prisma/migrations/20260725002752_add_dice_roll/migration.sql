-- CreateTable
CREATE TABLE "DiceRoll" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "rollerUserId" TEXT NOT NULL,
    "entityId" TEXT,
    "label" TEXT,
    "diceSides" INTEGER NOT NULL,
    "diceCount" INTEGER NOT NULL,
    "modifier" INTEGER NOT NULL DEFAULT 0,
    "results" INTEGER[],
    "total" INTEGER NOT NULL,
    "visibility" "Visibility" NOT NULL DEFAULT 'PUBLIC',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DiceRoll_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DiceRoll_sessionId_createdAt_idx" ON "DiceRoll"("sessionId", "createdAt");

-- CreateIndex
CREATE INDEX "DiceRoll_campaignId_idx" ON "DiceRoll"("campaignId");

-- CreateIndex
CREATE INDEX "DiceRoll_entityId_idx" ON "DiceRoll"("entityId");

-- AddForeignKey
ALTER TABLE "DiceRoll" ADD CONSTRAINT "DiceRoll_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DiceRoll" ADD CONSTRAINT "DiceRoll_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DiceRoll" ADD CONSTRAINT "DiceRoll_rollerUserId_fkey" FOREIGN KEY ("rollerUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DiceRoll" ADD CONSTRAINT "DiceRoll_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "Entity"("id") ON DELETE SET NULL ON UPDATE CASCADE;
