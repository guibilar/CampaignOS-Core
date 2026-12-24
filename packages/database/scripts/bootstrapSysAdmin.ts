import { genSaltSync, hashSync } from "bcrypt-ts";
import { AdminAuditEntry, User, UserRole } from "@campaignos/domain";

import { prisma } from "../src/client";
import { hashEmailForLookup } from "../src/crypto/emailCrypto";
import { PrismaUserRepository } from "../src/repositories/auth/PrismaUserRepository";
import { UserMapper } from "../src/repositories/auth/UserMapper";
import { writeAdminAuditEntry } from "../src/repositories/adminAudit/adminAuditRow";

/**
 * The PROMOTE_TO_SYSADMIN record for a bootstrap. actorUserId is null — no
 * account performed this; whoever could run the script against the database
 * did — and the metadata says which path ran, since a forced re-run that
 * rotates a live admin's password is the one worth noticing later.
 */
function bootstrapAuditEntry(
  user: User,
  details: { created: boolean; forced: boolean },
): AdminAuditEntry {
  return AdminAuditEntry.create({
    actorUserId: null,
    action: "PROMOTE_TO_SYSADMIN",
    targetUserId: user.Id,
    metadata: { source: "bootstrap:admin", ...details },
  });
}

function requiredEnv(name: string): string {
  const value = process.env[name];

  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value;
}

/**
 * Bootstrap for the very first SysAdmin — deliberately separate from
 * prisma/seed.ts, which wipes and recreates demo data on every run.
 *
 * Safe to wire into an automated deploy step (see the `bootstrap` service
 * in docker-compose.yml): by default this skips entirely — no-op, exit 0
 * — the moment any SYSADMIN already exists, so a redeploy can never
 * silently reset a live admin's password back to whatever ADMIN_PASSWORD
 * happens to be sitting in the deploy env.
 *
 * To deliberately rotate the bootstrap admin's password or un-ban them by
 * hand, set BOOTSTRAP_ADMIN_FORCE=true to bypass the skip:
 *
 *   ADMIN_EMAIL=... ADMIN_PASSWORD=... pnpm --filter @campaignos/database bootstrap:admin
 *   BOOTSTRAP_ADMIN_FORCE=true ADMIN_EMAIL=... ADMIN_PASSWORD=... pnpm --filter @campaignos/database bootstrap:admin
 */
async function main(): Promise<void> {
  const email = User.normalizeEmail(requiredEnv("ADMIN_EMAIL"));
  const password = requiredEnv("ADMIN_PASSWORD");
  const force = process.env.BOOTSTRAP_ADMIN_FORCE === "true";

  User.validatePlainPassword(password);

  if (!force) {
    const anySysAdmin = await prisma.user.findFirst({
      // Only an admin who can actually sign in makes bootstrap unnecessary;
      // a deleted or banned one is exactly the lockout this script recovers.
      where: { role: "SYSADMIN", deletedAt: null, bannedAt: null },
      select: { id: true },
    });
    if (anySysAdmin) {
      console.log("A SysAdmin already exists — skipping bootstrap.");
      return;
    }
  }

  const hashedPassword = hashSync(password, genSaltSync(10));

  const userRepository = new PrismaUserRepository();
  // `email` holds AES-256-GCM ciphertext (see UserMapper/emailCrypto.ts),
  // which never repeats even for the same address twice — the lookup has
  // to go through emailHash, the deterministic column, the same as
  // PrismaUserRepository.findByEmail.
  const existing = await prisma.user.findUnique({
    where: { emailHash: hashEmailForLookup(email) },
  });

  if (existing) {
    // Rehydrated through the mapper rather than by listing props by hand.
    // A hand-written rehydrate here silently drops any column added later
    // — and this file is outside tsconfig's `include`, so `pnpm build`
    // would never catch it; the failure would only appear the next time
    // someone ran the bootstrap against a live database.
    const user = UserMapper.toDomain(existing);

    // Promoting a deleted account would produce a SysAdmin that can never
    // sign in (resolveSessionUser rejects deleted users), which is a
    // confusing way to fail. Say so instead.
    if (user.isDeleted()) {
      throw new Error(
        `User "${email}" has been deleted and cannot be made SysAdmin.`,
      );
    }

    // changePassword also bumps sessionsValidFrom, so rotating the password
    // ends any session issued before this run.
    user.changePassword(hashedPassword);
    user.promoteToSysAdmin();
    // Both no-ops unless the account is actually banned or locked out —
    // this script is the documented way to hand-recover an admin.
    user.unban();
    user.clearFailedLogins();

    // The change and its audit row commit together, like every other
    // promotion: a SysAdmin minted from the command line used to leave no
    // trace in the log at all.
    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.Id.toString() },
        data: UserMapper.toPersistence(user),
      });
      await writeAdminAuditEntry(
        tx,
        bootstrapAuditEntry(user, { created: false, forced: force }),
      );
    });
    console.log(`Updated existing user "${email}" to SysAdmin.`);
  } else {
    const user = User.create({
      email,
      password: hashedPassword,
      campaignOsNumber: await generateUniqueCampaignOsNumber(userRepository),
      role: UserRole.SYSADMIN,
    });
    await prisma.$transaction(async (tx) => {
      await tx.user.create({ data: UserMapper.toPersistence(user) });
      await writeAdminAuditEntry(
        tx,
        bootstrapAuditEntry(user, { created: true, forced: force }),
      );
    });
    console.log(`Created SysAdmin "${email}".`);
  }
}

/**
 * Same generate-check-retry shape as
 * AuthenticationService.generateUniqueCampaignOsNumber — this script is the
 * other place that actually persists a freshly created User, so it can't
 * rely on User.create's unchecked internal default the way a unit test can.
 */
async function generateUniqueCampaignOsNumber(
  userRepository: PrismaUserRepository,
): Promise<string> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const candidate = User.generateCampaignOsNumber();

    if (!(await userRepository.existsByCampaignOsNumber(candidate))) {
      return candidate;
    }
  }

  throw new Error(
    "Could not generate a unique CampaignOS number after multiple attempts.",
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
