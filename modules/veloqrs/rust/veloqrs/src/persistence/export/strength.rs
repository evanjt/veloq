//! The one owner of strength documents: a session as JSON or CSV, written and read back, a saved
//! workout as a JSON template, and the equipment setup as JSON with its reader.
//!
//! The session JSON takes the shape of the openweight workout log, with fields added where that
//! shape has none. The CSV is one row a set under RFC 4180, rests included, with a dot decimal.
//! The workout JSON takes the shape of the openweight workout template in the same way. A log or
//! a template written elsewhere, which carries no `format`, is read too.

mod read;
use chrono::{DateTime, FixedOffset, SecondsFormat};
pub use read::*;
use rusqlite::{Connection, OptionalExtension, Result as SqlResult};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use veloq_import::sidecar::csv_rows;

use super::{activity_name, gpx_file_stem};
use crate::error::VeloqError;
use crate::fit::workout::read_workout_fit;
use crate::fit::write::FILE_TYPE_WORKOUT;
use crate::fit::{FILE_TYPE_ACTIVITY, STORED_REST};
use crate::persistence::PersistentEngine;
use crate::persistence::library::export::csv_cell;
use crate::persistence::strength::{equipment, pooled, sessions};
use crate::persistence::strength_saved::{
    SavedError, known_exercise, saved_workout_fit_of, saved_workout_of,
};
use crate::persistence::strength_sessions::{SessionExercise, SessionGroup, SessionSet};
use crate::strength::catalogue::{self, Equipment};
use crate::strength::exercise_search::{NameMatch, match_name};
use crate::strength::live_edit::inferred_rest;
use crate::strength::loading::{Bar, BarKind, EquipmentSetup, FixedKind, FixedPiece, PlateStock};
use crate::strength::muscles::{exercise_display_name, exercise_muscle_groups};
use crate::strength::weight::{WeightUnit, stored_weight_kg};

const SESSION_FORMAT: &str = "veloq.strengthSession";
const WORKOUT_FORMAT: &str = "veloq.strengthWorkout";
const SETUP_FORMAT: &str = "veloq.equipmentSetup";
const VERSION: u64 = 1;

/// A strength document ready to share: the name to save it under and its text.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct StrengthFile {
    pub filename: String,
    pub content: String,
}

/// A FIT workout file ready to share: the name to save it under and its bytes.
#[derive(Debug, Clone, uniffi::Record, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StrengthFitFile {
    pub filename: String,
    #[serde(with = "crate::remote::bytes")]
    pub bytes: Vec<u8>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum SetType {
    WarmUp,
    Active,
    Rest,
}

/// The exercise a set belongs to. `entry` tells apart the exercises the JSON lists.
#[derive(Debug, Clone, Copy)]
pub(crate) struct SetExercise {
    entry: usize,
    category: u16,
    name: Option<u16>,
    superset: Option<u32>,
}

/// One set or rest, in the order of the session.
#[derive(Debug, Clone)]
pub(crate) struct SetRow {
    kind: SetType,
    /// Empty for a rest.
    pub label: String,
    exercise: Option<SetExercise>,
    reps: Option<u32>,
    weight_kg: Option<f64>,
    duration_secs: Option<f64>,
    /// Unix seconds, an instant.
    start: Option<i64>,
    side: Option<String>,
}

#[derive(Debug, Clone)]
pub(crate) struct Document {
    activity_id: String,
    name: Option<String>,
    sport: Option<String>,
    /// The athlete's offset at the start, which every time in the document is written in.
    offset: FixedOffset,
    start: i64,
    duration_secs: Option<i64>,
    pub sets: Vec<SetRow>,
}

impl Document {
    fn time(&self, at: i64) -> Option<String> {
        DateTime::from_timestamp(at, 0).map(|utc| {
            utc.with_timezone(&self.offset)
                .to_rfc3339_opts(SecondsFormat::Secs, false)
        })
    }
}

/// An exercise's English name: the catalogue's for the pair, else the category's.
fn english_label(category: u16, name: Option<u16>) -> String {
    name.and_then(|n| catalogue::lookup(category, n))
        .map_or_else(
            || exercise_display_name(category, None),
            |e| catalogue::english(e.label_key),
        )
}

/// The primary and secondary muscle slugs of an exercise.
fn muscles(category: u16, name: Option<u16>) -> (Vec<String>, Vec<String>) {
    let (primary, secondary): (Vec<_>, Vec<_>) = exercise_muscle_groups(category, name)
        .into_iter()
        .partition(|m| m.intensity == 2);
    let slugs = |list: Vec<crate::strength::muscles::MuscleActivation>| {
        list.into_iter().map(|m| m.slug).collect()
    };
    (slugs(primary), slugs(secondary))
}

