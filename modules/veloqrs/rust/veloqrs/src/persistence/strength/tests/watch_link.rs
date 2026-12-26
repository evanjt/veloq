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
    with_live_lift_of(3)
}

/// A live lift of one exercise with `sets` sets, none done.
fn with_live_lift_of(sets: usize) -> (TempDir, PersistentEngine) {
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
            sets: vec![set; sets],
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
        next_set_key: 0,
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

/// Scenario: a watch follows a lift of three sets. The athlete removes the
/// second set on the phone, while the watch, out of reach, ends that set and
/// then the third, the third from a field that names it by its key.
///
/// Expected behaviour: both presses are stored and acknowledged. The press for
/// the removed set changes nothing, is held, and the link keeps the set's
/// name and figures. The keyed press ends the third set where it now sits.
#[test]
fn a_press_for_a_removed_set_is_held_with_what_the_set_was() {
    let (_dir, engine) = with_live_lift();
    engine.watch_join(T0).unwrap();
    engine
        .edit_live_strength_session(
            &LiveEdit::RemoveSet {
                exercise: 0,
                set: 1,
            },
            T0 + 10,
        )
        .unwrap();

    let removed = engine
        .watch_message(&event(1, 1, T0 + 40, 1, "end"))
        .unwrap();
    assert_eq!(removed.reply.unwrap()["q"], 1);
    assert!(!removed.changed);
    assert_eq!(done_count(&engine), 0);
    let outcome: String = engine
        .db
        .query_row(
            "SELECT outcome FROM strength_watch_press WHERE seq = 1",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(outcome, "held");
    let link = read_link(&engine.db, "lift-1").unwrap().unwrap();
    assert_eq!(
        link.kept
            .iter()
            .map(|kept| (kept.key, kept.reps, kept.weight_kg, kept.done))
            .collect::<Vec<_>>(),
        vec![(2, Some(8), Some(40.0), false)]
    );
    assert!(!link.kept[0].name.is_empty());

    let keyed = event(2, 1, T0 + 130, 2, "end").replace(r#""hr":131"#, r#""hr":131,"i":3"#);
    assert!(engine.watch_message(&keyed).unwrap().changed);
    let session = engine.live_strength_session().unwrap().unwrap();
    assert_eq!(
        session.exercises[0]
            .sets
            .iter()
            .map(|set| (set.key, set.done))
            .collect::<Vec<_>>(),
        vec![(1, false), (3, true)]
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

/// Scenario: the live lift is discarded on the phone while a watch follows it,
/// and a set the watch ended before it heard of the discard arrives after it.
///
/// Expected behaviour: the lift is kept out of sight, so no lift is live and a
/// new one starts, and the late press is acknowledged only once it is stored,
/// held against the discarded lift. Thirty days on, the discarded lift and its
/// presses are gone.
#[test]
fn a_discarded_followed_lift_is_kept_out_of_sight_and_holds_a_late_press() {
    let (_dir, engine) = with_live_lift();
    engine.watch_join(T0).unwrap();
    engine.discard_live_strength_session().unwrap();

    let late = engine
        .watch_message(&event(1, 1, T0 + 40, 0, "end"))
        .unwrap();

    assert_eq!(late.reply.unwrap()["q"], 1);
    assert!(late.session.is_none());
    assert!(engine.live_strength_session().unwrap().is_none());
    assert_eq!(
        press_outcomes(&engine, "lift-1"),
        vec![(1, "held".to_string())]
    );
    let next = engine
        .start_live_strength_session(&crate::strength::live_edit::StartFrom::Blank, T0 + 60)
        .unwrap();
    engine.discard_live_strength_session().unwrap();
    assert_ne!(next.id, "lift-1");

    engine.watch_join(T0 + 31 * 86_400).unwrap();
    assert!(engine.get_strength_session("lift-1").unwrap().is_none());
    assert!(press_outcomes(&engine, "lift-1").is_empty());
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
    engine
        .watch_message_at(
            r#"{"k":"hello","v":1,"app":"0.5.0","id":"lift-1","rev":1}"#,
            T0 + 2,
        )
        .unwrap();
    assert!(engine.watch_owed(T0 + 3).unwrap().is_empty());

    let bare = engine
        .watch_message_at(r#"{"k":"hello","v":1,"app":"0.5.0"}"#, T0 + 5)
        .unwrap();

    assert!(bare.owed);
    let owed = engine.watch_owed(T0 + 6).unwrap();
    assert_eq!(owed[0]["k"], "plan");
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
    finish_lift_keeping(dir, engine, now, true);
}

fn finish_lift_keeping(dir: &TempDir, engine: &PersistentEngine, now: i64, keep: bool) {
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
            keep_on_device: keep,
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

/// Scenario: the athlete saves a lift a watch followed, and one no watch followed.
///
/// Expected behaviour: only the followed lift's upload waits for the watch's copy.
#[test]
fn only_a_followed_lift_saved_by_hand_holds_its_upload() {
    let held = |engine: &PersistentEngine| {
        crate::persistence::ride_uploads::hold_until(&engine.db, "local-recording-rec-over")
            .unwrap()
    };
    let (dir, engine) = with_live_lift();
    engine.watch_join(T0).unwrap();
    finish_lift_keeping(&dir, &engine, T0 + 300, false);
    assert!(held(&engine).is_some_and(|until| until > T0 * 1000));

    let (dir, engine) = with_live_lift();
    finish_lift_keeping(&dir, &engine, T0 + 300, false);
    assert_eq!(held(&engine), None);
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
/// Expected behaviour: the hello owes the `over` once more, handed over with what is owed, and so
/// does one after the app restarts, since the library says the lift is over. A hello naming no
/// lift owes nothing.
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

    drop(engine);
    let engine = open(&dir);
    let restarted = engine
        .watch_message_at(
            r#"{"k":"hello","v":1,"app":"0.5.0","id":"lift-1","rev":1}"#,
            T0 + 330,
        )
        .unwrap();
    assert!(restarted.owed);
    let owed = engine.watch_owed(T0 + 331).unwrap();
    assert_eq!(
        (&owed[0]["k"], &owed[0]["id"]),
        (&serde_json::json!("over"), &serde_json::json!("lift-1"))
    );

    let taken = engine
        .watch_message_at(r#"{"k":"hello","v":1,"app":"0.5.0"}"#, T0 + 340)
        .unwrap();
    assert!(!taken.owed);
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

/// Every press the phone stored for `session`, in the order it took them, with what became of
/// each.
fn press_outcomes(engine: &PersistentEngine, session: &str) -> Vec<(u32, String)> {
    engine
        .db
        .prepare(
            "SELECT seq, outcome FROM strength_watch_press
             WHERE session_id = ?1 AND meaning != 'gap' ORDER BY no",
        )
        .unwrap()
        .query_map([session], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

/// A press from the watch install tagged `src`, which still holds every press
/// from `oldest` on.
fn tagged(src: &str, seq: u32, oldest: u32, at: i64, set: u32, meaning: &str) -> String {
    format!(
        r#"{{"k":"ev","v":1,"id":"lift-1","src":"{src}","o":{oldest},"q":{seq},"p":1,"t":{at},"e":0,"s":{set},"m":"{meaning}"}}"#
    )
}

/// Scenario: the phone finishes the lift after the watch's first set reached
/// it. The watch then sends the second set's start and end and corrects its
/// count to 7.
///
/// Expected behaviour: each press is acknowledged and corrects the finished
/// lift: its second set is done with 7 reps, in the session and in the
/// library, and the third stays undone.
#[test]
fn presses_after_the_phone_finished_the_lift_correct_the_finished_lift() {
    let (dir, engine) = with_live_lift();
    engine.watch_join(T0).unwrap();
    engine
        .watch_message(&event(1, 1, T0 + 40, 0, "end"))
        .unwrap();
    finish_lift(&dir, &engine, T0 + 60);

    for (seq, text) in [
        (2, event(2, 1, T0 + 70, 1, "start")),
        (3, event(3, 1, T0 + 100, 1, "end")),
        (
            4,
            format!(
                r#"{{"k":"ev","v":1,"id":"lift-1","q":4,"p":1,"t":{},"e":0,"s":1,"m":"reps","n":7}}"#,
                T0 + 105
            ),
        ),
    ] {
        let heard = engine.watch_message(&text).unwrap();
        assert_eq!(heard.reply.unwrap()["q"], seq);
    }

    let finished = engine.get_strength_session("lift-1").unwrap().unwrap();
    assert_eq!(finished.kind, SessionKind::Finished);
    let sets: Vec<_> = finished.exercises[0]
        .sets
        .iter()
        .map(|s| (s.done, s.reps))
        .collect();
    assert_eq!(
        sets,
        vec![(true, Some(8)), (true, Some(7)), (false, Some(8))]
    );
    let key = finished.activity_key.clone().unwrap();
    let library: Vec<Option<i64>> = engine
        .db
        .prepare("SELECT repetitions FROM exercise_sets WHERE activity_id = ?1 ORDER BY set_order")
        .unwrap()
        .query_map([&key], |row| row.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(library, vec![Some(8), Some(7)]);
}

/// Copy the library's files aside, so a power cut can put it back as it was.
fn snapshot(dir: &TempDir) -> Vec<(std::path::PathBuf, Vec<u8>)> {
    std::fs::read_dir(dir.path())
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .filter(|path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| name.starts_with("routes.db"))
        })
        .map(|path| {
            let bytes = std::fs::read(&path).unwrap();
            (path, bytes)
        })
        .collect()
}

fn restore(dir: &TempDir, held: &[(std::path::PathBuf, Vec<u8>)]) {
    for path in snapshot(dir).into_iter().map(|(path, _)| path) {
        std::fs::remove_file(path).unwrap();
    }
    for (path, bytes) in held {
        std::fs::write(path, bytes).unwrap();
    }
}

/// Scenario: the phone takes three presses, then loses the last two to a power
/// cut after it acknowledged them, so the watch let them go. The watch's next
/// press says the oldest it still holds is number 4.
///
/// Expected behaviour: the press is taken and acknowledged, and so is the one
/// after it, rather than every later press waiting for ever on numbers the
/// watch no longer has.
#[test]
fn a_press_past_numbers_the_watch_no_longer_holds_is_taken() {
    let (dir, engine) = with_live_lift();
    engine.watch_join(T0).unwrap();
    engine
        .watch_message(&tagged("w1", 1, 1, T0 + 40, 0, "end"))
        .unwrap();
    drop(engine);
    let before_cut = snapshot(&dir);
    let engine = open(&dir);
    for (seq, at, set, meaning) in [(2, T0 + 70, 1, "start"), (3, T0 + 100, 1, "end")] {
        let heard = engine
            .watch_message(&tagged("w1", seq, seq, at, set, meaning))
            .unwrap();
        assert_eq!(heard.reply.unwrap()["q"], seq);
    }
    drop(engine);
    restore(&dir, &before_cut);
    let engine = open(&dir);

    let after_gap = engine
        .watch_message(&tagged("w1", 4, 4, T0 + 130, 2, "start"))
        .unwrap();
    let next = engine
        .watch_message(&tagged("w1", 5, 5, T0 + 160, 2, "end"))
        .unwrap();

    assert_eq!(after_gap.reply.unwrap()["q"], 4);
    assert_eq!(next.reply.unwrap()["q"], 5);
    let session = engine.live_strength_session().unwrap().unwrap();
    let done: Vec<bool> = session.exercises[0].sets.iter().map(|s| s.done).collect();
    assert_eq!(done, vec![true, false, true]);
}

/// Scenario: two watches follow the lift, and each sends its first press as
/// number 1, about different sets.
///
/// Expected behaviour: both presses are taken, and both sets are done.
#[test]
fn the_same_number_from_two_watches_is_two_presses() {
    let (_dir, engine) = with_live_lift();
    engine.watch_join(T0).unwrap();

    let first = engine
        .watch_message(&tagged("w1", 1, 1, T0 + 40, 0, "end"))
        .unwrap();
    let second = engine
        .watch_message(&tagged("w2", 1, 1, T0 + 45, 1, "end"))
        .unwrap();

    assert_eq!(first.reply.unwrap()["q"], 1);
    assert_eq!(second.reply.unwrap()["q"], 1);
    assert_eq!(done_count(&engine), 2);
}

/// Scenario: a press arrives naming a lift this phone never held.
///
/// Expected behaviour: it is not acknowledged, so the watch keeps it, and the
/// answer says the lift is unknown here. One from a field that tags no install
/// is acknowledged as before.
#[test]
fn a_press_for_a_lift_the_phone_never_had_is_kept_on_the_watch() {
    let (_dir, engine) = with_live_lift();
    engine.watch_join(T0).unwrap();

    let heard = engine
        .watch_message(
            r#"{"k":"ev","v":1,"id":"lift-elsewhere","src":"w1","o":1,"q":1,"p":1,"t":1800000040,"e":0,"s":0,"m":"end"}"#,
        )
        .unwrap();

    let reply = heard.reply.unwrap();
    assert_eq!(
        (&reply["k"], &reply["id"]),
        (
            &serde_json::json!("unknown"),
            &serde_json::json!("lift-elsewhere")
        )
    );
    assert_eq!(done_count(&engine), 0);

    // An untagged field sends nothing past its oldest press, so it must not wait on this one.
    let untagged = engine
        .watch_message(
            r#"{"k":"ev","v":1,"id":"lift-elsewhere","q":1,"p":1,"t":1800000040,"e":0,"s":0,"m":"end"}"#,
        )
        .unwrap();
    assert_eq!(untagged.reply.unwrap()["k"], "ack");
    assert_eq!(done_count(&engine), 0);
}

/// A small seeded generator, so a failing case runs again the same way.
struct Seeded(u64);

impl Seeded {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }

    fn below(&mut self, n: u64) -> u64 {
        self.next() % n
    }
}

/// Scenario, for many seeds: a watch follows a lift of six sets and ends sets
/// in any order, sometimes correcting a count. Its messages are lost on the
/// way or their acknowledgements are, so it sends them again; the phone app
/// restarts; the phone ticks sets, changes figures, stops and carries on, and
/// finishes the lift part way through. The watch keeps sending until every
/// press is acknowledged.
///
/// Expected behaviour: every set the watch ended is done in the lift the phone
/// holds, live or finished, and every end the phone stored was applied.
#[test]
fn every_set_the_watch_ended_is_kept_whatever_happens_on_the_way() {
    const SETS: u32 = 6;
    for seed in 1..=24u64 {
        let mut rng = Seeded(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
        let (dir, mut engine) = with_live_lift_of(SETS as usize);
        engine.watch_join(T0).unwrap();
        let mut clock = T0;
        let mut seq = 0u32;
        let mut outbox: Vec<(u32, String)> = Vec::new();
        let mut ended: Vec<u32> = Vec::new();
        let mut finished = false;
        let mut steps = 0;
        while steps < 60 || !outbox.is_empty() {
            steps += 1;
            assert!(steps < 400, "seed {seed}: the watch never drained");
            clock += 5;
            let draining = steps >= 60;
            let roll = if draining { 0 } else { rng.below(10) };
            match roll {
                0..=3 => {
                    let Some((_, text)) = outbox.first().cloned() else {
                        continue;
                    };
                    if !draining && rng.below(5) == 0 {
                        continue;
                    }
                    let heard = engine.watch_message_at(&text, clock).unwrap();
                    if !draining && rng.below(5) == 0 {
                        continue;
                    }
                    let acked = heard.reply.unwrap()["q"].as_u64().unwrap() as u32;
                    outbox.retain(|(n, _)| *n > acked);
                }
                4 | 5 => {
                    let open: Vec<u32> = (0..SETS).filter(|set| !ended.contains(set)).collect();
                    if open.is_empty() {
                        continue;
                    }
                    let set = open[rng.below(open.len() as u64) as usize];
                    seq += 1;
                    outbox.push((
                        seq,
                        tagged(
                            "w1",
                            seq,
                            outbox.first().map_or(seq, |(n, _)| *n),
                            clock,
                            set,
                            "end",
                        ),
                    ));
                    ended.push(set);
                }
                6 => {
                    let Some(&set) = ended.last() else { continue };
                    seq += 1;
                    let oldest = outbox.first().map_or(seq, |(n, _)| *n);
                    outbox.push((
                        seq,
                        format!(
                            r#"{{"k":"ev","v":1,"id":"lift-1","src":"w1","o":{oldest},"q":{seq},"p":1,"t":{clock},"e":0,"s":{set},"m":"reps","n":{}}}"#,
                            5 + rng.below(5)
                        ),
                    ));
                }
                7 => {
                    drop(engine);
                    engine = open(&dir);
                }
                8 if !finished => {
                    let set = rng.below(u64::from(SETS)) as u32;
                    let edit = match rng.below(6) {
                        0 => LiveEdit::CompleteSet {
                            exercise: 0,
                            set,
                            done: None,
                        },
                        1 => LiveEdit::SetWeight {
                            exercise: 0,
                            set,
                            value: Some(42.5),
                        },
                        2 => LiveEdit::SetReps {
                            exercise: 0,
                            set,
                            value: Some(6),
                        },
                        3 => LiveEdit::NextSet,
                        4 => LiveEdit::Stop { at_last_set: false },
                        _ => LiveEdit::Resume,
                    };
                    let _ = engine.edit_live_strength_session(&edit, clock);
                }
                9 if !finished && steps > 20 => {
                    let mut lifted = engine.live_strength_session().unwrap().unwrap();
                    if !lifted.exercises[0].sets.iter().any(|s| s.done) {
                        lifted.exercises[0].sets[0].done = true;
                        lifted.exercises[0].sets[0].done_at = Some(clock);
                        engine.save_strength_session(&lifted).unwrap();
                    }
                    finish_lift(&dir, &engine, clock);
                    finished = true;
                }
                _ => {}
            }
        }
        let held = engine.get_strength_session("lift-1").unwrap().unwrap();
        for set in &ended {
            assert!(
                held.exercises[0].sets[*set as usize].done,
                "seed {seed}: set {set}, ended on the watch, is done ({:?})",
                held.kind
            );
        }
        let ends: i64 = engine
            .db
            .query_row(
                "SELECT COUNT(*) FROM strength_watch_press
                 WHERE session_id = 'lift-1' AND meaning = 'end' AND outcome = 'applied'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(
            ends,
            ended.len() as i64,
            "seed {seed}: every end stored was applied"
        );
    }
}

/// The followed lift with `done` of its three sets ended on the watch, then stopped on the watch.
fn with_ended_lift(done: u32) -> (TempDir, PersistentEngine) {
    let (dir, engine) = with_live_lift();
    engine.watch_join(T0).unwrap();
    for set in 0..done {
        engine
            .watch_message_at(
                &event(set + 1, 1, T0 + 60 * i64::from(set + 1), set, "end"),
                T0,
            )
            .unwrap();
    }
    engine
        .watch_message_at(&event(done + 1, 1, T0 + 300, 0, "stop"), T0 + 300)
        .unwrap();
    let ended = engine.live_strength_session().unwrap().unwrap();
    assert!(ended.ended_at.is_some());
    (dir, engine)
}

fn recording_of(engine: &PersistentEngine, session: &StrengthSession) -> Option<(String, String)> {
    let key = session.activity_key.as_deref()?;
    engine
        .list_recordings()
        .unwrap()
        .into_iter()
        .find(|entry| entry.engine_activity_id.as_deref() == Some(key))
        .map(|entry| (entry.fit_path, entry.upload_status))
}

/// Scenario: the watch ended two sets and the lift, the phone shows the review, and the athlete
/// starts another lift from the watch.
///
/// Expected behaviour: the new lift runs, and the ended one is saved with its two sets and its
/// file, so the review never blocks the next lift.
#[test]
fn a_watch_start_over_an_ended_lift_saves_it_and_starts_the_next() {
    // The save reads the process-wide documents directory, so no other test may set it meanwhile.
    let _serial = crate::test_globals::serial_global_state();
    let (dir, engine) = with_ended_lift(2);

    let answer = engine
        .watch_message_at(r#"{"k":"begin","v":1,"c":"blank","i":""}"#, T0 + 900)
        .unwrap();

    assert!(answer.changed);
    let next = engine.live_strength_session().unwrap().unwrap();
    assert_ne!(next.id, "lift-1");
    assert_eq!(next.ended_at, None);
    let saved = engine.get_strength_session("lift-1").unwrap().unwrap();
    assert_eq!(saved.kind, SessionKind::Finished);
    assert_eq!(saved.exercises[0].sets.iter().filter(|s| s.done).count(), 2);
    let (fit_path, _) = recording_of(&engine, &saved).expect("a recording row");
    assert!(dir.path().join(fit_path).is_file());
}

/// Scenario: a lift that ended on the phone is in review, and the field says a bare hello: the
/// watch holds no lift and shows its start list.
///
/// Expected behaviour: the start list is the answer, since a start from it saves the lift in
/// review.
#[test]
fn a_bare_hello_during_a_review_is_answered_with_the_start_list() {
    let (_dir, engine) = with_ended_lift(1);
    engine.watch_owed(T0 + 301).unwrap();

    let bare = engine
        .watch_message_at(r#"{"k":"hello","v":1,"app":"0.5.0"}"#, T0 + 305)
        .unwrap();

    assert!(!bare.owed);
    assert_eq!(bare.reply.unwrap()["k"], "starts");
    assert!(engine.watch_owed(T0 + 306).unwrap().is_empty());
}

/// What a start over the lift in hand found it as.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Before {
    /// Two sets done and the review open.
    Review,
    /// Paused on the watch, which ends it on the phone until it resumes.
    Paused,
    Running,
    /// Ended with no set done.
    NoSets,
}

/// What became of the lift in hand.
#[derive(Debug, PartialEq)]
enum After {
    /// Refused: the old lift is still the live one.
    Refused,
    /// Saved, with its recording's upload state and whether its file is there.
    Saved(&'static str, bool),
    /// Kept as dropped, with no recording.
    Dropped,
}

/// Scenario: the athlete starts a lift on the phone while another is in hand, in each state it
/// can be in, with the library's account or another one signed in, and with the documents
/// directory writable or not.
///
/// Expected behaviour: a running or paused lift refuses the start. An ended one never does: with
/// sets it is saved, kept on the phone when another account is signed in or nothing can upload,
/// and saved even when its file cannot be written. With no set it is dropped, never saved.
#[test]
fn a_start_over_a_lift_in_hand_settles_it_by_its_state() {
    use crate::strength::recording::SettleContext;
    let cases = [
        (
            Before::Review,
            false,
            true,
            true,
            After::Saved("pending", true),
        ),
        (
            Before::Review,
            true,
            true,
            true,
            After::Saved("localOnly", true),
        ),
        (
            Before::Review,
            false,
            false,
            true,
            After::Saved("localOnly", true),
        ),
        (
            Before::Review,
            false,
            true,
            false,
            After::Saved("localOnly", false),
        ),
        (Before::Paused, false, true, true, After::Refused),
        (Before::Running, false, true, true, After::Refused),
        (Before::NoSets, false, true, true, After::Dropped),
    ];
    for (before, other_account, can_upload, writable, want) in cases {
        let label =
            format!("{before:?} other={other_account} upload={can_upload} write={writable}");
        let (dir, engine) = match before {
            Before::Review => with_ended_lift(2),
            Before::NoSets => with_ended_lift(0),
            Before::Paused => {
                let (dir, engine) = with_live_lift();
                engine.watch_join(T0).unwrap();
                engine
                    .watch_message_at(&event(1, 1, T0 + 60, 0, "end"), T0 + 60)
                    .unwrap();
                engine
                    .watch_message_at(&event(2, 1, T0 + 90, 0, "pause"), T0 + 90)
                    .unwrap();
                (dir, engine)
            }
            Before::Running => {
                let (dir, engine) = with_live_lift();
                engine
                    .edit_live_strength_session(
                        &LiveEdit::CompleteSet {
                            exercise: 0,
                            set: 0,
                            done: None,
                        },
                        T0 + 60,
                    )
                    .unwrap();
                (dir, engine)
            }
        };
        let files_root = if writable {
            dir.path().to_path_buf()
        } else {
            // A file where the directory should be, so nothing can be written under it.
            let blocked = dir.path().join("blocked");
            std::fs::write(&blocked, b"").unwrap();
            blocked
        };
        let context = SettleContext {
            files_root,
            library_account: Some("i100".to_string()),
            signed_in: Some(if other_account { "i200" } else { "i100" }.to_string()),
            can_upload,
            default_name: "Strength".to_string(),
        };

        let started = engine.start_live_strength_session_with(
            &crate::strength::live_edit::StartFrom::Blank,
            T0 + 900,
            &context,
        );

        let old = engine.get_strength_session("lift-1").unwrap().unwrap();
        let got = match old.kind {
            SessionKind::Live => {
                assert!(
                    matches!(started, Err(LiveError::LiveSessionExists)),
                    "{label}: {started:?}"
                );
                After::Refused
            }
            SessionKind::Finished => {
                let (fit_path, status) = recording_of(&engine, &old).expect("a recording row");
                let status = match status.as_str() {
                    "pending" => "pending",
                    "localOnly" => "localOnly",
                    other => panic!("{label}: upload state {other}"),
                };
                let file = dir.path().join(&fit_path).is_file();
                After::Saved(status, file)
            }
            SessionKind::Dropped => {
                assert_eq!(recording_of(&engine, &old), None, "{label}");
                After::Dropped
            }
            other => panic!("{label}: kind {other:?}"),
        };
        assert_eq!(got, want, "{label}");
        if want != After::Refused {
            let next = started.unwrap_or_else(|e| panic!("{label}: {e:?}"));
            assert_eq!(next.ended_at, None, "{label}");
            assert_eq!(engine.live_strength_session().unwrap().unwrap().id, next.id);
            if let After::Saved(..) = want {
                assert_eq!(
                    old.exercises[0].sets.iter().filter(|s| s.done).count(),
                    2,
                    "{label}"
                );
            }
        }
    }
}

/// A lift in hand and what the clock reads when the engine next looks at it.
#[derive(Debug, Clone, Copy, PartialEq)]
enum InHand {
    /// Two sets, then stopped on the watch at `T0 + 300`.
    Stopped,
    /// One set ticked on the phone at `T0 + 60`, then nothing.
    Forgotten,
    /// One set, then paused on the watch at `T0 + 90`, then nothing.
    Paused,
    /// Stopped on the watch with no set done.
    NoSets,
}

/// What the look found the lift as.
#[derive(Debug, PartialEq)]
enum Found {
    /// Still the live lift, running or ended.
    Waits { ended: bool },
    /// Saved, with its recording's upload state.
    Saved(String),
    /// Kept as dropped, with no recording.
    Dropped,
}

/// Scenario: a lift is left in hand, stopped, forgotten, paused on the watch or with no set,
/// with its review open or closed, and the engine looks at it as the clock moves on.
///
/// Expected behaviour: a stopped lift saves itself 3 h after its stop and not at 2 h 59. A lift
/// left running is ended at its last tick after 3 h, an assumed ending, and saves itself 6 h
/// after that tick. A pause the watch holds keeps the lift until 3 h of silence end it at the
/// pause, and it saves itself 6 h after the pause. An open review keeps every lift. A lift with no
/// set is dropped, never saved.
#[test]
fn a_lift_left_in_hand_saves_itself_on_time() {
    use crate::strength::recording::SettleContext;
    const H: i64 = 3_600;
    let cases = [
        (
            InHand::Stopped,
            T0 + 300 + 3 * H - 60,
            false,
            Found::Waits { ended: true },
        ),
        (
            InHand::Stopped,
            T0 + 300 + 3 * H,
            false,
            Found::Saved("pending".into()),
        ),
        (
            InHand::Stopped,
            T0 + 300 + 7 * H,
            true,
            Found::Waits { ended: true },
        ),
        (
            InHand::Forgotten,
            T0 + 60 + 3 * H - 1,
            false,
            Found::Waits { ended: false },
        ),
        (
            InHand::Forgotten,
            T0 + 60 + 3 * H,
            false,
            Found::Waits { ended: true },
        ),
        (
            InHand::Forgotten,
            T0 + 60 + 6 * H - 1,
            false,
            Found::Waits { ended: true },
        ),
        (
            InHand::Forgotten,
            T0 + 60 + 6 * H,
            false,
            Found::Saved("pending".into()),
        ),
        (
            InHand::Paused,
            T0 + 90 + 2 * H,
            false,
            Found::Waits { ended: true },
        ),
        (
            InHand::Paused,
            T0 + 90 + 6 * H - 1,
            false,
            Found::Waits { ended: true },
        ),
        (
            InHand::Paused,
            T0 + 90 + 6 * H,
            false,
            Found::Saved("pending".into()),
        ),
        (InHand::NoSets, T0 + 300 + 3 * H, false, Found::Dropped),
    ];
    for (in_hand, now, review_open, want) in cases {
        let label = format!("{in_hand:?} at +{} review={review_open}", now - T0);
        let (dir, engine) = match in_hand {
            InHand::Stopped => with_ended_lift(2),
            InHand::NoSets => with_ended_lift(0),
            InHand::Forgotten => {
                let (dir, engine) = with_live_lift();
                engine
                    .edit_live_strength_session(
                        &LiveEdit::CompleteSet {
                            exercise: 0,
                            set: 0,
                            done: None,
                        },
                        T0 + 60,
                    )
                    .unwrap();
                (dir, engine)
            }
            InHand::Paused => {
                let (dir, engine) = with_live_lift();
                engine.watch_join(T0).unwrap();
                engine
                    .watch_message_at(&event(1, 1, T0 + 60, 0, "end"), T0 + 60)
                    .unwrap();
                engine
                    .watch_message_at(&event(2, 1, T0 + 90, 0, "pause"), T0 + 90)
                    .unwrap();
                (dir, engine)
            }
        };
        if review_open {
            engine.set_lift_review_open(Some("lift-1".to_string()));
        }
        let context = SettleContext {
            files_root: dir.path().to_path_buf(),
            library_account: Some("i100".to_string()),
            signed_in: Some("i100".to_string()),
            can_upload: true,
            default_name: "Strength".to_string(),
        };

        engine.settle_due_lift(now, &context).unwrap();

        let lift = engine.get_strength_session("lift-1").unwrap().unwrap();
        let got = match lift.kind {
            SessionKind::Live => Found::Waits {
                ended: lift.ended_at.is_some(),
            },
            SessionKind::Finished => {
                let (fit_path, status) = recording_of(&engine, &lift).expect("a recording row");
                assert!(dir.path().join(fit_path).is_file(), "{label}");
                Found::Saved(status)
            }
            SessionKind::Dropped => {
                assert_eq!(recording_of(&engine, &lift), None, "{label}");
                Found::Dropped
            }
            other => panic!("{label}: kind {other:?}"),
        };
        assert_eq!(got, want, "{label}");
        if in_hand == InHand::Forgotten && got == (Found::Waits { ended: true }) {
            assert_eq!(
                lift.ended_at,
                Some(T0 + 60),
                "{label}: ended at its last tick"
            );
        }
    }
}

/// Scenario: a start saves the lift in review while its file cannot be written, and the app is
/// opened again with the documents directory writable.
///
/// Expected behaviour: the save keeps the row on the phone with no file. The next open writes the
/// file from the session and queues the row, once.
#[test]
fn a_lift_file_a_save_could_not_write_is_written_and_queued_at_the_next_open() {
    use crate::strength::recording::SettleContext;
    let (dir, engine) = with_ended_lift(2);
    let blocked = dir.path().join("blocked");
    std::fs::write(&blocked, b"").unwrap();
    let context = |files_root: std::path::PathBuf| SettleContext {
        files_root,
        library_account: Some("i100".to_string()),
        signed_in: Some("i100".to_string()),
        can_upload: true,
        default_name: "Strength".to_string(),
    };
    engine
        .start_live_strength_session_with(
            &crate::strength::live_edit::StartFrom::Blank,
            T0 + 900,
            &context(blocked),
        )
        .unwrap();
    let saved = engine.get_strength_session("lift-1").unwrap().unwrap();
    let (fit_path, status) = recording_of(&engine, &saved).expect("a recording row");
    assert_eq!(status, "localOnly");
    assert!(!dir.path().join(&fit_path).exists());

    let writable = context(dir.path().to_path_buf());
    assert_eq!(
        engine.write_owed_lift_files(&writable, T0 + 1_000).unwrap(),
        1
    );

    assert!(dir.path().join(&fit_path).is_file());
    assert_eq!(recording_of(&engine, &saved).unwrap().1, "pending");
    assert_eq!(
        engine.write_owed_lift_files(&writable, T0 + 1_100).unwrap(),
        0
    );
}

/// Scenario: a restore brings an ended lift with two sets while another lift is in hand, so the
/// library holds two live lifts and the phone shows only the newer.
///
/// Expected behaviour: the engine's next look saves the restored lift with its sets and leaves
/// the one in hand running.
#[test]
fn a_restore_that_brings_a_second_ended_lift_saves_it() {
    use crate::strength::recording::SettleContext;
    let (dir, engine) = with_ended_lift(2);
    let mut restored = engine.get_strength_session("lift-1").unwrap().unwrap();
    restored.id = "lift-restored".to_string();
    restored.created_at = T0 - 86_400;
    engine.save_strength_session(&restored).unwrap();
    let mut in_hand = engine.get_strength_session("lift-1").unwrap().unwrap();
    in_hand.ended_at = None;
    engine.save_strength_session(&in_hand).unwrap();
    let context = SettleContext {
        files_root: dir.path().to_path_buf(),
        library_account: Some("i100".to_string()),
        signed_in: Some("i100".to_string()),
        can_upload: true,
        default_name: "Strength".to_string(),
    };

    engine.settle_due_lift(T0 + 400, &context).unwrap();

    let saved = engine
        .get_strength_session("lift-restored")
        .unwrap()
        .unwrap();
    assert_eq!(saved.kind, SessionKind::Finished);
    assert_eq!(saved.exercises[0].sets.iter().filter(|s| s.done).count(), 2);
    assert_eq!(recording_of(&engine, &saved).unwrap().1, "pending");
    let live = engine.live_strength_session().unwrap().unwrap();
    assert_eq!((live.id.as_str(), live.ended_at), ("lift-1", None));
}
