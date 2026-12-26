//! Scenario: a Garmin ride's kept original no longer matches its digest.
//!
//! Expected behaviour: the file is downloaded again and read back byte for
//! byte; a source that refuses, serves a non-FIT file or is not Garmin leaves
//! the ride as it was.

use super::{Backfilled, OriginalSource, Redownloaded, backfill_owed, redownload_original};
use crate::persistence::PersistentEngine;
use crate::persistence::originals::{keep_original, original_of};

struct Serves(Result<Option<Vec<u8>>, String>);

impl OriginalSource for Serves {
    fn original(&self, _garmin_id: i64) -> Result<Option<Vec<u8>>, String> {
        self.0.clone()
    }
}

/// Note that the ride `key` holds the Garmin activity `garmin_id`, as the pull
/// notes it when it stores the original.
fn held_by_garmin(engine: &PersistentEngine, key: &str, garmin_id: &str) {
    crate::persistence::ride_sources::record(
        &engine.db,
        key,
        crate::persistence::SourceKind::Garmin,
        "",
        garmin_id,
        1,
    )
    .unwrap();
}

/// Connect intervals.icu under account `a1`, so a ride it holds under no
/// account is one the connected source names and its own pass asks for.
fn connect_intervals(engine: &PersistentEngine) {
    crate::persistence::library_sources::add(
        &engine.db,
        crate::persistence::library_sources::FfiSourceKind::Intervals,
        None,
        Some("a1"),
        1,
    )
    .unwrap();
}

fn damaged(key: &str, fit: &[u8]) -> PersistentEngine {
    let engine = PersistentEngine::in_memory().expect("engine");
    keep_original(
        &engine.db,
        key,
        crate::persistence::SourceKind::Garmin,
        "fit",
        fit,
        1,
    )
    .unwrap();
    engine
        .db
        .execute(
            "UPDATE ride_originals SET body = x'0102030405' WHERE activity_id = ?1",
            [key],
        )
        .unwrap();
    assert_eq!(original_of(&engine.db, key).unwrap(), None);
    engine
}

#[test]
fn a_damaged_garmin_original_is_downloaded_again() {
    let fit = crate::fit::recorded_ride_fit();
    let key = "src-garmin-4242";
    let engine = damaged(key, &fit);
    held_by_garmin(&engine, key, "4242");

    let outcome = redownload_original(&engine.db, key, &Serves(Ok(Some(fit.clone()))), 9).unwrap();

    assert_eq!(outcome, Redownloaded::Downloaded);
    assert_eq!(original_of(&engine.db, key).unwrap(), Some(fit));
}

#[test]
fn a_refused_download_leaves_the_ride_unchanged_and_says_so() {
    let fit = crate::fit::recorded_ride_fit();
    let key = "src-garmin-4242";
    let engine = damaged(key, &fit);
    held_by_garmin(&engine, key, "4242");

    let refused = redownload_original(&engine.db, key, &Serves(Err("offline".into())), 9).unwrap();
    let none = redownload_original(&engine.db, key, &Serves(Ok(None)), 9).unwrap();
    let junk =
        redownload_original(&engine.db, key, &Serves(Ok(Some(b"not a fit".to_vec()))), 9).unwrap();

    assert!(matches!(refused, Redownloaded::Unavailable(_)));
    assert!(matches!(none, Redownloaded::Refused(_)));
    assert!(matches!(junk, Redownloaded::Refused(_)));
    assert_eq!(original_of(&engine.db, key).unwrap(), None);
}

#[test]
fn an_intact_original_is_not_downloaded() {
    let fit = crate::fit::recorded_ride_fit();
    let engine = PersistentEngine::in_memory().expect("engine");
    keep_original(
        &engine.db,
        "src-garmin-7",
        crate::persistence::SourceKind::Garmin,
        "fit",
        &fit,
        1,
    )
    .unwrap();
    let other = Serves(Ok(Some(b"x".to_vec())));

    let outcome = redownload_original(&engine.db, "src-garmin-7", &other, 9).unwrap();

    assert_eq!(outcome, Redownloaded::Intact);
    assert_eq!(original_of(&engine.db, "src-garmin-7").unwrap(), Some(fit));
}

#[test]
fn a_linked_ride_names_its_garmin_activity_through_its_source_row() {
    let fit = crate::fit::recorded_ride_fit();
    let engine = damaged("i123", &fit);
    crate::persistence::ride_sources::record(
        &engine.db,
        "i123",
        crate::persistence::SourceKind::Garmin,
        "",
        "4242",
        1,
    )
    .unwrap();

    let outcome =
        redownload_original(&engine.db, "i123", &Serves(Ok(Some(fit.clone()))), 9).unwrap();

    assert_eq!(outcome, Redownloaded::Downloaded);
    assert_eq!(original_of(&engine.db, "i123").unwrap(), Some(fit));
}

