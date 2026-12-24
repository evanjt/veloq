PRAGMA foreign_keys=OFF;
BEGIN TRANSACTION;
CREATE TABLE schema_info (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
INSERT INTO schema_info VALUES('named_backfill_done','1');
INSERT INTO schema_info VALUES('legacy_suppression_backfill_done','1');
INSERT INTO schema_info VALUES('orphan_superseded_repair_done','1');
INSERT INTO schema_info VALUES('section_geometry_baseline_v1','2026-12-23 01:01:22');
INSERT INTO schema_info VALUES('content_ids_v1','1');
INSERT INTO schema_info VALUES('indicator_version','7');
INSERT INTO schema_info VALUES('pass_rule_version','4');
INSERT INTO schema_info VALUES('schema_version','81');
INSERT INTO schema_info VALUES('last_migration','2026-12-23 01:01:22');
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
INSERT INTO activities VALUES('lib-ride-1','Ride',46.20000000000000284,46.20238000000000511,7.349999999999999645,7.361899999999999444,1797987682,1761000000,'Morning loop',1200.0,240,'lib-ride-1');
INSERT INTO activities VALUES('lib-ride-2','Ride',46.20000000000000284,46.20238000000000511,7.349999999999999645,7.361899999999999444,1797987682,1761086400,'Lunch loop',1200.0,240,'lib-ride-2');
INSERT INTO activities VALUES('lib-ride-3','Ride',46.20000000000000284,46.20238000000000511,7.349999999999999645,7.361899999999999444,1797987682,1761172800,'Evening loop',1200.0,240,'lib-ride-3');
INSERT INTO activities VALUES('lib-run-1','Run',46.25,46.25157999999999703,7.400000000000000355,7.407900000000000596,1797987682,1761259200,'Lakeside run',1200.0,240,'lib-run-1');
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
INSERT INTO signatures VALUES('lib-ride-1',X'c013000000020180d3872ce09b8107904e9825f8b901a609',46.20000000000000284,7.349999999999999645,46.20238000000000511,7.361899999999999444,953.308669203843693,2);
INSERT INTO signatures VALUES('lib-ride-2',X'c013000000020180d3872ce09b8107904e9825f8b901a609',46.20000000000000284,7.349999999999999645,46.20238000000000511,7.361899999999999444,953.308669203843693,2);
INSERT INTO signatures VALUES('lib-ride-3',X'c013000000020180d3872ce09b8107904e9825f8b901a609',46.20000000000000284,7.349999999999999645,46.20238000000000511,7.361899999999999444,953.308669203843693,2);
INSERT INTO signatures VALUES('lib-run-1',X'c0120000000201a0e08d2c80a98707e05dd818b87b9606',46.25,7.400000000000000355,46.25157999999999703,7.407900000000000596,632.3412790923410967,2);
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
INSERT INTO settings VALUES('__activity_body_fields','id,name,type,start_date_local,moving_time,elapsed_time,distance,total_elevation_gain,average_speed,max_speed,average_heartrate,max_heartrate,icu_average_watts,icu_pm_p_max,average_cadence,calories,icu_training_load,icu_intensity,decoupling,has_weather,average_weather_temp,icu_ftp,stream_types,skyline_chart_bytes,description,source,external_id,_note,icu_pm_ftp_watts,icu_zone_times,icu_hr_zone_times,icu_power_zones,icu_hr_zones,icu_rolling_ftp,icu_rolling_ftp_delta',1797987682);
INSERT INTO settings VALUES('__curve_removed_at:','1797987682',1797987682);
INSERT INTO settings VALUES('__detector_cutover','unified-1',1797987682);
INSERT INTO settings VALUES('unit_system','metric',1797987682);
INSERT INTO settings VALUES('__athlete_id','i900100',1797987682);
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
INSERT INTO activity_indicators VALUES('lib-ride-2','section_pr','auto_1797987682514__00000','Section 1','same',59.0,1,1797987682);
INSERT INTO activity_indicators VALUES('lib-ride-2','section_trend','auto_1797987682514__00000','Section 1','same',59.0,1,1797987682);
INSERT INTO activity_indicators VALUES('lib-ride-3','section_trend','auto_1797987682514__00000','Section 1','same',177.0,-1,1797987682);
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
INSERT INTO activity_bodies VALUES('lib-ride-1',1761000000,'{"id":"lib-ride-1","type":"Ride","name":"Morning loop","icu_rolling_ftp":251.5,"icu_rolling_ftp_delta":1.5}',1797987682,NULL);
INSERT INTO activity_bodies VALUES('lib-ride-2',1761086400,'{"id":"lib-ride-2","type":"Ride","icu_rolling_ftp":248.0,"icu_rolling_ftp_delta":-3.5}',1797987682,NULL);
INSERT INTO activity_bodies VALUES('lib-ride-3',1761172800,'{"id":"lib-ride-3"}',1797987682,NULL);
INSERT INTO activity_bodies VALUES('lib-run-1',1761259200,'{"id":"lib-run-1"}',1797987682,NULL);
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
INSERT INTO identity_state VALUES('section_identity',X'05c7701f0000edd97b5054d71d07702ddae2f84a1bdb9031f86a26a18964761711426d2040076970422d9874425d0f7bcfee9edd7bcf5dce39bbb2440d898fd4ca3436c4562d634d0bec83d72a8a98876e009be04a622a69636233d266c4466d6d63a6918eb6b3bbb0f8cb9ce49f4effeadebf2e77efe7ee63cef972bfe76e0bdabd5c608639e1cfb6ba10431adff6a233e5904238d7550f36bb18e6dccdb0d94e22f917acb1ad8b618b5b98918d61ac612a22f997b262db410d331b366b6ee146aad9aaea3a8b4c19df42f1d738a9c3668604d123f967e2ea88d0b56a2e748acd769d913a9d9ab9c02e3e34fd9ccf4338a956f1d37e6e364437e316bf4b57bd2aa1f8dc94159bfd2a1244b8151c2928b9b3f5f0ccb9190155a7b6f143e976165a34d014c02af644df91460a9e3a1ffb3810faaa4ebfac43d8309ad2d50be04509f44ffbb9ad07425ffa85bdc3005e95c1f6aadb6f40f85ac5e0d6ab007e2a81818ac5e16208dfdfd15e33fb56581f739ff98e817f8daa3b20fca4efb9aa6f01384df28ec1df74a4fd0e4032f73a2bf92e80a912d8f6083b712784f7192a4d08c05932f8716e0d82b0d8969bbe09c0db24b07defcd743f846bf7cd4fdd0be03c09ec28ec1ffc1b84b5c3373eee01304d063fdaee590e61e3ccf31f9c01f02e09ec7cfed1251b218c7f885bc66afd2209ecca9bf7e60084af7b5b0fcf04f06e191c79efc999108e84b6efbf17c00c098c9eb41ac2e8582a0670a9041e30e2337b00747c63c1a39e75001a64f0ecfd4f8d40181d381b005c268107ebffbe142680e37b0d5f2fdb0d60ae047667f4bc0b13c0a1f47d9a7318c01532787ac31698008e4dd7df5ff23680051278a8b6d00013c0b1c7706cf615008b25f0f0a2affc112680a3dbb6fffa0c0057cae0eb43db61023886f66dfef01e00cb24b0476fcc8609e0187dc7fa562180e51278e48ec7ff0413c0f9a559a52fad05b042068f2ff8294c00e75d454b5bea007c5c027bad1fe6c104702eaf9bbbf317005649e0d139810b30019ce5a17f3cd90de03a19ecd11b61023863bf0e808a04beb4363b1f268073eb82deef5f06d02e812f4f1fbb0413c0f9abca5f7e27154055063bc2bb6102388f366ccab81b409704be52b9ad182680f34c3fbabd00402183371eb90a13c07965ace8e68f00ac95c0575bbeda741e24809a6abce72f5e003748e0b1b23f94c2045097d8670cef0230fe0f12de031cbbd6f4094c0075c5becbc70f00b845f28ec79baa5f8409a0ae79e7ade09b00fe5802c3c519ab6002a835b30eeefa08c00619bc74650c2680baa368d7d35f0670a704bed6d8dd0a13406da9ab559700f88204f67ddbbb1a26807afcc0138fe503b85b06fffcd0bf6102a8672f3e54f804804d12d8bf635adb3a3800ae2d5c9cb91ec0fd1238603af9184c006dce9a69698d0036cbe07b3b53600268190da3292100fd1278e299ca104c00adb07ff0afa7006c97c0dfde37bf0a26805635d67ef6228021197c7b24152680b6def8dc89e9001e92c0f89dc2ad77c8dacfec2cb418c05e097c63b18a6002686dd1d001f015191c34cd8609a09df87deeb61f021896c041d73f8fc204d0cecf9e5fe3017040024fa6bd6abd177ec7b1a29b55cf03f8860c86377f0d26009d573752d209e029098cd8571e8309401f3830603a09e069093c75db1c074c00baf2a22f7d14c061193c327c074c006a59f893192900be2b8143e63dfd3001e8c635eab585009e8bc1b668f512668beea6222568258c0b33c7984e0d322c08c38a1989703051dd78bdcf85a942a8addea7338550a44ef52bd84238f1e0be9658a19bdaccf4f57cb2cb3de36318a966a21c456ea19b8d390fe63c989bb33cd7946d5c668ef73d1fc7966873fb604adaafbfe8bc668a341c0e7097ce4485d7859b57130527ab221c24c9aa98582b4856c5f87a48b22a26168b925531313b9255717c7624abe2c4526ab22a266647b22a8ecf8e64559c981dc9aa98981dc9aa383e3bfe7faa622fc3d1c784980a2488073f6c11c44384b754d9df0d5f598da80d877b3e73107b30e358e96b4309c81b832aa9ce6444c199c6c95dd3e46e5668e2ec729d457f71deb8353871a854993cd114e40231514a155c3bcf8fa912db2bef540817885af02a2c30e391828df1d5dd804258bc723673a461f9358dff836b66fd57d70cc6da7a51acac7fde57eb9cf8792a18b2605e1fb4e8d44a144c2d38927ff954741b0ae9d51cb3f8d3d2f8d53a90073364c33f70318c94c4e3dc76974ea828c69413e1ddd9c22d48c5e10ec22b3966c5d84a2856fa025ca06aa212e14db020a68c58ecd1a7c6cf76269e75952042578527ff2ed3395f15ee421e5b09430a2ec7cc82a9087769a8161c68e7822162b30b8a390fb73855c479b895f03262157dcd0c5167d8171d5c44a753036e978204561e16e18085e1f8eed96f9a0ca6e5994653a629abc260cc3318f34ca607b28dcbb28d3959b939f71b0c790643ab8d210fe6f5cdd1e58f172647d6e70ccc406ce4ba69a6d1af111a5d34a999d28a98eea64afd7f00','2026-12-23 01:01:22');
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
INSERT INTO section_activities VALUES('auto_1797987682514__00000','lib-ride-1','same',20,80,470.0,118.0,3.983050847457627163,0,NULL,1.0,NULL,0,0,0,NULL);
INSERT INTO section_activities VALUES('auto_1797987682514__00000','lib-ride-2','same',20,80,470.0,59.0,7.966101694915254327,0,NULL,1.0,NULL,0,0,0,NULL);
INSERT INTO section_activities VALUES('auto_1797987682514__00000','lib-ride-3','same',20,80,470.0,177.0,2.655367231638418258,0,NULL,1.0,NULL,0,0,0,NULL);
INSERT INTO section_activities VALUES('custom_1797987682517__00000','lib-run-1','same',10,60,390.0,49.0,7.959183673469388153,0,NULL,1.0,NULL,0,0,0,NULL);
CREATE TABLE section_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    section_id TEXT NOT NULL,
    at TEXT NOT NULL DEFAULT (datetime('now')),
    kind TEXT NOT NULL,
    details TEXT,
    geometry_version INTEGER
);
INSERT INTO section_history VALUES(1,'auto_1797987682514__00000','2026-12-23 01:01:22','superseded','{"overlap_fraction":1.0,"superseded_by":"custom_1797987682515__00000"}',NULL);
INSERT INTO section_history VALUES(2,'custom_1797987682515__00000','2026-12-23 01:01:22','superseded','{"overlap_fraction":1.0,"supersedes":"auto_1797987682514__00000"}',NULL);
INSERT INTO section_history VALUES(3,'custom_1797987682515__00000','2026-12-23 01:01:22','archived','{"created_at":"2026-12-23T01:01:22.515855619+00:00","distance_meters":470.0,"name":"Old drag","sport_type":"Ride","visit_count":3}',1);
INSERT INTO section_history VALUES(4,'custom_1797987682515__00000','2026-12-23 01:01:22','superseded','{"distance_meters":470.0,"name":"Old drag","overlap_fraction":null,"superseded_by":"auto_1797987682514__00000","visit_count":3}',NULL);
INSERT INTO section_history VALUES(5,'auto_1797987682514__00000','2026-12-23 01:01:22','superseded','{"overlap_fraction":null,"supersedes":"custom_1797987682515__00000"}',NULL);
INSERT INTO section_history VALUES(6,'auto_1797987682514__00000','2026-12-23 01:01:22','renamed','{"from":"Section 1","to":"Vineyard climb"}',NULL);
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
    source TEXT CHECK(source IS NULL OR source IN ('exact', 'consensus', 'orphaned')), point_count INTEGER, rep_reversed INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (section_id, version)
);
INSERT INTO section_geometry VALUES('custom_1797987682515__00000',1,'2026-12-23 01:01:22',1,X'3c01a0d9872c80bb8107d84f28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a',1,'lib-ride-1',20,81,'orphaned',NULL,0);
INSERT INTO section_geometry VALUES('auto_1797987682514__00000',1,'2026-12-23 01:01:22',1,X'3c01a0d9872c80bb8107d84f28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a',1,NULL,NULL,NULL,'consensus',NULL,0);
CREATE TABLE section_pins (
    section_id TEXT PRIMARY KEY,
    version INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO section_pins VALUES('auto_1797987682514__00000',1,'2026-12-23 01:01:22');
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
INSERT INTO activity_streams VALUES('lib-ride-1','heartrate',X'c17c000000780101f0010202020202020202020202020202020202020202020202020202020202020202020202020202024d0202020202020202020202020202020202020202020202020202020202020202020202020202024d020202020202020202020202020202020202020202020202020202020202020202020202020202',120,1797987682);
INSERT INTO activity_streams VALUES('lib-ride-2','heartrate',X'c17c000000780101f0010202020202020202020202020202020202020202020202020202020202020202020202020202024d0202020202020202020202020202020202020202020202020202020202020202020202020202024d020202020202020202020202020202020202020202020202020202020202020202020202020202',120,1797987682);
INSERT INTO activity_streams VALUES('lib-ride-3','heartrate',X'c17c000000780101f0010202020202020202020202020202020202020202020202020202020202020202020202020202024d0202020202020202020202020202020202020202020202020202020202020202020202020202024d020202020202020202020202020202020202020202020202020202020202020202020202020202',120,1797987682);
INSERT INTO activity_streams VALUES('lib-run-1','heartrate',X'c154000000500101f0010202020202020202020202020202020202020202020202020202020202020202020202020202024d020202020202020202020202020202020202020202020202020202020202020202020202020202',80,1797987682);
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
INSERT INTO activity_census VALUES('i900100','lib-ride-1','2025-10-21T06:00:00','2025-10-21T00:00:00Z','2025-10-21T00:10:00Z','2026-12-23 01:01:22','2025-10-21T00:10:00Z',1,NULL,NULL,0,NULL,1);
INSERT INTO activity_census VALUES('i900100','lib-ride-2','2025-10-22T06:00:00','2025-10-22T00:00:00Z','2025-10-22T00:10:00Z','2026-12-23 01:01:22','2025-10-22T00:10:00Z',1,NULL,NULL,0,NULL,1);
INSERT INTO activity_census VALUES('i900100','lib-ride-3','2025-10-23T06:00:00','2025-10-23T00:00:00Z','2025-10-23T00:10:00Z','2026-12-23 01:01:22','2025-10-23T00:10:00Z',1,NULL,NULL,0,NULL,1);
INSERT INTO activity_census VALUES('i900100','lib-run-1','2025-10-24T06:00:00','2025-10-24T00:00:00Z','2025-10-24T00:10:00Z','2026-12-23 01:01:22','2025-10-24T00:10:00Z',1,NULL,NULL,0,NULL,1);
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
INSERT INTO section_numbers VALUES('auto_1797987682514__00000',1);
INSERT INTO section_numbers VALUES('custom_1797987682515__00000',2);
INSERT INTO section_numbers VALUES('custom_1797987682517__00000',3);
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
INSERT INTO section_rank_inputs VALUES('auto_1797987682514__00000','Ride',3,1761172800,0.25,-0.5,1,0.4082482904638630728,59.0,1761086400.0,118.0,0);
INSERT INTO section_rank_inputs VALUES('custom_1797987682517__00000','Run',1,1761259200,0.5,NULL,NULL,0.0,49.0,1761259200.0,49.0,0);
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
INSERT INTO route_line_layer VALUES(1,0,1,X'01c123000000010b6c69622d726f7574652d31010113020180d3872ce09b8107904e9825f8b901a609');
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
INSERT INTO section_intents VALUES('ni_1797987682519_auto_1797987682514__00000','named',NULL,'2026-12-23 01:01:22','Vineyard climb','Ride',X'c0f80000003c01a0d9872c80bb8107d84f28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a');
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
CREATE TABLE retired_ground_lines (
    section_id TEXT NOT NULL,
    side INTEGER NOT NULL,
    fingerprint INTEGER NOT NULL,
    PRIMARY KEY (section_id, side)
) WITHOUT ROWID;
INSERT INTO retired_ground_lines VALUES('auto_1794381811071__00000',0,123456789);
INSERT INTO retired_ground_lines VALUES('auto_1794381811071__00000',1,-9223372036854775807);
CREATE TABLE retired_ground_pairs (
    retired_id TEXT NOT NULL,
    current_id TEXT NOT NULL,
    overlap REAL NOT NULL,
    PRIMARY KEY (retired_id, current_id)
) WITHOUT ROWID;
INSERT INTO retired_ground_pairs VALUES('lib-retired-1','auto_1794381811071__00000',0.8199999999999999512);
INSERT INTO retired_ground_pairs VALUES('lib-retired-2','custom_1794381811072__00001',1.0);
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
             , "original_polyline_blob" BLOB, "rep_reversed" INTEGER DEFAULT 0 NOT NULL);
