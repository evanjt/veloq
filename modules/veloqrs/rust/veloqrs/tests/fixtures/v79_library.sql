-- The library a 0.4.0 install leaves on disk, at user_version 79.
-- Written by `examples/released_library.rs` on an engine whose migrations,
-- schema hooks, stored encodings and write paths are the 0.4.0 tag's, then
-- `sqlite3 .dump` with the user_version the dump leaves out appended.
-- Never regenerate it from a later build: it stands for what 0.4.0 wrote.
PRAGMA foreign_keys=OFF;
BEGIN TRANSACTION;
CREATE TABLE schema_info (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
INSERT INTO schema_info VALUES('named_backfill_done','1');
INSERT INTO schema_info VALUES('legacy_suppression_backfill_done','1');
INSERT INTO schema_info VALUES('orphan_superseded_repair_done','1');
INSERT INTO schema_info VALUES('section_geometry_baseline_v1','2026-12-21 02:25:46');
INSERT INTO schema_info VALUES('content_ids_v1','1');
INSERT INTO schema_info VALUES('indicator_version','7');
INSERT INTO schema_info VALUES('pass_rule_version','4');
INSERT INTO schema_info VALUES('schema_version','79');
INSERT INTO schema_info VALUES('last_migration','2026-12-21 02:25:47');
INSERT INTO schema_info VALUES('groups_match_rule','MatchConfig { perfect_threshold: 15.0, zero_threshold: 100.0, min_match_percentage: 55.0, min_route_distance: 500.0, max_distance_diff_ratio: 0.25, endpoint_threshold: 250.0, resample_count: 50, resample_spacing_meters: 50.0, min_resample_points: 20, max_resample_points: 200, simplification_tolerance: 0.0001, max_simplified_points: 100 }');
INSERT INTO schema_info VALUES('match_pct_backfilled_v1','1');
CREATE TABLE activities (
    id TEXT PRIMARY KEY,
    sport_type TEXT NOT NULL,
    min_lat REAL NOT NULL,
    max_lat REAL NOT NULL,
    min_lng REAL NOT NULL,
    max_lng REAL NOT NULL,
    created_at INTEGER DEFAULT (strftime('%s', 'now')),
    start_date INTEGER,
    name TEXT,
    distance_meters REAL,
    duration_secs INTEGER
, intervals_id TEXT);
INSERT INTO activities VALUES('lib-ride-1','Ride',46.20000000000000284,46.20238000000000511,7.349999999999999645,7.361899999999999444,1797819946,1761000000,'Morning loop',1200.0,240,'lib-ride-1');
INSERT INTO activities VALUES('lib-ride-2','Ride',46.20000000000000284,46.20238000000000511,7.349999999999999645,7.361899999999999444,1797819946,1761086400,'Lunch loop',1200.0,240,'lib-ride-2');
INSERT INTO activities VALUES('lib-ride-3','Ride',46.20000000000000284,46.20238000000000511,7.349999999999999645,7.361899999999999444,1797819946,1761172800,'Evening loop',1200.0,240,'lib-ride-3');
INSERT INTO activities VALUES('lib-run-1','Run',46.25,46.25157999999999703,7.400000000000000355,7.407900000000000596,1797819946,1761259200,'Lakeside run',1200.0,240,'lib-run-1');
CREATE TABLE signatures (
    activity_id TEXT PRIMARY KEY,
    points BLOB NOT NULL,
    start_point_lat REAL NOT NULL,
    start_point_lng REAL NOT NULL,
    end_point_lat REAL NOT NULL,
    end_point_lng REAL NOT NULL,
    total_distance REAL NOT NULL,
    point_count INTEGER NOT NULL,
    FOREIGN KEY (activity_id) REFERENCES activities(id) ON DELETE CASCADE
);
INSERT INTO signatures VALUES('lib-ride-1',X'c00f000000020080d3872ce09b81079825f8b901',46.20000000000000284,7.349999999999999645,46.20238000000000511,7.361899999999999444,953.308669203843693,2);
INSERT INTO signatures VALUES('lib-ride-2',X'c00f000000020080d3872ce09b81079825f8b901',46.20000000000000284,7.349999999999999645,46.20238000000000511,7.361899999999999444,953.308669203843693,2);
INSERT INTO signatures VALUES('lib-ride-3',X'c00f000000020080d3872ce09b81079825f8b901',46.20000000000000284,7.349999999999999645,46.20238000000000511,7.361899999999999444,953.308669203843693,2);
INSERT INTO signatures VALUES('lib-run-1',X'c00e0000000200a0e08d2c80a98707d818b87b',46.25,7.400000000000000355,46.25157999999999703,7.407900000000000596,632.3412790923410967,2);
CREATE TABLE gps_tracks (
    activity_id TEXT PRIMARY KEY,
    track_data BLOB NOT NULL,
    point_count INTEGER NOT NULL, elevation_source INTEGER NOT NULL DEFAULT 0, elevation_settled_version TEXT, elevation_state INTEGER NOT NULL DEFAULT 0, elevation_attempts INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (activity_id) REFERENCES activities(id) ON DELETE CASCADE
);
INSERT INTO gps_tracks VALUES('lib-ride-1',X'c0e8010000780180d3872ce09b8107904e28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a',120,0,NULL,0,0);
INSERT INTO gps_tracks VALUES('lib-ride-2',X'c0e8010000780180d3872ce09b8107904e28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a',120,0,NULL,0,0);
INSERT INTO gps_tracks VALUES('lib-ride-3',X'c0e8010000780180d3872ce09b8107904e28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a',120,0,NULL,0,0);
INSERT INTO gps_tracks VALUES('lib-run-1',X'c0480100005001a0e08d2c80a98707e05d28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a',80,0,NULL,0,0);
CREATE TABLE route_groups (
    id TEXT PRIMARY KEY,
    representative_id TEXT NOT NULL,
    activity_ids TEXT NOT NULL,
    sport_type TEXT NOT NULL,
    bounds_min_lat REAL,
    bounds_max_lat REAL,
    bounds_min_lng REAL,
    bounds_max_lng REAL
, activity_count INTEGER, activity_ids_blob BLOB, representative_chosen INTEGER NOT NULL DEFAULT 0);
INSERT INTO route_groups VALUES('lib-route-1','lib-ride-1','["lib-ride-1","lib-ride-2","lib-ride-3"]','Ride',46.20000000000000284,46.20239999999999725,7.349999999999999645,7.361900000000000332,3,NULL,0);
INSERT INTO route_groups VALUES('lib-route-2','lib-run-1','["lib-run-1"]','Run',46.25,46.25157999999999703,7.400000000000000355,7.407899999999999708,1,NULL,1);
CREATE TABLE route_names (
    route_id TEXT PRIMARY KEY,
    custom_name TEXT NOT NULL
);
INSERT INTO route_names VALUES('lib-route-2','Lakeside loop');
INSERT INTO route_names VALUES('lib-route-1','Vineyard loop');
CREATE TABLE activity_matches (
    route_id TEXT NOT NULL,
    activity_id TEXT NOT NULL,
    match_percentage REAL NOT NULL,
    direction TEXT NOT NULL, excluded INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (route_id, activity_id)
);
INSERT INTO activity_matches VALUES('lib-route-1','lib-ride-1',100.0,'same',0);
INSERT INTO activity_matches VALUES('lib-route-1','lib-ride-2',97.5,'same',0);
INSERT INTO activity_matches VALUES('lib-route-1','lib-ride-3',96.0,'same',0);
INSERT INTO activity_matches VALUES('lib-route-2','lib-run-1',100.0,'same',0);
CREATE TABLE activity_metrics (
    activity_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    date INTEGER NOT NULL,
    distance REAL NOT NULL,
    moving_time INTEGER NOT NULL,
    elapsed_time INTEGER NOT NULL,
    elevation_gain REAL NOT NULL,
    avg_hr INTEGER,
    avg_power INTEGER,
    sport_type TEXT NOT NULL
, training_load REAL, ftp INTEGER, power_z1 REAL DEFAULT 0, power_z2 REAL DEFAULT 0, power_z3 REAL DEFAULT 0, power_z4 REAL DEFAULT 0, power_z5 REAL DEFAULT 0, power_z6 REAL DEFAULT 0, power_z7 REAL DEFAULT 0, hr_z1 REAL DEFAULT 0, hr_z2 REAL DEFAULT 0, hr_z3 REAL DEFAULT 0, hr_z4 REAL DEFAULT 0, hr_z5 REAL DEFAULT 0, hr_z6 REAL DEFAULT 0, hr_z7 REAL DEFAULT 0);
INSERT INTO activity_metrics VALUES('lib-ride-1','Morning loop',1761000000,1200.0,240,260,30.0,142,210,'Ride',18.0,250,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0);
INSERT INTO activity_metrics VALUES('lib-ride-2','Lunch loop',1761086400,1200.0,240,260,30.0,142,210,'Ride',18.0,250,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0);
INSERT INTO activity_metrics VALUES('lib-ride-3','Evening loop',1761172800,1200.0,240,260,30.0,142,210,'Ride',18.0,250,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0);
INSERT INTO activity_metrics VALUES('lib-run-1','Lakeside run',1761259200,1200.0,240,260,30.0,142,210,'Run',18.0,250,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0);
CREATE TABLE time_streams (
    activity_id TEXT PRIMARY KEY,
    times BLOB NOT NULL,
    point_count INTEGER NOT NULL,
    FOREIGN KEY (activity_id) REFERENCES activities(id) ON DELETE CASCADE
);
INSERT INTO time_streams VALUES('lib-ride-1',X'c17900000078000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f202122232425262728292a2b2c2d2e2f303132333435363738393a3b3c3d3e3f404142434445464748494a4b4c4d4e4f505152535455565758595a5b5c5d5e5f606162636465666768696a6b6c6d6e6f7071727374757677',120);
INSERT INTO time_streams VALUES('lib-ride-2',X'c17900000078000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f202122232425262728292a2b2c2d2e2f303132333435363738393a3b3c3d3e3f404142434445464748494a4b4c4d4e4f505152535455565758595a5b5c5d5e5f606162636465666768696a6b6c6d6e6f7071727374757677',120);
INSERT INTO time_streams VALUES('lib-ride-3',X'c17900000078000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f202122232425262728292a2b2c2d2e2f303132333435363738393a3b3c3d3e3f404142434445464748494a4b4c4d4e4f505152535455565758595a5b5c5d5e5f606162636465666768696a6b6c6d6e6f7071727374757677',120);
INSERT INTO time_streams VALUES('lib-run-1',X'c15100000050000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f202122232425262728292a2b2c2d2e2f303132333435363738393a3b3c3d3e3f404142434445464748494a4b4c4d4e4f',80);
CREATE TABLE overlap_cache (
    activity_a TEXT NOT NULL,
    activity_b TEXT NOT NULL,
    has_overlap INTEGER NOT NULL,
    overlap_data BLOB,
    computed_at INTEGER NOT NULL,
    PRIMARY KEY (activity_a, activity_b)
);
INSERT INTO overlap_cache VALUES('lib-ride-1','lib-ride-2',1,X'0102030405',1761001100);
INSERT INTO overlap_cache VALUES('lib-ride-1','lib-run-1',0,NULL,1761001200);
CREATE TABLE athlete_profile (
    id TEXT PRIMARY KEY DEFAULT 'current',
    data TEXT NOT NULL,
    updated_at INTEGER NOT NULL
);
INSERT INTO athlete_profile VALUES('current','{"weight":70.5,"max_hr":182,"birth_year":null}',1761000200);
CREATE TABLE sport_settings (
    id TEXT PRIMARY KEY DEFAULT 'current',
    data TEXT NOT NULL,
    updated_at INTEGER NOT NULL
);
INSERT INTO sport_settings VALUES('current','{"Ride":{"ftp":250,"max_hr":182}}',1761000000);
CREATE TABLE processed_activities (
    activity_id TEXT PRIMARY KEY,
    processed_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO processed_activities VALUES('lib-ride-1','2025-10-21 06:10:00');
INSERT INTO processed_activities VALUES('lib-run-1','2025-10-24 06:10:00');
CREATE TABLE activity_heatmap (
    date TEXT PRIMARY KEY,
    intensity INTEGER NOT NULL,
    max_duration INTEGER NOT NULL,
    activity_count INTEGER NOT NULL
);
INSERT INTO activity_heatmap VALUES('2025-10-20',1,240,1);
INSERT INTO activity_heatmap VALUES('2025-10-21',1,240,1);
INSERT INTO activity_heatmap VALUES('2025-10-22',1,240,1);
INSERT INTO activity_heatmap VALUES('2025-10-23',1,240,1);
CREATE TABLE exercise_sets (
    activity_id TEXT NOT NULL,
    set_order INTEGER NOT NULL,
    exercise_category INTEGER NOT NULL,
    exercise_name INTEGER,
    set_type INTEGER NOT NULL,
    repetitions INTEGER,
    weight_kg REAL,
    duration_secs REAL,
    start_time INTEGER,
    PRIMARY KEY (activity_id, set_order)
);
INSERT INTO exercise_sets VALUES('lib-run-1',0,2,15,1,12,40.0,NULL,1761259300);
INSERT INTO exercise_sets VALUES('lib-run-1',1,2,15,0,NULL,NULL,60.0,1761259400);
CREATE TABLE fit_file_status (
    activity_id TEXT PRIMARY KEY,
    processed_at INTEGER NOT NULL,
    has_sets INTEGER NOT NULL DEFAULT 0
, outcome TEXT NOT NULL DEFAULT 'parsed');
INSERT INTO fit_file_status VALUES('lib-run-1',1761259500,1,'parsed');
INSERT INTO fit_file_status VALUES('lib-ride-3',1761172900,0,'parsed');
CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
);
INSERT INTO settings VALUES('__activity_body_fields','id,name,type,start_date_local,moving_time,elapsed_time,distance,total_elevation_gain,average_speed,max_speed,average_heartrate,max_heartrate,icu_average_watts,icu_pm_p_max,average_cadence,calories,icu_training_load,icu_intensity,decoupling,has_weather,average_weather_temp,icu_ftp,stream_types,skyline_chart_bytes,description,source,external_id,_note,icu_pm_ftp_watts,icu_zone_times,icu_hr_zone_times,icu_power_zones,icu_hr_zones,icu_rolling_ftp,icu_rolling_ftp_delta',1797819946);
INSERT INTO settings VALUES('__curve_removed_at:','1797819946',1797819946);
INSERT INTO settings VALUES('__detector_cutover','unified-1',1797819946);
INSERT INTO settings VALUES('unit_system','metric',1797819946);
INSERT INTO settings VALUES('__athlete_id','demo',1797819946);
CREATE TABLE activity_indicators (
    activity_id TEXT NOT NULL,
    indicator_type TEXT NOT NULL CHECK(indicator_type IN (
        'section_pr', 'route_pr', 'section_trend', 'route_trend'
    )),
    target_id TEXT NOT NULL,
    target_name TEXT NOT NULL DEFAULT '',
    direction TEXT NOT NULL DEFAULT 'same',
    lap_time REAL,
    trend INTEGER NOT NULL DEFAULT 0,
    computed_at INTEGER NOT NULL,
    PRIMARY KEY (activity_id, indicator_type, target_id, direction)
);
CREATE TABLE wellness (
    -- ISO-8601 YYYY-MM-DD day key (matches WellnessData.id in TS)
    date TEXT PRIMARY KEY,
    -- Training load metrics (either ctl/atl or ctlLoad/atlLoad depending on
    -- the intervals.icu athlete's settings - TS callers already coalesce
    -- these, so we store whichever is provided in the single column).
    ctl REAL,
    atl REAL,
    ramp_rate REAL,
    -- Recovery + vitals
    hrv REAL,
    resting_hr REAL,
    weight REAL,
    sleep_secs INTEGER,
    sleep_score REAL,
    -- Self-report (0-5 intervals.icu scale)
    soreness INTEGER,
    fatigue INTEGER,
    stress INTEGER,
    mood INTEGER,
    motivation INTEGER,
    -- Cache bookkeeping
    updated_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
, raw TEXT);
INSERT INTO wellness VALUES('2025-10-21',42.5,48.0,1.199999999999999956,61.0,48.0,70.5,27000,82.0,2,3,2,4,4,1761000100,NULL);
INSERT INTO wellness VALUES('2025-10-22',42.89999999999999858,46.5,0.9000000000000000222,63.0,47.0,70.40000000000000569,28200,85.0,1,2,2,4,5,1761086500,NULL);
CREATE TABLE activity_bodies (
    activity_id TEXT PRIMARY KEY,
    -- Start time as epoch seconds, so range queries do not parse JSON.
    date INTEGER NOT NULL,
    raw TEXT NOT NULL,
    updated_at INTEGER DEFAULT (strftime('%s', 'now'))
, intervals_id TEXT);
INSERT INTO activity_bodies VALUES('lib-ride-1',1761000000,'{"id":"lib-ride-1","type":"Ride","name":"Morning loop","icu_rolling_ftp":251.5,"icu_rolling_ftp_delta":1.5}',1797819946,NULL);
INSERT INTO activity_bodies VALUES('lib-ride-2',1761086400,'{"id":"lib-ride-2","type":"Ride","icu_rolling_ftp":248.0,"icu_rolling_ftp_delta":-3.5}',1797819946,NULL);
INSERT INTO activity_bodies VALUES('lib-ride-3',1761172800,'{"id":"lib-ride-3"}',1797819946,NULL);
INSERT INTO activity_bodies VALUES('lib-run-1',1761259200,'{"id":"lib-run-1"}',1797819946,NULL);
CREATE TABLE curve_bodies (
    -- 'power' or 'pace'
    kind TEXT NOT NULL,
    sport TEXT NOT NULL,
    days INTEGER NOT NULL,
    -- Gradient-adjusted pace. Always 0 for power curves.
    gap INTEGER NOT NULL DEFAULT 0,
    raw TEXT NOT NULL,
    updated_at INTEGER DEFAULT (strftime('%s', 'now')),
    PRIMARY KEY (kind, sport, days, gap)
);
INSERT INTO curve_bodies VALUES('power','Ride',42,0,'{"values":[420,380,310]}',1761000400);
INSERT INTO curve_bodies VALUES('pace','Run',42,1,'[]',NULL);
CREATE TABLE interval_bodies (
    activity_id TEXT PRIMARY KEY,
    raw TEXT NOT NULL,
    updated_at INTEGER DEFAULT (strftime('%s', 'now'))
);
INSERT INTO interval_bodies VALUES('lib-ride-1','[{"type":"WORK","start":0,"end":60}]',1761000700);
INSERT INTO interval_bodies VALUES('lib-ride-2','[]',NULL);
CREATE TABLE calendar_event_bodies (
    event_id TEXT PRIMARY KEY,
    -- Event day as epoch seconds, so range queries do not parse JSON.
    date INTEGER NOT NULL,
    raw TEXT NOT NULL,
    updated_at INTEGER DEFAULT (strftime('%s', 'now'))
);
INSERT INTO calendar_event_bodies VALUES('lib-event-1',1761350400,'{"id":"lib-event-1","name":"Hill repeats"}',1761000300);
INSERT INTO calendar_event_bodies VALUES('lib-event-2',0,'{}',NULL);
CREATE TABLE stream_bodies (
    activity_id TEXT NOT NULL,
    -- The requested series, comma-joined and sorted. A latlng-only preview and
    -- a full chart pull are different payloads for the same activity.
    types TEXT NOT NULL,
    raw TEXT NOT NULL,
    updated_at INTEGER DEFAULT (strftime('%s', 'now')),
    PRIMARY KEY (activity_id, types)
);
INSERT INTO stream_bodies VALUES('lib-ride-1','heartrate,latlng','{"heartrate":[120,121]}',1761001500);
INSERT INTO stream_bodies VALUES('lib-run-1','latlng','{}',NULL);
CREATE TABLE identity_state (
    key TEXT PRIMARY KEY,
    blob BLOB NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO identity_state VALUES('lib-identity-extra',X'00ff10','2025-10-21 06:00:00');
INSERT INTO identity_state VALUES('section_identity',X'05c7581f0000edd97b5054d71d07702ddae2f84a1b5bcd187c2593d04432bb2b20521b08d0411a9c500b269d50d7c3deb3bb67f7de739773ceae2c5143e223b5328d09b155cb58d302fbe0b58a22e6a11bc026b892984ada98d88cb419b1515bdb9869a4a3edec2e2cfe3a27fda7d3bfbaf7afcbddfbb9fb9873bedcefb9db83762f1798614ef8732d2ec490c6b7bfec4c39ac10ce75d583cd2e863977336cb69348de456b6ceb64d8e216666463186b988a48dee565b1ed9086990d9b35b77023d56c55759d45268d6da1f86b9cd462334382e891bcb3717554e85a15173ac566bbce48ad4ecd5c60171f9c7adee7219c54a9f8193f371ba29b71abdfa5ab5e95507c7ed2ca2d7e150922dc0a8ee417dfd57264faecf480aa53dbd8a1343b0b2dea6f0c60157ba2ef4823f94f5f887d1c087d95675ed521ac1f49e9ec01f09204faa7fcd4d60da12fede2be2100afc9605be59d37217ca37c60db35003f97c040f9e27011841fee6cab9e793bac8bb97ffb8e817f8ca83b21fcacf7f9ca6f023845f28ec15fb5cffb0d8064f60d56fc1d005325b0f55176f22e081f30549810803364f0d39c6a0461912d276d3380774860dbbe5b697e08d7ed9f9fba0fc03912d85ed037f017086b866e7eda0de03c19fc6487271bc286e9173e3a0be0dd12d8f1e2634b364118ff10b78dd5ba4512d8993be7ed7e08dff4b61c990ee0bd3238fcc153d3211c0eed38703f80e912183d690d84d1b15404e052093c68c467f702e8f8c682c73ceb0134c8e0b9079f1e86303a70360298298187eafeba142680e3bbf55f2fdd03608e0476a577bf0f13c0a1f47ebefc08802b65f0ccc6ad30011c9b6f7cb8e45d00f325f0704d8101268063afe1f8ccab001649e091455ff93d4c004797edc08d6900ae92c1370777c004700ceedff2f17d00964a60b7de900513c031f29ef59d0200cb24f0e8dc27fe0013c0f9a51925afac03b05c064f2cf8094c00e7dd854b9b6b017c42027bac1fe7c2047066d7cedef533002b25f0d8acc0459800ceb2d0df9eea0270bd0c76eb0d30019cb15f074045025f5997950713c0b96d41cff7ae006897c057a78e5e8609e0fc45c5cfbf9d0aa02a83ede13d30019cc7ea37a7df0ba04b025fabd85e0413c079b60fdd990fa090c19b8f5e8309e0bc3a5a78eb8700d648e0ebcd5f6dbc0012404d35def7272f801b25f078e9ef4a6002a84becd386760318ff0709ef018e5f6ffc0c2680ba72ff95130701dc2a79c7138d552fc30450d7bef74ef06d007f2481e1a2f4d53001d4ea1987767f0260bd0c5ebe3a0a1340dd59b8fb992f03b84b02df68e86a8109a036d7d6a84b007c49027bbfe55d0313403d71f0c9c7f300dc23837f7cf89f3001d473971e2e7812c04609ecdb39a5753d1c00d7172eced800e00109ec379d7a1c2680366bed94790d0036c9e007bb52600268e9f523292100fd1278f2d98a104c00ada06fe0cfa7016c93c05f3f30bf1226805639da76ee128021197c7738152680b6c1f8fcc9a9001e96c0f89dc2ed77c8da0b76165a0c608f04beb558453001b4d668e800f89a0c0e9866c204d04efe3667fb0f000c4be080ebefc76002681766ceaff600d82f81a7e6bd6ebd1f7ec7d1c25b952f02f8960c86b77c0d26009d533b5cdc01e069098cd8571d8709401f3ad86f3a05e019093c7dc72c074c00baea922f6d04c021193c3a34172600b52cfcf1b41400df97c041f3de3e980074d35af5fa4200cfc7606bb47a09b34577539112b412c68599634c270719168461c58c443898a86ebccee7c25421d456e7d39942285227fb156c219c78706f73acd04d6e62fa063ed1e59ef5318c5433518e21b7d0cdc6e52b96e71857acc8ccce316599e37dcfc7b125dadc3e9a34f797ffe9bc268a341c0e7097ce44b9d7859bd6100527ab221c24c9aa98582b4856c5f87a48b22a26168b925531313b9255716c7624abe2f8526ab22a266647b22a8ecd8e64551c9f1dc9aa98981dc9aa38363bfe7faa620fc3d1c784980a2488073f6211c44384b74439d0055f5983a80d875b51e204de1054495506230ace304eec9a26769785c6cf2ed359f497e50ddb82e3874a9489134d412e10132554c13573fc982ab1bdb20e857081a805afc602331ec9df145fc50d2884c5ab6513471a965fd3f83fb8e6b2ffea9ac1582b2f8c95f22ffa6a1de33f4f394316cceb82169d5a8982a90547f2ae9c8e6e8321bd8a63167f2a1abf5a3bf260866cf8fb2e869192786cdbe6d2091545987222bcbb9ab905a938dc4e7805c7ac085b09c54a6f800b54455422bc0916c494118b3dfa74f8b98ec433ad6244e8eaf0c4dfa53ae7abc39dc8632b6648c16598593015e14e0dd580036d5c30446c764131e7e166a78a380fb7105e4aaca2b78921ea0cfb3c9871a2d3c901b74b41022b8f8870c0c2707cf7dc3d2683293bc368ca3019cb0da65c53566e66f64339a6accc6cd3b2cc150f1a0cb906438b8d210fe6754dd1658e972646d6170ccc406ce4ba6986d1af111a5d1ca99ed48298eea64addbf00','2026-12-21 02:25:47');
CREATE TABLE IF NOT EXISTS "section_activities" (
    section_id TEXT NOT NULL,
    activity_id TEXT NOT NULL,
    direction TEXT NOT NULL DEFAULT 'same',
    start_index INTEGER NOT NULL DEFAULT 0,
    end_index INTEGER NOT NULL DEFAULT 0,
    distance_meters REAL NOT NULL DEFAULT 0,
    lap_time REAL,
    lap_pace REAL,
    excluded INTEGER NOT NULL DEFAULT 0,
    avg_hr REAL, coverage REAL, avg_power REAL, hr_empty INTEGER NOT NULL DEFAULT 0, power_empty INTEGER NOT NULL DEFAULT 0, time_empty INTEGER NOT NULL DEFAULT 0, projected_m REAL,
    PRIMARY KEY (section_id, activity_id, start_index),
    FOREIGN KEY (section_id) REFERENCES sections(id) ON DELETE CASCADE,
    FOREIGN KEY (activity_id) REFERENCES activities(id) ON DELETE CASCADE
);
INSERT INTO section_activities VALUES('auto_1797819946825__00000','lib-ride-1','same',20,80,470.0,61.0,7.704918032786885363,0,NULL,1.0,NULL,0,0,0,NULL);
INSERT INTO section_activities VALUES('auto_1797819946825__00000','lib-ride-2','same',20,80,470.0,58.5,8.034188034188034066,0,NULL,1.0,NULL,0,0,0,NULL);
INSERT INTO section_activities VALUES('auto_1797819946825__00000','lib-ride-3','same',20,80,470.0,63.20000000000000284,7.436708860759493334,0,NULL,1.0,NULL,0,0,0,NULL);
INSERT INTO section_activities VALUES('custom_1797819946830__00000','lib-run-1','same',10,60,390.0,95.0,4.099999999999999644,0,NULL,1.0,NULL,0,0,0,NULL);
CREATE TABLE section_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    section_id TEXT NOT NULL,
    at TEXT NOT NULL DEFAULT (datetime('now')),
    kind TEXT NOT NULL,
    details TEXT,
    geometry_version INTEGER
);
INSERT INTO section_history VALUES(1,'auto_1797819946825__00000','2026-12-21 02:25:46','superseded','{"overlap_fraction":1.0,"superseded_by":"custom_1797819946827__00000"}',NULL);
INSERT INTO section_history VALUES(2,'custom_1797819946827__00000','2026-12-21 02:25:46','superseded','{"overlap_fraction":1.0,"supersedes":"auto_1797819946825__00000"}',NULL);
INSERT INTO section_history VALUES(3,'custom_1797819946827__00000','2026-12-21 02:25:46','archived','{"created_at":"2026-12-21T02:25:46.827733739+00:00","distance_meters":470.0,"name":"Old drag","sport_type":"Ride","visit_count":3}',1);
INSERT INTO section_history VALUES(4,'custom_1797819946827__00000','2026-12-21 02:25:46','superseded','{"distance_meters":470.0,"name":"Old drag","overlap_fraction":null,"superseded_by":"auto_1797819946825__00000"}',NULL);
INSERT INTO section_history VALUES(5,'auto_1797819946825__00000','2026-12-21 02:25:46','superseded','{"overlap_fraction":null,"supersedes":"custom_1797819946827__00000"}',NULL);
INSERT INTO section_history VALUES(6,'auto_1797819946825__00000','2026-12-21 02:25:46','renamed','{"from":"Section 1","to":"Vineyard climb"}',NULL);
CREATE TABLE section_geometry (
    section_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    encoding INTEGER NOT NULL DEFAULT 1,
    blob BLOB NOT NULL,
    milestone INTEGER NOT NULL DEFAULT 0,
    rep_activity_id TEXT,
    rep_start_index INTEGER,
    rep_end_index INTEGER,
    source TEXT CHECK(source IS NULL OR source IN ('exact', 'consensus', 'orphaned')), point_count INTEGER,
    PRIMARY KEY (section_id, version)
);
INSERT INTO section_geometry VALUES('custom_1797819946827__00000',1,'2026-12-21 02:25:46',1,X'3c01a0d9872c80bb8107d84f28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a',1,'lib-ride-1',20,81,'orphaned',NULL);
INSERT INTO section_geometry VALUES('auto_1797819946825__00000',1,'2026-12-21 02:25:46',1,X'3c01a0d9872c80bb8107d84f28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a',1,NULL,NULL,NULL,'consensus',NULL);
CREATE TABLE section_pins (
    section_id TEXT PRIMARY KEY,
    version INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO section_pins VALUES('auto_1797819946825__00000',1,'2026-12-21 02:25:46');
INSERT INTO section_pins VALUES('custom_1794381811072__00001',2,'2025-10-22 06:00:00');
CREATE TABLE evidence_cache (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    config_digest TEXT NOT NULL,
    folded_ids BLOB NOT NULL,
    cache BLOB NOT NULL,
    updated_at INTEGER NOT NULL
, dirty_clusters INTEGER);
INSERT INTO evidence_cache VALUES(1,'digest-a',X'0102',X'0a0b0c',1761000500,NULL);
CREATE TABLE activity_streams (
    activity_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    data BLOB NOT NULL,
    sample_count INTEGER NOT NULL,
    updated_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
    PRIMARY KEY (activity_id, kind)
);
INSERT INTO activity_streams VALUES('lib-ride-1','heartrate',X'c17c000000780101f0010202020202020202020202020202020202020202020202020202020202020202020202020202024d0202020202020202020202020202020202020202020202020202020202020202020202020202024d020202020202020202020202020202020202020202020202020202020202020202020202020202',120,1797819946);
INSERT INTO activity_streams VALUES('lib-ride-2','heartrate',X'c17c000000780101f0010202020202020202020202020202020202020202020202020202020202020202020202020202024d0202020202020202020202020202020202020202020202020202020202020202020202020202024d020202020202020202020202020202020202020202020202020202020202020202020202020202',120,1797819946);
INSERT INTO activity_streams VALUES('lib-ride-3','heartrate',X'c17c000000780101f0010202020202020202020202020202020202020202020202020202020202020202020202020202024d0202020202020202020202020202020202020202020202020202020202020202020202020202024d020202020202020202020202020202020202020202020202020202020202020202020202020202',120,1797819946);
INSERT INTO activity_streams VALUES('lib-run-1','heartrate',X'c154000000500101f0010202020202020202020202020202020202020202020202020202020202020202020202020202024d020202020202020202020202020202020202020202020202020202020202020202020202020202',80,1797819946);
CREATE TABLE recordings (
    id TEXT PRIMARY KEY,
    fit_path TEXT NOT NULL,
    streams_path TEXT,
    activity_type TEXT NOT NULL,
    name TEXT NOT NULL,
    start_time INTEGER NOT NULL,
    duration_seconds INTEGER NOT NULL,
    distance_meters REAL NOT NULL,
    elevation_gain REAL,
    avg_heartrate REAL,
    paired_event_id INTEGER,
    created_at INTEGER NOT NULL,
    upload_status TEXT NOT NULL,
    retry_count INTEGER NOT NULL DEFAULT 0,
    last_attempt_at INTEGER,
    last_error TEXT,
    intervals_activity_id TEXT,
    engine_activity_id TEXT
, engine_reconciled INTEGER NOT NULL DEFAULT 0, athlete_id TEXT, kind TEXT NOT NULL DEFAULT 'fit', notes TEXT, rpe INTEGER, rpe_sent INTEGER NOT NULL DEFAULT 0, upload_in_doubt INTEGER NOT NULL DEFAULT 0);
INSERT INTO recordings VALUES('lib-rec-pending','recordings/lib-rec-pending.fit','recordings/lib-rec-pending.streams','Ride','Garage session',1761350400,1800,14200.5,120.0,138.0,NULL,1761352300,'pending',2,1761352400,'timeout',NULL,NULL,0,'demo','fit','Felt flat',6,0,0);
INSERT INTO recordings VALUES('lib-rec-uploaded','recordings/lib-rec-uploaded.fit',NULL,'Run','Harbour jog',1761436800,2400,6100.0,NULL,151.0,NULL,1761439300,'uploaded',0,1761439400,NULL,'i900001','lib-run-1',1,'demo','fit',NULL,NULL,0,0);
CREATE TABLE job_attempts (
    -- `kind` plus its ordered discriminants, joined by colons, which is the
    -- vocabulary `spawn_once` already writes at seven call sites. A key over an
    -- unbounded list is the count and a hash of it, never the list.
    key TEXT PRIMARY KEY,

    -- Failures behind this key. Zero for a key that has only ever been claimed,
    -- so a lease a restart frees is not also in a backoff.
    attempts INTEGER NOT NULL DEFAULT 0,

    -- When the last attempt started or ended, in epoch milliseconds. The
    -- backoff is measured from it.
    last_attempt_at INTEGER,

    -- What the last failure said, for a caller that has to show it.
    last_error TEXT,

    -- Why the last attempt was refused, named from the `FfiStartOutcome`
    -- taxonomy so nothing re-derives it from an error string.
    last_refusal TEXT,

    -- The lease, and it is a generation rather than a deadline. The engine
    -- mints one at init, and a row is held only while this equals the current
    -- generation, so every row a dead process left behind is free the moment
    -- the next launch mints, whether that process exited cleanly, was killed or
    -- panicked. A deadline alone would strand a row for its whole duration
    -- after a crash, which is the failure sections/conditioning.rs argues
    -- against in writing.
    --
    -- The within-run stall is a second mechanism and not this one. It is not
    -- built here: nothing yet holds a lease long enough for it to matter, and a
    -- deadline nobody needs is a column that lies.
    lease_gen INTEGER NOT NULL DEFAULT 0
);
INSERT INTO job_attempts VALUES('detection:auto',2,1761000800000,'disk full','busy',3);
INSERT INTO job_attempts VALUES('elevation:backfill',0,NULL,NULL,NULL,0);
CREATE TABLE activity_stream_backfill (
    activity_id TEXT PRIMARY KEY,
    attempts INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
, withheld INTEGER NOT NULL DEFAULT 0, settled_version TEXT);
INSERT INTO activity_stream_backfill VALUES('lib-ride-3',2,1761000500,1,'stream-1');
INSERT INTO activity_stream_backfill VALUES('lib-run-1',0,1761000600,0,NULL);
CREATE TABLE eftp_changes (
    activity_id TEXT PRIMARY KEY,
    date INTEGER NOT NULL,
    eftp REAL NOT NULL,
    delta REAL NOT NULL,
    activity_name TEXT NOT NULL
);
INSERT INTO eftp_changes VALUES('lib-ride-1',1761000000,251.5,1.5,'Morning loop');
INSERT INTO eftp_changes VALUES('lib-ride-2',1761086400,248.0,-3.5,'');
CREATE TABLE activity_census (
    athlete_id TEXT NOT NULL,
    intervals_id TEXT NOT NULL,
    start_date_local TEXT,
    created TEXT,
    icu_sync_date TEXT,
    census_at TEXT NOT NULL DEFAULT (datetime('now')), fetched_sync_date TEXT, has_latlng INTEGER NOT NULL DEFAULT 0, track_refusal TEXT, track_refused_sync_date TEXT, track_fetch_failures INTEGER NOT NULL DEFAULT 0, track_failed_sync_date TEXT, has_series INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (athlete_id, intervals_id)
);
INSERT INTO activity_census VALUES('demo','lib-ride-1','2025-10-21T06:00:00','2025-10-21T00:00:00Z','2025-10-21T00:10:00Z','2026-12-21 02:25:46','2025-10-21T00:10:00Z',1,NULL,NULL,0,NULL,1);
INSERT INTO activity_census VALUES('demo','lib-ride-2','2025-10-22T06:00:00','2025-10-22T00:00:00Z','2025-10-22T00:10:00Z','2026-12-21 02:25:46','2025-10-22T00:10:00Z',1,NULL,NULL,0,NULL,1);
INSERT INTO activity_census VALUES('demo','lib-ride-3','2025-10-23T06:00:00','2025-10-23T00:00:00Z','2025-10-23T00:10:00Z','2026-12-21 02:25:46','2025-10-23T00:10:00Z',1,NULL,NULL,0,NULL,1);
INSERT INTO activity_census VALUES('demo','lib-run-1','2025-10-24T06:00:00','2025-10-24T00:00:00Z','2025-10-24T00:10:00Z','2026-12-21 02:25:46','2025-10-24T00:10:00Z',1,NULL,NULL,0,NULL,1);
CREATE TABLE IF NOT EXISTS "pace_history" (
    date INTEGER NOT NULL,
    sport_type TEXT NOT NULL,
    critical_speed REAL NOT NULL,
    d_prime REAL,
    r2 REAL,
    window_days INTEGER,
    PRIMARY KEY (date, sport_type, window_days)
);
INSERT INTO pace_history VALUES(1761000000,'Run',3.850000000000000088,12500.0,0.969999999999999974,42);
INSERT INTO pace_history VALUES(1761086400,'Run',3.899999999999999912,NULL,NULL,NULL);
CREATE TABLE push_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts INTEGER NOT NULL,
    activity_id TEXT NOT NULL,
    outcome TEXT NOT NULL,
    detail TEXT
, posted_title TEXT, posted_body TEXT);
INSERT INTO push_runs VALUES(1,1761001300,'lib-ride-1','posted','ok','New best','Your fastest lap yet');
INSERT INTO push_runs VALUES(2,1761001400,'lib-run-1','skipped',NULL,NULL,NULL);
CREATE TABLE route_numbers (
    route_id TEXT PRIMARY KEY NOT NULL,
    number INTEGER NOT NULL UNIQUE CHECK (number > 0)
);
INSERT INTO route_numbers VALUES('lib-route-2',2);
INSERT INTO route_numbers VALUES('lib-route-1',1);
CREATE TABLE section_numbers (
    section_id TEXT PRIMARY KEY NOT NULL,
    number INTEGER NOT NULL UNIQUE CHECK (number > 0)
);
INSERT INTO section_numbers VALUES('auto_1797819946825__00000',1);
INSERT INTO section_numbers VALUES('custom_1797819946827__00000',2);
INSERT INTO section_numbers VALUES('custom_1797819946830__00000',3);
CREATE TABLE section_forced_matches (
    section_id TEXT NOT NULL,
    activity_id TEXT NOT NULL,
    forced_at INTEGER NOT NULL,
    PRIMARY KEY (section_id, activity_id)
);
INSERT INTO section_forced_matches VALUES('lib-forced-section','lib-ride-2',1761100000);
INSERT INTO section_forced_matches VALUES('lib-forced-section','lib-ride-3',0);
CREATE TABLE section_rank_inputs (
    section_id TEXT NOT NULL,
    sport_type TEXT NOT NULL,
    traversal_count INTEGER NOT NULL,
    last_date INTEGER NOT NULL,
    improvement_score REAL NOT NULL,
    improvement_change REAL,
    improvement_basis INTEGER,
    anomaly_score REAL NOT NULL,
    best_time_secs REAL NOT NULL,
    best_date REAL,
    median_recent_secs REAL NOT NULL,
    trend INTEGER NOT NULL,
    PRIMARY KEY (section_id, sport_type)
) WITHOUT ROWID;
INSERT INTO section_rank_inputs VALUES('auto_1797819946825__00000','Ride',3,1761172800,0.4819672131147541006,-0.03606557377049184749,1,0.3992911138638188807,58.5,1761086400.0,61.0,0);
INSERT INTO section_rank_inputs VALUES('custom_1797819946830__00000','Run',1,1761259200,0.5,NULL,NULL,0.0,95.0,1761259200.0,95.0,0);
CREATE TABLE section_rank_dirty (
    section_id TEXT PRIMARY KEY
) WITHOUT ROWID;
CREATE TABLE section_rank_dirty_activity (
    activity_id TEXT PRIMARY KEY
) WITHOUT ROWID;
CREATE TABLE route_line_layer (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    generation INTEGER NOT NULL,
    route_count INTEGER NOT NULL,
    layer BLOB NOT NULL
);
INSERT INTO route_line_layer VALUES(1,0,1,X'01c11f000000010b6c69622d726f7574652d3101010f020080d3872ce09b81079825f8b901');
CREATE TABLE activity_climb_bests (
    activity_id TEXT NOT NULL,
    window_s INTEGER NOT NULL,
    start_idx INTEGER NOT NULL,
    end_idx INTEGER NOT NULL,
    vam REAL NOT NULL,
    PRIMARY KEY (activity_id, window_s),
    FOREIGN KEY (activity_id) REFERENCES activities(id) ON DELETE CASCADE
) WITHOUT ROWID;
INSERT INTO activity_climb_bests VALUES('lib-ride-1',15,0,15,1800.0);
INSERT INTO activity_climb_bests VALUES('lib-ride-1',30,0,30,1800.0);
INSERT INTO activity_climb_bests VALUES('lib-ride-1',60,0,60,1800.0);
INSERT INTO activity_climb_bests VALUES('lib-ride-2',15,0,15,1800.0);
INSERT INTO activity_climb_bests VALUES('lib-ride-2',30,0,30,1800.0);
INSERT INTO activity_climb_bests VALUES('lib-ride-2',60,0,60,1800.0);
INSERT INTO activity_climb_bests VALUES('lib-ride-3',15,0,15,1800.0);
INSERT INTO activity_climb_bests VALUES('lib-ride-3',30,0,30,1800.0);
INSERT INTO activity_climb_bests VALUES('lib-ride-3',60,0,60,1800.0);
INSERT INTO activity_climb_bests VALUES('lib-run-1',15,0,15,1800.0);
INSERT INTO activity_climb_bests VALUES('lib-run-1',30,0,30,1800.0);
INSERT INTO activity_climb_bests VALUES('lib-run-1',60,0,60,1800.0);
CREATE TABLE IF NOT EXISTS "section_intents" (
    id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('disabled', 'deleted', 'named', 'fixed', 'lift')),
    polyline_json TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    name TEXT,
    sport_type TEXT,
    polyline_blob BLOB,
    PRIMARY KEY (id, kind)
);
INSERT INTO section_intents VALUES('ni_1797819946852_auto_1797819946825__00000','named',NULL,'2026-12-21 02:25:46','Vineyard climb','Ride',X'c0f80000003c01a0d9872c80bb8107d84f28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a');
INSERT INTO section_intents VALUES('lib-intent-1','named',NULL,'2025-10-21 06:00:00','Quarry road','Ride',X'c0200000000601c0ed932cc0c39307b06d28c8010a28c8010a28c8010a28c8010a28c8010a');
INSERT INTO section_intents VALUES('lib-intent-2','disabled',NULL,'2025-10-22 06:00:00',NULL,NULL,X'c020000000060180a6962ca0b68d07c86528c8010a28c8010a28c8010a28c8010a28c8010a');
CREATE TABLE job_runs (
    -- detection, elevationBackfill, streamBackfill or cutover.
    job TEXT NOT NULL PRIMARY KEY,

    -- When the run finished, in epoch milliseconds.
    finished_at INTEGER NOT NULL,

    -- complete, partial, failed, paused or stopped.
    outcome TEXT NOT NULL,

    -- Items the run took on.
    handled INTEGER NOT NULL DEFAULT 0,

    added INTEGER NOT NULL DEFAULT 0,
    changed INTEGER NOT NULL DEFAULT 0,
    retired INTEGER NOT NULL DEFAULT 0,
    failed INTEGER NOT NULL DEFAULT 0
);
INSERT INTO job_runs VALUES('detection',1761000900000,'complete',40,5,2,1,0);
INSERT INTO job_runs VALUES('streamBackfill',1761001000000,'partial',0,0,0,0,3);
CREATE TABLE activity_new_ground (
    activity_id TEXT NOT NULL PRIMARY KEY,
    tiles INTEGER NOT NULL,
    new_tiles INTEGER NOT NULL,
    FOREIGN KEY (activity_id) REFERENCES activities(id) ON DELETE CASCADE
) WITHOUT ROWID;
INSERT INTO activity_new_ground VALUES('lib-ride-1',120,14);
INSERT INTO activity_new_ground VALUES('lib-run-1',80,0);
CREATE TABLE section_list_counts (
    section_type TEXT NOT NULL,
    user_defined INTEGER NOT NULL,
    removed INTEGER NOT NULL,
    n INTEGER NOT NULL,
    PRIMARY KEY (section_type, user_defined, removed)
) WITHOUT ROWID;
INSERT INTO section_list_counts VALUES('auto',0,0,1);
INSERT INTO section_list_counts VALUES('custom',1,0,1);
CREATE TABLE route_group_sizes (
    activity_count INTEGER NOT NULL PRIMARY KEY,
    n INTEGER NOT NULL
) WITHOUT ROWID;
INSERT INTO route_group_sizes VALUES(1,1);
INSERT INTO route_group_sizes VALUES(3,1);
CREATE TABLE swim_lengths (
    activity_id TEXT NOT NULL,
    length_index INTEGER NOT NULL,
    start_time INTEGER,
    elapsed_secs REAL,
    timer_secs REAL,
    length_type INTEGER,
    swim_stroke INTEGER,
    total_strokes INTEGER,
    avg_speed REAL,
    PRIMARY KEY (activity_id, length_index)
);
INSERT INTO swim_lengths VALUES('lib-swim-1',0,1761436800,32.5,31.0,0,2,18,0.7700000000000000177);
INSERT INTO swim_lengths VALUES('lib-swim-1',1,NULL,NULL,NULL,NULL,NULL,NULL,NULL);
CREATE TABLE pool_swims (
    activity_id TEXT PRIMARY KEY,
    pool_length_m REAL
);
INSERT INTO pool_swims VALUES('lib-swim-1',25.0);
INSERT INTO pool_swims VALUES('lib-swim-2',NULL);
CREATE TABLE activity_sync_failures (
    activity_id TEXT PRIMARY KEY,
    message TEXT NOT NULL,
    failed_at INTEGER NOT NULL
);
INSERT INTO activity_sync_failures VALUES('lib-ride-3','timeout while fetching the streams',1761001000);
INSERT INTO activity_sync_failures VALUES('lib-fail-2','',0);
CREATE TABLE activity_held_back (
    activity_id TEXT PRIMARY KEY,
    source TEXT,
    external_id TEXT
);
INSERT INTO activity_held_back VALUES('lib-held-1','device','ext-4401');
INSERT INTO activity_held_back VALUES('lib-held-2',NULL,NULL);
CREATE TABLE garmin_link_unresolved (
    activity_id TEXT PRIMARY KEY,
    candidates INTEGER NOT NULL
);
INSERT INTO garmin_link_unresolved VALUES('lib-ride-1',2);
INSERT INTO garmin_link_unresolved VALUES('lib-ride-2',0);
CREATE TABLE IF NOT EXISTS "sections" (
                 id TEXT PRIMARY KEY,
                 section_type TEXT NOT NULL CHECK(section_type IN ('auto', 'custom')),
                 name TEXT,
                 sport_type TEXT NOT NULL,
                 polyline_json TEXT,
                 distance_meters REAL NOT NULL,
                 representative_activity_id TEXT,
                 confidence REAL,
                 observation_count INTEGER,
                 average_spread REAL,
                 point_density_json TEXT,
                 scale TEXT,
                 version INTEGER DEFAULT 1,
                 is_user_defined INTEGER DEFAULT 0,
                 stability REAL,
                 source_activity_id TEXT,
                 start_index INTEGER,
                 end_index INTEGER,
                 created_at TEXT NOT NULL DEFAULT (datetime('now')),
                 updated_at TEXT,
                 bounds_min_lat REAL,
                 bounds_max_lat REAL,
                 bounds_min_lng REAL,
                 bounds_max_lng REAL,
                 original_polyline_json TEXT,
                 disabled INTEGER NOT NULL DEFAULT 0,
                 superseded_by TEXT DEFAULT NULL,
                 consensus_state_blob BLOB,
                 polyline_blob BLOB,
                 point_density_blob BLOB,
                 visit_count INTEGER NOT NULL DEFAULT 0,
                 rep_start_index INTEGER,
                 rep_end_index INTEGER,
                 geometry_source TEXT
                     CHECK(geometry_source IS NULL
                           OR geometry_source IN ('exact', 'consensus', 'orphaned')),
                 elevation_gain_m REAL,
                 avg_grade_percent REAL,
                 activity_count INTEGER NOT NULL DEFAULT 0,
                 sport_types TEXT,
                 elevation_loss_m REAL,
                 max_grade_percent REAL,
                 straightness REAL,
                 klass TEXT,
                 is_lift INTEGER NOT NULL DEFAULT 0,
                 rank_score REAL,
                 sport_rank_score REAL
             , "original_polyline_blob" BLOB);
