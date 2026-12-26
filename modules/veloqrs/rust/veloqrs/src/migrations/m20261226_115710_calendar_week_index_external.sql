-- The offered filter reads `external_id` to fold an event Veloq sent into its
-- plan line, so the week index carries it too, or every offered read scans the
-- table.
DROP INDEX IF EXISTS idx_calendar_event_bodies_week;
CREATE INDEX IF NOT EXISTS idx_calendar_event_bodies_week ON calendar_event_bodies(
    first_day, last_day, account_ref, departed_at, absent_since, hidden_there, gone_at,
    hidden, category, sport, planned_seconds, planned_metres, load, paired_ref, external_id
);
