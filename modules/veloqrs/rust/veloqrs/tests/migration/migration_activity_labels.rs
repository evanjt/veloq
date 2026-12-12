//! Scenario: a library from the 0.4.0 release, at schema 79, is opened by the
//! build that keeps the labels the athlete puts on activities.
//!
//! Expected behaviour: the upgrade keeps every row of every table, starts with
//! no labels, and a label set on the upgraded library is read back, and still
//! read after the activity's body is stored again.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use std::collections::BTreeMap;
use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::persistence::activity_labels;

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

#[test]
fn a_released_library_keeps_every_row_and_takes_a_label_after_the_upgrade() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let conn = Connection::open(&path).unwrap();
    replay_library(&conn, release_040().library.expect("a library fixture"));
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
    let conn = Connection::open(&path).unwrap();
    assert_eq!(row_count(&conn, "activity_labels").unwrap(), 0);
    drop(conn);
    engine
        .set_activity_labels(std::slice::from_ref(&id), &["Hill repeats".to_owned()], &[])
        .expect("labelled");
    drop(engine);

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    let after = row_counts(&conn);
    for (table, count) in &before {
        let kept = after.get(table).copied().unwrap_or(0);
        assert!(kept >= *count, "{table} held {count} rows and keeps {kept}");
    }
    assert_eq!(after.get("activity_labels").copied(), Some(1));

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
