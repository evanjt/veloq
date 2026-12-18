//! A strength session recorded on the phone is the athlete's own data until an
//! upload lands: its sets are in the library at once, a clear of derived data
//! leaves them, and the copy of the same file that comes back down is not read
//! as a second session.
//!
//! Run: `cargo test --test persistence -p veloqrs -- strength_sessions::`

use rusqlite::Connection;
use tempfile::TempDir;
use tracematch::GpsPoint;
use veloqrs::PersistentEngine;
use veloqrs::fit::FitExerciseSet;
use veloqrs::persistence::strength_sessions::{
    SessionExercise, SessionGroup, SessionKind, SessionRest, SessionSet, StrengthSession,
};

const BENCH: u16 = 0;
const CURL: u16 = 7;

fn track() -> Vec<GpsPoint> {
    (0..40)
        .map(|i| GpsPoint {
            latitude: 46.0 + f64::from(i) * 0.0001,
            longitude: 7.0,
            elevation: None,
        })
        .collect()
}

fn done(reps: u32, weight_kg: f64) -> SessionSet {
    SessionSet {
        reps: Some(reps),
        weight_kg: Some(weight_kg),
        done: true,
        done_at: Some(1_000 + i64::from(reps)),
        ..SessionSet::default()
    }
}

/// Bench with two working sets, a warm-up and a set left undone, then a
/// one-sided curl, grouped with the bench and rested after.
fn recorded(key: &str) -> StrengthSession {
    StrengthSession {
        id: "session-1".to_string(),
        kind: SessionKind::Finished,
        name: None,
        activity_key: Some(key.to_string()),
        intervals_id: None,
        started_at: Some(900),
        ended_at: Some(2_000),
        last_used_at: None,
        created_at: 900,
        exercises: vec![
            SessionExercise {
                exercise_category: BENCH,
                exercise_name: Some(1),
                group_no: Some(1),
                rest_secs: Some(90),
                sets: vec![
                    SessionSet {
                        warm_up: true,
                        ..done(15, 20.0)
                    },
                    done(10, 60.0),
                    done(8, 62.5),
                    SessionSet {
                        planned_reps: Some(8),
                        planned_weight_kg: Some(62.5),
                        ..SessionSet::default()
                    },
                ],
            },
            SessionExercise {
                exercise_category: CURL,
                exercise_name: None,
                group_no: Some(1),
                rest_secs: None,
                sets: vec![SessionSet {
                    side: Some("left".to_string()),
                    ..done(12, 10.0)
                }],
            },
        ],
        groups: vec![SessionGroup {
            group_no: 1,
            rest_secs: Some(120),
        }],
        rests: vec![SessionRest {
            started_at: Some(1_100),
            duration_secs: Some(88.0),
        }],
        current_exercise: None,
        current_set: None,
        rest_started_at: None,
        rest_target_secs: None,
        heart_rate: Vec::new(),
        notes: Vec::new(),
    }
}

fn open(dir: &TempDir) -> PersistentEngine {
    PersistentEngine::new(dir.path().join("library.db").to_str().unwrap()).unwrap()
}

fn rows(dir: &TempDir, key: &str) -> i64 {
    Connection::open(dir.path().join("library.db"))
        .unwrap()
        .query_row(
            "SELECT count(*) FROM exercise_sets WHERE activity_id = ?1",
            [key],
            |row| row.get(0),
        )
        .unwrap()
}

/// The sets the same ride's FIT file gives when intervals.icu serves it back.
fn downloaded_copy() -> Vec<FitExerciseSet> {
    (0..5)
        .map(|i| FitExerciseSet {
            set_order: i,
            exercise_category: BENCH,
            exercise_name: Some(1),
            set_type: 0,
            repetitions: Some(10),
            weight_kg: Some(60.0),
            duration_secs: None,
            start_time: Some(1_000),
            corrected_from: None,
        })
        .collect()
}

