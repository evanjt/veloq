//! Scenario: a library from the 0.4.0 release, at schema 79, is opened by the
//! build that keeps the athlete's own profile values.
//!
//! Expected behaviour: the upgrade keeps every row of every table, starts with
//! no profile values, and the released library's intervals.icu profile still
//! answers.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use std::collections::BTreeMap;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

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
fn a_released_library_keeps_every_row_and_starts_with_no_profile_values() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let conn = Connection::open(&path).unwrap();
    replay_library(&conn, release_040().library.expect("a library fixture"));
    let before = row_counts(&conn);
    assert!(!before.contains_key("profile_values"));
    let had_body = before.get("athlete_profile").copied().unwrap_or(0) > 0;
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
    assert_eq!(after.get("profile_values").copied(), Some(0));
    assert_eq!(
        veloqrs::persistence::profile::athlete_profile(&conn).is_some(),
        had_body,
        "the released profile answers as it did"
    );
}
