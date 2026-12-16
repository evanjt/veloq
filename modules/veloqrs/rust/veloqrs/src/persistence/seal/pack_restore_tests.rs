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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_pack_leaves_a_signature_and_a_map_line_for_every_ride_it_stored() {
    let dir = tempfile::tempdir().unwrap();
    let (sealing, _) = sealed_library(dir.path());
    let bytes = pack_bytes(dir.path(), &sealing, "2023-11");
    let target = engine();

    import_pack(&target.db, &bytes, &sealing.dek).unwrap();

    let tracked = count(&target, "gps_tracks");
    assert!(tracked > 0);
    assert_eq!(count(&target, "signatures"), tracked);
    assert_eq!(count(&target, "activity_lines"), tracked);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_pack_leaves_a_metrics_row_for_every_ride_it_stored() {
    let dir = tempfile::tempdir().unwrap();
    let source = engine();
    seed_synced_ride(&source, "i100", SYNC_A);
    source
        .db
        .execute(
            "UPDATE activity_bodies SET raw = ?1 WHERE activity_id = 'i100'",
            [r#"{"id":"i100","type":"Ride","name":"Lake loop","distance":42100.5,"moving_time":5400,"average_heartrate":141}"#],
        )
        .unwrap();
    let sealing = cheap_sealing(b"1234");
    run_pack_backup(&source.db, dir.path(), &sealing, &mut Counter(40), &|| None).unwrap();
    let bytes = pack_bytes(dir.path(), &sealing, "2023-11");
    let target = engine();

    import_pack(&target.db, &bytes, &sealing.dek).unwrap();

    let row: (String, f64, i64, Option<i64>) = target
        .db
        .query_row(
            "SELECT name, distance, moving_time, avg_hr FROM activity_metrics WHERE activity_id = 'i100'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .unwrap();
    assert_eq!(row, ("Lake loop".to_string(), 42100.5, 5400, Some(141)));
    assert!(target.activity_bodies_without_metrics().unwrap().is_empty());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_pack_rebuilds_the_tables_built_from_the_strength_sets_it_stored() {
    let dir = tempfile::tempdir().unwrap();
    let source = engine();
    seed_synced_ride(&source, "i100", SYNC_A);
    source
        .db
        .execute(
            "UPDATE activity_bodies SET raw = ?1 WHERE activity_id = 'i100'",
            [r#"{"id":"i100","type":"WeightTraining","name":"Press day"}"#],
        )
        .unwrap();
    crate::persistence::fitness::fill_missing_metrics(&source.db).unwrap();
    let sets: Vec<_> = (0..2)
        .map(|order| crate::fit::FitExerciseSet {
            set_order: order,
            exercise_category: 5 + order as u16,
            exercise_name: Some(1),
            set_type: 0,
            repetitions: Some(8),
            weight_kg: Some(40.0),
            duration_secs: None,
            start_time: None,
            corrected_from: None,
        })
        .collect();
    source.store_exercise_sets("i100", &sets).unwrap();
    let derived = [
        "exercise_usage",
        "strength_signatures",
        "exercise_followers",
    ];
    for table in derived {
        assert!(count(&source, table) > 0, "{table} is built from the sets");
    }
    let sealing = cheap_sealing(b"1234");
    run_pack_backup(&source.db, dir.path(), &sealing, &mut Counter(40), &|| None).unwrap();
    let bytes = pack_bytes(dir.path(), &sealing, "2023-11");
    let target = engine();

    import_pack(&target.db, &bytes, &sealing.dek).unwrap();

    for table in derived {
        let rows = |e: &PersistentEngine| -> Vec<Vec<String>> {
            let mut statement =
                e.db.prepare(&format!("SELECT * FROM {table} ORDER BY 1, 2, 3"))
                    .unwrap();
            let width = statement.column_count();
            statement
                .query_map([], |r| {
                    (0..width)
                        .map(|i| Ok(format!("{:?}", r.get::<_, rusqlite::types::Value>(i)?)))
                        .collect()
                })
                .unwrap()
                .collect::<Result<_, _>>()
                .unwrap()
        };
        assert_eq!(rows(&target), rows(&source), "{table}");
    }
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
    run_pack_backup(&source.db, dir.path(), &sealing, &mut Counter(40), &|| None).unwrap();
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

/// Scenario: a ride holds a GPX file beside its FIT original, is sealed, and a
/// fresh library restores it from the pack.
///
/// Expected behaviour: the restored extra is the same bytes with format `gpx`.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_gpx_extra_restores_as_gpx() {
    use crate::persistence::originals::{extra_files_of, keep_fuller, original_of};
    let dir = tempfile::tempdir().unwrap();
    let source = engine();
    let fit = seed_imported_ride(&source, "src-file-aa");
    let gpx = b"<gpx><trk/></gpx>".to_vec();
    keep_fuller(
        &source.db,
        "src-file-aa",
        crate::persistence::SourceKind::Files,
        "gpx",
        &gpx,
        2,
    )
    .unwrap();
    let sealing = cheap_sealing(b"1234");
    run_pack_backup(&source.db, dir.path(), &sealing, &mut Counter(40), &|| None).unwrap();
    let target = engine();

    import_pack(
        &target.db,
        &pack_bytes(dir.path(), &sealing, "2023-11"),
        &sealing.dek,
    )
    .unwrap();

    assert_eq!(original_of(&target.db, "src-file-aa").unwrap(), Some(fit));
    assert_eq!(
        extra_files_of(&target.db, "src-file-aa").unwrap(),
        vec![("gpx".to_string(), gpx)]
    );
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
    run_pack_backup(&source.db, dir.path(), &sealing, &mut Counter(40), &|| None).unwrap();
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

/// Scenario: a ride keeps a health-store session as its original, and a ride
/// keeps an original of a format no pack entry names. Both are sealed and
/// restored into a fresh library.
///
/// Expected behaviour: the health original is packed as `original.health.json`
/// holding the kept bytes and restored under format `health` with the same
/// digest; the unnamed format is packed with no `original.fit` and is never
/// restored as a FIT.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_health_original_has_its_own_entry_and_an_unnamed_format_has_none() {
    use crate::persistence::originals::original_of;
    use crate::persistence::seal::ride_bytes::packed_entries;
    let dir = tempfile::tempdir().unwrap();
    let source = engine();
    seed_imported_ride(&source, "src-file-aa");
    seed_imported_ride(&source, "src-file-bb");
    let session = br#"{"recordId":"r1","kind":"Running","startUnix":1700000000}"#;
    keep_original(
        &source.db,
        "src-file-aa",
        crate::persistence::SourceKind::HealthConnect,
        "health",
        session,
        1_700_000_001,
    )
    .unwrap();
    keep_original(
        &source.db,
        "src-file-bb",
        crate::persistence::SourceKind::Files,
        "xyz",
        b"not a fit",
        1_700_000_002,
    )
    .unwrap();

    let health = packed_entries(&source.db, "src-file-aa").unwrap();
    assert!(
        health
            .iter()
            .any(|(kind, bytes)| kind.file_name() == "original.health.json" && bytes == session)
    );
    assert!(
        health
            .iter()
            .all(|(kind, _)| *kind != EntryKind::OriginalFit)
    );
    let unnamed = packed_entries(&source.db, "src-file-bb").unwrap();
    assert!(
        unnamed
            .iter()
            .all(|(kind, _)| kind.original_format().is_none())
    );

    let sealing = cheap_sealing(b"1234");
    run_pack_backup(&source.db, dir.path(), &sealing, &mut Counter(40), &|| None).unwrap();
    let target = engine();
    import_pack(
        &target.db,
        &pack_bytes(dir.path(), &sealing, "2023-11"),
        &sealing.dek,
    )
    .unwrap();

    let format_of = |key: &str| -> Option<String> {
        target
            .db
            .query_row(
                "SELECT format FROM ride_originals WHERE activity_id = ?1",
                [key],
                |r| r.get(0),
            )
            .ok()
    };
    assert_eq!(format_of("src-file-aa").as_deref(), Some("health"));
    assert_eq!(format_of("src-file-bb"), None);
    assert_eq!(
        original_of(&target.db, "src-file-aa").unwrap().as_deref(),
        Some(session.as_slice())
    );
}

/// Scenario: a phone recording saved before its FIT was kept as the ride's
/// original has no original, and a pack run seals the ride.
///
/// Expected behaviour: the pack carries the recording's FIT as the ride's
/// original, and a restore holds it.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_pack_run_keeps_a_recordings_fit_as_the_rides_original() {
    use crate::persistence::originals::original_of;
    let dir = tempfile::tempdir().unwrap();
    let files = tempfile::tempdir().unwrap();
    // Outside a `recordings` directory, so the path stands as stored whatever
    // documents directory the process holds.
    let fit_path = files.path().join("rec-1.fit");
    let fit = crate::fit::synthetic::outdoor_ride().to_fit();
    std::fs::write(&fit_path, &fit).unwrap();
    let source = engine();
    seed_imported_ride(&source, "rec-ride");
    source
        .db
        .execute(
            "DELETE FROM ride_originals WHERE activity_id = 'rec-ride'",
            [],
        )
        .unwrap();
    source
        .db
        .execute(
            "INSERT INTO recordings (id, kind, fit_path, activity_type, name, start_time,
                 duration_seconds, distance_meters, created_at, engine_activity_id)
             VALUES ('rec-1', 'fit', ?1, 'Ride', 'Dawn loop', 1700000000000, 60, 100,
                 1700000000000, 'rec-ride')",
            [fit_path.to_string_lossy().as_ref()],
        )
        .unwrap();
    source
        .db
        .execute(
            "INSERT INTO ride_uploads (activity_id, target, account_ref, state, linked)
             VALUES ('rec-ride', 'intervals', '', 'pending', 1)",
            [],
        )
        .unwrap();
    let sealing = cheap_sealing(b"1234");
    run_pack_backup(&source.db, dir.path(), &sealing, &mut Counter(40), &|| None).unwrap();
    let target = engine();

    import_pack(
        &target.db,
        &pack_bytes(dir.path(), &sealing, "2023-11"),
        &sealing.dek,
    )
    .unwrap();

    let kept = original_of(&target.db, "rec-ride").unwrap();
    assert_eq!(kept.as_deref(), Some(fit.as_slice()));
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
fn a_restored_library_with_no_account_gets_its_curves_and_fitness_back() {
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
    run_pack_backup(&source.db, dir.path(), &sealing, &mut Counter(40), &|| None).unwrap();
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
            "SELECT COUNT(*) FROM wellness WHERE source = 'veloq' AND ctl > 0",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert!(fitted_days > 0, "the fitness the ride's load builds");

    let curves = count(&target, "activity_curves");
    import_pack(&target.db, &bytes, &sealing.dek).unwrap();
    assert_eq!(
        count(&target, "activity_curves"),
        curves,
        "a second restore folds nothing more"
    );
}

/// A pack ride holding the rows and original of an imported ride, as a build
/// that kept its original under `source` wrote it.
fn pack_ride_kept_as(source: &str) -> PackRide {
    let library = engine();
    seed_imported_ride(&library, "src-file-aa");
    let entries = super::super::ride_bytes::packed_entries(&library.db, "src-file-aa").unwrap();
    PackRide {
        key: "src-file-aa".to_string(),
        source: source.to_string(),
        start: "2023-11-14".to_string(),
        kept_at: Some(10),
        entries: entries
            .into_iter()
            .map(|(kind, bytes)| super::super::pack::RideEntry { kind, bytes })
            .collect(),
    }
}

fn original_source(engine: &PersistentEngine, key: &str) -> Option<String> {
    use rusqlite::OptionalExtension;
    engine
        .db
        .query_row(
            "SELECT source FROM ride_originals WHERE activity_id = ?1",
            [key],
            |row| row.get(0),
        )
        .optional()
        .unwrap()
}

/// Scenario: packs written before every table spelled a source one way carry
/// an original kept under `file` or `recording`.
///
/// Expected behaviour: the restored original is kept under `files` or `phone`.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_original_packed_under_an_older_word_is_kept_under_its_kind() {
    for (packed, kept) in [("file", "files"), ("recording", "phone")] {
        let target = engine();

        assert!(store_ride(&target.db, &pack_ride_kept_as(packed)).unwrap());

        assert_eq!(
            original_source(&target, "src-file-aa").as_deref(),
            Some(kept)
        );
    }
}

/// Scenario: a pack carries an original kept under a source this build does
/// not know.
///
/// Expected behaviour: the ride is refused naming the word, and nothing of it
/// is written.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_original_from_a_source_this_build_does_not_know_refuses_the_ride() {
    let target = engine();

    let refused = store_ride(&target.db, &pack_ride_kept_as("sundial")).unwrap_err();

    assert!(refused.contains("sundial"), "{refused}");
    assert_eq!(count(&target, "activities"), 0);
    assert_eq!(count(&target, "ride_originals"), 0);
}

/// Scenario: a pack sealed before rides named the source of each part.
///
/// Expected behaviour: its rides restore, each part a ride holds is named by
/// the rules the upgrade uses, and a ride that holds none has no row.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_ride_packed_before_its_parts_were_named_has_them_named_by_the_restore() {
    use crate::persistence::Origin;
    use crate::persistence::ride_parts::{Part, origins_of};
    let dir = tempfile::tempdir().unwrap();
    let (sealing, _) = sealed_library(dir.path());
    let bytes = pack_bytes(dir.path(), &sealing, "2023-11");
    let target = engine();

    import_pack(&target.db, &bytes, &sealing.dek).unwrap();

    let named = |key: &str| -> Vec<(Part, Origin)> {
        origins_of(&target.db, key)
            .unwrap()
            .into_iter()
            .map(|stamped| (stamped.part, stamped.origin))
            .collect()
    };
    for key in ["i100", "i101"] {
        assert_eq!(
            named(key),
            [Part::Track, Part::Series, Part::Laps, Part::ServerFigures]
                .map(|part| (part, Origin::INTERVALS)),
            "{key}"
        );
    }
    assert_eq!(named("src-file-aa"), []);
}
