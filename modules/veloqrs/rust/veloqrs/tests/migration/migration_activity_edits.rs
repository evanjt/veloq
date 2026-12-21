//! Scenario: a library from the 0.4.0 release, at schema 79, is opened by the
//! build that keeps the athlete's own name, sport, description and effort for
//! an activity.
//!
//! Expected behaviour: the upgraded library starts with no edits, and an edit made on the upgraded library is laid over the body a
//! later write stores.

use super::migration_support;
use super::released_upgrades::upgraded_040;

use migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::persistence::activity_edits::ActivityEdit;

fn name_of(conn: &Connection, id: &str) -> Option<String> {
    conn.query_row(
        "SELECT json_extract(raw, '$.name') FROM activity_bodies WHERE activity_id = ?1",
        [id],
        |row| row.get(0),
    )
    .unwrap()
}

#[test]
fn an_upgraded_library_takes_an_edit() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = upgraded_040().copy_after_into(dir.path());
    let conn = Connection::open(&path).unwrap();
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
    assert_eq!(row_count(&conn, "activity_edits"), Some(1));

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
