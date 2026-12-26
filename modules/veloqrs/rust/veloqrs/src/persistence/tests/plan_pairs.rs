//! Scenario: an athlete says which activity answered which plan entry: their
//! own line or a workout the source sent. The source pairs some of its own,
//! the athlete parts one, puts two rides on one entry, moves one to another,
//! and the library carries the pairs through a sync, a backup and a restore
//! over a library that holds an equal line.
//!
//! Expected behaviour: for each activity the athlete's row wins, else the
//! source's pairing, else nothing; a pair whose entry is not held stays and
//! is drawn once the entry is; a restored pair names the line the library
//! held for its equal and follows its activity when it arrives under
//! another key.

use serde_json::json;

use super::*;
use crate::persistence::PersistentEngine;
use crate::persistence::SourceKind;
use crate::persistence::calendar::FfiPlanOwner;
use crate::persistence::calendar::pooled::planned_events;
use crate::persistence::ride_door::{HolderRef, RideRef};
use crate::persistence::week_plan::{
    WeekPlanChange, WeekPlanCommand, WeekPlanDraft, WeekPlanLine, apply, list_week, week_screen,
};
use crate::types::ActivityMetrics;

const MONDAY: &str = "2026-01-05";
const TUESDAY: &str = "2026-01-06";
const SUNDAY: &str = "2026-01-11";

fn midnight(day: &str) -> i64 {
    chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d")
        .unwrap()
        .and_hms_opt(0, 0, 0)
        .unwrap()
        .and_utc()
        .timestamp()
}

fn week_window() -> (i64, i64) {
    (midnight(MONDAY), midnight(SUNDAY) + 86_399)
}

fn workout(id: u64, day: &str, paired: Option<&str>) -> (String, i64, String) {
    let mut body = json!({
        "id": id, "name": format!("Workout {id}"), "category": "WORKOUT", "type": "Ride",
        "start_date_local": format!("{day}T00:00:00"), "moving_time": 3600,
    });
    if let Some(paired) = paired {
        body["paired_activity_id"] = json!(paired);
    }
    (id.to_string(), midnight(day), body.to_string())
}

fn ride(id: &str, day: &str, name: &str) -> ActivityMetrics {
    ActivityMetrics {
        activity_id: id.into(),
        name: name.into(),
        date: midnight(day) + 8 * 3600,
        distance: 20_000.0,
        moving_time: 1_800,
        elapsed_time: 1_900,
        elevation_gain: 100.0,
        avg_hr: None,
        avg_power: None,
        sport_type: "Ride".into(),
        training_load: None,
        ftp: None,
        power_zone_times: None,
        hr_zone_times: None,
    }
}

fn line(engine: &PersistentEngine, text: &str) -> WeekPlanLine {
    let draft = WeekPlanDraft {
        week: MONDAY.into(),
        day: Some(TUESDAY.into()),
        sport: "Ride".into(),
        text: text.into(),
        ..WeekPlanDraft::default()
    };
    apply(&engine.db, WeekPlanCommand::Add { draft }, 100)
        .unwrap()
        .after
        .remove(0)
}

fn write(engine: &PersistentEngine, command: WeekPlanCommand) -> WeekPlanChange {
    apply(&engine.db, command, 200).unwrap()
}

fn assign(activity: &str, owner: FfiPlanOwner, entry: &str) -> WeekPlanCommand {
    WeekPlanCommand::Assign {
        activity_id: activity.into(),
        owner,
        entry: entry.into(),
    }
}

/// The activities the week's read answers for each entry, by its key.
fn answered(engine: &PersistentEngine) -> Vec<(String, Vec<String>)> {
    week_screen(&engine.db, MONDAY)
        .unwrap()
        .slots
        .into_iter()
        .flat_map(|slot| slot.entries)
        .map(|entry| {
            (
                entry.key,
                entry.activities.into_iter().map(|a| a.id).collect(),
            )
        })
        .collect()
}

