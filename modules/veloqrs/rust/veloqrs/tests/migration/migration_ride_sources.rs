//! Ride sources on a library upgraded from the last release.
//!
//! Expected behaviour: every activity the last release held is still there,
//! and each one is known by the source its key or its original names.

use super::migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

/// One `ride_holders` row: activity, kind, upstream ref, first seen, account, gone at, connected.
type HolderRow = (String, String, String, i64, String, Option<i64>, i64);

#[test]
fn an_upgraded_library_keeps_every_ride_and_backfills_one_source_each() {
    let _serial_state = super::serial_state();
    let release = latest_release();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");
    let conn = Connection::open(&path).expect("open fixture");
    conn.execute_batch(release.library.expect("the latest release has a library"))
        .expect("replay fixture");
    conn.execute(
        "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng, created_at) VALUES ('src-garmin-4242', 'Ride', 0, 0, 0, 0, 7)",
        [],
    )
    .expect("a Garmin row");
    let before: i64 = conn
        .query_row("SELECT COUNT(*) FROM activities", [], |r| r.get(0))
        .unwrap();
    drop(conn);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open engine");
    engine.load().expect("load");
    drop(engine);

    let conn = Connection::open(&path).expect("reopen");
    let after: i64 = conn
        .query_row("SELECT COUNT(*) FROM activities", [], |r| r.get(0))
        .unwrap();
    assert_eq!(before, after, "no ride is lost");
    let garmin: String = conn
        .query_row(
            "SELECT upstream_ref FROM ride_sources WHERE activity_id = 'src-garmin-4242' AND kind = 'garmin'",
            [],
            |r| r.get(0),
        )
        .expect("the Garmin row is known by its id");
    assert_eq!(garmin, "4242");
    let unsourced: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM activities a WHERE a.id LIKE 'i%'
             AND NOT EXISTS (SELECT 1 FROM ride_sources s WHERE s.activity_id = a.id)",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(unsourced, 0);
}

