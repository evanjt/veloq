//! Scenario: a stored track or series stops decoding, a flipped bit in its
//! checked frame, and a reader meets it.
//!
//! Expected behaviour: the reader refuses the part and the ride is owed a
//! repair; the pass rebuilds the part from a kept original that verifies, or
//! from the sealed pack that holds the ride when one is offered, or lets it go
//! so its source fills it again, or marks it lost when none of those holds it,
//! and a second pass does not try a lost part again until its pack is offered.
//! Each outcome is counted in the pass's run row.

use super::*;
use crate::fit::synthetic::outdoor_ride;
use crate::net::garmin::ingest::{Kept, prepare_file, settle};
use crate::net::types::StreamDto;
use crate::persistence::codec;
use crate::persistence::job_runs::job_runs;
use crate::persistence::origin::file_source_key;
use crate::persistence::originals::{original_of, stored_original_of};
use crate::persistence::seal::pack_run::run_pack_backup;
use crate::persistence::seal::tests::{Counter, cheap_sealing};
use crate::persistence::seal::{Dek, Sealing};
use tempfile::TempDir;

fn engine() -> (TempDir, PersistentEngine) {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    let engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    (dir, engine)
}

/// A ride read from a file, its original kept, under the key the file names.
fn file_ride(engine: &mut PersistentEngine, start_shift: i64) -> String {
    let mut ride = outdoor_ride();
    ride.start_unix += start_shift;
    let fit = ride.to_fit();
    let key = file_source_key(&fit);
    settle(
        engine,
        &key,
        Kept::Table {
            source: crate::persistence::SourceKind::Files,
        },
        &fit,
        prepare_file(&key, &fit),
    )
    .expect("stored");
    key
}

/// Flip the last byte of a stored blob, which is its checksum.
fn break_checksum(engine: &PersistentEngine, table: &str, column: &str, filter: &str, key: &str) {
    let sql = format!("SELECT {column} FROM {table} WHERE {filter}");
    let mut blob: Vec<u8> = engine.db.query_row(&sql, [key], |r| r.get(0)).unwrap();
    let last = blob.len() - 1;
    blob[last] ^= 0xff;
    let sql = format!("UPDATE {table} SET {column} = ?2 WHERE {filter}");
    engine
        .db
        .execute(&sql, rusqlite::params![key, blob])
        .unwrap();
}

fn break_track(engine: &PersistentEngine, key: &str) {
    break_checksum(engine, "gps_tracks", "track_data", "activity_id = ?1", key);
}

fn break_series(engine: &PersistentEngine, key: &str, kind: &str) {
    let filter = format!("activity_id = ?1 AND kind = '{kind}'");
    break_checksum(engine, "activity_streams", "data", &filter, key);
}

fn owed_rows(engine: &PersistentEngine) -> i64 {
    engine
        .db
        .query_row("SELECT count(*) FROM stored_part_repairs", [], |r| r.get(0))
        .unwrap()
}

fn run_row(engine: &PersistentEngine) -> JobRun {
    job_runs(&engine.db)
        .unwrap()
        .into_iter()
        .find(|run| run.job == BackgroundJob::PartRepair)
        .expect("the pass recorded its run")
}

fn series_of(engine: &PersistentEngine, key: &str, kind: &str) -> Option<Vec<Option<f64>>> {
    engine
        .load_activity_streams(key)
        .unwrap()
        .into_iter()
        .find(|s| s.kind == kind)
        .map(|s| s.data)
}

#[test]
fn a_damaged_track_comes_back_from_the_kept_original() {
    let (_dir, mut engine) = engine();
    let key = file_ride(&mut engine, 0);
    let whole = engine.get_gps_track(&key).expect("a track");
    assert!(whole.len() > 1);
    break_track(&engine, &key);

    assert_eq!(
        engine.get_gps_track(&key),
        None,
        "the damaged track is refused"
    );

    let pass = repair_all(&mut engine, 10);

    assert_eq!(engine.get_gps_track(&key), Some(whole));
    assert_eq!(owed_rows(&engine), 0);
    assert_eq!((pass.handled, pass.from_original), (1, 1), "{pass:?}");
    let run = run_row(&engine);
    assert_eq!(
        (run.handled, run.changed, run.retired, run.failed),
        (1, 1, 0, 0)
    );
    assert_eq!(run.outcome, RunOutcome::Complete);
}