#[test]
fn a_saved_session_puts_its_done_working_sets_in_the_library_at_once() {
    let dir = TempDir::new().unwrap();
    let engine = open(&dir);

    engine.save_strength_session(&recorded("local-r1")).unwrap();

    let sets = engine.get_exercise_sets("local-r1").unwrap();
    let shape: Vec<_> = sets
        .iter()
        .map(|s| (s.set_order, s.exercise_category, s.repetitions, s.weight_kg))
        .collect();
    assert_eq!(
        shape,
        vec![
            (0, BENCH, Some(10), Some(60.0)),
            (1, BENCH, Some(8), Some(62.5)),
            (2, CURL, Some(12), Some(10.0)),
        ],
        "the warm-up and the set left undone are not working sets"
    );
    assert!(
        engine.is_fit_processed("local-r1").unwrap(),
        "no download is owed for a session the phone recorded"
    );
}

#[test]
fn a_saved_session_reads_back_with_its_side_groups_planned_values_and_rest() {
    let dir = TempDir::new().unwrap();
    let engine = open(&dir);
    let session = recorded("local-r1");

    engine.save_strength_session(&session).unwrap();

    assert_eq!(
        engine.get_strength_session("session-1").unwrap(),
        Some(session)
    );
    assert_eq!(engine.get_strength_session("nothing").unwrap(), None);
}

#[test]
fn saving_a_session_again_replaces_its_rows_and_its_sets() {
    let dir = TempDir::new().unwrap();
    let engine = open(&dir);
    let mut session = recorded("local-r1");
    engine.save_strength_session(&session).unwrap();

    session.exercises.truncate(1);
    session.exercises[0].sets.truncate(2);
    engine.save_strength_session(&session).unwrap();

    assert_eq!(rows(&dir, "local-r1"), 1);
    assert_eq!(
        engine.get_strength_session("session-1").unwrap(),
        Some(session)
    );
}

#[test]
fn clear_cache_keeps_a_recorded_sessions_sets() {
    let dir = TempDir::new().unwrap();
    let mut engine = open(&dir);
    for id in ["local-r1", "watch-1"] {
        engine
            .add_activity(id.to_string(), track(), "WeightTraining".to_string())
            .unwrap();
    }
    engine.save_strength_session(&recorded("local-r1")).unwrap();
    engine
        .store_exercise_sets("watch-1", &downloaded_copy())
        .unwrap();
    crate::fixture_support::hold_synced_rows_for_intervals(
        &Connection::open(dir.path().join("library.db")).unwrap(),
    );

    engine.clear_derived().unwrap();

    assert_eq!(
        rows(&dir, "local-r1"),
        3,
        "a recorded session has no other copy to refill from"
    );
    assert_eq!(
        rows(&dir, "watch-1"),
        0,
        "a watch's sets are the server's, and a sync refills them"
    );
}

#[test]
fn sign_out_takes_the_recorded_session_with_the_rest_of_the_library() {
    let dir = TempDir::new().unwrap();
    let mut engine = open(&dir);
    engine.save_strength_session(&recorded("local-r1")).unwrap();

    engine.clear().unwrap();

    assert_eq!(engine.get_strength_session("session-1").unwrap(), None);
    assert_eq!(rows(&dir, "local-r1"), 0);
}

/// Scenario: the upload landed and the ride keeps its own key, which now also
/// names the intervals.icu activity. The owed-download queue treats the key as
/// upstream from here, and intervals.icu serves the phone's own file back.
///
/// Expected behaviour: the rows stay, no download is owed, and an import of
/// the copy under either id adds nothing.
#[test]
fn landing_an_upload_on_the_ride_key_keeps_the_rows_and_a_later_import_adds_none() {
    let dir = TempDir::new().unwrap();
    let mut engine = open(&dir);
    engine
        .add_activity(
            "local-r1".to_string(),
            track(),
            "WeightTraining".to_string(),
        )
        .unwrap();
    engine.save_strength_session(&recorded("local-r1")).unwrap();
    engine.record_upload("local-r1", "i700").unwrap();

    assert!(engine.relink_recorded_session("local-r1", "i700").unwrap());

    assert_eq!(rows(&dir, "local-r1"), 3);
    assert!(engine.is_fit_processed("local-r1").unwrap());
    engine
        .settle_exercise_sets(
            "local-r1",
            &downloaded_copy(),
            veloqrs::persistence::Origin::INTERVALS,
        )
        .unwrap();
    engine
        .settle_exercise_sets(
            "i700",
            &downloaded_copy(),
            veloqrs::persistence::Origin::INTERVALS,
        )
        .unwrap();
    assert_eq!(rows(&dir, "local-r1"), 3);
    assert_eq!(rows(&dir, "i700"), 0);
    let session = engine.get_strength_session("session-1").unwrap().unwrap();
    assert_eq!(session.intervals_id.as_deref(), Some("i700"));
}

