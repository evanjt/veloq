//! Scenario: an athlete holds a sealed backup written by an earlier release
//! and installs a later one.
//!
//! Expected behaviour: every release's archive opens with the fixed secret and
//! with the recovery key an athlete holds, carries a record zip the current
//! reader accepts, and restores into a fresh
//! library with the seeded settings and section name in place. A release that
//! wrote an activity object beside the record gives back its recorded session
//! with every heart rate reading.

use std::io::Read;

use rusqlite::Connection;
use veloqrs::PersistentEngine;
use veloqrs::persistence::seal::pack::read_manifest;
use veloqrs::persistence::seal::pack_restore::import_pack;
use veloqrs::persistence::seal::wellness::restore_wellness;
use veloqrs::persistence::seal::{Kind, open, open_with_dek, open_with_recovery_key};

use crate::migration_support::sealed::{
    ReleaseFolder, SEEDED_PROFILE, SEEDED_READINGS, SEEDED_RIDE, SEEDED_SECTION_NAME,
    SEEDED_SESSION, SEEDED_SETTINGS, recovery, secret, seed_ride, write_release_folder,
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
    let by_recovery = open_with_recovery_key(release.archive, &recovery())
        .unwrap_or_else(|e| panic!("{} does not open with its recovery key: {e}", release.name));
    assert_eq!(
        by_recovery.plaintext, opened.plaintext,
        "{}: the recovery key opens another record",
        release.name
    );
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
    for release in SEALED_RELEASES {
        restores(release);
    }
}

/// Open a destination folder the way an athlete with a new phone does, with the
/// typed secret or with the recovery key, and put every file back into an empty
/// library.
fn restores_folder(folder: &std::path::Path, files: &ReleaseFolder, key: &[u8]) {
    let read = |name: &str| std::fs::read(folder.join(name)).unwrap();
    let opened = open(&read(&files.record), key).expect("the record opens");
    assert_eq!(opened.kind, Kind::Record);
    let dek = opened.sealing.dek.clone();
    let record = json_of_zip(opened.plaintext);

    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("library.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    let conn = Connection::open(&path).unwrap();

    let imported = import_pack(&conn, &read(&files.pack), &dek).expect("the pack restores");
    assert_eq!(imported.stored, 1, "the month pack gives back its ride");
    engine
        .restore_record_json(&record)
        .expect("the record restores");

    let manifest = read_manifest(&read(&files.manifest), &dek).expect("the manifest opens");
    assert_eq!(manifest.packs.len(), 1);
    assert_eq!(manifest.packs[0].name, files.pack);
    assert_eq!(
        manifest.activity.as_ref().map(|o| &o.name),
        Some(&files.activity)
    );

    let activity = open_with_dek(&read(&files.activity), dek.clone()).expect("the activity opens");
    engine
        .restore_record_json(&json_of_zip(activity.plaintext))
        .expect("the activity restores");
    restore_wellness(&conn, &read(&files.wellness), &dek).expect("the wellness restores");

    let held =
        |sql: &str, param: &str| -> i64 { conn.query_row(sql, [param], |row| row.get(0)).unwrap() };
    assert_eq!(
        held(
            "SELECT COUNT(*) FROM activity_bodies WHERE activity_id = ?1",
            SEEDED_RIDE
        ),
        1
    );
    assert_eq!(
        held(
            "SELECT COUNT(*) FROM sections WHERE name = ?1",
            SEEDED_SECTION_NAME
        ),
        1
    );
    assert_eq!(
        held(
            "SELECT COUNT(*) FROM strength_session_heart_rate WHERE session_id = ?1",
            SEEDED_SESSION
        ),
        SEEDED_READINGS
    );
    assert_eq!(
        engine.get_athlete_profile().as_deref(),
        Some(SEEDED_PROFILE),
        "the wellness object's profile"
    );
}

fn json_of_zip(plaintext: Vec<u8>) -> String {
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(plaintext)).expect("a zip");
    let mut json = String::new();
    zip.by_name("record.json")
        .expect("a record")
        .read_to_string(&mut json)
        .unwrap();
    json
}

#[test]
fn a_release_folder_restores_every_file_with_the_secret_and_with_the_recovery_key() {
    let work = tempfile::tempdir().unwrap();
    let folder = tempfile::tempdir().unwrap();
    let files = write_release_folder(&work.path().join("work"), folder.path());

    restores_folder(folder.path(), &files, secret().as_bytes());
    restores_folder(folder.path(), &files, recovery().as_bytes());
}
