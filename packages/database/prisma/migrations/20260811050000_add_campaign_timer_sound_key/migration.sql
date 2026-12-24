-- Which timer-sound style this campaign's timers use, chosen by the owner in
-- Theme Settings. Plain TEXT (not an enum) so plugin-contributed style keys
-- never require a migration; existing rows backfill to 'default' via the
-- column default.
ALTER TABLE "CampaignTheme" ADD COLUMN "timerSoundKey" TEXT NOT NULL DEFAULT 'default';