/// Scenario: the sync stored the uploaded ride under the intervals.icu id
/// before the upload was recorded, so the recording's own row is the duplicate
/// that goes, and its rows with it.
///
/// Expected behaviour: the rows move to the intervals.icu id in the one
/// relink, and the later import of the downloaded file for that id adds none.
#[test]
fn landing_an_upload_the_sync_stored_first_moves_the_rows_to_the_intervals_id() {
    let dir = TempDir::new().unwrap();
    let mut engine = open(&dir);
    for id in ["local-r1", "i700"] {
        engine
            .add_activity(id.to_string(), track(), "WeightTraining".to_string())
            .unwrap();
    }
    engine.save_strength_session(&recorded("local-r1")).unwrap();
    crate::fixture_support::hold_synced_rows_for_intervals(
        &rusqlite::Connection::open(dir.path().join("library.db")).unwrap(),
    );
    engine.record_upload("local-r1", "i700").unwrap();
    assert!(!engine.has_activity("local-r1"), "the recording's row went");

    assert!(engine.relink_recorded_session("local-r1", "i700").unwrap());

    assert_eq!(rows(&dir, "local-r1"), 0);
    assert_eq!(rows(&dir, "i700"), 3);
    assert!(engine.is_fit_processed("i700").unwrap());
    engine
        .settle_exercise_sets(
            "i700",
            &downloaded_copy(),
            veloqrs::persistence::Origin::INTERVALS,
        )
        .unwrap();
    assert_eq!(rows(&dir, "i700"), 3, "the same session is not read twice");
    assert!(
        engine.relink_recorded_session("local-r1", "i700").unwrap(),
        "a second call finds the session by the id it was given"
    );
    assert_eq!(rows(&dir, "i700"), 3);
}

#[test]
fn relinking_a_ride_no_session_recorded_changes_nothing() {
    let dir = TempDir::new().unwrap();
    let engine = open(&dir);
    engine
        .store_exercise_sets("watch-1", &downloaded_copy())
        .unwrap();

    assert!(!engine.relink_recorded_session("local-r9", "i9").unwrap());

    assert_eq!(rows(&dir, "watch-1"), 5);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_saved_workout_writes_nothing_to_the_library() {
    let dir = TempDir::new().unwrap();
    let engine = open(&dir);
    let mut workout = recorded("local-r1");
    workout.kind = SessionKind::Saved;
    workout.name = Some("Push day".to_string());

    engine.save_strength_session(&workout).unwrap();

    assert_eq!(rows(&dir, "local-r1"), 0);
    assert_eq!(
        engine.get_strength_session("session-1").unwrap(),
        Some(workout)
    );
}

fn live_with_one_done_set(engine: &PersistentEngine) {
    use veloqrs::persistence::strength_live::{LiveEdit, StartFrom};
    engine
        .start_live_strength_session(
            &StartFrom::Plan(vec!["Goblet squat 16kg 3x10".to_string()]),
            5_000,
        )
        .unwrap();
    engine
        .edit_live_strength_session(
            &LiveEdit::CompleteSet {
                exercise: 0,
                set: 0,
                done: None,
            },
            5_060,
        )
        .unwrap();
}

fn finish_input<'a>(
    files_root: &'a std::path::Path,
) -> veloqrs::strength::recording::FinishRecording<'a> {
    veloqrs::strength::recording::FinishRecording {
        recording_id: "r-1",
        name: "Strength",
        athlete_id: Some("i42"),
        now: 5_600,
        rpe: None,
        keep_on_device: false,
        files_root,
        save_as_workout: false,
    }
}

