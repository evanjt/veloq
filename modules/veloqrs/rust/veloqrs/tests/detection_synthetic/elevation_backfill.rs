//! The one-shot elevation backfill.
//!
//! Scenario: a library stored before tracks carried elevation. The backfill
//! re-fetches every flat track, holds detection off for the whole pass, and
//! re-cuts the catalogue exactly once at the end.
//!
//! The queue is derived from `gps_tracks.elevation_state` on every call, so
//! resumability is a property of the data rather than of a saved cursor. These
//! tests drive the blocking runner directly against a mock server, which is
//! what the detached FFI thread calls.
//!
//! Coordinates here are synthetic.
//!
//! Runs against the process-global engine, exactly like production, so the
//! tests take a file-local lock and run one at a time.
//!
//! Built only with `--features synthetic`: standing a worker-applied run in
//! the detection slot takes a constructor that exists only in that lane.

use httpmock::prelude::*;
use serde_json::json;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tempfile::TempDir;
use tracematch::GpsPoint;
use veloqrs::net::Transport;
use veloqrs::net::elevation_backfill::{
    BACKFILL_PHASE_COMPLETE, BACKFILL_PHASE_FETCHING, BACKFILL_PHASE_PARTIAL,
    BACKFILL_PHASE_PAUSED, BACKFILL_PHASE_WAITING, BackfillRun, MAX_CONSECUTIVE_FAILURES,
    backfill_progress, detect_runs_started, elevation_backfill_paused, pause_elevation_backfill,
    reset_elevation_backfill_pause, run_elevation_backfill,
};
use veloqrs::net::governor::{AuthMethod, Governor, NoopPolicy};
use veloqrs::net::sync::{SYNC_SERVICE, SyncState};
use veloqrs::persistence::persistent_engine_ffi::{
    SECTION_DETECTION_HANDLE, persistent_engine_init,
};
use veloqrs::persistence::{detection_suspended, with_persistent_engine};

const UNKNOWN: u8 = 0;
const FETCHED: u8 = 1;
const UNAVAILABLE: u8 = 2;

/// A flat eight-point line, distinct per seed so the pool holds real ground.
fn flat_track(seed: f64) -> Vec<GpsPoint> {
    (0..8)
        .map(|i| GpsPoint::new(46.2 + seed + f64::from(i) * 0.001, 7.35 + seed))
        .collect()
}

/// The response an activity with altitude sends back: eight coordinates and
/// eight matching altitudes, in the one index space.
fn elevated_streams(seed: f64) -> serde_json::Value {
    let lats: Vec<f64> = (0..8).map(|i| 46.2 + seed + f64::from(i) * 0.001).collect();
    let lngs: Vec<f64> = (0..8).map(|_| 7.35 + seed).collect();
    let alts: Vec<f64> = (0..8).map(|i| 1000.0 + f64::from(i) * 12.0).collect();
    json!([
        {"type": "latlng", "data": lats, "data2": lngs},
        {"type": "altitude", "data": alts}
    ])
}

/// The response an activity with no barometer or DEM sends back: coordinates
/// and nothing else.
fn flat_streams(seed: f64) -> serde_json::Value {
    let lats: Vec<f64> = (0..8).map(|i| 46.2 + seed + f64::from(i) * 0.001).collect();
    let lngs: Vec<f64> = (0..8).map(|_| 7.35 + seed).collect();
    json!([{"type": "latlng", "data": lats, "data2": lngs}])
}

fn fast_transport(base: String) -> Transport {
    veloqrs::net::sync::route_session_to(Some(&base));
    let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)).without_backoff_waits());
    Transport::with_governor(base, AuthMethod::ApiKey("k"), gov).expect("transport")
}

/// The same transport carrying an OAuth token, so the auth method a 401
/// arrives under is a variable the tests can set.
fn fast_oauth_transport(base: String) -> Transport {
    veloqrs::net::sync::route_session_to(Some(&base));
    let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)).without_backoff_waits());
    Transport::with_governor(base, AuthMethod::Bearer("t"), gov).expect("transport")
}

/// The athlete every pass in this file runs for. It only matters to the tests
/// that drive a 401: the id names the profile endpoint the rejection is
/// confirmed on.
const ATHLETE: &str = "i1";

/// A pass for [`ATHLETE`], so the id stays out of the tests that do not care.
fn run_backfill(transport: &Transport) -> BackfillRun {
    run_elevation_backfill(transport, ATHLETE)
}

/// Answer the confirmation the park now asks for, so a 401 on a track counts
/// as a rejected credential rather than a single unexplained refusal.
fn confirm_rejection(server: &MockServer) {
    server.mock(|when, then| {
        when.path("/athlete/i1");
        then.status(401);
    });
}

/// The process-wide sync service is shared across these tests, so each one
/// that reads it starts from a live session rather than the last test's park.
///
/// The credential is what does it. `finish` refuses to write over the
/// `auth_expired` latch, deliberately, so that a parked athlete is not un-parked
/// by the interrupted run's own tail, and a `finish(Idle)` on its own therefore
/// left a neighbour's park standing. Setting a credential is the one thing that
/// releases the latch, and it is also what a live session is.
///
/// Setting it also makes the engine start whatever the stored queue owes, so
/// that is held off with a pause while it is set and waited out after.
fn live_session() {
    pause_elevation_backfill();
    veloqrs::net::sync::set_credentials_from_native("api_key", "k", ATHLETE)
        .expect("api_key is a known auth method");
    SYNC_SERVICE.finish(SyncState::Idle, None, false);
    wait_for_background_work();
    reset_elevation_backfill_pause();
}

fn sync_state() -> SyncState {
    SYNC_SERVICE.snapshot().state
}

/// A fresh global engine holding `ids` flat tracks, all at elevation state
/// unknown. Returns the temp dir so the database outlives the test body.
fn seeded_engine(ids: &[&str]) -> (TempDir, std::path::PathBuf) {
    drain_detection();
    live_session();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");
    assert!(persistent_engine_init(
        path.to_str().expect("utf-8 path").to_string()
    ));
    with_persistent_engine(|engine| {
        for (i, id) in ids.iter().enumerate() {
            engine
                .add_activity(
                    (*id).to_string(),
                    flat_track(i as f64 * 0.05),
                    "Ride".into(),
                )
                .expect("add activity");
            engine
                .update_activity_metadata(
                    id,
                    Some(1_700_000_000 - i as i64 * 86_400),
                    Some("ride"),
                    Some(12_345.0),
                    Some(3_600),
                )
                .expect("metadata");
        }
    })
    .expect("engine");
    // Rides an athlete synced from intervals.icu, which stays connected.
    crate::fixture_support::hold_synced_rows_for_intervals(
        &rusqlite::Connection::open(&path).expect("open"),
    );
    (dir, path)
}

/// Wait until no detection run holds the global handle, so one test's re-cut
/// cannot make the next test's re-cut lose a start race.
fn drain_detection() {
    let deadline = Instant::now() + Duration::from_secs(120);
    loop {
        let busy = SECTION_DETECTION_HANDLE
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .is_some();
        if !busy {
            return;
        }
        assert!(Instant::now() < deadline, "detection never went idle");
        std::thread::sleep(Duration::from_millis(100));
    }
}

/// The pass and source-pass threads still alive, by name. The runtime, the CPU
/// pool and the schedulers live for the whole process and are not work; the
/// detection worker is drained through its handle.
fn lingering_threads() -> Vec<String> {
    let mut names = Vec::new();
    for task in std::fs::read_dir("/proc/self/task")
        .expect("task list")
        .flatten()
    {
        let name = std::fs::read_to_string(task.path().join("comm")).unwrap_or_default();
        let name = name.trim();
        if matches!(
            name,
            "veloq-elev" | "veloq-streams" | "veloq-ground" | "veloq-cutover" | "veloq-open"
        ) {
            names.push(name.to_string());
        }
    }
    names
}

/// Wait until every thread the engine started on its own has ended.
///
/// A credential or a library opening makes the engine start the work it owes
/// (a pass, the ladder behind it, a source pass), and none of it is joined. A
/// pause is what ends the ladder, and an online edge is what wakes it to see
/// that, since it otherwise sleeps out its rung.
fn wait_for_background_work() {
    let deadline = Instant::now() + Duration::from_secs(120);
    while !lingering_threads().is_empty() {
        assert!(
            Instant::now() < deadline,
            "background work never ended: {:?}",
            lingering_threads()
        );
        // Every pass, because a ladder that has not yet started its sleep
        // misses an edge that landed before it.
        veloqrs::net::connectivity::set_online(false);
        veloqrs::net::connectivity::set_online(true);
        std::thread::sleep(Duration::from_millis(20));
    }
}

fn queue_ids() -> Vec<String> {
    with_persistent_engine(|engine| engine.tracks_missing_elevation())
        .expect("engine")
        .expect("queue")
        .into_iter()
        .map(|(id, _)| id)
        .collect()
}

/// The column itself rather than the queue, so a fetched track and an
/// unavailable one are distinguishable.
fn state_of(id: &str) -> u8 {
    with_persistent_engine(|engine| engine.elevation_state_of_track(id))
        .expect("engine")
        .expect("stored track")
}

/// The activity row, read on a second connection, so an assertion cannot be
/// satisfied by an in-memory value the database never received.
fn activity_row(path: &std::path::Path, id: &str) -> (Option<i64>, Option<String>, Option<f64>) {
    let conn = rusqlite::Connection::open(path).expect("reopen database");
    conn.query_row(
        "SELECT start_date, name, distance_meters FROM activities WHERE id = ?1",
        rusqlite::params![id],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    )
    .expect("read activity row")
}

/// Block until the pass has entered its fetch loop, so a sample taken next is
/// a sample taken mid-conversion rather than before it started.
fn wait_for_fetching() {
    let deadline = Instant::now() + Duration::from_secs(10);
    while backfill_progress().phase != BACKFILL_PHASE_FETCHING {
        assert!(Instant::now() < deadline, "the pass never started fetching");
        std::thread::sleep(Duration::from_millis(5));
    }
}

/// True while a detection run holds the process-wide handle.
fn detection_handle_installed() -> bool {
    SECTION_DETECTION_HANDLE
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .is_some()
}

fn outstanding() -> u64 {
    with_persistent_engine(|engine| engine.elevation_backfill_outstanding()).expect("engine")
}

// ============================================================================

/// The queue is the not-yet-fetched set, and completed work leaves it.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_queue_is_the_not_yet_fetched_set_and_shrinks_as_work_lands() {
    let _serial_state = super::serial_state();
    let (_dir, _path) = seeded_engine(&["a1", "a2", "a3"]);

    let mut before = queue_ids();
    before.sort();
    assert_eq!(before, vec!["a1", "a2", "a3"]);

    let server = MockServer::start();
    for (i, id) in ["a1", "a2", "a3"].iter().enumerate() {
        server.mock(|when, then| {
            when.path(format!("/activity/{}/streams.json", id));
            then.status(200)
                .json_body(elevated_streams(i as f64 * 0.05));
        });
    }

    let run = run_backfill(&fast_transport(server.base_url()));
    let BackfillRun::Finished(outcome) = run else {
        panic!("expected a finished pass, got {:?}", run);
    };
    assert_eq!(outcome.queued, 3);
    assert_eq!(outcome.elevated, 3);
    assert!(
        queue_ids().is_empty(),
        "completed work must leave the queue"
    );
    drain_detection();
}

