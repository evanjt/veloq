-- The version each part of a ride was last looked at under by the pass that
-- re-derives parts from what the phone keeps.
--
-- A part below its current derivation version that the pass could not write
-- again (no kept original, an original that does not read, a series stored
-- before the exact form) records that version here, so the ride is looked at
-- once a version and not at every open. 0 means never looked at.
ALTER TABLE ride_parts ADD COLUMN looked INTEGER NOT NULL DEFAULT 0;
