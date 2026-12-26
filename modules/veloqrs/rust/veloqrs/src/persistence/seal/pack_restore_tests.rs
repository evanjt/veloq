//! Scenario: a library is sealed into packs, and a fresh library restores from
//! them, once and then again after an interruption.
//!
//! Expected behaviour: the manifest gives the ride count and size, newest month
//! first; a pack stores the rides the library lacks and only those; a second
//! run stores nothing; a restored intervals.icu ride is not owed by a census
//! pull of the same version and is owed when its version moved; a kept original
//! comes back; a pack under another key is refused with nothing written.

use std::path::Path;

use super::super::pack::{ManifestPack, RideEntry, manifest_name, pack_name};
use super::super::ride_bytes::tests::{census_owed, engine, seed_imported_ride, seed_synced_ride};
use super::super::tests::{Counter, cheap_sealing};
use super::super::{Dek, Sealing, pack_run::run_pack_backup};
use super::*;
use crate::net::types::ActivityCensusEntry;
use crate::persistence::PersistentEngine;
use crate::persistence::originals::keep_original;

const SYNC_A: &str = "2023-11-14T10:05:00Z";
const SYNC_B: &str = "2023-11-14T10:06:00Z";

fn count(engine: &PersistentEngine, table: &str) -> i64 {
    engine
        .db
        .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
        .unwrap()
}

/// A library of two intervals.icu rides and one imported ride with its file,
/// sealed into `dir`.
fn sealed_library(dir: &Path) -> (Sealing, u32) {
    let source = engine();
    seed_synced_ride(&source, "i100", SYNC_A);
    seed_synced_ride(&source, "i101", SYNC_B);
    seed_imported_ride(&source, "src-file-aa");
    let sealing = cheap_sealing(b"1234");
    let run = run_pack_backup(&source.db, dir, &sealing, &mut Counter(40), &|| None, &[]).unwrap();
    (sealing, run.months)
}

/// One census listing of the athlete's rides, each with the version the server names.
fn census_pull(engine: &mut PersistentEngine, listed: &[(&str, &str)]) {
    let entries: Vec<ActivityCensusEntry> = listed
        .iter()
        .map(|(id, sync_date)| ActivityCensusEntry {
            id: (*id).to_string(),
            start_date_local: Some("2023-11-14T08:00:00".to_string()),
            created: Some("2023-11-14T10:00:00Z".to_string()),
            icu_sync_date: Some((*sync_date).to_string()),
            has_latlng: true,
            has_series: true,
        })
        .collect();
    engine
        .record_activity_census("i-athlete", &entries)
        .unwrap();
}

fn pack_bytes(dir: &Path, sealing: &Sealing, month: &str) -> Vec<u8> {
    std::fs::read(dir.join(pack_name(&sealing.key_id, month.parse().unwrap()))).unwrap()
}

#[test]
fn the_manifest_gives_the_ride_count_and_size_before_anything_is_fetched() {
    let dir = tempfile::tempdir().unwrap();
    let (sealing, months) = sealed_library(dir.path());
    let manifest = std::fs::read(dir.path().join(manifest_name(&sealing.key_id))).unwrap();

    let offer = read_pack_offer(&manifest, &sealing.dek).unwrap();

    assert_eq!(offer.packs.len() as u32, months);
    assert_eq!(offer.rides, 3);
    let total: u64 = offer
        .packs
        .iter()
        .map(|pack| pack.name.as_str())
        .chain(offer.activity.iter().map(|object| object.name.as_str()))
        .map(|name| std::fs::metadata(dir.path().join(name)).unwrap().len())
        .sum();
    assert_eq!(offer.bytes, total as f64);
    let months: Vec<&str> = offer.packs.iter().map(|p| p.month.as_str()).collect();
    let mut newest_first = months.clone();
    newest_first.sort_unstable_by(|a, b| b.cmp(a));
    assert_eq!(months, newest_first);
}

#[test]
fn a_pack_stores_the_rides_a_library_lacks_and_a_second_run_stores_none() {
    let dir = tempfile::tempdir().unwrap();
    let (sealing, _) = sealed_library(dir.path());
    let bytes = pack_bytes(dir.path(), &sealing, "2023-11");
    let target = engine();

    let first = import_pack(&target.db, &bytes, &sealing.dek).unwrap();
    assert_eq!(
        first,
        PackImport {
            stored: 3,
            skipped: 0,
            refused: 0,
            shortfall: None,
        }
    );
    assert_eq!(count(&target, "activities"), 3);
    assert_eq!(count(&target, "ride_originals"), 1);

    let second = import_pack(&target.db, &bytes, &sealing.dek).unwrap();
    assert_eq!(
        second,
        PackImport {
            stored: 0,
            skipped: 3,
            refused: 0,
            shortfall: None,
        }
    );
    assert_eq!(count(&target, "activities"), 3);
}

#[test]
fn a_pack_holding_one_ride_the_library_has_stores_exactly_the_other() {
    let dir = tempfile::tempdir().unwrap();
    let (sealing, _) = sealed_library(dir.path());
    let bytes = pack_bytes(dir.path(), &sealing, "2023-11");
    let target = engine();
    seed_synced_ride(&target, "i100", SYNC_A);

    let done = import_pack(&target.db, &bytes, &sealing.dek).unwrap();

    assert_eq!(
        done,
        PackImport {
            stored: 2,
            skipped: 1,
            refused: 0,
            shortfall: None,
        }
    );
    assert_eq!(count(&target, "activities"), 3);
}

