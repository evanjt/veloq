-- When a source was last asked whether it still serves a ride, so a check the
-- athlete asks for dates its answer. Null for a holder never asked.
ALTER TABLE ride_sources ADD COLUMN checked_at INTEGER;
