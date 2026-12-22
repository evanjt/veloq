use super::*;
use crate::persistence::exercise_usage::LastTimeSet;
use crate::persistence::strength_sessions::{
    SessionExercise, SessionGroup, SessionKind, SessionRest,
};

const T0: i64 = 1_800_000_000;
const ROW: (u16, u16) = (23, 2);
const BENCH: (u16, u16) = (0, 1);

fn planned(reps: u32, kg: f64) -> SessionSet {
    SessionSet {
        reps: Some(reps),
        weight_kg: Some(kg),
        planned_reps: Some(reps),
        planned_weight_kg: Some(kg),
        ..SessionSet::default()
    }
}

fn exercise(lift: (u16, u16), sets: Vec<SessionSet>, rest: u32) -> SessionExercise {
    SessionExercise {
        exercise_category: lift.0,
        exercise_name: Some(lift.1),
        rest_secs: Some(rest),
        sets,
        ..SessionExercise::default()
    }
}

fn live(exercises: Vec<SessionExercise>) -> StrengthSession {
    let mut session = StrengthSession {
        id: "lift-1".to_string(),
        kind: SessionKind::Live,
        name: None,
        activity_key: None,
        intervals_id: None,
        started_at: None,
        ended_at: None,
        last_used_at: None,
        created_at: T0,
        exercises,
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
    session
}

fn three_sets() -> StrengthSession {
    live(vec![exercise(ROW, vec![planned(8, 40.0); 3], 90)])
}

fn press(seq: u32, at: i64, set: u32, meaning: Meaning) -> WatchEvent {
    WatchEvent {
        session_id: "lift-1".to_string(),
        seq,
        at,
        exercise: 0,
        set,
        meaning,
        heart_rate: Some(120),
        place: 0,
        reps: None,
    }
}

fn at_seq(last_seq: u32) -> LinkState {
    LinkState {
        last_seq,
        ..LinkState::default()
    }
}

/// Apply events in turn from the session's first event, answering the last
/// applied and each event's outcome.
fn run(session: &mut StrengthSession, events: &[WatchEvent]) -> (u32, Vec<Applied>) {
    let mut last = 0;
    let mut outcomes = Vec::new();
    for event in events {
        let applied = apply_event(session, &mut at_seq(last), event);
        if applied.taken {
            last = event.seq;
        }
        outcomes.push(applied);
    }
    (last, outcomes)
}

type DoneSet = (u32, Option<u32>, Option<f64>, Option<i64>);

fn done(session: &StrengthSession) -> Vec<DoneSet> {
    session.exercises[0]
        .sets
        .iter()
        .enumerate()
        .filter(|(_, set)| set.done)
        .map(|(i, set)| (i as u32, set.reps, set.weight_kg, set.done_at))
        .collect()
}

/// Scenario: a three-set row followed on a watch. Its plan goes out, then the
/// watch ends the first set, starts the second, ends it, and sends its first
/// event again because the acknowledgement was lost.
///
/// Expected behaviour: two sets are done with their planned reps and weight
/// at the watch's press times, one rest is kept for the time between, the
/// second set's rest runs, and the repeat changes nothing but is acknowledged.
#[test]
fn presses_from_a_plan_tick_sets_once_and_keep_the_rest_between() {
    let mut session = three_sets();
    let plan = plan_sets(&session, WeightUnit::Kilogram, &[None]);
    assert_eq!(
        plan.iter()
            .map(|s| (s.set, s.place, s.of))
            .collect::<Vec<_>>(),
        vec![(0, 1, 3), (1, 2, 3), (2, 3, 3)]
    );
    let events = [
        press(1, T0 + 40, 0, Meaning::SetEnd),
        press(2, T0 + 130, 1, Meaning::SetStart),
        press(3, T0 + 175, 1, Meaning::SetEnd),
    ];
    let (last, outcomes) = run(&mut session, &events);
    assert_eq!(last, 3);
    assert!(outcomes.iter().all(|o| o.taken && o.changed));

    let before = session.clone();
    let repeat = apply_event(&mut session, &mut at_seq(last), &events[0]);

    assert_eq!(
        repeat,
        Applied {
            ack: 3,
            taken: false,
            changed: false
        }
    );
    assert_eq!(session, before);
    assert_eq!(
        done(&session),
        vec![
            (0, Some(8), Some(40.0), Some(T0 + 40)),
            (1, Some(8), Some(40.0), Some(T0 + 175)),
        ]
    );
    assert_eq!(
        session.rests,
        vec![SessionRest {
            started_at: Some(T0 + 40),
            duration_secs: Some(90.0),
        }]
    );
    assert_eq!(session.rest_started_at, Some(T0 + 175));
    assert_eq!(session.started_at, Some(T0 + 40));
    assert_eq!(
        (session.current_exercise, session.current_set),
        (Some(0), Some(2))
    );
}

/// Scenario: the athlete ticks the first set on the phone, then presses LAP
/// on the watch for the same set a moment later.
///
/// Expected behaviour: the set keeps the phone's tick, and the watch's event
/// is taken and acknowledged without changing anything.
#[test]
fn a_set_ticked_on_the_phone_first_is_not_ticked_again() {
    let mut session = three_sets();
    session.complete_set(0, 0, Some(7), T0 + 30).unwrap();
    let before = session.clone();

    let applied = apply_event(
        &mut session,
        &mut at_seq(0),
        &press(1, T0 + 32, 0, Meaning::SetEnd),
    );

    assert_eq!(
        applied,
        Applied {
            ack: 1,
            taken: true,
            changed: false
        }
    );
    assert_eq!(session, before);
    assert_eq!(
        done(&session),
        vec![(0, Some(7), Some(40.0), Some(T0 + 30))]
    );
}

/// Scenario: events that must not move the session: one of an earlier
/// session, one that arrives after a gap, and one after the workout stopped.
///
/// Expected behaviour: none changes the session. The other session's event
/// is acknowledged by its own number, the one after a gap by the last taken,
/// so the watch sends the missing one again, and the one after the stop is
/// taken.
#[test]
fn events_out_of_turn_change_nothing() {
    let mut session = three_sets();
    let before = session.clone();

    let other = WatchEvent {
        session_id: "lift-0".to_string(),
        ..press(7, T0 + 10, 0, Meaning::SetEnd)
    };
    assert_eq!(
        apply_event(&mut session, &mut at_seq(0), &other),
        Applied {
            ack: 7,
            taken: false,
            changed: false
        }
    );
    assert_eq!(
        apply_event(
            &mut session,
            &mut at_seq(0),
            &press(2, T0 + 10, 0, Meaning::SetEnd)
        ),
        Applied {
            ack: 0,
            taken: false,
            changed: false
        }
    );
    assert_eq!(session, before);

    let (last, _) = run(&mut session, &[press(1, T0 + 20, 0, Meaning::Stop)]);
    assert_eq!(session.ended_at, Some(T0 + 20));
    let stopped = session.clone();
    let late = apply_event(
        &mut session,
        &mut at_seq(last),
        &press(2, T0 + 30, 0, Meaning::SetEnd),
    );
    assert!(late.taken && !late.changed);
    assert_eq!(session, stopped);
}

/// Scenario: the watch ends a set by mistake and takes it back, starts the
/// next set too soon and takes that back, then repeats both steps.
///
/// Expected behaviour: each undo returns the session to the step before, the
/// rest a taken-back start ended runs again from its own start, and the
/// repeats leave the set done at the repeat's time with one rest kept.
#[test]
fn a_correction_undoes_or_repeats_one_step() {
    let mut session = three_sets();
    let (last, _) = run(
        &mut session,
        &[
            press(1, T0 + 10, 0, Meaning::SetEnd),
            press(2, T0 + 12, 0, Meaning::UndoSetEnd),
        ],
    );
    assert_eq!(done(&session), vec![]);
    assert_eq!(session.rest_started_at, None);
    assert!(session.rests.is_empty());

    let step = |session: &mut StrengthSession, seq, at, set, meaning| {
        let applied = apply_event(session, &mut at_seq(seq - 1), &press(seq, at, set, meaning));
        assert!(applied.taken && applied.changed, "{meaning:?} at {seq}");
    };
    assert_eq!(last, 2);
    step(&mut session, 3, T0 + 40, 0, Meaning::SetEnd);
    step(&mut session, 4, T0 + 50, 1, Meaning::SetStart);
    assert_eq!(session.rests.len(), 1);
    step(&mut session, 5, T0 + 52, 1, Meaning::UndoSetStart);
    assert!(session.rests.is_empty());
    assert_eq!(session.rest_started_at, Some(T0 + 40));
    step(&mut session, 6, T0 + 130, 1, Meaning::SetStart);

    assert_eq!(
        done(&session),
        vec![(0, Some(8), Some(40.0), Some(T0 + 40))]
    );
    assert_eq!(
        session.rests,
        vec![SessionRest {
            started_at: Some(T0 + 40),
            duration_secs: Some(90.0),
        }]
    );
    assert_eq!(session.rest_started_at, None);
}

/// Scenario: a superset of rows and bench, two rounds, with a rest after each
/// round, and history for the row.
///
/// Expected behaviour: the plan walks the rounds in turn, rests only after a
/// round, names each set's place in its exercise and what was done on the
/// matching set last time, and leaves last time out where there is none.
#[test]
fn the_plan_walks_a_superset_with_its_places_and_last_time() {
    let mut session = live(vec![
        exercise(ROW, vec![planned(8, 31.0), planned(8, 31.0)], 0),
        exercise(BENCH, vec![planned(10, 42.0), planned(10, 42.0)], 0),
    ]);
    session.exercises[0].group_no = Some(1);
    session.exercises[1].group_no = Some(1);
    session.groups = vec![SessionGroup {
        group_no: 1,
        rest_secs: Some(120),
    }];
    let row_last = LastTime {
        days_ago: 4,
        sets: vec![
            LastTimeSet {
                reps: Some(8),
                weight_kg: Some(28.5),
                duration_secs: None,
            },
            LastTimeSet {
                reps: Some(7),
                weight_kg: Some(28.5),
                duration_secs: None,
            },
        ],
    };

    let plan = plan_sets(&session, WeightUnit::Kilogram, &[Some(row_last), None]);

    let read: Vec<_> = plan
        .iter()
        .map(|s| {
            (
                s.exercise,
                s.set,
                s.target.as_str(),
                s.rest_secs,
                s.place,
                s.of,
                s.last.as_deref(),
            )
        })
        .collect();
    assert_eq!(
        read,
        vec![
            (0, 0, "8 × 31 kg", 0, 1, 2, Some("8 × 28.5 kg")),
            (1, 0, "10 × 42 kg", 120, 1, 2, None),
            (0, 1, "8 × 31 kg", 0, 2, 2, Some("7 × 28.5 kg")),
            (1, 1, "10 × 42 kg", 0, 2, 2, None),
        ]
    );
}

/// Scenario: a workout too long for one message.
///
/// Expected behaviour: it goes in parts that share one time and count, each
/// within the size a data field takes, and together they hold every set in
/// order.
#[test]
fn a_long_plan_goes_in_parts_that_rebuild_it_whole() {
    let session = live(vec![exercise(ROW, vec![planned(8, 31.0); 40], 60)]);
    let plan = plan_sets(&session, WeightUnit::Kilogram, &[None]);

    let link = LinkState {
        plan: plan_wire(&plan),
        ..LinkState::default()
    };
    let messages = plan_messages("lift-1", T0, &link);

    assert!(messages.len() > 1);
    let mut addresses = Vec::new();
    for (part, message) in messages.iter().enumerate() {
        assert_eq!(message["k"], "plan");
        assert_eq!(message["part"], part);
        assert_eq!(message["parts"], messages.len());
        assert_eq!(message["at"], T0);
        assert!(message["sets"].to_string().len() <= PART_BYTES + 2);
        for set in message["sets"].as_array().unwrap() {
            addresses.push((set[0].as_u64().unwrap(), set[1].as_u64().unwrap()));
        }
    }
    assert_eq!(addresses, (0..40).map(|s| (0, s)).collect::<Vec<_>>());
}

/// Scenario: messages as the phone hands them over from the watch.
///
/// Expected behaviour: an event reads whole, a heart rate of 0 is none, whole
/// numbers sent as decimals read as the same numbers, a message of another
/// kind or version is no event, and an event missing a field or with a
/// fractional count is refused.
#[test]
fn a_message_reads_as_an_event_or_none() {
    let event = read_message(
        r#"{"k":"ev","v":1,"id":"lift-1","q":4,"t":1800000040,"e":0,"s":2,"m":"undoStart","hr":0}"#,
    )
    .unwrap()
    .unwrap();
    assert_eq!(
        event,
        WatchEvent {
            session_id: "lift-1".to_string(),
            seq: 4,
            at: 1_800_000_040,
            exercise: 0,
            set: 2,
            meaning: Meaning::UndoSetStart,
            heart_rate: None,
            place: 0,
            reps: None,
        }
    );
    let decimals = read_message(
        r#"{"k":"ev","v":1.0,"id":"lift-1","q":4.0,"t":1800000040.0,"e":0.0,"s":2.0,"m":"reps","n":6.0,"hr":131.5,"p":2.0}"#,
    )
    .unwrap()
    .unwrap();
    assert_eq!(
        (
            decimals.seq,
            decimals.at,
            decimals.set,
            decimals.reps,
            decimals.heart_rate,
            decimals.place
        ),
        (4, 1_800_000_040, 2, Some(6), Some(132), 2)
    );
    assert!(
        read_message(r#"{"k":"ev","v":1,"id":"lift-1","q":4.5,"t":1,"e":0,"s":2,"m":"end"}"#)
            .is_err()
    );
    assert_eq!(read_message(r#"{"k":"pong","n":3}"#).unwrap(), None);
    assert_eq!(
        read_message(r#"{"k":"ev","v":2,"id":"lift-1","q":1}"#).unwrap(),
        None
    );
    assert!(read_message(r#"{"k":"ev","v":1,"id":"lift-1","q":1,"t":1}"#).is_err());
    assert!(read_message("not json").is_err());
}

/// Scenario: the watch ends the first set twice by a double press, so it sits
/// on the rest after the second set. Touch is off, so the athlete reopens the
/// second set on the phone, which moves the place. The watch had already
/// queued its start of the third set, made before it heard of the move.
///
/// Expected behaviour: the place message names the second set with no rest,
/// and the queued event is taken and changes nothing. An event the watch
/// makes after taking the place applies.
#[test]
fn an_event_made_before_the_phones_move_is_stale() {
    let mut session = three_sets();
    let (last, _) = run(
        &mut session,
        &[
            press(1, T0 + 40, 0, Meaning::SetEnd),
            press(2, T0 + 100, 1, Meaning::SetStart),
            press(3, T0 + 101, 1, Meaning::SetEnd),
        ],
    );
    let before_move = place_of(&session);
    session.reopen_set(0, 1).unwrap();
    assert_ne!(place_of(&session), before_move);
    let mut link = LinkState {
        last_seq: last,
        place_no: 1,
        ..LinkState::default()
    };
    let place = place_message(&session, &link, T0 + 105);
    assert_eq!(
        (
            &place["k"],
            &place["e"],
            &place["s"],
            &place["rest"],
            &place["p"]
        ),
        (&json!("place"), &json!(0), &json!(1), &json!(0), &json!(1))
    );

    let moved = session.clone();
    let stale = apply_event(
        &mut session,
        &mut link,
        &press(4, T0 + 104, 2, Meaning::SetStart),
    );
    assert_eq!(
        stale,
        Applied {
            ack: 4,
            taken: true,
            changed: false
        }
    );
    assert_eq!(session, moved);

    let fresh = WatchEvent {
        place: 1,
        ..press(5, T0 + 160, 1, Meaning::SetEnd)
    };
    assert!(apply_event(&mut session, &mut link, &fresh).changed);
    assert_eq!(
        done(&session)
            .iter()
            .map(|(set, .., at)| (*set, *at))
            .collect::<Vec<_>>(),
        vec![(0, Some(T0 + 40)), (1, Some(T0 + 160))]
    );
}

fn kinds(messages: &[Value]) -> Vec<&str> {
    messages.iter().map(|m| m["k"].as_str().unwrap()).collect()
}

/// Scenario: a watch joins a three-set row, then the athlete works the lift
/// from the phone: ticks the first set, lengthens the rest, lowers the reps of
/// the last set, and makes an edit that moves nothing.
///
/// Expected behaviour: the join owes the plan and its place. The tick and the
/// longer rest each owe a place with the rest left, the lower reps owe a new
/// plan with a higher revision, and the edit that moves nothing owes nothing.
/// Each move raises the place number.
#[test]
fn the_phones_changes_reach_the_watch_as_places_and_new_plans() {
    let mut session = three_sets();
    let mut link = LinkState::default();
    let plan = |session: &StrengthSession| plan_sets(session, WeightUnit::Kilogram, &[None]);

    link.joined(&session, &plan(&session));
    let joined = link.take_owed(&session, T0);
    assert_eq!(kinds(&joined), vec!["plan", "place"]);
    assert_eq!((&joined[0]["rev"], &joined[1]["p"]), (&json!(1), &json!(1)));
    assert_eq!((&joined[1]["e"], &joined[1]["s"]), (&json!(0), &json!(0)));

    session.complete_set(0, 0, None, T0 + 40).unwrap();
    link.phone_changed(&session, &plan(&session));
    let ticked = link.take_owed(&session, T0 + 50);
    assert_eq!(kinds(&ticked), vec!["place"]);
    assert_eq!(
        (
            &ticked[0]["s"],
            &ticked[0]["rest"],
            &ticked[0]["r"],
            &ticked[0]["left"]
        ),
        (&json!(1), &json!(1), &json!(90), &json!(80))
    );

    session.adjust_rest(1);
    link.phone_changed(&session, &plan(&session));
    let longer = link.take_owed(&session, T0 + 50);
    assert_eq!(kinds(&longer), vec!["place"]);
    assert!(longer[0]["r"].as_u64().unwrap() > 90);

    session.set_reps(0, 2, Some(6)).unwrap();
    link.phone_changed(&session, &plan(&session));
    let replanned = link.take_owed(&session, T0 + 60);
    assert_eq!(kinds(&replanned), vec!["plan", "place"]);
    assert_eq!(replanned[0]["rev"], json!(2));
    assert_eq!(replanned[0]["sets"][1][4], json!("6 × 40 kg"));
    assert_eq!(replanned[1]["p"], json!(4));

    session.set_side(0, 0, None).unwrap();
    link.phone_changed(&session, &plan(&session));
    assert!(link.take_owed(&session, T0 + 70).is_empty());
    assert_eq!(link.place_no, 4);
}

/// Scenario: the watch corrects the count of a set it ended, and of a set
/// still to do.
///
/// Expected behaviour: the done set keeps the watch's count and the sets
/// below keep theirs. The set still to do is not changed.
#[test]
fn a_reps_event_corrects_a_done_set_only() {
    let mut session = three_sets();
    let (last, _) = run(&mut session, &[press(1, T0 + 40, 0, Meaning::SetEnd)]);
    let reps = |seq, set| WatchEvent {
        reps: Some(6),
        ..press(seq, T0 + 45, set, Meaning::Reps)
    };

    let corrected = apply_event(&mut session, &mut at_seq(last), &reps(2, 0));
    let early = apply_event(&mut session, &mut at_seq(2), &reps(3, 1));

    assert!(corrected.changed);
    assert!(early.taken && !early.changed);
    assert_eq!(
        session.exercises[0]
            .sets
            .iter()
            .map(|s| s.reps)
            .collect::<Vec<_>>(),
        vec![Some(6), Some(8), Some(8)]
    );
}

fn entry(kind: StartKind, id: &str, name: &str) -> StartEntry {
    StartEntry {
        kind,
        id: id.to_string(),
        name: name.to_string(),
        detail: "3 lifts".to_string(),
    }
}

#[test]
fn start_list_message_carries_each_entry_as_kind_id_name_detail() {
    let entries = vec![
        entry(StartKind::Blank, "", "Empty"),
        entry(StartKind::Workout, "w-1", "Pull day"),
        entry(StartKind::Activity, "a-9", "Row, Squat"),
    ];
    let message = start_list_message(&entries, T0);
    assert_eq!(message["k"], "starts");
    assert_eq!(message["v"], 1);
    assert_eq!(message["at"], T0);
    assert_eq!(
        message["entries"],
        json!([
            ["blank", "", "Empty", "3 lifts"],
            ["workout", "w-1", "Pull day", "3 lifts"],
            ["activity", "a-9", "Row, Squat", "3 lifts"],
        ])
    );
}

#[test]
fn start_list_message_stays_within_a_part_and_keeps_the_leading_entries() {
    let entries: Vec<StartEntry> = (0..80)
        .map(|n| entry(StartKind::Workout, &format!("w-{n}"), "A long workout name"))
        .collect();
    let message = start_list_message(&entries, T0);
    assert!(message.to_string().len() <= PART_BYTES + 64);
    let kept = message["entries"].as_array().unwrap();
    assert!(!kept.is_empty() && kept.len() < entries.len());
    assert_eq!(kept[0][1], "w-0");
}

#[test]
fn read_start_choice_reads_the_kind_and_id() {
    let text = r#"{"k":"begin","v":1,"c":"workout","i":"w-1"}"#;
    assert_eq!(
        read_start(text).unwrap(),
        Some(StartChoice {
            kind: StartKind::Workout,
            id: "w-1".to_string()
        })
    );
    let blank = r#"{"k":"begin","v":1,"c":"blank"}"#;
    assert_eq!(
        read_start(blank).unwrap(),
        Some(StartChoice {
            kind: StartKind::Blank,
            id: String::new()
        })
    );
}

#[test]
fn read_start_leaves_other_messages_and_versions_alone() {
    assert_eq!(read_start(r#"{"k":"ev","v":1}"#).unwrap(), None);
    assert_eq!(
        read_start(r#"{"k":"begin","v":2,"c":"blank"}"#).unwrap(),
        None
    );
}

#[test]
fn read_start_refuses_a_choice_with_no_known_kind_or_a_missing_id() {
    assert!(read_start(r#"{"k":"begin","v":1,"c":"nope"}"#).is_err());
    assert!(read_start(r#"{"k":"begin","v":1,"c":"workout"}"#).is_err());
}

#[test]
fn read_message_leaves_a_start_choice_to_read_start() {
    assert_eq!(
        read_message(r#"{"k":"begin","v":1,"c":"blank"}"#).unwrap(),
        None
    );
}

/// An active set of a watch's file, started `start` seconds after `T0` and
/// lasting `secs`, with the reps and weight the watch guessed.
fn file_set(order: u32, start: i64, secs: f64) -> FitExerciseSet {
    FitExerciseSet {
        set_order: order,
        exercise_category: 99,
        exercise_name: None,
        set_type: crate::fit::STORED_ACTIVE,
        repetitions: Some(15),
        weight_kg: Some(99.0),
        duration_secs: Some(secs),
        start_time: Some(T0 + start),
        corrected_from: None,
    }
}

fn filled(session: &StrengthSession) -> Vec<(u32, u32, Option<i64>, bool)> {
    session
        .exercises
        .iter()
        .enumerate()
        .flat_map(|(e, exercise)| {
            exercise
                .sets
                .iter()
                .enumerate()
                .filter(|(_, s)| s.done)
                .map(move |(i, s)| (e as u32, i as u32, s.done_at, s.from_watch_file))
        })
        .collect()
}

/// Scenario: a superset of two exercises, two rounds, done on the watch while
/// the phone heard the first round's row only.
///
/// Expected behaviour: the file's sets fill in the order the watch walks the
/// superset, row and bench in turn, so the first bench set takes the file's
/// second set and the second row set its third. The row set the phone holds
/// keeps its own time.
#[test]
fn a_watch_file_fills_a_superset_in_the_order_the_watch_walks_it() {
    let mut session = live(vec![
        exercise(ROW, vec![planned(8, 31.0), planned(8, 31.0)], 0),
        exercise(BENCH, vec![planned(10, 42.0), planned(10, 42.0)], 0),
    ]);
    session.exercises[0].group_no = Some(1);
    session.exercises[1].group_no = Some(1);
    session.complete_set(0, 0, None, T0 + 31).unwrap();
    let file: Vec<_> = (0..4)
        .map(|i| file_set(i, 100 * i64::from(i), 30.0))
        .collect();

    let count = fill_from_watch_file(&mut session, &file);

    assert_eq!(count, 3);
    assert_eq!(
        filled(&session),
        vec![
            (0, 0, Some(T0 + 31), false),
            (0, 1, Some(T0 + 230), true),
            (1, 0, Some(T0 + 130), true),
            (1, 1, Some(T0 + 330), true),
        ]
    );
    assert_eq!(session.exercises[1].sets[0].reps, Some(10));
    assert_eq!(session.exercises[1].sets[0].weight_kg, Some(42.0));
}

/// Scenario: the watch's file holds more active sets than the plan, as when
/// the athlete pressed the lap button once too often.
///
/// Expected behaviour: the plan's sets are filled in order and the extra file
/// set is dropped. A second fill from the same file fills nothing.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_watch_file_with_more_sets_than_the_plan_fills_the_plan_and_stops() {
    let mut session = three_sets();
    let file: Vec<_> = (0..4)
        .map(|i| file_set(i, 100 * i64::from(i), 30.0))
        .collect();

    assert_eq!(fill_from_watch_file(&mut session, &file), 3);
    assert_eq!(
        filled(&session),
        vec![
            (0, 0, Some(T0 + 30), true),
            (0, 1, Some(T0 + 130), true),
            (0, 2, Some(T0 + 230), true),
        ]
    );
    assert_eq!(fill_from_watch_file(&mut session, &file), 0);
}

/// Scenario: the watch's file holds no active set, or one with no start.
///
/// Expected behaviour: nothing is filled, and the set with no start keeps its
/// place so the next file set still fills the next plan set.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_watch_file_set_with_no_time_fills_nothing_and_keeps_its_place() {
    let mut session = three_sets();
    assert_eq!(fill_from_watch_file(&mut session, &[]), 0);

    let mut untimed = file_set(0, 0, 30.0);
    untimed.start_time = None;
    let count = fill_from_watch_file(&mut session, &[untimed, file_set(1, 100, 30.0)]);

    assert_eq!(count, 1);
    assert_eq!(filled(&session), vec![(0, 1, Some(T0 + 130), true)]);
}