#[test]
fn a_restored_ride_is_owed_by_a_census_pull_only_when_its_version_moved() {
    let dir = tempfile::tempdir().unwrap();
    let (sealing, _) = sealed_library(dir.path());
    let bytes = pack_bytes(dir.path(), &sealing, "2023-11");
    let mut target = engine();
    import_pack(&target.db, &bytes, &sealing.dek).unwrap();
    assert_eq!(census_owed(&target), 0);
    assert_eq!(count(&target, "activities"), 3);

    census_pull(&mut target, &[("i100", SYNC_A), ("i101", SYNC_B)]);
    assert_eq!(census_owed(&target), 0);

    census_pull(
        &mut target,
        &[("i100", "2023-11-20T00:00:00Z"), ("i101", SYNC_B)],
    );
    assert_eq!(census_owed(&target), 1);
    assert_eq!(count(&target, "activities"), 3);
}

#[test]
fn a_pack_under_another_key_is_refused_and_writes_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let (sealing, _) = sealed_library(dir.path());
    let bytes = pack_bytes(dir.path(), &sealing, "2023-11");
    let target = engine();
    let other = Dek::generate(&mut Counter(7)).unwrap();

    assert!(import_pack(&target.db, &bytes, &other).is_err());
    assert_eq!(count(&target, "activities"), 0);
}

/// Scenario: a valid pack is stored into a library whose database cannot grow.
///
/// Expected behaviour: the pack fails as a storage failure of this phone, not
/// as a count of refused rides, so the caller owes the month and tries again.
#[test]
fn a_pack_stored_into_a_database_that_cannot_grow_fails_as_storage_not_refused() {
    let dir = tempfile::tempdir().unwrap();
    let source = engine();
    seed_imported_ride(&source, "src-file-aa");
    crate::persistence::originals::keep_fuller(
        &source.db,
        "src-file-aa",
        crate::persistence::SourceKind::Files,
        "fit",
        &(0..600_000u32)
            .map(|n| (n.wrapping_mul(2_654_435_761) >> 13) as u8)
            .collect::<Vec<u8>>(),
        1,
    )
    .unwrap();
    let sealing = cheap_sealing(b"1234");
    run_pack_backup(
        &source.db,
        dir.path(),
        &sealing,
        &mut Counter(40),
        &|| None,
        &[],
    )
    .unwrap();
    let bytes = pack_bytes(dir.path(), &sealing, "2023-11");
    let target = engine();
    let pages: i64 = target
        .db
        .query_row("PRAGMA page_count", [], |r| r.get(0))
        .unwrap();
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
    let failed = store_pack_until(&target.db, &bytes, &sealing.dek, &|| false);

    assert!(
        matches!(failed, Err(StoreFailure::Storage(_))),
        "a full database must not read as refused rides: {failed:?}"
    );
}

#[test]
fn a_pack_under_another_key_fails_as_unreadable_not_as_storage() {
    let dir = tempfile::tempdir().unwrap();
    let (sealing, _) = sealed_library(dir.path());
    let bytes = pack_bytes(dir.path(), &sealing, "2023-11");
    let target = engine();
    let other = Dek::generate(&mut Counter(7)).unwrap();

    assert!(matches!(
        import_pack(&target.db, &bytes, &other),
        Err(StoreFailure::Unreadable(_))
    ));
}

/// Scenario: a files library whose original carries the athlete's FTP is
/// sealed, and a fresh library restores it from its packs.
///
/// Expected behaviour: the restored library reads the FTP from the original
/// again, so its rides score against the figure the file carries.
#[test]
fn a_restored_original_gives_back_the_thresholds_its_file_carries() {
    use crate::persistence::fitness::sport_settings::{ThresholdSource, thresholds_for};
    let dir = tempfile::tempdir().unwrap();
    let source = engine();
    seed_imported_ride(&source, "src-file-aa");
    let mut ride = crate::fit::synthetic::outdoor_ride();
    ride.thresholds = Some(crate::fit::synthetic::Thresholds {
        ftp: Some(240),
        threshold_hr: Some(171),
        ..crate::fit::synthetic::Thresholds::default()
    });
    keep_original(
        &source.db,
        "src-file-aa",
        crate::persistence::SourceKind::Files,
        "fit",
        &ride.to_fit(),
        10,
    )
    .unwrap();
    let sealing = cheap_sealing(b"1234");
    run_pack_backup(
        &source.db,
        dir.path(),
        &sealing,
        &mut Counter(40),
        &|| None,
        &[],
    )
    .unwrap();
    let target = engine();
    assert_eq!(thresholds_for(&target.db, "Ride", 1_699_960_000).ftp, None);

    import_pack(
        &target.db,
        &pack_bytes(dir.path(), &sealing, "2023-11"),
        &sealing.dek,
    )
    .unwrap();

    let found = thresholds_for(&target.db, "Ride", 1_699_960_000);
    assert_eq!(
        found.ftp.map(|t| (t.value, t.source)),
        Some((240.0, ThresholdSource::File))
    );
    assert_eq!(found.threshold_hr.map(|t| t.value), Some(171.0));
}

