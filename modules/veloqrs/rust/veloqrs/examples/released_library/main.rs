//! Writes the small library a released build leaves on disk, for the upgrade
//! fixture of that release.
//!
//! Run it from a checkout of the release tag, so the schema, the hooks and the
//! stored encodings are the ones that shipped, then dump the database as that
//! release's fixture and add the version `.dump` leaves out:
//!
//!   cargo run -p veloqrs --example released_library -- /tmp/library.db \
//!     tests/fixtures/vN_figures.txt
//!   sqlite3 /tmp/library.db 'PRAGMA wal_checkpoint(TRUNCATE)'
//!   { sqlite3 /tmp/library.db .dump; echo 'PRAGMA user_version=N;'; } \
//!     > tests/fixtures/vN_library.sql
//!
//! The second path receives the figures that release's screens read off the
//! library, from `figures.rs`, which the upgrade test reads again through this
//! build's screens and compares. A field this file sets that the release's
//! types lack (a later addition) is deleted from the copy run at the tag, and a
//! read whose shape the release lacks is written the release's way there,
//! never changed here.
//!
//! Then add the release to `RELEASES` in `tests/migration_support/mod.rs`.
//! The library holds what an athlete loses on a bad upgrade: activities with
//! tracks and metrics, a renamed auto section with a pinned version, a named
//! custom section, a custom section retired into the auto one with its
//! history, a named route group with its matches, settings, a pending and an
//! uploaded recording, a forced section match, a held-back activity, sport
//! settings in the list the athlete endpoint sends, a ride with no load, a ride
//! stored on corrected elevation, a planned workout, a week of wellness days
//! and strength sets, all under a signed-in athlete, and at least two rows in every
//! other table the schema holds, bar the ones it keeps to one. Every id and
//! name is invented, since the fixture is committed to a public repository.

mod figures;

use rusqlite::{Connection, params};
use veloqrs::net::types::{ActivityCensusEntry, StreamDto};
use veloqrs::sections::CreateSectionParams;
use veloqrs::{FfiActivityMetrics, GpsPoint, PersistentEngine};

