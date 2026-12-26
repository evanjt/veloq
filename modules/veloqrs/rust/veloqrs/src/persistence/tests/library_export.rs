//! Scenario: the athlete exports the whole library, decrypted as open files or
//! encrypted as the sealed objects a backup carrier holds.
//!
//! Expected behaviour: the decrypted index lists every ride with what it
//! carries, every ride with samples has a FIT file whether or not an original
//! is kept, a kept original is carried byte for byte, nothing the library keeps
//! private or can recompute is in the file, a start date keeps only the rides
//! from then on, and a second write names the same entries. The encrypted form
//! holds the sealed record, one sealed pack per month and the manifest, all
//! stored, and nothing plain; without a backup key it is refused before a byte
//! is written.

use std::collections::BTreeSet;
use std::io::Read;

use rusqlite::{Connection, params};

use crate::persistence::PersistentEngine;
use crate::persistence::export::BulkExportProgress;
use crate::persistence::library_export::{
    LibraryExportForm, LibraryExportOptions, RideNarrowing, estimate_library_export,
    write_library_export, write_library_export_narrowed,
};
use crate::persistence::originals::{keep_fuller, keep_original};
use crate::persistence::seal::Sealing;
use crate::persistence::tables::{TableClass, declared_tables};

const SYNCED: &str = "i-1001";
const IMPORTED: &str = "file-1";
const SYNCED_START: i64 = 1_699_950_000;
const IMPORTED_START: i64 = 1_700_050_000;
const CERTIFICATE: &[u8] = b"CERTIFICATE-SENTINEL-5f3a9c0e1b";

pub(crate) fn fit_file() -> Vec<u8> {
    (0..4000u32).map(|i| (i % 251) as u8).collect()
}

fn seed_ride(db: &Connection, key: &str, intervals_id: Option<&str>, start: i64) {
    db.execute(
        "INSERT INTO activities
            (id, sport_type, min_lat, max_lat, min_lng, max_lng,
             created_at, start_date, name, distance_meters, duration_secs)
         VALUES (?1, 'Ride', 46.2, 46.3, 7.3, 7.4, ?2, ?2, 'Lake loop', 42100.5, 5400)",
        params![key, start],
    )
    .unwrap();
    db.execute(
        "INSERT INTO activity_bodies (activity_id, date, raw)
         VALUES (?1, ?2, '{\"type\":\"Ride\"}')",
        params![key, start],
    )
    .unwrap();
    if let Some(intervals_id) = intervals_id {
        crate::persistence::ride_sources::link_intervals(db, key, intervals_id, start).unwrap();
    }
}

fn seed_detail(db: &Connection, key: &str) {
    let points: Vec<tracematch::GpsPoint> = (0..30)
        .map(|i| tracematch::GpsPoint::new(46.2 + f64::from(i) * 0.001, 7.35))
        .collect();
    db.execute(
        "INSERT INTO gps_tracks
            (activity_id, track_data, point_count, elevation_source,
             elevation_settled_version, elevation_state, elevation_attempts)
         VALUES (?1, ?2, 30, 2, 'v7', 1, 0)",
        params![key, crate::persistence::codec::encode_polyline(&points)],
    )
    .unwrap();
    let samples: Vec<Option<f64>> = (0..30).map(|i| Some(100.0 + f64::from(i))).collect();
    db.execute(
        "INSERT INTO activity_streams (activity_id, kind, data, sample_count)
         VALUES (?1, 'heartrate', ?2, 30)",
        params![key, crate::persistence::codec::encode_series(&samples, 1.0)],
    )
    .unwrap();
    db.execute(
        "INSERT INTO interval_bodies (activity_id, raw) VALUES (?1, '[{\"type\":\"WORK\"}]')",
        params![key],
    )
    .unwrap();
    db.execute(
        "INSERT INTO activity_census
            (athlete_id, intervals_id, start_date_local, created, icu_sync_date,
             fetched_sync_date, has_latlng, has_series)
         VALUES ('i-athlete', ?1, '2023-11-14T09:00:00', '2023-11-14T10:00:00',
                 '2023-11-14T11:00:00', '2023-11-14T11:00:00', 1, 1)",
        params![key],
    )
    .unwrap();
}

/// A library with a synced ride holding every kind of row, an imported ride
/// with its original, a named pinned section, two wellness days and a linked
/// device with its certificate.
pub(crate) fn seeded() -> PersistentEngine {
    let mut engine = PersistentEngine::in_memory().unwrap();
    seed_ride(&engine.db, SYNCED, Some(SYNCED), SYNCED_START);
    seed_detail(&engine.db, SYNCED);
    seed_ride(&engine.db, IMPORTED, None, IMPORTED_START);
    keep_original(
        &engine.db,
        IMPORTED,
        crate::persistence::SourceKind::Files,
        "fit",
        &fit_file(),
        1,
    )
    .unwrap();

    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                distance_meters, is_user_defined, version, created_at,
                bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
             VALUES ('sec-1', 'custom', NULL, 'Ride', '[]', 400.0, 1, 1,
                '2026-01-01T00:00:00Z', 46.0, 46.1, 7.0, 7.1)",
            [],
        )
        .unwrap();
    engine
        .set_section_name("sec-1", Some("Hill repeat"))
        .unwrap();
    engine
        .db
        .execute(
            "INSERT OR IGNORE INTO section_pins (section_id, version) VALUES ('sec-1', 1)",
            [],
        )
        .unwrap();

    for day in ["2026-03-01", "2026-03-02"] {
        engine
            .db
            .execute(
                "INSERT INTO wellness_intervals (date, ctl) VALUES (?1, 42.0)",
                [day],
            )
            .unwrap();
    }

    crate::persistence::linked_devices::add(&engine.db, "Laptop", "ab:cd:ef", None, 1).unwrap();
    engine
        .db
        .execute(
            "INSERT INTO remote_identity (id, certificate) VALUES (1, ?1)",
            [CERTIFICATE],
        )
        .unwrap();
    engine
}

pub(crate) fn export(
    engine: &PersistentEngine,
    dir: &std::path::Path,
    name: &str,
    options: LibraryExportOptions,
) -> std::path::PathBuf {
    let path = dir.join(name);
    write_library_export(
        &engine.db,
        path.to_str().unwrap(),
        options,
        None,
        &BulkExportProgress::default(),
    )
    .unwrap();
    path
}

pub(crate) fn all() -> LibraryExportOptions {
    LibraryExportOptions {
        since: None,
        until: None,
        form: LibraryExportForm::Decrypted,
    }
}

fn names(path: &std::path::Path) -> Vec<String> {
    let mut archive = zip::ZipArchive::new(std::fs::File::open(path).unwrap()).unwrap();
    (0..archive.len())
        .map(|i| archive.by_index_raw(i).unwrap().name().unwrap().to_string())
        .collect()
}

pub(super) fn read(path: &std::path::Path, entry: &str) -> Vec<u8> {
    let mut archive = zip::ZipArchive::new(std::fs::File::open(path).unwrap()).unwrap();
    let mut out = Vec::new();
    archive
        .by_name(entry)
        .unwrap_or_else(|e| panic!("{entry}: {e}"))
        .read_to_end(&mut out)
        .unwrap();
    out
}

fn index(path: &std::path::Path) -> serde_json::Value {
    serde_json::from_slice(&read(path, "library.json")).unwrap()
}

fn rides_in(index: &serde_json::Value) -> Vec<(String, Vec<String>)> {
    index["rides"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| {
            (
                r["key"].as_str().unwrap().to_string(),
                r["kinds"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|k| k.as_str().unwrap().to_string())
                    .collect(),
            )
        })
        .collect()
}

#[test]
fn the_index_lists_every_ride_and_each_entry_is_there() {
    let dir = tempfile::tempdir().unwrap();
    let path = export(&seeded(), dir.path(), "all.zip", all());

    let index = index(&path);
    assert_eq!(index["format"], 1);
    let mut rides = rides_in(&index);
    rides.sort();
    assert_eq!(
        rides,
        vec![
            (
                IMPORTED.to_string(),
                vec!["original.fit".into(), "streams.bin".into()]
            ),
            (SYNCED.to_string(), vec!["streams.bin".into()]),
        ]
    );
    let entries = names(&path);
    for entry in [
        "library.json",
        "record.json",
        "tables/wellness_intervals.jsonl",
        &format!("rides/{SYNCED}/streams.bin"),
        &format!("rides/{IMPORTED}/streams.bin"),
        &format!("rides/{IMPORTED}/original.fit"),
    ] {
        assert!(entries.contains(&entry.to_string()), "missing {entry}");
    }
    assert!(!entries.contains(&format!("rides/{SYNCED}/original.fit")));
}

#[test]
fn the_original_is_the_file_that_was_kept() {
    let dir = tempfile::tempdir().unwrap();
    let path = export(&seeded(), dir.path(), "all.zip", all());

    assert_eq!(
        read(&path, &format!("rides/{IMPORTED}/original.fit")),
        fit_file()
    );
}

