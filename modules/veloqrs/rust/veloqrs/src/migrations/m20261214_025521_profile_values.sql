-- The athlete's profile values that do not come from the stored intervals.icu
-- body: one row per source and field.
--
-- `source` is `athlete` for a value the athlete set in Veloq, or the word of the
-- source kind that supplied it, such as `garmin` or `files`. `field` is `name`,
-- `sex` or `birth_date`. The athlete's value answers first, then intervals.icu's
-- body, then the other sources in the library's order; a cleared athlete value
-- gives the sourced one back. The athlete's rows exist nowhere else, so the
-- table is a record and travels with a backup. A write marks the settings in
-- the change feed, through the triggers `link_feed::table_trigger_sql` writes
-- for the table.

CREATE TABLE IF NOT EXISTS profile_values (
    source TEXT NOT NULL,
    field TEXT NOT NULL,
    value TEXT NOT NULL,
    seen_at INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (source, field)
);

CREATE TRIGGER IF NOT EXISTS link_feed_profile_values_ai AFTER INSERT ON profile_values
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_profile_values_au AFTER UPDATE ON profile_values
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_profile_values_ad AFTER DELETE ON profile_values
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;
