//! Scenario: a library from before the athlete could set zones is opened by
//! this build, from the schema the first 0.4 release shipped.
//!
//! Expected behaviour: the upgrade keeps every activity, track and setting,
//! makes an empty zone table, and a zone written to it marks the settings in
//! the change feed.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use std::path::Path;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

fn count(conn: &Connection, table: &str) -> i64 {
    conn.query_row(&format!("SELECT count(*) FROM {table}"), [], |row| {
        row.get(0)
    })
    .expect(table)
}

fn reopen(path: &Path) {
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
}

fn settings_mark(conn: &Connection) -> Option<i64> {
    conn.query_row(
        "SELECT revision FROM link_marks WHERE domain = 'settings' AND item = ''",
        [],
        |row| row.get(0),
    )
    .ok()
}

#[test]
fn an_upgrade_from_the_first_0_4_release_keeps_every_row_and_starts_with_no_zones() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let release = RELEASES
        .iter()
        .find(|release| release.name == "0.4.0")
        .expect("the 0.4.0 release row");
    assert_eq!(release.user_version, 79);
    let before = {
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch(release.library.expect("a library fixture"))
            .unwrap();
        assert!(!tables_at(&conn).contains(&"zone_settings".to_string()));
        (
            count(&conn, "activities"),
            count(&conn, "gps_tracks"),
            count(&conn, "activity_metrics"),
        )
    };
    assert!(before.0 > 0, "the fixture holds activities");

    reopen(&path);
    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    assert_eq!(
        (
            count(&conn, "activities"),
            count(&conn, "gps_tracks"),
            count(&conn, "activity_metrics"),
        ),
        before,
        "every row is kept"
    );
    assert_eq!(count(&conn, "zone_settings"), 0);

    // A linked browser opens the change feed.
    veloqrs::persistence::linked_devices::add(&conn, "Desk", "fp-desk", None, 1).unwrap();
    conn.execute("DELETE FROM link_marks WHERE domain = 'settings'", [])
        .unwrap();
    conn.execute(
        "INSERT INTO zone_settings (sport_key, kind, bounds_json, set_at)
         VALUES ('Ride', 'power', '[55, 75, 999]', 1)",
        [],
    )
    .unwrap();
    assert!(
        settings_mark(&conn).is_some(),
        "a zone write marks the settings in the change feed"
    );
}
