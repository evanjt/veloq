//! Which source gave each part of a ride, on a library from the 0.4.0 release.
//!
//! Expected behaviour: every ride's track and series are known by the source
//! that gave them, a part the ride does not hold has no row, and no ride is
//! lost.

use super::migration_support::*;
use rusqlite::Connection;
use rusqlite_migration::{M, Migrations};
use tempfile::TempDir;
use veloqrs::PersistentEngine;

const SERVED: &str = "i777";
const GARMIN: &str = "src-garmin-4242";
const IMPORTED: &str = "src-file-0123456789abcdef";
const RECORDED: &str = "local-recording-r2";
const HEALTH: &str = "src-health-connect-abc";
const SAMPLE: &str = "demo-ride-1";
/// A ride intervals.icu holds whose track and series came from a file.
const FILLED: &str = "i778";
/// A ride intervals.icu holds beside a file that did not match its samples.
const REFUSED: &str = "i779";

const RIDES: &[&str] = &[
    SERVED, GARMIN, IMPORTED, RECORDED, HEALTH, SAMPLE, FILLED, REFUSED,
];

fn migrate_to(conn: &mut Connection, upto: u32) {
    let scripts: Vec<M> = PersistentEngine::migration_scripts()[..upto as usize]
        .iter()
        .copied()
        .map(M::up)
        .collect();
    Migrations::new(scripts).to_latest(conn).expect("migrate");
}

/// Give `id` a row, a track and a heart rate series copied from a ride the
/// released library holds.
fn add_ride(conn: &Connection, id: &str) {
    conn.execute(
        "INSERT INTO activities (id, intervals_id, sport_type, min_lat, max_lat, min_lng, max_lng,
                                 created_at)
         VALUES (?1, CASE WHEN ?1 GLOB 'i[0-9]*' THEN ?1 END, 'Ride', 0, 0, 0, 0, 5)",
        [id],
    )
    .expect("the ride's row");
    conn.execute(
        "INSERT INTO gps_tracks (activity_id, track_data, point_count)
         SELECT ?1, track_data, point_count FROM gps_tracks WHERE activity_id = 'lib-ride-1'",
        [id],
    )
    .expect("the ride's track");
    conn.execute(
        "INSERT INTO activity_streams (activity_id, kind, data, sample_count, updated_at)
         SELECT ?1, kind, data, sample_count, updated_at
         FROM activity_streams WHERE activity_id = 'lib-ride-1'",
        [id],
    )
    .expect("the ride's series");
}

fn parts_of(conn: &Connection, id: &str) -> Vec<(String, String)> {
    conn.prepare("SELECT part, origin FROM ride_parts WHERE activity_id = ?1 ORDER BY part")
        .expect("the parts table")
        .query_map([id], |row| Ok((row.get(0)?, row.get(1)?)))
        .expect("read the parts")
        .collect::<Result<_, _>>()
        .expect("read the parts")
}

fn origin_of(conn: &Connection, id: &str, part: &str) -> Option<String> {
    parts_of(conn, id)
        .into_iter()
        .find(|(held, _)| held == part)
        .map(|(_, origin)| origin)
}

