-- Relationship types compare case-insensitively: "Ally" and "ally" on the
-- same source→target pair are the same edge. The old partial unique index was
-- on the raw type, so both were accepted (two edges, two colours, two entries
-- in the inverse-type lookup) — the web client hid it by folding a typed value
-- onto an existing spelling, but MCP and API clients did no folding.
--
-- Existing case-variant duplicates among live rows are resolved first, the
-- same way a delete would: the oldest edge of each group is kept and the newer
-- ones are soft-deleted (their recipients and history stay on the row).
UPDATE "Relationship" AS r
SET "deletedAt" = NOW()
FROM (
  SELECT "id",
         ROW_NUMBER() OVER (
           PARTITION BY "campaignId", "sourceEntityId", "targetEntityId", LOWER("type")
           ORDER BY "createdAt", "id"
         ) AS position
  FROM "Relationship"
  WHERE "deletedAt" IS NULL
) AS ranked
WHERE r."id" = ranked."id"
  AND ranked.position > 1;

DROP INDEX "Relationship_campaignId_sourceEntityId_targetEntityId_type_key";

CREATE UNIQUE INDEX "Relationship_campaignId_sourceEntityId_targetEntityId_type_key"
  ON "Relationship"("campaignId", "sourceEntityId", "targetEntityId", LOWER("type"))
  WHERE "deletedAt" IS NULL;
