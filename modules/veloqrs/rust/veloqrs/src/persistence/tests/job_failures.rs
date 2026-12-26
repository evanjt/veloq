//! Scenario: a job's standing errors are read grouped by the reason the
//! athlete can act on, each with the activities it affects.
//!
//! Expected behaviour: a failure that later lands is in no group, a text
//! no rule knows reads as other and never crosses as text, a job that owns no
//! store reads empty, and the activities under a reason page by keyset
//! without repeating or skipping a row.

use super::{
    FfiFailedKind as Kind, FfiFailureCursor, FfiJobFailureCount, FfiJobFailureReason as Reason,
    job_failure_activities, job_failures, reason_of,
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

fn activity_with_track(engine: &PersistentEngine, id: &str, elevation_state: u8) {
    engine
        .db
        .execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date)
             VALUES (?1, 'Ride', 0, 0, 0, 0, 1740000000)",
            rusqlite::params![id],
        )
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO gps_tracks (activity_id, track_data, point_count, elevation_state)
             VALUES (?1, X'00', 10, ?2)",
            rusqlite::params![id, i64::from(elevation_state)],
        )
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
        engine
            .record_stream_backfill_failure(id, Reason::Offline.token())
            .unwrap();
    }
    // The third landed its series since, so nothing stands for it.
    engine
        .db
        .execute(
            "INSERT INTO activity_streams (activity_id, kind, data, sample_count)
             VALUES ('s3', 'heartrate', X'00', 1)",
            [],
        )
        .unwrap();

    assert_eq!(
        counts(&engine, BackgroundJob::TrackDownload),
        vec![(Reason::NoTrack, 3)]
    );
    assert!(counts(&engine, BackgroundJob::Sync).is_empty());
    assert_eq!(
        counts(&engine, BackgroundJob::StreamBackfill),
        vec![(Reason::Offline, 2)]
    );
}

#[test]
fn a_series_the_server_refused_lists_its_activity_as_refused() {
    let engine = PersistentEngine::in_memory().unwrap();
    engine.withhold_stream_backfill("w1").unwrap();
    assert_eq!(
        counts(&engine, BackgroundJob::StreamBackfill),
        vec![(Reason::ServerRefused, 1)]
    );
    let page = job_failure_activities(
        &engine.db,
        BackgroundJob::StreamBackfill,
        Reason::ServerRefused,
        None,
        50,
    )
    .unwrap();
    assert_eq!(page.len(), 1);
    assert_eq!(page[0].activity_id, "w1");
    // The athlete asking again releases it.
    engine.release_withheld_streams().unwrap();
    assert!(counts(&engine, BackgroundJob::StreamBackfill).is_empty());
}

#[test]
fn a_failed_series_ask_keeps_its_reason_and_a_later_empty_answer_ends_it() {
    let engine = PersistentEngine::in_memory().unwrap();
    engine
        .record_stream_backfill_failure("f1", Reason::SignInExpired.token())
        .unwrap();
    assert_eq!(
        counts(&engine, BackgroundJob::StreamBackfill),
        vec![(Reason::SignInExpired, 1)]
    );
    // An ask that carries no extra series is no error.
    engine.record_stream_backfill_attempt("f1").unwrap();
    assert!(counts(&engine, BackgroundJob::StreamBackfill).is_empty());
    // A row from before the reason column holds none, and lists nowhere.
    engine.record_stream_backfill_attempt("old").unwrap();
    assert!(counts(&engine, BackgroundJob::StreamBackfill).is_empty());
}

#[test]
fn keys_written_by_opening_an_activity_are_listed_under_no_job() {
    let engine = PersistentEngine::in_memory().unwrap();
    for key in [
        JobKey::new("streams", &["c1", "watts,heartrate"]),
        JobKey::new("detail", &["c1"]),
        JobKey::new("intervals", &["c1"]),
    ] {
        fail(&engine, key, FfiStartOutcome::Failed, "HTTP 500: oops");
    }
    for job in [
        BackgroundJob::Sync,
        BackgroundJob::StreamBackfill,
        BackgroundJob::TrackDownload,
        BackgroundJob::ElevationBackfill,
    ] {
        assert!(counts(&engine, job).is_empty(), "{}", job.token());
    }
}

