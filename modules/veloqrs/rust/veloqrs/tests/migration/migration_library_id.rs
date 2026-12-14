//! Scenario: a library the first 0.4 release left, signed in to an
//! intervals.icu athlete and holding rides, is opened by this build twice.
//!
//! Expected behaviour: the upgrade keeps every row and the athlete's account,
//! mints the library's own id once, and the second open reads the same id.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use std::path::Path;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

const KEPT: [&str; 3] = ["activities", "gps_tracks", "activity_bodies"];

fn settings(conn: &Connection) -> Vec<(String, String)> {
    conn.prepare("SELECT key, value FROM settings ORDER BY key")
        .unwrap()
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

fn setting(conn: &Connection, key: &str) -> Option<String> {
    conn.query_row("SELECT value FROM settings WHERE key = ?1", [key], |row| {
        row.get(0)
    })
    .ok()
}

fn open(path: &Path) -> Option<String> {
    let engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.get_setting("__library_id").expect("read")
}

#[test]
fn an_upgrade_from_0_4_0_mints_the_library_id_once_and_keeps_every_row() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let release = RELEASES
        .iter()
        .find(|release| release.name == "0.4.0")
        .expect("the 0.4.0 release row");
    assert_eq!(release.user_version, 79);
    let (before, settings_before) = {
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch(release.library.expect("a library fixture"))
            .unwrap();
        conn.execute(
            "UPDATE settings SET value = 'i4021' WHERE key = '__athlete_id'",
            [],
        )
        .unwrap();
        assert_eq!(setting(&conn, "__library_id"), None);
        let counts = KEPT
            .iter()
            .map(|table| row_count(&conn, table).unwrap())
            .collect::<Vec<_>>();
        (counts, settings(&conn))
    };
    assert!(before.iter().all(|&n| n > 0), "{before:?}");

    let minted = open(&path).expect("the upgrade mints a library id");

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    for (table, count) in KEPT.iter().zip(&before) {
        assert_eq!(row_count(&conn, table), Some(*count), "{table}");
    }
    let settings_after = settings(&conn);
    for pair in settings_before
        .iter()
        .filter(|(key, _)| key != "__athlete_id")
    {
        assert!(settings_after.contains(pair), "kept {pair:?}");
    }
    let account: Option<String> = conn
        .query_row(
            "SELECT account_ref FROM library_sources WHERE kind = 'intervals'",
            [],
            |row| row.get(0),
        )
        .expect("an intervals.icu source");
    assert_eq!(account.as_deref(), Some("i4021"));
    assert_eq!(
        setting(&conn, "__library_id").as_deref(),
        Some(minted.as_str())
    );
    drop(conn);

    assert_eq!(
        open(&path).as_deref(),
        Some(minted.as_str()),
        "a second open keeps it"
    );
}
