//! Scenario: the engine stops asking for a track after the limit of settled
//! failed runs, and the notice has to name those activities.
//!
//! Expected behaviour: the read lists the census rows at the limit for the
//! version they still name, newest first, with the stored name and start. A
//! moved version, a refusal, another athlete's row and a landed track are not
//! listed.

use super::TRACK_FAILURE_LIMIT;
use crate::persistence::PersistentEngine;

fn add(engine: &PersistentEngine, athlete: &str, id: &str, name: &str, start: &str) {
    engine
        .db
        .execute(
            "INSERT INTO activity_census
                 (athlete_id, intervals_id, start_date_local, icu_sync_date, has_latlng)
             VALUES (?1, ?2, ?3, 'v1', 1)",
            rusqlite::params![athlete, id, start],
        )
        .expect("census row");
    engine
        .db
        .execute(
            "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, 0, ?2)",
            rusqlite::params![id, format!(r#"{{"name":"{name}","type":"Ride"}}"#)],
        )
        .expect("body");
}

fn fail(engine: &PersistentEngine, id: &str, failures: u32) {
    engine
        .db
        .execute(
            "UPDATE activity_census
             SET track_fetch_failures = ?2, track_failed_sync_date = icu_sync_date
             WHERE intervals_id = ?1",
            rusqlite::params![id, failures],
        )
        .expect("failures");
}

fn ids(engine: &PersistentEngine, athlete: &str) -> Vec<String> {
    engine
        .given_up_tracks(athlete)
        .tracks
        .into_iter()
        .map(|t| t.activity_id)
        .collect()
}

#[test]
fn lists_only_tracks_at_the_limit_for_the_current_version() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("given_up.db");
    let engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine");

    add(&engine, "me", "gone", "Lunch loop", "2023-11-14T12:00:00");
    add(
        &engine,
        "me",
        "newer",
        "Evening ride",
        "2023-11-15T18:00:00",
    );
    add(
        &engine,
        "me",
        "edited",
        "Edited ride",
        "2023-11-13T09:00:00",
    );
    add(&engine, "me", "short", "Short spin", "2023-11-12T09:00:00");
    add(&engine, "me", "trying", "Second run", "2023-11-11T09:00:00");
    add(
        &engine,
        "you",
        "theirs",
        "Their ride",
        "2023-11-10T09:00:00",
    );
    for id in ["gone", "newer", "edited"] {
        fail(&engine, id, TRACK_FAILURE_LIMIT);
    }
    fail(&engine, "trying", TRACK_FAILURE_LIMIT - 1);
    fail(&engine, "theirs", TRACK_FAILURE_LIMIT);
    engine
        .db
        .execute(
            "UPDATE activity_census SET icu_sync_date = 'v2' WHERE intervals_id = 'edited'",
            [],
        )
        .expect("edit");
    engine
        .db
        .execute(
            "UPDATE activity_census
             SET track_refusal = 'too_short', track_refused_sync_date = icu_sync_date
             WHERE intervals_id = 'short'",
            [],
        )
        .expect("refusal");

    let given_up = engine.given_up_tracks("me").tracks;
    assert_eq!(
        given_up
            .iter()
            .map(|t| t.activity_id.as_str())
            .collect::<Vec<_>>(),
        ["newer", "gone"]
    );
    assert_eq!(given_up[1].name, "Lunch loop");
    assert_eq!(given_up[1].start_date_local, "2023-11-14T12:00:00");
    assert!(engine.given_up_tracks("").tracks.is_empty());

    engine
        .record_track_fetch_outcomes("me", &["gone".to_string()], &[])
        .expect("landed");
    assert_eq!(ids(&engine, "me"), ["newer"]);
    crate::persistence::read_cache::close();
}

/// Scenario: Retry now reopens the tracks the engine gave up on.
///
/// Expected behaviour: each given-up track's failure count, mark and job row
/// go, and the days they span come back. A refused track, a track under the
/// limit, another athlete's track and an edited one's job row are left alone,
/// and with no athlete signed in nothing is reopened.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn reopening_clears_only_the_given_up_tracks_of_the_signed_in_athlete() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("reopen.db");
    let engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    add(&engine, "me", "gone", "Lunch loop", "2023-11-14T12:00:00");
    add(
        &engine,
        "me",
        "older",
        "Morning loop",
        "2023-11-02T08:00:00",
    );
    add(&engine, "me", "short", "Short spin", "2023-11-12T09:00:00");
    add(&engine, "me", "trying", "Second run", "2023-11-11T09:00:00");
    add(
        &engine,
        "you",
        "theirs",
        "Their ride",
        "2023-11-10T09:00:00",
    );
    for id in ["gone", "older", "short", "theirs"] {
        fail(&engine, id, TRACK_FAILURE_LIMIT);
    }
    fail(&engine, "trying", TRACK_FAILURE_LIMIT - 1);
    engine
        .db
        .execute(
            "UPDATE activity_census
             SET track_refusal = 'too_short', track_refused_sync_date = icu_sync_date
             WHERE intervals_id = 'short'",
            [],
        )
        .expect("refusal");
    for id in ["gone", "older", "short", "trying", "theirs"] {
        engine
            .db
            .execute(
                "INSERT INTO job_attempts (key, attempts, last_attempt_at, lease_gen)
                 VALUES (?1, 3, 1, 0)",
                [crate::net::tracks::attempts::track_key(id).as_str()],
            )
            .expect("job row");
    }
    let job_rows = |engine: &PersistentEngine| -> Vec<String> {
        let mut stmt = engine
            .db
            .prepare("SELECT key FROM job_attempts ORDER BY key")
            .expect("prepare");
        stmt.query_map([], |row| row.get(0))
            .expect("query")
            .collect::<Result<_, _>>()
            .expect("rows")
    };

    assert_eq!(engine.reopen_given_up_tracks().expect("no athlete"), None);
    assert_eq!(job_rows(&engine).len(), 5);

    engine.sign_in_for_test("me").expect("athlete");
    let reopened = engine.reopen_given_up_tracks().expect("reopened");

    assert_eq!(
        reopened,
        Some(crate::persistence::ReopenedTracks {
            oldest: "2023-11-02".to_string(),
            newest: "2023-11-14".to_string(),
        })
    );
    assert!(ids(&engine, "me").is_empty());
    assert_eq!(engine.unavailable_track_ids("me"), ["short"]);
    assert_eq!(engine.refused_track_ids("me"), ["short"]);
    assert_eq!(ids(&engine, "you"), ["theirs"]);
    let kept: Vec<String> = ["short", "theirs", "trying"]
        .iter()
        .map(|id| {
            crate::net::tracks::attempts::track_key(id)
                .as_str()
                .to_string()
        })
        .collect();
    assert_eq!(job_rows(&engine), kept);
    assert_eq!(
        engine.reopen_given_up_tracks().expect("second call"),
        None,
        "a second press has nothing left to reopen"
    );
    crate::persistence::read_cache::close();
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_library_without_the_intervals_source_reopens_nothing() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("given_up_removed.db");
    let engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    add(&engine, "me", "gone", "Lunch loop", "2023-11-14T12:00:00");
    fail(&engine, "gone", TRACK_FAILURE_LIMIT);
    engine.sign_in_for_test("me").expect("athlete");
    crate::persistence::library::sources::remove(
        &engine.db,
        crate::persistence::library::sources::FfiSourceKind::Intervals,
        2,
    )
    .expect("removed");

    assert_eq!(engine.reopen_given_up_tracks().expect("no account"), None);
    assert_eq!(ids(&engine, "me"), ["gone"]);

    engine.sign_in_for_test("me").expect("signed in again");
    assert!(engine.reopen_given_up_tracks().expect("reopened").is_some());
}
