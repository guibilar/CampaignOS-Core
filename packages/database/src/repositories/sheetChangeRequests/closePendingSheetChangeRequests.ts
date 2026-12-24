import type { Prisma } from "../../generated/prisma/client";

/**
 * Closes the PENDING sheet change requests matching `where`, as part of the
 * caller's transaction.
 *
 * A pending request locks its entity's sheet against every direct write
 * (EntityService.assertSheetUnlocked) and blocks any other player's submit.
 * So when the requester loses the right to propose for that character — they
 * left or were removed, stopped being its owner, were moved off PLAYER, their
 * account was deleted, or the character itself was — leaving the request
 * PENDING froze the sheet for everyone until a reviewer noticed and rejected
 * it, and invited a reviewer to approve a proposal nobody could still make.
 *
 * Closed as REJECTED with no reviewer: a decision the system made, not a
 * person, and the status the client already knows how to show.
 */
export async function closePendingSheetChangeRequests(
  tx: Prisma.TransactionClient,
  where: Prisma.SheetChangeRequestWhereInput,
): Promise<number> {
  const now = new Date();
  const { count } = await tx.sheetChangeRequest.updateMany({
    where: { ...where, status: "PENDING" },
    data: {
      status: "REJECTED",
      reviewerUserId: null,
      reviewedAt: now,
      updatedAt: now,
    },
  });

  return count;
}
