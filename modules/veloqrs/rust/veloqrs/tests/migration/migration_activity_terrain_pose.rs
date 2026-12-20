//! Scenario: a library from before the engine stored a 3D pose per activity is
//! opened by this build: once from the schema the 0.3.x releases shipped, and
//! once from each later release's own library.
//!
//! Expected behaviour: the upgrade adds an empty pose table and keeps every
//! activity and every track as they were, and a pose can then be stored for
//! an activity the library holds.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use std::path::Path;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

/// Every activity's key and every track, which the pose table hangs from.
/// Other columns are left out: migrations in the chain since rewrite some of
/// them on purpose, and their own tests hold them.
fn rides(conn: &Connection) -> Vec<Vec<String>> {
    let mut rows = rows_of(conn, "activities", &["id".to_string()]);
    rows.extend(rows_of(
        conn,
        "gps_tracks",
        &["activity_id".to_string(), "track_data".to_string()],
    ));
    rows
}

fn upgraded(path: &Path, before: &[Vec<String>], from: &str) {
    drop(PersistentEngine::new(path.to_str().unwrap()).expect("open and migrate"));

    let conn = Connection::open(path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    assert_eq!(
        row_count(&conn, "activity_terrain_pose"),
        Some(0),
        "an upgrade from {from} starts with no pose"
    );
    assert_eq!(
        rides(&conn),
        before,
        "an upgrade from {from} keeps every activity and track"
    );

    let held: Option<String> = conn
        .query_row("SELECT id FROM activities LIMIT 1", [], |r| r.get(0))
        .ok();
    if let Some(id) = held {
        conn.execute(
            "INSERT INTO activity_terrain_pose (activity_id, bearing, pitch, rule_version)
             VALUES (?1, 130.0, 35.0, 1)",
            [&id],
        )
        .unwrap_or_else(|e| panic!("a pose stores against {from}'s activity: {e}"));
    }
}

#[test]
fn an_upgrade_from_the_released_schema_starts_with_no_pose() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let seeded = seed_at_version(&path, 12);
    assert!(!tables_at(&seeded).contains(&"activity_terrain_pose".to_string()));
    let before = rides(&seeded);
    drop(seeded);

    upgraded(&path, &before, "v12");
}

#[test]
fn an_upgrade_from_each_release_library_keeps_its_rides_and_starts_with_no_pose() {
    let _serial = super::serial_state();
    let libraries: Vec<_> = RELEASES
        .iter()
        .filter_map(|release| release.library.map(|sql| (release, sql)))
        .collect();
    assert!(
        !libraries.is_empty(),
        "no release carries a library fixture"
    );
    for (release, sql) in libraries {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("routes.db");
        let conn = Connection::open(&path).unwrap();
        replay_library(&conn, sql);
        assert!(!tables_at(&conn).contains(&"activity_terrain_pose".to_string()));
        let before = rides(&conn);
        assert!(!before.is_empty(), "{} holds rides", release.name);
        drop(conn);

        upgraded(&path, &before, release.name);
    }
}
