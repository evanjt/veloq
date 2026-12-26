//! Scenario: an athlete whose library was synced from intervals.icu, with a
//! ride imported from a file and a recording never uploaded beside it, backs
//! up the record only, the metadata backup. They restore it on a fresh
//! install and sync again from the same intervals.icu account.
//!
//! Expected behaviour: the library comes back as it was, compared table by
//! table as the full backup is. The rides intervals.icu does not hold are
//! missing with every row that names them, and nothing else is: the engine
//! names those rides before the backup is taken, and the backup screen counts
//! them. A difference the design allows is one line of `ALLOWED` with its
//! reason, and a line that no longer occurs fails the test.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;

use httpmock::prelude::*;
use rusqlite::Connection;
use serde_json::json;
use tracematch::GpsPoint;

use super::PersistentEngine;
use super::archive_import::{ArchiveKey, prepare};
use super::full_backup_tests::{
    ATHLETE, Allowed, DAY, DETECTED_HERE, Difference, HANDSET, LAPS_OWED_HERE, ROAD_RIDES, ROWS,
    STORED_HERE, STRENGTH, SWIM, WIDE_RIDE, athlete_work, derive_now, every_kept_table_holds_a_row,
    files_read, keep_lap_means, road, row_differences, shown_numbers, wide_road,
};
use super::origin::rides_no_source_returns;

// ---------------------------------------------------------------------------
// What intervals.icu holds
// ---------------------------------------------------------------------------

/// One activity as intervals.icu answers a sync for it: the census entry, the
/// body and the streams. A list of these serves a sync, whatever rides it names.
pub(super) struct Upstream {
    pub(super) id: String,
    pub(super) census: serde_json::Value,
    pub(super) body: serde_json::Value,
    pub(super) streams: serde_json::Value,
}

impl Upstream {
    fn new(id: &str, sport: &str, name: &str, days_ago: i64, track: Option<Vec<GpsPoint>>) -> Self {
        let start = local_start(days_ago);
        let listed: &[&str] = if track.is_some() {
            &["time", "latlng", "altitude", "watts", "heartrate"]
        } else {
            &["time"]
        };
        let mut body = json!({
            "id": id,
            "icu_athlete_id": ATHLETE,
            "type": sport,
            "name": name,
            "start_date_local": start,
            "distance": 2_900.5,
            "moving_time": 600,
            "elapsed_time": 640,
            "icu_training_load": 42,
        });
        // The first ride moved the athlete's eFTP.
        if id == ROAD_RIDES[0] {
            body["icu_rolling_ftp"] = json!(262.0);
            body["icu_rolling_ftp_delta"] = json!(3.5);
        }
        Self {
            id: id.to_string(),
            census: json!({
                "id": id,
                "start_date_local": start,
                "created": format!("{}T09:00:00Z", day(days_ago)),
                "icu_sync_date": format!("{}T09:00:00Z", day(days_ago)),
                "stream_types": listed,
            }),
            body,
            streams: track.as_deref().map_or_else(|| json!([]), streams),
        }
    }
}

fn upstream_activities() -> Vec<Upstream> {
    let ride = |n: usize, days_ago| {
        Upstream::new(
            ROAD_RIDES[n],
            "Ride",
            ["Lake road 0", "Lake road 1", "Lake road 2", "Lake road 3"][n],
            days_ago,
            Some(road(n)),
        )
    };
    vec![
        // Twelve days apart, inside the days a first sync fetches tracks for:
        // the same rides two days apart cut no section.
        ride(0, 50),
        ride(1, 38),
        ride(2, 26),
        ride(3, 14),
        Upstream::new(
            WIDE_RIDE,
            "Ride",
            "Lake road, other lane",
            4,
            Some(wide_road()),
        ),
        Upstream::new(STRENGTH, "WeightTraining", "Gym", 49, None),
        Upstream::new(SWIM, "Swim", "Pool", 47, None),
    ]
}

fn day(days_ago: i64) -> chrono::NaiveDate {
    chrono::Local::now().date_naive() - chrono::Duration::days(days_ago)
}

fn local_start(days_ago: i64) -> String {
    format!("{}T08:00:00", day(days_ago))
}

fn start_unix(days_ago: i64) -> i64 {
    day(days_ago)
        .and_hms_opt(8, 0, 0)
        .unwrap()
        .and_utc()
        .timestamp()
}

