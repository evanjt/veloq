//! Scenario: the athlete hands the import a zip they exported, in either form,
//! or a zip of bare recordings.
//!
//! Expected behaviour: the listing alone says which it is. A decrypted export
//! puts each ride back under the key it was packed with and with its census
//! row, and a second import stores nothing. An encrypted export opens with the
//! recovery key and restores the record and every pack. A key that opens
//! nothing is refused before any write, and a zip of recordings is left to the
//! file import.

use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use rusqlite::Connection;

use super::library_export_tests::{
    RECOVERY_KEY, all, export, export_sealed, read, sampled, sealing, seeded,
};
use crate::persistence::PersistentEngine;
use crate::persistence::archive_import::{
    ArchiveForm, ArchiveKey, FitOutcome, Prepared, RideImport, archive_form, import_rides, prepare,
};

fn count(db: &Connection, sql: &str) -> i64 {
    db.query_row(sql, [], |r| r.get(0)).unwrap()
}

fn fresh() -> PersistentEngine {
    PersistentEngine::in_memory().unwrap()
}

fn no_fit(_: &str, _: &[u8]) -> FitOutcome {
    panic!("a ride with rows goes through its rows, not the file import");
}

fn import(
    engine: &mut PersistentEngine,
    path: &Path,
    key: ArchiveKey<'_>,
) -> (Prepared, RideImport) {
    let prepared = prepare(path, key).unwrap();
    if let Some(record) = &prepared.record {
        engine
            .restore_record_payload(record.payload.clone())
            .unwrap();
    }
    let rides = import_rides(&engine.db, path, &prepared, &mut no_fit).unwrap();
    (prepared, rides)
}

fn zip_of(dir: &Path, name: &str, entries: &[(&str, &[u8])]) -> PathBuf {
    let path = dir.join(name);
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&path).unwrap());
    for (entry, bytes) in entries {
        zip.start_file(
            *entry,
            zip::write::SimpleFileOptions::default()
                .compression_method(zip::CompressionMethod::Stored),
        )
        .unwrap();
        zip.write_all(bytes).unwrap();
    }
    zip.finish().unwrap();
    path
}

fn entries_of(path: &Path) -> Vec<(String, Vec<u8>)> {
    let mut archive = zip::ZipArchive::new(std::fs::File::open(path).unwrap()).unwrap();
    (0..archive.len())
        .map(|i| {
            let mut entry = archive.by_index(i).unwrap();
            let mut bytes = Vec::new();
            entry.read_to_end(&mut bytes).unwrap();
            (entry.name().unwrap().to_string(), bytes)
        })
        .collect()
}

#[test]
fn a_decrypted_export_restores_each_ride_under_its_packed_key_with_its_census_row() {
    let dir = tempfile::tempdir().unwrap();
    let path = export(&seeded(), dir.path(), "all.zip", all());
    let mut target = fresh();

    let (prepared, rides) = import(&mut target, &path, ArchiveKey::None);

    assert_eq!(prepared.form, ArchiveForm::Decrypted);
    assert_eq!(
        rides,
        RideImport {
            stored: 2,
            skipped: 0,
            refused: 0
        }
    );
    let keys: Vec<String> = target
        .db
        .prepare("SELECT activity_id FROM activity_bodies ORDER BY activity_id")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(keys, ["file-1", "i-1001"]);
    assert_eq!(
        count(
            &target.db,
            "SELECT COUNT(*) FROM activity_bodies WHERE activity_id LIKE 'src-file-%'"
        ),
        0
    );
    assert_eq!(count(&target.db, "SELECT COUNT(*) FROM activity_census"), 1);
    assert_eq!(count(&target.db, "SELECT COUNT(*) FROM ride_originals"), 1);
}

#[test]
fn a_second_import_of_the_same_export_stores_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let path = export(&seeded(), dir.path(), "all.zip", all());
    let mut target = fresh();
    import(&mut target, &path, ArchiveKey::None);

    let (_, again) = import(&mut target, &path, ArchiveKey::None);

    assert_eq!(
        again,
        RideImport {
            stored: 0,
            skipped: 2,
            refused: 0
        }
    );
    assert_eq!(count(&target.db, "SELECT COUNT(*) FROM activity_bodies"), 2);
}

#[test]
fn an_encrypted_export_opens_with_the_recovery_key_and_restores_every_ride() {
    let dir = tempfile::tempdir().unwrap();
    let sealing = sealing();
    let path = export_sealed(&sampled(), dir.path(), "all.sealed.zip", None, &sealing);
    let mut target = fresh();

    let (prepared, rides) = import(
        &mut target,
        &path,
        ArchiveKey::Secret(RECOVERY_KEY.as_bytes()),
    );

    assert_eq!(prepared.form, ArchiveForm::Encrypted);
    assert!(prepared.record.is_some(), "the sealed record is opened");
    assert_eq!(
        rides,
        RideImport {
            stored: 2,
            skipped: 0,
            refused: 0
        }
    );
    assert_eq!(
        count(
            &target.db,
            "SELECT COUNT(*) FROM activity_bodies WHERE activity_id IN ('ride-a', 'ride-b')"
        ),
        2
    );

    let (_, again) = import(
        &mut target,
        &path,
        ArchiveKey::Secret(RECOVERY_KEY.as_bytes()),
    );
    assert_eq!(again.stored, 0);
    assert_eq!(again.skipped, 2);
}

