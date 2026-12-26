use super::*;
use crate::persistence::exercise_usage::LastTimeSet;
use crate::persistence::strength_sessions::{
    SessionExercise, SessionGroup, SessionKind, SessionRest,
};
use crate::strength::loading::{Bar, BarKind, PlateStock};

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
        paired_event_id: None,
        line_id: None,
        heart_rate: Vec::new(),
        notes: Vec::new(),
        next_set_key: 0,
    };
    session.key_sets();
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
        weight_kg: None,
        src: None,
        activity: None,
        oldest: None,
        key: None,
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

/// Scenario: a row of two warm-ups then three working sets goes to a watch.
///
/// Expected behaviour: a working set's place and total count working sets only, as the
/// phone's own row numbers it, and a warm-up holds its place among the warm-ups.
#[test]
fn a_plan_numbers_working_sets_without_the_warm_ups() {
    let mut session = three_sets();
    let mut sets = vec![planned(8, 20.0); 2];
    sets.extend(session.exercises[0].sets.clone());
    session.exercises[0].sets = sets;
    session.exercises[0].sets[0].warm_up = true;
    session.exercises[0].sets[1].warm_up = true;
    session.current_set = Some(0);
    let plan = plan_sets(
        &session,
        WeightUnit::Kilogram,
        &[None],
        &EquipmentSetup::default(),
    );
    assert_eq!(
        plan.iter()
            .map(|s| (s.set, s.place, s.of))
            .collect::<Vec<_>>(),
        vec![(0, 1, 2), (1, 2, 2), (2, 1, 3), (3, 2, 3), (4, 3, 3)]
    );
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
    let plan = plan_sets(
        &session,
        WeightUnit::Kilogram,
        &[None],
        &EquipmentSetup::default(),
    );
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
/// session, one that arrives after a gap, and a second stop after the workout
/// stopped.
///
/// Expected behaviour: none changes the session. The other session's event
/// is acknowledged by its own number, the one after a gap by the last taken,
/// so the watch sends the missing one again, and the stop after the stop is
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
        &press(2, T0 + 30, 0, Meaning::Stop),
    );
    assert!(late.taken && !late.changed);
    assert_eq!(session, stopped);
}

/// Scenario: the watch's timer is stopped and the field is closed before its
/// stop is sent.
///
/// Expected behaviour: the pause ends the lift at the press, silence after it
/// leaves it there, a resume carries on, and a stop meant for an older session
/// changes nothing in the live one.
#[test]
fn a_pause_holds_the_lift_and_a_resume_carries_on() {
    let mut session = three_sets();
    let mut link = at_seq(0);
    for event in [
        press(1, T0 + 10, 0, Meaning::SetEnd),
        press(2, T0 + 30, 1, Meaning::Pause),
    ] {
        apply_event(&mut session, &mut link, &event);
    }
    assert_eq!(session.ended_at, Some(T0 + 30));

    let resumed = apply_event(
        &mut session,
        &mut link,
        &press(3, T0 + 90, 1, Meaning::Resume),
    );
    assert!(resumed.taken && resumed.changed);
    assert_eq!(session.ended_at, None);

    let (last, _) = run(&mut session, &[press(1, T0 + 100, 0, Meaning::Pause)]);
    let held = session.clone();
    let older = WatchEvent {
        session_id: "lift-0".to_string(),
        ..press(9, T0 + 200, 0, Meaning::Stop)
    };
    let outcome = apply_event(&mut session, &mut at_seq(last), &older);
    assert!(!outcome.changed);
    assert_eq!(session, held);
}

/// Scenario: a lift started empty, with no exercises, and the watch's timer
/// is paused, resumed and stopped.
///
/// Expected behaviour: each is taken and changes the lift as it would with
/// sets, since none of them names a set.
#[test]
fn a_lift_with_no_exercises_still_pauses_resumes_and_stops() {
    let mut session = live(Vec::new());
    let mut link = at_seq(0);
    let paused = apply_event(
        &mut session,
        &mut link,
        &press(1, T0 + 10, 0, Meaning::Pause),
    );
    assert!(paused.taken && paused.changed);
    assert_eq!(session.ended_at, Some(T0 + 10));
    let resumed = apply_event(
        &mut session,
        &mut link,
        &press(2, T0 + 20, 0, Meaning::Resume),
    );
    assert!(resumed.taken && resumed.changed);
    assert_eq!(session.ended_at, None);
    let stopped = apply_event(
        &mut session,
        &mut link,
        &press(3, T0 + 30, 0, Meaning::Stop),
    );
    assert!(stopped.taken && stopped.changed);
    assert_eq!(session.ended_at, Some(T0 + 30));
    let set_end = apply_event(
        &mut session,
        &mut link,
        &press(4, T0 + 40, 0, Meaning::SetEnd),
    );
    assert!(set_end.taken && !set_end.changed);
}

/// Scenario: the watch's timer is paused mid-lift, then goes quiet.
///
/// Expected behaviour: the pause reads as paused with its own time and no
/// finish offer, silence of a few minutes after it turns the offer on, a
/// resume clears both, and a stop is a finished lift and not a paused one.
#[test]
fn a_pause_reads_as_paused_and_silence_offers_the_finish_at_its_time() {
    let mut session = three_sets();
    let mut link = at_seq(0);
    assert_eq!(link.pause(&session, T0), None);

    apply_event(
        &mut session,
        &mut link,
        &press(1, T0 + 30, 0, Meaning::Pause),
    );
    let soon = T0 + 30 + PAUSE_SILENCE_SECS - 1;
    assert_eq!(
        link.pause(&session, soon),
        Some(WatchPause {
            at: T0 + 30,
            offer: false
        })
    );
    assert_eq!(
        link.pause(&session, T0 + 30 + PAUSE_SILENCE_SECS),
        Some(WatchPause {
            at: T0 + 30,
            offer: true
        })
    );

    apply_event(
        &mut session,
        &mut link,
        &press(2, T0 + 90, 0, Meaning::Resume),
    );
    assert_eq!(link.pause(&session, T0 + 10_000), None);

    apply_event(
        &mut session,
        &mut link,
        &press(3, T0 + 100, 0, Meaning::Stop),
    );
    assert_eq!(session.ended_at, Some(T0 + 100));
    assert_eq!(link.pause(&session, T0 + 10_000), None);
}

/// A pause the phone undid by resuming the lift is no longer a pause.
#[test]
fn a_pause_the_phone_resumed_is_not_paused() {
    let mut session = three_sets();
    let mut link = at_seq(0);
    apply_event(
        &mut session,
        &mut link,
        &press(1, T0 + 30, 0, Meaning::Pause),
    );
    session.resume();
    assert_eq!(link.pause(&session, T0 + 10_000), None);
}

/// The wire words for a pause and a resume read as events.
#[test]
fn pause_and_resume_words_read_as_events() {
    for (word, meaning) in [("pause", Meaning::Pause), ("resume", Meaning::Resume)] {
        let text = format!(
            r#"{{"k":"ev","v":1,"id":"lift-1","q":2,"t":1800000040,"e":0,"s":1,"m":"{word}"}}"#
        );
        assert_eq!(
            read_message(&text, WeightUnit::Kilogram)
                .unwrap()
                .unwrap()
                .meaning,
            meaning
        );
    }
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

    let plan = plan_sets(
        &session,
        WeightUnit::Kilogram,
        &[Some(row_last), None],
        &EquipmentSetup::default(),
    );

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
    let plan = plan_sets(
        &session,
        WeightUnit::Kilogram,
        &[None],
        &EquipmentSetup::default(),
    );

    let link = LinkState {
        plan: plan_wire(&plan),
        ..LinkState::default()
    };
    let messages = plan_messages("lift-1", T0, 0, &link);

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
        WeightUnit::Kilogram,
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
            weight_kg: None,
            src: None,
            activity: None,
            oldest: None,
            key: None,
        }
    );
    let decimals = read_message(
        r#"{"k":"ev","v":1.0,"id":"lift-1","q":4.0,"t":1800000040.0,"e":0.0,"s":2.0,"m":"reps","n":6.0,"hr":131.5,"p":2.0}"#,
        WeightUnit::Kilogram,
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
        read_message(
            r#"{"k":"ev","v":1,"id":"lift-1","q":4.5,"t":1,"e":0,"s":2,"m":"end"}"#,
            WeightUnit::Kilogram
        )
        .is_err()
    );
    assert_eq!(
        read_message(r#"{"k":"pong","n":3}"#, WeightUnit::Kilogram).unwrap(),
        None
    );
    assert_eq!(
        read_message(
            r#"{"k":"ev","v":2,"id":"lift-1","q":1}"#,
            WeightUnit::Kilogram
        )
        .unwrap(),
        None
    );
    assert!(
        read_message(
            r#"{"k":"ev","v":1,"id":"lift-1","t":1}"#,
            WeightUnit::Kilogram
        )
        .is_err()
    );
    assert!(read_message("not json", WeightUnit::Kilogram).is_err());
    for text in [
        r#"{"k":"ev","v":1,"id":"lift-1","q":2,"t":1,"e":0,"s":0,"m":"later"}"#,
        r#"{"k":"ev","v":1,"id":"lift-1","q":2,"t":1}"#,
        r#"{"k":"ev","v":1,"id":"lift-1","q":2,"t":1,"e":0,"s":0,"m":"reps"}"#,
        r#"{"k":"ev","v":1,"id":"lift-1","q":2,"e":0.5,"m":"end"}"#,
    ] {
        let event = read_message(text, WeightUnit::Kilogram).unwrap().unwrap();
        assert_eq!(
            (event.session_id.as_str(), event.seq, event.meaning),
            ("lift-1", 2, Meaning::Unknown),
            "{text}"
        );
    }
}

