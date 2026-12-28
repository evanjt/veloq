-- The route or section the athlete chose for a planned entry, one row an
-- entry.
--
-- `owner` is whose entry it is, `athlete` for a line of the week plan and
-- `source` for a received event, and `entry` its id. An event Veloq sent for
-- a line is held under the line. `place_kind` is `route` or `section`, and
-- `place_id` the route group's or the section's id. A place that has since
-- gone reads as none and its row stays, so a restore or a later detection
-- that brings it back shows it again. A row whose entry is not held stays too,
-- so an Undo of a removal finds it.
--
-- The athlete chose it, so the table is a record and travels with a backup.
-- A write marks the calendar in the change feed, with the body
-- `link_feed::table_trigger_sql` writes.

CREATE TABLE IF NOT EXISTS plan_places (
    owner TEXT NOT NULL,
    entry TEXT NOT NULL,
    place_kind TEXT NOT NULL,
    place_id TEXT NOT NULL,
    chosen_at INTEGER NOT NULL,
    PRIMARY KEY (owner, entry)
);

CREATE TRIGGER IF NOT EXISTS link_feed_plan_places_ai AFTER INSERT ON plan_places
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_plan_places_au AFTER UPDATE ON plan_places
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_plan_places_ad AFTER DELETE ON plan_places
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;