#[test]
fn a_key_that_opens_nothing_is_refused_before_any_write() {
    let dir = tempfile::tempdir().unwrap();
    let path = export_sealed(&sampled(), dir.path(), "all.sealed.zip", None, &sealing());
    let target = fresh();

    let wrong = prepare(&path, ArchiveKey::Secret(b"not the key")).unwrap_err();
    let missing = prepare(&path, ArchiveKey::None).unwrap_err();

    assert_eq!(
        wrong,
        crate::persistence::record_backup::SEALED_WRONG_SECRET
    );
    assert_eq!(
        missing,
        crate::persistence::record_backup::SEALED_NEEDS_SECRET
    );
    assert_eq!(count(&target.db, "SELECT COUNT(*) FROM activity_bodies"), 0);
}

#[test]
fn a_pack_the_manifest_lists_and_the_zip_lacks_is_counted_refused() {
    let dir = tempfile::tempdir().unwrap();
    let sealing = sealing();
    let whole = export_sealed(&sampled(), dir.path(), "all.sealed.zip", None, &sealing);
    let kept: Vec<(String, Vec<u8>)> = entries_of(&whole)
        .into_iter()
        .filter(|(name, _)| !name.contains("2023-12"))
        .collect();
    let borrowed: Vec<(&str, &[u8])> = kept
        .iter()
        .map(|(name, bytes)| (name.as_str(), bytes.as_slice()))
        .collect();
    let path = zip_of(dir.path(), "short.sealed.zip", &borrowed);
    let mut target = fresh();

    let (_, rides) = import(
        &mut target,
        &path,
        ArchiveKey::Secret(RECOVERY_KEY.as_bytes()),
    );

    assert_eq!(rides.stored, 1);
    assert_eq!(rides.refused, 1);
}

#[test]
fn the_listing_tells_the_forms_apart() {
    let dir = tempfile::tempdir().unwrap();
    let decrypted = export(&seeded(), dir.path(), "all.zip", all());
    let encrypted = export_sealed(&sampled(), dir.path(), "all.sealed.zip", None, &sealing());
    let record = zip_of(
        dir.path(),
        "record.zip",
        &[("record.json", &read(&decrypted, "record.json"))],
    );
    let files = zip_of(
        dir.path(),
        "rides.zip",
        &[("a.fit", b"one"), ("b.fit", b"two")],
    );
    let renamed = dir.path().join("renamed.bin");
    std::fs::copy(&decrypted, &renamed).unwrap();

    assert_eq!(archive_form(&decrypted), ArchiveForm::Decrypted);
    assert_eq!(archive_form(&encrypted), ArchiveForm::Encrypted);
    assert_eq!(archive_form(&record), ArchiveForm::Record);
    assert_eq!(archive_form(&files), ArchiveForm::Files);
    assert_eq!(archive_form(&renamed), ArchiveForm::Decrypted);
    assert_eq!(
        archive_form(&dir.path().join("absent.zip")),
        ArchiveForm::Files
    );
}

#[test]
fn a_ride_entry_with_no_rows_goes_through_the_file_import() {
    let dir = tempfile::tempdir().unwrap();
    let decrypted = export(&seeded(), dir.path(), "all.zip", all());
    let index = serde_json::json!({
        "format": 1,
        "rides": [
            { "key": "lone", "source": "unknown", "start": 1, "kinds": ["activity.fit"] },
            { "key": "refused", "source": "unknown", "start": 2, "kinds": ["original.fit"] },
        ],
    });
    let index = serde_json::to_vec(&index).unwrap();
    let path = zip_of(
        dir.path(),
        "bare.zip",
        &[
            ("record.json", &read(&decrypted, "record.json")),
            ("rides/lone/activity.fit", b"built"),
            ("rides/refused/original.fit", b"kept"),
            ("library.json", &index),
        ],
    );
    let target = fresh();
    let prepared = prepare(&path, ArchiveKey::None).unwrap();
    let mut seen = Vec::new();

    let rides = import_rides(&target.db, &path, &prepared, &mut |name, bytes| {
        seen.push((name.to_string(), bytes.to_vec()));
        if name.contains("lone") {
            FitOutcome::Stored
        } else {
            FitOutcome::Refused
        }
    })
    .unwrap();

    assert_eq!(
        seen,
        [
            ("rides/lone/activity.fit".to_string(), b"built".to_vec()),
            ("rides/refused/original.fit".to_string(), b"kept".to_vec()),
        ]
    );
    assert_eq!(
        rides,
        RideImport {
            stored: 1,
            skipped: 0,
            refused: 1
        }
    );
}

#[test]
fn a_zip_of_recordings_is_not_a_library_and_prepares_no_record() {
    let dir = tempfile::tempdir().unwrap();
    let files = zip_of(
        dir.path(),
        "rides.zip",
        &[("a.fit", b"one"), ("b.fit", b"two")],
    );

    let prepared = prepare(&files, ArchiveKey::None).unwrap();

    assert_eq!(prepared.form, ArchiveForm::Files);
    assert!(prepared.record.is_none());
}

#[test]
fn the_key_an_encrypted_export_is_sealed_under_is_read_from_its_record() {
    use crate::persistence::record_backup::sealed_key_id;
    let dir = tempfile::tempdir().unwrap();
    let sealing = sealing();
    let encrypted = export_sealed(&sampled(), dir.path(), "all.sealed.zip", None, &sealing);
    let decrypted = export(&seeded(), dir.path(), "all.zip", all());

    assert_eq!(
        sealed_key_id(encrypted.to_str().unwrap()).unwrap(),
        Some(sealing.key_id)
    );
    assert_eq!(sealed_key_id(decrypted.to_str().unwrap()).unwrap(), None);
}