/// A second row, or the only one a table can hold, for each table the library
/// above leaves empty or with one row, with a NULL and an edge value wherever
/// the column takes one, as long as the release could have written it: a
/// section intent always carries its line, in the release's quantised frame,
/// since the release refuses to name a section whose line it cannot read and
/// writes the section's line into every intent it records. A table the
/// release's schema lacks is skipped. The tables a build clears on open are
/// left out, since nothing of them survives to the fixture.
const EXTRA_ROWS: &[&str] = &[
    r#"INSERT INTO activity_held_back VALUES('lib-held-2',NULL,NULL)"#,
    r#"INSERT INTO activity_new_ground VALUES('lib-ride-1',120,14)"#,
    r#"INSERT INTO activity_new_ground VALUES('lib-run-1',80,0)"#,
    r#"INSERT INTO activity_stream_backfill (activity_id, attempts, updated_at, withheld, settled_version) VALUES('lib-ride-3',2,1761000500,1,'stream-1')"#,
    r#"INSERT INTO activity_stream_backfill (activity_id, attempts, updated_at, withheld, settled_version) VALUES('lib-run-1',0,1761000600,0,NULL)"#,
    r#"INSERT INTO activity_sync_failures VALUES('lib-ride-3','timeout while fetching the streams',1761001000)"#,
    r#"INSERT INTO activity_sync_failures VALUES('lib-fail-2','',0)"#,
    r#"INSERT INTO athlete_profile VALUES('current','{"id":"i900100","weight":70.5,"max_hr":182,"birth_year":null}',1761000200)"#,
    r#"INSERT INTO calendar_event_bodies VALUES('lib-event-1',1761523200,'{"id":"lib-event-1","category":"WORKOUT","type":"Ride","name":"Hill repeats","start_date_local":"2025-10-27T00:00:00","moving_time":3600,"icu_training_load":55}',1761000300)"#,
    r#"INSERT INTO calendar_event_bodies VALUES('lib-event-2',0,'{}',NULL)"#,
    r#"INSERT INTO curve_bodies VALUES('power','Ride',42,0,'{"values":[420,380,310]}',1761000400)"#,
    r#"INSERT INTO curve_bodies VALUES('pace','Run',42,1,'[]',NULL)"#,
    r#"INSERT INTO curve_bodies VALUES('power','Ride',365,0,'{"list":[{"secs":[5,15,30,60,120,300],"values":[610,520,430,360,320,280],"activity_id":["lib-ride-1","lib-ride-1","lib-ride-2","lib-ride-2","lib-ride-1","lib-ride-2"],"days":365,"start_date_local":"2024-10-26T00:00:00","end_date_local":"2025-10-26T00:00:00"}]}',1761345800)"#,
    r#"INSERT INTO curve_bodies VALUES('pace','Run',365,0,'{"list":[{"distance":[400,800,1000],"values":[88,185,236],"activity_id":["lib-run-1","lib-run-1","lib-run-1"],"days":365,"start_date_local":"2024-10-26T00:00:00","end_date_local":"2025-10-26T00:00:00"}]}',1761345800)"#,
    r#"INSERT INTO eftp_changes VALUES('lib-ride-1',1761000000,251.5,1.5,'Morning loop')"#,
    r#"INSERT INTO eftp_changes VALUES('lib-ride-2',1761086400,248.0,-3.5,'')"#,
    r#"INSERT INTO evidence_cache (id, config_digest, folded_ids, cache, updated_at, dirty_clusters) VALUES(1,'digest-a',X'0102',X'0A0B0C',1761000500,NULL)"#,
    r#"INSERT INTO fit_file_status (activity_id, processed_at, has_sets, outcome) VALUES('lib-run-1',1761259500,1,'parsed')"#,
    r#"INSERT INTO fit_file_status (activity_id, processed_at, has_sets, outcome) VALUES('lib-ride-3',1761172900,0,'parsed')"#,
    r#"INSERT INTO garmin_link_unresolved VALUES('lib-ride-1',2)"#,
    r#"INSERT INTO garmin_link_unresolved VALUES('lib-ride-2',0)"#,
    r#"INSERT INTO identity_state (key, blob, updated_at) VALUES('lib-identity-extra',X'00FF10','2025-10-21 06:00:00')"#,
    r#"INSERT INTO interval_bodies VALUES('lib-ride-1','[{"type":"WORK","start":0,"end":60}]',1761000700)"#,
    r#"INSERT INTO interval_bodies VALUES('lib-ride-2','[]',NULL)"#,
    r#"INSERT INTO job_attempts VALUES('detection:auto',2,1761000800000,'disk full','busy',3)"#,
    r#"INSERT INTO job_attempts VALUES('elevation:backfill',0,NULL,NULL,NULL,0)"#,
    r#"INSERT INTO job_runs VALUES('detection',1761000900000,'complete',40,5,2,1,0)"#,
    r#"INSERT INTO job_runs VALUES('streamBackfill',1761001000000,'partial',0,0,0,0,3)"#,
    r#"INSERT INTO overlap_cache VALUES('lib-ride-1','lib-ride-2',1,X'0102030405',1761001100)"#,
    r#"INSERT INTO overlap_cache VALUES('lib-ride-1','lib-run-1',0,NULL,1761001200)"#,
    r#"INSERT INTO pace_history VALUES(1761000000,'Run',3.85,12500.0,0.97,42)"#,
    r#"INSERT INTO pace_history VALUES(1761086400,'Run',3.9,NULL,NULL,NULL)"#,
    r#"INSERT INTO pool_swims VALUES('lib-swim-1',25.0)"#,
    r#"INSERT INTO pool_swims VALUES('lib-swim-2',NULL)"#,
    r#"INSERT INTO processed_activities VALUES('lib-ride-1','2025-10-21 06:10:00')"#,
    r#"INSERT INTO processed_activities VALUES('lib-run-1','2025-10-24 06:10:00')"#,
    r#"INSERT INTO push_runs (ts, activity_id, outcome, detail, posted_title, posted_body) VALUES(1761001300,'lib-ride-1','posted','ok','New best','Your fastest lap yet')"#,
    r#"INSERT INTO push_runs (ts, activity_id, outcome, detail, posted_title, posted_body) VALUES(1761001400,'lib-run-1','skipped',NULL,NULL,NULL)"#,
    r#"INSERT INTO route_groups (id, representative_id, activity_ids, sport_type, bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng, activity_count, activity_ids_blob, representative_chosen) VALUES('lib-route-2','lib-run-1','["lib-run-1"]','Run',46.25,46.25158,7.4,7.4079,1,NULL,1)"#,
    r#"INSERT INTO activity_matches (route_id, activity_id, match_percentage, direction) VALUES('lib-route-2','lib-run-1',100.0,'same')"#,
    r#"INSERT INTO route_names VALUES('lib-route-2','Lakeside loop')"#,
    r#"INSERT INTO route_numbers VALUES('lib-route-2',2)"#,
    r#"INSERT INTO section_forced_matches VALUES('lib-forced-section','lib-ride-3',0)"#,
    r#"INSERT INTO section_intents (id, kind, polyline_json, created_at, name, sport_type, polyline_blob) VALUES('lib-intent-1','named',NULL,'2025-10-21 06:00:00','Quarry road','Ride',X'c0200000000601c0ed932cc0c39307b06d28c8010a28c8010a28c8010a28c8010a28c8010a')"#,
    r#"INSERT INTO section_intents (id, kind, polyline_json, created_at, name, sport_type, polyline_blob) VALUES('lib-intent-2','disabled',NULL,'2025-10-22 06:00:00',NULL,NULL,X'c020000000060180a6962ca0b68d07c86528c8010a28c8010a28c8010a28c8010a28c8010a')"#,
    r#"INSERT INTO section_pins VALUES('custom_1794381811072__00001',2,'2025-10-22 06:00:00')"#,
    r#"INSERT INTO stream_bodies VALUES('lib-ride-1','heartrate,latlng','{"heartrate":[120,121]}',1761001500)"#,
    r#"INSERT INTO stream_bodies VALUES('lib-run-1','latlng','{}',NULL)"#,
    r#"INSERT INTO swim_lengths VALUES('lib-swim-1',0,1761436800,32.5,31.0,0,2,18,0.77)"#,
    r#"INSERT INTO swim_lengths VALUES('lib-swim-1',1,NULL,NULL,NULL,NULL,NULL,NULL,NULL)"#,
    r#"INSERT INTO retired_ground_lines VALUES('auto_1794381811071__00000',0,123456789)"#,
    r#"INSERT INTO retired_ground_lines VALUES('auto_1794381811071__00000',1,-9223372036854775807)"#,
    r#"INSERT INTO retired_ground_pairs VALUES('lib-retired-1','auto_1794381811071__00000',0.82)"#,
    r#"INSERT INTO retired_ground_pairs VALUES('lib-retired-2','custom_1794381811072__00001',1.0)"#,
];