fn source_paired(engine: &PersistentEngine, key: &str) -> Option<String> {
    let (oldest, newest) = week_window();
    planned_events(&engine.db, oldest, newest)
        .unwrap()
        .into_iter()
        .find(|event| event.key == key)
        .unwrap()
        .paired_activity_id
}

/// Scenario: the source pairs its workout with a ride, the athlete says the
/// ride was not part of a plan, and the next sync stores the same pairing.
/// Expected behaviour: the workout answers no ride, before and after the
/// sync, and taking the athlete's word back shows the source's again.
#[test]
fn a_source_pairing_parted_by_the_athlete_stays_parted_after_a_sync_stores_it_again() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let (oldest, newest) = week_window();
    let calendar = [workout(7002, TUESDAY, Some("i500"))];
    engine
        .replace_calendar_events(oldest, newest, &calendar)
        .unwrap();
    engine
        .set_activity_metrics(vec![ride("i500", TUESDAY, "Hill reps")])
        .unwrap();
    assert_eq!(source_paired(&engine, "7002").as_deref(), Some("i500"));

    let change = write(
        &engine,
        WeekPlanCommand::Part {
            activity_id: "i500".into(),
        },
    );
    assert!(
        change.pairs_before.is_empty(),
        "no row of the athlete's before"
    );
    assert_eq!(change.pairs_after.len(), 1);
    assert_eq!(change.pairs_after[0].owner, None, "in no plan");

    engine
        .replace_calendar_events(oldest, newest, &calendar)
        .unwrap();
    assert_eq!(source_paired(&engine, "7002"), None);
    assert_eq!(answered(&engine), [("7002".to_owned(), Vec::new())]);
    let tuesday = week_screen(&engine.db, MONDAY).unwrap().slots[2].clone();
    assert_eq!(
        tuesday
            .other_activities
            .iter()
            .map(|a| a.id.as_str())
            .collect::<Vec<_>>(),
        ["i500"]
    );

    write(
        &engine,
        WeekPlanCommand::Clear {
            activity_id: "i500".into(),
        },
    );
    assert_eq!(source_paired(&engine, "7002").as_deref(), Some("i500"));
}

/// Scenario: two rides answer one line, then one of them is put on another
/// line, and a ride the source paired with its workout is put on a line.
/// Expected behaviour: both rides read back on the first line, then each on
/// its own; the source's workout is freed; the change carries the pairs
/// before and after, and putting the before back undoes it.
#[test]
fn two_rides_on_one_entry_read_back_and_assigning_one_elsewhere_frees_it() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let (oldest, newest) = week_window();
    engine
        .replace_calendar_events(oldest, newest, &[workout(7003, TUESDAY, Some("i503"))])
        .unwrap();
    engine
        .set_activity_metrics(vec![
            ride("i501", TUESDAY, "Out"),
            ride("i502", TUESDAY, "Back"),
            ride("i503", TUESDAY, "Sweet spot"),
        ])
        .unwrap();
    let first = line(&engine, "Commute");
    let second = line(&engine, "Spin");

    write(&engine, assign("i501", FfiPlanOwner::Athlete, &first.id));
    write(&engine, assign("i502", FfiPlanOwner::Athlete, &first.id));
    let held = list_week(&engine.db, MONDAY).unwrap();
    assert_eq!(held[0].activity_ids, ["i501", "i502"]);
    assert_eq!(
        answered(&engine),
        [
            ("7003".to_owned(), vec!["i503".to_owned()]),
            (first.id.clone(), vec!["i501".to_owned(), "i502".to_owned()]),
            (second.id.clone(), Vec::new()),
        ]
    );

    let moved = write(&engine, assign("i502", FfiPlanOwner::Athlete, &second.id));
    assert_eq!(moved.pairs_before.len(), 1);
    assert_eq!(
        moved.pairs_before[0].entry.as_deref(),
        Some(first.id.as_str())
    );
    assert_eq!(
        moved.pairs_after[0].entry.as_deref(),
        Some(second.id.as_str())
    );
    write(&engine, assign("i503", FfiPlanOwner::Athlete, &first.id));
    assert_eq!(
        answered(&engine),
        [
            ("7003".to_owned(), Vec::new()),
            (first.id.clone(), vec!["i501".to_owned(), "i503".to_owned()]),
            (second.id.clone(), vec!["i502".to_owned()]),
        ]
    );
    let said = answers(
        &engine.db,
        &[SourcePairing {
            event: "7003".into(),
            activity_id: "i503".into(),
        }],
        &[(FfiPlanOwner::Athlete, first.id.clone())],
    )
    .unwrap();
    let i503 = said.iter().find(|a| a.activity_id == "i503").unwrap();
    assert_eq!(
        (i503.entry.as_str(), i503.paired_by),
        (first.id.as_str(), PairedBy::Athlete)
    );

    write(
        &engine,
        WeekPlanCommand::AssignMany {
            pairs: moved.pairs_before,
        },
    );
    assert_eq!(
        list_week(&engine.db, MONDAY).unwrap()[0].activity_ids,
        ["i501", "i502", "i503"]
    );

    let removed = write(
        &engine,
        WeekPlanCommand::Remove {
            id: first.id.clone(),
        },
    );
    assert_eq!(removed.pairs_before.len(), 3, "the line's pairs go with it");
    assert!(removed.pairs_after.is_empty());
    assert_eq!(source_paired(&engine, "7003").as_deref(), Some("i503"));
}

