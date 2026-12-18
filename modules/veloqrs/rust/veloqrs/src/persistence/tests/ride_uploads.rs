//! Scenario: rides owed to one target or two, landing, landing again and every
//! move an upload makes.
//!
//! Expected behaviour: each ride's upload to each target is its own row, a
//! landing writes the ride's holder and its link with the state or none of
//! them, and every move leaves only from the states its table names.

use super::{
    INTERVALS, RideUpload, UploadKey, UploadMove, UploadRefusal, UploadStatus, UploadTransition,
    apply, get, hold_other_accounts, of_ride, open, pending, release_permission_blocked,
    release_stranded,
};
use crate::persistence::recordings::FfiRecordingEntry;
use crate::persistence::{PersistentEngine, ride_sources};
use rusqlite::Connection;
use tempfile::TempDir;

/// A target no source in the library is: the row it owns is all that names it.
const ELSEWHERE: &str = "elsewhere";
const ATHLETE: &str = "i4242";
const NOW: i64 = 1_700_000_000_000;

fn engine() -> (TempDir, PersistentEngine) {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    let engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    (dir, engine)
}

fn recording(id: &str, key: Option<&str>, status: &str) -> FfiRecordingEntry {
    FfiRecordingEntry {
        id: id.to_string(),
        kind: "fit".to_string(),
        fit_path: format!("recordings/{id}.fit"),
        streams_path: None,
        activity_type: "Ride".to_string(),
        name: format!("Ride {id}"),
        start_time: 1_000.0,
        duration_seconds: 3600.0,
        distance_meters: 20_000.0,
        elevation_gain: None,
        avg_heartrate: None,
        paired_event_id: None,
        created_at: 1_000.0,
        upload_status: status.to_string(),
        retry_count: 0,
        last_attempt_at: None,
        last_error: None,
        engine_activity_id: key.map(str::to_string),
        athlete_id: Some(ATHLETE.to_string()),
        notes: None,
        rpe: None,
        uploads: Vec::new(),
    }
}

/// A stored ride under `key`, with the library's intervals.icu source under
/// the athlete's account.
fn stored_ride(e: &PersistentEngine, key: &str) {
    e.db.execute_batch(&format!(
        "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
         VALUES ('{key}', 'Ride', 0, 0, 0, 0);
         INSERT INTO library_sources (kind, account_ref, enabled, added_at)
         VALUES ('intervals', '{ATHLETE}', 1, 0)
         ON CONFLICT(kind) DO UPDATE SET account_ref = excluded.account_ref;"
    ))
    .unwrap();
}

fn holders_of_ref(db: &Connection, upstream_ref: &str) -> Vec<(String, String)> {
    db.prepare(
        "SELECT activity_id, account_ref FROM ride_sources
         WHERE kind = 'intervals' AND upstream_ref = ?1 ORDER BY account_ref",
    )
    .unwrap()
    .query_map([upstream_ref], |r| Ok((r.get(0)?, r.get(1)?)))
    .unwrap()
    .collect::<Result<_, _>>()
    .unwrap()
}

fn landed(upstream_ref: &str) -> UploadTransition {
    UploadTransition::Uploaded {
        install: 1.0,
        upstream_ref: Some(upstream_ref.to_string()),
    }
}

fn intervals_key(activity_id: &str) -> UploadKey {
    UploadKey::new(activity_id, INTERVALS, ATHLETE)
}

