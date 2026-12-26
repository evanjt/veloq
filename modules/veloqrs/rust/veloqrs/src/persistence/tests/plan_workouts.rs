//! Scenario: an athlete plans Upper B last Tuesday from their saved lift, then
//! changes the saved lift, plans it again today, and later deletes it. They
//! edit, remove and undo entries, fill a week from another, and carry the plan
//! through backups, one written before an entry owned its workout.
//!
//! Expected behaviour: an entry keeps the lift as it was on the day it was
//! planned, its name and its sets, whatever happens to the saved one. Two
//! entries are the same when their workouts say the same, never by row id.
//! The plan holds at most its byte budget, and a restore is never refused for
//! it.

use rusqlite::params;

use super::*;
use crate::persistence::PersistentEngine;
use crate::persistence::strength_sessions::{SessionExercise, SessionSet};
use crate::persistence::week_plan::{
    WeekPlanCommand, WeekPlanDraft, WeekPlanField, WeekPlanLine, WeekPlanRefusal, apply, list_week,
};
use crate::strength::live_edit::StartFrom;

const LAST_MONDAY: &str = "2025-12-29";
const LAST_TUESDAY: &str = "2025-12-30";
const MONDAY: &str = "2026-01-05";
const TUESDAY: &str = "2026-01-06";
const THURSDAY: &str = "2026-01-08";
const NOW: i64 = 1_767_000_000;

fn lift(reps: u32, weight: f64) -> Vec<SessionExercise> {
    vec![SessionExercise {
        exercise_category: 28,
        exercise_name: Some(1),
        group_no: None,
        rest_secs: Some(90),
        sets: vec![
            SessionSet {
                reps: Some(reps),
                weight_kg: Some(weight),
                ..SessionSet::default()
            };
            3
        ],
    }]
}

fn saved(engine: &PersistentEngine, name: &str, reps: u32, weight: f64) -> String {
    engine
        .save_strength_draft(None, name, lift(reps, weight), vec![], NOW)
        .unwrap()
        .id
}

fn from_saved(day: &str, saved: &str) -> WeekPlanDraft {
    WeekPlanDraft {
        week: day.into(),
        day: Some(day.into()),
        sport: "WeightTraining".into(),
        saved_workout_id: Some(saved.into()),
        ..WeekPlanDraft::default()
    }
}

fn run(
    engine: &PersistentEngine,
    command: WeekPlanCommand,
) -> Result<WeekPlanLine, WeekPlanRefusal> {
    apply(&engine.db, command, NOW).map(|change| change.after.into_iter().next().unwrap())
}

fn add(engine: &PersistentEngine, draft: WeekPlanDraft) -> WeekPlanLine {
    run(engine, WeekPlanCommand::Add { draft }).unwrap()
}

fn edit(
    engine: &PersistentEngine,
    id: &str,
    draft: WeekPlanDraft,
    clear: Vec<WeekPlanField>,
) -> Result<WeekPlanLine, WeekPlanRefusal> {
    run(
        engine,
        WeekPlanCommand::Edit {
            id: id.into(),
            draft,
            clear,
        },
    )
}

fn line(engine: &PersistentEngine, id: &str) -> WeekPlanLine {
    crate::persistence::week_plan::line_of(&engine.db, id)
        .unwrap()
        .expect("the line is listed")
}

/// Each set's reps and weight, exercise by exercise, as the entry holds them.
fn sets(line: &WeekPlanLine) -> Vec<(Option<u32>, Option<f64>)> {
    line.workout
        .as_ref()
        .and_then(sets_of)
        .map(|(exercises, _)| {
            exercises
                .iter()
                .flat_map(|exercise| exercise.sets.iter().map(|set| (set.reps, set.weight_kg)))
                .collect()
        })
        .unwrap_or_default()
}

fn rows(engine: &PersistentEngine) -> i64 {
    engine
        .db
        .query_row("SELECT count(*) FROM plan_workouts", [], |row| row.get(0))
        .unwrap()
}

