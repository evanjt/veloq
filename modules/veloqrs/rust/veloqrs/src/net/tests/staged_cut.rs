//! Scenario: an upgrader's library is mostly old rides, and the cutover has to
//! start once the rides the app shows first have their elevation, not once
//! the whole library has.
//!
//! Expected behaviour: the slice is the newest tracks inside ninety days of
//! the newest one, no more than the upgrade day's share, and the library is
//! ready for the cut when none of them is still unknown.

use super::*;
use crate::net::governor::UPGRADE_DAY_BACKFILL_SHARE;
use crate::persistence::{ELEVATION_STATE_FETCHED, ELEVATION_STATE_UNKNOWN};
use tempfile::TempDir;

const DAY: i64 = 86_400;
const NEWEST: i64 = 1_700_000_000;

struct Track {
    id: String,
    age_days: i64,
    state: u8,
}

fn track(id: &str, age_days: i64, state: u8) -> Track {
    Track {
        id: id.to_string(),
        age_days,
        state,
    }
}

fn library(tracks: &[Track]) -> (TempDir, PersistentEngine) {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("slice.db");
    let engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine opens");
    let tx = engine.db.unchecked_transaction().expect("transaction");
    for t in tracks {
        tx.execute(
            "INSERT INTO activities
                (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date)
             VALUES (?1, 'Ride', 0, 0, 0, 0, ?2)",
            params![t.id, NEWEST - t.age_days * DAY],
        )
        .expect("activity row inserts");
        tx.execute(
            "INSERT INTO gps_tracks (activity_id, track_data, point_count, elevation_state)
             VALUES (?1, X'00', 0, ?2)",
            params![t.id, i64::from(t.state)],
        )
        .expect("track row inserts");
    }
    tx.commit().expect("commit");
    crate::persistence::ride_sources::hold_stored_rides(&engine.db);
    (dir, engine)
}

fn decide(engine: &PersistentEngine, id: &str, state: u8) {
    engine
        .db
        .execute(
            "UPDATE gps_tracks SET elevation_state = ?2 WHERE activity_id = ?1",
            params![id, i64::from(state)],
        )
        .expect("state updates");
}

fn ready(engine: &PersistentEngine) -> bool {
    cutover_slice_ready(&engine.db).expect("slice reads")
}

/// Twenty-five tracks inside the window, the rest well outside it.
fn sixty(slice_state: u8) -> Vec<Track> {
    (0..60)
        .map(|i| {
            if i < 25 {
                track(&format!("r{i}"), i * 3, slice_state)
            } else {
                track(&format!("r{i}"), 200 + i, ELEVATION_STATE_UNKNOWN)
            }
        })
        .collect()
}

#[test]
fn a_library_is_ready_once_the_newest_ninety_days_are_decided() {
    let (_dir, engine) = library(&sixty(ELEVATION_STATE_FETCHED));

    assert!(ready(&engine), "the old rides do not hold the cut");
    assert_eq!(
        pooled_elevation_backfill_remaining(&engine.db).expect("count"),
        35,
        "and the queue they sit in is still owed"
    );
}

#[test]
fn a_slice_never_holds_more_than_the_upgrade_day_can_fetch() {
    let share = i64::from(UPGRADE_DAY_BACKFILL_SHARE);
    let tracks: Vec<Track> = (0..share + 200)
        .map(|i| {
            let state = if i < share {
                ELEVATION_STATE_FETCHED
            } else {
                ELEVATION_STATE_UNKNOWN
            };
            track(&format!("r{i:03}"), i / 20, state)
        })
        .collect();
    let (_dir, engine) = library(&tracks);

    assert!(
        ready(&engine),
        "the 1,500 newest are decided, the 200 are not asked"
    );

    decide(&engine, "r1499", ELEVATION_STATE_UNKNOWN);
    assert!(
        !ready(&engine),
        "the 1,500th newest is the last one in the slice"
    );
}

/// Scenario: an upgraded library owes elevation for 1,200 tracks, all inside
/// the newest ninety days, and the cutover marks the budget day.
///
/// Expected behaviour: the whole slice is asked for before the first cut, and
/// the upgrade day's share admits a request for each track at one instant with
/// room left.
#[test]
fn an_upgrade_day_draws_the_whole_first_cut_slice_without_a_deferral() {
    use crate::net::governor::{Admission, Budget, Intent};

    let tracks: Vec<Track> = (0..1_200)
        .map(|i| track(&format!("r{i:04}"), i / 20, ELEVATION_STATE_UNKNOWN))
        .collect();
    let (_dir, engine) = library(&tracks);
    let slice = pooled_cutover_slice(&engine.db).expect("slice reads");
    assert_eq!(slice.len(), 1_200, "every owed track is in the first cut");

    let now = chrono::DateTime::parse_from_rfc3339("2026-10-20T12:00:00Z")
        .expect("fixed time")
        .with_timezone(&chrono::Utc);
    let mut budget = Budget::new(0);
    budget.mark_upgrade_day(now);
    for (n, _) in slice.iter().enumerate() {
        assert_eq!(
            budget.admit(Intent::Backfill, now),
            Admission::Admitted,
            "slice request {n}"
        );
    }
}

/// Scenario: a slice of an upgraded library is cut over and its tail still owes
/// elevation, on a later day than the upgrade day.
///
/// Expected behaviour: the upgrade pace holds while any elevation is owed, and
/// ends once nothing is owed, with no elevation pass needed to end it.
#[test]
fn the_upgrade_pace_lasts_while_the_catch_up_is_owed_and_ends_with_it() {
    use crate::net::governor::{GOVERNOR, catch_up_pace_holds};

    let _serial = crate::test_globals::serial_global_state();
    let tail: Vec<Track> = (0..3)
        .map(|i| track(&format!("t{i}"), i, ELEVATION_STATE_UNKNOWN))
        .collect();
    let (_dir, owing) = library(&tail);
    let _live = GOVERNOR.live_budget();
    GOVERNOR.clear_upgrade_day(GOVERNOR.now());
    GOVERNOR.mark_upgrade_day(GOVERNOR.now());

    assert!(crate::net::elevation_backfill::catch_up_owed(&owing.db).unwrap());
    crate::net::elevation_backfill::settle_upgrade_day(&owing.db);
    assert!(catch_up_pace_holds(), "elevation is still owed");

    let (_dir, drained) = library(&[]);
    assert!(!crate::net::elevation_backfill::catch_up_owed(&drained.db).unwrap());
    crate::net::elevation_backfill::settle_upgrade_day(&drained.db);
    assert!(!catch_up_pace_holds(), "nothing is owed, so the pace ends");
    GOVERNOR.clear_upgrade_day(GOVERNOR.now());
}