INSERT INTO sections VALUES('auto_1797819946825__00000','auto',NULL,'Ride',NULL,470.0,NULL,0.9000000000000000222,3,NULL,NULL,NULL,1,0,NULL,NULL,NULL,NULL,'2026-12-21T02:25:46.825462349+00:00',NULL,46.2004000000000019,46.20157999999999988,7.351999999999999424,7.357899999999999885,NULL,0,NULL,NULL,X'c0f80000003c01a0d9872c80bb8107d84f28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a',NULL,3,NULL,NULL,'consensus',NULL,NULL,3,'Ride',NULL,NULL,NULL,NULL,0,NULL,NULL,NULL);
INSERT INTO sections VALUES('custom_1797819946830__00000','custom','Lake sprint','Run',NULL,390.0,'lib-run-1',NULL,NULL,NULL,NULL,NULL,1,1,NULL,'lib-run-1',10,60,'2026-12-21T02:25:46.830252401+00:00',NULL,46.25019999999999954,46.25117999999999797,7.40100000000000069,7.405899999999999928,NULL,0,NULL,NULL,X'c0d00000003201b0e38d2cd0b88707c45e28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a',NULL,1,10,61,'exact',NULL,NULL,1,'Run',NULL,NULL,NULL,NULL,0,NULL,NULL,NULL);
INSERT INTO sqlite_sequence VALUES('section_history',6);
INSERT INTO sqlite_sequence VALUES('push_runs',2);
CREATE TRIGGER section_activities_visit_count_ai
             AFTER INSERT ON section_activities WHEN NOT EXISTS (SELECT 1 FROM schema_info WHERE key = 'section_summary_bulk') BEGIN
                 UPDATE sections SET visit_count = (SELECT COUNT(*) FROM section_activities sa
         JOIN sections s ON s.id = sa.section_id
         WHERE sa.section_id = NEW.section_id AND sa.excluded = 0 AND sa.direction != 'partial' AND (CASE WHEN sa.coverage IS NOT NULL THEN sa.coverage >= 0.9 WHEN s.distance_meters IS NULL OR s.distance_meters <= 0 THEN 1 ELSE sa.distance_meters >= s.distance_meters * 0.7 END)) WHERE id = NEW.section_id;
             END;