/// A gently climbing line of `count` points, one every ~8 m.
fn line(lat: f64, lng: f64, count: usize, elevation: f64) -> Vec<GpsPoint> {
    (0..count)
        .map(|i| {
            let mut point = GpsPoint::new(lat + i as f64 * 0.00002, lng + i as f64 * 0.0001);
            point.elevation = Some(elevation + i as f64 * 0.5);
            point
        })
        .collect()
}

/// The seconds a point of each ride's clock, the second ride the fastest.
const RIDE_CLOCK_STEPS: [u32; 3] = [2, 1, 3];

/// The athlete every row is synced under: an invented id in the shape the
/// server gives, so the library reads as signed in rather than as the demo.
const ATHLETE: &str = "i900100";

fn metrics(
    id: &str,
    name: &str,
    date: i64,
    sport: &str,
    training_load: Option<f64>,
) -> FfiActivityMetrics {
    FfiActivityMetrics {
        activity_id: id.to_string(),
        name: name.to_string(),
        date: date as f64,
        distance: 1200.0,
        moving_time: 240,
        elapsed_time: 260,
        elevation_gain: 30.0,
        avg_hr: Some(142),
        avg_power: Some(210),
        sport_type: sport.to_string(),
        training_load,
        ftp: Some(250),
    }
}