/// A pass that could not finish resumes from the column, and does not re-fetch
/// what already landed.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_interrupted_pass_resumes_and_does_not_redo_completed_work() {
    let _serial_state = super::serial_state();
    let (_dir, _path) = seeded_engine(&["a1", "a2", "a3"]);

    let server = MockServer::start();
    let ok_a1 = server.mock(|when, then| {
        when.path("/activity/a1/streams.json");
        then.status(200).json_body(elevated_streams(0.0));
    });
    let ok_a2 = server.mock(|when, then| {
        when.path("/activity/a2/streams.json");
        then.status(200).json_body(elevated_streams(0.05));
    });
    let mut broken_a3 = server.mock(|when, then| {
        when.path("/activity/a3/streams.json");
        then.status(503);
    });

    let first = run_backfill(&fast_transport(server.base_url()));
    let BackfillRun::Finished(outcome) = first else {
        panic!("a failing activity must not fail the pass, got {:?}", first);
    };
    assert_eq!(outcome.elevated, 2);
    assert_eq!(outcome.failed, 1);
    assert_eq!(
        outcome.detects_started, 0,
        "a pass that leaves flat tracks must not re-cut over the mixed library"
    );
    assert_eq!(queue_ids(), vec!["a3"], "only the unfinished track remains");
    assert_eq!(
        backfill_progress().phase,
        BACKFILL_PHASE_PARTIAL,
        "an outstanding track is not a complete conversion"
    );
    ok_a1.assert_calls(1);
    ok_a2.assert_calls(1);
    drain_detection();

    broken_a3.delete();
    server.mock(|when, then| {
        when.path("/activity/a3/streams.json");
        then.status(200).json_body(elevated_streams(0.10));
    });

    let second = run_backfill(&fast_transport(server.base_url()));
    let BackfillRun::Finished(outcome) = second else {
        panic!("expected a finished pass, got {:?}", second);
    };
    assert_eq!(
        outcome.queued, 1,
        "the second pass starts with what is left"
    );
    assert_eq!(outcome.elevated, 1);
    assert_eq!(
        outcome.detects_started, 1,
        "the pass that drains the queue owes the whole conversion its re-cut"
    );
    ok_a1.assert_calls(1);
    ok_a2.assert_calls(1);
    assert!(queue_ids().is_empty());
    drain_detection();
}

/// Detection is held off for the whole conversion, no run holds the global
/// handle while tracks are landing, and it resumes when the pass ends.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn detection_is_suspended_for_the_whole_pass_and_released_at_the_end() {
    let _serial_state = super::serial_state();
    let ids: Vec<String> = (0..12).map(|i| format!("a{}", i)).collect();
    let refs: Vec<&str> = ids.iter().map(|s| s.as_str()).collect();
    let (_dir, _path) = seeded_engine(&refs);
    assert!(!detection_suspended(), "the pass has not started yet");

    let server = MockServer::start();
    for (i, id) in ids.iter().enumerate() {
        server.mock(|when, then| {
            when.path(format!("/activity/{}/streams.json", id));
            then.status(200)
                .delay(Duration::from_millis(120))
                .json_body(elevated_streams(i as f64 * 0.02));
        });
    }

    let base = server.base_url();
    let runner = std::thread::spawn(move || run_backfill(&fast_transport(base)));

    wait_for_fetching();
    let mut samples = 0;
    while backfill_progress().phase == BACKFILL_PHASE_FETCHING {
        assert!(
            detection_suspended(),
            "detection went live while the library was half converted"
        );
        assert!(
            !detection_handle_installed(),
            "a detection run held the handle mid-conversion"
        );
        samples += 1;
        std::thread::sleep(Duration::from_millis(10));
    }
    assert!(samples > 0, "the fetch loop was never observed");

    let run = runner.join().expect("runner thread");
    assert!(matches!(run, BackfillRun::Finished(_)));
    assert!(
        !detection_suspended(),
        "the guard must release when the pass ends"
    );
    drain_detection();
}

/// The release is structural, so a pass that cannot proceed leaves detection
/// working rather than wedged off.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn detection_is_released_when_the_pass_fails() {
    let _serial_state = super::serial_state();
    let (_dir, _path) = seeded_engine(&["a1", "a2"]);

    let server = MockServer::start();
    server.mock(|when, then| {
        when.path_includes("/streams.json");
        then.status(401);
    });

    let run = run_backfill(&fast_transport(server.base_url()));
    assert!(
        matches!(run, BackfillRun::Failed(_)),
        "a rejected credential fails the pass, got {:?}",
        run
    );
    assert!(
        !detection_suspended(),
        "a failed pass must still release detection"
    );
    assert_eq!(
        queue_ids().len(),
        2,
        "a rejected credential changes nothing, so the queue stands"
    );
}

/// One re-cut for the whole conversion, and it starts only after the last
/// activity.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn exactly_one_detect_fires_and_it_fires_at_the_end() {
    let _serial_state = super::serial_state();
    // More activities than one batch, so the conditioning cadence would have
    // had several chances to fire had the suspension not held.
    let ids: Vec<String> = (0..25).map(|i| format!("a{}", i)).collect();
    let refs: Vec<&str> = ids.iter().map(|s| s.as_str()).collect();
    let (_dir, _path) = seeded_engine(&refs);

    let before = detect_runs_started();

    let server = MockServer::start();
    for (i, id) in ids.iter().enumerate() {
        server.mock(|when, then| {
            when.path(format!("/activity/{}/streams.json", id));
            then.status(200)
                .delay(Duration::from_millis(60))
                .json_body(elevated_streams(i as f64 * 0.01));
        });
    }

    let base = server.base_url();
    let runner = std::thread::spawn(move || run_backfill(&fast_transport(base)));

    wait_for_fetching();
    while backfill_progress().phase == BACKFILL_PHASE_FETCHING {
        assert_eq!(
            detect_runs_started(),
            before,
            "a detect fired mid-conversion"
        );
        std::thread::sleep(Duration::from_millis(10));
    }

    let run = runner.join().expect("runner thread");
    let BackfillRun::Finished(outcome) = run else {
        panic!("expected a finished pass, got {:?}", run);
    };

    assert_eq!(outcome.elevated, 25);
    assert_eq!(
        outcome.detects_started, 1,
        "the conversion re-cuts exactly once"
    );
    assert_eq!(
        detect_runs_started() - before,
        1,
        "the process saw exactly one backfill detect"
    );
    drain_detection();
}

/// An activity upstream cannot answer for leaves the queue permanently, so a
/// library containing one still terminates.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn upstream_without_altitude_records_unavailable_and_is_not_retried() {
    let _serial_state = super::serial_state();
    let (_dir, _path) = seeded_engine(&["a1", "bare"]);

    let server = MockServer::start();
    server.mock(|when, then| {
        when.path("/activity/a1/streams.json");
        then.status(200).json_body(elevated_streams(0.0));
    });
    let bare = server.mock(|when, then| {
        when.path("/activity/bare/streams.json");
        then.status(200).json_body(flat_streams(0.05));
    });

    let run = run_backfill(&fast_transport(server.base_url()));
    let BackfillRun::Finished(outcome) = run else {
        panic!("expected a finished pass, got {:?}", run);
    };
    assert_eq!(outcome.unavailable, 1);
    assert_eq!(outcome.elevated, 1);
    // One ask, once ever: the track is owed its series too, so it is asked
    // for the whole series set, and the coordinates in that answer say
    // upstream has no altitude for it. The row is state 2 afterwards and no
    // later pass asks again. The elevation-only ask's two steps are pinned by
    // `an_answer_with_no_altitude_series_is_settled_by_the_whole_track`.
    bare.assert_calls(1);
    assert_eq!(state_of("bare"), UNAVAILABLE);
    assert!(
        queue_ids().is_empty(),
        "an unanswerable activity must leave the queue, or no pass ever ends"
    );
    assert_eq!(
        backfill_progress().phase,
        BACKFILL_PHASE_COMPLETE,
        "nothing outstanding is a complete conversion"
    );
    drain_detection();

    // The same library again: the pass has no work at all, so nothing is
    // re-requested. The count is the one ask the first pass made, unchanged.
    let again = run_backfill(&fast_transport(server.base_url()));
    assert_eq!(again, BackfillRun::Finished(Default::default()));
    bare.assert_calls(1);
}

/// One failed request costs its own activity and nothing else, and leaves that
/// activity exactly as it was.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_single_network_failure_does_not_sink_the_pass() {
    let _serial_state = super::serial_state();
    let (_dir, _path) = seeded_engine(&["a1", "a2", "a3"]);

    let server = MockServer::start();
    server.mock(|when, then| {
        when.path("/activity/a1/streams.json");
        then.status(200).json_body(elevated_streams(0.0));
    });
    server.mock(|when, then| {
        when.path("/activity/a2/streams.json");
        then.status(503);
    });
    server.mock(|when, then| {
        when.path("/activity/a3/streams.json");
        then.status(200).json_body(elevated_streams(0.10));
    });

    let run = run_backfill(&fast_transport(server.base_url()));
    let BackfillRun::Finished(outcome) = run else {
        panic!("expected a finished pass, got {:?}", run);
    };
    assert_eq!(outcome.elevated, 2);
    assert_eq!(outcome.failed, 1);
    assert_eq!(state_of("a1"), FETCHED);
    assert_eq!(state_of("a3"), FETCHED);
    assert_eq!(
        state_of("a2"),
        UNKNOWN,
        "a failed fetch must leave the row untouched so the next pass retries it"
    );
    assert_eq!(backfill_progress().failed, 1);
    assert_eq!(
        outcome.detects_started, 0,
        "a partial pass must leave the flat-era catalogue standing rather than cut a mixed one"
    );
    drain_detection();
}

/// A 200 with an empty body is upstream answering that it holds nothing for
/// the activity, so the first ask settles it rather than leaving the row to be
/// asked again on a later pass.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_empty_response_is_recorded_unavailable_on_the_first_ask() {
    let _serial_state = super::serial_state();
    let (_dir, _path) = seeded_engine(&["a1"]);

    let server = MockServer::start();
    server.mock(|when, then| {
        when.path("/activity/a1/streams.json");
        then.status(200).json_body(json!([]));
    });

    let run = run_backfill(&fast_transport(server.base_url()));
    let BackfillRun::Finished(outcome) = run else {
        panic!("expected a finished pass, got {:?}", run);
    };
    assert_eq!(outcome.unavailable, 1);
    assert_eq!(outcome.failed, 0);
    assert_eq!(state_of("a1"), UNAVAILABLE);
    assert!(queue_ids().is_empty(), "the track must leave the queue");
    drain_detection();
}