CREATE TRIGGER section_activities_visit_count_ad
             AFTER DELETE ON section_activities BEGIN
                 UPDATE sections SET visit_count = (SELECT COUNT(*) FROM section_activities sa
         JOIN sections s ON s.id = sa.section_id
         WHERE sa.section_id = OLD.section_id AND sa.excluded = 0 AND sa.direction != 'partial' AND (CASE WHEN sa.coverage IS NOT NULL THEN sa.coverage >= 0.9 WHEN s.distance_meters IS NULL OR s.distance_meters <= 0 THEN 1 ELSE sa.distance_meters >= s.distance_meters * 0.7 END)) WHERE id = OLD.section_id;
             END;
CREATE TRIGGER section_activities_visit_count_au
             AFTER UPDATE OF excluded, direction, coverage, distance_meters ON section_activities
             WHEN NOT EXISTS (SELECT 1 FROM schema_info WHERE key = 'section_summary_bulk') BEGIN
                 UPDATE sections SET visit_count = (SELECT COUNT(*) FROM section_activities sa
         JOIN sections s ON s.id = sa.section_id
         WHERE sa.section_id = NEW.section_id AND sa.excluded = 0 AND sa.direction != 'partial' AND (CASE WHEN sa.coverage IS NOT NULL THEN sa.coverage >= 0.9 WHEN s.distance_meters IS NULL OR s.distance_meters <= 0 THEN 1 ELSE sa.distance_meters >= s.distance_meters * 0.7 END)) WHERE id = NEW.section_id;
             END;
