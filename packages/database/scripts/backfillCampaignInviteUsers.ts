import { User } from "@campaignos/domain";

import { prisma } from "../src/client";
import { hashEmailForLookup } from "../src/crypto/emailCrypto";

const BATCH_SIZE = 500;

/**
 * Phase 2 of switching CampaignInvite from email-addressed to
 * user-addressed (see migration 20260808030000_add_campaign_invite_invited_
 * user and migration 20260808040000_campaign_invite_by_user, which requires
 * every row's invitedUserId to already be set). For each existing invite,
 * matches its stored email to a real User via the same lookup hash
 * findByEmail uses, and points the row at that account.
 *
 * An invite whose email matches no account is deleted rather than
 * preserved: the whole point of this migration is that a CampaignInvite can
 * only ever target someone who already has one, so there is no valid
 * invitedUserId to give a row addressed to nobody — and an unmatched invite
 * was already unacceptable under the old model too (accepting required an
 * account with that exact email to exist).
 *
 * Raw SQL rather than the typed Prisma Client: schema.prisma no longer
 * declares an `email` column on CampaignInvite once migration
 * 20260808040000 lands, so the generated client has no way to read the
 * column this script needs — see backfillEmailEncryption.ts for the same
 * reasoning.
 *
 * Safe to run more than once: a row is only ever touched by setting
 * invitedUserId (matched) or deleting it (unmatched), and the
 * `invitedUserId IS NULL` filter means an already-processed row is never
 * revisited.
 */
async function main(): Promise<void> {
  let matched = 0;
  let deleted = 0;

  for (;;) {
    const batch = await prisma.$queryRawUnsafe<{ id: string; email: string }[]>(
      `SELECT "id", "email" FROM "CampaignInvite" WHERE "invitedUserId" IS NULL LIMIT ${BATCH_SIZE}`,
    );

    if (batch.length === 0) {
      break;
    }

    for (const row of batch) {
      const normalized = User.normalizeEmail(row.email);
      const emailHash = hashEmailForLookup(normalized);

      const user = await prisma.$queryRawUnsafe<{ id: string }[]>(
        `SELECT "id" FROM "User" WHERE "emailHash" = $1 LIMIT 1`,
        emailHash,
      );

      if (user.length > 0) {
        await prisma.$executeRawUnsafe(
          `UPDATE "CampaignInvite" SET "invitedUserId" = $1 WHERE "id" = $2`,
          user[0].id,
          row.id,
        );
        matched += 1;
      } else {
        await prisma.$executeRawUnsafe(
          `DELETE FROM "CampaignInvite" WHERE "id" = $1`,
          row.id,
        );
        deleted += 1;
      }
    }

    console.log(
      `CampaignInvite: ${matched} matched, ${deleted} deleted so far...`,
    );
  }

  console.log(
    `CampaignInvite: done — ${matched} matched, ${deleted} deleted (no matching account).`,
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
