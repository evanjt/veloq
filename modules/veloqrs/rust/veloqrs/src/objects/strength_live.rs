//! The strength recorder's FFI surface: the start screen's read, the live
//! session's read, and the one write that changes it.
//!
//! The recorder keeps none of the session. Every call answers the session as
//! the engine holds it, and an edit is one transaction in
//! `persistence::strength_live`, so a phone and a linked browser that edit at
//! once each see the other's change whole or not at all.

use super::strength::StrengthManager;
use crate::error::{VeloqError, with_engine, with_engine_try, with_reader, with_reader_try};
use crate::persistence::PersistentEngine;
use crate::persistence::exercise_usage::{LastTime, last_time};
use crate::persistence::strength_equipment;
use crate::persistence::strength_live::{LiveEdit, LiveError, LiveOutcome, StartFrom, read_live};
use crate::persistence::strength_saved::{
    SavedError, SavedWorkout, removed_workouts, saved_workouts,
};
use crate::persistence::strength_sessions::StrengthSession;
use crate::persistence::strength_sessions::athlete_weight_unit_on;
use crate::persistence::strength_signature::exercises_of;
use crate::persistence::strength_signature::{RECENT_GROUP_LIMIT, recent};
use crate::strength::catalogue;
use crate::strength::focus::{FocusState, last_done_exercise};
use crate::strength::volume::set_volume_kg;
use crate::strength::weight::{WeightUnit, display_weight, stored_weight_kg};
use crate::{
    FfiFocusState, FfiLiveEdit, FfiLiveEditKind, FfiLiveStrengthExercise, FfiLiveStrengthGroup,
    FfiLiveStrengthOutcome, FfiLiveStrengthSession, FfiLiveStrengthSet, FfiStrengthSavedWorkout,
    FfiStrengthStartData, FfiStrengthStartGroup, FfiStrengthStartKind,
};
use rusqlite::Connection;
use std::collections::HashMap;

const SECONDS_PER_DAY: i64 = 86_400;

fn database(error: impl std::fmt::Display) -> VeloqError {
    VeloqError::database(error.to_string())
}

impl From<LiveError> for VeloqError {
    fn from(error: LiveError) -> Self {
        match error {
            LiveError::NoLiveSession
            | LiveError::NoSuchExercise(_)
            | LiveError::NoSuchSet { .. }
            | LiveError::NoSuchSource(_) => VeloqError::NotFound {
                msg: error.to_string(),
            },
            LiveError::LiveSessionExists => VeloqError::Busy {
                msg: error.to_string(),
            },
            LiveError::SetDone | LiveError::Stopped | LiveError::NothingToUndo => {
                VeloqError::Refused {
                    msg: error.to_string(),
                }
            }
            LiveError::InvalidValue | LiveError::NothingToRecord => VeloqError::ParseError {
                msg: error.to_string(),
            },
            LiveError::Sql(msg) => VeloqError::database(msg),
        }
    }
}

pub(crate) fn focus_to_ffi(state: FocusState) -> FfiFocusState {
    FfiFocusState {
        phase: state.phase,
        started_at: state.started_at.map(|at| at as f64),
        current: state.current,
        previous: state.previous,
        next: state.next,
        rest_started_at: state.rest_started_at.map(|at| at as f64),
        rest_secs: state.rest_secs,
        rest_ends_at: state.rest_ends_at.map(|at| at as f64),
        ended_at: state.ended_at.map(|at| at as f64),
    }
}

/// The volume of a list of sets over its done working sets, weight times repetitions, in the
/// athlete's unit. A warm-up adds none, as in the library and the exported file.
fn done_working_volume(
    sets: &[crate::persistence::strength_sessions::SessionSet],
    unit: WeightUnit,
) -> f64 {
    let kilograms: f64 = sets
        .iter()
        .filter(|set| set.done && !set.warm_up)
        .map(|set| {
            set_volume_kg(
                set.weight_kg,
                set.reps.map(|reps| u16::try_from(reps).unwrap_or(u16::MAX)),
            )
        })
        .sum();
    display_weight(kilograms, unit)
}

fn count<'a>(
    sets: impl Iterator<Item = &'a crate::persistence::strength_sessions::SessionSet>,
) -> u32 {
    sets.count() as u32
}

