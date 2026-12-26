-- An entry of the athlete's plan owns its workout: a copy, never a pointer at
-- a saved one, so changing or deleting a saved workout never rewrites a week.
--
-- `shape` says how `body` reads: `sets` for a strength workout, `steps` for an
-- endurance one. `body` is versioned JSON, kept byte for byte when its version
-- is newer than the build reading it. `from_workout_id` names the saved
-- workout it was copied from, and stays when that one is deleted. A line
-- names its row in `week_plan_lines.workout_id`. The open copies each line's
-- saved lift into a row of its own once this has run, and clears the old
-- column. The athlete wrote them, so the table is a record and travels with a
-- backup. A write marks the calendar in the change feed.

CREATE TABLE IF NOT EXISTS plan_workouts (
    id TEXT PRIMARY KEY,
    shape TEXT NOT NULL,
    sport TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL,
    from_workout_id TEXT,
    library INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_plan_workouts_from
    ON plan_workouts(from_workout_id) WHERE from_workout_id IS NOT NULL;

CREATE TRIGGER IF NOT EXISTS link_feed_plan_workouts_ai AFTER INSERT ON plan_workouts
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_plan_workouts_au AFTER UPDATE ON plan_workouts
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_plan_workouts_ad AFTER DELETE ON plan_workouts
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;
