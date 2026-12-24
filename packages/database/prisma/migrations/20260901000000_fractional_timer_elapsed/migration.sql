-- Bank a paused timer's elapsed time at millisecond resolution instead of
-- rounding it to a whole second on every pause. Widening Int to DOUBLE
-- PRECISION keeps every stored value exactly.
ALTER TABLE "CampaignTimer" ALTER COLUMN "elapsedSeconds" SET DATA TYPE DOUBLE PRECISION;
