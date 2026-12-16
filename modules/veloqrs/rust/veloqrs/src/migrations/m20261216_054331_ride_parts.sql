-- Which source gave each part of a ride.
--
-- One row a part a ride holds. `part` is `track`, `series`, `laps`, `figures`,
-- `zones`, `server_figures` or `strength`. `origin` is a source kind's word, or
-- `veloq` for what was worked out on this device. `stamped_at` is when the part
-- was first held from that origin. A ride of the sample library has no rows.
--
-- `persistence/ride_parts.rs` is the only writer.
CREATE TABLE ride_parts (
    activity_id TEXT NOT NULL,
    part TEXT NOT NULL,
    origin TEXT NOT NULL,
    stamped_at INTEGER NOT NULL,
    PRIMARY KEY (activity_id, part)
);

INSERT INTO ride_parts (activity_id, part, origin, stamped_at)
SELECT m.activity_id, p.part, m.metrics_source, CAST(strftime('%s', 'now') AS INTEGER)
FROM activity_metrics m
CROSS JOIN (SELECT 'figures' AS part UNION ALL SELECT 'zones') p
WHERE m.metrics_source IS NOT NULL
  AND m.activity_id NOT LIKE 'demo-%';

-- fill: every statement from here to the end is run again by a restore, for
-- the rides of a backup that named no origins, and leaves a held row alone.

-- The track and the series, by the first rule that holds:
--   a file that stood in for the download gave them, so its own source did;
--   a key minted for a source names it;
--   a kept file no check speaks for is what the ride was read from, except a
--   recording that moved onto the copy its upload made;
--   anything else intervals.icu sent.
INSERT OR IGNORE INTO ride_parts (activity_id, part, origin, stamped_at)
SELECT h.activity_id,
       h.part,
       CASE WHEN f.supplied = 1 AND o.source IS NOT NULL THEN o.source
            WHEN h.activity_id LIKE 'local-%' THEN 'phone'
            WHEN h.activity_id LIKE 'src-garmin-%' THEN 'garmin'
            WHEN h.activity_id LIKE 'src-health-connect-%' THEN 'health_connect'
            WHEN h.activity_id LIKE 'src-apple-health-%' THEN 'apple_health'
            WHEN h.activity_id LIKE 'src-%' THEN 'files'
            WHEN f.activity_id IS NULL AND o.source <> 'phone' THEN o.source
            ELSE 'intervals' END,
       CAST(strftime('%s', 'now') AS INTEGER)
FROM (SELECT activity_id, 'track' AS part FROM gps_tracks
      UNION ALL
      SELECT DISTINCT activity_id, 'series' FROM activity_streams) h
LEFT JOIN ride_originals o ON o.activity_id = h.activity_id
LEFT JOIN file_track_checks f ON f.activity_id = h.activity_id
WHERE h.activity_id NOT LIKE 'demo-%';

-- The laps: a file's come with its series, and intervals.icu's are its own.
INSERT OR IGNORE INTO ride_parts (activity_id, part, origin, stamped_at)
SELECT b.activity_id,
       'laps',
       CASE WHEN NOT EXISTS (SELECT 1 FROM file_track_checks f
                             WHERE f.activity_id = b.activity_id AND f.laps_from_file = 1)
                 AND EXISTS (SELECT 1 FROM ride_sources s
                             WHERE s.activity_id = b.activity_id AND s.kind = 'intervals')
            THEN 'intervals'
            ELSE COALESCE(
                (SELECT p.origin FROM ride_parts p
                 WHERE p.activity_id = b.activity_id AND p.part = 'series'),
                CASE WHEN b.activity_id LIKE 'local-%' THEN 'phone'
                     WHEN b.activity_id LIKE 'src-garmin-%' THEN 'garmin'
                     WHEN b.activity_id LIKE 'src-health-connect-%' THEN 'health_connect'
                     WHEN b.activity_id LIKE 'src-apple-health-%' THEN 'apple_health'
                     WHEN b.activity_id LIKE 'src-%' THEN 'files'
                     ELSE 'intervals' END) END,
       CAST(strftime('%s', 'now') AS INTEGER)
FROM interval_bodies b
WHERE b.activity_id NOT LIKE 'demo-%';

-- The strength sets: a finished session was logged on this device, a key minted
-- for a source names the file they were read from, and the rest came from the
-- file intervals.icu holds.
INSERT OR IGNORE INTO ride_parts (activity_id, part, origin, stamped_at)
SELECT DISTINCT e.activity_id,
       'strength',
       CASE WHEN EXISTS (SELECT 1 FROM strength_sessions s
                         WHERE s.kind = 'finished' AND s.activity_key = e.activity_id)
                 THEN 'phone'
            WHEN e.activity_id LIKE 'local-%' THEN 'phone'
            WHEN e.activity_id LIKE 'src-garmin-%' THEN 'garmin'
            WHEN e.activity_id LIKE 'src-health-connect-%' THEN 'health_connect'
            WHEN e.activity_id LIKE 'src-apple-health-%' THEN 'apple_health'
            WHEN e.activity_id LIKE 'src-%' THEN 'files'
            ELSE 'intervals' END,
       CAST(strftime('%s', 'now') AS INTEGER)
FROM exercise_sets e
WHERE e.activity_id NOT LIKE 'demo-%';

INSERT OR IGNORE INTO ride_parts (activity_id, part, origin, stamped_at)
SELECT b.activity_id, 'server_figures', 'intervals', CAST(strftime('%s', 'now') AS INTEGER)
FROM activity_bodies b
WHERE b.activity_id NOT LIKE 'demo-%'
  AND EXISTS (SELECT 1 FROM ride_sources s
              WHERE s.activity_id = b.activity_id AND s.kind = 'intervals');