/// The re-ingest must not cost a section its traversal links: the activities
/// upsert updates the row in place, so nothing cascades.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn section_links_survive_the_reingest() {
    let _serial_state = super::serial_state();
    let (_dir, path) = seeded_engine(&["a1"]);

    let conn = rusqlite::Connection::open(&path).expect("open database");
    conn.execute(
        "INSERT INTO sections (id, section_type, sport_type, polyline_json,
                               distance_meters, is_user_defined)
         VALUES ('s1', 'custom', 'Ride', '[]', 800.0, 1)",
        [],
    )
    .expect("insert section");
    conn.execute(
        "INSERT INTO section_activities (section_id, activity_id, start_index, end_index)
         VALUES ('s1', 'a1', 0, 7)",
        [],
    )
    .expect("insert link");
    drop(conn);

    let server = MockServer::start();
    server.mock(|when, then| {
        when.path("/activity/a1/streams.json");
        then.status(200).json_body(elevated_streams(0.0));
    });

    let run = run_backfill(&fast_transport(server.base_url()));
    assert!(matches!(run, BackfillRun::Finished(_)));
    assert_eq!(state_of("a1"), FETCHED);

    let conn = rusqlite::Connection::open(&path).expect("reopen database");
    let links: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM section_activities WHERE section_id = 's1'",
            [],
            |row| row.get(0),
        )
        .expect("count links");
    assert_eq!(
        links, 1,
        "the custom section's traversal link must survive the re-ingest"
    );
    drain_detection();
}

/// A detection run already in flight when the pass ends is driven to its end
/// and the re-cut still fires, rather than being silently cancelled behind it.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_standing_detection_run_does_not_cancel_the_recut() {
    let _serial_state = super::serial_state();
    let (_dir, _path) = seeded_engine(&["a1", "a2"]);
    let before = detect_runs_started();

    // A pre-backfill run holding the process-wide slot, installed the way a
    // launch rescan installs one: applied on its worker, its end not yet read.
    let handle = veloqrs::persistence::SectionDetectionHandle::finished_after_worker_apply();
    let slot = handle.checkpoint_slot();
    *SECTION_DETECTION_HANDLE
        .lock()
        .unwrap_or_else(|e| e.into_inner()) = Some(handle);
    slot.mark_installed(veloqrs::persistence::engine_install());

    let server = MockServer::start();
    for (i, id) in ["a1", "a2"].iter().enumerate() {
        server.mock(|when, then| {
            when.path(format!("/activity/{}/streams.json", id));
            then.status(200)
                .json_body(elevated_streams(i as f64 * 0.05));
        });
    }

    let run = run_backfill(&fast_transport(server.base_url()));
    let BackfillRun::Finished(outcome) = run else {
        panic!("expected a finished pass, got {:?}", run);
    };
    assert_eq!(outcome.elevated, 2);
    assert_eq!(
        outcome.detects_started, 1,
        "the standing run must be drained, not left to swallow the re-cut"
    );
    assert_eq!(detect_runs_started() - before, 1);
    drain_detection();
}

/// Two starts do not run concurrently and the second does not queue behind the
/// first: it is refused outright and touches nothing.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_second_start_while_one_runs_is_refused() {
    let _serial_state = super::serial_state();
    let ids: Vec<String> = (0..6).map(|i| format!("a{}", i)).collect();
    let refs: Vec<&str> = ids.iter().map(|s| s.as_str()).collect();
    let (_dir, _path) = seeded_engine(&refs);

    let server = MockServer::start();
    for (i, id) in ids.iter().enumerate() {
        server.mock(|when, then| {
            when.path(format!("/activity/{}/streams.json", id));
            then.status(200)
                .delay(Duration::from_millis(400))
                .json_body(elevated_streams(i as f64 * 0.05));
        });
    }

    let base = server.base_url();
    let runner = std::thread::spawn(move || run_backfill(&fast_transport(base)));

    wait_for_fetching();
    let second = run_backfill(&fast_transport(server.base_url()));
    assert_eq!(
        second,
        BackfillRun::Refused,
        "a second start must be refused, not queued and not run alongside"
    );

    let first = runner.join().expect("runner thread");
    assert!(matches!(first, BackfillRun::Finished(_)));
    assert!(queue_ids().is_empty());
    drain_detection();
}

/// The end state the release is aiming at: a library where upstream had
/// altitude for everything reads as uniformly elevated.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_finished_pass_leaves_nothing_not_fetched() {
    let _serial_state = super::serial_state();
    let ids: Vec<String> = (0..12).map(|i| format!("a{}", i)).collect();
    let refs: Vec<&str> = ids.iter().map(|s| s.as_str()).collect();
    let (_dir, path) = seeded_engine(&refs);
    assert_eq!(outstanding(), 12);
    let before = activity_row(&path, "a0");

    let server = MockServer::start();
    for (i, id) in ids.iter().enumerate() {
        server.mock(|when, then| {
            when.path(format!("/activity/{}/streams.json", id));
            then.status(200)
                .json_body(elevated_streams(i as f64 * 0.02));
        });
    }

    let run = run_backfill(&fast_transport(server.base_url()));
    assert!(matches!(run, BackfillRun::Finished(_)));

    assert_eq!(outstanding(), 0);
    assert!(with_persistent_engine(|engine| engine.library_uniformly_elevated()).expect("engine"));
    assert_eq!(backfill_progress().phase, BACKFILL_PHASE_COMPLETE);

    let track = with_persistent_engine(|engine| engine.get_gps_track("a0")).expect("engine");
    let track = track.expect("stored track");
    assert_eq!(track.len(), 8);
    assert_eq!(track[0].elevation, Some(1000.0));
    assert_eq!(track[7].elevation, Some(1084.0));

    assert_eq!(
        activity_row(&path, "a0"),
        before,
        "re-ingesting a track for its elevation must not cost the activity its date, name or distance"
    );
    drain_detection();
}

// ============================================================================
// The handover to the detector cutover
// ============================================================================

/// A track that overlaps its neighbours closely enough for a section to form,
/// and carries no elevation, so it also sits in the backfill queue.
fn overlapping_flat_track(jitter: f64) -> Vec<GpsPoint> {
    (0..200)
        .map(|i| GpsPoint::new(46.0 + f64::from(i) * 0.0001, 7.0 + jitter))
        .collect()
}

/// The same line with a steady grade on it, which is what upstream answers
/// with once the tracks are asked about.
fn overlapping_elevated_streams(jitter: f64) -> serde_json::Value {
    let lats: Vec<f64> = (0..200).map(|i| 46.0 + f64::from(i) * 0.0001).collect();
    let lngs: Vec<f64> = (0..200).map(|_| 7.0 + jitter).collect();
    let alts: Vec<f64> = (0..200).map(|i| 1000.0 + f64::from(i) * 2.0).collect();
    json!([
        {"type": "latlng", "data": lats, "data2": lngs},
        {"type": "altitude", "data": alts}
    ])
}

/// A library an older build cut: a catalogue on disk, no detector recorded
/// against it, and every track still flat. This is the shape a 0.3.x install
/// arrives in, and the one `seeded_engine` cannot produce because it never
/// detects. The seed detect runs with no credential held, as the older build's
/// did, so every flat track is in its pool.
fn seeded_older_build_engine(ids: &[&str]) -> (TempDir, std::path::PathBuf) {
    seeded_older_build_engine_dated(ids, |i| 1_700_000_000 - i as i64 * 14 * 86_400)
}

/// [`seeded_older_build_engine`] with each track's start date handed in.
fn seeded_older_build_engine_dated(
    ids: &[&str],
    start_date: impl Fn(usize) -> i64,
) -> (TempDir, std::path::PathBuf) {
    // Held for the whole seed: the credential an earlier test left makes the
    // engine start a pass of its own as the library opens, and holds the flat
    // tracks out of the seed detect, which an older build ran without one.
    // `live_session` lifts the pause and sets the credential again.
    pause_elevation_backfill();
    veloqrs::net::sync::clear_credentials_from_native();
    wait_for_background_work();
    drain_detection();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");
    assert!(persistent_engine_init(
        path.to_str().expect("utf-8 path").to_string()
    ));
    with_persistent_engine(|engine| {
        let mut cfg = engine.get_section_config();
        cfg.min_activities = 3;
        engine.set_section_config(cfg).expect("config accepted");
        for (i, id) in ids.iter().enumerate() {
            engine
                .add_activity(
                    (*id).to_string(),
                    overlapping_flat_track(i as f64 * 0.00002),
                    "Ride".into(),
                )
                .expect("add activity");
            engine
                .update_activity_metadata(
                    id,
                    Some(start_date(i)),
                    Some("ride"),
                    Some(12_345.0),
                    Some(3_600),
                )
                .expect("metadata");
        }
    })
    .expect("engine");

    wait_for_background_work();
    with_persistent_engine(|engine| {
        let handle = engine.detect_sections_background();
        let (main, cache_update) = handle.recv_with_cache();
        let (sections, processed_ids) = main.expect("detect");
        engine
            .apply_sections_with_cache(sections, cache_update)
            .expect("apply");
        engine
            .save_processed_activity_ids(&processed_ids)
            .expect("save");
    })
    .expect("engine");

    // The seed detect above ran with no credential, as the older build's did.
    live_session();

    // What an older build left behind: a catalogue with no detector stamped
    // against it. `seed_older_build_engine` in `tests/cutover.rs` strips the
    // same key.
    let db = rusqlite::Connection::open(&path).expect("open");
    db.execute(
        "DELETE FROM schema_info WHERE key = 'catalogue_detection_method'",
        [],
    )
    .expect("strip the detector marker");
    // The older build synced these rides from intervals.icu, which the upgrade
    // keeps connected from the athlete it stored.
    crate::fixture_support::hold_synced_rows_for_intervals(&db);

    assert!(
        with_persistent_engine(|e| e.get_sections().len()).expect("engine") > 0,
        "the seed detect produced no catalogue to archive"
    );
    (dir, path)
}

fn archived_rows(path: &std::path::Path) -> i64 {
    let conn = rusqlite::Connection::open(path).expect("reopen database");
    conn.query_row(
        "SELECT COUNT(*) FROM section_history WHERE kind = 'archived'",
        [],
        |r| r.get(0),
    )
    .expect("count the archive")
}

/// Scenario: a 0.3.x install upgrades. The launch fires the backfill and the
/// cutover trigger together, and the cutover start answers held while the
/// queue is non-empty, so the pass that drains the queue is the only thing
/// that can hand the catalogue over.
///
/// Expected behaviour: that pass runs the migration rather than a bare re-cut,
/// so the archive, the diff and the rollback all exist afterwards.
#[test]
fn a_drained_pass_hands_an_owed_catalogue_to_the_cutover() {
    let _serial_state = super::serial_state();
    let ids: Vec<String> = (0..4).map(|i| format!("ride_{i}")).collect();
    let refs: Vec<&str> = ids.iter().map(|s| s.as_str()).collect();
    let (_dir, path) = seeded_older_build_engine(&refs);

    assert!(
        veloqrs::ffi::is_cutover_pending(),
        "the seed is not owed a cutover, so this proves nothing"
    );
    assert_eq!(archived_rows(&path), 0, "the seed already archived");

    let server = MockServer::start();
    for (i, id) in ids.iter().enumerate() {
        server.mock(|when, then| {
            when.path(format!("/activity/{}/streams.json", id));
            then.status(200)
                .json_body(overlapping_elevated_streams(i as f64 * 0.00002));
        });
    }

    let run = run_backfill(&fast_transport(server.base_url()));
    let BackfillRun::Finished(outcome) = run else {
        panic!("expected a finished pass, got {:?}", run);
    };
    assert_eq!(outcome.elevated, 4, "the queue did not drain");
    assert_eq!(
        outcome.detects_started, 1,
        "the drained pass still owes one terminal cut"
    );

    assert!(
        archived_rows(&path) > 0,
        "the flat-era catalogue was replaced without being archived, so the \
         user has nothing to roll back to"
    );
    assert!(
        with_persistent_engine(|e| e.cutover_diff())
            .expect("engine")
            .is_some(),
        "no cutover diff was written, so the change card has no counts of the user's own"
    );
    assert!(
        !veloqrs::ffi::is_cutover_pending(),
        "the migration ran but did not finish"
    );
    drain_detection();
}

