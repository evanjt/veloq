//! Scenario: a job's standing errors are read grouped by the reason the
//! athlete can act on, each with the activities it affects.
//!
//! Expected behaviour: a failure that later lands is in no group, a text
//! no rule knows reads as other and never crosses as text, a job that owns no
//! store reads empty, and the activities under a reason page by keyset
//! without repeating or skipping a row.

use super::{
    FfiFailureCursor, FfiJobFailureCount, FfiJobFailureReason as Reason, job_failure_activities,
    job_failures, reason_of,
};
use crate::persistence::PersistentEngine;
use crate::persistence::TrackRefusalKind;
use crate::persistence::attempts::{JobKey, Release};
use crate::persistence::import_runs::{FfiImportReason as Import, Refusal};
use crate::persistence::job_runs::BackgroundJob;
use crate::persistence::start::FfiStartOutcome;

fn census(engine: &PersistentEngine, id: &str, start: &str) {
    engine
        .db
        .execute(
            "INSERT INTO activity_census (athlete_id, intervals_id, start_date_local, icu_sync_date)
             VALUES ('ath', ?1, ?2, 'v1')",
            rusqlite::params![id, start],
        )
        .unwrap();
}

fn body(engine: &PersistentEngine, id: &str, name: &str, start: &str) {
    engine
        .db
        .execute(
            "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, 0, ?2)",
            rusqlite::params![
                id,
                format!(r#"{{"name":"{name}","start_date_local":"{start}","type":"Ride"}}"#)
            ],
        )
        .unwrap();
}

fn refuse(engine: &PersistentEngine, ids: &[&str], kind: TrackRefusalKind) {
    let refusals: Vec<_> = ids.iter().map(|id| (id.to_string(), kind)).collect();
    engine.record_track_refusals("ath", &refusals).unwrap();
}

fn fail(engine: &PersistentEngine, key: JobKey, refusal: FfiStartOutcome, error: &str) {
    engine.claim_job(&key, 1_000).unwrap();
    engine
        .release_job(&key, Release::failed(refusal, Some(error)), 2_000)
        .unwrap();
}

fn counts(engine: &PersistentEngine, job: BackgroundJob) -> Vec<(Reason, u32)> {
    job_failures(&engine.db, job)
        .unwrap()
        .into_iter()
        .map(|FfiJobFailureCount { reason, activities }| (reason, activities))
        .collect()
}

#[test]
fn refused_tracks_and_failed_series_read_by_reason_and_a_landed_one_reads_in_none() {
    let engine = PersistentEngine::in_memory().unwrap();
    for (id, day) in [("a1", "01"), ("a2", "02"), ("a3", "03")] {
        census(&engine, id, &format!("2026-03-{day}T07:00:00"));
    }
    refuse(&engine, &["a1", "a2", "a3"], TrackRefusalKind::NoTrack);
    for id in ["s1", "s2", "s3"] {
        let key = JobKey::new("streams", &[id, "watts"]);
        if id == "s3" {
            fail(
                &engine,
                key.clone(),
                FfiStartOutcome::Failed,
                "transport error: down",
            );
            engine.release_job(&key, Release::Done, 3_000).unwrap();
        } else {
            fail(
                &engine,
                key,
                FfiStartOutcome::Offline,
                "transport error: down",
            );
        }
    }

    assert_eq!(
        counts(&engine, BackgroundJob::Sync),
        vec![(Reason::NoTrack, 3)]
    );
    assert_eq!(
        counts(&engine, BackgroundJob::StreamBackfill),
        vec![(Reason::Offline, 2)]
    );
}

#[test]
fn reasons_are_largest_first_and_each_activity_counts_once() {
    let engine = PersistentEngine::in_memory().unwrap();
    census(&engine, "a1", "2026-03-01T07:00:00");
    census(&engine, "a2", "2026-03-02T07:00:00");
    census(&engine, "a3", "2026-03-03T07:00:00");
    refuse(&engine, &["a1"], TrackRefusalKind::TooShort);
    refuse(&engine, &["a2", "a3"], TrackRefusalKind::NoTrack);
    // Two keys of one activity under one reason are one activity.
    fail(
        &engine,
        JobKey::new("detail", &["d1"]),
        FfiStartOutcome::Failed,
        "unauthorized (401)",
    );
    fail(
        &engine,
        JobKey::new("intervals", &["d1"]),
        FfiStartOutcome::Failed,
        "unauthorized (401)",
    );

    assert_eq!(
        counts(&engine, BackgroundJob::Sync),
        vec![
            (Reason::NoTrack, 2),
            (Reason::SignInExpired, 1),
            (Reason::TooShort, 1)
        ]
    );
}

#[test]
fn a_lease_with_no_failure_behind_it_is_no_error() {
    let engine = PersistentEngine::in_memory().unwrap();
    engine
        .claim_job(&JobKey::new("detail", &["held"]), 1_000)
        .unwrap();
    assert!(counts(&engine, BackgroundJob::Sync).is_empty());
}

#[test]
fn an_error_no_rule_matches_reads_as_other_never_as_its_text() {
    let engine = PersistentEngine::in_memory().unwrap();
    fail(
        &engine,
        JobKey::new("detail", &["x1"]),
        FfiStartOutcome::Failed,
        "the gizmo exploded in a way no rule names",
    );
    assert_eq!(
        counts(&engine, BackgroundJob::Sync),
        vec![(Reason::Other, 1)]
    );
}

#[test]
fn each_error_text_the_engine_writes_reads_as_its_reason() {
    let cases = [
        (
            "unauthorized (401)",
            FfiStartOutcome::Failed,
            Reason::SignInExpired,
        ),
        (
            "unauthorized",
            FfiStartOutcome::NotConfigured,
            Reason::SignInExpired,
        ),
        (
            "rate limited (429) after retries",
            FfiStartOutcome::Failed,
            Reason::ServerRefused,
        ),
        (
            "HTTP 500: oops",
            FfiStartOutcome::Failed,
            Reason::ServerRefused,
        ),
        ("HTTP 404: none", FfiStartOutcome::Failed, Reason::NotFound),
        (
            "transport error: timed out",
            FfiStartOutcome::Failed,
            Reason::Offline,
        ),
        (
            "transport error: x",
            FfiStartOutcome::Offline,
            Reason::Offline,
        ),
        (
            "device storage is full: no space",
            FfiStartOutcome::Failed,
            Reason::StorageFull,
        ),
        (
            "file error: bad",
            FfiStartOutcome::Failed,
            Reason::UnreadableFile,
        ),
        (
            "decode error: eof",
            FfiStartOutcome::Failed,
            Reason::UnreadableFile,
        ),
        (
            "local read failed: x",
            FfiStartOutcome::Failed,
            Reason::Other,
        ),
    ];
    for (text, refusal, reason) in cases {
        assert_eq!(
            reason_of(Some(&format!("{refusal:?}")), Some(text)),
            reason,
            "{text}"
        );
    }
    assert_eq!(reason_of(None, None), Reason::Other);
}

#[test]
fn the_server_holding_no_file_reads_as_not_found_for_the_originals_job() {
    let engine = PersistentEngine::in_memory().unwrap();
    crate::persistence::originals::mark_original_absent(&engine.db, "o1", 5).unwrap();
    assert_eq!(
        counts(&engine, BackgroundJob::OriginalFiles),
        vec![(Reason::NotFound, 1)]
    );
}

#[test]
fn a_job_that_owns_no_store_reads_no_reasons_whatever_is_stored() {
    let engine = PersistentEngine::in_memory().unwrap();
    census(&engine, "a1", "2026-03-01T07:00:00");
    refuse(&engine, &["a1"], TrackRefusalKind::NoTrack);
    for job in [
        BackgroundJob::PassRecount,
        BackgroundJob::LibraryCheck,
        BackgroundJob::Backup,
    ] {
        assert!(counts(&engine, job).is_empty(), "{}", job.token());
        assert!(
            job_failure_activities(&engine.db, job, Reason::NoTrack, None, 50)
                .unwrap()
                .is_empty()
        );
    }
}

#[test]
fn activities_under_a_reason_come_newest_first_and_pages_neither_repeat_nor_skip() {
    let engine = PersistentEngine::in_memory().unwrap();
    // Two share a start, so the page boundary falls inside a tie.
    let rows = [
        ("t1", "2026-03-01T07:00:00"),
        ("t2", "2026-03-05T07:00:00"),
        ("t3", "2026-03-05T07:00:00"),
        ("t4", "2026-03-09T07:00:00"),
        ("t5", "2026-03-03T07:00:00"),
    ];
    for (id, start) in rows {
        census(&engine, id, start);
        body(&engine, id, &format!("Ride {id}"), start);
    }
    refuse(
        &engine,
        &["t1", "t2", "t3", "t4", "t5"],
        TrackRefusalKind::NoTrack,
    );
    census(&engine, "other", "2026-04-01T07:00:00");
    refuse(&engine, &["other"], TrackRefusalKind::TooShort);

    let mut seen = Vec::new();
    let mut after: Option<FfiFailureCursor> = None;
    for _ in 0..5 {
        let page = job_failure_activities(
            &engine.db,
            BackgroundJob::Sync,
            Reason::NoTrack,
            after.as_ref(),
            2,
        )
        .unwrap();
        if page.is_empty() {
            break;
        }
        assert!(page.len() <= 2);
        after = page.last().map(|row| FfiFailureCursor {
            start_date_local: row.start_date_local.clone(),
            activity_id: row.activity_id.clone(),
        });
        seen.extend(page);
    }

    let ids: Vec<&str> = seen.iter().map(|row| row.activity_id.as_str()).collect();
    assert_eq!(ids, ["t4", "t3", "t2", "t5", "t1"]);
    assert_eq!(seen[0].name, "Ride t4");
    assert_eq!(seen[0].start_date_local, "2026-03-09T07:00:00");
    assert_eq!(seen[0].sport, "Ride");
}

#[test]
fn a_page_is_capped_at_fifty_rows() {
    let engine = PersistentEngine::in_memory().unwrap();
    let ids: Vec<String> = (0..60).map(|i| format!("m{i:02}")).collect();
    for id in &ids {
        census(&engine, id, "2026-03-01T07:00:00");
    }
    let refusals: Vec<_> = ids
        .iter()
        .map(|id| (id.clone(), TrackRefusalKind::NoTrack))
        .collect();
    engine.record_track_refusals("ath", &refusals).unwrap();
    let page = job_failure_activities(&engine.db, BackgroundJob::Sync, Reason::NoTrack, None, 500)
        .unwrap();
    assert_eq!(page.len(), 50);
}

fn failed_file(engine: &PersistentEngine, run: i64, idx: u64, path: &str, reason: Refusal) {
    use crate::persistence::import_runs::{EntryRecord, FileFacts, Outcome, record_entry};
    let entry = EntryRecord {
        idx,
        path: path.to_string(),
        size: None,
        sha256: None,
        outcome: Outcome::Unreadable,
        activity_id: None,
        reason: Some(reason),
        facts: FileFacts::default(),
        rivals: Vec::new(),
        copy_of: None,
    };
    record_entry(&engine.db, run, &entry, 1_000).unwrap();
}

fn open_import_run(engine: &PersistentEngine, digest: &str) -> i64 {
    use crate::persistence::import_runs::{Origin, open_run};
    open_run(&engine.db, Origin::Folder, None, digest, "/in", 1_000)
        .unwrap()
        .0
}

#[test]
fn failed_import_files_read_by_reason_under_their_file_names() {
    let engine = PersistentEngine::in_memory().unwrap();
    let run = open_import_run(&engine, "d1");
    failed_file(
        &engine,
        run,
        0,
        "rides/a.fit",
        Refusal::with(Import::DidNotDecode, "eof"),
    );
    failed_file(
        &engine,
        run,
        1,
        "rides/b.fit",
        Refusal::with(Import::DidNotDecode, "crc"),
    );
    failed_file(
        &engine,
        run,
        2,
        "rides/c.fit",
        Refusal::with(Import::NotStored, "no space left"),
    );

    assert_eq!(
        counts(&engine, BackgroundJob::CollectionImport),
        vec![(Reason::UnreadableFile, 2), (Reason::StorageFull, 1)]
    );
    let rows = job_failure_activities(
        &engine.db,
        BackgroundJob::CollectionImport,
        Reason::UnreadableFile,
        None,
        50,
    )
    .unwrap();
    let names: Vec<_> = rows.iter().map(|row| row.name.as_str()).collect();
    assert_eq!(names, vec!["b.fit", "a.fit"]);
    assert_eq!(rows[0].activity_id, "rides/b.fit");
}

#[test]
fn an_import_file_that_later_stored_reads_in_no_group() {
    use crate::persistence::import_runs::{EntryRecord, FileFacts, Outcome, record_entry};
    let engine = PersistentEngine::in_memory().unwrap();
    let first = open_import_run(&engine, "d1");
    failed_file(
        &engine,
        first,
        0,
        "rides/a.fit",
        Refusal::with(Import::DidNotDecode, "eof"),
    );
    let second = open_import_run(&engine, "d2");
    let stored = EntryRecord {
        idx: 0,
        path: "rides/a.fit".to_string(),
        size: None,
        sha256: None,
        outcome: Outcome::Stored,
        activity_id: None,
        reason: None,
        facts: FileFacts::default(),
        rivals: Vec::new(),
        copy_of: None,
    };
    record_entry(&engine.db, second, &stored, 2_000).unwrap();

    assert!(counts(&engine, BackgroundJob::CollectionImport).is_empty());
}

#[test]
fn import_file_pages_neither_repeat_nor_skip() {
    let engine = PersistentEngine::in_memory().unwrap();
    let run = open_import_run(&engine, "d1");
    for idx in 0..5u64 {
        failed_file(
            &engine,
            run,
            idx,
            &format!("rides/f{idx}.fit"),
            Refusal::with(Import::DidNotDecode, "eof"),
        );
    }
    let first = job_failure_activities(
        &engine.db,
        BackgroundJob::CollectionImport,
        Reason::UnreadableFile,
        None,
        2,
    )
    .unwrap();
    let cursor = FfiFailureCursor {
        start_date_local: first[1].start_date_local.clone(),
        activity_id: first[1].activity_id.clone(),
    };
    let rest = job_failure_activities(
        &engine.db,
        BackgroundJob::CollectionImport,
        Reason::UnreadableFile,
        Some(&cursor),
        50,
    )
    .unwrap();
    let all: Vec<_> = first
        .iter()
        .chain(&rest)
        .map(|row| row.name.as_str())
        .collect();
    assert_eq!(all, vec!["f4.fit", "f3.fit", "f2.fit", "f1.fit", "f0.fit"]);
}

#[test]
fn garmin_rides_given_up_read_as_a_group_and_a_ride_still_tried_does_not() {
    let engine = PersistentEngine::in_memory().unwrap();
    engine
        .set_setting(crate::net::garmin::pull::SKIPPED, "11=3,12=1,13=3")
        .unwrap();

    assert_eq!(
        counts(&engine, BackgroundJob::GarminPull),
        vec![(Reason::Other, 2)]
    );
    let rows = job_failure_activities(
        &engine.db,
        BackgroundJob::GarminPull,
        Reason::Other,
        None,
        50,
    )
    .unwrap();
    let ids: Vec<_> = rows.iter().map(|row| row.activity_id.as_str()).collect();
    assert_eq!(ids, vec!["13", "11"]);
}
