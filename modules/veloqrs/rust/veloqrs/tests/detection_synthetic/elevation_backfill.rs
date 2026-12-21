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
    BACKFILL_PHASE_FETCHING, BACKFILL_PHASE_PARTIAL, BACKFILL_PHASE_PAUSED, BackfillRun,
    MAX_CONSECUTIVE_FAILURES, backfill_progress, detect_runs_started, elevation_backfill_paused,
    pause_elevation_backfill, reset_elevation_backfill_pause, run_elevation_backfill,
};
use veloqrs::net::governor::{AuthMethod, Governor, NoopPolicy};
use veloqrs::net::sync::{SYNC_SERVICE, SyncState};
use veloqrs::persistence::persistent_engine_ffi::{
    SECTION_DETECTION_HANDLE, persistent_engine_init,
};
use veloqrs::persistence::{detection_suspended, with_persistent_engine};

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

fn fast_transport(base: String) -> Transport {
    veloqrs::net::sync::route_session_to(Some(&base));
    let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)).without_backoff_waits());
    Transport::with_governor(base, AuthMethod::ApiKey("k"), gov).expect("transport")
}

/// The athlete every pass in this file runs for. It only matters to the tests
/// that drive a 401: the id names the profile endpoint the rejection is
/// confirmed on.
const ATHLETE: &str = "i1";

/// A pass for [`ATHLETE`], so the id stays out of the tests that do not care.
fn run_backfill(transport: &Transport) -> BackfillRun {
    run_elevation_backfill(transport, ATHLETE)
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

/// Block until the pass has entered its fetch loop, so a sample taken next is
/// a sample taken mid-conversion rather than before it started.
fn wait_for_fetching() {
    let deadline = Instant::now() + Duration::from_secs(10);
    while backfill_progress().phase != BACKFILL_PHASE_FETCHING {
        assert!(Instant::now() < deadline, "the pass never started fetching");
        std::thread::sleep(Duration::from_millis(5));
    }
}

fn outstanding() -> u64 {
    with_persistent_engine(|engine| engine.elevation_backfill_outstanding()).expect("engine")
}

// ============================================================================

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

// ============================================================================
// A pass with nothing to work with
// ============================================================================

// The pass counts every queued track against a connection that is gone, one
// request at a time, and only then reports partial. On the captive-portal
// case each of those requests can cost four thirty-second attempts, so the
// bound has to come from the failures rather than from the queue.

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

// ============================================================================
// Elevation alone, spliced onto the stored track
// ============================================================================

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

// ============================================================================
// Each answer read for what it means
// ============================================================================
