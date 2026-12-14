//! Scenario: a library carries the launch's athlete stamp, as every released
//! build and every build before the stamp was retired left it, and is opened
//! by this build.
//!
//! Expected behaviour: the account the stamp names moves to the intervals.icu
//! source, a demo stamp becomes the demo marker, the stamp itself is gone, and
//! every row is kept. A source the migration has to create is created removed,
//! so nothing is connected by an upgrade.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use std::collections::BTreeMap;
use std::path::Path;
use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::persistence::library_sources::{self, FfiLibrarySourceEntry, FfiSourceKind};

const MIGRATION: &str = include_str!("../../src/migrations/m20261214_133833_athlete_stamp.sql");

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

fn setting(conn: &Connection, key: &str) -> Option<String> {
    conn.query_row("SELECT value FROM settings WHERE key = ?1", [key], |row| {
        row.get(0)
    })
    .ok()
}

fn put(conn: &Connection, key: &str, value: &str) {
    conn.execute(
        "INSERT OR REPLACE INTO settings (key, value) VALUES (?1, ?2)",
        [key, value],
    )
    .unwrap();
}

fn upgrade(path: &Path) -> Vec<FfiLibrarySourceEntry> {
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    drop(engine);
    let conn = Connection::open(path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    library_sources::list(&conn).expect("sources")
}

fn released_library(dir: &TempDir, stamp: &str) -> std::path::PathBuf {
    let path = dir.path().join("library.db");
    let conn = Connection::open(&path).unwrap();
    replay_library(&conn, release_040().library.expect("a library fixture"));
    conn.execute(
        "UPDATE settings SET value = ?1 WHERE key = '__athlete_id'",
        [stamp],
    )
    .unwrap();
    path
}

/// A library the build before this migration left, with its sources table.
fn library_before_the_migration(dir: &TempDir) -> (std::path::PathBuf, Connection) {
    let path = dir.path().join("library.db");
    let conn = seed_at_version(&path, version_before(MIGRATION));
    (path, conn)
}

fn intervals(sources: &[FfiLibrarySourceEntry]) -> Option<&FfiLibrarySourceEntry> {
    sources
        .iter()
        .find(|source| source.kind == FfiSourceKind::Intervals)
}

#[test]
fn a_released_library_moves_its_athlete_to_the_source_and_keeps_every_row() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = released_library(&dir, "i5");
    let before = row_counts(&Connection::open(&path).unwrap());
    assert!(before.get("activities").copied().unwrap_or(0) > 0);

    let sources = upgrade(&path);

    let source = intervals(&sources).expect("an intervals.icu source");
    assert_eq!(source.account_ref.as_deref(), Some("i5"));
    let conn = Connection::open(&path).unwrap();
    assert_eq!(setting(&conn, "__athlete_id"), None);
    assert_eq!(setting(&conn, "__demo_library"), None);
    let after = row_counts(&conn);
    for (table, count) in &before {
        if table == "settings" {
            continue;
        }
        let kept = after.get(table).copied().unwrap_or(0);
        assert!(kept >= *count, "{table} held {count} rows and keeps {kept}");
    }
}

#[test]
fn a_released_demo_library_ends_with_the_demo_marker_and_no_intervals_source() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = released_library(&dir, "demo");

    let sources = upgrade(&path);

    assert!(intervals(&sources).is_none(), "{sources:?}");
    let conn = Connection::open(&path).unwrap();
    assert_eq!(setting(&conn, "__athlete_id"), None);
    assert_eq!(setting(&conn, "__demo_library").as_deref(), Some("1"));
}

#[test]
fn an_intervals_row_with_no_account_takes_the_stamped_one() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let (path, conn) = library_before_the_migration(&dir);
    conn.execute(
        "INSERT INTO library_sources (kind, account_ref, enabled, added_at)
         VALUES ('intervals', NULL, 1, 100)",
        [],
    )
    .unwrap();
    put(&conn, "__athlete_id", " i5 ");
    drop(conn);

    let sources = upgrade(&path);

    let source = intervals(&sources).expect("the row is kept");
    assert_eq!(source.account_ref.as_deref(), Some("i5"));
    assert!(source.enabled);
    assert_eq!(source.added_at, 100.0);
}

#[test]
fn a_library_with_no_intervals_row_gets_a_removed_one_naming_the_account() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let (path, conn) = library_before_the_migration(&dir);
    put(&conn, "__athlete_id", "i5");
    drop(conn);

    let sources = upgrade(&path);

    let source = intervals(&sources).expect("a row for the account");
    assert_eq!(source.account_ref.as_deref(), Some("i5"));
    assert!(!source.enabled, "an upgrade connects nothing");
    assert!(source.removed_at.is_some());
}

#[test]
fn an_intervals_row_naming_another_account_keeps_it() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let (path, conn) = library_before_the_migration(&dir);
    conn.execute(
        "INSERT INTO library_sources (kind, account_ref, enabled, added_at)
         VALUES ('intervals', 'i9', 1, 100)",
        [],
    )
    .unwrap();
    put(&conn, "__athlete_id", "i5");
    drop(conn);

    let sources = upgrade(&path);

    assert_eq!(
        intervals(&sources).and_then(|s| s.account_ref.as_deref()),
        Some("i9")
    );
    let conn = Connection::open(&path).unwrap();
    assert_eq!(setting(&conn, "__athlete_id"), None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_garmin_stamp_fills_a_garmin_row_with_no_account_and_adds_no_intervals_source() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let (path, conn) = library_before_the_migration(&dir);
    conn.execute(
        "INSERT INTO library_sources (kind, scheme, account_ref, enabled, added_at)
         VALUES ('garmin', 'personal_key', NULL, 1, 100)",
        [],
    )
    .unwrap();
    put(&conn, "__athlete_id", "garmin:8841");
    drop(conn);

    let sources = upgrade(&path);

    assert!(intervals(&sources).is_none(), "{sources:?}");
    let garmin = sources
        .iter()
        .find(|source| source.kind == FfiSourceKind::Garmin)
        .expect("the Garmin row");
    assert_eq!(garmin.account_ref.as_deref(), Some("8841"));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_blank_stamp_adds_nothing_and_is_gone() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let (path, conn) = library_before_the_migration(&dir);
    put(&conn, "__athlete_id", "  ");
    drop(conn);

    let sources = upgrade(&path);

    assert!(intervals(&sources).is_none(), "{sources:?}");
    let conn = Connection::open(&path).unwrap();
    assert_eq!(setting(&conn, "__athlete_id"), None);
    assert_eq!(setting(&conn, "__demo_library"), None);
}