fn streams(track: &[GpsPoint]) -> serde_json::Value {
    let count = track.len();
    json!([
        {"type": "latlng",
         "data": track.iter().map(|p| p.latitude).collect::<Vec<_>>(),
         "data2": track.iter().map(|p| p.longitude).collect::<Vec<_>>()},
        {"type": "time", "data": (0..count).map(|i| i * 2).collect::<Vec<_>>()},
        {"type": "altitude",
         "data": track.iter().map(|p| p.elevation.unwrap_or(0.0)).collect::<Vec<_>>()},
        {"type": "watts", "data": (0..count).map(|i| 180 + i % 40).collect::<Vec<_>>()},
        {"type": "heartrate", "data": (0..count).map(|i| 130 + i % 20).collect::<Vec<_>>()},
    ])
}

/// A server that answers every request a sync makes with what intervals.icu
/// holds for the athlete, the same answer however often it is asked. The
/// library is built by a sync against it and restored by another, so the
/// second sync is given every answer the first one consumed. `listed` names the
/// activities the activity lists answer for, and `held` the ones whose detail,
/// streams and intervals the server answers by id.
pub(super) fn intervals(listed: &[Upstream], held: &[Upstream]) -> MockServer {
    let server = MockServer::start();
    let athlete = format!("/athlete/{ATHLETE}");
    let get = |path: String, body: serde_json::Value| {
        server.mock(|when, then| {
            when.method(GET).path(path);
            then.status(200).json_body(body);
        });
    };
    get(
        athlete.clone(),
        json!({"id": ATHLETE, "name": "Test Rider", "sex": "F", "weight": 61.5}),
    );
    get(
        format!("{athlete}/sport-settings"),
        json!([{"types": ["Ride"], "ftp": 250, "lthr": 165, "max_hr": 188}]),
    );
    get(format!("{athlete}/fitness-model-events"), json!([]));
    get(
        format!("{athlete}/wellness"),
        json!([{"id": day(30).to_string(), "ctl": 40.25, "atl": 52.5, "rampRate": 1.5,
                "hrv": 61.0, "restingHR": 48, "weight": 61.5, "sleepScore": 81,
                "soreness": 2, "fatigue": 3, "mood": 4, "motivation": 4}]),
    );
    // The census asks from the sentinel date, and it is matched first.
    server.mock(|when, then| {
        when.method(GET)
            .path(format!("{athlete}/activities"))
            .query_param("oldest", "2000-01-01");
        then.status(200)
            .json_body(json!(listed.iter().map(|a| &a.census).collect::<Vec<_>>()));
    });
    get(
        format!("{athlete}/activities"),
        json!(listed.iter().map(|a| &a.body).collect::<Vec<_>>()),
    );
    // The bulk answer leaves every activity out, so each body is asked alone.
    server.mock(|when, then| {
        when.method(GET)
            .path_matches(format!(r"^{athlete}/activities/[^/]+$"))
            .query_param("intervals", "true");
        then.status(200).json_body(json!([]));
    });
    for activity in held {
        let path = format!("/activity/{}", activity.id);
        get(path.clone(), activity.body.clone());
        get(
            format!("{path}/intervals"),
            json!({"id": activity.id,
                   "icu_intervals": [{"type": "WORK", "start_index": 10, "end_index": 90,
                                      "average_watts": 201.5}],
                   "icu_groups": []}),
        );
        get(format!("{path}/streams.json"), activity.streams.clone());
    }
    get(
        format!("{athlete}/events"),
        json!([{"id": 77, "category": "WORKOUT", "name": "Tempo",
                "start_date_local": local_start(-3)}]),
    );
    get(
        format!("{athlete}/power-curves.json"),
        json!({"list": [{"id": "90d", "secs": [1, 5, 60], "values": [900, 700, 320],
                         "activity_id": [ROAD_RIDES[0], ROAD_RIDES[1], ROAD_RIDES[2]]}],
               "activities": {}}),
    );
    get(
        format!("{athlete}/pace-curves.json"),
        json!({"list": [{"id": "42d", "days": 42,
                         "start_date_local": format!("{}T00:00:00", day(42)),
                         "end_date_local": format!("{}T00:00:00", day(0)),
                         "distance": [100.0, 400.0], "values": [90.0, 400.0],
                         "activity_id": [SWIM, SWIM],
                         "paceModels": [{"type": "CS", "criticalSpeed": 1.1, "dPrime": 20.0,
                                         "r2": 0.99}]}],
               "activities": {}}),
    );
    server
}