fn section(
    sport: &str,
    polyline: Vec<GpsPoint>,
    distance_meters: f64,
    name: Option<&str>,
    source: Option<(&str, u32, u32)>,
) -> CreateSectionParams {
    CreateSectionParams {
        sport_type: sport.to_string(),
        polyline,
        distance_meters,
        name: name.map(str::to_string),
        source_activity_id: source.map(|(id, _, _)| id.to_string()),
        start_index: source.map(|(_, start, _)| start),
        end_index: source.map(|(_, _, end)| end),
    }
}

/// The census, body and series rows a sync leaves for each activity: the
/// census pull records the version, the body write marks it fetched, and the
/// stream pass stores the series. The first two rides' bodies carry the
/// server's eFTP step, since a sync writes an `eftp_changes` row only from a
/// cycling item with a non-zero `icu_rolling_ftp_delta`, and stores that same
/// item as the body; the rows themselves are in `EXTRA_ROWS`.
fn store_synced_rows(engine: &mut PersistentEngine, ride: &[GpsPoint], run: &[GpsPoint]) {
    let activities = [
        ("lib-ride-1", "2025-10-21", 1_761_000_000_i64, ride.len()),
        ("lib-ride-2", "2025-10-22", 1_761_086_400, ride.len()),
        ("lib-ride-3", "2025-10-23", 1_761_172_800, ride.len()),
        ("lib-run-1", "2025-10-24", 1_761_259_200, run.len()),
    ];
    let body = |id: &str| match id {
        "lib-ride-1" => format!(
            r#"{{"id":"{id}","type":"Ride","name":"Morning loop","icu_rolling_ftp":251.5,"icu_rolling_ftp_delta":1.5}}"#
        ),
        "lib-ride-2" => format!(
            r#"{{"id":"{id}","type":"Ride","icu_rolling_ftp":248.0,"icu_rolling_ftp_delta":-3.5}}"#
        ),
        _ => format!(r#"{{"id":"{id}"}}"#),
    };
    let census: Vec<ActivityCensusEntry> = activities
        .iter()
        .map(|(id, day, _, _)| ActivityCensusEntry {
            id: id.to_string(),
            start_date_local: Some(format!("{day}T06:00:00")),
            created: Some(format!("{day}T00:00:00Z")),
            icu_sync_date: Some(format!("{day}T00:10:00Z")),
            has_latlng: true,
            has_series: true,
        })
        .collect();
    engine
        .record_activity_census(ATHLETE, &census)
        .expect("record census");
    for (id, _, date, count) in &activities {
        engine
            .store_synced_activity_bodies(
                ATHLETE,
                &[(id.to_string(), *date, body(id))],
                &[id.to_string()],
                vec![veloqrs::ActivityMetrics {
                    activity_id: id.to_string(),
                    date: *date,
                    ..Default::default()
                }],
            )
            .expect("store body");
        let heartrate = StreamDto {
            kind: "heartrate".to_string(),
            data: (0..*count).map(|i| Some(120.0 + (i % 40) as f64)).collect(),
            data2: None,
            lists: None,
        };
        engine
            .store_activity_streams(id, &[heartrate])
            .expect("store series");
    }
}

fn main() {
    let path = std::env::args()
        .nth(1)
        .expect("usage: released_library <output.db>");
    if std::path::Path::new(&path).exists() {
        panic!("{path} exists; the library is written into a new file");
    }

    let mut engine = PersistentEngine::new(&path).expect("open engine");
    let ride = line(46.2, 7.35, 120, 500.0);
    let run = line(46.25, 7.40, 80, 600.0);
    for id in ["lib-ride-1", "lib-ride-2", "lib-ride-3"] {
        engine
            .add_activity(id.to_string(), ride.clone(), "Ride".to_string())
            .expect("add ride");
    }
    engine
        .add_activity("lib-run-1".to_string(), run.clone(), "Run".to_string())
        .expect("add run");
    store_synced_rows(&mut engine, &ride, &run);
    // The clock a sync stores beside each track, `step` seconds a point, so
    // each ride takes the climb in its own time.
    let clock = |count: usize, step: u32| (0..count as u32).map(|i| i * step).collect::<Vec<u32>>();
    let ride_clocks = RIDE_CLOCK_STEPS.map(|step| clock(ride.len(), step));
    let run_clock = clock(run.len(), 1);
    let mut all_times = Vec::new();
    let mut offsets = Vec::new();
    for times in [
        &ride_clocks[0],
        &ride_clocks[1],
        &ride_clocks[2],
        &run_clock,
    ] {
        offsets.push(all_times.len() as u32);
        all_times.extend_from_slice(times);
    }
    let stored = engine.set_time_streams_flat(
        &[
            "lib-ride-1".to_string(),
            "lib-ride-2".to_string(),
            "lib-ride-3".to_string(),
            "lib-run-1".to_string(),
        ],
        &all_times,
        &offsets,
    );
    assert_eq!(stored.len(), 4, "every activity stores its clock");
    engine
        .set_activity_metrics_extended(vec![
            metrics(
                "lib-ride-1",
                "Morning loop",
                1_761_000_000,
                "Ride",
                Some(18.0),
            ),
            metrics(
                "lib-ride-2",
                "Lunch loop",
                1_761_086_400,
                "Ride",
                Some(21.5),
            ),
            // A ride the server scored no load for.
            metrics("lib-ride-3", "Evening loop", 1_761_172_800, "Ride", None),
            metrics(
                "lib-run-1",
                "Lakeside run",
                1_761_259_200,
                "Run",
                Some(14.0),
            ),
        ])
        .expect("set metrics");

    let portion = ride[20..80].to_vec();
    let auto = engine
        .create_section(section("Ride", portion.clone(), 470.0, None, None))
        .expect("create auto section");
    let retired = engine
        .create_section(section(
            "Ride",
            portion,
            470.0,
            Some("Old drag"),
            Some(("lib-ride-1", 20, 80)),
        ))
        .expect("create the section to retire");
    let custom = engine
        .create_section(section(
            "Run",
            run[10..60].to_vec(),
            390.0,
            Some("Lake sprint"),
            Some(("lib-run-1", 10, 60)),
        ))
        .expect("create custom section");

    // Detection writes an auto section as not user defined, which is what lets
    // the custom one retire into it.
    Connection::open(&path)
        .expect("open writer")
        .execute(
            "UPDATE sections SET is_user_defined = 0, confidence = 0.9, observation_count = 3
             WHERE id = ?1",
            params![auto],
        )
        .expect("mark the auto section detected");
    engine
        .prefer_section(&auto, &retired)
        .expect("retire the custom section");
    engine
        .set_section_name(&auto, Some("Vineyard climb"))
        .expect("name the auto section");
    engine
        .pin_section_geometry(&auto, 1)
        .expect("pin the auto section");
    engine
        .set_setting("__detector_cutover", "unified-1")
        .expect("cutover done");
    engine
        .set_setting("unit_system", "metric")
        .expect("unit setting");
    engine
        .set_setting("__athlete_id", ATHLETE)
        .expect("athlete setting");
    drop(engine);

    let raw = Connection::open(&path).expect("open writer");
    // Each pass timed from its own clock, first point to last, as the
    // release's detection times it.
    for (id, step) in ["lib-ride-1", "lib-ride-2", "lib-ride-3"]
        .into_iter()
        .zip(RIDE_CLOCK_STEPS)
    {
        let lap = f64::from(59 * step);
        raw.execute(
            "INSERT OR REPLACE INTO section_activities (section_id, activity_id, direction,
                start_index, end_index, distance_meters, lap_time, lap_pace, excluded, coverage)
             VALUES (?1, ?2, 'same', 20, 80, 470.0, ?3, ?4, 0, 1.0)",
            params![auto, id, lap, 470.0 / lap],
        )
        .expect("ride traversal");
    }
    raw.execute(
        "INSERT OR REPLACE INTO section_activities (section_id, activity_id, direction,
            start_index, end_index, distance_meters, lap_time, lap_pace, excluded, coverage)
         VALUES (?1, 'lib-run-1', 'same', 10, 60, 390.0, 49.0, 390.0 / 49.0, 0, 1.0)",
        params![custom],
    )
    .expect("run traversal");
    raw.execute(
        "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type,
            bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng, activity_count)
         VALUES ('lib-route-1', 'lib-ride-1',
                 '[\"lib-ride-1\",\"lib-ride-2\",\"lib-ride-3\"]', 'Ride',
                 46.2, 46.2024, 7.35, 7.3619, 3)",
        [],
    )
    .expect("route group");
    for (id, percentage) in [
        ("lib-ride-1", 100.0),
        ("lib-ride-2", 97.5),
        ("lib-ride-3", 96.0),
    ] {
        raw.execute(
            "INSERT INTO activity_matches (route_id, activity_id, match_percentage, direction)
             VALUES ('lib-route-1', ?1, ?2, 'same')",
            params![id, percentage],
        )
        .expect("route match");
    }
    for sql in [
        r#"INSERT INTO recordings (id, fit_path, streams_path, activity_type, name, start_time, duration_seconds, distance_meters, elevation_gain, avg_heartrate, paired_event_id, created_at, upload_status, retry_count, last_attempt_at, last_error, intervals_activity_id, engine_activity_id, engine_reconciled, athlete_id, kind, notes, rpe, rpe_sent, upload_in_doubt) VALUES('lib-rec-pending','recordings/lib-rec-pending.fit','recordings/lib-rec-pending.streams','Ride','Garage session',1761350400000,1800,14200.5,120.0,138.0,NULL,1761352300,'pending',2,1761352400,'timeout',NULL,NULL,0,'demo','fit','Felt flat',6,0,0)"#,
        r#"INSERT INTO recordings (id, fit_path, streams_path, activity_type, name, start_time, duration_seconds, distance_meters, elevation_gain, avg_heartrate, paired_event_id, created_at, upload_status, retry_count, last_attempt_at, last_error, intervals_activity_id, engine_activity_id, engine_reconciled, athlete_id, kind, notes, rpe, rpe_sent, upload_in_doubt) VALUES('lib-rec-uploaded','recordings/lib-rec-uploaded.fit',NULL,'Run','Harbour jog',1761436800000,2400,6100.0,NULL,151.0,NULL,1761439300,'uploaded',0,1761439400,NULL,'i900001','lib-run-1',1,'demo','fit',NULL,NULL,0,0)"#,
        r#"INSERT INTO section_forced_matches VALUES('lib-forced-section','lib-ride-2',1761100000)"#,
        r#"INSERT INTO activity_held_back VALUES('lib-held-1','device','ext-4401')"#,
        r#"INSERT INTO sport_settings VALUES('current','[{"id":1,"types":["Ride","VirtualRide"],"ftp":250,"lthr":165,"max_hr":182,"power_zones":[55,75,90,105,120,150,999],"hr_zones":[130,148,158,166,182]},{"id":2,"types":["Run","TrailRun"],"ftp":300,"lthr":170,"max_hr":188,"threshold_pace":3.9,"power_zones":[55,75,90,105,120,150,999],"hr_zones":[135,152,162,170,188],"pace_zones":[77.5,87.7,94.3,100,103.4,111.5,999]},{"id":3,"types":["Swim"],"other":true,"max_hr":175,"hr_zones":[125,140,150,160,175]}]',1761000000)"#,
        r#"INSERT INTO wellness (date, ctl, atl, ramp_rate, hrv, resting_hr, weight, sleep_secs, sleep_score, soreness, fatigue, stress, mood, motivation, updated_at) VALUES('2025-10-21',42.5,48.0,1.2,61.0,48.0,70.5,27000,82.0,2,3,2,4,4,1761000100)"#,
        r#"INSERT INTO wellness (date, ctl, atl, ramp_rate, hrv, resting_hr, weight, sleep_secs, sleep_score, soreness, fatigue, stress, mood, motivation, updated_at) VALUES('2025-10-22',42.9,46.5,0.9,63.0,47.0,70.4,28200,85.0,1,2,2,4,5,1761086500)"#,
        r#"INSERT INTO wellness (date, ctl, atl, ramp_rate, hrv, resting_hr, weight, sleep_secs, sleep_score, soreness, fatigue, stress, mood, motivation, updated_at) VALUES('2025-10-23',42.6,44.1,0.6,59.0,49.0,70.6,25800,74.0,2,3,3,3,4,1761172900)"#,
        r#"INSERT INTO wellness (date, ctl, atl, ramp_rate, hrv, resting_hr, weight, sleep_secs, sleep_score, soreness, fatigue, stress, mood, motivation, updated_at) VALUES('2025-10-24',42.8,45.9,0.8,64.0,46.0,70.3,29100,88.0,1,2,1,5,5,1761259300)"#,
        r#"INSERT INTO wellness (date, ctl, atl, ramp_rate, hrv, resting_hr, weight, sleep_secs, sleep_score, soreness, fatigue, stress, mood, motivation, updated_at) VALUES('2025-10-25',42.1,41.7,0.4,62.0,47.0,70.2,27600,81.0,NULL,NULL,NULL,NULL,NULL,1761345700)"#,
        // The second ride is stored on the terrain model's elevation, with
        // the recorded series owed.
        r#"UPDATE gps_tracks SET elevation_source = 1, elevation_state = 1 WHERE activity_id = 'lib-ride-2'"#,
        // The time in each zone the server scored for the rides.
        r#"UPDATE activity_metrics SET power_z1 = 30, power_z2 = 90, power_z3 = 70, power_z4 = 35, power_z5 = 15, hr_z1 = 40, hr_z2 = 110, hr_z3 = 60, hr_z4 = 30 WHERE activity_id LIKE 'lib-ride-%'"#,
        r#"INSERT INTO exercise_sets VALUES('lib-run-1',0,2,15,1,12,40.0,NULL,1761259300)"#,
        r#"INSERT INTO exercise_sets VALUES('lib-run-1',1,2,15,0,NULL,NULL,60.0,1761259400)"#,
    ] {
        raw.execute(sql, []).expect("athlete-made row");
    }
    for sql in EXTRA_ROWS {
        match raw.execute(sql, []) {
            Ok(_) => {}
            Err(e) if e.to_string().starts_with("no such table") => {}
            Err(e) => panic!("{sql}: {e}"),
        }
    }
    drop(raw);

    let mut engine = PersistentEngine::new(&path).expect("reopen engine");
    engine
        .set_route_name("lib-route-1", Some("Vineyard loop"))
        .expect("name the route");
    // Loading numbers the routes, as the first launch after a sync does.
    engine.load().expect("load the library");
    if let Some(out) = std::env::args().nth(2) {
        let read = figures::read(
            &engine,
            &["lib-ride-1", "lib-ride-2", "lib-ride-3", "lib-run-1"],
            &[auto.clone(), custom.clone()],
        );
        // One `name = value` a line, sorted by name.
        let text: String = read
            .iter()
            .map(|(name, value)| format!("{name} = {value}\n"))
            .collect();
        std::fs::write(&out, text).expect("write the figures");
    }
    println!("wrote {path}: auto {auto}, retired {retired}, custom {custom}");
}
