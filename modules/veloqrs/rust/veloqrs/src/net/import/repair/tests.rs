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
use crate::persistence::job_runs::{RunItemRole, job_runs};
use crate::persistence::origin::file_source_key;
use crate::persistence::originals::{original_of, stored_original_of};
use crate::persistence::seal::Sealing;
use crate::persistence::seal::pack_run::run_pack_backup;
use crate::persistence::seal::tests::{Counter, cheap_sealing};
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
    file_ride_of(engine, &ride)
}

fn file_ride_of(engine: &mut PersistentEngine, ride: &crate::fit::synthetic::Activity) -> String {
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

/// The items the newest repair run kept.
fn run_items(engine: &PersistentEngine) -> Vec<(RunItemRole, String, String, Option<String>)> {
    let newest =
        crate::persistence::job_runs::job_run_history_of(&engine.db, BackgroundJob::PartRepair, 1)
            .unwrap()
            .into_iter()
            .next()
            .expect("a history row");
    crate::persistence::job_runs::job_run_items(&engine.db, newest.id.0)
        .unwrap()
        .expect("the run kept its items")
        .items
        .into_iter()
        .map(|item| (item.role, item.id, item.detail, item.reason))
        .collect()
}

#[test]
fn a_repair_run_names_each_part_and_where_its_good_copy_came_from() {
    let (_dir, mut engine) = engine();
    let key = file_ride(&mut engine, 0);
    break_track(&engine, &key);
    assert_eq!(engine.get_gps_track(&key), None);

    repair_all(&mut engine, 10);

    assert_eq!(
        run_items(&engine),
        vec![(
            RunItemRole::Changed,
            key,
            "track".to_string(),
            Some("fromOriginal".to_string())
        )]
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
    assert_eq!(run_row(&engine).retired, 0);
    assert_eq!(
        run_items(&engine)
            .into_iter()
            .map(|item| item.0)
            .collect::<Vec<_>>(),
        vec![RunItemRole::Skipped]
    );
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
fn a_track_a_rebuild_lost_comes_back_from_the_kept_original() {
    let (_dir, mut engine) = engine();
    let lost = file_ride(&mut engine, 0);
    let removed = file_ride(&mut engine, 86_400);
    let whole = engine.get_gps_track(&lost).expect("a track");
    for key in [&lost, &removed] {
        engine
            .db
            .execute("DELETE FROM gps_tracks WHERE activity_id = ?1", [key])
            .unwrap();
    }
    part_repairs::owe_after_rebuild(&engine.db, &lost, &Part::Track, 1).unwrap();

    assert!(part_repairs::fails_check(&engine.db, &lost, &Part::Track).unwrap());
    assert!(
        !part_repairs::fails_check(&engine.db, &removed, &Part::Track).unwrap(),
        "a part removed on purpose and not marked has nothing to fail"
    );

    let pass = repair_all(&mut engine, 10);

    assert_eq!(engine.get_gps_track(&lost), Some(whole));
    assert_eq!(engine.get_gps_track(&removed), None);
    assert_eq!((pass.handled, pass.from_original), (1, 1), "{pass:?}");
    assert_eq!(owed_rows(&engine), 0);
}

#[test]
fn a_track_a_rebuild_lost_and_nothing_holds_is_marked_lost_and_unstamped() {
    let (_dir, mut engine) = engine();
    let key = file_ride(&mut engine, 0);
    engine
        .db
        .execute("DELETE FROM ride_originals WHERE activity_id = ?1", [&key])
        .unwrap();
    engine
        .db
        .execute("DELETE FROM gps_tracks WHERE activity_id = ?1", [&key])
        .unwrap();
    part_repairs::owe_after_rebuild(&engine.db, &key, &Part::Track, 1).unwrap();

    let pass = repair_all(&mut engine, 10);

    assert_eq!((pass.handled, pass.lost), (1, 1), "{pass:?}");
    assert_eq!(
        part_repairs::unreadable_parts(&engine.db, &key).unwrap(),
        vec![Part::Track],
        "the screen says the track could not be read"
    );
    let stamped: i64 = engine
        .db
        .query_row(
            "SELECT count(*) FROM ride_parts WHERE activity_id = ?1 AND part = 'track'",
            [&key],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(stamped, 0, "no source gives a track the ride does not hold");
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
    run_pack_backup(&engine.db, dir, &sealing, &mut Counter(40), &|| None, &[]).unwrap();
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

/// Scenario: a ride's track is written again as a different line, by a repair
/// or a re-derivation, while its signature row still draws the old one.
/// Expected behaviour: the signature is rebuilt from the new line, and the ride
/// owes its route a regrouping from it.
#[test]
fn a_track_written_again_levels_its_signature_and_owes_a_regroup() {
    let (_dir, mut engine) = engine();
    let key = file_ride(&mut engine, 0);
    let whole = engine.get_gps_track(&key).expect("a track");
    let shorter = whole[..whole.len() / 2].to_vec();
    let before = crate::persistence::activity::pooled::signature(&engine.db, &key)
        .expect("a signature is stored with the ride");
    engine.moved_tracks.clear();
    engine.set_groups_dirty(false);

    engine.restore_stored_track(&key, &shorter, None).unwrap();

    let after = crate::persistence::activity::pooled::signature(&engine.db, &key)
        .expect("a signature stands");
    let expected = tracematch::RouteSignature::from_points(&key, &shorter, &engine.match_config)
        .expect("the shorter line still signs");
    assert_eq!(after.points, expected.points);
    assert_ne!(after.points, before.points);
    assert!(engine.moved_tracks.contains_key(&key));
    assert!(engine.groups_dirty);

    engine.moved_tracks.clear();
    engine.set_groups_dirty(false);
    engine.restore_stored_track(&key, &shorter, None).unwrap();
    assert!(
        !engine.moved_tracks.contains_key(&key) && !engine.groups_dirty,
        "the same line again moves nothing"
    );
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

/// Scenario: a stored body is damaged and nothing holds a good copy.
/// Expected behaviour: the detail read says the details are lost, with the
/// day the ride started and when the loss was found, and no download is
/// owed. Before the repair has run it still reads as not held.
#[test]
fn a_body_nothing_can_rebuild_reads_as_details_lost_with_its_day() {
    let (_dir, mut engine) = engine();
    let key = file_ride(&mut engine, 0);
    engine
        .db
        .execute("DELETE FROM ride_originals WHERE activity_id = ?1", [&key])
        .unwrap();
    change_a_digit(&engine, &key);
    let read = |engine: &PersistentEngine| {
        crate::persistence::activities::pooled::activity_read(&engine.db, &key).unwrap()
    };

    assert_eq!(engine.get_activity_body(&key), None);
    assert_eq!(read(&engine), crate::FfiActivityRead::NotHeld);

    repair_all(&mut engine, 10);

    let crate::FfiActivityRead::DetailsLost { gone } = read(&engine) else {
        panic!("expected details lost, got {:?}", read(&engine));
    };
    assert!(gone.at.is_some());
    assert_eq!(gone.cause, None);
    let metrics_day: Option<String> = engine
        .db
        .query_row(
            "SELECT date(date, 'unixepoch') FROM activity_metrics WHERE activity_id = ?1",
            [&key],
            |r| r.get(0),
        )
        .unwrap();
    assert!(metrics_day.is_some(), "the ride keeps its metrics row");
    assert_eq!(gone.start_day, metrics_day);
    assert!(gone.sport_type.is_some());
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

    // The served text is kept as it came, with no figure the file did not give.
    assert_eq!(
        engine.get_activity_body(&key).as_deref(),
        Some(r#"{"id":"x","distance":1234}"#)
    );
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
        &[],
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

/// Scenario: Garmin answers that it holds no file for the ride.
/// Expected behaviour: the original stays unchanged and the ride is marked
/// as having lost it.
#[test]
fn a_download_garmin_holds_no_file_for_marks_the_original_lost() {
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
    let source = Serves(Ok(None), Default::default());

    let pass = repair_all_from(&mut engine, 10, &source);

    assert_eq!((pass.redownloaded, pass.lost), (0, 1), "{pass:?}");
    assert_eq!(source.1.get(), 1);
    assert_eq!(original_of(&engine.db, &key).unwrap(), None);
    assert_eq!(
        part_repairs::lost_parts(&engine.db, &key).unwrap(),
        vec![Part::Original]
    );
}

/// Scenario: the phone is offline, or holds no Garmin key, when the repair
/// runs, and the next pass finds Garmin reachable.
/// Expected behaviour: the first pass leaves the original owed and not lost,
/// and the second downloads it.
#[test]
fn an_unreachable_source_leaves_the_original_owed_until_a_later_pass() {
    let (_dir, mut engine) = engine();
    let mut ride = outdoor_ride();
    // A download without a file_id is refused as not a FIT file.
    ride.time_created = Some(ride.start_unix);
    let key = file_ride_of(&mut engine, &ride);
    let whole = original_of(&engine.db, &key).unwrap().expect("an original");
    engine
        .db
        .execute(
            "INSERT INTO ride_sources (activity_id, kind, upstream_ref, first_seen) VALUES (?1, 'garmin', '4242', 0)",
            [&key],
        )
        .unwrap();
    break_original(&engine, &key);
    assert_eq!(original_of(&engine.db, &key).unwrap(), None);
    let offline = Serves(Err("offline".into()), Default::default());

    let first = repair_all_from(&mut engine, 10, &offline);

    assert_eq!((first.lost, first.failed), (0, 1), "{first:?}");
    assert_eq!(offline.1.get(), 1);
    assert!(
        part_repairs::lost_parts(&engine.db, &key)
            .unwrap()
            .is_empty()
    );
    assert_eq!(part_repairs::owed_count(&engine.db).unwrap(), 1);

    let online = Serves(Ok(Some(whole.clone())), Default::default());
    let second = repair_all_from(&mut engine, 10, &online);

    assert_eq!((second.redownloaded, second.lost), (1, 0), "{second:?}");
    assert_eq!(original_of(&engine.db, &key).unwrap(), Some(whole));
    assert_eq!(part_repairs::owed_count(&engine.db).unwrap(), 0);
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
