import { Tag } from "@campaignos/domain";

import type { PrismaClient } from "../generated/prisma/client";

/**
 * Brings every stored Tag name in line with the current `Tag.normalize`
 * rule, merging the tags that rule now treats as one.
 *
 * Why this exists: `Tag.normalize` moved from trim+lowercase to
 * `normalizeDisplayText` + whitespace-run collapse + lowercase. Rows written
 * under the old rule can differ from what a lookup now computes ("red
 * herring" stored as "red  herring", a decomposed "é", a stray zero-width
 * space), so `findByCampaignAndName` misses them and `addTagToEntity` creates
 * a second tag beside the first; and a name the new rule empties entirely
 * (only a zero-width space) is unusable.
 *
 * Why TypeScript rather than a SQL migration: the rule is not expressible in
 * Postgres exactly. `normalizeDisplayText` drops Unicode format characters
 * (`\p{Cf}`), which no Postgres regex class names; JS `\s` and
 * `toLocaleLowerCase` disagree with Postgres' `[[:space:]]`/`lower()` in
 * locale-dependent ways. A SQL approximation that drifted from the domain
 * rule would leave exactly the misses this fixes. So the rule is imported
 * from the domain itself, and this runs after `prisma migrate deploy` (the
 * `migrate:deploy` script chains `backfill:tag-names`), the same
 * scripts/-plus-package-script path the earlier email/invite backfills use.
 *
 * Per campaign, in one transaction:
 * - a tag whose cleaned name is empty is deleted with its EntityTag links;
 * - tags whose cleaned names collide are merged into the oldest
 *   (createdAt, id): each loser's links are re-pointed to the survivor,
 *   dropping a link the survivor already has for that entity, then the loser
 *   is deleted;
 * - the survivor is renamed to the cleaned name. Renames go through a
 *   temporary unique name first, so a survivor can take a name another tag
 *   in the same campaign held until this run.
 * - a cleaned name over 255 characters (the cap `normalize` enforces) leaves
 *   that tag as stored — it is still a valid, distinct, readable row.
 *
 * Cost: one transaction per campaign, and a fixed number of statements per
 * campaign rather than one per row (link moves are one `updateMany` per
 * surviving tag, every delete is one `deleteMany`, and each rename phase is
 * a single `UPDATE ... FROM unnest(...)`). The transaction's timeout is
 * raised well past Prisma's 5s default for the same reason: this runs inside
 * `migrate:deploy`, and a timeout there failed every deploy after it.
 *
 * Never blocks a deploy: a campaign whose transaction fails rolls back on
 * its own, is reported in `failedCampaigns`, and the run carries on. The
 * backfill script logs those as warnings and exits 0, so the next deploy
 * simply retries them.
 *
 * Idempotent: a second run finds every name already normalized and changes
 * nothing.
 */
export interface RenormalizeTagNamesReport {
  renamed: number;
  merged: number;
  deletedEmpty: number;
  linksMoved: number;
  linksDropped: number;
  failedCampaigns: { campaignId: string; error: string }[];
}

type Counts = Omit<RenormalizeTagNamesReport, "failedCampaigns">;

type Tx = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];

interface TagRow {
  id: string;
  name: string;
  createdAt: Date;
  entities: { id: string; entityId: string }[];
}

/** Per-campaign interactive-transaction bounds. */
export const RENORMALIZE_TRANSACTION_OPTIONS = {
  maxWait: 10_000,
  timeout: 120_000,
} as const;

export interface RenormalizeTagNamesOptions {
  /**
   * Scopes a run (the integration test uses it so it never touches rows it
   * didn't create); the backfill script runs unscoped.
   */
  campaignIds?: string[];
  /** Test seam: replaces the per-campaign worker. */
  renormalizeCampaign?: (tx: Tx, campaignId: string) => Promise<Counts>;
}

function emptyCounts(): Counts {
  return {
    renamed: 0,
    merged: 0,
    deletedEmpty: 0,
    linksMoved: 0,
    linksDropped: 0,
  };
}

