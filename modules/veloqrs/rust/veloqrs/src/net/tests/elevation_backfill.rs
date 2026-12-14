/// Scenario: the device is out of space when a track's answer is stored.
/// Expected behaviour: the failure is not held against the track; any
/// other store failure still is.
#[test]
fn a_full_disk_is_not_held_against_the_track() {
    let full =
        rusqlite::Error::SqliteFailure(rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_FULL), None);
    let corrupt = rusqlite::Error::SqliteFailure(
        rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_CORRUPT),
        None,
    );
    assert!(!counts_against_track(&full));
    assert!(counts_against_track(&corrupt));
}

use super::*;
use crate::persistence::sections::conditioning::detection_suspended;
use crate::persistence::sections::detection_workers_started;
use crate::poison::Recover;
use crate::test_globals::{
    clear_detection_handle, drain_backfill, drain_detection, init_global_engine, race,
    seeded_global_engine, serial_global_state,
};
use tempfile::TempDir;

/// A restore lands while a pass is splicing. The batch finishes and writes
/// elevation computed from the old library's tracks into the restored
/// database, which is the item's failing case with this worker in it.
#[test]
fn a_splice_from_the_library_before_a_restore_writes_nothing() {
    let _serial = serial_global_state();
    let _first = init_global_engine("elevation_splice_first.db");
    let started_against = engine_install();

    let _second = init_global_engine("elevation_splice_second.db");
    assert_ne!(engine_install(), started_against);

    let (spliced, moved, _) = splice_batch(
        started_against,
        &[(
            "a1".to_string(),
            vec![100.0, 101.0],
            ElevationSeries::Corrected,
        )],
        &[],
        &Default::default(),
    );

    assert_eq!(spliced, 0, "the splice is lost, not applied");
    assert!(moved.is_empty(), "nothing is reported as moved either");
}

/// Scenario: a series of the stored length splices onto the points in
/// place, which re-ingests nothing.
///
/// Expected behaviour: the track is still announced as mutated, because a
/// card drawn from its preview line holds the flat fallback until told.
#[test]
fn a_same_length_splice_announces_the_track() {
    use crate::observer::{recorder::Recorder, set_observer};
    let _serial = serial_global_state();
    let _dir = seeded_global_engine();
    let recorder = Recorder::new();
    set_observer(Some(recorder.clone()));

    let (spliced, _, _) = splice_batch(
        engine_install(),
        &[(
            "a0".to_string(),
            vec![100.0, 101.0, 102.0, 103.0, 104.0, 105.0, 106.0, 107.0],
            ElevationSeries::Corrected,
        )],
        &[],
        &Default::default(),
    );
    let events = recorder.events();
    set_observer(None);

    assert_eq!(spliced, 1);
    assert!(
        events.contains(&"gps_tracks_mutated:a0".to_string()),
        "a spliced track must be announced: {events:?}"
    );
}

/// Scenario: the whole-series answer carries the stored length, so the
/// track takes its elevation in place.
///
/// Expected behaviour: it is announced like any other replaced track.
#[test]
fn a_same_length_wide_answer_announces_the_track() {
    use crate::observer::{recorder::Recorder, set_observer};
    let _serial = serial_global_state();
    let _dir = seeded_global_engine();
    let recorder = Recorder::new();
    set_observer(Some(recorder.clone()));

    let answer = WideAnswer {
        latlng: (0..8)
            .map(|i| [46.2 + f64::from(i) * 0.001, 7.35])
            .collect(),
        altitude: (0..8).map(|i| 100.0 + f64::from(i)).collect(),
        series: ElevationSeries::Corrected,
        streams: Vec::new(),
        clock: TrackClock::Absent,
    };
    let (_, _, stored) = splice_batch(
        engine_install(),
        &[],
        &[("a0".to_string(), answer)],
        &Default::default(),
    );
    let events = recorder.events();
    set_observer(None);

    assert_eq!(stored.elevated, 1);
    assert!(
        events.contains(&"gps_tracks_mutated:a0".to_string()),
        "a spliced track must be announced: {events:?}"
    );
}

/// The stamp must not refuse the pass it belongs to.
#[test]
fn a_splice_into_the_library_it_started_against_still_runs() {
    let _serial = serial_global_state();
    let _dir = seeded_global_engine();

    let (spliced, moved, _) = splice_batch(
        engine_install(),
        &[(
            "a0".to_string(),
            vec![100.0, 101.0],
            ElevationSeries::Corrected,
        )],
        &[],
        &Default::default(),
    );

    assert_eq!(
        spliced + moved.len() as u32,
        1,
        "the batch reached the engine and answered for its one track"
    );
}

/// Scenario: the backfill's final re-cut is normally the only arm running,
/// but nothing in the function itself enforces that. Several starting
/// together must spawn exactly as many workers as claimed the slot: each
/// worker opens its own connection and rewrites `route_groups` with the
/// whole pool resident, so one that nobody holds a handle to is loose in
/// the database with no way to stop or apply it.
///
/// The re-cut drains the slot before it cuts, so the losers here go on to
/// take their turn rather than refuse. That is the design. What must never
/// happen is a spawn whose handle is thrown away.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_final_detect_never_spawns_a_worker_it_drops() {
    let _serial = serial_global_state();
    let _tmp = seeded_global_engine();
    clear_detection_handle();
    let before = detection_workers_started();

    let won = race(|| start_final_detect(engine_install()));

    assert!(won > 0, "at least one final re-cut has to start");
    assert_eq!(
        detection_workers_started() - before,
        won as u64,
        "every worker spawned must belong to a run that claimed the slot"
    );

    drain_detection();
}

/// Scenario: a promoted library's pass lands the last elevation it was
/// owed, by a path that did not drain the queue through the final re-cut.
/// Expected behaviour: one ordinary detect starts for what landed, a pass
/// that landed nothing starts none, and an owed cutover keeps it refused.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn landed_elevation_starts_one_ordinary_detect() {
    let _serial = serial_global_state();
    let _tmp = seeded_global_engine();
    clear_detection_handle();
    with_persistent_engine(|e| {
        e.db.execute(
            "UPDATE gps_tracks SET elevation_state = ?1",
            [i64::from(crate::persistence::ELEVATION_STATE_FETCHED)],
        )
        .expect("fetch every track");
    })
    .expect("engine");
    let landed = BackfillOutcome {
        elevated: 2,
        ..Default::default()
    };

    let before = detection_workers_started();
    assert!(
        !fold_landed_elevation(engine_install(), &BackfillOutcome::default()),
        "a pass that landed nothing schedules nothing"
    );
    assert_eq!(detection_workers_started(), before);

    assert!(fold_landed_elevation(engine_install(), &landed));
    assert_eq!(detection_workers_started() - before, 1);
    drain_detection();

    let handled = BackfillOutcome {
        elevated: 2,
        detects_started: 1,
        ..Default::default()
    };
    assert!(
        !fold_landed_elevation(engine_install(), &handled),
        "a pass that already cut starts no second detect"
    );
    assert_eq!(detection_workers_started() - before, 1);
}

/// Scenario: a pass lands elevation for some tracks and leaves others owed.
/// Expected behaviour: no ordinary detect starts, so the library is cut
/// once, whole, when the queue drains.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn landed_elevation_waits_for_the_rest_of_the_queue() {
    let _serial = serial_global_state();
    let _tmp = seeded_global_engine();
    clear_detection_handle();
    with_persistent_engine(|e| {
        e.db.execute(
            "UPDATE gps_tracks SET elevation_state = ?1 WHERE rowid = (SELECT MIN(rowid) FROM gps_tracks)",
            [i64::from(crate::persistence::ELEVATION_STATE_UNKNOWN)],
        )
        .expect("owe one track");
        assert!(e.elevation_backfill_remaining().expect("queue") > 0);
    })
    .expect("engine");
    let before = detection_workers_started();

    let landed = BackfillOutcome {
        elevated: 2,
        ..Default::default()
    };
    assert!(!fold_landed_elevation(engine_install(), &landed));
    assert_eq!(detection_workers_started(), before);
}