fn backup_json(engine: &PersistentEngine) -> String {
    let payload = crate::persistence::record_backup::collect_record_payload(&engine.db).unwrap();
    serde_json::to_string(&payload).unwrap()
}

#[test]
fn a_past_entry_keeps_its_lift_when_the_saved_one_changes_or_goes() {
    let engine = PersistentEngine::in_memory().unwrap();
    let upper_b = saved(&engine, "Upper B", 10, 60.0);
    let last_week = add(&engine, from_saved(LAST_TUESDAY, &upper_b));

    engine
        .save_strength_draft(
            Some(&upper_b),
            "Upper B, heavy",
            lift(5, 80.0),
            vec![],
            NOW + 10,
        )
        .unwrap();
    let today = add(&engine, from_saved(TUESDAY, &upper_b));
    let held = line(&engine, &last_week.id);
    assert_eq!(
        held.saved_workout_name.as_deref(),
        Some("Upper B"),
        "changed"
    );
    assert_eq!(sets(&held), vec![(Some(10), Some(60.0)); 3]);
    assert_eq!(
        sets(&line(&engine, &today.id)),
        vec![(Some(5), Some(80.0)); 3]
    );

    engine.delete_strength_workout(&upper_b).unwrap();
    let held = line(&engine, &last_week.id);
    assert_eq!(
        held.saved_workout_name.as_deref(),
        Some("Upper B"),
        "deleted"
    );
    assert_eq!(held.saved_workout_id.as_deref(), Some(upper_b.as_str()));
    assert_eq!(sets(&held), vec![(Some(10), Some(60.0)); 3]);
    assert!(
        run(
            &engine,
            WeekPlanCommand::Add {
                draft: from_saved(THURSDAY, &upper_b)
            }
        )
        .is_err(),
        "a deleted lift gives a new entry nothing to copy"
    );

    let started = engine
        .start_live_strength_session(&StartFrom::Entry(last_week.id.clone()), NOW + 20)
        .unwrap();
    assert_eq!(started.line_id.as_deref(), Some(last_week.id.as_str()));
    assert_eq!(
        started.exercises[0]
            .sets
            .iter()
            .map(|set| (set.planned_reps, set.planned_weight_kg))
            .collect::<Vec<_>>(),
        vec![(Some(10), Some(60.0)); 3],
        "a lift started from an entry starts from the entry's own copy"
    );
}

/// Scenario: one entry holding a copy is edited by every page there is.
/// Expected behaviour: naming the lift it came from, or none, changes nothing;
/// another lift is a new copy; clearing takes it off; a sport change that
/// leaves the sets on is refused.
#[test]
fn an_edit_keeps_the_copy_unless_it_names_another_or_clears_it() {
    let engine = PersistentEngine::in_memory().unwrap();
    let upper_b = saved(&engine, "Upper B", 10, 60.0);
    let legs = saved(&engine, "Legs", 8, 100.0);
    let entry = add(&engine, from_saved(TUESDAY, &upper_b));
    engine
        .save_strength_draft(Some(&upper_b), "Upper B", lift(5, 80.0), vec![], NOW + 10)
        .unwrap();
    let words = |saved_workout_id: Option<&str>| WeekPlanDraft {
        saved_workout_id: saved_workout_id.map(str::to_owned),
        text: "Upper B, at the gym".into(),
        ..from_saved(TUESDAY, "")
    };

    for (case, saved_workout_id) in [("the same lift", Some(upper_b.as_str())), ("none", None)] {
        let kept = edit(&engine, &entry.id, words(saved_workout_id), Vec::new()).unwrap();
        assert_eq!(kept.workout_id, entry.workout_id, "{case}");
        assert_eq!(sets(&kept), vec![(Some(10), Some(60.0)); 3], "{case}");
    }
    let to_run = WeekPlanDraft {
        sport: "Run".into(),
        ..words(None)
    };
    assert!(
        edit(&engine, &entry.id, to_run.clone(), Vec::new()).is_err(),
        "the sets stay on a strength entry"
    );

    let other = edit(&engine, &entry.id, words(Some(&legs)), Vec::new()).unwrap();
    assert_ne!(other.workout_id, entry.workout_id);
    assert_eq!(sets(&other), vec![(Some(8), Some(100.0)); 3]);
    assert_eq!(rows(&engine), 1, "the replaced copy goes with the edit");

    let run_now = edit(&engine, &entry.id, to_run, vec![WeekPlanField::WorkoutId]).unwrap();
    assert_eq!((run_now.sport.as_str(), run_now.workout), ("Run", None));
    assert_eq!(rows(&engine), 0);
}