// ============================================================================
// The staged cut
// ============================================================================

const SLICE_RIDES: usize = 25;
const DAY: i64 = 86_400;

/// Sixty overlapping rides, the newest `SLICE_RIDES` inside ninety days of the
/// newest one and the rest more than half a year before it.
fn seeded_staged_engine() -> (TempDir, std::path::PathBuf, Vec<String>) {
    let ids: Vec<String> = (0..60).map(|i| format!("ride_{i}")).collect();
    let refs: Vec<&str> = ids.iter().map(String::as_str).collect();
    let (dir, path) = seeded_older_build_engine_dated(&refs, |i| {
        if i < SLICE_RIDES {
            1_700_000_000 - i as i64 * 2 * DAY
        } else {
            1_700_000_000 - 200 * DAY - i as i64 * DAY
        }
    });
    (dir, path, ids)
}

static ASKED: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
static CUT_BEFORE_FIRST_ASK: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

/// Records, on the first ask it sees, whether the cutover had already run.
/// Tests are serialised, so the flags belong to the one running.
fn note_first_ask(_req: &httpmock::prelude::HttpMockRequest) -> bool {
    use std::sync::atomic::Ordering::SeqCst;
    if ASKED.fetch_add(1, SeqCst) == 0 {
        CUT_BEFORE_FIRST_ASK.store(!veloqrs::ffi::is_cutover_pending(), SeqCst);
    }
    true
}

static OLDER_ASKED: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
static CUT_BEFORE_FIRST_OLDER_ASK: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);
static SECTIONS_BEFORE_FIRST_OLDER_ASK: std::sync::atomic::AtomicUsize =
    std::sync::atomic::AtomicUsize::new(0);

/// Records, on the first ask for a ride outside the slice, whether the
/// cutover had run and what the catalogue held.
fn note_first_older_ask(_req: &httpmock::prelude::HttpMockRequest) -> bool {
    use std::sync::atomic::Ordering::SeqCst;
    if OLDER_ASKED.fetch_add(1, SeqCst) == 0 {
        CUT_BEFORE_FIRST_OLDER_ASK.store(!veloqrs::ffi::is_cutover_pending(), SeqCst);
        SECTIONS_BEFORE_FIRST_OLDER_ASK.store(
            with_persistent_engine(|e| e.get_sections().len()).expect("engine"),
            SeqCst,
        );
    }
    true
}

/// Scenario: a 0.3.x install with sixty rides upgrades, and the newest
/// twenty-five are inside the last ninety days.
///
/// Expected behaviour: the cutover runs as soon as those twenty-five have
/// their elevation and before the first older ride is asked, the pass then
/// carries on to the rest, and its drain still ends with one more cut over the
/// whole library.
#[test]
fn the_cutover_runs_once_the_newest_slice_has_elevation_and_the_pass_carries_on() {
    use std::sync::atomic::Ordering::SeqCst;
    let _serial_state = super::serial_state();
    OLDER_ASKED.store(0, SeqCst);
    let (_dir, path, ids) = seeded_staged_engine();
    assert!(veloqrs::ffi::is_cutover_pending());

    let server = MockServer::start();
    for (i, id) in ids.iter().enumerate() {
        let path = format!("/activity/{id}/streams.json");
        let body = overlapping_elevated_streams(i as f64 * 0.00002);
        if i < SLICE_RIDES {
            server.mock(|when, then| {
                when.path(path);
                then.status(200).json_body(body);
            });
        } else {
            server.mock(|when, then| {
                when.path(path).is_true(note_first_older_ask);
                then.status(200).json_body(body);
            });
        }
    }

    let run = run_backfill(&fast_transport(server.base_url()));
    let BackfillRun::Finished(outcome) = run else {
        panic!("expected a finished pass, got {:?}", run);
    };

    assert_eq!(outcome.elevated, 60, "the pass stopped at the cut");
    assert!(
        CUT_BEFORE_FIRST_OLDER_ASK.load(SeqCst),
        "the first older ride was asked while the cutover was still owed"
    );
    assert!(
        SECTIONS_BEFORE_FIRST_OLDER_ASK.load(SeqCst) > 0,
        "the cutover ran but cut nothing over the slice"
    );
    assert_eq!(
        outcome.detects_started, 2,
        "one cut on the slice and the drain's own re-cut over the library"
    );
    assert!(archived_rows(&path) > 0);
    assert!(!veloqrs::ffi::is_cutover_pending());
    drain_detection();
}

/// Scenario: the newest twenty-five already have their elevation at launch,
/// and the older rides do not.
///
/// Expected behaviour: the cutover runs before the pass asks for anything.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_slice_already_decided_at_launch_cuts_before_the_first_request() {
    use std::sync::atomic::Ordering::SeqCst;
    let _serial_state = super::serial_state();
    ASKED.store(0, SeqCst);
    let (_dir, _path, ids) = seeded_staged_engine();
    with_persistent_engine(|e| {
        let decided: Vec<(String, u8)> = ids[..SLICE_RIDES]
            .iter()
            .map(|id| (id.clone(), FETCHED))
            .collect();
        e.record_elevation_state(&decided).expect("decide");
    })
    .expect("engine");
    assert!(veloqrs::ffi::is_cutover_pending());

    let server = MockServer::start();
    for (i, id) in ids.iter().enumerate().skip(SLICE_RIDES) {
        let path = format!("/activity/{id}/streams.json");
        let body = overlapping_elevated_streams(i as f64 * 0.00002);
        server.mock(|when, then| {
            when.path(path).is_true(note_first_ask);
            then.status(200).json_body(body);
        });
    }

    let run = run_backfill(&fast_transport(server.base_url()));
    assert!(matches!(run, BackfillRun::Finished(_)), "got {:?}", run);

    assert!(ASKED.load(SeqCst) > 0, "the older rides were never asked");
    assert!(
        CUT_BEFORE_FIRST_ASK.load(SeqCst),
        "the pass asked for a ride while the cutover was still owed"
    );
    assert!(!veloqrs::ffi::is_cutover_pending());
    drain_detection();
}

/// A pass that ends partial must leave the migration owed. Cutting a catalogue
/// over a half-elevated library is the thing the backfill exists to prevent,
/// and burning the one-shot token on it would make that permanent.
#[test]
fn a_partial_pass_leaves_the_cutover_owed() {
    let _serial_state = super::serial_state();
    let ids: Vec<String> = (0..4).map(|i| format!("ride_{i}")).collect();
    let refs: Vec<&str> = ids.iter().map(|s| s.as_str()).collect();
    let (_dir, path) = seeded_older_build_engine(&refs);
    assert!(veloqrs::ffi::is_cutover_pending());

    // Three answer, the fourth cannot be reached, so its row is untouched and
    // the queue is still non-empty when the pass ends.
    let server = MockServer::start();
    for (i, id) in ids.iter().enumerate().take(3) {
        server.mock(|when, then| {
            when.path(format!("/activity/{}/streams.json", id));
            then.status(200)
                .json_body(overlapping_elevated_streams(i as f64 * 0.00002));
        });
    }
    server.mock(|when, then| {
        when.path(format!("/activity/{}/streams.json", ids[3]));
        then.status(500);
    });

    let governor = Arc::new(Governor::new(1000, Box::new(NoopPolicy)).without_backoff_waits());
    let transport =
        Transport::with_governor(server.base_url(), AuthMethod::ApiKey("k"), governor.clone())
            .expect("transport");
    let run = run_backfill(&transport);
    let BackfillRun::Finished(outcome) = run else {
        panic!("expected a finished pass, got {:?}", run);
    };
    assert_eq!(backfill_progress().phase, BACKFILL_PHASE_PARTIAL);
    assert_eq!(outcome.detects_started, 0, "a partial pass must not cut");
    // The re-ask rounds are counted, not slept, so the schedule stays observable.
    let rounds: Duration = veloqrs::net::elevation_backfill::backfill_retry_delays()
        .iter()
        .sum();
    // The refused track is asked three times (the walk and two rounds), each
    // through the transport's own 400 + 800 + 1600 ms retry ladder.
    let asks_ladders = Duration::from_millis((400 + 800 + 1600) * 3);
    assert!(
        governor.skipped_backoff() >= rounds + asks_ladders,
        "the re-ask rounds waited for real: {:?} skipped",
        governor.skipped_backoff()
    );

    assert_eq!(
        archived_rows(&path),
        0,
        "a partial pass archived a catalogue it had no business touching"
    );
    assert!(
        veloqrs::ffi::is_cutover_pending(),
        "a partial pass retired the migration"
    );
    drain_detection();
}

/// The second drained pass. A backfill that runs again after the migration has
/// completed must not archive over the snapshot the restore reads from.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_second_drained_pass_does_not_re_archive_over_the_first_snapshot() {
    let _serial_state = super::serial_state();
    let ids: Vec<String> = (0..4).map(|i| format!("ride_{i}")).collect();
    let refs: Vec<&str> = ids.iter().map(|s| s.as_str()).collect();
    let (_dir, path) = seeded_older_build_engine(&refs);

    let server = MockServer::start();
    for (i, id) in ids.iter().enumerate() {
        server.mock(|when, then| {
            when.path(format!("/activity/{}/streams.json", id));
            then.status(200)
                .json_body(overlapping_elevated_streams(i as f64 * 0.00002));
        });
    }
    let base = server.base_url();

    run_backfill(&fast_transport(base.clone()));
    let first = archived_rows(&path);
    assert!(first > 0, "the first pass did not archive");
    drain_detection();

    // A later launch with fresh flat tracks: the queue refills, drains again,
    // and the migration is no longer owed.
    with_persistent_engine(|engine| {
        engine
            .add_activity(
                "ride_4".to_string(),
                overlapping_flat_track(4.0 * 0.00002),
                "Ride".into(),
            )
            .expect("add activity");
    })
    .expect("engine");
    server.mock(|when, then| {
        when.path("/activity/ride_4/streams.json");
        then.status(200)
            .json_body(overlapping_elevated_streams(4.0 * 0.00002));
    });

    assert!(!veloqrs::ffi::is_cutover_pending());
    run_backfill(&fast_transport(base));

    assert_eq!(
        archived_rows(&path),
        first,
        "the second pass re-archived, burying the snapshot the restore needs"
    );
    drain_detection();
}

// ============================================================================
// A pass with nothing to work with
// ============================================================================

// The pass counts every queued track against a connection that is gone, one
// request at a time, and only then reports partial. On the captive-portal
// case each of those requests can cost four thirty-second attempts, so the
// bound has to come from the failures rather than from the queue.

/// A queue longer than the threshold, so a pass that stops at the threshold
/// is distinguishable from one that ran to the end.
fn long_queue_ids() -> Vec<String> {
    (0..MAX_CONSECUTIVE_FAILURES as u32 + 10)
        .map(|i| format!("q{i}"))
        .collect()
}