/// Scenario: a library holds a pair on a workout of the source, and its
/// backup is restored on a phone that has not yet synced its calendar.
/// Expected behaviour: the pair is kept and drawn nowhere, and the sync that
/// stores the workout draws it there, though the source pairs nothing.
#[test]
fn a_pair_on_an_event_not_yet_held_is_drawn_once_the_event_is_stored() {
    let mut backed = PersistentEngine::in_memory().unwrap();
    let (oldest, newest) = week_window();
    backed
        .replace_calendar_events(oldest, newest, &[workout(7009, TUESDAY, None)])
        .unwrap();
    backed
        .set_activity_metrics(vec![ride("i509", TUESDAY, "Tempo")])
        .unwrap();
    write(&backed, assign("i509", FfiPlanOwner::Source, "7009"));
    let payload = crate::persistence::record_backup::collect_record_payload(&backed.db).unwrap();

    let mut fresh = PersistentEngine::in_memory().unwrap();
    fresh
        .set_activity_metrics(vec![ride("i509", TUESDAY, "Tempo")])
        .unwrap();
    let result = fresh
        .restore_record_json(&serde_json::to_string(&payload).unwrap())
        .unwrap();
    assert_eq!(result.unplaced, 0);
    assert!(answered(&fresh).is_empty());
    let kept = rows_of(&fresh.db, &["i509".to_owned()]).unwrap();
    assert_eq!(kept.len(), 1, "the pair waits for its entry");

    fresh
        .replace_calendar_events(oldest, newest, &[workout(7009, TUESDAY, None)])
        .unwrap();
    assert_eq!(
        answered(&fresh),
        [("7009".to_owned(), vec!["i509".to_owned()])]
    );
}