/// A sync against `server`, then the track pass the engine starts behind it
/// for every track the sync left owed.
pub(super) fn sync(server: &MockServer) {
    let status = crate::net::sync::test_sync_against(server.base_url(), ATHLETE);
    assert_eq!(
        status.last_error, None,
        "the sync ended on an error, so a request the fixture does not answer was made"
    );
    settled();
    let owed = with_engine(|engine| {
        engine.gps_fetch_candidates(ATHLETE, "2000-01-01", &day(0).to_string())
    });
    if owed.is_empty() {
        return;
    }
    let governor = std::sync::Arc::new(crate::net::governor::Governor::new(
        1000,
        Box::new(crate::net::governor::NoopPolicy),
    ));
    let transport = crate::net::transport::Transport::with_governor(
        server.base_url(),
        crate::net::governor::AuthMethod::ApiKey("k"),
        governor,
    )
    .unwrap();
    let run = crate::net::tracks::run::start_fetch_and_store_with_fetcher(
        owed.iter().map(|m| m.activity_id.clone()).collect(),
        owed,
        crate::net::tracks::queue::DownloadPriority::Bulk,
        crate::net::tracks::ActivityFetcher::with_transport(transport),
    );
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(60);
    let result = loop {
        if let Some(result) = crate::ffi::take_fetch_and_store_result(run) {
            break result;
        }
        assert!(
            std::time::Instant::now() < deadline,
            "the track pass never ended"
        );
        std::thread::sleep(std::time::Duration::from_millis(10));
    };
    assert!(
        result.failed_ids.is_empty() && result.owed_ids.is_empty(),
        "the track pass left tracks owed: {result:?}"
    );
    settled();
}

/// Every worker a sync or a store starts behind itself, the passes, the
/// detects and the regroups, run to their end. Each takes the library's lock,
/// so none is waited for while the lock is held.
pub(super) fn settled() {
    crate::test_globals::drain_backfill();
    // A driver starts the next run when its own ends, so no chain is left
    // once every driver has gone.
    crate::test_globals::wait_for_slot_drivers();
    crate::test_globals::wait_for_detection_workers();
    crate::test_globals::wait_for_regroup_workers();
}

/// The full backup's derive on the process's library, once nothing else runs
/// on it.
fn derived() {
    settled();
    with_engine(derive_now);
    settled();
}

/// Measure every line of the old-versus-new map that is still owed. Otherwise a
/// library holds the lines only as far as its last background level reached,
/// which depends on what that level raced.
fn level_ground_pairs() {
    let path = with_engine(|engine| engine.db.path().unwrap().to_owned());
    crate::persistence::sections::retired_map::level_at(
        crate::persistence::engine_install(),
        &path,
    )
    .expect("the ground pairs level");
}

fn with_engine<R>(f: impl FnOnce(&mut PersistentEngine) -> R) -> R {
    crate::persistence::with_persistent_engine(f).expect("the library is open")
}

// ---------------------------------------------------------------------------
// What only this phone holds
// ---------------------------------------------------------------------------

/// A run read from a GPX file the athlete imported, well away from the road.
fn gpx() -> String {
    let start = start_unix(40);
    let mut out = String::from(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<gpx version=\"1.1\" creator=\"test\" \
         xmlns=\"http://www.topografix.com/GPX/1/1\">\n\
         <trk><name>Forest run</name><type>running</type><trkseg>\n",
    );
    for i in 0..120_i64 {
        let time = chrono::DateTime::from_timestamp(start + i * 5, 0)
            .unwrap()
            .format("%Y-%m-%dT%H:%M:%SZ");
        out.push_str(&format!(
            "<trkpt lat=\"{:.6}\" lon=\"8.500000\"><ele>{}</ele><time>{time}</time></trkpt>\n",
            47.5 + i as f64 * 0.000_1,
            600 + i
        ));
    }
    out.push_str("</trkseg></trk></gpx>\n");
    out
}

/// The key of the imported run.
fn imported_key() -> String {
    super::origin::file_source_key(gpx().as_bytes())
}

