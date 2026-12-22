-- The athlete's own week plan: a short list of lines for a week, each on a
-- day of it or on none.
--
-- `week_start` is the week's Monday and `day` a day inside it, both
-- `YYYY-MM-DD`; a line with no day is the week's "any day". A line holds a
-- sport and a text, a saved strength workout, or both. `copied_from_activity_id`
-- is the past activity a fill copied it from, and `recorded_activity_id` the
-- activity recorded from it; both follow an activity whose key changes, and
-- are cleared when it is removed. `position` is the order the lines were
-- added in within their week. The athlete wrote them and no sync refills them,
-- so the table is a record and travels with a backup. A write marks the
-- calendar in the change feed, through the triggers
-- `link_feed::table_trigger_sql` writes for the table.

CREATE TABLE IF NOT EXISTS week_plan_lines (
    id TEXT PRIMARY KEY,
    week_start TEXT NOT NULL,
    day TEXT,
    sport TEXT NOT NULL,
    text TEXT NOT NULL DEFAULT '',
    saved_workout_id TEXT,
    copied_from_activity_id TEXT,
    recorded_activity_id TEXT,
    position INTEGER NOT NULL,
    created_at INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_week_plan_lines_week
    ON week_plan_lines(week_start, position);

CREATE INDEX IF NOT EXISTS idx_week_plan_lines_day
    ON week_plan_lines(day) WHERE day IS NOT NULL;

CREATE TRIGGER IF NOT EXISTS link_feed_week_plan_lines_ai AFTER INSERT ON week_plan_lines
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_week_plan_lines_au AFTER UPDATE ON week_plan_lines
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_week_plan_lines_ad AFTER DELETE ON week_plan_lines
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;
