//! Scenario: an athlete holds a sealed backup written by an earlier release
//! and installs a later one.
//!
//! Expected behaviour: every release's archive opens with the fixed secret,
//! carries a record zip the current reader accepts, and restores into a fresh
//! library with the seeded settings and section name in place. A release that
//! wrote an activity object beside the record gives back its recorded session
//! with every heart rate reading.

use std::io::Read;

use rusqlite::Connection;
use veloqrs::PersistentEngine;
use veloqrs::persistence::seal::{Kind, open, open_with_dek};

use crate::migration_support::sealed::{
    SEEDED_READINGS, SEEDED_SECTION_NAME, SEEDED_SESSION, SEEDED_SETTINGS, secret, seed_ride,
};
use crate::migration_support::{SEALED_RELEASES, SealedRelease};

/// The `record.json` inside a record zip, which a record and an activity
/// object both carry.
fn json_of(release: &SealedRelease, plaintext: Vec<u8>) -> String {
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(plaintext))
        .unwrap_or_else(|e| panic!("{} holds no zip: {e}", release.name));
    let mut json = String::new();
    zip.by_name("record.json")
        .unwrap_or_else(|e| panic!("{} holds no record: {e}", release.name))
        .read_to_string(&mut json)
        .unwrap();
    json
}

fn restores(release: &SealedRelease) {
    let opened = open(release.archive, secret().as_bytes())
        .unwrap_or_else(|e| panic!("{} does not open: {e}", release.name));
    assert_eq!(opened.kind, Kind::Record, "{}", release.name);
    let dek = opened.sealing.dek.clone();
    let json = json_of(release, opened.plaintext);
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("library.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    seed_ride(&mut engine);
    engine
        .restore_record_json(&json)
        .unwrap_or_else(|e| panic!("{} does not restore: {e}", release.name));

    for (key, value) in SEEDED_SETTINGS {
        assert_eq!(
            engine.get_setting(key).unwrap().as_deref(),
            Some(value),
            "{}: setting {key}",
            release.name
        );
    }
    let named: i64 = Connection::open(&path)
        .unwrap()
        .query_row(
            "SELECT COUNT(*) FROM sections WHERE name = ?1",
            [SEEDED_SECTION_NAME],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(named, 1, "{}: the named section", release.name);

    let Some(activity) = release.activity else {
        return;
    };
    let opened = open_with_dek(activity, dek)
        .unwrap_or_else(|e| panic!("{}: the activity object does not open: {e}", release.name));
    assert_eq!(opened.kind, Kind::Activity, "{}", release.name);
    engine
        .restore_record_json(&json_of(release, opened.plaintext))
        .unwrap_or_else(|e| panic!("{}: the activity rows do not restore: {e}", release.name));
    let readings: i64 = Connection::open(&path)
        .unwrap()
        .query_row(
            "SELECT COUNT(*) FROM strength_session_heart_rate WHERE session_id = ?1",
            [SEEDED_SESSION],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(
        readings, SEEDED_READINGS,
        "{}: the recorded session",
        release.name
    );
}

#[test]
fn every_released_sealed_archive_restores() {
    if cfg!(feature = "sealed-releases") {
        assert!(
            !SEALED_RELEASES.is_empty(),
            "a build that carries the sealed container has no release row to restore"
        );
    }
    for release in SEALED_RELEASES {
        restores(release);
    }
}