/// Scenario: a ride keeps two files that each hold a field the other lacks,
/// is sealed, and a fresh library restores it from its pack.
///
/// Expected behaviour: the restored library holds the original and the file
/// held beside it, each byte for byte.
#[test]
fn a_file_held_beside_the_original_survives_a_pack_and_its_restore() {
    use crate::persistence::originals::{extra_originals_of, keep_fuller, original_of};
    let dir = tempfile::tempdir().unwrap();
    let source = engine();
    seed_imported_ride(&source, "src-file-aa");
    let mut indoor = crate::fit::synthetic::indoor_ride();
    indoor.thresholds = Some(crate::fit::synthetic::Thresholds {
        ftp: Some(250),
        ..Default::default()
    });
    let first = indoor.to_fit();
    let second = crate::fit::synthetic::outdoor_ride().to_fit();
    keep_fuller(
        &source.db,
        "src-file-aa",
        crate::persistence::SourceKind::Files,
        "fit",
        &first,
        1,
    )
    .unwrap();
    keep_fuller(
        &source.db,
        "src-file-aa",
        crate::persistence::SourceKind::Garmin,
        "fit",
        &second,
        2,
    )
    .unwrap();
    let sealing = cheap_sealing(b"1234");
    run_pack_backup(
        &source.db,
        dir.path(),
        &sealing,
        &mut Counter(40),
        &|| None,
        &[],
    )
    .unwrap();
    let held_first = original_of(&source.db, "src-file-aa").unwrap().unwrap();
    let held_beside = extra_originals_of(&source.db, "src-file-aa").unwrap();
    assert!(!held_beside.is_empty());
    let target = engine();

    import_pack(
        &target.db,
        &pack_bytes(dir.path(), &sealing, "2023-11"),
        &sealing.dek,
    )
    .unwrap();

    assert_eq!(
        original_of(&target.db, "src-file-aa").unwrap(),
        Some(held_first)
    );
    assert_eq!(
        extra_originals_of(&target.db, "src-file-aa").unwrap(),
        held_beside
    );
}

/// Scenario: a ride keeps the phone's file beside a watch's original, is
/// sealed, and a fresh library restores it from its pack.
///
/// Expected behaviour: each file comes back under the source it was kept from,
/// so a pair can be parted by source. A pack entry that names no source is read
/// by the file's own content: a file the phone wrote is the phone's, any other
/// is the ride's source.
#[test]
fn each_file_of_a_ride_keeps_its_source_through_a_pack() {
    use crate::persistence::originals::{extra_files_by_source_of, keep_original, set_aside};
    let dir = tempfile::tempdir().unwrap();
    let source = engine();
    seed_imported_ride(&source, "src-file-aa");
    let mut watch_ride = crate::fit::synthetic::outdoor_ride();
    watch_ride.device = Some((1, 3000));
    let watch = watch_ride.to_fit();
    let mut phone_ride = crate::fit::synthetic::indoor_ride();
    phone_ride.device = Some((255, 1));
    let phone = phone_ride.to_fit();
    keep_original(
        &source.db,
        "src-file-aa",
        crate::persistence::SourceKind::Garmin,
        "fit",
        &watch,
        1,
    )
    .unwrap();
    set_aside(
        &source.db,
        "src-file-aa",
        crate::persistence::SourceKind::Phone,
        "fit",
        &phone,
        2,
    )
    .unwrap();
    let sealing = cheap_sealing(b"1234");
    run_pack_backup(
        &source.db,
        dir.path(),
        &sealing,
        &mut Counter(40),
        &|| None,
        &[],
    )
    .unwrap();
    let target = engine();

    import_pack(
        &target.db,
        &pack_bytes(dir.path(), &sealing, "2023-11"),
        &sealing.dek,
    )
    .unwrap();

    let kept: Vec<(String, Vec<u8>)> = extra_files_by_source_of(&target.db, "src-file-aa")
        .unwrap()
        .into_iter()
        .map(|(source, _, bytes)| (source, bytes))
        .collect();
    assert_eq!(kept, vec![("phone".to_string(), phone)]);
}

/// Scenario: a pack written before its entries named a source holds a file
/// beside the original that the phone wrote and one a watch wrote.
///
/// Expected behaviour: the phone's file is kept as the phone's and the other
/// as the ride's own source.
#[test]
fn an_entry_with_no_source_is_read_by_the_file_it_holds() {
    use crate::persistence::originals::{extra_files_by_source_of, keep_original};
    let source = engine();
    seed_imported_ride(&source, "src-file-aa");
    let watch = crate::fit::synthetic::outdoor_ride().to_fit();
    let mut phone_ride = crate::fit::synthetic::indoor_ride();
    phone_ride.device = Some((255, 1));
    let phone = phone_ride.to_fit();
    let mut own = crate::fit::synthetic::outdoor_ride();
    own.device = Some((1, 3000));
    keep_original(
        &source.db,
        "src-file-aa",
        crate::persistence::SourceKind::Garmin,
        "fit",
        &own.to_fit(),
        1,
    )
    .unwrap();
    let mut entries = super::super::ride_bytes::packed_entries(&source.db, "src-file-aa").unwrap();
    for (n, bytes) in [(1, &phone), (2, &watch)] {
        entries.push((EntryKind::ExtraOriginalFit(n), bytes.clone()));
    }
    let ride = PackRide {
        key: "src-file-aa".to_string(),
        source: "garmin".to_string(),
        start: "2023-11-14T10:00:00".to_string(),
        kept_at: Some(1),
        entries: entries
            .into_iter()
            .map(|(kind, bytes)| RideEntry {
                kind,
                bytes,
                source: None,
            })
            .collect(),
    };
    let target = engine();

    store_ride(&target.db, &ride).unwrap();

    let held: Vec<String> = extra_files_by_source_of(&target.db, "src-file-aa")
        .unwrap()
        .into_iter()
        .map(|(source, _, _)| source)
        .collect();
    assert_eq!(held.len(), 2);
    assert!(held.contains(&"phone".to_string()), "{held:?}");
    assert!(held.contains(&"garmin".to_string()), "{held:?}");
}

