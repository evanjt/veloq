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
use crate::persistence::strength::watch_link::watch_pause;
use crate::persistence::strength_equipment;
use crate::persistence::strength_live::{
    LiveEdit, LiveError, LiveOutcome, PlanStep, StartFrom, last_times, read_live, unticked_lifts,
};
use crate::persistence::strength_saved::{
    SavedError, SavedWorkout, removed_workouts, saved_workouts,
};
use crate::persistence::strength_sessions::athlete_weight_unit_on;
use crate::persistence::strength_sessions::{LIVE_HEART_RATE_WINDOW_SECS, StrengthSession};
use crate::persistence::strength_signature::exercises_of;
use crate::persistence::strength_signature::{RECENT_GROUP_LIMIT, recent};
use crate::strength::catalogue;
use crate::strength::focus::{FocusState, last_done_exercise};
use crate::strength::volume::set_volume_kg;
use crate::strength::watch_link::{LinkFacts, WatchStatus, working_no};
use crate::strength::weight::{WeightUnit, display_weight, stored_weight_kg};
use crate::{
    FfiFocusState, FfiLiveEdit, FfiLiveEditKind, FfiLiveHeartRate, FfiLiveStrengthExercise,
    FfiLiveStrengthGroup, FfiLiveStrengthOutcome, FfiLiveStrengthSession, FfiLiveStrengthSet,
    FfiStrengthSavedWorkout, FfiStrengthStartData, FfiStrengthStartGroup, FfiStrengthStartKind,
    FfiStrengthUntickedLift, FfiWatchAnswer,
};
use rusqlite::Connection;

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
            LiveError::InvalidValue | LiveError::NothingToRecord | LiveError::WatchMessage(_) => {
                VeloqError::ParseError {
                    msg: error.to_string(),
                }
            }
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
        can_next_set: state.can_next_set,
        can_previous_set: state.can_previous_set,
        can_next_exercise: state.can_next_exercise,
        session_volumes: state.session_volumes,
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

/// The live session as a screen reads it, with what each set did last time by `last_times`,
/// the heart rate reading judged against the clock.
pub(crate) fn session_to_ffi(
    session: &StrengthSession,
    unit: WeightUnit,
    conn: &Connection,
) -> rusqlite::Result<FfiLiveStrengthSession> {
    session_to_ffi_at(session, unit, conn, chrono::Utc::now().timestamp())
}

