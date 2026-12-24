-- Backstop CHECK constraints for rules the Entity and Relationship aggregates
-- enforce across two columns. Repositories write only the columns a request
-- changed, and two concurrent requests used to be able to each write a valid
-- half of a pair that was invalid together (a LOCATION flagged as a player
-- character, an edge repointed from both ends onto the same entity). The
-- aggregate's constructor then refused the row, and every list containing it
-- failed to load. The write paths now send linked columns as one group; these
-- constraints make any write that still produces a bad pair fail on its own
-- instead of breaking reads for the whole campaign.
--
-- Prisma's schema language can't express CHECK constraints, so they live only
-- here; `prisma migrate diff` does not compare them.

-- Repair rows the constraints below would reject. Each matches what the
-- aggregate itself does when the governing column moves: a non-character is
-- never a PC, a non-PC has no owner, and a character always shows in the graph.
UPDATE "Entity"
SET "isPlayerCharacter" = false
WHERE "isPlayerCharacter" AND "category" <> 'CHARACTER';

UPDATE "Entity"
SET "ownerUserId" = NULL
WHERE "ownerUserId" IS NOT NULL AND NOT "isPlayerCharacter";

UPDATE "Entity"
SET "hiddenFromGraph" = false
WHERE "category" = 'CHARACTER' AND "hiddenFromGraph";

-- A live self-edge could never be read (the aggregate refuses it), so retire
-- it the same way a delete would rather than dropping the row.
UPDATE "Relationship"
SET "deletedAt" = CURRENT_TIMESTAMP
WHERE "sourceEntityId" = "targetEntityId" AND "deletedAt" IS NULL;

ALTER TABLE "Entity"
  ADD CONSTRAINT "Entity_player_character_is_character_check"
    CHECK (NOT "isPlayerCharacter" OR "category" = 'CHARACTER'),
  ADD CONSTRAINT "Entity_owner_requires_player_character_check"
    CHECK ("ownerUserId" IS NULL OR "isPlayerCharacter"),
  ADD CONSTRAINT "Entity_character_not_hidden_from_graph_check"
    CHECK (NOT ("category" = 'CHARACTER' AND "hiddenFromGraph"));

-- Live rows only: a soft-deleted edge is never rehydrated, and the repair
-- above retires existing self-edges rather than rewriting them.
ALTER TABLE "Relationship"
  ADD CONSTRAINT "Relationship_not_self_check"
    CHECK ("deletedAt" IS NOT NULL OR "sourceEntityId" <> "targetEntityId");

-- Note: "hiddenFromGraph" still defaults to true (non-characters start hidden),
-- so a raw INSERT of a CHARACTER row must now pass "hiddenFromGraph" = false
-- explicitly. Every application write goes through the Entity aggregate,
-- which always does; this only bites hand-written SQL and test fixtures.
