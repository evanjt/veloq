//! Per-activity elevation provenance on `gps_tracks`.
//!
//! A partly elevated library is worse than a uniformly flat one: a track
//! without elevation can mint a lift candidate but can never rescue one, so
//! mid-backfill a genuine climb is vetoed as a lift and the spurious section
//! keeps a durable ledger id afterwards. `elevation_state` is how the rest of
//! the system knows whether the all-or-nothing condition holds.
//!
//! Run: `cargo test --test app -p veloqrs -- elevation_state::`

use rusqlite::{Connection, params};
use std::path::{Path, PathBuf};
use tempfile::TempDir;
use tracematch::GpsPoint;
use veloqrs::PersistentEngine;
use veloqrs::net::elevation_backfill::ELEVATION_ATTEMPT_LIMIT;

use crate::migration_support::*;

const UNKNOWN: u8 = 0;
const FETCHED: u8 = 1;
const UNAVAILABLE: u8 = 2;
const UNREACHABLE: u8 = 3;

fn flat_track(seed: f64) -> Vec<GpsPoint> {
    (0..8)
        .map(|i| GpsPoint {
            latitude: 46.2 + seed + f64::from(i) * 0.001,
            longitude: 7.35 + seed,
            elevation: None,
        })
        .collect()
}

fn engine_at(path: &Path) -> PersistentEngine {
    PersistentEngine::new(path.to_str().expect("utf-8 path")).expect("open engine")
}

fn seeded_engine(ids: &[&str]) -> (TempDir, PathBuf, PersistentEngine) {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");
    let mut engine = engine_at(&path);
    for (i, id) in ids.iter().enumerate() {
        engine
            .add_activity(
                (*id).to_string(),
                flat_track(i as f64 * 0.01),
                "Ride".into(),
            )
            .expect("add activity");
    }
    (dir, path, engine)
}

/// Read the raw column, bypassing the engine, so an assertion cannot be
/// satisfied by an in-memory value the database never received.
fn stored_states(path: &Path) -> Vec<(String, i64)> {
    let conn = Connection::open(path).expect("reopen database");
    let mut stmt = conn
        .prepare("SELECT activity_id, elevation_state FROM gps_tracks ORDER BY activity_id")
        .expect("prepare");
    let rows = stmt
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
        })
        .expect("query");
    rows.map(|r| r.expect("row")).collect()
}

