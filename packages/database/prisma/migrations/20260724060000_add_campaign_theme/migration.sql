-- CreateTable
CREATE TABLE "CampaignTheme" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "presetKey" TEXT NOT NULL DEFAULT 'default',
    "backgroundImageUrl" TEXT,
    "backgroundImageFileName" TEXT,
    "backgroundImageMimeType" TEXT,
    "backgroundImageSizeBytes" INTEGER,
    "backgroundImageWidth" INTEGER,
    "backgroundImageHeight" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CampaignTheme_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CampaignTheme_campaignId_key" ON "CampaignTheme"("campaignId");

-- AddForeignKey
ALTER TABLE "CampaignTheme" ADD CONSTRAINT "CampaignTheme_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;
