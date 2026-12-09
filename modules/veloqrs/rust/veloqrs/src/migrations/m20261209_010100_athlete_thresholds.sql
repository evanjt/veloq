-- The thresholds and profile figures the athlete set by hand, each from the day
-- it took effect.
--
-- A figure holds from `effective_from`, the first second of that day, until the
-- next row for the same sport and field; NULL holds from the start of
-- history. A ride is scored against the row in force on its own date, so a
-- figure set later leaves older rides where they were. The athlete made them
-- and no sync refills them, so the table is a record and travels with a
-- backup. The undated map these replace is moved in by the open that runs
-- this, every figure undated. A write marks the settings in the change feed,
-- through the triggers `link_feed::table_trigger_sql` writes for the table.

CREATE TABLE IF NOT EXISTS athlete_thresholds (
    sport_key TEXT NOT NULL,
    field TEXT NOT NULL,
    value REAL NOT NULL,
    effective_from INTEGER,
    set_at INTEGER NOT NULL DEFAULT 0
);

CREATE UNIQUE INDEX IF NOT EXISTS athlete_thresholds_dated
    ON athlete_thresholds (sport_key, field, ifnull(effective_from, -9223372036854775808));

CREATE TRIGGER IF NOT EXISTS link_feed_athlete_thresholds_ai AFTER INSERT ON athlete_thresholds
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_athlete_thresholds_au AFTER UPDATE ON athlete_thresholds
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_athlete_thresholds_ad AFTER DELETE ON athlete_thresholds
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;