#[test]
fn the_original_is_copied_from_the_stored_body_not_compressed_again() {
    let engine = seeded();
    let stored: Vec<u8> = engine
        .db
        .query_row(
            "SELECT body FROM ride_originals WHERE activity_id = ?1",
            [IMPORTED],
            |r| r.get(0),
        )
        .unwrap();
    let dir = tempfile::tempdir().unwrap();
    let path = export(&engine, dir.path(), "all.zip", all());

    let mut archive = zip::ZipArchive::new(std::fs::File::open(&path).unwrap()).unwrap();
    let entry = archive
        .by_name(&format!("rides/{IMPORTED}/original.fit"))
        .unwrap();
    assert_eq!(entry.compression(), zip::CompressionMethod::Deflated);
    assert_eq!(entry.compressed_size(), stored.len() as u64);
}

#[test]
fn the_record_carries_the_pin_and_the_table_file_its_two_rows() {
    let dir = tempfile::tempdir().unwrap();
    let path = export(&seeded(), dir.path(), "all.zip", all());

    let record: serde_json::Value = serde_json::from_slice(&read(&path, "record.json")).unwrap();
    let pinned = record["entries"]
        .as_array()
        .unwrap()
        .iter()
        .any(|row| row["table"] == "section_pins" && row["values"]["section_id"] == "sec-1");
    assert!(pinned, "the pin is in the record");
    let named = record["entries"]
        .as_array()
        .unwrap()
        .iter()
        .any(|row| row["values"].to_string().contains("Hill repeat"));
    assert!(named, "the section's name is in the record");
    let wellness = read(&path, "tables/wellness_intervals.jsonl");
    assert_eq!(String::from_utf8(wellness).unwrap().lines().count(), 2);
}

/// Scenario: the athlete relabelled two sets of a watch session before a plain
/// export.
///
/// Expected behaviour: `record.json` holds both corrections with what the
/// watch wrote and when the athlete chose, and no table file repeats them.
#[test]
fn the_record_carries_exercise_corrections_and_no_table_file_does() {
    let dir = tempfile::tempdir().unwrap();
    let engine = seeded();
    let sets: Vec<crate::fit::FitExerciseSet> = (0..3)
        .map(|order| crate::fit::FitExerciseSet {
            set_order: order,
            exercise_category: 23,
            exercise_name: Some(2),
            set_type: 0,
            repetitions: Some(8),
            weight_kg: Some(40.0),
            duration_secs: None,
            start_time: None,
            corrected_from: None,
            side: None,
        })
        .collect();
    engine.store_exercise_sets(SYNCED, &sets).unwrap();
    crate::persistence::exercise_corrections::correct(&engine.db, SYNCED, &[0, 2], 28, Some(3))
        .unwrap();
    let path = export(&engine, dir.path(), "corrections.zip", all());

    let record: serde_json::Value = serde_json::from_slice(&read(&path, "record.json")).unwrap();
    let rows: Vec<&serde_json::Value> = record["entries"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|row| row["table"] == "exercise_set_corrections")
        .collect();
    assert_eq!(rows.len(), 2);
    for row in &rows {
        let values = &row["values"];
        assert_eq!(values["activity_id"], SYNCED);
        assert_eq!(values["from_category"], 23);
        assert_eq!(values["from_name"], 2);
        assert_eq!(values["exercise_category"], 28);
        assert_eq!(values["exercise_name"], 3);
        assert!(values["corrected_at"].as_i64().unwrap() > 0);
    }
    assert!(!names(&path).contains(&"tables/exercise_set_corrections.jsonl".to_string()));
}

#[test]
fn the_private_and_recomputable_stay_out_and_the_certificate_is_nowhere() {
    let dir = tempfile::tempdir().unwrap();
    let path = export(&seeded(), dir.path(), "all.zip", all());

    let left_out: BTreeSet<&str> = declared_tables()
        .iter()
        .filter(|t| {
            matches!(
                t.class,
                TableClass::Derived | TableClass::Identity | TableClass::Meta | TableClass::Device
            ) && t.name != "ride_originals"
        })
        .map(|t| t.name)
        .collect();
    for entry in names(&path) {
        if let Some(table) = entry
            .strip_prefix("tables/")
            .and_then(|e| e.split('.').next())
        {
            assert!(
                !left_out.contains(table),
                "{entry} is a table the export leaves out"
            );
        }
    }
    let mut archive = zip::ZipArchive::new(std::fs::File::open(&path).unwrap()).unwrap();
    for index in 0..archive.len() {
        let mut bytes = Vec::new();
        archive
            .by_index(index)
            .unwrap()
            .read_to_end(&mut bytes)
            .unwrap();
        assert!(
            !bytes.windows(CERTIFICATE.len()).any(|w| w == CERTIFICATE),
            "the certificate is in entry {index}"
        );
    }
}

#[test]
fn a_start_date_keeps_the_rides_from_then_on_and_the_record_whole() {
    let dir = tempfile::tempdir().unwrap();
    let options = LibraryExportOptions {
        since: Some(1_700_000_000.0),
        until: None,
        form: LibraryExportForm::Decrypted,
    };
    let path = export(&seeded(), dir.path(), "since.zip", options);

    let rides = rides_in(&index(&path));
    assert_eq!(rides.len(), 1);
    assert_eq!(rides[0].0, IMPORTED);
    let entries = names(&path);
    assert!(
        !entries
            .iter()
            .any(|e| e.starts_with(&format!("rides/{SYNCED}/")))
    );
    assert!(entries.contains(&format!("rides/{IMPORTED}/streams.bin")));
    assert!(entries.contains(&"tables/wellness_intervals.jsonl".to_string()));
    assert!(entries.contains(&"record.json".to_string()));
}

/// Scenario: a period that ended before the newest ride.
/// Expected behaviour: both archive forms keep the rides up to its last moment and drop later
/// ones, with the record whole.
#[test]
fn an_end_date_keeps_the_rides_up_to_then_and_the_record_whole() {
    let dir = tempfile::tempdir().unwrap();
    let engine = seeded();
    let path = export(
        &engine,
        dir.path(),
        "until.zip",
        LibraryExportOptions {
            since: None,
            until: Some(1_700_000_000.0),
            form: LibraryExportForm::Decrypted,
        },
    );
    let rides = rides_in(&index(&path));
    assert_eq!(rides.len(), 1);
    assert_eq!(rides[0].0, SYNCED);
    let entries = names(&path);
    assert!(
        !entries
            .iter()
            .any(|e| e.starts_with(&format!("rides/{IMPORTED}/")))
    );
    assert!(entries.contains(&"record.json".to_string()));

    let sealed = dir.path().join("until.sealed.zip");
    let result = write_library_export(
        &engine.db,
        sealed.to_str().unwrap(),
        LibraryExportOptions {
            since: None,
            until: Some(1_700_000_000.0),
            form: LibraryExportForm::Encrypted,
        },
        Some(&sealing()),
        &BulkExportProgress::default(),
    )
    .unwrap();
    assert_eq!(result.rides, 1);
}

#[test]
fn a_second_write_names_the_same_entries() {
    let dir = tempfile::tempdir().unwrap();
    let engine = seeded();
    let first = export(&engine, dir.path(), "a.zip", all());
    let second = export(&engine, dir.path(), "b.zip", all());

    assert_eq!(names(&first), names(&second));
}

#[test]
fn an_empty_library_writes_the_index_and_the_record_alone() {
    let dir = tempfile::tempdir().unwrap();
    let engine = PersistentEngine::in_memory().unwrap();
    let path = export(&engine, dir.path(), "empty.zip", all());

    let mut entries = names(&path);
    entries.sort();
    assert_eq!(entries, vec!["library.json", "record.json"]);
    assert!(rides_in(&index(&path)).is_empty());
}

#[test]
fn a_stop_asked_for_leaves_no_file() {
    let dir = tempfile::tempdir().unwrap();
    let engine = seeded();
    let path = dir.path().join("stopped.zip");
    let progress = BulkExportProgress::default();
    progress.cancel();

    let outcome = write_library_export(&engine.db, path.to_str().unwrap(), all(), None, &progress);

    assert_eq!(
        outcome.unwrap_err(),
        crate::persistence::export::JOB_CANCELLED
    );
    assert!(!path.exists());
}

/// Scenario: the volume fills while the writer is mid-library.
/// Expected behaviour: the guard's reason is the failure and no file stays.
#[test]
fn a_guard_that_stops_the_run_fails_it_with_its_reason_and_leaves_no_file() {
    let dir = tempfile::tempdir().unwrap();
    let engine = seeded();
    let path = dir.path().join("full.zip");
    let progress = BulkExportProgress::default();
    progress.set_guard(Box::new(|| Some("no room left".to_string())));

    let outcome = write_library_export(&engine.db, path.to_str().unwrap(), all(), None, &progress);

    assert_eq!(outcome.unwrap_err(), "no room left");
    assert!(!path.exists());
}

