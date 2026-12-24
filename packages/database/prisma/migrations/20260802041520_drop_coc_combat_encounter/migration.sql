-- The Call of Cthulhu plugin's combat encounter moved off a table of its own
-- and onto the generic PluginState slot added in the previous migration, so
-- its persistence now lives in the plugin package rather than in apps/api.
--
-- Carry any in-flight fight across rather than dropping it on deploy. The
-- shape here must match @campaignos/coc-plugin's encodeCombatEncounter: the
-- same fields the client already received over pluginState, plus createdAt
-- (the aggregate needs it to rehydrate, and there is no longer a column to
-- read it from).
INSERT INTO "PluginState" ("id", "campaignId", "pluginId", "key", "state", "createdAt", "updatedAt")
SELECT
    gen_random_uuid(),
    "campaignId",
    'call-of-cthulhu',
    'combatEncounter',
    json_build_object(
        'id', "id",
        'campaignId', "campaignId",
        'round', "round",
        'currentIndex', "currentIndex",
        'participants', "participants",
        'pendingReaction', "pendingReaction",
        'updatedAt', to_char("updatedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'createdAt', to_char("createdAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    )::text,
    "createdAt",
    "updatedAt"
FROM "CocCombatEncounter"
-- The old table deliberately had no FK to Campaign, so it could outlive one.
-- PluginState does have one, so skip orphans rather than fail the deploy.
WHERE "campaignId" IN (SELECT "id" FROM "Campaign")
ON CONFLICT ("campaignId", "pluginId", "key") DO NOTHING;

-- DropTable
DROP TABLE "CocCombatEncounter";
