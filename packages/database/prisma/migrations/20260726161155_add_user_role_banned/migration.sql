-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('USER', 'SYSADMIN');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "bannedAt" TIMESTAMP(3),
ADD COLUMN     "role" "UserRole" NOT NULL DEFAULT 'USER';