/// One row in `table`, with a placeholder in each column that must hold one.
fn placeholder_row(db: &Connection, table: &str) {
    let columns: Vec<(String, String)> = db
        .prepare(&format!(
            "SELECT name, type FROM pragma_table_info('{table}')
             WHERE (\"notnull\" = 1 AND dflt_value IS NULL) OR (pk > 0 AND type = 'TEXT')"
        ))
        .unwrap()
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .collect::<rusqlite::Result<_>>()
        .unwrap();
    let names: Vec<&str> = columns.iter().map(|(name, _)| name.as_str()).collect();
    let values: Vec<String> = columns
        .iter()
        .map(|(_, kind)| match kind.as_str() {
            "INTEGER" => "1".to_string(),
            "REAL" => "1.0".to_string(),
            "BLOB" => "X'00'".to_string(),
            _ => "'placeholder'".to_string(),
        })
        .collect();
    let sql = if names.is_empty() {
        format!("INSERT INTO {table} DEFAULT VALUES")
    } else {
        format!(
            "INSERT OR IGNORE INTO {table} ({}) VALUES ({})",
            names.join(", "),
            values.join(", ")
        )
    };
    let _ = db.execute(&sql, []);
}

/// Scenario: a table is added to the schema and declared in `tables.rs`.
/// Expected behaviour: the export carries it as a table file when it is a
/// library-wide mirror, and names no file for any other class.
#[test]
fn the_tables_written_are_the_ones_the_declaration_calls_library_wide_mirror() {
    let dir = tempfile::tempdir().unwrap();
    let engine = PersistentEngine::in_memory().unwrap();
    engine
        .db
        .execute_batch("PRAGMA foreign_keys = OFF")
        .unwrap();
    // The record's own tables carry their rows in `record.json`, which reads
    // them as the app wrote them and refuses a placeholder.
    for table in declared_tables()
        .iter()
        .filter(|t| t.class != TableClass::Record && t.record_part.is_none())
    {
        placeholder_row(&engine.db, table.name);
    }
    let path = export(&engine, dir.path(), "tables.zip", all());

    let written: BTreeSet<String> = names(&path)
        .iter()
        .filter_map(|e| e.strip_prefix("tables/"))
        .filter_map(|e| e.strip_suffix(".jsonl"))
        .map(str::to_string)
        .collect();
    let declared: BTreeSet<String> = declared_tables()
        .iter()
        .filter(|t| t.class == TableClass::Mirror)
        .filter(|t| {
            t.name != "activities"
                && !crate::persistence::library_export::ride_owns_rows(&engine.db, t.name).unwrap()
        })
        .map(|t| t.name.to_string())
        .collect();
    assert!(!declared.is_empty());
    let seeded_declared: BTreeSet<String> = declared
        .into_iter()
        .filter(|t| {
            engine
                .db
                .query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |r| {
                    r.get::<_, i64>(0)
                })
                .unwrap()
                > 0
        })
        .collect();
    assert_eq!(written, seeded_declared);
}

/// One row in each ride-keyed mirror table the ride's packed rows do not
/// carry, so a table added later with no export path is caught by the next test.
pub(super) fn seed_ride_tables(db: &Connection, key: &str) {
    db.execute(
        "INSERT INTO stream_bodies (activity_id, types, raw) VALUES (?1, 'heartrate,time', '{\"a\":1}')",
        [key],
    )
    .unwrap();
    db.execute(
        "INSERT INTO swim_lengths (activity_id, length_index, elapsed_secs, total_strokes)
         VALUES (?1, 0, 31.5, 18), (?1, 1, 33.0, 19)",
        [key],
    )
    .unwrap();
    db.execute(
        "INSERT INTO pool_swims (activity_id, pool_length_m) VALUES (?1, 25.0)",
        [key],
    )
    .unwrap();
    db.execute(
        "INSERT INTO exercise_sets (activity_id, set_order, exercise_category, set_type, repetitions, weight_kg)
         VALUES (?1, 0, 5, 1, 8, 60.0)",
        [key],
    )
    .unwrap();
}

fn lines(path: &std::path::Path, entry: &str) -> Vec<serde_json::Value> {
    read(path, entry)
        .split(|b| *b == b'\n')
        .filter(|l| !l.is_empty())
        .map(|l| serde_json::from_slice(l).unwrap())
        .collect()
}

/// Scenario: a swim, a strength session and a cached stream pull belong to a ride.
/// Expected behaviour: each ride-keyed mirror table the packed rows do not
/// carry is a table file under the ride, and the index names it.
#[test]
fn a_ride_keyed_mirror_table_the_pack_does_not_carry_is_written_under_the_ride() {
    let dir = tempfile::tempdir().unwrap();
    let engine = seeded();
    seed_ride_tables(&engine.db, SYNCED);
    let path = export(&engine, dir.path(), "all.zip", all());

    let lengths = lines(&path, &format!("rides/{SYNCED}/tables/swim_lengths.jsonl"));
    assert_eq!(lengths.len(), 2);
    assert_eq!(lengths[1]["total_strokes"], 19);
    let pool = lines(&path, &format!("rides/{SYNCED}/tables/pool_swims.jsonl"));
    assert_eq!(pool[0]["pool_length_m"], 25.0);
    let sets = lines(&path, &format!("rides/{SYNCED}/tables/exercise_sets.jsonl"));
    assert_eq!(sets[0]["weight_kg"], 60.0);
    let bodies = lines(&path, &format!("rides/{SYNCED}/tables/stream_bodies.jsonl"));
    assert_eq!(bodies[0]["types"], "heartrate,time");

    let (_, kinds) = rides_in(&index(&path))
        .into_iter()
        .find(|(k, _)| k == SYNCED)
        .unwrap();
    assert!(kinds.contains(&"tables/swim_lengths.jsonl".to_string()));
    let other = names(&path)
        .into_iter()
        .any(|n| n.starts_with(&format!("rides/{IMPORTED}/tables/")));
    assert!(!other, "a ride with no such rows gets no table files");
}

/// Scenario: a table keyed by `activity_id` is declared mirror.
/// Expected behaviour: it is packed in the ride's rows or written as a table
/// file; the set comes from the declaration with no list of exceptions.
#[test]
fn every_ride_keyed_mirror_table_is_packed_or_written() {
    let engine = PersistentEngine::in_memory().unwrap();
    let ride_keyed: BTreeSet<&str> = declared_tables()
        .iter()
        .filter(|t| t.class == TableClass::Mirror && t.name != "activities")
        .filter(|t| crate::persistence::library_export::ride_owns_rows(&engine.db, t.name).unwrap())
        .map(|t| t.name)
        .collect();
    let packed: BTreeSet<&str> = crate::persistence::seal::ride_bytes::PACKED_RIDE_TABLES
        .iter()
        .copied()
        .collect();
    let written: BTreeSet<&str> = crate::persistence::library_export::ride_tables(&engine.db)
        .unwrap()
        .into_iter()
        .collect();
    assert!(
        packed.is_subset(&ride_keyed),
        "{packed:?} names a table that is not ride-keyed mirror"
    );
    assert!(packed.is_disjoint(&written));
    let covered: BTreeSet<&str> = packed.union(&written).copied().collect();
    assert_eq!(covered, ride_keyed);
}

/// Scenario: a ride read from a file carries its device's serial number.
/// Expected behaviour: the plain export, which leaves identity tables out,
/// carries neither the serial nor the file time.
#[test]
fn the_device_serial_is_not_in_the_plain_export() {
    let dir = tempfile::tempdir().unwrap();
    let engine = seeded();
    engine
        .db
        .execute(
            "INSERT OR REPLACE INTO ride_identity (activity_id, device_serial, created_unix, start_local)
             VALUES (?1, 3987654321, 1700000123, 1700050000)",
            [IMPORTED],
        )
        .unwrap();
    let path = export(&engine, dir.path(), "all.zip", all());

    let rows = crate::persistence::seal::ride_bytes::unpack_rows(&read(
        &path,
        &format!("rides/{IMPORTED}/streams.bin"),
    ))
    .unwrap();
    assert_eq!(rows.identity, None);
}

/// 2023-11-14 08:20 and 2023-12-05 12:00 on the athlete's wall clock.
const NOVEMBER: i64 = 1_699_950_000;
const DECEMBER: i64 = 1_701_777_600;

/// Two files for one ride, each holding a field the other lacks.
fn two_complementary_files() -> (Vec<u8>, Vec<u8>) {
    let mut indoor = crate::fit::synthetic::indoor_ride();
    indoor.thresholds = Some(crate::fit::synthetic::Thresholds {
        ftp: Some(250),
        ..Default::default()
    });
    (
        indoor.to_fit(),
        crate::fit::synthetic::outdoor_ride().to_fit(),
    )
}

/// Scenario: a ride keeps two files that each hold a field the other lacks.
///
/// Expected behaviour: the archive carries the ride's original and the file
/// held beside it, each byte for byte, lists both, and its size estimate counts
/// the held file.
#[test]
fn a_file_held_beside_the_original_is_exported_and_estimated() {
    let dir = tempfile::tempdir().unwrap();
    let engine = sampled();
    let (first, second) = two_complementary_files();
    keep_fuller(
        &engine.db,
        "ride-a",
        crate::persistence::SourceKind::Files,
        "fit",
        &first,
        1,
    )
    .unwrap();
    let before = estimate_library_export(&engine.db, all(), &RideNarrowing::default())
        .unwrap()
        .bytes;
    keep_fuller(
        &engine.db,
        "ride-a",
        crate::persistence::SourceKind::Garmin,
        "fit",
        &second,
        2,
    )
    .unwrap();
    let after = estimate_library_export(&engine.db, all(), &RideNarrowing::default())
        .unwrap()
        .bytes;
    let path = export(&engine, dir.path(), "all.zip", all());

    assert_eq!(read(&path, "rides/ride-a/original.fit"), second);
    assert_eq!(read(&path, "rides/ride-a/original-1.fit"), first);
    let kinds = rides_in(&index(&path))
        .into_iter()
        .find(|(key, _)| key == "ride-a")
        .unwrap()
        .1;
    assert!(kinds.contains(&"original-1.fit".to_string()), "{kinds:?}");
    assert!(after > before, "{after} vs {before}");
}

