-- Maps, markers and territories gain a visibility. Every existing row stays
-- PUBLIC, which is what all of them were before this column existed.
CREATE TYPE "MapVisibility" AS ENUM ('PUBLIC', 'STORYTELLER');

ALTER TABLE "Map" ADD COLUMN "visibility" "MapVisibility" NOT NULL DEFAULT 'PUBLIC';
ALTER TABLE "Marker" ADD COLUMN "visibility" "MapVisibility" NOT NULL DEFAULT 'PUBLIC';
ALTER TABLE "Territory" ADD COLUMN "visibility" "MapVisibility" NOT NULL DEFAULT 'PUBLIC';