/// Scenario: a backup holds a line with a ride recorded from it under the
/// phone's own key, and is restored over a library that holds an equal line.
/// The ride arrives from intervals.icu two passes later.
/// Expected behaviour: the pair names the held line from the first pass,
/// and moves onto the ride when it arrives.
#[test]
fn a_pair_restored_over_an_equal_line_names_the_held_line_and_follows_its_ride() {
    let backed = PersistentEngine::in_memory().unwrap();
    let copy = line(&backed, "Hill repeats");
    write(
        &backed,
        WeekPlanCommand::Record {
            id: copy.id.clone(),
            activity_id: "phone-1".into(),
        },
    );
    let mut payload =
        crate::persistence::record_backup::collect_record_payload(&backed.db).unwrap();
    payload.rides.insert(
        "phone-1".into(),
        RideRef {
            holders: vec![HolderRef {
                kind: SourceKind::Intervals,
                account_ref: String::new(),
                upstream_ref: "i900".into(),
            }],
            start_local: None,
            start_utc: None,
            sport: Some("Ride".into()),
            device_serial: None,
            created_unix: None,
        },
    );

    let mut target = PersistentEngine::in_memory().unwrap();
    let held = line(&target, "Hill repeats");
    target
        .restore_record_json(&serde_json::to_string(&payload).unwrap())
        .unwrap();
    assert_eq!(list_week(&target.db, MONDAY).unwrap().len(), 1);
    assert_eq!(
        list_week(&target.db, MONDAY).unwrap()[0].activity_ids,
        ["phone-1"]
    );

    target.retry_record_restore().unwrap();
    target.retry_record_restore().unwrap();
    target
        .db
        .execute(
            "INSERT INTO activity_bodies (activity_id, date, raw) VALUES ('i900', ?1, '{}')",
            [midnight(TUESDAY)],
        )
        .unwrap();
    target.retry_record_restore().unwrap();

    let lines = list_week(&target.db, MONDAY).unwrap();
    assert_eq!(lines[0].id, held.id);
    assert_eq!(lines[0].activity_ids, ["i900"]);
}

/// Scenario: the athlete's rows and the source's pairings in every
/// combination one activity can meet.
/// Expected behaviour: the athlete's row wins, a parted row answers nothing,
/// the source's stands only where the athlete said nothing, and every answer
/// says who paired it.
#[test]
fn the_athletes_word_beats_the_sources_for_each_activity() {
    let row = |activity: &str, owner: Option<FfiPlanOwner>, entry: Option<&str>| PlanPair {
        activity_id: activity.into(),
        owner,
        entry: entry.map(str::to_owned),
        origin: FfiPairOrigin::Athlete,
        decided_at: 1.0,
    };
    let theirs = |event: &str, activity: &str| SourcePairing {
        event: event.into(),
        activity_id: activity.into(),
    };
    type Case<'a> = (
        &'a str,
        Vec<PlanPair>,
        Vec<SourcePairing>,
        Vec<(&'a str, FfiPlanOwner, &'a str, PairedBy)>,
    );
    let cases: Vec<Case> = vec![
        ("nothing said", vec![], vec![], vec![]),
        (
            "the source alone",
            vec![],
            vec![theirs("7001", "a")],
            vec![("a", FfiPlanOwner::Source, "7001", PairedBy::Source)],
        ),
        (
            "the athlete alone",
            vec![row("a", Some(FfiPlanOwner::Athlete), Some("line-1"))],
            vec![],
            vec![("a", FfiPlanOwner::Athlete, "line-1", PairedBy::Athlete)],
        ),
        (
            "the athlete moves the source's to a line",
            vec![row("a", Some(FfiPlanOwner::Athlete), Some("line-1"))],
            vec![theirs("7001", "a")],
            vec![("a", FfiPlanOwner::Athlete, "line-1", PairedBy::Athlete)],
        ),
        (
            "the athlete names the source's own event",
            vec![row("a", Some(FfiPlanOwner::Source), Some("7001"))],
            vec![theirs("7001", "a")],
            vec![("a", FfiPlanOwner::Source, "7001", PairedBy::Athlete)],
        ),
        (
            "parted",
            vec![row("a", None, None)],
            vec![theirs("7001", "a")],
            vec![],
        ),
        (
            "the source pairs one activity with two events",
            vec![],
            vec![theirs("7002", "a"), theirs("7001", "a")],
            vec![("a", FfiPlanOwner::Source, "7001", PairedBy::Source)],
        ),
        (
            "two activities, one parted, one the source's",
            vec![row("a", None, None)],
            vec![theirs("7001", "a"), theirs("7001", "b")],
            vec![("b", FfiPlanOwner::Source, "7001", PairedBy::Source)],
        ),
    ];
    for (name, rows, source, expected) in cases {
        let answers: Vec<(String, FfiPlanOwner, String, PairedBy)> = effective(&rows, &source)
            .into_iter()
            .map(|a| (a.activity_id, a.owner, a.entry, a.paired_by))
            .collect();
        let expected: Vec<(String, FfiPlanOwner, String, PairedBy)> = expected
            .into_iter()
            .map(|(a, o, e, p)| (a.to_owned(), o, e.to_owned(), p))
            .collect();
        assert_eq!(answers, expected, "{name}");
    }
}