fn work_row(kind: SetType, exercise: SetExercise) -> SetRow {
    SetRow {
        kind,
        label: english_label(exercise.category, exercise.name),
        exercise: Some(exercise),
        reps: None,
        weight_kg: None,
        duration_secs: None,
        start: None,
        side: None,
    }
}

fn rest_row(duration_secs: Option<f64>, start: Option<i64>) -> SetRow {
    SetRow {
        kind: SetType::Rest,
        label: String::new(),
        exercise: None,
        reps: None,
        weight_kg: None,
        duration_secs,
        start,
        side: None,
    }
}

/// The done sets and the rests of a session recorded on the phone, in the order they happened
/// when every one has a time, else exercise by exercise. A set is timed by
/// [`sessions::StrengthSession::set_timings`], the one rule the FIT and the app read: it ends at
/// its tick and begins when the rest before it ended, so a set of reps has a length too.
fn recorded_rows(session: &sessions::StrengthSession) -> Vec<SetRow> {
    let timings = session.set_timings();
    let mut rows = Vec::new();
    for (entry, exercise) in session.exercises.iter().enumerate() {
        for (index, set) in exercise.sets.iter().enumerate().filter(|(_, s)| s.done) {
            let of = SetExercise {
                entry,
                category: exercise.exercise_category,
                name: exercise.exercise_name,
                superset: exercise.group_no,
            };
            let kind = if set.warm_up {
                SetType::WarmUp
            } else {
                SetType::Active
            };
            let (start, duration_secs) = timings
                .get(&(entry, index))
                .copied()
                .unwrap_or((None, set.duration_secs));
            rows.push(SetRow {
                reps: set.reps,
                weight_kg: set.weight_kg,
                duration_secs,
                start,
                side: set.side.clone(),
                ..work_row(kind, of)
            });
        }
    }
    rows.extend(
        session
            .rests
            .iter()
            .map(|rest| rest_row(rest.duration_secs, rest.started_at)),
    );
    if rows.iter().all(|row| row.start.is_some()) {
        rows.sort_by_key(|row| row.start);
    }
    rows
}

/// The starts a file exported before sets were timed by their rests carries: each set at its
/// tick less its stored length.
fn tick_based_starts(
    session: &sessions::StrengthSession,
) -> impl Iterator<Item = (u16, Option<u16>, i64)> + '_ {
    session.exercises.iter().flat_map(|exercise| {
        exercise.sets.iter().filter(|s| s.done).filter_map(|set| {
            let held = set.duration_secs.unwrap_or(0.0).round() as i64;
            Some((
                exercise.exercise_category,
                exercise.exercise_name,
                set.done_at? - held,
            ))
        })
    })
}

/// The sets a FIT file gave an activity, one JSON exercise per category and name pair.
fn file_rows(conn: &Connection, activity_id: &str) -> SqlResult<Vec<SetRow>> {
    let mut pairs: Vec<(u16, Option<u16>)> = Vec::new();
    Ok(pooled::exercise_sets(conn, activity_id)?
        .into_iter()
        .map(|set| {
            if set.set_type == STORED_REST {
                return rest_row(set.duration_secs, set.start_time);
            }
            let pair = (set.exercise_category, set.exercise_name);
            let entry = pairs.iter().position(|p| *p == pair).unwrap_or_else(|| {
                pairs.push(pair);
                pairs.len() - 1
            });
            let of = SetExercise {
                entry,
                category: pair.0,
                name: pair.1,
                superset: None,
            };
            SetRow {
                reps: set.repetitions.map(u32::from),
                weight_kg: set.weight_kg,
                duration_secs: set.duration_secs,
                start: set.start_time,
                side: set.side.map(|side| side.stored().to_string()),
                ..work_row(SetType::Active, of)
            }
        })
        .collect())
}

/// The activity holding every one of `sets`, each an exercise pair and the second it started,
/// by the rows its own document would be written from. `None` for no sets.
pub(crate) fn activity_holding_sets(
    conn: &Connection,
    sets: &[(u16, Option<u16>, i64)],
) -> SqlResult<Option<String>> {
    let starts = || sets.iter().map(|set| set.2);
    let (Some(first), Some(last)) = (starts().min(), starts().max()) else {
        return Ok(None);
    };
    let candidates: Vec<String> = conn
        .prepare(
            "SELECT s.activity_key FROM strength_sessions s
                 JOIN strength_session_sets t ON t.session_id = s.id
             WHERE s.kind = 'finished' AND s.activity_key IS NOT NULL
               AND t.done_at >= ?1 AND coalesce(s.started_at, s.created_at) <= ?2 + 1
             UNION
             SELECT activity_id FROM exercise_sets WHERE start_time BETWEEN ?1 AND ?2",
        )?
        .query_map([first, last], |row| row.get(0))?
        .collect::<SqlResult<_>>()?;
    for id in candidates {
        let (rows, legacy): (_, Vec<(u16, Option<u16>, i64)>) = match recorded_session(conn, &id)? {
            Some(session) => (
                recorded_rows(&session),
                tick_based_starts(&session).collect(),
            ),
            None => (file_rows(conn, &id)?, Vec::new()),
        };
        let mut held: std::collections::HashSet<_> = rows
            .iter()
            .filter_map(|row| Some((row.exercise?.category, row.exercise?.name, row.start?)))
            .collect();
        held.extend(legacy);
        if sets.iter().all(|set| held.contains(set)) {
            return Ok(Some(id));
        }
    }
    Ok(None)
}

