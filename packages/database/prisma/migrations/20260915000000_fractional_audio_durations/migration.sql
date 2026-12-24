-- Audio durations become fractional seconds. Rounding a 10.4s loop to 10s made
-- the server's wrapped playhead drift 0.4s per pass against the element's own
-- loop, re-seeking it audibly on every reconcile; it clipped or overran
-- one-shots by up to half a second; and a sting under half a second rounded
-- to 0 and could not be uploaded at all. INTEGER -> DOUBLE PRECISION is a
-- widening cast, so existing rows keep their (whole-second) values.
ALTER TABLE "AudioTrack" ALTER COLUMN "durationSeconds" SET DATA TYPE DOUBLE PRECISION;
ALTER TABLE "SoundscapeChannel" ALTER COLUMN "durationSeconds" SET DATA TYPE DOUBLE PRECISION;
