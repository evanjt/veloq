//! Scenario: a library from the 0.4.0 release holds rides linked to intervals.icu,
//! one on its track row and one, with no track, on its body.
//!
//! Expected behaviour: the upgrade records each link as an `'intervals'` holder in
//! `ride_sources`, drops the columns that held it, and loses no ride row.

use super::migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

fn holders(conn: &Connection) -> Vec<(String, String)> {
    conn.prepare(
        "SELECT activity_id, upstream_ref FROM ride_sources
         WHERE kind = 'intervals' AND activity_id LIKE 'local-%' ORDER BY activity_id",
    )
    .unwrap()
    .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
    .unwrap()
    .collect::<Result<_, _>>()
    .unwrap()
}

#[test]
fn a_tracked_and_a_trackless_uploaded_ride_keep_their_link_through_the_upgrade() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    {
        let conn = seed_at_version(&path, 79);
        conn.execute(
            "INSERT INTO activities (id, intervals_id, sport_type, min_lat, max_lat, min_lng, max_lng)
             VALUES ('local-tracked', 'i601', 'Ride', 0, 0, 0, 0)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO activity_bodies (activity_id, date, raw, intervals_id)
             VALUES ('local-trackless', 1700000000, '{}', 'i602')",
            [],
        )
        .unwrap();
    }

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    assert_eq!(
        engine.intervals_id("local-tracked").as_deref(),
        Some("i601")
    );
    assert_eq!(
        engine.intervals_id("local-trackless").as_deref(),
        Some("i602")
    );
    drop(engine);

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    assert_eq!(
        holders(&conn),
        vec![
            ("local-trackless".to_string(), "i602".to_string()),
            ("local-tracked".to_string(), "i601".to_string()),
        ]
        .into_iter()
        .rev()
        .collect::<Vec<_>>()
    );
    for table in ["activities", "activity_bodies"] {
        assert!(
            !columns_of(&conn, table).contains(&"intervals_id".to_string()),
            "{table} keeps no copy of the link"
        );
    }
    assert_eq!(row_count(&conn, "activities"), Some(1));
    assert_eq!(row_count(&conn, "activity_bodies"), Some(1));
}