/// The live session as a screen reads it. Each distinct exercise asks `last_time` once, with
/// `now` the workout's start, else its creation, so a read repeated later gives the same days.
pub(crate) fn session_to_ffi(
    session: &StrengthSession,
    unit: WeightUnit,
    conn: &Connection,
) -> rusqlite::Result<FfiLiveStrengthSession> {
    let now = session.started_at.unwrap_or(session.created_at);
    let mut seen: HashMap<(u16, Option<u16>), Option<LastTime>> = HashMap::new();
    for exercise in &session.exercises {
        let key = (exercise.exercise_category, exercise.exercise_name);
        if let std::collections::hash_map::Entry::Vacant(slot) = seen.entry(key) {
            slot.insert(last_time(conn, key.0, key.1, now)?);
        }
    }
    let exercises = session
        .exercises
        .iter()
        .enumerate()
        .map(|(index, exercise)| {
            let key = (exercise.exercise_category, exercise.exercise_name);
            let last = seen.get(&key).and_then(Option::as_ref);
            let entry = exercise
                .exercise_name
                .and_then(|name| catalogue::lookup(exercise.exercise_category, name));
            let any_reps = exercise.sets.iter().any(|set| set.reps.is_some());
            let any_duration = exercise.sets.iter().any(|set| set.duration_secs.is_some());
            let any_weight = exercise
                .sets
                .iter()
                .any(|set| set.weight_kg.is_some_and(|kg| kg > 0.0));
            let mut working = 0_u32;
            let sets = exercise
                .sets
                .iter()
                .map(|set| {
                    let working_no = (!set.warm_up).then(|| {
                        working += 1;
                        working
                    });
                    let before = working_no
                        .and_then(|no| last.and_then(|last| last.sets.get(no as usize - 1)));
                    FfiLiveStrengthSet {
                        reps: set.reps,
                        weight_kg: set.weight_kg,
                        display_weight: set.weight_kg.map(|kg| display_weight(kg, unit)),
                        duration_secs: set.duration_secs,
                        side: set.side.clone(),
                        warm_up: set.warm_up,
                        done: set.done,
                        needs_value: set.reps.is_none() && set.duration_secs.is_none(),
                        working_no,
                        last_reps: before.and_then(|set| set.reps),
                        last_display_weight: before
                            .and_then(|set| set.weight_kg)
                            .map(|kg| display_weight(kg, unit)),
                        last_duration_secs: before.and_then(|set| set.duration_secs),
                    }
                })
                .collect();
            FfiLiveStrengthExercise {
                category: exercise.exercise_category,
                name: exercise.exercise_name,
                label_key: entry.map_or_else(String::new, |e| e.label_key.to_string()),
                display_name: crate::strength::muscles::exercise_display_name(
                    exercise.exercise_category,
                    exercise.exercise_name,
                ),
                equipment: entry.map_or("other", |e| e.equipment.slug()).to_string(),
                one_sided: entry.is_some_and(|e| e.one_sided),
                group_no: exercise.group_no,
                rest_secs: exercise.rest_secs,
                volume: done_working_volume(&exercise.sets, unit),
                sets,
                last_days_ago: last.map(|last| last.days_ago),
                weighted: any_weight
                    || entry.is_some_and(|e| e.equipment != catalogue::Equipment::Bodyweight),
                timed: !any_reps
                    && (any_duration
                        || catalogue::is_hold(exercise.exercise_category, exercise.exercise_name)),
                rest_after_secs: session.rest_secs_after(index as u32),
            }
        })
        .collect();
    Ok(FfiLiveStrengthSession {
        id: session.id.clone(),
        weight_unit: unit,
        begun: session.started_at.is_some(),
        started_at: session.started_at.map(|at| at as f64),
        ended_at: session.ended_at.map(|at| at as f64),
        stale_after: session.stale_after().map(|at| at as f64),
        last_tick_at: session.last_tick().map(|at| at as f64),
        exercises,
        groups: session
            .groups
            .iter()
            .map(|group| FfiLiveStrengthGroup {
                group_no: group.group_no,
                rest_secs: group.rest_secs,
                rest_after_secs: session
                    .exercises
                    .iter()
                    .position(|exercise| exercise.group_no == Some(group.group_no))
                    .map_or(group.rest_secs, |first| {
                        session.rest_secs_after(first as u32)
                    }),
            })
            .collect(),
        current_exercise: session.current_exercise,
        current_set: session.current_set,
        rest_started_at: session.rest_started_at.map(|at| at as f64),
        notes: session.notes.clone(),
        sets_done: count(
            session
                .exercises
                .iter()
                .flat_map(|e| &e.sets)
                .filter(|s| s.done),
        ),
        set_count: count(session.exercises.iter().flat_map(|e| &e.sets)),
        working_sets_done: count(
            session
                .exercises
                .iter()
                .flat_map(|e| &e.sets)
                .filter(|s| s.done && !s.warm_up),
        ),
        volume: session
            .exercises
            .iter()
            .map(|e| done_working_volume(&e.sets, unit))
            .sum(),
        heart_rate_avg: session.average_heart_rate().map(u32::from),
        last_done_exercise: last_done_exercise(session),
    })
}

fn outcome_to_ffi(
    outcome: LiveOutcome,
    unit: WeightUnit,
    conn: &Connection,
) -> rusqlite::Result<FfiLiveStrengthOutcome> {
    Ok(FfiLiveStrengthOutcome {
        session: session_to_ffi(&outcome.session, unit, conn)?,
        focus: focus_to_ffi(
            outcome
                .session
                .focus_state(unit, &strength_equipment::read(conn)?),
        ),
        prefilled_days_ago: outcome.prefilled_days_ago,
        carried_to: outcome.carried_to,
    })
}

fn missing(kind: FfiLiveEditKind, field: &str) -> VeloqError {
    VeloqError::ParseError {
        msg: format!("a {kind:?} edit needs {field}"),
    }
}

fn whole(kind: FfiLiveEditKind, field: &str, value: Option<f64>) -> Result<i32, VeloqError> {
    let value = value.ok_or_else(|| missing(kind, field))?;
    if value.fract() == 0.0 && value.abs() <= f64::from(i32::MAX) {
        Ok(value as i32)
    } else {
        Err(VeloqError::ParseError {
            msg: format!("a {kind:?} edit needs a whole number for {field}"),
        })
    }
}

fn reps_or_secs(kind: FfiLiveEditKind, value: Option<f64>) -> Result<Option<u32>, VeloqError> {
    value
        .map(|_| {
            u32::try_from(whole(kind, "a value", value)?).map_err(|_| VeloqError::ParseError {
                msg: format!("a {kind:?} edit needs a value of zero or more"),
            })
        })
        .transpose()
}

