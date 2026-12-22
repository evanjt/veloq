use super::*;
use crate::persistence::strength_sessions::{
    SessionExercise, SessionKind, SessionSet, StrengthSession,
};
use crate::strength::live_edit::LiveEdit;
use tempfile::TempDir;

const T0: i64 = 1_800_000_000;
const ROW: (u16, u16) = (23, 2);

fn open(dir: &TempDir) -> PersistentEngine {
    PersistentEngine::new(dir.path().join("routes.db").to_str().unwrap()).unwrap()
}

fn with_live_lift() -> (TempDir, PersistentEngine) {
    let dir = TempDir::new().unwrap();
    let engine = open(&dir);
    let set = SessionSet {
        reps: Some(8),
        weight_kg: Some(40.0),
        planned_reps: Some(8),
        planned_weight_kg: Some(40.0),
        ..SessionSet::default()
    };
    let mut session = StrengthSession {
        id: "lift-1".to_string(),
        kind: SessionKind::Live,
        name: None,
        activity_key: None,
        intervals_id: None,
        started_at: Some(T0),
        ended_at: None,
        last_used_at: None,
        created_at: T0,
        exercises: vec![SessionExercise {
            exercise_category: ROW.0,
            exercise_name: Some(ROW.1),
            rest_secs: Some(90),
            sets: vec![set; 3],
            ..SessionExercise::default()
        }],
        groups: Vec::new(),
        rests: Vec::new(),
        current_exercise: None,
        current_set: None,
        rest_started_at: None,
        rest_target_secs: None,
        heart_rate: Vec::new(),
        notes: Vec::new(),
    };
    session.settle_position();
    engine.save_strength_session(&session).unwrap();
    (dir, engine)
}

fn event(seq: u32, place: u32, at: i64, set: u32, meaning: &str) -> String {
    format!(
        r#"{{"k":"ev","v":1,"id":"lift-1","q":{seq},"p":{place},"t":{at},"e":0,"s":{set},"m":"{meaning}","hr":131}}"#
    )
}

fn done_count(engine: &PersistentEngine) -> usize {
    let session = engine.live_strength_session().unwrap().unwrap();
    session.exercises[0].sets.iter().filter(|s| s.done).count()
}

/// Scenario: the watch ends the first set, the phone app is killed before the
/// acknowledgement reaches the watch, and the watch sends the event again to
/// the app once it is open.
///
/// Expected behaviour: the set is ticked once, the press's heart rate is kept
/// on the session, and the repeat is acknowledged.
#[test]
fn an_event_sent_again_after_a_restart_is_applied_once() {
    let (dir, engine) = with_live_lift();
    let joined = engine.watch_join(T0).unwrap();
    assert_eq!(joined[0]["k"], "plan");
    let first = engine
        .watch_message(&event(1, 1, T0 + 40, 0, "end"))
        .unwrap();
    assert!(first.changed);
    drop(engine);

    let engine = open(&dir);
    let again = engine
        .watch_message(&event(1, 1, T0 + 40, 0, "end"))
        .unwrap();

    assert!(!again.changed);
    assert_eq!(again.reply.unwrap()["q"], 1);
    assert_eq!(done_count(&engine), 1);
    let session = engine.live_strength_session().unwrap().unwrap();
    assert_eq!(
        session
            .heart_rate
            .iter()
            .map(|r| (r.at, r.bpm))
            .collect::<Vec<_>>(),
        vec![(T0 + 40, 131)]
    );
}

/// Scenario: a watch follows the lift. The athlete reopens a set on the phone
/// while the watch still has a press queued from before.
///
/// Expected behaviour: the phone's edit owes the watch a place, handed over
/// once, and the queued press is acknowledged and changes nothing.
#[test]
fn a_phone_edit_owes_a_place_and_makes_a_queued_press_stale() {
    let (_dir, engine) = with_live_lift();
    engine.watch_join(T0).unwrap();
    engine
        .watch_message(&event(1, 1, T0 + 40, 0, "end"))
        .unwrap();
    assert!(engine.watch_owed(T0 + 41).unwrap().is_empty());

    engine
        .edit_live_strength_session(
            &LiveEdit::ReopenSet {
                exercise: 0,
                set: 0,
            },
            T0 + 45,
        )
        .unwrap();
    let owed = engine.watch_owed(T0 + 46).unwrap();
    assert_eq!(owed.len(), 1);
    assert_eq!(
        (&owed[0]["k"], &owed[0]["s"], &owed[0]["p"]),
        (
            &serde_json::json!("place"),
            &serde_json::json!(0),
            &serde_json::json!(2)
        )
    );
    assert!(engine.watch_owed(T0 + 47).unwrap().is_empty());

    let stale = engine
        .watch_message(&event(2, 1, T0 + 44, 1, "start"))
        .unwrap();

    assert!(!stale.changed);
    assert_eq!(stale.reply.unwrap()["q"], 2);
    assert_eq!(done_count(&engine), 0);
}

