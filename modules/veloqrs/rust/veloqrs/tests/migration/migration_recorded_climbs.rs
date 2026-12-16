//! Scenario: a library from the last release is opened by the build that shows
//! a map-corrected activity the climb its own file recorded.
//!
//! Expected behaviour: the upgrade keeps every row of every table, settles
//! nothing, and leaves the stored activities due a refetch that says which of
//! them were corrected; a corrected one then owes its recorded climb.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use std::collections::BTreeMap;
use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::persistence::recorded_climbs;

fn row_counts(conn: &Connection) -> BTreeMap<String, i64> {
    tables_at(conn)
        .into_iter()
        .map(|table| {
            let count = row_count(conn, &table).expect("count");
            (table, count)
        })
        .collect()
}

#[test]
fn an_upgrade_keeps_every_row_and_a_corrected_activity_owes_its_recorded_climb() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let conn = Connection::open(&path).unwrap();
    replay_library(&conn, latest_release().library.expect("a library fixture"));
    let before = row_counts(&conn);
    let (id, date): (String, i64) = conn
        .query_row(
            "SELECT activity_id, date FROM activity_bodies
             WHERE json_valid(raw) ORDER BY activity_id LIMIT 1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .expect("the fixture holds a body");
    drop(conn);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    drop(engine);

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    let after = row_counts(&conn);
    for (table, count) in &before {
        let kept = after.get(table).copied().unwrap_or(0);
        assert!(kept >= *count, "{table} held {count} rows and keeps {kept}");
    }
    assert_eq!(after.get("recorded_climbs").copied(), Some(0));
    let fetched_with: String = conn
        .query_row(
            "SELECT value FROM settings WHERE key = '__activity_body_fields'",
            [],
            |row| row.get(0),
        )
        .expect("the field set the bodies were fetched with");
    assert!(!fetched_with.contains("use_elevation_correction"));

    // The refetch writes the body again, now saying it was corrected.
    conn.execute(
        "UPDATE activity_bodies
         SET raw = json_set(raw, '$.use_elevation_correction', json('true'))
         WHERE activity_id = ?1 AND date = ?2",
        rusqlite::params![id, date],
    )
    .unwrap();
    let owed = recorded_climbs::owed(&conn).unwrap();
    assert!(owed.iter().any(|climb| climb.activity_id == id), "{owed:?}");
}