CREATE TRIGGER section_activities_visit_count_amove
             AFTER UPDATE OF section_id ON section_activities BEGIN
                 UPDATE sections SET visit_count = (SELECT COUNT(*) FROM section_activities sa
         JOIN sections s ON s.id = sa.section_id
         WHERE sa.section_id = NEW.section_id AND sa.excluded = 0 AND sa.direction != 'partial' AND (CASE WHEN sa.coverage IS NOT NULL THEN sa.coverage >= 0.9 WHEN s.distance_meters IS NULL OR s.distance_meters <= 0 THEN 1 ELSE sa.distance_meters >= s.distance_meters * 0.7 END)) WHERE id = NEW.section_id;
                 UPDATE sections SET visit_count = (SELECT COUNT(*) FROM section_activities sa
         JOIN sections s ON s.id = sa.section_id
         WHERE sa.section_id = OLD.section_id AND sa.excluded = 0 AND sa.direction != 'partial' AND (CASE WHEN sa.coverage IS NOT NULL THEN sa.coverage >= 0.9 WHEN s.distance_meters IS NULL OR s.distance_meters <= 0 THEN 1 ELSE sa.distance_meters >= s.distance_meters * 0.7 END)) WHERE id = OLD.section_id;
             END;
CREATE TRIGGER section_activities_visit_count_section_au
             AFTER UPDATE OF distance_meters ON sections BEGIN
                 UPDATE sections SET visit_count = (SELECT COUNT(*) FROM section_activities sa
         JOIN sections s ON s.id = sa.section_id
         WHERE sa.section_id = NEW.id AND sa.excluded = 0 AND sa.direction != 'partial' AND (CASE WHEN sa.coverage IS NOT NULL THEN sa.coverage >= 0.9 WHEN s.distance_meters IS NULL OR s.distance_meters <= 0 THEN 1 ELSE sa.distance_meters >= s.distance_meters * 0.7 END)) WHERE id = NEW.id;
             END;
