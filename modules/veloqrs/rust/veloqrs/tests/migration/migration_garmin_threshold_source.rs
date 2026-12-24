//! Scenario: a library stored every figure an activity file carried under the
//! files source, whatever held the file, and opens on this build.
//!
//! Expected behaviour: a figure dated at a ride only Garmin holds moves to
//! Garmin, a figure dated at an imported file's ride stays under files, and a
//! ride both hold keeps its figure under files. Nothing is lost.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

const SCRIPT: &str =
    include_str!("../../src/migrations/m20261223_011500_garmin_threshold_source.sql");

fn hold(conn: &Connection, id: &str, kind: &str, at: i64) {
    conn.execute(
        "INSERT OR IGNORE INTO activity_bodies (activity_id, date, raw) VALUES (?1, ?2, '{}')",
        rusqlite::params![id, at],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO ride_sources (activity_id, kind, upstream_ref, first_seen)
         VALUES (?1, ?2, ?1 || ?2, 0)",
        rusqlite::params![id, kind],
    )
    .unwrap();
}

fn figure(conn: &Connection, field: &str, at: i64) {
    conn.execute(
        "INSERT INTO athlete_thresholds (sport_key, field, value, effective_from, source)
         VALUES ('ride', ?1, 250, ?2, 'files')",
        rusqlite::params![field, at],
    )
    .unwrap();
}

#[test]
fn a_figure_only_garmin_held_moves_to_garmin_and_the_rest_stay() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    {
        let conn = seed_at_version(&path, version_before(SCRIPT));
        hold(&conn, "g", "garmin", 1_000);
        hold(&conn, "f", "file", 2_000);
        hold(&conn, "both", "garmin", 3_000);
        hold(&conn, "both", "file", 3_000);
        for at in [1_000, 2_000, 3_000] {
            figure(&conn, "ftp", at);
        }
    }
    drop(PersistentEngine::new(path.to_str().unwrap()).expect("open and migrate"));

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    let rows: Vec<(i64, String)> = conn
        .prepare("SELECT effective_from, source FROM athlete_thresholds ORDER BY effective_from")
        .unwrap()
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(
        rows,
        vec![
            (1_000, "garmin".to_string()),
            (2_000, "files".to_string()),
            (3_000, "files".to_string()),
        ]
    );
}