/// The finished phone session that holds `activity_id` as its ride's key or upload id.
fn recorded_session(
    conn: &Connection,
    activity_id: &str,
) -> SqlResult<Option<sessions::StrengthSession>> {
    let id: Option<String> = conn
        .query_row(
            "SELECT id FROM strength_sessions
             WHERE kind = 'finished' AND (activity_key = ?1 OR intervals_id = ?1)",
            [activity_id],
            |row| row.get(0),
        )
        .optional()?;
    id.map_or(Ok(None), |id| sessions::read_session(conn, &id))
}

/// What the library holds about the activity itself: sport, stored start (the athlete's wall
/// clock read as UTC), elapsed time and the body the server sent.
struct ActivityFacts {
    sport: Option<String>,
    stored_start: Option<i64>,
    elapsed_secs: Option<i64>,
    body: Option<String>,
}

fn activity_facts(conn: &Connection, activity_id: &str) -> SqlResult<ActivityFacts> {
    conn.query_row(
        "SELECT coalesce(m.sport_type, a.sport_type), coalesce(m.date, a.start_date),
                m.elapsed_time, b.raw
         FROM (SELECT ?1 AS id) q
         LEFT JOIN activity_metrics m ON m.activity_id = q.id
         LEFT JOIN activities a ON a.id = q.id
         LEFT JOIN activity_bodies b ON b.activity_id = q.id",
        [activity_id],
        |row| {
            Ok(ActivityFacts {
                sport: row.get(0)?,
                stored_start: row.get(1)?,
                elapsed_secs: row.get(2)?,
                body: row.get(3)?,
            })
        },
    )
}

/// The session of an activity, `None` when it holds no set.
pub(crate) fn read_document(
    conn: &Connection,
    activity_id: &str,
) -> Result<Option<Document>, String> {
    let failed = |e: rusqlite::Error| format!("Query failed: {e}");
    let session = recorded_session(conn, activity_id).map_err(failed)?;
    let sets = match &session {
        Some(session) => recorded_rows(session),
        None => file_rows(conn, activity_id).map_err(failed)?,
    };
    if sets.iter().all(|set| set.kind == SetType::Rest) {
        return Ok(None);
    }

    let facts = activity_facts(conn, activity_id).map_err(failed)?;
    let offset = facts
        .body
        .as_deref()
        .and_then(crate::persistence::seal::ride_fit::body_utc_offset_secs);
    let recorded_start = session.as_ref().and_then(|s| s.started_at);
    // With no offset from the server, a phone session's own start is the instant. Failing that
    // the stored start is written as it is, as the FIT export writes it.
    let start = match (offset, facts.stored_start) {
        (Some(offset), Some(stored)) => Some(stored - offset),
        _ => recorded_start
            .or(facts.stored_start)
            .or_else(|| sets.iter().find_map(|set| set.start)),
    };
    let Some(start) = start else {
        return Err("The activity has no start to date the session by".to_string());
    };
    let offset = offset
        .and_then(|secs| i32::try_from(secs).ok())
        .and_then(FixedOffset::east_opt)
        .unwrap_or(FixedOffset::east_opt(0).ok_or("No zero offset")?);
    let duration_secs = session
        .as_ref()
        .and_then(|s| Some(s.ended_at? - s.started_at?))
        .or(facts.elapsed_secs)
        .filter(|secs| *secs > 0);

    Ok(Some(Document {
        activity_id: activity_id.to_string(),
        name: activity_name(conn, activity_id)?,
        sport: facts.sport,
        offset,
        start,
        duration_secs,
        sets,
    }))
}

const CSV_HEADER: &str = "order,exercise_category,exercise_name,exercise,set_type,reps,weight_kg,\
                          duration_secs,start_time,primary_muscles,secondary_muscles,side,activity_id,\
                          session_start";