/// [`session_to_ffi`] with the time the heart rate reading is judged at.
pub(crate) fn session_to_ffi_at(
    session: &StrengthSession,
    unit: WeightUnit,
    conn: &Connection,
    now: i64,
) -> rusqlite::Result<FfiLiveStrengthSession> {
    let lasts = last_times(conn, session)?;
    let exercises = session
        .exercises
        .iter()
        .enumerate()
        .map(|(index, exercise)| {
            let last = lasts[index].as_ref();
            let entry = exercise
                .exercise_name
                .and_then(|name| catalogue::lookup(exercise.exercise_category, name));
            let any_reps = exercise.sets.iter().any(|set| set.reps.is_some());
            let any_duration = exercise.sets.iter().any(|set| set.duration_secs.is_some());
            let weighted = crate::strength::summary::exercise_weighted(exercise);
            let any_weight = exercise
                .sets
                .iter()
                .any(|set| set.weight_kg.is_some_and(|kg| kg > 0.0));
            let sets = exercise
                .sets
                .iter()
                .enumerate()
                .map(|(index, set)| {
                    let working_no = working_no(&exercise.sets, index);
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
                        from_watch_file: set.from_watch_file,
                        working_no,
                        last_reps: before.and_then(|set| set.reps),
                        last_display_weight: before
                            .and_then(|set| set.weight_kg)
                            .filter(|kg| weighted || *kg > 0.0)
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
    let pause = watch_pause(conn, session, now)?;
    Ok(FfiLiveStrengthSession {
        id: session.id.clone(),
        weight_unit: unit,
        begun: session.started_at.is_some(),
        started_at: session.started_at.map(|at| at as f64),
        ended_at: session.ended_at.map(|at| at as f64),
        watch_paused_at: pause.map(|pause| pause.at as f64),
        watch_finish_offered: pause.is_some_and(|pause| pause.offer),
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
        paired_event_id: session.paired_event_id.map(|event| event as f64),
        line_id: session.line_id.clone(),
        plan_answer: crate::persistence::strength_sessions::settle_state(conn, &session.id)?
            .plan_answer,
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
        latest_heart_rate: session
            .fresh_heart_rate(now)
            .map(|reading| FfiLiveHeartRate {
                bpm: u32::from(reading.bpm),
                at: reading.at as f64,
                fresh_until: (reading.at + LIVE_HEART_RATE_WINDOW_SECS) as f64,
            }),
        heart_rate_trace: session.heart_rate_trace(now),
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
        Kind::Focus => LiveEdit::Focus {
            exercise: exercise()?,
            set: set()?,
        },
        Kind::NextSet => LiveEdit::NextSet,
        Kind::PreviousSet => LiveEdit::PreviousSet,
        Kind::NextExercise => LiveEdit::NextExercise,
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

/// How long the start screen offers a lift that ended with no set ticked.
const UNTICKED_KEPT_SECS: i64 = 24 * 3600;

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
            last_done_days: crate::clock::calendar_days_since(group.last_done, now),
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
    let unticked = unticked_lifts(conn)
        .map_err(database)?
        .into_iter()
        .filter(|(_, _, ended)| crate::clock::wall_of_instant(*ended) > now - UNTICKED_KEPT_SECS)
        .map(|(id, started, ended)| FfiStrengthUntickedLift {
            id,
            started_at: started as f64,
            ended_at: ended as f64,
        })
        .collect();
    Ok(FfiStrengthStartData {
        live,
        groups,
        workouts,
        removed,
        unticked,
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

/// Give each ended lift a start just saved its activity row and plan line, then tell the app and
/// wake the upload schedule for it.
fn after_start(engine: &mut PersistentEngine) {
    if engine.live_undo().settled.is_empty() {
        return;
    }
    engine.place_settled_lifts();
    crate::observer::notify(crate::observer::Announcement::ActivitiesStored);
    crate::observer::notify(crate::observer::Announcement::RecordingsChanged);
    crate::net::upload_schedule::start_or_wake();
}

/// Save the lift in hand when its time has come, on the upload schedule's every wake, which
/// is also the first thing the engine does after an open.
pub(crate) fn settle_due_lift() {
    let now = chrono::Utc::now().timestamp();
    let settled = with_engine(|engine| {
        let context = engine.settle_context()?;
        if engine.write_owed_lift_files(&context, now)? > 0 {
            crate::observer::notify(crate::observer::Announcement::RecordingsChanged);
        }
        let settled = engine.settle_due_lift(now, &context);
        after_start(engine);
        settled
    });
    match settled {
        Ok(Ok(Some(_))) => {
            crate::observer::notify(crate::observer::Announcement::RecordingsChanged);
        }
        Ok(Ok(None)) | Err(_) => {}
        Ok(Err(error)) => log::warn!("veloqrs: [strength] the lift in hand was not saved: {error}"),
    }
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
            FfiStrengthStartKind::Entry => {
                engine.start_live_strength_session(&StartFrom::Entry(source()?), now)?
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
        with_engine(|engine| {
            let started = start_session(engine, kind, id, crate::ffi_types::int_from_wire(now));
            after_start(engine);
            started
        })?
    }

    /// Start the live session from the lines of a planned workout: each line
    /// that reads as an exercise becomes one with its planned sets, a rest line
    /// sets the rest after the exercise before it, and any other line is kept
    /// as a session note. Each line's step length is held beside its text, not
    /// in it. `paired_event_id` is the planned workout's event, which the
    /// recording of the session is paired to. Refused while one is live.
    fn start_live_strength_session_from_plan(
        &self,
        lines: Vec<PlanStep>,
        paired_event_id: Option<f64>,
        line_id: Option<String>,
        now: f64,
    ) -> Result<FfiLiveStrengthSession, VeloqError> {
        with_engine(|engine| {
            let started = engine.start_live_strength_session(
                &StartFrom::Plan {
                    lines,
                    paired_event_id: paired_event_id.map(crate::ffi_types::int_from_wire),
                    line_id,
                },
                crate::ffi_types::int_from_wire(now),
            );
            after_start(engine);
            let started = started?;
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

    /// Say that the review of the lift `session_id` is open, or with `None` that none is. While
    /// it is open the lift is saved only by the athlete or by a new start.
    fn set_lift_review_open(&self, session_id: Option<String>) -> Result<(), VeloqError> {
        with_engine(|engine| engine.set_lift_review_open(session_id))
    }

    /// Keep the name typed in the review of the live lift `session_id`, which the lift is saved
    /// under when a start or its own time saves it. An empty name forgets it. Answers whether
    /// that lift is still the live one.
    fn keep_lift_draft_name(&self, session_id: String, name: String) -> Result<bool, VeloqError> {
        with_engine_try(|engine| engine.keep_lift_draft_name(&session_id, Some(&name)))
    }

    /// Keep the plan entry chosen in the review of the live lift `session_id`, which the lift
    /// answers however it is saved. `None` forgets the choice, so it answers the entry it was
    /// started from. Answers whether that lift is still the live one; an entry with no key is
    /// refused.
    fn keep_lift_plan_answer(
        &self,
        session_id: String,
        answer: Option<crate::strength::plan_answer::FfiPlanAnswer>,
    ) -> Result<bool, VeloqError> {
        with_engine_try(|engine| engine.keep_lift_plan_answer(&session_id, answer.as_ref()))
    }

    /// Save the live lift `session_id` from its review: its FIT under `files_root`, the session
    /// finished, its recording row, its activity row and the plan entry it answers, in the one
    /// save a lift that saves itself takes. `name_typed` says the athlete changed the suggested
    /// name, and `keep_on_device` keeps the row on the phone. `NoSets` when no set was done, with
    /// nothing changed. Refused as not found when that lift is no longer the live one.
    fn save_reviewed_lift(
        &self,
        session_id: String,
        name: String,
        name_typed: bool,
        keep_on_device: bool,
        files_root: String,
        now: f64,
    ) -> Result<super::recordings::FfiStrengthFinish, VeloqError> {
        use crate::strength::recording::{FinishError, Reviewed, StrengthFinish};
        let files_root = crate::net::transport::strip_file_scheme(&files_root).to_string();
        crate::net::upload_recording::set_files_root(&files_root);
        let answer = with_engine(|engine| {
            let context = engine.settle_context().map_err(FinishError::from)?;
            let reviewed = Reviewed {
                name: &name,
                name_typed,
                keep_on_device,
            };
            let saved = engine.save_reviewed_lift(
                &session_id,
                &reviewed,
                crate::ffi_types::int_from_wire(now),
                &context,
            );
            if matches!(saved, Ok(StrengthFinish::Finished(_))) {
                crate::observer::notify(crate::observer::Announcement::ActivitiesStored);
                crate::observer::notify(crate::observer::Announcement::RecordingsChanged);
            }
            saved
        })?;
        match answer {
            Ok(StrengthFinish::Finished(entry)) => {
                Ok(super::recordings::FfiStrengthFinish::Finished { entry: *entry })
            }
            Ok(StrengthFinish::NoSets) => Ok(super::recordings::FfiStrengthFinish::NoSets),
            Err(error @ FinishError::NoLiveSession) => Err(VeloqError::NotFound {
                msg: error.to_string(),
            }),
            Err(error) => Err(VeloqError::database(error.to_string())),
        }
    }

    /// Remove a lift that ended with no set ticked, once the athlete logs it by hand or discards
    /// it. Any other lift is left, and false answers that.
    fn discard_unticked_strength_lift(&self, id: String) -> Result<bool, VeloqError> {
        with_engine(|engine| engine.discard_unticked_lift(&id).map_err(database))?
    }

    /// Drop the live session and everything in it; the library is unchanged.
    fn discard_live_strength_session(&self) -> Result<(), VeloqError> {
        with_engine_try(|engine| engine.discard_live_strength_session())
    }

    /// A watch joins the live session, or joins it again: the JSON messages
    /// to send it, the plan in its parts and then the place. With no session
    /// live, the one message of the start list the watch chooses from. `now`
    /// is epoch seconds.
    fn watch_join(&self, now: f64) -> Result<Vec<String>, VeloqError> {
        with_engine(|engine| {
            Ok(texts(
                engine.watch_join(crate::ffi_types::int_from_wire(now))?,
            ))
        })?
    }

    /// The JSON messages the phone owes the watch after a change to the live
    /// session, in order, then no longer owed. Empty when no watch follows it.
    fn watch_owed(&self, now: f64) -> Result<Vec<String>, VeloqError> {
        with_engine(|engine| {
            Ok(texts(
                engine.watch_owed(crate::ffi_types::int_from_wire(now))?,
            ))
        })?
    }

    /// The JSON message that tells a watch the lift it followed was finished
    /// or discarded on the phone: one, handed over once, or none. `now` is
    /// epoch seconds.
    fn watch_over(&self, now: f64) -> Result<Vec<String>, VeloqError> {
        with_engine(|engine| {
            Ok(texts(
                engine.watch_over(crate::ffi_types::int_from_wire(now))?,
            ))
        })?
    }

    /// Apply one JSON message from the watch, as it came, and answer the
    /// message to send back with the session after it.
    fn watch_message(&self, message: String) -> Result<FfiWatchAnswer, VeloqError> {
        with_engine(|engine| {
            let answer = engine.watch_message(&message);
            after_start(engine);
            let answer = answer?;
            let unit = engine.athlete_weight_unit().map_err(database)?;
            let outcome = answer
                .session
                .map(|session| {
                    let outcome = LiveOutcome {
                        session,
                        prefilled_days_ago: None,
                        carried_to: Vec::new(),
                    };
                    outcome_to_ffi(outcome, unit, &engine.db).map_err(database)
                })
                .transpose()?;
            Ok(FfiWatchAnswer {
                reply: answer.reply.map(|reply| reply.to_string()),
                outcome,
                changed: answer.changed,
                owed: answer.owed,
            })
        })?
    }

    /// The watch link's status: its stage, the one action that fits it, when
    /// the watch was last heard, whether the lift screen is open and whether
    /// the plan on the watch is the live one. `facts` are what only the
    /// phone's link knows.
    fn watch_status(&self, facts: LinkFacts) -> Result<WatchStatus, VeloqError> {
        with_engine(|engine| Ok(engine.watch_status(&facts)?))?
    }

    /// Whether the last watch press changed the lift and nothing has changed it since.
    fn watch_can_undo(&self) -> Result<bool, VeloqError> {
        with_engine(|engine| Ok(engine.watch_can_undo()))?
    }

    /// Undo the last watch press and answer the session after it. Refused with none to undo.
    fn watch_undo(&self) -> Result<FfiLiveStrengthOutcome, VeloqError> {
        with_engine(|engine| {
            let session = engine.watch_undo()?;
            let unit = engine.athlete_weight_unit().map_err(database)?;
            let outcome = LiveOutcome {
                session,
                prefilled_days_ago: None,
                carried_to: Vec::new(),
            };
            outcome_to_ffi(outcome, unit, &engine.db).map_err(database)
        })?
    }
}

fn texts(messages: Vec<serde_json::Value>) -> Vec<String> {
    messages.iter().map(serde_json::Value::to_string).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fit::FitExerciseSet;

    use tempfile::TempDir;

    const DAY: i64 = 86_400;
    const NOW: i64 = 1_800_000_000;
    const BENCH: (u16, u16) = (0, 1);
    const ROW: (u16, u16) = (23, 2);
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
            side: None,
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
    fn the_live_read_carries_the_newest_reading_only_while_it_is_recent() {
        let (_dir, engine) = engine();
        engine
            .start_live_strength_session(&StartFrom::Blank, NOW)
            .unwrap();
        engine.record_live_heart_rate(130, NOW + 100).unwrap();
        engine.record_live_heart_rate(142, NOW + 158).unwrap();
        let session = engine.live_strength_session().unwrap().unwrap();
        let read = |now: i64| {
            session_to_ffi_at(&session, WeightUnit::Kilogram, &engine.db, now)
                .unwrap()
                .latest_heart_rate
        };
        let fresh = read(NOW + 160).expect("a reading kept 2 s ago is returned");
        assert_eq!(fresh.bpm, 142);
        assert_eq!(fresh.at, (NOW + 158) as f64);
        assert_eq!(read(NOW + 218), None, "a reading kept 60 s ago is absent");
    }

    #[test]
    fn the_live_read_carries_a_short_trace_of_the_recent_readings() {
        let (_dir, engine) = engine();
        engine
            .start_live_strength_session(&StartFrom::Blank, NOW)
            .unwrap();
        // One reading a second for 400 s, climbing a beat every 10 s from 100.
        for i in 0..400i64 {
            engine
                .record_live_heart_rate(100 + (i / 10) as u32, NOW + i)
                .unwrap();
        }
        let session = engine.live_strength_session().unwrap().unwrap();
        let trace = session_to_ffi_at(&session, WeightUnit::Kilogram, &engine.db, NOW + 400)
            .unwrap()
            .heart_rate_trace;
        assert!(!trace.is_empty() && trace.len() <= 30, "{}", trace.len());
        assert!(
            trace.windows(2).all(|w| w[0] <= w[1]),
            "oldest first: {trace:?}"
        );
        // The oldest 100 s fall outside the 5 minute window.
        assert!(trace[0] >= 110, "{trace:?}");
        let quiet = session_to_ffi_at(&session, WeightUnit::Kilogram, &engine.db, NOW + 1000)
            .unwrap()
            .heart_rate_trace;
        assert!(quiet.is_empty());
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
}