/// Scenario: a ride intervals.icu has confirmed is also owed to a second
/// target, and the sweep finds the intervals.icu upload read back.
/// Expected behaviour: the recording stays, since the second target has not
/// had the ride; the ride is in the second target's queue and not in
/// intervals.icu's; once the second target confirms it too, the recording may
/// go, and both rows stay as the record of where the ride went.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_ride_owed_to_a_second_target_keeps_its_recording_and_that_queue_only() {
    let (_dir, e) = engine();
    let sent = recording("r1", Some("local-r1"), "uploaded");
    let sent = sent.landed("i42", true);
    e.insert_recording(&sent).unwrap();
    let elsewhere = UploadKey::new("local-r1", ELSEWHERE, ATHLETE);
    assert!(open(&e.db, &RideUpload::new(&elsewhere, "pending")).unwrap());

    assert!(
        !e.confirm_recording_upload("r1", NOW).unwrap(),
        "a ride owed elsewhere keeps its recording"
    );
    assert!(e.get_recording("r1").unwrap().is_some());
    assert!(e.recording_upload_confirmed("r1").unwrap());
    assert_eq!(
        get(&e.db, &intervals_key("local-r1"))
            .unwrap()
            .unwrap()
            .confirmed_at,
        Some(NOW)
    );

    let due_elsewhere: Vec<String> = pending(&e.db, ELSEWHERE, NOW)
        .unwrap()
        .into_iter()
        .map(|u| u.activity_id)
        .collect();
    assert_eq!(due_elsewhere, vec!["local-r1".to_string()]);
    assert!(pending(&e.db, INTERVALS, NOW).unwrap().is_empty());
    assert!(e.next_pending_recording(NOW).unwrap().is_none());

    apply(&e.db, &elsewhere, &UploadTransition::Begin, NOW).unwrap();
    apply(&e.db, &elsewhere, &landed("x-7"), NOW).unwrap();
    let holders: i64 =
        e.db.query_row(
            "SELECT count(*) FROM ride_sources WHERE upstream_ref = 'x-7'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(
        holders, 0,
        "a target no source is holds no ride, its upload row names it"
    );
    assert!(super::confirm(&e.db, &elsewhere, NOW + 1).unwrap());
    assert!(
        e.confirm_recording_upload("r1", NOW + 2).unwrap(),
        "a ride every target confirmed lets its recording go"
    );
    assert_eq!(
        get(&e.db, &intervals_key("local-r1"))
            .unwrap()
            .unwrap()
            .confirmed_at,
        Some(NOW),
        "a confirmation keeps its first stamp"
    );
    assert_eq!(of_ride(&e.db, "local-r1").unwrap().len(), 2);
}

/// Scenario: an upload to intervals.icu lands with an id, for a ride whose row
/// is stored and nothing else holds the id.
/// Expected behaviour: the ride's holder is written under the athlete's
/// account, the row takes the id and the upload is linked, in the one write.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_landing_writes_the_holder_and_the_link_with_the_state() {
    let (_dir, e) = engine();
    stored_ride(&e, "local-r1");
    e.insert_recording(&recording("r1", Some("local-r1"), "pending"))
        .unwrap();
    e.transition_recording("r1", &UploadTransition::Begin, NOW)
        .unwrap();

    let answer = e.transition_recording("r1", &landed("i42"), NOW).unwrap();

    assert!(answer.applied);
    assert_eq!(
        holders_of_ref(&e.db, "i42"),
        vec![("local-r1".to_string(), ATHLETE.to_string())]
    );
    let upload = get(&e.db, &intervals_key("local-r1")).unwrap().unwrap();
    assert_eq!(upload.state, "uploaded");
    assert_eq!(upload.upstream_ref.as_deref(), Some("i42"));
    assert!(upload.linked);
    assert_eq!(e.intervals_id("local-r1").as_deref(), Some("i42"));
    assert!(e.get_recording("r1").unwrap().unwrap().linked());
}

/// Scenario: the holder write fails after the landing has moved the upload's
/// state.
/// Expected behaviour: the transition fails and writes nothing: the upload is
/// still in flight with no id, unlinked, and no holder or row id is written.
#[test]
fn a_landing_whose_holder_fails_writes_neither() {
    let (_dir, e) = engine();
    stored_ride(&e, "local-r1");
    e.insert_recording(&recording("r1", Some("local-r1"), "pending"))
        .unwrap();
    e.transition_recording("r1", &UploadTransition::Begin, NOW)
        .unwrap();
    e.db.execute_batch(
        "CREATE TEMP TRIGGER refuse_holder BEFORE INSERT ON ride_sources
         WHEN NEW.kind = 'intervals'
         BEGIN SELECT RAISE(ABORT, 'refused'); END;",
    )
    .unwrap();

    assert!(e.transition_recording("r1", &landed("i42"), NOW).is_err());

    let upload = get(&e.db, &intervals_key("local-r1")).unwrap().unwrap();
    assert_eq!(upload.state, "uploading");
    assert_eq!(upload.upstream_ref, None);
    assert!(!upload.linked);
    assert!(holders_of_ref(&e.db, "i42").is_empty());
    assert_eq!(e.intervals_id("local-r1"), None);
}