fn seeded_long_queue() -> (TempDir, Vec<String>) {
    let ids = long_queue_ids();
    let refs: Vec<&str> = ids.iter().map(String::as_str).collect();
    let (dir, _path) = seeded_engine(&refs);
    (dir, ids)
}

/// Every activity in `ids` answers `status`.
fn answer_all(server: &MockServer, ids: &[String], status: u16) {
    for id in ids {
        server.mock(|when, then| {
            when.path(format!("/activity/{id}/streams.json"));
            then.status(status).body("nothing to give");
        });
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_connection_that_is_gone_stops_the_pass_at_the_threshold_not_at_the_queue() {
    let _serial_state = super::serial_state();
    let (_dir, ids) = seeded_long_queue();

    let server = MockServer::start();
    answer_all(&server, &ids, 500);

    let run = run_backfill(&fast_transport(server.base_url()));
    let BackfillRun::Finished(outcome) = run else {
        panic!("a dead connection is not a failed pass, it is an unfinished one: {run:?}");
    };

    assert_eq!(outcome.queued, ids.len() as u32);
    assert_eq!(
        outcome.failed, MAX_CONSECUTIVE_FAILURES as u32,
        "the pass spent the whole queue instead of stopping at the threshold"
    );
    assert_eq!(outcome.elevated, 0);
    assert_eq!(
        queue_ids().len(),
        ids.len(),
        "a failed fetch leaves its row untouched, so the queue is unchanged"
    );
    assert_eq!(
        backfill_progress().phase,
        BACKFILL_PHASE_PARTIAL,
        "the next launch has to retry, so the pass is partial and not failed"
    );
}

/// Scenario: intervals.icu refuses every track, and the retries run out.
///
/// Expected behaviour: the refusal speaks for the whole queue, so the pass
/// stops after the batch it met it in, counts no track as failed, and waits
/// for the refusal to lift rather than walking on to the threshold.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_refusal_stops_the_pass_at_the_first_batch_and_counts_nothing() {
    let _serial_state = super::serial_state();
    let (_dir, ids) = seeded_long_queue();

    let server = MockServer::start();
    let asked: Vec<_> = ids
        .iter()
        .map(|id| {
            server.mock(|when, then| {
                when.path(format!("/activity/{id}/streams.json"));
                then.status(429)
                    .body("slow down")
                    .header("Retry-After", "0");
            })
        })
        .collect();

    let run = run_backfill(&fast_transport(server.base_url()));
    let BackfillRun::Finished(outcome) = run else {
        panic!("a refusal is not a failed pass: {run:?}");
    };

    assert_eq!(outcome.failed, 0, "a refusal counted against the tracks");
    assert_eq!(
        queue_ids().len(),
        ids.len(),
        "every refused track is still owed"
    );
    assert_eq!(backfill_progress().phase, BACKFILL_PHASE_WAITING);
    let hits: Vec<usize> = asked.iter().map(|mock| mock.calls()).collect();
    assert!(
        hits.iter().filter(|&&h| h > 0).count() <= MAX_CONSECUTIVE_FAILURES,
        "the pass asked past the batch the refusal stopped it in: {hits:?}"
    );
    assert!(
        hits.iter().all(|&h| h <= HITS_PER_ASK),
        "a refused track was re-asked inside the pass: {hits:?}"
    );
}

/// Upstream answering about one activity is not the connection going away. A
/// permanently 404-ing prefix would otherwise wedge the queue: every run
/// re-derives the same order and would stop at the same place forever.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_answer_about_one_activity_does_not_stop_the_pass() {
    let _serial_state = super::serial_state();
    let (_dir, ids) = seeded_long_queue();

    let server = MockServer::start();
    answer_all(&server, &ids, 404);

    let run = run_backfill(&fast_transport(server.base_url()));
    let BackfillRun::Finished(outcome) = run else {
        panic!("expected a finished pass, got {run:?}");
    };

    assert_eq!(
        outcome.unavailable,
        ids.len() as u32,
        "a 404 answers for its own activity, so the pass walks the whole queue"
    );
}

/// The threshold counts consecutive failures, not the pass's total. A flaky
/// connection landing work between the failures must run the queue out.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn work_landing_between_the_failures_keeps_the_pass_going() {
    let _serial_state = super::serial_state();
    let (_dir, ids) = seeded_long_queue();

    let server = MockServer::start();
    for (i, id) in ids.iter().enumerate() {
        server.mock(|when, then| {
            when.path(format!("/activity/{id}/streams.json"));
            if i % 2 == 0 {
                then.status(500).body("upstream is down");
            } else {
                then.status(200)
                    .json_body(elevated_streams(i as f64 * 0.05));
            }
        });
    }

    let run = run_backfill(&fast_transport(server.base_url()));
    let BackfillRun::Finished(outcome) = run else {
        panic!("expected a finished pass, got {run:?}");
    };

    assert_eq!(
        outcome.elevated + outcome.failed,
        ids.len() as u32,
        "the run of failures never reached the threshold, so nothing should have stopped"
    );
    assert!(outcome.elevated > 0);
}

// ============================================================================
// Backoff inside the pass
//
// Scenario: the connection drops for a moment part way through a long pass.
// Expected behaviour: the pass re-asks the tracks the connection refused,
// waiting longer before each round, rather than deferring every one of them to
// the next cold launch. Bounded, so a connection that is really gone still ends
// the pass rather than looping on it.
//
// One ask is four hits: the backfill lane retries a transient answer three
// times inside the request before it gives the pass an error to work with.
// A 5xx is the transient answer here, since a 429 stops the pass outright.
// ============================================================================

const HITS_PER_ASK: usize = 4;

static FAILURES: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

/// Fails the first ask, whichever activity it is for, then stops failing.
/// Tests are serialised, so the count belongs to the one running.
fn fail_the_first_ask(_req: &httpmock::prelude::HttpMockRequest) -> bool {
    FAILURES.fetch_add(1, std::sync::atomic::Ordering::SeqCst) < HITS_PER_ASK
}

/// `id` fails once with a 5xx, then answers with altitude.
fn failed_once_then_elevated(server: &MockServer, id: &str, seed: f64) {
    FAILURES.store(0, std::sync::atomic::Ordering::SeqCst);
    let path = format!("/activity/{id}/streams.json");
    let failed = path.clone();
    server.mock(|when, then| {
        when.path(failed).is_true(fail_the_first_ask);
        then.status(503).body("upstream is down");
    });
    server.mock(|when, then| {
        when.path(path);
        then.status(200).json_body(elevated_streams(seed));
    });
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_transient_failure_is_re_asked_inside_the_pass_rather_than_next_launch() {
    let _serial_state = super::serial_state();
    let (_dir, _path) = seeded_engine(&["a", "b"]);

    let server = MockServer::start();
    failed_once_then_elevated(&server, "a", 0.0);
    server.mock(|when, then| {
        when.path("/activity/b/streams.json");
        then.status(200).json_body(elevated_streams(0.4));
    });

    let run = run_backfill(&fast_transport(server.base_url()));
    let BackfillRun::Finished(outcome) = run else {
        panic!("expected a finished pass, got {run:?}");
    };

    assert_eq!(
        outcome.elevated, 2,
        "the track the connection refused was never re-asked inside the pass"
    );
    assert_eq!(outcome.failed, 0, "a track that landed is not a failure");
    assert!(
        queue_ids().is_empty(),
        "the queue drained, so nothing is owed"
    );
    assert_eq!(backfill_progress().phase, BACKFILL_PHASE_COMPLETE);
}

/// The ladder's own schedule, and the round a cancel ends it at, are pinned
/// by `re_asking` in `net::elevation_backfill`, which hands the wait in rather
/// than spending it. A pass that asks and is refused on every rung is the one
/// shape that costs the whole ladder in real time, so it is not asserted here.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_answer_about_one_activity_is_asked_once_and_not_re_asked() {
    let _serial_state = super::serial_state();
    let (_dir, _path) = seeded_engine(&["a"]);

    let server = MockServer::start();
    let mock = server.mock(|when, then| {
        when.path("/activity/a/streams.json");
        then.status(404).body("no such activity");
    });

    let run = run_backfill(&fast_transport(server.base_url()));
    let BackfillRun::Finished(outcome) = run else {
        panic!("expected a finished pass, got {run:?}");
    };

    assert_eq!(
        mock.calls(),
        1,
        "a 404 is upstream answering, not the connection going away"
    );
    assert_eq!(outcome.unavailable, 1);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_connection_that_is_gone_is_not_re_asked_at_all() {
    let _serial_state = super::serial_state();
    let (_dir, ids) = seeded_long_queue();

    let server = MockServer::start();
    let asked: Vec<_> = ids
        .iter()
        .map(|id| {
            server.mock(|when, then| {
                when.path(format!("/activity/{id}/streams.json"));
                then.status(503).body("nothing to give");
            })
        })
        .collect();

    let run = run_backfill(&fast_transport(server.base_url()));
    let BackfillRun::Finished(outcome) = run else {
        panic!("expected a finished pass, got {run:?}");
    };

    assert_eq!(
        outcome.failed, MAX_CONSECUTIVE_FAILURES as u32,
        "the stop threshold already decided nothing is coming back"
    );
    let hits: Vec<usize> = asked.iter().map(|mock| mock.calls()).collect();
    let one_ask = hits[0];
    assert!(one_ask > 0, "the first track was never asked");
    assert!(
        hits.iter().all(|&h| h == 0 || h == one_ask),
        "a track was asked more than once in a pass stopped for a dead connection: {hits:?}"
    );
    assert_eq!(
        hits.iter().filter(|&&h| h > 0).count(),
        MAX_CONSECUTIVE_FAILURES,
        "the pass asked past the stop threshold: {hits:?}"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn re_asking_never_reports_more_progress_than_the_queue_held() {
    let _serial_state = super::serial_state();
    let (_dir, _path) = seeded_engine(&["a", "b"]);

    let server = MockServer::start();
    failed_once_then_elevated(&server, "a", 0.0);
    server.mock(|when, then| {
        when.path("/activity/b/streams.json");
        then.status(200).json_body(elevated_streams(0.4));
    });

    run_backfill(&fast_transport(server.base_url()));

    let progress = backfill_progress();
    assert_eq!(progress.total, 2);
    assert_eq!(
        progress.completed, 2,
        "the retry counted its tracks a second time"
    );
}

/// Scenario: a token is revoked while the backfill is the only thing talking
/// to intervals.icu.
///
/// Expected behaviour: the rejected credential reaches the same park a sync
/// step's 401 does, so the one hook that signs the session out sees it.
/// Without this the pass ends "failed", the settings line says the update
/// could not run, and the dead session stands until something else asks.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_rejected_credential_parks_the_sync_service() {
    let _serial_state = super::serial_state();
    let (_dir, _path) = seeded_engine(&["a1", "a2"]);
    live_session();

    let server = MockServer::start();
    server.mock(|when, then| {
        when.path_includes("/streams.json");
        then.status(401);
    });
    confirm_rejection(&server);

    let run = run_backfill(&fast_oauth_transport(server.base_url()));
    assert!(
        matches!(run, BackfillRun::Failed(_)),
        "a rejected credential fails the pass, got {:?}",
        run
    );

    let status = SYNC_SERVICE.snapshot();
    assert_eq!(
        status.state,
        SyncState::AuthExpired,
        "the 401 never reached the session-expiry path"
    );
    assert_eq!(status.last_error.as_deref(), Some("unauthorized"));
}

/// The park is auth-method agnostic by decision. What an API-key session then
/// does with it is a separate question, not this test's.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_api_key_401_parks_the_service_too() {
    let _serial_state = super::serial_state();
    let (_dir, _path) = seeded_engine(&["a1"]);
    live_session();

    let server = MockServer::start();
    server.mock(|when, then| {
        when.path_includes("/streams.json");
        then.status(401);
    });
    confirm_rejection(&server);

    run_backfill(&fast_transport(server.base_url()));

    assert_eq!(sync_state(), SyncState::AuthExpired);
}

/// Scenario: a track is refused but the credential still works.
///
/// Expected behaviour: one 401 is not evidence, so the profile is asked and
/// answers, and the session stands. The pass still fails, because the track it
/// wanted was refused, but nobody is signed out over it.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_single_401_does_not_sign_the_athlete_out() {
    let _serial_state = super::serial_state();
    let (_dir, _path) = seeded_engine(&["a1"]);
    live_session();

    let server = MockServer::start();
    server.mock(|when, then| {
        when.path_includes("/streams.json");
        then.status(401);
    });
    server.mock(|when, then| {
        when.path("/athlete/i1");
        then.status(200).json_body(json!({"id": "i1"}));
    });

    let run = run_backfill(&fast_transport(server.base_url()));

    assert!(
        matches!(run, BackfillRun::Failed(_)),
        "the refused track still fails the pass, got {:?}",
        run
    );
    assert_eq!(
        sync_state(),
        SyncState::Idle,
        "a single 401 signed the athlete out with a working credential"
    );
}

