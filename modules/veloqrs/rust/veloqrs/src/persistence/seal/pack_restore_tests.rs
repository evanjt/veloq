//! Scenario: a library is sealed into packs, and a fresh library restores from
//! them, once and then again after an interruption.
//!
//! Expected behaviour: the manifest gives the ride count and size, newest month
//! first; a pack stores the rides the library lacks and only those; a second
//! run stores nothing; a restored intervals.icu ride is not owed by a census
//! pull of the same version and is owed when its version moved; a kept original
//! comes back; a pack under another key is refused with nothing written.

use std::path::Path;

use super::super::pack::{manifest_name, pack_name};
use super::super::ride_bytes::tests::{census_owed, engine, seed_imported_ride, seed_synced_ride};
use super::super::tests::{Counter, cheap_sealing};
use super::super::{Dek, Sealing, pack_run::run_pack_backup};
use super::*;
use crate::net::types::ActivityCensusEntry;
use crate::persistence::PersistentEngine;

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
    let run = run_pack_backup(&source.db, dir, &sealing, &mut Counter(40), &|| None).unwrap();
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
        .map(|pack| {
            std::fs::metadata(dir.path().join(&pack.name))
                .unwrap()
                .len()
        })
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
            refused: 0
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
            refused: 0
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
            refused: 0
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
    let mut ride = crate::fit_synthetic::outdoor_ride();
    ride.thresholds = Some(crate::fit_synthetic::Thresholds {
        ftp: Some(240),
        threshold_hr: Some(171),
        ..crate::fit_synthetic::Thresholds::default()
    });
    keep_original(
        &source.db,
        "src-file-aa",
        "import",
        "fit",
        &ride.to_fit(),
        10,
    )
    .unwrap();
    let sealing = cheap_sealing(b"1234");
    run_pack_backup(&source.db, dir.path(), &sealing, &mut Counter(40), &|| None).unwrap();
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
    let mut indoor = crate::fit_synthetic::indoor_ride();
    indoor.thresholds = Some(crate::fit_synthetic::Thresholds {
        ftp: Some(250),
        ..Default::default()
    });
    let first = indoor.to_fit();
    let second = crate::fit_synthetic::outdoor_ride().to_fit();
    keep_fuller(&source.db, "src-file-aa", "import", "fit", &first, 1).unwrap();
    keep_fuller(&source.db, "src-file-aa", "garmin", "fit", &second, 2).unwrap();
    let sealing = cheap_sealing(b"1234");
    run_pack_backup(&source.db, dir.path(), &sealing, &mut Counter(40), &|| None).unwrap();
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
