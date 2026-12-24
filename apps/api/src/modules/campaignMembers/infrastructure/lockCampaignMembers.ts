import { Prisma } from "@campaignos/database";
import { ValidationError } from "@campaignos/domain";

/**
 * Holds the membership rows of `userIds` for the rest of `tx`, refusing the
 * write when any of them is no longer a member.
 *
 * The services check membership on a read taken before their write, and a
 * member removal committing in between used to leave the write naming
 * someone who had just left — a handout still addressed to them, a re-invite
 * later restoring their access. FOR SHARE closes the window from both sides:
 * a removal that has already deleted the row makes this find nothing, and one
 * that comes after waits for this transaction and then clears what it wrote
 * (PrismaCampaignMemberRepository.delete removes the recipients after the
 * member row, inside the same transaction).
 */
export async function lockCampaignMembers(
  tx: Prisma.TransactionClient,
  campaignId: string,
  userIds: readonly string[],
  message: string,
): Promise<void> {
  const wanted = [...new Set(userIds)];
  if (wanted.length === 0) {
    return;
  }

  const rows = await tx.$queryRaw<{ userId: string }[]>`
    SELECT "userId" FROM "CampaignMember"
    WHERE "campaignId" = ${campaignId}
      AND "userId" IN (${Prisma.join(wanted)})
    FOR SHARE`;

  if (new Set(rows.map((row) => row.userId)).size !== wanted.length) {
    throw new ValidationError(message);
  }
}