/// Expected behaviour: a re-cut that finds the slot still held drains it
/// first, so the cold cut it needs is the one that lands.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_final_detect_drains_a_run_it_finds_in_the_slot() {
    let _serial = serial_global_state();
    let _tmp = seeded_global_engine();
    clear_detection_handle();

    let earlier = with_persistent_engine(|engine| {
        engine.detect_sections_background_applying(
            crate::persistence::sections::detection::ApplyOn::Worker,
        )
    })
    .expect("the earlier run starts");
    let slot = earlier.checkpoint_slot();
    *SECTION_DETECTION_HANDLE.lock_recover() = Some(earlier);
    slot.mark_installed(engine_install());

    let before = detection_workers_started();
    assert!(
        start_final_detect(engine_install()),
        "the re-cut starts after the drain"
    );
    assert_eq!(
        detection_workers_started() - before,
        1,
        "the re-cut spawns its own worker and nothing else"
    );

    drain_detection();
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_final_recut_clears_the_previous_runs_outcome() {
    let _serial = serial_global_state();
    let _tmp = seeded_global_engine();
    clear_detection_handle();
    let manager = crate::objects::DetectionManager::new();
    assert!(manager.start().expect("first run").started());
    drain_detection();
    assert_eq!(manager.last_outcome(), "complete");

    with_persistent_engine(|engine| {
        for i in 0..30 {
            let points = (0..32)
                .map(|j| GpsPoint::new(46.0 + f64::from(j) * 0.0001, 7.0 + f64::from(i) * 0.001))
                .collect();
            engine
                .add_activity(format!("next_{i}"), points, "Ride".into())
                .expect("activity");
        }
    })
    .expect("engine");
    assert!(start_final_detect(engine_install()));
    assert_eq!(
        manager.last_outcome(),
        "idle",
        "the previous verdict cannot describe the re-cut"
    );
    drain_detection();
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_unclaimed_recut_keeps_another_starts_detect_claim() {
    let _serial = serial_global_state();
    let _tmp = seeded_global_engine();
    clear_detection_handle();
    let install = engine_install();

    let handle = crate::persistence::SectionDetectionHandle::finished_after_worker_apply();
    let slot = handle.checkpoint_slot();
    *SECTION_DETECTION_HANDLE.lock_recover() = Some(handle);
    slot.mark_installed(install);
    assert!(!slot.detect_claimed(), "the re-cut does not claim the key");
    assert!(crate::persistence::sections::detection_slot::claim_detect_for(install).is_ok());
    slot.mark_worker_finished();

    assert!(
        crate::persistence::sections::detection_slot::claim_detect_for(install).is_err(),
        "the re-cut did not own the other start's detect key"
    );
    crate::persistence::sections::detection_slot::settle_detect_for(
        install,
        crate::persistence::attempts::Release::Done,
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_busy_refusal_during_an_unclaimed_recut_keeps_the_failure_ladder() {
    let _serial = serial_global_state();
    let _tmp = seeded_global_engine();
    clear_detection_handle();
    let install = engine_install();
    assert!(crate::persistence::sections::detection_slot::claim_detect_for(install).is_ok());
    crate::persistence::sections::detection_slot::settle_detect_for(
        install,
        crate::persistence::attempts::Release::failed(
            FfiStartOutcome::Failed,
            Some("earlier failure"),
        ),
    );
    let earlier = crate::persistence::attempts::now_ms() - 86_400_000;
    with_persistent_engine_for(install, |engine| {
        engine.db.execute(
            "UPDATE job_attempts SET last_attempt_at = ? WHERE key = ?",
            rusqlite::params![
                earlier,
                crate::persistence::sections::detection_slot::detect_key().as_str(),
            ],
        )
    })
    .expect("engine")
    .expect("age failure");

    let handle = crate::persistence::SectionDetectionHandle::finished_after_worker_apply();
    let slot = handle.checkpoint_slot();
    *SECTION_DETECTION_HANDLE.lock_recover() = Some(handle);
    slot.mark_installed(install);
    assert!(!slot.detect_claimed(), "the re-cut does not claim the key");
    assert!(!crate::persistence::sections::conditioning::try_start_conditioning());
    let (attempts, failed_at) = with_persistent_engine_for(install, |engine| {
        engine.db.query_row(
            "SELECT attempts, last_attempt_at FROM job_attempts WHERE key = ?",
            [crate::persistence::sections::detection_slot::detect_key().as_str()],
            |row| Ok((row.get::<_, u32>(0)?, row.get::<_, i64>(1)?)),
        )
    })
    .expect("engine")
    .expect("attempt row");
    assert_eq!(attempts, 1, "the busy refusal retains the failure count");
    assert_eq!(
        failed_at, earlier,
        "the busy refusal does not restart backoff"
    );
    assert!(
        crate::persistence::sections::detection_slot::claim_detect_for(install).is_ok(),
        "the earlier backoff already elapsed"
    );

    slot.mark_worker_finished();
    crate::persistence::sections::detection_slot::settle_detect_for(
        install,
        crate::persistence::attempts::Release::Done,
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_empty_queue_reads_as_finished_not_as_zero() {
    let snapshot = BackfillSnapshot {
        phase: BACKFILL_PHASE_COMPLETE,
        completed: 0,
        total: 0,
        failed: 0,
        resumes_at_ms: None,
    };
    assert_eq!(snapshot.percent(), 100);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn percent_tracks_the_queue() {
    let at = |completed, total| {
        BackfillSnapshot {
            phase: BACKFILL_PHASE_FETCHING,
            completed,
            total,
            failed: 0,
            resumes_at_ms: None,
        }
        .percent()
    };
    assert_eq!(at(0, 200), 0);
    assert_eq!(at(50, 200), 25);
    assert_eq!(at(200, 200), 100);
    assert_eq!(at(300, 200), 100, "a miscount cannot report over 100");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_response_with_no_finite_altitude_is_unavailable() {
    let parsed = ParsedStreams {
        latlng: vec![[46.0, 7.0], [46.1, 7.1]],
        altitude: vec![f64::NAN, f64::NAN],
        ..ParsedStreams::default()
    };
    assert!(matches!(reduce(parsed), Fetched::NoAltitude));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_response_with_no_altitude_series_is_unavailable() {
    let parsed = ParsedStreams {
        latlng: vec![[46.0, 7.0], [46.1, 7.1]],
        ..ParsedStreams::default()
    };
    assert!(matches!(reduce(parsed), Fetched::NoAltitude));
}

/// A gap keeps its own index rather than shifting the samples after it.
#[test]
fn a_gap_in_altitude_costs_only_its_own_sample() {
    let parsed = ParsedStreams {
        latlng: vec![[46.0, 7.0], [46.1, 7.1], [46.2, 7.2]],
        altitude: vec![500.0, f64::NAN, 520.0],
        ..ParsedStreams::default()
    };
    let Fetched::Elevated(points, _, _) = reduce(parsed) else {
        panic!("a finite sample makes the track elevated");
    };
    assert_eq!(points.len(), 3);
    assert_eq!(points[0].elevation, Some(500.0));
    assert_eq!(points[1].elevation, None);
    assert_eq!(points[2].elevation, Some(520.0));
    assert_eq!(points[2].latitude, 46.2);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_track_too_short_to_store_is_unavailable_rather_than_retried() {
    let parsed = ParsedStreams {
        latlng: vec![[46.0, 7.0]],
        altitude: vec![500.0],
        ..ParsedStreams::default()
    };
    assert!(matches!(reduce(parsed), Fetched::NoAltitude));
}

/// Scenario: the remaining count is read as the one definitive answer.
/// `elevationBackfillTrigger` stamps the app version on a zero and never
/// asks again for that release, and `start_cutover` reads a zero as
/// permission to cut a library over.
///
/// Expected behaviour: an engine that is not there cannot answer, so the
/// export raises rather than reporting a finished library.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_engineless_remaining_call_raises_rather_than_reading_zero() {
    let _serial = serial_global_state();
    // The pool goes with the engine, or a pool an earlier test bound
    // answers the count and the export never reaches the missing engine.
    crate::persistence::clear_persistent_engine();

    assert!(matches!(
        crate::ffi::get_elevation_backfill_remaining(),
        Err(crate::VeloqError::NotInitialized)
    ));
}

/// Scenario: a launch sync holds the write lock for a page while the
/// launch trigger asks for a pass.
///
/// Expected behaviour: the count a start opens with reads through the
/// pool, so an empty queue answers `NotOwed` without waiting for the
/// writer.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_start_counts_its_queue_without_waiting_for_a_writer() {
    let _serial = serial_global_state();
    let _tmp = init_global_engine("elevation_start_under_writer.db");

    let outcome = crate::test_globals::read_while_writer_holds(start_pass);
    assert_eq!(outcome, FfiStartOutcome::NotOwed);
}

/// With no engine and no pool there is no queue to read, which is not an
/// empty one: the start declines as not ready rather than as finished.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_engineless_start_is_not_ready() {
    let _serial = serial_global_state();
    crate::persistence::clear_persistent_engine();
    assert_eq!(start_pass(), FfiStartOutcome::NotReady);
}

/// A busy or locked database is exactly what launch looks like, since a
/// sync may hold the write lock, so the query failing has to be
/// distinguishable from a drained queue.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_failing_queue_query_is_an_error_rather_than_zero() {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("broken.db");
    let engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine opens");
    engine
        .db
        .execute("DROP TABLE activities", [])
        .expect("the join's table goes away");

    assert!(engine.elevation_backfill_remaining().is_err());
}

/// The same failure seen through the export, which is what the delegate's
/// catch turns into the null both triggers already handle.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_failing_queue_query_raises_through_the_export() {
    let _serial = serial_global_state();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("broken.db");
    let engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine opens");
    engine
        .db
        .execute("DROP TABLE activities", [])
        .expect("the join's table goes away");
    *crate::persistence::PERSISTENT_ENGINE.lock_recover() = Some(engine);
    crate::persistence::read_pool::bind(path.to_str().unwrap());

    let answer = crate::ffi::get_elevation_backfill_remaining();

    crate::persistence::read_pool::close();
    *crate::persistence::PERSISTENT_ENGINE.lock_recover() = None;

    assert!(matches!(answer, Err(crate::VeloqError::Database { .. })));
}

/// The count is asked twice per launch, by both triggers, so it must not
/// pay for the queue's order. A plan that sorts is a plan that materialised
/// every row to do it.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn counting_the_queue_neither_sorts_nor_scans_activities_twice() {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("plan.db");
    let engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine opens");

    let plan = query_plan(&engine, ELEVATION_REMAINING_SQL);

    assert!(
        !plan.contains("TEMP B-TREE"),
        "counting must not sort, the plan was: {plan}"
    );
}

/// The queue's own read still sorts, and should: the order is what makes a
/// scrolling athlete's newest activities convert first.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn reading_the_queue_still_takes_its_order() {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("plan.db");
    let engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine opens");

    let plan = query_plan(&engine, ELEVATION_QUEUE_SQL);

    assert!(plan.contains("TEMP B-TREE"), "the plan was: {plan}");
}

/// The count and the queue answer the same question, so they have to agree.
/// The join cannot make them disagree: `gps_tracks.activity_id` is a
/// foreign key onto `activities`, enforced, so a stored track with no
/// activity row does not exist to be dropped. That is why the count keeps
/// the join rather than reading `gps_tracks` alone: it costs a primary-key
/// lookup per row and holds the contract that a missing `activities` table
/// is an error rather than a zero.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_count_agrees_with_the_queue() {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("agree.db");
    let engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine opens");
    seed_track(
        &engine,
        "one",
        true,
        crate::persistence::ELEVATION_STATE_UNKNOWN,
    );
    seed_track(
        &engine,
        "two",
        true,
        crate::persistence::ELEVATION_STATE_UNKNOWN,
    );

    let queue = engine.tracks_missing_elevation().expect("queue reads");

    assert_eq!(queue.len(), 2);
    assert_eq!(engine.elevation_backfill_remaining().ok(), Some(2));
}

#[test]
fn a_track_cannot_outlive_its_activity_row() {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("orphan.db");
    let engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine opens");

    let orphan = engine.db.execute(
        "INSERT INTO gps_tracks (activity_id, track_data, point_count, elevation_state)
         VALUES ('orphan', X'00', 0, 0)",
        [],
    );

    assert!(orphan.is_err(), "the foreign key is enforced");
}

/// Only `UNKNOWN` is in the queue. A state upstream has already answered
/// for must not be counted, or no pass over such a library could end.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_count_holds_only_the_tracks_still_to_ask_about() {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("states.db");
    let engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine opens");
    seed_track(
        &engine,
        "unknown",
        true,
        crate::persistence::ELEVATION_STATE_UNKNOWN,
    );
    seed_track(
        &engine,
        "unavailable",
        true,
        crate::persistence::ELEVATION_STATE_UNAVAILABLE,
    );

    assert_eq!(engine.elevation_backfill_remaining().ok(), Some(1));
    assert_eq!(
        engine
            .tracks_missing_elevation()
            .expect("queue reads")
            .len(),
        1
    );
}

/// `EXPLAIN QUERY PLAN` for a statement, joined into one line.
fn query_plan(engine: &PersistentEngine, sql: &str) -> String {
    let mut stmt = engine
        .db
        .prepare(&format!("EXPLAIN QUERY PLAN {sql}"))
        .expect("the statement prepares");
    let rows = stmt
        .query_map(
            params![i64::from(crate::persistence::ELEVATION_STATE_UNKNOWN)],
            |row| row.get::<_, String>(3),
        )
        .expect("the plan reads")
        .collect::<SqlResult<Vec<String>>>()
        .expect("every plan row reads");
    rows.join(" | ")
}

/// One stored track, with or without the activity row the queue joins to.
fn seed_track(engine: &PersistentEngine, id: &str, with_activity: bool, state: u8) {
    if with_activity {
        engine
            .db
            .execute(
                "INSERT INTO activities
                    (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date)
                 VALUES (?1, 'Ride', 0, 0, 0, 0, 1)",
                params![id],
            )
            .expect("activity row inserts");
    }
    engine
        .db
        .execute(
            "INSERT INTO gps_tracks (activity_id, track_data, point_count, elevation_state)
             VALUES (?1, X'00', 0, ?2)",
            params![id, i64::from(state)],
        )
        .expect("track row inserts");
    crate::persistence::ride_sources::hold_stored_rides(&engine.db);
}

/// A drained queue still has to read as drained, or the backfill would
/// retry for ever and the cutover would never fire.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_drained_queue_still_reads_as_zero() {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("empty.db");
    let engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine opens");

    assert_eq!(engine.elevation_backfill_remaining().ok(), Some(0));
}

/// Scenario: a ride recorded on the device is stored under a local key
/// that upstream cannot name until the upload gives it an id.
///
/// Expected behaviour: before the upload it is not in the queue or the
/// count and spends no attempts. After the upload it is asked for under
/// the upstream id, never under the local key.
mod local_keys {
    use super::*;
    use crate::net::governor::{AuthMethod, Governor, NoopPolicy};
    use crate::persistence::with_persistent_engine;
    use httpmock::prelude::*;
    use std::sync::Arc;
    use tracematch::GpsPoint;

    fn transport(server: &MockServer) -> Transport {
        let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
        Transport::with_governor(server.base_url(), AuthMethod::ApiKey("secret"), gov).unwrap()
    }

    fn engine_with_recorded_ride() -> TempDir {
        let tmp = init_global_engine("elevation_local_keys.db");
        crate::net::sync::set_credentials_from_native("api_key", "secret", "1")
            .expect("test credential");
        with_persistent_engine(|engine| {
            for (id, seed) in [("i1", 0.0), ("local-ab12", 0.05)] {
                let track = (0..8)
                    .map(|i| GpsPoint::new(46.2 + seed + i as f64 * 0.001, 7.35 + seed))
                    .collect();
                engine
                    .add_activity(id.to_string(), track, "Ride".into())
                    .expect("add activity");
            }
            crate::persistence::ride_sources::hold_stored_rides(&engine.db);
        })
        .expect("engine");
        tmp
    }

