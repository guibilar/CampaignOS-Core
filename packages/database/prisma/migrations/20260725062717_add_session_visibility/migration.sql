-- CreateEnum
CREATE TYPE "SessionVisibility" AS ENUM ('PUBLIC', 'PRIVATE');

-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "visibility" "SessionVisibility" NOT NULL DEFAULT 'PUBLIC';