export async function renormalizeTagNames(
  prisma: PrismaClient,
  options: RenormalizeTagNamesOptions = {},
): Promise<RenormalizeTagNamesReport> {
  const report: RenormalizeTagNamesReport = {
    ...emptyCounts(),
    failedCampaigns: [],
  };
  const worker = options.renormalizeCampaign ?? renormalizeCampaign;

  const campaigns = await prisma.tag.findMany({
    where: options.campaignIds
      ? { campaignId: { in: options.campaignIds } }
      : undefined,
    distinct: ["campaignId"],
    select: { campaignId: true },
  });

  for (const { campaignId } of campaigns) {
    try {
      // Counts are merged only once the transaction has committed, so a
      // rolled-back campaign contributes nothing to the summary.
      const counts = await prisma.$transaction(
        (tx) => worker(tx, campaignId),
        RENORMALIZE_TRANSACTION_OPTIONS,
      );
      for (const key of Object.keys(counts) as (keyof Counts)[]) {
        report[key] += counts[key];
      }
    } catch (error: unknown) {
      report.failedCampaigns.push({
        campaignId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return report;
}

async function renormalizeCampaign(
  tx: Tx,
  campaignId: string,
): Promise<Counts> {
  const counts = emptyCounts();
  const tags: TagRow[] = await tx.tag.findMany({
    where: { campaignId },
    select: {
      id: true,
      name: true,
      createdAt: true,
      entities: { select: { id: true, entityId: true } },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });

  const groups = new Map<string, TagRow[]>();
  const empty: TagRow[] = [];

  for (const tag of tags) {
    const cleaned = Tag.cleanName(tag.name);
    if (!cleaned) {
      empty.push(tag);
      continue;
    }
    const key = cleaned.length > 255 ? tag.name : cleaned;
    const group = groups.get(key);
    if (group) {
      group.push(tag);
    } else {
      groups.set(key, [tag]);
    }
  }

  const doomedTagIds = empty.map((tag) => tag.id);
  counts.deletedEmpty = empty.length;

  const droppedLinkIds: string[] = [];
  const moves: { survivorId: string; linkIds: string[] }[] = [];
  const renames: { id: string; name: string }[] = [];

  for (const [name, [survivor, ...losers]] of groups) {
    const linked = new Set(survivor.entities.map((link) => link.entityId));
    const moved: string[] = [];

    for (const loser of losers) {
      for (const link of loser.entities) {
        if (linked.has(link.entityId)) {
          droppedLinkIds.push(link.id);
        } else {
          moved.push(link.id);
          linked.add(link.entityId);
        }
      }
      doomedTagIds.push(loser.id);
      counts.merged += 1;
    }

    if (moved.length > 0) {
      moves.push({ survivorId: survivor.id, linkIds: moved });
    }
    if (survivor.name !== name) {
      renames.push({ id: survivor.id, name });
    }
  }

  counts.linksDropped = droppedLinkIds.length;

  // Drop first: a dropped link's entity is already on the survivor, so it
  // must be gone before nothing else touches it; moved links carry entity
  // ids the survivor doesn't have, so they can't hit EntityTag's
  // (entityId, tagId) unique.
  if (droppedLinkIds.length > 0) {
    await tx.entityTag.deleteMany({ where: { id: { in: droppedLinkIds } } });
  }
  for (const { survivorId, linkIds } of moves) {
    const { count } = await tx.entityTag.updateMany({
      where: { id: { in: linkIds } },
      data: { tagId: survivorId },
    });
    counts.linksMoved += count;
  }
  if (doomedTagIds.length > 0) {
    // Remaining links on empty tags go with them (cascade would too; this
    // keeps the delete explicit and independent of the FK's onDelete).
    await tx.entityTag.deleteMany({ where: { tagId: { in: doomedTagIds } } });
    await tx.tag.deleteMany({ where: { id: { in: doomedTagIds } } });
  }

  // Two phases, one statement each: free every old name first, so no final
  // name can collide with a stored one that is itself about to change.
  // Postgres checks the (campaignId, name) unique per row mid-UPDATE, so a
  // single swap statement could trip it; after phase one every renamed row
  // holds a unique temporary name. (A tag NOT being renamed already holds
  // its own group's name, and group names are distinct, so it can't collide
  // either.)
  if (renames.length > 0) {
    const ids = renames.map((rename) => rename.id);
    const names = renames.map((rename) => rename.name);
    await tx.$executeRaw`
      UPDATE "Tag" SET "name" = '__renormalize__:' || "id", "updatedAt" = now()
      WHERE "id" = ANY(${ids}::text[])`;
    await tx.$executeRaw`
      UPDATE "Tag" AS t SET "name" = u.name, "updatedAt" = now()
      FROM unnest(${ids}::text[], ${names}::text[]) AS u(id, name)
      WHERE t."id" = u.id`;
  }
  counts.renamed = renames.length;

  return counts;
}