/// The change an edit record asks for, or the field it lacks.
fn live_edit(edit: &FfiLiveEdit, unit: WeightUnit) -> Result<LiveEdit, VeloqError> {
    use FfiLiveEditKind as Kind;
    let kind = edit.kind;
    let exercise = || edit.exercise.ok_or_else(|| missing(kind, "an exercise"));
    let set = || edit.set.ok_or_else(|| missing(kind, "a set"));
    let direction = || whole(kind, "a direction", edit.value);
    Ok(match kind {
        Kind::Begin => LiveEdit::Begin,
        Kind::Stop => LiveEdit::Stop {
            at_last_set: edit.flag.unwrap_or(false),
        },
        Kind::Resume => LiveEdit::Resume,
        Kind::AddExercise => LiveEdit::AddExercise {
            category: edit
                .category
                .and_then(|category| u16::try_from(category).ok())
                .ok_or_else(|| missing(kind, "a category"))?,
            name: edit.name.and_then(|name| u16::try_from(name).ok()),
        },
        Kind::RemoveExercise => LiveEdit::RemoveExercise {
            exercise: exercise()?,
        },
        Kind::MoveExercise => LiveEdit::MoveExercise {
            from: exercise()?,
            to: edit.to.ok_or_else(|| missing(kind, "a place to move to"))?,
        },
        Kind::Group => LiveEdit::Group {
            exercise: exercise()?,
            onto: edit
                .to
                .ok_or_else(|| missing(kind, "an exercise to join"))?,
        },
        Kind::Ungroup => LiveEdit::Ungroup {
            exercise: exercise()?,
        },
        Kind::ExerciseRest => LiveEdit::ExerciseRest {
            exercise: exercise()?,
            secs: reps_or_secs(kind, edit.value)?,
        },
        Kind::GroupRest => LiveEdit::GroupRest {
            group_no: edit.group_no.ok_or_else(|| missing(kind, "a group"))?,
            secs: reps_or_secs(kind, edit.value)?,
        },
        Kind::AddSet => LiveEdit::AddSet {
            exercise: exercise()?,
            after: edit.set,
        },
        Kind::RemoveSet => LiveEdit::RemoveSet {
            exercise: exercise()?,
            set: set()?,
        },
        Kind::StepReps => LiveEdit::StepReps {
            exercise: exercise()?,
            set: set()?,
            direction: direction()?,
        },
        Kind::StepWeight => LiveEdit::StepWeight {
            exercise: exercise()?,
            set: set()?,
            direction: direction()?,
            unit,
        },
        Kind::StepDuration => LiveEdit::StepDuration {
            exercise: exercise()?,
            set: set()?,
            direction: direction()?,
        },
        Kind::SetReps => LiveEdit::SetReps {
            exercise: exercise()?,
            set: set()?,
            value: reps_or_secs(kind, edit.value)?,
        },
        Kind::SetWeight => LiveEdit::SetWeight {
            exercise: exercise()?,
            set: set()?,
            value: edit.value,
        },
        Kind::SetWeightEntered => LiveEdit::SetWeight {
            exercise: exercise()?,
            set: set()?,
            value: edit.value.map(|entered| stored_weight_kg(entered, unit)),
        },
        Kind::SetDuration => LiveEdit::SetDuration {
            exercise: exercise()?,
            set: set()?,
            value: edit.value,
        },
        Kind::SetSide => LiveEdit::SetSide {
            exercise: exercise()?,
            set: set()?,
            side: edit.text.clone(),
        },
        Kind::SetWarmUp => LiveEdit::SetWarmUp {
            exercise: exercise()?,
            set: set()?,
            warm_up: edit.flag.unwrap_or(false),
        },
        Kind::SelectSet => LiveEdit::SelectSet {
            exercise: exercise()?,
            set: set()?,
        },
        Kind::CompleteSet => LiveEdit::CompleteSet {
            exercise: exercise()?,
            set: set()?,
            done: reps_or_secs(kind, edit.value)?,
        },
        Kind::ReopenSet => LiveEdit::ReopenSet {
            exercise: exercise()?,
            set: set()?,
        },
        Kind::StartRest => LiveEdit::StartRest,
        Kind::EndRest => LiveEdit::EndRest,
        Kind::AdjustRest => LiveEdit::AdjustRest {
            direction: direction()?,
        },
        Kind::Undo => LiveEdit::Undo,
    })
}

/// The start screen: whether a session is live, the sessions done the same way
/// before, newest first, and the saved workouts. One read on any connection.
pub(crate) fn start_data(conn: &Connection, now: i64) -> Result<FfiStrengthStartData, VeloqError> {
    let live = read_live(conn)?.is_some();
    let groups = recent(conn, RECENT_GROUP_LIMIT)?
        .into_iter()
        .map(|group| FfiStrengthStartGroup {
            exercise_names: exercises_of(&group.signature)
                .map(|(category, name)| {
                    crate::strength::muscles::exercise_display_name(category, name)
                })
                .collect(),
            signature: group.signature,
            times: group.times,
            last_done_days: ((now - group.last_done).max(0) / SECONDS_PER_DAY) as u32,
            latest_activity_id: group.latest_activity_id,
            muscles: group.muscles,
            equipment: group
                .equipment
                .iter()
                .map(|kind| kind.slug().to_string())
                .collect(),
        })
        .collect();
    let workouts = saved_rows(saved_workouts(conn)?);
    let removed = saved_rows(removed_workouts(conn)?);
    Ok(FfiStrengthStartData {
        live,
        groups,
        workouts,
        removed,
    })
}

fn saved_rows(rows: Vec<SavedWorkout>) -> Vec<FfiStrengthSavedWorkout> {
    rows.into_iter()
        .map(|workout| FfiStrengthSavedWorkout {
            id: workout.id,
            name: workout.name,
            exercise_count: workout.exercise_count,
            set_count: workout.set_count,
        })
        .collect()
}

/// Bring a removed workout back to the saved list as it was.
pub(crate) fn recover_workout(engine: &mut PersistentEngine, id: &str) -> Result<(), VeloqError> {
    engine
        .recover_strength_workout(id)
        .map_err(|error| match error {
            SavedError::NoSuchWorkout(_) => VeloqError::NotFound {
                msg: error.to_string(),
            },
            other => database(other),
        })
}

/// One edit to the live session, weights read and entered in the athlete's unit.
pub(crate) fn edit_session(
    engine: &PersistentEngine,
    edit: &FfiLiveEdit,
    now: i64,
) -> Result<FfiLiveStrengthOutcome, VeloqError> {
    let unit = engine.athlete_weight_unit()?;
    let change = live_edit(edit, unit)?;
    engine
        .edit_live_strength_session(&change, now)
        .map_err(VeloqError::from)
        .and_then(|outcome| outcome_to_ffi(outcome, unit, &engine.db).map_err(database))
}

/// One heart rate reading for the live session. True when it was kept: a
/// reading is dropped when no session is live or begun, and when it is no heart rate.
pub(crate) fn record_heart_rate(
    engine: &PersistentEngine,
    bpm: u32,
    now: i64,
) -> Result<bool, VeloqError> {
    engine.record_live_heart_rate(bpm, now).map_err(database)
}

fn start_session(
    engine: &PersistentEngine,
    kind: FfiStrengthStartKind,
    id: Option<String>,
    now: i64,
) -> Result<FfiLiveStrengthSession, VeloqError> {
    let source = || {
        id.clone().ok_or_else(|| VeloqError::ParseError {
            msg: format!("a {kind:?} start needs an id"),
        })
    };
    let started =
        match kind {
            FfiStrengthStartKind::Blank => {
                engine.start_live_strength_session(&StartFrom::Blank, now)?
            }
            FfiStrengthStartKind::Session => {
                engine.start_live_strength_session(&StartFrom::Session(source()?), now)?
            }
            FfiStrengthStartKind::Activity => {
                engine.start_live_strength_session(&StartFrom::Activity(source()?), now)?
            }
            FfiStrengthStartKind::Workout => engine
                .start_strength_workout(&source()?, now)
                .map_err(|error| match error {
                    crate::persistence::strength_saved::SavedError::Live(live) => {
                        VeloqError::from(live)
                    }
                    other => VeloqError::NotFound {
                        msg: other.to_string(),
                    },
                })?,
        };
    session_to_ffi(&started, engine.athlete_weight_unit()?, &engine.db).map_err(database)
}

#[uniffi::export]
impl StrengthManager {
    /// What the strength start screen shows: whether a session is live, the
    /// sessions done the same way before with their muscles and equipment, and
    /// the saved workouts. `now` is epoch seconds.
    fn get_strength_start_data(&self, now: f64) -> Result<FfiStrengthStartData, VeloqError> {
        with_reader(|conn| start_data(conn, crate::ffi_types::int_from_wire(now)))?
    }

