//! Scenario: an athlete backs up a library that holds a row in every table a
//! backup is meant to give back, and restores it on a fresh install with no
//! network.
//!
//! Expected behaviour: every Record, Mirror and Device row comes back as it
//! was, every Derived row comes back once the engine derives again, and every
//! section and route is shown under the number it had. A value compares bit
//! for bit: a float by its bits, a NULL apart from an empty string, a blob by
//! its bytes. A difference the design allows is one line of `ALLOWED` with its
//! reason, and a line that no longer occurs fails the test, so the list only
//! shrinks.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use rusqlite::Connection;
use rusqlite::types::ValueRef;
use tracematch::GpsPoint;

use super::PersistentEngine;
use super::archive_import::{ArchiveKey, import_rides, prepare};
use super::export::BulkExportProgress;
use super::health_session;
use super::library_export::{LibraryExportForm, LibraryExportOptions, write_library_export};
use super::library_export_tests::{RECOVERY_KEY, sealing};
use super::record_backup::is_record_setting;
use super::tables::{Scoping, Table, TableClass, declared_tables, scoping_of};

pub(super) const ATHLETE: &str = "i-athlete";
pub(super) const DAY: i64 = 86_400;
/// 2024-03-04, a Monday, at 08:00 UTC.
const FIRST_START: i64 = 1_709_539_200;

/// The rides that share one road, so a detect cuts a section and a route
/// from them.
pub(super) const ROAD_RIDES: [&str; 4] = ["i101", "i102", "i103", "i104"];
/// A strength activity from intervals.icu.
pub(super) const STRENGTH: &str = "i201";
/// A pool swim from intervals.icu.
pub(super) const SWIM: &str = "i301";
/// A ride about fifty metres off the road, which no detect takes into the
/// hand-cut section and the athlete attached to it by hand.
pub(super) const WIDE_RIDE: &str = "i105";

// ---------------------------------------------------------------------------
// The library
// ---------------------------------------------------------------------------

/// One road, ridden a metre or two over each time.
pub(super) fn road(n: usize) -> Vec<GpsPoint> {
    (0..200)
        .map(|p| GpsPoint {
            latitude: 46.0 + f64::from(p) * 0.000_1,
            longitude: 7.0 + n as f64 * 0.000_02,
            elevation: Some(500.0 + f64::from(p) * 0.5),
        })
        .collect()
}

/// The road, about fifty metres to the east.
pub(super) fn wide_road() -> Vec<GpsPoint> {
    road(0)
        .into_iter()
        .map(|p| GpsPoint {
            longitude: p.longitude + 0.000_7,
            ..p
        })
        .collect()
}

fn body(id: &str, sport: &str, name: &str, start: i64) -> String {
    serde_json::json!({
        "id": id,
        "type": sport,
        "name": name,
        "start_date_local": chrono::DateTime::from_timestamp(start, 0)
            .unwrap()
            .format("%Y-%m-%dT%H:%M:%S")
            .to_string(),
        "distance": 2_900.5,
        "moving_time": 600,
        "icu_training_load": 42,
    })
    .to_string()
}

/// Store what a sync stores for one activity: the census row, the body with
/// its figures, and the track, series, laps and cached pull of its detail.
fn sync_activity(
    engine: &mut PersistentEngine,
    id: &str,
    sport: &str,
    name: &str,
    start: i64,
    track: Option<&[GpsPoint]>,
) {
    engine
        .record_activity_census(
            ATHLETE,
            &[crate::net::types::ActivityCensusEntry {
                id: id.to_string(),
                start_date_local: Some(
                    chrono::DateTime::from_timestamp(start, 0)
                        .unwrap()
                        .format("%Y-%m-%dT%H:%M:%S")
                        .to_string(),
                ),
                icu_sync_date: Some("2024-03-10T10:00:00Z".to_string()),
                has_latlng: track.is_some(),
                ..Default::default()
            }],
        )
        .unwrap();
    let raw = body(id, sport, name, start);
    engine
        .store_synced_activity_bodies(
            ATHLETE,
            &[(id.to_string(), start, raw.clone())],
            &[id.to_string()],
            vec![crate::net::intervals::metrics_from_body(&raw, start, id).unwrap()],
        )
        .unwrap();
    let Some(track) = track else {
        return;
    };
    engine
        .add_activity(id.to_string(), track.to_vec(), sport.to_string())
        .unwrap();
    engine
        .record_elevation_state(&[(id.to_string(), super::ELEVATION_STATE_UNAVAILABLE)])
        .unwrap();
    let count = track.len();
    // Each road ride runs the road at its own pace, so the laps of one
    // section take different times.
    let pace = 2 + ROAD_RIDES.iter().position(|r| *r == id).unwrap_or(0) as u32;
    let times: Vec<u32> = (0..count as u32).map(|i| i * pace).collect();
    engine.store_time_stream(id, &times).unwrap();
    let watts: Vec<f64> = (0..count).map(|i| 180.0 + (i % 40) as f64).collect();
    let heartrate: Vec<f64> = (0..count).map(|i| 130.0 + (i % 20) as f64).collect();
    let pull = serde_json::json!([
        {"type": "watts", "data": watts},
        {"type": "heartrate", "data": heartrate},
    ])
    .to_string();
    engine
        .set_stream_body(id, "watts,heartrate", &pull)
        .unwrap();
    engine
        .set_interval_body(
            id,
            &serde_json::json!({
                "icu_intervals": [{"type": "WORK", "start_index": 10, "end_index": 90,
                                   "average_watts": 201.5}],
                "icu_groups": [],
            })
            .to_string(),
        )
        .unwrap();
}

/// A detect the caller blocks on and applies, the record rows that wait for
/// ground placed on it, the stored ranking inputs brought up to the
/// traversals they changed, and the pass that summarises each ride's curves.
pub(super) fn derive(engine: &mut PersistentEngine) {
    crate::test_globals::wait_for_regroup_workers();
    derive_now(engine);
}

/// [`derive`] without its wait, for a caller that holds the process's library:
/// a regroup worker takes that lock, so it is waited for before the lock is.
pub(super) fn derive_now(engine: &mut PersistentEngine) {
    let (main, update) = engine.detect_sections_background().recv_with_cache();
    let (sections, processed) = main.expect("the detect ran");
    engine
        .apply_sections_with_cache(sections, update)
        .expect("apply");
    engine
        .save_processed_activity_ids(&processed)
        .expect("processed ids");
    engine.retry_record_restore().expect("placing waiting rows");
    engine.refresh_section_rank_inputs();
    let mut attempted = std::collections::HashSet::new();
    while engine
        .backfill_curve_figures_page(&mut attempted, 50)
        .expect("curve figures")
        > 0
    {}
    let mut attempted2 = std::collections::HashSet::new();
    while engine
        .backfill_climb_bests_page(&mut attempted2, 50)
        .expect("climb")
        > 0
    {}
}

/// A library holding a row in every Record, Mirror and Device table, each
/// written by the call the app makes.
fn library(path: &Path) -> PersistentEngine {
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    engine.sign_in_for_test(ATHLETE).unwrap();
    super::library_sources::add(
        &engine.db,
        super::library_sources::FfiSourceKind::Intervals,
        Some(super::library_sources::FfiSourceScheme::ApiKey),
        Some(ATHLETE),
        FIRST_START,
    )
    .unwrap();
    engine.set_setting("units", "imperial").unwrap();
    engine.set_setting("__export_home_lat", "46.2044").unwrap();
    engine.set_setting("__export_home_lng", "6.1432").unwrap();
    engine
        .set_setting("__export_privacy_radius_m", "250")
        .unwrap();
    let mut config = engine.get_section_config();
    config.min_activities = 3;
    engine.set_section_config(config).unwrap();

    // A fortnight apart: the same rides two days apart cut no section.
    for (n, id) in ROAD_RIDES.iter().enumerate() {
        let start = FIRST_START + n as i64 * 14 * DAY;
        sync_activity(
            &mut engine,
            id,
            "Ride",
            &format!("Lake road {n}"),
            start,
            Some(&road(n)),
        );
    }
    sync_activity(
        &mut engine,
        STRENGTH,
        "WeightTraining",
        "Gym",
        FIRST_START + DAY,
        None,
    );

    sync_activity(
        &mut engine,
        WIDE_RIDE,
        "Ride",
        "Lake road, other lane",
        FIRST_START + 60 * DAY,
        Some(&wide_road()),
    );
    sync_activity(
        &mut engine,
        SWIM,
        "Swim",
        "Pool",
        FIRST_START + 3 * DAY,
        None,
    );
    files_read(&engine, FIRST_START + 3 * DAY);
    sync_profile(&mut engine);
    imported_files(&mut engine);
    store_health_sessions(&mut engine);

    derive(&mut engine);
    athlete_work(&mut engine);
    athlete_exclusions_and_figures(&mut engine);
    handset(&mut engine, path);
    derive(&mut engine);
    keep_lap_means(&engine);
    mark_files_read(&engine);
    // The library curves of keys no server body is stored for, as the day
    // settle leaves them against the weight the athlete set.
    super::fitness::curves_local::refresh(
        &engine.db,
        crate::persistence::streams::wall_now_seconds(),
    )
    .unwrap();
    engine
}

/// A library that never signed in: rides imported from files, a recording, and what the athlete set on them.
fn library_without_account(path: &Path) -> PersistentEngine {
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    engine.set_setting("units", "imperial").unwrap();
    imported_files(&mut engine);
    // The upstream link `imported_files` makes names a synced ride this
    // library does not hold.
    engine
        .db
        .execute("DELETE FROM ride_sources WHERE kind = 'garmin'", [])
        .unwrap();
    engine
        .set_activity_labels(
            &["src-file-aa".to_string(), "src-file-bb".to_string()],
            &["Commute".to_string()],
            &[],
        )
        .unwrap();
    super::saved_views::save(&engine.db, "Imports", "#/routes", FIRST_START).unwrap();
    super::fitness::sport_settings::place_threshold_row(
        &engine.db,
        "athlete",
        "__athlete",
        "weight_kg",
        62.5,
        None,
        FIRST_START,
    )
    .unwrap();
    handset(&mut engine, path);
    derive(&mut engine);
    // The curves a library with no account works out for itself from its
    // rides, as its day settle leaves them.
    let now = chrono::Utc::now().timestamp();
    super::fitness::curves_local::refresh(&engine.db, now).unwrap();
    engine
}

