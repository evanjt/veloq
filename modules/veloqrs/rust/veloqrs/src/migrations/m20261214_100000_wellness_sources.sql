-- Each source of a wellness day keeps its own row, and `wellness` becomes the
-- day as it shows, resolved group by group from those rows.
--
-- wellness_intervals  what intervals.icu served, its body verbatim
-- wellness_upstream   what a Garmin key, a health platform or a file gave,
--                     a row per day and source
-- wellness_computed   the fitness series and eFTP Veloq works out
--
-- The existing rows are split between them by the marks the writers left.
-- A file that opens here from before the first mark (the `source` column,
-- the 90th migration) holds only what intervals.icu served, so every row
-- goes to wellness_intervals as it stands. On a later file:
--
-- - A row is intervals.icu's when nothing marks it as another source's and
--   it holds a figure only intervals.icu serves (load, sleep score,
--   self-report), a body key Veloq never writes, or nothing at all.
-- - Load marked `veloq`, and the cycling eFTP entries marked `veloq` in a
--   body, are Veloq's computed figures.
-- - A row marked as Garmin's gives Garmin its vitals, and the steps, VO2max
--   and body fat its body carries. Its body is never read as served.
-- - An HRV with a method, and a sleep total marked `platform`, are the
--   health platform's. So are the vitals of an unmarked row that is not
--   intervals.icu's.
--
-- What cannot be told apart: a resting heart rate or weight a platform wrote
-- into an empty column of a day intervals.icu served carried no mark, and
-- stays intervals.icu's.
--
-- The rows of `wellness` are resolved again by the open that runs this, once,
-- through the pending flag below.

