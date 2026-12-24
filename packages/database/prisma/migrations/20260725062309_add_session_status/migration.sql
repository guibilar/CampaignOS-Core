-- CreateEnum
CREATE TYPE "SessionStatus" AS ENUM ('NEW', 'IN_PROGRESS', 'PAUSED', 'FINALIZED');

-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "status" "SessionStatus" NOT NULL DEFAULT 'NEW';