    /// Put a removed workout back in the saved list, with its exercises and its
    /// place in the list. An id that is not a removed workout is not found.
    fn recover_strength_workout(&self, id: String) -> Result<(), VeloqError> {
        with_engine(|engine| recover_workout(engine, &id))?
    }

    /// The session being recorded, or none. A restarted app calls this to pick
    /// up where it was.
    fn get_live_strength_session(&self) -> Result<Option<FfiLiveStrengthSession>, VeloqError> {
        with_reader(|conn| {
            let unit = athlete_weight_unit_on(conn)?;
            read_live(conn)?
                .map(|session| session_to_ffi(&session, unit, conn).map_err(database))
                .transpose()
        })?
    }

    /// What the focus view and the lock screen show of the live session, weights in the
    /// athlete's unit, or none when no session is live.
    fn get_live_focus_state(&self) -> Result<Option<FfiFocusState>, VeloqError> {
        with_reader_try(|conn| {
            let unit = athlete_weight_unit_on(conn)?;
            let setup = strength_equipment::read(conn)?;
            read_live(conn)
                .map(|found| found.map(|session| focus_to_ffi(session.focus_state(unit, &setup))))
        })
    }

    /// Start the live session from nothing, a session, a library activity or a
    /// saved workout, begun at `now` with nothing done. Refused while one is live.
    fn start_live_strength_session(
        &self,
        kind: FfiStrengthStartKind,
        id: Option<String>,
        now: f64,
    ) -> Result<FfiLiveStrengthSession, VeloqError> {
        with_engine(|engine| start_session(engine, kind, id, crate::ffi_types::int_from_wire(now)))?
    }

    /// Start the live session from the lines of a planned workout: each line
    /// that reads as an exercise becomes one with its planned sets, a rest line
    /// sets the rest after the exercise before it, and any other line is kept
    /// as a session note. Refused while one is live.
    fn start_live_strength_session_from_plan(
        &self,
        lines: Vec<String>,
        now: f64,
    ) -> Result<FfiLiveStrengthSession, VeloqError> {
        with_engine(|engine| {
            let started = engine.start_live_strength_session(
                &StartFrom::Plan(lines),
                crate::ffi_types::int_from_wire(now),
            )?;
            session_to_ffi(
                &started,
                engine.athlete_weight_unit().map_err(database)?,
                &engine.db,
            )
            .map_err(database)
        })?
    }

    /// Make one change to the live session and answer it as it now stands. A
    /// refused change leaves the session as it was.
    fn edit_live_strength_session(
        &self,
        edit: FfiLiveEdit,
        now: f64,
    ) -> Result<FfiLiveStrengthOutcome, VeloqError> {
        with_engine(|engine| edit_session(engine, &edit, crate::ffi_types::int_from_wire(now)))?
    }

    /// Keep one heart rate reading, taken at `now` epoch seconds, on the live
    /// session. Answers whether it was kept; a reading with no live session,
    /// one stored before its start began it, or that is no heart rate, is dropped.
    fn record_live_heart_rate(&self, bpm: u32, now: f64) -> Result<bool, VeloqError> {
        with_engine(|engine| record_heart_rate(engine, bpm, crate::ffi_types::int_from_wire(now)))?
    }

