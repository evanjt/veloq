use super::*;
use crate::persistence::strength_sessions::{
    SessionExercise, SessionKind, SessionSet, StrengthSession,
};
use crate::strength::live_edit::LiveEdit;
use crate::strength::watch_link::{LinkPhase, WatchStage};
use crate::types::WholeNumber;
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
        paired_event_id: None,
        line_id: None,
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
/// once, and the queued press is acknowledged, changes nothing, and owes the
/// plan and the place again so the watch goes back to where the phone is.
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
    assert!(stale.owed);
    assert_eq!(stale.reply.unwrap()["q"], 2);
    assert_eq!(done_count(&engine), 0);
    let again = engine.watch_owed(T0 + 48).unwrap();
    assert_eq!(
        again.iter().map(|m| &m["k"]).collect::<Vec<_>>(),
        vec![&serde_json::json!("plan"), &serde_json::json!("place")]
    );
    assert_eq!(
        (&again[1]["s"], &again[1]["q"]),
        (&serde_json::json!(0), &serde_json::json!(2))
    );
}

/// Scenario: a watch follows the lift. The phone changes the weight of the last
/// set, the app is opened again, and presses the watch made before it heard of
/// the change arrive.
///
/// Expected behaviour: the presses keep: two sets are done, and the watch,
/// which the new plan put back, is owed the place after them.
#[test]
fn presses_made_before_a_weight_change_on_the_phone_are_kept() {
    let (dir, engine) = with_live_lift();
    engine.watch_join(T0).unwrap();
    engine
        .edit_live_strength_session(
            &LiveEdit::SetWeight {
                exercise: 0,
                set: 2,
                value: Some(45.0),
            },
            T0 + 5,
        )
        .unwrap();
    let replanned = engine.watch_owed(T0 + 6).unwrap();
    assert_eq!(replanned[0]["k"], "plan");
    drop(engine);
    let engine = open(&dir);

    for (seq, at, set, meaning) in [
        (1, T0 + 10, 0, "end"),
        (2, T0 + 20, 1, "start"),
        (3, T0 + 30, 1, "end"),
    ] {
        let heard = engine
            .watch_message(&event(seq, 1, at, set, meaning))
            .unwrap();
        assert!(heard.changed, "press {seq} is kept");
        assert!(heard.owed, "press {seq} owes a place");
    }
    assert_eq!(done_count(&engine), 2);
    let owed = engine.watch_owed(T0 + 31).unwrap();
    assert_eq!(owed.len(), 1);
    assert_eq!(
        (&owed[0]["k"], &owed[0]["s"], &owed[0]["p"], &owed[0]["q"]),
        (
            &serde_json::json!("place"),
            &serde_json::json!(2),
            &serde_json::json!(2),
            &serde_json::json!(3)
        )
    );
}