/// A ride with `count` samples of position and heart rate, and no original.
fn seed_sampled_ride(db: &Connection, key: &str, start: i64, count: u32) {
    seed_ride(db, key, None, start);
    let points: Vec<tracematch::GpsPoint> = (0..count)
        .map(|i| tracematch::GpsPoint::new(46.2 + f64::from(i) * 0.001, 7.35))
        .collect();
    db.execute(
        "INSERT INTO gps_tracks
            (activity_id, track_data, point_count, elevation_source,
             elevation_settled_version, elevation_state, elevation_attempts)
         VALUES (?1, ?2, ?3, 2, 'v7', 1, 0)",
        params![
            key,
            crate::persistence::codec::serialize_track_points(&points),
            count
        ],
    )
    .unwrap();
    db.execute(
        "INSERT INTO time_streams (activity_id, times, point_count) VALUES (?1, ?2, ?3)",
        params![
            key,
            crate::persistence::codec::serialize(&(0..count).collect::<Vec<_>>()).unwrap(),
            count
        ],
    )
    .unwrap();
    let samples: Vec<Option<f64>> = (0..count).map(|i| Some(100.0 + f64::from(i))).collect();
    db.execute(
        "INSERT INTO activity_streams (activity_id, kind, data, sample_count)
         VALUES (?1, 'heartrate', ?2, ?3)",
        params![
            key,
            crate::persistence::codec::encode_series(&samples, 1.0),
            count
        ],
    )
    .unwrap();
}

/// Two rides in two months with samples, neither with an original.
pub(crate) fn sampled() -> PersistentEngine {
    let engine = PersistentEngine::in_memory().unwrap();
    seed_sampled_ride(&engine.db, "ride-a", NOVEMBER, 40);
    seed_sampled_ride(&engine.db, "ride-b", DECEMBER, 25);
    engine
}

pub(crate) fn sealing() -> Sealing {
    use crate::persistence::seal::{
        ARGON2_VERSION, KdfAlg, KdfParams, OsRandom, make_backup_key_with,
    };
    let kdf = KdfParams {
        alg: KdfAlg::Argon2id,
        version: ARGON2_VERSION,
        m_kib: 8,
        t: 1,
        p: 1,
        salt: [7; 16],
    };
    make_backup_key_with(kdf, RECOVERY_KEY, None, &mut OsRandom).unwrap()
}

pub(crate) const RECOVERY_KEY: &str = "ABCD-EFGH-JKLM-NPQR-STUV-WXYZ-23";

pub(crate) fn export_sealed(
    engine: &PersistentEngine,
    dir: &std::path::Path,
    name: &str,
    since: Option<f64>,
    sealing: &Sealing,
) -> std::path::PathBuf {
    let path = dir.join(name);
    write_library_export(
        &engine.db,
        path.to_str().unwrap(),
        LibraryExportOptions {
            since,
            until: None,
            form: LibraryExportForm::Encrypted,
        },
        Some(sealing),
        &BulkExportProgress::default(),
    )
    .unwrap();
    path
}

/// Expected behaviour: a ride that has both an original and rows carries both
/// files, and a ride with no samples gets no FIT rather than an empty one.
#[test]
fn a_kept_original_and_the_built_fit_sit_side_by_side_and_a_rowless_ride_has_no_fit() {
    let dir = tempfile::tempdir().unwrap();
    let engine = sampled();
    keep_original(
        &engine.db,
        "ride-a",
        crate::persistence::SourceKind::Files,
        "fit",
        &fit_file(),
        1,
    )
    .unwrap();
    seed_ride(&engine.db, "bare", None, NOVEMBER + 100);
    let path = export(&engine, dir.path(), "all.zip", all());

    let entries = names(&path);
    assert!(entries.contains(&"rides/ride-a/original.fit".to_string()));
    assert!(entries.contains(&"rides/ride-a/activity.fit".to_string()));
    assert!(!entries.contains(&"rides/bare/activity.fit".to_string()));
    let kinds = rides_in(&index(&path))
        .into_iter()
        .find(|(key, _)| key == "bare")
        .unwrap()
        .1;
    assert_eq!(kinds, vec!["streams.bin"]);
}

/// Scenario: a ride's kept original no longer matches its digest when the
/// athlete exports the library.
/// Expected behaviour: the outcome names that ride as unreadable, the archive
/// leaves its original out and still carries the FIT built from its rows, and
/// a ride whose original is intact is not named.
#[test]
fn a_damaged_original_is_named_in_the_outcome_and_left_out_of_the_archive() {
    let dir = tempfile::tempdir().unwrap();
    let engine = sampled();
    keep_original(
        &engine.db,
        "ride-a",
        crate::persistence::SourceKind::Files,
        "fit",
        &fit_file(),
        1,
    )
    .unwrap();
    keep_original(
        &engine.db,
        "ride-b",
        crate::persistence::SourceKind::Files,
        "fit",
        &fit_file(),
        1,
    )
    .unwrap();
    let damaged = crate::persistence::originals::deflate(&[7u8; 64]).unwrap();
    engine
        .db
        .execute(
            "UPDATE ride_originals SET body = ?1 WHERE activity_id = 'ride-a'",
            [damaged],
        )
        .unwrap();

    let path = dir.path().join("all.zip");
    let outcome = write_library_export(
        &engine.db,
        path.to_str().unwrap(),
        all(),
        None,
        &BulkExportProgress::default(),
    )
    .unwrap();

    assert_eq!(outcome.unreadable_originals.len(), 1);
    assert_eq!(outcome.unreadable_originals[0].key, "ride-a");
    assert_eq!(outcome.unreadable_originals[0].source, "files");
    assert_eq!(outcome.originals, 1);
    let entries = names(&path);
    assert!(!entries.contains(&"rides/ride-a/original.fit".to_string()));
    assert!(entries.contains(&"rides/ride-b/original.fit".to_string()));
    assert!(entries.contains(&"rides/ride-a/activity.fit".to_string()));
}

/// Scenario: the athlete opens a ride whose kept original no longer matches its digest.
/// Expected behaviour: the ride's screen read says the original is unreadable, and says
/// nothing for a ride whose original is intact or a ride that keeps none.
#[test]
fn the_ride_screen_read_names_a_damaged_original() {
    use crate::persistence::screens::pooled::activity_detail_data;

    let engine = sampled();
    keep_original(
        &engine.db,
        "ride-a",
        crate::persistence::SourceKind::Files,
        "fit",
        &fit_file(),
        1,
    )
    .unwrap();
    keep_original(
        &engine.db,
        "ride-b",
        crate::persistence::SourceKind::Files,
        "fit",
        &fit_file(),
        1,
    )
    .unwrap();
    let damaged = crate::persistence::originals::deflate(&[7u8; 64]).unwrap();
    engine
        .db
        .execute(
            "UPDATE ride_originals SET body = ?1 WHERE activity_id = 'ride-a'",
            [damaged],
        )
        .unwrap();

    assert!(activity_detail_data(&engine.db, "ride-a", 1).original_unreadable);
    assert!(!activity_detail_data(&engine.db, "ride-b", 1).original_unreadable);
    assert!(!activity_detail_data(&engine.db, "no-original", 1).original_unreadable);
}

/// Scenario: the same damaged original is exported in the sealed form.
/// Expected behaviour: the outcome names the ride, and its pack carries the
/// FIT built from the rows in place of the original.
#[test]
fn a_damaged_original_is_named_in_the_sealed_outcome() {
    let dir = tempfile::tempdir().unwrap();
    let engine = sampled();
    keep_original(
        &engine.db,
        "ride-a",
        crate::persistence::SourceKind::Files,
        "fit",
        &fit_file(),
        1,
    )
    .unwrap();
    let damaged = crate::persistence::originals::deflate(&[7u8; 64]).unwrap();
    engine
        .db
        .execute(
            "UPDATE ride_originals SET body = ?1 WHERE activity_id = 'ride-a'",
            [damaged],
        )
        .unwrap();

    let path = dir.path().join("sealed.zip");
    let outcome = write_library_export(
        &engine.db,
        path.to_str().unwrap(),
        with_form(LibraryExportForm::Encrypted),
        Some(&sealing()),
        &BulkExportProgress::default(),
    )
    .unwrap();

    assert_eq!(outcome.unreadable_originals.len(), 1);
    assert_eq!(outcome.unreadable_originals[0].key, "ride-a");
    assert_eq!(outcome.originals, 0);
}