/// Scenario: entries are removed, edited onto another lift, and undone.
/// Expected behaviour: removing an entry removes its row, and each Undo puts
/// the entry back with the workout it held, leaving no row behind.
#[test]
fn a_remove_and_an_edit_undo_with_the_workout_they_held() {
    let engine = PersistentEngine::in_memory().unwrap();
    let upper_b = saved(&engine, "Upper B", 10, 60.0);
    let legs = saved(&engine, "Legs", 8, 100.0);
    let entry = add(&engine, from_saved(TUESDAY, &upper_b));

    let removed = apply(
        &engine.db,
        WeekPlanCommand::Remove {
            id: entry.id.clone(),
        },
        NOW,
    )
    .unwrap();
    assert_eq!(rows(&engine), 0);
    run(
        &engine,
        WeekPlanCommand::Restore {
            lines: removed.before,
        },
    )
    .unwrap();
    assert_eq!(line(&engine, &entry.id), entry);

    let edited = apply(
        &engine.db,
        WeekPlanCommand::Edit {
            id: entry.id.clone(),
            draft: from_saved(TUESDAY, &legs),
            clear: Vec::new(),
        },
        NOW,
    )
    .unwrap();
    run(
        &engine,
        WeekPlanCommand::Restore {
            lines: edited.before,
        },
    )
    .unwrap();
    assert_eq!(line(&engine, &entry.id), entry);
    assert_eq!(rows(&engine), 1);
}

/// Scenario: after Upper B changes, the athlete takes the change into the
/// entries copied from it.
/// Expected behaviour: a coming entry takes it, while a past one and one an
/// activity answered are refused and keep what they were planned with.
#[test]
fn a_changed_lift_reaches_coming_entries_only() {
    let engine = PersistentEngine::in_memory().unwrap();
    let upper_b = saved(&engine, "Upper B", 10, 60.0);
    let past = add(&engine, from_saved(LAST_TUESDAY, &upper_b));
    let coming = add(&engine, from_saved(THURSDAY, &upper_b));
    let answered = add(&engine, from_saved(THURSDAY, &upper_b));
    apply(
        &engine.db,
        WeekPlanCommand::Record {
            id: answered.id.clone(),
            activity_id: "i9".into(),
        },
        NOW,
    )
    .unwrap();
    engine
        .save_strength_draft(Some(&upper_b), "Upper B", lift(5, 80.0), vec![], NOW + 10)
        .unwrap();
    let refresh = |id: &str| {
        apply(
            &engine.db,
            WeekPlanCommand::Refresh {
                ids: vec![id.to_owned()],
                today: TUESDAY.into(),
            },
            NOW + 20,
        )
    };

    assert!(refresh(&past.id).is_err(), "past");
    assert!(refresh(&answered.id).is_err(), "answered");
    refresh(&coming.id).unwrap();
    assert_eq!(
        sets(&line(&engine, &coming.id)),
        vec![(Some(5), Some(80.0)); 3]
    );
    for kept in [&past, &answered] {
        assert_eq!(
            sets(&line(&engine, &kept.id)),
            vec![(Some(10), Some(60.0)); 3]
        );
    }
}