#[test]
fn finishing_a_live_session_writes_its_fit_and_a_fit_row() {
    use veloqrs::strength::recording::StrengthFinish;
    let dir = TempDir::new().unwrap();
    let engine = open(&dir);
    live_with_one_done_set(&engine);

    let StrengthFinish::Finished(entry) = engine
        .finish_strength_recording(&finish_input(dir.path()))
        .unwrap()
    else {
        panic!("a session with a done set finishes");
    };

    assert_eq!(entry.kind, "fit");
    assert_eq!(entry.activity_type, "WeightTraining");
    assert_eq!(entry.fit_path, "recordings/r-1.fit");
    assert_eq!(entry.athlete_id.as_deref(), Some("i42"));
    assert_eq!(
        entry.engine_activity_id.as_deref(),
        Some("local-recording-r-1")
    );
    assert_eq!(engine.get_recording("r-1").unwrap().unwrap().kind, "fit");
    let file = std::fs::read(dir.path().join("recordings/r-1.fit")).unwrap();
    let sets = veloqrs::fit::parse::parse_fit_strength_sets(&file).unwrap();
    assert_eq!(sets.len(), 1);
    assert_eq!(sets[0].repetitions, Some(10));
    assert!(engine.live_strength_session().unwrap().is_none());
    let finished = engine
        .finished_strength_session_for("local-recording-r-1")
        .unwrap()
        .unwrap();
    assert_eq!(finished.kind, SessionKind::Finished);
}

#[test]
fn a_finished_rows_duration_is_the_files_elapsed_time_however_late_it_is_saved() {
    use veloqrs::strength::recording::{FinishRecording, StrengthFinish};
    let dir = TempDir::new().unwrap();
    let engine = open(&dir);
    live_with_one_done_set(&engine);

    let StrengthFinish::Finished(entry) = engine
        .finish_strength_recording(&FinishRecording {
            now: 5_060 + 4 * 60,
            ..finish_input(dir.path())
        })
        .unwrap()
    else {
        panic!("a session with a done set finishes");
    };

    let file = std::fs::read(dir.path().join(&entry.fit_path)).unwrap();
    let elapsed = veloqrs::fit::parse::parse_fit_recording(&file)
        .unwrap()
        .elapsed_seconds
        .unwrap();
    assert!(elapsed > 0.0);
    assert_eq!(entry.duration_seconds, elapsed);
    assert_eq!(
        engine
            .get_recording("r-1")
            .unwrap()
            .unwrap()
            .duration_seconds,
        elapsed
    );
}

