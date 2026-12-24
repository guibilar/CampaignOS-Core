-- CreateTable
CREATE TABLE "SoundscapeChannel" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "trackId" TEXT,
    "videoId" TEXT,
    "label" TEXT NOT NULL,
    "mixVolume" DOUBLE PRECISION NOT NULL DEFAULT 1,
    "loop" BOOLEAN NOT NULL DEFAULT false,
    "state" TEXT NOT NULL DEFAULT 'PAUSED',
    "offsetSeconds" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "startedAt" TIMESTAMP(3),
    "durationSeconds" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SoundscapeChannel_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SoundscapeChannel_campaignId_idx" ON "SoundscapeChannel"("campaignId");

-- CreateIndex
CREATE INDEX "SoundscapeChannel_trackId_idx" ON "SoundscapeChannel"("trackId");

-- AddForeignKey
ALTER TABLE "SoundscapeChannel" ADD CONSTRAINT "SoundscapeChannel_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SoundscapeChannel" ADD CONSTRAINT "SoundscapeChannel_trackId_fkey" FOREIGN KEY ("trackId") REFERENCES "AudioTrack"("id") ON DELETE CASCADE ON UPDATE CASCADE;