/// Scenario: a ride whose kept original is a GPX file.
///
/// Expected behaviour: the archive names the original by its format, lists it
/// under that name, and carries the file's bytes.
#[test]
fn an_original_is_named_by_its_format() {
    let dir = tempfile::tempdir().unwrap();
    let engine = sampled();
    let gpx = b"<gpx version=\"1.1\"></gpx>".to_vec();
    keep_original(
        &engine.db,
        "ride-a",
        crate::persistence::SourceKind::Files,
        "gpx",
        &gpx,
        1,
    )
    .unwrap();
    let path = export(&engine, dir.path(), "all.zip", all());

    let entries = names(&path);
    assert!(entries.contains(&"rides/ride-a/original.gpx".to_string()));
    assert!(!entries.contains(&"rides/ride-a/original.fit".to_string()));
    assert_eq!(read(&path, "rides/ride-a/original.gpx"), gpx);
    let kinds = rides_in(&index(&path))
        .into_iter()
        .find(|(key, _)| key == "ride-a")
        .unwrap()
        .1;
    assert!(kinds.contains(&"original.gpx".to_string()), "{kinds:?}");
}

fn opened(bytes: &[u8]) -> crate::persistence::seal::Opened {
    crate::persistence::seal::open_with_recovery_key(bytes, RECOVERY_KEY).unwrap()
}

/// Expected behaviour: one stored entry per object a carrier holds, the
/// wellness object among them, every one sealed under the same key, none of
/// them plain.
#[test]
fn an_encrypted_export_holds_the_sealed_objects_and_nothing_plain() {
    use crate::persistence::seal::pack::{manifest_name, pack_name, wellness_name};
    use crate::persistence::seal::{Kind, MAGIC};

    let dir = tempfile::tempdir().unwrap();
    let sealing = sealing();
    let path = export_sealed(&sampled(), dir.path(), "all.sealed.zip", None, &sealing);

    let november = "2023-11".parse().unwrap();
    let december = "2023-12".parse().unwrap();
    let mut entries = names(&path);
    entries.sort();
    let mut expected = vec![
        "veloq-record.sealed".to_string(),
        pack_name(&sealing.key_id, november),
        pack_name(&sealing.key_id, december),
        manifest_name(&sealing.key_id),
        wellness_name(&sealing.key_id),
    ];
    expected.sort();
    assert_eq!(entries, expected);

    let mut archive = zip::ZipArchive::new(std::fs::File::open(&path).unwrap()).unwrap();
    for index in 0..archive.len() {
        let mut entry = archive.by_index(index).unwrap();
        assert_eq!(entry.compression(), zip::CompressionMethod::Stored);
        let mut bytes = Vec::new();
        entry.read_to_end(&mut bytes).unwrap();
        assert!(bytes.starts_with(MAGIC), "entry {index} is not sealed");
        assert_eq!(
            crate::persistence::seal::key_id(&bytes).unwrap(),
            sealing.key_id
        );
    }

    let record = read(&path, "veloq-record.sealed");
    assert_eq!(opened(&record).kind, Kind::Record);
    let by_key = crate::persistence::seal::open_with_dek(&record, sealing.dek.clone()).unwrap();
    assert_eq!(by_key.kind, Kind::Record);
    let mut inner = zip::ZipArchive::new(std::io::Cursor::new(by_key.plaintext)).unwrap();
    assert!(inner.by_name("record.json").is_ok());
    let wellness = read(&path, &wellness_name(&sealing.key_id));
    let wellness = crate::persistence::seal::open_with_dek(&wellness, sealing.dek.clone()).unwrap();
    assert_eq!(wellness.kind, Kind::Wellness);
}

/// Expected behaviour: each pack gives back the bytes a backup would seal for
/// its rides, and the manifest names both packs.
#[test]
fn the_packs_and_the_manifest_read_back_what_a_backup_seals() {
    use crate::persistence::seal::pack::{manifest_name, pack_name, read_manifest, read_pack};
    use crate::persistence::seal::ride_bytes::packed_entries;

    let dir = tempfile::tempdir().unwrap();
    let engine = sampled();
    let sealing = sealing();
    let path = export_sealed(&engine, dir.path(), "all.sealed.zip", None, &sealing);

    let mut listed = Vec::new();
    for (month, key) in [("2023-11", "ride-a"), ("2023-12", "ride-b")] {
        let month = month.parse().unwrap();
        let bytes = read(&path, &pack_name(&sealing.key_id, month));
        let pack = read_pack(&bytes, &sealing.dek).unwrap();
        assert_eq!(pack.month, month);
        assert_eq!(pack.rides.len(), 1);
        assert_eq!(pack.rides[0].key, key);
        let held = packed_entries(&engine.db, key).unwrap();
        let packed: Vec<_> = pack.rides[0]
            .entries
            .iter()
            .map(|e| (e.kind, e.bytes.clone()))
            .collect();
        assert_eq!(packed, held);
        listed.push((pack_name(&sealing.key_id, month), bytes.len() as u64));
    }

    let manifest =
        read_manifest(&read(&path, &manifest_name(&sealing.key_id)), &sealing.dek).unwrap();
    let named: Vec<(String, u64)> = manifest
        .packs
        .iter()
        .map(|pack| (pack.name.clone(), pack.bytes))
        .collect();
    assert_eq!(named, listed);
}

/// Expected behaviour: the export writes its own objects and does not read or
/// change what a backup run recorded as carried.
#[test]
fn an_encrypted_export_leaves_the_pack_state_alone_and_works_on_a_library_never_backed_up() {
    let dir = tempfile::tempdir().unwrap();
    let engine = sampled();
    let before: i64 = engine
        .db
        .query_row("SELECT COUNT(*) FROM pack_state", [], |r| r.get(0))
        .unwrap();
    assert_eq!(before, 0);

    let sealing = sealing();
    let first = export_sealed(&engine, dir.path(), "a.sealed.zip", None, &sealing);
    let second = export_sealed(&engine, dir.path(), "b.sealed.zip", None, &sealing);

    let after: i64 = engine
        .db
        .query_row("SELECT COUNT(*) FROM pack_state", [], |r| r.get(0))
        .unwrap();
    assert_eq!(after, 0);
    let mut one = names(&first);
    let mut two = names(&second);
    one.sort();
    two.sort();
    assert_eq!(one, two, "a second export holds every month again");
    assert_eq!(one.len(), 5);
}

/// Expected behaviour: a start date keeps the rides from then on, and the
/// manifest lists only the months written.
#[test]
fn an_encrypted_export_from_a_start_date_holds_only_the_later_months() {
    use crate::persistence::seal::pack::{manifest_name, read_manifest};

    let dir = tempfile::tempdir().unwrap();
    let sealing = sealing();
    let path = export_sealed(
        &sampled(),
        dir.path(),
        "since.sealed.zip",
        Some(1_701_000_000.0),
        &sealing,
    );

    let manifest =
        read_manifest(&read(&path, &manifest_name(&sealing.key_id)), &sealing.dek).unwrap();
    assert_eq!(manifest.packs.len(), 1);
    assert_eq!(manifest.packs[0].keys, vec!["ride-b".to_string()]);
    assert_eq!(names(&path).len(), 4);
}

/// Scenario: the encrypted form is asked for and the device holds no backup key.
/// Expected behaviour: it is refused before anything is written.
#[test]
fn an_encrypted_export_with_no_backup_key_is_refused_and_writes_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("none.sealed.zip");

    let outcome = write_library_export(
        &sampled().db,
        path.to_str().unwrap(),
        LibraryExportOptions {
            since: None,
            until: None,
            form: LibraryExportForm::Encrypted,
        },
        None,
        &BulkExportProgress::default(),
    );

    assert!(outcome.is_err());
    assert!(!path.exists());
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
}

/// Expected behaviour: a stop asked for leaves neither the file nor the
/// scratch directory the sealed record was staged in.
#[test]
fn a_stopped_encrypted_export_leaves_no_file_and_no_scratch() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("stopped.sealed.zip");
    let progress = BulkExportProgress::default();
    progress.cancel();

    let outcome = write_library_export(
        &sampled().db,
        path.to_str().unwrap(),
        LibraryExportOptions {
            since: None,
            until: None,
            form: LibraryExportForm::Encrypted,
        },
        Some(&sealing()),
        &progress,
    );

    assert_eq!(
        outcome.unwrap_err(),
        crate::persistence::export::JOB_CANCELLED
    );
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
}

/// Expected behaviour: the two forms are told apart by the listing, never by
/// the name, and the names an export is given carry the form.
#[test]
fn the_file_names_carry_the_form_and_the_listing_tells_it() {
    use crate::persistence::library_export::library_export_file_name;

    assert_eq!(
        library_export_file_name(LibraryExportForm::Decrypted, "2026-12-03-1530"),
        "veloq-export-2026-12-03-1530.zip"
    );
    assert_eq!(
        library_export_file_name(LibraryExportForm::Encrypted, "2026-12-03-1530"),
        "veloq-export-2026-12-03-1530.sealed.zip"
    );

    let dir = tempfile::tempdir().unwrap();
    let plain = export(&sampled(), dir.path(), "renamed.sealed.zip", all());
    assert!(names(&plain).contains(&"library.json".to_string()));
    let sealed = export_sealed(&sampled(), dir.path(), "renamed.zip", None, &sealing());
    assert!(!names(&sealed).contains(&"library.json".to_string()));
    assert!(names(&sealed).iter().all(|n| n.ends_with(".sealed")));
}

const SWUM: &str = "file-2";
const SWUM_START: i64 = 1_700_100_000;

