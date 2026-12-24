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
    RECOVERY_KEY, all, export, export_sealed, fit_file, read, sampled, sealing, seed_ride_tables,
    seeded,
};
use crate::persistence::PersistentEngine;
use crate::persistence::archive_import::{
    ArchiveForm, ArchiveKey, FitOutcome, Prepared, RideImport, archive_form, import_rides,
    import_rides_until, prepare,
};
use crate::persistence::originals::original_of;
use crate::persistence::recordings::FfiRecordingEntry;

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

/// Scenario: an athlete imports their own library export on a phone whose
/// database cannot grow.
///
/// Expected behaviour: the import ends naming the phone's storage, and does
/// not answer Ok with the rides counted as refused.
#[test]
fn an_import_on_a_full_phone_ends_naming_storage_and_refuses_no_ride() {
    let dir = tempfile::tempdir().unwrap();
    let source = seeded();
    crate::persistence::originals::keep_fuller(
        &source.db,
        "i-1001",
        crate::persistence::SourceKind::Files,
        "fit",
        &(0..600_000u32)
            .map(|n| (n.wrapping_mul(2_654_435_761) >> 13) as u8)
            .collect::<Vec<u8>>(),
        1,
    )
    .unwrap();
    let path = export(&source, dir.path(), "all.zip", all());
    let mut target = fresh();
    let prepared = prepare(&path, ArchiveKey::None).unwrap();
    if let Some(record) = &prepared.record {
        target
            .restore_record_payload(record.payload.clone())
            .unwrap();
    }
    let pages = count(&target.db, "PRAGMA page_count");
    target
        .db
        .execute_batch(&format!("PRAGMA max_page_count = {}", pages + 2))
        .unwrap();
    target
        .db
        .execute_batch("CREATE TABLE filler (b BLOB)")
        .unwrap();
    while target
        .db
        .execute("INSERT INTO filler VALUES (zeroblob(512))", [])
        .is_ok()
    {}

    let outcome = import_rides(&target.db, &path, &prepared, &mut no_fit);

    let error = outcome.expect_err("a full database is not a count of refused rides");
    assert!(error.contains("storage"), "{error}");
}

#[test]
fn an_import_the_library_moved_under_stores_no_further_ride() {
    let dir = tempfile::tempdir().unwrap();
    let path = export(&seeded(), dir.path(), "all.zip", all());
    let target = fresh();
    let prepared = prepare(&path, ArchiveKey::None).unwrap();

    let outcome = import_rides_until(&target.db, &path, &prepared, &mut no_fit, &|| {
        count(&target.db, "SELECT COUNT(*) FROM activity_bodies") >= 1
    });

    assert!(outcome.is_err());
    assert_eq!(count(&target.db, "SELECT COUNT(*) FROM activity_bodies"), 1);
}

/// Scenario: the athlete chooses Delete library while an import is between
/// its check for a stop and a ride's write, so the wipe commits first.
///
/// Expected behaviour: the stop is asked again inside the write's own
/// transaction, so nothing lands in the emptied library.
#[test]
fn an_import_stores_no_ride_into_a_library_wiped_after_the_stop_check() {
    let dir = tempfile::tempdir().unwrap();
    let path = export(&seeded(), dir.path(), "all.zip", all());
    let target = fresh();
    let prepared = prepare(&path, ArchiveKey::None).unwrap();
    let wiped = std::cell::Cell::new(false);

    let outcome = import_rides_until(&target.db, &path, &prepared, &mut no_fit, &|| {
        wiped.replace(true)
    });

    assert!(outcome.is_err());
    assert_eq!(count(&target.db, "SELECT COUNT(*) FROM activity_bodies"), 0);
    assert_eq!(count(&target.db, "SELECT COUNT(*) FROM activities"), 0);
}

