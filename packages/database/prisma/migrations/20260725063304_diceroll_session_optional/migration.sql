-- DropForeignKey
ALTER TABLE "DiceRoll" DROP CONSTRAINT "DiceRoll_sessionId_fkey";

-- AlterTable
ALTER TABLE "DiceRoll" ALTER COLUMN "sessionId" DROP NOT NULL;

-- AddForeignKey
ALTER TABLE "DiceRoll" ADD CONSTRAINT "DiceRoll_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE SET NULL ON UPDATE CASCADE;
