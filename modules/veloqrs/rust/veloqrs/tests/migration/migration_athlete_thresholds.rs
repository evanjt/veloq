//! Scenario: a library from before the hand-set figures were dated is opened by
//! this build, once from the schema the first 0.4 release shipped and once from
//! the schema just before the table, holding the undated map of figures.
//!
//! Expected behaviour: the upgrade keeps every activity and track, moves each
//! figure of the map into the table to hold from the start of history with the
//! profile figures under the athlete, removes the map, and a second open moves
//! nothing again.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use std::path::Path;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

fn library_id_rows(conn: &Connection) -> i64 {
    conn.query_row(
        "SELECT COUNT(*) FROM settings WHERE key = '__library_id'",
        [],
        |row| row.get(0),
    )
    .unwrap()
}

fn count(conn: &Connection, table: &str) -> i64 {
    conn.query_row(&format!("SELECT count(*) FROM {table}"), [], |row| {
        row.get(0)
    })
    .expect(table)
}

fn count_where(conn: &Connection, table: &str, clause: &str) -> i64 {
    conn.query_row(
        &format!("SELECT count(*) FROM {table} WHERE {clause}"),
        [],
        |row| row.get(0),
    )
    .expect(table)
}

fn reopen(path: &Path) {
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
}

fn figures(conn: &Connection) -> Vec<(String, String, f64, Option<i64>)> {
    conn.prepare(
        "SELECT sport_key, field, value, effective_from FROM athlete_thresholds
         ORDER BY sport_key, field",
    )
    .unwrap()
    .query_map([], |row| {
        Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
    })
    .unwrap()
    .collect::<Result<_, _>>()
    .unwrap()
}

fn upgrade(path: &Path, map: Option<&str>) -> Vec<(String, String, f64, Option<i64>)> {
    let before = {
        let conn = Connection::open(path).unwrap();
        assert!(!tables_at(&conn).contains(&"athlete_thresholds".to_string()));
        if let Some(map) = map {
            conn.execute(
                "INSERT INTO settings (key, value) VALUES ('__threshold_overrides', ?1)",
                [map],
            )
            .unwrap();
        }
        (
            count(&conn, "activities"),
            count(&conn, "gps_tracks"),
            // A signed-in library's athlete id moves into the sources table.
            count(&conn, "settings")
                - i64::from(map.is_some())
                - count_where(&conn, "settings", "key = '__athlete_id'"),
        )
    };

    reopen(path);
    let conn = Connection::open(path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    assert_eq!(
        (
            count(&conn, "activities"),
            count(&conn, "gps_tracks"),
            // The open mints the library's own id, which is a new row, not a kept one.
            count(&conn, "settings") - library_id_rows(&conn)
        ),
        before,
        "every row is kept, the map leaves the settings and the athlete id moves to the sources"
    );
    let moved = figures(&conn);
    drop(conn);

    reopen(path);
    assert_eq!(figures(&Connection::open(path).unwrap()), moved);
    moved
}

#[test]
fn an_upgrade_from_the_first_0_4_release_keeps_every_row_and_starts_with_no_figures() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let release = RELEASES
        .iter()
        .find(|release| release.name == "0.4.0")
        .expect("the 0.4.0 release row");
    assert_eq!(release.user_version, 79);
    Connection::open(&path)
        .unwrap()
        .execute_batch(release.library.expect("a library fixture"))
        .unwrap();

    assert!(upgrade(&path, None).is_empty());
}

#[test]
fn an_upgrade_moves_the_undated_map_into_the_table() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    drop(seed_at_version(
        &path,
        version_before(include_str!(
            "../../src/migrations/m20261209_010100_athlete_thresholds.sql"
        )),
    ));

    let moved = upgrade(
        &path,
        Some(
            r#"{"Ride":{"ftp":250.0,"weight_kg":70.0},"Run":{"threshold_pace":3.5,"resting_hr":48.0},"__athlete":{"weight_kg":72.0}}"#,
        ),
    );

    let row =
        |key: &str, field: &str, value: f64| (key.to_string(), field.to_string(), value, None);
    assert_eq!(
        moved,
        vec![
            row("Ride", "ftp", 250.0),
            row("Run", "threshold_pace", 3.5),
            row("__athlete", "resting_hr", 48.0),
            row("__athlete", "weight_kg", 72.0),
        ],
        "the athlete's own weight stays over the one filed under a sport"
    );
}

fn sourced(conn: &Connection) -> Vec<(String, String, String, f64, Option<i64>)> {
    conn.prepare(
        "SELECT source, sport_key, field, value, effective_from FROM athlete_thresholds
         ORDER BY source, sport_key, field, effective_from",
    )
    .unwrap()
    .query_map([], |row| {
        Ok((
            row.get(0)?,
            row.get(1)?,
            row.get(2)?,
            row.get(3)?,
            row.get(4)?,
        ))
    })
    .unwrap()
    .collect::<Result<_, _>>()
    .unwrap()
}

/// Scenario: a library left by the first 0.4 release, holding the undated
/// hand-set map and the dated list of file figures an earlier build kept in
/// the settings, is opened by this build.
///
/// Expected behaviour: the map's figures become the athlete's rows from the
/// start of history, the list's become rows under the files source at the
/// moment each file gave them, both keys leave the settings, and a second open
/// changes nothing.
#[test]
fn an_upgrade_from_the_first_0_4_release_keeps_the_hand_set_map_and_the_file_figures() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let release = RELEASES
        .iter()
        .find(|release| release.name == "0.4.0")
        .expect("the 0.4.0 release row");
    {
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch(release.library.expect("a library fixture"))
            .unwrap();
        conn.execute(
            "INSERT INTO settings (key, value) VALUES ('__threshold_overrides', ?1)",
            [r#"{"Ride":{"ftp":250.0,"weight_kg":70.0},"Run":{"threshold_pace":3.5}}"#],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO settings (key, value) VALUES ('__file_thresholds', ?1)",
            [r#"[{"sport":"Ride","at":864000,"ftp":240.0,"max_hr":199.0},{"sport":"Run","at":1296000,"threshold_hr":180.0}]"#],
        )
        .unwrap();
    }

    reopen(&path);
    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    let left: i64 = conn
        .query_row(
            "SELECT count(*) FROM settings
             WHERE key IN ('__threshold_overrides', '__file_thresholds')",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(left, 0, "both keys leave the settings");
    let row = |source: &str, key: &str, field: &str, value: f64, from: Option<i64>| {
        (
            source.to_string(),
            key.to_string(),
            field.to_string(),
            value,
            from,
        )
    };
    let moved = sourced(&conn);
    assert_eq!(
        moved,
        vec![
            row("athlete", "Ride", "ftp", 250.0, None),
            row("athlete", "Run", "threshold_pace", 3.5, None),
            row("athlete", "__athlete", "weight_kg", 70.0, None),
            row("files", "Ride", "ftp", 240.0, Some(864_000)),
            row("files", "Ride", "max_hr", 199.0, Some(864_000)),
            row("files", "Run", "threshold_hr", 180.0, Some(1_296_000)),
        ]
    );
    drop(conn);

    reopen(&path);
    assert_eq!(sourced(&Connection::open(&path).unwrap()), moved);
}
