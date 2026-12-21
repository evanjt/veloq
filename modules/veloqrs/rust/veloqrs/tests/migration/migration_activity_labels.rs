//! Scenario: a library from the 0.4.0 release, at schema 79, is opened by the
//! build that keeps the labels the athlete puts on activities.
//!
//! Expected behaviour: the upgraded library starts with no labels, a label set
//! on it is read back, and still read after the activity's body is stored
//! again.

use super::migration_support;
use super::released_upgrades::upgraded_040;

use migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::persistence::activity_labels;

#[test]
fn an_upgraded_library_takes_a_label() {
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
    let conn = Connection::open(&path).unwrap();
    assert_eq!(row_count(&conn, "activity_labels").unwrap(), 0);
    drop(conn);
    engine
        .set_activity_labels(std::slice::from_ref(&id), &["Hill repeats".to_owned()], &[])
        .expect("labelled");
    drop(engine);

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    assert_eq!(row_count(&conn, "activity_labels"), Some(1));

    conn.execute(
        "UPDATE activity_bodies SET raw = ?2 WHERE activity_id = ?1",
        [&id, &raw],
    )
    .unwrap();
    assert_eq!(
        activity_labels::of(&conn, &id).unwrap(),
        vec!["Hill repeats".to_owned()],
        "a body stored again keeps the label"
    );
}