/// Scenario: the same landing is reported twice, then once more with another
/// id.
/// Expected behaviour: the repeat is applied as the one upload it is and
/// writes no second holder; another id is refused and changes nothing.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_second_landing_with_the_same_id_writes_no_second_holder() {
    let (_dir, e) = engine();
    stored_ride(&e, "local-r1");
    e.insert_recording(&recording("r1", Some("local-r1"), "pending"))
        .unwrap();
    e.transition_recording("r1", &UploadTransition::Begin, NOW)
        .unwrap();
    e.transition_recording("r1", &landed("i42"), NOW).unwrap();

    let again = e
        .transition_recording("r1", &landed("i42"), NOW + 1)
        .unwrap();
    assert!(again.applied);
    assert_eq!(again.refusal, None);
    assert_eq!(again.status.as_deref(), Some("uploaded"));
    assert_eq!(holders_of_ref(&e.db, "i42").len(), 1);

    let other = e
        .transition_recording("r1", &landed("i43"), NOW + 2)
        .unwrap();
    assert!(!other.applied);
    assert_eq!(other.refusal, Some(UploadRefusal::AnotherActivity));
    assert!(holders_of_ref(&e.db, "i43").is_empty());
    let upload = get(&e.db, &intervals_key("local-r1")).unwrap().unwrap();
    assert_eq!(upload.upstream_ref.as_deref(), Some("i42"));
}

/// One transition of every kind, each with the move it makes.
fn every_transition() -> Vec<(UploadMove, UploadTransition)> {
    let error = || "refused".to_string();
    vec![
        (UploadMove::Begin, UploadTransition::Begin),
        (UploadMove::Uploaded, landed("i1")),
        (
            UploadMove::Failed,
            UploadTransition::Failed {
                install: 1.0,
                error: error(),
            },
        ),
        (
            UploadMove::Rejected,
            UploadTransition::Rejected {
                install: 1.0,
                error: error(),
            },
        ),
        (
            UploadMove::PermissionBlocked,
            UploadTransition::PermissionBlocked { install: 1.0 },
        ),
        (
            UploadMove::HeldForAuth,
            UploadTransition::HeldForAuth {
                install: 1.0,
                error: error(),
            },
        ),
        (
            UploadMove::HeldForNetwork,
            UploadTransition::HeldForNetwork {
                install: 1.0,
                error: error(),
            },
        ),
        (UploadMove::Requeue, UploadTransition::Requeue),
    ]
}