    /// Drop the live session and everything in it; the library is unchanged.
    fn discard_live_strength_session(&self) -> Result<(), VeloqError> {
        with_engine_try(|engine| engine.discard_live_strength_session())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fit::FitExerciseSet;
    use crate::strength::recording::FinishRecording;
    use tempfile::TempDir;

    const DAY: i64 = 86_400;
    const NOW: i64 = 1_800_000_000;
    const BENCH: (u16, u16) = (0, 1);
    const ROW: (u16, u16) = (23, 2);
    const SIT_UP: (u16, u16) = (27, 37);
    const PLANK: (u16, u16) = (19, 43);

    fn engine() -> (TempDir, PersistentEngine) {
        let dir = TempDir::new().unwrap();
        let engine = PersistentEngine::new(dir.path().join("routes.db").to_str().unwrap()).unwrap();
        (dir, engine)
    }

    fn edit(kind: FfiLiveEditKind) -> FfiLiveEdit {
        FfiLiveEdit {
            kind,
            exercise: None,
            set: None,
            to: None,
            group_no: None,
            category: None,
            name: None,
            value: None,
            text: None,
            flag: None,
        }
    }

    fn logged(order: u32, exercise: (u16, u16), reps: u16, weight: f64) -> FitExerciseSet {
        FitExerciseSet {
            set_order: order,
            exercise_category: exercise.0,
            exercise_name: Some(exercise.1),
            set_type: 0,
            repetitions: Some(reps),
            weight_kg: Some(weight),
            duration_secs: None,
            start_time: None,
            corrected_from: None,
        }
    }

    fn watch_session(engine: &PersistentEngine, id: &str, date: i64, sets: &[FitExerciseSet]) {
        engine
            .db
            .execute(
                "INSERT OR REPLACE INTO activity_metrics
                 (activity_id, name, date, distance, moving_time, elapsed_time,
                  elevation_gain, sport_type)
                 VALUES (?1, 'Weights', ?2, 0, 0, 0, 0, 'WeightTraining')",
                rusqlite::params![id, date],
            )
            .unwrap();
        engine.store_exercise_sets(id, sets).unwrap();
    }

    fn live_read(engine: &PersistentEngine) -> FfiLiveStrengthSession {
        let session = engine.live_strength_session().unwrap().unwrap();
        session_to_ffi(&session, WeightUnit::Kilogram, &engine.db).unwrap()
    }

    fn apply(engine: &PersistentEngine, edit: LiveEdit) {
        engine.edit_live_strength_session(&edit, NOW).unwrap();
    }

    /// Add the exercise, and a first set when it comes with none.
    fn add_exercise(engine: &PersistentEngine, exercise: (u16, u16)) {
        apply(
            engine,
            LiveEdit::AddExercise {
                category: exercise.0,
                name: Some(exercise.1),
            },
        );
        let index = engine
            .live_strength_session()
            .unwrap()
            .unwrap()
            .exercises
            .len() as u32
            - 1;
        let sets = live_read(engine).exercises[index as usize].sets.len();
        if sets == 0 {
            apply(
                engine,
                LiveEdit::AddSet {
                    exercise: index,
                    after: None,
                },
            );
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_read_counts_sets_and_the_volume_of_done_working_sets() {
        let (_dir, engine) = engine();
        engine
            .start_live_strength_session(&StartFrom::Blank, NOW)
            .unwrap();
        add_exercise(&engine, BENCH);
        for _ in 0..2 {
            apply(
                &engine,
                LiveEdit::AddSet {
                    exercise: 0,
                    after: None,
                },
            );
        }
        for (set, reps, weight) in [(0, 10, 20.0), (1, 5, 100.0), (2, 5, 100.0)] {
            apply(
                &engine,
                LiveEdit::SetReps {
                    exercise: 0,
                    set,
                    value: Some(reps),
                },
            );
            apply(
                &engine,
                LiveEdit::SetWeight {
                    exercise: 0,
                    set,
                    value: Some(weight),
                },
            );
        }
        apply(
            &engine,
            LiveEdit::SetWarmUp {
                exercise: 0,
                set: 0,
                warm_up: true,
            },
        );
        apply(
            &engine,
            LiveEdit::CompleteSet {
                exercise: 0,
                set: 0,
                done: None,
            },
        );
        apply(
            &engine,
            LiveEdit::CompleteSet {
                exercise: 0,
                set: 1,
                done: None,
            },
        );

        let read = live_read(&engine);
        assert_eq!(read.set_count, 3);
        assert_eq!(read.sets_done, 2);
        assert_eq!(read.working_sets_done, 1);
        assert!(read.last_tick_at.is_some());
        assert_eq!(read.volume, 500.0);
        assert_eq!(read.exercises[0].volume, 500.0);
        assert_eq!(read.last_done_exercise, Some(0));
        assert_eq!(read.heart_rate_avg, None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn each_set_reads_last_time_s_figure_by_working_set_index() {
        let (_dir, engine) = engine();
        watch_session(
            &engine,
            "earlier",
            NOW - 3 * DAY,
            &[
                logged(0, BENCH, 10, 40.0),
                logged(1, BENCH, 8, 45.0),
                logged(2, BENCH, 6, 50.0),
            ],
        );
        engine
            .start_live_strength_session(&StartFrom::Blank, NOW)
            .unwrap();
        add_exercise(&engine, BENCH);
        apply(
            &engine,
            LiveEdit::AddSet {
                exercise: 0,
                after: None,
            },
        );

        let read = live_read(&engine);
        let lift = &read.exercises[0];
        assert_eq!(lift.last_days_ago, Some(3));
        let last: Vec<_> = lift
            .sets
            .iter()
            .map(|set| (set.working_no, set.last_reps, set.last_display_weight))
            .collect();
        assert_eq!(
            last,
            [
                (Some(1), Some(10), Some(40.0)),
                (Some(2), Some(8), Some(45.0)),
                (Some(3), Some(6), Some(50.0)),
                (Some(4), None, None),
            ]
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_bodyweight_lift_reads_unweighted_until_a_set_carries_weight() {
        let (_dir, engine) = engine();
        engine
            .start_live_strength_session(&StartFrom::Blank, NOW)
            .unwrap();
        add_exercise(&engine, SIT_UP);
        add_exercise(&engine, BENCH);
        apply(
            &engine,
            LiveEdit::AddExercise {
                category: 60_000,
                name: None,
            },
        );
        apply(
            &engine,
            LiveEdit::AddSet {
                exercise: 2,
                after: None,
            },
        );
        let read = live_read(&engine);
        assert_eq!(read.exercises[0].equipment, "bodyweight");
        assert!(!read.exercises[0].weighted);
        assert!(read.exercises[1].weighted);
        assert!(!read.exercises[2].weighted);
        assert_eq!(read.exercises[0].last_days_ago, None);

        apply(
            &engine,
            LiveEdit::SetWeight {
                exercise: 0,
                set: 0,
                value: Some(10.0),
            },
        );
        apply(
            &engine,
            LiveEdit::SetWeight {
                exercise: 2,
                set: 0,
                value: Some(10.0),
            },
        );
        let read = live_read(&engine);
        assert!(read.exercises[0].weighted);
        assert!(read.exercises[2].weighted);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_first_time_plank_reads_timed() {
        let (_dir, engine) = engine();
        engine
            .start_live_strength_session(&StartFrom::Blank, NOW)
            .unwrap();
        add_exercise(&engine, PLANK);
        add_exercise(&engine, BENCH);
        let read = live_read(&engine);
        assert!(read.exercises[0].timed);
        assert!(!read.exercises[1].timed);

        apply(
            &engine,
            LiveEdit::SetReps {
                exercise: 0,
                set: 0,
                value: Some(5),
            },
        );
        assert!(!live_read(&engine).exercises[0].timed);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_lift_with_durations_and_no_reps_reads_timed() {
        let (_dir, engine) = engine();
        engine
            .start_live_strength_session(&StartFrom::Blank, NOW)
            .unwrap();
        add_exercise(&engine, BENCH);
        apply(
            &engine,
            LiveEdit::SetDuration {
                exercise: 0,
                set: 0,
                value: Some(30.0),
            },
        );
        assert!(live_read(&engine).exercises[0].timed);
        apply(
            &engine,
            LiveEdit::SetReps {
                exercise: 0,
                set: 0,
                value: Some(8),
            },
        );
        assert!(!live_read(&engine).exercises[0].timed);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn warm_ups_take_no_working_number() {
        let (_dir, engine) = engine();
        engine
            .start_live_strength_session(&StartFrom::Blank, NOW)
            .unwrap();
        add_exercise(&engine, BENCH);
        for _ in 0..2 {
            apply(
                &engine,
                LiveEdit::AddSet {
                    exercise: 0,
                    after: None,
                },
            );
        }
        assert_eq!(live_read(&engine).exercises[0].sets.len(), 3);
        apply(
            &engine,
            LiveEdit::SetWarmUp {
                exercise: 0,
                set: 0,
                warm_up: true,
            },
        );
        let numbers: Vec<_> = live_read(&engine).exercises[0]
            .sets
            .iter()
            .map(|set| set.working_no)
            .collect();
        assert_eq!(numbers, [None, Some(1), Some(2)]);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_lift_added_mid_workout_reads_its_last_time() {
        let (_dir, engine) = engine();
        watch_session(
            &engine,
            "earlier",
            NOW - 5 * DAY,
            &[logged(0, ROW, 12, 30.0)],
        );
        engine
            .start_live_strength_session(&StartFrom::Blank, NOW)
            .unwrap();
        add_exercise(&engine, BENCH);
        assert_eq!(live_read(&engine).exercises[0].last_days_ago, None);
        add_exercise(&engine, ROW);
        let read = live_read(&engine);
        assert_eq!(read.exercises[1].last_days_ago, Some(5));
        assert_eq!(read.exercises[1].sets[0].last_reps, Some(12));
        assert_eq!(read.exercises[0].last_days_ago, None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_rest_that_applies_is_the_groups_else_the_lifts_and_none_when_off() {
        let (_dir, engine) = engine();
        engine
            .start_live_strength_session(&StartFrom::Blank, NOW)
            .unwrap();
        add_exercise(&engine, BENCH);
        add_exercise(&engine, ROW);
        add_exercise(&engine, SIT_UP);
        apply(
            &engine,
            LiveEdit::Group {
                exercise: 1,
                onto: 0,
            },
        );
        apply(
            &engine,
            LiveEdit::ExerciseRest {
                exercise: 0,
                secs: Some(60),
            },
        );
        apply(
            &engine,
            LiveEdit::ExerciseRest {
                exercise: 2,
                secs: Some(45),
            },
        );
        let group = live_read(&engine).exercises[0].group_no.unwrap();
        apply(
            &engine,
            LiveEdit::GroupRest {
                group_no: group,
                secs: Some(120),
            },
        );
        let read = live_read(&engine);
        assert_eq!(read.exercises[0].rest_after_secs, Some(120));
        assert_eq!(read.exercises[1].rest_after_secs, Some(120));
        assert_eq!(read.exercises[2].rest_after_secs, Some(45));
        assert_eq!(read.groups[0].rest_after_secs, Some(120));
        apply(
            &engine,
            LiveEdit::ExerciseRest {
                exercise: 2,
                secs: Some(0),
            },
        );
        assert_eq!(live_read(&engine).exercises[2].rest_after_secs, None);
        apply(
            &engine,
            LiveEdit::ExerciseRest {
                exercise: 2,
                secs: None,
            },
        );
        assert_eq!(live_read(&engine).exercises[2].rest_after_secs, None);
    }

    #[test]
    fn an_edit_that_lacks_a_field_its_kind_reads_is_refused_naming_it() {
        let refused =
            live_edit(&edit(FfiLiveEditKind::StepWeight), WeightUnit::Kilogram).unwrap_err();
        assert!(
            matches!(&refused, VeloqError::ParseError { msg } if msg.contains("an exercise")),
            "{refused:?}"
        );

        let mut step = edit(FfiLiveEditKind::StepWeight);
        step.exercise = Some(0);
        step.set = Some(0);
        let refused = live_edit(&step, WeightUnit::Kilogram).unwrap_err();
        assert!(
            matches!(&refused, VeloqError::ParseError { msg } if msg.contains("a direction")),
            "{refused:?}"
        );
    }

    #[test]
    fn a_stepper_tap_edit_reaches_the_engine_as_a_step_with_its_direction() {
        let mut step = edit(FfiLiveEditKind::StepReps);
        step.exercise = Some(1);
        step.set = Some(2);
        step.value = Some(-1.0);
        assert_eq!(
            live_edit(&step, WeightUnit::Kilogram).unwrap(),
            LiveEdit::StepReps {
                exercise: 1,
                set: 2,
                direction: -1
            }
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_set_with_nothing_to_record_needs_a_value_and_its_tick_is_a_refusal() {
        let (_dir, engine) = engine();
        engine
            .start_live_strength_session(&StartFrom::Blank, NOW)
            .unwrap();
        add_exercise(&engine, BENCH);
        assert!(live_read(&engine).exercises[0].sets[0].needs_value);

        let mut tick = edit(FfiLiveEditKind::CompleteSet);
        tick.exercise = Some(0);
        tick.set = Some(0);
        let refused = edit_session(&engine, &tick, NOW).unwrap_err();
        assert!(
            matches!(&refused, VeloqError::ParseError { msg } if msg.contains("no reps or time")),
            "{refused:?}"
        );
        assert!(!live_read(&engine).exercises[0].sets[0].done);

        apply(
            &engine,
            LiveEdit::AddSet {
                exercise: 0,
                after: None,
            },
        );
        tick.set = Some(1);
        tick.value = Some(5.0);
        edit_session(&engine, &tick, NOW + 10).unwrap();
        let counted = live_read(&engine).exercises[0].sets[1].clone();
        assert!(counted.done);
        assert_eq!(counted.reps, Some(5));

        let mut reps = edit(FfiLiveEditKind::SetReps);
        reps.exercise = Some(0);
        reps.set = Some(0);
        reps.value = Some(8.0);
        let outcome = edit_session(&engine, &reps, NOW).unwrap();
        assert!(!outcome.session.exercises[0].sets[0].needs_value);
    }

    #[test]
    fn a_tick_with_a_count_records_it_on_that_set_alone() {
        let (_dir, engine) = engine();
        engine
            .start_live_strength_session(&StartFrom::Blank, NOW)
            .unwrap();
        add_exercise(&engine, BENCH);
        for _ in 0..2 {
            apply(
                &engine,
                LiveEdit::AddSet {
                    exercise: 0,
                    after: None,
                },
            );
        }
        let mut reps = edit(FfiLiveEditKind::SetReps);
        reps.exercise = Some(0);
        reps.set = Some(0);
        reps.value = Some(6.0);
        edit_session(&engine, &reps, NOW).unwrap();

        let mut tick = edit(FfiLiveEditKind::CompleteSet);
        tick.exercise = Some(0);
        tick.set = Some(0);
        tick.value = Some(4.0);
        let outcome = edit_session(&engine, &tick, NOW + 30).unwrap();
        assert!(outcome.carried_to.is_empty());
        let sets = live_read(&engine).exercises[0].sets.clone();
        assert!(sets[0].done);
        assert_eq!(sets[0].reps, Some(4));
        assert_eq!(sets[1].reps, Some(6));
        assert_eq!(sets[2].reps, Some(6));
        assert!(!sets[1].done);

        let mut plain = edit(FfiLiveEditKind::CompleteSet);
        plain.exercise = Some(0);
        plain.set = Some(1);
        edit_session(&engine, &plain, NOW + 60).unwrap();
        let sets = live_read(&engine).exercises[0].sets.clone();
        assert!(sets[1].done);
        assert_eq!(sets[1].reps, Some(6));
    }

    #[test]
    fn a_timed_set_ended_with_a_time_records_that_time() {
        let (_dir, engine) = engine();
        engine
            .start_live_strength_session(&StartFrom::Blank, NOW)
            .unwrap();
        add_exercise(&engine, PLANK);
        let mut duration = edit(FfiLiveEditKind::SetDuration);
        duration.exercise = Some(0);
        duration.set = Some(0);
        duration.value = Some(30.0);
        edit_session(&engine, &duration, NOW).unwrap();

        let mut tick = edit(FfiLiveEditKind::CompleteSet);
        tick.exercise = Some(0);
        tick.set = Some(0);
        tick.value = Some(22.0);
        edit_session(&engine, &tick, NOW + 30).unwrap();
        let set = live_read(&engine).exercises[0].sets[0].clone();
        assert!(set.done);
        assert_eq!(set.duration_secs, Some(22.0));
        assert_eq!(set.reps, None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_change_answers_the_index_of_each_set_it_carried_to() {
        let (_dir, engine) = engine();
        engine
            .start_live_strength_session(&StartFrom::Blank, NOW)
            .unwrap();
        add_exercise(&engine, BENCH);
        apply(
            &engine,
            LiveEdit::AddSet {
                exercise: 0,
                after: None,
            },
        );

        let mut reps = edit(FfiLiveEditKind::SetReps);
        reps.exercise = Some(0);
        reps.set = Some(0);
        reps.value = Some(8.0);
        let outcome = edit_session(&engine, &reps, NOW).unwrap();
        assert_eq!(outcome.carried_to, vec![1]);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_zero_count_or_a_negative_weight_is_refused_and_the_set_keeps_its_value() {
        let (_dir, engine) = engine();
        engine
            .start_live_strength_session(&StartFrom::Blank, NOW)
            .unwrap();
        add_exercise(&engine, BENCH);

        let mut reps = edit(FfiLiveEditKind::SetReps);
        reps.exercise = Some(0);
        reps.set = Some(0);
        reps.value = Some(8.0);
        edit_session(&engine, &reps, NOW).unwrap();

        reps.value = Some(0.0);
        assert!(matches!(
            edit_session(&engine, &reps, NOW),
            Err(VeloqError::ParseError { .. })
        ));

        let mut tick = edit(FfiLiveEditKind::CompleteSet);
        tick.exercise = Some(0);
        tick.set = Some(0);
        tick.value = Some(0.0);
        assert!(matches!(
            edit_session(&engine, &tick, NOW),
            Err(VeloqError::ParseError { .. })
        ));
        assert!(!live_read(&engine).exercises[0].sets[0].done);

        let mut weight = edit(FfiLiveEditKind::SetWeight);
        weight.exercise = Some(0);
        weight.set = Some(0);
        weight.value = Some(-5.0);
        assert!(matches!(
            edit_session(&engine, &weight, NOW),
            Err(VeloqError::ParseError { .. })
        ));
        assert_eq!(live_read(&engine).exercises[0].sets[0].reps, Some(8));
        assert_eq!(live_read(&engine).exercises[0].sets[0].weight_kg, None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_value_that_is_not_a_whole_count_is_refused() {
        let mut reps = edit(FfiLiveEditKind::SetReps);
        reps.exercise = Some(0);
        reps.set = Some(0);
        reps.value = Some(8.5);
        assert!(matches!(
            live_edit(&reps, WeightUnit::Kilogram),
            Err(VeloqError::ParseError { .. })
        ));
        reps.value = Some(-3.0);
        assert!(matches!(
            live_edit(&reps, WeightUnit::Kilogram),
            Err(VeloqError::ParseError { .. })
        ));
        let mut tick = edit(FfiLiveEditKind::CompleteSet);
        tick.exercise = Some(0);
        tick.set = Some(0);
        tick.value = Some(8.5);
        assert!(matches!(
            live_edit(&tick, WeightUnit::Kilogram),
            Err(VeloqError::ParseError { .. })
        ));
        reps.value = None;
        assert_eq!(
            live_edit(&reps, WeightUnit::Kilogram).unwrap(),
            LiveEdit::SetReps {
                exercise: 0,
                set: 0,
                value: None
            }
        );
    }

    #[test]
    fn the_start_screen_offers_past_groups_with_their_exercises_and_equipment() {
        let (_dir, engine) = engine();
        watch_session(
            &engine,
            "watch-1",
            NOW - 3 * DAY,
            &[logged(0, BENCH, 10, 40.0), logged(1, ROW, 12, 30.0)],
        );

        let data = start_data(&engine.db, NOW).unwrap();

        assert!(!data.live);
        assert_eq!(data.groups.len(), 1);
        let group = &data.groups[0];
        assert_eq!(group.latest_activity_id, "watch-1");
        assert_eq!(group.last_done_days, 3);
        assert_eq!(group.times, 1);
        assert_eq!(group.exercise_names.len(), 2);
        assert!(group.exercise_names[0].contains("Bench Press"));
        assert!(group.equipment.contains(&"barbell".to_string()));
        assert!(!group.muscles.is_empty());
        assert!(data.workouts.is_empty());
    }

    #[test]
    fn a_session_started_from_a_group_is_offered_back_as_live_and_edited_through_the_record() {
        let (_dir, engine) = engine();
        watch_session(
            &engine,
            "watch-1",
            NOW - DAY,
            &[
                logged(0, BENCH, 10, 40.0),
                logged(1, BENCH, 10, 40.0),
                logged(2, ROW, 12, 30.0),
            ],
        );

        let started = start_session(
            &engine,
            FfiStrengthStartKind::Activity,
            Some("watch-1".to_string()),
            NOW,
        )
        .unwrap();
        assert_eq!(started.exercises.len(), 2);
        assert_eq!(started.exercises[0].equipment, "barbell");
        assert_eq!(started.exercises[0].sets.len(), 2);
        assert!(started.begun);
        assert!(start_data(&engine.db, NOW).unwrap().live);

        let mut plus = edit(FfiLiveEditKind::AddSet);
        plus.exercise = Some(0);
        plus.set = Some(0);
        let outcome = engine
            .edit_live_strength_session(&live_edit(&plus, WeightUnit::Kilogram).unwrap(), NOW)
            .map(|outcome| outcome_to_ffi(outcome, WeightUnit::Kilogram, &engine.db).unwrap())
            .unwrap();
        assert_eq!(outcome.session.exercises[0].sets.len(), 3);

        let mut step = edit(FfiLiveEditKind::StepWeight);
        step.exercise = Some(0);
        step.set = Some(0);
        step.value = Some(-1.0);
        let outcome = engine
            .edit_live_strength_session(&live_edit(&step, WeightUnit::Kilogram).unwrap(), NOW)
            .map(|outcome| outcome_to_ffi(outcome, WeightUnit::Kilogram, &engine.db).unwrap())
            .unwrap();
        let weights: Vec<_> = outcome.session.exercises[0]
            .sets
            .iter()
            .map(|set| set.weight_kg)
            .collect();
        assert_eq!(weights, [Some(37.5), Some(37.5), Some(37.5)]);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_reading_after_start_reaches_the_saved_session_and_its_fit_rows() {
        let (_dir, engine) = engine();
        engine
            .start_live_strength_session(&StartFrom::Blank, NOW)
            .unwrap();
        assert!(record_heart_rate(&engine, 100, NOW + 1).unwrap());
        assert!(record_heart_rate(&engine, 120, NOW + 2).unwrap());
        assert!(!record_heart_rate(&engine, 0, NOW + 3).unwrap());

        let session_id = engine.live_strength_session().unwrap().unwrap().id;
        engine
            .edit_live_strength_session(
                &LiveEdit::AddExercise {
                    category: BENCH.0,
                    name: Some(BENCH.1),
                },
                NOW + 3,
            )
            .unwrap();
        for edit in [
            LiveEdit::AddSet {
                exercise: 0,
                after: None,
            },
            LiveEdit::SetReps {
                exercise: 0,
                set: 0,
                value: Some(5),
            },
            LiveEdit::CompleteSet {
                exercise: 0,
                set: 0,
                done: None,
            },
        ] {
            engine.edit_live_strength_session(&edit, NOW + 4).unwrap();
        }
        let dir = TempDir::new().unwrap();
        engine
            .finish_strength_recording(&FinishRecording {
                recording_id: "hr",
                name: "Strength",
                athlete_id: None,
                now: NOW + 60,
                rpe: None,
                keep_on_device: true,
                files_root: dir.path(),
                save_as_workout: false,
            })
            .unwrap();
        let stored = engine.get_strength_session(&session_id).unwrap().unwrap();
        assert_eq!(stored.average_heart_rate(), Some(110));
        assert_eq!(stored.max_heart_rate(), Some(120));
        assert_eq!(stored.fit_heart_rate().len(), 2);
    }

    #[test]
    fn a_pound_athlete_steps_enters_and_reads_weight_in_pounds() {
        let (_dir, engine) = engine();
        watch_session(
            &engine,
            "watch-1",
            NOW - DAY,
            &[logged(0, BENCH, 10, 40.0), logged(1, BENCH, 10, 40.0)],
        );
        engine
            .set_setting("veloq-unit-preference", "imperial")
            .unwrap();
        let started = start_session(
            &engine,
            FfiStrengthStartKind::Activity,
            Some("watch-1".to_string()),
            NOW,
        )
        .unwrap();
        assert_eq!(started.weight_unit, WeightUnit::Pound);
        assert_eq!(started.exercises[0].sets[0].display_weight, Some(88.2));

        let focus = engine.live_focus_state().unwrap().unwrap();
        let current = focus.current.unwrap();
        assert_eq!(current.display_weight, Some(88.2));
        assert_eq!(current.weight_step, 5.0);
        assert_eq!(
            current.weight_up_kg,
            stored_weight_kg(93.2, WeightUnit::Pound)
        );

        let mut step = edit(FfiLiveEditKind::StepWeight);
        step.exercise = Some(0);
        step.set = Some(0);
        step.value = Some(1.0);
        let stepped = edit_session(&engine, &step, NOW).unwrap();
        let set = &stepped.session.exercises[0].sets[0];
        assert_eq!(set.display_weight, Some(93.2));
        assert_eq!(
            set.weight_kg,
            Some(stored_weight_kg(93.2, WeightUnit::Pound))
        );

        let mut entered = edit(FfiLiveEditKind::SetWeightEntered);
        entered.exercise = Some(0);
        entered.set = Some(0);
        entered.value = Some(135.0);
        let typed = edit_session(&engine, &entered, NOW).unwrap();
        let set = &typed.session.exercises[0].sets[0];
        assert_eq!(set.display_weight, Some(135.0));
        assert!((set.weight_kg.unwrap() - 61.234_9).abs() < 1e-3);

        engine
            .set_setting("veloq-unit-preference", "metric")
            .unwrap();
        let metric = edit_session(&engine, &entered, NOW).unwrap();
        assert_eq!(metric.session.weight_unit, WeightUnit::Kilogram);
        assert_eq!(metric.session.exercises[0].sets[0].weight_kg, Some(135.0));
    }

    #[test]
    fn a_start_that_needs_an_id_and_has_none_is_refused() {
        let (_dir, engine) = engine();
        assert!(matches!(
            start_session(&engine, FfiStrengthStartKind::Activity, None, NOW),
            Err(VeloqError::ParseError { .. })
        ));
        assert!(engine.live_strength_session().unwrap().is_none());
    }

    #[test]
    fn a_second_start_while_one_is_live_is_busy_and_an_unknown_source_is_not_found() {
        let (_dir, engine) = engine();
        assert!(matches!(
            start_session(
                &engine,
                FfiStrengthStartKind::Activity,
                Some("nope".to_string()),
                NOW
            ),
            Err(VeloqError::NotFound { .. })
        ));
        start_session(&engine, FfiStrengthStartKind::Blank, None, NOW).unwrap();
        assert!(matches!(
            start_session(&engine, FfiStrengthStartKind::Blank, None, NOW + 1),
            Err(VeloqError::Busy { .. })
        ));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn selecting_a_done_set_through_the_recorder_is_refused_and_changes_nothing() {
        let (_dir, engine) = engine();
        start_session(&engine, FfiStrengthStartKind::Blank, None, NOW).unwrap();
        for change in [
            LiveEdit::AddExercise {
                category: BENCH.0,
                name: Some(BENCH.1),
            },
            LiveEdit::AddSet {
                exercise: 0,
                after: None,
            },
            LiveEdit::SetReps {
                exercise: 0,
                set: 0,
                value: Some(8),
            },
            LiveEdit::CompleteSet {
                exercise: 0,
                set: 0,
                done: None,
            },
        ] {
            engine.edit_live_strength_session(&change, NOW + 1).unwrap();
        }
        let before = engine.live_strength_session().unwrap();

        let mut select = edit(FfiLiveEditKind::SelectSet);
        select.exercise = Some(0);
        select.set = Some(0);
        assert!(matches!(
            edit_session(&engine, &select, NOW + 2),
            Err(VeloqError::Refused { .. })
        ));
        assert_eq!(engine.live_strength_session().unwrap(), before);
    }
}
