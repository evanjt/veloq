//! Scenario: a ride that no connector can serve again, and one that can, are
//! packed from the same function, and a fresh library restores either from the
//! bytes alone.
//!
//! Expected behaviour: every ride packs its decoded rows, a ride with a kept
//! original also packs that file, the rows read back exactly as they were
//! stored, a restored ride is not owed by the next census pull unless its
//! version moved, a key already held is left as it is, and bytes this build
//! cannot read are refused by name.

use super::*;
use crate::net::types::ActivityCensusEntry;
use crate::persistence::PersistentEngine;
use crate::persistence::activities::pooled::census_owed_count;
use crate::persistence::codec;
use crate::persistence::export::FitSource;
use crate::persistence::originals::keep_original;
use crate::persistence::seal::pack::EntryKind;
use rusqlite::params;

const ATHLETE: &str = "i-athlete";

pub(in crate::persistence::seal) fn engine() -> PersistentEngine {
    PersistentEngine::in_memory().expect("in-memory engine")
}

/// An intervals.icu ride holding every kind of row a ride can have.
pub(in crate::persistence::seal) fn seed_synced_ride(
    engine: &PersistentEngine,
    key: &str,
    sync_date: &str,
) {
    let db = &engine.db;
    db.execute(
        "INSERT INTO activities
            (id, sport_type, min_lat, max_lat, min_lng, max_lng,
             created_at, start_date, name, distance_meters, duration_secs)
         VALUES (?1, 'Ride', 46.2, 46.3, 7.3, 7.4, 1700000000, 1699950000,
                 'Lake loop', 42100.5, 5400)",
        params![key],
    )
    .unwrap();
    db.execute(
        "INSERT INTO activity_bodies (activity_id, date, raw)
         VALUES (?1, 1699950000, '{\"type\":\"Ride\",\"name\":\"Lake loop\"}')",
        params![key],
    )
    .unwrap();
    crate::persistence::ride_sources::link_intervals(db, key, key, 1_700_000_000).unwrap();
    let points: Vec<tracematch::GpsPoint> = (0..50)
        .map(|i| tracematch::GpsPoint::new(46.2 + f64::from(i) * 0.001, 7.35))
        .collect();
    db.execute(
        "INSERT INTO gps_tracks
            (activity_id, track_data, point_count, elevation_source,
             elevation_settled_version, elevation_state, elevation_attempts)
         VALUES (?1, ?2, 50, 2, 'v7', 1, 3)",
        params![key, codec::serialize_track_points(&points)],
    )
    .unwrap();
    db.execute(
        "INSERT INTO time_streams (activity_id, times, point_count) VALUES (?1, ?2, 50)",
        params![
            key,
            codec::serialize(&(0..50u32).collect::<Vec<_>>()).unwrap()
        ],
    )
    .unwrap();
    for (kind, scale) in [("heartrate", 1.0), ("watts", 1.0), ("altitude", 10.0)] {
        let samples: Vec<Option<f64>> = (0..50)
            .map(|i| (i % 7 != 0).then(|| 100.0 + f64::from(i)))
            .collect();
        db.execute(
            "INSERT INTO activity_streams (activity_id, kind, data, sample_count)
             VALUES (?1, ?2, ?3, 50)",
            params![key, kind, codec::encode_series(&samples, scale)],
        )
        .unwrap();
    }
    db.execute(
        "INSERT INTO interval_bodies (activity_id, raw) VALUES (?1, '[{\"type\":\"WORK\"}]')",
        params![key],
    )
    .unwrap();
    db.execute(
        "INSERT INTO activity_census
            (athlete_id, intervals_id, start_date_local, created, icu_sync_date,
             fetched_sync_date, has_latlng, has_series)
         VALUES (?1, ?2, '2023-11-14T08:00:00', '2023-11-14T10:00:00Z', ?3, ?3, 1, 1)",
        params![ATHLETE, key, sync_date],
    )
    .unwrap();
}

/// An imported ride: no connector id, no census row, a kept original.
pub(in crate::persistence::seal) fn seed_imported_ride(
    engine: &PersistentEngine,
    key: &str,
) -> Vec<u8> {
    let db = &engine.db;
    db.execute(
        "INSERT INTO activities
            (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date, name)
         VALUES (?1, 'Ride', 0, 0, 0, 0, 1699960000, 'Evening spin')",
        params![key],
    )
    .unwrap();
    db.execute(
        "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, 1699960000, '{}')",
        params![key],
    )
    .unwrap();
    db.execute(
        "INSERT OR REPLACE INTO ride_identity
            (activity_id, device_serial, created_unix, start_local, sport)
         VALUES (?1, 3922001234, 1699955555, 1699960000, 'Ride')",
        params![key],
    )
    .unwrap();
    let fit = crate::fit::recorded_ride_fit();
    keep_original(
        db,
        key,
        crate::persistence::SourceKind::Files,
        "fit",
        &fit,
        10,
    )
    .unwrap();
    fit
}

fn kinds(entries: &[(EntryKind, Vec<u8>)]) -> Vec<EntryKind> {
    entries.iter().map(|(kind, _)| *kind).collect()
}

fn rows_entry(entries: &[(EntryKind, Vec<u8>)]) -> &[u8] {
    &entries
        .iter()
        .find(|(kind, _)| *kind == EntryKind::StreamsBin)
        .expect("a rows entry")
        .1
}

pub(in crate::persistence::seal) fn census_owed(engine: &PersistentEngine) -> u32 {
    census_owed_count(&engine.db, ATHLETE, "2000-01-01", "2100-01-01").unwrap()
}

pub(in crate::persistence::seal) fn census_pull(
    engine: &mut PersistentEngine,
    key: &str,
    sync_date: &str,
) {
    engine
        .record_activity_census(
            ATHLETE,
            &[ActivityCensusEntry {
                id: key.to_string(),
                start_date_local: Some("2023-11-14T08:00:00".to_string()),
                created: Some("2023-11-14T10:00:00Z".to_string()),
                icu_sync_date: Some(sync_date.to_string()),
                has_latlng: true,
                has_series: true,
            }],
        )
        .unwrap();
}

fn count(engine: &PersistentEngine, table: &str) -> i64 {
    engine
        .db
        .query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))
        .unwrap()
}

#[test]
fn a_ride_with_no_original_packs_its_rows_and_a_ride_with_one_packs_both() {
    let engine = engine();
    seed_synced_ride(&engine, "i100", "2023-11-14T10:05:00Z");
    let fit = seed_imported_ride(&engine, "src-imp-1");

    let synced = packed_entries(&engine.db, "i100").unwrap();
    assert_eq!(
        kinds(&synced),
        vec![EntryKind::StreamsBin, EntryKind::ActivityFit]
    );

    let imported = packed_entries(&engine.db, "src-imp-1").unwrap();
    assert_eq!(
        kinds(&imported),
        vec![EntryKind::OriginalFit, EntryKind::StreamsBin]
    );
    assert_eq!(imported[0].1, fit);

    assert_eq!(packed_entries(&engine.db, "i-unknown").unwrap().len(), 0);
}

fn fit_entry(entries: &[(EntryKind, Vec<u8>)]) -> &[u8] {
    &entries
        .iter()
        .find(|(kind, _)| *kind == EntryKind::ActivityFit)
        .expect("a standard file entry")
        .1
}

#[test]
fn the_standard_file_decodes_to_the_rides_points_and_start() {
    let engine = engine();
    seed_synced_ride(&engine, "i100", "2023-11-14T10:05:00Z");
    let entries = packed_entries(&engine.db, "i100").unwrap();

    let activity = crate::fit::parse_fit_activity(fit_entry(&entries)).unwrap();

    assert_eq!(activity.samples.len(), 50);
    assert_eq!(activity.start_unix, 1_699_950_000);
    let first = activity.samples[0].position.expect("a fix");
    assert!((first.0 - 46.2).abs() < 1e-5 && (first.1 - 7.35).abs() < 1e-5);
    assert_eq!(activity.samples[1].heart_rate, Some(101.0));
    assert_eq!(activity.samples[49].timestamp - activity.start_unix, 49);
}

