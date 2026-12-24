-- Replace the single dice-type columns with a `groups` array so a roll can
-- express a signed multi-group expression (e.g. `3d10+1-2+7-2d6`) instead of
-- only a single `NdM` term.
ALTER TABLE "DiceRoll"
  ADD COLUMN "groups" JSONB;

UPDATE "DiceRoll"
SET "groups" = jsonb_build_array(
  jsonb_build_object(
    'sides', "diceSides",
    'count', "diceCount",
    'sign', 1,
    'results', to_jsonb("results")
  )
);

ALTER TABLE "DiceRoll"
  ALTER COLUMN "groups" SET NOT NULL,
  DROP COLUMN "diceSides",
  DROP COLUMN "diceCount",
  DROP COLUMN "results";