/// Scenario: the phone is out of reach, the athlete ends two sets on the
/// watch, and the link returns: the watch joins again before its waiting
/// presses are heard.
///
/// Expected behaviour: the presses are applied after the join, and the watch
/// is owed one place naming the set after them, so both ends agree. A press made after the join
/// owes nothing.
#[test]
fn presses_made_before_a_join_and_applied_after_it_owe_one_place() {
    let (_dir, engine) = with_live_lift();
    engine.watch_join(T0).unwrap();
    engine.watch_join(T0 + 100).unwrap();

    for (seq, at, set, meaning) in [
        (1, T0 + 10, 0, "end"),
        (2, T0 + 20, 1, "start"),
        (3, T0 + 30, 1, "end"),
    ] {
        let heard = engine
            .watch_message(&event(seq, 1, at, set, meaning))
            .unwrap();
        assert!(heard.changed);
        assert!(heard.owed);
    }
    let owed = engine.watch_owed(T0 + 101).unwrap();
    assert_eq!(owed.len(), 1);
    assert_eq!(
        (&owed[0]["k"], &owed[0]["s"], &owed[0]["p"], &owed[0]["q"]),
        (
            &serde_json::json!("place"),
            &serde_json::json!(2),
            &serde_json::json!(1),
            &serde_json::json!(3)
        )
    );
    assert!(engine.watch_owed(T0 + 102).unwrap().is_empty());

    let later = engine
        .watch_message(&event(4, 1, T0 + 150, 2, "start"))
        .unwrap();
    assert!(!later.owed);
    assert!(engine.watch_owed(T0 + 151).unwrap().is_empty());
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
    // The counts ride after the four, for a field that words them itself.
    assert_eq!(entries[0].as_array().unwrap().len(), 4);
    let row = entries.iter().find(|e| e[0] == "workout").unwrap();
    assert_eq!(row.as_array().unwrap().len(), 6);
    assert_eq!(row[4], 1);
    assert_eq!(row[5], 3);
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

/// Expected behaviour: a choice naming no saved workout starts nothing and
/// answers a start list without it, so the watch does not wait for a plan.
#[test]
fn a_start_choice_naming_no_workout_starts_nothing() {
    let (_dir, engine, _workout) = with_saved_workout();
    let answer = engine
        .watch_message(r#"{"k":"begin","v":1,"c":"workout","i":"missing"}"#)
        .unwrap();
    assert!(!answer.changed);
    assert!(engine.live_strength_session().unwrap().is_none());
    let list = answer.reply.expect("a start list");
    assert_eq!(list["k"], "starts");
    assert!(
        !list["entries"]
            .as_array()
            .unwrap()
            .iter()
            .any(|e| e[1] == "missing")
    );
}

fn reading(at: i64, bpm: i64) -> String {
    format!(r#"{{"k":"hr","v":1,"id":"lift-1","t":{at},"b":{bpm}}}"#)
}

fn readings(engine: &PersistentEngine) -> Vec<(i64, u8)> {
    let session = engine.live_strength_session().unwrap().unwrap();
    session.heart_rate.iter().map(|r| (r.at, r.bpm)).collect()
}

/// Scenario: the watch sends its current heart rate between two presses, and
/// a second reading arrives late with an older time.
///
/// Expected behaviour: the reading is on the session with no reply and no
/// change to the sets, the older one changes nothing, a reading of another
/// lift or of no heart rate is dropped, and the press's own reading is kept.
#[test]
fn a_heart_rate_reading_between_presses_is_kept_and_an_older_one_is_not() {
    let (_dir, engine) = with_live_lift();
    engine.watch_join(T0).unwrap();
    engine
        .watch_message(&event(1, 1, T0 + 40, 0, "end"))
        .unwrap();

    let kept = engine.watch_message(&reading(T0 + 45, 128)).unwrap();
    assert!(kept.reply.is_none());
    assert_eq!(done_count(&engine), 1);
    let older = engine.watch_message(&reading(T0 + 42, 150)).unwrap();
    let same_time = engine.watch_message(&reading(T0 + 45, 99)).unwrap();
    let none = engine.watch_message(&reading(T0 + 50, 0)).unwrap();
    let other = engine
        .watch_message(&r#"{"k":"hr","v":1,"id":"other","t":1800000060,"b":120}"#)
        .unwrap();

    assert!(kept.changed);
    assert!(!older.changed && !same_time.changed && !none.changed && !other.changed);
    assert_eq!(readings(&engine), vec![(T0 + 40, 131), (T0 + 45, 128)]);
    let later = engine.watch_message(&reading(T0 + 50, 130)).unwrap();
    assert!(later.changed);
    assert_eq!(readings(&engine).last(), Some(&(T0 + 50, 130)));
}

/// Scenario: a strap is paired and the watch sends its own reading and a
/// press's reading while the strap keeps sending.
///
/// Expected behaviour: only the strap's readings are kept, so the average and
/// the file's series hold one sensor; once the strap has been silent past the
/// window, the watch's readings are kept again.
#[test]
fn a_strap_ranks_above_the_watch_while_it_is_sending() {
    let (_dir, engine) = with_live_lift();
    engine.watch_join(T0).unwrap();
    engine.record_live_heart_rate(120, T0 + 10).unwrap();

    let between = engine.watch_message(&reading(T0 + 12, 135)).unwrap();
    let press = engine
        .watch_message(&event(1, 1, T0 + 11, 0, "end"))
        .unwrap();
    engine.record_live_heart_rate(121, T0 + 13).unwrap();

    assert!(!between.changed);
    assert!(press.changed);
    assert_eq!(readings(&engine), vec![(T0 + 10, 120), (T0 + 13, 121)]);
    let session = engine.live_strength_session().unwrap().unwrap();
    assert_eq!(session.average_heart_rate(), Some(121));

    let later = engine.watch_message(&reading(T0 + 60, 135)).unwrap();
    assert!(later.changed);
    assert_eq!(readings(&engine).last(), Some(&(T0 + 60, 135)));
}

/// Scenario: a strap is sending heart rate on the live lift when the watch
/// presses end and the press carries its own heart rate.
///
/// Expected behaviour: the press is applied, its heart rate gives way to the
/// strap's, and the call returns. The engine is run on its own thread under a
/// time limit, so a press that waits on a lock it already holds fails the test
/// with a message rather than hanging it.
#[test]
fn a_press_with_a_heart_rate_while_a_strap_is_sending_returns() {
    let (sent, received) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let (_dir, engine) = with_live_lift();
        engine.watch_join(T0).unwrap();
        engine.record_live_heart_rate(120, T0 + 10).unwrap();
        let press = engine
            .watch_message(&event(1, 1, T0 + 11, 0, "end"))
            .unwrap();
        let _ = sent.send((press.changed, readings(&engine)));
    });
    let (changed, kept) = received
        .recv_timeout(std::time::Duration::from_secs(10))
        .expect("the press did not return: it waits on a lock it already holds");
    assert!(changed);
    assert_eq!(kept, vec![(T0 + 10, 120)]);
}

/// Scenario: the watch pauses the lift, the phone reads it, the watch speaks
/// again with a resume.
///
/// Expected behaviour: the read says paused at the press's time, the finish
/// offer comes with silence, and the resume clears the pause.
#[test]
fn the_live_read_tells_a_paused_lift_and_offers_the_finish_after_silence() {
    let (_dir, engine) = with_live_lift();
    engine.watch_join(T0).unwrap();
    engine
        .watch_message(&event(1, 1, T0 + 40, 0, "pause"))
        .unwrap();
    let session = engine.live_strength_session().unwrap().unwrap();
    let read = |now| watch_pause(&engine.db, &session, now).unwrap();
    assert_eq!(
        read(T0 + 41).map(|p| (p.at, p.offer)),
        Some((T0 + 40, false))
    );
    assert_eq!(
        read(T0 + 4000).map(|p| (p.at, p.offer)),
        Some((T0 + 40, true))
    );

    engine
        .watch_message(&event(2, 1, T0 + 90, 0, "resume"))
        .unwrap();
    let running = engine.live_strength_session().unwrap().unwrap();
    assert_eq!(watch_pause(&engine.db, &running, T0 + 4000).unwrap(), None);
}

fn connected_since(at: i64) -> LinkFacts {
    LinkFacts {
        phase: LinkPhase::Connected,
        lift_field_installed: Some(true),
        connected_at: Some(WholeNumber(at)),
        ..LinkFacts::default()
    }
}

/// Scenario: the watch joins the lift, which makes plan revision 1. The field
/// then opens holding an older plan and says so in its hello, and after the
/// plan goes again it says it holds revision 1.
///
/// Expected behaviour: the first hello is answered with nothing but leaves the
/// plan owed, which `watch_owed` hands over, and the status says the plan is
/// on its way with the hello's arrival as the time last heard. The second
/// owes nothing and the status says the plan is on the watch.
#[test]
fn a_hello_naming_an_old_plan_owes_the_watch_the_live_one() {
    let (_dir, engine) = with_live_lift();
    engine.watch_join(T0).unwrap();

    let old = engine
        .watch_message_at(
            r#"{"k":"hello","v":1,"app":"0.5.0","id":"lift-1","rev":0}"#,
            T0 + 5,
        )
        .unwrap();
    assert_eq!(old.reply, None);
    assert!(!old.changed);
    assert!(old.owed);
    let owed = engine.watch_owed(T0 + 6).unwrap();
    assert_eq!(owed[0]["k"], "plan");
    assert_eq!(owed[0]["rev"], 1);
    let status = engine.watch_status(&connected_since(T0)).unwrap();
    assert_eq!(status.stage, WatchStage::PlanOnItsWay);
    assert_eq!(status.last_heard_at, Some(WholeNumber(T0 + 5)));

    let live = engine
        .watch_message_at(
            r#"{"k":"hello","v":1,"app":"0.5.0","id":"lift-1","rev":1}"#,
            T0 + 8,
        )
        .unwrap();
    assert!(!live.owed);
    assert!(engine.watch_owed(T0 + 9).unwrap().is_empty());
    let status = engine.watch_status(&connected_since(T0)).unwrap();
    assert_eq!(status.stage, WatchStage::PlanOnWatch);
    assert_eq!(status.field_version.as_deref(), Some("0.5.0"));
}

/// Scenario: the watch joined and took the plan, then the field opens holding
/// none and says hello with no plan.
///
/// Expected behaviour: the plan is owed again, and the status says it is on its way.
#[test]
fn a_bare_hello_during_a_lift_owes_the_plan() {
    let (_dir, engine) = with_live_lift();
    engine.watch_join(T0).unwrap();
    engine.watch_message_at(r#"{"k":"hello","v":1,"app":"0.5.0","id":"lift-1","rev":1}"#, T0 + 2).unwrap();
    assert!(engine.watch_owed(T0 + 3).unwrap().is_empty());

    let bare = engine
        .watch_message_at(r#"{"k":"hello","v":1,"app":"0.5.0"}"#, T0 + 5)
        .unwrap();

    assert!(bare.owed);
    let owed = engine.watch_owed(T0 + 6).unwrap();
    assert_eq!(owed[0]["k"], "plan");
}

/// Scenario: a lift the phone has ended is in review, and the field says a bare hello.
///
/// Expected behaviour: nothing is owed and nothing is answered.
#[test]
fn a_bare_hello_during_a_review_owes_nothing() {
    let (_dir, engine) = with_live_lift();
    engine.watch_join(T0).unwrap();
    let mut lifted = engine.live_strength_session().unwrap().unwrap();
    lifted.ended_at = Some(T0 + 3);
    engine.save_strength_session(&lifted).unwrap();
    engine.watch_owed(T0 + 4).unwrap();

    let bare = engine
        .watch_message_at(r#"{"k":"hello","v":1,"app":"0.5.0"}"#, T0 + 5)
        .unwrap();

    assert!(!bare.owed);
    assert_eq!(bare.reply, None);
    assert!(engine.watch_owed(T0 + 6).unwrap().is_empty());
}

/// Scenario: no lift is live and the field says hello with no plan.
///
/// Expected behaviour: the start list is the answer, and no lift starts.
#[test]
fn a_bare_hello_with_no_lift_is_answered_with_the_start_list() {
    let (_dir, engine, _workout) = with_saved_workout();

    let bare = engine
        .watch_message_at(r#"{"k":"hello","v":1,"app":"0.5.0"}"#, T0 + 5)
        .unwrap();

    assert_eq!(bare.reply.as_ref().unwrap()["k"], "starts");
    assert!(engine.live_strength_session().unwrap().is_none());
}

/// Scenario: the watch joins the lift and only an old sets field is open: its
/// hello, marked as the sets field, holds the live plan.
///
/// Expected behaviour: the hello is ignored. The status is exactly what it was,
/// it reads as the lift screen not being open, and nothing is owed.
#[test]
fn an_old_sets_field_hello_changes_no_lift_field_status() {
    let (_dir, engine) = with_live_lift();
    engine.watch_join(T0).unwrap();
    let before = engine.watch_status(&connected_since(T0)).unwrap();

    let answer = engine
        .watch_message_at(
            r#"{"k":"hello","v":1,"field":"sets","app":"1.0.0","id":"lift-1","rev":1}"#,
            T0 + 5,
        )
        .unwrap();
    assert_eq!(answer.reply, None);
    assert!(!answer.owed);
    let status = engine.watch_status(&connected_since(T0)).unwrap();
    assert_eq!(status, before);
    assert!(!status.field_open);
    assert_eq!(status.field_version, None);
    assert!(engine.watch_owed(T0 + 7).unwrap().is_empty());
}

/// Scenario: the link connects, the plan is delivered, and the field is never
/// heard; then a heart rate reading arrives, which is not a press.
///
/// Expected behaviour: silent, the lift screen is not open. Any message counts
/// as hearing the watch, so the reading makes the field open and the plan on
/// the watch, and its arrival is the time last heard.
#[test]
fn any_message_from_the_watch_counts_as_hearing_it() {
    let (_dir, engine) = with_live_lift();
    engine.watch_join(T0).unwrap();
    let facts = LinkFacts {
        delivered_at: Some(WholeNumber(T0 + 1)),
        ..connected_since(T0)
    };
    let status = engine.watch_status(&facts).unwrap();
    assert_eq!(status.stage, WatchStage::FieldNotOpen);
    assert_eq!(status.last_heard_at, None);

    engine
        .watch_message_at(&reading(T0 + 3, 120), T0 + 4)
        .unwrap();
    let status = engine.watch_status(&facts).unwrap();
    assert_eq!(status.stage, WatchStage::PlanOnWatch);
    assert_eq!(status.last_heard_at, Some(WholeNumber(T0 + 4)));
}

/// Scenario: the field is open on the start screen with no lift live.
///
/// Expected behaviour: the status is open with no lift, and nothing is owed.
#[test]
fn a_field_heard_with_no_lift_is_open_with_no_lift() {
    let dir = TempDir::new().unwrap();
    let engine = open(&dir);
    engine.watch_join(T0).unwrap();
    let answer = engine
        .watch_message_at(r#"{"k":"hello","v":1,"app":"0.5.0"}"#, T0 + 2)
        .unwrap();
    assert!(!answer.owed);
    let status = engine.watch_status(&connected_since(T0)).unwrap();
    assert_eq!(status.stage, WatchStage::OpenNoLift);
}

fn finish_lift(dir: &TempDir, engine: &PersistentEngine, now: i64) {
    let mut lifted = engine.live_strength_session().unwrap().unwrap();
    lifted.exercises[0].sets[0].done = true;
    engine.save_strength_session(&lifted).unwrap();
    let finish = engine
        .finish_strength_recording(&crate::strength::recording::FinishRecording {
            recording_id: "rec-over",
            name: "Lift",
            athlete_id: None,
            now,
            rpe: None,
            keep_on_device: true,
            files_root: dir.path(),
            save_as_workout: false,
        })
        .unwrap();
    assert!(matches!(
        finish,
        crate::strength::recording::StrengthFinish::Finished(_)
    ));
}

/// Scenario: the athlete finishes the lift on the phone while a watch follows it.
///
/// Expected behaviour: the engine owes the watch one `over` naming the lift,
/// handed over once.
#[test]
fn finishing_a_followed_lift_owes_the_watch_one_over() {
    let (dir, engine) = with_live_lift();
    engine.watch_join(T0).unwrap();
    finish_lift(&dir, &engine, T0 + 300);

    let over = engine.watch_over(T0 + 301).unwrap();

    assert_eq!(over.len(), 1);
    assert_eq!(over[0]["k"], "over");
    assert_eq!(over[0]["id"], "lift-1");
    assert!(engine.watch_over(T0 + 302).unwrap().is_empty());
}

/// Scenario: the athlete discards the lift on the phone while a watch follows it.
///
/// Expected behaviour: one `over` naming the lift, handed over once.
#[test]
fn discarding_a_followed_lift_owes_the_watch_one_over() {
    let (_dir, engine) = with_live_lift();
    engine.watch_join(T0).unwrap();
    engine.discard_live_strength_session().unwrap();

    let over = engine.watch_over(T0 + 301).unwrap();

    assert_eq!(over.len(), 1);
    assert_eq!(over[0]["k"], "over");
    assert_eq!(over[0]["id"], "lift-1");
    assert!(engine.watch_over(T0 + 302).unwrap().is_empty());
}

/// Scenario: the phone finished a followed lift and handed the watch its `over`, but the watch was
/// out of reach and never took it. Its field says hello again, still naming the lift.
///
/// Expected behaviour: the hello owes the `over` once more, handed over with what is owed. A hello
/// naming no lift, or another, means the watch took it, and nothing is owed again.
#[test]
fn a_hello_naming_a_lift_that_is_over_owes_the_over_again() {
    let (dir, engine) = with_live_lift();
    engine.watch_join(T0).unwrap();
    finish_lift(&dir, &engine, T0 + 300);
    assert_eq!(engine.watch_over(T0 + 301).unwrap().len(), 1);
    assert!(engine.watch_over(T0 + 302).unwrap().is_empty());

    let hello = engine
        .watch_message_at(
            r#"{"k":"hello","v":1,"app":"0.5.0","id":"lift-1","rev":1}"#,
            T0 + 310,
        )
        .unwrap();
    assert!(hello.owed);
    let owed = engine.watch_owed(T0 + 311).unwrap();
    assert_eq!(owed.len(), 1);
    assert_eq!(owed[0]["k"], "over");
    assert_eq!(owed[0]["id"], "lift-1");
    assert!(engine.watch_owed(T0 + 312).unwrap().is_empty());

    let again = engine
        .watch_message_at(
            r#"{"k":"hello","v":1,"app":"0.5.0","id":"lift-1","rev":1}"#,
            T0 + 320,
        )
        .unwrap();
    assert!(again.owed);

    let taken = engine
        .watch_message_at(r#"{"k":"hello","v":1,"app":"0.5.0"}"#, T0 + 330)
        .unwrap();
    assert!(!taken.owed);
    let after = engine
        .watch_message_at(
            r#"{"k":"hello","v":1,"app":"0.5.0","id":"lift-1","rev":1}"#,
            T0 + 340,
        )
        .unwrap();
    assert!(!after.owed);
    assert!(engine.watch_owed(T0 + 341).unwrap().is_empty());
}

/// Scenario: a lift no watch follows is finished or discarded, and a followed
/// lift is only stopped from the watch, which the review can undo.
///
/// Expected behaviour: none of them owes an `over`.
#[test]
fn a_lift_nobody_follows_and_a_stop_owe_no_over() {
    let (dir, engine) = with_live_lift();
    finish_lift(&dir, &engine, T0 + 300);
    assert!(engine.watch_over(T0 + 301).unwrap().is_empty());

    let (_dir, engine) = with_live_lift();
    engine.discard_live_strength_session().unwrap();
    assert!(engine.watch_over(T0 + 301).unwrap().is_empty());

    let (_dir, engine) = with_live_lift();
    engine.watch_join(T0).unwrap();
    engine
        .watch_message(&event(1, 1, T0 + 40, 0, "stop"))
        .unwrap();
    assert!(engine.watch_over(T0 + 301).unwrap().is_empty());
}
