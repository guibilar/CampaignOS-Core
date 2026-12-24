import { ValidationError } from "@campaignos/domain";

import type { Prisma } from "../../generated/prisma/client";

export const UNAVAILABLE_OWNER_ACCOUNT_MESSAGE =
  "This account can no longer own a campaign.";

/**
 * Locks `userId`'s row (FOR UPDATE), refuses a deleted, banned or missing
 * account, and writes the row (updatedAt) — for any transaction about to
 * make that account a campaign OWNER.
 *
 * Account deletion refuses while the account owns a campaign, but it counts
 * owned campaigns inside its own transaction, and an OWNER row inserted by a
 * createCampaign committing in between was invisible to that count: the
 * account was deleted and the new campaign left with an owner nobody can
 * sign in as. Taking the lock orders the two. If the deletion holds the row
 * first, this waits, then sees deletedAt and refuses. If this holds it
 * first, the write is what makes the deletion's (serializable) transaction
 * conflict when it reaches the row, so it aborts, re-runs, and sees the new
 * ownership. The same lock-and-write the ownership transfer does for its
 * incoming owner.
 */
export async function claimOwnerAccount(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<void> {
  const [account] = await tx.$queryRaw<
    { deletedAt: Date | null; bannedAt: Date | null }[]
  >`SELECT "deletedAt", "bannedAt" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;

  if (!account || account.deletedAt || account.bannedAt) {
    throw new ValidationError(UNAVAILABLE_OWNER_ACCOUNT_MESSAGE);
  }

  await tx.user.update({
    where: { id: userId },
    data: { updatedAt: new Date() },
  });
}
