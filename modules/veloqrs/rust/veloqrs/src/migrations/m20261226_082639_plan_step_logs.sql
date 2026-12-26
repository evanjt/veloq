-- When each followed step of a recording began and ended, one row per
-- activity. `body` is JSON: each step in the plan's order with its words, its
-- planned length and targets, and its start and end in seconds of the saved
-- activity, none for a step the recording never reached. It holds at most
-- 16 KB, and the averages are read from the streams, never stored.
--
-- The rows are activity data: a backup with activity data carries them and a
-- metadata record holds none. Empty on every library from before the table.
--
-- A write marks the calendar and the activity's series in the change feed,
-- through the triggers `link_feed::table_trigger_sql` writes for the table.
CREATE TABLE IF NOT EXISTS plan_step_logs (
    activity_id TEXT PRIMARY KEY,
    body TEXT NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TRIGGER IF NOT EXISTS link_feed_plan_step_logs_ai AFTER INSERT ON plan_step_logs
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_plan_step_logs_au AFTER UPDATE ON plan_step_logs
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL AND OLD.activity_id IS NOT NEW.activity_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_plan_step_logs_ad AFTER DELETE ON plan_step_logs
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;