/// The recording that was never uploaded.
const RECORDING: &str = "rec-2";

fn recorded_key() -> String {
    super::recordings::provisional_activity_id(RECORDING)
}

/// A ride recorded on this phone and kept local, on a road of its own.
fn record_ride(engine: &mut PersistentEngine) {
    let start = start_unix(10);
    let track: Vec<GpsPoint> = (0..150)
        .map(|p| GpsPoint::new(45.5 + f64::from(p) * 0.000_1, 6.5))
        .collect();
    let key = recorded_key();
    engine
        .try_save_provisional_activity(
            &key,
            &track,
            &crate::FfiActivityBody {
                activity_id: key.clone(),
                date: start as f64,
                raw: json!({"id": key, "type": "Ride", "name": "Evening spin",
                            "start_date_local": local_start(10), "distance": 12_000.0,
                            "moving_time": 1_800})
                .to_string(),
            },
        )
        .unwrap();
    engine
        .insert_recording(&super::recordings::FfiRecordingEntry {
            id: RECORDING.to_string(),
            kind: "fit".to_string(),
            fit_path: String::new(),
            streams_path: None,
            activity_type: "Ride".to_string(),
            name: "Evening spin".to_string(),
            start_time: (start * 1000) as f64,
            duration_seconds: 1800.0,
            distance_meters: 12_000.0,
            elevation_gain: Some(80.0),
            avg_heartrate: Some(131.0),
            paired_event_id: None,
            created_at: (start * 1000 + 1_900_000) as f64,
            upload_status: "localOnly".to_string(),
            retry_count: 0,
            last_attempt_at: None,
            last_error: None,
            engine_activity_id: Some(key),
            athlete_id: Some(ATHLETE.to_string()),
            notes: Some("Felt fresh".to_string()),
            rpe: Some(4),
            name_typed: None,
            uploads: Vec::new(),
        })
        .unwrap();
}

/// The phone's own link state, which no backup carries.
fn handset(engine: &PersistentEngine) {
    let now = start_unix(1);
    super::linked_devices::store_identity_if_absent(&engine.db, b"CERTIFICATE").unwrap();
    super::linked_devices::spend_secret(&engine.db, b"spent-secret", now + DAY, now).unwrap();
    super::link_wakes::sending(&engine.db, "link-1", &[7; 32], now + DAY).unwrap();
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
}

/// A library synced from intervals.icu, with what the athlete made on top of
/// it and the rides only this phone holds, at `path`, open as the process's
/// library.
fn library(server: &MockServer, dir: &Path) -> PathBuf {
    let path = dir.join("library.db");
    assert!(
        crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
            path.to_string_lossy().into_owned()
        )
    );
    with_engine(|engine| {
        engine.sign_in_for_test(ATHLETE).unwrap();
        crate::persistence::library::sources::add(
            &engine.db,
            crate::persistence::SourceKind::Garmin,
            Some(crate::persistence::library::sources::FfiSourceScheme::PersonalKey),
            None,
            100,
        )
        .unwrap();
        crate::persistence::library::sources::add(&engine.db, PLATFORM_STORE, None, None, 100)
            .unwrap();
        engine.set_setting("units", "imperial").unwrap();
        let mut config = engine.get_section_config();
        config.min_activities = 3;
        engine.set_section_config(config).unwrap();
    });
    sync(server);
    with_engine(|engine| files_read(engine, start_unix(47)));
    with_engine(platform_read);
    with_engine(|engine| {
        refillable_wellness(engine);
        unrefillable_wellness(engine);
    });

    let files = tempfile::tempdir().unwrap();
    std::fs::write(files.path().join("forest.gpx"), gpx()).unwrap();
    crate::net::import::import_with(
        crate::persistence::engine_install(),
        files.path(),
        &AtomicBool::new(false),
        |_| {},
    )
    .expect("the import finished");
    with_engine(|engine| kept_beside_the_import(engine));
    // The save is one attempt that refuses a held lock, so the workers the
    // import started run out first.
    settled();
    with_engine(record_ride);
    derived();
    with_engine(|engine| {
        athlete_work(engine);
        handset(engine);
        super::manual_entries::write(
            &engine.db,
            ROAD_RIDES[0],
            "man-1",
            &super::manual_entries::FfiManualEntry {
                sport: "Ride".to_string(),
                name: "Lake road 0".to_string(),
                start_time: (start_unix(50) * 1000) as f64,
                utc_offset_seconds: Some(3600),
                elapsed_seconds: 2700.0,
                moving_seconds: None,
                distance_meters: Some(12_000.0),
                elevation_gain: None,
                avg_heartrate: None,
                description: None,
                trainer: false,
                commute: false,
            },
            start_unix(50) * 1000,
        )
        .unwrap();
    });
    // The section the athlete cut is ranked once the cut returns, which the
    // app's cut does and the engine call the work above makes does not.
    crate::runtime::block_on(crate::objects::sections::rank_after_hand_cut(
        crate::persistence::engine_install(),
    ));
    derived();
    with_engine(|engine| keep_lap_means(engine));
    level_ground_pairs();
    path
}