/// A confirmation the server cannot answer confirms nothing either.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_confirmation_that_errors_leaves_the_session_alone() {
    let _serial_state = super::serial_state();
    let (_dir, _path) = seeded_engine(&["a1"]);
    live_session();

    let server = MockServer::start();
    server.mock(|when, then| {
        when.path_includes("/streams.json");
        then.status(401);
    });
    server.mock(|when, then| {
        when.path("/athlete/i1");
        then.status(500);
    });

    run_backfill(&fast_transport(server.base_url()));

    assert_eq!(
        sync_state(),
        SyncState::Idle,
        "a 5xx on the confirmation is not the server rejecting the credential"
    );
}

/// A connection that is gone says nothing about the credential, so the pass
/// gives up without signing anybody out.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_connectivity_failure_leaves_the_session_alone() {
    let _serial_state = super::serial_state();
    let (_dir, _path) = seeded_engine(&["a1", "a2"]);
    live_session();

    let server = MockServer::start();
    server.mock(|when, then| {
        when.path_includes("/streams.json");
        then.status(503);
    });

    run_backfill(&fast_transport(server.base_url()));

    assert_eq!(
        sync_state(),
        SyncState::Idle,
        "a 5xx is not a rejected credential and must not sign the athlete out"
    );
}

/// Neither does a pass that works.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_clean_pass_leaves_the_session_alone() {
    let _serial_state = super::serial_state();
    let (_dir, _path) = seeded_engine(&["a1"]);
    live_session();

    let server = MockServer::start();
    server.mock(|when, then| {
        when.path_includes("/streams.json");
        then.status(200).json_body(elevated_streams(0.0));
    });

    run_backfill(&fast_transport(server.base_url()));
    drain_detection();

    assert_eq!(sync_state(), SyncState::Idle);
}

/// Scenario: handing the engine a credential makes it start the work it owes
/// on threads of its own, so a test that sets one with tracks queued used to
/// leave a real pass, or the ladder behind it, running into the next test.
///
/// Expected behaviour: once `live_session` returns nothing the engine started
/// is still running and the run slot is free.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn live_session_leaves_no_background_work_running() {
    let _serial_state = super::serial_state();
    let (_dir, _path) = seeded_engine(&["a", "b"]);

    live_session();

    assert_eq!(lingering_threads(), Vec::<String>::new());
    let server = MockServer::start();
    server.mock(|when, then| {
        when.path_includes("/streams.json");
        then.status(200).json_body(elevated_streams(0.0));
    });
    assert!(matches!(
        run_backfill(&fast_transport(server.base_url())),
        BackfillRun::Finished(_)
    ));
}

/// Scenario: a confirmed 401 in any test latches `auth_expired` on the
/// process-wide service, and `finish` refuses to write over that latch by
/// design, so the interrupted run's own tail cannot un-park the athlete. The
/// tests run in whatever order the threads reach the serial guard, which moves
/// with machine load, so the neighbour that parks lands before a reader as often
/// as after it.
///
/// Expected behaviour: `live_session` hands back a service at Idle whatever the
/// last test left, because a credential is what a live session is and setting
/// one is the only thing that releases a park.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn live_session_clears_a_park_the_last_test_left() {
    let _serial_state = super::serial_state();
    SYNC_SERVICE.park_auth_expired_now();

    live_session();

    assert_eq!(
        sync_state(),
        SyncState::Idle,
        "the park a neighbour left is still standing"
    );
}

/// The second pass parks too. Nothing latches the first one, so a resume that
/// runs while the token is still dead reports it again rather than falling
/// silent.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_second_rejected_pass_parks_again() {
    let _serial_state = super::serial_state();
    let (_dir, _path) = seeded_engine(&["a1"]);
    live_session();

    let server = MockServer::start();
    server.mock(|when, then| {
        when.path_includes("/streams.json");
        then.status(401);
    });
    confirm_rejection(&server);

    run_backfill(&fast_transport(server.base_url()));
    assert_eq!(sync_state(), SyncState::AuthExpired);

    live_session();
    run_backfill(&fast_transport(server.base_url()));
    assert_eq!(
        sync_state(),
        SyncState::AuthExpired,
        "the second pass fell silent"
    );
}

// ============================================================================
// Elevation alone, spliced onto the stored track
// ============================================================================

/// The altitude series on its own, index-aligned with the samples upstream
/// holds. This is all the pass asks for.
fn altitude_only(count: usize) -> serde_json::Value {
    let alts: Vec<f64> = (0..count).map(|i| 1000.0 + i as f64 * 12.0).collect();
    json!([{"type": "altitude", "data": alts}])
}

/// A full-track response whose coordinates are nowhere near the stored ones,
/// so a pass that takes upstream's geometry is caught by the assertion rather
/// than by a byte count.
fn moved_streams(count: usize) -> serde_json::Value {
    let lats: Vec<f64> = (0..count).map(|i| 12.0 + i as f64 * 0.001).collect();
    let lngs: Vec<f64> = (0..count).map(|_| 99.0).collect();
    let alts: Vec<f64> = (0..count).map(|i| 500.0 + i as f64).collect();
    json!([
        {"type": "latlng", "data": lats, "data2": lngs},
        {"type": "altitude", "data": alts}
    ])
}

/// Keep the pass to the elevation ask. A track the stream pass owes its
/// series is asked for the whole series set instead, unless the athlete has
/// stopped the stream pass.
fn asked_for_elevation_alone() {
    with_persistent_engine(|engine| {
        engine.set_setting(veloqrs::net::stream_backfill::STREAM_HOLD_KEY, "held")
    })
    .expect("engine")
    .expect("stop recorded");
}

fn stored_track(id: &str) -> Vec<GpsPoint> {
    with_persistent_engine(|engine| engine.get_gps_track(id))
        .expect("engine")
        .expect("stored track")
}

/// The coordinates are already on the device, so the pass asks for altitude
/// alone and splices it onto the points it already holds. Nothing about the
/// track moves, so the catalogue derived from it is not invalidated.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn elevation_is_spliced_onto_the_stored_track_and_the_coordinates_do_not_move() {
    let _serial_state = super::serial_state();
    let (_dir, _path) = seeded_engine(&["a1"]);
    asked_for_elevation_alone();
    let before = stored_track("a1");

    let server = MockServer::start();
    let elevation = server.mock(|when, then| {
        when.path("/activity/a1/streams.json")
            .query_param("types", "fixed_altitude,altitude");
        then.status(200).json_body(altitude_only(before.len()));
    });
    let whole_track = server.mock(|when, then| {
        when.path("/activity/a1/streams.json")
            .query_param("types", "latlng,altitude,time");
        then.status(200).json_body(moved_streams(before.len()));
    });

    let run = run_backfill(&fast_transport(server.base_url()));
    let BackfillRun::Finished(outcome) = run else {
        panic!("expected a finished pass, got {:?}", run);
    };

    assert_eq!(outcome.elevated, 1);
    elevation.assert();
    assert_eq!(
        whole_track.calls(),
        0,
        "a track whose sample count still matches must not be re-downloaded"
    );

    let after = stored_track("a1");
    assert_eq!(after.len(), before.len());
    for (was, now) in before.iter().zip(&after) {
        assert_eq!(
            (was.latitude, was.longitude),
            (now.latitude, now.longitude),
            "the stored coordinates moved"
        );
    }
    assert_eq!(
        after.iter().map(|p| p.elevation).collect::<Vec<_>>(),
        (0..before.len())
            .map(|i| Some(1000.0 + i as f64 * 12.0))
            .collect::<Vec<_>>()
    );
    assert_eq!(state_of("a1"), FETCHED);
    drain_detection();
}

/// A sample count that disagrees with the stored track means intervals.icu
/// re-processed the activity. That is the one case where the whole track is
/// fetched again and replaced, and the catalogue has to be re-derived from it.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_track_whose_sample_count_moved_upstream_is_fetched_whole() {
    let _serial_state = super::serial_state();
    let (_dir, _path) = seeded_engine(&["a1"]);
    asked_for_elevation_alone();
    let before = stored_track("a1");
    let moved = before.len() + 2;

    let server = MockServer::start();
    let elevation = server.mock(|when, then| {
        when.path("/activity/a1/streams.json")
            .query_param("types", "fixed_altitude,altitude");
        then.status(200).json_body(altitude_only(moved));
    });
    let whole_track = server.mock(|when, then| {
        when.path("/activity/a1/streams.json")
            .query_param("types", "latlng,altitude,time");
        then.status(200).json_body(moved_streams(moved));
    });

    let run = run_backfill(&fast_transport(server.base_url()));
    let BackfillRun::Finished(outcome) = run else {
        panic!("expected a finished pass, got {:?}", run);
    };

    assert_eq!(outcome.elevated, 1);
    elevation.assert();
    whole_track.assert();

    let after = stored_track("a1");
    assert_eq!(
        after.len(),
        moved,
        "the replaced track is the one upstream has"
    );
    assert_eq!(state_of("a1"), FETCHED);
    drain_detection();
}