/// Scenario: a backup a 0.5.0 development build wrote holds the activity a
/// line was recorded from on the line itself, and no pair.
/// Expected behaviour: the restore reads it into a pair of a recording on
/// that line.
#[test]
fn a_development_backups_recorded_line_restores_as_its_pair() {
    let backed = PersistentEngine::in_memory().unwrap();
    let copy = line(&backed, "Hill repeats");
    let mut payload =
        crate::persistence::record_backup::collect_record_payload(&backed.db).unwrap();
    for row in payload
        .entries
        .iter_mut()
        .filter(|row| row.table == "week_plan_lines")
    {
        row.values
            .insert("recorded_activity_id".into(), json!("i777"));
    }

    let mut fresh = PersistentEngine::in_memory().unwrap();
    fresh
        .restore_record_json(&serde_json::to_string(&payload).unwrap())
        .unwrap();

    assert_eq!(
        list_week(&fresh.db, MONDAY).unwrap()[0].activity_ids,
        ["i777"]
    );
    let pairs = rows_of(&fresh.db, &["i777".to_owned()]).unwrap();
    assert_eq!(pairs[0].entry.as_deref(), Some(copy.id.as_str()));
    assert_eq!(pairs[0].origin, FfiPairOrigin::Recording);
}

fn done_ride(id: &str, day: &str, seconds: u32, metres: f64, load: Option<f64>) -> ActivityMetrics {
    ActivityMetrics {
        moving_time: seconds,
        distance: metres,
        training_load: load,
        ..ride(id, day, id)
    }
}

fn done_lift(id: &str, day: &str) -> ActivityMetrics {
    ActivityMetrics {
        sport_type: "WeightTraining".into(),
        distance: 0.0,
        moving_time: 3_000,
        ..ride(id, day, id)
    }
}

fn stored_sets(engine: &PersistentEngine, id: &str, sets: &[(u16, u16, f64)]) {
    let sets: Vec<crate::fit::FitExerciseSet> = sets
        .iter()
        .enumerate()
        .map(|(order, (category, reps, kg))| crate::fit::FitExerciseSet {
            set_order: order as u32,
            exercise_category: *category,
            exercise_name: None,
            set_type: crate::fit::STORED_ACTIVE,
            repetitions: Some(*reps),
            weight_kg: (*kg > 0.0).then_some(*kg),
            duration_secs: None,
            start_time: None,
            corrected_from: None,
            side: None,
        })
        .collect();
    engine.store_exercise_sets(id, &sets).unwrap();
}

fn lift_of(
    exercises: &[(u16, u32, u32, f64)],
) -> Vec<crate::persistence::strength_sessions::SessionExercise> {
    use crate::persistence::strength_sessions::{SessionExercise, SessionSet};
    exercises
        .iter()
        .map(|(category, count, reps, kg)| SessionExercise {
            exercise_category: *category,
            exercise_name: None,
            sets: vec![
                SessionSet {
                    reps: Some(*reps),
                    weight_kg: (*kg > 0.0).then_some(*kg),
                    ..SessionSet::default()
                };
                *count as usize
            ],
            ..Default::default()
        })
        .collect()
}

