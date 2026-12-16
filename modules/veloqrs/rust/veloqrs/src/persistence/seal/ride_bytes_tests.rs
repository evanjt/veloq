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

/// Scenario: a ride's speed stream has no sample at some indices. Expected
/// behaviour: the rebuilt recording marks those indices as no reading rather
/// than a speed of zero.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_speed_gap_is_no_reading_in_the_rebuilt_recording() {
    let engine = engine();
    seed_synced_ride(&engine, "i102", "2023-11-14T10:05:00Z");
    let samples: Vec<Option<f64>> = (0..50)
        .map(|i| (i % 5 != 0).then(|| 2.0 + f64::from(i % 3)))
        .collect();
    engine
        .db
        .execute(
            "INSERT INTO activity_streams (activity_id, kind, data, sample_count)
             VALUES ('i102', 'velocity_smooth', ?1, 50)",
            params![codec::encode_series(&samples, 100.0)],
        )
        .unwrap();

    let recording = activity_recording_of(&engine.db, "i102")
        .unwrap()
        .expect("a recording");

    let speed = &recording.streams.speed;
    assert_eq!(speed.len(), 50);
    assert!(speed[0].is_nan() && speed[5].is_nan());
    assert!((speed[1] - 3.0).abs() < 1e-9);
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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_restored_body_keeps_the_time_this_library_stored_it() {
    let source = engine();
    seed_synced_ride(&source, "i100", "2023-11-14T10:05:00Z");
    source
        .db
        .execute(
            "UPDATE activity_bodies SET updated_at = 1700000000 WHERE activity_id = 'i100'",
            [],
        )
        .unwrap();
    let entries = packed_entries(&source.db, "i100").unwrap();
    let ride = unpack_rows(rows_entry(&entries)).unwrap();

    let target = engine();
    assert!(store_packed_ride(&target.db, &ride).unwrap());
    let stored: i64 = target
        .db
        .query_row(
            "SELECT updated_at FROM activity_bodies WHERE activity_id = 'i100'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(stored, 1_700_000_000);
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

fn health_session(engine: &PersistentEngine, key: &str, start: i64) {
    engine
        .db
        .execute(
            "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, ?2, ?3)",
            params![key, start, r#"{"type":"Ride"}"#],
        )
        .unwrap();
    crate::persistence::ride_sources::record(
        &engine.db,
        key,
        crate::persistence::SourceKind::HealthConnect,
        "",
        "session-9",
        1,
    )
    .unwrap();
}

fn sources_of(engine: &PersistentEngine, key: &str) -> Vec<(String, String)> {
    let mut stmt = engine
        .db
        .prepare(
            "SELECT kind, upstream_ref FROM ride_sources WHERE activity_id = ?1
             ORDER BY kind, upstream_ref",
        )
        .unwrap();
    stmt.query_map([key], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_packed_intervals_ride_joins_the_health_session_row_that_is_the_same_ride() {
    let source = engine();
    seed_synced_ride(&source, "i100", "2023-11-14T10:05:00Z");
    crate::persistence::ride_sources::record(
        &source.db,
        "i100",
        crate::persistence::SourceKind::Intervals,
        "",
        "i100",
        1,
    )
    .unwrap();
    let entries = packed_entries(&source.db, "i100").unwrap();
    let ride = unpack_rows(rows_entry(&entries)).unwrap();

    let target = engine();
    health_session(&target, "src-health-1", 1_699_950_020);
    let restored = restore_packed_ride(&target.db, &ride).unwrap();

    assert_eq!(restored, Restored::Joined("src-health-1".to_string()));
    assert_eq!(count(&target, "activity_bodies"), 1);
    assert_eq!(count(&target, "activities"), 1);
    assert_eq!(
        sources_of(&target, "src-health-1"),
        vec![
            ("health_connect".to_string(), "session-9".to_string()),
            ("intervals".to_string(), "i100".to_string()),
        ]
    );
    assert_eq!(count(&target, "activity_streams"), 3);
    assert_eq!(count(&target, "gps_tracks"), 1);
    let owner: String = target
        .db
        .query_row(
            "SELECT activity_id FROM activity_streams LIMIT 1",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(owner, "src-health-1");
    assert_eq!(
        crate::persistence::ride_sources::intervals_ref_of(&target.db, "src-health-1").as_deref(),
        Some("i100")
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_joined_row_keeps_every_part_it_already_holds() {
    let source = engine();
    seed_synced_ride(&source, "i100", "2023-11-14T10:05:00Z");
    let entries = packed_entries(&source.db, "i100").unwrap();
    let ride = unpack_rows(rows_entry(&entries)).unwrap();

    let target = engine();
    health_session(&target, "src-health-1", 1_699_950_020);
    target
        .db
        .execute(
            "INSERT INTO activity_streams (activity_id, kind, data, sample_count)
             VALUES ('src-health-1', 'heartrate', x'01', 1)",
            [],
        )
        .unwrap();
    restore_packed_ride(&target.db, &ride).unwrap();

    let held: Vec<u8> = target
        .db
        .query_row(
            "SELECT data FROM activity_streams
             WHERE activity_id = 'src-health-1' AND kind = 'heartrate'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(held, vec![1]);
    assert_eq!(count(&target, "activity_streams"), 3);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_packed_file_ride_joins_the_row_that_holds_its_file_digest() {
    let source = engine();
    seed_imported_ride(&source, "src-imp-1");
    crate::persistence::ride_sources::record(
        &source.db,
        "src-imp-1",
        crate::persistence::SourceKind::Files,
        "",
        "digest-1",
        1,
    )
    .unwrap();
    let entries = packed_entries(&source.db, "src-imp-1").unwrap();
    let ride = unpack_rows(rows_entry(&entries)).unwrap();

    let target = engine();
    health_session(&target, "src-file-own", 1_699_900_000);
    crate::persistence::ride_sources::record(
        &target.db,
        "src-file-own",
        crate::persistence::SourceKind::Files,
        "",
        "digest-1",
        1,
    )
    .unwrap();
    let restored = restore_packed_ride(&target.db, &ride).unwrap();

    assert_eq!(restored, Restored::Joined("src-file-own".to_string()));
    assert_eq!(count(&target, "activity_bodies"), 1);
    assert_eq!(count(&target, "activities"), 1);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_packed_ride_ten_minutes_from_a_held_one_is_stored_under_its_own_key() {
    let source = engine();
    seed_synced_ride(&source, "i100", "2023-11-14T10:05:00Z");
    let entries = packed_entries(&source.db, "i100").unwrap();
    let ride = unpack_rows(rows_entry(&entries)).unwrap();

    let target = engine();
    health_session(&target, "src-health-1", 1_699_950_000 + 600);
    let restored = restore_packed_ride(&target.db, &ride).unwrap();

    assert_eq!(restored, Restored::Stored);
    assert_eq!(count(&target, "activity_bodies"), 2);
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

fn exported_fit(engine: &PersistentEngine, key: &str) -> crate::persistence::export::ActivityFit {
    crate::persistence::export::activity_fit_file_from(&engine.db, key).unwrap()
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_exported_file_is_the_one_the_seal_packs_when_no_trim_is_set() {
    let engine = engine();
    seed_synced_ride(&engine, "i100", "2023-11-14T10:05:00Z");
    let packed = packed_entries(&engine.db, "i100").unwrap();

    let crate::persistence::export::ActivityFit::Ready(file) = exported_fit(&engine, "i100") else {
        panic!("a ride with rows exports");
    };

    assert_eq!(file.content, fit_entry(&packed));
    assert_eq!(file.filename, "Lake_loop.fit");
}

#[test]
fn the_exported_file_is_cut_where_the_gpx_is_cut_by_the_privacy_trim() {
    let engine = engine();
    seed_synced_ride(&engine, "i100", "2023-11-14T10:05:00Z");
    export_privacy(&engine, 46.2, 7.35, 150.0);

    let crate::persistence::export::ActivityFit::Ready(file) = exported_fit(&engine, "i100") else {
        panic!("the trim leaves a track");
    };
    let gpx = crate::persistence::export::activity_gpx_file_from(&engine.db, "i100").unwrap();
    let crate::persistence::export::ActivityGpx::Ready(gpx) = gpx else {
        panic!("the trim leaves a track");
    };

    let activity = crate::fit::parse_fit_activity(&file.content).unwrap();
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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_kept_fit_original_is_exported_as_its_own_bytes() {
    let engine = engine();
    seed_synced_ride(&engine, "i100", "2023-11-14T10:05:00Z");
    let original = crate::fit::recorded_ride_fit();
    seed_kept_original(&engine, "i100", "fit", &original);

    let crate::persistence::export::ActivityFit::Ready(file) = exported_fit(&engine, "i100") else {
        panic!("a ride with rows exports");
    };

    assert_eq!(file.content, original);
    assert_eq!(file.filename, "Lake_loop.fit");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_privacy_zone_that_touches_no_sample_keeps_the_original() {
    let engine = engine();
    seed_synced_ride(&engine, "i100", "2023-11-14T10:05:00Z");
    let original = crate::fit::recorded_ride_fit();
    seed_kept_original(&engine, "i100", "fit", &original);
    export_privacy(&engine, 10.0, 10.0, 150.0);

    let crate::persistence::export::ActivityFit::Ready(file) = exported_fit(&engine, "i100") else {
        panic!("a ride with rows exports");
    };

    assert_eq!(file.content, original);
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
    assert_eq!(activity.samples.len(), 48);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_kept_original_that_is_not_a_fit_file_is_not_exported_as_one() {
    let engine = engine();
    seed_synced_ride(&engine, "i100", "2023-11-14T10:05:00Z");
    let packed = packed_entries(&engine.db, "i100").unwrap();
    seed_kept_original(&engine, "i100", "gpx", b"<gpx/>");

    let crate::persistence::export::ActivityFit::Ready(file) = exported_fit(&engine, "i100") else {
        panic!("a ride with rows exports");
    };

    assert_eq!(file.content, fit_entry(&packed));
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

fn drop_track(engine: &PersistentEngine, key: &str) {
    engine
        .db
        .execute(
            "DELETE FROM gps_tracks WHERE activity_id = ?1",
            params![key],
        )
        .unwrap();
}

/// Scenario: a swim or trainer ride holds a time index and series and no track.
///
/// Expected behaviour: the export sources and the activity screen read say FIT is writable and
/// GPX is not, and the FIT export agrees by answering a file.
#[test]
fn a_ride_with_samples_and_no_track_offers_fit_and_not_gpx() {
    let engine = engine();
    seed_synced_ride(&engine, "i100", "2023-11-14T10:05:00Z");
    drop_track(&engine, "i100");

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

/// Three working sets, the second with no start time.
fn three_sets() -> Vec<crate::fit::FitExerciseSet> {
    let set = |order, category, name, reps, weight, start| crate::fit::FitExerciseSet {
        set_order: order,
        exercise_category: category,
        exercise_name: Some(name),
        set_type: crate::fit::STORED_ACTIVE,
        repetitions: Some(reps),
        weight_kg: Some(weight),
        duration_secs: Some(10.0),
        start_time: start,
        corrected_from: None,
    };
    vec![
        set(0, 28, 2, 10, 20.0, Some(1_699_950_005)),
        set(1, 7, 1, 8, 12.5, None),
        set(2, 19, 0, 6, 30.0, Some(1_699_950_030)),
    ]
}

type SetRow = (u16, Option<u16>, u8, Option<u16>, Option<f64>, Option<f64>);

fn set_rows(sets: &[crate::fit::FitExerciseSet]) -> Vec<SetRow> {
    sets.iter()
        .map(|s| {
            (
                s.exercise_category,
                s.exercise_name,
                s.set_type,
                s.repetitions,
                s.weight_kg,
                s.duration_secs,
            )
        })
        .collect()
}

fn ready_content(engine: &PersistentEngine, key: &str) -> Vec<u8> {
    match exported_fit(engine, key) {
        crate::persistence::export::ActivityFit::Ready(file) => file.content,
        _ => panic!("{key} exports"),
    }
}

/// A strength activity with no track, and no samples either unless `sampled`.
fn seed_strength_activity(engine: &PersistentEngine, key: &str, sampled: bool) {
    if sampled {
        seed_synced_ride(engine, key, "2023-11-14T10:05:00Z");
        drop_track(engine, key);
    } else {
        engine
            .db
            .execute(
                "INSERT INTO activities
                    (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date, name)
                 VALUES (?1, 'WeightTraining', 0, 0, 0, 0, 1699950000, 'Gym')",
                params![key],
            )
            .unwrap();
    }
    engine.store_exercise_sets(key, &three_sets()).unwrap();
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_strength_activity_with_heart_rate_exports_its_sets() {
    let engine = engine();
    seed_strength_activity(&engine, "i100", true);

    let file = ready_content(&engine, "i100");

    let read = crate::fit::parse::parse_fit_strength_sets(&file).unwrap();
    assert_eq!(set_rows(&read), set_rows(&three_sets()));
    let starts: Vec<_> = read.iter().map(|s| s.start_time).collect();
    assert_eq!(
        starts,
        [1_699_950_005, 1_699_950_015, 1_699_950_030].map(Some)
    );
    let activity = crate::fit::parse_fit_activity(&file).unwrap();
    // The seeded stream has no reading at every seventh sample.
    assert_eq!(activity.samples.len(), 42);
    assert_eq!(activity.samples[0].heart_rate, Some(101.0));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_strength_activity_with_no_samples_exports_its_sets_and_offers_fit() {
    let engine = engine();
    seed_strength_activity(&engine, "lift", false);

    assert!(crate::persistence::export::activity_export_sources(&engine.db, "lift").has_samples);
    let read = crate::fit::parse::parse_fit_strength_sets(&ready_content(&engine, "lift")).unwrap();
    assert_eq!(set_rows(&read), set_rows(&three_sets()));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_tracked_activity_with_sets_keeps_its_track_and_the_privacy_trim() {
    let engine = engine();
    seed_synced_ride(&engine, "i100", "2023-11-14T10:05:00Z");
    engine.store_exercise_sets("i100", &three_sets()).unwrap();
    export_privacy(&engine, 46.2, 7.35, 500.0);

    let file = ready_content(&engine, "i100");

    let read = crate::fit::parse::parse_fit_strength_sets(&file).unwrap();
    assert_eq!(set_rows(&read), set_rows(&three_sets()));
    assert_eq!(read[0].start_time, Some(1_699_950_005));
    let samples = crate::fit::parse_fit_activity(&file).unwrap().samples;
    assert!(!samples.is_empty() && samples.len() < 50);
    assert!(
        samples
            .iter()
            .all(|s| s.position.is_some_and(|p| p.0 > 46.204))
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_finished_phone_session_is_exported_with_its_rests() {
    use crate::persistence::strength::sessions::{
        SessionExercise, SessionKind, SessionRest, SessionSet, StrengthSession,
    };
    let engine = engine();
    let done = |reps, done_at| SessionSet {
        reps: Some(reps),
        weight_kg: Some(20.0),
        duration_secs: Some(20.0),
        done: true,
        done_at: Some(done_at),
        ..SessionSet::default()
    };
    engine
        .save_strength_session(&StrengthSession {
            id: "session-1".to_string(),
            kind: SessionKind::Finished,
            name: None,
            activity_key: Some("lift".to_string()),
            intervals_id: Some("i900".to_string()),
            started_at: Some(1_699_950_000),
            ended_at: Some(1_699_950_200),
            last_used_at: None,
            created_at: 1_699_950_000,
            exercises: vec![SessionExercise {
                exercise_category: 7,
                exercise_name: Some(3),
                sets: vec![done(12, 1_699_950_040), done(10, 1_699_950_140)],
                ..SessionExercise::default()
            }],
            groups: Vec::new(),
            rests: vec![SessionRest {
                started_at: Some(1_699_950_040),
                duration_secs: Some(80.0),
            }],
            current_exercise: None,
            current_set: None,
            rest_started_at: None,
            rest_target_secs: None,
            heart_rate: Vec::new(),
            notes: Vec::new(),
        })
        .unwrap();

    for key in ["lift", "i900"] {
        let read =
            crate::fit::parse::parse_fit_strength_sets(&ready_content(&engine, key)).unwrap();
        let kinds: Vec<_> = read.iter().map(|s| (s.set_type, s.repetitions)).collect();
        assert_eq!(
            kinds,
            vec![(0, Some(12)), (1, None), (0, Some(10))],
            "{key}"
        );
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_kept_fit_original_is_exported_unchanged_beside_stored_sets() {
    for sampled in [true, false] {
        let engine = engine();
        seed_strength_activity(&engine, "i100", sampled);
        let original = crate::fit::recorded_ride_fit();
        seed_kept_original(&engine, "i100", "fit", &original);

        assert_eq!(ready_content(&engine, "i100"), original, "{sampled}");
    }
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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_restored_ride_keeps_the_account_and_departure_of_each_holder() {
    use crate::persistence::SourceKind::{Files as FILE, Intervals as INTERVALS};
    use crate::persistence::library_sources::{self, FfiSourceKind};
    use crate::persistence::ride_sources::{depart, holders_of, record};
    let source = engine();
    library_sources::add(&source.db, FfiSourceKind::Intervals, None, Some("a1"), 1).unwrap();
    seed_synced_ride(&source, "i100", "2023-11-14T10:05:00Z");
    record(&source.db, "i100", FILE, "", "c0ffee", 1_700_000_000).unwrap();
    assert!(depart(&source.db, INTERVALS, "a1", "i100", 1_700_000_500).unwrap());
    let entries = packed_entries(&source.db, "i100").unwrap();
    let ride = unpack_rows(rows_entry(&entries)).unwrap();

    let target = engine();
    library_sources::add(&target.db, FfiSourceKind::Intervals, None, Some("a1"), 1).unwrap();
    assert!(store_packed_ride(&target.db, &ride).unwrap());

    let holders: Vec<(String, String, Option<i64>, bool)> = holders_of(&target.db, "i100")
        .unwrap()
        .into_iter()
        .map(|h| (h.kind.to_string(), h.account_ref, h.gone_at, h.connected))
        .collect();
    assert_eq!(
        holders,
        vec![
            (FILE.to_string(), String::new(), None, true),
            (
                INTERVALS.to_string(),
                "a1".to_string(),
                Some(1_700_000_500),
                false
            ),
        ]
    );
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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn rows_written_before_the_body_time_was_carried_unpack_without_one() {
    let source = engine();
    seed_synced_ride(&source, "i100", "2023-11-14T10:05:00Z");
    let ride = collect_ride(&source.db, "i100").unwrap().unwrap();
    let legacy = PackedRideV2::from(&ride);
    let body = postcard::to_extend(&legacy, vec![2u8]).unwrap();
    let unpacked = unpack_rows(&deflate_rows(&body).unwrap()).unwrap();
    assert_eq!(unpacked.sources, as_packed_before_accounts(&ride.sources));
    assert_eq!(unpacked.key, "i100");
    assert_eq!(
        unpacked.body.as_ref().map(|b| b.date),
        ride.body.as_ref().map(|b| b.date)
    );
    assert_eq!(unpacked.body.as_ref().and_then(|b| b.updated_at), None);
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_ride_with_none_of_those_rows_restores_none() {
    let source = engine();
    seed_synced_ride(&source, "i100", "2023-11-14T10:05:00Z");
    let entries = packed_entries(&source.db, "i100").unwrap();
    let ride = unpack_rows(rows_entry(&entries)).unwrap();
    let target = engine();
    assert!(store_packed_ride(&target.db, &ride).unwrap());
    for table in CARRIED_RIDE_TABLES {
        assert_eq!(count(&target, table), 0, "{table}");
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn rows_naming_a_table_that_holds_no_ride_rows_are_refused_and_write_nothing() {
    let source = engine();
    seed_synced_ride(&source, "i100", "2023-11-14T10:05:00Z");
    let mut ride = collect_ride(&source.db, "i100").unwrap().unwrap();
    ride.tables.push(PackedTable {
        table: "settings".into(),
        columns: vec!["key".into()],
        rows: vec![vec![Cell::Text("x".into())]],
    });
    let target = engine();
    assert!(matches!(
        store_packed_ride(&target.db, &ride),
        Err(RowsError::Damaged(_))
    ));
    assert_eq!(count(&target, "activities"), 0);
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

/// The rows of `ride` as a build that wrote each holder of kind `from` as
/// `to` packed them.
fn packed_with_kind(ride: &PackedRide, from: &str, to: &str) -> Vec<u8> {
    let mut ride = ride.clone();
    for source in ride.sources.iter_mut().filter(|s| s.kind == from) {
        source.kind = to.to_string();
    }
    let body = postcard::to_extend(&ride, vec![ROWS_FORMAT_VERSION]).unwrap();
    deflate_rows(&body).unwrap()
}

/// Scenario: rows packed before every table spelled a source one way name a
/// file holder `file`.
///
/// Expected behaviour: the holder reads back and restores as `files`.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_holder_packed_under_an_older_word_restores_under_its_kind() {
    let source = engine();
    seed_synced_ride(&source, "i100", "2023-11-14T10:05:00Z");
    crate::persistence::ride_sources::record(
        &source.db,
        "i100",
        crate::persistence::SourceKind::Files,
        "",
        "c0ffee",
        1,
    )
    .unwrap();
    let ride = collect_ride(&source.db, "i100").unwrap().unwrap();
    let unpacked = unpack_rows(&packed_with_kind(&ride, "files", "file")).unwrap();
    assert!(unpacked.sources.iter().any(|s| s.kind == "files"));
    assert!(unpacked.sources.iter().all(|s| s.kind != "file"));

    let target = engine();
    assert!(store_packed_ride(&target.db, &unpacked).unwrap());

    assert_eq!(
        sources_of(&target, "i100"),
        vec![
            ("files".to_string(), "c0ffee".to_string()),
            ("intervals".to_string(), "i100".to_string()),
        ]
    );
}

/// Scenario: packed rows name a holder of a source this build does not know.
///
/// Expected behaviour: the rows are refused naming the word, and a ride built
/// around them is not stored.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_holder_of_a_source_this_build_does_not_know_is_refused_by_name() {
    let source = engine();
    seed_synced_ride(&source, "i100", "2023-11-14T10:05:00Z");
    let mut ride = collect_ride(&source.db, "i100").unwrap().unwrap();

    assert_eq!(
        unpack_rows(&packed_with_kind(&ride, "intervals", "sundial")),
        Err(RowsError::UnknownSource("sundial".to_string()))
    );

    for source in &mut ride.sources {
        source.kind = "sundial".to_string();
    }
    let target = engine();
    let refused = store_packed_ride(&target.db, &ride).unwrap_err();
    assert!(refused.to_string().contains("sundial"), "{refused}");
    assert_eq!(count(&target, "activities"), 0);
    assert_eq!(count(&target, "ride_sources"), 0);
}

/// Scenario: a packed ride names the source of each of its parts.
///
/// Expected behaviour: the restored ride holds the same rows, the time each
/// part was first given by its source among them.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_restored_ride_names_the_source_of_each_part_it_was_packed_with() {
    let source = engine();
    seed_synced_ride(&source, "i100", "2023-11-14T10:05:00Z");
    source
        .db
        .execute_batch(
            "DELETE FROM ride_parts WHERE activity_id = 'i100';
             INSERT INTO ride_parts (activity_id, part, origin, stamped_at)
             VALUES ('i100', 'track', 'garmin', 11), ('i100', 'series', 'garmin', 12),
                    ('i100', 'server_figures', 'intervals', 13);",
        )
        .unwrap();
    let entries = packed_entries(&source.db, "i100").unwrap();
    let ride = unpack_rows(rows_entry(&entries)).unwrap();

    let target = engine();
    assert!(store_packed_ride(&target.db, &ride).unwrap());

    let rows = |engine: &PersistentEngine| {
        let mut rows = dump(engine, "ride_parts", "i100");
        rows.sort();
        rows
    };
    assert_eq!(rows(&source).len(), 3);
    assert_eq!(rows(&target), rows(&source));
}

/// Scenario: a packed ride joins a row that already holds a series of its own
/// and no track.
///
/// Expected behaviour: the track the row gained is known by the source the
/// pack names, the series by the one the row held, and a part the join never
/// writes is not named.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_joined_row_names_the_packed_source_only_for_what_it_gained() {
    use crate::persistence::Origin;
    use crate::persistence::ride_parts::{self, Part};
    let source = engine();
    seed_synced_ride(&source, "i100", "2023-11-14T10:05:00Z");
    for (part, origin) in [
        (Part::Track, Origin::GARMIN),
        (Part::Series, Origin::GARMIN),
        (Part::ServerFigures, Origin::INTERVALS),
    ] {
        ride_parts::stamp(&source.db, "i100", part, origin, 11).unwrap();
    }
    let entries = packed_entries(&source.db, "i100").unwrap();
    let ride = unpack_rows(rows_entry(&entries)).unwrap();

    let target = engine();
    health_session(&target, "src-health-1", 1_699_950_020);
    ride_parts::stamp(
        &target.db,
        "src-health-1",
        Part::Series,
        Origin::APPLE_HEALTH,
        5,
    )
    .unwrap();
    assert_eq!(
        restore_packed_ride(&target.db, &ride).unwrap(),
        Restored::Joined("src-health-1".to_string())
    );

    let held: Vec<(Part, Origin, i64)> = ride_parts::origins_of(&target.db, "src-health-1")
        .unwrap()
        .into_iter()
        .map(|s| (s.part, s.origin, s.stamped_at))
        .collect();
    assert_eq!(
        held,
        vec![
            (Part::Track, Origin::GARMIN, 11),
            (Part::Series, Origin::APPLE_HEALTH, 5),
        ]
    );
}

/// Scenario: packed rows name a part given by a source this build does not
/// know.
///
/// Expected behaviour: the ride is refused naming the word, and nothing of it
/// is written.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_part_from_a_source_this_build_does_not_know_is_refused_by_name() {
    let source = engine();
    seed_synced_ride(&source, "i100", "2023-11-14T10:05:00Z");
    source
        .db
        .execute(
            "INSERT INTO ride_parts (activity_id, part, origin, stamped_at)
             VALUES ('i100', 'series', 'sundial', 1)",
            [],
        )
        .unwrap();
    let ride = collect_ride(&source.db, "i100").unwrap().unwrap();

    let target = engine();
    let refused = store_packed_ride(&target.db, &ride).unwrap_err();

    assert_eq!(refused, RowsError::UnknownSource("sundial".to_string()));
    assert_eq!(count(&target, "activities"), 0);
    assert_eq!(count(&target, "ride_parts"), 0);
}