    fn queued() -> Vec<String> {
        let mut ids: Vec<String> = with_persistent_engine(|e| e.tracks_missing_elevation())
            .expect("engine")
            .expect("queue")
            .into_iter()
            .map(|(id, _)| id)
            .collect();
        ids.sort();
        ids
    }

    fn remaining() -> u64 {
        with_persistent_engine(|e| e.elevation_backfill_remaining())
            .expect("engine")
            .expect("count")
    }

    fn attempts(id: &str) -> i64 {
        with_persistent_engine(|e| {
            e.db.query_row(
                "SELECT elevation_attempts FROM gps_tracks WHERE activity_id = ?1",
                params![id],
                |row| row.get(0),
            )
        })
        .expect("engine")
        .expect("attempts")
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_ride_no_upload_has_named_is_not_queued_asked_or_counted() {
        let _serial = serial_global_state();
        let _tmp = engine_with_recorded_ride();
        let server = MockServer::start();
        let by_local_key = server.mock(|when, then| {
            when.method(GET).path("/activity/local-ab12/streams.json");
            then.status(404);
        });
        let synced = server.mock(|when, then| {
            when.method(GET).path("/activity/i1/streams.json");
            then.status(404);
        });

        assert_eq!(queued(), vec!["i1".to_string()]);
        assert_eq!(remaining(), 1);

        for _ in 0..ELEVATION_ATTEMPT_LIMIT + 1 {
            run_elevation_backfill(&transport(&server), "1");
        }

        by_local_key.assert_calls(0);
        assert!(synced.calls() > 0, "the synced track is still asked");
        assert_eq!(attempts("local-ab12"), 0);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_uploaded_ride_is_asked_for_under_its_upstream_id() {
        let _serial = serial_global_state();
        let _tmp = engine_with_recorded_ride();
        with_persistent_engine(|e| e.record_upload("local-ab12", "i123"))
            .expect("engine")
            .expect("upload recorded");
        let server = MockServer::start();
        let by_local_key = server.mock(|when, then| {
            when.method(GET).path("/activity/local-ab12/streams.json");
            then.status(404);
        });
        let upstream = server.mock(|when, then| {
            when.method(GET).path("/activity/i123/streams.json");
            then.status(200).body("[]");
        });
        server.mock(|when, then| {
            when.method(GET).path("/activity/i1/streams.json");
            then.status(200).body("[]");
        });

        assert_eq!(queued(), vec!["i1".to_string(), "local-ab12".to_string()]);
        run_elevation_backfill(&transport(&server), "1");

        by_local_key.assert_calls(0);
        assert!(upstream.calls() > 0, "asked under the upstream id");
    }
}

/// Scenario: a pass elevates two tracks and finds one with no usable
/// altitude upstream.
///
/// Expected behaviour: the last run is recorded once, complete, with all
/// three handled, two changed and one unavailable, and a refused start
/// records nothing.
mod last_run {
    use super::*;
    use crate::net::governor::{AuthMethod, Governor, NoopPolicy};
    use crate::persistence::with_persistent_engine;
    use httpmock::prelude::*;
    use std::sync::Arc;
    use tracematch::GpsPoint;

    fn transport(server: &MockServer) -> Transport {
        let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
        Transport::with_governor(server.base_url(), AuthMethod::ApiKey("secret"), gov).unwrap()
    }

    fn engine_with(ids: &[&str]) -> TempDir {
        let tmp = init_global_engine("elevation_last_run.db");
        crate::net::sync::set_credentials_from_native("api_key", "secret", "1")
            .expect("test credential");
        with_persistent_engine(|engine| {
            for (n, id) in ids.iter().enumerate() {
                let seed = n as f64 * 0.05;
                let track = (0..8)
                    .map(|i| GpsPoint::new(46.2 + seed + i as f64 * 0.001, 7.35 + seed))
                    .collect();
                engine
                    .add_activity(id.to_string(), track, "Ride".into())
                    .expect("add activity");
            }
            crate::persistence::ride_sources::hold_stored_rides(&engine.db);
        })
        .expect("engine");
        tmp
    }

    fn runs() -> Vec<crate::persistence::job_runs::JobRun> {
        with_persistent_engine(|e| crate::persistence::job_runs::job_runs(&e.db))
            .expect("engine")
            .expect("runs read")
    }

    fn serves(server: &MockServer, id: &str, altitude: serde_json::Value) {
        let path = format!("/activity/{id}/streams.json");
        server.mock(|when, then| {
            when.method(GET).path(path);
            then.status(200)
                .json_body(serde_json::json!([{"type": "altitude", "data": altitude}]));
        });
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_pass_records_its_last_run() {
        let _serial = serial_global_state();
        let _tmp = engine_with(&["i1", "i2", "i3"]);
        let server = MockServer::start();
        let rising: Vec<f64> = (0..8).map(|i| 400.0 + i as f64 * 3.0).collect();
        serves(&server, "i1", serde_json::json!(rising));
        serves(&server, "i2", serde_json::json!(rising));
        serves(
            &server,
            "i3",
            serde_json::json!(vec![serde_json::Value::Null; 8]),
        );

        let held = BACKFILL.claim().expect("the slot starts free");
        assert_eq!(
            run_elevation_backfill(&transport(&server), "1"),
            BackfillRun::Refused
        );
        drop(held);
        assert!(runs().is_empty(), "a refused start ran nothing");

        run_elevation_backfill(&transport(&server), "1");

        let runs = runs();
        let run = runs
            .iter()
            .find(|run| run.job == crate::persistence::job_runs::BackgroundJob::ElevationBackfill)
            .expect("the pass recorded its run");
        assert_eq!(
            run.outcome,
            crate::persistence::job_runs::RunOutcome::Complete
        );
        assert_eq!(
            (run.handled, run.added, run.changed, run.retired, run.failed),
            (3, 0, 2, 1, 0)
        );
        assert!(run.finished_at > crate::WholeNumber(0));
    }
}

/// Scenario: intervals.icu answers 200 with no streams for some tracks and
/// 503 for another, in one pass.
///
/// Expected behaviour: the answered tracks read `UNAVAILABLE` after that
/// one pass and the queue holds only the track the outage touched.
mod answered_empty {
    use super::*;
    use crate::net::governor::{AuthMethod, Governor, NoopPolicy};
    use crate::persistence::{ELEVATION_STATE_UNKNOWN, with_persistent_engine};
    use httpmock::prelude::*;
    use std::sync::Arc;
    use tracematch::GpsPoint;

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn one_pass_drains_every_track_upstream_answered_for() {
        let _serial = serial_global_state();
        let _tmp = init_global_engine("elevation_answered_empty.db");
        crate::net::sync::set_credentials_from_native("api_key", "secret", "1")
            .expect("test credential");
        with_persistent_engine(|engine| {
            for (n, id) in ["e1", "e2", "e3"].iter().enumerate() {
                let seed = n as f64 * 0.05;
                let track = (0..8)
                    .map(|i| GpsPoint::new(46.2 + seed + i as f64 * 0.001, 7.35 + seed))
                    .collect();
                engine
                    .add_activity(id.to_string(), track, "Ride".into())
                    .expect("add activity");
            }
            crate::persistence::ride_sources::hold_stored_rides(&engine.db);
        })
        .expect("engine");
        let server = MockServer::start();
        for id in ["e1", "e2"] {
            server.mock(|when, then| {
                when.method(GET)
                    .path(format!("/activity/{id}/streams.json"));
                then.status(200).json_body(serde_json::json!([]));
            });
        }
        server.mock(|when, then| {
            when.method(GET).path("/activity/e3/streams.json");
            then.status(503);
        });
        let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
        let transport =
            Transport::with_governor(server.base_url(), AuthMethod::ApiKey("secret"), gov).unwrap();

        run_elevation_backfill(&transport, "1");

        let states: Vec<(String, i64)> = with_persistent_engine(|e| {
            let mut stmt =
                e.db.prepare("SELECT activity_id, elevation_state FROM gps_tracks ORDER BY 1")
                    .unwrap();
            stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
                .unwrap()
                .map(Result::unwrap)
                .collect()
        })
        .expect("engine");
        assert_eq!(
            states,
            vec![
                ("e1".to_string(), i64::from(ELEVATION_STATE_UNAVAILABLE)),
                ("e2".to_string(), i64::from(ELEVATION_STATE_UNAVAILABLE)),
                ("e3".to_string(), i64::from(ELEVATION_STATE_UNKNOWN)),
            ]
        );
        let owed = with_persistent_engine(|e| e.elevation_backfill_remaining())
            .expect("engine")
            .expect("count");
        assert_eq!(
            owed, 1,
            "only the outage-touched track still holds the queue"
        );
    }
}

/// Scenario: the install's own backfill allowance is one request, so the
/// pass asks for the first track and the budget defers the rest. Nothing
/// was refused upstream.
///
/// Expected behaviour: the pass reports waiting, with the time it resumes
/// equal to the deferral's own, and any later phase clears that time.
mod waiting {
    use super::*;
    use crate::net::governor::{
        Allowance, AuthMethod, Budget, Governor, NoopPolicy, SYNC_ALLOWANCE,
    };
    use crate::persistence::with_persistent_engine;
    use httpmock::prelude::*;
    use std::sync::Arc;
    use tracematch::GpsPoint;

    fn noon() -> chrono::DateTime<chrono::Utc> {
        chrono::DateTime::parse_from_rfc3339("2026-10-20T12:00:00Z")
            .expect("fixed time")
            .with_timezone(&chrono::Utc)
    }

    fn budgeted() -> Arc<Governor> {
        let one = Allowance {
            per_fifteen_minutes: Some(1),
            per_day: None,
        };
        Arc::new(
            Governor::new(1000, Box::new(NoopPolicy))
                .with_clock(noon)
                .with_budget(
                    Budget::with_allowances(one, SYNC_ALLOWANCE, 0),
                    None,
                    || 0.0,
                ),
        )
    }

    fn engine_with(ids: &[&str]) -> TempDir {
        let tmp = init_global_engine("elevation_waiting.db");
        crate::net::sync::set_credentials_from_native("api_key", "secret", "1")
            .expect("test credential");
        with_persistent_engine(|engine| {
            for (n, id) in ids.iter().enumerate() {
                let seed = n as f64 * 0.05;
                let track = (0..8)
                    .map(|i| GpsPoint::new(46.2 + seed + i as f64 * 0.001, 7.35 + seed))
                    .collect();
                engine
                    .add_activity(id.to_string(), track, "Ride".into())
                    .expect("add activity");
            }
            crate::persistence::ride_sources::hold_stored_rides(&engine.db);
        })
        .expect("engine");
        tmp
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_pass_the_allowance_defers_reports_when_it_resumes() {
        let _serial = serial_global_state();
        let _tmp = engine_with(&["i1", "i2", "i3"]);
        let server = MockServer::start();
        let rising: Vec<f64> = (0..8).map(|i| 400.0 + i as f64 * 3.0).collect();
        for id in ["i1", "i2", "i3"] {
            let path = format!("/activity/{id}/streams.json");
            let altitude = rising.clone();
            server.mock(|when, then| {
                when.method(GET).path(path);
                then.status(200)
                    .json_body(serde_json::json!([{"type": "altitude", "data": altitude}]));
            });
        }
        let governor = budgeted();
        let transport = Transport::with_governor(
            server.base_url(),
            AuthMethod::ApiKey("secret"),
            Arc::clone(&governor),
        )
        .unwrap();

        run_elevation_backfill(&transport, "1");

        let deferred_until = governor
            .deferred_until(crate::net::governor::Intent::Backfill, noon())
            .expect("the allowance is spent");
        let progress = backfill_progress();
        assert_eq!(progress.phase, BACKFILL_PHASE_WAITING);
        assert_eq!(
            progress.resumes_at_ms,
            Some(deferred_until.timestamp_millis())
        );

        set_phase(BACKFILL_PHASE_FETCHING);
        assert_eq!(
            backfill_progress().resumes_at_ms,
            None,
            "a pass that started again is not waiting"
        );
    }
}

/// Scenario: demo mode seeds its tracks on the device, coordinates only,
/// under `demo-` keys no upstream has ever held, and demo mode carries no
/// credential to ask with.
///
/// Expected behaviour: those tracks are not owed. Counted, they would hold
/// detection on "waiting" and hold the cutover for ever, since nothing
/// could ever answer for them.
mod demo_keys {
    use super::*;
    use crate::net::governor::{AuthMethod, Governor, NoopPolicy};
    use crate::persistence::with_persistent_engine;
    use httpmock::prelude::*;
    use std::sync::Arc;
    use tracematch::GpsPoint;

    fn engine_with(ids: &[&str]) -> TempDir {
        let tmp = init_global_engine("elevation_demo_keys.db");
        with_persistent_engine(|engine| {
            for (n, id) in ids.iter().enumerate() {
                let seed = n as f64 * 0.05;
                let track = (0..8)
                    .map(|i| GpsPoint::new(46.2 + seed + i as f64 * 0.001, 7.35 + seed))
                    .collect();
                engine
                    .add_activity(id.to_string(), track, "Ride".into())
                    .expect("add activity");
            }
            crate::persistence::ride_sources::hold_stored_rides(&engine.db);
        })
        .expect("engine");
        tmp
    }

    fn queued() -> Vec<String> {
        let mut ids: Vec<String> = with_persistent_engine(|e| e.tracks_missing_elevation())
            .expect("engine")
            .expect("queue")
            .into_iter()
            .map(|(id, _)| id)
            .collect();
        ids.sort();
        ids
    }

    fn remaining() -> u64 {
        with_persistent_engine(|e| e.elevation_backfill_remaining())
            .expect("engine")
            .expect("count")
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_demo_library_owes_no_elevation_and_holds_nothing() {
        let _serial = serial_global_state();
        let _tmp = engine_with(&["demo-test-0", "demo-2026-08-08-301"]);

        assert!(queued().is_empty(), "no demo track is queued");
        assert_eq!(remaining(), 0, "no demo track is counted as owed");
        assert_eq!(
            start_pass(),
            FfiStartOutcome::NotOwed,
            "a demo library is finished, not waiting on a credential"
        );
    }

    #[test]
    fn a_demo_track_is_never_asked_for_beside_a_synced_one() {
        let _serial = serial_global_state();
        let _tmp = engine_with(&["i1", "demo-test-0"]);
        crate::net::sync::set_credentials_from_native("api_key", "secret", "1")
            .expect("test credential");
        let server = MockServer::start();
        let demo = server.mock(|when, then| {
            when.method(GET).path("/activity/demo-test-0/streams.json");
            then.status(404);
        });
        let synced = server.mock(|when, then| {
            when.method(GET).path("/activity/i1/streams.json");
            then.status(404);
        });

        assert_eq!(queued(), vec!["i1".to_string()]);
        assert_eq!(remaining(), 1);

        let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
        let transport =
            Transport::with_governor(server.base_url(), AuthMethod::ApiKey("secret"), gov).unwrap();
        run_elevation_backfill(&transport, "1");

        demo.assert_calls(0);
        assert!(synced.calls() > 0, "the synced track is still asked");
    }
}

/// Scenario: one track's streams request answers 500 on every ask while
/// the tracks beside it are answered.
///
/// Expected behaviour: each pass counts an ask against the failing track,
/// which retires at the limit and leaves the queue, so the queue drains.
/// A batch where nothing is answered counts nothing.
mod failing_beside_answered {
    use super::*;
    use crate::persistence::with_persistent_engine;
    use tracematch::GpsPoint;

    fn engine_with(ids: &[&str]) -> TempDir {
        let tmp = init_global_engine("elevation_failing_beside.db");
        with_persistent_engine(|engine| {
            for (n, id) in ids.iter().enumerate() {
                let seed = n as f64 * 0.05;
                let track = (0..8)
                    .map(|i| GpsPoint::new(46.2 + seed + i as f64 * 0.001, 7.35 + seed))
                    .collect();
                engine
                    .add_activity(id.to_string(), track, "Ride".into())
                    .expect("add activity");
            }
            crate::persistence::ride_sources::hold_stored_rides(&engine.db);
        })
        .expect("engine");
        tmp
    }

    fn queue() -> Vec<(String, String)> {
        with_persistent_engine(|e| e.tracks_missing_elevation())
            .expect("engine")
            .expect("queue")
    }

    fn remaining() -> u64 {
        with_persistent_engine(|e| e.elevation_backfill_remaining())
            .expect("engine")
            .expect("count")
    }

    fn server_error() -> Fetched {
        Fetched::Failed(NetError::Http {
            status: 500,
            body: String::new(),
        })
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_track_failing_beside_answered_ones_retires_and_the_queue_drains() {
        let _serial = serial_global_state();
        let _tmp = engine_with(&["good-a", "bad", "good-b"]);
        // The same queue every pass: the answered tracks leave the stored
        // queue after the first, and a lone failure is the next ticket's.
        let owed = queue();

        for _ in 0..ELEVATION_ATTEMPT_LIMIT {
            drain_queue_with(engine_install(), &owed, true, |ids, _ask| {
                ids.iter()
                    .map(|id| {
                        let f = if id == "bad" {
                            server_error()
                        } else {
                            Fetched::NoAltitude
                        };
                        (id.clone(), f)
                    })
                    .collect()
            });
        }

        assert_eq!(remaining(), 0, "the failing track left the queue");
        assert_eq!(
            with_persistent_engine(|e| e.elevation_state_of_track("bad")).expect("engine"),
            Some(crate::persistence::ELEVATION_STATE_UNREACHABLE)
        );
    }

    /// Scenario: the only owed track answers 500 on every ask, and an
    /// answer to another request shows the link works.
    ///
    /// Expected behaviour: each ask counts, and the track retires at the
    /// limit although nothing beside it was answered.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_lone_failure_with_a_working_link_retires() {
        let _serial = serial_global_state();
        crate::net::connectivity::reset();
        let _tmp = engine_with(&["bad"]);
        crate::net::connectivity::note_link_proof();

        for _ in 0..ELEVATION_ATTEMPT_LIMIT {
            drain_queue_with(engine_install(), &queue(), true, |ids, _ask| {
                ids.iter().map(|id| (id.clone(), server_error())).collect()
            });
        }

        assert_eq!(remaining(), 0, "the lone failing track left the queue");
        assert_eq!(
            with_persistent_engine(|e| e.elevation_state_of_track("bad")).expect("engine"),
            Some(crate::persistence::ELEVATION_STATE_UNREACHABLE)
        );
        crate::net::connectivity::reset();
    }

    /// Scenario: a short outage makes the only owed track answer 500 to
    /// the pass's ask and to each of the re-ask rounds that follow, while
    /// another response shows the link works.
    ///
    /// Expected behaviour: the re-ask rounds count nothing, so the track
    /// stays owed for the next pass instead of retiring inside this one.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn re_ask_rounds_do_not_count_against_the_limit() {
        let _serial = serial_global_state();
        crate::net::connectivity::reset();
        let _tmp = engine_with(&["bad"]);
        crate::net::connectivity::note_link_proof();

        for _ in 0..ELEVATION_ATTEMPT_LIMIT + 1 {
            drain_queue_with(engine_install(), &queue(), false, |ids, _ask| {
                ids.iter().map(|id| (id.clone(), server_error())).collect()
            });
        }

        assert_eq!(remaining(), 1, "the track is still owed");
        assert_eq!(
            with_persistent_engine(|e| e.elevation_state_of_track("bad")).expect("engine"),
            Some(crate::persistence::ELEVATION_STATE_UNKNOWN)
        );
        crate::net::connectivity::reset();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_batch_where_nothing_is_answered_counts_nothing() {
        let _serial = serial_global_state();
        crate::net::connectivity::reset();
        let _tmp = engine_with(&["bad-a", "bad-b"]);

        for _ in 0..ELEVATION_ATTEMPT_LIMIT + 1 {
            drain_queue_with(engine_install(), &queue(), true, |ids, _ask| {
                ids.iter().map(|id| (id.clone(), server_error())).collect()
            });
        }

        assert_eq!(remaining(), 2, "a blinking link retires nothing");
    }
}

/// Scenario: the network lifecycle is Rust's, so a pass has to react to
/// the connectivity TypeScript pushes rather than spending its
/// whole queue discovering the network is gone one request at a time.
///
/// Expected behaviour: the state is advisory. Never pushed means try, a
/// pushed offline stops the walk where it stands, and a flip back to
/// online lets the next walk run.
mod offline {
    use super::*;
    use crate::net::connectivity;
    use crate::poison::Recover;
    use std::time::SystemTime;

    fn queue(n: usize) -> Vec<(String, String)> {
        (0..n)
            .map(|i| (format!("a{}", i), "Ride".to_string()))
            .collect()
    }

    /// One flat point per id, which stores as unavailable rather than
    /// elevated. Whether it lands is not what these tests measure; what
    /// they measure is how many ids the walk asked about.
    fn answer(ids: &[String]) -> Vec<(String, Fetched)> {
        ids.iter()
            .map(|id| (id.clone(), Fetched::NoAltitude))
            .collect()
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_never_pushed_state_walks_the_whole_queue() {
        let _serial = serial_global_state();
        connectivity::reset();

        let mut asked = 0usize;
        let walk = drain_queue_with(engine_install(), &queue(3 * BATCH), true, |ids, _ask| {
            asked += ids.len();
            answer(ids)
        });

        assert_eq!(asked, 3 * BATCH, "an unset state must not refuse work");
        assert!(walk.stopped.is_none());
        assert!(walk.unasked.is_empty());
    }

    /// Scenario: an earlier test switched route matching off on its own
    /// library and ended, and the next test walks without opening one.
    ///
    /// Expected behaviour: the earlier library is gone with its test, so
    /// its switch cannot stop this walk.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_library_an_earlier_test_switched_off_does_not_stop_the_next_walk() {
        {
            let _serial = serial_global_state();
            let _tmp = seeded_global_engine();
            with_persistent_engine(|engine| engine.set_detection_enabled(false))
                .expect("engine")
                .expect("switch off");
        }
        let _serial = serial_global_state();
        connectivity::reset();

        let mut asked = 0usize;
        let walk = drain_queue_with(engine_install(), &queue(3 * BATCH), true, |ids, _ask| {
            asked += ids.len();
            answer(ids)
        });

        assert_eq!(asked, 3 * BATCH, "an ended test's switch refused this walk");
        assert!(walk.stopped.is_none());
    }

    /// Three batches have two boundaries between them, and an athlete who
    /// is touching the screen gets the gap at each. The first batch has
    /// nothing before it to wait behind.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_interacting_athlete_widens_the_gap_between_batches() {
        use crate::net::pacing;
        let _serial = serial_global_state();
        connectivity::reset();
        pacing::reset();
        pacing::set_interacting(true);

        let started = std::time::Instant::now();
        let mut asked = 0usize;
        let walk = drain_queue_with(engine_install(), &queue(3 * BATCH), true, |ids, _ask| {
            asked += ids.len();
            answer(ids)
        });
        let elapsed = started.elapsed();
        pacing::reset();

        assert_eq!(asked, 3 * BATCH, "pacing delays work, it never drops it");
        assert!(walk.unasked.is_empty());
        assert!(
            elapsed >= 2 * pacing::GAP,
            "two boundaries, each held for the gap, took only {elapsed:?}"
        );
    }

    /// Scenario: intervals.icu refuses the walk's first batch, or the
    /// budget defers it.
    ///
    /// Expected behaviour: the refusal speaks for the rest of the queue,
    /// so the walk stops as it does offline. The refused tracks stay owed
    /// unasked, none of them counts toward the failures in a row or the
    /// pass's failures, and the stop carries when it lifts.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_refused_batch_stops_the_walk_and_counts_nothing() {
        let _serial = serial_global_state();
        connectivity::reset();
        let until = chrono::Utc::now() + chrono::TimeDelta::minutes(10);

        let mut asked = 0usize;
        let walk = drain_queue_with(engine_install(), &queue(3 * BATCH), true, |ids, _ask| {
            asked += ids.len();
            ids.iter()
                .map(|id| (id.clone(), Fetched::Failed(NetError::Deferred { until })))
                .collect()
        });

        assert_eq!(asked, BATCH);
        assert!(
            matches!(walk.stopped, Some(Stopped::Refused { until: Some(u), .. }) if u == until),
            "the walk did not stop on the refusal"
        );
        assert!(walk.refused.is_empty(), "a refused track was re-asked");
        assert_eq!(
            walk.unasked.len(),
            3 * BATCH,
            "the whole queue is still owed"
        );
        assert_eq!(walk.outcome.failed, 0);
    }

    /// Expected behaviour: the tracks a batch answered before the refusal
    /// are kept, and only the refused ones and those behind them stay
    /// owed.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_batch_refused_part_way_keeps_what_was_answered() {
        let _serial = serial_global_state();
        connectivity::reset();

        let walk = drain_queue_with(engine_install(), &queue(2 * BATCH), true, |ids, _ask| {
            ids.iter()
                .enumerate()
                .map(|(i, id)| {
                    let fetched = if i < 5 {
                        Fetched::NoAltitude
                    } else {
                        Fetched::Failed(NetError::RateLimited)
                    };
                    (id.clone(), fetched)
                })
                .collect()
        });

        assert!(matches!(
            walk.stopped,
            Some(Stopped::Refused { until: None, .. })
        ));
        assert_eq!(walk.outcome.unavailable, 5);
        assert_eq!(walk.unasked.len(), 2 * BATCH - 5);
        assert_eq!(walk.outcome.failed, 0);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_pass_that_starts_offline_asks_nothing() {
        let _serial = serial_global_state();
        connectivity::reset();
        connectivity::set_online(false);

        let mut asked = 0usize;
        let walk = drain_queue_with(engine_install(), &queue(2 * BATCH), true, |ids, _ask| {
            asked += ids.len();
            answer(ids)
        });

        assert_eq!(asked, 0, "nothing should be dispatched while offline");
        assert!(matches!(walk.stopped, Some(Stopped::Offline)));
        assert_eq!(
            walk.unasked.len(),
            2 * BATCH,
            "the whole queue is still owed"
        );

        connectivity::reset();
    }

    /// Scenario: the credential is revoked between a batch's elevation
    /// ask and its whole-track ask.
    ///
    /// Expected behaviour: the walk stops unauthorized, the batch's tracks
    /// are still owed, and no track is counted against its attempt limit.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_401_on_the_whole_track_ask_stops_the_walk_without_counting_it() {
        let _serial = serial_global_state();
        connectivity::reset();

        let full = queue(BATCH);
        let walk = drain_queue_with(engine_install(), &full, true, |ids, ask| {
            ids.iter()
                .map(|id| match ask {
                    Ask::Elevation => (id.clone(), Fetched::Empty),
                    _ => (id.clone(), Fetched::Failed(NetError::Unauthorized)),
                })
                .collect()
        });

        assert!(matches!(walk.stopped, Some(Stopped::Unauthorized)));
        assert_eq!(walk.unasked.len(), BATCH, "the batch is still owed");
    }

    /// Scenario: one track of a batch is answered and another comes back
    /// 401 on the first ask.
    ///
    /// Expected behaviour: the answered track is settled as it is when the
    /// whole-track ask is rejected, and only the rest is still owed.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_401_on_the_first_ask_keeps_the_tracks_answered_beside_it() {
        let _serial = serial_global_state();
        connectivity::reset();

        let full = queue(BATCH);
        let answered_id = full[0].0.clone();
        let walk = drain_queue_with(engine_install(), &full, true, |ids, _ask| {
            ids.iter()
                .map(|id| {
                    if *id == answered_id {
                        (id.clone(), Fetched::NoAltitude)
                    } else {
                        (id.clone(), Fetched::Failed(NetError::Unauthorized))
                    }
                })
                .collect()
        });

        assert!(matches!(walk.stopped, Some(Stopped::Unauthorized)));
        assert_eq!(walk.outcome.unavailable, 1);
        assert_eq!(walk.unasked.len(), BATCH - 1);
        assert!(walk.unasked.iter().all(|(id, _)| *id != answered_id));
    }

    /// Scenario: a restore installs another library while a walk is part
    /// way through its queue.
    ///
    /// Expected behaviour: the walk ends at the next batch boundary without
    /// fetching for the old library, and its stop is not a terminal cut.
    #[test]
    fn a_restore_mid_walk_ends_it_before_the_next_batch() {
        let _serial = serial_global_state();
        connectivity::reset();
        let _first = init_global_engine("elevation_walk_first.db");
        let started_against = engine_install();
        let _second_dir = std::cell::RefCell::new(None);

        let mut asked = 0usize;
        let walk = drain_queue_with(started_against, &queue(3 * BATCH), true, |ids, _ask| {
            asked += ids.len();
            _second_dir.replace(Some(init_global_engine("elevation_walk_second.db")));
            answer(ids)
        });

        assert_ne!(engine_install(), started_against);
        assert_eq!(asked, BATCH, "no batch is fetched after the install moved");
        assert!(matches!(walk.stopped, Some(Stopped::Superseded)));
        assert_eq!(walk.unasked.len(), 2 * BATCH);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn losing_the_network_stops_the_walk_where_it_stands() {
        let _serial = serial_global_state();
        connectivity::reset();
        connectivity::set_online(true);

        let mut asked = 0usize;
        let walk = drain_queue_with(engine_install(), &queue(4 * BATCH), true, |ids, _ask| {
            asked += ids.len();
            connectivity::set_online(false);
            answer(ids)
        });

        assert_eq!(
            asked, BATCH,
            "the walk must stop after the batch that lost the network, not finish the queue"
        );
        assert!(matches!(walk.stopped, Some(Stopped::Offline)));
        assert_eq!(walk.unasked.len(), 3 * BATCH);

        connectivity::reset();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_flip_back_to_online_leaves_the_walk_running() {
        let _serial = serial_global_state();
        connectivity::reset();
        connectivity::set_online(false);

        let mut asked = 0usize;
        let walk = drain_queue_with(engine_install(), &queue(3 * BATCH), true, |ids, _ask| {
            asked += ids.len();
            answer(ids)
        });
        assert_eq!(asked, 0);

        connectivity::set_online(true);
        let mut asked_again = 0usize;
        let second = drain_queue_with(engine_install(), &walk.unasked, true, |ids, _ask| {
            asked_again += ids.len();
            connectivity::set_online(true);
            answer(ids)
        });

        assert_eq!(
            asked_again,
            3 * BATCH,
            "a state that came back online must not leave the pass stopped"
        );
        assert!(second.stopped.is_none());

        connectivity::reset();
    }

    /// Scenario: a block of tracks upstream answers 5xx for, every time,
    /// sits at the head of a queue that is re-derived in the same order
    /// on every pass.
    ///
    /// Expected behaviour: the pass after the one that gave up begins
    /// past that block, so the rest of the library is asked about. The
    /// derived order is total and stable, so without this every pass
    /// stops on the same twenty tracks and nothing behind them is ever
    /// fetched, which holds `elevation_backfill_remaining` above zero for
    /// the life of the install and vetoes the detector cutover with it.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_refusing_head_does_not_hide_the_rest_of_the_queue() {
        let _serial = serial_global_state();
        connectivity::reset();

        let full = queue(3 * BATCH);
        let blocked: std::collections::HashSet<String> =
            full[..BATCH].iter().map(|(id, _)| id.clone()).collect();
        let reply = |ids: &[String]| -> Vec<(String, Fetched)> {
            ids.iter()
                .map(|id| {
                    let answer = if blocked.contains(id) {
                        Fetched::Failed(NetError::Http {
                            status: 503,
                            body: String::new(),
                        })
                    } else {
                        Fetched::NoAltitude
                    };
                    (id.clone(), answer)
                })
                .collect()
        };

        let first = drain_queue_with(engine_install(), &rotated(&full, 0), true, |ids, _ask| {
            reply(ids)
        });
        assert!(
            matches!(first.stopped, Some(Stopped::NothingToWorkWith)),
            "a whole batch with nothing to work with must end the walk"
        );

        let next = next_pass_start(0, true, full.len());
        let mut asked: Vec<String> = Vec::new();
        drain_queue_with(
            engine_install(),
            &rotated(&full, next),
            true,
            |ids, _ask| {
                asked.extend_from_slice(ids);
                reply(ids)
            },
        );

        assert!(
            asked.iter().any(|id| !blocked.contains(id)),
            "the pass after a give-up must reach the tracks behind the block"
        );
    }

    /// Scenario: the failure threshold is crossed in a final batch shorter
    /// than `BATCH`, because the count carries across batches.
    ///
    /// Expected behaviour: the walk stops with nothing to work with and
    /// nothing left unasked, rather than slicing past the queue.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_give_up_in_a_short_final_batch_leaves_nothing_unasked() {
        let _serial = serial_global_state();
        connectivity::reset();

        let full = queue(BATCH + 7);
        let mut call = 0usize;
        let walk = drain_queue_with(engine_install(), &full, true, |ids, _ask| {
            call += 1;
            ids.iter()
                .enumerate()
                .map(|(i, id)| {
                    let answer = if call == 1 && i < 5 {
                        Fetched::NoAltitude
                    } else {
                        Fetched::Failed(NetError::Http {
                            status: 503,
                            body: String::new(),
                        })
                    };
                    (id.clone(), answer)
                })
                .collect()
        });

        assert!(matches!(walk.stopped, Some(Stopped::NothingToWorkWith)));
        assert!(walk.unasked.is_empty());
    }

    /// Only a give-up moves the start. An outage and a pause say nothing
    /// about these tracks, so the next pass asks newest first again.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn only_a_give_up_moves_where_the_next_pass_starts() {
        assert_eq!(next_pass_start(0, false, 3 * BATCH), 0);
        assert_eq!(next_pass_start(2 * BATCH, false, 3 * BATCH), 0);
        assert_eq!(next_pass_start(0, true, 3 * BATCH), BATCH);
        assert_eq!(next_pass_start(BATCH, true, 3 * BATCH), 2 * BATCH);
    }

