import type { Prisma } from "@campaignos/database";

/**
 * Locks the token owner's User row (FOR SHARE) and answers whether it is
 * still the account a mint authenticated against: live, unbanned, and with
 * the sessionsValidFrom the caller saw.
 *
 * FOR SHARE rather than FOR UPDATE: two mints for one owner need not
 * serialize against each other, only against a writer of the row — a
 * password reset or ban, which bump sessionsValidFrom (taking the row lock)
 * before revoking the owner's tokens. Whichever takes the row first wins:
 * a bump already committed is seen here and refuses the mint; a mint holding
 * the lock makes the bump wait, so the revocation after it sees the token.
 */
export async function lockOwnerIfCurrent(
  tx: Prisma.TransactionClient,
  userId: string,
  expectedSessionsValidFrom: Date,
): Promise<boolean> {
  const [owner] = await tx.$queryRaw<
    {
      sessionsValidFrom: Date;
      bannedAt: Date | null;
      deletedAt: Date | null;
    }[]
  >`SELECT "sessionsValidFrom", "bannedAt", "deletedAt" FROM "User" WHERE "id" = ${userId} FOR SHARE`;

  return (
    !!owner &&
    owner.bannedAt === null &&
    owner.deletedAt === null &&
    owner.sessionsValidFrom.getTime() === expectedSessionsValidFrom.getTime()
  );
}