/// A second file of the imported run, from another source, held beside its
/// original. It goes with the run.
fn kept_beside_the_import(engine: &PersistentEngine) {
    super::originals::keep_fuller(
        &engine.db,
        &imported_key(),
        crate::persistence::SourceKind::Garmin,
        "fit",
        &crate::fit::synthetic::outdoor_ride().to_fit(),
        start_unix(39),
    )
    .unwrap();
}

/// The record backup, the only object a metadata backup writes.
fn back_up(dir: &Path) -> PathBuf {
    let archive = dir.join("metadata.zip");
    let payload =
        with_engine(|engine| super::record_backup::collect_record_payload(&engine.db).unwrap());
    super::record_backup::write_record_zip(&payload, archive.to_str().unwrap()).unwrap();
    archive
}

/// A fresh install signed in to the same athlete, the backup restored on it
/// and a sync run against `server`, then everything the engine derives.
fn restore(archive: &Path, server: &MockServer, dir: &Path) -> PathBuf {
    let path = dir.join("restored.db");
    assert!(
        crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
            path.to_string_lossy().into_owned()
        )
    );
    let prepared = prepare(archive, ArchiveKey::None).unwrap();
    let record = prepared.record.expect("the backup holds a record");
    with_engine(|engine| {
        engine.sign_in_for_test(ATHLETE).unwrap();
        engine.restore_record_payload(record.payload).unwrap();
    });
    sync(server);
    with_engine(|engine| files_read(engine, start_unix(47)));
    with_engine(platform_read);
    with_engine(|engine| refillable_wellness(engine));
    derived();
    level_ground_pairs();
    path
}

/// The health store this platform reads. A phone holds one of them, so the
/// fixture never gives it both.
const PLATFORM_STORE: crate::persistence::SourceKind = if cfg!(target_os = "ios") {
    crate::persistence::SourceKind::AppleHealth
} else {
    crate::persistence::SourceKind::HealthConnect
};

/// What a health platform's read stores: a day's HRV with its method, resting
/// heart rate and sleep. The app reads the platform again on a restored
/// library, as it does on every launch.
fn platform_read(engine: &mut PersistentEngine) {
    engine
        .upsert_health_platform_wellness(
            PLATFORM_STORE,
            &[super::wellness::HealthPlatformDay {
                date: day(3).to_string(),
                hrv: Some(58.5),
                hrv_method: Some("rmssd".to_string()),
                resting_hr: Some(47.0),
                weight: None,
                sleep_secs: Some(crate::WholeNumber(26_100)),
                steps: None,
            }],
        )
        .unwrap();
}

/// One upstream wellness day a source holds.
fn upstream_day(
    engine: &PersistentEngine,
    source: super::wellness_resolve::Source,
    days_ago: i64,
    hrv: f64,
) {
    super::wellness_store::write_upstream_days(
        &engine.db,
        source,
        &[super::wellness_store::UpstreamDay {
            date: day(days_ago).to_string(),
            hrv: Some(hrv),
            hrv_method: Some("rmssd".to_string()),
            resting_hr: Some(50.0),
            ..super::wellness_store::UpstreamDay::default()
        }],
    )
    .unwrap();
}

/// The upstream days a source gives again to a restored library: Garmin, which
/// holds every day, and the platform's store within its reach.
fn refillable_wellness(engine: &PersistentEngine) {
    use super::source_kind::Origin;
    upstream_day(engine, Origin::Source(PLATFORM_STORE), 10, 60.5);
    upstream_day(engine, Origin::GARMIN, 400, 62.5);
}

