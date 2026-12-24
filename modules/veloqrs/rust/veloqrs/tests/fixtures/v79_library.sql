PRAGMA foreign_keys=OFF;
BEGIN TRANSACTION;
CREATE TABLE schema_info (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
INSERT INTO schema_info VALUES('named_backfill_done','1');
INSERT INTO schema_info VALUES('legacy_suppression_backfill_done','1');
INSERT INTO schema_info VALUES('orphan_superseded_repair_done','1');
INSERT INTO schema_info VALUES('section_geometry_baseline_v1','2026-12-23 01:01:21');
INSERT INTO schema_info VALUES('content_ids_v1','1');
INSERT INTO schema_info VALUES('indicator_version','7');
INSERT INTO schema_info VALUES('pass_rule_version','4');
INSERT INTO schema_info VALUES('schema_version','79');
INSERT INTO schema_info VALUES('last_migration','2026-12-23 01:01:21');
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
INSERT INTO activities VALUES('lib-ride-1','Ride',46.20000000000000284,46.20238000000000511,7.349999999999999645,7.361899999999999444,1797987681,1761000000,'Morning loop',1200.0,240,'lib-ride-1');
INSERT INTO activities VALUES('lib-ride-2','Ride',46.20000000000000284,46.20238000000000511,7.349999999999999645,7.361899999999999444,1797987681,1761086400,'Lunch loop',1200.0,240,'lib-ride-2');
INSERT INTO activities VALUES('lib-ride-3','Ride',46.20000000000000284,46.20238000000000511,7.349999999999999645,7.361899999999999444,1797987681,1761172800,'Evening loop',1200.0,240,'lib-ride-3');
INSERT INTO activities VALUES('lib-run-1','Run',46.25,46.25157999999999703,7.400000000000000355,7.407900000000000596,1797987681,1761259200,'Lakeside run',1200.0,240,'lib-run-1');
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
INSERT INTO gps_tracks VALUES('lib-ride-2',X'c0e8010000780180d3872ce09b8107904e28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a',120,1,NULL,1,0);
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
INSERT INTO activity_metrics VALUES('lib-ride-1','Morning loop',1761000000,1200.0,240,260,30.0,142,210,'Ride',18.0,250,30.0,90.0,70.0,35.0,15.0,0.0,0.0,40.0,110.0,60.0,30.0,0.0,0.0,0.0);
INSERT INTO activity_metrics VALUES('lib-ride-2','Lunch loop',1761086400,1200.0,240,260,30.0,142,210,'Ride',21.5,250,30.0,90.0,70.0,35.0,15.0,0.0,0.0,40.0,110.0,60.0,30.0,0.0,0.0,0.0);
INSERT INTO activity_metrics VALUES('lib-ride-3','Evening loop',1761172800,1200.0,240,260,30.0,142,210,'Ride',NULL,250,30.0,90.0,70.0,35.0,15.0,0.0,0.0,40.0,110.0,60.0,30.0,0.0,0.0,0.0);
INSERT INTO activity_metrics VALUES('lib-run-1','Lakeside run',1761259200,1200.0,240,260,30.0,142,210,'Run',14.0,250,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0);
CREATE TABLE time_streams (
    activity_id TEXT PRIMARY KEY,
    times BLOB NOT NULL,
    point_count INTEGER NOT NULL,
    FOREIGN KEY (activity_id) REFERENCES activities(id) ON DELETE CASCADE
);
INSERT INTO time_streams VALUES('lib-ride-1',X'c1b10000007800020406080a0c0e10121416181a1c1e20222426282a2c2e30323436383a3c3e40424446484a4c4e50525456585a5c5e60626466686a6c6e70727476787a7c7e800182018401860188018a018c018e01900192019401960198019a019c019e01a001a201a401a601a801aa01ac01ae01b001b201b401b601b801ba01bc01be01c001c201c401c601c801ca01cc01ce01d001d201d401d601d801da01dc01de01e001e201e401e601e801ea01ec01ee01',120);
INSERT INTO time_streams VALUES('lib-ride-2',X'c17900000078000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f202122232425262728292a2b2c2d2e2f303132333435363738393a3b3c3d3e3f404142434445464748494a4b4c4d4e4f505152535455565758595a5b5c5d5e5f606162636465666768696a6b6c6d6e6f7071727374757677',120);
INSERT INTO time_streams VALUES('lib-ride-3',X'c1c600000078000306090c0f1215181b1e2124272a2d303336393c3f4245484b4e5154575a5d606366696c6f7275787b7e8101840187018a018d0190019301960199019c019f01a201a501a801ab01ae01b101b401b701ba01bd01c001c301c601c901cc01cf01d201d501d801db01de01e101e401e701ea01ed01f001f301f601f901fc01ff018202850288028b028e029102940297029a029d02a002a302a602a902ac02af02b202b502b802bb02be02c102c402c702ca02cd02d002d302d602d902dc02df02e202e502',120);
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
INSERT INTO athlete_profile VALUES('current','{"id":"i900100","weight":70.5,"max_hr":182,"birth_year":null}',1761000200);
CREATE TABLE sport_settings (
    id TEXT PRIMARY KEY DEFAULT 'current',
    data TEXT NOT NULL,
    updated_at INTEGER NOT NULL
);
INSERT INTO sport_settings VALUES('current','[{"id":1,"types":["Ride","VirtualRide"],"ftp":250,"lthr":165,"max_hr":182,"power_zones":[55,75,90,105,120,150,999],"hr_zones":[130,148,158,166,182]},{"id":2,"types":["Run","TrailRun"],"ftp":300,"lthr":170,"max_hr":188,"threshold_pace":3.9,"power_zones":[55,75,90,105,120,150,999],"hr_zones":[135,152,162,170,188],"pace_zones":[77.5,87.7,94.3,100,103.4,111.5,999]},{"id":3,"types":["Swim"],"other":true,"max_hr":175,"hr_zones":[125,140,150,160,175]}]',1761000000);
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
INSERT INTO settings VALUES('__activity_body_fields','id,name,type,start_date_local,moving_time,elapsed_time,distance,total_elevation_gain,average_speed,max_speed,average_heartrate,max_heartrate,icu_average_watts,icu_pm_p_max,average_cadence,calories,icu_training_load,icu_intensity,decoupling,has_weather,average_weather_temp,icu_ftp,stream_types,skyline_chart_bytes,description,source,external_id,_note,icu_pm_ftp_watts,icu_zone_times,icu_hr_zone_times,icu_power_zones,icu_hr_zones,icu_rolling_ftp,icu_rolling_ftp_delta',1797987681);
INSERT INTO settings VALUES('__curve_removed_at:','1797987681',1797987681);
INSERT INTO settings VALUES('__detector_cutover','unified-1',1797987681);
INSERT INTO settings VALUES('unit_system','metric',1797987681);
INSERT INTO settings VALUES('__athlete_id','i900100',1797987681);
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
INSERT INTO activity_indicators VALUES('lib-ride-2','section_pr','auto_1797987681610__00000','Section 1','same',59.0,1,1797987681);
INSERT INTO activity_indicators VALUES('lib-ride-2','section_trend','auto_1797987681610__00000','Section 1','same',59.0,1,1797987681);
INSERT INTO activity_indicators VALUES('lib-ride-3','section_trend','auto_1797987681610__00000','Section 1','same',177.0,-1,1797987681);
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
INSERT INTO wellness VALUES('2025-10-23',42.60000000000000142,44.10000000000000142,0.5999999999999999778,59.0,49.0,70.59999999999999431,25800,74.0,2,3,3,3,4,1761172900,NULL);
INSERT INTO wellness VALUES('2025-10-24',42.79999999999999715,45.89999999999999858,0.8000000000000000444,64.0,46.0,70.29999999999999716,29100,88.0,1,2,1,5,5,1761259300,NULL);
INSERT INTO wellness VALUES('2025-10-25',42.10000000000000142,41.70000000000000285,0.4000000000000000222,62.0,47.0,70.20000000000000284,27600,81.0,NULL,NULL,NULL,NULL,NULL,1761345700,NULL);
CREATE TABLE activity_bodies (
    activity_id TEXT PRIMARY KEY,
    -- Start time as epoch seconds, so range queries do not parse JSON.
    date INTEGER NOT NULL,
    raw TEXT NOT NULL,
    updated_at INTEGER DEFAULT (strftime('%s', 'now'))
, intervals_id TEXT);
INSERT INTO activity_bodies VALUES('lib-ride-1',1761000000,'{"id":"lib-ride-1","type":"Ride","name":"Morning loop","icu_rolling_ftp":251.5,"icu_rolling_ftp_delta":1.5}',1797987681,NULL);
INSERT INTO activity_bodies VALUES('lib-ride-2',1761086400,'{"id":"lib-ride-2","type":"Ride","icu_rolling_ftp":248.0,"icu_rolling_ftp_delta":-3.5}',1797987681,NULL);
INSERT INTO activity_bodies VALUES('lib-ride-3',1761172800,'{"id":"lib-ride-3"}',1797987681,NULL);
INSERT INTO activity_bodies VALUES('lib-run-1',1761259200,'{"id":"lib-run-1"}',1797987681,NULL);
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
INSERT INTO curve_bodies VALUES('power','Ride',365,0,'{"list":[{"secs":[5,15,30,60,120,300],"values":[610,520,430,360,320,280],"activity_id":["lib-ride-1","lib-ride-1","lib-ride-2","lib-ride-2","lib-ride-1","lib-ride-2"],"days":365,"start_date_local":"2024-10-26T00:00:00","end_date_local":"2025-10-26T00:00:00"}]}',1761345800);
INSERT INTO curve_bodies VALUES('pace','Run',365,0,'{"list":[{"distance":[400,800,1000],"values":[88,185,236],"activity_id":["lib-run-1","lib-run-1","lib-run-1"],"days":365,"start_date_local":"2024-10-26T00:00:00","end_date_local":"2025-10-26T00:00:00"}]}',1761345800);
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
INSERT INTO calendar_event_bodies VALUES('lib-event-1',1761523200,'{"id":"lib-event-1","category":"WORKOUT","type":"Ride","name":"Hill repeats","start_date_local":"2025-10-27T00:00:00","moving_time":3600,"icu_training_load":55}',1761000300);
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
INSERT INTO identity_state VALUES('section_identity',X'05c7581f0000edd97b7054d51d077068a00dc3cb562a38185e3a9a2a7176174d424a4d4cd209a9614c6982764c594ef69edd3dbbf79ebb39e7ec928d80511e9692a968a4059aa1d826d9475e0b81107cc09a04352c51946845a943d42154a0a515a7920eb4b3bbc9865fe7d87f3afee5debf6eeedecfddc79cf3cdfd9ebb2568f7728119e6843fddec420c697ccb0bce94030ae15c573dd8ec62987337c3663b89e49eb3c6b60e862d6e61463686b186a988e45e5812dbf66b98d9b059730b3752cd5655d75964c2e8168abfc6490d363324881ec93d15578784ae5572a1536cb6eb8cd4e8d4cc0576f181c9677c1ec249a58a9ff473b321ba1937f95dbaea5509c567262cdbe8579120c2ade0485ed1adcd07a7ce4c0fa83ab58d1e4ab3b3d082be860056b127fa8e3492f7c4d9d8c781d05771f2251dc2bae1948e6e00cf4ba07fd26f6c5d10fad2ceed1e04f0b20cb656dc7c0dc257cbfa375f06f04b090c942d0c1742f8e1b6d6aae937c2da98fbafef18f8d7b0ba0dc22f7a9ea9f801809324ef18fc63db9c77002433afb2a21f03982a812d0fb163b74278b7a1dc84009c26839f675721080b6dd9691b00bc49025b775f4ff343b87acfdcd4dd00ce92c0b6fcdefebf41583d78edf32e00e7c8e0675b3d9910d64f3dfbd129006f93c0f6e71e5eb41ec2f887b861acd62e90c08e9c596ff641f8bab7f9e05400ef90c1a10f1e9f0ae15068ebdebb004c97c0e8492b218c8ea54200174be03e233eb50b40c72df31ef6ac01d02083a7ef796208c2e8c05907e07d12b8bff6ef8b6102387e52f7fd929d00664b60677ad7fb30011c4acf975907015c268327d76d8209e0d870f5c3456f0398278107aaf30d30011cbb0c47a65f02b050020f2ef8ce9f6102383a6d7baf4e0170b90cbe3eb01526806360cfc64fef04b04402bbf4fafb61023886dfb5be950f60a9041e9afde8c730019cdf9a56fce26a00cb64f0e8bc5fc30470de56b0b8a906c04725b0dbfa690e4c006766cdccedbf05b042020fcf089c8309e02c0dfde3f14e00d7c860975e0f13c019fb75005424f0c5d5f7e7c204706e9ed7fdd38b00da25f0a5c923176002387f5ffebb1fa502a8ca605b78274c00e7e1ba0de97700e892c097cbb714c204709eea4537e7012864f0da43976102382f8d145cff0580d512f84ad3771bce820450538d77fec50be03a093c52f2a7629800ea22fb94c11d00c6ff41c27b8023571abe8009a02edb73f1e83e003749def16843e50b3001d455efbe157c13c05f4a60b8307d054c00b56adafe1d9f01582783172e8dc00450b715ec78f2db006e97c057eb3b9b6102a84d35d5ea22009f97c09e1f7a57c204508fee7bec915c0077cae0270ffc1b26807afafc03f98f01d82081bddb26b5ac8103e0cafc85196b01dc2b817da6e38fc004d066ac9a34a71ec04619fc607b0a4c002dbd6e382504a05f028f3d551e8209a0e5f7f6fff50480ad12f8dadd732b6002681523ada7cf031892c1b787526102686b8dcf1c9b0ce001098cdf29dc7887ac3d6b67a18500764be01b0b550413406b89860e802fcb60bf693a4c00edd87bd95b7e0e605802fb5dff3c0c13403b3b7d6e9507c03e093c3ee715eb5df03b8e145caf780ec0376430bcf17b3001e8ac9aa1a276004f4860c4befc084c007aefbe3ed371004f4ae0899b66386002d0e5e77d69c3000ecae0a1c1d93001a865feafa6a400f8be040e9877f5c204a0eb57a957e6037826065ba2d54b982dba9b8a94a095302ecc1c633a31c8b0200c2b6624c2c14475e3b53e17a60aa1b65a9fce1442913ad1af600be1c4837b9a62856e6223d3d7f2f12ef7948f61a49a897218b9856e36662dcd5a9a9d95996dcc341accf1bee7e3d8126d6e1f4d98fd87ff755e23451a0e07b84b67a2ccebc28d2b89829355110e9264554cac1524ab627c3d245915138b45c9aa98981dc9aa383a3b9255716c2935591513b3235915476747b22a8ecd8e64554ccc8e64551c9d1ddf9caad8cd70f43121a60209e2c10f5a04f110e12d56f676c25756226ac3e116943881d707555299c18882338ce3bba6f1dd25a1b1b34b7516fd6579fde6e0d8a16265fc4453900bc444315570f52c3fa64a6cafb45d215c206ac12bb0c08c47f2d6c75771030a61f16ad9c89186e5d7347e0dd75cf27f5d33186be505b152fe555fad7dece72963c882796dd0a2532b5130b5e048eec513d16d20a45772cce24f45e3576b431ecc900dffccc53052128f6d5b5d3aa1a210534e84777b13b7201587db082fe79815622ba158e90970812a894a8437c182983262b1479f0e3fdd9e78a65584085d111effbb44e77c45b803796c450c29b814330ba622dca1a16a70a0950b8688cd2e28e63cdce45411e7e166c24b8855f43432449d619f07334e743a31e076294860e541110e58188eef9ebedd64306566184d19a6256506638ec1986332de9b693498962e3565dd778fc190633034db18f2605edb185de6787e7c647dc5c00cc446ae9b6618fd1aa1d1c591aa09cd88e96eaad4fe07','2026-12-23 01:01:21');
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
INSERT INTO section_activities VALUES('auto_1797987681610__00000','lib-ride-1','same',20,80,470.0,118.0,3.983050847457627163,0,NULL,1.0,NULL,0,0,0,NULL);
INSERT INTO section_activities VALUES('auto_1797987681610__00000','lib-ride-2','same',20,80,470.0,59.0,7.966101694915254327,0,NULL,1.0,NULL,0,0,0,NULL);
INSERT INTO section_activities VALUES('auto_1797987681610__00000','lib-ride-3','same',20,80,470.0,177.0,2.655367231638418258,0,NULL,1.0,NULL,0,0,0,NULL);
INSERT INTO section_activities VALUES('custom_1797987681612__00000','lib-run-1','same',10,60,390.0,49.0,7.959183673469388153,0,NULL,1.0,NULL,0,0,0,NULL);
CREATE TABLE section_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    section_id TEXT NOT NULL,
    at TEXT NOT NULL DEFAULT (datetime('now')),
    kind TEXT NOT NULL,
    details TEXT,
    geometry_version INTEGER
);
INSERT INTO section_history VALUES(1,'auto_1797987681610__00000','2026-12-23 01:01:21','superseded','{"overlap_fraction":1.0,"superseded_by":"custom_1797987681611__00000"}',NULL);
INSERT INTO section_history VALUES(2,'custom_1797987681611__00000','2026-12-23 01:01:21','superseded','{"overlap_fraction":1.0,"supersedes":"auto_1797987681610__00000"}',NULL);
INSERT INTO section_history VALUES(3,'custom_1797987681611__00000','2026-12-23 01:01:21','archived','{"created_at":"2026-12-23T01:01:21.611546495+00:00","distance_meters":470.0,"name":"Old drag","sport_type":"Ride","visit_count":3}',1);
INSERT INTO section_history VALUES(4,'custom_1797987681611__00000','2026-12-23 01:01:21','superseded','{"distance_meters":470.0,"name":"Old drag","overlap_fraction":null,"superseded_by":"auto_1797987681610__00000"}',NULL);
INSERT INTO section_history VALUES(5,'auto_1797987681610__00000','2026-12-23 01:01:21','superseded','{"overlap_fraction":null,"supersedes":"custom_1797987681611__00000"}',NULL);
INSERT INTO section_history VALUES(6,'auto_1797987681610__00000','2026-12-23 01:01:21','renamed','{"from":"Section 1","to":"Vineyard climb"}',NULL);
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
INSERT INTO section_geometry VALUES('custom_1797987681611__00000',1,'2026-12-23 01:01:21',1,X'3c01a0d9872c80bb8107d84f28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a',1,'lib-ride-1',20,81,'orphaned',NULL);
INSERT INTO section_geometry VALUES('auto_1797987681610__00000',1,'2026-12-23 01:01:21',1,X'3c01a0d9872c80bb8107d84f28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a',1,NULL,NULL,NULL,'consensus',NULL);
CREATE TABLE section_pins (
    section_id TEXT PRIMARY KEY,
    version INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO section_pins VALUES('auto_1797987681610__00000',1,'2026-12-23 01:01:21');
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
INSERT INTO activity_streams VALUES('lib-ride-1','heartrate',X'c17c000000780101f0010202020202020202020202020202020202020202020202020202020202020202020202020202024d0202020202020202020202020202020202020202020202020202020202020202020202020202024d020202020202020202020202020202020202020202020202020202020202020202020202020202',120,1797987681);
INSERT INTO activity_streams VALUES('lib-ride-2','heartrate',X'c17c000000780101f0010202020202020202020202020202020202020202020202020202020202020202020202020202024d0202020202020202020202020202020202020202020202020202020202020202020202020202024d020202020202020202020202020202020202020202020202020202020202020202020202020202',120,1797987681);
INSERT INTO activity_streams VALUES('lib-ride-3','heartrate',X'c17c000000780101f0010202020202020202020202020202020202020202020202020202020202020202020202020202024d0202020202020202020202020202020202020202020202020202020202020202020202020202024d020202020202020202020202020202020202020202020202020202020202020202020202020202',120,1797987681);
INSERT INTO activity_streams VALUES('lib-run-1','heartrate',X'c154000000500101f0010202020202020202020202020202020202020202020202020202020202020202020202020202024d020202020202020202020202020202020202020202020202020202020202020202020202020202',80,1797987681);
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
INSERT INTO recordings VALUES('lib-rec-pending','recordings/lib-rec-pending.fit','recordings/lib-rec-pending.streams','Ride','Garage session',1761350400000,1800,14200.5,120.0,138.0,NULL,1761352300,'pending',2,1761352400,'timeout',NULL,NULL,0,'demo','fit','Felt flat',6,0,0);
INSERT INTO recordings VALUES('lib-rec-uploaded','recordings/lib-rec-uploaded.fit',NULL,'Run','Harbour jog',1761436800000,2400,6100.0,NULL,151.0,NULL,1761439300,'uploaded',0,1761439400,NULL,'i900001','lib-run-1',1,'demo','fit',NULL,NULL,0,0);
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
INSERT INTO activity_census VALUES('i900100','lib-ride-1','2025-10-21T06:00:00','2025-10-21T00:00:00Z','2025-10-21T00:10:00Z','2026-12-23 01:01:21','2025-10-21T00:10:00Z',1,NULL,NULL,0,NULL,1);
INSERT INTO activity_census VALUES('i900100','lib-ride-2','2025-10-22T06:00:00','2025-10-22T00:00:00Z','2025-10-22T00:10:00Z','2026-12-23 01:01:21','2025-10-22T00:10:00Z',1,NULL,NULL,0,NULL,1);
INSERT INTO activity_census VALUES('i900100','lib-ride-3','2025-10-23T06:00:00','2025-10-23T00:00:00Z','2025-10-23T00:10:00Z','2026-12-23 01:01:21','2025-10-23T00:10:00Z',1,NULL,NULL,0,NULL,1);
INSERT INTO activity_census VALUES('i900100','lib-run-1','2025-10-24T06:00:00','2025-10-24T00:00:00Z','2025-10-24T00:10:00Z','2026-12-23 01:01:21','2025-10-24T00:10:00Z',1,NULL,NULL,0,NULL,1);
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
INSERT INTO section_numbers VALUES('auto_1797987681610__00000',1);
INSERT INTO section_numbers VALUES('custom_1797987681611__00000',2);
INSERT INTO section_numbers VALUES('custom_1797987681612__00000',3);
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
INSERT INTO section_rank_inputs VALUES('auto_1797987681610__00000','Ride',3,1761172800,0.25,-0.5,1,0.4082482904638630728,59.0,1761086400.0,118.0,0);
INSERT INTO section_rank_inputs VALUES('custom_1797987681612__00000','Run',1,1761259200,0.5,NULL,NULL,0.0,49.0,1761259200.0,49.0,0);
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
INSERT INTO activity_climb_bests VALUES('lib-ride-1',15,0,8,900.0);
INSERT INTO activity_climb_bests VALUES('lib-ride-1',30,0,15,900.0);
INSERT INTO activity_climb_bests VALUES('lib-ride-1',60,0,30,900.0);
INSERT INTO activity_climb_bests VALUES('lib-ride-2',15,0,15,1800.0);
INSERT INTO activity_climb_bests VALUES('lib-ride-2',30,0,30,1800.0);
INSERT INTO activity_climb_bests VALUES('lib-ride-2',60,0,60,1800.0);
INSERT INTO activity_climb_bests VALUES('lib-ride-3',15,0,5,600.0);
INSERT INTO activity_climb_bests VALUES('lib-ride-3',30,0,10,600.0);
INSERT INTO activity_climb_bests VALUES('lib-ride-3',60,0,20,600.0);
INSERT INTO activity_climb_bests VALUES('lib-ride-3',300,0,100,600.0);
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
INSERT INTO section_intents VALUES('ni_1797987681614_auto_1797987681610__00000','named',NULL,'2026-12-23 01:01:21','Vineyard climb','Ride',X'c0f80000003c01a0d9872c80bb8107d84f28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a');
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
INSERT INTO sections VALUES('auto_1797987681610__00000','auto',NULL,'Ride',NULL,470.0,NULL,0.9000000000000000222,3,NULL,NULL,NULL,1,0,NULL,NULL,NULL,NULL,'2026-12-23T01:01:21.610299274+00:00',NULL,46.2004000000000019,46.20157999999999988,7.351999999999999424,7.357899999999999885,NULL,0,NULL,NULL,X'c0f80000003c01a0d9872c80bb8107d84f28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a',NULL,3,NULL,NULL,'consensus',NULL,NULL,3,'Ride',NULL,NULL,NULL,NULL,0,NULL,NULL,NULL);
INSERT INTO sections VALUES('custom_1797987681612__00000','custom','Lake sprint','Run',NULL,390.0,'lib-run-1',NULL,NULL,NULL,NULL,NULL,1,1,NULL,'lib-run-1',10,60,'2026-12-23T01:01:21.612750425+00:00',NULL,46.25019999999999954,46.25117999999999797,7.40100000000000069,7.405899999999999928,NULL,0,NULL,NULL,X'c0d00000003201b0e38d2cd0b88707c45e28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a',NULL,1,10,61,'exact',NULL,NULL,1,'Run',NULL,NULL,NULL,NULL,0,NULL,NULL,NULL);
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
