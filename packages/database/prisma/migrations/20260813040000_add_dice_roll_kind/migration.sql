-- Gives a dice roll somewhere to say what KIND of roll it was, so a plugin
-- stops encoding that into the free-text `label`. Both nullable: an ad hoc
-- roll composed by hand has neither, and every roll that already exists
-- keeps reading as exactly that.
--
-- `kind` is "<pluginId>:<kind>", e.g. "call-of-cthulhu:skillCheck".
-- `metadataJson` is that kind's own payload as an opaque JSON string —
-- TEXT rather than JSONB on purpose: nothing in this database or in
-- apps/api ever queries into it, only the owning plugin reads it back, and
-- that is the same treatment PluginState.state already gets.
--
-- No backfill. Rolls written before this migration keep their encoded
-- labels and are not rewritten.
ALTER TABLE "DiceRoll" ADD COLUMN "kind" TEXT;
ALTER TABLE "DiceRoll" ADD COLUMN "metadataJson" TEXT;