CREATE TABLE IF NOT EXISTS schema_info (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE wellness_intervals (
    date TEXT PRIMARY KEY,
    ctl REAL,
    atl REAL,
    ramp_rate REAL,
    hrv REAL,
    resting_hr REAL,
    weight REAL,
    sleep_secs INTEGER,
    sleep_score REAL,
    soreness INTEGER,
    fatigue INTEGER,
    stress INTEGER,
    mood INTEGER,
    motivation INTEGER,
    steps REAL,
    vo2max REAL,
    body_fat REAL,
    raw TEXT,
    updated_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
);

CREATE TABLE wellness_upstream (
    date TEXT NOT NULL,
    source TEXT NOT NULL
        CHECK (source IN ('garmin', 'apple_health', 'health_connect', 'files')),
    hrv REAL,
    hrv_method TEXT,
    resting_hr REAL,
    weight REAL,
    sleep_secs INTEGER,
    sleep_score REAL,
    steps REAL,
    vo2max REAL,
    body_fat REAL,
    updated_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
    PRIMARY KEY (date, source)
) WITHOUT ROWID;

CREATE TABLE wellness_computed (
    date TEXT PRIMARY KEY,
    ctl REAL,
    atl REAL,
    ramp_rate REAL,
    eftp REAL,
    updated_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
);

ALTER TABLE wellness ADD COLUMN steps REAL;
ALTER TABLE wellness ADD COLUMN vo2max REAL;
ALTER TABLE wellness ADD COLUMN body_fat REAL;
ALTER TABLE wellness ADD COLUMN load_from TEXT;
ALTER TABLE wellness ADD COLUMN eftp_from TEXT;
ALTER TABLE wellness ADD COLUMN hrv_from TEXT;
ALTER TABLE wellness ADD COLUMN resting_hr_from TEXT;
ALTER TABLE wellness ADD COLUMN sleep_from TEXT;
ALTER TABLE wellness ADD COLUMN steps_from TEXT;
ALTER TABLE wellness ADD COLUMN vo2max_from TEXT;
ALTER TABLE wellness ADD COLUMN weight_from TEXT;
ALTER TABLE wellness ADD COLUMN body_fat_from TEXT;
ALTER TABLE wellness ADD COLUMN self_report_from TEXT;

-- Each row with its body when the body reads as an object, and its sport
-- entries when they read as an array.
CREATE TEMP TABLE wellness_read AS
SELECT w.*,
       COALESCE((SELECT CAST(value AS INTEGER) FROM schema_info
                  WHERE key = 'schema_version'), 0) < 90 AS released,
       CASE WHEN json_valid(w.raw) AND json_type(w.raw) = 'object' THEN w.raw END AS body,
       CASE WHEN json_valid(w.raw) AND json_type(w.raw, '$.sportInfo') = 'array'
            THEN json_extract(w.raw, '$.sportInfo') ELSE '[]' END AS entries
  FROM wellness w;

CREATE TEMP TABLE wellness_split AS
SELECT r.*,
       (SELECT json_extract(e.value, '$.eftp') FROM json_each(r.entries) e
         WHERE e.type = 'object'
           AND json_extract(e.value, '$.source') = 'veloq'
           AND json_type(e.value, '$.eftp') IN ('real', 'integer')
         LIMIT 1) AS veloq_eftp,
       EXISTS (SELECT 1 FROM json_each(r.entries) e
                WHERE e.type = 'object' AND json_extract(e.value, '$.source') = 'veloq')
           AS marked_entries,
       (r.raw IS NOT NULL AND r.body IS NULL)
           OR EXISTS (SELECT 1 FROM json_each(COALESCE(r.body, '{}')) k
                       WHERE k.key <> 'sportInfo')
           OR EXISTS (SELECT 1 FROM json_each(r.entries) e
                       WHERE NOT (e.type = 'object'
                                  AND json_extract(e.value, '$.source') IS 'veloq'))
           AS served_body
  FROM wellness_read r;

CREATE TEMP TABLE wellness_owner AS
SELECT s.*,
       s.released OR (
           s.vitals_source IS NULL AND s.source IS NOT 'veloq' AND (
               s.ctl IS NOT NULL OR s.atl IS NOT NULL OR s.ramp_rate IS NOT NULL
               OR s.sleep_score IS NOT NULL
               OR s.soreness IS NOT NULL OR s.fatigue IS NOT NULL OR s.stress IS NOT NULL
               OR s.mood IS NOT NULL OR s.motivation IS NOT NULL
               OR s.served_body
               OR (s.raw IS NULL AND s.hrv IS NULL AND s.resting_hr IS NULL
                   AND s.weight IS NULL AND s.sleep_secs IS NULL)
           )
       ) AS served,
       NOT s.released AND s.vitals_source IS 'garmin' AS garmin
  FROM wellness_split s;

INSERT INTO wellness_intervals (
    date, ctl, atl, ramp_rate, hrv, resting_hr, weight, sleep_secs, sleep_score,
    soreness, fatigue, stress, mood, motivation, steps, vo2max, body_fat, raw, updated_at
)
SELECT o.date, o.ctl, o.atl, o.ramp_rate,
       CASE WHEN o.released OR o.hrv_method IS NULL THEN o.hrv END,
       o.resting_hr, o.weight,
       CASE WHEN o.released OR o.sleep_source IS NOT 'platform' THEN o.sleep_secs END,
       o.sleep_score, o.soreness, o.fatigue, o.stress, o.mood, o.motivation,
       CASE WHEN json_type(o.body, '$.steps') IN ('real', 'integer')
            THEN json_extract(o.body, '$.steps') END,
       CASE WHEN json_type(o.body, '$.vo2max') IN ('real', 'integer')
            THEN json_extract(o.body, '$.vo2max') END,
       CASE WHEN json_type(o.body, '$.bodyFat') IN ('real', 'integer')
            THEN json_extract(o.body, '$.bodyFat') END,
       CASE
           WHEN NOT o.marked_entries THEN o.raw
           WHEN NOT EXISTS (SELECT 1 FROM json_each(o.entries) e
                             WHERE NOT (e.type = 'object'
                                        AND json_extract(e.value, '$.source') IS 'veloq'))
               THEN NULLIF(json_remove(o.body, '$.sportInfo'), '{}')
           ELSE json_set(o.body, '$.sportInfo', json(
               (SELECT json_group_array(
                           CASE WHEN e.type IN ('object', 'array') THEN json(e.value)
                                ELSE e.value END)
                  FROM json_each(o.entries) e
                 WHERE NOT (e.type = 'object'
                            AND json_extract(e.value, '$.source') IS 'veloq'))))
       END,
       o.updated_at
  FROM wellness_owner o
 WHERE o.served;

INSERT INTO wellness_upstream (
    date, source, hrv, hrv_method, resting_hr, weight, sleep_secs, sleep_score,
    steps, vo2max, body_fat, updated_at
)
SELECT o.date, 'garmin', o.hrv, NULL, o.resting_hr, o.weight, o.sleep_secs, o.sleep_score,
       CASE WHEN json_type(o.body, '$.steps') IN ('real', 'integer')
            THEN json_extract(o.body, '$.steps') END,
       CASE WHEN json_type(o.body, '$.vo2max') IN ('real', 'integer')
            THEN json_extract(o.body, '$.vo2max') END,
       CASE WHEN json_type(o.body, '$.bodyFat') IN ('real', 'integer')
            THEN json_extract(o.body, '$.bodyFat') END,
       o.updated_at
  FROM wellness_owner o
 WHERE o.garmin;

INSERT INTO wellness_upstream (
    date, source, hrv, hrv_method, resting_hr, weight, sleep_secs, updated_at
)
SELECT p.date, 'apple_health', p.hrv, p.hrv_method, p.resting_hr, p.weight, p.sleep_secs,
       p.updated_at
  FROM (SELECT o.date, o.updated_at,
               CASE WHEN o.hrv_method IS NOT NULL OR NOT o.served THEN o.hrv END AS hrv,
               CASE WHEN o.hrv_method IS NOT NULL OR NOT o.served
                    THEN o.hrv_method END AS hrv_method,
               CASE WHEN NOT o.served THEN o.resting_hr END AS resting_hr,
               CASE WHEN NOT o.served THEN o.weight END AS weight,
               CASE WHEN o.sleep_source IS 'platform' OR NOT o.served
                    THEN o.sleep_secs END AS sleep_secs
          FROM wellness_owner o
         WHERE NOT o.released AND NOT o.garmin) p
 WHERE p.hrv IS NOT NULL OR p.resting_hr IS NOT NULL OR p.weight IS NOT NULL
    OR p.sleep_secs IS NOT NULL;

INSERT INTO wellness_computed (date, ctl, atl, ramp_rate, eftp, updated_at)
SELECT c.date, c.ctl, c.atl, c.ramp_rate, c.eftp, c.updated_at
  FROM (SELECT o.date, o.updated_at,
               CASE WHEN o.source IS 'veloq' THEN o.ctl END AS ctl,
               CASE WHEN o.source IS 'veloq' THEN o.atl END AS atl,
               CASE WHEN o.source IS 'veloq' THEN o.ramp_rate END AS ramp_rate,
               o.veloq_eftp AS eftp
          FROM wellness_owner o
         WHERE NOT o.released) c
 WHERE c.ctl IS NOT NULL OR c.atl IS NOT NULL OR c.ramp_rate IS NOT NULL
    OR c.eftp IS NOT NULL;

DROP TABLE wellness_owner;
DROP TABLE wellness_split;
DROP TABLE wellness_read;

INSERT OR REPLACE INTO schema_info (key, value) VALUES ('wellness_resolve_pending', '1');