CREATE TRIGGER section_activities_summary_ai
             AFTER INSERT ON section_activities WHEN NOT EXISTS (SELECT 1 FROM schema_info WHERE key = 'section_summary_bulk') BEGIN UPDATE sections SET
                     activity_count = (
                         SELECT COUNT(DISTINCT activity_id) FROM section_activities
                         WHERE section_id = NEW.section_id AND excluded = 0),
                     sport_types = (SELECT GROUP_CONCAT(DISTINCT COALESCE(am.sport_type, a.sport_type)) FROM section_activities sa
         JOIN activities a ON a.id = sa.activity_id
         LEFT JOIN activity_metrics am ON am.activity_id = sa.activity_id
         WHERE sa.section_id = NEW.section_id)
                 WHERE id = NEW.section_id; END;
CREATE TRIGGER section_activities_summary_ad
             AFTER DELETE ON section_activities BEGIN UPDATE sections SET
                     activity_count = (
                         SELECT COUNT(DISTINCT activity_id) FROM section_activities
                         WHERE section_id = OLD.section_id AND excluded = 0),
                     sport_types = (SELECT GROUP_CONCAT(DISTINCT COALESCE(am.sport_type, a.sport_type)) FROM section_activities sa
         JOIN activities a ON a.id = sa.activity_id
         LEFT JOIN activity_metrics am ON am.activity_id = sa.activity_id
         WHERE sa.section_id = OLD.section_id)
                 WHERE id = OLD.section_id; END;