#[test]
fn a_lost_part_lists_its_activity_under_repair_and_a_part_still_owed_does_not() {
    use crate::persistence::part_repairs::{self, Part};
    let engine = PersistentEngine::in_memory().unwrap();
    part_repairs::mark_lost(&engine.db, "r1", &Part::Track, 5).unwrap();
    part_repairs::mark_lost(&engine.db, "r1", &Part::Series("watts".into()), 5).unwrap();
    engine
        .db
        .execute(
            "INSERT INTO stored_part_repairs (activity_id, part, noted_at) VALUES ('r2', 'track', 1)",
            [],
        )
        .unwrap();
    assert_eq!(
        counts(&engine, BackgroundJob::PartRepair),
        vec![(Reason::UnreadableFile, 1)]
    );
}

#[test]
fn a_track_marked_unreachable_or_withheld_lists_under_elevation() {
    use crate::persistence::{
        ELEVATION_STATE_FETCHED, ELEVATION_STATE_UNAVAILABLE, ELEVATION_STATE_UNREACHABLE,
        ELEVATION_STATE_WITHHELD,
    };
    let engine = PersistentEngine::in_memory().unwrap();
    activity_with_track(&engine, "e1", ELEVATION_STATE_UNREACHABLE);
    activity_with_track(&engine, "e2", ELEVATION_STATE_WITHHELD);
    activity_with_track(&engine, "e3", ELEVATION_STATE_FETCHED);
    activity_with_track(&engine, "e4", ELEVATION_STATE_UNAVAILABLE);
    let mut found = counts(&engine, BackgroundJob::ElevationBackfill);
    found.sort();
    assert_eq!(
        found,
        vec![(Reason::Offline, 1), (Reason::ServerRefused, 1)]
    );
}

#[test]
fn an_upload_parked_for_good_lists_under_uploads_and_one_still_pending_does_not() {
    let engine = PersistentEngine::in_memory().unwrap();
    for (id, state, error) in [
        ("u1", "failed", "transport error: down"),
        ("u2", "pending", "transport error: down"),
        ("u3", "uploaded", ""),
    ] {
        engine
            .db
            .execute(
                "INSERT INTO ride_uploads (activity_id, target, state, last_error, last_attempt_at)
                 VALUES (?1, 'intervals', ?2, ?3, 5)",
                rusqlite::params![id, state, error],
            )
            .unwrap();
    }
    assert_eq!(
        counts(&engine, BackgroundJob::RecordingUpload),
        vec![(Reason::Offline, 1)]
    );
}

#[test]
fn removing_an_activity_deletes_its_attempt_rows_and_no_others() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    activity_with_track(&engine, "g1", 0);
    let mine = [
        JobKey::new("gps_track", &["g1"]),
        JobKey::new("streams", &["g1", "watts"]),
        JobKey::new("detail", &["g1"]),
        JobKey::new("intervals", &["g1"]),
    ];
    let others = [
        JobKey::new("detail", &["g10"]),
        JobKey::new("streams", &["g10", "watts"]),
    ];
    for key in mine.iter().chain(&others) {
        fail(&engine, key.clone(), FfiStartOutcome::Failed, "HTTP 500: x");
    }
    engine.remove_activity("g1").unwrap();
    for key in &mine {
        assert!(
            engine.job_attempt(key).unwrap().is_none(),
            "{}",
            key.as_str()
        );
    }
    for key in &others {
        assert!(
            engine.job_attempt(key).unwrap().is_some(),
            "{}",
            key.as_str()
        );
    }
}