/// Upstream answering with an altitude series it cannot fill is a final
/// answer, not a transient one. The track is left exactly as it is.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_altitude_series_upstream_cannot_fill_leaves_the_track_alone() {
    let _serial_state = super::serial_state();
    let (_dir, _path) = seeded_engine(&["a1"]);
    asked_for_elevation_alone();
    let before = stored_track("a1");

    let server = MockServer::start();
    server.mock(|when, then| {
        when.path("/activity/a1/streams.json")
            .query_param("types", "fixed_altitude,altitude");
        then.status(200).json_body(json!([
            {"type": "altitude", "data": [null, null, null, null, null, null, null, null]}
        ]));
    });
    let whole_track = server.mock(|when, then| {
        when.path("/activity/a1/streams.json")
            .query_param("types", "latlng,altitude,time");
        then.status(200).json_body(moved_streams(before.len()));
    });

    let run = run_backfill(&fast_transport(server.base_url()));
    let BackfillRun::Finished(outcome) = run else {
        panic!("expected a finished pass, got {:?}", run);
    };

    assert_eq!(outcome.unavailable, 1);
    assert_eq!(outcome.elevated, 0);
    assert_eq!(
        whole_track.calls(),
        0,
        "an answered activity is not re-asked"
    );
    assert_eq!(state_of("a1"), UNAVAILABLE);
    assert_eq!(stored_track("a1"), before, "the track must not be touched");
    assert!(
        queue_ids().is_empty(),
        "an answered activity does not stay in the queue"
    );
    drain_detection();
}

/// An elevation ask that comes back with nothing cannot say whether upstream
/// has no altitude or answered with nothing at all, and those end differently.
/// The whole track settles it, and only for those activities. Either answer
/// leaves the queue on that one ask.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_answer_with_no_altitude_series_is_settled_by_the_whole_track() {
    let _serial_state = super::serial_state();
    let (_dir, _path) = seeded_engine(&["bare", "gone"]);
    asked_for_elevation_alone();

    let server = MockServer::start();
    for id in ["bare", "gone"] {
        server.mock(|when, then| {
            when.path(format!("/activity/{}/streams.json", id))
                .query_param("types", "fixed_altitude,altitude");
            then.status(200).json_body(json!([]));
        });
    }
    // Coordinates and no altitude: upstream has answered, permanently.
    let bare = server.mock(|when, then| {
        when.path("/activity/bare/streams.json")
            .query_param("types", "latlng,altitude,time");
        then.status(200).json_body(flat_streams(0.0));
    });
    // Nothing at all: upstream has nothing for the activity, also settled.
    let gone = server.mock(|when, then| {
        when.path("/activity/gone/streams.json")
            .query_param("types", "latlng,altitude,time");
        then.status(200).json_body(json!([]));
    });

    let run = run_backfill(&fast_transport(server.base_url()));
    let BackfillRun::Finished(outcome) = run else {
        panic!("expected a finished pass, got {:?}", run);
    };

    bare.assert();
    gone.assert();
    assert_eq!(outcome.unavailable, 2);
    assert_eq!(state_of("bare"), UNAVAILABLE);
    assert_eq!(state_of("gone"), UNAVAILABLE);
    assert!(queue_ids().is_empty());
    drain_detection();
}

/// The terminal cut was guarded on `fetched > 0`, a library-wide count of
/// elevated tracks. A library where upstream has altitude for nothing drains
/// its queue honestly and elevates nothing, so the cut never fired, and an
/// owed cutover then refuses every detect for the rest of the
/// session.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_pass_whose_library_has_no_altitude_upstream_still_cuts() {
    let _serial_state = super::serial_state();
    let (_dir, _path) = seeded_engine(&["a1", "a2"]);

    let server = MockServer::start();
    server.mock(|when, then| {
        when.path("/activity/a1/streams.json");
        then.status(200).json_body(flat_streams(0.0));
    });
    server.mock(|when, then| {
        when.path("/activity/a2/streams.json");
        then.status(200).json_body(flat_streams(0.05));
    });

    let run = run_backfill(&fast_transport(server.base_url()));
    let BackfillRun::Finished(outcome) = run else {
        panic!("expected a finished pass, got {:?}", run);
    };

    assert_eq!(outcome.elevated, 0, "upstream had altitude for nothing");
    assert_eq!(outcome.unavailable, 2);
    assert_eq!(state_of("a1"), UNAVAILABLE);
    assert_eq!(state_of("a2"), UNAVAILABLE);
    assert!(queue_ids().is_empty(), "the queue drained honestly");
    assert_eq!(
        backfill_progress().phase,
        BACKFILL_PHASE_COMPLETE,
        "a drained queue is a complete conversion whatever upstream held"
    );
    assert_eq!(
        outcome.detects_started, 1,
        "the pass that drains the queue owes the re-cut, elevated or not"
    );
    drain_detection();
}

/// The clause `fetched > 0` was written for this, and it still has to hold: an
/// earlier pass elevated tracks and died before its cut, and the pass that
/// finishes the queue makes good on it.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_pass_finishing_an_earlier_pass_still_cuts() {
    let _serial_state = super::serial_state();
    let (_dir, _path) = seeded_engine(&["a1", "a2"]);

    let server = MockServer::start();
    let mut broken = server.mock(|when, then| {
        when.path("/activity/a2/streams.json");
        then.status(500);
    });
    server.mock(|when, then| {
        when.path("/activity/a1/streams.json");
        then.status(200).json_body(elevated_streams(0.0));
    });

    let first = run_backfill(&fast_transport(server.base_url()));
    let BackfillRun::Finished(first) = first else {
        panic!("expected a finished pass");
    };
    assert_eq!(first.elevated, 1);
    assert_eq!(first.detects_started, 0, "a partial pass must not cut");
    drain_detection();

    broken.delete();
    server.mock(|when, then| {
        when.path("/activity/a2/streams.json");
        then.status(200).json_body(flat_streams(0.05));
    });

    let second = run_backfill(&fast_transport(server.base_url()));
    let BackfillRun::Finished(second) = second else {
        panic!("expected a finished pass");
    };
    assert!(queue_ids().is_empty());
    assert_eq!(
        second.detects_started, 1,
        "the pass that drains makes good on the earlier one's cut"
    );
    drain_detection();
}

/// Scenario: the athlete pauses the download while a pass is fetching. The
/// pass ends at its next batch boundary and reports `paused`, so the page can
/// say the download resumes when the app is next opened. The queue is left
/// half full, so the final re-cut, which is only honest over a fully
/// converted library, must not fire, and detection must come back on.
#[test]
fn a_paused_pass_ends_paused_without_the_final_recut_and_releases_detection() {
    let _serial_state = super::serial_state();
    reset_elevation_backfill_pause();
    let ids: Vec<String> = (0..2 * MAX_CONSECUTIVE_FAILURES)
        .map(|i| format!("a{}", i))
        .collect();
    let refs: Vec<&str> = ids.iter().map(|s| s.as_str()).collect();
    let (_dir, _path) = seeded_engine(&refs);
    let detects_before = detect_runs_started();

    let server = MockServer::start();
    let mocks: Vec<_> = ids
        .iter()
        .enumerate()
        .map(|(i, id)| {
            server.mock(|when, then| {
                when.path(format!("/activity/{}/streams.json", id));
                then.status(200)
                    .delay(Duration::from_millis(150))
                    .json_body(elevated_streams(i as f64 * 0.02));
            })
        })
        .collect();

    let base = server.base_url();
    let runner = std::thread::spawn(move || run_backfill(&fast_transport(base)));
    wait_for_fetching();
    // The batch is in flight once a request has reached the server; pausing
    // before that leaves nothing to land.
    let deadline = Instant::now() + Duration::from_secs(10);
    while mocks.iter().all(|m| m.calls() == 0) {
        assert!(
            Instant::now() < deadline,
            "no request ever reached the server"
        );
        std::thread::sleep(Duration::from_millis(2));
    }
    pause_elevation_backfill();
    assert!(elevation_backfill_paused(), "the pause did not take");

    let run = runner.join().expect("runner thread");
    let BackfillRun::Finished(outcome) = run else {
        panic!("a paused pass still finishes: {run:?}");
    };
    assert_eq!(backfill_progress().phase, BACKFILL_PHASE_PAUSED);
    assert!(
        outcome.elevated > 0,
        "the batch in flight was allowed to land"
    );
    assert!(outstanding() > 0, "the rest of the queue is still owed");
    assert_eq!(outcome.detects_started, 0);
    assert_eq!(
        detect_runs_started(),
        detects_before,
        "no re-cut over a half-converted library"
    );
    assert!(
        !detection_suspended(),
        "the guard must release when the pass ends"
    );

    reset_elevation_backfill_pause();
    drain_detection();
}

/// Scenario: upstream answers about one activity that it has no stream for. A
/// row left untouched would be re-offered by every pass, holding detection and
/// the detector cutover for as long as the ladder between passes waits.
///
/// Expected behaviour: the first ask settles it. The queue drains in that one
/// pass, the track reads `UNAVAILABLE`, and it still counts as not elevated,
/// because nothing was ever fetched for it.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_track_upstream_answers_for_with_no_stream_leaves_the_queue_on_the_first_ask() {
    let _serial_state = super::serial_state();
    let (_dir, _path) = seeded_engine(&["a1"]);

    let server = MockServer::start();
    server.mock(|when, then| {
        when.path("/activity/a1/streams.json");
        then.status(404).body("no such activity");
    });

    let run = run_backfill(&fast_transport(server.base_url()));
    let BackfillRun::Finished(outcome) = run else {
        panic!("expected a finished pass, got {run:?}");
    };

    assert_eq!(outcome.unavailable, 1);
    assert!(
        queue_ids().is_empty(),
        "an answered track must leave the queue at once, or it holds detection"
    );
    assert_eq!(state_of("a1"), UNAVAILABLE);
    assert_eq!(
        outstanding(),
        1,
        "unavailable is not elevated: the library still does not read uniformly"
    );
    drain_detection();
}

// ============================================================================
// The upgrade drain
// ============================================================================

/// An upgraded library owing elevation and series for `count` activities
/// dated inside the stream window, newest first.
fn seeded_upgrade_library(count: usize) -> (TempDir, Vec<String>) {
    let ids: Vec<String> = (0..count).map(|i| format!("u{i}")).collect();
    let refs: Vec<&str> = ids.iter().map(String::as_str).collect();
    let (dir, _path) = seeded_engine(&refs);
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .expect("clock")
        .as_secs() as i64;
    with_persistent_engine(|engine| {
        for (i, id) in ids.iter().enumerate() {
            engine
                .update_activity_metadata(id, Some(now - i as i64 * 3_600), None, None, None)
                .expect("date");
        }
    })
    .expect("engine");
    (dir, ids)
}

/// The answer to the whole series set: coordinates, altitude and power in
/// one index space.
fn whole_series(seed: f64) -> serde_json::Value {
    let mut streams = elevated_streams(seed);
    streams
        .as_array_mut()
        .expect("array")
        .push(json!({"type": "watts", "data": vec![180; 8]}));
    streams
}

fn series_owed() -> usize {
    with_persistent_engine(|engine| engine.stream_backfill_remaining(3))
        .expect("engine")
        .expect("queue")
}