/// Scenario: every transition is applied to an upload in every state, and
/// every move made over many rows at once is made over a row in each state.
/// Expected behaviour: each is applied from exactly the states its table names
/// and refused from every other, writing nothing when refused.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn every_move_leaves_only_from_the_states_its_table_names() {
    let (_dir, e) = engine();
    for (n, (upload_move, transition)) in every_transition().into_iter().enumerate() {
        for state in UploadStatus::ALL {
            let key = UploadKey::new(&format!("ride-{n}-{}", state.as_str()), INTERVALS, ATHLETE);
            open(&e.db, &RideUpload::new(&key, state.as_str())).unwrap();
            let answer = apply(&e.db, &key, &transition, NOW).unwrap();
            let allowed = upload_move.leaves_from().contains(&state);
            assert_eq!(
                answer.applied,
                allowed,
                "{upload_move:?} from {}",
                state.as_str()
            );
            if !allowed {
                // A landed ride answered with another reference says which.
                let refusal =
                    if (upload_move, state) == (UploadMove::Uploaded, UploadStatus::Uploaded) {
                        UploadRefusal::AnotherActivity
                    } else {
                        UploadRefusal::IllegalTransition
                    };
                assert_eq!(answer.refusal, Some(refusal));
                assert_eq!(
                    get(&e.db, &key).unwrap().unwrap().state,
                    state.as_str(),
                    "a refused {upload_move:?} moved the row"
                );
            }
        }
    }

    let moved_from = |upload_move: UploadMove, run: &dyn Fn(&Connection) -> usize| {
        e.db.execute("DELETE FROM ride_uploads", []).unwrap();
        for state in UploadStatus::ALL {
            let other = UploadKey::new(state.as_str(), INTERVALS, "someone-else");
            open(&e.db, &RideUpload::new(&other, state.as_str())).unwrap();
            let own = UploadKey::new(state.as_str(), INTERVALS, ATHLETE);
            open(&e.db, &RideUpload::new(&own, state.as_str())).unwrap();
        }
        run(&e.db);
        for state in UploadStatus::ALL {
            let key = match upload_move {
                UploadMove::ReleasePermissionBlocked => {
                    UploadKey::new(state.as_str(), INTERVALS, ATHLETE)
                }
                _ => UploadKey::new(state.as_str(), INTERVALS, "someone-else"),
            };
            let moved = get(&e.db, &key).unwrap().unwrap().state != state.as_str();
            assert_eq!(
                moved,
                upload_move.leaves_from().contains(&state),
                "{upload_move:?} from {}",
                state.as_str()
            );
        }
    };
    moved_from(UploadMove::ReleaseStranded, &|db| {
        release_stranded(db, NOW).unwrap()
    });
    moved_from(UploadMove::HoldForOtherAthlete, &|db| {
        hold_other_accounts(db, INTERVALS, ATHLETE).unwrap()
    });
    moved_from(UploadMove::ReleasePermissionBlocked, &|db| {
        release_permission_blocked(db, INTERVALS, ATHLETE).unwrap()
    });
}

/// Scenario: a ride the sync stored under the server's id first, whose
/// recording's upload then lands on the provisional row.
/// Expected behaviour: the provisional row merges into the synced one, and the
/// upload follows the ride to the key that survives, linked there.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_merged_provisional_row_takes_its_upload_to_the_surviving_key() {
    let (_dir, mut e) = engine();
    e.db.execute_batch(
        "INSERT INTO activity_bodies (activity_id, date, raw)
         VALUES ('local-r1', 0, '{}'), ('i42', 0, '{}');
         INSERT INTO ride_sources (activity_id, kind, account_ref, upstream_ref, first_seen)
         VALUES ('i42', 'intervals', '', 'i42', 0);",
    )
    .unwrap();
    let sent = recording("r1", Some("local-r1"), "uploaded");
    let sent = sent.landed("i42", false);
    e.insert_recording(&sent).unwrap();

    assert!(e.reconcile_recording_upload("r1").unwrap());

    let row = e.get_recording("r1").unwrap().unwrap();
    assert_eq!(row.engine_activity_id.as_deref(), Some("i42"));
    assert!(row.linked());
    assert!(of_ride(&e.db, "local-r1").unwrap().is_empty());
    let upload = get(&e.db, &intervals_key("i42")).unwrap().unwrap();
    assert_eq!(upload.upstream_ref.as_deref(), Some("i42"));
    assert!(upload.linked);
    assert!(ride_sources::intervals_ref_of(&e.db, "i42").is_some());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn upload_retries_double_from_thirty_seconds_up_to_an_hour() {
    let wait = |attempts| super::eligible_at("pending", attempts, Some(0));
    assert_eq!(wait(0), Some(30_000));
    assert_eq!(wait(1), Some(60_000));
    assert_eq!(wait(6), Some(1_920_000));
    assert_eq!(wait(7), Some(3_600_000));
    assert_eq!(wait(8), Some(3_600_000));
}