/// Scenario: a week is filled from one holding an entry with a lift.
/// Expected behaviour: the copy is an entry with a row of its own, and a
/// second fill finds it already there by what it holds.
#[test]
fn a_fill_copies_the_workout_into_a_row_of_its_own() {
    let engine = PersistentEngine::in_memory().unwrap();
    let upper_b = saved(&engine, "Upper B", 10, 60.0);
    let source = add(&engine, from_saved(LAST_TUESDAY, &upper_b));
    let fill =
        crate::persistence::week_plan::fill_preview(&engine.db, MONDAY, LAST_MONDAY, None).unwrap();
    let change = apply(
        &engine.db,
        WeekPlanCommand::Fill {
            week: MONDAY.into(),
            drafts: fill.lines.clone(),
        },
        NOW,
    )
    .unwrap();
    let copy = &change.after[0];
    assert_ne!(copy.workout_id, source.workout_id);
    assert_eq!(sets(copy), sets(&source));
    assert_eq!(copy.saved_workout_id.as_deref(), Some(upper_b.as_str()));
    assert!(
        crate::persistence::week_plan::fill_preview(&engine.db, MONDAY, LAST_MONDAY, None)
            .unwrap()
            .lines
            .is_empty()
    );
}

/// Scenario: a backup holds two entries with the same sets under their own
/// rows, restored over a library holding one of them, and one more whose
/// single set differs.
/// Expected behaviour: the held one stands for its twin, and the one that
/// differs is placed with a row of its own.
#[test]
fn equal_sets_under_two_row_ids_restore_as_one_entry() {
    let backed = PersistentEngine::in_memory().unwrap();
    let upper_b = saved(&backed, "Upper B", 10, 60.0);
    add(&backed, from_saved(TUESDAY, &upper_b));
    backed
        .save_strength_draft(
            Some(&upper_b),
            "Upper B",
            {
                let mut changed = lift(10, 60.0);
                changed[0].sets[2].reps = Some(9);
                changed
            },
            vec![],
            NOW + 10,
        )
        .unwrap();
    add(&backed, from_saved(TUESDAY, &upper_b));

    let mut target = PersistentEngine::in_memory().unwrap();
    let held_lift = saved(&target, "Upper B", 10, 60.0);
    let held = add(&target, from_saved(TUESDAY, &held_lift));
    let result = target.restore_record_json(&backup_json(&backed)).unwrap();
    assert_eq!(result.unplaced, 0);
    let week = list_week(&target.db, MONDAY).unwrap();
    assert_eq!(week.len(), 2, "{week:?}");
    assert_eq!(week[0].id, held.id);
    assert_eq!(sets(&week[1])[2], (Some(9), Some(60.0)));
    assert_eq!(rows(&target), 2);
}

/// Scenario: a library already past the byte budget takes one more lift, and
/// a backup is restored over it.
/// Expected behaviour: the write is refused in plain words with nothing
/// changed, and the restore places every entry it carries.
#[test]
fn the_budget_refuses_one_more_workout_and_never_a_restore() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let upper_b = saved(&engine, "Upper B", 10, 60.0);
    engine
        .db
        .execute(
            "INSERT INTO plan_workouts (id, shape, sport, name, body, created_at, updated_at)
             VALUES ('workout-big', 'sets', 'WeightTraining', 'Big', ?1, 0, 0)",
            params!["x".repeat(PLAN_BYTE_BUDGET as usize)],
        )
        .unwrap();
    assert!(bytes_used(&engine.db).unwrap() > PLAN_BYTE_BUDGET);

    let refused = run(
        &engine,
        WeekPlanCommand::Add {
            draft: from_saved(TUESDAY, &upper_b),
        },
    );
    assert_eq!(refused, Err(WeekPlanRefusal::PlanFull));
    assert!(
        refused
            .unwrap_err()
            .to_string()
            .starts_with("The plan is full.")
    );
    assert!(list_week(&engine.db, MONDAY).unwrap().is_empty());

    let backed = PersistentEngine::in_memory().unwrap();
    let legs = saved(&backed, "Legs", 8, 100.0);
    add(&backed, from_saved(TUESDAY, &legs));
    add(&backed, from_saved(THURSDAY, &legs));
    let result = engine.restore_record_json(&backup_json(&backed)).unwrap();
    assert_eq!(result.unplaced, 0);
    assert_eq!(list_week(&engine.db, MONDAY).unwrap().len(), 2);
}