/// Scenario: a track still owed its recorded elevation is damaged and rebuilt.
/// Expected behaviour: the row goes on naming the series it named, so the
/// rebuilt track is still owed.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_rebuilt_track_keeps_the_elevation_source_its_row_named() {
    let (_dir, mut engine) = engine();
    let key = file_ride(&mut engine, 0);
    engine
        .record_elevation_source(&[(key.clone(), crate::persistence::ELEVATION_SOURCE_CORRECTED)])
        .unwrap();
    break_track(&engine, &key);
    assert_eq!(engine.get_gps_track(&key), None);

    repair_all(&mut engine, 10);

    assert!(engine.get_gps_track(&key).is_some());
    assert_eq!(
        engine.elevation_source_of_track(&key),
        Some(crate::persistence::ELEVATION_SOURCE_CORRECTED)
    );
}

#[test]
fn a_damaged_series_comes_back_from_the_kept_original() {
    let (_dir, mut engine) = engine();
    let key = file_ride(&mut engine, 0);
    let watts = series_of(&engine, &key, "watts").expect("a power series");
    let heart = series_of(&engine, &key, "heartrate").expect("a heart rate series");
    break_series(&engine, &key, "watts");

    assert_eq!(
        series_of(&engine, &key, "watts"),
        None,
        "the damaged series is refused"
    );

    let pass = repair_all(&mut engine, 10);

    assert_eq!(series_of(&engine, &key, "watts"), Some(watts));
    assert_eq!(series_of(&engine, &key, "heartrate"), Some(heart));
    assert_eq!(owed_rows(&engine), 0);
    assert_eq!(pass.from_original, 1, "{pass:?}");
}

fn series(kind: &str, data: &[Option<f64>]) -> StreamDto {
    StreamDto {
        kind: kind.to_string(),
        data: data.to_vec(),
        data2: None,
        lists: None,
    }
}

/// A ride synced from intervals.icu with a track and two series, and no
/// original.
fn synced_ride(engine: &PersistentEngine, id: &str) {
    let points: Vec<crate::GpsPoint> = (0..4)
        .map(|i| crate::GpsPoint::new(46.5 + f64::from(i) * 0.001, 7.25))
        .collect();
    engine
        .db
        .execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date)
             VALUES (?1, 'Ride', 46.5, 46.6, 7.2, 7.3, ?2)",
            rusqlite::params![id, crate::persistence::streams::wall_now_seconds() - 86_400],
        )
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO gps_tracks (activity_id, track_data, point_count) VALUES (?1, ?2, 4)",
            rusqlite::params![id, codec::serialize_track_points(&points)],
        )
        .unwrap();
    let samples = [Some(1.0), Some(2.0), Some(3.0), Some(4.0)];
    engine
        .store_activity_streams(
            id,
            &[series("watts", &samples), series("heartrate", &samples)],
        )
        .unwrap();
    crate::persistence::streams::connect_intervals_holding_synced_rows(&engine.db);
}

#[test]
fn a_damaged_series_with_no_original_goes_back_to_its_source() {
    let (_dir, mut engine) = engine();
    synced_ride(&engine, "i501");
    assert!(engine.activities_missing_streams(3).unwrap().is_empty());
    break_series(&engine, "i501", "watts");

    assert_eq!(
        series_of(&engine, "i501", "watts"),
        None,
        "the damaged series is refused"
    );

    let pass = repair_all(&mut engine, 10);

    assert!(engine.load_activity_streams("i501").unwrap().is_empty());
    let queue: Vec<String> = engine
        .activities_missing_streams(3)
        .unwrap()
        .into_iter()
        .map(|gap| gap.activity_id)
        .collect();
    assert_eq!(
        queue,
        vec!["i501".to_string()],
        "the ride is a backfill candidate"
    );
    assert!(engine.get_gps_track("i501").is_some(), "the track stays");
    assert_eq!(owed_rows(&engine), 0);
    assert_eq!(pass.from_source, 1, "{pass:?}");
    assert_eq!(run_row(&engine).retired, 1);
}

#[test]
fn a_damaged_track_with_no_original_goes_back_to_its_source() {
    let (_dir, mut engine) = engine();
    synced_ride(&engine, "i502");
    break_track(&engine, "i502");
    assert_eq!(engine.get_gps_track("i502"), None);

    let pass = repair_all(&mut engine, 10);

    assert_eq!(pass.from_source, 1, "{pass:?}");
    let left: i64 = engine
        .db
        .query_row(
            "SELECT (SELECT count(*) FROM gps_tracks WHERE activity_id = 'i502')
                  + (SELECT count(*) FROM activity_streams WHERE activity_id = 'i502')",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(
        left, 0,
        "the track and the series it addresses are owed again"
    );
    assert_eq!(owed_rows(&engine), 0);
}