/// Scenario: a later field sends a press this engine has no meaning for
/// between two it reads.
///
/// Expected behaviour: the unknown press is taken in turn, changes nothing and
/// is acknowledged, so the press after it still applies.
#[test]
fn a_press_with_no_known_meaning_is_taken_in_turn() {
    let mut session = three_sets();
    let later = read_message(
        r#"{"k":"ev","v":1,"id":"lift-1","q":2,"t":1800000050,"e":0,"s":0,"m":"later"}"#,
        WeightUnit::Kilogram,
    )
    .unwrap()
    .unwrap();
    let (last, _) = run(&mut session, &[press(1, T0 + 40, 0, Meaning::SetEnd)]);
    let mut link = LinkState {
        last_seq: last,
        ..LinkState::default()
    };
    let before = session.clone();
    let taken = apply_event(&mut session, &mut link, &later);
    assert_eq!((taken.ack, taken.taken, taken.changed), (2, true, false));
    assert_eq!(session, before);
    let next = apply_event(
        &mut session,
        &mut link,
        &press(3, T0 + 60, 1, Meaning::SetEnd),
    );
    assert_eq!((next.ack, next.changed), (3, true));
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
        moved_no: 1,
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

/// Scenario: a plan holds a set of 8 reps, a 60 second hold and a set of a
/// weight alone.
///
/// Expected behaviour: each row carries its count and whether it is seconds,
/// so the watch reads neither out of the target text: 8 reps, 60 seconds, and
/// none for the weight.
#[test]
fn a_plan_row_carries_its_count_and_whether_it_is_seconds() {
    let hold = SessionSet {
        duration_secs: Some(60.0),
        ..SessionSet::default()
    };
    let weight = SessionSet {
        weight_kg: Some(31.0),
        ..SessionSet::default()
    };
    let session = live(vec![exercise(
        ROW,
        vec![planned(8, 31.0), hold, weight],
        60,
    )]);

    let plan = plan_sets(
        &session,
        WeightUnit::Kilogram,
        &[None],
        &EquipmentSetup::default(),
    );
    let wire = plan_wire(&plan);

    let counts: Vec<(u64, u64)> = wire
        .iter()
        .map(|row| (row[10].as_u64().unwrap(), row[11].as_u64().unwrap()))
        .collect();
    assert_eq!(counts, vec![(8, 0), (60, 1), (0, 0)]);
}

/// Scenario: a watch joins a lift of three sets after the athlete did one on
/// the phone.
///
/// Expected behaviour: the plan lists the two sets left and says one is done
/// outside it, so the watch can count three.
#[test]
fn a_plan_says_how_many_sets_are_done_outside_it() {
    let mut session = three_sets();
    session.complete_set(0, 0, None, T0 + 40).unwrap();
    let mut link = LinkState::default();
    let plan = plan_sets(
        &session,
        WeightUnit::Kilogram,
        &[None],
        &EquipmentSetup::default(),
    );
    link.joined(&session, &plan);

    let owed = link.take_owed(&session, T0 + 50);

    assert_eq!(owed[0]["k"], "plan");
    assert_eq!(owed[0]["sets"].as_array().unwrap().len(), 2);
    assert_eq!(owed[0]["done"], 1);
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
    let plan = |session: &StrengthSession| {
        plan_sets(
            session,
            WeightUnit::Kilogram,
            &[None],
            &EquipmentSetup::default(),
        )
    };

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

/// Scenario: a watch joins a three-set row whose first set is done, and the athlete
/// goes back to that done set on the phone, by Previous set or by focusing it.
///
/// Expected behaviour: the plan holds only sets still to do, so the place names the
/// next set still to do, one the held plan carries. With every set done the place
/// names none.
#[test]
fn a_phone_looking_at_a_done_set_sends_a_place_the_plan_carries() {
    let mut session = three_sets();
    let mut link = LinkState::default();
    let plan = |session: &StrengthSession| {
        plan_sets(
            session,
            WeightUnit::Kilogram,
            &[None],
            &EquipmentSetup::default(),
        )
    };
    session.complete_set(0, 0, None, T0 + 40).unwrap();
    link.joined(&session, &plan(&session));
    link.take_owed(&session, T0 + 41);

    session.previous_set(T0 + 50);
    assert_eq!(session.current_set, Some(0));
    link.phone_changed(&session, &plan(&session));
    let owed = link.take_owed(&session, T0 + 51);
    assert_eq!(kinds(&owed), vec!["place"]);
    assert_eq!((&owed[0]["e"], &owed[0]["s"]), (&json!(0), &json!(1)));

    session.focus_set(0, 2, T0 + 60).unwrap();
    link.phone_changed(&session, &plan(&session));
    link.take_owed(&session, T0 + 61);
    session.focus_set(0, 0, T0 + 62).unwrap();
    link.phone_changed(&session, &plan(&session));
    let again = link.take_owed(&session, T0 + 63);
    assert_eq!(kinds(&again), vec!["plan", "place"]);
    assert_eq!((&again[1]["e"], &again[1]["s"]), (&json!(0), &json!(1)));

    session.complete_set(0, 1, None, T0 + 70).unwrap();
    session.complete_set(0, 2, None, T0 + 80).unwrap();
    session.focus_set(0, 0, T0 + 90).unwrap();
    link.phone_changed(&session, &plan(&session));
    let finished = link.take_owed(&session, T0 + 91);
    assert!(finished.iter().all(|m| m.get("e").is_none()));
}

/// Scenario: the watch ends the first set, then the athlete takes it back with an undo
/// on the lap button, and the phone agrees with the watch.
///
/// Expected behaviour: a press the phone agrees with owes the watch nothing, so no place is
/// sent back for it, whether it moved the lift or changed nothing.
#[test]
fn a_press_the_phone_agrees_with_owes_nothing() {
    let mut session = three_sets();
    let mut link = LinkState::default();
    let ended = apply_event(
        &mut session,
        &mut link,
        &press(1, T0 + 10, 0, Meaning::SetEnd),
    );
    assert!(ended.changed);
    assert!(link.take_owed(&session, T0 + 11).is_empty());

    let undone = apply_event(
        &mut session,
        &mut link,
        &press(2, T0 + 20, 0, Meaning::UndoSetEnd),
    );
    assert!(undone.changed);
    assert!(link.take_owed(&session, T0 + 21).is_empty());

    let repeat = apply_event(
        &mut session,
        &mut link,
        &press(3, T0 + 30, 0, Meaning::UndoSetEnd),
    );
    assert!(!repeat.changed);
    assert!(link.take_owed(&session, T0 + 31).is_empty());
}

/// Scenario: a debt stored by an earlier build under the retired sets-screen code, 3.
///
/// Expected behaviour: it reads as nothing owed, and no debt is ever written under it.
#[test]
fn the_retired_sets_place_code_reads_as_nothing_owed() {
    assert_eq!(Owed::from_code(3), Owed::Nothing);
    for owed in [Owed::Nothing, Owed::Place, Owed::Plan] {
        assert_ne!(owed.code(), 3);
    }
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

/// Scenario: an exercise added with no history has an empty first set. The
/// athlete does it and presses LAP, then corrects the count to 10 on the
/// watch, and each press is sent again because its acknowledgement was lost.
///
/// Expected behaviour: the press marks the set done with no count and starts
/// the rest, the reps press fills the count, and the resends change nothing.
#[test]
fn a_set_with_no_reps_is_done_by_the_press_and_counted_after() {
    let empty = SessionSet::default();
    let mut session = live(vec![exercise(ROW, vec![empty.clone(), empty], 90)]);
    let end = press(1, T0 + 40, 0, Meaning::SetEnd);
    let reps = WatchEvent {
        reps: Some(10),
        ..press(2, T0 + 45, 0, Meaning::Reps)
    };

    let first = apply_event(&mut session, &mut at_seq(0), &end);
    let set = &session.exercises[0].sets[0];
    assert!(first.changed && set.done && set.reps.is_none());
    assert_eq!(set.done_at, Some(T0 + 40));
    assert_eq!(session.rest_started_at, Some(T0 + 40));
    assert_eq!(session.current_set, Some(1));

    let counted = apply_event(&mut session, &mut at_seq(1), &reps);
    assert!(counted.changed);
    assert_eq!(session.exercises[0].sets[0].reps, Some(10));

    let again_end = apply_event(&mut session, &mut at_seq(0), &end);
    let again_reps = apply_event(&mut session, &mut at_seq(1), &reps);
    assert!(!again_end.changed && !again_reps.changed);
    assert_eq!(session.exercises[0].sets[0].reps, Some(10));
}

/// Scenario: the athlete stops the watch's timer while the last set is still
/// in hand, ends that set from the edge or the menu, saves and resumes.
///
/// Expected behaviour: the set is done at the press, the lift stays paused
/// until the resume, and the place then stands on the next set.
#[test]
fn a_set_ended_while_the_watch_holds_a_pause_is_taken() {
    let mut session = three_sets();
    let mut link = at_seq(0);
    for event in [
        press(1, T0 + 10, 0, Meaning::Pause),
        press(2, T0 + 20, 0, Meaning::SetEnd),
    ] {
        apply_event(&mut session, &mut link, &event);
    }
    let set = &session.exercises[0].sets[0];
    assert!(set.done);
    assert_eq!(set.done_at, Some(T0 + 20));
    assert_eq!(session.ended_at, Some(T0 + 10));

    apply_event(
        &mut session,
        &mut link,
        &press(3, T0 + 30, 0, Meaning::Resume),
    );
    assert_eq!(session.ended_at, None);
    assert_eq!(place_of(&session).set, Some((0, 1)));
}

/// Scenario: the phone stopped the lift, and a set the watch ended later
/// arrives while the lift is in review.
///
/// Expected behaviour: the set is done at the press, and the lift's end moves
/// to it.
#[test]
fn a_set_ended_after_the_phone_stopped_the_lift_is_done_and_moves_the_end() {
    let mut session = three_sets();
    session.stop(false, T0 + 10);
    let applied = apply_event(
        &mut session,
        &mut at_seq(0),
        &press(1, T0 + 20, 0, Meaning::SetEnd),
    );
    assert!(applied.changed);
    assert!(session.exercises[0].sets[0].done);
    assert_eq!(session.exercises[0].sets[0].done_at, Some(T0 + 20));
    assert_eq!(session.ended_at, Some(T0 + 20));
}

/// Scenario: the watch corrects the weight of the set done last, once, and
/// sends it again because the acknowledgement was lost. A pound athlete's
/// watch sends the figure the plan listed, in pounds.
///
/// Expected behaviour: the done set takes the weight as kilograms, the resend
/// changes nothing, and a set still to do keeps its weight.
#[test]
fn a_weight_event_corrects_a_done_set_once() {
    let mut session = three_sets();
    let (last, _) = run(&mut session, &[press(1, T0 + 40, 0, Meaning::SetEnd)]);
    let text = |seq, set| {
        format!(
            r#"{{"k":"ev","v":1,"id":"lift-1","q":{seq},"t":{},"e":0,"s":{set},"m":"weight","w":45.0}}"#,
            T0 + 50
        )
    };
    let event = |seq, set| {
        read_message(&text(seq, set), WeightUnit::Pound)
            .unwrap()
            .unwrap()
    };
    let mut link = at_seq(last);

    let first = apply_event(&mut session, &mut link, &event(2, 0));
    let resent = apply_event(&mut session, &mut link, &event(2, 0));
    let early = apply_event(&mut session, &mut link, &event(3, 1));

    assert!(first.changed && !resent.changed);
    assert!(early.taken && !early.changed);
    let kg: Vec<_> = session.exercises[0]
        .sets
        .iter()
        .map(|s| s.weight_kg.unwrap())
        .collect();
    assert!((kg[0] - 20.41).abs() < 0.005, "{kg:?}");
    assert_eq!((kg[1], kg[2]), (40.0, 40.0));
    assert_eq!(session.exercises[0].sets[0].reps, Some(8));

    // A field that names the weight's unit is read in it, whatever the phone's unit is now.
    let named = |unit: &str| {
        let text = text(4, 0).replace(r#""w":45.0"#, &format!(r#""w":45.0,"u":"{unit}""#));
        read_message(&text, WeightUnit::Pound).unwrap().unwrap()
    };
    assert_eq!(named("kg").weight_kg, Some(45.0));
    assert!((named("lb").weight_kg.unwrap() - 20.41).abs() < 0.005);
    assert_eq!(named("st").meaning, Meaning::Unknown);
}

/// Expected behaviour: a weight event with no weight is read as a press with
/// no meaning, and a negative one or one past what a lift can carry changes
/// nothing.
#[test]
fn a_weight_event_without_a_usable_weight_changes_nothing() {
    let unread = read_message(
        r#"{"k":"ev","v":1,"id":"lift-1","q":1,"t":1,"e":0,"s":0,"m":"weight"}"#,
        WeightUnit::Kilogram,
    )
    .unwrap()
    .unwrap();
    assert_eq!(unread.meaning, Meaning::Unknown);
    let mut session = three_sets();
    let (last, _) = run(&mut session, &[press(1, T0 + 40, 0, Meaning::SetEnd)]);
    for weight in [-5.0, 5000.0] {
        let event = WatchEvent {
            weight_kg: Some(weight),
            ..press(2, T0 + 50, 0, Meaning::Weight)
        };
        let applied = apply_event(&mut session, &mut at_seq(last), &event);
        assert!(!applied.changed, "{weight}");
    }
    assert_eq!(session.exercises[0].sets[0].weight_kg, Some(40.0));
}

/// Scenario: a plan lists, for each set that carries a weight, the weights
/// the athlete can load near its target, in their unit.
///
/// Expected behaviour: with no equipment stored the choices step either side
/// of the target by the ordinary step; with plates stored they are the
/// totals the bar and plates make, nearest the target; a set with no weight
/// has none.
#[test]
fn a_plan_lists_the_weights_the_athlete_can_load() {
    let mut session = three_sets();
    session.exercises[0].sets[2].weight_kg = None;
    let none = EquipmentSetup::default();
    let plan = plan_sets(&session, WeightUnit::Kilogram, &[None], &none);
    assert_eq!(
        plan[0].weights,
        vec![34.0, 36.0, 38.0, 40.0, 42.0, 44.0, 46.0]
    );
    assert!(plan[2].weights.is_empty());
    assert_eq!(
        plan[0].wire().as_array().unwrap()[9],
        json!(plan[0].weights)
    );
    assert_eq!(plan[2].wire().as_array().unwrap()[9], json!([]));

    let setup = EquipmentSetup {
        bars: vec![Bar {
            kind: BarKind::Barbell,
            weight_kg: 20.0,
            count: 1,
        }],
        plates: vec![
            PlateStock {
                weight_kg: 10.0,
                count: 4,
            },
            PlateStock {
                weight_kg: 1.25,
                count: 2,
            },
        ],
        fixed: Vec::new(),
    };
    let bench = live(vec![exercise(BENCH, vec![planned(8, 40.0)], 90)]);
    let plan = plan_sets(&bench, WeightUnit::Kilogram, &[None], &setup);
    assert_eq!(plan[0].weights, vec![20.0, 22.5, 40.0, 42.5, 60.0, 62.5]);
}

fn assert_no_null(value: &Value, path: &str) {
    match value {
        Value::Null => panic!("null at {path}"),
        Value::Array(items) => items
            .iter()
            .enumerate()
            .for_each(|(i, item)| assert_no_null(item, &format!("{path}[{i}]"))),
        Value::Object(map) => map
            .iter()
            .for_each(|(key, item)| assert_no_null(item, &format!("{path}.{key}"))),
        _ => {}
    }
}

/// Scenario: a bodyweight lift with no history and no side, in every state
/// the phone tells the watch about: the plan, a place in a set, in a rest and
/// after the last set, the start list and an acknowledgement.
///
/// Expected behaviour: no message holds a null at any depth, since the watch
/// library throws hashing one. A row's missing value is empty, a dictionary
/// leaves the key out, and the row keeps its length.
#[test]
fn no_message_to_the_watch_holds_a_null() {
    let mut session = live(vec![exercise(
        ROW,
        vec![SessionSet {
            reps: Some(8),
            planned_reps: Some(8),
            ..SessionSet::default()
        }],
        90,
    )]);
    let mut link = LinkState::default();
    let plan = |session: &StrengthSession| {
        plan_sets(
            session,
            WeightUnit::Kilogram,
            &[None],
            &EquipmentSetup::default(),
        )
    };
    link.joined(&session, &plan(&session));
    let mut sent = link.take_owed(&session, T0);
    assert_eq!(kinds(&sent), vec!["plan", "place"]);
    assert_eq!(sent[0]["sets"][0].as_array().unwrap().len(), 13);
    assert_eq!(sent[0]["sets"][0][3], json!(""));
    assert_eq!(sent[0]["sets"][0][8], json!(""));
    assert_eq!(sent[0]["sets"][0][9], json!([]));
    assert!(sent[1].get("rs").is_none());

    session.complete_set(0, 0, None, T0 + 40).unwrap();
    link.phone_changed(&session, &plan(&session));
    sent.extend(link.take_owed(&session, T0 + 50));
    sent.push(place_message(&session, &link, T0 + 60));
    sent.push(start_list_message(
        &[entry(StartKind::Blank, "", "Blank")],
        T0,
    ));
    sent.push(start_list_message(&[], T0));
    sent.push(ack_message("lift-1", 3));
    for message in &sent {
        assert_no_null(message, "message");
    }
}

fn entry(kind: StartKind, id: &str, name: &str) -> StartEntry {
    StartEntry {
        kind,
        id: id.to_string(),
        name: name.to_string(),
        detail: "3 lifts".to_string(),
        counts: Vec::new(),
    }
}

#[test]
fn start_list_message_appends_an_entrys_counts_after_the_four_it_always_has() {
    let mut counted = entry(StartKind::Workout, "w-1", "Pull day");
    counted.counts = vec![3, 9];
    let message = start_list_message(&[entry(StartKind::Blank, "", "Empty"), counted], T0);
    assert_eq!(
        message["entries"],
        json!([
            ["blank", "", "Empty", "3 lifts"],
            ["workout", "w-1", "Pull day", "3 lifts", 3, 9],
        ])
    );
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
        read_message(r#"{"k":"begin","v":1,"c":"blank"}"#, WeightUnit::Kilogram).unwrap(),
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
        side: None,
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

/// Scenario: exercise A planned for three sets and B for two, followed on the
/// watch. The athlete did two sets of A, pressed Next exercise on the phone,
/// did both sets of B and finished, so the phone holds four done sets and the
/// file holds those four.
///
/// Expected behaviour: each file set is the phone's set it ends with, so the
/// skipped third set of A is not filled from the file's third set.
#[test]
fn a_set_skipped_on_the_phone_is_not_filled_from_a_later_file_set() {
    let mut session = live(vec![
        exercise(
            ROW,
            vec![planned(8, 31.0), planned(8, 31.0), planned(8, 31.0)],
            0,
        ),
        exercise(BENCH, vec![planned(10, 42.0), planned(10, 42.0)], 0),
    ]);
    for (e, s, end) in [(0, 0, 30), (0, 1, 130), (1, 0, 230), (1, 1, 330)] {
        session.complete_set(e, s, None, T0 + end + 3).unwrap();
    }
    let file: Vec<_> = (0..4)
        .map(|i| file_set(i, 100 * i64::from(i), 30.0))
        .collect();

    assert_eq!(fill_from_watch_file(&mut session, &file), 0);
    assert!(!session.exercises[0].sets[2].done);
    assert_eq!(filled(&session).len(), 4);
}

/// Scenario: three sets planned, the first two ticked on the phone 30 s after
/// the watch ended them, the third skipped, and the file holds two sets.
///
/// Expected behaviour: the ticks are the file's two sets, late, so the
/// skipped third set is not filled.
#[test]
fn late_ticks_are_still_the_file_sets_and_a_skipped_set_stays_undone() {
    let mut session = live(vec![exercise(
        ROW,
        vec![planned(8, 31.0), planned(8, 31.0), planned(8, 31.0)],
        0,
    )]);
    session.complete_set(0, 0, None, T0 + 60).unwrap();
    session.complete_set(0, 1, None, T0 + 160).unwrap();
    let file: Vec<_> = (0..2)
        .map(|i| file_set(i, 100 * i64::from(i), 30.0))
        .collect();

    assert_eq!(fill_from_watch_file(&mut session, &file), 0);
    assert!(!session.exercises[0].sets[2].done);
}

/// Scenario: one set planned and undone, the lift ended at T0 + 100, and the
/// file holds a set that starts at T0 + 3600.
///
/// Expected behaviour: a set that starts after the lift ended is another
/// workout's, so nothing is filled.
#[test]
fn a_file_set_starting_after_the_lift_ended_fills_nothing() {
    let mut session = live(vec![exercise(ROW, vec![planned(8, 31.0)], 0)]);
    session.ended_at = Some(T0 + 100);
    let file = vec![file_set(0, 3600, 30.0)];

    assert_eq!(fill_from_watch_file(&mut session, &file), 0);
}

/// Scenario: the same plan, the phone heard only the first set of A and the
/// last set of B, and the file holds four sets.
///
/// Expected behaviour: the two file sets between them in time fill the first
/// two undone sets in the walk's order, and the third undone set stays undone.
#[test]
fn file_sets_between_two_heard_sets_fill_the_sets_between_them() {
    let mut session = live(vec![
        exercise(
            ROW,
            vec![planned(8, 31.0), planned(8, 31.0), planned(8, 31.0)],
            0,
        ),
        exercise(BENCH, vec![planned(10, 42.0), planned(10, 42.0)], 0),
    ]);
    session.complete_set(0, 0, None, T0 + 30).unwrap();
    session.complete_set(1, 1, None, T0 + 330).unwrap();
    let file: Vec<_> = (0..4)
        .map(|i| file_set(i, 100 * i64::from(i), 30.0))
        .collect();

    assert_eq!(fill_from_watch_file(&mut session, &file), 2);
    assert_eq!(
        filled(&session),
        vec![
            (0, 0, Some(T0 + 30), false),
            (0, 1, Some(T0 + 130), true),
            (0, 2, Some(T0 + 230), true),
            (1, 1, Some(T0 + 330), false),
        ]
    );
    assert!(!session.exercises[1].sets[0].done);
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

/// Scenario: a lift finished at a set time while the watch kept recording, and
/// its file holds a set that starts after the athlete finished.
///
/// Expected behaviour: the file set after the finish fills nothing, so the
/// athlete's finished lift never gains a set from the minutes after it. One
/// that starts before the finish still fills.
#[test]
fn a_file_set_that_starts_after_the_lift_finished_fills_nothing() {
    let mut session = three_sets();
    session.complete_set(0, 0, None, T0 + 30).unwrap();
    session.finish("local-recording-r1", T0 + 200);
    let file = vec![
        file_set(0, 0, 30.0),
        file_set(1, 100, 30.0),
        file_set(2, 400, 30.0),
    ];

    assert_eq!(fill_from_watch_file(&mut session, &file), 1);
    assert_eq!(
        filled(&session),
        vec![(0, 0, Some(T0 + 30), false), (0, 1, Some(T0 + 130), true)]
    );
}

/// Scenario: a set the phone holds as done from a press that arrived late, so
/// it has no length, and the file holds a 31 s set ending 9 s before the press.
///
/// Expected behaviour: the done set takes the file's length and keeps its reps
/// and its done time. Nothing is filled from the file, so the count stays 0.
#[test]
fn a_done_set_with_no_length_takes_the_length_of_the_file_set_it_matches() {
    let mut session = live(vec![exercise(ROW, vec![planned(8, 31.0)], 0)]);
    session.complete_set(0, 0, None, T0 + 100).unwrap();
    let file = vec![file_set(0, 60, 31.0)];

    assert_eq!(fill_from_watch_file(&mut session, &file), 0);

    let row = &session.exercises[0].sets[0];
    assert_eq!(row.duration_secs, Some(31.0));
    assert_eq!(row.reps, Some(8));
    assert_eq!(row.done_at, Some(T0 + 100));
    assert!(!row.from_watch_file);
}

fn hello(text: &str) -> Hello {
    read_hello(text).unwrap().expect("a hello")
}

fn live_plan(rev: u32) -> HeldPlan {
    HeldPlan {
        session_id: "lift-1".to_string(),
        rev,
    }
}

/// The link up since `T0`, the lift field installed.
fn connected() -> LinkFacts {
    LinkFacts {
        phase: LinkPhase::Connected,
        lift_field_installed: Some(true),
        connected_at: Some(WholeNumber(T0)),
        ..LinkFacts::default()
    }
}

/// Scenario: the link connected at `T0` and the field has not answered yet, as when a lift
/// screen that was open all along meets a new link, which says hello first.
///
/// Expected behaviour: for the wait the stage is the link starting, never the field closed. Past
/// the wait with no answer it is the field not open. An answer inside the wait settles it open.
#[test]
fn a_connect_not_yet_answered_reads_as_starting_until_the_wait_passes() {
    let at = |now: i64| LinkFacts {
        now: Some(WholeNumber(now)),
        ..connected()
    };
    let none = WatchHeard::default();
    let plan = live_plan(1);

    let early = watch_status(&at(T0 + 1), &none, Some(&plan));
    assert_eq!(early.stage, WatchStage::Starting);
    assert_eq!(early.action, WatchAction::Nothing);
    assert!(!early.field_open);

    let late = watch_status(&at(T0 + 60), &none, Some(&plan));
    assert_eq!(late.stage, WatchStage::FieldNotOpen);

    let mut heard = WatchHeard::default();
    heard.hello(hello(r#"{"k":"hello","v":1,"app":"0.5.0"}"#), T0 + 2);
    let answered = watch_status(&at(T0 + 3), &heard, Some(&plan));
    assert_eq!(answered.stage, WatchStage::PlanOnItsWay);
    assert!(answered.field_open);
}

/// Scenario: the phone's plan is at revision 2. The field opens and says it
/// holds revision 1, then, once the plan reached it, revision 2.
///
/// Expected behaviour: the first hello owes the watch the plan and the
/// status says the plan is on its way; the second owes nothing and the status
/// says the plan is on the watch, with the field's version and when it spoke.
#[test]
fn a_hello_naming_another_plan_owes_it_and_one_naming_the_live_plan_puts_it_on_the_watch() {
    let mut link = LinkState {
        plan_rev: 2,
        ..LinkState::default()
    };
    let old = hello(r#"{"k":"hello","v":1,"app":"0.5.0","id":"lift-1","rev":1}"#);
    assert!(link.hello_holds("lift-1", &old));
    assert_eq!(link.owed, Owed::Plan);

    let mut heard = WatchHeard::default();
    heard.hello(old, T0 + 10);
    let status = watch_status(&connected(), &heard, Some(&live_plan(2)));
    assert_eq!(status.stage, WatchStage::PlanOnItsWay);
    assert_eq!(status.action, WatchAction::SendPlanAgain);
    assert!(status.field_open);
    assert!(!status.plan_on_watch);

    link.owed = Owed::Nothing;
    let live = hello(r#"{"k":"hello","v":1,"app":"0.5.0","id":"lift-1","rev":2}"#);
    assert!(!link.hello_holds("lift-1", &live));
    assert_eq!(link.owed, Owed::Nothing);

    heard.hello(live, T0 + 20);
    let status = watch_status(&connected(), &heard, Some(&live_plan(2)));
    assert_eq!(status.stage, WatchStage::PlanOnWatch);
    assert_eq!(status.action, WatchAction::Nothing);
    assert!(status.plan_on_watch);
    assert_eq!(status.last_heard_at, Some(WholeNumber(T0 + 20)));
    assert_eq!(status.field_version.as_deref(), Some("0.5.0"));
}

/// Scenario: the phone's plan is at revision 2, and the field opens saying it
/// holds revision 5 of the same lift, as after the phone's store was put back.
///
/// Expected behaviour: the plan is owed, at a revision above the one the field
/// names, since the field takes a plan for the lift it holds only above that.
#[test]
fn a_hello_naming_a_later_revision_owes_the_plan_above_it() {
    let mut link = LinkState {
        plan_rev: 2,
        ..LinkState::default()
    };
    let ahead = hello(r#"{"k":"hello","v":1,"app":"0.5.0","id":"lift-1","rev":5}"#);

    assert!(link.hello_holds("lift-1", &ahead));

    assert_eq!(link.owed, Owed::Plan);
    assert_eq!(link.plan_rev, 6);
}

/// Scenario: the plan was delivered at `T0 + 10` and all of it was heard, then
/// the field says hello with no plan.
///
/// Expected behaviour: the field holds none, so the status is the plan on its way,
/// and the plan is owed to a lift that runs, not to one in review.
#[test]
fn a_bare_hello_after_delivery_says_the_plan_is_not_held() {
    let facts = LinkFacts {
        delivered_at: Some(WholeNumber(T0 + 10)),
        ..connected()
    };
    let mut heard = WatchHeard::default();
    heard.hello(hello(r#"{"k":"hello","v":1,"app":"0.5.0"}"#), T0 + 20);
    let status = watch_status(&facts, &heard, Some(&live_plan(1)));
    assert_eq!(status.stage, WatchStage::PlanOnItsWay);
    assert!(!status.plan_on_watch);

    let mut link = LinkState::default();
    let running = live(Vec::new());
    let bare = hello(r#"{"k":"hello","v":1,"app":"0.5.0"}"#);
    assert!(bare.holds.is_none());
    assert!(link.hello_holds_none(&running, T0));
    assert_eq!(link.owed, Owed::Plan);

    link.owed = Owed::Nothing;
    let mut review = live(Vec::new());
    review.ended_at = Some(T0);
    assert!(!link.hello_holds_none(&review, T0 + 1));
    assert_eq!(link.owed, Owed::Nothing);

    link.paused_at = Some(T0);
    assert!(link.hello_holds_none(&review, T0 + 1));
}

/// Scenario: a hello from another session's plan, one that names no plan, and
/// messages that are not a hello of this version.
///
/// Expected behaviour: another session's plan is not the live one, so it owes
/// the plan; a hello naming none owes nothing; the others are not hellos.
#[test]
fn a_hello_owes_the_plan_only_when_it_names_one_that_is_not_live() {
    let mut link = LinkState {
        plan_rev: 2,
        ..LinkState::default()
    };
    let other = hello(r#"{"k":"hello","v":1,"app":"0.5.0","id":"lift-0","rev":2}"#);
    assert!(link.hello_holds("lift-1", &other));
    assert_eq!(link.owed, Owed::Plan);

    link.owed = Owed::Nothing;
    let bare = hello(r#"{"k":"hello","v":1,"app":"0.4.0"}"#);
    assert_eq!(bare.holds, None);
    assert_eq!(bare.version.as_deref(), Some("0.4.0"));
    assert!(!link.hello_holds("lift-1", &bare));
    assert_eq!(link.owed, Owed::Nothing);

    let half = hello(r#"{"k":"hello","v":1,"app":"0.5.0","id":"lift-1"}"#);
    assert_eq!(half.holds, None);
    assert_eq!(
        read_hello(r#"{"k":"hello","v":0,"app":"9"}"#).unwrap(),
        None
    );
    assert_eq!(read_hello(r#"{"k":"hello","app":"9"}"#).unwrap(), None);
    assert_eq!(
        read_hello(r#"{"k":"hr","v":1,"id":"lift-1","t":1,"b":90}"#).unwrap(),
        None
    );
    assert!(read_hello("not json").is_err());
}

/// Scenario: a hello marked as the sets field, and one with no mark.
///
/// Expected behaviour: the mark is read, an unmarked hello is the lift field's.
#[test]
fn a_hello_marked_as_the_sets_field_says_so() {
    let sets = hello(r#"{"k":"hello","v":1,"field":"sets","app":"1.0.0","id":"lift-1","rev":2}"#);
    assert!(sets.sets_field);
    assert_eq!(sets.version.as_deref(), Some("1.0.0"));
    assert_eq!(sets.holds, Some(live_plan(2)));
    assert!(!hello(r#"{"k":"hello","v":1,"app":"1.0.0"}"#).sets_field);
}

/// Scenario: an old sets field's hello is heard beside the lift field's.
///
/// Expected behaviour: it changes nothing in the status; the stage, the field
/// being open and the lift's version come from the lift field's alone.
#[test]
fn an_old_sets_field_hello_changes_no_lift_field_status() {
    let mut heard = WatchHeard::default();
    let before = watch_status(&connected(), &heard, Some(&live_plan(2)));
    heard.hello(
        hello(r#"{"k":"hello","v":1,"field":"sets","app":"1.0.0","id":"lift-1","rev":2}"#),
        T0 + 10,
    );
    let status = watch_status(&connected(), &heard, Some(&live_plan(2)));
    assert_eq!(status, before);
    assert_eq!(status.stage, WatchStage::FieldNotOpen);
    assert!(!status.field_open);
    assert_eq!(status.last_heard_at, None);

    heard.hello(
        hello(r#"{"k":"hello","v":1,"app":"0.5.0","id":"lift-1","rev":2}"#),
        T0 + 20,
    );
    let status = watch_status(&connected(), &heard, Some(&live_plan(2)));
    assert_eq!(status.stage, WatchStage::PlanOnWatch);
    assert_eq!(status.field_version.as_deref(), Some("0.5.0"));
}

/// Scenario: the watch is in a run and its screen says it shows sections, or
/// says it has nothing for the sport, and one hello names no role at all.
///
/// Expected behaviour: only the lift role, or no role, counts the lift screen
/// open; a sections hello leaves the stage at not open and nothing heard.
#[test]
fn a_sections_hello_never_opens_the_lift_screen() {
    let sections =
        hello(r#"{"k":"hello","v":1,"role":"sections","app":"0.5.0","id":"lift-1","rev":2}"#);
    assert!(!sections.is_lift_screen());
    assert!(!hello(r#"{"k":"hello","v":1,"role":"none","app":"0.5.0"}"#).is_lift_screen());
    assert!(hello(r#"{"k":"hello","v":1,"role":"lift","app":"0.5.0"}"#).is_lift_screen());
    assert!(hello(r#"{"k":"hello","v":1,"app":"0.5.0"}"#).is_lift_screen());

    let mut heard = WatchHeard::default();
    heard.hello(sections, T0 + 10);
    let status = watch_status(&connected(), &heard, Some(&live_plan(2)));
    assert_eq!(status.stage, WatchStage::FieldNotOpen);
    assert!(!status.field_open);
    assert_eq!(status.last_heard_at, None);

    heard.hello(
        hello(r#"{"k":"hello","v":1,"role":"lift","app":"0.5.0","id":"lift-1","rev":2}"#),
        T0 + 20,
    );
    let status = watch_status(&connected(), &heard, Some(&live_plan(2)));
    assert_eq!(status.stage, WatchStage::PlanOnWatch);
}

/// Scenario: the link is connected and every part of the plan was delivered,
/// but Strength is not open on the watch, so nothing comes back. A message
/// heard before the link last connected is no sign of the field now.
///
/// Expected behaviour: the lift screen is not open and the plan is not on the
/// watch. Once the field speaks after the delivery, the plan is on the watch.
#[test]
fn a_plan_delivered_to_a_silent_field_is_not_on_the_watch() {
    let facts = LinkFacts {
        delivered_at: Some(WholeNumber(T0 + 1)),
        ..connected()
    };
    let mut heard = WatchHeard::default();
    let status = watch_status(&facts, &heard, Some(&live_plan(1)));
    assert_eq!(status.stage, WatchStage::FieldNotOpen);
    assert_eq!(status.action, WatchAction::SendPlanAgain);
    assert!(!status.field_open);
    assert!(!status.plan_on_watch);

    heard.message(T0 - 50);
    let status = watch_status(&facts, &heard, Some(&live_plan(1)));
    assert_eq!(status.stage, WatchStage::FieldNotOpen);
    assert_eq!(status.last_heard_at, Some(WholeNumber(T0 - 50)));

    heard.message(T0 + 5);
    let status = watch_status(&facts, &heard, Some(&live_plan(1)));
    assert_eq!(status.stage, WatchStage::PlanOnWatch);
    assert!(status.plan_on_watch);

    let undelivered = LinkFacts {
        delivered_at: None,
        ..connected()
    };
    let status = watch_status(&undelivered, &heard, Some(&live_plan(1)));
    assert_eq!(status.stage, WatchStage::PlanOnItsWay);
}

/// Scenario: the field spoke at `T0 + 5`, then the phone delivered a new plan
/// at `T0 + 9` and has heard nothing since.
///
/// Expected behaviour: the plan on the watch is not known to be the live one.
#[test]
fn a_plan_delivered_after_the_field_last_spoke_is_on_its_way() {
    let facts = LinkFacts {
        delivered_at: Some(WholeNumber(T0 + 9)),
        ..connected()
    };
    let mut heard = WatchHeard::default();
    heard.message(T0 + 5);
    let status = watch_status(&facts, &heard, Some(&live_plan(2)));
    assert_eq!(status.stage, WatchStage::PlanOnItsWay);
    assert!(status.field_open);
}

/// Scenario: the watch was heard during the lift, then went out of reach.
///
/// Expected behaviour: the watch is gone, with the time it was last heard;
/// never heard, it is no watch in reach. Either way the action is to try
/// again, or to allow nearby devices while that grant is missing.
#[test]
fn a_watch_gone_after_it_was_heard_says_when_it_was_last_heard() {
    let facts = LinkFacts {
        phase: LinkPhase::NoWatch,
        ..LinkFacts::default()
    };
    let mut heard = WatchHeard::default();
    let status = watch_status(&facts, &heard, Some(&live_plan(1)));
    assert_eq!(status.stage, WatchStage::NoWatch);
    assert_eq!(status.action, WatchAction::TryAgain);
    assert_eq!(status.last_heard_at, None);

    heard.message(T0 + 30);
    let status = watch_status(&facts, &heard, Some(&live_plan(1)));
    assert_eq!(status.stage, WatchStage::WatchGone);
    assert_eq!(status.action, WatchAction::TryAgain);
    assert_eq!(status.last_heard_at, Some(WholeNumber(T0 + 30)));
    assert!(!status.field_open);
    assert!(!status.plan_on_watch);

    let ungranted = LinkFacts {
        nearby_granted: Some(false),
        ..facts
    };
    let status = watch_status(&ungranted, &heard, Some(&live_plan(1)));
    assert_eq!(status.action, WatchAction::AllowNearby);
}

/// Scenario: the watch is linked, either holding the live plan or with the lift
/// screen open and no lift live, and the nearby devices grant is refused. Or the
/// grant reads as unknown and Android kept the link out of the lock.
///
/// Expected behaviour: the stage holds and the one action is to allow nearby
/// devices. Granted, or with the grant unknown and the link held through the
/// lock, the linked stage has no action.
#[test]
fn a_linked_watch_without_the_grant_keeps_its_stage_and_asks_for_nearby_devices() {
    let mut on_watch = WatchHeard::default();
    on_watch.hello(
        hello(r#"{"k":"hello","v":1,"app":"0.5.0","id":"lift-1","rev":1}"#),
        T0 + 5,
    );
    let mut open = WatchHeard::default();
    open.message(T0 + 3);

    let refused = LinkFacts {
        nearby_granted: Some(false),
        ..connected()
    };
    let status = watch_status(&refused, &on_watch, Some(&live_plan(1)));
    assert_eq!(status.stage, WatchStage::PlanOnWatch);
    assert_eq!(status.action, WatchAction::AllowNearby);
    assert!(status.plan_on_watch);
    let status = watch_status(&refused, &open, None);
    assert_eq!(status.stage, WatchStage::OpenNoLift);
    assert_eq!(status.action, WatchAction::AllowNearby);

    let granted = LinkFacts {
        nearby_granted: Some(true),
        ..connected()
    };
    assert_eq!(
        watch_status(&granted, &on_watch, Some(&live_plan(1))).action,
        WatchAction::Nothing
    );

    let held_out = LinkFacts {
        held_locked: Some(false),
        ..connected()
    };
    let status = watch_status(&held_out, &on_watch, Some(&live_plan(1)));
    assert_eq!(status.stage, WatchStage::PlanOnWatch);
    assert_eq!(status.action, WatchAction::AllowNearby);

    let held_out_but_granted = LinkFacts {
        held_locked: Some(false),
        nearby_granted: Some(true),
        ..connected()
    };
    assert_eq!(
        watch_status(&held_out_but_granted, &on_watch, Some(&live_plan(1))).action,
        WatchAction::Nothing
    );
    assert_eq!(
        watch_status(&connected(), &on_watch, Some(&live_plan(1))).action,
        WatchAction::Nothing
    );
}

/// Scenario: the link answers unavailable, with Garmin Connect's presence
/// unknown, then reported installed.
///
/// Expected behaviour: unknown reads as Garmin Connect missing, never as a
/// guess that it is there; installed, it is not answering and can be tried
/// again.
#[test]
fn an_unavailable_link_is_garmin_connect_missing_until_the_link_says_it_is_installed() {
    let facts = LinkFacts {
        phase: LinkPhase::Unavailable,
        ..LinkFacts::default()
    };
    let heard = WatchHeard::default();
    let status = watch_status(&facts, &heard, None);
    assert_eq!(status.stage, WatchStage::GarminConnectMissing);
    assert_eq!(status.action, WatchAction::Nothing);

    let installed = LinkFacts {
        garmin_connect_installed: Some(true),
        ..facts
    };
    let status = watch_status(&installed, &heard, None);
    assert_eq!(status.stage, WatchStage::GarminConnectNotAnswering);
    assert_eq!(status.action, WatchAction::TryAgain);
}

/// Scenario: the link starting, the watch connected without the lift field,
/// and the field open on the start screen with no lift live.
///
/// Expected behaviour: one stage each, and the field missing points at how to
/// add the screens. An unknown install is not read as missing.
#[test]
fn starting_a_missing_field_and_an_open_field_with_no_lift_are_stages_of_their_own() {
    let heard = WatchHeard::default();
    for phase in [LinkPhase::Starting, LinkPhase::Stopped] {
        let facts = LinkFacts {
            phase,
            ..LinkFacts::default()
        };
        assert_eq!(
            watch_status(&facts, &heard, None).stage,
            WatchStage::Starting
        );
    }

    let missing = LinkFacts {
        lift_field_installed: Some(false),
        ..connected()
    };
    let status = watch_status(&missing, &heard, Some(&live_plan(1)));
    assert_eq!(status.stage, WatchStage::FieldNotInstalled);
    assert_eq!(status.action, WatchAction::HowToAddScreens);

    let unknown = LinkFacts {
        lift_field_installed: None,
        ..connected()
    };
    assert_eq!(
        watch_status(&unknown, &heard, None).stage,
        WatchStage::FieldNotOpen
    );

    let mut spoke = WatchHeard::default();
    spoke.message(T0 + 3);
    let status = watch_status(&connected(), &spoke, None);
    assert_eq!(status.stage, WatchStage::OpenNoLift);
    assert_eq!(status.action, WatchAction::Nothing);
    assert!(status.field_open);
    assert!(!status.plan_on_watch);
}

/// Scenario: the watch connected with the lift screen read as not installed, and
/// the screen then opened and spoke, as after the athlete added it while the
/// phone was on the watch page. The read was taken once, at the connect.
///
/// Expected behaviour: a field heard since the connect is installed whatever the
/// read says, so the stage is the open field's, and a hello holding the live plan
/// puts it on the watch. A message heard before the connect does not count, so the
/// read still says missing.
#[test]
fn a_field_heard_since_the_connect_is_installed_whatever_the_read_says() {
    let missing = LinkFacts {
        lift_field_installed: Some(false),
        ..connected()
    };
    let mut spoke = WatchHeard::default();
    spoke.message(T0 + 3);
    let status = watch_status(&missing, &spoke, None);
    assert_eq!(status.stage, WatchStage::OpenNoLift);
    assert_eq!(status.action, WatchAction::Nothing);
    assert!(status.field_open);

    let mut heard = WatchHeard::default();
    heard.hello(
        hello(r#"{"k":"hello","v":1,"app":"0.5.0","id":"lift-1","rev":2}"#),
        T0 + 4,
    );
    let status = watch_status(&missing, &heard, Some(&live_plan(2)));
    assert_eq!(status.stage, WatchStage::PlanOnWatch);
    assert_eq!(status.action, WatchAction::Nothing);
    assert!(status.plan_on_watch);

    let mut earlier = WatchHeard::default();
    earlier.message(T0 - 5);
    let status = watch_status(&missing, &earlier, None);
    assert_eq!(status.stage, WatchStage::FieldNotInstalled);
}

/// Scenario: the athlete saves on the watch, which sends a pause and then a
/// stop.
///
/// Expected behaviour: the stop clears the standing pause and reports the lift
/// as changed, and the end stays at the pause, so the phone goes to the
/// review and not to a paused screen.
#[test]
fn a_stop_after_a_pause_clears_the_pause_and_keeps_the_end() {
    let mut session = three_sets();
    let mut link = at_seq(0);
    apply_event(
        &mut session,
        &mut link,
        &press(1, T0 + 30, 0, Meaning::Pause),
    );
    assert_eq!(link.paused_at, Some(T0 + 30));

    let stopped = apply_event(
        &mut session,
        &mut link,
        &press(2, T0 + 40, 0, Meaning::Stop),
    );
    assert!(stopped.taken && stopped.changed);
    assert_eq!(session.ended_at, Some(T0 + 30));
    assert_eq!(link.paused_at, None);
    assert_eq!(link.pause(&session, T0 + 10_000), None);

    let again = apply_event(
        &mut session,
        &mut link,
        &press(3, T0 + 50, 0, Meaning::Stop),
    );
    assert!(again.taken && !again.changed);
}

/// A stop made before the phone's latest moves still ends the pause, and the
/// lift stays ended at it.
#[test]
fn a_stop_made_before_the_phones_moves_still_ends_the_pause() {
    let mut session = three_sets();
    let mut link = at_seq(0);
    apply_event(
        &mut session,
        &mut link,
        &press(1, T0 + 30, 0, Meaning::Pause),
    );
    link.place_no = 3;
    link.moved_no = 3;
    let stop = apply_event(
        &mut session,
        &mut link,
        &press(2, T0 + 40, 0, Meaning::Stop),
    );
    assert!(stop.taken && stop.changed);
    assert_eq!(link.paused_at, None);
    assert_eq!(session.ended_at, Some(T0 + 30));
}

/// Scenario: the watch saved, and the athlete carries on from the phone.
///
/// Expected behaviour: the resume is a move the watch must hear, as a place
/// with a higher number that says the lift runs.
#[test]
fn a_resume_on_the_phone_after_a_watch_stop_owes_a_running_place() {
    let mut session = three_sets();
    let mut link = LinkState::default();
    let plan = |session: &StrengthSession| {
        plan_sets(
            session,
            WeightUnit::Kilogram,
            &[None],
            &EquipmentSetup::default(),
        )
    };
    link.joined(&session, &plan(&session));
    let joined = link.take_owed(&session, T0);
    assert_eq!(joined[1]["run"], json!(1));

    let stop = WatchEvent {
        place: link.place_no,
        ..press(1, T0 + 30, 0, Meaning::Stop)
    };
    apply_event(&mut session, &mut link, &stop);
    link.phone_changed(&session, &plan(&session));
    assert!(link.take_owed(&session, T0 + 31).is_empty());
    let before = link.place_no;

    session.resume();
    link.phone_changed(&session, &plan(&session));
    let owed = link.take_owed(&session, T0 + 60);
    assert_eq!(kinds(&owed), vec!["place"]);
    assert_eq!(owed[0]["run"], json!(1));
    assert_eq!(owed[0]["p"], json!(before + 1));

    session.stop(false, T0 + 70);
    link.phone_changed(&session, &plan(&session));
    assert_eq!(link.take_owed(&session, T0 + 71)[0]["run"], json!(0));
}

/// A row of three sets then a bench of two, joined by a watch, with the first
/// row set in hand at place 1 and nothing owed.
fn joined_row_and_bench() -> (StrengthSession, LinkState) {
    let session = live(vec![
        exercise(ROW, vec![planned(8, 40.0); 3], 90),
        exercise(BENCH, vec![planned(5, 60.0); 2], 120),
    ]);
    let mut link = LinkState::default();
    link.joined(&session, &plan_of(&session));
    link.take_owed(&session, T0);
    assert_eq!((link.place_no, link.owed), (1, Owed::Nothing));
    (session, link)
}

fn plan_of(session: &StrengthSession) -> Vec<WatchSet> {
    plan_sets(
        session,
        WeightUnit::Kilogram,
        &[None, None],
        &EquipmentSetup::default(),
    )
}

/// A press the watch made at place 1, before it heard of the phone's change.
fn made_at_place_one(meaning: Meaning) -> WatchEvent {
    WatchEvent {
        place: 1,
        ..press(1, T0 + 40, 0, meaning)
    }
}

/// Scenario: while the watch holds the first row set, the phone changes the
/// plan, and a press the watch made before it heard of the change arrives.
///
/// Expected behaviour: a change that leaves the press's set in the lift, a
/// weight, an added last set or a later exercise removed, keeps the press: the
/// set is done and the watch, which the new plan put back, is owed the place
/// after it. A stop always ends the lift. A change that removes the press's
/// set, as removing its exercise does, holds the press: it changes nothing and
/// the plan and the place are owed again, and the same press sent again owes
/// nothing more.
#[test]
fn a_press_made_before_a_phone_change_is_judged_by_what_it_names() {
    type Edit = fn(&mut StrengthSession);
    let edits: [(&str, Edit, bool); 4] = [
        (
            "the weight of a later set",
            |session| {
                session.set_weight(0, 2, Some(45.0)).unwrap();
            },
            true,
        ),
        (
            "a set added at the end",
            |session| session.add_set(0, None).unwrap(),
            true,
        ),
        (
            "a later exercise removed",
            |session| session.remove_exercise(1).unwrap(),
            true,
        ),
        (
            "the exercise removed",
            |session| session.remove_exercise(0).unwrap(),
            false,
        ),
    ];
    for (name, edit, keeps) in edits {
        let (mut session, mut link) = joined_row_and_bench();
        edit(&mut session);
        link.phone_changed(&session, &plan_of(&session));
        link.take_owed(&session, T0 + 30);
        assert!(link.place_no > 1, "{name}: the change is a move");

        let before = session.clone();
        let end = made_at_place_one(Meaning::SetEnd);
        let applied = apply_event(&mut session, &mut link, &end);
        assert!(applied.taken, "{name}: the press is taken");
        let owed = link.take_owed(&session, T0 + 41);
        if keeps {
            assert!(applied.changed, "{name}: the set is done");
            assert!(session.exercises[0].sets[0].done, "{name}: the set is done");
            assert_eq!(kinds(&owed), vec!["place"], "{name}: a place is owed");
            assert_eq!(
                (&owed[0]["e"], &owed[0]["s"], &owed[0]["p"]),
                (&json!(0), &json!(1), &json!(link.place_no)),
                "{name}: the place names the set after the press"
            );
        } else {
            assert!(!applied.changed, "{name}: the press changes nothing");
            assert_eq!(session, before, "{name}: the press changes nothing");
            assert_eq!(
                kinds(&owed),
                vec!["plan", "place"],
                "{name}: the plan and place are owed again"
            );
            let again = apply_event(&mut session, &mut link, &end);
            assert!(
                !again.taken && !again.changed,
                "{name}: a repeat is not taken"
            );
            assert!(
                link.take_owed(&session, T0 + 42).is_empty(),
                "{name}: a repeat owes nothing more"
            );
        }

        let (mut session, mut link) = joined_row_and_bench();
        edit(&mut session);
        link.phone_changed(&session, &plan_of(&session));
        let stop = apply_event(&mut session, &mut link, &made_at_place_one(Meaning::Stop));
        assert!(stop.taken && stop.changed, "{name}: the stop is taken");
        assert_eq!(
            session.ended_at,
            Some(T0 + 40),
            "{name}: the stop ends the lift"
        );
    }
}

/// Scenario: three bench sets of 40, 45 and 50 kg are done on the watch out of
/// reach of the phone, while the athlete taps Add set on the first row of the
/// phone. The presses the watch made against its old plan then arrive, from a
/// field that names sets by address and from one that names them by key.
///
/// Expected behaviour: each press lands on the set it was made for, so 40, 45
/// and 50 are done and the inserted set is still to do.
#[test]
fn presses_made_before_a_set_was_inserted_land_on_their_own_sets() {
    for keyed in [false, true] {
        let mut session = live(vec![exercise(
            BENCH,
            vec![planned(5, 40.0), planned(5, 45.0), planned(5, 50.0)],
            90,
        )]);
        let mut link = LinkState::default();
        let plan = plan_of(&session);
        link.joined(&session, &plan);
        link.take_owed(&session, T0);
        session.add_set(0, Some(0)).unwrap();
        session.key_sets();
        link.phone_changed(&session, &plan_of(&session));
        link.take_owed(&session, T0 + 5);

        for (seq, row) in (1..).zip(&plan) {
            let end = WatchEvent {
                place: 1,
                key: keyed.then_some(row.key),
                ..press(seq, T0 + 40 * i64::from(seq), row.set, Meaning::SetEnd)
            };
            let applied = apply_event(&mut session, &mut link, &end);
            assert!(
                applied.taken && applied.changed,
                "keyed {keyed}: press {seq}"
            );
        }

        let sets: Vec<(Option<f64>, bool)> = session.exercises[0]
            .sets
            .iter()
            .map(|set| (set.weight_kg, set.done))
            .collect();
        assert_eq!(
            sets,
            vec![
                (Some(40.0), true),
                (Some(40.0), false),
                (Some(45.0), true),
                (Some(50.0), true),
            ],
            "keyed {keyed}"
        );
    }
}

/// Scenario: the athlete types 9 reps for a done set on the phone at T+100,
/// and the watch's correction to 8, made at T+50, arrives after.
///
/// Expected behaviour: the later word stands, so the set keeps 9, and the
/// watch is owed the place that carries it.
#[test]
fn a_phone_correction_beats_an_older_one_from_the_watch() {
    let mut session = three_sets();
    let mut link = LinkState::default();
    link.joined(&session, &plan_of(&session));
    let end = press(1, T0 + 40, 0, Meaning::SetEnd);
    assert!(apply_event(&mut session, &mut link, &end).changed);
    session
        .apply(
            &crate::strength::live_edit::LiveEdit::SetReps {
                exercise: 0,
                set: 0,
                value: Some(9),
            },
            T0 + 100,
        )
        .unwrap();
    link.phone_changed(&session, &plan_of(&session));
    link.take_owed(&session, T0 + 101);

    let watch = WatchEvent {
        reps: Some(8),
        place: link.place_no,
        ..press(2, T0 + 50, 0, Meaning::Reps)
    };
    let applied = apply_event(&mut session, &mut link, &watch);
    assert!(applied.taken && !applied.changed);
    assert_eq!(session.exercises[0].sets[0].reps, Some(9));
    assert_eq!(link.owed, Owed::Place);
}

/// Scenario: the phone ticks the first set, the watch hears of it, and then
/// the watch's own end of that set arrives, made at the current place.
///
/// Expected behaviour: the press changes nothing on the phone, and the watch
/// is owed the place, since its press moved it on by itself.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_end_for_a_set_already_done_owes_the_place() {
    let mut session = three_sets();
    let mut link = LinkState::default();
    link.joined(&session, &plan_of(&session));
    session.complete_set(0, 0, None, T0 + 30).unwrap();
    link.phone_changed(&session, &plan_of(&session));
    link.take_owed(&session, T0 + 31);

    let end = WatchEvent {
        place: link.place_no,
        ..press(1, T0 + 32, 0, Meaning::SetEnd)
    };
    let applied = apply_event(&mut session, &mut link, &end);
    assert!(applied.taken && !applied.changed);
    assert_eq!(link.owed, Owed::Place);
}

/// Scenario: while a watch follows a row, a sync brings what was done last
/// time. The watch ends all three sets, and the athlete corrects the count of
/// the last on the phone.
///
/// Expected behaviour: the history alone owes the watch nothing, and the
/// correction owes a place that carries the set's key and new count.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn history_makes_no_new_plan_and_a_correction_to_the_last_set_reaches_the_watch() {
    let mut session = three_sets();
    let mut link = LinkState::default();
    link.joined(&session, &plan_of(&session));
    link.take_owed(&session, T0);
    let history = LastTime {
        days_ago: 3,
        sets: vec![LastTimeSet {
            reps: Some(6),
            weight_kg: Some(35.0),
            duration_secs: None,
        }],
    };
    let with_history = plan_sets(
        &session,
        WeightUnit::Kilogram,
        &[Some(history)],
        &EquipmentSetup::default(),
    );
    link.phone_changed(&session, &with_history);
    assert_eq!(link.owed, Owed::Nothing);

    for set in 0..3 {
        let end = WatchEvent {
            place: link.place_no,
            ..press(set + 1, T0 + 40 + 60 * i64::from(set), set, Meaning::SetEnd)
        };
        assert!(apply_event(&mut session, &mut link, &end).changed);
    }
    link.take_owed(&session, T0 + 200);
    session
        .apply(
            &crate::strength::live_edit::LiveEdit::SetReps {
                exercise: 0,
                set: 2,
                value: Some(7),
            },
            T0 + 210,
        )
        .unwrap();
    link.phone_changed(&session, &plan_of(&session));
    let owed = link.take_owed(&session, T0 + 211);
    assert_eq!(kinds(&owed), vec!["place"]);
    let key = session.exercises[0].sets[2].key;
    assert_eq!((&owed[0]["dk"], &owed[0]["dn"]), (&json!(key), &json!(7)));
}

/// Scenario: the phone stopped the lift, and a resume the watch made reaches
/// it; then the watch pauses the lift, the phone changes a weight, and the
/// watch's resume made before it arrives.
///
/// Expected behaviour: the phone's stop stands. The pause the watch made ends
/// at its resume, however late it comes.
#[test]
fn a_watch_resume_ends_its_own_pause_and_never_a_phone_stop() {
    let (mut session, mut link) = joined_row_and_bench();
    session.stop(false, T0 + 20);
    link.phone_changed(&session, &plan_of(&session));
    let place = link.place_no;
    let resume = apply_event(
        &mut session,
        &mut link,
        &WatchEvent {
            place,
            ..press(1, T0 + 30, 0, Meaning::Resume)
        },
    );
    assert!(resume.taken && !resume.changed);
    assert_eq!(session.ended_at, Some(T0 + 20));

    let (mut session, mut link) = joined_row_and_bench();
    apply_event(&mut session, &mut link, &made_at_place_one(Meaning::Pause));
    session.set_weight(1, 1, Some(65.0)).unwrap();
    link.phone_changed(&session, &plan_of(&session));
    let resume = apply_event(
        &mut session,
        &mut link,
        &WatchEvent {
            place: 1,
            ..press(2, T0 + 60, 0, Meaning::Resume)
        },
    );
    assert!(resume.taken && resume.changed);
    assert_eq!(session.ended_at, None);
    assert_eq!(link.paused_at, None);
}

/// The directory of message files the engine owns and the phone module's and
/// the watch's tests read.
fn wire_dir() -> std::path::PathBuf {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../../watch/garmin/wire")
}

/// A lift of `count` sets of 8 at `kg`, or of bodyweight when `kg` is none.
fn wire_lift(count: usize, kg: Option<f64>, rest: u32) -> StrengthSession {
    let row = match kg {
        Some(kg) => planned(8, kg),
        None => SessionSet {
            reps: Some(8),
            planned_reps: Some(8),
            ..SessionSet::default()
        },
    };
    let mut lift = exercise(BENCH, vec![row; count], rest);
    lift.exercise_name = None;
    live(vec![lift])
}

fn wire_link() -> LinkState {
    LinkState {
        last_seq: 3,
        place_no: 2,
        plan_rev: 1,
        ..LinkState::default()
    }
}

fn wire_plan(session: &StrengthSession) -> Vec<Value> {
    let link = LinkState {
        plan: plan_wire(&plan_sets(
            session,
            WeightUnit::Kilogram,
            &[None],
            &EquipmentSetup::default(),
        )),
        ..wire_link()
    };
    plan_messages(&session.id, T0, 0, &link)
}

/// Scenario: each message the phone sends the watch, built from a seeded
/// lift: a plan with weights, a bodyweight plan, a plan in two parts, a place
/// at work, at rest after a done set with that set's figures, and at the end,
/// an acknowledgement and a start list.
///
/// Expected behaviour: each equals its file under `watch/garmin/wire`, which
/// the phone module's and the watch's tests read in turn, so a column moved in
/// one layer fails here, and none holds a null. `VELOQ_REWRITE_WIRE=1`
/// rewrites the files.
#[test]
fn every_message_to_the_watch_equals_its_file() {
    let mut messages: Vec<(&str, Value)> = Vec::new();

    let loaded = wire_lift(3, Some(40.0), 90);
    messages.push(("plan-weights", wire_plan(&loaded).remove(0)));
    messages.push((
        "plan-bodyweight",
        wire_plan(&wire_lift(1, None, 90)).remove(0),
    ));
    let parts = wire_plan(&wire_lift(16, Some(31.0), 60));
    assert_eq!(parts.len(), 2, "the long lift goes in two parts");
    messages.push(("plan-part-0", parts[0].clone()));
    messages.push(("plan-part-1", parts[1].clone()));

    let mut session = loaded;
    let link = wire_link();
    session.current_exercise = Some(0);
    session.current_set = Some(0);
    messages.push(("place-work", place_message(&session, &link, T0 + 10)));
    session.current_set = Some(1);
    session.exercises[0].sets[0].done = true;
    session.exercises[0].sets[0].done_at = Some(T0 + 40);
    session.rest_started_at = Some(T0 + 40);
    session.rest_target_secs = Some(90);
    messages.push(("place-rest", place_message(&session, &link, T0 + 50)));
    session.current_exercise = None;
    session.current_set = None;
    session.rest_started_at = None;
    session.rest_target_secs = None;
    session.ended_at = Some(T0 + 170);
    messages.push(("place-end", place_message(&session, &link, T0 + 170)));

    messages.push(("ack", ack_message("lift-1", 3)));
    messages.push((
        "start-list",
        start_list_message(
            &[
                entry(StartKind::Blank, "", "Blank"),
                entry(StartKind::Workout, "w1", "Pull day"),
            ],
            T0,
        ),
    ));

    let rewrite = std::env::var_os("VELOQ_REWRITE_WIRE").is_some();
    let dir = wire_dir();
    if rewrite {
        std::fs::create_dir_all(&dir).unwrap();
    }
    for (name, message) in &messages {
        assert_no_null(message, name);
        let path = dir.join(format!("{name}.json"));
        if rewrite {
            let text = format!("{}\n", serde_json::to_string_pretty(message).unwrap());
            std::fs::write(&path, text).unwrap();
        }
        let held = std::fs::read_to_string(&path).unwrap_or_else(|_| {
            panic!(
                "{} is missing: run with VELOQ_REWRITE_WIRE=1",
                path.display()
            )
        });
        let held: Value = serde_json::from_str(&held).unwrap();
        assert_eq!(
            &held, message,
            "{name} differs from its file: run with VELOQ_REWRITE_WIRE=1 and read the diff"
        );
    }
}

/// Scenario: a hello lists what the field can do, and one is of a newer version.
///
/// Expected behaviour: the list is read, a hello with none lists nothing, and a
/// hello of a later `v` is read as one that is newer rather than dropped.
#[test]
fn a_hello_lists_what_the_field_can_do_and_a_later_version_is_read_as_newer() {
    let capable = hello(r#"{"k":"hello","v":1,"app":"1.2.0","can":["lift","sections"]}"#);
    assert!(capable.can("sections"));
    assert!(capable.can("lift"));
    assert!(!capable.newer);

    let old = hello(r#"{"k":"hello","v":1,"app":"1.1.0"}"#);
    assert!(!old.can("sections"));

    let later = hello(r#"{"k":"hello","v":2,"app":"9.0.0","can":["x"]}"#);
    assert!(later.newer);
    assert_eq!(later.version.as_deref(), Some("9.0.0"));
    assert_eq!(later.holds, None);
}

/// Scenario: the open field's hello is of a later version than the phone reads.
///
/// Expected behaviour: the status says the field needs an update, and the
/// plan is never counted as held by it.
#[test]
fn a_hello_of_a_later_version_gives_the_update_stage() {
    let mut heard = WatchHeard::default();
    heard.hello(hello(r#"{"k":"hello","v":2,"app":"9.0.0"}"#), T0 + 10);

    let idle = watch_status(&connected(), &heard, None);
    assert_eq!(idle.stage, WatchStage::FieldNeedsUpdate);
    assert!(idle.field_open);

    let live = watch_status(&connected(), &heard, Some(&live_plan(2)));
    assert_eq!(live.stage, WatchStage::FieldNeedsUpdate);
    assert!(!live.plan_on_watch);
}

/// Scenario: a hello of a later version owes nothing, as it names no plan.
#[test]
fn a_hello_of_a_later_version_is_owed_no_plan() {
    let mut link = LinkState {
        plan_rev: 2,
        ..LinkState::default()
    };
    let later = hello(r#"{"k":"hello","v":2,"app":"9.0.0","id":"lift-1","rev":1}"#);
    assert!(!link.hello_holds("lift-1", &later));
}

/// Scenario: a field that does not list sections is open beside a live plan.
///
/// Expected behaviour: it is owed no sections, and a field that lists them is.
#[test]
fn a_field_without_sections_is_owed_none() {
    let old = hello(r#"{"k":"hello","v":1,"app":"1.1.0"}"#);
    let new = hello(r#"{"k":"hello","v":1,"app":"1.2.0","can":["lift","sections"]}"#);
    assert!(!old.owed_sections());
    assert!(new.owed_sections());
}

/// A file set ending `start + secs` after `T0`, with the reps and weight a
/// watch holds for it.
fn typed_file_set(
    order: u32,
    start: i64,
    secs: f64,
    reps: Option<u16>,
    kg: Option<f64>,
) -> FitExerciseSet {
    FitExerciseSet {
        repetitions: reps,
        weight_kg: kg,
        ..file_set(order, start, secs)
    }
}

/// A finished lift of `count` sets planned at 6 reps and 40 kg, done at `ends`
/// seconds after `T0`.
fn finished_at(ends: &[i64]) -> StrengthSession {
    let mut session = live(vec![exercise(
        BENCH,
        ends.iter().map(|_| planned(6, 40.0)).collect(),
        0,
    )]);
    for (set, end) in ends.iter().enumerate() {
        session.complete_set(0, set as u32, None, T0 + end).unwrap();
    }
    session
}

/// Scenario: a lift saved on the watch offline, five done sets planned at 6
/// reps, and a file whose four sets read 0, 1, 5 and 13 reps.
///
/// Expected behaviour: the sets those file sets end with are offered 1, 5 and
/// 13, the set a 0-rep file set ends with is offered nothing, and the set with
/// no file set is offered nothing. Each set keeps its own 6.
#[test]
fn a_watch_file_offers_its_reps_to_the_set_it_ends_with() {
    let session = finished_at(&[40, 160, 240, 300, 500]);
    let file = vec![
        typed_file_set(0, 0, 43.0, Some(0), None),
        typed_file_set(1, 50, 113.0, Some(1), None),
        typed_file_set(2, 200, 40.0, Some(5), None),
        typed_file_set(3, 298, 2.0, Some(13), None),
    ];

    let offers = watch_offers(&session, &file);

    assert_eq!(
        offers
            .iter()
            .map(|o| (o.set_order, o.reps, o.weight_kg))
            .collect::<Vec<_>>(),
        vec![(1, Some(1), None), (2, Some(5), None), (3, Some(13), None)]
    );
    assert!(session.exercises[0].sets.iter().all(|s| s.reps == Some(6)));
}

/// Scenario: one file set lasts 443 s and so spans two done sets, the
/// athlete having pressed the phone's button between them.
///
/// Expected behaviour: neither set is offered the file's reps.
#[test]
fn a_file_set_spanning_two_done_sets_offers_to_neither() {
    let session = finished_at(&[150, 440]);
    let file = vec![typed_file_set(0, 0, 443.0, Some(5), Some(60.0))];

    assert_eq!(watch_offers(&session, &file), vec![]);
}

/// Scenario: the athlete set a done set to 8 reps in Veloq, and the file holds
/// 5 for it, a weight of 0 and a set it agrees with.
///
/// Expected behaviour: the offer is 5 beside the athlete's 8, which stays; a
/// file value equal to the set's own, or a zero weight, is no offer.
#[test]
fn an_offer_sits_beside_the_athletes_own_count_and_skips_agreement() {
    let mut session = finished_at(&[40, 160]);
    session.exercises[0].sets[0].reps = Some(8);
    let file = vec![
        typed_file_set(0, 0, 43.0, Some(5), Some(0.0)),
        typed_file_set(1, 100, 63.0, Some(6), Some(40.0)),
    ];

    assert_eq!(
        watch_offers(&session, &file),
        vec![WatchOffer {
            set_order: 0,
            reps: Some(5),
            weight_kg: None
        }]
    );
    assert_eq!(session.exercises[0].sets[0].reps, Some(8));
}
