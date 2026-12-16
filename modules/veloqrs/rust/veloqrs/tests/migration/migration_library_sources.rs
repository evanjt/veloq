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
use veloqrs::persistence::SourceKind;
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
    replay_library(&conn, release_040().library.expect("a library fixture"));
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
                "../../src/migrations/m20261209_010200_library_sources.sql"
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

fn distinct_words(conn: &Connection, sql: &str) -> Vec<String> {
    conn.prepare(sql)
        .unwrap()
        .query_map([], |row| row.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

/// Every word in `words` is the one `SourceKind` stores.
fn all_source_kind_words(words: &[String]) -> bool {
    words
        .iter()
        .all(|word| SourceKind::parse(word).is_some_and(|kind| kind.as_str() == word.as_str()))
}

fn migrate_to(conn: &mut Connection, upto: u32) {
    use rusqlite_migration::{M, Migrations};
    let scripts: Vec<M> = PersistentEngine::migration_scripts()[..upto as usize]
        .iter()
        .copied()
        .map(M::up)
        .collect();
    Migrations::new(scripts).to_latest(conn).expect("migrate");
}

fn before_source_kind_words() -> u32 {
    version_before(include_str!(
        "../../src/migrations/m20261216_040208_source_kind_words.sql"
    ))
}

/// A kept original as a build before one word per kind wrote it.
fn keep_as_written(conn: &Connection, key: &str, source: &str) {
    keep_original_as_first_stored(conn, key, source, "fit", b"a file", 7);
}

/// Scenario: a 0.4.0 library holding a synced ride, a Garmin ride, an imported
/// file kept as an original and a phone ride is opened by this build.
///
/// Expected behaviour: every ride is kept, and every holder and every kept
/// original names its source by the one word that kind is stored under.
#[test]
fn an_upgraded_library_names_every_source_by_one_word() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = released_library(&dir, "i4242");
    {
        let mut conn = Connection::open(&path).unwrap();
        conn.execute(
            "INSERT INTO activities (id, intervals_id, sport_type, min_lat, max_lat, min_lng, max_lng)
             VALUES ('i777', 'i777', 'Ride', 0, 0, 0, 0)",
            [],
        )
        .unwrap();
        for key in ["src-garmin-4242", "src-file-0123456789abcdef", "local-x"] {
            store(&conn, key);
        }
        migrate_to(
            &mut conn,
            version_before(include_str!(
                "../../src/migrations/m20261209_010000_ride_sources.sql"
            )),
        );
        keep_as_written(&conn, "src-file-0123456789abcdef", "file");
    }
    let rides_before = row_count(&Connection::open(&path).unwrap(), "activities");

    upgrade(&path);

    let conn = Connection::open(&path).unwrap();
    assert_eq!(
        row_count(&conn, "activities"),
        rides_before,
        "no ride is lost"
    );
    let kinds = distinct_words(
        &conn,
        "SELECT DISTINCT kind FROM ride_sources ORDER BY kind",
    );
    assert!(all_source_kind_words(&kinds), "holders are named {kinds:?}");
    for kind in ["files", "garmin", "intervals", "phone"] {
        assert!(kinds.iter().any(|k| k == kind), "a {kind} holder is kept");
    }
    let sources = distinct_words(&conn, "SELECT DISTINCT source FROM ride_originals");
    assert!(
        all_source_kind_words(&sources),
        "originals are named {sources:?}"
    );
    assert_eq!(sources, vec!["files".to_string()]);
}

/// Scenario: a development library holds a holder from each health store under
/// its hyphenated word, a file holder under both the old and the new word, and
/// originals kept from a file, a phone recording and Garmin, and is opened by
/// this build and then cleared of what it can derive.
///
/// Expected behaviour: each holder and original reads as its kind, the two
/// file holders of one reference are one, no ride is lost to the upgrade, and
/// the clear keeps the rides holding the file's and the recording's originals
/// and lets go of the synced ride whose original Garmin serves again.
#[test]
fn hyphenated_and_recording_words_read_as_their_kind_and_the_clear_keeps_the_file() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    {
        let conn = seed_at_version(&path, before_source_kind_words());
        conn.execute(
            "INSERT INTO library_sources (kind, enabled, added_at, account_ref)
             VALUES ('intervals', 1, 0, 'i4242')",
            [],
        )
        .unwrap();
        for key in ["i1", "i2", "i3"] {
            conn.execute(
                "INSERT INTO ride_sources (activity_id, kind, account_ref, upstream_ref, first_seen)
                 VALUES (?1, 'intervals', 'i4242', ?1, 0)",
                [key],
            )
            .unwrap();
            store(&conn, key);
        }
        for key in ["src-health-connect-hc1", "src-apple-health-ah1"] {
            store(&conn, key);
        }
        conn.execute_batch(
            "INSERT INTO ride_sources (activity_id, kind, account_ref, upstream_ref, first_seen)
             VALUES ('src-health-connect-hc1', 'health-connect', '', 'hc1', 1),
                    ('src-apple-health-ah1', 'apple-health', '', 'ah1', 2),
                    ('i1', 'file', '', 'c0ffee', 3),
                    ('i1', 'files', '', 'c0ffee', 4);",
        )
        .unwrap();
        keep_as_written(&conn, "i1", "file");
        keep_as_written(&conn, "i2", "recording");
        keep_as_written(&conn, "i3", "garmin");
    }
    let rides_before = row_count(&Connection::open(&path).unwrap(), "activities");

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    assert_eq!(
        row_count(&Connection::open(&path).unwrap(), "activities"),
        rides_before,
        "no ride is lost to the upgrade"
    );

    let holders: Vec<(String, String)> = engine_rows(
        &path,
        "SELECT activity_id, kind FROM ride_sources ORDER BY activity_id, kind",
    );
    assert_eq!(
        holders,
        vec![
            ("i1".to_string(), "files".to_string()),
            ("i1".to_string(), "intervals".to_string()),
            ("i2".to_string(), "intervals".to_string()),
            ("i3".to_string(), "intervals".to_string()),
            (
                "src-apple-health-ah1".to_string(),
                "apple_health".to_string()
            ),
            (
                "src-health-connect-hc1".to_string(),
                "health_connect".to_string()
            ),
        ]
    );
    let originals: Vec<(String, String)> = engine_rows(
        &path,
        "SELECT activity_id, source FROM ride_originals ORDER BY activity_id",
    );
    assert_eq!(
        originals,
        vec![
            ("i1".to_string(), "files".to_string()),
            ("i2".to_string(), "phone".to_string()),
            ("i3".to_string(), "garmin".to_string()),
        ]
    );
    let first_seen: i64 = Connection::open(&path)
        .unwrap()
        .query_row(
            "SELECT first_seen FROM ride_sources WHERE kind = 'files' AND upstream_ref = 'c0ffee'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(
        first_seen, 4,
        "the holder already under the stored word stays"
    );

    engine.clear_derived().expect("clear");
    drop(engine);

    let conn = Connection::open(&path).unwrap();
    let rides = distinct_words(
        &conn,
        "SELECT id FROM activities WHERE id LIKE 'i%' ORDER BY id",
    );
    assert_eq!(rides, vec!["i1".to_string(), "i2".to_string()]);
    let kept = distinct_words(
        &conn,
        "SELECT activity_id FROM ride_originals ORDER BY activity_id",
    );
    assert_eq!(kept, vec!["i1".to_string(), "i2".to_string()]);
}

fn engine_rows(path: &Path, sql: &str) -> Vec<(String, String)> {
    Connection::open(path)
        .unwrap()
        .prepare(sql)
        .unwrap()
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

/// Scenario: a library upgraded past the rewrite gains a ride from a file.
///
/// Expected behaviour: the holder it writes under the stored word connects the
/// files source.
#[test]
fn a_files_holder_connects_the_files_source_after_the_upgrade() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = released_library(&dir, "i4242");

    assert_eq!(
        kinds(&upgrade(&path)),
        vec![(FfiSourceKind::Intervals, true)]
    );

    let conn = Connection::open(&path).unwrap();
    store(&conn, "src-file-fedcba9876543210");
    conn.execute(
        "INSERT INTO ride_sources (activity_id, kind, account_ref, upstream_ref, first_seen)
         VALUES ('src-file-fedcba9876543210', 'files', '', 'fedc', 1)",
        [],
    )
    .unwrap();
    let sources = library_sources::list(&conn).expect("sources");
    assert_eq!(
        kinds(&sources),
        vec![
            (FfiSourceKind::Files, true),
            (FfiSourceKind::Intervals, true)
        ]
    );
}
