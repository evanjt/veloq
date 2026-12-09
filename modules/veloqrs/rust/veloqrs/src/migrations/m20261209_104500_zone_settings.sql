-- The zone bounds the athlete set by hand, one row per sport and kind.
--
-- `kind` is `power`, whose bounds are the upper edge of each zone as a percent
-- of FTP with 999 for an open top, or `hr`, whose bounds are the upper edge of
-- each zone in bpm. `bounds_json` holds them as a JSON array in ascending
-- order. A row answers before the sport settings intervals.icu holds and
-- before the defaults, on the thresholds screen and in the scoring of a ride
-- from its streams. The athlete made them and no sync refills them, so the
-- table is a record and travels with a backup. A write marks the settings in
-- the change feed, through the triggers `link_feed::table_trigger_sql` writes
-- for the table.

CREATE TABLE IF NOT EXISTS zone_settings (
    sport_key TEXT NOT NULL,
    kind TEXT NOT NULL,
    bounds_json TEXT NOT NULL,
    set_at INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (sport_key, kind)
);

CREATE TRIGGER IF NOT EXISTS link_feed_zone_settings_ai AFTER INSERT ON zone_settings
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_zone_settings_au AFTER UPDATE ON zone_settings
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_zone_settings_ad AFTER DELETE ON zone_settings
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;