/// The upstream days only this library holds: a Health Connect day, which
/// this platform reads within its reach only on Android, and a day read from a
/// file.
fn unrefillable_wellness(engine: &PersistentEngine) {
    use super::source_kind::Origin;
    upstream_day(engine, Origin::HEALTH_CONNECT, 40, 64.5);
    upstream_day(engine, Origin::FILES, 20, 65.5);
}

/// The upstream wellness rows of `conn` by source, as date and source.
fn upstream_rows(conn: &Connection) -> BTreeSet<(String, String)> {
    let mut query = conn
        .prepare("SELECT source, date FROM wellness_upstream")
        .unwrap();
    query
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

// ---------------------------------------------------------------------------
// What the design allows
// ---------------------------------------------------------------------------

const SYNCED_HERE: &str = "when this device stored the row: the sync after the restore \
    writes it again, and no reader orders or dates by it";
const READ_HERE: &str = "when this device read the row from its source: the read after the \
    restore writes it again, and no reader orders or dates by it";
const SOURCE_STATE: &str = "a source's last answer is this device's own and no backup \
    carries it; the sync after the restore stamps it";
const GRANT_HERE: &str = "the phone's permission for a health source does not travel with the \
    record: a connected one placed on the restoring phone waits for the athlete to allow it, \
    and that writes this setting";
const SIGNED_IN_HERE: &str = "how the athlete signs in is a fact of this device's own credential: \
    the sign-in that precedes a restore writes the scheme it used, and the record does not \
    overwrite it";
const RAN_HERE: &str = "a past run is this device's own and no backup carries it: the sync and \
    the detection after the restore write their own runs, and no reader dates the library by them";
const IMPORTED_HERE: &str = "the files import ran on this device and records its last run here; \
    the restore brings the imported activities back without running it, so the restored library \
    holds no run of it";
const REFILLED_BY_SYNC: &str = "the means a lap averaged before an earlier build pruned its series: \
    the library keeps every series now, so the sync after the restore fetches it and the \
    lap means are worked out from it again";

/// A difference a metadata restore makes today beyond the loss of the rides
/// intervals.icu does not hold: the table, the column or `ROWS`, and the
/// behaviour behind it. A line goes when its behaviour is fixed, and the test
/// fails until it does.
const ALLOWED: &[Allowed] = &[
    ("activities", "created_at", SYNCED_HERE),
    ("ride_sources", "first_seen", SYNCED_HERE),
    ("ride_parts", "stamped_at", SYNCED_HERE),
    ("activity_bodies", "updated_at", SYNCED_HERE),
    ("activity_streams", "updated_at", SYNCED_HERE),
    ("interval_bodies", "updated_at", SYNCED_HERE),
    ("stream_bodies", "updated_at", SYNCED_HERE),
    ("athlete_profile", "updated_at", SYNCED_HERE),
    ("sport_settings", "updated_at", SYNCED_HERE),
    ("wellness", "updated_at", SYNCED_HERE),
    ("wellness_intervals", "updated_at", SYNCED_HERE),
    ("wellness_upstream", "updated_at", READ_HERE),
    ("calendar_event_bodies", "updated_at", SYNCED_HERE),
    ("curve_bodies", "updated_at", SYNCED_HERE),
    ("fit_file_status", "processed_at", SYNCED_HERE),
    ("activity_census", "census_at", STORED_HERE),
    ("settings", "updated_at", STORED_HERE),
    ("library_sources", "last_success_at", SOURCE_STATE),
    ("library_sources", "scheme", SIGNED_IN_HERE),
    ("settings", ROWS, GRANT_HERE),
    ("kept_lap_means", ROWS, REFILLED_BY_SYNC),
    ("processed_activities", "processed_at", DETECTED_HERE),
    ("lap_backfill_owed", ROWS, LAPS_OWED_HERE),
    ("evidence_cache", "cache", DETECTED_HERE),
    ("evidence_cache", "updated_at", DETECTED_HERE),
    ("evidence_clusters", ROWS, DETECTED_HERE),
    ("job_runs", "finished_at", DETECTED_HERE),
    ("job_runs", "handled", DETECTED_HERE),
    ("job_runs", "arrived", DETECTED_HERE),
    ("job_runs", ROWS, IMPORTED_HERE),
    ("job_run_log", ROWS, RAN_HERE),
    ("job_run_log", "added", RAN_HERE),
    ("job_run_log", "arrived", RAN_HERE),
    ("job_run_items", ROWS, RAN_HERE),
    ("job_run_log", "finished_at", RAN_HERE),
    ("job_run_log", "started_at", RAN_HERE),
    ("job_run_log", "phases", RAN_HERE),
    ("library_events", ROWS, RAN_HERE),
    ("remote_identity", ROWS, HANDSET),
    ("remote_spent", ROWS, HANDSET),
    ("strength_watch_link", ROWS, HANDSET),
    (
        "strength_watch_press",
        ROWS,
        "a press of a lift the library holds no session for stays behind",
    ),
    ("link_wakes", ROWS, HANDSET),
];

/// Rows that go with the rides intervals.icu does not hold though they name
/// none of them: the table, `ROWS`, and why. They are the design, and a line
/// that no longer occurs fails the test as one of `ALLOWED` does.
const GONE_WITH_THE_RIDES: &[Allowed] = &[
    (
        "activity_heatmap",
        ROWS,
        "a day of the calendar heatmap whose only rides are ones intervals.icu does not hold",
    ),
    (
        "route_group_sizes",
        ROWS,
        "the count of routes of one ride, which only the rides intervals.icu does not hold formed",
    ),
    (
        "route_catalogue_figures",
        ROWS,
        "the figures of a route which only the rides intervals.icu does not hold formed",
    ),
    (
        "route_counted_sports",
        ROWS,
        "the sports of a route which only the rides intervals.icu does not hold formed",
    ),
    (
        "sport_activity_counts",
        ROWS,
        "the count of a sport whose only rides are ones intervals.icu does not hold",
    ),
    (
        "sport_activity_counts",
        "n",
        "the count of a sport some of whose rides are ones intervals.icu does not hold",
    ),
];

/// Whether a value the library held names one of `lost`, as text or inside a
/// blob, so it goes with them.
fn names_one_of(value: &str, lost: &[String]) -> bool {
    lost.iter().any(|key| {
        let hex: String = key.bytes().map(|byte| format!("{byte:02x}")).collect();
        value.contains(key.as_str()) || value.contains(&hex)
    })
}

fn round_trip(replayed: &[Upstream]) {
    let _serial = crate::test_globals::serial_global_state();
    let source_dir = tempfile::tempdir().unwrap();
    let target_dir = tempfile::tempdir().unwrap();
    let upstream = upstream_activities();
    let server = intervals(&upstream, &upstream);
    let source_path = library(&server, source_dir.path());

    let lost = with_engine(|engine| rides_no_source_returns(&engine.db).unwrap());
    let mut only_here = vec![imported_key(), recorded_key()];
    only_here.sort();
    assert_eq!(
        lost, only_here,
        "the rides intervals.icu does not hold are the import and the recording"
    );
    let screen =
        with_engine(|engine| crate::persistence::screens::backup_screen_data(&engine.db).unwrap());
    assert_eq!(screen.rides_no_source_returns, 2);

    let unprotected = with_engine(|engine| {
        super::wellness_unprotected::wellness_unprotected(
            &engine.db,
            chrono::Local::now().date_naive(),
            cfg!(target_os = "ios"),
        )
        .unwrap()
    });
    assert!(
        !unprotected.is_empty(),
        "the library holds wellness days no source gives back"
    );
    let archive = back_up(source_dir.path());
    // A column stamped with the time of the write comes back different only
    // when the restore runs in a later second than the library was built.
    std::thread::sleep(std::time::Duration::from_millis(1_100));
    let replay = intervals(replayed, replayed);
    let restored_path = restore(&archive, &replay, target_dir.path());
    crate::persistence::clear_persistent_engine();

    let source = Connection::open(&source_path).unwrap();
    let restored = Connection::open(&restored_path).unwrap();
    every_kept_table_holds_a_row(&source);
    assert_eq!(
        rides_no_source_returns(&restored).unwrap(),
        Vec::<String>::new(),
        "a ride intervals.icu does not hold came back"
    );
    assert_eq!(
        shown_numbers(&restored),
        shown_numbers(&source),
        "a section or route is shown under another number"
    );

    let missing_wellness: Vec<(String, String)> = upstream_rows(&source)
        .difference(&upstream_rows(&restored))
        .cloned()
        .collect();
    let mut named: Vec<(String, String)> = Vec::new();
    for entry in &unprotected {
        let mut held: Vec<&(String, String)> = missing_wellness
            .iter()
            .filter(|(source, _)| *source == entry.source)
            .collect();
        held.sort_by(|a, b| a.1.cmp(&b.1));
        assert_eq!(
            held.len(),
            entry.days as usize,
            "the days of {} the restore lost are not the days the read named: {held:?}",
            entry.source
        );
        assert_eq!(
            held.first().map(|(_, date)| date.as_str()),
            Some(entry.oldest_date.as_str()),
            "the oldest day of {} the restore lost is not the one the read named",
            entry.source
        );
        named.extend(held.into_iter().cloned());
    }
    let unnamed: Vec<&(String, String)> = missing_wellness
        .iter()
        .filter(|row| !named.contains(row))
        .collect();
    assert!(
        unnamed.is_empty(),
        "wellness days the restore lost and the read did not name: {unnamed:?}"
    );

    let mut report = Vec::new();
    let mut found = BTreeSet::new();
    let mut gone_with_the_rides = 0;
    let mut census_read_again = 0;
    let mut calendar_indexed_again = 0;
    for difference in row_differences(&source, &restored, &|_| true) {
        // The upstream rows the read named are checked above; the shown day of a
        // date only one of them gave goes with it, whole when nothing else
        // held the day, and its upstream figures alone when the fold did.
        if matches!(
            difference.difference.table.as_str(),
            "wellness" | "wellness_upstream"
        ) && (difference.difference.column == ROWS || difference.difference.table == "wellness")
            && missing_wellness.iter().any(|(source, date)| {
                difference.line.contains(&format!("\"{date}\""))
                    && (difference.difference.table == "wellness"
                        || difference.line.contains(&format!("\"{source}\"")))
            })
        {
            continue;
        }
        // A count of each library's own group writes, so the two are equal or
        // not by how many each happened to make.
        if difference.difference.table == "route_line_layer"
            && difference.difference.column == "generation"
        {
            continue;
        }
        // When this device last read the athlete's whole intervals.icu list,
        // which the sync after the restore reads again; every other setting
        // value is held.
        if difference.difference.table == "settings"
            && difference.difference.column == "value"
            && difference
                .line
                .contains(super::activity::CENSUS_CHECKED_AT_PREFIX)
        {
            census_read_again += 1;
            continue;
        }
        // When this device last indexed the athlete's whole calendar, which
        // the sync after the restore indexes again.
        if difference.difference.table == "settings"
            && difference.difference.column == "value"
            && difference
                .line
                .contains(&format!("text \"{}\"", super::calendar_store::COVERAGE_KEY))
        {
            calendar_indexed_again += 1;
            continue;
        }
        if difference
            .held
            .iter()
            .any(|value| names_one_of(value, &lost))
        {
            gone_with_the_rides += 1;
            continue;
        }
        report.push(difference.line);
        found.insert(difference.difference);
    }
    assert!(
        gone_with_the_rides > 0,
        "no row went with the rides intervals.icu does not hold"
    );
    assert_eq!(
        census_read_again, 1,
        "the sync after the restore did not read the whole list again"
    );
    assert_eq!(
        calendar_indexed_again, 1,
        "the sync after the restore did not index the calendar again"
    );
    let allowed: BTreeSet<Difference> = ALLOWED
        .iter()
        .chain(GONE_WITH_THE_RIDES)
        .map(|(table, column, _)| Difference {
            table: (*table).to_string(),
            column: (*column).to_string(),
        })
        .collect();
    let unexplained: Vec<&Difference> = found.difference(&allowed).collect();
    let gone: Vec<&Difference> = allowed.difference(&found).collect();
    assert!(
        unexplained.is_empty() && gone.is_empty(),
        "came back different, and not allowed: {unexplained:#?}\n\
         allowed and no longer different, so the line goes: {gone:#?}\n\
         every difference:\n{}",
        report.join("\n")
    );
}

#[test]
fn a_metadata_backup_restored_and_synced_again_gives_back_the_same_library() {
    round_trip(&upstream_activities());
}