fn stored_row(path: &Path, id: &str) -> (Vec<u8>, i64, String) {
    let conn = Connection::open(path).expect("reopen database");
    conn.query_row(
        "SELECT g.track_data, g.point_count, a.sport_type
         FROM gps_tracks g JOIN activities a ON a.id = g.activity_id
         WHERE g.activity_id = ?",
        params![id],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    )
    .expect("read track row")
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_fresh_database_stores_every_track_as_unknown() {
    let (_dir, path, engine) = seeded_engine(&["a1", "a2", "a3"]);

    assert_eq!(
        stored_states(&path),
        vec![
            ("a1".to_string(), 0),
            ("a2".to_string(), 0),
            ("a3".to_string(), 0)
        ],
        "a track stored without provenance must read as unknown, not as elevated"
    );

    let counts = engine.elevation_state_counts().expect("counts");
    assert_eq!(counts.unknown, 3);
    assert_eq!(counts.fetched, 0);
    assert_eq!(counts.unavailable, 0);
    assert_eq!(counts.not_fetched(), 3);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn recording_state_is_idempotent_and_leaves_the_track_untouched() {
    let (_dir, path, engine) = seeded_engine(&["a1"]);
    let before = stored_row(&path, "a1");

    engine
        .record_elevation_state(&[("a1".to_string(), FETCHED)])
        .expect("first record");
    let once = stored_states(&path);

    engine
        .record_elevation_state(&[("a1".to_string(), FETCHED)])
        .expect("repeat record");
    assert_eq!(
        stored_states(&path),
        once,
        "repeating a record must not drift"
    );
    assert_eq!(once, vec![("a1".to_string(), 1)]);

    let after = stored_row(&path, "a1");
    assert_eq!(before.0, after.0, "points blob must be byte-identical");
    assert_eq!(before.1, after.1, "point_count must be untouched");
    assert_eq!(before.2, after.2, "sport must be untouched");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn recording_state_upserts_over_an_earlier_value() {
    let (_dir, path, engine) = seeded_engine(&["a1"]);

    engine
        .record_elevation_state(&[("a1".to_string(), UNAVAILABLE)])
        .expect("record unavailable");
    assert_eq!(stored_states(&path), vec![("a1".to_string(), 2)]);

    engine
        .record_elevation_state(&[("a1".to_string(), FETCHED)])
        .expect("record fetched");
    assert_eq!(stored_states(&path), vec![("a1".to_string(), 1)]);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn counts_split_a_mixed_population() {
    let (_dir, _path, engine) = seeded_engine(&["a1", "a2", "a3", "a4", "a5"]);

    engine
        .record_elevation_state(&[
            ("a1".to_string(), FETCHED),
            ("a2".to_string(), FETCHED),
            ("a3".to_string(), UNAVAILABLE),
            ("a4".to_string(), UNKNOWN),
        ])
        .expect("record mixed");

    let counts = engine.elevation_state_counts().expect("counts");
    assert_eq!(counts.fetched, 2);
    assert_eq!(counts.unavailable, 1);
    assert_eq!(
        counts.unknown, 2,
        "a4 recorded unknown plus a5 never recorded"
    );
    assert_eq!(counts.not_fetched(), 3);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn recording_state_for_an_unknown_activity_creates_nothing() {
    let (_dir, path, engine) = seeded_engine(&["a1"]);

    engine
        .record_elevation_state(&[("a1".to_string(), FETCHED), ("ghost".to_string(), FETCHED)])
        .expect("recording an absent id must not error");

    assert_eq!(
        stored_states(&path),
        vec![("a1".to_string(), 1)],
        "an id with no track row must not mint one"
    );
    assert_eq!(engine.elevation_state_counts().expect("counts").fetched, 1);
}

/// The upgrade path, not the fresh one. A schema change whose upgrade is
/// untested loses user data.
#[test]
fn upgrading_from_v12_reaches_the_column_with_existing_rows_at_unknown() {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");

    let conn = seed_at_version(&path, 12);
    assert!(
        !columns_of(&conn, "gps_tracks").contains(&"elevation_state".to_string()),
        "the seed must predate the column, or the test proves nothing"
    );
    conn.execute(
        "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
         VALUES ('legacy', 'Ride', 46.2, 46.3, 7.3, 7.4)",
        [],
    )
    .expect("insert legacy activity");
    // A blob long enough that a truncation or a re-encode during the upgrade
    // shows up, which a one-byte placeholder would hide.
    let blob: Vec<u8> = (0..2000u32).map(|i| (i % 251) as u8).collect();
    conn.execute(
        "INSERT INTO gps_tracks (activity_id, track_data, point_count)
         VALUES ('legacy', ?1, 500)",
        rusqlite::params![blob],
    )
    .expect("insert legacy track");
    drop(conn);

    let engine = engine_at(&path);
    drop(engine);

    let conn = Connection::open(&path).expect("reopen upgraded");
    assert!(
        columns_of(&conn, "gps_tracks").contains(&"elevation_state".to_string()),
        "the upgrade must add the column"
    );
    let state: i64 = conn
        .query_row(
            "SELECT elevation_state FROM gps_tracks WHERE activity_id = 'legacy'",
            [],
            |row| row.get(0),
        )
        .expect("read legacy state");
    assert_eq!(
        state, 0,
        "a row that predates the column must read as unknown"
    );
    assert_eq!(
        conn.query_row(
            "SELECT point_count FROM gps_tracks WHERE activity_id = 'legacy'",
            [],
            |r| r.get::<_, i64>(0)
        )
        .expect("read legacy point_count"),
        500,
        "the existing row must survive the upgrade intact"
    );
    assert_eq!(
        conn.query_row(
            "SELECT track_data FROM gps_tracks WHERE activity_id = 'legacy'",
            [],
            |r| r.get::<_, Vec<u8>>(0)
        )
        .expect("read legacy track_data"),
        blob,
        "the upgrade must not rewrite or truncate a stored track"
    );
}

/// Read the attempt count directly, so an assertion cannot be satisfied by a
/// number the database never received.
fn stored_attempts(path: &Path, id: &str) -> i64 {
    let conn = Connection::open(path).expect("reopen database");
    conn.query_row(
        "SELECT elevation_attempts FROM gps_tracks WHERE activity_id = ?",
        params![id],
        |row| row.get(0),
    )
    .expect("read attempts")
}

fn queue_ids(engine: &PersistentEngine) -> Vec<String> {
    engine
        .tracks_missing_elevation()
        .expect("queue")
        .into_iter()
        .map(|(id, _)| id)
        .collect()
}

/// Scenario: a track was retired unreachable by repeated failed asks, and the
/// athlete taps Retry now.
///
/// Expected behaviour: the track goes back to the queue with its count cleared.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn retry_now_reopens_an_unreachable_track() {
    let (_dir, path, engine) = seeded_engine(&["a1", "a2"]);
    engine
        .record_elevation_attempts(&["a1".to_string()], ELEVATION_ATTEMPT_LIMIT)
        .expect("count");
    // Retire at the limit.
    for _ in 1..ELEVATION_ATTEMPT_LIMIT {
        engine
            .record_elevation_attempts(&["a1".to_string()], ELEVATION_ATTEMPT_LIMIT)
            .expect("count");
    }
    assert_eq!(stored_states(&path)[0], ("a1".to_string(), 3));

    let released = engine.release_withheld_downloads().expect("release");

    assert_eq!(released, 1);
    assert_eq!(
        stored_states(&path),
        vec![("a1".to_string(), 0), ("a2".to_string(), 0)]
    );
    assert_eq!(stored_attempts(&path, "a1"), 0);
}

/// Scenario: upstream will not answer for one track, and answers the same way
/// on every pass. Nothing writes provenance over the row, so the derived queue
/// re-offers it for the life of the install and the backfill never reads zero.
///
/// Expected behaviour: the asks are counted, and the one that reaches the limit
/// takes the track out of the queue without claiming anything about its ground.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_track_leaves_the_queue_once_it_has_been_asked_the_limit_of_times() {
    let (_dir, path, engine) = seeded_engine(&["a1", "a2"]);
    crate::fixture_support::hold_synced_rows_for_intervals(
        &Connection::open(&path).expect("open directly"),
    );

    for asked in 1..ELEVATION_ATTEMPT_LIMIT {
        let retired = engine
            .record_elevation_attempts(&["a1".to_string()], ELEVATION_ATTEMPT_LIMIT)
            .expect("count the ask");
        assert_eq!(retired, 0, "{asked} asks is short of the limit");
        assert_eq!(stored_attempts(&path, "a1"), i64::from(asked));
        assert_eq!(queue_ids(&engine), vec!["a1", "a2"], "still owed");
    }

    let retired = engine
        .record_elevation_attempts(&["a1".to_string()], ELEVATION_ATTEMPT_LIMIT)
        .expect("count the last ask");

    assert_eq!(
        retired, 1,
        "the ask that reaches the limit retires the track"
    );
    assert_eq!(
        stored_states(&path),
        vec![("a1".to_string(), 3), ("a2".to_string(), 0)]
    );
    assert_eq!(
        queue_ids(&engine),
        vec!["a2"],
        "a retired track must leave the queue, or it holds detection for ever"
    );

    let counts = engine.elevation_state_counts().expect("counts");
    assert_eq!(counts.unreachable, 1);
    assert_eq!(counts.unknown, 1);
    assert_eq!(
        counts.not_fetched(),
        2,
        "retired is not elevated: the library still does not read uniformly"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_retired_track_is_not_retired_twice() {
    let (_dir, _path, engine) = seeded_engine(&["a1"]);

    for _ in 0..ELEVATION_ATTEMPT_LIMIT {
        engine
            .record_elevation_attempts(&["a1".to_string()], ELEVATION_ATTEMPT_LIMIT)
            .expect("count the ask");
    }

    assert_eq!(
        engine
            .record_elevation_attempts(&["a1".to_string()], ELEVATION_ATTEMPT_LIMIT)
            .expect("count a later ask"),
        0,
        "the retirement is reported once, so a pass cannot count it again"
    );
}

/// A track nothing could fetch yesterday can be fetched today. The count is
/// about consecutive silence, so an answer that lands resets it and the track
/// starts over if it ever returns to the queue.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_answer_that_lands_clears_the_asks_before_it() {
    let (_dir, path, engine) = seeded_engine(&["a1"]);

    engine
        .record_elevation_attempts(&["a1".to_string()], ELEVATION_ATTEMPT_LIMIT)
        .expect("count the ask");
    assert_eq!(stored_attempts(&path, "a1"), 1);

    engine
        .record_elevation_state(&[("a1".to_string(), FETCHED)])
        .expect("record fetched");
    assert_eq!(
        stored_attempts(&path, "a1"),
        0,
        "a track that answered owes nothing to the asks that failed before it"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_ask_that_crosses_with_a_fetch_never_demotes_the_track() {
    let (_dir, path, engine) = seeded_engine(&["a1"]);

    engine
        .record_elevation_state(&[("a1".to_string(), FETCHED)])
        .expect("record fetched");
    for _ in 0..ELEVATION_ATTEMPT_LIMIT {
        engine
            .record_elevation_attempts(&["a1".to_string()], ELEVATION_ATTEMPT_LIMIT)
            .expect("count the ask");
    }

    assert_eq!(
        stored_states(&path),
        vec![("a1".to_string(), i64::from(FETCHED))],
        "only a track still owed can be retired"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn counting_an_ask_for_an_unknown_activity_creates_nothing() {
    let (_dir, path, engine) = seeded_engine(&["a1"]);

    engine
        .record_elevation_attempts(&["ghost".to_string()], ELEVATION_ATTEMPT_LIMIT)
        .expect("counting an absent id must not error");

    assert_eq!(
        stored_states(&path),
        vec![("a1".to_string(), i64::from(UNKNOWN))],
        "an id with no track row must not mint one"
    );
}

/// The upgrade path, not the fresh one. A schema change whose upgrade is
/// untested loses user data.
#[test]
fn upgrading_from_v12_reaches_the_attempts_column_at_zero() {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");

    let conn = seed_at_version(&path, 12);
    assert!(
        !columns_of(&conn, "gps_tracks").contains(&"elevation_attempts".to_string()),
        "the seed must predate the column, or the test proves nothing"
    );
    conn.execute(
        "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
         VALUES ('legacy', 'Ride', 46.2, 46.3, 7.3, 7.4)",
        [],
    )
    .expect("insert legacy activity");
    let blob: Vec<u8> = (0..2000u32).map(|i| (i % 251) as u8).collect();
    conn.execute(
        "INSERT INTO gps_tracks (activity_id, track_data, point_count)
         VALUES ('legacy', ?1, 500)",
        params![blob],
    )
    .expect("insert legacy track");
    drop(conn);

    drop(engine_at(&path));

    let conn = Connection::open(&path).expect("reopen upgraded");
    assert!(
        columns_of(&conn, "gps_tracks").contains(&"elevation_attempts".to_string()),
        "the upgrade must add the column"
    );
    assert_eq!(
        stored_attempts(&path, "legacy"),
        0,
        "a row that predates the column has been asked about no times"
    );
    assert_eq!(
        conn.query_row(
            "SELECT track_data FROM gps_tracks WHERE activity_id = 'legacy'",
            [],
            |r| r.get::<_, Vec<u8>>(0)
        )
        .expect("read legacy track_data"),
        blob,
        "the upgrade must not rewrite or truncate a stored track"
    );
}

/// An install that already carries the retired state reads it back as its own
/// count rather than folding it into "never asked". `UNREACHABLE` and
/// `UNAVAILABLE` are different claims and the diagnostics have to keep them
/// apart.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_counts_keep_retired_apart_from_unavailable() {
    let (_dir, _path, engine) = seeded_engine(&["a1", "a2", "a3"]);

    engine
        .record_elevation_state(&[
            ("a1".to_string(), UNAVAILABLE),
            ("a2".to_string(), UNREACHABLE),
        ])
        .expect("record mixed");

    let counts = engine.elevation_state_counts().expect("counts");
    assert_eq!(counts.unavailable, 1);
    assert_eq!(counts.unreachable, 1);
    assert_eq!(counts.unknown, 1);
    assert_eq!(counts.not_fetched(), 3);
}

/// Scenario: a ride keyed locally was retired as unreachable while nothing
/// upstream knew it, and is uploaded later.
///
/// Expected behaviour: the id the upload records makes the ride askable, so it
/// returns to the queue with a fresh count. A track retired for another reason
/// keeps its state when the upload's answer arrives twice.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_upload_returns_a_retired_local_ride_to_the_queue() {
    let key = veloqrs::mint_local_activity_id();
    let (_dir, path, mut engine) = seeded_engine(&[key.as_str(), "i7"]);
    crate::fixture_support::hold_synced_rows_for_intervals(
        &Connection::open(&path).expect("open directly"),
    );
    for id in [key.as_str(), "i7"] {
        for _ in 0..ELEVATION_ATTEMPT_LIMIT {
            engine
                .record_elevation_attempts(&[id.to_string()], ELEVATION_ATTEMPT_LIMIT)
                .expect("count the ask");
        }
    }
    assert!(!queue_ids(&engine).contains(&key), "retired before upload");

    assert!(engine.record_upload(&key, "i4242").expect("record"));

    assert!(queue_ids(&engine).contains(&key), "now askable upstream");
    assert_eq!(stored_attempts(&path, &key), 0);
    assert_eq!(
        stored_states(&path),
        {
            let mut expected = vec![
                (key.clone(), i64::from(UNKNOWN)),
                ("i7".to_string(), i64::from(UNREACHABLE)),
            ];
            expected.sort();
            expected
        },
        "an unrelated retired track is untouched"
    );
}

fn stored_source(path: &Path, id: &str) -> i64 {
    let conn = Connection::open(path).expect("reopen database");
    conn.query_row(
        "SELECT elevation_source FROM gps_tracks WHERE activity_id = ?",
        params![id],
        |row| row.get(0),
    )
    .expect("read source")
}

/// Scenario: a library from the oldest supported release holds a stored track
/// and opens on this build. Nothing it holds says which altitude series its
/// points carry.
///
/// Expected behaviour: the column is added with the row at unknown, and the
/// stored track is untouched.
#[test]
fn upgrading_from_v12_reaches_the_source_column_at_unknown() {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");

    let conn = seed_at_version(&path, 12);
    assert!(
        !columns_of(&conn, "gps_tracks").contains(&"elevation_source".to_string()),
        "the seed must predate the column, or the test proves nothing"
    );
    conn.execute(
        "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
         VALUES ('legacy', 'Ride', 46.2, 46.3, 7.3, 7.4)",
        [],
    )
    .expect("insert legacy activity");
    let blob: Vec<u8> = (0..2000u32).map(|i| (i % 251) as u8).collect();
    conn.execute(
        "INSERT INTO gps_tracks (activity_id, track_data, point_count)
         VALUES ('legacy', ?1, 500)",
        params![blob],
    )
    .expect("insert legacy track");
    drop(conn);

    drop(engine_at(&path));

    let conn = Connection::open(&path).expect("reopen upgraded");
    assert!(
        columns_of(&conn, "gps_tracks").contains(&"elevation_source".to_string()),
        "the upgrade must add the column"
    );
    assert_eq!(stored_source(&path, "legacy"), 0);
    assert_eq!(
        conn.query_row(
            "SELECT track_data FROM gps_tracks WHERE activity_id = 'legacy'",
            [],
            |r| r.get::<_, Vec<u8>>(0)
        )
        .expect("read legacy track_data"),
        blob,
        "the upgrade must not rewrite or truncate a stored track"
    );
}

/// Scenario: a library from the release before the column holds tracks whose
/// elevation was fetched, one of them from the device series. Nothing recorded
/// which.
///
/// Expected behaviour: every fetched row reads unknown, never corrected, and
/// keeps its fetched state, so the climb read cannot rank it as corrected
/// before the backfill has asked.
#[test]
fn upgrading_a_fetched_library_leaves_every_source_unknown() {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");

    let conn = seed_at_version(&path, 60);
    // The provenance columns the hooks of that release had already added.
    conn.execute_batch(
        "ALTER TABLE gps_tracks ADD COLUMN elevation_state INTEGER NOT NULL DEFAULT 0;
         ALTER TABLE gps_tracks ADD COLUMN elevation_attempts INTEGER NOT NULL DEFAULT 0;
         INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
             VALUES ('ridge', 'Ride', 46.2, 46.3, 7.3, 7.4),
                    ('valley', 'Ride', 46.2, 46.3, 7.3, 7.4);
         INSERT INTO gps_tracks (activity_id, track_data, point_count, elevation_state)
             VALUES ('ridge', X'00', 3, 1), ('valley', X'00', 3, 2);",
    )
    .expect("seed fetched rows");
    assert!(!columns_of(&conn, "gps_tracks").contains(&"elevation_source".to_string()));
    drop(conn);

    drop(engine_at(&path));

    assert_eq!(stored_source(&path, "ridge"), 0);
    assert_eq!(stored_source(&path, "valley"), 0);
    assert_eq!(
        stored_states(&path),
        vec![("ridge".to_string(), 1), ("valley".to_string(), 2)],
        "the upgrade keeps each row's state"
    );
}
