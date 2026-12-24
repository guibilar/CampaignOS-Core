-- AlterTable
ALTER TABLE "Campaign" ADD COLUMN     "disabledWindows" TEXT[] DEFAULT ARRAY[]::TEXT[];