fn seconds(value: f64) -> BesideFigureWire {
    figure(FfiBesideFigureKind::Seconds, Some(value))
}

fn metres(value: f64) -> BesideFigureWire {
    figure(FfiBesideFigureKind::Metres, Some(value))
}

fn figure(kind: FfiBesideFigureKind, value: Option<f64>) -> BesideFigureWire {
    BesideFigureWire {
        kind,
        value,
        source: None,
        sets: Vec::new(),
    }
}

fn sets_figure(sets: &[(u32, f64)]) -> BesideFigureWire {
    BesideFigureWire {
        sets: sets
            .iter()
            .map(|(reps, kg)| BesideSetWire {
                reps: Some(*reps),
                weight_kg: (*kg > 0.0).then_some(*kg),
                duration_secs: None,
                warm_up: false,
            })
            .collect(),
        ..figure(FfiBesideFigureKind::Sets, None)
    }
}

/// A load as the rows name it: from the calendar's source, or blank when no
/// source supplies the calendar.
fn load(value: f64) -> BesideFigureWire {
    match crate::persistence::week_plan::load_source_name() {
        Some(source) => BesideFigureWire {
            source: Some(source),
            ..figure(FfiBesideFigureKind::Load, Some(value))
        },
        None => figure(FfiBesideFigureKind::Blank, None),
    }
}

fn blank() -> BesideFigureWire {
    figure(FfiBesideFigureKind::Blank, None)
}

/// The entry's rows from the week screen, which must be the Plan screen's
/// rows for the same entry.
fn beside_of_entry(engine: &PersistentEngine, key: &str) -> BesideDoneWire {
    let screen = week_screen(&engine.db, MONDAY).unwrap();
    let from_screen = screen
        .slots
        .into_iter()
        .flat_map(|slot| slot.entries)
        .find(|entry| entry.key == key)
        .and_then(|entry| entry.beside)
        .expect("the week screen draws the entry's rows");
    let from_plan = crate::persistence::week_plan::plan_week(&engine.db, MONDAY, MONDAY)
        .unwrap()
        .days
        .into_iter()
        .flat_map(|day| day.entries)
        .find(|entry| entry.key == key)
        .and_then(|entry| entry.beside)
        .expect("the plan screen draws the entry's rows");
    assert_eq!(from_screen, from_plan, "both screens read one answer");
    from_plan
}

fn rows_named(beside: &BesideDoneWire) -> Vec<(FfiBesideKind, BesideFigureWire, BesideFigureWire)> {
    beside
        .rows
        .iter()
        .map(|row| (row.kind, row.planned.clone(), row.done.clone()))
        .collect()
}