/// The 0.4.0 library with one ride of each source, upgraded by this build.
fn upgraded(dir: &TempDir) -> Connection {
    let release = RELEASES
        .iter()
        .find(|release| release.user_version == 79)
        .expect("the 0.4.0 library");
    let path = dir.path().join("routes.db");
    let mut conn = Connection::open(&path).expect("open fixture");
    replay_library(&conn, release.library.expect("the release has a library"));
    for id in RIDES {
        add_ride(&conn, id);
    }
    conn.execute_batch(
        "INSERT INTO activity_bodies (activity_id, date, raw, updated_at, intervals_id)
         VALUES ('i777', 5, '{\"id\":\"i777\",\"icu_training_load\":61}', 5, 'i777'),
                ('src-file-0123456789abcdef', 5, '{\"id\":\"src-file-0123456789abcdef\"}', 5, NULL);
         INSERT INTO interval_bodies (activity_id, raw) VALUES
             ('i777', '{}'), ('i778', '{}'), ('local-recording-r2', '{}');
         INSERT INTO exercise_sets (activity_id, set_order, exercise_category, set_type)
         VALUES ('i777', 0, 2, 0), ('local-recording-r2', 0, 2, 0);
         INSERT INTO recordings (id, fit_path, activity_type, name, start_time, duration_seconds,
                                 distance_meters, created_at, upload_status, engine_activity_id)
         VALUES ('r2', 'recordings/r2.fit', 'Ride', 'Ride r2', 0, 3600, 20000, 8, 'local',
                 'local-recording-r2');",
    )
    .expect("the bodies, laps and sets");
    migrate_to(
        &mut conn,
        version_before(include_str!(
            "../../src/migrations/m20261209_010000_ride_sources.sql"
        )),
    );
    keep_original_as_first_stored(&conn, IMPORTED, "file", "fit", b"a file", 7);
    keep_original_as_first_stored(&conn, FILLED, "garmin", "fit", b"a filled ride", 7);
    keep_original_as_first_stored(&conn, REFUSED, "garmin", "fit", b"a refused file", 7);
    conn.execute_batch(
        "INSERT INTO file_track_checks (activity_id, file_records, server_records, supplied)
         VALUES ('i778', 120, NULL, 1), ('i779', 120, 119, 0);",
    )
    .expect("the checks of the two files");
    drop(conn);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open engine");
    engine.load().expect("load");
    drop(engine);
    Connection::open(&path).expect("reopen")
}

#[test]
fn an_upgraded_library_knows_the_source_of_each_rides_parts() {
    let _serial_state = super::serial_state();
    let dir = TempDir::new().expect("tempdir");
    let conn = upgraded(&dir);

    for (id, origin) in [
        (SERVED, "intervals"),
        (GARMIN, "garmin"),
        (IMPORTED, "files"),
        (RECORDED, "phone"),
        (HEALTH, "health_connect"),
        (FILLED, "garmin"),
        (REFUSED, "intervals"),
    ] {
        for part in ["series", "track"] {
            assert_eq!(
                origin_of(&conn, id, part).as_deref(),
                Some(origin),
                "{part} of {id}"
            );
        }
    }
    let released_rides = 4;
    assert_eq!(
        row_count(&conn, "activities"),
        Some(released_rides + RIDES.len() as i64),
        "no ride is lost"
    );
}

/// Expected behaviour: a part the ride does not hold has no row, the figures
/// follow their own mark, and sample rides name no source.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_backfill_stamps_only_the_parts_a_ride_holds() {
    let _serial_state = super::serial_state();
    let dir = TempDir::new().expect("tempdir");
    let conn = upgraded(&dir);

    let held = |pairs: &[(&str, &str)]| -> Vec<(String, String)> {
        pairs
            .iter()
            .map(|(part, origin)| ((*part).to_string(), (*origin).to_string()))
            .collect()
    };
    assert_eq!(
        parts_of(&conn, SERVED),
        held(&[
            ("laps", "intervals"),
            ("series", "intervals"),
            ("server_figures", "intervals"),
            ("strength", "intervals"),
            ("track", "intervals"),
        ])
    );
    assert_eq!(
        parts_of(&conn, IMPORTED),
        held(&[("series", "files"), ("track", "files")])
    );
    assert_eq!(
        parts_of(&conn, RECORDED),
        held(&[
            ("laps", "phone"),
            ("series", "phone"),
            ("strength", "phone"),
            ("track", "phone"),
        ])
    );
    assert_eq!(parts_of(&conn, SAMPLE), held(&[]));
    // No ride of the released library was scored on the phone, so none has
    // figures named.
    let figures: i64 = conn
        .query_row(
            "SELECT count(*) FROM ride_parts WHERE part IN ('figures', 'zones')",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(figures, 0);
}