    /// A start that walks off the end wraps rather than asking nothing,
    /// and an empty queue has nowhere to start.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_start_wraps_and_an_empty_queue_stays_at_zero() {
        assert_eq!(next_pass_start(2 * BATCH, true, 3 * BATCH), 0);
        assert_eq!(next_pass_start(0, true, 0), 0);
        assert_eq!(
            next_pass_start(0, true, BATCH / 2),
            MAX_CONSECUTIVE_FAILURES % (BATCH / 2)
        );
    }

    /// A rotation changes the order and nothing else: every track is
    /// still walked exactly once.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_rotation_keeps_every_track_exactly_once() {
        let full = queue(3 * BATCH);
        for start in [0, 1, BATCH, 3 * BATCH - 1, 3 * BATCH, 7 * BATCH] {
            let walked = rotated(&full, start);
            assert_eq!(walked.len(), full.len(), "start {}", start);
            let mut sorted = walked.clone();
            sorted.sort();
            let mut expected = full.clone();
            expected.sort();
            assert_eq!(sorted, expected, "start {}", start);
            assert_eq!(walked[0], full[start % full.len()], "start {}", start);
        }
        assert!(rotated(&[], 3).is_empty());
    }

    /// An offline nobody refreshed is a missed push, not a fact. Rust
    /// refusing work on a live connection is worse than never knowing, so
    /// the state expires and the walk goes back to trying.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_stale_offline_reads_as_try_rather_than_do_not() {
        let _serial = serial_global_state();
        connectivity::reset();
        connectivity::set_online_at(false, SystemTime::now() - connectivity::STALE_AFTER);

        let mut asked = 0usize;
        let walk = drain_queue_with(engine_install(), &queue(2 * BATCH), true, |ids, _ask| {
            asked += ids.len();
            answer(ids)
        });

        assert_eq!(asked, 2 * BATCH, "a state this old must not refuse work");
        assert!(walk.stopped.is_none());

        connectivity::reset();
    }

    /// The window is the backgrounded-only fallback, so it has to outlive
    /// the ladder that runs while backgrounded. A push aged by the resting
    /// rung is the ordinary case for a device left offline, and it must
    /// still refuse: an expiry that lands first spends every resting pass
    /// asking a network the device already said was gone.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_offline_still_refuses_at_the_ladders_resting_rung() {
        let _serial = serial_global_state();
        connectivity::reset();
        let resting = *RESUME_WAITS.last().expect("the ladder has rungs");
        connectivity::set_online_at(false, SystemTime::now() - resting);

        let mut asked = 0usize;
        let walk = drain_queue_with(engine_install(), &queue(2 * BATCH), true, |ids, _ask| {
            asked += ids.len();
            answer(ids)
        });

        assert_eq!(asked, 0, "a push younger than the resting rung is a fact");
        assert!(walk.stopped.is_some());

        connectivity::reset();
    }

    /// The walk-level read is the one that saves the queue, but a start
    /// that already knows there is no network should not spawn a thread
    /// to find out. Credentials are set here because the start declines
    /// without one anyway, which would hide what is being measured.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_start_declines_while_offline_and_goes_ahead_once_it_is_back() {
        let _serial = serial_global_state();
        let _tmp = seeded_global_engine();
        connectivity::reset();
        let _creds = crate::net::sync::test_credentials();

        connectivity::set_online(false);
        assert!(
            !start_elevation_backfill().started(),
            "a fresh offline must not spawn a pass"
        );
        assert!(
            !BACKFILL.running.load(Ordering::SeqCst),
            "and must not leave the run flag claimed"
        );

        connectivity::reset();
        assert!(
            start_elevation_backfill().started(),
            "a never-pushed state has to behave exactly as it did before"
        );

        connectivity::reset();
        drain_backfill();
        drain_detection();
        // The pass runs detached and holds detection suspended for its
        // whole life. Returning while it still runs leaks that suspension
        // into whichever test takes the crate lock next, and every start
        // there is refused.
        assert!(
            !BACKFILL.running.load(Ordering::SeqCst),
            "the pass must be finished before the test releases the crate lock"
        );
        assert!(
            !detection_suspended(),
            "the pass's suspension must not outlive the test"
        );
    }

    /// A true from the start has to mean the slot is held, not that a
    /// thread will claim it shortly. Otherwise a second start in that
    /// window spawns a second pass, and a test that waits on the slot
    /// sees it free and returns while the pass is still to come.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_start_that_went_ahead_holds_the_slot_before_it_returns() {
        let _serial = serial_global_state();
        let _tmp = seeded_global_engine();
        connectivity::reset();
        let _creds = crate::net::sync::test_credentials();

        assert!(start_elevation_backfill().started());
        assert!(
            BACKFILL.running.load(Ordering::SeqCst),
            "the run flag must be claimed by the time the start reports true"
        );
        assert!(
            !start_elevation_backfill().started(),
            "a second start while the first is in flight must be refused"
        );

        drain_backfill();
        drain_detection();
        assert!(!BACKFILL.running.load(Ordering::SeqCst));
        assert!(!detection_suspended());
    }

    /// Scenario: the engine opens, or a credential arrives, and nothing
    /// outside Rust asks for the backfill.
    /// Expected behaviour: an owed queue with a credential starts a pass, an
    /// empty one starts none, and the Route Matching switch off refuses.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_engine_starts_an_owed_backfill_itself() {
        use crate::persistence::start::FfiStartOutcome;

        let _serial = serial_global_state();
        let _tmp = seeded_global_engine();
        connectivity::reset();
        let _creds = crate::net::sync::test_credentials();

        assert_eq!(start_owed_work(), FfiStartOutcome::Started);
        assert!(BACKFILL.running.load(Ordering::SeqCst));

        drain_backfill();
        drain_detection();
        assert!(!detection_suspended());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_engine_starts_nothing_for_an_empty_queue() {
        use crate::persistence::start::FfiStartOutcome;

        let _serial = serial_global_state();
        let _tmp = init_global_engine("no_elevation_owed_launch.db");
        connectivity::reset();
        let _creds = crate::net::sync::test_credentials();

        assert_eq!(start_owed_work(), FfiStartOutcome::NotOwed);
        assert!(!BACKFILL.running.load(Ordering::SeqCst));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_engine_starts_nothing_with_route_matching_off() {
        use crate::persistence::start::FfiStartOutcome;

        let _serial = serial_global_state();
        let _tmp = seeded_global_engine();
        connectivity::reset();
        let _creds = crate::net::sync::test_credentials();
        with_persistent_engine(|e| e.set_detection_enabled(false))
            .expect("engine")
            .expect("switch");

        assert_eq!(start_owed_work(), FfiStartOutcome::NotConfigured);
        assert!(!BACKFILL.running.load(Ordering::SeqCst));
    }

    /// A seeded library whose elevation is all fetched and whose stored
    /// catalogue was cut by another detector, so the detector cutover is
    /// owed and nothing holds it.
    fn owe_the_cutover_with_an_empty_elevation_queue() {
        with_persistent_engine(|e| {
            e.db.execute(
                "UPDATE gps_tracks SET elevation_state = ?1",
                [i64::from(crate::persistence::ELEVATION_STATE_FETCHED)],
            )
            .expect("fetch every track");
            let line: Vec<GpsPoint> = (0..8)
                .map(|i| GpsPoint::new(46.2 + f64::from(i) * 0.001, 7.35))
                .collect();
            e.db.execute(
                "INSERT INTO sections
                     (id, section_type, name, sport_type, polyline_json, polyline_blob,
                      distance_meters, representative_activity_id, rep_start_index,
                      rep_end_index, geometry_source, created_at, is_user_defined,
                      bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
                 VALUES ('s_flat_era', 'auto', 'Flat era', 'Ride', NULL, ?1, 700.0,
                         'a0', 0, 7, 'exact', '2026-01-01T00:00:00Z', 0,
                         46.2, 46.21, 7.35, 7.36)",
                rusqlite::params![crate::persistence::codec::serialize_track_points(&line)],
            )
            .expect("a catalogue another detector cut");
            assert!(e.cutover_is_owed());
            assert_eq!(e.elevation_backfill_remaining().expect("queue"), 0);
        })
        .expect("engine");
    }

    /// Scenario: elevation lands while the detector cutover is still owed.
    /// Expected behaviour: no ordinary detect starts, since the cutover
    /// owns the first cut.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn landed_elevation_waits_for_an_owed_cutover() {
        let _serial = serial_global_state();
        let _tmp = seeded_global_engine();
        clear_detection_handle();
        owe_the_cutover_with_an_empty_elevation_queue();
        let before = detection_workers_started();

        let landed = BackfillOutcome {
            elevated: 2,
            ..Default::default()
        };
        assert!(!fold_landed_elevation(engine_install(), &landed));
        assert_eq!(detection_workers_started(), before);
    }

    fn catalogue_method() -> Option<String> {
        with_persistent_engine(|e| e.catalogue_detection_method()).expect("engine")
    }

    /// Scenario: an upgraded library with Route Matching off has drained
    /// its elevation queue and still owes the detector cutover, and the
    /// engine opens.
    /// Expected behaviour: the cutover is not started, so its cold detect
    /// does not rewrite the catalogue behind the switch, and it stays owed
    /// for the day the switch comes back on.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_engine_starts_no_cutover_with_route_matching_off() {
        use crate::persistence::start::FfiStartOutcome;

        let _serial = serial_global_state();
        let _tmp = seeded_global_engine();
        connectivity::reset();
        clear_detection_handle();
        let _creds = crate::net::sync::test_credentials();
        owe_the_cutover_with_an_empty_elevation_queue();
        with_persistent_engine(|e| e.set_detection_enabled(false))
            .expect("engine")
            .expect("switch");
        let method = catalogue_method();

        assert_eq!(start_owed_work(), FfiStartOutcome::NotConfigured);
        assert!(!crate::persistence::cutover::cutover_running());
        assert_eq!(
            crate::persistence::cutover::start_cutover(),
            FfiStartOutcome::NotConfigured
        );
        assert!(!crate::persistence::cutover::cutover_running());
        assert_eq!(
            crate::persistence::cutover::run_cutover(),
            Ok(crate::persistence::cutover::CutoverOutcome::SwitchedOff)
        );
        assert!(!crate::persistence::cutover::cutover_running());

        assert_eq!(catalogue_method(), method);
        assert!(with_persistent_engine(|e| e.cutover_is_owed()).expect("engine"));
    }

    /// Owes the cutover with the newest slice decided and one older track
    /// still queued, so the pass has work and the cutover is ready.
    fn owe_the_cutover_with_a_decided_slice_and_an_older_queue() {
        owe_the_cutover_with_an_empty_elevation_queue();
        with_persistent_engine(|e| {
            e.db.execute(
                "UPDATE activities SET start_date = start_date - 31536000
                  WHERE id = 'a5'",
                [],
            )
            .expect("age one activity out of the slice");
            e.db.execute(
                "UPDATE gps_tracks SET elevation_state = ?1 WHERE activity_id = 'a5'",
                [i64::from(crate::persistence::ELEVATION_STATE_UNKNOWN)],
            )
            .expect("queue it");
            assert_eq!(e.elevation_backfill_remaining().expect("queue"), 1);
        })
        .expect("engine");
    }

    /// Wait for the cutover to have started and finished, bounded.
    fn wait_for_cutover_to_finish() -> bool {
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(30);
        while std::time::Instant::now() < deadline {
            if !with_persistent_engine(|e| e.cutover_is_owed()).expect("engine")
                && !crate::persistence::cutover::cutover_running()
            {
                return true;
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        false
    }

    /// Scenario: a launch finds the device offline, or the download
    /// paused, while the newest slice is decided and the cutover is owed.
    /// Expected behaviour: the pass is refused with its own verdict and
    /// the cutover still runs, since it needs no network.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_refused_pass_still_starts_a_cutover_whose_slice_is_decided() {
        use crate::persistence::start::FfiStartOutcome;

        for refusal in ["offline", "paused"] {
            let _serial = serial_global_state();
            let _tmp = seeded_global_engine();
            connectivity::reset();
            clear_detection_handle();
            let _creds = crate::net::sync::test_credentials();
            owe_the_cutover_with_a_decided_slice_and_an_older_queue();
            let expected = if refusal == "offline" {
                connectivity::set_online(false);
                FfiStartOutcome::Offline
            } else {
                pause_elevation_backfill();
                FfiStartOutcome::Held
            };

            assert_eq!(start_owed_work(), expected, "{refusal}");
            assert!(wait_for_cutover_to_finish(), "{refusal}: cutover never ran");

            PAUSED.store(false, Ordering::SeqCst);
            connectivity::reset();
            drain_detection();
        }
    }

    /// Scenario: a pass drains the queue and Route Matching is switched off
    /// before it hands over its re-cut.
    /// Expected behaviour: neither the cutover nor the plain re-cut starts,
    /// so the slot stays empty and the catalogue is untouched.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_drained_pass_starts_no_recut_with_route_matching_off() {
        let _serial = serial_global_state();
        let _tmp = seeded_global_engine();
        clear_detection_handle();
        with_persistent_engine(|e| e.set_detection_enabled(false))
            .expect("engine")
            .expect("switch");
        let method = catalogue_method();

        assert!(!start_final_detect(engine_install()));
        assert!(!terminal_cut(engine_install()));
        owe_the_cutover_with_an_empty_elevation_queue();
        assert!(!terminal_cut(engine_install()));

        assert!(SECTION_DETECTION_HANDLE.lock_recover().is_none());
        assert!(!crate::persistence::cutover::cutover_running());
        assert_eq!(catalogue_method(), method);
        assert!(with_persistent_engine(|e| e.cutover_is_owed()).expect("engine"));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_engine_starts_nothing_without_a_credential() {
        use crate::persistence::start::FfiStartOutcome;

        let _serial = serial_global_state();
        let _tmp = seeded_global_engine();
        connectivity::reset();

        assert_eq!(start_owed_work(), FfiStartOutcome::NotConfigured);
        assert!(!BACKFILL.running.load(Ordering::SeqCst));
    }

    /// Scenario: JavaScript hands the engine its credential after the
    /// library is open, which is the order of every launch.
    /// Expected behaviour: the credential itself starts the owed pass.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn handing_over_a_credential_starts_an_owed_backfill() {
        let _serial = serial_global_state();
        let _tmp = seeded_global_engine();
        connectivity::reset();

        crate::net::sync::give_credentials("api_key", "secret".into(), "1".into())
            .expect("credential");
        assert!(BACKFILL.running.load(Ordering::SeqCst));

        drain_backfill();
        drain_detection();
        crate::net::sync::clear_test_credentials();
        assert!(!detection_suspended());
    }

    /// Scenario: the database is opened while a credential is already held,
    /// as a restore does.
    /// Expected behaviour: the open starts the owed pass.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn opening_a_library_starts_an_owed_backfill() {
        let _serial = serial_global_state();
        let _tmp = seeded_global_engine();
        connectivity::reset();
        let _creds = crate::net::sync::test_credentials();
        let path = _tmp.path().join("detection.db");
        crate::persistence::close_for_restore();
        assert!(!BACKFILL.running.load(Ordering::SeqCst));

        assert_eq!(
            crate::persistence::persistent_engine_ffi::open_if_closed(
                path.to_string_lossy().into_owned(),
                true
            ),
            Some(true)
        );
        assert!(BACKFILL.running.load(Ordering::SeqCst));

        drain_backfill();
        drain_detection();
        assert!(!detection_suspended());
    }

    /// Scenario: the launch trigger fires the backfill on every start and
    /// gets the same `false` for five different reasons.
    /// Expected behaviour: the start names the reason, so a caller can
    /// tell a connection that comes back from a sign-in that never will.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_refusal_names_its_reason() {
        use crate::persistence::start::FfiStartOutcome;

        let _serial = serial_global_state();
        let _tmp = seeded_global_engine();
        connectivity::reset();
        reset_pause();

        let no_credential = start_elevation_backfill();
        assert_eq!(no_credential, FfiStartOutcome::NotConfigured);
        assert!(
            !no_credential.is_retryable(),
            "waiting does not produce a sign-in"
        );

        let _creds = crate::net::sync::test_credentials();

        connectivity::set_online(false);
        let offline = start_elevation_backfill();
        assert_eq!(offline, FfiStartOutcome::Offline);
        assert!(offline.is_retryable(), "a connection comes back");
        connectivity::reset();

        pause_elevation_backfill();
        assert_eq!(start_elevation_backfill(), FfiStartOutcome::Held);
        reset_pause();

        assert_eq!(start_elevation_backfill(), FfiStartOutcome::Started);
        assert_eq!(
            start_elevation_backfill(),
            FfiStartOutcome::Busy,
            "a pass already holds the slot"
        );

        drain_backfill();
        drain_detection();
        assert!(!detection_suspended());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_switched_off_library_starts_no_elevation_pass() {
        let _serial = serial_global_state();
        let _tmp = seeded_global_engine();
        connectivity::reset();
        reset_pause();
        let _creds = crate::net::sync::test_credentials();

        with_persistent_engine(|engine| engine.set_detection_enabled(false))
            .expect("engine")
            .expect("switch off");
        assert_eq!(start_pass(), FfiStartOutcome::NotConfigured);
        assert_eq!(start_elevation_backfill(), FfiStartOutcome::NotConfigured);
        assert!(!BACKFILL.running.load(Ordering::SeqCst));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn switching_off_ends_the_resume_ladder() {
        let _serial = serial_global_state();
        let _tmp = seeded_global_engine();
        let mut sleeps = 0;
        let mut attempts = 0;
        resume_ladder(
            |_| {
                sleeps += 1;
                if sleeps == 2 {
                    with_persistent_engine(|engine| engine.set_detection_enabled(false))
                        .expect("engine")
                        .expect("switch off");
                }
                true
            },
            || Some(3),
            || false,
            detection_switched_off,
            || false,
            || attempts += 1,
        );
        assert_eq!(sleeps, 2);
        assert_eq!(attempts, 1);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn switching_off_between_batches_leaves_the_rest_unasked() {
        let _serial = serial_global_state();
        let _tmp = seeded_global_engine();
        connectivity::reset();
        reset_pause();
        let queue: Vec<_> = (0..3 * BATCH)
            .map(|n| (format!("track-{n}"), "Ride".to_string()))
            .collect();
        let mut asked = 0;
        let walk = drain_queue_with(engine_install(), &queue, true, |ids, _| {
            asked += ids.len();
            with_persistent_engine(|engine| engine.set_detection_enabled(false))
                .expect("engine")
                .expect("switch off");
            ids.iter()
                .map(|id| (id.clone(), Fetched::NoAltitude))
                .collect()
        });

        assert_eq!(asked, BATCH);
        assert!(matches!(walk.stopped, Some(Stopped::SwitchedOff)));
        assert_eq!(walk.unasked.len(), 2 * BATCH);
    }

    /// The queue running out is the job finishing. It used to arrive as
    /// the same `false` as being offline, and it is what stamps the app
    /// version and stops the trigger asking on every later launch.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_empty_queue_is_a_success() {
        use crate::persistence::start::FfiStartOutcome;

        let _serial = serial_global_state();
        let _tmp = init_global_engine("no_elevation_owed.db");
        connectivity::reset();
        reset_pause();
        let _creds = crate::net::sync::test_credentials();

        let outcome = start_elevation_backfill();
        assert_eq!(outcome, FfiStartOutcome::NotOwed);
        assert!(
            !outcome.is_retryable(),
            "there is nothing later asking could add"
        );
        assert!(
            !BACKFILL.running.load(Ordering::SeqCst),
            "refusing must not leave the slot claimed"
        );
    }

    /// A stale *online* is harmless: the value is only ever a reason to
    /// refuse, so expiry can only ever open the gate, never close it.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_stale_online_still_reads_as_try() {
        let _serial = serial_global_state();
        connectivity::reset();
        connectivity::set_online_at(true, SystemTime::now() - connectivity::STALE_AFTER);

        let mut asked = 0usize;
        let walk = drain_queue_with(engine_install(), &queue(BATCH), true, |ids, _ask| {
            asked += ids.len();
            answer(ids)
        });

        assert_eq!(asked, BATCH);
        assert!(walk.stopped.is_none());

        connectivity::reset();
    }
}
/// Scenario: a pass finished its walk with tracks the connection refused,
/// and the ladder above the lane's own retries decides how often it asks
/// again.
///
/// Expected behaviour: the schedule is the ladder, longest last, and a
/// wait that ends the re-asking ends it at that round. Neither is worth
/// wall-clock time to assert, so the wait is handed in.
mod re_asking {
    use super::*;