/// Scenario: an athlete plans a ride and rides it in two parts, rides once
/// with one part's load missing, and plans a lift they then do differently.
/// Expected behaviour: the rows sum what was done and leave a figure blank
/// when a part has no source for it. A strength entry lines its exercises up
/// by name, marks the one it skipped and the one it added, and a saved lift
/// edited afterwards changes nothing already planned.
#[test]
fn planned_beside_done_reads_the_same_through_the_week_and_plan_screens() {
    use FfiBesideKind as Kind;
    let mut engine = PersistentEngine::in_memory().unwrap();
    let (oldest, newest) = week_window();
    let event = |id: u64, day: &str, metres: f64| {
        let mut row = workout(id, day, None);
        let mut body: serde_json::Value = serde_json::from_str(&row.2).unwrap();
        body["moving_time"] = json!(2_700);
        body["distance"] = json!(metres);
        body["icu_training_load"] = json!(60);
        row.2 = body.to_string();
        row
    };
    engine
        .replace_calendar_events(
            oldest,
            newest,
            &[
                event(7101, MONDAY, 40_000.0),
                event(7102, TUESDAY, 40_000.0),
            ],
        )
        .unwrap();
    engine
        .set_activity_metrics(vec![
            done_ride("i601", MONDAY, 1_200, 15_000.0, Some(30.0)),
            done_ride("i602", MONDAY, 1_620, 20_000.0, Some(35.0)),
            done_ride("i603", TUESDAY, 1_200, 15_000.0, Some(30.0)),
            done_ride("i604", TUESDAY, 1_620, 20_000.0, None),
            done_lift("i605", "2026-01-07"),
        ])
        .unwrap();
    for (id, event) in [
        ("i601", "7101"),
        ("i602", "7101"),
        ("i603", "7102"),
        ("i604", "7102"),
    ] {
        write(&engine, assign(id, FfiPlanOwner::Source, event));
    }

    let split = beside_of_entry(&engine, "7101");
    assert!(split.show_planned);
    assert_eq!(
        rows_named(&split),
        [
            (Kind::Time, seconds(2_700.0), seconds(2_820.0)),
            (Kind::Distance, metres(40_000.0), metres(35_000.0)),
            (Kind::Load, load(60.0), load(65.0)),
        ],
        "ride 45 against 20 and 27 minutes"
    );

    let missing = beside_of_entry(&engine, "7102");
    let (_, _, done_load) = rows_named(&missing).pop().unwrap();
    assert_eq!(
        done_load,
        blank(),
        "one part with no load leaves the total blank"
    );

    let upper = engine
        .save_strength_draft(
            None,
            "Upper",
            lift_of(&[(28, 3, 5, 100.0), (23, 3, 8, 60.0), (19, 3, 6, 0.0)]),
            vec![],
            100,
        )
        .unwrap()
        .id;
    let entry = apply(
        &engine.db,
        WeekPlanCommand::Add {
            draft: WeekPlanDraft {
                week: MONDAY.into(),
                day: Some("2026-01-07".into()),
                sport: "WeightTraining".into(),
                saved_workout_id: Some(upper.clone()),
                ..WeekPlanDraft::default()
            },
        },
        100,
    )
    .unwrap()
    .after
    .remove(0);
    stored_sets(
        &engine,
        "i605",
        &[
            (28, 5, 100.0),
            (28, 5, 100.0),
            (28, 5, 100.0),
            (19, 6, 0.0),
            (19, 5, 0.0),
            (8, 5, 140.0),
        ],
    );
    write(&engine, assign("i605", FfiPlanOwner::Athlete, &entry.id));

    let lifted = beside_of_entry(&engine, &entry.id);
    assert_eq!(
        rows_named(&lifted),
        [
            (
                Kind::Exercise,
                sets_figure(&[(5, 100.0); 3]),
                sets_figure(&[(5, 100.0); 3])
            ),
            (
                Kind::Exercise,
                sets_figure(&[(8, 60.0); 3]),
                figure(FfiBesideFigureKind::Absent, None)
            ),
            (
                Kind::Exercise,
                sets_figure(&[(6, 0.0); 3]),
                sets_figure(&[(6, 0.0), (5, 0.0)])
            ),
            (
                Kind::Exercise,
                figure(FfiBesideFigureKind::Absent, None),
                sets_figure(&[(5, 140.0)])
            ),
            (Kind::Time, blank(), seconds(3_000.0)),
        ],
        "squat as planned, row skipped, pull ups short, deadlift added"
    );
    let categories: Vec<_> = lifted.rows.iter().map(|row| row.category).collect();
    assert_eq!(categories, [Some(28), Some(23), Some(19), Some(8), None]);

    engine
        .save_strength_draft(
            Some(&upper),
            "Upper",
            lift_of(&[(28, 5, 3, 120.0)]),
            vec![],
            200,
        )
        .unwrap();
    assert_eq!(
        beside_of_entry(&engine, &entry.id),
        lifted,
        "a saved lift edited afterwards leaves the entry's own copy alone"
    );
}