/// The seeded library and a third ride, a swim, so two families are held.
fn two_families() -> PersistentEngine {
    let engine = seeded();
    seed_ride(&engine.db, SWUM, None, SWUM_START);
    engine
        .db
        .execute(
            "UPDATE activity_bodies SET raw = '{\"type\":\"Swim\"}' WHERE activity_id = ?1",
            [SWUM],
        )
        .unwrap();
    engine
}

fn narrowing_of(sports: &[&str], keys: &[&str]) -> RideNarrowing {
    RideNarrowing {
        sports: sports.iter().map(ToString::to_string).collect(),
        keys: keys.iter().map(ToString::to_string).collect(),
    }
}

fn narrowed(
    engine: &PersistentEngine,
    dir: &std::path::Path,
    name: &str,
    sports: &[&str],
    keys: &[&str],
) -> std::path::PathBuf {
    let path = dir.join(name);
    write_library_export_narrowed(
        &engine.db,
        path.to_str().unwrap(),
        all(),
        &narrowing_of(sports, keys),
        None,
        &BulkExportProgress::default(),
    )
    .unwrap();
    path
}

fn keys_of(path: &std::path::Path) -> BTreeSet<String> {
    rides_in(&index(path)).into_iter().map(|r| r.0).collect()
}

#[test]
fn a_sport_family_narrows_the_rides_and_leaves_the_record_whole() {
    let dir = tempfile::tempdir().unwrap();
    let engine = two_families();

    let water = narrowed(&engine, dir.path(), "water.zip", &["Water"], &[]);
    assert_eq!(keys_of(&water), BTreeSet::from([SWUM.to_string()]));
    assert!(names(&water).contains(&"record.json".to_string()));
    assert!(names(&water).contains(&"tables/wellness_intervals.jsonl".to_string()));

    let ride = narrowed(&engine, dir.path(), "ride.zip", &["Ride"], &[]);
    assert_eq!(
        keys_of(&ride),
        BTreeSet::from([SYNCED.to_string(), IMPORTED.to_string()])
    );
}

#[test]
fn a_key_list_narrows_the_rides_and_both_together_keep_the_intersection() {
    let dir = tempfile::tempdir().unwrap();
    let engine = two_families();

    let one = narrowed(&engine, dir.path(), "one.zip", &[], &[IMPORTED]);
    assert_eq!(keys_of(&one), BTreeSet::from([IMPORTED.to_string()]));

    let both = narrowed(
        &engine,
        dir.path(),
        "both.zip",
        &["Ride"],
        &[IMPORTED, SWUM],
    );
    assert_eq!(keys_of(&both), BTreeSet::from([IMPORTED.to_string()]));

    let unknown = narrowed(&engine, dir.path(), "none.zip", &[], &["missing"]);
    assert!(keys_of(&unknown).is_empty());
}

#[test]
fn empty_lists_narrow_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let engine = two_families();
    let whole = narrowed(&engine, dir.path(), "whole.zip", &[], &[]);
    assert_eq!(keys_of(&whole).len(), 3);
}

#[test]
fn the_sealed_form_narrows_by_the_same_lists() {
    let dir = tempfile::tempdir().unwrap();
    let engine = two_families();
    let dest = dir.path().join("sealed.zip");
    let result = write_library_export_narrowed(
        &engine.db,
        dest.to_str().unwrap(),
        LibraryExportOptions {
            form: LibraryExportForm::Encrypted,
            ..all()
        },
        &narrowing_of(&["Water"], &[]),
        Some(&sealing()),
        &BulkExportProgress::default(),
    )
    .unwrap();
    assert_eq!(result.rides, 1);
}

#[test]
fn the_estimate_counts_the_rides_an_export_keeps_and_is_not_below_their_entries() {
    let dir = tempfile::tempdir().unwrap();
    let engine = two_families();
    let cases: [(&[&str], &[&str]); 6] = [
        (&[], &[]),
        (&["Water"], &[]),
        (&["Ride"], &[]),
        (&[], &[SYNCED]),
        (&["Ride"], &[IMPORTED, SWUM]),
        (&[], &["missing"]),
    ];
    for (sports, keys) in cases {
        let estimate =
            estimate_library_export(&engine.db, all(), &narrowing_of(sports, keys)).unwrap();
        let path = narrowed(&engine, dir.path(), "built.zip", sports, keys);
        assert_eq!(
            estimate.rides as usize,
            keys_of(&path).len(),
            "{sports:?} {keys:?}"
        );
        let mut archive = zip::ZipArchive::new(std::fs::File::open(&path).unwrap()).unwrap();
        let mut ride_bytes = 0u64;
        for i in 0..archive.len() {
            let entry = archive.by_index_raw(i).unwrap();
            if entry.name().unwrap().starts_with("rides/") {
                ride_bytes += entry.compressed_size();
            }
        }
        assert!(
            estimate.bytes >= ride_bytes as f64,
            "{sports:?} {keys:?}: {} < {ride_bytes}",
            estimate.bytes
        );
    }
}

#[test]
fn an_estimate_of_no_rides_is_zero() {
    let engine = PersistentEngine::in_memory().unwrap();
    let estimate = estimate_library_export(&engine.db, all(), &RideNarrowing::default()).unwrap();
    assert_eq!((estimate.rides, estimate.bytes), (0, 0.0));
}

/// Scenario: a linked browser asks for every ride as GPX, as FIT, or the
/// activity list as a table, each written by the same spool writer.
/// Expected behaviour: the GPX and FIT forms are a zip of one file a ride that
/// has the matching rows, the table is one CSV of a row an activity in start
/// order whose cells are the stored figures, and the privacy trim shortens a
/// GPX track as a single share does.
const LUNCH_TITLE: &str = "Out, \"fast\" loop";

fn with_form(form: LibraryExportForm) -> LibraryExportOptions {
    LibraryExportOptions {
        since: None,
        until: None,
        form,
    }
}

/// Two ridden activities with tracks and samples, and a strength session with
/// neither, each with a stored summary.
fn two_rides_and_a_strength_session() -> PersistentEngine {
    let engine = sampled();
    seed_ride(&engine.db, "lift", None, NOVEMBER + 500);
    engine
        .db
        .execute(
            "UPDATE activity_bodies SET raw = ?2 WHERE activity_id = ?1",
            params![
                "lift",
                r#"{"type":"WeightTraining","max_heartrate":151,"icu_weighted_avg_watts":null}"#
            ],
        )
        .unwrap();
    engine
        .db
        .execute(
            "UPDATE activity_bodies SET raw = ?2 WHERE activity_id = ?1",
            params![
                "ride-a",
                r#"{"type":"Ride","max_heartrate":181,"icu_weighted_avg_watts":231}"#
            ],
        )
        .unwrap();
    for (key, name, date, distance, moving, elapsed, gain, hr, power, load, ftp) in [
        (
            "ride-a",
            LUNCH_TITLE,
            NOVEMBER,
            42100.5,
            5400,
            5600,
            610.0,
            Some(142),
            Some(205),
            Some(88.0),
            Some(250),
        ),
        (
            "ride-b",
            "Evening spin",
            DECEMBER,
            20000.0,
            3000,
            3100,
            80.0,
            None,
            None,
            None,
            None,
        ),
        (
            "lift",
            "Strength",
            NOVEMBER + 500,
            0.0,
            2400,
            2400,
            0.0,
            Some(110),
            None,
            Some(20.0),
            None,
        ),
    ] {
        engine
            .db
            .execute(
                "INSERT INTO activity_metrics
                    (activity_id, name, date, distance, moving_time, elapsed_time,
                     elevation_gain, avg_hr, avg_power, sport_type, training_load, ftp)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'Ride', ?10, ?11)",
                params![
                    key, name, date, distance, moving, elapsed, gain, hr, power, load, ftp
                ],
            )
            .unwrap();
    }
    engine
}

fn gpx_points(xml: &[u8]) -> usize {
    let mut reader = quick_xml::reader::Reader::from_reader(xml);
    let mut points = 0;
    loop {
        match reader.read_event().unwrap() {
            quick_xml::events::Event::Start(e) if e.name().as_ref() == "trkpt" => points += 1,
            quick_xml::events::Event::Eof => return points,
            _ => {}
        }
    }
}

#[test]
fn a_gpx_export_is_a_zip_of_one_parsing_file_a_ride_with_a_track() {
    let dir = tempfile::tempdir().unwrap();
    let engine = two_rides_and_a_strength_session();
    answer_whole_track(&engine);
    let path = export(
        &engine,
        dir.path(),
        "gpx.zip",
        with_form(LibraryExportForm::Gpx),
    );

    assert_eq!(names(&path), vec!["ride-a.gpx", "ride-b.gpx"]);
    assert_eq!(gpx_points(&read(&path, "ride-a.gpx")), 40);
    assert_eq!(gpx_points(&read(&path, "ride-b.gpx")), 25);
}

