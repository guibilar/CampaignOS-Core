import type { PrismaClient } from "../src/generated/prisma/client";

/**
 * Deletes a previous seed run's campaign: the one with this name that a seed
 * account owns.
 *
 * Matching on the name alone was safe only while campaign names were unique
 * (migration 20260803120000_drop_campaign_name_unique ended that), and the
 * seed is sometimes run against a shared database. A real campaign that
 * happened to be called "The Saltmere Ledger (seed)" was deleted along with
 * everything in it. Requiring a seed account as its OWNER confines the reset
 * to campaigns the seed itself created.
 */
export async function deleteSeedCampaigns(
  db: Pick<PrismaClient, "campaign">,
  name: string,
  seedOwnerEmailHashes: string[],
): Promise<number> {
  const { count } = await db.campaign.deleteMany({
    where: {
      name,
      members: {
        some: {
          role: "OWNER",
          user: { emailHash: { in: seedOwnerEmailHashes } },
        },
      },
    },
  });
  return count;
}

/**
 * Deletes the seed's own user accounts — but only once nothing outside the
 * seed's campaigns still hangs off them.
 *
 * The seed password is public, so a seed account can be signed into and used
 * to create real data: a scenario, a renamed copy, a membership in someone
 * else's campaign. Deleting the user then cascades its memberships away
 * (leaving a campaign it owned with no owner at all) and its authored notes
 * with them. So this runs after deleteSeedCampaigns and refuses, naming the
 * account, while any membership or note remains; the operator removes that
 * data deliberately, rather than a re-seed doing it silently.
 */
export async function deleteSeedUsers(
  db: Pick<PrismaClient, "user" | "campaignMember" | "note">,
  emailHashes: string[],
): Promise<number> {
  const users = await db.user.findMany({
    where: { emailHash: { in: emailHashes } },
    select: { id: true, displayName: true },
  });
  if (users.length === 0) {
    return 0;
  }
  const ids = users.map((user) => user.id);

  const [memberships, notes] = await Promise.all([
    db.campaignMember.findMany({
      where: { userId: { in: ids } },
      select: { userId: true },
    }),
    db.note.findMany({
      where: { authorId: { in: ids } },
      select: { authorId: true },
    }),
  ]);
  const stillInUse = new Set([
    ...memberships.map((row) => row.userId),
    ...notes.map((row) => row.authorId),
  ]);
  if (stillInUse.size > 0) {
    const names = users
      .filter((user) => stillInUse.has(user.id))
      .map((user) => user.displayName)
      .join(", ");
    throw new Error(
      `Refusing to reset seed account(s) ${names}: they still belong to or ` +
        "wrote notes in campaigns the seed didn't create. Remove that data " +
        "(or those accounts) first, then re-run the seed.",
    );
  }

  const { count } = await db.user.deleteMany({ where: { id: { in: ids } } });
  return count;
}