#[test]
fn a_pound_athletes_finished_session_is_written_in_pounds_for_the_upload() {
    use veloqrs::strength::recording::StrengthFinish;
    use veloqrs::strength::weight::WeightUnit;
    let dir = TempDir::new().unwrap();
    let engine = open(&dir);
    engine
        .set_setting("veloq-unit-preference", "imperial")
        .unwrap();
    live_with_one_done_set(&engine);

    let StrengthFinish::Finished(entry) = engine
        .finish_strength_recording(&finish_input(dir.path()))
        .unwrap()
    else {
        panic!("a session with a done set finishes");
    };

    let file = std::fs::read(dir.path().join(&entry.fit_path)).unwrap();
    assert_eq!(
        veloqrs::fit::parse::strength_weight_unit(&file).unwrap(),
        Some(WeightUnit::Pound)
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_feet_profile_on_auto_writes_the_upload_in_pounds() {
    use veloqrs::strength::recording::StrengthFinish;
    use veloqrs::strength::weight::WeightUnit;
    let dir = TempDir::new().unwrap();
    let engine = open(&dir);
    engine
        .set_athlete_profile(r#"{"measurement_preference":"feet"}"#)
        .unwrap();
    live_with_one_done_set(&engine);

    let StrengthFinish::Finished(entry) = engine
        .finish_strength_recording(&finish_input(dir.path()))
        .unwrap()
    else {
        panic!("a session with a done set finishes");
    };

    let file = std::fs::read(dir.path().join(&entry.fit_path)).unwrap();
    assert_eq!(
        veloqrs::fit::parse::strength_weight_unit(&file).unwrap(),
        Some(WeightUnit::Pound)
    );
}

#[test]
fn finishing_a_live_session_keeps_the_effort_for_the_upload() {
    use veloqrs::strength::recording::{FinishRecording, StrengthFinish};
    let dir = TempDir::new().unwrap();
    let engine = open(&dir);
    live_with_one_done_set(&engine);

    let StrengthFinish::Finished(entry) = engine
        .finish_strength_recording(&FinishRecording {
            rpe: Some(7),
            ..finish_input(dir.path())
        })
        .unwrap()
    else {
        panic!("a session with a done set finishes");
    };

    assert_eq!(entry.rpe, Some(7));
    assert!(!entry.effort_sent());
    assert_eq!(engine.get_recording("r-1").unwrap().unwrap().rpe, Some(7));
}

#[test]
fn finishing_a_live_session_kept_on_the_device_is_not_queued_for_upload() {
    use veloqrs::strength::recording::{FinishRecording, StrengthFinish};
    let dir = TempDir::new().unwrap();
    let engine = open(&dir);
    live_with_one_done_set(&engine);

    let StrengthFinish::Finished(entry) = engine
        .finish_strength_recording(&FinishRecording {
            keep_on_device: true,
            ..finish_input(dir.path())
        })
        .unwrap()
    else {
        panic!("a session with a done set finishes");
    };

    assert_eq!(entry.upload_status, "localOnly");
    assert_eq!(
        engine.get_recording("r-1").unwrap().unwrap().upload_status,
        "localOnly"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn finishing_with_save_as_workout_keeps_a_saved_workout_with_its_lifts() {
    use veloqrs::strength::recording::{FinishRecording, StrengthFinish};
    let dir = TempDir::new().unwrap();
    let engine = open(&dir);
    live_with_one_done_set(&engine);

    let StrengthFinish::Finished(_) = engine
        .finish_strength_recording(&FinishRecording {
            name: "Upper body",
            save_as_workout: true,
            ..finish_input(dir.path())
        })
        .unwrap()
    else {
        panic!("a session with a done set finishes");
    };

    let workouts = engine.list_strength_workouts().unwrap();
    assert_eq!(workouts.len(), 1);
    assert_eq!(workouts[0].name, "Upper body");
    assert_eq!(workouts[0].exercise_count, 1);
    assert_eq!(workouts[0].set_count, 3);
    let saved = engine
        .get_strength_session(&workouts[0].id)
        .unwrap()
        .unwrap();
    assert_eq!(saved.kind, SessionKind::Saved);
    assert!(
        saved
            .exercises
            .iter()
            .flat_map(|exercise| &exercise.sets)
            .all(|set| !set.done),
        "a saved workout holds planned sets, none done"
    );
    let finished = engine
        .finished_strength_session_for("local-recording-r-1")
        .unwrap()
        .unwrap();
    assert_eq!(finished.kind, SessionKind::Finished);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_blank_name_saving_a_workout_is_refused_and_changes_nothing() {
    use veloqrs::strength::recording::{FinishError, FinishRecording};
    let dir = TempDir::new().unwrap();
    let engine = open(&dir);
    live_with_one_done_set(&engine);

    let error = engine
        .finish_strength_recording(&FinishRecording {
            name: "   ",
            save_as_workout: true,
            ..finish_input(dir.path())
        })
        .unwrap_err();

    assert_eq!(error, FinishError::EmptyName);
    assert!(engine.live_strength_session().unwrap().is_some());
    assert!(engine.get_recording("r-1").unwrap().is_none());
    assert!(engine.list_strength_workouts().unwrap().is_empty());
}

#[test]
fn finishing_a_live_session_with_no_done_set_changes_nothing() {
    use veloqrs::persistence::strength_live::StartFrom;
    use veloqrs::strength::recording::StrengthFinish;
    let dir = TempDir::new().unwrap();
    let engine = open(&dir);
    engine
        .start_live_strength_session(
            &StartFrom::Plan(vec!["Goblet squat 16kg 3x10".to_string()]),
            5_000,
        )
        .unwrap();
    let before = engine.live_strength_session().unwrap();

    let answer = engine
        .finish_strength_recording(&finish_input(dir.path()))
        .unwrap();

    assert!(matches!(answer, StrengthFinish::NoSets));
    assert_eq!(engine.live_strength_session().unwrap(), before);
    assert!(engine.get_recording("r-1").unwrap().is_none());
    assert!(!dir.path().join("recordings/r-1.fit").exists());
}

#[test]
fn a_live_session_whose_only_done_set_is_a_warm_up_finishes_as_no_sets() {
    use veloqrs::persistence::strength_live::{LiveEdit, StartFrom};
    use veloqrs::strength::recording::StrengthFinish;
    let dir = TempDir::new().unwrap();
    let engine = open(&dir);
    engine
        .start_live_strength_session(
            &StartFrom::Plan(vec!["Goblet squat 16kg 3x10".to_string()]),
            5_000,
        )
        .unwrap();
    engine
        .edit_live_strength_session(
            &LiveEdit::SetWarmUp {
                exercise: 0,
                set: 0,
                warm_up: true,
            },
            5_030,
        )
        .unwrap();
    engine
        .edit_live_strength_session(
            &LiveEdit::CompleteSet {
                exercise: 0,
                set: 0,
                done: None,
            },
            5_060,
        )
        .unwrap();
    let before = engine.live_strength_session().unwrap();

    let answer = engine
        .finish_strength_recording(&finish_input(dir.path()))
        .unwrap();

    assert!(matches!(answer, StrengthFinish::NoSets));
    assert_eq!(engine.live_strength_session().unwrap(), before);
    assert!(engine.get_recording("r-1").unwrap().is_none());
    assert!(!dir.path().join("recordings/r-1.fit").exists());
}

#[test]
fn a_finished_sessions_file_holds_its_working_sets_and_no_warm_up() {
    use veloqrs::strength::recording::StrengthFinish;
    let dir = TempDir::new().unwrap();
    let engine = open(&dir);
    let mut session = recorded("unused");
    session.kind = SessionKind::Live;
    session.activity_key = None;
    engine.save_strength_session(&session).unwrap();

    let StrengthFinish::Finished(_) = engine
        .finish_strength_recording(&finish_input(dir.path()))
        .unwrap()
    else {
        panic!("a session with working sets finishes");
    };

    let file = std::fs::read(dir.path().join("recordings/r-1.fit")).unwrap();
    let sets = veloqrs::fit::parse::parse_fit_strength_sets(&file).unwrap();
    let mut reps: Vec<u16> = sets.iter().filter_map(|s| s.repetitions).collect();
    reps.sort_unstable();
    assert_eq!(reps, vec![8, 10, 12]);
}

#[test]
fn finishing_without_a_live_session_is_refused() {
    let dir = TempDir::new().unwrap();
    let engine = open(&dir);
    assert!(
        engine
            .finish_strength_recording(&finish_input(dir.path()))
            .is_err()
    );
}

#[test]
fn finishing_under_a_taken_recording_id_keeps_the_session_live_and_leaves_no_file() {
    use veloqrs::strength::recording::StrengthFinish;
    let dir = TempDir::new().unwrap();
    let engine = open(&dir);
    live_with_one_done_set(&engine);
    let StrengthFinish::Finished(_) = engine
        .finish_strength_recording(&finish_input(dir.path()))
        .unwrap()
    else {
        panic!("first finish succeeds");
    };
    let first = std::fs::read(dir.path().join("recordings/r-1.fit")).unwrap();
    live_with_one_done_set(&engine);

    assert!(
        engine
            .finish_strength_recording(&finish_input(dir.path()))
            .is_err()
    );

    assert!(engine.live_strength_session().unwrap().is_some());
    assert_eq!(
        std::fs::read(dir.path().join("recordings/r-1.fit")).unwrap(),
        first
    );
}
