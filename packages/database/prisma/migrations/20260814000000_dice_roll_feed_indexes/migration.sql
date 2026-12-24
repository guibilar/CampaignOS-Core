-- The campaign dice-roll feed pages by (campaignId, createdAt) but only had a
-- bare campaignId index, so every page scanned and sorted the whole campaign's
-- history. ChatMessage, built at the same time, already carries the composite
-- this mirrors. The trailing id matches the keyset cursor's tiebreaker.
CREATE INDEX "DiceRoll_campaignId_createdAt_id_idx"
  ON "DiceRoll" ("campaignId", "createdAt", "id");

-- Same shape for the per-entity feed, which also filters then orders.
CREATE INDEX "DiceRoll_entityId_createdAt_idx"
  ON "DiceRoll" ("entityId", "createdAt");

-- Both are now left-prefixed by the composites above, so they only cost
-- write amplification on every insert.
DROP INDEX IF EXISTS "DiceRoll_campaignId_idx";
DROP INDEX IF EXISTS "DiceRoll_entityId_idx";