CREATE TRIGGER section_activities_summary_au
             AFTER UPDATE OF excluded ON section_activities BEGIN UPDATE sections SET
                     activity_count = (
                         SELECT COUNT(DISTINCT activity_id) FROM section_activities
                         WHERE section_id = NEW.section_id AND excluded = 0),
                     sport_types = (SELECT GROUP_CONCAT(DISTINCT COALESCE(am.sport_type, a.sport_type)) FROM section_activities sa
         JOIN activities a ON a.id = sa.activity_id
         LEFT JOIN activity_metrics am ON am.activity_id = sa.activity_id
         WHERE sa.section_id = NEW.section_id)
                 WHERE id = NEW.section_id; END;
CREATE TRIGGER section_activities_summary_amove
             AFTER UPDATE OF section_id ON section_activities BEGIN UPDATE sections SET
                     activity_count = (
                         SELECT COUNT(DISTINCT activity_id) FROM section_activities
                         WHERE section_id = NEW.section_id AND excluded = 0),
                     sport_types = (SELECT GROUP_CONCAT(DISTINCT COALESCE(am.sport_type, a.sport_type)) FROM section_activities sa
         JOIN activities a ON a.id = sa.activity_id
         LEFT JOIN activity_metrics am ON am.activity_id = sa.activity_id
         WHERE sa.section_id = NEW.section_id)
                 WHERE id = NEW.section_id; UPDATE sections SET
                     activity_count = (
                         SELECT COUNT(DISTINCT activity_id) FROM section_activities
                         WHERE section_id = OLD.section_id AND excluded = 0),
                     sport_types = (SELECT GROUP_CONCAT(DISTINCT COALESCE(am.sport_type, a.sport_type)) FROM section_activities sa
         JOIN activities a ON a.id = sa.activity_id
         LEFT JOIN activity_metrics am ON am.activity_id = sa.activity_id
         WHERE sa.section_id = OLD.section_id)
                 WHERE id = OLD.section_id; END;