/// Scenario: the live lift is discarded while a watch follows it.
///
/// Expected behaviour: the link goes with it, and an event of that lift is
/// acknowledged so the watch stops sending it.
#[test]
fn a_discarded_lift_takes_its_watch_link_with_it() {
    let (_dir, engine) = with_live_lift();
    engine.watch_join(T0).unwrap();
    engine.discard_live_strength_session().unwrap();

    let rows: i64 = engine
        .db
        .query_row("SELECT COUNT(*) FROM strength_watch_link", [], |row| {
            row.get(0)
        })
        .unwrap();
    let late = engine
        .watch_message(&event(1, 1, T0 + 40, 0, "end"))
        .unwrap();

    assert_eq!(rows, 0);
    assert_eq!(late.reply.unwrap()["q"], 1);
    assert!(late.session.is_none());
}

/// Scenario: the watch ends a set by a press the athlete did not mean, and the
/// strap keeps sending heart rate while the athlete reaches for the phone.
///
/// Expected behaviour: the undo puts the set and the rest back as they were
/// before the press, keeps every heart rate reading, owes the watch the place
/// it moved back to, and is gone once used or once the phone changes the lift.
#[test]
fn the_last_watch_press_is_undone_once_and_the_watch_moves_back() {
    let (_dir, engine) = with_live_lift();
    engine.watch_join(T0).unwrap();
    assert!(!engine.watch_can_undo());
    engine
        .watch_message(&event(1, 1, T0 + 40, 0, "end"))
        .unwrap();
    engine.record_live_heart_rate(140, T0 + 50).unwrap();
    assert!(engine.watch_can_undo());

    let undone = engine.watch_undo().unwrap();

    assert_eq!(done_count(&engine), 0);
    assert_eq!(undone.rest_started_at, None);
    assert_eq!(
        (undone.current_exercise, undone.current_set),
        (Some(0), Some(0))
    );
    assert_eq!(
        undone
            .heart_rate
            .iter()
            .map(|r| (r.at, r.bpm))
            .collect::<Vec<_>>(),
        vec![(T0 + 40, 131), (T0 + 50, 140)]
    );
    let owed = engine.watch_owed(T0 + 51).unwrap();
    let place = owed.last().unwrap();
    assert_eq!(
        (&place["k"], &place["s"], &place["rest"]),
        (
            &serde_json::json!("place"),
            &serde_json::json!(0),
            &serde_json::json!(0)
        )
    );
    assert!(!engine.watch_can_undo());
    assert!(matches!(engine.watch_undo(), Err(LiveError::NothingToUndo)));

    engine
        .watch_message(&event(
            2,
            place["p"].as_u64().unwrap() as u32,
            T0 + 60,
            0,
            "end",
        ))
        .unwrap();
    assert!(engine.watch_can_undo());
    engine
        .edit_live_strength_session(&LiveEdit::AdjustRest { direction: 1 }, T0 + 61)
        .unwrap();
    assert!(!engine.watch_can_undo());
}

/// An engine with one saved workout and no live lift.
fn with_saved_workout() -> (TempDir, PersistentEngine, String) {
    let (dir, engine) = with_live_lift();
    let saved = engine
        .save_strength_workout("lift-1", "Pull day", T0)
        .unwrap();
    engine.discard_live_strength_session().unwrap();
    (dir, engine, saved.id)
}

/// Scenario: a watch opens while no lift is live.
///
/// Expected behaviour: joining answers the start list with the blank lift and
/// each saved workout, and no lift is started by it.
#[test]
fn a_watch_joining_with_no_lift_is_offered_the_start_list() {
    let (_dir, engine, workout) = with_saved_workout();

    let messages = engine.watch_join(T0 + 10).unwrap();

    assert_eq!(messages.len(), 1);
    assert_eq!(messages[0]["k"], "starts");
    let entries = messages[0]["entries"].as_array().unwrap();
    assert_eq!(entries[0][0], "blank");
    assert!(
        entries
            .iter()
            .any(|e| e[0] == "workout" && e[1] == workout.as_str() && e[2] == "Pull day")
    );
    assert!(engine.live_strength_session().unwrap().is_none());
}

/// Scenario: the watch chooses a saved workout, and sends the choice again
/// because the first answer was lost.
///
/// Expected behaviour: the first choice makes one live lift from the workout
/// and owes the watch its plan; the repeat starts nothing.
#[test]
fn a_start_choice_makes_one_live_lift_and_a_repeat_starts_nothing() {
    let (_dir, engine, workout) = with_saved_workout();
    let choice = format!(r#"{{"k":"begin","v":1,"c":"workout","i":"{workout}"}}"#);

    let first = engine.watch_message(&choice).unwrap();
    assert!(first.changed);
    let started = engine.live_strength_session().unwrap().unwrap();
    assert_eq!(started.exercises.len(), 1);

    let again = engine.watch_message(&choice).unwrap();
    assert!(!again.changed);
    let after = engine.live_strength_session().unwrap().unwrap();
    assert_eq!(after.id, started.id);

    let owed = engine.watch_owed(T0 + 20).unwrap();
    assert_eq!(owed[0]["k"], "plan");
    assert_eq!(owed[0]["id"], started.id.as_str());
    assert!(engine.watch_owed(T0 + 21).unwrap().is_empty());
}

/// Expected behaviour: a choice naming no saved workout starts nothing.
#[test]
fn a_start_choice_naming_no_workout_starts_nothing() {
    let (_dir, engine, _workout) = with_saved_workout();
    let answer = engine
        .watch_message(r#"{"k":"begin","v":1,"c":"workout","i":"missing"}"#)
        .unwrap();
    assert!(!answer.changed);
    assert!(engine.live_strength_session().unwrap().is_none());
}
