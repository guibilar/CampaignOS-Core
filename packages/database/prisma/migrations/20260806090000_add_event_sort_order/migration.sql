-- AlterTable: add nullable first so existing rows can be backfilled before the
-- NOT NULL constraint is applied (the shape 20260719024607_add_entity_category
-- established).
ALTER TABLE "Event" ADD COLUMN "sortOrder" INTEGER;

-- Backfill: number each campaign's events by the order the timeline is drawing
-- them RIGHT NOW, so nobody's timeline shuffles on deploy. Until this
-- migration, "order" meant `ORDER BY "occurredAt"` — a lexicographic compare
-- over a free-text label, which is why "Day 2" sorted after "Day 10". That
-- ordering was wrong, but it is the one every Storyteller has been looking at,
-- so it is the one worth preserving; they can now fix it by dragging.
--
-- createdAt then id break ties, matching the total order the repository reads
-- with, so the numbering is deterministic rather than dependent on whatever
-- order Postgres happened to return.
WITH "numbered" AS (
  SELECT
    "id",
    ROW_NUMBER() OVER (
      PARTITION BY "campaignId"
      ORDER BY "occurredAt", "createdAt", "id"
    ) AS "position"
  FROM "Event"
)
UPDATE "Event"
SET "sortOrder" = "numbered"."position"
FROM "numbered"
WHERE "Event"."id" = "numbered"."id";

-- AlterTable: now safe to enforce.
ALTER TABLE "Event" ALTER COLUMN "sortOrder" SET NOT NULL;

-- Deliberately no unique index on (campaignId, sortOrder): a reorder renumbers
-- a run of rows, and Postgres checks uniqueness per row as it updates rather
-- than at commit, so every multi-row move would trip it. Prisma cannot declare
-- a DEFERRABLE constraint, and the alternative — shuffling through negative
-- numbers in a second pass — doubles the writes for an invariant that is
-- presentational here. Contiguity is enforced in packages/domain's
-- EventOrdering, and reads are totally ordered so gaps and ties are harmless.
DROP INDEX "Event_campaignId_idx";
CREATE INDEX "Event_campaignId_sortOrder_idx" ON "Event"("campaignId", "sortOrder");
