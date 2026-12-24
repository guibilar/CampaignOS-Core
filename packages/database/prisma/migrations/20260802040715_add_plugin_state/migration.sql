-- CreateTable
CREATE TABLE "PluginState" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "pluginId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PluginState_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PluginState_campaignId_idx" ON "PluginState"("campaignId");

-- CreateIndex
CREATE UNIQUE INDEX "PluginState_campaignId_pluginId_key_key" ON "PluginState"("campaignId", "pluginId", "key");

-- AddForeignKey
ALTER TABLE "PluginState" ADD CONSTRAINT "PluginState_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;