#[test]
fn an_upgraded_phone_ride_is_held_by_its_phone_source() {
    let _serial_state = super::serial_state();
    let release = RELEASES
        .iter()
        .find(|r| r.name == "0.4.0")
        .expect("the 0.4.0 library");
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");
    let conn = Connection::open(&path).expect("open fixture");
    conn.execute_batch(release.library.expect("the 0.4.0 release has a library"))
        .expect("replay fixture");
    conn.execute_batch(
        "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng, created_at)
         VALUES ('local-orphan', 'Ride', 0, 0, 0, 0, 7),
                ('local-recording-r2', 'Ride', 0, 0, 0, 0, 8);
         INSERT INTO recordings (id, fit_path, activity_type, name, start_time, duration_seconds,
                                 distance_meters, created_at, upload_status, engine_activity_id)
         VALUES ('r2', 'recordings/r2.fit', 'Ride', 'Ride r2', 0, 3600, 20000, 8, 'uploaded',
                 'local-recording-r2');",
    )
    .expect("a phone ride with no recording and one with its recording");
    let before: i64 = conn
        .query_row("SELECT COUNT(*) FROM activities", [], |r| r.get(0))
        .unwrap();
    drop(conn);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open engine");
    engine.load().expect("load");
    drop(engine);

    let conn = Connection::open(&path).expect("reopen");
    let after: i64 = conn
        .query_row("SELECT COUNT(*) FROM activities", [], |r| r.get(0))
        .unwrap();
    assert_eq!(before, after, "no ride is lost");
    let phone_refs = |activity: &str| -> Vec<String> {
        conn.prepare(
            "SELECT upstream_ref FROM ride_sources
             WHERE activity_id = ?1 AND kind = 'phone' ORDER BY upstream_ref",
        )
        .unwrap()
        .query_map([activity], |r| r.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
    };
    assert_eq!(phone_refs("local-orphan"), vec!["local-orphan"]);
    assert_eq!(phone_refs("local-recording-r2"), vec!["r2"]);
}

/// Scenario: a 0.4.0 library holding a synced ride, a Garmin ride, an imported
/// file kept as an original and a phone ride, with intervals.icu and a Garmin
/// key connected under their accounts, is opened by this build.
///
/// Expected behaviour: every holder the library had is kept, the intervals.icu
/// and Garmin holders carry their source's account and the others none, each
/// is connected, and no ride is lost.
#[test]
fn an_upgraded_library_keeps_every_holder_under_its_source_account() {
    use rusqlite_migration::{M, Migrations};
    use veloqrs::persistence::SourceKind;

    let _serial_state = super::serial_state();
    let release = RELEASES
        .iter()
        .find(|r| r.user_version == 79)
        .expect("the 0.4.0 library");
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");
    let mut conn = Connection::open(&path).expect("open fixture");
    replay_library(
        &conn,
        release.library.expect("the 0.4.0 release has a library"),
    );
    conn.execute_batch(
        "INSERT OR REPLACE INTO settings (key, value) VALUES ('__athlete_id', 'i4242');
         INSERT OR REPLACE INTO settings (key, value) VALUES ('__garmin_connector_enabled', 'true');
         INSERT INTO activities (id, intervals_id, sport_type, min_lat, max_lat, min_lng, max_lng, created_at)
         VALUES ('i777', 'i777', 'Ride', 0, 0, 0, 0, 5),
                ('src-garmin-4242', NULL, 'Ride', 0, 0, 0, 0, 6),
                ('src-file-0123456789abcdef', NULL, 'Ride', 0, 0, 0, 0, 7),
                ('local-x', NULL, 'Ride', 0, 0, 0, 0, 8);",
    )
    .expect("one ride of each source");
    let migrate_to = |conn: &mut Connection, upto: u32| {
        let scripts: Vec<M> = PersistentEngine::migration_scripts()[..upto as usize]
            .iter()
            .copied()
            .map(M::up)
            .collect();
        Migrations::new(scripts).to_latest(conn).expect("migrate");
    };
    migrate_to(
        &mut conn,
        version_before(include_str!(
            "../../src/migrations/m20261209_010000_ride_sources.sql"
        )),
    );
    keep_original_as_first_stored(
        &conn,
        "src-file-0123456789abcdef",
        "file",
        "fit",
        b"a file",
        7,
    );
    migrate_to(
        &mut conn,
        version_before(include_str!(
            "../../src/migrations/m20261214_074415_ride_holders.sql"
        )),
    );
    conn.execute(
        "UPDATE library_sources SET account_ref = '55' WHERE kind = 'garmin'",
        [],
    )
    .expect("the Garmin key names its account");
    let holders_before: Vec<(String, String, String, i64)> = conn
        .prepare(
            "SELECT activity_id, kind, upstream_ref, first_seen FROM ride_sources
             ORDER BY kind, upstream_ref",
        )
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    let kinds: Vec<&str> = holders_before.iter().map(|h| h.1.as_str()).collect();
    for kind in ["intervals", "garmin", "file", "phone"] {
        assert!(kinds.contains(&kind), "the library holds a {kind} holder");
    }
    let rides_before = row_count(&conn, "activities");
    drop(conn);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open engine");
    engine.load().expect("load");
    drop(engine);

    let conn = Connection::open(&path).expect("reopen");
    assert_eq!(user_version(&conn), latest_version());
    assert_eq!(
        row_count(&conn, "activities"),
        rides_before,
        "no ride is lost"
    );
    let holders_after: Vec<HolderRow> = conn
        .prepare(
            "SELECT activity_id, kind, upstream_ref, first_seen, account_ref, gone_at, connected
             FROM ride_holders ORDER BY kind, upstream_ref",
        )
        .unwrap()
        .query_map([], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
                r.get(6)?,
            ))
        })
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    let expected: Vec<HolderRow> = holders_before
        .into_iter()
        .map(|(activity_id, kind, upstream_ref, first_seen)| {
            let account = match kind.as_str() {
                "intervals" => "i4242",
                "garmin" => "55",
                _ => "",
            };
            let kind = SourceKind::parse_any(&kind)
                .expect("a known word")
                .as_str()
                .to_string();
            (
                activity_id,
                kind,
                upstream_ref,
                first_seen,
                account.to_string(),
                None,
                1,
            )
        })
        .collect();
    assert_eq!(holders_after, expected);
}
