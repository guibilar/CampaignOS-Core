import { User } from "@campaignos/domain";

import { prisma } from "../src/client";
import { encryptEmail, hashEmailForLookup } from "../src/crypto/emailCrypto";

const BATCH_SIZE = 500;

/**
 * Phase 2 of encrypting email at rest (see migration
 * 20260808010000_add_email_hash_columns and packages/database/src/crypto/
 * emailCrypto.ts). Every existing `User`/`AdminInvite` row still holds a
 * plaintext `email` and a NULL `emailHash` at this point — this script
 * re-encrypts each one in place and computes its lookup hash, so migration
 * 20260808020000_enforce_email_hash_uniqueness can safely require
 * `emailHash` to be set on every row.
 *
 * Raw SQL rather than the typed Prisma Client on purpose: schema.prisma
 * declares `emailHash` as a required column (the shape it has once both
 * migrations are applied), so the generated client has no way to express
 * "still NULL" as a filter — that state only exists transiently, between
 * the two migrations, which is exactly when this script runs.
 *
 * Safe to run more than once: a row that already has `emailHash` set is
 * skipped by the `WHERE "emailHash" IS NULL` filter below, and a row is
 * only ever updated by setting `email` and `emailHash` together in the same
 * statement — there is no state where a retry could find an
 * already-re-encrypted `email` value and treat it as plaintext.
 */
async function backfillTable(table: "User" | "AdminInvite"): Promise<void> {
  let migrated = 0;

  for (;;) {
    const batch = await prisma.$queryRawUnsafe<{ id: string; email: string }[]>(
      `SELECT "id", "email" FROM "${table}" WHERE "emailHash" IS NULL LIMIT ${BATCH_SIZE}`,
    );

    if (batch.length === 0) {
      break;
    }

    for (const row of batch) {
      const normalized = User.normalizeEmail(row.email);

      await prisma.$executeRawUnsafe(
        `UPDATE "${table}" SET "email" = $1, "emailHash" = $2 WHERE "id" = $3`,
        encryptEmail(normalized),
        hashEmailForLookup(normalized),
        row.id,
      );
    }

    migrated += batch.length;
    console.log(`${table}: encrypted ${migrated} row(s) so far...`);
  }

  console.log(`${table}: done, ${migrated} row(s) encrypted.`);
}

async function main(): Promise<void> {
  await backfillTable("User");
  await backfillTable("AdminInvite");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