#[test]
fn reasons_are_largest_first_and_each_activity_counts_once() {
    let engine = PersistentEngine::in_memory().unwrap();
    census(&engine, "a1", "2026-03-01T07:00:00");
    census(&engine, "a2", "2026-03-02T07:00:00");
    census(&engine, "a3", "2026-03-03T07:00:00");
    refuse(&engine, &["a1"], TrackRefusalKind::TooShort);
    refuse(&engine, &["a2", "a3"], TrackRefusalKind::NoTrack);
    fail(
        &engine,
        JobKey::new("gps_track", &["d1"]),
        FfiStartOutcome::Failed,
        "unauthorized (401)",
    );

    assert_eq!(
        counts(&engine, BackgroundJob::TrackDownload),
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
        .claim_job(&JobKey::new("gps_track", &["held"]), 1_000)
        .unwrap();
    assert!(counts(&engine, BackgroundJob::TrackDownload).is_empty());
}

#[test]
fn an_error_no_rule_matches_reads_as_other_never_as_its_text() {
    let engine = PersistentEngine::in_memory().unwrap();
    fail(
        &engine,
        JobKey::new("gps_track", &["x1"]),
        FfiStartOutcome::Failed,
        "the gizmo exploded in a way no rule names",
    );
    assert_eq!(
        counts(&engine, BackgroundJob::TrackDownload),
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
            BackgroundJob::TrackDownload,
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
    assert!(seen.iter().all(|row| row.kind == Kind::Activity));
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
    let page = job_failure_activities(
        &engine.db,
        BackgroundJob::TrackDownload,
        Reason::NoTrack,
        None,
        500,
    )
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
        vec![(Reason::DidNotDecode, 2), (Reason::StorageFull, 1)]
    );
    let rows = job_failure_activities(
        &engine.db,
        BackgroundJob::CollectionImport,
        Reason::DidNotDecode,
        None,
        50,
    )
    .unwrap();
    let names: Vec<_> = rows.iter().map(|row| row.name.as_str()).collect();
    assert_eq!(names, vec!["b.fit", "a.fit"]);
    assert_eq!(rows[0].activity_id, "rides/b.fit");
    // A file names no activity, so the row must say so rather than let a press guess one.
    assert!(rows.iter().all(|row| row.kind == Kind::File));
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
        Reason::DidNotDecode,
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
        Reason::DidNotDecode,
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
    assert!(rows.iter().all(|row| row.kind == Kind::GarminRide));
}

#[test]
fn counts_and_a_page_read_a_row_per_reason_and_a_row_per_page_row_not_per_activity() {
    let engine = PersistentEngine::in_memory().unwrap();
    let ids: Vec<String> = (0..3000).map(|i| format!("n{i:04}")).collect();
    for id in &ids {
        census(&engine, id, "2026-03-01T07:00:00");
    }
    let refusals: Vec<_> = ids
        .iter()
        .map(|id| (id.clone(), TrackRefusalKind::NoTrack))
        .collect();
    engine.record_track_refusals("ath", &refusals).unwrap();
    for i in 0..2000 {
        let id = format!("e{i:04}");
        activity_with_track(&engine, &id, crate::persistence::ELEVATION_STATE_WITHHELD);
    }

    let before = super::rows_read();
    assert_eq!(
        counts(&engine, BackgroundJob::TrackDownload),
        vec![(Reason::NoTrack, 3000)]
    );
    assert_eq!(
        counts(&engine, BackgroundJob::ElevationBackfill),
        vec![(Reason::ServerRefused, 2000)]
    );
    assert_eq!(
        super::failed_activities(&engine.db, BackgroundJob::TrackDownload).unwrap(),
        3000
    );
    // One row a reason and one for the union count, however many activities.
    assert!(super::rows_read() - before <= 4);

    let before = super::rows_read();
    let page = job_failure_activities(
        &engine.db,
        BackgroundJob::TrackDownload,
        Reason::NoTrack,
        None,
        10,
    )
    .unwrap();
    assert_eq!(page.len(), 10);
    assert!(super::rows_read() - before <= 11);
}

#[test]
fn each_typed_import_refusal_keeps_its_own_reason() {
    let engine = PersistentEngine::in_memory().unwrap();
    let run = open_import_run(&engine, "typed");
    let cases = [
        (Import::NotActivity, Reason::NotActivity),
        (Import::Route, Reason::Route),
        (Import::ChangedSinceScan, Reason::ChangedSinceScan),
        (Import::LeftOut, Reason::LeftOut),
        (Import::Unreadable, Reason::UnreadableFile),
        (Import::DidNotDecode, Reason::DidNotDecode),
        (Import::Encrypted, Reason::Encrypted),
        (Import::TooLarge, Reason::TooLarge),
        (Import::UnsupportedFormat, Reason::UnsupportedFormat),
    ];
    for (idx, (import, _)) in cases.iter().enumerate() {
        failed_file(
            &engine,
            run,
            idx as u64,
            &format!("rides/{idx}.fit"),
            Refusal::with(*import, "x"),
        );
    }
    let mut got = counts(&engine, BackgroundJob::CollectionImport);
    got.sort();
    let mut want: Vec<_> = cases.iter().map(|(_, reason)| (*reason, 1)).collect();
    want.sort();
    assert_eq!(got, want);
}

#[test]
fn a_given_up_garmin_ride_reads_its_kept_cause_and_an_old_count_reads_as_other() {
    let engine = PersistentEngine::in_memory().unwrap();
    engine
        .set_setting(crate::net::garmin::pull::SKIPPED, "11=3,13=3,14=3")
        .unwrap();
    super::super::job_failures::note_garmin_skip(
        &engine.db,
        13,
        Reason::NotFound,
        "Morning ride",
        "2026-10-01 07:00:00",
        1,
    )
    .unwrap();
    super::super::job_failures::note_garmin_skip(&engine.db, 14, Reason::UnreadableFile, "", "", 1)
        .unwrap();

    let mut counted = counts(&engine, BackgroundJob::GarminPull);
    counted.sort_by_key(|(reason, _)| reason.token());
    assert_eq!(
        counted,
        vec![
            (Reason::NotFound, 1),
            (Reason::Other, 1),
            (Reason::UnreadableFile, 1)
        ]
    );
    let rows = job_failure_activities(
        &engine.db,
        BackgroundJob::GarminPull,
        Reason::NotFound,
        None,
        50,
    )
    .unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].name, "Morning ride");
    assert_eq!(rows[0].start_date_local, "2026-10-01 07:00:00");
}

