-- When a ride's kept original was first found unreadable with nothing left to
-- restore it from.
--
-- The decoded rows are then the ride's only record, and an export carries the
-- FIT built from them in place of the file. `lost_at` is the Unix second the
-- first read found the body failing its digest, so every later read and screen
-- says the same thing rather than finding it again in silence. NULL for an
-- original that reads whole. Keeping the file again writes a fresh row, and a
-- settle that finds the body whole clears it.
ALTER TABLE ride_originals ADD COLUMN lost_at INTEGER;

CREATE INDEX IF NOT EXISTS idx_ride_originals_lost
    ON ride_originals(activity_id) WHERE lost_at IS NOT NULL;
