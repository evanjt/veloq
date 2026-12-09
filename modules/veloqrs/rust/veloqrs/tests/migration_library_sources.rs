//! Scenario: a library from a released build, which kept its sources in
//! settings and activity keys, is opened by this build.
//!
//! Expected behaviour: the upgrade keeps every row of every table and lists
//! the sources the library already had: one intervals.icu source for an
//! athlete id, a Garmin source for a Garmin-only identity or a connected key,
//! files and phone sources for imported and recorded rides, and none for the
//! demo. The Garmin connector flag leaves the settings for the Garmin row.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use std::collections::BTreeMap;
use std::path::Path;
use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::persistence::library_sources::{self, FfiLibrarySourceEntry, FfiSourceKind};

/// The 0.4.0 release, at schema 79.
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

fn upgrade(path: &Path) -> Vec<FfiLibrarySourceEntry> {
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    drop(engine);
    let conn = Connection::open(path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    library_sources::list(&conn).expect("sources")
}

fn released_library(dir: &TempDir, athlete_id: &str) -> std::path::PathBuf {
    let path = dir.path().join("library.db");
    let conn = Connection::open(&path).unwrap();
    conn.execute_batch(release_040().library.expect("a library fixture"))
        .unwrap();
    conn.execute(
        "UPDATE settings SET value = ?1 WHERE key = '__athlete_id'",
        [athlete_id],
    )
    .unwrap();
    path
}

fn store(conn: &Connection, id: &str) {
    conn.execute(
        "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
         VALUES (?1, 'Ride', 0, 0, 0, 0)",
        [id],
    )
    .unwrap();
}

fn setting(conn: &Connection, key: &str, value: &str) {
    conn.execute(
        "INSERT OR REPLACE INTO settings (key, value) VALUES (?1, ?2)",
        [key, value],
    )
    .unwrap();
}

fn kinds(sources: &[FfiLibrarySourceEntry]) -> Vec<(FfiSourceKind, bool)> {
    sources.iter().map(|s| (s.kind, s.enabled)).collect()
}

#[test]
fn a_released_library_with_an_athlete_id_has_one_intervals_source_and_every_row() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = released_library(&dir, "i4242");
    let before = row_counts(&Connection::open(&path).unwrap());
    assert!(
        before.get("activities").copied().unwrap_or(0) > 0,
        "the fixture holds rides"
    );

    let sources = upgrade(&path);

    assert_eq!(kinds(&sources), vec![(FfiSourceKind::Intervals, true)]);
    assert_eq!(sources[0].account_ref.as_deref(), Some("i4242"));
    assert_eq!(
        sources[0].scheme, None,
        "the scheme is the keychain's to say"
    );
    let after = row_counts(&Connection::open(&path).unwrap());
    for (table, count) in &before {
        let kept = after.get(table).copied().unwrap_or(0);
        assert!(kept >= *count, "{table} held {count} rows and keeps {kept}");
    }
}

#[test]
fn the_released_demo_library_has_no_source() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = released_library(&dir, "demo");

    assert!(upgrade(&path).is_empty());
}

#[test]
fn a_garmin_only_library_has_its_garmin_source_and_the_flag_leaves_the_settings() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    {
        let conn = seed_at_version(&path, 79);
        setting(&conn, "__athlete_id", "garmin:55");
        setting(&conn, "__garmin_connector_enabled", "true");
        store(&conn, "src-garmin-9");
    }

    let sources = upgrade(&path);

    assert_eq!(kinds(&sources), vec![(FfiSourceKind::Garmin, true)]);
    assert_eq!(sources[0].account_ref.as_deref(), Some("55"));
    let conn = Connection::open(&path).unwrap();
    assert_eq!(
        row_count(&conn, "activities"),
        Some(1),
        "the Garmin ride is kept"
    );
    let flag: i64 = conn
        .query_row(
            "SELECT count(*) FROM settings WHERE key = '__garmin_connector_enabled'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(flag, 0);
}

#[test]
fn a_disconnected_garmin_key_beside_intervals_is_a_removed_garmin_source() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    {
        let conn = seed_at_version(&path, 79);
        setting(&conn, "__athlete_id", "i4242");
        setting(&conn, "__garmin_connector_enabled", "false");
        setting(&conn, "veloq-garmin-pull-watermark", "2026-10-01");
    }

    let sources = upgrade(&path);

    assert_eq!(
        kinds(&sources),
        vec![
            (FfiSourceKind::Intervals, true),
            (FfiSourceKind::Garmin, false)
        ]
    );
    assert!(sources[1].removed_at.is_some());
}

#[test]
fn imported_and_recorded_rides_are_files_and_phone_sources() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    {
        let conn = seed_at_version(&path, 79);
        store(&conn, "src-file-0123456789abcdef");
        store(&conn, "local-ab12");
    }

    let sources = upgrade(&path);

    assert_eq!(
        kinds(&sources),
        vec![(FfiSourceKind::Files, true), (FfiSourceKind::Phone, true)]
    );
    assert_eq!(
        row_count(&Connection::open(&path).unwrap(), "activities"),
        Some(2)
    );
}

#[test]
fn a_file_linked_into_a_synced_ride_before_the_upgrade_is_a_files_source() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    {
        let conn = seed_at_version(
            &path,
            version_before(include_str!(
                "../src/migrations/m20261209_010200_library_sources.sql"
            )),
        );
        setting(&conn, "__athlete_id", "i4242");
        store(&conn, "i1");
        conn.execute(
            "INSERT INTO ride_sources (activity_id, kind, upstream_ref, first_seen)
             VALUES ('i1', 'file', 'c0ffee', 0)",
            [],
        )
        .unwrap();
    }

    let sources = upgrade(&path);

    assert_eq!(
        kinds(&sources),
        vec![
            (FfiSourceKind::Files, true),
            (FfiSourceKind::Intervals, true)
        ]
    );
}

#[test]
fn the_six_garmin_pull_settings_of_a_released_library_move_into_the_garmin_row() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = released_library(&dir, "i4242");
    let pairs = [
        ("veloq-garmin-pull-watermark", "2026-10-01"),
        ("veloq-garmin-backfill-cursor", "2025-03-01"),
        ("veloq-garmin-backfill-floor", "2019-05-02"),
        ("veloq-garmin-backfill-done", "1"),
        ("veloq-garmin-pulled", "12"),
        ("veloq-garmin-pull-skipped", "9=1"),
    ];
    {
        let conn = Connection::open(&path).unwrap();
        for (key, value) in pairs {
            setting(&conn, key, value);
        }
        setting(&conn, "veloq-garmin-upload", "true");
    }

    upgrade(&path);

    let conn = Connection::open(&path).unwrap();
    for (key, value) in pairs {
        assert_eq!(
            library_sources::cursor_get(&conn, FfiSourceKind::Garmin, key)
                .unwrap()
                .as_deref(),
            Some(value),
            "{key}"
        );
        let left: i64 = conn
            .query_row("SELECT count(*) FROM settings WHERE key = ?1", [key], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(left, 0, "{key} stayed a setting");
    }
    let kept: i64 = conn
        .query_row(
            "SELECT count(*) FROM settings WHERE key = 'veloq-garmin-upload'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(kept, 1, "a connector choice is not a checkpoint");
}

#[test]
fn a_released_library_without_garmin_checkpoints_gets_no_garmin_row() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = released_library(&dir, "i4242");

    let sources = upgrade(&path);

    assert_eq!(kinds(&sources), vec![(FfiSourceKind::Intervals, true)]);
}