#[test]
fn a_gpx_export_is_trimmed_by_the_privacy_radius_as_a_single_share_is() {
    let dir = tempfile::tempdir().unwrap();
    let engine = two_rides_and_a_strength_session();
    let pairs: Vec<(String, String)> = [
        (crate::persistence::settings_keys::EXPORT_HOME_LAT, "46.2"),
        (crate::persistence::settings_keys::EXPORT_HOME_LNG, "7.35"),
        (
            crate::persistence::settings_keys::EXPORT_PRIVACY_RADIUS_M,
            "250",
        ),
    ]
    .iter()
    .map(|(k, v)| ((*k).to_string(), (*v).to_string()))
    .collect();
    crate::persistence::settings::set_settings_on(&engine.db, &pairs).unwrap();
    let path = export(
        &engine,
        dir.path(),
        "gpx.zip",
        with_form(LibraryExportForm::Gpx),
    );

    let single =
        match crate::persistence::export::activity_gpx_file_from(&engine.db, "ride-a").unwrap() {
            crate::persistence::export::ActivityGpx::Ready(file) => file,
            other => panic!("{other:?}"),
        };
    let trimmed = gpx_points(&read(&path, "ride-a.gpx"));
    assert!(trimmed < 40, "{trimmed}");
    assert_eq!(trimmed, gpx_points(single.content.as_bytes()));
}

#[test]
fn a_fit_export_is_a_zip_of_one_fit_file_a_ride_with_samples() {
    let dir = tempfile::tempdir().unwrap();
    let engine = two_rides_and_a_strength_session();
    answer_whole_track(&engine);
    let path = export(
        &engine,
        dir.path(),
        "fit.zip",
        with_form(LibraryExportForm::Fit),
    );

    assert_eq!(names(&path), vec!["ride-a.fit", "ride-b.fit"]);
    for (key, count) in [("ride-a", 40), ("ride-b", 25)] {
        let fit = read(&path, &format!("{key}.fit"));
        assert_eq!(&fit[8..12], b".FIT", "{key}");
        let activity = crate::fit::parse_fit_activity(&fit).unwrap();
        assert_eq!(activity.samples.len(), count, "{key}");
    }
}

#[test]
fn a_table_export_is_one_csv_of_a_row_an_activity_in_start_order() {
    let dir = tempfile::tempdir().unwrap();
    let engine = two_rides_and_a_strength_session();
    let path = export(
        &engine,
        dir.path(),
        "table.csv",
        with_form(LibraryExportForm::Table),
    );

    let text = String::from_utf8(std::fs::read(&path).unwrap()).unwrap();
    let mut lines = text.split("\r\n");
    assert_eq!(
        lines.next().unwrap(),
        "key,start,sport,name,distance_m,moving_time_s,elapsed_time_s,elevation_gain_m,\
         avg_heart_rate_bpm,max_heart_rate_bpm,avg_power_w,normalised_power_w,\
         training_load,ftp_w,source"
    );
    let rows: Vec<&str> = lines.filter(|line| !line.is_empty()).collect();
    assert_eq!(rows.len(), 3);
    assert_eq!(
        rows[0],
        "ride-a,2023-11-14T08:20:00,Ride,\"Out, \"\"fast\"\" loop\",42100.5,5400,5600,610,142,181,205,231,88,250,unknown"
    );
    assert!(
        rows[1].starts_with("lift,2023-11-14T08:28:20,WeightTraining,"),
        "{}",
        rows[1]
    );
    assert!(rows[2].starts_with("ride-b,"), "{}", rows[2]);
    assert!(rows[2].ends_with(",,,,,,,unknown"), "{}", rows[2]);
}

#[test]
fn a_table_export_writes_a_name_a_spreadsheet_would_run_as_a_formula_as_text() {
    let dir = tempfile::tempdir().unwrap();
    let engine = two_rides_and_a_strength_session();
    let cases = [
        ("=1+1", "'=1+1"),
        ("+x", "'+x"),
        ("-10 min easy", "'-10 min easy"),
        ("@x", "'@x"),
        ("\tx", "'\tx"),
        (
            "=HYPERLINK(\"https://example.test/?\"&B2,\"Session\")",
            "\"'=HYPERLINK(\"\"https://example.test/?\"\"&B2,\"\"Session\"\")\"",
        ),
        ("Lunch ride", "Lunch ride"),
    ];
    for (n, (name, written)) in cases.into_iter().enumerate() {
        engine
            .db
            .execute(
                "UPDATE activity_metrics SET name = ?2 WHERE activity_id = ?1",
                params!["ride-b", name],
            )
            .unwrap();
        let path = export(
            &engine,
            dir.path(),
            &format!("table-{n}.csv"),
            with_form(LibraryExportForm::Table),
        );
        let text = String::from_utf8(std::fs::read(&path).unwrap()).unwrap();
        let row = text
            .split("\r\n")
            .find(|line| line.starts_with("ride-b,"))
            .unwrap();
        assert!(
            row.contains(&format!(",{written},")),
            "{name:?} wrote {row}"
        );
    }
}

#[test]
fn a_table_export_honours_the_window_and_the_narrowing_and_counts_its_rows() {
    let dir = tempfile::tempdir().unwrap();
    let engine = two_rides_and_a_strength_session();
    let path = dir.path().join("table.csv");
    let result = write_library_export_narrowed(
        &engine.db,
        path.to_str().unwrap(),
        LibraryExportOptions {
            since: Some(DECEMBER as f64),
            ..with_form(LibraryExportForm::Table)
        },
        &RideNarrowing::default(),
        None,
        &BulkExportProgress::default(),
    )
    .unwrap();
    let text = std::fs::read_to_string(&path).unwrap();
    assert_eq!(text.lines().count(), 2);
    assert_eq!(result.rides, 1);

    let none = write_library_export_narrowed(
        &engine.db,
        path.to_str().unwrap(),
        with_form(LibraryExportForm::Table),
        &narrowing_of(&[], &["lift"]),
        None,
        &BulkExportProgress::default(),
    )
    .unwrap();
    assert_eq!(none.rides, 1);
    assert!(std::fs::read_to_string(&path).unwrap().contains("lift,"));
}

#[test]
fn the_new_forms_are_named_by_what_they_hold() {
    use crate::persistence::library_export::library_export_file_name;
    assert_eq!(
        library_export_file_name(LibraryExportForm::Gpx, "s"),
        "veloq-export-s.gpx.zip"
    );
    assert_eq!(
        library_export_file_name(LibraryExportForm::Fit, "s"),
        "veloq-export-s.fit.zip"
    );
    assert_eq!(
        library_export_file_name(LibraryExportForm::Table, "s"),
        "veloq-activities-s.csv"
    );
}

/// Scenario: a ride keeps its rows, its kept original fails its digest, and no
/// pack or source holds the file. The athlete exports, exports again, and the
/// file is later kept again.
///
/// Expected behaviour: the first export names the ride, carries the FIT built
/// from its rows, says in its index that the original is lost, and marks the
/// ride in the library; the second names it again and keeps the time it was
/// first found; once the file is back the export names nothing and the mark is
/// gone.
#[test]
fn an_export_that_finds_a_lost_original_marks_the_ride_until_the_file_is_back() {
    use crate::persistence::export::library_export_background;
    use crate::persistence::originals::original_lost_since;

    let dir = tempfile::tempdir().unwrap();
    let db_path = dir.path().join("library.db");
    let engine = PersistentEngine::new(db_path.to_str().unwrap()).unwrap();
    seed_sampled_ride(&engine.db, "ride-a", NOVEMBER, 40);
    seed_sampled_ride(&engine.db, "ride-b", DECEMBER, 25);
    keep_original(
        &engine.db,
        "ride-a",
        crate::persistence::SourceKind::Files,
        "fit",
        &fit_file(),
        1,
    )
    .unwrap();
    keep_original(
        &engine.db,
        "ride-b",
        crate::persistence::SourceKind::Files,
        "fit",
        &fit_file(),
        1,
    )
    .unwrap();
    let damaged = crate::persistence::originals::deflate(&[7u8; 64]).unwrap();
    engine
        .db
        .execute(
            "UPDATE ride_originals SET body = ?1 WHERE activity_id = 'ride-a'",
            [damaged],
        )
        .unwrap();
    let run = |name: &str| {
        let path = dir.path().join(name);
        let outcome = library_export_background(
            db_path.to_string_lossy().into_owned(),
            all(),
            None,
            path.to_str().unwrap(),
            std::sync::Arc::new(BulkExportProgress::default()),
        )
        .recv_blocking()
        .expect("the export answers")
        .expect("the export completes");
        (path, outcome)
    };
    let lost_keys = |outcome: &crate::persistence::library_export::LibraryExportResult| {
        outcome
            .unreadable_originals
            .iter()
            .map(|ride| ride.key.clone())
            .collect::<Vec<_>>()
    };

    let (first, outcome) = run("first.zip");
    assert_eq!(lost_keys(&outcome), vec!["ride-a"]);
    assert!(names(&first).contains(&"rides/ride-a/activity.fit".to_string()));
    let listed = index(&first);
    let listed = listed["rides"].as_array().unwrap();
    assert_eq!(listed[0]["key"], "ride-a");
    assert_eq!(listed[0]["originalLost"], true);
    assert!(listed[1].get("originalLost").is_none());
    let since = original_lost_since(&engine.db, "ride-a")
        .unwrap()
        .expect("the export marks the ride");
    assert_eq!(original_lost_since(&engine.db, "ride-b").unwrap(), None);

    let (_, outcome) = run("second.zip");
    assert_eq!(lost_keys(&outcome), vec!["ride-a"]);
    assert_eq!(
        original_lost_since(&engine.db, "ride-a").unwrap(),
        Some(since)
    );

    keep_original(
        &engine.db,
        "ride-a",
        crate::persistence::SourceKind::Files,
        "fit",
        &fit_file(),
        2,
    )
    .unwrap();
    let (third, outcome) = run("third.zip");
    assert!(outcome.unreadable_originals.is_empty());
    assert!(names(&third).contains(&"rides/ride-a/original.fit".to_string()));
    assert_eq!(original_lost_since(&engine.db, "ride-a").unwrap(), None);
}

