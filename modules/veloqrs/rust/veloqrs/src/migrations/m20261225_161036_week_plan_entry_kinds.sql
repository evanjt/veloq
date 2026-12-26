-- A week plan line becomes an entry of one kind: a session, a race, a note,
-- time away or a target, with the athlete's own time, distance and days.
--
-- Every column is added with a default and no row is rewritten, so a line
-- written before reads as a `session` on its one day. `end_day` is the last
-- day, inclusive: empty reads as the line's own day, except on `away`, where
-- it means the time away is still going. A line with no sport keeps the empty
-- text, since `sport` is never null. `workout_id` names the entry's own
-- workout, `series_id` the repeat that made it. The figures are the athlete's,
-- never worked out. The change feed triggers of the table stand as they are.

ALTER TABLE week_plan_lines ADD COLUMN kind TEXT NOT NULL DEFAULT 'session';
ALTER TABLE week_plan_lines ADD COLUMN end_day TEXT;
ALTER TABLE week_plan_lines ADD COLUMN starts_at TEXT;
ALTER TABLE week_plan_lines ADD COLUMN planned_seconds REAL;
ALTER TABLE week_plan_lines ADD COLUMN planned_metres REAL;
ALTER TABLE week_plan_lines ADD COLUMN target_load REAL;
ALTER TABLE week_plan_lines ADD COLUMN note TEXT NOT NULL DEFAULT '';
ALTER TABLE week_plan_lines ADD COLUMN workout_id TEXT;
ALTER TABLE week_plan_lines ADD COLUMN priority TEXT;
ALTER TABLE week_plan_lines ADD COLUMN goal_seconds REAL;
ALTER TABLE week_plan_lines ADD COLUMN series_id TEXT;
ALTER TABLE week_plan_lines ADD COLUMN only_in_veloq INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_week_plan_lines_span
    ON week_plan_lines(end_day) WHERE end_day > day;

CREATE INDEX IF NOT EXISTS idx_week_plan_lines_away_open
    ON week_plan_lines(day) WHERE kind = 'away' AND end_day IS NULL;

CREATE INDEX IF NOT EXISTS idx_week_plan_lines_series
    ON week_plan_lines(series_id) WHERE series_id IS NOT NULL;