fn census_at(engine: &mut PersistentEngine, rows: &[(&str, &str)]) {
    let entries: Vec<_> = rows
        .iter()
        .map(|(id, version)| crate::net::types::ActivityCensusEntry {
            id: id.to_string(),
            start_date_local: Some("2026-03-12T07:00:00".to_string()),
            created: None,
            icu_sync_date: Some(version.to_string()),
            has_latlng: false,
            has_series: true,
        })
        .collect();
    engine
        .record_activity_census_at("ath", &entries, 1_000)
        .unwrap();
}

fn withheld(engine: &PersistentEngine, id: &str) -> Option<bool> {
    use rusqlite::OptionalExtension;
    engine
        .db
        .query_row(
            "SELECT withheld FROM activity_stream_backfill WHERE activity_id = ?1",
            [id],
            |row| row.get(0),
        )
        .optional()
        .unwrap()
}

fn left_alone(engine: &PersistentEngine, job: BackgroundJob) -> Vec<String> {
    super::left_alone_activities(&engine.db, job, None, 50)
        .unwrap()
        .into_iter()
        .map(|row| row.activity_id)
        .collect()
}

#[test]
fn a_series_left_alone_leaves_the_count_and_retry_until_asked_again_or_a_new_version() {
    use crate::persistence::job_skips;
    let mut engine = PersistentEngine::in_memory().unwrap();
    census_at(&mut engine, &[("w1", "v1"), ("w2", "v1")]);
    engine.withhold_stream_backfill("w1").unwrap();
    engine.withhold_stream_backfill("w2").unwrap();
    let job = BackgroundJob::StreamBackfill;
    assert_eq!(counts(&engine, job), vec![(Reason::ServerRefused, 2)]);

    assert!(job_skips::leave_alone(&engine.db, job, "w1", 5_000).unwrap());
    assert_eq!(counts(&engine, job), vec![(Reason::ServerRefused, 1)]);
    assert_eq!(super::failed_activities(&engine.db, job).unwrap(), 1);
    assert_eq!(job_skips::left_alone_count(&engine.db, job).unwrap(), 1);
    assert_eq!(left_alone(&engine, job), ["w1"]);
    // Only a failure standing can be left alone, and only under its own job.
    assert!(!job_skips::leave_alone(&engine.db, job, "never-failed", 5_000).unwrap());
    assert!(
        !job_skips::leave_alone(&engine.db, BackgroundJob::OriginalFiles, "w2", 5_000).unwrap()
    );

    // Retry all asks again for the other and leaves the one left alone out.
    let released = crate::persistence::job_registry::release_given_up(&engine.db, job).unwrap();
    assert_eq!(released, 1);
    assert_eq!(withheld(&engine, "w1"), Some(true));
    assert_eq!(withheld(&engine, "w2"), None);
    assert_eq!(job_skips::left_alone_count(&engine.db, job).unwrap(), 1);

    // Ask again puts it back in the list.
    assert!(job_skips::ask_again(&engine.db, job, "w1").unwrap());
    assert_eq!(counts(&engine, job), vec![(Reason::ServerRefused, 1)]);
    assert!(left_alone(&engine, job).is_empty());

    // A new version at the source lifts it, with the refusal it was left for.
    assert!(job_skips::leave_alone(&engine.db, job, "w1", 6_000).unwrap());
    census_at(&mut engine, &[("w1", "v1"), ("w2", "v1")]);
    assert_eq!(job_skips::left_alone_count(&engine.db, job).unwrap(), 1);
    census_at(&mut engine, &[("w1", "v2"), ("w2", "v1")]);
    assert_eq!(job_skips::left_alone_count(&engine.db, job).unwrap(), 0);
    assert_eq!(withheld(&engine, "w1"), None);
}

#[test]
fn a_skip_goes_with_its_activity_and_follows_a_merge() {
    use crate::persistence::job_skips;
    let mut engine = PersistentEngine::in_memory().unwrap();
    for id in ["e1", "e2"] {
        activity_with_track(&engine, id, crate::persistence::ELEVATION_STATE_WITHHELD);
    }
    let job = BackgroundJob::ElevationBackfill;
    assert!(job_skips::leave_alone(&engine.db, job, "e1", 5_000).unwrap());
    assert!(job_skips::leave_alone(&engine.db, job, "e2", 5_000).unwrap());
    assert_eq!(job_skips::left_alone_count(&engine.db, job).unwrap(), 2);
    // Retry all leaves both refused.
    crate::persistence::job_registry::release_given_up(&engine.db, job).unwrap();
    assert!(counts(&engine, job).is_empty());

    crate::persistence::ride_rows::move_record_rows(&engine.db, "e2", "kept").unwrap();
    assert_eq!(left_alone(&engine, job), ["kept", "e1"]);
    engine.remove_activity("e1").unwrap();
    assert_eq!(left_alone(&engine, job), ["kept"]);
    engine.clear().unwrap();
    assert_eq!(job_skips::left_alone_count(&engine.db, job).unwrap(), 0);
}
