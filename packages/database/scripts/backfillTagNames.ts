import { prisma } from "../src/client";
import { renormalizeTagNames } from "../src/maintenance/renormalizeTagNames";

/**
 * Re-normalizes stored Tag names to the current `Tag.normalize` rule and
 * merges the collisions that produces — see renormalizeTagNames.ts for the
 * rules and for why this is TypeScript rather than a SQL migration.
 *
 * Chained after `prisma migrate deploy` by the `migrate:deploy` script, so
 * every deploy path (docker-compose's `migrate` service included) runs it.
 * Runs under tsconfig.source-deps.json so `@campaignos/domain` resolves from
 * source — `migrate:deploy` runs before any workspace build on a clean
 * checkout. Idempotent and cheap once the data is clean, so running it on
 * every deploy is harmless; it can also be run on its own with
 * `pnpm --filter @campaignos/database run backfill:tag-names`.
 *
 * Never fails the deploy over a campaign's data: a campaign whose fix fails
 * is rolled back, logged as a warning, and retried on the next run (exit 0).
 * Only an error outside the per-campaign loop (the database unreachable, say)
 * exits non-zero.
 */
async function main(): Promise<void> {
  const report = await renormalizeTagNames(prisma);
  console.log(
    `Tag names: ${report.renamed} renamed, ${report.merged} merged, ` +
      `${report.deletedEmpty} empty deleted; links ${report.linksMoved} moved, ` +
      `${report.linksDropped} dropped as duplicates.`,
  );
  if (report.failedCampaigns.length > 0) {
    console.warn(
      `WARNING: tag-name backfill skipped ${report.failedCampaigns.length} ` +
        `campaign(s); they are left as stored and retried on the next deploy.`,
    );
    for (const { campaignId, error } of report.failedCampaigns) {
      console.warn(`  campaign ${campaignId}: ${error}`);
    }
  }
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