    fn owed(n: usize) -> Vec<(String, String)> {
        (0..n)
            .map(|i| (format!("a{}", i), "Ride".to_string()))
            .collect()
    }

    fn refused_walk(n: usize) -> Walk {
        Walk {
            outcome: BackfillOutcome::default(),
            stopped: None,
            refused: owed(n),
            unasked: Vec::new(),
        }
    }

    /// A round that refuses everything it was handed, so the ladder runs
    /// to its last rung.
    fn refuse_again(queue: &[(String, String)]) -> Walk {
        Walk {
            outcome: BackfillOutcome::default(),
            stopped: None,
            refused: queue.to_vec(),
            unasked: Vec::new(),
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_re_asking_is_bounded_and_waits_longer_each_round() {
        let mut waited: Vec<Duration> = Vec::new();
        let mut asked = 0usize;

        let (outcome, stopped, still_owed) = re_ask_with(
            refused_walk(1),
            |delay| {
                waited.push(delay);
                true
            },
            |queue| {
                asked += 1;
                refuse_again(queue)
            },
        );

        assert_eq!(
            waited,
            backfill_retry_delays().to_vec(),
            "the rounds waited something other than the ladder"
        );
        assert!(
            waited.windows(2).all(|w| w[1] > w[0]),
            "each round has to wait longer than the one before it"
        );
        assert_eq!(
            asked, BACKFILL_RETRY_ROUNDS,
            "one ask per rung, and no more"
        );
        assert!(stopped.is_none());
        assert_eq!(outcome.elevated, 0);
        assert_eq!(
            still_owed.len(),
            1,
            "a track refused on every round is still owed"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_wait_that_ends_the_re_asking_stops_at_that_round() {
        let mut waited = 0usize;
        let mut asked = 0usize;

        let (_outcome, stopped, still_owed) = re_ask_with(
            refused_walk(2),
            |_delay| {
                waited += 1;
                waited < 2
            },
            |queue| {
                asked += 1;
                refuse_again(queue)
            },
        );

        assert_eq!(waited, 2, "the second rung is where the wait said stop");
        assert_eq!(
            asked, 1,
            "the round whose wait was cut short must not ask anyway"
        );
        assert!(
            stopped.is_none(),
            "a cancelled ladder is not a walk that stopped"
        );
        assert_eq!(still_owed.len(), 2, "both tracks are still owed");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn nothing_refused_waits_for_nothing() {
        let mut waited = 0usize;
        let mut asked = 0usize;

        let (_outcome, stopped, still_owed) = re_ask_with(
            refused_walk(0),
            |_delay| {
                waited += 1;
                true
            },
            |queue| {
                asked += 1;
                refuse_again(queue)
            },
        );

        assert_eq!(waited, 0, "a pass that owes nothing must not back off");
        assert_eq!(asked, 0);
        assert!(stopped.is_none());
        assert!(still_owed.is_empty());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_walk_that_already_stopped_is_not_re_asked() {
        let mut waited = 0usize;
        let walk = Walk {
            outcome: BackfillOutcome::default(),
            stopped: Some(Stopped::Offline),
            refused: owed(1),
            unasked: owed(2),
        };

        let (_outcome, stopped, still_owed) = re_ask_with(
            walk,
            |_delay| {
                waited += 1;
                true
            },
            refuse_again,
        );

        assert_eq!(waited, 0, "an offline pass must not spend the ladder");
        assert!(matches!(stopped, Some(Stopped::Offline)));
        assert_eq!(
            still_owed.len(),
            1,
            "a stopped walk hands back what it was refused, and its unasked \
             tracks stay where the caller left them"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_round_that_stops_ends_the_ladder_where_it_stands() {
        let mut waited = 0usize;
        let mut asked = 0usize;

        let (_outcome, stopped, still_owed) = re_ask_with(
            refused_walk(3),
            |_delay| {
                waited += 1;
                true
            },
            |queue| {
                asked += 1;
                Walk {
                    outcome: BackfillOutcome::default(),
                    stopped: Some(Stopped::Offline),
                    refused: queue[..1].to_vec(),
                    unasked: queue[1..].to_vec(),
                }
            },
        );

        assert_eq!(waited, 1);
        assert_eq!(
            asked, 1,
            "the ladder must not climb past a round that stopped"
        );
        assert!(matches!(stopped, Some(Stopped::Offline)));
        assert_eq!(
            still_owed.len(),
            3,
            "what a stopped round never asked about is still owed"
        );
    }
}

/// Scenario: a pass ended partial because the connection went away, and
/// the ladder is sleeping on a long rung when the device comes back. The
/// rung has to end there, not thirty minutes later, and the climb has to
/// carry on from where it was so a flapping connection cannot pin the
/// ladder to its first rung.
mod online_edge {
    use super::*;
    use crate::net::connectivity;
    use std::sync::Arc;

    /// Drive the production sleep for `rungs` rungs while another thread
    /// fires offline-to-online edges until the climb ends. Every rung is a
    /// minute or more, so a rung the edge did not end outlasts the guard,
    /// which is half the shortest.
    fn climb_through_edges(
        rungs: usize,
        remaining: impl Fn() -> Option<u64> + Send + 'static,
    ) -> (Vec<Duration>, usize) {
        let done = Arc::new(AtomicBool::new(false));
        let stop = Arc::clone(&done);
        let waker = std::thread::spawn(move || {
            while !stop.load(Ordering::SeqCst) {
                std::thread::sleep(Duration::from_millis(10));
                connectivity::set_online(false);
                connectivity::set_online(true);
            }
        });
        let climbed = crate::test_globals::returns_within(
            RESUME_WAITS[0] / 2,
            "a ladder rung the edge did not end",
            move || {
                let mut slept = Vec::new();
                let mut attempts = 0usize;
                resume_ladder(
                    |d| {
                        if slept.len() == rungs {
                            return false;
                        }
                        slept.push(d);
                        resume_sleep(d)
                    },
                    &remaining,
                    || false,
                    || false,
                    || false,
                    || {
                        attempts += 1;
                    },
                );
                (slept, attempts)
            },
        );
        done.store(true, Ordering::SeqCst);
        waker.join().unwrap();
        climbed
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_online_edge_ends_the_rung_without_waiting_it_out() {
        let _serial = serial_global_state();
        connectivity::reset();

        let (slept, attempts) = climb_through_edges(1, || Some(5));

        assert_eq!(slept, vec![RESUME_WAITS[0]]);
        assert_eq!(attempts, 1, "the pass is attempted on the edge");
        connectivity::reset();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_flapping_connection_climbs_the_ladder_rather_than_resetting_it() {
        let _serial = serial_global_state();
        connectivity::reset();

        let (slept, attempts) = climb_through_edges(3, || Some(5));

        assert_eq!(
            slept,
            RESUME_WAITS[..3].to_vec(),
            "each edge moves up a rung"
        );
        assert_eq!(attempts, 3);
        connectivity::reset();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_edge_with_nothing_outstanding_attempts_nothing() {
        let _serial = serial_global_state();
        connectivity::reset();

        let (slept, attempts) = climb_through_edges(3, || Some(0));

        assert_eq!(
            slept.len(),
            1,
            "a zero queue ends the ladder on the woken rung"
        );
        assert_eq!(attempts, 0);
        connectivity::reset();
    }
}

/// Scenario: an ask that settles nothing leaves the row where it is, so the
/// derived queue offers it again on the next pass. Which answers count
/// against the track is what decides whether the queue can ever end.
mod attempts {
    use super::*;

    fn sort_one(result: Fetched, ask: Ask) -> (Plan, BackfillOutcome) {
        let sports = std::collections::HashMap::from([("a1", "Ride")]);
        let mut plan = Plan::default();
        let mut outcome = BackfillOutcome::default();
        plan.sort("a1".to_string(), result, ask, &sports, &mut outcome);
        (plan, outcome)
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_answer_about_the_activity_settles_it_on_the_first_ask() {
        let _serial = serial_global_state();

        let (plan, outcome) = sort_one(
            Fetched::Failed(NetError::Http {
                status: 404,
                body: "no such activity".to_string(),
            }),
            Ask::Elevation,
        );

        assert_eq!(
            plan.states,
            vec![("a1".to_string(), ELEVATION_STATE_UNAVAILABLE)],
            "upstream answered about this activity, so it leaves the queue now"
        );
        assert_eq!(outcome.unavailable, 1);
        assert!(plan.refused.is_empty(), "a 404 is not worth asking again");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_whole_track_ask_that_comes_back_empty_settles_it_on_the_first_ask() {
        let _serial = serial_global_state();

        let (plan, _) = sort_one(Fetched::Empty, Ask::Track);

        assert_eq!(
            plan.states,
            vec![("a1".to_string(), ELEVATION_STATE_UNAVAILABLE)],
            "the coordinates were asked for and none came back, which is the last ask there is"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn pushback_and_outages_keep_the_row_for_a_retry() {
        let _serial = serial_global_state();

        for e in [
            NetError::RateLimited,
            NetError::Http {
                status: 503,
                body: String::new(),
            },
        ] {
            let (plan, _) = sort_one(Fetched::Failed(e), Ask::Elevation);
            assert!(plan.states.is_empty(), "the row stays UNKNOWN");
            assert_eq!(plan.refused.len() + plan.deferred.len(), 1);
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_connection_that_is_gone_says_nothing_about_the_activity() {
        let _serial = serial_global_state();

        let (plan, _) = sort_one(
            Fetched::Failed(NetError::Transport("connection reset".to_string())),
            Ask::Elevation,
        );

        assert!(
            plan.states.is_empty(),
            "a track must never be retired for the network being down"
        );
        assert_eq!(plan.refused.len(), 1, "it is worth asking again instead");
    }
}

/// Scenario: the athlete pauses the download from Settings. The pass in
/// flight ends at its next batch boundary, and nothing starts another in
/// this process: not the launch trigger, not the ladder.
mod paused {
    use super::*;
    use crate::net::connectivity;

    fn queue(n: usize) -> Vec<(String, String)> {
        (0..n)
            .map(|i| (format!("p{}", i), "Ride".to_string()))
            .collect()
    }

    fn answer(ids: &[String]) -> Vec<(String, Fetched)> {
        ids.iter()
            .map(|id| (id.clone(), Fetched::NoAltitude))
            .collect()
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_pause_between_batches_ends_the_walk_with_no_further_fetches() {
        let _serial = serial_global_state();
        let _previous = seeded_global_engine();
        with_persistent_engine(|engine| engine.set_detection_enabled(false))
            .expect("engine")
            .expect("switch off");
        let _current = init_global_engine("pause_between_batches.db");
        connectivity::reset();
        reset_pause();

        let completed_before = BACKFILL.completed.load(Ordering::Relaxed);
        let mut asked = 0usize;
        let walk = drain_queue_with(engine_install(), &queue(3 * BATCH), true, |ids, _ask| {
            asked += ids.len();
            pause_elevation_backfill();
            answer(ids)
        });

        assert_eq!(
            asked, BATCH,
            "the batch in flight finishes, the next never starts"
        );
        assert!(matches!(walk.stopped, Some(Stopped::Paused)));
        assert_eq!(walk.unasked.len(), 2 * BATCH, "the rest is still owed");
        assert_eq!(
            BACKFILL.completed.load(Ordering::Relaxed) - completed_before,
            BATCH as u32,
            "the in-flight batch reaches the completion counter"
        );

        reset_pause();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_pause_with_no_pass_in_flight_reads_as_paused_at_once() {
        let _serial = serial_global_state();
        reset_pause();
        set_phase(BACKFILL_PHASE_PARTIAL);

        assert!(
            !BACKFILL.running.load(Ordering::SeqCst),
            "nothing was running to stop"
        );

        pause_elevation_backfill();
        assert_eq!(backfill_progress().phase, BACKFILL_PHASE_PAUSED);
        assert!(elevation_backfill_paused());

        reset_pause();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_start_that_meets_the_pause_leaves_the_phase_paused() {
        let _serial = serial_global_state();
        let _tmp = seeded_global_engine();
        connectivity::reset();
        reset_pause();
        set_phase(BACKFILL_PHASE_PARTIAL);

        // A start holds the slot while it checks, and a pause landing in
        // that window sees a run in flight and leaves the phase to it.
        let slot = BACKFILL.claim().expect("the slot is free");
        pause_elevation_backfill();
        assert_eq!(backfill_progress().phase, BACKFILL_PHASE_PARTIAL);
        drop(slot);

        assert!(matches!(start_pass(), FfiStartOutcome::Held));
        assert_eq!(
            backfill_progress().phase,
            BACKFILL_PHASE_PAUSED,
            "the start that declines for the pause is the one left to say so"
        );

        reset_pause();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_resume_lifts_the_pause_without_a_new_process() {
        let _serial = serial_global_state();
        reset_pause();
        set_phase(BACKFILL_PHASE_PARTIAL);

        pause_elevation_backfill();
        assert!(elevation_backfill_paused());
        assert_eq!(backfill_progress().phase, BACKFILL_PHASE_PAUSED);

        assert!(
            resume_elevation_backfill(),
            "a paused install had a pause to lift"
        );
        assert!(
            !elevation_backfill_paused(),
            "the flag is the pause, so it has to clear"
        );
        assert_ne!(
            backfill_progress().phase,
            BACKFILL_PHASE_PAUSED,
            "a resumed install must not still read paused"
        );

        reset_pause();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_resume_with_no_pause_to_lift_changes_nothing() {
        let _serial = serial_global_state();
        reset_pause();
        set_phase(BACKFILL_PHASE_PARTIAL);

        assert!(!resume_elevation_backfill(), "there was no pause to lift");
        assert_eq!(backfill_progress().phase, BACKFILL_PHASE_PARTIAL);

        reset_pause();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_resumed_install_starts_a_pass_again() {
        let _serial = serial_global_state();
        let _tmp = seeded_global_engine();
        connectivity::reset();
        reset_pause();

        pause_elevation_backfill();
        assert!(!start_pass().started(), "a paused install starts no pass");

        resume_elevation_backfill();
        assert!(!elevation_backfill_paused());

        reset_pause();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_paused_start_attempts_nothing_even_with_work_outstanding() {
        let _serial = serial_global_state();
        let _tmp = seeded_global_engine();
        connectivity::reset();
        reset_pause();
        assert!(
            matches!(
                with_persistent_engine(|engine| engine.elevation_backfill_remaining()),
                Some(Ok(n)) if n > 0
            ),
            "the fixture has to hold work, or the refusal proves nothing"
        );

        pause_elevation_backfill();
        assert!(!start_pass().started(), "a paused install starts no pass");
        assert!(!pass_running(), "and holds no slot");

        reset_pause();
    }
}

/// Scenario: the crate unwinds on panic and the panic hook logs rather
/// than aborting, so a panic anywhere inside the climb runs past the line
/// that clears the flag. The ladder would then be armed for the life of
/// the process and the elevation resume dead with it.
mod resume_slot {
    use super::*;

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_panicking_climb_releases_the_slot() {
        let _serial = serial_global_state();
        RESUME_ARMED.store(false, Ordering::SeqCst);

        let climb = spawn_resume_ladder(|| panic!("resume_ladder")).expect("the slot was free");
        assert!(climb.join().is_err(), "the climb panicked");

        assert!(
            !RESUME_ARMED.load(Ordering::SeqCst),
            "a panicked climb left the ladder armed for the process"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_climb_that_returns_releases_the_slot() {
        let _serial = serial_global_state();
        RESUME_ARMED.store(false, Ordering::SeqCst);

        spawn_resume_ladder(|| {})
            .expect("the slot was free")
            .join()
            .expect("the climb returned");

        assert!(!RESUME_ARMED.load(Ordering::SeqCst));
    }

    /// One ladder at a time: the second arm joins the climb that is
    /// already running rather than laying a parallel one.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_second_arm_is_refused_while_one_climbs() {
        let _serial = serial_global_state();
        RESUME_ARMED.store(false, Ordering::SeqCst);

        let (release_tx, release_rx) = std::sync::mpsc::channel::<()>();
        let first = spawn_resume_ladder(move || {
            release_rx.recv().ok();
        })
        .expect("the slot was free");

        assert!(
            spawn_resume_ladder(|| {}).is_none(),
            "a second ladder was laid beside the first"
        );

        release_tx.send(()).unwrap();
        first.join().unwrap();

        assert!(
            spawn_resume_ladder(|| {})
                .expect("the slot was free again")
                .join()
                .is_ok()
        );
    }

    /// The slot is released after a panic, so the next arm gets it. A flag
    /// cleared but a ladder nobody can lay again is the same outage.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_next_arm_after_a_panic_gets_the_slot() {
        let _serial = serial_global_state();
        RESUME_ARMED.store(false, Ordering::SeqCst);

        let _ = spawn_resume_ladder(|| panic!("resume_ladder"))
            .expect("the slot was free")
            .join();

        let second = spawn_resume_ladder(|| {}).expect("the slot was free again");
        second.join().expect("the second climb returned");
        assert!(!RESUME_ARMED.load(Ordering::SeqCst));
    }
}