/// Scenario: the ride's body names its UTC start and its wall-clock start two
/// hours apart. Expected behaviour: the file's start is the UTC instant, not
/// the stored wall clock.
#[test]
fn the_standard_file_starts_at_the_utc_instant_when_the_body_names_the_offset() {
    let engine = engine();
    seed_synced_ride(&engine, "i101", "2023-11-14T10:05:00Z");
    engine
        .db
        .execute(
            "UPDATE activity_bodies SET raw = ?1 WHERE activity_id = 'i101'",
            params![
                r#"{"type":"Ride","start_date":"2023-11-14T06:00:00Z","start_date_local":"2023-11-14T08:00:00"}"#
            ],
        )
        .unwrap();
    let wall_clock = 1_699_950_000;
    let entries = packed_entries(&engine.db, "i101").unwrap();

    let activity = crate::fit::parse_fit_activity(fit_entry(&entries)).unwrap();

    assert_eq!(activity.start_unix, wall_clock - 7_200);
}

#[test]
fn the_standard_file_keeps_the_stored_start_when_the_body_names_no_offset() {
    let engine = engine();
    seed_synced_ride(&engine, "i102", "2023-11-14T10:05:00Z");
    engine
        .db
        .execute(
            "UPDATE activity_bodies SET raw = ?1 WHERE activity_id = 'i102'",
            params![r#"{"type":"Ride","start_date":"not a date"}"#],
        )
        .unwrap();
    let entries = packed_entries(&engine.db, "i102").unwrap();

    let activity = crate::fit::parse_fit_activity(fit_entry(&entries)).unwrap();

    assert_eq!(activity.start_unix, 1_699_950_000);
}

#[test]
fn a_ride_with_no_points_and_no_time_packs_no_standard_file() {
    let engine = engine();
    seed_synced_ride(&engine, "i100", "2023-11-14T10:05:00Z");
    for table in ["gps_tracks", "time_streams", "activity_streams"] {
        engine
            .db
            .execute(&format!("DELETE FROM {table}"), [])
            .unwrap();
    }

    let entries = packed_entries(&engine.db, "i100").unwrap();

    assert_eq!(kinds(&entries), vec![EntryKind::StreamsBin]);
}

/// Scenario: a ride's track is downloaded but its time stream and sample series were never
/// fetched, which the sync does in a later step. Expected behaviour: no standard file is
/// written, because the times it would carry are not known, and the pack holds the rows alone.
#[test]
fn a_track_with_no_times_packs_no_standard_file() {
    let engine = engine();
    seed_synced_ride(&engine, "i100", "2023-11-14T10:05:00Z");
    drop_times(&engine, "i100");

    let entries = packed_entries(&engine.db, "i100").unwrap();

    assert_eq!(kinds(&entries), vec![EntryKind::StreamsBin]);
    assert!(
        crate::persistence::seal::ride_bytes::activity_recording_of(&engine.db, "i100")
            .unwrap()
            .is_none()
    );
}

/// Scenario: a ride's track has no stored time stream, but its activity series holds a time
/// series of one entry per point. Expected behaviour: the recording takes the times the series
/// holds, and does not number the points one second apart.
#[test]
fn a_track_with_no_time_stream_takes_the_time_series_when_it_matches() {
    let engine = engine();
    seed_synced_ride(&engine, "i100", "2023-11-14T10:05:00Z");
    engine
        .db
        .execute(
            "DELETE FROM time_streams WHERE activity_id = ?1",
            params!["i100"],
        )
        .unwrap();
    let times: Vec<Option<f64>> = (0..50).map(|i| Some(f64::from(i) * 2.0)).collect();
    engine
        .db
        .execute(
            "INSERT INTO activity_streams (activity_id, kind, data, sample_count)
             VALUES (?1, 'time', ?2, 50)",
            params!["i100", codec::encode_series(&times, 1.0)],
        )
        .unwrap();

    let recording = crate::persistence::seal::ride_bytes::activity_recording_of(&engine.db, "i100")
        .unwrap()
        .expect("the time series gives the recording its times");

    let expected: Vec<f64> = times.iter().map(|t| t.unwrap()).collect();
    assert_eq!(recording.streams.time, expected);
}

#[test]
fn the_rows_read_back_exactly_as_they_were_stored() {
    let engine = engine();
    seed_synced_ride(&engine, "i100", "2023-11-14T10:05:00Z");
    let entries = packed_entries(&engine.db, "i100").unwrap();

    let ride = unpack_rows(rows_entry(&entries)).unwrap();

    assert_eq!(ride.key, "i100");
    let activity = ride.activity.as_ref().expect("activities row");
    assert_eq!(activity.name.as_deref(), Some("Lake loop"));
    assert_eq!(activity.intervals_id.as_deref(), Some("i100"));
    let stored_track: Vec<u8> = engine
        .db
        .query_row(
            "SELECT track_data FROM gps_tracks WHERE activity_id = 'i100'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    let track = ride.track.as_ref().expect("gps_tracks row");
    assert_eq!(track.track_data, stored_track);
    assert_eq!(
        (
            track.elevation_source,
            track.elevation_state,
            track.elevation_attempts
        ),
        (2, 1, 3)
    );
    assert_eq!(track.elevation_settled_version.as_deref(), Some("v7"));
    let kinds: Vec<&str> = ride.streams.iter().map(|s| s.kind.as_str()).collect();
    assert_eq!(kinds, vec!["altitude", "heartrate", "watts"]);
    assert_eq!(ride.interval_body.as_deref(), Some("[{\"type\":\"WORK\"}]"));
    let census = ride.census.as_ref().expect("census row");
    assert_eq!(census.athlete_id, ATHLETE);
    assert_eq!(
        census.icu_sync_date.as_deref(),
        Some("2023-11-14T10:05:00Z")
    );

    // Packing the same rows again gives the same bytes.
    assert_eq!(packed_entries(&engine.db, "i100").unwrap(), entries);
}

#[test]
fn a_restored_ride_equals_the_ride_that_was_packed() {
    let source = engine();
    seed_synced_ride(&source, "i100", "2023-11-14T10:05:00Z");
    seed_imported_ride(&source, "src-imp-1");

    let target = engine();
    for key in ["i100", "src-imp-1"] {
        let entries = packed_entries(&source.db, key).unwrap();
        let ride = unpack_rows(rows_entry(&entries)).unwrap();
        assert!(store_packed_ride(&target.db, &ride).unwrap());
    }

    for key in ["i100", "src-imp-1"] {
        let packed = packed_entries(&source.db, key).unwrap();
        let restored = packed_entries(&target.db, key).unwrap();
        assert_eq!(rows_entry(&restored), rows_entry(&packed), "{key}");
    }
    // A key is never re-minted.
    assert_eq!(count(&target, "activities"), 2);
    assert_eq!(count(&target, "gps_tracks"), 1);
    assert_eq!(count(&target, "activity_streams"), 3);
    // The imported ride's file is not part of the rows.
    assert_eq!(count(&target, "ride_originals"), 0);
}

#[test]
fn a_restored_ride_is_owed_by_a_census_pull_only_when_its_version_moved() {
    let source = engine();
    seed_synced_ride(&source, "i100", "2023-11-14T10:05:00Z");
    let entries = packed_entries(&source.db, "i100").unwrap();
    let ride = unpack_rows(rows_entry(&entries)).unwrap();

    let mut target = engine();
    assert!(store_packed_ride(&target.db, &ride).unwrap());
    assert_eq!(census_owed(&target), 0);

    census_pull(&mut target, "i100", "2023-11-14T10:05:00Z");
    assert_eq!(census_owed(&target), 0);

    census_pull(&mut target, "i100", "2023-11-15T09:00:00Z");
    assert_eq!(census_owed(&target), 1);
}

#[test]
fn a_restored_ride_that_names_no_version_is_not_owed_until_one_appears() {
    let source = engine();
    seed_synced_ride(&source, "i100", "2023-11-14T10:05:00Z");
    source
        .db
        .execute(
            "UPDATE activity_census SET icu_sync_date = NULL, fetched_sync_date = NULL
             WHERE intervals_id = 'i100'",
            [],
        )
        .unwrap();
    let entries = packed_entries(&source.db, "i100").unwrap();
    let ride = unpack_rows(rows_entry(&entries)).unwrap();

    let mut target = engine();
    assert!(store_packed_ride(&target.db, &ride).unwrap());
    assert_eq!(census_owed(&target), 0);

    census_pull(&mut target, "i100", "2023-11-15T09:00:00Z");
    assert_eq!(census_owed(&target), 1);
}

#[test]
fn a_census_row_a_pull_wrote_first_is_marked_fetched_only_for_the_same_version() {
    let source = engine();
    seed_synced_ride(&source, "i100", "2023-11-14T10:05:00Z");
    let entries = packed_entries(&source.db, "i100").unwrap();
    let ride = unpack_rows(rows_entry(&entries)).unwrap();

    let mut same = engine();
    census_pull(&mut same, "i100", "2023-11-14T10:05:00Z");
    assert_eq!(census_owed(&same), 1);
    assert!(store_packed_ride(&same.db, &ride).unwrap());
    assert_eq!(census_owed(&same), 0);

    let mut moved = engine();
    census_pull(&mut moved, "i100", "2023-11-15T09:00:00Z");
    assert!(store_packed_ride(&moved.db, &ride).unwrap());
    assert_eq!(census_owed(&moved), 1);
}

#[test]
fn storing_a_ride_twice_stores_one_and_leaves_the_held_one_alone() {
    let source = engine();
    seed_synced_ride(&source, "i100", "2023-11-14T10:05:00Z");
    let entries = packed_entries(&source.db, "i100").unwrap();
    let ride = unpack_rows(rows_entry(&entries)).unwrap();

    let target = engine();
    assert!(store_packed_ride(&target.db, &ride).unwrap());
    target
        .db
        .execute(
            "UPDATE activities SET name = 'Renamed' WHERE id = 'i100'",
            [],
        )
        .unwrap();
    assert!(!store_packed_ride(&target.db, &ride).unwrap());

    assert_eq!(count(&target, "activities"), 1);
    assert_eq!(count(&target, "activity_bodies"), 1);
    assert_eq!(count(&target, "activity_streams"), 3);
    assert_eq!(count(&target, "activity_census"), 1);
    let name: String = target
        .db
        .query_row("SELECT name FROM activities WHERE id = 'i100'", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(name, "Renamed");
}

#[test]
fn a_ride_held_under_the_same_intervals_id_is_not_stored_a_second_time() {
    let source = engine();
    seed_synced_ride(&source, "i100", "2023-11-14T10:05:00Z");
    let entries = packed_entries(&source.db, "i100").unwrap();
    let mut ride = unpack_rows(rows_entry(&entries)).unwrap();

    let target = engine();
    seed_synced_ride(&target, "i100", "2023-11-14T10:05:00Z");
    ride.key = "src-other".to_string();
    assert!(!store_packed_ride(&target.db, &ride).unwrap());
    assert_eq!(count(&target, "activities"), 1);
}

#[test]
fn a_ride_with_no_track_series_or_census_row_round_trips() {
    let source = engine();
    source
        .db
        .execute(
            "INSERT INTO activity_bodies (activity_id, date, raw) VALUES ('i7', 1699950000, '{}')",
            [],
        )
        .unwrap();
    let entries = packed_entries(&source.db, "i7").unwrap();
    let ride = unpack_rows(rows_entry(&entries)).unwrap();
    assert!(ride.activity.is_none() && ride.track.is_none() && ride.census.is_none());
    assert_eq!(ride.streams.len(), 0);

    let target = engine();
    assert!(store_packed_ride(&target.db, &ride).unwrap());
    assert_eq!(count(&target, "activity_bodies"), 1);
    assert_eq!(count(&target, "activities"), 0);
}

#[test]
fn bytes_this_build_cannot_read_are_refused_by_name() {
    let source = engine();
    seed_synced_ride(&source, "i100", "2023-11-14T10:05:00Z");
    let entries = packed_entries(&source.db, "i100").unwrap();
    let bytes = rows_entry(&entries);

    let inflated = inflate_rows(bytes).unwrap();
    assert_eq!(inflated[0], ROWS_FORMAT_VERSION);

    let mut newer = inflated.clone();
    newer[0] = ROWS_FORMAT_VERSION + 1;
    let err = unpack_rows(&deflate_rows(&newer).unwrap()).unwrap_err();
    assert_eq!(err, RowsError::NewerVersion(ROWS_FORMAT_VERSION + 1));

    let mut zero = inflated.clone();
    zero[0] = 0;
    assert_eq!(
        unpack_rows(&deflate_rows(&zero).unwrap()).unwrap_err(),
        RowsError::UnsupportedVersion(0)
    );

    assert!(matches!(
        unpack_rows(&bytes[..bytes.len() / 2]),
        Err(RowsError::Damaged(_))
    ));
    assert!(matches!(unpack_rows(&[]), Err(RowsError::Damaged(_))));
    let mut trailing = inflated;
    trailing.extend_from_slice(&[1, 2, 3]);
    assert!(matches!(
        unpack_rows(&deflate_rows(&trailing).unwrap()),
        Err(RowsError::Damaged(_))
    ));
}

fn export_privacy(engine: &PersistentEngine, lat: f64, lng: f64, radius_m: f64) {
    use crate::persistence::settings_keys as keys;
    for (key, value) in [
        (keys::EXPORT_HOME_LAT, lat),
        (keys::EXPORT_HOME_LNG, lng),
        (keys::EXPORT_PRIVACY_RADIUS_M, radius_m),
    ] {
        engine.set_setting(key, &value.to_string()).unwrap();
    }
}

/// Answers the export privacy question with no zone, so the export trims nothing.
fn answer_no_privacy_zone(engine: &PersistentEngine) {
    engine
        .set_setting(
            crate::persistence::settings_keys::EXPORT_PRIVACY_RADIUS_M,
            "0",
        )
        .unwrap();
}

fn exported_fit(engine: &PersistentEngine, key: &str) -> crate::persistence::export::ActivityFit {
    crate::persistence::export::activity_fit_file_from(&engine.db, key).unwrap()
}

fn export_zone_seed(engine: &PersistentEngine, seed: u64) {
    engine
        .set_setting(
            crate::persistence::settings_keys::EXPORT_ZONE_SEED,
            &seed.to_string(),
        )
        .unwrap();
}

fn exported_pair(
    engine: &PersistentEngine,
) -> (
    veloq_import::fit::FitActivity,
    crate::persistence::export::GpxFile,
) {
    let crate::persistence::export::ActivityFit::Ready(file) = exported_fit(engine, "i100") else {
        panic!("the trim leaves a track");
    };
    let gpx = crate::persistence::export::activity_gpx_file_from(&engine.db, "i100").unwrap();
    let crate::persistence::export::ActivityGpx::Ready(gpx) = gpx else {
        panic!("the trim leaves a track");
    };
    (crate::fit::parse_fit_activity(&file.content).unwrap(), gpx)
}

/// Gives a seeded ride a body that names its moving time and a distance series
/// that stands still from the twentieth to the thirtieth second.
fn seed_stopped_ride(engine: &PersistentEngine, key: &str, moving_time: f64) {
    engine
        .db
        .execute(
            "UPDATE activity_bodies SET raw = ?2 WHERE activity_id = ?1",
            params![
                key,
                format!("{{\"type\":\"Ride\",\"moving_time\":{moving_time}}}")
            ],
        )
        .unwrap();
    let distance: Vec<Option<f64>> = (0..50u32)
        .map(|i| {
            Some(match i {
                0..=20 => f64::from(i) * 5.0,
                21..=30 => 100.0,
                _ => 100.0 + f64::from(i - 30) * 5.0,
            })
        })
        .collect();
    engine
        .db
        .execute(
            "INSERT INTO activity_streams (activity_id, kind, data, sample_count)
             VALUES (?1, 'distance', ?2, 50)",
            params![key, codec::encode_series(&distance, 1.0)],
        )
        .unwrap();
}

fn exported_activity(engine: &PersistentEngine, key: &str) -> veloq_import::fit::FitActivity {
    let crate::persistence::export::ActivityFit::Ready(file) = exported_fit(engine, key) else {
        panic!("the ride exports a file");
    };
    crate::fit::parse_fit_activity(&file.content).unwrap()
}

#[test]
fn a_rebuilt_file_times_the_ride_by_the_moving_time_its_body_holds() {
    let engine = engine();
    seed_synced_ride(&engine, "i100", "2023-11-14T10:05:00Z");
    seed_stopped_ride(&engine, "i100", 40.0);
    answer_no_privacy_zone(&engine);

    let activity = exported_activity(&engine, "i100");

    assert_eq!(activity.totals.moving_secs, Some(40.0));
    assert_eq!(activity.totals.elapsed_secs, Some(49.0));
}

#[test]
fn a_moving_time_longer_than_the_clock_is_held_to_the_clock() {
    let engine = engine();
    seed_synced_ride(&engine, "i100", "2023-11-14T10:05:00Z");
    seed_stopped_ride(&engine, "i100", 500.0);
    answer_no_privacy_zone(&engine);

    let activity = exported_activity(&engine, "i100");

    assert_eq!(activity.totals.moving_secs, Some(49.0));
}

#[test]
fn a_cut_file_times_the_samples_it_keeps_and_not_the_whole_ride() {
    let engine = engine();
    seed_synced_ride(&engine, "i100", "2023-11-14T10:05:00Z");
    seed_stopped_ride(&engine, "i100", 40.0);
    export_privacy(&engine, 46.2, 7.35, 150.0);
    export_zone_seed(&engine, 1);

    let activity = exported_activity(&engine, "i100");

    // 47 s kept, of which the ten-second stop is not moving.
    assert_eq!(activity.totals.elapsed_secs, Some(47.0));
    assert_eq!(activity.totals.moving_secs, Some(37.0));
}

#[test]
fn a_cut_file_with_nothing_to_measure_writes_no_timer() {
    let engine = engine();
    seed_synced_ride(&engine, "i100", "2023-11-14T10:05:00Z");
    export_privacy(&engine, 46.2, 7.35, 150.0);
    export_zone_seed(&engine, 1);

    let activity = exported_activity(&engine, "i100");

    assert_eq!(activity.totals.moving_secs, None);
}

#[test]
fn the_exported_file_is_cut_where_the_gpx_is_cut_by_the_privacy_trim() {
    let engine = engine();
    seed_synced_ride(&engine, "i100", "2023-11-14T10:05:00Z");
    export_privacy(&engine, 46.2, 7.35, 150.0);
    export_zone_seed(&engine, 1);

    let (activity, gpx) = exported_pair(&engine);

    assert_eq!(
        activity.samples.len(),
        gpx.content.matches("<trkpt").count()
    );
    assert_eq!(activity.samples.len(), 48);
    assert_eq!(activity.start_unix, 1_699_950_002);
    assert_eq!(activity.samples[0].timestamp, activity.start_unix);
    let first = activity.samples[0].position.expect("a fix");
    assert!((first.0 - 46.202).abs() < 1e-5);
    assert_eq!(activity.samples[47].timestamp - activity.start_unix, 47);
}

/// The zone's seed is random on purpose, so whatever it draws, the FIT and
/// the GPX keep the same points and none lies inside the radius.
#[test]
fn whatever_the_zone_draws_the_fit_and_the_gpx_agree_and_keep_nothing_inside_the_radius() {
    for seed in 0..40u64 {
        let engine = engine();
        seed_synced_ride(&engine, "i100", "2023-11-14T10:05:00Z");
        export_privacy(&engine, 46.2, 7.35, 150.0);
        export_zone_seed(&engine, seed);

        let (activity, gpx) = exported_pair(&engine);

        assert_eq!(
            activity.samples.len(),
            gpx.content.matches("<trkpt").count(),
            "seed {seed}"
        );
        for point in activity.samples.iter().filter_map(|s| s.position) {
            assert!(
                crate::persistence::haversine_distance_meters(point.0, point.1, 46.2, 7.35) > 150.0,
                "seed {seed}"
            );
        }
    }
}

/// Scenario: a ride keeps its original FIT file. Expected behaviour: the export is that file's
/// bytes unless the privacy trim cuts the track, and then it is the trimmed rebuilt file.
fn seed_kept_original(engine: &PersistentEngine, key: &str, format: &str, bytes: &[u8]) {
    crate::persistence::originals::keep_original(
        &engine.db,
        key,
        crate::persistence::SourceKind::Files,
        format,
        bytes,
        10,
    )
    .unwrap();
}

#[test]
fn a_privacy_zone_over_the_track_exports_the_trimmed_rebuilt_file_not_the_original() {
    let engine = engine();
    seed_synced_ride(&engine, "i100", "2023-11-14T10:05:00Z");
    let original = crate::fit::recorded_ride_fit();
    seed_kept_original(&engine, "i100", "fit", &original);
    export_privacy(&engine, 46.2, 7.35, 150.0);

    let crate::persistence::export::ActivityFit::Ready(file) = exported_fit(&engine, "i100") else {
        panic!("the trim leaves a track");
    };

    assert_ne!(file.content, original);
    let activity = crate::fit::parse_fit_activity(&file.content).unwrap();
    assert!(activity.samples.len() >= 2);
    for sample in activity.samples.iter().filter_map(|s| s.position) {
        assert!(
            crate::persistence::haversine_distance_meters(sample.0, sample.1, 46.2, 7.35) > 150.0
        );
    }
}

/// A FIT file that follows the seeded ride north and then runs on for a further 5 km to
/// 46.2545, which is where the tests put home.
fn original_running_on_to_home() -> Vec<u8> {
    let points = 55usize;
    crate::fit::recording::FfiRecordingFit {
        activity_type: "Ride".to_string(),
        start_unix_millis: 1_699_950_000_000.0,
        streams: crate::fit::recording::FfiRecordingStreams {
            time: (0..points).map(|i| i as f64).collect(),
            latitude: (0..points).map(|i| 46.2 + i as f64 * 0.001).collect(),
            longitude: vec![7.35; points],
            ..Default::default()
        },
        laps: Vec::new(),
        paused_seconds: 0.0,
    }
    .to_fit()
}

fn positions_within(file: &[u8], home: (f64, f64), metres: f64) -> usize {
    crate::fit::parse_fit_activity(file)
        .unwrap()
        .samples
        .iter()
        .filter_map(|s| s.position)
        .filter(|p| {
            crate::persistence::haversine_distance_meters(p.0, p.1, home.0, home.1) <= metres
        })
        .count()
}

/// Scenario: home is set with a 150 m radius, the stored track stops short of it, and the kept
/// original from another source runs on to the door. Expected behaviour: the stored rows are
/// not cut, yet the exported file holds no position inside the radius.
#[test]
fn a_kept_original_that_runs_further_than_the_stored_track_is_not_handed_out_into_the_zone() {
    let engine = engine();
    seed_synced_ride(&engine, "i100", "2023-11-14T10:05:00Z");
    let original = original_running_on_to_home();
    seed_kept_original(&engine, "i100", "fit", &original);
    export_privacy(&engine, 46.2545, 7.35, 150.0);
    export_zone_seed(&engine, 1);
    assert!(positions_within(&original, (46.2545, 7.35), 150.0) > 0);

    let crate::persistence::export::ActivityFit::Ready(file) = exported_fit(&engine, "i100") else {
        panic!("the stored rows leave a track");
    };

    assert_ne!(file.content, original);
    assert_eq!(positions_within(&file.content, (46.2545, 7.35), 150.0), 0);
}

/// Scenario: the same original beside rows that hold times and no position at all.
/// Expected behaviour: the original is judged on its own positions, so the file handed out is
/// the rebuilt one and holds none inside the radius.
#[test]
fn a_kept_original_beside_rows_with_no_position_is_judged_on_its_own() {
    let engine = engine();
    seed_synced_ride(&engine, "i100", "2023-11-14T10:05:00Z");
    engine
        .db
        .execute("DELETE FROM gps_tracks WHERE activity_id = 'i100'", [])
        .unwrap();
    let original = original_running_on_to_home();
    seed_kept_original(&engine, "i100", "fit", &original);
    export_privacy(&engine, 46.2545, 7.35, 150.0);
    export_zone_seed(&engine, 1);

    let crate::persistence::export::ActivityFit::Ready(file) = exported_fit(&engine, "i100") else {
        panic!("the rows still make a file");
    };

    assert_ne!(file.content, original);
    assert_eq!(positions_within(&file.content, (46.2545, 7.35), 150.0), 0);
}

/// Scenario: a kept original holds a user profile, zones and the watch's serial number, and no
/// home is set. Expected behaviour: the shared file keeps the activity and holds none of them.
#[test]
fn a_shared_fit_carries_no_profile_zones_or_serial_number() {
    use veloq_import::fit_raw::{Message, RawFit};
    let engine = engine();
    seed_synced_ride(&engine, "i100", "2023-11-14T10:05:00Z");
    let original = veloq_import::testkit::personal_fit();
    seed_kept_original(&engine, "i100", "fit", &original);
    engine
        .set_setting(
            crate::persistence::settings_keys::EXPORT_PRIVACY_RADIUS_M,
            "0",
        )
        .unwrap();

    let crate::persistence::export::ActivityFit::Ready(file) = exported_fit(&engine, "i100") else {
        panic!("the ride has a file");
    };

    let before = crate::fit::parse_fit_activity(&original).unwrap();
    let after = crate::fit::parse_fit_activity(&file.content).unwrap();
    assert_eq!(after.samples.len(), before.samples.len());
    assert_eq!(after.laps.len(), before.laps.len());
    let shared = RawFit::tokenise(&file.content);
    assert!(shared.tail.is_empty());
    let globals: Vec<u16> = shared
        .segments
        .iter()
        .flat_map(|s| &s.messages)
        .filter_map(|m| match m {
            Message::Definition(d) => Some(d.global),
            Message::Data(_) => None,
        })
        .collect();
    assert!(
        !globals.contains(&3) && !globals.contains(&7),
        "{globals:?}"
    );
    let serial = veloq_import::testkit::PERSONAL_FIT_SERIAL.to_le_bytes();
    assert!(!file.content.windows(4).any(|w| w == serial));
    assert_eq!(
        crate::fit::parse_fit_activity(&file.content)
            .unwrap()
            .serial_number,
        None
    );
}

/// Scenario: a kept original holds a user profile, zones and the watch's serial number, and the
/// athlete asks for the original by name.
///
/// Expected behaviour: the file is the kept bytes exactly, which the shared file is not; a ride
/// with no kept FIT original has none to give.
#[test]
fn the_original_is_the_kept_bytes_and_the_shared_file_is_not() {
    let engine = engine();
    seed_synced_ride(&engine, "i100", "2023-11-14T10:05:00Z");
    let original = veloq_import::testkit::personal_fit();
    seed_kept_original(&engine, "i100", "fit", &original);

    let kept = crate::persistence::export::activity_original_fit_from(&engine.db, "i100").unwrap();
    let crate::persistence::export::ActivityFit::Ready(shared) = exported_fit(&engine, "i100")
    else {
        panic!("the ride has a file");
    };

    assert_eq!(kept.expect("a kept original").content, original);
    assert_ne!(shared.content, original);

    seed_synced_ride(&engine, "i200", "2023-11-14T11:05:00Z");
    assert!(
        crate::persistence::export::activity_original_fit_from(&engine.db, "i200")
            .unwrap()
            .is_none()
    );
    seed_kept_original(&engine, "i200", "gpx", b"<gpx/>");
    assert!(
        crate::persistence::export::activity_original_fit_from(&engine.db, "i200")
            .unwrap()
            .is_none()
    );
    assert!(
        crate::persistence::export::activity_original_fit_from(&engine.db, "i-unknown")
            .unwrap()
            .is_none()
    );
}

#[test]
fn a_trim_that_covers_the_whole_track_leaves_no_file() {
    let engine = engine();
    seed_synced_ride(&engine, "i100", "2023-11-14T10:05:00Z");
    export_privacy(&engine, 46.225, 7.35, 50_000.0);

    assert!(matches!(
        exported_fit(&engine, "i100"),
        crate::persistence::export::ActivityFit::TrimmedAway
    ));
}

#[test]
fn a_ride_with_no_rows_exports_no_file() {
    let engine = engine();
    seed_synced_ride(&engine, "i100", "2023-11-14T10:05:00Z");
    for table in ["gps_tracks", "time_streams", "activity_streams"] {
        engine
            .db
            .execute(&format!("DELETE FROM {table}"), [])
            .unwrap();
    }

    assert!(matches!(
        exported_fit(&engine, "i100"),
        crate::persistence::export::ActivityFit::NoRows
    ));
    assert!(matches!(
        exported_fit(&engine, "i-unknown"),
        crate::persistence::export::ActivityFit::NoRows
    ));
}

/// Removes a ride's stored time stream and sample series, and keeps its track.
fn drop_times(engine: &PersistentEngine, key: &str) {
    for table in ["time_streams", "activity_streams"] {
        engine
            .db
            .execute(
                &format!("DELETE FROM {table} WHERE activity_id = ?1"),
                params![key],
            )
            .unwrap();
    }
}

/// Scenario: a ride's track has no stored times and it keeps no original. Expected behaviour: no
/// file, and the outcome says the times are not downloaded yet rather than that there are no
/// samples.
#[test]
fn a_track_with_no_times_exports_no_file_and_says_why() {
    let engine = engine();
    seed_synced_ride(&engine, "i100", "2023-11-14T10:05:00Z");
    drop_times(&engine, "i100");

    assert!(matches!(
        exported_fit(&engine, "i100"),
        crate::persistence::export::ActivityFit::NoTimes
    ));
    assert!(
        crate::persistence::export::activity_export_sources(&engine.db, "i100").track_without_times
    );
}

/// Scenario: a ride's track has no stored times and the device's own FIT file is kept. Expected
/// behaviour: the kept file is still what the export hands out, since it carries its own times.
#[test]
fn a_kept_fit_file_is_offered_when_the_track_has_no_times() {
    let engine = engine();
    seed_synced_ride(&engine, "i100", "2023-11-14T10:05:00Z");
    drop_times(&engine, "i100");
    seed_kept_original(&engine, "i100", "fit", &crate::fit::recorded_ride_fit());
    answer_no_privacy_zone(&engine);

    assert!(matches!(
        exported_fit(&engine, "i100"),
        crate::persistence::export::ActivityFit::Ready(_)
    ));
    assert_eq!(fit_source(&engine, "i100"), Some(FitSource::Kept));
}

/// Scenario: as above, and the athlete has a privacy zone around the start of the track. Expected
/// behaviour: the trim cannot be judged without the times, so the kept file is withheld rather
/// than handed out untrimmed, and the outcome says the times are not downloaded yet.
#[test]
fn a_kept_fit_file_is_withheld_under_a_privacy_zone_when_the_track_has_no_times() {
    let engine = engine();
    seed_synced_ride(&engine, "i100", "2023-11-14T10:05:00Z");
    drop_times(&engine, "i100");
    seed_kept_original(&engine, "i100", "fit", &crate::fit::recorded_ride_fit());
    export_privacy(&engine, 46.2, 7.35, 250.0);

    assert!(matches!(
        exported_fit(&engine, "i100"),
        crate::persistence::export::ActivityFit::NoTimes
    ));
    assert_eq!(fit_source(&engine, "i100"), None);
}

/// The body of a trainer ride with no track, as the library saves one: a VirtualRide with
/// its wall-clock start two hours after its UTC start.
fn untracked_body(key: &str) -> crate::FfiActivityBody {
    crate::FfiActivityBody {
        activity_id: key.into(),
        date: 1_699_950_000.0,
        raw: r#"{"type":"VirtualRide","start_date":"2023-11-14T06:00:00Z","start_date_local":"2023-11-14T08:00:00"}"#.into(),
    }
}

/// A trainer ride with no track, as the library stores one: its body and metrics and its series
/// in the activity streams, and no `activities` row, which is written only with a track.
fn seed_untracked_ride(engine: &mut PersistentEngine, key: &str) {
    engine
        .save_provisional_activity(key, Vec::new(), &untracked_body(key))
        .unwrap();
    let time: Vec<Option<f64>> = (0..50).map(|i| Some(f64::from(i))).collect();
    let heart_rate: Vec<Option<f64>> = (0..50).map(|i| Some(100.0 + f64::from(i))).collect();
    let watts: Vec<Option<f64>> = (0..50).map(|i| Some(200.0 + f64::from(i))).collect();
    for (kind, samples) in [("time", time), ("heartrate", heart_rate), ("watts", watts)] {
        engine
            .db
            .execute(
                "INSERT INTO activity_streams (activity_id, kind, data, sample_count)
                 VALUES (?1, ?2, ?3, 50)",
                params![key, kind, codec::encode_series(&samples, 1.0)],
            )
            .unwrap();
    }
}

/// Scenario: a trainer ride with samples and no track, as the library stores one.
///
/// Expected behaviour: the export sources and the activity screen read say FIT is writable and
/// GPX is not, and the FIT export agrees by answering a file.
#[test]
fn a_ride_with_samples_and_no_track_offers_fit_and_not_gpx() {
    let mut engine = engine();
    seed_untracked_ride(&mut engine, "i100");

    let sources = crate::persistence::export::activity_export_sources(&engine.db, "i100");
    assert!(!sources.has_gps_track);
    assert!(sources.has_samples);
    let detail = crate::persistence::screens::pooled::activity_detail_data(&engine.db, "i100", 2);
    assert!(detail.has_samples);
    assert!(matches!(
        exported_fit(&engine, "i100"),
        crate::persistence::export::ActivityFit::Ready(_)
    ));
}

/// Scenario: a trainer ride with samples and no track, as the library stores one.
///
/// Expected behaviour: the pack's standard file is a VirtualRide that starts at the UTC instant
/// the body names, not at its wall-clock start, and carries the stored heart rate and power.
#[test]
fn an_untracked_ride_packs_a_standard_file_from_its_body_and_series() {
    let mut engine = engine();
    seed_untracked_ride(&mut engine, "i100");

    let entries = packed_entries(&engine.db, "i100").unwrap();
    let activity = crate::fit::parse_fit_activity(fit_entry(&entries)).unwrap();

    assert_eq!(
        activity_recording_of(&engine.db, "i100")
            .unwrap()
            .unwrap()
            .activity_type,
        "VirtualRide"
    );
    assert_eq!(activity.start_unix, 1_699_950_000 - 7_200);
    assert_eq!(activity.samples.len(), 50);
    assert_eq!(activity.samples[1].heart_rate, Some(101.0));
    assert_eq!(activity.samples[1].power, Some(201.0));
}

/// Scenario: a ride with no track and no series, whose FIT original is kept.
///
/// Expected behaviour: the export names the kept original and hands it out, and the pack
/// carries it as the original rather than writing a standard file beside it.
#[test]
fn a_kept_fit_original_on_an_untracked_ride_is_exported_as_kept() {
    let mut engine = engine();
    engine
        .save_provisional_activity("i200", Vec::new(), &untracked_body("i200"))
        .unwrap();
    seed_kept_original(&engine, "i200", "fit", &crate::fit::recorded_ride_fit());
    answer_no_privacy_zone(&engine);

    assert_eq!(fit_source(&engine, "i200"), Some(FitSource::Kept));
    let crate::persistence::export::ActivityFit::Ready(file) = exported_fit(&engine, "i200") else {
        panic!("a kept original is handed out");
    };
    assert!(crate::fit::parse_fit_activity(&file.content).is_ok());
    let entries = packed_entries(&engine.db, "i200").unwrap();
    assert!(!kinds(&entries).contains(&EntryKind::ActivityFit));
}

/// Scenario: a ride with a body and no series and no kept original.
///
/// Expected behaviour: no FIT file is offered and none is packed, so the screen does not offer
/// an export that would answer nothing.
#[test]
fn an_untracked_ride_with_no_samples_or_original_exports_no_file() {
    let mut engine = engine();
    engine
        .save_provisional_activity("i300", Vec::new(), &untracked_body("i300"))
        .unwrap();

    assert!(!crate::persistence::export::activity_export_sources(&engine.db, "i300").has_samples);
    assert!(matches!(
        exported_fit(&engine, "i300"),
        crate::persistence::export::ActivityFit::NoRows
    ));
    let entries = packed_entries(&engine.db, "i300").unwrap();
    assert!(!kinds(&entries).contains(&EntryKind::ActivityFit));
}

/// Scenario: a ride has a kept original FIT file. Expected behaviour: the export read names the
/// kept original while that file is what the export hands out, and names the rebuilt file once
/// the privacy trim cuts the track, and a ride with no original is rebuilt.
#[test]
fn the_fit_export_names_the_kept_original_or_the_rebuilt_file() {
    let engine = engine();
    seed_synced_ride(&engine, "i100", "2023-11-14T10:05:00Z");
    engine
        .set_setting(
            crate::persistence::settings_keys::EXPORT_PRIVACY_RADIUS_M,
            "0",
        )
        .unwrap();
    assert_eq!(fit_source(&engine, "i100"), Some(FitSource::Rebuilt));

    seed_kept_original(&engine, "i100", "fit", &crate::fit::recorded_ride_fit());
    assert_eq!(fit_source(&engine, "i100"), Some(FitSource::Kept));

    export_privacy(&engine, 46.2, 7.35, 150.0);
    assert_eq!(fit_source(&engine, "i100"), Some(FitSource::Rebuilt));
}

fn fit_source(engine: &PersistentEngine, key: &str) -> Option<FitSource> {
    crate::persistence::export::activity_export_sources(&engine.db, key).fit_source
}

fn fit_kept_from(engine: &PersistentEngine, key: &str) -> Option<crate::persistence::SourceKind> {
    crate::persistence::export::activity_export_sources(&engine.db, key).fit_kept_from
}

/// Scenario: an athlete with no intervals.icu account imports a FIT file, and another ride keeps
/// the file a Garmin account served. Expected behaviour: the export read names the source each
/// kept original came from, so the sheet never credits intervals.icu with an imported file, and
/// names none once the export hands out a rebuilt file in its place.
#[test]
fn the_kept_fit_export_names_the_source_its_original_came_from() {
    use crate::persistence::SourceKind;
    let engine = engine();
    seed_synced_ride(&engine, "i100", "2023-11-14T10:05:00Z");
    seed_synced_ride(&engine, "i200", "2023-11-14T10:05:00Z");
    engine
        .set_setting(
            crate::persistence::settings_keys::EXPORT_PRIVACY_RADIUS_M,
            "0",
        )
        .unwrap();
    assert_eq!(fit_kept_from(&engine, "i100"), None);

    seed_kept_original(&engine, "i100", "fit", &crate::fit::recorded_ride_fit());
    crate::persistence::originals::keep_original(
        &engine.db,
        "i200",
        SourceKind::Garmin,
        "fit",
        &crate::fit::recorded_ride_fit(),
        10,
    )
    .unwrap();
    assert_eq!(fit_source(&engine, "i100"), Some(FitSource::Kept));
    assert_eq!(fit_kept_from(&engine, "i100"), Some(SourceKind::Files));
    assert_eq!(fit_kept_from(&engine, "i200"), Some(SourceKind::Garmin));

    export_privacy(&engine, 46.2, 7.35, 150.0);
    assert_eq!(fit_source(&engine, "i100"), Some(FitSource::Rebuilt));
    assert_eq!(fit_kept_from(&engine, "i100"), None);
}

#[test]
fn a_ride_with_a_track_offers_both_and_an_absent_one_neither() {
    let engine = engine();
    seed_synced_ride(&engine, "i100", "2023-11-14T10:05:00Z");

    let both = crate::persistence::export::activity_export_sources(&engine.db, "i100");
    assert!(both.has_gps_track && both.has_samples);
    let none = crate::persistence::export::activity_export_sources(&engine.db, "absent");
    assert!(!none.has_gps_track && !none.has_samples);
    assert!(
        !crate::persistence::screens::pooled::activity_detail_data(&engine.db, "absent", 2)
            .has_samples
    );
}

#[test]
fn a_restored_ride_still_holds_the_sources_linked_into_it() {
    let source = engine();
    seed_synced_ride(&source, "i100", "2023-11-14T10:05:00Z");
    crate::persistence::ride_sources::record(
        &source.db,
        "i100",
        crate::persistence::SourceKind::Garmin,
        "",
        "424242",
        1_700_000_000,
    )
    .unwrap();
    let entries = packed_entries(&source.db, "i100").unwrap();
    let ride = unpack_rows(rows_entry(&entries)).unwrap();

    let target = engine();
    assert!(store_packed_ride(&target.db, &ride).unwrap());
    assert!(
        crate::persistence::ride_sources::holds(
            &target.db,
            crate::persistence::SourceKind::Garmin,
            "",
            "424242"
        )
        .unwrap()
    );
    let first_seen: i64 = target
        .db
        .query_row(
            "SELECT first_seen FROM ride_sources WHERE kind = 'garmin' AND upstream_ref = '424242'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(first_seen, 1_700_000_000);
}

/// The sources as a body written before holders carried an account reads them.
fn as_packed_before_accounts(sources: &[SourceRow]) -> Vec<SourceRow> {
    sources
        .iter()
        .map(|s| SourceRow {
            account_ref: None,
            gone_at: None,
            ..s.clone()
        })
        .collect()
}

#[test]
fn rows_written_before_holders_carried_an_account_restore_under_the_library_account() {
    use crate::persistence::library_sources::{self, FfiSourceKind};
    use crate::persistence::ride_sources::holders_of;
    let source = engine();
    seed_synced_ride(&source, "i100", "2023-11-14T10:05:00Z");
    crate::persistence::ride_sources::record(
        &source.db,
        "i100",
        crate::persistence::SourceKind::Garmin,
        "",
        "424242",
        1_700_000_000,
    )
    .unwrap();
    let ride = collect_ride(&source.db, "i100").unwrap().unwrap();
    let body = postcard::to_extend(&PackedRideV4::from(&ride), vec![4u8]).unwrap();
    let unpacked = unpack_rows(&deflate_rows(&body).unwrap()).unwrap();
    assert!(
        unpacked
            .sources
            .iter()
            .all(|s| s.account_ref.is_none() && s.gone_at.is_none())
    );

    let target = engine();
    library_sources::add(&target.db, FfiSourceKind::Garmin, None, Some("g9"), 1).unwrap();
    assert!(store_packed_ride(&target.db, &unpacked).unwrap());
    let garmin: Vec<(String, String)> = holders_of(&target.db, "i100")
        .unwrap()
        .into_iter()
        .filter(|h| h.kind == crate::persistence::SourceKind::Garmin)
        .map(|h| (h.account_ref, h.upstream_ref))
        .collect();
    assert_eq!(garmin, vec![("g9".to_string(), "424242".to_string())]);
}

#[test]
fn rows_written_before_sources_were_carried_still_unpack_with_none() {
    let source = engine();
    seed_synced_ride(&source, "i100", "2023-11-14T10:05:00Z");
    let ride = collect_ride(&source.db, "i100").unwrap().unwrap();
    let legacy = PackedRideV1::from(&ride);
    let body = postcard::to_extend(&legacy, vec![1u8]).unwrap();
    let unpacked = unpack_rows(&deflate_rows(&body).unwrap()).unwrap();
    assert!(unpacked.sources.is_empty());
    assert_eq!(unpacked.key, "i100");
    assert_eq!(unpacked.census, ride.census);
}

#[test]
fn a_series_filled_from_a_second_recording_keeps_its_source_through_a_restore() {
    let source = engine();
    seed_synced_ride(&source, "i100", "2023-11-14T10:05:00Z");
    source
        .db
        .execute(
            "INSERT OR REPLACE INTO activity_streams
                (activity_id, kind, data, sample_count, filled_from, filled_lag)
             VALUES ('i100', 'heartrate', x'0102', 2, 'garmin', -4)",
            [],
        )
        .unwrap();
    let ride = collect_ride(&source.db, "i100").unwrap().unwrap();
    let packed = unpack_rows(&pack_rows(&ride).unwrap()).unwrap();
    let hr = packed
        .streams
        .iter()
        .find(|s| s.kind == "heartrate")
        .unwrap();
    assert_eq!(hr.filled_from.as_deref(), Some("garmin"));
    assert_eq!(hr.filled_lag, Some(-4));

    let target = engine();
    assert!(store_packed_ride(&target.db, &packed).unwrap());
    let restored: (Option<String>, Option<i64>) = target
        .db
        .query_row(
            "SELECT filled_from, filled_lag FROM activity_streams
             WHERE activity_id = 'i100' AND kind = 'heartrate'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(restored, (Some("garmin".to_string()), Some(-4)));
}

#[test]
fn rows_written_before_series_named_what_filled_them_restore_with_none() {
    let source = engine();
    seed_synced_ride(&source, "i100", "2023-11-14T10:05:00Z");
    let ride = collect_ride(&source.db, "i100").unwrap().unwrap();
    let body = postcard::to_extend(&PackedRideV5::from(&ride), vec![5u8]).unwrap();
    let unpacked = unpack_rows(&deflate_rows(&body).unwrap()).unwrap();
    assert_eq!(unpacked.key, "i100");
    assert_eq!(unpacked.streams.len(), ride.streams.len());
    assert!(
        unpacked
            .streams
            .iter()
            .all(|s| s.filled_from.is_none() && s.filled_lag.is_none())
    );
}

/// Two swim lengths (one with a fractional speed, one with no strokes), a pool
/// length, two strength sets and an eFTP change on one ride.
fn seed_swim_and_strength_rows(engine: &PersistentEngine, key: &str) {
    let db = &engine.db;
    db.execute(
        "INSERT INTO swim_lengths
            (activity_id, length_index, start_time, elapsed_secs, timer_secs, length_type,
             swim_stroke, total_strokes, avg_speed)
         VALUES (?1, 0, 1699950000, 31.5, 31.25, 1, 2, 18, 0.7936507936507936),
                (?1, 1, 1699950032, 33.0, 33.0, 1, 2, NULL, NULL)",
        params![key],
    )
    .unwrap();
    db.execute(
        "INSERT INTO pool_swims (activity_id, pool_length_m) VALUES (?1, 25.0)",
        params![key],
    )
    .unwrap();
    db.execute(
        "INSERT INTO exercise_sets
            (activity_id, set_order, exercise_category, set_type, repetitions, weight_kg)
         VALUES (?1, 0, 5, 1, 8, 60.5), (?1, 1, 5, 1, 6, NULL)",
        params![key],
    )
    .unwrap();
    db.execute(
        "INSERT INTO eftp_changes (activity_id, date, eftp, delta, activity_name)
         VALUES (?1, 1699950000, 251.5, 3.5, 'Lake loop')",
        params![key],
    )
    .unwrap();
}

/// Every column of `table` for `key`, as text, in storage order.
fn dump(engine: &PersistentEngine, table: &str, key: &str) -> Vec<Vec<String>> {
    let mut statement = engine
        .db
        .prepare(&format!(
            "SELECT * FROM {table} WHERE activity_id = ?1 ORDER BY rowid"
        ))
        .unwrap();
    let width = statement.column_count();
    statement
        .query_map(params![key], |r| {
            (0..width)
                .map(|i| {
                    let value: rusqlite::types::Value = r.get(i)?;
                    Ok(format!("{value:?}"))
                })
                .collect()
        })
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

const CARRIED_RIDE_TABLES: [&str; 4] = [
    "swim_lengths",
    "pool_swims",
    "exercise_sets",
    "eftp_changes",
];

#[test]
fn a_swim_a_strength_set_and_an_eftp_change_come_back_with_the_ride() {
    let source = engine();
    seed_synced_ride(&source, "i100", "2023-11-14T10:05:00Z");
    seed_swim_and_strength_rows(&source, "i100");

    let entries = packed_entries(&source.db, "i100").unwrap();
    let ride = unpack_rows(rows_entry(&entries)).unwrap();
    let target = engine();
    assert!(store_packed_ride(&target.db, &ride).unwrap());

    for table in CARRIED_RIDE_TABLES {
        let expected = dump(&source, table, "i100");
        assert!(!expected.is_empty(), "{table} is seeded");
        assert_eq!(dump(&target, table, "i100"), expected, "{table}");
    }
    let restored = packed_entries(&target.db, "i100").unwrap();
    assert_eq!(rows_entry(&restored), rows_entry(&entries));
}

/// Scenario: the library holds a ride from a health store with no sets or
/// lengths, then a pack carrying the same ride's strength sets, pool lengths and
/// fitness change is restored over it.
///
/// Expected behaviour: the row gains the rows it held none of, under its own
/// key, and a table it already holds rows in is left as it is.
#[test]
fn a_restore_over_a_held_ride_gives_it_the_sets_and_lengths_it_lacks() {
    let source = engine();
    seed_synced_ride(&source, "i100", "2023-11-14T10:05:00Z");
    seed_swim_and_strength_rows(&source, "i100");
    let entries = packed_entries(&source.db, "i100").unwrap();
    let ride = unpack_rows(rows_entry(&entries)).unwrap();

    let target = engine();
    seed_synced_ride(&target, "i100", "2023-11-14T10:05:00Z");
    assert_eq!(
        restore_packed_ride(&target.db, &ride).unwrap(),
        Restored::Joined("i100".to_string())
    );

    for table in CARRIED_RIDE_TABLES {
        let expected = dump(&source, table, "i100");
        assert!(!expected.is_empty(), "{table} is seeded");
        assert_eq!(dump(&target, table, "i100"), expected, "{table}");
    }
}

#[test]
fn a_restore_over_a_held_ride_keeps_the_sets_it_already_holds() {
    let source = engine();
    seed_synced_ride(&source, "i100", "2023-11-14T10:05:00Z");
    seed_swim_and_strength_rows(&source, "i100");
    let entries = packed_entries(&source.db, "i100").unwrap();
    let ride = unpack_rows(rows_entry(&entries)).unwrap();

    let target = engine();
    seed_synced_ride(&target, "i100", "2023-11-14T10:05:00Z");
    target
        .db
        .execute(
            "INSERT INTO exercise_sets
                (activity_id, set_order, exercise_category, set_type, repetitions, weight_kg)
             VALUES ('i100', 0, 9, 1, 12, 20.0)",
            [],
        )
        .unwrap();
    let own = dump(&target, "exercise_sets", "i100");

    restore_packed_ride(&target.db, &ride).unwrap();

    assert_eq!(dump(&target, "exercise_sets", "i100"), own);
    assert_eq!(
        dump(&target, "swim_lengths", "i100"),
        dump(&source, "swim_lengths", "i100")
    );
}

/// Scenario: a sync page is storing an activity inside its write transaction
/// when the restore of a pack carrying the same activity begins.
///
/// Expected behaviour: the restore waits for the page, then finds the activity
/// held. A pack under the server's id joins with no error, and one under
/// another key leaves one activity row with both holders.
#[test]
fn a_restore_decides_where_a_ride_lives_after_a_sync_in_flight_has_committed() {
    for packed_key in ["i100", "local-phone"] {
        let source = engine();
        seed_synced_ride(&source, "i100", "2023-11-14T10:05:00Z");
        let entries = packed_entries(&source.db, "i100").unwrap();
        let mut ride = unpack_rows(rows_entry(&entries)).unwrap();
        ride.key = packed_key.to_string();

        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("routes.db").to_string_lossy().to_string();
        let sync = PersistentEngine::new(&path).unwrap();
        let (ready, opened) = std::sync::mpsc::channel();
        let (go, wait_for_go) = std::sync::mpsc::channel::<()>();
        let restoring = {
            let path = path.clone();
            crate::threads::spawn_named("veloq-test-rst", move || {
                let restore = PersistentEngine::new(&path).unwrap();
                ready.send(()).unwrap();
                wait_for_go.recv().unwrap();
                restore_packed_ride(&restore.db, &ride).map_err(|e| e.to_string())
            })
        };
        opened.recv().unwrap();
        let page = crate::persistence::WriteTxn::begin(&sync.db).unwrap();
        go.send(()).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(400));
        seed_synced_ride(&sync, "i100", "2023-11-14T10:05:00Z");
        page.commit().unwrap();

        let restored = restoring.join().unwrap().unwrap();

        assert_eq!(
            restored,
            Restored::Joined("i100".to_string()),
            "{packed_key}"
        );
        let rows: i64 = sync
            .db
            .query_row("SELECT COUNT(*) FROM activities", [], |r| r.get(0))
            .unwrap();
        assert_eq!(rows, 1, "{packed_key}");
    }
}

#[test]
fn rows_written_before_the_extra_tables_were_carried_still_unpack_with_none() {
    let source = engine();
    seed_synced_ride(&source, "i100", "2023-11-14T10:05:00Z");
    crate::persistence::ride_sources::record(
        &source.db,
        "i100",
        crate::persistence::SourceKind::Garmin,
        "",
        "424242",
        1_700_000_000,
    )
    .unwrap();
    let ride = collect_ride(&source.db, "i100").unwrap().unwrap();
    let body = postcard::to_extend(&PackedRideV2::from(&ride), vec![2u8]).unwrap();
    let unpacked = unpack_rows(&deflate_rows(&body).unwrap()).unwrap();
    assert!(unpacked.tables.is_empty());
    assert_eq!(unpacked.sources, as_packed_before_accounts(&ride.sources));
    assert_eq!(unpacked.census, ride.census);
}

/// Scenario: a ride's intervals.icu link is held in `ride_sources`, and the
/// track row beside it names nothing of its own.
///
/// Expected behaviour: the pack names the link on the track row, and a library
/// that restores the pack holds the same link and finds the ride under it.
#[test]
fn a_ride_packs_the_link_held_in_ride_sources_and_a_restore_holds_it_again() {
    let source = engine();
    source
        .db
        .execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
             VALUES ('local-sent', 'Ride', 0, 0, 0, 0)",
            [],
        )
        .unwrap();
    crate::persistence::ride_sources::link_intervals(&source.db, "local-sent", "i300", 5).unwrap();
    let entries = packed_entries(&source.db, "local-sent").unwrap();
    let ride = unpack_rows(rows_entry(&entries)).unwrap();
    assert_eq!(
        ride.activity
            .as_ref()
            .and_then(|a| a.intervals_id.as_deref()),
        Some("i300")
    );

    let target = engine();
    assert!(store_packed_ride(&target.db, &ride).unwrap());

    assert_eq!(target.intervals_id("local-sent").as_deref(), Some("i300"));
    assert_eq!(
        target.activity_id_for_intervals_id("i300").as_deref(),
        Some("local-sent")
    );
}