#[test]
fn a_part_nothing_holds_is_marked_lost_and_left_alone() {
    let (_dir, mut engine) = engine();
    let unkept = file_ride(&mut engine, 0);
    let damaged = file_ride(&mut engine, 86_400);
    engine
        .db
        .execute(
            "DELETE FROM ride_originals WHERE activity_id = ?1",
            [&unkept],
        )
        .unwrap();
    break_checksum(
        &engine,
        "ride_originals",
        "body",
        "activity_id = ?1",
        &damaged,
    );
    for key in [&unkept, &damaged] {
        break_track(&engine, key);
        assert_eq!(engine.get_gps_track(key), None);
    }

    let first = repair_all(&mut engine, 1);

    assert_eq!((first.handled, first.lost), (3, 3), "{first:?}");
    assert_eq!(
        part_repairs::lost_parts(&engine.db, &unkept).unwrap(),
        vec![Part::Track]
    );
    assert_eq!(
        part_repairs::lost_parts(&engine.db, &damaged).unwrap(),
        vec![Part::Original, Part::Track],
        "the damaged original is lost with the track it could not rebuild"
    );
    let run = run_row(&engine);
    assert_eq!((run.handled, run.failed), (3, 3));

    for key in [&unkept, &damaged] {
        assert_eq!(engine.get_gps_track(key), None, "read again, noted again");
    }
    let second = repair_all(&mut engine, 1);

    assert_eq!(second, Pass::default(), "a lost part is not tried again");
    assert_eq!(owed_rows(&engine), 3);
}

#[test]
fn a_part_whole_again_by_the_time_the_pass_runs_owes_nothing() {
    let (_dir, mut engine) = engine();
    let key = file_ride(&mut engine, 0);
    let whole: Vec<u8> = engine
        .db
        .query_row(
            "SELECT track_data FROM gps_tracks WHERE activity_id = ?1",
            [&key],
            |r| r.get(0),
        )
        .unwrap();
    break_track(&engine, &key);
    assert_eq!(engine.get_gps_track(&key), None);
    engine
        .db
        .execute(
            "UPDATE gps_tracks SET track_data = ?2 WHERE activity_id = ?1",
            rusqlite::params![key, whole],
        )
        .unwrap();

    let pass = repair_all(&mut engine, 10);

    assert_eq!((pass.handled, pass.whole), (1, 1), "{pass:?}");
    assert_eq!(owed_rows(&engine), 0);
}

