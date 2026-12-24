-- CreateTable
CREATE TABLE "Counter" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "filled" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Counter_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CounterStep" (
    "id" TEXT NOT NULL,
    "counterId" TEXT NOT NULL,
    "index" INTEGER NOT NULL,
    "description" TEXT,

    CONSTRAINT "CounterStep_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Counter_campaignId_idx" ON "Counter"("campaignId");

-- CreateIndex
CREATE INDEX "CounterStep_counterId_idx" ON "CounterStep"("counterId");

-- CreateIndex
CREATE UNIQUE INDEX "CounterStep_counterId_index_key" ON "CounterStep"("counterId", "index");

-- AddForeignKey
ALTER TABLE "Counter" ADD CONSTRAINT "Counter_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CounterStep" ADD CONSTRAINT "CounterStep_counterId_fkey" FOREIGN KEY ("counterId") REFERENCES "Counter"("id") ON DELETE CASCADE ON UPDATE CASCADE;