/// Scenario: a home and radius are set and the athlete exports the library as FIT.
/// Expected behaviour: each FIT entry has fewer records than the stored ride and is
/// byte for byte the file a single share writes.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_fit_export_is_trimmed_by_the_privacy_radius_as_a_single_share_is() {
    let dir = tempfile::tempdir().unwrap();
    let engine = two_rides_and_a_strength_session();
    set_privacy_home(&engine);
    let path = export(
        &engine,
        dir.path(),
        "fit.zip",
        with_form(LibraryExportForm::Fit),
    );

    let single =
        match crate::persistence::export::activity_fit_file_from(&engine.db, "ride-a").unwrap() {
            crate::persistence::export::ActivityFit::Ready(file) => file,
            _ => panic!("ride-a has samples left after the trim"),
        };
    let entry = read(&path, "ride-a.fit");
    let kept = crate::fit::parse_fit_activity(&entry)
        .unwrap()
        .samples
        .len();
    assert!(kept < 40, "{kept}");
    assert_eq!(entry, single.content);
}

/// Scenario: a home and radius are set and the athlete exports the library decrypted.
/// Expected behaviour: the archive is the athlete's own data, so `activity.fit` keeps
/// every record, equal to the file built untrimmed from the rows, and a kept original
/// is written byte for byte.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_decrypted_export_keeps_every_record_and_the_original_whole_under_a_privacy_radius() {
    let dir = tempfile::tempdir().unwrap();
    let engine = sampled();
    let original = fit_file();
    keep_original(
        &engine.db,
        "ride-a",
        crate::persistence::SourceKind::Files,
        "fit",
        &original,
        1,
    )
    .unwrap();
    set_privacy_home(&engine);
    let path = export(&engine, dir.path(), "all.zip", all());

    let built = read(&path, "rides/ride-a/activity.fit");
    let activity = crate::fit::parse_fit_activity(&built).unwrap();
    assert_eq!(activity.samples.len(), 40);
    let untrimmed =
        crate::persistence::seal::ride_bytes::activity_recording_of(&engine.db, "ride-a")
            .unwrap()
            .unwrap()
            .to_fit();
    assert_eq!(built, untrimmed);
    assert_eq!(read(&path, "rides/ride-a/original.fit"), original);
}

fn set_privacy_home(engine: &PersistentEngine) {
    let pairs: Vec<(String, String)> = [
        (crate::persistence::settings_keys::EXPORT_HOME_LAT, "46.2"),
        (crate::persistence::settings_keys::EXPORT_HOME_LNG, "7.35"),
        (
            crate::persistence::settings_keys::EXPORT_PRIVACY_RADIUS_M,
            "250",
        ),
    ]
    .iter()
    .map(|(k, v)| ((*k).to_string(), (*v).to_string()))
    .collect();
    crate::persistence::settings::set_settings_on(&engine.db, &pairs).unwrap();
}

fn gpx_fixes(gpx: &str) -> Vec<(f64, f64)> {
    let mut reader = quick_xml::Reader::from_str(gpx);
    let mut fixes = Vec::new();
    loop {
        match reader.read_event().unwrap() {
            quick_xml::events::Event::Start(e) if e.name().as_ref() == "trkpt" => {
                let attr = |name: &str| {
                    e.attributes()
                        .flatten()
                        .find(|a| a.key.as_ref() == name)
                        .and_then(|a| a.value.parse::<f64>().ok())
                        .unwrap()
                };
                fixes.push((attr("lat"), attr("lon")));
            }
            quick_xml::events::Event::Eof => return fixes,
            _ => {}
        }
    }
}

fn answer_whole_track(engine: &PersistentEngine) {
    crate::persistence::settings::set_settings_on(
        &engine.db,
        &[(
            crate::persistence::settings_keys::EXPORT_PRIVACY_RADIUS_M.to_string(),
            "0".to_string(),
        )],
    )
    .unwrap();
}

fn single_ride_a_gpx(engine: &PersistentEngine) -> String {
    match crate::persistence::export::activity_gpx_file_from(&engine.db, "ride-a").unwrap() {
        crate::persistence::export::ActivityGpx::Ready(file) => file.content,
        other => panic!("{other:?}"),
    }
}

#[test]
fn an_activity_shared_before_the_privacy_question_is_answered_leaves_out_its_ends() {
    let chosen_whole = two_rides_and_a_strength_session();
    answer_whole_track(&chosen_whole);
    let whole = gpx_fixes(&single_ride_a_gpx(&chosen_whole));
    let start = whole[0];
    let engine = two_rides_and_a_strength_session();

    let shared = gpx_fixes(&single_ride_a_gpx(&engine));

    assert!(shared.len() < whole.len());
    for (lat, lng) in shared {
        let metres = crate::persistence::haversine_distance_meters(lat, lng, start.0, start.1);
        assert!(metres > 250.0, "{metres}");
    }
}

#[test]
fn an_activity_shared_after_the_athlete_chose_the_whole_track_is_whole() {
    let engine = two_rides_and_a_strength_session();
    answer_whole_track(&engine);

    assert_eq!(gpx_fixes(&single_ride_a_gpx(&engine)).len(), 40);
}

/// A route whose representative is ride-a, so its track starts at the same fix as the ride.
fn route_of_ride_a(engine: &PersistentEngine) {
    engine
        .db
        .execute(
            "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type, activity_count)
             VALUES ('route-a', 'ride-a', '[\"ride-a\"]', 'Ride', 1)",
            [],
        )
        .unwrap();
}

fn single_route_a_gpx(engine: &PersistentEngine) -> String {
    crate::persistence::export::route_gpx_file_from(&engine.db, "route-a", None)
        .unwrap()
        .expect("the route has a track")
        .content
}

fn single_route_a_fit(engine: &PersistentEngine) -> Vec<u8> {
    crate::persistence::export::route_fit_course_from(&engine.db, "route-a", None)
        .unwrap()
        .expect("the route has a course")
        .content
}

/// Scenario: a route is shared before the athlete has answered the privacy question.
/// Expected behaviour: its GPX leaves out the ends of the representative track, as a
/// shared activity does, so no fix lies within 250 m of the start.
#[test]
fn a_route_shared_before_the_privacy_question_is_answered_leaves_out_its_ends() {
    let chosen_whole = two_rides_and_a_strength_session();
    answer_whole_track(&chosen_whole);
    route_of_ride_a(&chosen_whole);
    let whole = gpx_fixes(&single_route_a_gpx(&chosen_whole));
    let start = whole[0];
    let engine = two_rides_and_a_strength_session();
    route_of_ride_a(&engine);

    let shared = gpx_fixes(&single_route_a_gpx(&engine));

    assert!(shared.len() < whole.len());
    for (lat, lng) in shared {
        let metres = crate::persistence::haversine_distance_meters(lat, lng, start.0, start.1);
        assert!(metres > 250.0, "{metres}");
    }
}

/// Scenario: a route's FIT course is shared before the athlete has answered the privacy question.
/// Expected behaviour: the course holds fewer points than the whole representative track.
#[test]
fn a_route_course_shared_before_the_privacy_question_is_answered_leaves_out_its_ends() {
    let chosen_whole = two_rides_and_a_strength_session();
    answer_whole_track(&chosen_whole);
    route_of_ride_a(&chosen_whole);
    let whole = crate::fit::inspect(&single_route_a_fit(&chosen_whole))
        .expect("decodes")
        .record_count;
    let engine = two_rides_and_a_strength_session();
    route_of_ride_a(&engine);

    let shared = crate::fit::inspect(&single_route_a_fit(&engine))
        .expect("decodes")
        .record_count;

    assert!(shared < whole, "{shared} of {whole}");
}

#[test]
fn a_route_shared_after_the_athlete_chose_the_whole_track_is_whole() {
    let engine = two_rides_and_a_strength_session();
    answer_whole_track(&engine);
    route_of_ride_a(&engine);

    assert_eq!(gpx_fixes(&single_route_a_gpx(&engine)).len(), 40);
}

#[test]
fn a_section_line_stays_whole_while_the_question_is_unanswered() {
    let engine = two_rides_and_a_strength_session();
    let points: Vec<crate::GpsPoint> = (0..40)
        .map(|i| crate::GpsPoint {
            latitude: 46.2 + f64::from(i) * 0.0001,
            longitude: 7.35,
            elevation: None,
        })
        .collect();

    let file =
        crate::persistence::export::single_gpx_file_from(&engine.db, "Line", None, None, &points)
            .unwrap()
            .unwrap();

    assert_eq!(gpx_fixes(&file.content).len(), 40);
}