pub(crate) fn csv_of(document: &Document) -> String {
    fn number<T: ToString>(value: Option<T>) -> String {
        value.map_or_else(String::new, |v| v.to_string())
    }
    let mut out = format!("{CSV_HEADER}\r\n");
    // On every row, so deleting or sorting rows in a spreadsheet keeps them.
    let session_start = document.time(document.start).unwrap_or_default();
    for (index, set) in document.sets.iter().enumerate() {
        let of = set.exercise;
        let (primary, secondary) =
            of.map_or_else(Default::default, |e| muscles(e.category, e.name));
        let cells = [
            (index + 1).to_string(),
            number(of.map(|e| e.category)),
            number(of.and_then(|e| e.name)),
            set.label.clone(),
            match set.kind {
                SetType::WarmUp => "warmup",
                SetType::Active => "active",
                SetType::Rest => "rest",
            }
            .to_string(),
            number(set.reps),
            number(set.weight_kg.filter(|v| v.is_finite())),
            number(set.duration_secs.filter(|v| v.is_finite())),
            set.start
                .and_then(|at| document.time(at))
                .unwrap_or_default(),
            primary.join(";"),
            secondary.join(";"),
            set.side.clone().unwrap_or_default(),
            document.activity_id.clone(),
            session_start.clone(),
        ];
        out.push_str(&cells.map(|cell| csv_cell(&cell)).join(","));
        out.push_str("\r\n");
    }
    out
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LogJson<'a> {
    format: &'static str,
    version: u64,
    activity_id: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    sport: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    name: Option<&'a str>,
    date: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    duration_seconds: Option<i64>,
    exercises: Vec<ExerciseLogJson>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ExerciseLogJson {
    exercise: ExerciseJson,
    order: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    superset_id: Option<u32>,
    sets: Vec<SetJson>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ExerciseJson {
    name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    equipment: Option<&'static str>,
    muscles_worked: Vec<String>,
    secondary_muscles: Vec<String>,
    fit_category: u16,
    #[serde(skip_serializing_if = "Option::is_none")]
    fit_name: Option<u16>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SetJson {
    order: usize,
    #[serde(rename = "type")]
    kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    reps: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    weight: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    unit: Option<&'static str>,
    /// Whole seconds, as the shape requires, with the unrounded value beside it when it differs.
    #[serde(skip_serializing_if = "Option::is_none")]
    duration_seconds: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    duration_seconds_exact: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    rest_seconds: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    started_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    side: Option<String>,
}

/// How a document names an exercise: its label and equipment, its muscles and its pair.
fn exercise_json(category: u16, name: Option<u16>, label: String) -> ExerciseJson {
    let (primary, secondary) = muscles(category, name);
    ExerciseJson {
        name: label,
        equipment: name
            .and_then(|n| catalogue::lookup(category, n))
            .map(|e| e.equipment.slug()),
        muscles_worked: primary,
        secondary_muscles: secondary,
        fit_category: category,
        fit_name: name,
    }
}

/// The sets under their exercises. A rest belongs to the set before it, and one before the
/// first set has nowhere to go.
fn exercises_of(document: &Document) -> Vec<ExerciseLogJson> {
    let mut exercises: Vec<(usize, ExerciseLogJson)> = Vec::new();
    let mut rests: Vec<f64> = Vec::new();
    let mut last: Option<(usize, usize)> = None;
    let mut order = 0;
    for set in &document.sets {
        let Some(of) = set.exercise else {
            if let (Some((at, index)), Some(secs)) = (last, set.duration_secs) {
                rests[order - 1] += secs;
                exercises[at].1.sets[index].rest_seconds = Some(rests[order - 1].round() as u64);
            }
            continue;
        };
        order += 1;
        rests.push(0.0);
        let at = exercises
            .iter()
            .position(|(entry, _)| *entry == of.entry)
            .unwrap_or_else(|| {
                exercises.push((
                    of.entry,
                    ExerciseLogJson {
                        exercise: exercise_json(of.category, of.name, set.label.clone()),
                        order: exercises.len() + 1,
                        // The shape's ids start at 1.
                        superset_id: of.superset.map(|group| group.saturating_add(1)),
                        sets: Vec::new(),
                    },
                ));
                exercises.len() - 1
            });
        let seconds = set
            .duration_secs
            .filter(|secs| secs.is_finite() && *secs >= 0.0);
        let weight = set.weight_kg.filter(|kg| kg.is_finite() && *kg >= 0.0);
        let sets = &mut exercises[at].1.sets;
        last = Some((at, sets.len()));
        sets.push(SetJson {
            order,
            kind: if set.kind == SetType::WarmUp {
                "warmup"
            } else {
                "working"
            },
            reps: set.reps,
            weight,
            unit: weight.map(|_| "kg"),
            duration_seconds: seconds.map(|secs| secs.round() as u64),
            duration_seconds_exact: seconds.filter(|secs| secs.fract() != 0.0),
            rest_seconds: None,
            started_at: set.start.and_then(|at| document.time(at)),
            side: set.side.clone(),
        });
    }
    exercises
        .into_iter()
        .map(|(_, exercise)| exercise)
        .collect()
}

fn file_of(document: &Document, extension: &str, content: String) -> StrengthFile {
    let name = document.name.as_deref().unwrap_or(&document.activity_id);
    StrengthFile {
        filename: format!("{}.{extension}", gpx_file_stem(name)),
        content,
    }
}

/// The session of an activity as JSON, `None` when it holds no set.
pub(crate) fn strength_session_json(
    conn: &Connection,
    activity_id: &str,
) -> Result<Option<StrengthFile>, String> {
    let Some(document) = read_document(conn, activity_id)? else {
        return Ok(None);
    };
    let log = LogJson {
        format: SESSION_FORMAT,
        version: VERSION,
        activity_id: &document.activity_id,
        sport: document.sport.as_deref(),
        name: document.name.as_deref(),
        date: document
            .time(document.start)
            .ok_or("The activity's start is out of range")?,
        duration_seconds: document.duration_secs,
        exercises: exercises_of(&document),
    };
    let content = serde_json::to_string_pretty(&log).map_err(|e| e.to_string())?;
    Ok(Some(file_of(&document, "json", content)))
}

/// The session of an activity as CSV, `None` when it holds no set.
pub(crate) fn strength_session_csv(
    conn: &Connection,
    activity_id: &str,
) -> Result<Option<StrengthFile>, String> {
    Ok(read_document(conn, activity_id)?
        .map(|document| file_of(&document, "csv", csv_of(&document))))
}

#[derive(Serialize)]
struct TemplateJson<'a> {
    format: &'static str,
    version: u64,
    name: &'a str,
    exercises: Vec<ExerciseTemplateJson>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ExerciseTemplateJson {
    exercise: ExerciseJson,
    order: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    superset_id: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    superset_rest_seconds: Option<u32>,
    sets: Vec<SetTemplateJson>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SetTemplateJson {
    #[serde(rename = "type")]
    kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    target_reps: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    target_weight: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    unit: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    target_duration_seconds: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    rest_seconds: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    side: Option<String>,
}

fn template_of(workout: &sessions::StrengthSession) -> Vec<ExerciseTemplateJson> {
    workout
        .exercises
        .iter()
        .filter(|exercise| !exercise.sets.is_empty())
        .zip(1..)
        .map(|(exercise, order)| {
            let (category, name) = (exercise.exercise_category, exercise.exercise_name);
            ExerciseTemplateJson {
                exercise: exercise_json(category, name, english_label(category, name)),
                order,
                // The shape's ids start at 1.
                superset_id: exercise.group_no.map(|group| group.saturating_add(1)),
                superset_rest_seconds: workout
                    .groups
                    .iter()
                    .find(|group| Some(group.group_no) == exercise.group_no)
                    .and_then(|group| group.rest_secs),
                sets: exercise
                    .sets
                    .iter()
                    .map(|set| {
                        let weight = set
                            .planned_weight_kg
                            .filter(|kg| kg.is_finite() && *kg >= 0.0);
                        SetTemplateJson {
                            kind: if set.warm_up { "warmup" } else { "working" },
                            target_reps: set.planned_reps,
                            target_weight: weight,
                            unit: weight.map(|_| "kg"),
                            target_duration_seconds: set
                                .planned_duration_secs
                                .filter(|secs| secs.is_finite() && *secs >= 0.0),
                            rest_seconds: exercise.rest_secs,
                            side: set.side.clone(),
                        }
                    })
                    .collect(),
            }
        })
        .collect()
}

/// A saved workout as a JSON workout template, without its id and times. An id that is not a
/// saved workout, and a workout with no set, are refused.
pub(crate) fn strength_workout_json(
    conn: &Connection,
    workout_id: &str,
) -> Result<StrengthFile, VeloqError> {
    let workout = saved_workout_of(conn, workout_id)
        .map_err(|e| VeloqError::database(format!("Query failed: {e}")))?
        .ok_or_else(|| {
            refused(
                "workout",
                &SavedError::NoSuchWorkout(workout_id.into()).to_string(),
            )
        })?;
    let name = workout.name.as_deref().unwrap_or(workout_id);
    let exercises = template_of(&workout);
    if exercises.is_empty() {
        return Err(refused("workout", "has no set"));
    }
    let content = serde_json::to_string_pretty(&TemplateJson {
        format: WORKOUT_FORMAT,
        version: VERSION,
        name,
        exercises,
    })
    .map_err(|e| VeloqError::database(e.to_string()))?;
    Ok(StrengthFile {
        filename: format!("{}.json", gpx_file_stem(name)),
        content,
    })
}

/// A saved workout as a FIT workout file, named after the workout. An id that is not a saved
/// workout, a workout with no set and a weight the file cannot hold are refused.
pub(crate) fn strength_workout_fit(
    conn: &Connection,
    workout_id: &str,
) -> Result<StrengthFitFile, VeloqError> {
    let (name, bytes) = saved_workout_fit_of(conn, workout_id).map_err(|error| match error {
        SavedError::Sql(message) => VeloqError::database(message),
        other => refused("workout", &other.to_string()),
    })?;
    Ok(StrengthFitFile {
        filename: format!(
            "{}.fit",
            gpx_file_stem(name.as_deref().unwrap_or(workout_id))
        ),
        bytes,
    })
}

#[derive(Serialize)]
struct SetupJson<'a> {
    format: &'static str,
    version: u64,
    #[serde(flatten)]
    setup: &'a EquipmentSetup,
}

/// The stored equipment setup as a JSON document.
pub(crate) fn equipment_setup_json(conn: &Connection) -> Result<String, String> {
    let setup = equipment::read(conn).map_err(|e| format!("Query failed: {e}"))?;
    serde_json::to_string_pretty(&SetupJson {
        format: SETUP_FORMAT,
        version: VERSION,
        setup: &setup,
    })
    .map_err(|e| e.to_string())
}

fn refused(field: &str, why: &str) -> VeloqError {
    VeloqError::Refused {
        msg: format!("{field}: {why}"),
    }
}

/// `object[key]` as `T`, refused under `path` when it is missing or of another type.
fn field<T: for<'de> Deserialize<'de>>(
    object: &Value,
    path: &str,
    key: &str,
) -> Result<T, VeloqError> {
    let path = format!("{path}{key}");
    let value = object
        .get(key)
        .ok_or_else(|| refused(&path, "is missing"))?;
    T::deserialize(value).map_err(|e| refused(&path, &e.to_string()))
}

fn pieces<T>(
    document: &Value,
    key: &str,
    piece: impl Fn(&Value, &str) -> Result<T, VeloqError>,
) -> Result<Vec<T>, VeloqError> {
    field::<Vec<Value>>(document, "", key)?
        .iter()
        .enumerate()
        .map(|(index, value)| piece(value, &format!("{key}[{index}].")))
        .collect()
}

/// The setup a document of [`equipment_setup_json`]'s holds, under the rules the store puts on
/// one. A refusal names the field at fault. Nothing is written.
pub(crate) fn parse_equipment_setup_json(text: &str) -> Result<EquipmentSetup, VeloqError> {
    let document: Value =
        serde_json::from_str(text).map_err(|e| refused("document", &e.to_string()))?;
    if field::<String>(&document, "", "format")? != SETUP_FORMAT {
        return Err(refused("format", "is not an equipment setup"));
    }
    if field::<u64>(&document, "", "version")? != VERSION {
        return Err(refused("version", "is not one this build reads"));
    }
    let setup = EquipmentSetup {
        bars: pieces(&document, "bars", |value, path| {
            Ok(Bar {
                kind: field::<BarKind>(value, path, "kind")?,
                weight_kg: field(value, path, "weightKg")?,
                count: field(value, path, "count")?,
            })
        })?,
        plates: pieces(&document, "plates", |value, path| {
            Ok(PlateStock {
                weight_kg: field(value, path, "weightKg")?,
                count: field(value, path, "count")?,
            })
        })?,
        fixed: pieces(&document, "fixed", |value, path| {
            Ok(FixedPiece {
                kind: field::<FixedKind>(value, path, "kind")?,
                weight_kg: field(value, path, "weightKg")?,
                count: field(value, path, "count")?,
            })
        })?,
    };
    match equipment::refusal(&setup) {
        Some((at, why)) => Err(refused(&at, &why)),
        None => Ok(setup),
    }
}

#[cfg(test)]
mod tests {

    use super::*;

    use crate::persistence::strength_sessions::{SessionKind, SessionRest, StrengthSession};

    /// 2026-01-05T06:00:00Z, which the athlete's clock read as 08:00.
    const START: i64 = 1_767_592_800;
    const OFFSET: i64 = 7_200;

    fn done(at: i64) -> SessionSet {
        SessionSet {
            done: true,
            done_at: Some(START + at),
            ..SessionSet::default()
        }
    }

    fn exercise(category: u16, name: u16, sets: Vec<SessionSet>) -> SessionExercise {
        SessionExercise {
            exercise_category: category,
            exercise_name: Some(name),
            sets,
            ..SessionExercise::default()
        }
    }

    /// A warm-up and a working press, a timed hold and a one-sided row, with one rest.
    fn engine_with_session() -> PersistentEngine {
        let warm_up = SessionSet {
            reps: Some(10),
            weight_kg: Some(20.0),
            warm_up: true,
            ..done(60)
        };
        let working = SessionSet {
            reps: Some(5),
            weight_kg: Some(62.5),
            duration_secs: Some(30.4),
            ..done(200)
        };
        let not_done = SessionSet {
            reps: Some(5),
            ..SessionSet::default()
        };
        let hold = SessionSet {
            duration_secs: Some(45.0),
            ..done(400)
        };
        let one_side = SessionSet {
            reps: Some(8),
            weight_kg: Some(22.5),
            side: Some("left".into()),
            ..done(500)
        };
        engine_saving(
            vec![
                exercise(0, 1, vec![warm_up, working, not_done]),
                exercise(19, 43, vec![hold]),
                exercise(23, 24, vec![one_side]),
            ],
            vec![SessionRest {
                started_at: Some(START + 200),
                duration_secs: Some(90.6),
            }],
        )
    }

    /// A library holding one finished lift, `lift-1`, with these exercises and rests.
    fn engine_saving(exercises: Vec<SessionExercise>, rests: Vec<SessionRest>) -> PersistentEngine {
        let engine = PersistentEngine::in_memory().unwrap();
        engine
            .db
            .execute(
                "INSERT INTO activity_metrics
                 (activity_id, name, date, distance, moving_time, elapsed_time, elevation_gain,
                  sport_type)
                 VALUES ('lift-1', 'Lifting, Monday', ?1, 0, 600, 600, 0, 'WeightTraining')",
                [START + OFFSET],
            )
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO activity_bodies (activity_id, date, raw) VALUES ('lift-1', ?1, ?2)",
                rusqlite::params![
                    START + OFFSET,
                    r#"{"start_date":"2026-01-05T06:00:00Z","start_date_local":"2026-01-05T08:00:00"}"#
                ],
            )
            .unwrap();
        engine
            .save_strength_session(&StrengthSession {
                id: "session-1".into(),
                kind: SessionKind::Finished,
                activity_key: Some("lift-1".into()),
                started_at: Some(START),
                ended_at: Some(START + 600),
                created_at: START,
                exercises,
                rests,
                name: None,
                intervals_id: None,
                last_used_at: None,
                groups: vec![],
                current_exercise: None,
                current_set: None,
                rest_started_at: None,
                rest_target_secs: None,
                paired_event_id: None,
                line_id: None,
                heart_rate: vec![],
                notes: vec![],
                next_set_key: 0,
            })
            .unwrap();
        engine
    }

    /// The session's two documents as the writer makes them.
    fn written() -> (String, String) {
        let engine = engine_with_session();
        let json = strength_session_json(&engine.db, "lift-1")
            .unwrap()
            .unwrap();
        let csv = strength_session_csv(&engine.db, "lift-1").unwrap().unwrap();
        (json.content, csv.content)
    }

    #[test]
    fn the_json_and_csv_the_writer_made_read_back_to_the_same_sets() {
        let (json, csv) = written();
        let from_json = read_strength_document(json.as_bytes(), "Monday.json").unwrap();
        let from_csv = read_strength_document(csv.as_bytes(), "Monday.csv").unwrap();
        assert_eq!(from_json.exercises, from_csv.exercises);
        assert_eq!(from_json.file_stem, "Monday");
        assert_eq!(from_json.activity_id.as_deref(), Some("lift-1"));
        assert_eq!(from_json.sport.as_deref(), Some("WeightTraining"));
        assert_eq!(from_json.start, Some(START));
        assert_eq!(from_csv.activity_id.as_deref(), Some("lift-1"));
        assert_eq!(from_csv.start, Some(START));

        let pairs: Vec<_> = from_json
            .exercises
            .iter()
            .map(|e| (e.category, e.name, e.sets.len()))
            .collect();
        assert_eq!(
            pairs,
            [(0, Some(1), 2), (19, Some(43), 1), (23, Some(24), 1)]
        );
        let press = &from_json.exercises[0].sets;
        assert!(press[0].warm_up && !press[1].warm_up);
        assert_eq!(
            press[1],
            ParsedSet {
                order: 2,
                warm_up: false,
                reps: Some(5),
                weight_kg: Some(62.5),
                duration_secs: Some(30.4),
                start: Some(START + 170),
                side: None,
                rest_secs: Some(91),
            }
        );
        assert_eq!(from_json.exercises[1].sets[0].duration_secs, Some(45.0));
        assert_eq!(from_json.exercises[2].sets[0].side.as_deref(), Some("left"));
    }

    /// A set ticked at 40 s, a 90 s rest from 40 s, and a set of reps ticked at 170 s.
    fn paced_lift() -> PersistentEngine {
        engine_saving(
            vec![exercise(0, 1, vec![done(40), done(170)])],
            vec![SessionRest {
                started_at: Some(START + 40),
                duration_secs: Some(90.0),
            }],
        )
    }

    /// Scenario: the second set of five begins when its rest ends and runs to its tick.
    ///
    /// Expected behaviour: the JSON and the CSV start it 130 s in and give it 40 s, as the FIT
    /// and the app do, and not at its tick with no length.
    #[test]
    fn a_set_of_reps_starts_when_its_rest_ended_and_has_a_length() {
        let engine = paced_lift();
        let json = strength_session_json(&engine.db, "lift-1")
            .unwrap()
            .unwrap();
        let csv = strength_session_csv(&engine.db, "lift-1").unwrap().unwrap();
        for (content, name) in [(json.content, "a.json"), (csv.content, "a.csv")] {
            let document = read_strength_document(content.as_bytes(), name).unwrap();
            let sets = &document.exercises[0].sets;
            assert_eq!(sets[0].start, Some(START), "{name}");
            assert_eq!(sets[0].duration_secs, Some(40.0), "{name}");
            assert_eq!(sets[1].start, Some(START + 130), "{name}");
            assert_eq!(sets[1].duration_secs, Some(40.0), "{name}");
        }
    }

    /// Scenario: a file written before sets were timed by their rests is imported again, with
    /// each set at its tick, and so is one written after.
    ///
    /// Expected behaviour: both name the lift they came from, so nothing is stored twice.
    #[test]
    fn a_file_with_tick_based_starts_still_names_its_lift() {
        let engine = paced_lift();
        let held = |starts: [i64; 2]| {
            activity_holding_sets(
                &engine.db,
                &[
                    (0, Some(1), START + starts[0]),
                    (0, Some(1), START + starts[1]),
                ],
            )
            .unwrap()
        };
        assert_eq!(held([40, 170]).as_deref(), Some("lift-1"));
        assert_eq!(held([0, 130]).as_deref(), Some("lift-1"));
        assert_eq!(held([0, 131]), None);
    }

    /// Scenario: a session of warm-ups only, each ticked with no length.
    ///
    /// Expected behaviour: a file naming those ticks still finds it.
    #[test]
    fn a_session_of_warm_ups_only_is_found_by_its_ticks() {
        let warm = |at| SessionSet {
            warm_up: true,
            ..done(at)
        };
        let engine = engine_saving(vec![exercise(0, 1, vec![warm(60), warm(120)])], Vec::new());
        let held = activity_holding_sets(
            &engine.db,
            &[(0, Some(1), START + 60), (0, Some(1), START + 120)],
        )
        .unwrap();
        assert_eq!(held.as_deref(), Some("lift-1"));
    }

    /// Scenario: a watch's file named a left and a right set of a one-arm row and no side
    /// for the third, and the stored session is written as JSON and read back.
    ///
    /// Expected behaviour: each set keeps the side its file named, and the third none.
    #[test]
    fn a_watch_sets_side_is_written_to_the_json() {
        let engine = PersistentEngine::in_memory().unwrap();
        engine
            .db
            .execute(
                "INSERT INTO activity_metrics
                 (activity_id, name, date, distance, moving_time, elapsed_time, elevation_gain,
                  sport_type)
                 VALUES ('watch-lift', 'Rows', ?1, 0, 300, 300, 0, 'WeightTraining')",
                [START],
            )
            .unwrap();
        let set = |order: u32, side| crate::fit::FitExerciseSet {
            set_order: order,
            exercise_category: 23,
            exercise_name: Some(24),
            set_type: crate::fit::STORED_ACTIVE,
            repetitions: Some(8),
            weight_kg: Some(22.5),
            duration_secs: Some(30.0),
            start_time: Some(START + 60 * i64::from(order)),
            corrected_from: None,
            side,
        };
        engine
            .store_exercise_sets(
                "watch-lift",
                &[
                    set(0, Some(crate::fit::SetSide::Left)),
                    set(1, Some(crate::fit::SetSide::Right)),
                    set(2, None),
                ],
            )
            .unwrap();

        let json = strength_session_json(&engine.db, "watch-lift")
            .unwrap()
            .unwrap();
        let read = read_strength_document(json.content.as_bytes(), "Rows.json").unwrap();
        let sides: Vec<_> = read.exercises[0]
            .sets
            .iter()
            .map(|set| set.side.as_deref())
            .collect();
        assert_eq!(sides, [Some("left"), Some("right"), None]);
    }
}