/// A Garmin ride stored with no original, as one stored before every file was
/// kept: the row and its Garmin source, no file.
fn stored_without_original(engine: &mut PersistentEngine, garmin_id: i64) -> String {
    let listed: crate::net::garmin::wire::ListedActivity =
        serde_json::from_value(serde_json::json!({
            "activityId": garmin_id,
            "activityName": "Lake loop",
            "startTimeLocal": "2026-03-14 09:00:00",
            "startTimeGMT": "2026-03-14 07:00:00",
            "activityType": {"typeKey": "cycling"},
            "duration": 99.0,
            "elapsedDuration": 99.0,
            "distance": 1.0
        }))
        .unwrap();
    let fit = crate::fit::synthetic::outdoor_ride().to_fit();
    crate::net::garmin::ingest::ingest_into(engine, &listed, &fit).expect("stored");
    let key = crate::persistence::origin::garmin_source_key(garmin_id);
    crate::persistence::originals::drop_original(&engine.db, &key).unwrap();
    key
}

/// Counts the requests it is asked, so a test can see what was not asked again.
struct Counting {
    answer: Result<Option<Vec<u8>>, String>,
    asked: std::cell::RefCell<Vec<i64>>,
}

impl Counting {
    fn new(answer: Result<Option<Vec<u8>>, String>) -> Self {
        Self {
            answer,
            asked: Default::default(),
        }
    }
}

impl OriginalSource for Counting {
    fn original(&self, garmin_id: i64) -> Result<Option<Vec<u8>>, String> {
        self.asked.borrow_mut().push(garmin_id);
        self.answer.clone()
    }
}

#[test]
fn a_stored_garmin_ride_with_no_original_is_asked_for_and_kept() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    let key = stored_without_original(&mut engine, 4242);
    let fit = crate::fit::synthetic::outdoor_ride().to_fit();
    let source = Counting::new(Ok(Some(fit.clone())));

    let done = backfill_owed(&engine.db, &source, 10, 9).unwrap();

    assert_eq!(
        done,
        Backfilled {
            kept: 1,
            refused: 0,
            stopped: false,
            items: vec![crate::persistence::job_runs::RunItem::activity(
                crate::persistence::job_runs::RunItemRole::Changed,
                key.as_str(),
            )],
        }
    );
    assert_eq!(original_of(&engine.db, &key).unwrap(), Some(fit));
    let again = backfill_owed(&engine.db, &source, 10, 9).unwrap();
    assert_eq!(again, Backfilled::default());
    assert_eq!(*source.asked.borrow(), vec![4242]);
}

#[test]
fn a_ride_garmin_refuses_is_marked_and_not_asked_for_again() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    let key = stored_without_original(&mut engine, 4242);
    let source = Counting::new(Ok(None));

    let first = backfill_owed(&engine.db, &source, 10, 9).unwrap();
    let second = backfill_owed(&engine.db, &source, 10, 10).unwrap();

    assert_eq!(first.refused, 1);
    assert_eq!(second, Backfilled::default());
    assert_eq!(*source.asked.borrow(), vec![4242]);
    assert_eq!(original_of(&engine.db, &key).unwrap(), None);
}

#[test]
fn a_download_that_cannot_be_made_stops_the_pass_and_marks_nothing() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    stored_without_original(&mut engine, 4242);
    stored_without_original(&mut engine, 4243);
    let source = Counting::new(Err("rate limited".into()));

    let first = backfill_owed(&engine.db, &source, 10, 9).unwrap();
    let after = Counting::new(Ok(None));
    let second = backfill_owed(&engine.db, &after, 10, 10).unwrap();

    assert!(first.stopped);
    assert_eq!(source.asked.borrow().len(), 1);
    assert_eq!(second.refused, 2);
}

#[test]
fn a_ride_intervals_holds_is_left_to_its_own_backfill() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    connect_intervals(&engine);
    let key = stored_without_original(&mut engine, 4242);
    crate::persistence::ride_sources::record(
        &engine.db,
        &key,
        crate::persistence::SourceKind::Intervals,
        "",
        "i77",
        1,
    )
    .unwrap();
    let source = Counting::new(Ok(None));

    let done = backfill_owed(&engine.db, &source, 10, 9).unwrap();

    assert_eq!(done, Backfilled::default());
    assert!(source.asked.borrow().is_empty());
}