/// Scenario: a section detect loads its pool and one track in it fails its
/// check.
/// Expected behaviour: the load still reports the track as unreadable, so the
/// corrupt-pool gate judges the pool as before, the stored row is left as it
/// was, and the ride is owed its repair, which the pass then makes.
#[test]
fn a_pool_load_that_meets_a_damaged_track_reports_it_and_owes_its_repair() {
    use crate::persistence::SectionDetectionProgress;
    use crate::persistence::sections::track_pool::load_tracks_chunked;
    use std::sync::atomic::AtomicBool;

    let (_dir, mut engine) = engine();
    let key = file_ride(&mut engine, 0);
    let whole = engine.get_gps_track(&key).expect("a track");
    break_track(&engine, &key);
    let damaged: Vec<u8> = engine
        .db
        .query_row(
            "SELECT track_data FROM gps_tracks WHERE activity_id = ?1",
            [&key],
            |r| r.get(0),
        )
        .unwrap();

    let pool = load_tracks_chunked(
        &engine.db,
        std::slice::from_ref(&key),
        &SectionDetectionProgress::default(),
        &AtomicBool::new(false),
    )
    .expect("the load reads");

    assert_eq!(pool.unreadable(), 1);
    assert_eq!(pool.readable, 0);
    assert!(pool.tracks.is_empty());
    let stored: Vec<u8> = engine
        .db
        .query_row(
            "SELECT track_data FROM gps_tracks WHERE activity_id = ?1",
            [&key],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(stored, damaged, "the load repaired inline");

    let pass = repair_all(&mut engine, 10);

    assert_eq!((pass.handled, pass.from_original), (1, 1), "{pass:?}");
    assert_eq!(engine.get_gps_track(&key), Some(whole));
}

/// A ride read from a file whose original is no longer kept, so neither the
/// original nor a source holds its parts.
fn unkept_ride(engine: &mut PersistentEngine) -> String {
    let key = file_ride(engine, 0);
    engine
        .db
        .execute("DELETE FROM ride_originals WHERE activity_id = ?1", [&key])
        .unwrap();
    key
}

/// Seal the library's rides into `dir`, as a backup run stages them.
fn seal_packs(engine: &PersistentEngine, dir: &std::path::Path) -> Sealing {
    let sealing = cheap_sealing(b"1234");
    run_pack_backup(&engine.db, dir, &sealing, &mut Counter(40), &|| None).unwrap();
    sealing
}

/// The one pack the engine names for the owed rides, as a carrier hands it
/// back.
fn owed_pack(engine: &PersistentEngine, dir: &std::path::Path) -> Vec<u8> {
    let names = packs_owed_repair(&engine.db).unwrap();
    assert_eq!(names.len(), 1, "{names:?}");
    std::fs::read(dir.join(&names[0])).unwrap()
}

#[test]
fn a_damaged_track_with_no_original_or_source_comes_back_from_its_pack() {
    let (_dir, mut engine) = engine();
    let key = unkept_ride(&mut engine);
    let whole = engine.get_gps_track(&key).expect("a track");
    let packs = TempDir::new().unwrap();
    let sealing = seal_packs(&engine, packs.path());
    assert!(packs_owed_repair(&engine.db).unwrap().is_empty());
    break_track(&engine, &key);
    assert_eq!(
        engine.get_gps_track(&key),
        None,
        "the damaged track is refused"
    );
    let bytes = owed_pack(&engine, packs.path());

    let pass = repair_from_pack(&mut engine, &bytes, &sealing.dek).unwrap();

    assert_eq!(engine.get_gps_track(&key), Some(whole));
    assert_eq!(owed_rows(&engine), 0);
    assert_eq!((pass.handled, pass.from_pack), (1, 1), "{pass:?}");
    let run = run_row(&engine);
    assert_eq!((run.handled, run.changed, run.failed), (1, 1, 0));
}

/// Scenario: the pass runs before a carrier is reached, then the pack comes.
/// Expected behaviour: without the pack the ride is marked lost, as before;
/// once its pack is offered the lost track is tried again and written back.
#[test]
fn a_track_marked_lost_comes_back_once_its_pack_is_offered() {
    let (_dir, mut engine) = engine();
    let key = unkept_ride(&mut engine);
    let whole = engine.get_gps_track(&key).expect("a track");
    let packs = TempDir::new().unwrap();
    let sealing = seal_packs(&engine, packs.path());
    break_track(&engine, &key);
    assert_eq!(engine.get_gps_track(&key), None);

    let without = repair_all(&mut engine, 10);

    assert_eq!(without.lost, 1, "{without:?}");
    assert_eq!(
        part_repairs::lost_parts(&engine.db, &key).unwrap(),
        vec![Part::Track]
    );
    let bytes = owed_pack(&engine, packs.path());

    let with = repair_from_pack(&mut engine, &bytes, &sealing.dek).unwrap();

    assert_eq!(with.from_pack, 1, "{with:?}");
    assert_eq!(engine.get_gps_track(&key), Some(whole));
    assert!(
        part_repairs::lost_parts(&engine.db, &key)
            .unwrap()
            .is_empty()
    );
    assert_eq!(owed_rows(&engine), 0);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_damaged_series_comes_back_from_its_pack_and_leaves_the_others() {
    let (_dir, mut engine) = engine();
    let key = unkept_ride(&mut engine);
    let watts = series_of(&engine, &key, "watts").expect("a power series");
    let track: Vec<u8> = engine
        .db
        .query_row(
            "SELECT track_data FROM gps_tracks WHERE activity_id = ?1",
            [&key],
            |r| r.get(0),
        )
        .unwrap();
    let packs = TempDir::new().unwrap();
    let sealing = seal_packs(&engine, packs.path());
    break_series(&engine, &key, "watts");
    assert_eq!(series_of(&engine, &key, "watts"), None);
    let bytes = owed_pack(&engine, packs.path());

    let pass = repair_from_pack(&mut engine, &bytes, &sealing.dek).unwrap();

    assert_eq!(pass.from_pack, 1, "{pass:?}");
    assert_eq!(series_of(&engine, &key, "watts"), Some(watts));
    let after: Vec<u8> = engine
        .db
        .query_row(
            "SELECT track_data FROM gps_tracks WHERE activity_id = ?1",
            [&key],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(after, track, "only the damaged part is written");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_pack_under_another_key_is_refused_and_writes_nothing() {
    let (_dir, mut engine) = engine();
    let key = unkept_ride(&mut engine);
    let packs = TempDir::new().unwrap();
    seal_packs(&engine, packs.path());
    break_track(&engine, &key);
    assert_eq!(engine.get_gps_track(&key), None);
    let bytes = owed_pack(&engine, packs.path());
    let other = Dek::from_bytes([3; 32]);

    assert!(repair_from_pack(&mut engine, &bytes, &other).is_err());

    assert_eq!(engine.get_gps_track(&key), None);
    assert!(job_runs(&engine.db).unwrap().is_empty());
}

/// Scenario: a ride's track is marked lost, then written again.
/// Expected behaviour: the activity screen read names the track as lost while
/// the stored track fails its check, and names nothing once it is whole.
#[test]
fn the_screen_read_names_a_lost_track_until_it_is_written_again() {
    use crate::persistence::screens::pooled::activity_detail_data;

    let (_dir, mut engine) = engine();
    let key = file_ride(&mut engine, 0);
    let whole = engine.get_gps_track(&key).expect("a track");
    engine
        .db
        .execute("DELETE FROM ride_originals WHERE activity_id = ?1", [&key])
        .unwrap();
    break_track(&engine, &key);
    assert_eq!(engine.get_gps_track(&key), None);
    let pass = repair_all(&mut engine, 10);
    assert_eq!(pass.lost, 1, "{pass:?}");

    let lost = activity_detail_data(&engine.db, &key, 1);
    assert!(lost.lost_track);
    assert!(lost.lost_series.is_empty());

    engine.restore_stored_track(&key, &whole, None).unwrap();

    let mended = activity_detail_data(&engine.db, &key, 1);
    assert!(!mended.lost_track);
    assert!(mended.lost_series.is_empty());
    repair_all(&mut engine, 10);
    assert_eq!(owed_rows(&engine), 0, "the mark of a whole part is settled");
}

/// Scenario: a ride's series is marked lost.
/// Expected behaviour: the screen read names it by its kind.
#[test]
fn the_screen_read_names_a_lost_series_by_its_kind() {
    use crate::persistence::screens::pooled::activity_detail_data;

    let (_dir, mut engine) = engine();
    let key = file_ride(&mut engine, 0);
    let kind: String = engine
        .db
        .query_row(
            "SELECT kind FROM activity_streams WHERE activity_id = ?1 ORDER BY kind LIMIT 1",
            [&key],
            |r| r.get(0),
        )
        .unwrap();
    part_repairs::mark_lost(&engine.db, &key, &Part::Series(kind.clone()), 1).unwrap();
    assert!(
        activity_detail_data(&engine.db, &key, 1)
            .lost_series
            .is_empty(),
        "a whole series is not named"
    );
    break_series(&engine, &key, &kind);

    let read = activity_detail_data(&engine.db, &key, 1);

    assert_eq!(read.lost_series, vec![kind]);
    assert!(!read.lost_track);
}

/// Change the first digit after `"distance":` in a stored body, leaving it
/// valid JSON that reads as another number, as a flipped bit often does.
fn change_a_digit(engine: &PersistentEngine, key: &str) -> (String, String) {
    let raw: String = engine
        .db
        .query_row(
            "SELECT raw FROM activity_bodies WHERE activity_id = ?1",
            [key],
            |r| r.get(0),
        )
        .unwrap();
    let from = raw.find("\"distance\":").expect("a distance") + "\"distance\":".len();
    let at = from + raw[from..].find(|c: char| c.is_ascii_digit()).unwrap();
    let digit = raw.as_bytes()[at];
    let other = if digit == b'7' { '3' } else { '7' };
    let mut changed = raw.clone();
    changed.replace_range(at..=at, &other.to_string());
    assert!(serde_json::from_str::<serde_json::Value>(&changed).is_ok());
    engine
        .db
        .execute(
            "UPDATE activity_bodies SET raw = ?2 WHERE activity_id = ?1",
            rusqlite::params![key, changed],
        )
        .unwrap();
    (raw, changed)
}

/// Scenario: a digit of a stored body changes, so it still parses.
/// Expected behaviour: the body is refused instead of read, the ride is owed
/// a repair, and the pass rebuilds the body from the kept original.
#[test]
fn a_changed_digit_in_a_stored_body_is_refused_and_repaired_from_the_original() {
    let (_dir, mut engine) = engine();
    let key = file_ride(&mut engine, 0);
    let (whole, changed) = change_a_digit(&engine, &key);
    assert_ne!(whole, changed);

    assert_eq!(engine.get_activity_body(&key), None, "refused, not shown");
    assert!(
        part_repairs::rides_owing(&engine.db)
            .unwrap()
            .contains(&key)
    );

    let pass = repair_all(&mut engine, 10);

    assert_eq!(engine.get_activity_body(&key), Some(whole));
    assert_eq!((pass.handled, pass.from_original), (1, 1), "{pass:?}");
    assert_eq!(owed_rows(&engine), 0);
}

/// Scenario: a body is stored again by an edit that rewrites it.
/// Expected behaviour: the rewritten body reads, because its check follows it.
#[test]
fn a_body_stored_again_reads_back_under_its_new_check() {
    let (_dir, mut engine) = engine();
    let key = file_ride(&mut engine, 0);
    let rows = vec![(
        key.clone(),
        1_700_000_000,
        r#"{"id":"x","distance":1234}"#.to_string(),
    )];
    engine.upsert_activity_bodies(&rows).unwrap();

    assert_eq!(engine.get_activity_body(&key), Some(rows[0].2.clone()));
    let crc: Option<i64> = engine
        .db
        .query_row(
            "SELECT raw_crc FROM activity_bodies WHERE activity_id = ?1",
            [&key],
            |r| r.get(0),
        )
        .unwrap();
    assert!(crc.is_some());
}

fn break_original(engine: &PersistentEngine, key: &str) {
    break_checksum(engine, "ride_originals", "body", "activity_id = ?1", key);
}

/// The length and digest the kept original's row carries.
fn original_digest(engine: &PersistentEngine, key: &str) -> (i64, Vec<u8>) {
    engine
        .db
        .query_row(
            "SELECT raw_len, sha256 FROM ride_originals WHERE activity_id = ?1",
            [key],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap()
}

/// Scenario: a library is backed up, then the stored body of a ride's kept
/// original is damaged and a reader meets it.
/// Expected behaviour: the read answers nothing and the ride owes its original;
/// the pack the engine names for it gives the file back byte for byte, checked
/// against the row's digest, and the row reads again.
#[test]
fn a_damaged_original_comes_back_from_its_pack_byte_for_byte() {
    let (_dir, mut engine) = engine();
    let key = file_ride(&mut engine, 0);
    let whole = original_of(&engine.db, &key).unwrap().expect("an original");
    let digest = original_digest(&engine, &key);
    let packs = TempDir::new().unwrap();
    let sealing = seal_packs(&engine, packs.path());
    break_original(&engine, &key);
    assert_eq!(
        original_of(&engine.db, &key).unwrap(),
        None,
        "the damaged original is refused"
    );
    let bytes = owed_pack(&engine, packs.path());

    let pass = repair_from_pack(&mut engine, &bytes, &sealing.dek).unwrap();

    assert_eq!(original_of(&engine.db, &key).unwrap(), Some(whole));
    assert_eq!(original_digest(&engine, &key), digest);
    assert!(stored_original_of(&engine.db, &key).unwrap().is_some());
    assert_eq!(owed_rows(&engine), 0);
    assert_eq!((pass.handled, pass.from_pack), (1, 1), "{pass:?}");
    let run = run_row(&engine);
    assert_eq!((run.handled, run.changed, run.failed), (1, 1, 0));
}

/// Scenario: the pass meets a damaged original before any pack is offered,
/// then the pack comes.
/// Expected behaviour: with no pack the original still reads as absent and the
/// ride is marked as having lost it; once its pack is offered the original is
/// written back and the mark goes.
#[test]
fn a_lost_original_comes_back_once_its_pack_is_offered() {
    let (_dir, mut engine) = engine();
    let key = file_ride(&mut engine, 0);
    let whole = original_of(&engine.db, &key).unwrap().expect("an original");
    let packs = TempDir::new().unwrap();
    let sealing = seal_packs(&engine, packs.path());
    break_original(&engine, &key);
    assert_eq!(original_of(&engine.db, &key).unwrap(), None);

    let without = repair_all(&mut engine, 10);

    assert_eq!((without.handled, without.lost), (1, 1), "{without:?}");
    assert_eq!(original_of(&engine.db, &key).unwrap(), None);
    assert_eq!(
        part_repairs::lost_parts(&engine.db, &key).unwrap(),
        vec![Part::Original]
    );
    let bytes = owed_pack(&engine, packs.path());

    let with = repair_from_pack(&mut engine, &bytes, &sealing.dek).unwrap();

    assert_eq!(with.from_pack, 1, "{with:?}");
    assert_eq!(original_of(&engine.db, &key).unwrap(), Some(whole));
    assert_eq!(owed_rows(&engine), 0);
}

/// Scenario: a ride's original is replaced by another file after its pack
/// was sealed, and the new one is damaged.
/// Expected behaviour: the pack's file is not the one the row's digest names,
/// so nothing is written and the ride is marked as having lost its original.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_pack_whose_original_is_not_the_kept_one_writes_nothing() {
    let (_dir, mut engine) = engine();
    let key = file_ride(&mut engine, 0);
    let packs = TempDir::new().unwrap();
    let sealing = seal_packs(&engine, packs.path());
    let mut other = outdoor_ride();
    other.start_unix += 3_600;
    crate::persistence::originals::keep_original(
        &engine.db,
        &key,
        crate::persistence::SourceKind::Files,
        "fit",
        &other.to_fit(),
        1,
    )
    .unwrap();
    let digest = original_digest(&engine, &key);
    break_original(&engine, &key);
    assert_eq!(original_of(&engine.db, &key).unwrap(), None);
    let bytes = owed_pack(&engine, packs.path());

    let pass = repair_from_pack(&mut engine, &bytes, &sealing.dek).unwrap();

    assert_eq!((pass.from_pack, pass.lost), (0, 1), "{pass:?}");
    assert_eq!(original_of(&engine.db, &key).unwrap(), None);
    assert_eq!(original_digest(&engine, &key), digest);
}

/// Scenario: a backup runs again after a ride's original was found damaged.
/// Expected behaviour: the month is not sealed again over the pack that still
/// holds the original whole.
#[test]
fn a_month_holding_a_damaged_original_is_not_sealed_again() {
    let (_dir, mut engine) = engine();
    let key = file_ride(&mut engine, 0);
    let packs = TempDir::new().unwrap();
    let sealing = seal_packs(&engine, packs.path());
    break_original(&engine, &key);
    assert_eq!(original_of(&engine.db, &key).unwrap(), None);

    let again = run_pack_backup(
        &engine.db,
        packs.path(),
        &sealing,
        &mut Counter(80),
        &|| None,
    )
    .unwrap();

    assert!(
        again
            .staged
            .iter()
            .all(|object| !object.name.starts_with("veloq-pack-")),
        "{:?}",
        again.staged
    );
}

struct Serves(Result<Option<Vec<u8>>, String>, std::cell::Cell<u32>);

impl crate::net::garmin::redownload::OriginalSource for Serves {
    fn original(&self, _garmin_id: i64) -> Result<Option<Vec<u8>>, String> {
        self.1.set(self.1.get() + 1);
        self.0.clone()
    }
}

/// Scenario: a Garmin ride's original is damaged and no pack holds it.
/// Expected behaviour: the pass asks the source, the file is stored again and
/// reads byte for byte, and the ride is not marked lost.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_damaged_garmin_original_no_pack_holds_is_downloaded_again() {
    let (_dir, mut engine) = engine();
    let key = file_ride(&mut engine, 0);
    let whole = crate::fit::recorded_ride_fit();
    engine
        .db
        .execute(
            "INSERT INTO ride_sources (activity_id, kind, upstream_ref, first_seen) VALUES (?1, 'garmin', '4242', 0)",
            [&key],
        )
        .unwrap();
    break_original(&engine, &key);
    assert_eq!(original_of(&engine.db, &key).unwrap(), None);
    let source = Serves(Ok(Some(whole.clone())), Default::default());

    let pass = repair_all_from(&mut engine, 10, &source);

    assert_eq!(original_of(&engine.db, &key).unwrap(), Some(whole));
    assert_eq!((pass.redownloaded, pass.lost), (1, 0), "{pass:?}");
    assert_eq!(owed_rows(&engine), 0);
    assert!(
        part_repairs::lost_parts(&engine.db, &key)
            .unwrap()
            .is_empty()
    );
}

/// Scenario: the same ride, but its pack holds the original.
/// Expected behaviour: the pack restores it and the source is never asked.
#[test]
fn a_pack_restores_the_original_before_the_source_is_asked() {
    let (_dir, mut engine) = engine();
    let key = file_ride(&mut engine, 0);
    let whole = original_of(&engine.db, &key).unwrap().expect("an original");
    engine
        .db
        .execute(
            "INSERT INTO ride_sources (activity_id, kind, upstream_ref, first_seen) VALUES (?1, 'garmin', '4242', 0)",
            [&key],
        )
        .unwrap();
    let packs = TempDir::new().unwrap();
    let sealing = seal_packs(&engine, packs.path());
    break_original(&engine, &key);
    assert_eq!(original_of(&engine.db, &key).unwrap(), None);
    let source = Serves(Ok(Some(whole.clone())), Default::default());
    let bytes = owed_pack(&engine, packs.path());

    let pass = repair_from_pack_with(&mut engine, &bytes, &sealing.dek, &source).unwrap();

    assert_eq!(pass.from_pack, 1, "{pass:?}");
    assert_eq!(source.1.get(), 0);
    assert_eq!(original_of(&engine.db, &key).unwrap(), Some(whole));
}

/// Scenario: the source refuses the download.
/// Expected behaviour: the original stays unchanged and the ride is marked
/// as having lost it.
#[test]
fn a_refused_download_marks_the_original_lost() {
    let (_dir, mut engine) = engine();
    let key = file_ride(&mut engine, 0);
    engine
        .db
        .execute(
            "INSERT INTO ride_sources (activity_id, kind, upstream_ref, first_seen) VALUES (?1, 'garmin', '4242', 0)",
            [&key],
        )
        .unwrap();
    break_original(&engine, &key);
    assert_eq!(original_of(&engine.db, &key).unwrap(), None);
    let source = Serves(Err("offline".into()), Default::default());

    let pass = repair_all_from(&mut engine, 10, &source);

    assert_eq!((pass.redownloaded, pass.lost), (0, 1), "{pass:?}");
    assert_eq!(source.1.get(), 1);
    assert_eq!(original_of(&engine.db, &key).unwrap(), None);
    assert_eq!(
        part_repairs::lost_parts(&engine.db, &key).unwrap(),
        vec![Part::Original]
    );
}

/// Scenario: the ride has no Garmin source.
/// Expected behaviour: the source is never asked and the ride is marked lost.
#[test]
fn a_ride_with_no_serving_source_is_marked_lost_without_asking() {
    let (_dir, mut engine) = engine();
    let key = file_ride(&mut engine, 0);
    break_original(&engine, &key);
    assert_eq!(original_of(&engine.db, &key).unwrap(), None);
    let source = Serves(Ok(Some(vec![1])), Default::default());

    let pass = repair_all_from(&mut engine, 10, &source);

    assert_eq!((pass.redownloaded, pass.lost), (0, 1), "{pass:?}");
    assert_eq!(source.1.get(), 0);
}

/// Waits until a pass started on the global engine has returned.
fn wait_until_idle(running: &std::sync::atomic::AtomicBool) {
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(30);
    while running.load(std::sync::atomic::Ordering::SeqCst) {
        assert!(
            std::time::Instant::now() < deadline,
            "the pass never finished"
        );
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
}

/// Scenario: a ride whose track is damaged while its original is kept, noted
/// by a reader, and the screens listening for the engine to say what moved.
///
/// Expected behaviour: the pass announces that activities were stored once it
/// has written the track back from the original.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_repair_pass_announces_the_parts_it_rewrote() {
    use crate::observer::{recorder::Recorder, set_observer};
    use crate::persistence::with_persistent_engine;

    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("repair_announce.db");
    let recorder = Recorder::new();
    set_observer(Some(recorder.clone()));
    with_persistent_engine(|engine| {
        let key = file_ride(engine, 0);
        break_track(engine, &key);
        assert_eq!(engine.get_gps_track(&key), None);
    })
    .unwrap();

    // The reader's note may already have started the pass, which then finds
    // this start refused as busy; either way one pass runs to the end.
    let _ = start_pass();
    wait_until_idle(&super::RUNNING);
    assert_eq!(recorder.count("activities_stored"), 1);
    set_observer(None);
}
