//! Scenario: a library from the 0.4.0 release, at schema 79, is opened by the
//! build that keeps the athlete's own name, sport, description and effort for
//! an activity.
//!
//! Expected behaviour: the upgrade keeps every row of every table, starts with
//! no edits, and an edit made on the upgraded library is laid over the body a
//! later write stores.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use std::collections::BTreeMap;
use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::persistence::activity_edits::ActivityEdit;

fn release_040() -> &'static Release {
    RELEASES
        .iter()
        .find(|release| release.user_version == 79)
        .expect("the 0.4.0 release")
}

fn row_counts(conn: &Connection) -> BTreeMap<String, i64> {
    tables_at(conn)
        .into_iter()
        .map(|table| {
            let count = row_count(conn, &table).expect("count");
            (table, count)
        })
        .collect()
}

fn name_of(conn: &Connection, id: &str) -> Option<String> {
    conn.query_row(
        "SELECT json_extract(raw, '$.name') FROM activity_bodies WHERE activity_id = ?1",
        [id],
        |row| row.get(0),
    )
    .unwrap()
}

#[test]
fn a_released_library_keeps_every_row_and_takes_an_edit_after_the_upgrade() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let conn = Connection::open(&path).unwrap();
    conn.execute_batch(release_040().library.expect("a library fixture"))
        .unwrap();
    let before = row_counts(&conn);
    let (id, raw): (String, String) = conn
        .query_row(
            "SELECT activity_id, raw FROM activity_bodies
             WHERE json_valid(raw) ORDER BY activity_id LIMIT 1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .expect("the fixture holds a body");
    drop(conn);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    engine
        .set_activity_edit(
            &id,
            &ActivityEdit {
                name: Some("Renamed after the upgrade".into()),
                ..ActivityEdit::default()
            },
        )
        .expect("edited");
    drop(engine);

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    let after = row_counts(&conn);
    for (table, count) in &before {
        let kept = after.get(table).copied().unwrap_or(0);
        assert!(kept >= *count, "{table} held {count} rows and keeps {kept}");
    }
    assert_eq!(after.get("activity_edits").copied(), Some(1));

    conn.execute(
        "UPDATE activity_bodies SET raw = ?2 WHERE activity_id = ?1",
        [&id, &raw],
    )
    .unwrap();
    assert_eq!(
        name_of(&conn, &id).as_deref(),
        Some("Renamed after the upgrade"),
        "a body stored again carries the edit"
    );
}