/// Scenario: an upgraded library of 212 activities owes elevation and series
/// together, at or under the large-download threshold.
///
/// Expected behaviour: one pass drains both in one sitting, with one request
/// per activity, so nothing is left owed for a second pass or a ladder rung.
#[test]
fn an_upgraded_library_under_the_threshold_drains_both_queues_in_one_pass() {
    let _serial_state = super::serial_state();
    let (_dir, ids) = seeded_upgrade_library(212);
    assert_eq!(outstanding(), 212);
    assert_eq!(series_owed(), 212);

    let server = MockServer::start();
    let mocks: Vec<_> = ids
        .iter()
        .enumerate()
        .map(|(i, id)| {
            server.mock(|when, then| {
                when.path(format!("/activity/{id}/streams.json"));
                then.status(200).json_body(whole_series(i as f64 * 0.02));
            })
        })
        .collect();

    let run = run_backfill(&fast_transport(server.base_url()));
    let BackfillRun::Finished(outcome) = run else {
        panic!("expected a finished pass, got {run:?}");
    };

    assert_eq!(
        (outcome.queued, outcome.elevated, outcome.failed),
        (212, 212, 0)
    );
    assert_eq!(outstanding(), 0);
    assert_eq!(series_owed(), 0, "the series came with the elevation");
    assert!(
        mocks.iter().all(|m| m.calls() == 1),
        "each activity is asked once"
    );
    drain_detection();
}

/// Scenario: the connection drops partway through the same library, and the
/// ladder then retries it while the queue shrinks.
///
/// Expected behaviour: the first rung waits, because nothing has drained yet;
/// every rung after a pass that drained follows at once; the ladder ends with
/// the queue empty and no wait climbed past the bottom.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_drop_partway_through_the_upgrade_drain_is_followed_without_waiting() {
    use std::cell::{Cell, RefCell};
    use veloqrs::net::elevation_backfill::{RESUME_WAITS, resume_ladder};

    let _serial_state = super::serial_state();
    let (_dir, ids) = seeded_upgrade_library(212);

    let server = MockServer::start();
    let answered = 120;
    for (i, id) in ids.iter().enumerate() {
        server.mock(|when, then| {
            when.path(format!("/activity/{id}/streams.json"));
            if i < answered {
                then.status(200).json_body(whole_series(i as f64 * 0.02));
            } else {
                then.status(500).body("gone");
            }
        });
    }
    let transport = fast_transport(server.base_url());
    let BackfillRun::Finished(first) = run_backfill(&transport) else {
        panic!("a dead connection ends the pass unfinished, not failed");
    };
    assert_eq!(first.elevated, answered as u32);
    assert!(outstanding() > 0);

    // Each later attempt reaches 50 activities further before the connection
    // drops again, so the library drains over several passes that all progress.
    let attempt_server = |reach: usize| {
        let server = MockServer::start();
        for (i, id) in ids.iter().enumerate() {
            server.mock(|when, then| {
                when.path(format!("/activity/{id}/streams.json"));
                if i < reach {
                    then.status(200).json_body(whole_series(i as f64 * 0.02));
                } else {
                    then.status(500).body("gone");
                }
            });
        }
        server
    };

    let slept = RefCell::new(Vec::new());
    let attempts = Cell::new(0usize);
    resume_ladder(
        |wait| {
            if slept.borrow().len() >= 20 {
                return false;
            }
            slept.borrow_mut().push(wait);
            true
        },
        || Some(outstanding()),
        || false,
        || false,
        || false,
        || {
            attempts.set(attempts.get() + 1);
            let server = attempt_server(answered + 50 * attempts.get());
            run_backfill(&fast_transport(server.base_url()));
        },
    );

    assert_eq!(outstanding(), 0, "the retries drained the queue");
    assert_eq!(series_owed(), 0);
    let slept = slept.into_inner();
    assert_eq!(
        slept[0], RESUME_WAITS[0],
        "nothing had drained at the first rung"
    );
    assert!(
        slept.iter().all(|w| *w <= RESUME_WAITS[0]),
        "no wait climbed: {slept:?}"
    );
    assert_eq!(
        attempts.get(),
        2,
        "two progressing passes finished what the drop left"
    );
    assert_eq!(
        slept[1],
        Duration::ZERO,
        "a pass that drained is followed at once"
    );
    drain_detection();
}

// ============================================================================
// Each answer read for what it means
// ============================================================================

const WITHHELD: u8 = 4;

/// A census pull naming each activity at the given version, the write a sync
/// makes. It names every activity the test holds, since a pull that omits one
/// drops its row.
fn sync_census(versions: &[(&str, &str)]) {
    let entries: Vec<_> = versions
        .iter()
        .map(|(id, version)| veloqrs::net::types::ActivityCensusEntry {
            id: (*id).to_string(),
            icu_sync_date: Some((*version).to_string()),
            has_latlng: true,
            ..Default::default()
        })
        .collect();
    with_persistent_engine(|engine| engine.record_activity_census(ATHLETE, &entries))
        .expect("engine")
        .expect("census write");
}

fn answer_with(server: &MockServer, id: &str, status: u16) {
    server.mock(|when, then| {
        when.path(format!("/activity/{id}/streams.json"));
        then.status(status).body("answer");
    });
}

/// Scenario: upstream answers 403 for a track, as a data block would.
///
/// Expected behaviour: the track is withheld, a state of its own and not a
/// final "no elevation". It leaves the queue, so it holds neither detection
/// nor the cutover, and a pass that ends on it drains.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_403_is_withheld_rather_than_settled_flat() {
    let _serial_state = super::serial_state();
    let (_dir, _path) = seeded_engine(&["a"]);
    let server = MockServer::start();
    let mock = server.mock(|when, then| {
        when.path("/activity/a/streams.json");
        then.status(403).body("forbidden");
    });

    let run = run_backfill(&fast_transport(server.base_url()));
    let BackfillRun::Finished(_) = run else {
        panic!("expected a finished pass, got {run:?}");
    };

    mock.assert_calls(1);
    assert_eq!(state_of("a"), WITHHELD);
    assert!(queue_ids().is_empty());
    let remaining = with_persistent_engine(|e| e.elevation_backfill_remaining())
        .expect("engine")
        .expect("count");
    assert_eq!(remaining, 0, "a withheld track holds nothing");
    drain_detection();
}

/// Scenario: every other 4xx answers about the activity itself.
///
/// Expected behaviour: settled flat on the first ask and not asked again.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_404_or_another_4xx_settles_the_track() {
    for status in [404, 410, 422] {
        let _serial_state = super::serial_state();
        let (_dir, _path) = seeded_engine(&["a"]);
        let server = MockServer::start();
        answer_with(&server, "a", status);

        run_backfill(&fast_transport(server.base_url()));

        assert_eq!(state_of("a"), UNAVAILABLE, "status {status}");
        assert!(queue_ids().is_empty(), "status {status}");
        drain_detection();
    }
}

/// Scenario: a pushback answers for the connection, not the track.
///
/// Expected behaviour: the track stays owed.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn pushback_leaves_the_track_owed() {
    let _serial_state = super::serial_state();
    let (_dir, _path) = seeded_engine(&["a"]);
    let server = MockServer::start();
    server.mock(|when, then| {
        when.path("/activity/a/streams.json");
        // The application's own limiter answers through the proxy. That sets a
        // cooldown and defers the request, where a bare 429 is retried inline
        // for the whole of its Retry-After.
        then.status(429)
            .header("Retry-After", "120")
            .header("via", "1.1 Caddy")
            .body("{\"status\":429}");
    });
    let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)).with_budget(
        veloqrs::net::governor::Budget::new(0),
        None,
        || 0.0,
    ));
    let transport = Transport::with_governor(server.base_url(), AuthMethod::ApiKey("k"), gov)
        .expect("transport");
    run_backfill(&transport);
    assert_eq!(state_of("a"), UNKNOWN);
    assert_eq!(queue_ids(), vec!["a".to_string()]);
}

/// Scenario: an outage answers for the connection, not the track.
///
/// Expected behaviour: the track stays owed.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn outage_leaves_the_track_owed() {
    let _serial_state = super::serial_state();
    let (_dir, _path) = seeded_engine(&["a"]);
    let server = MockServer::start();
    answer_with(&server, "a", 503);
    run_backfill(&fast_transport(server.base_url()));
    assert_eq!(state_of("a"), UNKNOWN);
    assert_eq!(queue_ids(), vec!["a".to_string()]);
}

/// Scenario: a track was settled, or withheld, at one version of its activity,
/// and a sync then meets another.
///
/// Expected behaviour: only the track whose version moved is asked again. The
/// one whose version stands stays settled.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_new_upstream_version_asks_a_settled_or_withheld_track_again() {
    let _serial_state = super::serial_state();
    let (_dir, _path) = seeded_engine(&["gone", "blocked", "steady"]);
    sync_census(&[("gone", "v1"), ("blocked", "v1"), ("steady", "v1")]);
    let server = MockServer::start();
    answer_with(&server, "gone", 404);
    answer_with(&server, "blocked", 403);
    answer_with(&server, "steady", 404);
    run_backfill(&fast_transport(server.base_url()));
    assert_eq!(state_of("gone"), UNAVAILABLE);
    assert_eq!(state_of("blocked"), WITHHELD);
    sync_census(&[("gone", "v1"), ("blocked", "v1"), ("steady", "v1")]);
    assert_eq!(state_of("gone"), UNAVAILABLE, "no version has moved");
    assert_eq!(state_of("blocked"), WITHHELD, "no version has moved");

    sync_census(&[("gone", "v2"), ("blocked", "v2"), ("steady", "v1")]);

    assert_eq!(state_of("gone"), UNKNOWN);
    assert_eq!(state_of("blocked"), UNKNOWN);
    assert_eq!(state_of("steady"), UNAVAILABLE);
    assert_eq!(queue_ids().len(), 2);
    drain_detection();
}

/// Scenario: a track settled before versions were recorded, or never in the
/// census, and a version appearing later.
///
/// Expected behaviour: nothing is re-asked on a guess.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_track_settled_with_no_recorded_version_is_not_re_asked() {
    let _serial_state = super::serial_state();
    let (_dir, _path) = seeded_engine(&["a"]);
    let server = MockServer::start();
    answer_with(&server, "a", 404);
    run_backfill(&fast_transport(server.base_url()));
    sync_census(&[("a", "v9")]);

    assert_eq!(state_of("a"), UNAVAILABLE);
    drain_detection();
}

/// Scenario: the athlete presses Retry now with one track withheld and one
/// settled flat.
///
/// Expected behaviour: the withheld track is owed again before the downloads
/// start, the settled one stays settled, and a hold sends nothing and
/// releases nothing.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn retry_now_releases_the_withheld_and_only_those() {
    let _serial_state = super::serial_state();
    let (_dir, _path) = seeded_engine(&["blocked", "gone"]);
    sync_census(&[("blocked", "v1"), ("gone", "v1")]);
    let server = MockServer::start();
    answer_with(&server, "blocked", 403);
    answer_with(&server, "gone", 404);
    run_backfill(&fast_transport(server.base_url()));
    assert_eq!(state_of("blocked"), WITHHELD);

    let held = veloqrs::net::resume::DownloadsHold {
        until: chrono::Utc::now() + chrono::Duration::minutes(5),
        cause: veloqrs::net::resume::HoldCause::Upstream,
    };
    let mut started = false;
    veloqrs::net::resume::retry_downloads_with(Some(held), |_| started = true);
    assert!(!started);
    assert_eq!(state_of("blocked"), WITHHELD, "a hold releases nothing");

    let mut owed_at_start = Vec::new();
    veloqrs::net::resume::retry_downloads_with(None, |_| owed_at_start = queue_ids());

    assert_eq!(owed_at_start, vec!["blocked".to_string()]);
    assert_eq!(state_of("blocked"), UNKNOWN);
    assert_eq!(state_of("gone"), UNAVAILABLE);
    drain_detection();
}