/// Scenario: the app goes to the background while an import is inside one
/// ride's write.
///
/// Expected behaviour: the suspension is not quiet until that write ends, and
/// the next ride waits for the resume.
#[test]
fn an_import_is_held_by_the_suspension_inside_each_rides_write() {
    use crate::persistence::suspension::{
        entered_background, prepare_for_suspension, resume_after_suspension,
    };
    use std::sync::mpsc;
    use std::time::Duration;

    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::tempdir().unwrap();
    let path = export(&seeded(), dir.path(), "all.zip", all());
    let db_path = dir.path().join("target.db");
    drop(PersistentEngine::new(db_path.to_str().unwrap()).unwrap());
    let prepared = prepare(&path, ArchiveKey::None).unwrap();
    let (entered_tx, entered_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel::<()>();
    let (done_tx, done_rx) = mpsc::channel();
    let import_path = path.clone();
    let worker = crate::threads::spawn_named("veloq-test-imp", move || {
        let conn =
            crate::persistence::seal::pack_run::open_run_connection(db_path.to_str().unwrap())
                .unwrap();
        // The second ask is the one inside the first ride's transaction.
        let asked = std::cell::Cell::new(0);
        let stop = || {
            asked.set(asked.get() + 1);
            if asked.get() == 2 {
                entered_tx.send(()).unwrap();
                release_rx.recv().unwrap();
            }
            false
        };
        let done = import_rides_until(&conn, &import_path, &prepared, &mut no_fit, &stop).unwrap();
        done_tx.send(done.stored).unwrap();
    });
    entered_rx.recv_timeout(Duration::from_secs(10)).unwrap();

    entered_background();
    let (quiet_tx, quiet_rx) = mpsc::channel();
    let suspender = std::thread::spawn(move || {
        quiet_tx
            .send(prepare_for_suspension(Duration::from_secs(10)))
            .unwrap();
    });
    assert!(
        quiet_rx.recv_timeout(Duration::from_millis(300)).is_err(),
        "the suspension is not quiet while a ride is being written"
    );

    release_tx.send(()).unwrap();
    assert_eq!(quiet_rx.recv_timeout(Duration::from_secs(10)), Ok(true));
    suspender.join().unwrap();
    assert!(
        done_rx.recv_timeout(Duration::from_millis(300)).is_err(),
        "the next ride waits for the resume"
    );

    resume_after_suspension();
    assert_eq!(done_rx.recv_timeout(Duration::from_secs(10)), Ok(2));
    worker.join().unwrap();
}

/// The kept originals of a library without their keys, which an import
/// renames: what each file is, where it came from, how long it is, its digest
/// and when it was kept.
fn original_rows(db: &Connection) -> Vec<(String, String, i64, Vec<u8>, i64)> {
    db.prepare(
        "SELECT format, source, raw_len, sha256, kept_at FROM ride_originals ORDER BY sha256",
    )
    .unwrap()
    .query_map([], |r| {
        Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
    })
    .unwrap()
    .collect::<Result<_, _>>()
    .unwrap()
}

/// Scenario: rides with rows keep a GPX original and a TCX original, and the
/// open export of the library is imported into a fresh one.
///
/// Expected behaviour: each ride's original comes back as the file it was,
/// with its source and the time it was kept.
#[test]
fn a_gpx_or_tcx_original_survives_the_open_export_and_its_import() {
    use crate::persistence::originals::keep_original;
    let dir = tempfile::tempdir().unwrap();
    let source = seeded();
    keep_original(
        &source.db,
        "i-1001",
        crate::persistence::SourceKind::Files,
        "gpx",
        b"<gpx version=\"1.1\"></gpx>",
        1_700_000_001,
    )
    .unwrap();
    keep_original(
        &source.db,
        "file-1",
        crate::persistence::SourceKind::Garmin,
        "tcx",
        b"<TrainingCenterDatabase></TrainingCenterDatabase>",
        1_700_000_002,
    )
    .unwrap();
    let held = original_rows(&source.db);
    assert_eq!(held.iter().filter(|row| row.0 != "fit").count(), 2);
    let path = export(&source, dir.path(), "all.zip", all());
    let mut target = fresh();

    import(&mut target, &path, ArchiveKey::None);

    assert_eq!(original_rows(&target.db), held);
}

/// The files held beside the originals of a library without their keys, as
/// [`original_rows`] names the originals: what each file is, where it came from,
/// how long it is and its digest.
fn extra_rows(db: &Connection) -> Vec<(String, String, i64, Vec<u8>)> {
    db.prepare("SELECT format, source, raw_len, sha256 FROM ride_original_extras ORDER BY sha256")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

/// Scenario: one ride keeps a health session's text as its original, and another
/// keeps a GPX original with a FIT file held beside it. The open export of the
/// library is imported into a fresh one.
///
/// Expected behaviour: the health original and the file beside the GPX come back
/// with the originals, each with its source, length and digest, and nothing is
/// refused.
#[test]
fn a_health_original_and_the_files_beside_a_gpx_survive_the_open_export_and_its_import() {
    use crate::persistence::SourceKind;
    use crate::persistence::originals::{keep_original, set_aside};
    let dir = tempfile::tempdir().unwrap();
    let source = seeded();
    keep_original(
        &source.db,
        "file-1",
        SourceKind::HealthConnect,
        "health",
        br#"{"sessions":[]}"#,
        1_700_000_003,
    )
    .unwrap();
    keep_original(
        &source.db,
        "i-1001",
        SourceKind::Files,
        "gpx",
        b"<gpx version=\"1.1\"></gpx>",
        1_700_000_004,
    )
    .unwrap();
    set_aside(
        &source.db,
        "i-1001",
        SourceKind::Garmin,
        "fit",
        &fit_file(),
        1_700_000_005,
    )
    .unwrap();
    let held = original_rows(&source.db);
    let held_extras = extra_rows(&source.db);
    assert!(
        held.iter().any(|row| row.0 == "health"),
        "the health original was not kept: {held:?}"
    );
    assert!(
        !held_extras.is_empty(),
        "the GPX ride holds no file beside its original"
    );
    let path = export(&source, dir.path(), "all.zip", all());
    let mut target = fresh();

    let (_, rides) = import(&mut target, &path, ArchiveKey::None);

    assert_eq!(rides.refused, 0);
    assert_eq!(original_rows(&target.db), held);
    assert_eq!(extra_rows(&target.db), held_extras);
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

/// Scenario: an encrypted export has one damaged object, in its sealed bytes or
/// in its zip entry, and every other object is sound.
///
/// Expected behaviour: every sound ride is stored, the damaged object is counted
/// refused, and the import does not end in an error.
#[test]
fn one_damaged_object_does_not_stop_the_sound_rides_coming_back() {
    use crate::persistence::seal::pack::{manifest_name, pack_name, wellness_name};

    let dir = tempfile::tempdir().unwrap();
    let sealing = sealing();
    let whole = export_sealed(&sampled(), dir.path(), "all.sealed.zip", None, &sealing);
    let december = pack_name(&sealing.key_id, "2023-12".parse().unwrap());
    // (the object, the rides stored, the refused count)
    let cases = [
        (wellness_name(&sealing.key_id), 2, 1),
        (manifest_name(&sealing.key_id), 2, 1),
        (december, 1, 1),
    ];
    for (object, stored, refused) in cases {
        for in_zip in [false, true] {
            let mut kept = entries_of(&whole);
            let mut raw = None;
            for (name, bytes) in &mut kept {
                if *name == object {
                    if in_zip {
                        raw = Some(bytes.clone());
                    } else {
                        *bytes.last_mut().unwrap() ^= 0xff;
                    }
                }
            }
            let borrowed: Vec<(&str, &[u8])> = kept
                .iter()
                .map(|(name, bytes)| (name.as_str(), bytes.as_slice()))
                .collect();
            let path = zip_of(dir.path(), "damaged.sealed.zip", &borrowed);
            if let Some(raw) = raw {
                let mut file = std::fs::read(&path).unwrap();
                let at = file
                    .windows(raw.len())
                    .position(|window| window == raw)
                    .unwrap();
                file[at + raw.len() - 1] ^= 0xff;
                std::fs::write(&path, file).unwrap();
            }
            let mut target = fresh();

            let (_, rides) = import(
                &mut target,
                &path,
                ArchiveKey::Secret(RECOVERY_KEY.as_bytes()),
            );

            let case = format!("{object}, damaged in the zip entry: {in_zip}");
            assert_eq!(rides.stored, stored, "{case}");
            assert_eq!(rides.refused, refused, "{case}");
            assert_eq!(
                count(&target.db, "SELECT COUNT(*) FROM activity_bodies"),
                i64::from(stored),
                "{case}"
            );
        }
    }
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

fn phone_recording(id: &str, status: &str, fit_path: &str) -> FfiRecordingEntry {
    FfiRecordingEntry {
        id: id.to_string(),
        kind: "fit".to_string(),
        fit_path: fit_path.to_string(),
        streams_path: None,
        activity_type: "Ride".to_string(),
        name: format!("Morning {id}"),
        start_time: 1_700_000_000_000.0,
        duration_seconds: 3600.0,
        distance_meters: 20_000.0,
        elevation_gain: None,
        avg_heartrate: None,
        paired_event_id: None,
        created_at: 1_700_000_100_000.0,
        upload_status: status.to_string(),
        retry_count: 0,
        last_attempt_at: None,
        last_error: None,
        engine_activity_id: Some(format!("local-recording-{id}")),
        athlete_id: Some("athlete-1".to_string()),
        notes: None,
        rpe: None,
        name_typed: None,
        uploads: Vec::new(),
    }
}

fn seed_recorded_ride(engine: &PersistentEngine, entry: &FfiRecordingEntry) {
    let key = entry.engine_activity_id.as_deref().unwrap();
    // Each recording starts at a time of its own, so none is another's ride.
    let start = 1_700_000_000 + i64::from(key.bytes().map(u32::from).sum::<u32>()) * 3600;
    engine
        .db
        .execute(
            "INSERT INTO activities
                (id, sport_type, min_lat, max_lat, min_lng, max_lng, created_at, start_date,
                 name, distance_meters, duration_secs)
             VALUES (?1, 'Ride', 46.2, 46.3, 7.3, 7.4, 1700000000, ?2, 'Lake', 20000, 3600)",
            rusqlite::params![key, start],
        )
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, ?2, '{}')",
            rusqlite::params![key, start],
        )
        .unwrap();
    engine.insert_recording(entry).unwrap();
}

#[test]
fn a_restored_phone_recording_keeps_its_fit_and_the_upload_it_still_owes() {
    let dir = tempfile::tempdir().unwrap();
    let owed_bytes: Vec<u8> = (0..3000u32).map(|i| (i % 241) as u8).collect();
    let kept_bytes: Vec<u8> = (0..2000u32).map(|i| (i % 239) as u8).collect();
    let owed_file = dir.path().join("owed.fit");
    let kept_file = dir.path().join("kept.fit");
    std::fs::write(&owed_file, &owed_bytes).unwrap();
    std::fs::write(&kept_file, &kept_bytes).unwrap();

    let source = fresh();
    seed_recorded_ride(
        &source,
        &phone_recording("owed", "pending", owed_file.to_str().unwrap()),
    );
    seed_recorded_ride(
        &source,
        &phone_recording("kept", "localOnly", kept_file.to_str().unwrap()),
    );
    let path = export(&source, dir.path(), "all.zip", all());
    std::fs::remove_file(&owed_file).unwrap();
    std::fs::remove_file(&kept_file).unwrap();

    let mut target = fresh();
    import(&mut target, &path, ArchiveKey::None);
    target.retry_record_restore().unwrap();

    assert!(
        original_of(&target.db, "local-recording-owed").unwrap() == Some(owed_bytes),
        "the owed recording's FIT"
    );
    assert!(
        original_of(&target.db, "local-recording-kept").unwrap() == Some(kept_bytes),
        "the kept recording's FIT"
    );
    let owed = target.get_recording("owed").unwrap().unwrap();
    assert_eq!(owed.upload_status, "pending");
    assert_eq!(owed.duration_seconds, 3600.0);
    assert_eq!(owed.distance_meters, 20_000.0);
    let queued = target.next_pending_recording(i64::MAX / 2).unwrap();
    assert_eq!(queued.map(|row| row.id), Some("owed".to_string()));
    let kept = target.get_recording("kept").unwrap().unwrap();
    assert_eq!(kept.upload_status, "localOnly");
}

/// Scenario: a swim, a strength ride and an eFTP change sit in tables the
/// ride's fixed rows do not name.
/// Expected behaviour: each export form restores them with the ride; the
/// cached stream payload is the one table left empty.
#[test]
fn a_decrypted_export_restores_the_ride_keyed_tables_beside_the_ride() {
    let dir = tempfile::tempdir().unwrap();
    let source = seeded();
    seed_ride_tables(&source.db, "i-1001");
    let path = export(&source, dir.path(), "all.zip", all());
    let mut target = fresh();

    import(&mut target, &path, ArchiveKey::None);

    assert_restored_tables(&source, &target);
}

#[test]
fn an_encrypted_export_restores_the_ride_keyed_tables_beside_the_ride() {
    let dir = tempfile::tempdir().unwrap();
    let source = seeded();
    seed_ride_tables(&source.db, "i-1001");
    let path = export_sealed(&source, dir.path(), "all.sealed.zip", None, &sealing());
    let mut target = fresh();

    import(
        &mut target,
        &path,
        ArchiveKey::Secret(RECOVERY_KEY.as_bytes()),
    );

    assert_restored_tables(&source, &target);
}

fn assert_restored_tables(source: &PersistentEngine, target: &PersistentEngine) {
    for table in ["swim_lengths", "pool_swims", "exercise_sets"] {
        let sql = format!("SELECT COUNT(*) FROM {table} WHERE activity_id = 'i-1001'");
        let held = count(&source.db, &sql);
        assert!(held > 0, "{table} is seeded");
        assert_eq!(count(&target.db, &sql), held, "{table}");
    }
    assert_eq!(
        count(
            &target.db,
            "SELECT total_strokes FROM swim_lengths WHERE length_index = 1"
        ),
        19
    );
    assert_eq!(count(&target.db, "SELECT COUNT(*) FROM stream_bodies"), 0);
}

fn strength_rows(db: &Connection) -> Vec<(String, String, i64)> {
    let mut statement = db
        .prepare(
            "SELECT s.id, s.kind, COUNT(h.at) FROM strength_sessions s
             LEFT JOIN strength_session_heart_rate h ON h.session_id = s.id
             GROUP BY s.id ORDER BY s.id",
        )
        .unwrap();
    statement
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .unwrap()
        .collect::<rusqlite::Result<_>>()
        .unwrap()
}

/// Scenario: an encrypted export of a library holding a recorded strength
/// session with its heart rate and a saved workout is imported on a fresh
/// engine.
///
/// Expected behaviour: the sealed record holds the saved workout alone, the
/// recorded session travels in the activity object beside the packs, and the
/// import gives back both with every reading.
#[test]
fn an_encrypted_export_carries_the_recorded_sessions_beside_the_record_and_restores_them() {
    let dir = tempfile::tempdir().unwrap();
    let source = fresh();
    source
        .db
        .execute_batch(
            "INSERT INTO strength_sessions (id, kind, created_at) VALUES ('lift', 'finished', 1);
             INSERT INTO strength_session_heart_rate (session_id, at, bpm)
                 VALUES ('lift', 1700000000, 98), ('lift', 1700000001, 101);
             INSERT INTO strength_sessions (id, kind, created_at) VALUES ('plan', 'saved', 1);",
        )
        .unwrap();
    let sealing = sealing();
    let path = export_sealed(&source, dir.path(), "all.sealed.zip", None, &sealing);

    let names: Vec<String> = entries_of(&path)
        .into_iter()
        .map(|(name, _)| name)
        .collect();
    let activity = crate::persistence::seal::pack::activity_name(&sealing.key_id);
    assert!(names.contains(&activity), "no activity object in {names:?}");
    let prepared = prepare(&path, ArchiveKey::Secret(RECOVERY_KEY.as_bytes())).unwrap();
    let record = crate::persistence::record_backup::read_record_file(
        path.to_str().unwrap(),
        Some(RECOVERY_KEY.as_bytes()),
    )
    .unwrap();
    assert!(
        !record
            .payload
            .entries
            .iter()
            .any(|row| row.table == "strength_session_heart_rate"
                || row.values.get("id").and_then(|v| v.as_str()) == Some("lift")),
        "the sealed record holds the recorded session"
    );
    assert_eq!(prepared.form, ArchiveForm::Encrypted);

    let mut target = fresh();
    import(
        &mut target,
        &path,
        ArchiveKey::Secret(RECOVERY_KEY.as_bytes()),
    );
    assert_eq!(
        strength_rows(&target.db),
        vec![
            ("lift".to_string(), "finished".to_string(), 2),
            ("plan".to_string(), "saved".to_string(), 0),
        ]
    );
}