/// What the athlete took out of the analysis and the figures an earlier build
/// let them set by hand: a lap of a section and an attempt of a route left
/// out, a saved workout, and a weight and resting heart rate of their own.
fn athlete_exclusions_and_figures(engine: &mut PersistentEngine) {
    let (section, ride, start): (String, String, u32) = engine
        .db
        .query_row(
            "SELECT section_id, activity_id, start_index FROM section_activities
             WHERE section_id IN (SELECT id FROM sections WHERE section_type = 'auto')
             ORDER BY section_id, activity_id, start_index LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap();
    engine.exclude_section_lap(&section, &ride, start).unwrap();
    let (route, attempt): (String, String) = engine
        .db
        .query_row(
            "SELECT route_id, activity_id FROM activity_matches
             ORDER BY route_id, activity_id LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    engine
        .exclude_activity_from_route(&route, &attempt)
        .unwrap();
    let now = FIRST_START + 70 * DAY;
    let finished: String = engine
        .db
        .query_row(
            "SELECT id FROM strength_sessions WHERE kind = 'finished'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    engine
        .save_strength_workout(&finished, "Leg day", now)
        .unwrap();
    for (field, value) in [("weight_kg", 62.5), ("resting_hr", 47.0)] {
        super::fitness::sport_settings::place_threshold_row(
            &engine.db,
            "athlete",
            "__athlete",
            field,
            value,
            None,
            now,
        )
        .unwrap();
    }
}

/// The kept means of one ride's first lap, as the table holds them for a
/// library an earlier build pruned.
pub(super) fn keep_lap_means(engine: &PersistentEngine) {
    let kept = engine
        .db
        .execute(
            "INSERT INTO kept_lap_means
                (activity_id, direction, start_index, end_index, avg_hr, avg_power)
             SELECT activity_id, direction, start_index, end_index, 141.5, 203.25
             FROM section_activities WHERE activity_id = ?1 LIMIT 1",
            [ROAD_RIDES[0]],
        )
        .unwrap();
    assert_eq!(kept, 1, "the ride has no lap to keep the means of");
}

/// The first road ride, as a pass over its kept original has marked it read
/// for the temperature it carries, and as the pass over recordings saved
/// with no series has marked it read for those.
fn mark_files_read(engine: &PersistentEngine) {
    for table in ["temperature_checked", "phone_series_checked"] {
        let marked = engine
            .db
            .execute(
                &format!("INSERT INTO {table} (activity_id) VALUES (?1)"),
                [ROAD_RIDES[0]],
            )
            .unwrap();
        assert_eq!(marked, 1, "{table}");
    }
}

/// What reading the files of the swim and the strength activity stores: the
/// pool lengths and the sets, which the app reads from the file intervals.icu
/// serves when the athlete opens the activity. `swim_start` is when the swim
/// began.
pub(super) fn files_read(engine: &PersistentEngine, swim_start: i64) {
    engine
        .settle_pool_swim(
            SWIM,
            &crate::fit::FitPoolSwim {
                pool_length_m: Some(25.0),
                lengths: (0..4)
                    .map(|i| crate::fit::FitPoolLength {
                        start_time: Some(swim_start + i * 30),
                        total_elapsed_time: Some(29.5),
                        total_timer_time: Some(29.5),
                        length_type: Some(1),
                        swim_stroke: Some(0),
                        total_strokes: Some(14),
                        avg_speed: Some(0.85),
                    })
                    .collect(),
            },
        )
        .unwrap();
    engine
        .store_exercise_sets(
            STRENGTH,
            &(0..4)
                .map(|order| crate::fit::FitExerciseSet {
                    set_order: order,
                    exercise_category: 23,
                    exercise_name: Some(2),
                    set_type: 0,
                    repetitions: Some(8),
                    weight_kg: Some(40.0),
                    duration_secs: None,
                    start_time: None,
                    corrected_from: None,
                    side: None,
                })
                .collect::<Vec<_>>(),
        )
        .unwrap();
}

/// Two rides imported from files, each with a minute of heart rate, and a ride
/// linked to a Garmin activity: a GPX original, a FIT original with a second file held beside it, and the
/// upstream each ride is known by.
fn imported_files(engine: &mut PersistentEngine) {
    use super::originals::{keep_fuller, keep_original};
    let series = |kind: &str, first: f64| crate::net::types::StreamDto {
        kind: kind.to_string(),
        data: (0..60).map(|i| Some(first + f64::from(i))).collect(),
        data2: None,
        lists: None,
    };
    let streams = [series("time", 0.0), series("heartrate", 90.0)];
    for (key, start, name) in [
        ("src-file-aa", FIRST_START + 80 * DAY, "Imported GPX"),
        ("src-file-bb", FIRST_START + 82 * DAY, "Imported FIT"),
    ] {
        let raw = body(key, "Ride", name, start);
        engine
            .save_file_activity(
                key,
                &[],
                &crate::FfiActivityBody {
                    activity_id: key.to_string(),
                    date: start as f64,
                    raw,
                },
                &super::activities::FileSeries {
                    streams: &streams,
                    clock: &[],
                    origin: crate::persistence::Origin::FILES,
                },
            )
            .unwrap();
        super::ride_identity::record(
            &engine.db,
            key,
            &super::ride_identity::RideIdentity {
                device_serial: Some(3_922_001_234),
                created_unix: Some(start),
                start_local: start,
                start_utc: Some(start),
                sport: "Ride".to_string(),
                elapsed_secs: None,
                multisport: false,
                distance_m: None,
                zone_inferred: false,
            },
        )
        .unwrap();
    }
    let db = &engine.db;
    let gpx = b"<gpx version=\"1.1\"></gpx>";
    keep_original(
        db,
        "src-file-aa",
        crate::persistence::SourceKind::Files,
        "gpx",
        gpx,
        FIRST_START + 90 * DAY,
    )
    .unwrap();
    let mut indoor = crate::fit::synthetic::indoor_ride();
    indoor.thresholds = Some(crate::fit::synthetic::Thresholds {
        ftp: Some(250),
        ..Default::default()
    });
    let fit = indoor.to_fit();
    let beside = crate::fit::synthetic::outdoor_ride().to_fit();
    keep_fuller(
        db,
        "src-file-bb",
        crate::persistence::SourceKind::Files,
        "fit",
        &fit,
        FIRST_START + 91 * DAY,
    )
    .unwrap();
    keep_fuller(
        db,
        "src-file-bb",
        crate::persistence::SourceKind::Garmin,
        "fit",
        &beside,
        FIRST_START + 92 * DAY,
    )
    .unwrap();
    for (key, bytes) in [("src-file-aa", &gpx[..]), ("src-file-bb", &fit[..])] {
        super::ride_sources::record(
            db,
            key,
            crate::persistence::SourceKind::Files,
            "",
            &super::ride_sources::file_ref(bytes),
            FIRST_START + 90 * DAY,
        )
        .unwrap();
    }
    super::ride_sources::record(
        db,
        ROAD_RIDES[1],
        crate::persistence::SourceKind::Garmin,
        "",
        "424242",
        FIRST_START + 91 * DAY,
    )
    .unwrap();
}

/// The two sources the phone's health stores read from.
const HEALTH_SOURCES: [super::SourceKind; 2] = [
    super::SourceKind::HealthConnect,
    super::SourceKind::AppleHealth,
];

/// A session of one platform's store: a route and a heart rate every ten
/// seconds, starting at `start`.
fn health_session(record_id: &str, start: i64, lon: f64) -> health_session::HealthSession {
    health_session::HealthSession {
        record_id: record_id.to_string(),
        kind: "biking".to_string(),
        start_unix: start,
        end_unix: Some(start + 600),
        utc_offset_secs: Some(3_600),
        samples: (0..60)
            .map(|i| health_session::HealthSample {
                unix: start + i * 10,
                lat: Some(47.0 + i as f64 * 0.000_1),
                lon: Some(lon),
                altitude: Some(400.0 + i as f64),
                heart_rate: Some(120.0 + (i % 30) as f64),
                ..Default::default()
            })
            .collect(),
        laps: Vec::new(),
        ..Default::default()
    }
}

/// The same session with its readings as series apart, which is the form a
/// phone's store sends. Only a session with series keeps its text as the ride's
/// original, so the round trip needs them to carry one.
fn as_series(session: health_session::HealthSession) -> health_session::HealthSession {
    let route = session
        .samples
        .iter()
        .filter_map(|s| {
            Some(health_session::HealthRoutePoint {
                time_ms: s.unix * 1000,
                lat: s.lat?,
                lon: s.lon?,
                altitude: s.altitude,
                ..Default::default()
            })
        })
        .collect();
    let heart_rate = session
        .samples
        .iter()
        .filter_map(|s| {
            Some(health_session::HealthReading {
                start_ms: s.unix * 1000,
                end_ms: None,
                value: s.heart_rate?,
            })
        })
        .collect();
    health_session::HealthSession {
        samples: Vec::new(),
        route,
        heart_rate,
        ..session
    }
}

/// The three sessions the library holds from the health stores: one of each
/// source that made a ride of its own, and one that is the same ride as an
/// intervals.icu activity.
fn health_sessions() -> [(super::SourceKind, health_session::HealthSession); 3] {
    [
        (
            HEALTH_SOURCES[0],
            as_series(health_session("hc-1", FIRST_START + 90 * DAY, 8.0)),
        ),
        (
            HEALTH_SOURCES[1],
            as_series(health_session("ah-1", FIRST_START + 100 * DAY, 8.1)),
        ),
        (
            HEALTH_SOURCES[1],
            as_series(health_session("ah-2", FIRST_START - 3_600, 7.0)),
        ),
    ]
}

fn store_health_sessions(engine: &mut PersistentEngine) {
    for kind in [
        super::library_sources::FfiSourceKind::HealthConnect,
        super::library_sources::FfiSourceKind::AppleHealth,
    ] {
        super::library_sources::add(&engine.db, kind, None, None, FIRST_START).unwrap();
    }
    let stored: Vec<_> = health_sessions()
        .iter()
        .map(|(source, session)| health_session::store_session(engine, *source, session).unwrap())
        .collect();
    assert!(
        matches!(stored[0], health_session::Stored::Row { .. })
            && matches!(stored[1], health_session::Stored::Row { .. })
            && matches!(stored[2], health_session::Stored::Linked { .. }),
        "the library's health sessions did not store as a ride, a ride and a link: {stored:?}"
    );
}

/// Every ride's source rows, as activity, kind and upstream reference.
fn ride_source_rows(db: &Connection) -> BTreeSet<(String, String, String)> {
    let mut statement = db
        .prepare("SELECT activity_id, kind, upstream_ref FROM ride_sources")
        .unwrap();
    statement
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

/// What a sync stores beside the activities: the athlete's profile and sport
/// settings, wellness days, the calendar, the curves and the fitness markers.
fn sync_profile(engine: &mut PersistentEngine) {
    engine
        .set_athlete_profile(r#"{"id":"i-athlete","name":"Test Rider","sex":"F","weight":61.5}"#)
        .unwrap();
    engine
        .set_sport_settings(r#"[{"types":["Ride"],"ftp":250,"lthr":165,"max_hr":188,"hr_zones":[130,145,160,170,188],"power_zones":[55,75,90,105,120,150,999]}]"#)
        .unwrap();
    engine
        .set_setting(
            super::settings::settings_keys::FITNESS_MODEL_EVENTS,
            r#"[{"category":"FITNESS_DAYS","start_date_local":"2024-01-01","fitness_days":56,"fatigue_days":10}]"#,
        )
        .unwrap();
    engine.set_setting("veloq-garmin-upload", "false").unwrap();
    engine
        .upsert_wellness(&[super::wellness::WellnessRow {
            date: "2024-03-05".to_string(),
            ctl: Some(40.25),
            atl: Some(52.5),
            ramp_rate: Some(1.5),
            hrv: Some(61.0),
            resting_hr: Some(48.0),
            weight: Some(61.5),
            sleep_secs: None,
            sleep_score: Some(81.0),
            soreness: Some(2),
            fatigue: Some(3),
            stress: None,
            mood: Some(4),
            motivation: Some(4),
            raw: Some(r#"{"id":"2024-03-05","ctl":40.25}"#.to_string()),
        }])
        .unwrap();
    engine
        .upsert_health_platform_wellness(
            crate::persistence::library_sources::FfiSourceKind::AppleHealth,
            &[super::wellness::HealthPlatformDay {
                date: "2024-03-06".to_string(),
                hrv: Some(58.5),
                hrv_method: Some("rmssd".to_string()),
                resting_hr: Some(47.0),
                weight: None,
                sleep_secs: Some(crate::WholeNumber(26_100)),
                steps: None,
            }],
        )
        .unwrap();
    // Every other upstream source on the same day, each with its own HRV
    // method, and a file day holding nothing but its date.
    for (source, method) in [
        (super::wellness_resolve::Source::GARMIN, None),
        (
            super::wellness_resolve::Source::HEALTH_CONNECT,
            Some("sdnn"),
        ),
        (super::wellness_resolve::Source::FILES, Some("rmssd")),
    ] {
        super::wellness_store::write_upstream_days(
            &engine.db,
            source,
            &[super::wellness_store::UpstreamDay {
                date: "2024-03-06".to_string(),
                hrv: Some(57.25),
                hrv_method: method.map(str::to_string),
                resting_hr: Some(46.0),
                weight: Some(61.125),
                sleep_secs: Some(25_200),
                sleep_score: Some(77.0),
                steps: Some(9_876.0),
                vo2max: Some(50.5),
                body_fat: Some(0.18),
                raw: None,
            }],
        )
        .unwrap();
    }
    super::wellness_store::write_upstream_days(
        &engine.db,
        super::wellness_resolve::Source::FILES,
        &[super::wellness_store::UpstreamDay {
            date: "2024-03-07".to_string(),
            ..super::wellness_store::UpstreamDay::default()
        }],
    )
    .unwrap();
    engine
        .replace_calendar_events(
            FIRST_START,
            FIRST_START + 60 * DAY,
            &[(
                "e-77".to_string(),
                FIRST_START + 20 * DAY,
                r#"{"id":77,"category":"WORKOUT","name":"Tempo"}"#.to_string(),
            )],
        )
        .unwrap();
    engine
        .set_curve_body(
            super::bodies::CurveKind::Power,
            "Ride",
            42,
            false,
            r#"{"list":[{"secs":[1,5,60],"values":[900,700,320]}]}"#,
        )
        .unwrap();
    engine.save_pace_snapshot("Run", 4.1, Some(210.0), Some(0.99), FIRST_START, 42);
    // The step intervals.icu served: its body names the eFTP the ride moved.
    engine
        .db
        .execute(
            "UPDATE activity_bodies
                SET raw = json_set(raw, '$.icu_rolling_ftp', 262.0, '$.icu_rolling_ftp_delta', 3.5)
              WHERE activity_id = ?1",
            [ROAD_RIDES[0]],
        )
        .unwrap();
    engine
        .set_eftp_change(ROAD_RIDES[0], FIRST_START, 262.0, 3.5, "Lake road 0")
        .unwrap();
}

/// What the athlete made on top of what intervals.icu holds.
pub(super) fn athlete_work(engine: &mut PersistentEngine) {
    let now = FIRST_START + 70 * DAY;
    super::activities::history::write_on(
        &engine.db,
        Some(&super::job_runs::RunKey::mint()),
        &super::activities::history::Change {
            activity_id: ROAD_RIDES[0].to_string(),
            event: "figure_changed".to_string(),
            field: Some("distance".to_string()),
            before_value: Some("41000".to_string()),
            after_value: Some("41250".to_string()),
            source: Some("intervals".to_string()),
            actor: Some("sync".to_string()),
            details: Some(serde_json::json!({"unit": "m"})),
            ..Default::default()
        },
    )
    .unwrap();
    let section: String = engine
        .db
        .query_row(
            "SELECT id FROM sections WHERE section_type = 'auto'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    engine
        .set_section_name(&section, Some("Lake climb"))
        .unwrap();
    let version: i64 = engine
        .db
        .query_row(
            "SELECT MAX(version) FROM section_geometry WHERE section_id = ?1",
            [&section],
            |r| r.get(0),
        )
        .unwrap();
    // Drawn months before it is pinned, so the pin's own time cannot stand in
    // for the date of the line.
    engine
        .db
        .execute(
            "UPDATE section_geometry SET created_at = datetime(created_at, '-90 days')
             WHERE section_id = ?1",
            [&section],
        )
        .unwrap();
    assert!(engine.pin_section_geometry(&section, version).unwrap());
    crate::persistence::watch_sections::set_choice(
        &engine.db,
        &section,
        Some(crate::persistence::watch_sections::WatchChoice::Always),
    )
    .unwrap();
    let track = engine.get_gps_track(ROAD_RIDES[0]).unwrap();
    let cut = track[40..=120].to_vec();
    let custom = engine
        .create_section(crate::sections::CreateSectionParams {
            sport_type: "Ride".to_string(),
            distance_meters: tracematch::matching::calculate_route_distance(&cut),
            polyline: cut,
            name: Some("Bridge sprint".to_string()),
            source_activity_id: Some(ROAD_RIDES[0].to_string()),
            start_index: Some(40),
            end_index: Some(120),
        })
        .unwrap();
    assert!(
        engine
            .rematch_activity_to_section(WIDE_RIDE, &custom)
            .unwrap()
    );
    // A section made and deleted stays on the retired list, which a restore
    // must rebuild from the ledger it carries.
    let dropped = track[130..=190].to_vec();
    let deleted = engine
        .create_section(crate::sections::CreateSectionParams {
            sport_type: "Ride".to_string(),
            distance_meters: tracematch::matching::calculate_route_distance(&dropped),
            polyline: dropped,
            name: Some("Harbour drag".to_string()),
            source_activity_id: Some(ROAD_RIDES[0].to_string()),
            start_index: Some(130),
            end_index: Some(190),
        })
        .unwrap();
    engine.delete_user_made_section(&deleted).unwrap();
    for table in ["retired_section_ids", "retired_section_counts"] {
        assert!(rows_of(&engine.db, table) > 0, "{table} holds no row");
    }
    let route: String = engine
        .db
        .query_row("SELECT id FROM route_groups ORDER BY id LIMIT 1", [], |r| {
            r.get(0)
        })
        .unwrap();
    engine.set_route_name(&route, Some("Lake loop")).unwrap();
    engine
        .set_route_representative(&route, ROAD_RIDES[2])
        .unwrap();

    engine.set_heatmap_hidden(ROAD_RIDES[2], true).unwrap();
    // A series the athlete left alone under its download, at the version the
    // source named then.
    engine
        .db
        .execute(
            "INSERT INTO job_skips (job, subject, skipped_at, version)
             VALUES ('streamBackfill', ?1, 1700000000000,
                     (SELECT icu_sync_date FROM activity_census WHERE intervals_id = ?1))",
            [ROAD_RIDES[3]],
        )
        .unwrap();
    engine
        .set_activity_edit(
            ROAD_RIDES[0],
            &super::activity::edits::ActivityEdit {
                name: Some("Morning lake road".to_string()),
                sport: None,
                description: Some("Windy".to_string()),
                rpe: Some(6),
            },
        )
        .unwrap();
    engine
        .set_activity_labels(
            &[ROAD_RIDES[0].to_string(), ROAD_RIDES[1].to_string()],
            &["Commute".to_string()],
            &[],
        )
        .unwrap();
    super::exercise_corrections::correct(&engine.db, STRENGTH, &[1, 2], 28, Some(3)).unwrap();
    super::library_sources::add(
        &engine.db,
        super::library_sources::FfiSourceKind::Intervals,
        Some(super::library_sources::FfiSourceScheme::ApiKey),
        Some(ATHLETE),
        now,
    )
    .unwrap();
    super::fitness::sport_settings::place_threshold_row(
        &engine.db, "athlete", "Ride", "ftp", 265.0, None, now,
    )
    .unwrap();
    super::fitness::zone_settings::place_zone_row(
        &engine.db,
        "Ride",
        "power",
        "[55,75,90,105,120,150,999]",
        now,
    )
    .unwrap();
    super::saved_views::save(&engine.db, "Lake rides", "#/routes?sport=Ride", now).unwrap();
    let lakeside = super::week_plan::apply(
        &engine.db,
        super::week_plan::WeekPlanCommand::Add {
            draft: super::week_plan::WeekPlanDraft {
                week: "2026-01-05".into(),
                day: Some("2026-01-07".into()),
                sport: "Run".into(),
                text: "Lakeside intervals".into(),
                ..Default::default()
            },
        },
        now,
    )
    .unwrap()
    .after
    .remove(0);
    // A ride on the line, and one the athlete said was in no plan.
    super::week_plan::apply(
        &engine.db,
        super::week_plan::WeekPlanCommand::Record {
            id: lakeside.id.clone(),
            activity_id: ROAD_RIDES[1].into(),
        },
        now,
    )
    .unwrap();
    super::week_plan::apply(
        &engine.db,
        super::week_plan::WeekPlanCommand::Part {
            activity_id: ROAD_RIDES[2].into(),
        },
        now,
    )
    .unwrap();
    // Every column an entry may set, so each is held to come back as it went.
    use super::week_plan::{WeekPlanDraft, WeekPlanKind, WeekPlanPriority};
    for draft in [
        WeekPlanDraft {
            week: "2026-01-05".into(),
            day: Some("2026-01-08".into()),
            sport: "Ride".into(),
            text: "Tempo".into(),
            starts_at: Some("06:30".into()),
            planned_seconds: Some(4_500.0),
            planned_metres: Some(42_500.5),
            note: Some("Bring two bottles".into()),
            series_id: Some("series-tempo".into()),
            only_in_veloq: Some(true),
            ..Default::default()
        },
        WeekPlanDraft {
            week: "2026-01-05".into(),
            day: Some("2026-01-10".into()),
            sport: "Run".into(),
            text: "Harbour half".into(),
            kind: Some(WeekPlanKind::Race),
            end_day: Some("2026-01-11".into()),
            priority: Some(WeekPlanPriority::B),
            goal_seconds: Some(5_400.0),
            ..Default::default()
        },
        WeekPlanDraft {
            week: "2026-01-05".into(),
            kind: Some(WeekPlanKind::Target),
            target_load: Some(420.0),
            ..Default::default()
        },
        // An entry's own copy of a saved lift, which travels in its own table.
        WeekPlanDraft {
            week: "2026-01-05".into(),
            day: Some("2026-01-09".into()),
            sport: "WeightTraining".into(),
            saved_workout_id: Some(
                engine
                    .save_strength_draft(
                        None,
                        "Upper B",
                        vec![super::strength_sessions::SessionExercise {
                            exercise_category: 28,
                            exercise_name: Some(1),
                            group_no: None,
                            rest_secs: Some(90),
                            sets: vec![super::strength_sessions::SessionSet {
                                reps: Some(8),
                                weight_kg: Some(60.0),
                                ..Default::default()
                            }],
                        }],
                        vec![],
                        now,
                    )
                    .unwrap()
                    .id,
            ),
            ..Default::default()
        },
    ] {
        super::week_plan::apply(
            &engine.db,
            super::week_plan::WeekPlanCommand::Add { draft },
            now,
        )
        .unwrap();
    }
    plan_work(engine, &lakeside.id, now);
    super::strength::equipment::replace(
        &engine.db,
        &crate::strength::loading::EquipmentSetup::from_entered(
            crate::strength::weight::WeightUnit::Pound,
            &[
                (crate::strength::loading::BarKind::EzBar, 15.0, 1),
                (crate::strength::loading::BarKind::DumbbellHandle, 5.0, 2),
            ],
            &[(45.0, 4), (2.5, 2)],
            &[(crate::strength::loading::FixedKind::Kettlebell, 35.0, 1)],
        ),
    )
    .unwrap();
    super::profile::place(
        &engine.db,
        "athlete",
        "name",
        "Lake Rider",
        now,
        chrono::NaiveDate::from_ymd_opt(2026, 1, 1).unwrap(),
    )
    .unwrap();

    engine
        .start_live_strength_session(&crate::strength::live_edit::StartFrom::Blank, now)
        .unwrap();
    engine
        .edit_live_strength_session(&crate::strength::live_edit::LiveEdit::Begin, now)
        .unwrap();
    assert!(engine.record_live_heart_rate(118, now + 30).unwrap());
    let live = engine.live_strength_session().unwrap().unwrap();
    engine
        .save_strength_session(&super::strength::sessions::StrengthSession {
            kind: super::strength::sessions::SessionKind::Finished,
            name: Some("Legs".to_string()),
            started_at: Some(now),
            ended_at: Some(now + 1800),
            exercises: vec![super::strength::sessions::SessionExercise {
                exercise_category: 28,
                exercise_name: Some(3),
                group_no: Some(1),
                rest_secs: Some(90),
                sets: vec![super::strength::sessions::SessionSet {
                    reps: Some(10),
                    weight_kg: Some(60.0),
                    side: Some("left".to_string()),
                    planned_reps: Some(10),
                    planned_weight_kg: Some(60.0),
                    done: true,
                    done_at: Some(now + 120),
                    ..Default::default()
                }],
            }],
            groups: vec![super::strength::sessions::SessionGroup {
                group_no: 1,
                rest_secs: Some(120),
            }],
            rests: vec![super::strength::sessions::SessionRest {
                started_at: Some(now + 130),
                duration_secs: Some(88.5),
            }],
            ..live
        })
        .unwrap();
}

/// A row in each plan and insight table the athlete's own use writes: a
/// changed received workout, a link of a line to the calendar, a saved plan,
/// a ride's followed steps and the insights the list showed.
fn plan_work(engine: &mut PersistentEngine, line_id: &str, now: i64) {
    let received: String = engine
        .db
        .query_row(
            "SELECT event_id FROM calendar_event_bodies ORDER BY event_id LIMIT 1",
            [],
            |row| row.get(0),
        )
        .expect("the calendar holds a received workout");
    super::week_plan::apply(
        &engine.db,
        super::week_plan::WeekPlanCommand::StandIn {
            event_id: received,
            change: super::plan_stand_ins::StandInChange {
                name: Some("Tempo, shorter".into()),
                planned_seconds: Some(2_700.0),
                ..Default::default()
            },
            restore: vec![],
        },
        now,
    )
    .unwrap();
    // A chosen place on an entry, written as the plan's own command writes it.
    let session = super::week_plan::apply(
        &engine.db,
        super::week_plan::WeekPlanCommand::Add {
            draft: super::week_plan::WeekPlanDraft {
                week: "2026-01-05".into(),
                day: Some("2026-01-07".into()),
                sport: "Ride".into(),
                text: "Hill repeats".into(),
                ..Default::default()
            },
        },
        now,
    )
    .unwrap()
    .after
    .remove(0)
    .id;
    let route: String = engine
        .db
        .query_row("SELECT id FROM route_groups ORDER BY id LIMIT 1", [], |r| {
            r.get(0)
        })
        .expect("the library holds a route");
    super::week_plan::apply(
        &engine.db,
        super::week_plan::WeekPlanCommand::Place {
            owner: super::calendar::FfiPlanOwner::Athlete,
            entry: session,
            place: Some(super::plan_places::PlaceRef {
                kind: super::nearby_routes::NearbyKind::Route,
                id: route,
            }),
        },
        now,
    )
    .unwrap();
    let account = super::calendar_store::calendar_account(&engine.db)
        .unwrap()
        .expect("the calendar names the account");
    super::plan_links::put(
        &engine.db,
        &super::plan_links::PlanLink {
            connector: "intervals".into(),
            account_ref: account,
            subject: line_id.to_string(),
            remote_id: Some("9201".into()),
            external_id: None,
            made_here: false,
            state: super::plan_links::LinkState::Unconfirmed,
            agreed_local: None,
            agreed_remote: None,
            theirs: None,
            last_body: None,
            asked_at: None,
            reason: None,
            updated_at: now,
        },
    )
    .unwrap();
    super::plan_templates::write(
        &engine.db,
        None,
        "Base block",
        2,
        vec![super::plan_templates::TemplateEntry {
            week: 1,
            weekday: Some(1),
            span_days: 0,
            kind: super::week_plan::WeekPlanKind::Session,
            sport: "Run".into(),
            text: "Easy 40".into(),
            follow: false,
            starts_at: None,
            planned_seconds: Some(2_400.0),
            planned_metres: None,
            note: String::new(),
            only_in_veloq: false,
            workout: None,
        }],
        now,
    )
    .unwrap();
    assert!(
        super::plan_step_logs::store(
            &engine.db,
            ROAD_RIDES[1],
            &[super::plan_step_logs::FfiLoggedStep {
                text: "Warm up".into(),
                rest: false,
                planned_seconds: Some(600.0),
                planned_metres: None,
                targets: vec![],
                start_seconds: Some(0.0),
                end_seconds: Some(602.0),
            }],
            now,
        )
        .unwrap(),
        "the step log was not kept"
    );
    assert!(
        super::insight_outcomes::record(
            &engine.db,
            None,
            &super::insights::rank::Ranked {
                cards: vec![crate::FfiInsightCandidate {
                    category: "section_pr".to_string(),
                    key: "record".to_string(),
                    args: vec![super::insights::number("best_time", 300.0)],
                    source_date: now as f64,
                    section_id: None,
                    route_id: None,
                    sport_type: Some("Ride".to_string()),
                    priority: 2,
                    confidence: None,
                    repetition_count: None,
                    signal_delta: None,
                    direction: None,
                    verdict: None,
                    rows: Vec::new(),
                    history: Vec::new(),
                    changes: Vec::new(),
                }],
                scores: Vec::new(),
                dropped: Vec::new(),
            },
        )
        .unwrap(),
        "the insight outcome was not kept"
    );
}

/// What this handset holds and no account does.
fn handset(engine: &mut PersistentEngine, path: &Path) {
    let now = FIRST_START + 70 * DAY;
    let fit = path.with_file_name("recording.fit");
    std::fs::write(&fit, b"recorded").unwrap();
    let ride = recorded_ride(engine, now);
    engine
        .insert_recording(&super::recordings::FfiRecordingEntry {
            id: PHONE_RECORDING.to_string(),
            kind: "fit".to_string(),
            fit_path: fit.to_str().unwrap().to_string(),
            streams_path: None,
            activity_type: "Ride".to_string(),
            name: "Evening spin".to_string(),
            start_time: (now * 1000) as f64,
            duration_seconds: 1800.0,
            distance_meters: 12_000.0,
            elevation_gain: Some(80.0),
            avg_heartrate: Some(131.0),
            paired_event_id: None,
            created_at: (now * 1000 + 1_900_000) as f64,
            upload_status: "pending".to_string(),
            retry_count: 0,
            last_attempt_at: None,
            last_error: None,
            engine_activity_id: Some(ride),
            athlete_id: Some(ATHLETE.to_string()),
            notes: Some("Felt fresh".to_string()),
            rpe: Some(4),
            name_typed: None,
            uploads: Vec::new(),
        })
        .unwrap();
    // A join closed the upload as held: the watch's copy is on intervals.icu, nothing was sent.
    engine
        .db
        .execute(
            "UPDATE ride_uploads SET state = 'uploaded', upstream_ref = 'i-watch', linked = 1,
                 in_doubt = 0, held = 1, effort_sent = 1 WHERE activity_id = ?1",
            [&super::recordings::provisional_activity_id(PHONE_RECORDING)],
        )
        .unwrap();
    engine
        .insert_manual_recording(
            &super::recordings::FfiRecordingEntry {
                id: "man-1".to_string(),
                kind: "manual".to_string(),
                fit_path: String::new(),
                streams_path: None,
                activity_type: "Rowing".to_string(),
                name: "Erg".to_string(),
                start_time: ((now - DAY) * 1000) as f64,
                duration_seconds: 2700.0,
                distance_meters: 12_000.0,
                elevation_gain: None,
                avg_heartrate: None,
                paired_event_id: None,
                created_at: (now * 1000 + 2_000_000) as f64,
                upload_status: "uploaded".to_string(),
                retry_count: 0,
                last_attempt_at: None,
                last_error: None,
                engine_activity_id: None,
                athlete_id: Some(ATHLETE.to_string()),
                notes: None,
                rpe: None,
                name_typed: None,
                uploads: Vec::new(),
            },
            &super::manual_entries::FfiManualEntry {
                sport: "Rowing".to_string(),
                name: "Erg".to_string(),
                start_time: ((now - DAY) * 1000) as f64,
                utc_offset_seconds: Some(3600),
                elapsed_seconds: 2700.0,
                moving_seconds: Some(2650.0),
                distance_meters: Some(12_000.0),
                elevation_gain: Some(0.0),
                avg_heartrate: Some(141.0),
                description: Some("steady".to_string()),
                trainer: true,
                commute: false,
            },
        )
        .unwrap();
    super::linked_devices::store_identity_if_absent(&engine.db, b"CERTIFICATE").unwrap();
    super::linked_devices::spend_secret(&engine.db, b"spent-secret", now + DAY, now).unwrap();
    super::link_wakes::sending(&engine.db, "link-1", &[7; 32], now + DAY).unwrap();
    super::watch_settings::record_held(
        &engine.db,
        "watch-1",
        serde_json::json!({"buzz_finish": 0}).as_object().unwrap(),
        now,
    )
    .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO strength_watch_link (session_id, last_seq, place_no) VALUES ('lift', 3, 1)",
            [],
        )
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO strength_watch_press
                 (session_id, src, seq, at, meaning, message, outcome, received_at)
             VALUES ('lift', 'w1', 1, 1800000040, 'end', '{}', 'applied', 1800000041)",
            [],
        )
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO lift_pairs (recording_id, parted_at) VALUES ('lift', 1)",
            [],
        )
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO watch_files (device, folder, name, size, sha256, damaged, read_at)
             VALUES ('3900000001', 'Activity', '2026-12-01-07-30-00.fit', 1024, 'aa', 0, 1800000000)",
            [],
        )
        .unwrap();
}

/// The phone recording the library holds, still owed its upload. Its ride holds
/// the FIT as an original.
const PHONE_RECORDING: &str = "rec-1";

/// The ride a phone recording is saved as, under the key its library row is
/// written under, on a road no other ride of the library shares.
fn recorded_ride(engine: &mut PersistentEngine, start: i64) -> String {
    let key = super::recordings::provisional_activity_id(PHONE_RECORDING);
    let track: Vec<GpsPoint> = (0..150)
        .map(|p| GpsPoint::new(45.5 + f64::from(p) * 0.000_1, 6.5))
        .collect();
    engine
        .try_save_provisional_activity(
            &key,
            &track,
            &crate::FfiActivityBody {
                activity_id: key.clone(),
                date: start as f64,
                raw: body(&key, "Ride", "Evening spin", start),
            },
        )
        .unwrap();
    key
}

// ---------------------------------------------------------------------------
// Backup and restore
// ---------------------------------------------------------------------------

pub(super) fn back_up(engine: &PersistentEngine, dir: &Path, form: LibraryExportForm) -> PathBuf {
    let path = dir.join("library.zip");
    let sealing = sealing();
    write_library_export(
        &engine.db,
        path.to_str().unwrap(),
        LibraryExportOptions {
            since: None,
            until: None,
            form,
        },
        (form == LibraryExportForm::Encrypted).then_some(&sealing),
        &BulkExportProgress::default(),
    )
    .unwrap();
    path
}

pub(super) fn restore(archive: &Path, dir: &Path, form: LibraryExportForm) -> PersistentEngine {
    let path = dir.join("restored.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    let key = match form {
        LibraryExportForm::Encrypted => ArchiveKey::Secret(RECOVERY_KEY.as_bytes()),
        _ => ArchiveKey::None,
    };
    let prepared = prepare(archive, key).unwrap();
    let record = prepared
        .record
        .as_ref()
        .expect("the archive holds a record");
    engine
        .restore_record_payload(record.payload.clone())
        .unwrap();
    let rides = import_rides(&engine.db, archive, &prepared, &mut |name, _| {
        panic!("{name} holds no rows, every ride of this library has them")
    })
    .unwrap();
    assert_eq!(rides.refused, 0, "a ride was refused");
    // The rides land on the database and not in this engine's own tables, so
    // the library is opened again, as the next launch opens it.
    drop(engine);
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    engine.load().unwrap();
    derive(&mut engine);
    engine
}

// ---------------------------------------------------------------------------
// The comparison
// ---------------------------------------------------------------------------

/// One table's rows, each keyed by its primary key, as column and value.
type Rows = BTreeMap<String, BTreeMap<String, String>>;

fn canonical(value: ValueRef<'_>) -> String {
    match value {
        ValueRef::Null => "NULL".to_string(),
        ValueRef::Integer(i) => format!("int {i}"),
        ValueRef::Real(f) => format!("real {:016x} ({f})", f.to_bits()),
        ValueRef::Text(t) => format!("text {:?}", String::from_utf8_lossy(t)),
        ValueRef::Blob(b) => {
            let hex: String = b.iter().map(|byte| format!("{byte:02x}")).collect();
            format!("blob {hex}")
        }
    }
}

fn columns(db: &Connection, table: &str) -> Vec<(String, i64)> {
    let mut statement = db
        .prepare(&format!(
            "SELECT name, pk FROM pragma_table_info('{table}')"
        ))
        .unwrap();
    statement
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

fn dump(db: &Connection, table: &str) -> Rows {
    let columns = columns(db, table);
    let mut keys: Vec<(i64, &str)> = columns
        .iter()
        .filter(|(name, pk)| *pk > 0 && name != "run_key")
        .map(|(name, pk)| (*pk, name.as_str()))
        .collect();
    keys.sort_unstable();
    let keys: Vec<&str> = keys.into_iter().map(|(_, name)| name).collect();
    let mut statement = db.prepare(&format!("SELECT * FROM {table}")).unwrap();
    let mut rows = statement.query([]).unwrap();
    let mut out = Rows::new();
    while let Some(row) = rows.next().unwrap() {
        // A run key names a run of the library that wrote the row, and the
        // runs are this install's own and in no backup: the restored library
        // writes its own runs and keys, or none.
        let values: BTreeMap<String, String> = columns
            .iter()
            .enumerate()
            .filter(|(_, (name, _))| name != "run_key")
            .map(|(i, (name, _))| {
                let value = row.get_ref(i).unwrap();
                // Every read takes an unmarked ride as not multisport, and a row is
                // marked only once a file or a record writes it.
                let unmarked = table == "ride_identity"
                    && name == "multisport"
                    && matches!(value, ValueRef::Null);
                let value = if unmarked {
                    "int 0".to_string()
                } else {
                    canonical(value)
                };
                (name.clone(), value)
            })
            .collect();
        let key = if keys.is_empty() {
            values.values().cloned().collect::<Vec<_>>().join(" | ")
        } else {
            keys.iter()
                .map(|k| values[*k].clone())
                .collect::<Vec<_>>()
                .join(" | ")
        };
        let mut unique = key.clone();
        let mut n = 1;
        while out.contains_key(&unique) {
            n += 1;
            unique = format!("{key} #{n}");
        }
        out.insert(unique, values);
    }
    out
}

fn rows_of(db: &Connection, table: &str) -> i64 {
    db.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
        .unwrap()
}

/// A column of a table that came back different, or `ROWS` for rows that
/// came back missing or extra.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub(super) struct Difference {
    pub(super) table: String,
    pub(super) column: String,
}

pub(super) const ROWS: &str = "(rows)";

/// The ids a library minted for its sections and routes, by the number the
/// athlete sees each under.
fn numbered(db: &Connection) -> BTreeMap<(String, i64), String> {
    let mut out = BTreeMap::new();
    for (kind, table, column) in [
        ("section", "section_numbers", "section_id"),
        ("route", "route_numbers", "route_id"),
    ] {
        let mut statement = db
            .prepare(&format!("SELECT {column}, number FROM {table}"))
            .unwrap();
        let pairs: Vec<(String, i64)> = statement
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        for (id, number) in pairs {
            out.insert((kind.to_string(), number), id);
        }
    }
    out
}

/// Each id the restored library minted, mapped to the id the backed-up
/// library showed under the same number, and each named section intent a
/// restore placed, which it keeps under its old id with `ri_` before it to mark
/// it as placed by a restore.
fn id_map(before: &Connection, after: &Connection) -> Vec<(String, String)> {
    let shown = numbered(before);
    let mut map: Vec<(String, String)> = numbered(after)
        .iter()
        .filter_map(|(number, new)| shown.get(number).map(|old| (new.clone(), old.clone())))
        .filter(|(new, old)| new != old)
        .collect();
    let intents = |db: &Connection| -> BTreeSet<String> {
        let mut statement = db.prepare("SELECT id FROM section_intents").unwrap();
        statement
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap()
    };
    let placed = intents(after);
    map.extend(
        intents(before)
            .into_iter()
            .map(|old| (format!("ri_{old}"), old))
            .filter(|(new, _)| placed.contains(new)),
    );
    // The longest first, so an id inside another is never rewritten first.
    map.sort_by_key(|(new, _)| std::cmp::Reverse(new.len()));
    map
}

fn translated(rows: Rows, map: &[(String, String)]) -> Rows {
    if map.is_empty() {
        return rows;
    }
    let swap = |text: &str| -> String {
        let mut text = text.to_string();
        for (new, old) in map {
            text = text.replace(new.as_str(), old.as_str());
        }
        text
    };
    rows.into_iter()
        .map(|(key, values)| {
            (
                swap(&key),
                values.into_iter().map(|(c, v)| (c, swap(&v))).collect(),
            )
        })
        .collect()
}

/// The Identity tables that hold the athlete's own ride files and the
/// upstreams a ride is known by, which a restore gives back like any record.
const RIDE_FILES: [&str; 4] = [
    "ride_originals",
    "ride_original_extras",
    "ride_sources",
    "ride_identity",
];

/// The rows of a table a restore is held to: every row of what the athlete
/// made, what intervals.icu holds, what this handset holds and what the
/// engine derives from them, and the settings a record carries. `None` for an
/// id registry or the store's own bookkeeping, which is read only through
/// the ids and numbers the athlete sees.
fn kept_rows(db: &Connection, table: &Table) -> Option<Rows> {
    match table.class {
        TableClass::Record | TableClass::Mirror | TableClass::Device | TableClass::Derived => {
            Some(dump(db, table.name))
        }
        TableClass::Meta if table.name == "settings" => {
            let mut rows = dump(db, table.name);
            rows.retain(|_, values| {
                let key = values["key"]
                    .strip_prefix("text \"")
                    .and_then(|k| k.strip_suffix('"'))
                    .unwrap_or_default();
                is_record_setting(key) || !setting_left_out(key)
            });
            Some(rows)
        }
        TableClass::Identity if RIDE_FILES.contains(&table.name) => Some(dump(db, table.name)),
        TableClass::Meta | TableClass::Identity => None,
    }
}

/// One row a restore gave back different: the table, the column or `ROWS`, a
/// line for the report, and what the library held: the whole row for one that
/// came back missing, the column's value for one that came back changed, and
/// nothing for a row the restore added.
pub(super) struct RowDifference {
    pub(super) difference: Difference,
    pub(super) line: String,
    pub(super) held: Vec<String>,
}

/// Every row of every compared table that came back missing, extra or with a
/// column changed, each id the restored library minted read as the one the
/// backed-up library showed under the same number.
pub(super) fn row_differences(
    before: &Connection,
    after: &Connection,
    compared: &dyn Fn(&Table) -> bool,
) -> Vec<RowDifference> {
    let map = id_map(before, after);
    let mut found = Vec::new();
    let mut note = |table: &str, column: &str, line: String, held| {
        found.push(RowDifference {
            difference: Difference {
                table: table.to_string(),
                column: column.to_string(),
            },
            line,
            held,
        });
    };
    for table in declared_tables().iter().filter(|t| compared(t)) {
        let (Some(old), Some(new)) = (kept_rows(before, table), kept_rows(after, table)) else {
            continue;
        };
        let new = translated(new, &map);
        for (key, values) in &old {
            match new.get(key) {
                None => note(
                    table.name,
                    ROWS,
                    format!("{}: missing {key}", table.name),
                    values.values().cloned().collect(),
                ),
                Some(restored) => {
                    for (column, value) in values {
                        let back = restored.get(column).map_or("(no column)", String::as_str);
                        if back != value {
                            note(
                                table.name,
                                column,
                                format!(
                                    "{}.{column} at {key}: {} became {}",
                                    table.name,
                                    short(value),
                                    short(back)
                                ),
                                vec![value.clone()],
                            );
                        }
                    }
                }
            }
        }
        for key in new.keys().filter(|key| !old.contains_key(*key)) {
            note(
                table.name,
                ROWS,
                format!("{}: extra {key}", table.name),
                Vec::new(),
            );
        }
    }
    found
}

fn differences(
    before: &Connection,
    after: &Connection,
    compared: &dyn Fn(&Table) -> bool,
    report: &mut Vec<String>,
) -> BTreeSet<Difference> {
    row_differences(before, after, compared)
        .into_iter()
        .map(|found| {
            report.push(found.line);
            found.difference
        })
        .collect()
}

fn short(value: &str) -> String {
    if value.len() > 120 {
        format!("{}…", &value[..value.floor_char_boundary(120)])
    } else {
        value.to_string()
    }
}

/// The numbers the athlete sees each section and route under, and how many.
pub(super) fn shown_numbers(db: &Connection) -> BTreeSet<(String, i64)> {
    numbered(db).into_keys().collect()
}

// ---------------------------------------------------------------------------
// What the design allows
// ---------------------------------------------------------------------------

/// A difference a restore makes today: the table, the column or `ROWS`, and
/// the behaviour behind it. Both forms of the backup make the same ones. A
/// line goes when its behaviour is fixed, and the test fails until it does.
pub(super) type Allowed = (&'static str, &'static str, &'static str);

pub(super) const STORED_HERE: &str = "when this device stored the row: a pack carries none, and no \
    reader orders or dates by it";
pub(super) const DETECTED_HERE: &str = "when and how this library's own detect ran, which a restored \
    library records for its own runs; nothing shows it";
pub(super) const HANDSET: &str = "this handset's own, which a backup never carries";
pub(super) const LAPS_OWED_HERE: &str = "the rides whose laps this library's lap backfill has \
    still to look at, which the restored library's own pass has looked at";

/// The settings a backup leaves out, each a key or a key prefix with the
/// reason. A key in none of them and not carried is compared, so a new
/// setting fails the round trip until it is carried or declared here.
const SETTINGS_LEFT_OUT: &[(&str, &str)] = &[
    (
        "__export_zone_seed",
        "the secret that places the export privacy zone, which no backup carries with the home; \
         the restored library draws its own when the radius is placed",
    ),
    (
        "__library_id",
        "this library's own identity, which a restore mints for itself",
    ),
    (
        "__record_",
        "a restore's own record of the work it still owes",
    ),
    (
        "__best_efforts_judgement_owed",
        "this library's own mark that a Best Efforts judgement is owed, which the next store \
         or sync on the restored library writes and settles for itself",
    ),
    (
        "veloq-upload-permission",
        "the scope of this install's own sign-in",
    ),
    (
        "veloq-whats-new-seen",
        "this install's own record of what it showed",
    ),
    ("veloq-support-store", "this install's own prompt state"),
    ("veloq-usage", "this install's own usage record"),
    (
        "veloq-terrain-override-cleanup-done",
        "this install's own migration flag",
    ),
    (
        "veloq-garmin-",
        "the Garmin connector's switches and bookkeeping belong to this device with its key",
    ),
    (
        "garmin_check.",
        "a remembered check of a file the swap kept on this device",
    ),
    (
        "sync.",
        "a sync this library ran, which the next one writes again",
    ),
    (
        "oldest_activity_date",
        "the server's answer, written again by the next sync",
    ),
    (
        "activity_year_counts",
        "the server's answer, written again by the next sync",
    ),
    ("apple_health.", "this phone's place in its health store"),
    (
        "health_connect_sync_state",
        "this phone's place in its health store",
    ),
];

fn setting_left_out(key: &str) -> bool {
    SETTINGS_LEFT_OUT
        .iter()
        .any(|(declared, _)| key.starts_with(declared))
}

const ALLOWED: &[Allowed] = &[
    (
        "ride_identity",
        "start_utc",
        "no backup carries the UTC start a file ride was stored with",
    ),
    ("ride_original_extras", "kept_at", EXTRA_KEPT),
    (
        "stream_bodies",
        ROWS,
        "a bounded cache of the raw stream payload, which activity_streams holds decoded; \
         the pack leaves it out and the library refills it on use",
    ),
    (
        "temperature_checked",
        ROWS,
        "the pack carries a ride's original but not that it was read for its temperature, so the \
         read is owed again",
    ),
    (
        "phone_series_checked",
        ROWS,
        "the pack carries a recording's file but not that it was read for the series an earlier \
         save left out, so the read is owed again",
    ),
    (
        "fit_file_status",
        ROWS,
        "the pack carries a pool swim's lengths but not that its file was read, so the read \
         is owed again",
    ),
    (
        "route_line_layer",
        "generation",
        "the count of this library's own group writes, which the layer is stamped with; a \
         route that takes its recorded id back is one more write, so a regroup begun before \
         it refuses rather than writing the old id",
    ),
    ("activity_streams", "updated_at", STORED_HERE),
    ("interval_bodies", "updated_at", STORED_HERE),
    ("activity_census", "census_at", STORED_HERE),
    ("settings", "updated_at", STORED_HERE),
    (
        "settings",
        ROWS,
        "the export privacy home, which no backup carries because it says where the athlete \
         lives: the restored library holds the marker that one was chosen in its place",
    ),
    ("processed_activities", "processed_at", DETECTED_HERE),
    ("lap_backfill_owed", ROWS, LAPS_OWED_HERE),
    (
        "section_waiting",
        ROWS,
        "the pack carries the sections but not what a pin or the debounce was holding back, so \
         the next detection writes it again",
    ),
    ("activity_indicators", "computed_at", DETECTED_HERE),
    ("evidence_cache", "cache", DETECTED_HERE),
    ("evidence_cache", "updated_at", DETECTED_HERE),
    ("evidence_clusters", "projection_lat", DETECTED_HERE),
    ("evidence_cluster_members", ROWS, DETECTED_HERE),
    ("remote_identity", ROWS, HANDSET),
    ("remote_spent", ROWS, HANDSET),
    ("strength_watch_link", ROWS, HANDSET),
    (
        "strength_watch_press",
        ROWS,
        "a press of a lift the library holds no session for stays behind",
    ),
    (
        "library_events",
        ROWS,
        "a restore writes its own line in this library's log, which the library backed up never held",
    ),
    ("link_wakes", ROWS, HANDSET),
    (
        "recordings",
        ROWS,
        "a recording is placed onto the ride stored from it, and this library's manual \
         recording names no ride stored from it",
    ),
    ("recordings", "fit_path", RECORDING_FILE),
    ("recordings", "created_at", RECORDING_CREATED),
    (
        "ride_uploads",
        ROWS,
        "a recording's upload is written when the recording is placed, and travels on it",
    ),
];

const RECORDING_FILE: &str = "the file names this handset's documents directory, so a restore \
    names its own path there; the bytes come back as the ride's original, and the ride's \
    files are compared";
const RECORDING_CREATED: &str = "a restored recording takes its start time as its created_at, \
    not the time it was saved";

const EXTRA_KEPT: &str = "a file held beside the original travels as its bytes alone, so its \
    source and the time it was kept are the restore's own";
const OPEN_FORM: &str = "the open export carries each ride's file and rows, and no device \
    serial or file creation time";

/// What only the open form of a backup loses, beside `ALLOWED`.
const ALLOWED_OPEN_FORM: &[Allowed] = &[
    ("ride_identity", "device_serial", OPEN_FORM),
    ("ride_identity", "created_unix", OPEN_FORM),
];

pub(super) fn every_kept_table_holds_a_row(db: &Connection) {
    let empty: Vec<&str> = declared_tables()
        .iter()
        .filter(|t| {
            matches!(
                t.class,
                TableClass::Record | TableClass::Mirror | TableClass::Device
            ) || RIDE_FILES.contains(&t.name)
        })
        .filter(|t| rows_of(db, t.name) == 0)
        .map(|t| t.name)
        .collect();
    assert!(
        empty.is_empty(),
        "the library holds no row in {empty:?}, so a restore that loses them would pass"
    );
}

/// A health ride is held once, under the sources that named it, and a read
/// after the restore stores nothing: the read cursors stay on the device.
fn assert_health_rides_survive(source: &PersistentEngine, restored: &mut PersistentEngine) {
    let held = ride_source_rows(&source.db);
    assert!(
        held.len() >= 3,
        "the library holds no health source rows: {held:?}"
    );
    assert_eq!(
        ride_source_rows(&restored.db),
        held,
        "the rides' source rows came back different"
    );
    let bodies = rows_of(&restored.db, "activity_bodies");
    for (source, session) in health_sessions() {
        assert_eq!(
            health_session::store_session(restored, source, &session).unwrap(),
            health_session::Stored::AlreadyHeld,
            "{source} {} was stored again after the restore",
            session.record_id
        );
    }
    assert_eq!(rows_of(&restored.db, "activity_bodies"), bodies);
}

/// Every ride's parts with the source that gave each and since when.
fn ride_part_rows(db: &Connection) -> BTreeSet<(String, String, String, i64, i64)> {
    db.prepare("SELECT activity_id, part, origin, stamped_at, derivation FROM ride_parts")
        .unwrap()
        .query_map([], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
        })
        .unwrap()
        .collect::<rusqlite::Result<_>>()
        .unwrap()
}

/// The library names every source it was built from, and a restore names the
/// same source for the same part of the same ride.
fn assert_ride_parts_survive(source: &Connection, restored: &Connection) {
    let held = ride_part_rows(source);
    let origins: BTreeSet<&str> = held
        .iter()
        .map(|(_, _, origin, _, _)| origin.as_str())
        .collect();
    for origin in ["intervals", "files", "health_connect", "phone", "veloq"] {
        assert!(
            origins.contains(origin),
            "no part came from {origin}: {origins:?}"
        );
    }
    assert!(
        held.iter().any(|row| row.4 > 0),
        "no part holds a derivation version"
    );
    assert_eq!(ride_part_rows(restored), held);
}

/// Every row part a table declares, and every table a restore derives again,
/// holds a row in the source library. A restore that dropped a part would
/// otherwise pass on a library that never held it.
fn every_part_and_derived_table_holds_a_row(db: &Connection) {
    let mut empty = Vec::new();
    for table in declared_tables() {
        match scoping_of(table.name) {
            Some(Scoping::Split(split)) => {
                for (scope, condition) in *split {
                    let n: i64 = db
                        .query_row(
                            &format!("SELECT COUNT(*) FROM {} WHERE {condition}", table.name),
                            [],
                            |r| r.get(0),
                        )
                        .unwrap();
                    if n == 0 {
                        empty.push(format!("{} {scope:?} part", table.name));
                    }
                }
            }
            Some(Scoping::Whole(_) | Scoping::Columns { .. }) | None => {}
        }
        if table.class == TableClass::Derived
            && rows_of(db, table.name) == 0
            && !DERIVED_EXEMPT.iter().any(|(name, _)| *name == table.name)
        {
            empty.push(format!("{} (derived)", table.name));
        }
    }
    assert!(
        empty.is_empty(),
        "the library holds no row in {empty:?}, so a restore that loses them would pass"
    );
    let flagged: i64 = db
        .query_row(
            "SELECT (SELECT COUNT(*) FROM section_activities WHERE excluded != 0)
                  + (SELECT COUNT(*) FROM activity_matches WHERE excluded != 0)",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert!(flagged >= 2, "the library excludes no lap and no attempt");
}

/// A Derived table the library may leave empty, and why.
const DERIVED_EXEMPT: &[(&str, &str)] = &[
    (
        "section_ends",
        "records why a section's end stops at a join, fork or trim, which a library of one road \
         with no other line beside it never meets",
    ),
    (
        "section_history_activity",
        "indexes the ids the ledger rows name, which a library whose ledger rows name no activity leaves empty",
    ),
    (
        "recorded_climbs",
        "settled only for an activity intervals.icu corrected from map heights, which this library has none of",
    ),
    (
        "served_thresholds",
        "the thresholds a scored ride names, and no body this library stores names one",
    ),
    (
        "wellness_computed",
        "Veloq's own fitness series and eFTP, which a library intervals.icu serves never holds",
    ),
    (
        "activity_new_ground",
        "written by a pass over the map tiles that no library build runs",
    ),
    (
        "original_absent",
        "records an upstream answer that held no file, which a library built from stored rides never meets",
    ),
    (
        "original_backfill",
        "records an upstream refusal of an original file, which a library built from stored rides never meets",
    ),
    (
        "library_rebuild_losses",
        "lists what a rebuild of the library file lost, which a library that was never rebuilt holds none of",
    ),
    (
        "garmin_skip_causes",
        "records why the Garmin pull passed a ride over, which a library built from stored rides never meets",
    ),
    (
        "garmin_original_absent",
        "records a Garmin answer that held no file, which a library built from stored rides never meets",
    ),
    (
        "activity_stream_backfill",
        "counts upstream answers that held nothing, which a healthy library never meets",
    ),
    (
        "activity_sync_failures",
        "holds a fault of the last sync, which a clean sync clears",
    ),
    (
        "activity_terrain_pose",
        "chosen when an activity's 3D picture is first drawn, which a library build never does",
    ),
    (
        "activity_held_back",
        "holds the stub activities upstream answers empty, which this library has none of",
    ),
    (
        "garmin_link_unresolved",
        "holds Garmin activities that match more than one ride, which this library has none of",
    ),
    (
        "garmin_checks",
        "a log of the background Garmin checks on this install",
    ),
    (
        "job_attempts",
        "work bookkeeping of one process's requests, not library content",
    ),
    (
        "job_runs",
        "the last run of each background job on this install",
    ),
    (
        "job_run_log",
        "the past runs of the background jobs and the sync on this install",
    ),
    (
        "job_run_items",
        "what the past runs on this install touched",
    ),
    (
        "library_events",
        "the upgrades, restores and clears of this install's library, which a library built fresh has none of",
    ),
    (
        "overlap_cache",
        "a pairwise cache the detector fills only while it works",
    ),
    (
        "push_announced",
        "the entries put in the tray on this install",
    ),
    (
        "push_claims",
        "the claims of entries posted on this install",
    ),
    ("push_runs", "a log of native push runs on this install"),
    (
        "retired_ground_lines",
        "measured from sections a retired detector drew, which a new library never holds",
    ),
    (
        "retired_ground_pairs",
        "measured from sections a retired detector drew, which a new library never holds",
    ),
    (
        "file_track_checks",
        "written when an imported file of a synced ride is read against the server's count",
    ),
    (
        "stored_part_repairs",
        "holds the rides that failed their stored-part check, which a sound library has none of",
    ),
    (
        "pack_state",
        "written by a ride pack run, which needs a backup destination",
    ),
    (
        "pack_carried",
        "written by a ride pack run, which needs a backup destination",
    ),
    ("section_rank_dirty", "a queue the ranking refresh empties"),
    (
        "section_rank_dirty_activity",
        "a queue the ranking refresh empties",
    ),
];

fn round_trip(form: LibraryExportForm) {
    let _serial = crate::test_globals::serial_global_state();
    let source_dir = tempfile::tempdir().unwrap();
    let target_dir = tempfile::tempdir().unwrap();
    let source = library(&source_dir.path().join("library.db"));
    every_kept_table_holds_a_row(&source.db);
    every_part_and_derived_table_holds_a_row(&source.db);
    // The detect's ranking stores a track measure for every section it
    // places, so a restore that measures them differently shows as a changed
    // row rather than passing on a library that held none.
    assert!(
        rows_of(&source.db, "section_rank_measures") > 0,
        "the detect's ranking stored no track measure"
    );

    let archive = back_up(&source, source_dir.path(), form);
    // A column stamped with the time of the write comes back different only
    // when the restore runs in a later second than the library was built.
    std::thread::sleep(std::time::Duration::from_millis(1_100));
    let mut restored = restore(&archive, target_dir.path(), form);

    assert_eq!(
        shown_numbers(&restored.db),
        shown_numbers(&source.db),
        "a section or route is shown under another number"
    );
    assert_ride_parts_survive(&source.db, &restored.db);
    assert_health_rides_survive(&source, &mut restored);
    let mut report = Vec::new();
    let found = differences(&source.db, &restored.db, &|_| true, &mut report);
    let open_form: &[Allowed] = if form == LibraryExportForm::Decrypted {
        ALLOWED_OPEN_FORM
    } else {
        &[]
    };
    let allowed: BTreeSet<Difference> = ALLOWED
        .iter()
        .chain(open_form)
        .map(|(table, column, _)| Difference {
            table: (*table).to_string(),
            column: (*column).to_string(),
        })
        .collect();
    let unexplained: Vec<&Difference> = found.difference(&allowed).collect();
    let gone: Vec<&Difference> = allowed.difference(&found).collect();
    assert!(
        unexplained.is_empty() && gone.is_empty(),
        "{form:?}: came back different, and not allowed: {unexplained:#?}\n\
         allowed and no longer different, so the line goes: {gone:#?}\n\
         every difference:\n{}",
        report.join("\n")
    );
}

/// A library with no account comes back with every row it held: the ride
/// files, the health rides, the labels, the saved view and the hand-set weight.
#[test]
fn a_library_without_an_account_restored_on_a_fresh_engine_gives_back_every_row() {
    let _serial = crate::test_globals::serial_global_state();
    let source_dir = tempfile::tempdir().unwrap();
    let target_dir = tempfile::tempdir().unwrap();
    let source = library_without_account(&source_dir.path().join("library.db"));
    for table in [
        "activity_labels",
        "saved_views",
        "athlete_thresholds",
        "ride_originals",
        "ride_sources",
        "recordings",
    ] {
        assert!(rows_of(&source.db, table) > 0, "{table} holds no row");
    }
    let form = LibraryExportForm::Encrypted;
    let archive = back_up(&source, source_dir.path(), form);
    std::thread::sleep(std::time::Duration::from_millis(1_100));
    let restored = restore(&archive, target_dir.path(), form);
    let mut report = Vec::new();
    let found = differences(
        &source.db,
        &restored.db, // The layer row of the route lines is written by the first derive
        // that holds a ride, which this library has none of until a restore.
        &|t| t.name != "route_line_layer",
        &mut report,
    );
    let allowed: BTreeSet<Difference> = ALLOWED
        .iter()
        .map(|(table, column, _)| Difference {
            table: (*table).to_string(),
            column: (*column).to_string(),
        })
        .collect();
    let unexplained: Vec<&Difference> = found.difference(&allowed).collect();
    assert!(
        unexplained.is_empty(),
        "came back different, and not allowed: {unexplained:#?}\nevery difference:\n{}",
        report.join("\n")
    );
}

/// A phone recording saved with no track holds no `activities` row, only its
/// body and its FIT. A restore places its row from the stored body.
#[test]
fn a_trackless_phone_recording_restored_on_a_fresh_engine_keeps_its_row_and_owed_upload() {
    let _serial = crate::test_globals::serial_global_state();
    let source_dir = tempfile::tempdir().unwrap();
    let target_dir = tempfile::tempdir().unwrap();
    let path = source_dir.path().join("library.db");
    let mut source = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    let now = FIRST_START + 70 * DAY;
    let key = super::recordings::provisional_activity_id(PHONE_RECORDING);
    source
        .try_save_provisional_activity(
            &key,
            &[],
            &crate::FfiActivityBody {
                activity_id: key.clone(),
                date: now as f64,
                raw: body(&key, "Ride", "Indoor spin", now),
            },
        )
        .unwrap();
    let fit = source_dir.path().join("recording.fit");
    std::fs::write(&fit, b"recorded").unwrap();
    source
        .insert_recording(&super::recordings::FfiRecordingEntry {
            id: PHONE_RECORDING.to_string(),
            kind: "fit".to_string(),
            fit_path: fit.to_str().unwrap().to_string(),
            streams_path: None,
            activity_type: "Ride".to_string(),
            name: "Indoor spin".to_string(),
            start_time: (now * 1000) as f64,
            duration_seconds: 1800.0,
            distance_meters: 0.0,
            elevation_gain: None,
            avg_heartrate: None,
            paired_event_id: None,
            created_at: (now * 1000) as f64,
            upload_status: "pending".to_string(),
            retry_count: 0,
            last_attempt_at: None,
            last_error: None,
            engine_activity_id: Some(key.clone()),
            athlete_id: Some(ATHLETE.to_string()),
            notes: Some("Felt fresh".to_string()),
            rpe: Some(4),
            name_typed: None,
            uploads: Vec::new(),
        })
        .unwrap();
    assert_eq!(rows_of(&source.db, "activities"), 0, "the ride has a track");

    let form = LibraryExportForm::Encrypted;
    let archive = back_up(&source, source_dir.path(), form);
    let restored = restore(&archive, target_dir.path(), form);
    let row = restored
        .get_recording(PHONE_RECORDING)
        .unwrap()
        .expect("the recording's row came back");
    assert_eq!(row.upload_status, "pending");
    assert_eq!(row.notes.as_deref(), Some("Felt fresh"));
    assert_eq!(row.engine_activity_id.as_deref(), Some(key.as_str()));
    assert!(
        super::originals::original_of(&restored.db, &key)
            .unwrap()
            .is_some(),
        "the FIT is not the ride's original"
    );
}

#[test]
fn a_full_backup_restored_on_a_fresh_engine_gives_back_every_table() {
    for form in [LibraryExportForm::Decrypted, LibraryExportForm::Encrypted] {
        round_trip(form);
    }
}

/// Keep the means of every lap of `activity_id`, as the upgrade keeps them for
/// a ride an earlier build pruned the series of.
fn keep_means_of_laps(db: &Connection, activity_id: &str) {
    db.execute(
        "INSERT OR REPLACE INTO kept_lap_means
            (activity_id, direction, start_index, end_index, avg_hr, avg_power)
         SELECT activity_id, direction, start_index, end_index, MAX(avg_hr), MAX(avg_power)
         FROM section_activities
         WHERE activity_id = ?1 AND (avg_hr IS NOT NULL OR avg_power IS NOT NULL)
         GROUP BY activity_id, direction, start_index, end_index",
        [activity_id],
    )
    .unwrap();
}

/// The per-ride curve figures and the laps' heart rate and power, by what
/// names them on any library: the ride, and for a lap its direction and
/// range, not the section the detect numbered it under.
fn ride_figures(db: &Connection) -> (BTreeSet<String>, BTreeSet<String>) {
    let curves = db
        .prepare("SELECT activity_id, kind, hex(points) FROM activity_curves WHERE activity_id LIKE 'i1%'")
        .unwrap()
        .query_map([], |r| {
            Ok(format!(
                "{} {} {}",
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?
            ))
        })
        .unwrap()
        .map(Result::unwrap)
        .collect();
    let laps = db
        .prepare(
            "SELECT activity_id, direction, start_index, end_index, avg_hr, avg_power
             FROM section_activities
             WHERE activity_id LIKE 'i1%' AND (avg_hr IS NOT NULL OR avg_power IS NOT NULL)",
        )
        .unwrap()
        .query_map([], |r| {
            Ok(format!(
                "{} {} {}-{} {:?} {:?}",
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, i64>(3)?,
                r.get::<_, Option<f64>>(4)?.map(f64::to_bits),
                r.get::<_, Option<f64>>(5)?.map(f64::to_bits),
            ))
        })
        .unwrap()
        .map(Result::unwrap)
        .collect();
    (curves, laps)
}

/// Scenario: the rides of 2024 are summarised and an earlier build pruned
/// their streams, keeping each lap's means as the upgrade does for such a
/// ride. They back up and restore.
///
/// Expected behaviour: the restored library holds those rides' curve figures
/// and their laps' heart rate and power, which no stream can work out again.
#[test]
fn figures_kept_before_the_streams_went_come_back_after_a_restore() {
    let _serial = crate::test_globals::serial_global_state();
    let source_dir = tempfile::tempdir().unwrap();
    let target_dir = tempfile::tempdir().unwrap();
    let source = library(&source_dir.path().join("library.db"));
    let (curves, laps) = ride_figures(&source.db);
    assert!(!curves.is_empty(), "no ride curve figures were kept");
    assert!(
        laps.iter().any(|l| !l.ends_with("None None")),
        "no lap carries a heart rate or power: {laps:?}"
    );

    for id in ROAD_RIDES {
        keep_means_of_laps(&source.db, id);
        source.drop_activity_streams(id).unwrap();
        assert!(source.stored_stream_kinds(id).unwrap().is_empty());
    }
    assert_eq!(ride_figures(&source.db), (curves.clone(), laps.clone()));

    for form in [LibraryExportForm::Decrypted, LibraryExportForm::Encrypted] {
        let archive = back_up(&source, source_dir.path(), form);
        let restored_dir = target_dir.path().join(format!("{form:?}"));
        std::fs::create_dir(&restored_dir).unwrap();
        let restored = restore(&archive, &restored_dir, form);
        let (restored_curves, restored_laps) = ride_figures(&restored.db);
        let lost = |held: &BTreeSet<String>, back: &BTreeSet<String>| {
            held.difference(back)
                .map(|row| row.chars().take(40).collect::<String>())
                .collect::<Vec<_>>()
        };
        assert!(
            restored_curves == curves,
            "{form:?}: curve figures did not come back: {:?}",
            lost(&curves, &restored_curves)
        );
        assert!(
            restored_laps == laps,
            "{form:?}: lap figures did not come back: {:?}",
            lost(&laps, &restored_laps)
        );
    }
}

// ---------------------------------------------------------------------------
// A backup written by the previous release
// ---------------------------------------------------------------------------

/// The library a 0.4.1 install leaves on disk, at schema 81.
const RELEASED_LIBRARY: &str = include_str!("../../../tests/fixtures/v81_library.sql");

/// A difference a restore of the previous release's backup makes beyond those
/// of `ALLOWED`: the table, the column or `ROWS`, and the behaviour behind it.
const ALLOWED_FROM_RELEASED: &[Allowed] = &[
    (
        "route_names",
        ROWS,
        "a route is named again once the re-synced rides form it, and a record carries no \
         ride",
    ),
    (
        "section_pins",
        ROWS,
        "a detected section is pinned once the re-synced rides cut it again",
    ),
    (
        "section_history",
        ROWS,
        "a detected section's history is written when the re-synced rides cut it again",
    ),
    (
        "section_geometry",
        ROWS,
        "a detected section's first line is written when the re-synced rides cut it again, and \
         a record carries the lines its history and pins name",
    ),
    (
        "route_history",
        ROWS,
        "a release before the route history carries none, so the upgraded library starts each \
         route from a baseline and the restored one from the forming its re-synced rides make",
    ),
    (
        "section_intents",
        "polyline_blob",
        "the line is written again by this build's codec, whose bytes differ and whose points \
         are the same",
    ),
    (
        "section_forced_matches",
        ROWS,
        "the released library's forced match names a section it does not hold, so the match has \
         no line to be placed by and the backup leaves it out",
    ),
];

/// The library as the previous release's install holds it, opened by this
/// build, and the record backup that release's engine wrote of it, read off
/// the database at its own schema before any migration runs.
fn released_library(dir: &Path) -> (PersistentEngine, PathBuf) {
    let raw_path = dir.join("released.db");
    let raw = Connection::open(&raw_path).unwrap();
    raw.execute_batch(RELEASED_LIBRARY).unwrap();
    let payload = super::record_backup::collect_record_payload(&raw).unwrap();
    assert!(
        !payload.entries.is_empty(),
        "the released library holds no record row, so a restore that loses them would pass"
    );
    let archive = dir.join("released.zip");
    super::record_backup::write_record_zip(&payload, archive.to_str().unwrap()).unwrap();
    drop(raw);
    let mut engine = PersistentEngine::new(raw_path.to_str().unwrap()).unwrap();
    engine.load().unwrap();
    (engine, archive)
}

fn released_round_trip() {
    let form = LibraryExportForm::Decrypted;
    let _serial = crate::test_globals::serial_global_state();
    let source_dir = tempfile::tempdir().unwrap();
    let target_dir = tempfile::tempdir().unwrap();
    let (source, archive) = released_library(source_dir.path());
    let restored = restore(&archive, target_dir.path(), form);

    assert_eq!(
        shown_numbers(&restored.db),
        shown_numbers(&source.db),
        "a section or route is shown under another number"
    );
    let mut report = Vec::new();
    let found = differences(
        &source.db,
        &restored.db,
        &|table| table.class == TableClass::Record,
        &mut report,
    );
    // A source row the open of a library seeds is stamped with the time of that open,
    // and the restore stamps its own.
    let found: BTreeSet<Difference> = found
        .into_iter()
        .filter(|d| !(d.table == "library_sources" && d.column == "added_at"))
        .collect();
    let allowed: BTreeSet<Difference> = ALLOWED_FROM_RELEASED
        .iter()
        .map(|(table, column, _)| Difference {
            table: (*table).to_string(),
            column: (*column).to_string(),
        })
        .collect();
    let unexplained: Vec<&Difference> = found.difference(&allowed).collect();
    let gone: Vec<&Difference> = allowed.difference(&found).collect();
    assert!(
        unexplained.is_empty() && gone.is_empty(),
        "{form:?}: came back different, and not allowed: {unexplained:#?}\n\
         allowed and no longer different, so the line goes: {gone:#?}\n\
         every difference:\n{}",
        report.join("\n")
    );
    assert_eq!(
        intent_lines(&restored.db),
        intent_lines(&source.db),
        "an intent line came back with other points"
    );
}

/// Each section intent's points, by the id it had before a restore placed it.
fn intent_lines(db: &Connection) -> BTreeMap<String, Vec<(u64, u64)>> {
    let mut statement = db
        .prepare("SELECT id, kind, polyline_blob FROM section_intents")
        .unwrap();
    statement
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Vec<u8>>(2)?,
            ))
        })
        .unwrap()
        .map(|row| {
            let (id, kind, blob) = row.unwrap();
            let points = super::codec::deserialize_points(&blob).unwrap();
            let key = format!("{} {kind}", id.strip_prefix("ri_").unwrap_or(&id));
            (
                key,
                points
                    .iter()
                    .map(|p| (p.latitude.to_bits(), p.longitude.to_bits()))
                    .collect(),
            )
        })
        .collect()
}

#[test]
fn a_backup_written_by_the_previous_release_restores_the_same_library() {
    released_round_trip();
}

// ---------------------------------------------------------------------------
// A record restored onto a library that holds its rides under other keys
// ---------------------------------------------------------------------------

/// The synced ride that also holds a file and a health session.
const SYNCED_HELD: &str = "i901";
/// When it started, on the athlete's wall clock.
const SYNCED_HELD_START: i64 = FIRST_START + 120 * DAY;
/// The record the health store holds the same ride by.
const SESSION_RECORD: &str = "hc-901";
/// The phone recording's start, a day after.
const RECORDED_START: i64 = FIRST_START + 121 * DAY;
/// The id Garmin names the original by.
const GARMIN_ORIGINAL: i64 = 4_242;
/// The bytes of the file the synced ride also holds.
const HELD_FILE: &[u8] = b"ridge loop, as the head unit wrote it";
/// The key the restoring library gives the recording's FIT when it is
/// imported as a file.
const RECORDING_AS_FILE: &str = "src-file-evening";
/// The key the restoring library holds the Garmin ride under, an
/// intervals.icu copy that names the Garmin id.
const GARMIN_AS_SYNCED: &str = "i950";
/// The second ride on the drawn section's road, an intervals.icu ride about
/// fifty metres east of the first, which the athlete attaches to the section
/// by hand and chooses as the reference of the route the two form.
const SYNCED_WIDE: &str = "i902";
/// When it started, two days after the first.
const SYNCED_WIDE_START: i64 = SYNCED_HELD_START + 2 * DAY;
/// The record the health store holds the second ride by.
const SESSION_WIDE: &str = "hc-902";
/// The tables that hold what the athlete decided about one ride.
const DECISION_TABLES: [&str; 4] = [
    "activity_edits",
    "activity_labels",
    "heatmap_hidden_activities",
    "exercise_set_corrections",
];

/// The health session of the synced ride: an hour before on UTC, as the store
/// keeps it, which is its start on the wall clock an hour ahead.
fn held_session() -> health_session::HealthSession {
    health_session(SESSION_RECORD, SYNCED_HELD_START - 3_600, 8.3)
}

fn held_track() -> Vec<GpsPoint> {
    held_session()
        .samples
        .iter()
        .map(|s| GpsPoint::new(s.lat.unwrap(), s.lon.unwrap()))
        .collect()
}

/// The second ride's session: the held road about fifty metres east, which
/// the section's strict scan does not reach.
fn wide_session() -> health_session::HealthSession {
    health_session(SESSION_WIDE, SYNCED_WIDE_START - 3_600, 8.3 + 0.000_7)
}

fn wide_track() -> Vec<GpsPoint> {
    wide_session()
        .samples
        .iter()
        .map(|s| GpsPoint::new(s.lat.unwrap(), s.lon.unwrap()))
        .collect()
}

fn signed_in(path: &Path) -> PersistentEngine {
    let engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    engine.set_setting("__athlete_id", ATHLETE).unwrap();
    super::library_sources::add(
        &engine.db,
        super::library_sources::FfiSourceKind::Intervals,
        Some(super::library_sources::FfiSourceScheme::ApiKey),
        Some(ATHLETE),
        FIRST_START,
    )
    .unwrap();
    super::library_sources::add(
        &engine.db,
        super::library_sources::FfiSourceKind::HealthConnect,
        None,
        None,
        FIRST_START,
    )
    .unwrap();
    engine
}

/// A Garmin original pulled from Garmin's list, a strength session.
fn ingest_garmin_original(engine: &mut PersistentEngine) -> String {
    let listed: crate::net::garmin::wire::ListedActivity =
        serde_json::from_value(serde_json::json!({
            "activityId": GARMIN_ORIGINAL,
            "activityName": "Gym",
            "startTimeLocal": "2026-03-14 09:00:00",
            "startTimeGMT": "2026-03-14 07:00:00",
            "activityType": {"typeKey": "cycling"},
        }))
        .unwrap();
    let ingested = crate::net::garmin::ingest::ingest_into(
        engine,
        &listed,
        &crate::fit::synthetic::outdoor_ride().to_fit(),
    )
    .unwrap();
    assert!(
        matches!(
            ingested,
            crate::net::garmin::ingest::Ingested::Stored { .. }
        ),
        "{ingested:?}"
    );
    let key = super::origin::garmin_source_key(GARMIN_ORIGINAL);
    // The synthetic file names no device; a watch's file names its serial and
    // when it was written.
    let (start_local, start_utc, sport): (i64, Option<i64>, String) = engine
        .db
        .query_row(
            "SELECT start_local, start_utc, sport FROM ride_identity WHERE activity_id = ?1",
            [&key],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap();
    super::ride_identity::record(
        &engine.db,
        &key,
        &super::ride_identity::RideIdentity {
            device_serial: Some(3_922_004_242),
            created_unix: Some(start_local),
            start_local,
            start_utc,
            sport,
            elapsed_secs: None,
            multisport: false,
            distance_m: None,
            zone_inferred: false,
        },
    )
    .unwrap();
    key
}

/// An edit, two labels and a hide on `key`.
fn decide(engine: &mut PersistentEngine, key: &str) {
    engine
        .set_activity_edit(
            key,
            &super::activity_edits::ActivityEdit {
                name: Some(format!("Named {key}")),
                ..Default::default()
            },
        )
        .unwrap();
    engine
        .set_activity_labels(
            &[key.to_string()],
            &["Commute".to_string(), "Race".to_string()],
            &[],
        )
        .unwrap();
    engine.set_heatmap_hidden(key, true).unwrap();
}

/// A library holding an intervals.icu ride that also holds a file and a health
/// session, an unuploaded phone recording and a Garmin original, each with an
/// edit, two labels and a hide. The Garmin original has a corrected set, and
/// the synced ride is the reference of a section the athlete drew, with its lap
/// left out. A second ride on the same road, held as a health session too, is
/// attached to that section by hand, and the two form a route whose chosen
/// reference is the synced ride. Answers the library and the keys of the
/// recording and the Garmin original.
fn mixed_source(path: &Path) -> (PersistentEngine, String, String) {
    let mut engine = signed_in(path);
    let track = held_track();
    sync_activity(
        &mut engine,
        SYNCED_HELD,
        "Ride",
        "Ridge loop",
        SYNCED_HELD_START,
        Some(&track),
    );
    super::ride_sources::record(
        &engine.db,
        SYNCED_HELD,
        crate::persistence::SourceKind::Files,
        "",
        &super::ride_sources::file_ref(HELD_FILE),
        SYNCED_HELD_START,
    )
    .unwrap();
    let linked =
        health_session::store_session(&mut engine, HEALTH_SOURCES[0], &held_session()).unwrap();
    assert_eq!(
        linked,
        health_session::Stored::Linked {
            to: SYNCED_HELD.to_string()
        }
    );
    sync_activity(
        &mut engine,
        SYNCED_WIDE,
        "Ride",
        "Ridge loop, other lane",
        SYNCED_WIDE_START,
        Some(&wide_track()),
    );
    let linked_wide =
        health_session::store_session(&mut engine, HEALTH_SOURCES[0], &wide_session()).unwrap();
    assert_eq!(
        linked_wide,
        health_session::Stored::Linked {
            to: SYNCED_WIDE.to_string()
        }
    );
    let recorded = recorded_ride(&mut engine, RECORDED_START);
    let garmin = ingest_garmin_original(&mut engine);
    for key in [SYNCED_HELD, recorded.as_str(), garmin.as_str()] {
        decide(&mut engine, key);
    }
    engine
        .db
        .execute(
            "INSERT INTO exercise_set_corrections
             (activity_id, set_order, from_category, from_name,
              exercise_category, exercise_name, corrected_at)
             VALUES (?1, 2, 13, 4, 28, 7, ?2)",
            rusqlite::params![garmin, FIRST_START],
        )
        .unwrap();
    let section = engine
        .create_section(crate::sections::CreateSectionParams {
            sport_type: "Ride".to_string(),
            distance_meters: tracematch::matching::calculate_route_distance(&track[10..40]),
            polyline: track[10..40].to_vec(),
            name: Some("Ridge climb".to_string()),
            source_activity_id: Some(SYNCED_HELD.to_string()),
            start_index: Some(10),
            end_index: Some(40),
        })
        .unwrap();
    engine
        .exclude_activity_from_section(&section, SYNCED_HELD)
        .unwrap();
    assert!(
        engine
            .rematch_activity_to_section(SYNCED_WIDE, &section)
            .unwrap()
    );
    assert_eq!(
        forced_rides(&engine),
        BTreeSet::from([SYNCED_WIDE.to_string()])
    );
    let route = engine
        .get_groups()
        .iter()
        .find(|g| g.activity_ids.iter().any(|id| id == SYNCED_HELD))
        .map(|g| g.group_id.clone())
        .expect("the two rides on the road form a route");
    engine
        .set_route_representative(&route, SYNCED_HELD)
        .unwrap();
    assert_eq!(
        excluded_laps(&engine),
        BTreeSet::from([SYNCED_HELD.to_string()])
    );
    (engine, recorded, garmin)
}

/// The recording's ride as a file import of its FIT: a row of its own key,
/// with the start and sport the recording had.
fn import_recording_as_file(engine: &mut PersistentEngine) {
    let raw = body(RECORDING_AS_FILE, "Ride", "Evening spin", RECORDED_START);
    engine
        .save_file_activity(
            RECORDING_AS_FILE,
            &[],
            &crate::FfiActivityBody {
                activity_id: RECORDING_AS_FILE.to_string(),
                date: RECORDED_START as f64,
                raw,
            },
            &super::activities::FileSeries {
                streams: &[],
                clock: &[],
                origin: crate::persistence::Origin::PHONE,
            },
        )
        .unwrap();
    super::ride_identity::record(
        &engine.db,
        RECORDING_AS_FILE,
        &super::ride_identity::RideIdentity {
            device_serial: Some(3_922_001_234),
            created_unix: Some(RECORDED_START),
            start_local: RECORDED_START,
            start_utc: None,
            sport: "Ride".to_string(),
            elapsed_secs: None,
            multisport: false,
            distance_m: None,
            zone_inferred: false,
        },
    )
    .unwrap();
    super::ride_sources::record(
        &engine.db,
        RECORDING_AS_FILE,
        crate::persistence::SourceKind::Files,
        "",
        &super::ride_sources::file_ref(b"the recording's FIT"),
        RECORDED_START,
    )
    .unwrap();
}

/// The synced ride as a health row: the health store's session read before
/// any sync. Answers its key.
fn read_session(engine: &mut PersistentEngine) -> String {
    stored_as_row(engine, &held_session())
}

/// The second ride as a health row, read before any sync. Answers its key.
fn read_wide_session(engine: &mut PersistentEngine) -> String {
    stored_as_row(engine, &wide_session())
}

fn stored_as_row(engine: &mut PersistentEngine, session: &health_session::HealthSession) -> String {
    match health_session::store_session(engine, HEALTH_SOURCES[0], session).unwrap() {
        health_session::Stored::Row { key, .. } => key,
        other => panic!("the session did not store as a row of its own: {other:?}"),
    }
}

/// The rides attached to the drawn section by hand.
fn forced_rides(engine: &PersistentEngine) -> BTreeSet<String> {
    engine
        .db
        .prepare(
            "SELECT activity_id FROM section_forced_matches
             WHERE section_id IN (SELECT id FROM sections WHERE name = 'Ridge climb')",
        )
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

/// The reference ride the athlete chose for each route.
fn chosen_references(engine: &PersistentEngine) -> BTreeSet<String> {
    engine
        .db
        .prepare("SELECT representative_id FROM route_groups WHERE representative_chosen = 1")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

/// The Garmin ride as the intervals.icu copy that names its Garmin id.
fn sync_garmin_copy(engine: &mut PersistentEngine) {
    sync_activity(
        engine,
        GARMIN_AS_SYNCED,
        "Ride",
        "Gym",
        FIRST_START + 200 * DAY,
        None,
    );
    super::ride_sources::record(
        &engine.db,
        GARMIN_AS_SYNCED,
        crate::persistence::SourceKind::Garmin,
        "",
        &GARMIN_ORIGINAL.to_string(),
        FIRST_START + 200 * DAY,
    )
    .unwrap();
}

/// Every key a row of the decision tables names, by table.
fn decided_keys(db: &Connection) -> BTreeMap<&'static str, BTreeSet<String>> {
    DECISION_TABLES
        .iter()
        .map(|table| {
            let keys = db
                .prepare(&format!("SELECT DISTINCT activity_id FROM {table}"))
                .unwrap()
                .query_map([], |r| r.get(0))
                .unwrap()
                .collect::<Result<BTreeSet<String>, _>>()
                .unwrap();
            (*table, keys)
        })
        .collect()
}

/// Every key a decision names that no stored ride has.
fn orphaned(engine: &PersistentEngine) -> BTreeSet<String> {
    decided_keys(&engine.db)
        .into_values()
        .flatten()
        .filter(|key| !super::record_restore::ride_stored(&engine.db, key).unwrap())
        .collect()
}

/// That `key` holds the edit, both labels and the hide `decide` made on the
/// ride the source library held as `source_key`.
fn assert_decided_on(engine: &PersistentEngine, key: &str, source_key: &str) {
    let edits = super::activity_edits::of(&engine.db, key).unwrap();
    assert_eq!(
        edits.edited.name.as_deref(),
        Some(format!("Named {source_key}").as_str()),
        "the edit of {source_key} is not on {key}"
    );
    let labels: BTreeSet<String> = engine
        .db
        .prepare("SELECT label FROM activity_labels WHERE activity_id = ?1")
        .unwrap()
        .query_map([key], |r| r.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(
        labels,
        BTreeSet::from(["Commute".to_string(), "Race".to_string()]),
        "the labels of {source_key} are not on {key}"
    );
    assert!(
        engine.heatmap_hidden.contains(key),
        "the hide of {source_key} is not on {key}"
    );
}

fn corrected_sets(engine: &PersistentEngine, key: &str) -> i64 {
    engine
        .db
        .query_row(
            "SELECT COUNT(*) FROM exercise_set_corrections WHERE activity_id = ?1",
            [key],
            |r| r.get(0),
        )
        .unwrap()
}

/// The rides with a lap left out of a section.
fn excluded_laps(engine: &PersistentEngine) -> BTreeSet<String> {
    engine
        .db
        .prepare("SELECT activity_id FROM section_activities WHERE excluded = 1")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

/// The ride the drawn section's reference is on, once it is placed.
fn drawn_section_ride(engine: &PersistentEngine) -> Option<String> {
    engine
        .db
        .query_row(
            "SELECT representative_activity_id FROM sections WHERE name = 'Ridge climb'",
            [],
            |r| r.get(0),
        )
        .ok()
}

/// Scenario: a record backup of a library synced from intervals.icu is
/// restored, alone, into a library that holds the same rides under other keys:
/// the synced ride as a health row, the recording as a file import of its FIT,
/// and the Garmin original as an intervals.icu copy naming its Garmin id.
///
/// Expected behaviour: every edit, label, hide and correction is on the row the
/// library holds, no decision names a key with no ride, the drawn section and
/// its left-out lap place on the health row, and the ride forced onto the
/// section and the route's chosen reference place on the rows the library holds
/// them as.
#[test]
fn a_record_restored_onto_rides_held_under_other_keys_lands_on_them() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::tempdir().unwrap();
    let (source, recorded, garmin) = mixed_source(&dir.path().join("source.db"));
    let backup =
        serde_json::to_string(&super::record_backup::collect_record_payload(&source.db).unwrap())
            .unwrap();
    let mut target = signed_in(&dir.path().join("target.db"));
    let session_row = read_session(&mut target);
    let wide_row = read_wide_session(&mut target);
    import_recording_as_file(&mut target);
    sync_garmin_copy(&mut target);
    target.get_groups();

    target.restore_record_json(&backup).unwrap();

    assert_decided_on(&target, &session_row, SYNCED_HELD);
    assert_decided_on(&target, RECORDING_AS_FILE, &recorded);
    assert_decided_on(&target, GARMIN_AS_SYNCED, &garmin);
    assert_eq!(corrected_sets(&target, GARMIN_AS_SYNCED), 1);
    assert_eq!(orphaned(&target), BTreeSet::new());
    assert_eq!(
        drawn_section_ride(&target).as_deref(),
        Some(session_row.as_str())
    );
    assert_eq!(
        excluded_laps(&target),
        BTreeSet::from([session_row.clone()])
    );
    assert_eq!(
        forced_rides(&target),
        BTreeSet::from([wide_row.clone()]),
        "the ride forced onto the section is not on the row the library holds it as"
    );
    assert_eq!(
        chosen_references(&target),
        BTreeSet::from([session_row.clone()]),
        "the route's chosen reference is not on the row the library holds it as"
    );
    assert_eq!(target.unplaced_records().unwrap(), Vec::new());
}

/// Scenario: the same record restored into a library with none of its rides,
/// which then arrive one at a time under other keys, each followed by the
/// retry a stored ride triggers: the recording as a file import, the synced
/// ride as a health read, and the Garmin original as its pack, joining one of
/// two file rows its start alone could not choose between.
///
/// Expected behaviour: after each arrival, that ride's decisions are on its
/// row and the others still wait under the keys the record used.
#[test]
fn decisions_restored_before_their_rides_follow_each_ride_as_it_arrives() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::tempdir().unwrap();
    let (source, recorded, garmin) = mixed_source(&dir.path().join("source.db"));
    let backup =
        serde_json::to_string(&super::record_backup::collect_record_payload(&source.db).unwrap())
            .unwrap();
    let mut target = signed_in(&dir.path().join("target.db"));
    target.restore_record_json(&backup).unwrap();
    assert_eq!(
        orphaned(&target),
        BTreeSet::from([SYNCED_HELD.to_string(), recorded.clone(), garmin.clone()])
    );

    import_recording_as_file(&mut target);
    target.retry_record_restore().unwrap();
    assert_decided_on(&target, RECORDING_AS_FILE, &recorded);
    assert_eq!(
        orphaned(&target),
        BTreeSet::from([SYNCED_HELD.to_string(), garmin.clone()])
    );

    let session_row = read_session(&mut target);
    target.retry_record_restore().unwrap();
    assert_decided_on(&target, &session_row, SYNCED_HELD);
    assert_eq!(
        drawn_section_ride(&target).as_deref(),
        Some(session_row.as_str())
    );
    assert_eq!(
        excluded_laps(&target),
        BTreeSet::from([session_row.clone()])
    );
    assert_eq!(orphaned(&target), BTreeSet::from([garmin.clone()]));
    assert_eq!(forced_rides(&target), BTreeSet::new());
    assert_eq!(chosen_references(&target), BTreeSet::new());

    let wide_row = read_wide_session(&mut target);
    target.get_groups();
    target.retry_record_restore().unwrap();
    assert_eq!(forced_rides(&target), BTreeSet::from([wide_row.clone()]));
    assert_eq!(
        chosen_references(&target),
        BTreeSet::from([session_row.clone()])
    );

    watch_files_near(&mut target, &source, &garmin);
    target.retry_record_restore().unwrap();
    assert_eq!(orphaned(&target), BTreeSet::from([garmin.clone()]));

    let entries = super::seal::ride_bytes::packed_entries(&source.db, &garmin).unwrap();
    let (_, rows) = entries
        .iter()
        .find(|(kind, _)| *kind == super::seal::pack::EntryKind::StreamsBin)
        .expect("the pack holds the ride's rows");
    let ride = super::seal::ride_bytes::unpack_rows(rows).unwrap();
    assert_eq!(
        super::seal::ride_bytes::restore_packed_ride(&target.db, &ride).unwrap(),
        super::seal::ride_bytes::Restored::Joined(WATCH_FILE.to_string())
    );
    target.retry_record_restore().unwrap();
    assert_decided_on(&target, WATCH_FILE, &garmin);
    assert_eq!(corrected_sets(&target, WATCH_FILE), 1);
    assert_eq!(orphaned(&target), BTreeSet::new());
}

/// The file the watch wrote for the Garmin ride, imported from the watch.
const WATCH_FILE: &str = "src-file-watch";

/// Two file rows of the Garmin ride's sport starting near it, 20 s apart and
/// holding no source the ride had, so its start and sport alone cannot tell
/// which is the ride. The first carries the device and file time of the file
/// the Garmin original was made from, which the ride's pack names and the
/// record leaves out.
fn watch_files_near(engine: &mut PersistentEngine, source: &PersistentEngine, garmin: &str) {
    let (serial, created, start, sport): (Option<i64>, Option<i64>, i64, String) = source
        .db
        .query_row(
            "SELECT device_serial, created_unix, start_local, sport FROM ride_identity
             WHERE activity_id = ?1",
            [garmin],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .unwrap();
    assert!(serial.is_some(), "the Garmin original names no device");
    for (key, offset, device) in [(WATCH_FILE, 0, serial), ("src-file-phone-copy", 20, None)] {
        let at = start + offset;
        let raw = body(key, &sport, "Gym", at);
        engine
            .save_file_activity(
                key,
                &[],
                &crate::FfiActivityBody {
                    activity_id: key.to_string(),
                    date: at as f64,
                    raw,
                },
                &super::activities::FileSeries {
                    streams: &[],
                    clock: &[],
                    origin: crate::persistence::Origin::FILES,
                },
            )
            .unwrap();
        super::ride_identity::record(
            &engine.db,
            key,
            &super::ride_identity::RideIdentity {
                device_serial: device.map(|serial| serial as u64),
                created_unix: device.and(created),
                start_local: at,
                start_utc: None,
                sport: sport.clone(),
                elapsed_secs: None,
                multisport: false,
                distance_m: None,
                zone_inferred: false,
            },
        )
        .unwrap();
    }
}

/// Scenario: the record restored into the library it was taken from, every
/// ride under the key the record names.
///
/// Expected behaviour: the decisions come back as they were and the restore
/// asks the door nothing.
#[test]
fn a_record_restored_onto_the_same_keys_asks_the_door_nothing() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::tempdir().unwrap();
    let (mut source, _, _) = mixed_source(&dir.path().join("source.db"));
    let backup =
        serde_json::to_string(&super::record_backup::collect_record_payload(&source.db).unwrap())
            .unwrap();
    let before = decided_keys(&source.db);
    let asked = super::record_restore::door_asks();

    source.restore_record_json(&backup).unwrap();
    source.retry_record_restore().unwrap();

    assert_eq!(super::record_restore::door_asks(), asked);
    assert_eq!(decided_keys(&source.db), before);
    assert_eq!(orphaned(&source), BTreeSet::new());
}

/// Scenario: a record names a ride the restoring library could hold as either
/// of two rows 30 s apart, of the same sport, neither holding a source the
/// ride had.
///
/// Expected behaviour: nothing moves; the decision waits under the record's
/// key. A retry with nothing new arrived asks the door nothing and changes no
/// row.
#[test]
fn a_ride_two_rows_could_be_moves_nothing_and_a_quiet_retry_asks_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let mut target = signed_in(&dir.path().join("target.db"));
    for (key, start) in [
        ("src-file-early", SYNCED_HELD_START - 15),
        ("src-file-late", SYNCED_HELD_START + 15),
    ] {
        let raw = body(key, "Ride", "Ridge loop", start);
        target
            .save_file_activity(
                key,
                &[],
                &crate::FfiActivityBody {
                    activity_id: key.to_string(),
                    date: start as f64,
                    raw,
                },
                &super::activities::FileSeries {
                    streams: &[],
                    clock: &[],
                    origin: crate::persistence::Origin::FILES,
                },
            )
            .unwrap();
        super::ride_identity::record(
            &target.db,
            key,
            &super::ride_identity::RideIdentity {
                device_serial: None,
                created_unix: None,
                start_local: start,
                start_utc: None,
                sport: "Ride".to_string(),
                elapsed_secs: None,
                multisport: false,
                distance_m: None,
                zone_inferred: false,
            },
        )
        .unwrap();
    }
    let record = serde_json::json!({
        "version": 1,
        "athlete_id": ATHLETE,
        "entries": [{"table": "activity_labels",
                     "values": {"activity_id": SYNCED_HELD, "label": "Race", "added_at": 1}}],
        "rides": {SYNCED_HELD: {
            "holders": [{"kind": "intervals", "account_ref": ATHLETE, "upstream_ref": SYNCED_HELD}],
            "start_local": SYNCED_HELD_START,
            "sport": "Ride",
        }},
    });

    target.restore_record_json(&record.to_string()).unwrap();
    let placed = decided_keys(&target.db);
    assert_eq!(
        placed["activity_labels"],
        BTreeSet::from([SYNCED_HELD.to_string()])
    );

    let asked = super::record_restore::door_asks();
    target.retry_record_restore().unwrap();
    target.settle_record_restore().unwrap();
    assert_eq!(super::record_restore::door_asks(), asked);
    assert_eq!(decided_keys(&target.db), placed);
}

/// Scenario: the athlete parted a phone lift from a watch file that began 30 s
/// before it, then backs up and restores on a new install.
///
/// Expected behaviour: the two come back as two activities, each with its own
/// sets, and the watch's file arriving again does not pair them.
#[test]
fn a_parted_lift_pair_restored_on_a_fresh_engine_stays_two_activities() {
    use crate::net::garmin::ingest::{Kept, prepare_file, store};
    use crate::objects::activities::tests::strength_join::{
        START, finish_on_phone, sets_under, store_watch_at,
    };

    let _serial = crate::test_globals::serial_global_state();
    let source_dir = tempfile::tempdir().unwrap();
    let target_dir = tempfile::tempdir().unwrap();
    let held = |engine: &PersistentEngine| -> Vec<String> {
        engine
            .db
            .prepare("SELECT activity_id FROM activity_bodies ORDER BY activity_id")
            .unwrap()
            .query_map([], |row| row.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap()
    };
    let mut source =
        PersistentEngine::new(source_dir.path().join("library.db").to_str().unwrap()).unwrap();
    let fit = finish_on_phone(&source, source_dir.path(), START + 30);
    let prepared = prepare_file("local-recording-r1", &fit).unwrap();
    store(
        &mut source,
        &prepared,
        &fit,
        Kept::Table {
            source: super::SourceKind::Phone,
        },
    )
    .unwrap();
    store_watch_at(&mut source, 9001, START, 600);
    assert_eq!(
        held(&source),
        ["local-recording-r1"],
        "the door paired them"
    );
    assert_eq!(
        source.part_lift("local-recording-r1").unwrap(),
        "src-garmin-9001"
    );
    assert_eq!(held(&source), ["local-recording-r1", "src-garmin-9001"]);

    let form = LibraryExportForm::Encrypted;
    let archive = back_up(&source, source_dir.path(), form);
    let mut restored = restore(&archive, target_dir.path(), form);

    assert_eq!(held(&restored), ["local-recording-r1", "src-garmin-9001"]);
    assert_eq!(sets_under(&restored, "local-recording-r1"), 4);
    assert_eq!(sets_under(&restored, "src-garmin-9001"), 3);
    store_watch_at(&mut restored, 9001, START, 600);
    assert_eq!(held(&restored), ["local-recording-r1", "src-garmin-9001"]);
}

/// Scenario: the athlete pairs a phone lift with a watch's by hand, keeps the
/// pair, and restores it on a new install.
///
/// Expected behaviour: the pair comes back as one activity that can be parted,
/// and parting gives back the phone's file and the watch's, each with its own
/// sets and under the source it came from.
#[test]
fn a_kept_lift_pair_restored_on_a_fresh_engine_parts_into_both_lifts() {
    use crate::net::garmin::ingest::{Kept, prepare_file, store};
    use crate::objects::activities::tests::strength_join::{
        START, finish_on_phone, sets_under, store_watch_at,
    };

    let _serial = crate::test_globals::serial_global_state();
    let source_dir = tempfile::tempdir().unwrap();
    let target_dir = tempfile::tempdir().unwrap();
    let mut source =
        PersistentEngine::new(source_dir.path().join("library.db").to_str().unwrap()).unwrap();
    store_watch_at(&mut source, 9001, START, 600);
    let fit = finish_on_phone(&source, source_dir.path(), START + 3_600);
    let prepared = prepare_file("local-recording-r1", &fit).unwrap();
    store(
        &mut source,
        &prepared,
        &fit,
        Kept::Table {
            source: super::SourceKind::Phone,
        },
    )
    .unwrap();
    assert_eq!(
        source
            .pair_lift("local-recording-r1", "src-garmin-9001")
            .unwrap(),
        "src-garmin-9001"
    );
    let aside: Option<Vec<u8>> = source
        .db
        .query_row(
            "SELECT partner_sets FROM lift_pairs WHERE recording_id = 'r1'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert!(aside.is_some(), "the watch's sets were set aside");

    let form = LibraryExportForm::Encrypted;
    let archive = back_up(&source, source_dir.path(), form);
    let mut restored = restore(&archive, target_dir.path(), form);

    let kept: Option<Vec<u8>> = restored
        .db
        .query_row(
            "SELECT partner_sets FROM lift_pairs WHERE recording_id = 'r1'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(kept, aside, "the sets set aside travel");
    let files_of = |engine: &PersistentEngine| -> Vec<(String, i64)> {
        engine
            .db
            .prepare(
                "SELECT source, raw_len FROM ride_originals WHERE activity_id = 'src-garmin-9001'
                 UNION ALL
                 SELECT source, raw_len FROM ride_original_extras
                 WHERE activity_id = 'src-garmin-9001'
                 ORDER BY 1",
            )
            .unwrap()
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap()
    };
    let before = files_of(&source);
    assert_eq!(
        before.len(),
        2,
        "the watch's file and the phone's both kept"
    );
    assert_ne!(before[0].0, before[1].0, "one file per source: {before:?}");
    assert_eq!(files_of(&restored), before, "each file keeps its source");

    assert_eq!(
        restored.part_lift("src-garmin-9001").unwrap(),
        "local-recording-r1"
    );
    assert_eq!(sets_under(&restored, "local-recording-r1"), 4);
    assert_eq!(sets_under(&restored, "src-garmin-9001"), 3);
}