CREATE TRIGGER activity_metrics_sports_ai
             AFTER INSERT ON activity_metrics WHEN NOT EXISTS (SELECT 1 FROM schema_info WHERE key = 'section_summary_bulk') BEGIN UPDATE sections SET sport_types = (SELECT GROUP_CONCAT(DISTINCT COALESCE(am.sport_type, a.sport_type)) FROM section_activities sa
         JOIN activities a ON a.id = sa.activity_id
         LEFT JOIN activity_metrics am ON am.activity_id = sa.activity_id
         WHERE sa.section_id = sections.id)
                 WHERE id IN (SELECT section_id FROM section_activities
                              WHERE activity_id = NEW.activity_id); END;
CREATE TRIGGER activity_metrics_sports_au
             AFTER UPDATE OF sport_type ON activity_metrics BEGIN UPDATE sections SET sport_types = (SELECT GROUP_CONCAT(DISTINCT COALESCE(am.sport_type, a.sport_type)) FROM section_activities sa
         JOIN activities a ON a.id = sa.activity_id
         LEFT JOIN activity_metrics am ON am.activity_id = sa.activity_id
         WHERE sa.section_id = sections.id)
                 WHERE id IN (SELECT section_id FROM section_activities
                              WHERE activity_id = NEW.activity_id); END;
CREATE TRIGGER section_rank_dirty_sections_au
AFTER UPDATE OF distance_meters, disabled, superseded_by ON sections BEGIN
    INSERT INTO section_rank_dirty (section_id) VALUES (NEW.id) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER section_rank_dirty_sections_ad AFTER DELETE ON sections BEGIN
    DELETE FROM section_rank_inputs WHERE section_id = OLD.id;
    DELETE FROM section_rank_dirty WHERE section_id = OLD.id;