INSERT INTO sections VALUES('auto_1797987682514__00000','auto',NULL,'Ride',NULL,470.0,NULL,0.9000000000000000222,3,NULL,NULL,NULL,1,0,NULL,NULL,NULL,NULL,'2026-12-23T01:01:22.514517387+00:00',NULL,46.2004000000000019,46.20157999999999988,7.351999999999999424,7.357899999999999885,NULL,0,NULL,NULL,X'c0f80000003c01a0d9872c80bb8107d84f28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a',NULL,3,NULL,NULL,'consensus',NULL,NULL,3,'Ride',NULL,NULL,NULL,NULL,0,NULL,NULL,NULL,0);
INSERT INTO sections VALUES('custom_1797987682517__00000','custom','Lake sprint','Run',NULL,390.0,'lib-run-1',NULL,NULL,NULL,NULL,NULL,1,1,NULL,'lib-run-1',10,60,'2026-12-23T01:01:22.517123239+00:00',NULL,46.25019999999999954,46.25117999999999797,7.40100000000000069,7.405899999999999928,NULL,0,NULL,NULL,X'c0d00000003201b0e38d2cd0b88707c45e28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a28c8010a',NULL,1,10,61,'exact',NULL,NULL,1,'Run',NULL,NULL,NULL,NULL,0,NULL,NULL,NULL,0);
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
CREATE INDEX idx_retired_ground_pairs_current ON retired_ground_pairs(current_id);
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
PRAGMA user_version=81;
