//! Scenario: a launch opens the library and hands over the credential while
//! the owed work is held, then the hold lets go.
//!
//! Expected behaviour: the open and the credential return without doing any
//! of the owed work, and once the hold lets go the work runs: an owed climb
//! row is filled, a stored upgrade day with nothing owed is cleared, and a
//! credential set natively before JavaScript gives it still starts the
//! elevation pass.

use super::*;
use crate::GpsPoint;
use crate::net::governor::{GOVERNOR, catch_up_pace_holds};
use crate::persistence::persistent_engine_ffi::open_if_closed;
use crate::persistence::{ELEVATION_STATE_UNKNOWN, PersistentEngine, with_persistent_engine};
use crate::test_globals::{drain_detection, serial_global_state};
use httpmock::prelude::*;
use rusqlite::params;
use tempfile::TempDir;

/// Long enough for every climb window.
const POINTS: u32 = 1300;

/// A library file with one run whose climb rows are owed, closed again.
fn library_owing_a_climb_row() -> (TempDir, String) {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("owed.db").to_string_lossy().into_owned();
    let mut engine = PersistentEngine::new(&path).expect("library opens");
    let points = (0..POINTS)
        .map(|t| {
            let climb = f64::from(t.saturating_sub(40).min(15));
            GpsPoint::with_elevation(46.0, 7.0 + f64::from(t) * 0.00003, 100.0 + climb)
        })
        .collect();
    engine
        .add_activities_batch(vec![("hill".to_string(), points, "Run".to_string())])
        .expect("track stores");
    let times: Vec<u32> = (0..POINTS).collect();
    engine.store_time_streams_flat(&["hill".to_string()], &times, &[0]);
    engine
        .db
        .execute("DELETE FROM activity_climb_bests", [])
        .expect("rows clear");
    assert_eq!(engine.climb_bests_owed().unwrap(), 1, "the row starts owed");
    drop(engine);
    (dir, path)
}

fn climb_rows_owed() -> u64 {
    with_persistent_engine(|engine| engine.climb_bests_owed().unwrap()).expect("engine")
}

#[test]
fn the_open_and_the_credential_return_before_the_owed_work_and_it_runs_when_let_go() {
    let _serial = serial_global_state();
    let (_dir, path) = library_owing_a_climb_row();
    let hold = hold_for_test();

    assert_eq!(open_if_closed(path, true), Some(true));
    crate::net::sync::give_credentials("api_key", "secret".into(), "1".into())
        .expect("the credential is taken");
    // Long enough for a pass the open started to write its row.
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(climb_rows_owed(), 1, "nothing ran while held");

    drop(hold);
    wait_until_idle();
    let deadline = Instant::now() + Duration::from_secs(30);
    while climb_rows_owed() > 0 {
        assert!(Instant::now() < deadline, "the climb pass never ran");
        std::thread::sleep(Duration::from_millis(10));
    }
    drain_detection();
}

#[test]
fn a_stored_upgrade_day_with_nothing_owed_clears_once_the_work_runs() {
    let _serial = serial_global_state();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("settled.db").to_string_lossy().into_owned();
    let _live = GOVERNOR.live_budget();
    GOVERNOR.clear_upgrade_day(GOVERNOR.now());
    GOVERNOR.mark_upgrade_day(GOVERNOR.now());
    let hold = hold_for_test();

    assert_eq!(open_if_closed(path, true), Some(true));
    assert!(catch_up_pace_holds(), "the open itself settles nothing");

    drop(hold);
    wait_until_idle();
    assert!(!catch_up_pace_holds(), "nothing is owed, so the day ends");
    GOVERNOR.clear_upgrade_day(GOVERNOR.now());
    drain_detection();
}

#[test]
fn a_credential_set_natively_then_given_by_javascript_starts_the_elevation_pass() {
    let _serial = serial_global_state();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("flat.db").to_string_lossy().into_owned();
    {
        let engine = PersistentEngine::new(&path).expect("library opens");
        let flat = (0..8)
            .map(|i| GpsPoint::new(46.2 + f64::from(i) * 0.001, 7.35))
            .collect();
        let mut engine = engine;
        engine
            .add_activities_batch(vec![("flat".to_string(), flat, "Ride".to_string())])
            .expect("track stores");
        crate::persistence::streams::connect_intervals_holding_synced_rows(&engine.db);
    }
    let server = MockServer::start();
    let streams = server.mock(|when, then| {
        when.method(GET)
            .path_matches(r"^/activity/[^/]+/streams\.json$");
        then.status(200).json_body(serde_json::json!([
            {"type": "altitude", "data": [1000.0, 1001.0, 1002.0, 1003.0,
                                          1004.0, 1005.0, 1006.0, 1007.0]}
        ]));
    });
    crate::net::sync::route_session_to(Some(&server.base_url()));
    crate::net::stream_backfill::release_autostart_hold();
    let hold = hold_for_test();

    crate::push::prepare_native_session(&path, "api_key", "secret", "1")
        .expect("the native session opens");
    crate::net::sync::give_credentials("api_key", "secret".into(), "1".into())
        .expect("the credential is taken");
    drop(hold);
    wait_until_idle();

    let deadline = Instant::now() + Duration::from_secs(30);
    let state = || {
        with_persistent_engine(|engine| {
            engine.db.query_row(
                "SELECT elevation_state FROM gps_tracks WHERE activity_id = 'flat'",
                params![],
                |row| row.get::<_, i64>(0),
            )
        })
        .expect("engine")
        .expect("state")
    };
    while state() == i64::from(ELEVATION_STATE_UNKNOWN) {
        assert!(Instant::now() < deadline, "the elevation pass never asked");
        std::thread::sleep(Duration::from_millis(10));
    }
    assert!(streams.calls() > 0, "the pass asked upstream");
    crate::test_globals::drain_backfill();
    crate::net::sync::route_session_to(None);
    drain_detection();
}