END;
CREATE TRIGGER section_rank_dirty_sa_ai AFTER INSERT ON section_activities BEGIN
    INSERT INTO section_rank_dirty (section_id) VALUES (NEW.section_id) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER section_rank_dirty_sa_ad AFTER DELETE ON section_activities BEGIN
    INSERT INTO section_rank_dirty (section_id) VALUES (OLD.section_id) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER section_rank_dirty_sa_au AFTER UPDATE ON section_activities BEGIN
    INSERT INTO section_rank_dirty (section_id) VALUES (OLD.section_id) ON CONFLICT DO NOTHING;
    INSERT INTO section_rank_dirty (section_id) VALUES (NEW.section_id) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER section_rank_dirty_metrics_ai AFTER INSERT ON activity_metrics BEGIN
    INSERT INTO section_rank_dirty_activity (activity_id) VALUES (NEW.activity_id) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER section_rank_dirty_metrics_au AFTER UPDATE OF date ON activity_metrics BEGIN
    INSERT INTO section_rank_dirty_activity (activity_id) VALUES (NEW.activity_id) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER section_rank_dirty_metrics_sport_au AFTER UPDATE OF sport_type ON activity_metrics BEGIN
    INSERT INTO section_rank_dirty_activity (activity_id) VALUES (NEW.activity_id) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER section_rank_dirty_metrics_ad AFTER DELETE ON activity_metrics BEGIN
    INSERT INTO section_rank_dirty_activity (activity_id) VALUES (OLD.activity_id) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER section_rank_dirty_activities_au AFTER UPDATE OF sport_type ON activities BEGIN
    INSERT INTO section_rank_dirty_activity (activity_id) VALUES (NEW.id) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER section_list_counts_ai AFTER INSERT ON sections BEGIN
    INSERT INTO section_list_counts (section_type, user_defined, removed, n)
    VALUES (NEW.section_type, COALESCE(NEW.is_user_defined, 0) != 0,
            NEW.disabled != 0 OR NEW.superseded_by IS NOT NULL, 1)
    ON CONFLICT(section_type, user_defined, removed) DO UPDATE SET n = n + 1;
END;
CREATE TRIGGER section_list_counts_ad AFTER DELETE ON sections BEGIN
    INSERT INTO section_list_counts (section_type, user_defined, removed, n)
    VALUES (OLD.section_type, COALESCE(OLD.is_user_defined, 0) != 0,
            OLD.disabled != 0 OR OLD.superseded_by IS NOT NULL, -1)
    ON CONFLICT(section_type, user_defined, removed) DO UPDATE SET n = n - 1;
END;
CREATE TRIGGER section_list_counts_au
AFTER UPDATE OF section_type, is_user_defined, disabled, superseded_by ON sections BEGIN
    INSERT INTO section_list_counts (section_type, user_defined, removed, n)
    VALUES (OLD.section_type, COALESCE(OLD.is_user_defined, 0) != 0,
            OLD.disabled != 0 OR OLD.superseded_by IS NOT NULL, -1)
    ON CONFLICT(section_type, user_defined, removed) DO UPDATE SET n = n - 1;
    INSERT INTO section_list_counts (section_type, user_defined, removed, n)
    VALUES (NEW.section_type, COALESCE(NEW.is_user_defined, 0) != 0,
            NEW.disabled != 0 OR NEW.superseded_by IS NOT NULL, 1)
    ON CONFLICT(section_type, user_defined, removed) DO UPDATE SET n = n + 1;
END;
CREATE TRIGGER route_group_sizes_ai
AFTER INSERT ON route_groups WHEN NEW.activity_count IS NOT NULL BEGIN
    INSERT INTO route_group_sizes (activity_count, n) VALUES (NEW.activity_count, 1)
    ON CONFLICT(activity_count) DO UPDATE SET n = n + 1;
END;
CREATE TRIGGER route_group_sizes_ad
AFTER DELETE ON route_groups WHEN OLD.activity_count IS NOT NULL BEGIN
    INSERT INTO route_group_sizes (activity_count, n) VALUES (OLD.activity_count, -1)
    ON CONFLICT(activity_count) DO UPDATE SET n = n - 1;
END;
CREATE TRIGGER route_group_sizes_au_old
AFTER UPDATE OF activity_count ON route_groups WHEN OLD.activity_count IS NOT NULL BEGIN
    INSERT INTO route_group_sizes (activity_count, n) VALUES (OLD.activity_count, -1)
    ON CONFLICT(activity_count) DO UPDATE SET n = n - 1;
END;
CREATE TRIGGER route_group_sizes_au_new
AFTER UPDATE OF activity_count ON route_groups WHEN NEW.activity_count IS NOT NULL BEGIN
    INSERT INTO route_group_sizes (activity_count, n) VALUES (NEW.activity_count, 1)
    ON CONFLICT(activity_count) DO UPDATE SET n = n + 1;
END;
CREATE TRIGGER sections_number_ai AFTER INSERT ON sections
WHEN NOT EXISTS (SELECT 1 FROM section_numbers WHERE section_id = NEW.id)
BEGIN
    INSERT INTO section_numbers (section_id, number) VALUES (NEW.id, (
        SELECT COALESCE(MAX(number), 0) + 1 FROM section_numbers
    ));
END;
CREATE INDEX idx_activities_sport ON activities(sport_type);
CREATE INDEX idx_activities_bounds ON activities(min_lat, max_lat, min_lng, max_lng);
CREATE INDEX idx_activity_matches_route ON activity_matches(route_id);
CREATE INDEX idx_overlap_cache_a ON overlap_cache(activity_a);
CREATE INDEX idx_overlap_cache_b ON overlap_cache(activity_b);
CREATE INDEX idx_heatmap_date ON activity_heatmap(date);
CREATE INDEX idx_exercise_sets_activity ON exercise_sets(activity_id);
CREATE INDEX idx_activity_indicators_activity ON activity_indicators(activity_id);
CREATE INDEX idx_activity_indicators_target ON activity_indicators(target_id);
CREATE INDEX idx_wellness_date_desc ON wellness(date DESC);
CREATE INDEX idx_activity_metrics_sport_date
    ON activity_metrics(sport_type, date DESC);
CREATE INDEX idx_activity_bodies_date ON activity_bodies(date DESC);
CREATE INDEX idx_calendar_event_bodies_date ON calendar_event_bodies(date);
CREATE INDEX idx_stream_bodies_updated ON stream_bodies(updated_at);
CREATE INDEX idx_section_activities_activity
    ON section_activities(activity_id);
CREATE INDEX idx_section_activities_perf
    ON section_activities(section_id, excluded, lap_time);
CREATE INDEX idx_section_history_section
    ON section_history(section_id, at);
CREATE INDEX idx_section_history_at
    ON section_history(at);
CREATE INDEX idx_activity_streams_activity
    ON activity_streams(activity_id);
CREATE INDEX idx_section_activities_coverage
    ON section_activities(section_id, coverage);
CREATE INDEX idx_activity_matches_activity ON activity_matches(activity_id, route_id);
CREATE UNIQUE INDEX idx_activities_intervals_id
    ON activities(intervals_id) WHERE intervals_id IS NOT NULL;
CREATE INDEX idx_recordings_created_at ON recordings(created_at DESC);
CREATE INDEX idx_recordings_upload_status ON recordings(upload_status);
CREATE INDEX idx_recordings_athlete_id ON recordings(athlete_id);
CREATE INDEX idx_job_attempts_lease_gen ON job_attempts(lease_gen);
CREATE INDEX idx_activity_metrics_date ON activity_metrics(date);
CREATE INDEX idx_activities_start_date
    ON activities (start_date)
    WHERE start_date IS NOT NULL;
CREATE INDEX idx_eftp_changes_date ON eftp_changes(date);
CREATE INDEX idx_activity_census_date
    ON activity_census(athlete_id, start_date_local);
CREATE INDEX idx_pace_history_sport_date ON pace_history(sport_type, date DESC);
CREATE INDEX idx_push_runs_ts ON push_runs(ts DESC, id DESC);
CREATE UNIQUE INDEX idx_activity_bodies_intervals_id
    ON activity_bodies(intervals_id) WHERE intervals_id IS NOT NULL;
CREATE INDEX idx_section_forced_matches_activity
    ON section_forced_matches(activity_id);
CREATE INDEX idx_section_geometry_orphaned
    ON section_geometry(rep_activity_id) WHERE source = 'orphaned';
CREATE INDEX idx_activity_census_trackless_series
    ON activity_census(intervals_id) WHERE has_series = 1 AND has_latlng = 0;
CREATE INDEX idx_sections_type ON sections(section_type);
CREATE INDEX idx_sections_sport ON sections(sport_type);
CREATE INDEX idx_sections_disabled ON sections(disabled);
CREATE INDEX idx_sections_superseded ON sections(superseded_by);
CREATE INDEX idx_sections_rank_score ON sections(rank_score);
CREATE INDEX idx_sections_klass ON sections(klass);
CREATE INDEX idx_sections_unnamed ON sections(id) WHERE name IS NULL;
CREATE INDEX idx_sections_list_visits
    ON sections((disabled != 0 OR superseded_by IS NOT NULL), visit_count DESC, id);
CREATE INDEX idx_sections_list_distance
    ON sections((disabled != 0 OR superseded_by IS NOT NULL), distance_meters DESC, id);
CREATE INDEX idx_sections_list_signature
    ON sections((disabled != 0 OR superseded_by IS NOT NULL), COALESCE(rank_score, -1.0) DESC, id);
CREATE INDEX idx_route_groups_activity_count
    ON route_groups(activity_count DESC);
COMMIT;
PRAGMA user_version=79;