/// Scenario: a backup written before an entry owned its workout holds a line
/// naming a saved lift, the lift's rows after it, and a line naming a lift
/// already deleted, restored into an empty library and over a full one.
/// Expected behaviour: the first line gets its own copy of the lift once the
/// lift is placed, and the second keeps its words, or its sport's name.
#[test]
fn an_older_backup_naming_a_saved_lift_restores_with_a_copy() {
    let backed = PersistentEngine::in_memory().unwrap();
    let upper_b = saved(&backed, "Upper B", 10, 60.0);
    backed
        .db
        .execute_batch(&format!(
            "INSERT INTO week_plan_lines (id, week_start, day, sport, text, saved_workout_id,
                 position, created_at, updated_at)
             VALUES ('line-lift', '{MONDAY}', '{TUESDAY}', 'WeightTraining', '', '{upper_b}',
                     0, 5, 5),
                    ('line-gone', '{MONDAY}', '{THURSDAY}', 'WeightTraining', '', 'saved-gone',
                     1, 6, 6);"
        ))
        .unwrap();
    let json = backup_json(&backed);
    assert!(
        json.find("\"week_plan_lines\"") < json.find("\"strength_sessions\""),
        "the lines come before the lifts they name"
    );

    let mut empty = PersistentEngine::in_memory().unwrap();
    let mut full = PersistentEngine::in_memory().unwrap();
    let held_lift = full
        .save_strength_draft(None, "Legs", lift(8, 100.0), vec![], NOW + 1)
        .unwrap()
        .id;
    add(&full, from_saved(TUESDAY, &held_lift));
    for (case, target) in [("empty", &mut empty), ("full", &mut full)] {
        let result = target.restore_record_json(&json).unwrap();
        assert_eq!(result.unplaced, 0, "{case}");
        let copied = line(target, "line-lift");
        assert_eq!(sets(&copied), vec![(Some(10), Some(60.0)); 3], "{case}");
        assert_eq!(
            copied.saved_workout_id.as_deref(),
            Some(upper_b.as_str()),
            "{case}"
        );
        let gone = line(target, "line-gone");
        assert_eq!(
            (gone.text.as_str(), gone.workout),
            ("Weight Training", None),
            "{case}"
        );
        let old_column: i64 = target
            .db
            .query_row(
                "SELECT count(*) FROM week_plan_lines WHERE saved_workout_id IS NOT NULL",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(old_column, 0, "{case}");
    }
}

/// Scenario: an entry holds a workout a later build wrote, copied by a fill
/// and carried through a backup.
/// Expected behaviour: every copy keeps its body byte for byte, and a lift is
/// never started from a body this build cannot read.
#[test]
fn a_body_of_a_later_version_is_kept_byte_for_byte_and_never_started() {
    let later = r#"{"v":7, "exercises":[{"category":28,"tempo":"3-1-1"}]}"#;
    let engine = PersistentEngine::in_memory().unwrap();
    engine
        .db
        .execute(
            "INSERT INTO plan_workouts (id, shape, sport, name, body, created_at, updated_at)
             VALUES ('workout-later', 'sets', 'WeightTraining', 'Tempo lift', ?1, 0, 0)",
            [later],
        )
        .unwrap();
    let entry = add(
        &engine,
        WeekPlanDraft {
            workout_id: Some("workout-later".into()),
            ..from_saved(LAST_TUESDAY, "")
        },
    );
    crate::persistence::plan_workouts::remove(&engine.db, "workout-later").unwrap();
    let fill =
        crate::persistence::week_plan::fill_preview(&engine.db, MONDAY, LAST_MONDAY, None).unwrap();
    let copy = apply(
        &engine.db,
        WeekPlanCommand::Fill {
            week: MONDAY.into(),
            drafts: fill.lines,
        },
        NOW,
    )
    .unwrap()
    .after
    .remove(0);
    let mut restored = PersistentEngine::in_memory().unwrap();
    restored.restore_record_json(&backup_json(&engine)).unwrap();

    for held in [&entry, &copy, &line(&restored, &copy.id)] {
        assert_eq!(held.workout.as_ref().unwrap().body, later, "{}", held.id);
    }
    assert!(
        engine
            .start_live_strength_session(&StartFrom::Entry(copy.id.clone()), NOW)
            .is_err()
    );
}