/// Scenario: a library holds a ride's rows but lost its original, and the
/// pack carries that original.
///
/// Expected behaviour: the restore keeps the packed original though the ride's
/// rows were not newly stored, and leaves an original the library holds alone.
#[test]
fn a_pack_gives_back_an_original_to_a_ride_whose_rows_the_library_holds() {
    use crate::persistence::originals::{drop_original, original_of};
    let dir = tempfile::tempdir().unwrap();
    let source = engine();
    let packed = seed_imported_ride(&source, "src-file-aa");
    let sealing = cheap_sealing(b"1234");
    run_pack_backup(
        &source.db,
        dir.path(),
        &sealing,
        &mut Counter(40),
        &|| None,
        &[],
    )
    .unwrap();
    let pack = pack_bytes(dir.path(), &sealing, "2023-11");

    let target = engine();
    import_pack(&target.db, &pack, &sealing.dek).unwrap();
    drop_original(&target.db, "src-file-aa").unwrap();
    assert_eq!(original_of(&target.db, "src-file-aa").unwrap(), None);

    let again = import_pack(&target.db, &pack, &sealing.dek).unwrap();

    assert_eq!(again.stored, 0);
    assert_eq!(
        original_of(&target.db, "src-file-aa").unwrap(),
        Some(packed.clone())
    );

    let other = crate::fit::synthetic::outdoor_ride().to_fit();
    crate::persistence::originals::keep_original(
        &target.db,
        "src-file-aa",
        crate::persistence::SourceKind::Garmin,
        "fit",
        &other,
        5,
    )
    .unwrap();
    import_pack(&target.db, &pack, &sealing.dek).unwrap();
    assert_eq!(original_of(&target.db, "src-file-aa").unwrap(), Some(other));
}

/// Scenario: the old phone held a ride with the watch's file as its original
/// and the phone's own recording beside it. The new phone holds the ride with
/// the original already, then restores the pack.
///
/// Expected behaviour: the held original stays the original, and the file
/// beside it comes back. A packed original that differs from the held one is
/// held beside it too, and bytes the library holds are not stored twice.
#[test]
fn a_pack_restored_over_a_ride_with_an_original_keeps_the_files_it_holds() {
    use crate::persistence::originals::{extra_originals_of, original_of, set_aside};
    let dir = tempfile::tempdir().unwrap();
    let source = engine();
    let packed = seed_imported_ride(&source, "src-file-aa");
    let phone = b"<gpx><trk>the phone</trk></gpx>".to_vec();
    set_aside(
        &source.db,
        "src-file-aa",
        crate::persistence::SourceKind::Phone,
        "gpx",
        &phone,
        7,
    )
    .unwrap();
    let sealing = cheap_sealing(b"1234");
    run_pack_backup(
        &source.db,
        dir.path(),
        &sealing,
        &mut Counter(40),
        &|| None,
        &[],
    )
    .unwrap();
    let pack = pack_bytes(dir.path(), &sealing, "2023-11");

    let target = engine();
    import_pack(&target.db, &pack, &sealing.dek).unwrap();
    target
        .db
        .execute("DELETE FROM ride_original_extras", [])
        .unwrap();
    assert!(
        extra_originals_of(&target.db, "src-file-aa")
            .unwrap()
            .is_empty()
    );

    import_pack(&target.db, &pack, &sealing.dek).unwrap();

    assert_eq!(
        original_of(&target.db, "src-file-aa").unwrap(),
        Some(packed.clone())
    );
    assert_eq!(
        extra_originals_of(&target.db, "src-file-aa").unwrap(),
        vec![phone.clone()]
    );

    // A second restore stores nothing twice.
    import_pack(&target.db, &pack, &sealing.dek).unwrap();
    assert_eq!(count(&target, "ride_original_extras"), 1);

    // A held original that differs from the packed one stays the original and
    // the packed one is held beside it.
    let other = crate::fit::synthetic::outdoor_ride().to_fit();
    target
        .db
        .execute("DELETE FROM ride_original_extras", [])
        .unwrap();
    crate::persistence::originals::replace_original(
        &target.db,
        "src-file-aa",
        crate::persistence::SourceKind::Garmin,
        "fit",
        &other,
        5,
    )
    .unwrap();
    target
        .db
        .execute("DELETE FROM ride_original_extras", [])
        .unwrap();
    let packed_again = {
        let again = engine();
        let bytes = seed_imported_ride(&again, "src-file-aa");
        drop(again);
        bytes
    };
    import_pack(&target.db, &pack, &sealing.dek).unwrap();
    assert_eq!(original_of(&target.db, "src-file-aa").unwrap(), Some(other));
    let beside = extra_originals_of(&target.db, "src-file-aa").unwrap();
    assert!(beside.contains(&packed), "the packed original is held");
    assert!(beside.contains(&phone), "the packed extra is held");
}

/// Scenario: a health store session was kept, a device's FIT replaced it as the
/// original, and the ride is sealed and restored in a fresh library.
///
/// Expected behaviour: the session text comes back beside the original as a
/// health file with the digest it had, and a pack written when health files
/// were filed as FIT entries restores them as health too.
#[test]
fn a_health_file_set_aside_for_a_fit_keeps_its_format_through_a_pack() {
    use crate::persistence::originals::{extra_files_of, replace_original};
    let dir = tempfile::tempdir().unwrap();
    let source = engine();
    seed_imported_ride(&source, "src-file-aa");
    source.db.execute("DELETE FROM ride_originals", []).unwrap();
    source
        .db
        .execute("DELETE FROM ride_original_extras", [])
        .unwrap();
    let session = serde_json::to_vec(&crate::persistence::health_session::HealthSession {
        record_id: "h1".to_string(),
        kind: "running".to_string(),
        start_unix: 1_700_000_000,
        ..Default::default()
    })
    .unwrap();
    keep_original(
        &source.db,
        "src-file-aa",
        crate::persistence::SourceKind::AppleHealth,
        "health",
        &session,
        3,
    )
    .unwrap();
    replace_original(
        &source.db,
        "src-file-aa",
        crate::persistence::SourceKind::Garmin,
        "fit",
        &crate::fit::synthetic::outdoor_ride().to_fit(),
        4,
    )
    .unwrap();
    let sealing = cheap_sealing(b"1234");
    run_pack_backup(
        &source.db,
        dir.path(),
        &sealing,
        &mut Counter(40),
        &|| None,
        &[],
    )
    .unwrap();
    let pack = pack_bytes(dir.path(), &sealing, "2023-11");

    let target = engine();
    import_pack(&target.db, &pack, &sealing.dek).unwrap();

    let held = extra_files_of(&target.db, "src-file-aa").unwrap();
    assert_eq!(held, vec![("health".to_string(), session.clone())]);

    // A health file named as a FIT, as an older pack wrote it.
    assert_eq!(format_of_file("fit", &session), "health");
    assert_eq!(
        format_of_file("fit", &crate::fit::synthetic::outdoor_ride().to_fit()),
        "fit"
    );
    assert_eq!(format_of_file("gpx", &session), "gpx");
}

