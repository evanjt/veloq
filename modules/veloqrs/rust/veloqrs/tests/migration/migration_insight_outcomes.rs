//! Scenario: a library written by each release in the field is opened by this
//! build, which adds the table of insight outcomes.
//!
//! Expected behaviour: the table exists and is empty, and every activity row
//! the release held is kept.

use super::migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

#[test]
fn an_upgrade_from_every_release_adds_an_empty_outcome_table() {
    let _serial = super::serial_state();
    for release in RELEASES {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("library.db");
        let activities = {
            let conn = match release.library {
                Some(library) => {
                    let conn = Connection::open(&path).unwrap();
                    conn.execute_batch(library).unwrap();
                    conn
                }
                None => seed_at_version(&path, release.user_version),
            };
            assert!(
                !tables_at(&conn).contains(&"insight_outcomes".to_string()),
                "{}: the release holds no outcome table",
                release.name
            );
            row_count(&conn, "activities")
        };

        drop(PersistentEngine::new(path.to_str().unwrap()).expect("open"));

        let conn = Connection::open(&path).unwrap();
        assert_eq!(user_version(&conn), latest_version(), "{}", release.name);
        assert_eq!(row_count(&conn, "insight_outcomes"), Some(0), "{}", release.name);
        assert_eq!(
            row_count(&conn, "activities"),
            activities,
            "{}: every activity row is kept",
            release.name
        );
    }
}