const ONE_STEP: &str = r#"{"type":"step","kind":"work","length":{"by":"time","seconds":60.0}}"#;

/// Scenario: an athlete's own workout of steps is written with a repeat inside a repeat, then
/// with a body past 16 KB.
/// Expected behaviour: `write_steps` refuses both and stores nothing.
#[test]
fn a_nested_repeat_and_a_body_past_16_kb_are_refused_by_write_steps() {
    let engine = PersistentEngine::in_memory().unwrap();
    let nested = format!(
        r#"{{"v":1,"items":[{{"type":"repeat","count":2,"steps":[{{"type":"repeat","count":2,"steps":[{ONE_STEP}]}}]}}]}}"#
    );
    let long = format!(
        r#"{{"v":1,"items":[{}]}}"#,
        vec![ONE_STEP; MAX_BODY_BYTES / ONE_STEP.len() + 1].join(",")
    );
    assert!(long.len() > MAX_BODY_BYTES);
    for body in [nested, long] {
        assert!(write_steps(&engine.db, "Ride", "Bad", &body, NOW).is_err());
    }
    assert_eq!(rows(&engine), 0);
}

/// Scenario: workouts of steps a restore places hold a repeat inside a repeat, a body past
/// 16 KB and a body of version 2, backed up and restored again.
/// Expected behaviour: a restore refuses none of them, and each body is equal byte for byte
/// after a second backup.
#[test]
fn a_restore_keeps_steps_bodies_write_steps_would_refuse_byte_for_byte() {
    let nested = format!(
        r#"{{"v":1,"items":[{{"type":"repeat","count":2,"steps":[{{"type":"repeat","count":2,"steps":[{ONE_STEP}]}}]}}]}}"#
    );
    let long = format!(
        r#"{{"v":1,"items":[{}]}}"#,
        vec![ONE_STEP; MAX_BODY_BYTES / ONE_STEP.len() + 1].join(",")
    );
    let later = r#"{"v":2,"items":[],"zones":"later"}"#.to_owned();
    let bodies = [nested, long, later];
    let backed = PersistentEngine::in_memory().unwrap();
    for (n, body) in bodies.iter().enumerate() {
        backed
            .db
            .execute(
                "INSERT INTO plan_workouts (id, shape, sport, name, body, created_at, updated_at)
                 VALUES (?1, 'steps', 'Ride', 'Kept', ?2, 0, 0)",
                params![format!("workout-{n}"), body],
            )
            .unwrap();
        add(
            &backed,
            WeekPlanDraft {
                workout_id: Some(format!("workout-{n}")),
                sport: "Ride".into(),
                ..from_saved(TUESDAY, "")
            },
        );
    }
    let mut restored = PersistentEngine::in_memory().unwrap();
    restored.restore_record_json(&backup_json(&backed)).unwrap();
    let mut again = PersistentEngine::in_memory().unwrap();
    again.restore_record_json(&backup_json(&restored)).unwrap();

    for engine in [&restored, &again] {
        let mut held: Vec<String> = list_week(&engine.db, MONDAY)
            .unwrap()
            .into_iter()
            .map(|line| line.workout.unwrap().body)
            .collect();
        held.sort();
        let mut expected = bodies.to_vec();
        expected.sort();
        assert_eq!(held, expected);
    }
}