/// Scenario: rides keep a GPX original and a TCX original, are sealed, and a
/// fresh library restores them from the pack.
///
/// Expected behaviour: each original comes back as the file it was, with its
/// source and the time it was kept.
#[test]
fn a_gpx_or_tcx_original_keeps_its_format_through_a_pack_and_its_restore() {
    let dir = tempfile::tempdir().unwrap();
    let source = engine();
    seed_imported_ride(&source, "src-file-aa");
    seed_imported_ride(&source, "src-file-bb");
    // Two rides of one athlete start further apart than the door's tolerance
    // and come from two recordings.
    source
        .db
        .execute(
            "UPDATE activity_bodies SET date = date + 7200 WHERE activity_id = 'src-file-bb'",
            [],
        )
        .unwrap();
    source
        .db
        .execute(
            "UPDATE ride_identity SET created_unix = created_unix + 7200
             WHERE activity_id = 'src-file-bb'",
            [],
        )
        .unwrap();
    keep_original(
        &source.db,
        "src-file-aa",
        crate::persistence::SourceKind::Files,
        "gpx",
        b"<gpx version=\"1.1\"></gpx>",
        1_700_000_001,
    )
    .unwrap();
    keep_original(
        &source.db,
        "src-file-bb",
        crate::persistence::SourceKind::Garmin,
        "tcx",
        b"<TrainingCenterDatabase></TrainingCenterDatabase>",
        1_700_000_002,
    )
    .unwrap();
    let sealing = cheap_sealing(b"1234");
    run_pack_backup(
        &source.db,
        dir.path(),
        &sealing,
        &mut Counter(40),
        &|| None,
        &[],
    )
    .unwrap();
    let target = engine();

    import_pack(
        &target.db,
        &pack_bytes(dir.path(), &sealing, "2023-11"),
        &sealing.dek,
    )
    .unwrap();

    let rows = |db: &rusqlite::Connection| -> Vec<(String, String, String, i64, Vec<u8>, i64)> {
        db.prepare(
            "SELECT activity_id, format, source, raw_len, sha256, kept_at
             FROM ride_originals ORDER BY activity_id",
        )
        .unwrap()
        .query_map([], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
            ))
        })
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
    };
    assert_eq!(rows(&target.db), rows(&source.db));
}

fn an_hour_at_250_watts() -> Vec<crate::net::types::StreamDto> {
    let stream = |kind: &str, data: Vec<f64>| crate::net::types::StreamDto {
        kind: kind.into(),
        data: data.into_iter().map(Some).collect(),
        data2: None,
        lists: None,
    };
    vec![
        stream("time", (0..3600).map(f64::from).collect()),
        stream("watts", vec![250.0; 3600]),
    ]
}

