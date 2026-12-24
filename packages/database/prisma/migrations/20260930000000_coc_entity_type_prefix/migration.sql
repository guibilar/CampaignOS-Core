-- The Call of Cthulhu plugin's entity types gain a "CoC " prefix
-- (Investigator → "CoC Investigator", NPC → "CoC NPC", Tome → "CoC Tome",
-- Artifact → "CoC Artifact"). Entity.type is a free string shared with core
-- and every other system, and the bare names were exactly what a core-only or
-- VTM20 campaign types for its own entities, which the CoC sheet then claimed.
--
-- Only campaigns whose system is CoC are renamed: there every entity of these
-- types was validated against the CoC sheet, so it is a CoC entity. Elsewhere
-- the same words are the campaign's own free-form types and stay as they are.
--
-- Idempotent: a second run finds nothing left under the old names. Saved
-- combat encounters carry each combatant's type inside an opaque plugin-state
-- blob this SQL does not parse; the plugin's codec maps the old names on read.
UPDATE "Entity" AS e
SET "type" = CASE e."type"
    WHEN 'Investigator' THEN 'CoC Investigator'
    WHEN 'NPC' THEN 'CoC NPC'
    WHEN 'Tome' THEN 'CoC Tome'
    WHEN 'Artifact' THEN 'CoC Artifact'
  END
FROM "Campaign" AS c
WHERE e."campaignId" = c."id"
  AND c."systemId" = 'call-of-cthulhu'
  AND e."type" IN ('Investigator', 'NPC', 'Tome', 'Artifact');
