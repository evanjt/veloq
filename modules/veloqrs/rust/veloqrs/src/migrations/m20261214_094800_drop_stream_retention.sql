-- The library keeps every activity's series, so the athlete's retention window
-- no longer exists. A window an earlier build stored is dropped with the
-- backfill's stop marker, which recorded the window it was made under.
DELETE FROM settings WHERE key IN ('__stream_retention_days', '__stream_backfill_held');