#[test]
fn a_restored_library_with_no_account_gets_its_curves_back_and_no_fitness() {
    let dir = tempfile::tempdir().unwrap();
    let source = engine();
    seed_imported_ride(&source, "src-file-aa");
    source
        .db
        .execute(
            "UPDATE activity_bodies SET raw = ?1 WHERE activity_id = 'src-file-aa'",
            [r#"{"id":"src-file-aa","type":"Ride","name":"Evening spin","moving_time":3600,"icu_training_load":65}"#],
        )
        .unwrap();
    source
        .store_trackless_streams("src-file-aa", &an_hour_at_250_watts())
        .unwrap();
    let sealing = cheap_sealing(b"1234");
    run_pack_backup(
        &source.db,
        dir.path(),
        &sealing,
        &mut Counter(40),
        &|| None,
        &[],
    )
    .unwrap();
    let bytes = pack_bytes(dir.path(), &sealing, "2023-11");
    let target = engine();

    import_pack(&target.db, &bytes, &sealing.dek).unwrap();
    assert!(
        count(&target, "activity_curves") > 0,
        "the ride's own curves"
    );
    let power_curves: i64 = target
        .db
        .query_row(
            "SELECT COUNT(*) FROM curve_bodies
              WHERE kind = 'power' AND sport = 'Ride' AND days = 0 AND gap = 0 AND source = 'veloq'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(power_curves, 1, "the all-time power curve");

    let fitted_days: i64 = target
        .db
        .query_row(
            "SELECT COUNT(*) FROM wellness WHERE ctl IS NOT NULL OR atl IS NOT NULL",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(
        fitted_days, 0,
        "no fitness is worked out from the ride's load"
    );

    let curves = count(&target, "activity_curves");
    import_pack(&target.db, &bytes, &sealing.dek).unwrap();
    assert_eq!(
        count(&target, "activity_curves"),
        curves,
        "a second restore folds nothing more"
    );
}

#[test]
fn a_pack_stops_storing_once_the_stop_trips() {
    let dir = tempfile::tempdir().unwrap();
    let (sealing, _) = sealed_library(dir.path());
    let bytes = pack_bytes(dir.path(), &sealing, "2023-11");
    let target = engine();

    let done = store_pack_until(&target.db, &bytes, &sealing.dek, &|| {
        count(&target, "activities") >= 1
    })
    .unwrap();

    assert_eq!(done.stored, 1);
    assert_eq!(count(&target, "activities"), 1);
}

/// Scenario: the athlete chooses Delete library while a pack restore is
/// between its check for a stop and its write. The wipe commits and moves the
/// install, then the insert gets the write lock.
///
/// Expected behaviour: the stop is asked again inside the write's own
/// transaction, so the ride is not stored into the emptied library.
#[test]
fn a_ride_is_not_stored_into_a_library_wiped_after_the_stop_check() {
    let dir = tempfile::tempdir().unwrap();
    let (sealing, _) = sealed_library(dir.path());
    let bytes = pack_bytes(dir.path(), &sealing, "2023-11");
    let target = engine();
    let wiped = std::cell::Cell::new(false);

    let done = store_pack_until(&target.db, &bytes, &sealing.dek, &|| wiped.replace(true)).unwrap();

    assert_eq!(done, PackImport::default());
    assert_eq!(count(&target, "activities"), 0);
    assert_eq!(count(&target, "ride_originals"), 0);
}

/// Scenario: the library is replaced while a restore derives what its rides
/// owe, after every ride is stored.
///
/// Expected behaviour: nothing is derived into the new library, and the same
/// library derives them when it is still the open one.
#[test]
fn a_restore_derives_nothing_into_a_library_that_moved() {
    let dir = tempfile::tempdir().unwrap();
    let (sealing, _) = sealed_library(dir.path());
    let bytes = pack_bytes(dir.path(), &sealing, "2023-11");
    let target = engine();
    store_pack_until(&target.db, &bytes, &sealing.dek, &|| false).unwrap();
    let owed = |conn: &Connection| -> i64 {
        conn.query_row(
            "SELECT (SELECT COUNT(*) FROM activity_metrics) + (SELECT COUNT(*) FROM signatures)",
            [],
            |r| r.get(0),
        )
        .unwrap()
    };
    let before = owed(&target.db);

    derive_restored(&target.db, 3, &|| true).unwrap();
    assert_eq!(owed(&target.db), before, "a moved library is not written");

    derive_restored(&target.db, 3, &|| false).unwrap();
    assert!(owed(&target.db) > before, "the open library derives them");
}

#[test]
fn a_pack_stopped_before_its_first_ride_stores_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let (sealing, _) = sealed_library(dir.path());
    let bytes = pack_bytes(dir.path(), &sealing, "2023-11");
    let target = engine();

    let done = store_pack_until(&target.db, &bytes, &sealing.dek, &|| true).unwrap();

    assert_eq!(done, PackImport::default());
    assert_eq!(count(&target, "activities"), 0);
}

/// Scenario: a key is retired, and its manifest at a destination is compared
/// with the new set before the old objects there are removed.
///
/// Expected behaviour: the manifest names every ride its packs hold, each
/// once, and opens only under its own key.
#[test]
fn a_manifest_names_every_ride_it_packs_and_opens_only_under_its_key() {
    let dir = tempfile::tempdir().unwrap();
    let (sealing, _) = sealed_library(dir.path());
    let manifest = std::fs::read(dir.path().join(manifest_name(&sealing.key_id))).unwrap();

    let keys = read_manifest_rides(&manifest, &sealing.dek).unwrap();

    assert_eq!(keys, ["i100", "i101", "src-file-aa"]);
    let other = Dek::generate(&mut Counter(7)).unwrap();
    assert!(read_manifest_rides(&manifest, &other).is_err());
}

/// Scenario: an old manifest names rides the library holds whole, a ride
/// owing a repair, a ride whose original is lost, one deleted here and one
/// it never held.
///
/// Expected behaviour: the owing ride, the one without its original and the
/// one this library never held are held back, only the ride this library
/// removed is gone, the whole one is neither.
#[test]
fn a_ride_is_gone_held_back_or_held_by_what_the_library_keeps_of_it() {
    let mut library = engine();
    seed_synced_ride(&library, "i100", SYNC_A);
    seed_synced_ride(&library, "i101", SYNC_B);
    seed_synced_ride(&library, "i102", SYNC_B);
    seed_imported_ride(&library, "src-file-aa");
    library
        .db
        .execute(
            "INSERT INTO stored_part_repairs (activity_id, part, noted_at) VALUES ('i101', 'track', 1)",
            [],
        )
        .unwrap();
    library
        .db
        .execute(
            "UPDATE ride_originals SET lost_at = 5 WHERE activity_id = 'src-file-aa'",
            [],
        )
        .unwrap();
    library.remove_activity("i102").unwrap();
    let keys: Vec<String> = ["i100", "i101", "i102", "i999", "src-file-aa"]
        .iter()
        .map(|key| (*key).to_string())
        .collect();

    let holds = ride_holds(&library.db, &keys).unwrap();

    assert_eq!(holds.gone, ["i102"]);
    assert_eq!(holds.held_back, ["i101", "i999", "src-file-aa"]);
    assert!(ride_holds(&library.db, &[]).unwrap().gone.is_empty());
}

/// Scenario: a library rebuilt without rides an old set holds is asked where
/// those rides stand.
///
/// Expected behaviour: with no record that this library removed them, none is
/// gone, so no pack holding the only copy is counted as deletable.
#[test]
fn a_fresh_library_reads_no_unheld_ride_as_gone() {
    let library = engine();
    let keys = vec!["i1".to_string(), "i2".to_string()];

    let holds = ride_holds(&library.db, &keys).unwrap();

    assert!(holds.gone.is_empty());
    assert_eq!(holds.held_back, ["i1", "i2"]);
}

/// Scenario: a ride is removed here, then the same id is synced back.
///
/// Expected behaviour: the library holds it again, so it is neither gone nor
/// held back.
#[test]
fn a_ride_removed_then_held_again_is_neither_gone_nor_held_back() {
    let mut library = engine();
    seed_synced_ride(&library, "i100", SYNC_A);
    library.remove_activity("i100").unwrap();
    library
        .db
        .execute(
            "DELETE FROM activity_census WHERE intervals_id = 'i100'",
            [],
        )
        .unwrap();
    seed_synced_ride(&library, "i100", SYNC_A);

    let holds = ride_holds(&library.db, &["i100".to_string()]).unwrap();

    assert!(holds.gone.is_empty() && holds.held_back.is_empty());
}

/// Scenario: a ride is removed here, stored again, and then lost without a
/// removal.
///
/// Expected behaviour: the earlier removal no longer stands for it, so a set
/// holding it is held back.
#[test]
fn a_ride_removed_stored_again_and_lost_is_held_back() {
    let mut library = engine();
    seed_synced_ride(&library, "i100", SYNC_A);
    library.remove_activity("i100").unwrap();
    library
        .db
        .execute(
            "DELETE FROM activity_census WHERE intervals_id = 'i100'",
            [],
        )
        .unwrap();
    seed_synced_ride(&library, "i100", SYNC_A);
    library
        .db
        .execute("DELETE FROM activities WHERE id = 'i100'", [])
        .unwrap();
    library
        .db
        .execute("DELETE FROM activity_bodies WHERE activity_id = 'i100'", [])
        .unwrap();

    let holds = ride_holds(&library.db, &["i100".to_string()]).unwrap();

    assert!(holds.gone.is_empty());
    assert_eq!(holds.held_back, ["i100"]);
}

/// Scenario: a ride joined another and the key that went is asked about.
///
/// Expected behaviour: it counts as held under the key it joined, and as gone
/// only when that key is removed on purpose.
#[test]
fn a_merged_key_is_held_under_the_key_it_joined() {
    let mut library = engine();
    seed_synced_ride(&library, "i100", SYNC_A);
    seed_synced_ride(&library, "i101", SYNC_A);
    crate::persistence::ride_sources::record_merge(&library.db, "i100", "i101").unwrap();
    library.remove_activity("i100").unwrap();
    let keys = vec!["i100".to_string()];

    let holds = ride_holds(&library.db, &keys).unwrap();
    assert!(holds.gone.is_empty() && holds.held_back.is_empty());

    library.remove_activity("i101").unwrap();
    let holds = ride_holds(&library.db, &keys).unwrap();
    assert_eq!(holds.gone, ["i100"]);
}

/// The manifest a library's own sealing wrote, read back as the listing a
/// restore checks each pack against.
fn listing_of(dir: &Path, sealing: &Sealing) -> Manifest {
    let bytes = std::fs::read(dir.join(manifest_name(&sealing.key_id))).unwrap();
    read_manifest(&bytes, &sealing.dek).unwrap()
}

/// Scenario: the manifest lists a March pack of three rides, and the November
/// pack of the same library is fetched under the name March holds.
///
/// Expected behaviour: the mismatch is reported with the listed and found
/// counts, and the pack's authenticated rides are still stored.
#[test]
fn a_pack_fetched_under_another_months_name_is_stored_and_reported_short() {
    let dir = tempfile::tempdir().unwrap();
    let (sealing, _) = sealed_library(dir.path());
    let bytes = pack_bytes(dir.path(), &sealing, "2023-11");
    let keys = ["i100", "i101", "src-file-aa"].map(str::to_string).to_vec();
    let march = "2023-03".parse().unwrap();
    let listing = Manifest {
        key_id: sealing.key_id,
        packs: vec![ManifestPack::new(
            &sealing.key_id,
            march,
            keys,
            bytes.len() as u64,
        )],
        activity: None,
    };
    let name = pack_name(&sealing.key_id, march);
    let target = engine();

    let done = import_pack_until(
        &target.db,
        &bytes,
        &sealing.dek,
        Some(Listing {
            manifest: &listing,
            name: &name,
        }),
        &|| false,
    )
    .unwrap();

    assert_eq!(
        done.shortfall,
        Some(PackShortfall {
            listed: 3,
            found: 3
        })
    );
    assert_eq!(done.stored, 3);
    assert_eq!(count(&target, "activities"), 3);
}

/// Scenario: a second run of an older backup puts back the November pack of
/// two rides where the manifest lists three.
///
/// Expected behaviour: the older pack is reported short with both counts and
/// its two rides are stored, so the restore does not stop at it.
#[test]
fn an_older_pack_with_a_ride_fewer_than_listed_is_stored_and_reported_short() {
    let listed_dir = tempfile::tempdir().unwrap();
    let (sealing, _) = sealed_library(listed_dir.path());
    let listing = listing_of(listed_dir.path(), &sealing);

    let older_dir = tempfile::tempdir().unwrap();
    let older_source = engine();
    seed_synced_ride(&older_source, "i100", SYNC_A);
    seed_synced_ride(&older_source, "i101", SYNC_B);
    run_pack_backup(
        &older_source.db,
        older_dir.path(),
        &sealing,
        &mut Counter(40),
        &|| None,
        &[],
    )
    .unwrap();
    let older = pack_bytes(older_dir.path(), &sealing, "2023-11");
    let name = pack_name(&sealing.key_id, "2023-11".parse().unwrap());
    let target = engine();

    let done = import_pack_until(
        &target.db,
        &older,
        &sealing.dek,
        Some(Listing {
            manifest: &listing,
            name: &name,
        }),
        &|| false,
    )
    .unwrap();

    assert_eq!(
        done.shortfall,
        Some(PackShortfall {
            listed: 3,
            found: 2
        })
    );
    assert_eq!(done.stored, 2);
    assert_eq!(count(&target, "activities"), 2);
}

/// Scenario: the manifest does not name the pack's object at all, as when the
/// manifest was written before the pack was.
///
/// Expected behaviour: nothing is listed for the pack, so the shortfall says
/// zero listed against the rides found, and the rides are stored.
#[test]
fn a_pack_the_listing_does_not_name_is_reported_with_none_listed() {
    let dir = tempfile::tempdir().unwrap();
    let (sealing, _) = sealed_library(dir.path());
    let bytes = pack_bytes(dir.path(), &sealing, "2023-11");
    let listing = Manifest {
        key_id: sealing.key_id,
        packs: Vec::new(),
        activity: None,
    };
    let name = pack_name(&sealing.key_id, "2023-11".parse().unwrap());
    let target = engine();

    let done = import_pack_until(
        &target.db,
        &bytes,
        &sealing.dek,
        Some(Listing {
            manifest: &listing,
            name: &name,
        }),
        &|| false,
    )
    .unwrap();

    assert_eq!(
        done.shortfall,
        Some(PackShortfall {
            listed: 0,
            found: 3
        })
    );
    assert_eq!(done.stored, 3);
}

/// Scenario: a pack whose rides, length and name all match the manifest's
/// listing of it.
///
/// Expected behaviour: no shortfall is reported.
#[test]
fn a_pack_matching_its_listing_reports_no_shortfall() {
    let dir = tempfile::tempdir().unwrap();
    let (sealing, _) = sealed_library(dir.path());
    let bytes = pack_bytes(dir.path(), &sealing, "2023-11");
    let listing = listing_of(dir.path(), &sealing);
    let name = pack_name(&sealing.key_id, "2023-11".parse().unwrap());
    let target = engine();

    let done = import_pack_until(
        &target.db,
        &bytes,
        &sealing.dek,
        Some(Listing {
            manifest: &listing,
            name: &name,
        }),
        &|| false,
    )
    .unwrap();

    assert_eq!(done.shortfall, None);
    assert_eq!(done.stored, 3);
}

/// Scenario: a carrier holds this library's two packs and another library's
/// pack, and no manifest.
///
/// Expected behaviour: the offer names this library's packs by the month in
/// their names, newest first, with the lengths the carrier lists, and counts
/// no rides, since the manifest is what gives them.
#[test]
fn packs_listed_without_their_manifest_are_offered_by_the_month_in_their_name() {
    let key = [9u8; KEY_ID_LEN];
    let listed = vec![
        ListedObject {
            name: pack_name(&key, "2023-10".parse().unwrap()),
            bytes: 999.0,
        },
        ListedObject {
            name: pack_name(&[1u8; KEY_ID_LEN], "2023-10".parse().unwrap()),
            bytes: 999.0,
        },
        ListedObject {
            name: pack_name(&[1u8; KEY_ID_LEN], "2023-11".parse().unwrap()),
            bytes: 100.0,
        },
        ListedObject {
            name: pack_name(&[1u8; KEY_ID_LEN], "2023-12".parse().unwrap()),
            bytes: 50.0,
        },
        ListedObject {
            name: manifest_name(&[1u8; KEY_ID_LEN]),
            bytes: 7.0,
        },
    ];

    let offer = pack_offer_from_listing(&listed, &[1u8; KEY_ID_LEN]);

    let months: Vec<&str> = offer.packs.iter().map(|pack| pack.month.as_str()).collect();
    assert_eq!(months, ["2023-12", "2023-11", "2023-10"]);
    assert_eq!(offer.packs[0].bytes, 50.0);
    assert_eq!(offer.rides, 0);
    assert_eq!(offer.bytes, 1149.0);
    assert!(offer.activity.is_none());
}

/// Scenario: the app goes to the background while a pack restore is inside one
/// ride's write, on iOS where a transaction open at suspension ends in a
/// termination.
///
/// Expected behaviour: the suspension is not quiet until that write ends, and
/// the next ride waits for the resume before it writes.
#[test]
fn a_pack_restore_is_held_by_the_suspension_inside_each_rides_write() {
    use crate::persistence::suspension::{
        entered_background, is_suspended, prepare_for_suspension, resume_after_suspension,
    };
    use std::sync::mpsc;
    use std::time::Duration;

    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::tempdir().unwrap();
    let (sealing, _) = sealed_library(dir.path());
    let bytes = pack_bytes(dir.path(), &sealing, "2023-11");
    let path = dir.path().join("target.db");
    let target = crate::persistence::PersistentEngine::new(path.to_str().unwrap()).unwrap();
    drop(target);
    let (entered_tx, entered_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel::<()>();
    let (done_tx, done_rx) = mpsc::channel();
    let restore_path = path.clone();
    let dek = sealing.dek.clone();
    let restore = crate::threads::spawn_named("veloq-test-rst", move || {
        let conn =
            crate::persistence::seal::pack_run::open_run_connection(restore_path.to_str().unwrap())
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
        let done = store_pack_until(&conn, &bytes, &dek, &stop).unwrap();
        done_tx.send(done.stored).unwrap();
    });
    entered_rx.recv_timeout(Duration::from_secs(10)).unwrap();

    entered_background();
    let (quiet_tx, quiet_rx) = mpsc::channel();
    let suspender = crate::threads::spawn_named("veloq-test-susp", move || {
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
    assert!(is_suspended());
    assert!(
        done_rx.recv_timeout(Duration::from_millis(300)).is_err(),
        "the next ride waits for the resume"
    );

    resume_after_suspension();
    assert_eq!(done_rx.recv_timeout(Duration::from_secs(10)), Ok(3));
    restore.join().unwrap();
}
