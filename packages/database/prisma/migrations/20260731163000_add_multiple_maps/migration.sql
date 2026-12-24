-- CreateTable
CREATE TABLE "Map" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "imageUrl" TEXT,
    "imageFileName" TEXT,
    "imageMimeType" TEXT,
    "imageSizeBytes" INTEGER,
    "imageWidth" INTEGER,
    "imageHeight" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Map_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Map_campaignId_idx" ON "Map"("campaignId");

-- AddForeignKey
ALTER TABLE "Map" ADD CONSTRAINT "Map_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Data migration: every campaign gets one auto-created "Main Map" so its
-- existing markers/territories/map image (all previously campaign-scoped,
-- not map-scoped) have somewhere to land. Copies the old MapImage row's
-- fields onto it when one exists.
INSERT INTO "Map" ("id", "campaignId", "name", "imageUrl", "imageFileName", "imageMimeType", "imageSizeBytes", "imageWidth", "imageHeight", "createdAt", "updatedAt")
SELECT
    gen_random_uuid(),
    c."id",
    'Main Map',
    mi."url",
    mi."fileName",
    mi."mimeType",
    mi."sizeBytes",
    mi."width",
    mi."height",
    now(),
    now()
FROM "Campaign" c
LEFT JOIN "MapImage" mi ON mi."campaignId" = c."id";

-- AlterTable: add mapId nullable first so existing rows can be backfilled
ALTER TABLE "Marker" ADD COLUMN "mapId" TEXT;
ALTER TABLE "Territory" ADD COLUMN "mapId" TEXT;

UPDATE "Marker" m
SET "mapId" = map."id"
FROM "Map" map
WHERE map."campaignId" = m."campaignId";

UPDATE "Territory" t
SET "mapId" = map."id"
FROM "Map" map
WHERE map."campaignId" = t."campaignId";

-- Every campaign got exactly one Map above, so every Marker/Territory now
-- has a mapId — safe to require it going forward.
ALTER TABLE "Marker" ALTER COLUMN "mapId" SET NOT NULL;
ALTER TABLE "Territory" ALTER COLUMN "mapId" SET NOT NULL;

-- CreateIndex
CREATE INDEX "Marker_mapId_idx" ON "Marker"("mapId");
CREATE INDEX "Territory_mapId_idx" ON "Territory"("mapId");

-- AddForeignKey
ALTER TABLE "Marker" ADD CONSTRAINT "Marker_mapId_fkey" FOREIGN KEY ("mapId") REFERENCES "Map"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Territory" ADD CONSTRAINT "Territory_mapId_fkey" FOREIGN KEY ("mapId") REFERENCES "Map"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- DropForeignKey
ALTER TABLE "MapImage" DROP CONSTRAINT "MapImage_campaignId_fkey";

-- DropTable
DROP TABLE "MapImage";