/// Records the intervals.icu link on a stored ride, and that intervals.icu
/// answered it holds no file.
fn linked_and_refused_by_intervals(engine: &PersistentEngine, key: &str) {
    connect_intervals(engine);
    crate::persistence::ride_sources::record(
        &engine.db,
        key,
        crate::persistence::SourceKind::Intervals,
        "",
        "i77",
        1,
    )
    .unwrap();
    crate::persistence::originals::mark_original_absent(&engine.db, key, 2).unwrap();
}

#[test]
fn a_ride_intervals_has_no_file_for_is_asked_of_garmin_and_kept() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    let key = stored_without_original(&mut engine, 4242);
    linked_and_refused_by_intervals(&engine, &key);
    let fit = crate::fit::synthetic::outdoor_ride().to_fit();
    let source = Counting::new(Ok(Some(fit.clone())));

    let done = backfill_owed(&engine.db, &source, 10, 9).unwrap();

    assert_eq!(done.kept, 1);
    assert_eq!(*source.asked.borrow(), vec![4242]);
    assert_eq!(original_of(&engine.db, &key).unwrap(), Some(fit));
}

#[test]
fn a_ride_both_sources_refuse_is_asked_of_garmin_once() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    let key = stored_without_original(&mut engine, 4242);
    linked_and_refused_by_intervals(&engine, &key);
    let source = Counting::new(Ok(None));

    let first = backfill_owed(&engine.db, &source, 10, 9).unwrap();
    let second = backfill_owed(&engine.db, &source, 10, 10).unwrap();

    assert_eq!(first.refused, 1);
    assert_eq!(second, Backfilled::default());
    assert_eq!(*source.asked.borrow(), vec![4242]);
    assert_eq!(
        crate::persistence::originals::garmin_originals_owed_count(&engine.db).unwrap(),
        0
    );
}

#[test]
fn garmins_refusal_does_not_hide_the_ride_from_the_intervals_pass() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    connect_intervals(&engine);
    let key = stored_without_original(&mut engine, 4242);
    crate::persistence::ride_sources::record(
        &engine.db,
        &key,
        crate::persistence::SourceKind::Intervals,
        "",
        "i77",
        1,
    )
    .unwrap();
    crate::persistence::originals::mark_garmin_original_absent(&engine.db, &key, 2).unwrap();

    let owed = crate::persistence::originals::originals_owed(&engine.db).unwrap();

    assert_eq!(owed.len(), 1);
    assert_eq!(owed[0].activity_id, key);
}

#[test]
fn a_pass_that_keeps_two_files_and_loses_the_connection_records_a_run_with_one_left() {
    use crate::net::original_backfill::Stopped;
    use crate::persistence::job_runs::{BackgroundJob, FfiRunEnd, RunOutcome, job_runs};
    let engine = PersistentEngine::in_memory().expect("engine");
    let done = Backfilled {
        kept: 2,
        refused: 0,
        stopped: true,
        ..Default::default()
    };

    super::record_pass(&engine.db, 3, &done, Some(&Stopped::Offline), 1_000);

    let runs = job_runs(&engine.db).unwrap();
    assert_eq!(runs.len(), 1);
    let run = &runs[0];
    assert_eq!(run.job, BackgroundJob::OriginalFiles);
    assert_eq!((run.handled, run.changed, run.retired), (3, 2, 0));
    assert_eq!(run.left, Some(1));
    assert_eq!(run.outcome, RunOutcome::Deferred);
    assert_eq!(run.ended_because, Some(FfiRunEnd::Offline));
}

#[test]
fn a_pass_that_walks_its_whole_queue_records_a_complete_run() {
    use crate::persistence::job_runs::{RunOutcome, job_runs};
    let engine = PersistentEngine::in_memory().expect("engine");
    let done = Backfilled {
        kept: 1,
        refused: 1,
        stopped: false,
        ..Default::default()
    };

    super::record_pass(&engine.db, 2, &done, None, 1_000);

    let run = job_runs(&engine.db).unwrap().remove(0);
    assert_eq!(
        (run.outcome, run.left, run.retired),
        (RunOutcome::Complete, Some(0), 0)
    );
}

#[test]
fn the_garmin_queue_counts_toward_the_original_files_owed() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    stored_without_original(&mut engine, 4242);

    let rows = crate::persistence::screens::jobs_list_data_under(
        &engine.db,
        &crate::persistence::job_registry::LiveJobs::resting(),
    )
    .unwrap()
    .rows;
    let row = rows
        .iter()
        .find(|row| row.job == crate::persistence::job_runs::BackgroundJob::OriginalFiles)
        .unwrap();

    assert_eq!(row.owed, 1);
}
