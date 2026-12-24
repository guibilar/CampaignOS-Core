-- CreateEnum
CREATE TYPE "EventVisibility" AS ENUM ('PUBLIC', 'STORYTELLER');

-- AlterTable
-- Existing events were readable by every campaign member, so they backfill to
-- PUBLIC via the column default — this must not narrow anything already written.
ALTER TABLE "Event" ADD COLUMN     "visibility" "EventVisibility" NOT NULL DEFAULT 'PUBLIC';
