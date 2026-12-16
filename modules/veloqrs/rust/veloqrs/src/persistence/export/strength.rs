//! The one owner of strength documents: a session as JSON or CSV, written and read back, a saved
//! workout as a JSON template, and the equipment setup as JSON with its reader.
//!
//! The session JSON takes the shape of the openweight workout log, with fields added where that
//! shape has none. The CSV is one row a set under RFC 4180, rests included, with a dot decimal.
//! The workout JSON takes the shape of the openweight workout template in the same way. A log or
//! a template written elsewhere, which carries no `format`, is read too.

use chrono::{DateTime, FixedOffset, SecondsFormat};
use rusqlite::{Connection, OptionalExtension, Result as SqlResult};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use veloq_import::sidecar::csv_rows;

use super::{activity_name, gpx_file_stem};
use crate::error::VeloqError;
use crate::fit::STORED_REST;
use crate::fit::workout::read_workout_fit;
use crate::fit::write::FILE_TYPE_WORKOUT;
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
#[derive(Debug, Clone, uniffi::Record)]
pub struct StrengthFitFile {
    pub filename: String,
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

/// The primary and secondary muscle slugs of a category.
fn muscles(category: u16) -> (Vec<String>, Vec<String>) {
    let (primary, secondary): (Vec<_>, Vec<_>) = exercise_muscle_groups(category)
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
/// when every one has a time, else exercise by exercise. A set is ticked when it ends, so it
/// started its duration before that.
fn recorded_rows(session: &sessions::StrengthSession) -> Vec<SetRow> {
    let mut rows = Vec::new();
    for (entry, exercise) in session.exercises.iter().enumerate() {
        for set in exercise.sets.iter().filter(|s| s.done) {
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
            let held = set.duration_secs.unwrap_or(0.0).round() as i64;
            rows.push(SetRow {
                reps: set.reps,
                weight_kg: set.weight_kg,
                duration_secs: set.duration_secs,
                start: set.done_at.map(|end| end - held),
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
                ..work_row(SetType::Active, of)
            }
        })
        .collect())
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
                          duration_secs,start_time,primary_muscles,secondary_muscles,side";

pub(crate) fn csv_of(document: &Document) -> String {
    fn number<T: ToString>(value: Option<T>) -> String {
        value.map_or_else(String::new, |v| v.to_string())
    }
    let mut out = format!("{CSV_HEADER}\r\n");
    for (index, set) in document.sets.iter().enumerate() {
        let of = set.exercise;
        let (primary, secondary) = of.map_or_else(Default::default, |e| muscles(e.category));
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
    let (primary, secondary) = muscles(category);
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

/// Why a document was not read. A row is the CSV record as a spreadsheet numbers it, the
/// header being row 1, for JSON the set counted from 1 through the exercises, and for a workout
/// file the step counted from 1.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
#[uniffi(name = "FfiStrengthDocumentRefusal")]
pub enum StrengthDocumentRefusal {
    /// Neither UTF-8 text nor well-formed JSON.
    Unreadable,
    /// The JSON names no format this reads, or no usable version.
    UnknownFormat,
    /// Written by a later version of the document.
    NewerVersion {
        version: u32,
    },
    MissingColumn {
        column: String,
        row: Option<u32>,
    },
    OutOfRange {
        column: String,
        row: Option<u32>,
    },
    UnknownExercise {
        row: u32,
        category: u16,
        name: u16,
    },
    NoSets,
    /// A log's exercise name that matches no one exercise and was given none.
    UnmatchedExercise {
        name: String,
    },
    /// A program of several weeks, of which none is read as one workout.
    MultiWeekProgram,
    /// A plan, which holds nothing that was done and so is no finished session.
    PlanNotDone,
    /// A workout file's repeat step that does not go back to an earlier step.
    BadRepeat {
        row: u32,
    },
    /// A workout file whose repeats play more steps than one workout is read with.
    TooManySteps {
        limit: u32,
    },
    /// A workout file of another sport, with no step that names an exercise.
    NotStrength,
}

/// An exercise offered for a name that matched none.
#[derive(Debug, Clone, PartialEq, uniffi::Record, serde::Serialize)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiStrengthExerciseHit")]
pub struct StrengthExerciseHit {
    /// Unit: identifier.
    pub category: u16,
    /// Unit: identifier.
    pub name: u16,
    pub label: String,
}

/// A log's exercise name the athlete has to choose an exercise for, with the nearest ones.
#[derive(Debug, Clone, PartialEq, uniffi::Record, serde::Serialize)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiStrengthUnmatchedName")]
pub struct StrengthUnmatchedName {
    pub name: String,
    pub hits: Vec<StrengthExerciseHit>,
}

/// The exercise the athlete chose for a log's unmatched name.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
#[uniffi(name = "FfiStrengthNameChoice")]
pub struct StrengthNameChoice {
    pub name: String,
    pub category: u16,
    pub exercise_name: u16,
}

/// What a document holds, shown before it is imported.
#[derive(Debug, Clone, PartialEq, uniffi::Record, serde::Serialize)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiStrengthDocumentPreview")]
pub struct StrengthDocumentPreview {
    /// The start, where the document carries one.
    /// Unit: epoch_second.
    pub start: Option<f64>,
    pub sport: Option<String>,
    /// Unit: count.
    pub exercise_count: u32,
    /// Unit: count.
    pub set_count: u32,
    /// The exercises in the document's order, an unmatched one under the file's name for it.
    pub exercise_names: Vec<String>,
    /// The names to choose an exercise for before the import, each once.
    pub unmatched: Vec<StrengthUnmatchedName>,
    /// Sets that carried something that is not kept: a distance, an effort, a tempo, a
    /// percentage, a note, a target on a log, or a rest unlike the exercise's in a plan. A
    /// workout file's step that reads as no set and no rest is counted here too.
    /// Unit: count.
    pub left_out_set_count: u32,
    /// A planned workout, which is saved as a workout and never as a finished session.
    pub is_plan: bool,
}

#[derive(Debug, Clone, PartialEq, uniffi::Enum)]
#[uniffi(name = "FfiStrengthDocumentRead")]
pub enum StrengthDocumentRead {
    Read { preview: StrengthDocumentPreview },
    Refused { refusal: StrengthDocumentRefusal },
}

#[derive(Debug, Clone, PartialEq, uniffi::Enum)]
#[uniffi(name = "FfiStrengthDocumentImport")]
pub enum StrengthDocumentImport {
    Saved { workout_id: String },
    Refused { refusal: StrengthDocumentRefusal },
}

/// A document's preview. Nothing is written.
pub(crate) fn preview_strength_document(bytes: &[u8], file_name: &str) -> StrengthDocumentRead {
    match read_strength_document(bytes, file_name) {
        Ok(parsed) => StrengthDocumentRead::Read {
            preview: StrengthDocumentPreview {
                start: parsed.start.map(|at| at as f64),
                sport: parsed.sport.clone(),
                exercise_count: parsed.exercises.len() as u32,
                set_count: parsed.exercises.iter().map(|e| e.sets.len() as u32).sum(),
                exercise_names: parsed
                    .exercises
                    .iter()
                    .map(|e| match &e.unmatched {
                        Some(unmatched) => unmatched.name.clone(),
                        None => exercise_display_name(e.category, e.name),
                    })
                    .collect(),
                unmatched: unmatched_names(&parsed),
                left_out_set_count: parsed.left_out_sets,
                is_plan: parsed.performed().is_err(),
            },
        },
        Err(refusal) => StrengthDocumentRead::Refused { refusal },
    }
}

/// A session as a document describes it.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct ParsedSession {
    /// The file's name without its extension.
    pub file_stem: String,
    pub activity_id: Option<String>,
    /// Unix seconds.
    pub start: Option<i64>,
    /// How long the session lasted in seconds, where the document says.
    pub length_secs: Option<u32>,
    pub sport: Option<String>,
    pub exercises: Vec<ParsedExercise>,
    /// Sets that carried something the engine does not keep.
    pub left_out_sets: u32,
    /// A planned workout: nothing in it was done, and each rest is one planned.
    pub plan: bool,
    /// The workout's own name, where a plan gives one.
    pub name: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct ParsedExercise {
    pub category: u16,
    pub name: Option<u16>,
    pub superset: Option<u32>,
    pub sets: Vec<ParsedSet>,
    /// The rest planned after the exercise's group.
    pub group_rest_secs: Option<u32>,
    /// Set for a log's exercise still to be chosen, whose pair above means nothing.
    pub unmatched: Option<StrengthUnmatchedName>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct ParsedSet {
    /// Place among the session's sets, from 1, across exercises.
    pub order: u32,
    pub warm_up: bool,
    pub reps: Option<u32>,
    pub weight_kg: Option<f64>,
    pub duration_secs: Option<f64>,
    /// Unix seconds.
    pub start: Option<i64>,
    pub side: Option<String>,
    /// The rest taken after this set, in whole seconds.
    pub rest_secs: Option<u32>,
}

fn missing(column: &str, row: Option<u32>) -> StrengthDocumentRefusal {
    StrengthDocumentRefusal::MissingColumn {
        column: column.to_string(),
        row,
    }
}

pub(crate) fn out_of_range(column: &str, row: Option<u32>) -> StrengthDocumentRefusal {
    StrengthDocumentRefusal::OutOfRange {
        column: column.to_string(),
        row,
    }
}

impl ParsedSession {
    /// Refused for a plan. Whatever stores a document as a finished session asks this first.
    pub(crate) fn performed(&self) -> Result<(), StrengthDocumentRefusal> {
        if self.plan {
            Err(StrengthDocumentRefusal::PlanNotDone)
        } else {
            Ok(())
        }
    }
}

/// The exercise a pair names, refused when the catalogue does not hold it.
fn checked_pair(category: u16, name: Option<u16>, row: u32) -> Result<(), StrengthDocumentRefusal> {
    match name {
        Some(name) if !known_exercise(category, name) => {
            Err(StrengthDocumentRefusal::UnknownExercise {
                row,
                category,
                name,
            })
        }
        _ => Ok(()),
    }
}

/// The values a set may hold, under the rules a live edit puts on them.
pub(crate) fn checked_reps(reps: u32, row: u32) -> Result<u32, StrengthDocumentRefusal> {
    if sessions::StrengthSession::recordable_reps(&reps) && reps <= u32::from(u16::MAX) {
        Ok(reps)
    } else {
        Err(out_of_range("reps", Some(row)))
    }
}

pub(crate) fn checked_measure(
    value: f64,
    column: &str,
    row: u32,
) -> Result<f64, StrengthDocumentRefusal> {
    if sessions::StrengthSession::recordable_measure(&value) {
        Ok(value)
    } else {
        Err(out_of_range(column, Some(row)))
    }
}

fn instant(text: &str, column: &str, row: Option<u32>) -> Result<i64, StrengthDocumentRefusal> {
    DateTime::parse_from_rfc3339(text)
        .map(|at| at.timestamp())
        .map_err(|_| out_of_range(column, row))
}

pub(crate) fn file_stem(file_name: &str) -> String {
    std::path::Path::new(file_name)
        .file_stem()
        .map_or_else(String::new, |stem| stem.to_string_lossy().into_owned())
}

/// `parsed`, refused when it holds no set.
pub(crate) fn with_sets(
    mut parsed: ParsedSession,
) -> Result<ParsedSession, StrengthDocumentRefusal> {
    parsed
        .exercises
        .retain(|exercise| !exercise.sets.is_empty());
    if parsed.exercises.is_empty() {
        Err(StrengthDocumentRefusal::NoSets)
    } else {
        Ok(parsed)
    }
}

/// The columns of the CSV that are read. The others are derived from these.
const READ_COLUMNS: [&str; 8] = [
    "exercise_category",
    "exercise_name",
    "set_type",
    "reps",
    "weight_kg",
    "duration_secs",
    "start_time",
    "side",
];

/// The session a CSV document of [`strength_session_csv`]'s holds. Columns are found by their
/// header, and the sets of one category and name pair are one exercise.
pub(crate) fn parse_strength_session_csv(
    text: &str,
    file_name: &str,
) -> Result<ParsedSession, StrengthDocumentRefusal> {
    let mut records = csv_rows(text).into_iter();
    let Some(header) = records.next() else {
        return Err(StrengthDocumentRefusal::NoSets);
    };
    let mut at = [0; READ_COLUMNS.len()];
    for (slot, column) in at.iter_mut().zip(READ_COLUMNS) {
        *slot = header
            .iter()
            .position(|cell| cell.trim() == column)
            .ok_or_else(|| missing(column, None))?;
    }

    let mut exercises: Vec<ParsedExercise> = Vec::new();
    // The unrounded rest after the latest set, and where that set is.
    let mut last: Option<(usize, usize)> = None;
    let mut rested = 0.0;
    let mut order = 0;
    for (row, record) in (2..).zip(records) {
        if record.iter().all(|cell| cell.is_empty()) {
            continue;
        }
        let cell = |index: usize| {
            record
                .get(at[index])
                .map(|cell| cell.trim())
                .ok_or_else(|| missing(READ_COLUMNS[index], Some(row)))
        };
        let measure = |index: usize| -> Result<Option<f64>, StrengthDocumentRefusal> {
            let text = cell(index)?;
            if text.is_empty() {
                return Ok(None);
            }
            let column = READ_COLUMNS[index];
            let value = text.parse().map_err(|_| out_of_range(column, Some(row)))?;
            checked_measure(value, column, row).map(Some)
        };
        let kind = cell(2)?;
        if kind == "rest" {
            if let (Some((exercise, set)), Some(secs)) = (last, measure(5)?) {
                rested += secs;
                exercises[exercise].sets[set].rest_secs = Some(rested.round() as u32);
            }
            continue;
        }
        let warm_up = match kind {
            "warmup" => true,
            "active" => false,
            _ => return Err(out_of_range("set_type", Some(row))),
        };
        let category = cell(0)?;
        if category.is_empty() {
            return Err(missing(READ_COLUMNS[0], Some(row)));
        }
        let category: u16 = category
            .parse()
            .map_err(|_| out_of_range(READ_COLUMNS[0], Some(row)))?;
        let name: Option<u16> = match cell(1)? {
            "" => None,
            name => Some(
                name.parse()
                    .map_err(|_| out_of_range(READ_COLUMNS[1], Some(row)))?,
            ),
        };
        checked_pair(category, name, row)?;
        let reps = match cell(3)? {
            "" => None,
            reps => {
                let reps = reps.parse().map_err(|_| out_of_range("reps", Some(row)))?;
                Some(checked_reps(reps, row)?)
            }
        };
        let start = match cell(6)? {
            "" => None,
            time => Some(instant(time, "start_time", Some(row))?),
        };
        order += 1;
        let set = ParsedSet {
            order,
            warm_up,
            reps,
            weight_kg: measure(4)?,
            duration_secs: measure(5)?,
            start,
            side: Some(cell(7)?.to_string()).filter(|side| !side.is_empty()),
            rest_secs: None,
        };
        let exercise = exercises
            .iter()
            .position(|e| (e.category, e.name) == (category, name))
            .unwrap_or_else(|| {
                exercises.push(ParsedExercise {
                    category,
                    name,
                    superset: None,
                    sets: Vec::new(),
                    group_rest_secs: None,
                    unmatched: None,
                });
                exercises.len() - 1
            });
        last = Some((exercise, exercises[exercise].sets.len()));
        rested = 0.0;
        exercises[exercise].sets.push(set);
    }

    with_sets(ParsedSession {
        file_stem: file_stem(file_name),
        activity_id: None,
        start: exercises
            .iter()
            .flat_map(|e| &e.sets)
            .filter_map(|set| set.start)
            .min(),
        length_secs: None,
        sport: None,
        exercises,
        left_out_sets: 0,
        plan: false,
        name: None,
    })
}

/// `object[key]` through `read`, `None` when it is absent or null and refused when `read`
/// does not take it.
fn optional<'a, T>(
    object: &'a Value,
    key: &str,
    row: Option<u32>,
    read: impl Fn(&'a Value) -> Option<T>,
) -> Result<Option<T>, StrengthDocumentRefusal> {
    object
        .get(key)
        .filter(|value| !value.is_null())
        .map(|value| read(value).ok_or_else(|| out_of_range(key, row)))
        .transpose()
}

fn small<T: TryFrom<u64>>(value: &Value) -> Option<T> {
    value.as_u64().and_then(|n| T::try_from(n).ok())
}

fn set_of_json(value: &Value, order: u32) -> Result<ParsedSet, StrengthDocumentRefusal> {
    let row = Some(order);
    let text = |key| optional(value, key, row, Value::as_str);
    let measure = |key| {
        optional(value, key, row, Value::as_f64)?
            .map(|number| checked_measure(number, key, order))
            .transpose()
    };
    let warm_up = match text("type")? {
        Some("warmup") => true,
        Some("working") => false,
        Some(_) => return Err(out_of_range("type", row)),
        None => return Err(missing("type", row)),
    };
    let weight_kg = measure("weight")?;
    if weight_kg.is_some() {
        match text("unit")? {
            Some("kg") => {}
            Some(_) => return Err(out_of_range("unit", row)),
            None => return Err(missing("unit", row)),
        }
    }
    let rounded = measure("durationSeconds")?;
    Ok(ParsedSet {
        order: optional(value, "order", row, small::<u32>)?.unwrap_or(order),
        warm_up,
        reps: optional(value, "reps", row, small::<u32>)?
            .map(|reps| checked_reps(reps, order))
            .transpose()?,
        weight_kg,
        duration_secs: measure("durationSecondsExact")?.or(rounded),
        start: text("startedAt")?
            .map(|time| instant(time, "startedAt", row))
            .transpose()?,
        side: text("side")?
            .filter(|side| !side.is_empty())
            .map(str::to_string),
        rest_secs: measure("restSeconds")?.map(|secs| secs.round() as u32),
    })
}

/// Refused unless the document's version is the one this reads.
fn checked_version(document: &Value) -> Result<(), StrengthDocumentRefusal> {
    match document.get("version").and_then(Value::as_u64) {
        Some(VERSION) => Ok(()),
        Some(newer) if newer > VERSION => Err(StrengthDocumentRefusal::NewerVersion {
            version: u32::try_from(newer).unwrap_or(u32::MAX),
        }),
        _ => Err(StrengthDocumentRefusal::UnknownFormat),
    }
}

/// The exercises of a document this module wrote, each known by its category and name pair and
/// never its label, its sets read by `set_of`.
fn veloq_exercises(
    document: &Value,
    set_of: impl Fn(&Value, u32) -> Result<ParsedSet, StrengthDocumentRefusal>,
) -> Result<Vec<ParsedExercise>, StrengthDocumentRefusal> {
    let list = document
        .get("exercises")
        .and_then(Value::as_array)
        .ok_or_else(|| missing("exercises", None))?;
    let mut exercises = Vec::new();
    let mut count = 0;
    for entry in list {
        let row = count + 1;
        let exercise = entry
            .get("exercise")
            .ok_or_else(|| missing("exercise", Some(row)))?;
        let category = optional(exercise, "fitCategory", Some(row), small::<u16>)?
            .ok_or_else(|| missing("fitCategory", Some(row)))?;
        let name = optional(exercise, "fitName", Some(row), small::<u16>)?;
        checked_pair(category, name, row)?;
        // The document's superset ids start at 1.
        let superset = optional(entry, "supersetId", Some(row), |value| {
            small::<u32>(value).and_then(|id| id.checked_sub(1))
        })?;
        let group_rest_secs = optional(entry, "supersetRestSeconds", Some(row), small::<u32>)?;
        let mut sets = Vec::new();
        for value in entry
            .get("sets")
            .and_then(Value::as_array)
            .ok_or_else(|| missing("sets", Some(row)))?
        {
            count += 1;
            sets.push(set_of(value, count)?);
        }
        exercises.push(ParsedExercise {
            category,
            name,
            superset,
            sets,
            group_rest_secs,
            unmatched: None,
        });
    }
    Ok(exercises)
}

/// The session a JSON document holds: one of this module's, or a log or a template written
/// elsewhere. A program of several weeks is none of them.
pub(crate) fn parse_strength_session_json(
    text: &str,
    file_name: &str,
) -> Result<ParsedSession, StrengthDocumentRefusal> {
    let document: Value =
        serde_json::from_str(text).map_err(|_| StrengthDocumentRefusal::Unreadable)?;
    match document.get("format").map(Value::as_str) {
        Some(Some(SESSION_FORMAT)) => {}
        Some(Some(WORKOUT_FORMAT)) => return parse_workout_template(&document, file_name),
        None if document.get("weeks").is_some_and(Value::is_array) => {
            return Err(StrengthDocumentRefusal::MultiWeekProgram);
        }
        None if is_workout_log(&document) => return parse_workout_log(&document, file_name),
        None if is_outside_template(&document) => {
            return parse_outside_template(&document, file_name);
        }
        _ => return Err(StrengthDocumentRefusal::UnknownFormat),
    }
    checked_version(&document)?;
    let exercises = veloq_exercises(&document, set_of_json)?;

    let date = optional(&document, "date", None, Value::as_str)?;
    let string =
        |key| optional(&document, key, None, Value::as_str).map(|found| found.map(str::to_string));
    with_sets(ParsedSession {
        file_stem: file_stem(file_name),
        activity_id: string("activityId")?,
        start: date.map(|date| instant(date, "date", None)).transpose()?,
        length_secs: optional(&document, "durationSeconds", None, small::<u32>)?,
        sport: string("sport")?,
        exercises,
        left_out_sets: 0,
        plan: false,
        name: None,
    })
}

/// Whether a document has the parts an openweight workout log cannot be without.
fn is_workout_log(document: &Value) -> bool {
    document.get("date").is_some_and(Value::is_string)
        && document
            .get("exercises")
            .and_then(Value::as_array)
            .is_some_and(|list| {
                list.iter()
                    .all(|entry| entry["exercise"]["name"].is_string())
            })
}

/// Whether a document has the parts of a workout template: a name, exercises with their sets,
/// and no date.
fn is_outside_template(document: &Value) -> bool {
    document.get("date").is_none()
        && document.get("name").is_some_and(Value::is_string)
        && document
            .get("exercises")
            .and_then(Value::as_array)
            .is_some_and(|list| {
                list.iter()
                    .all(|entry| entry["exercise"]["name"].is_string() && entry["sets"].is_array())
            })
}

/// The equipment a log's free-text equipment means, where the catalogue has it.
fn log_equipment(text: &str) -> Option<Equipment> {
    match text.to_ascii_lowercase().as_str() {
        "barbell" | "ez-bar" | "trap-bar" => Some(Equipment::Barbell),
        "dumbbell" => Some(Equipment::Dumbbell),
        "kettlebell" => Some(Equipment::Kettlebell),
        "cable" => Some(Equipment::Cable),
        "machine" | "smith-machine" => Some(Equipment::Machine),
        "resistance-band" => Some(Equipment::Band),
        "bodyweight" => Some(Equipment::Bodyweight),
        _ => None,
    }
}

/// Fields of a log's set that have no place here.
const LEFT_OUT: [&str; 8] = [
    "distance",
    "rpe",
    "rir",
    "tempo",
    "toFailure",
    "targetReps",
    "targetWeight",
    "targetRPE",
];

/// The weight under `key` in kilograms, in the unit beside it, which a weight cannot be
/// without.
fn outside_weight_kg(
    value: &Value,
    key: &str,
    row: u32,
) -> Result<Option<f64>, StrengthDocumentRefusal> {
    let at = Some(row);
    let Some(weight) = optional(value, key, at, Value::as_f64)? else {
        return Ok(None);
    };
    let weight = checked_measure(weight, key, row)?;
    let unit = match optional(value, "unit", at, Value::as_str)? {
        Some("kg") => WeightUnit::Kilogram,
        Some("lb") => WeightUnit::Pound,
        Some(_) => return Err(out_of_range("unit", at)),
        None => return Err(missing("unit", at)),
    };
    Ok(Some(stored_weight_kg(weight, unit)))
}

/// Fields of a template's set that have no place here. A percentage is of a maximum, which is
/// not held.
const TEMPLATE_LEFT_OUT: [&str; 5] = ["percentage", "targetRPE", "targetRIR", "tempo", "notes"];

/// A template's set. A rep range plans its lower number.
fn set_of_template(value: &Value, row: u32) -> Result<ParsedSet, StrengthDocumentRefusal> {
    let at = Some(row);
    let reps = |key| {
        optional(value, key, at, small::<u32>)?
            .filter(|&reps| reps != 0)
            .map(|reps| checked_reps(reps, row))
            .transpose()
    };
    let measure = |key| {
        optional(value, key, at, Value::as_f64)?
            .map(|number| checked_measure(number, key, row))
            .transpose()
    };
    let target = match reps("targetReps")? {
        Some(reps) => Some(reps),
        None => reps("targetRepsMin")?.or(reps("targetRepsMax")?),
    };
    Ok(ParsedSet {
        order: row,
        warm_up: optional(value, "type", at, Value::as_str)? == Some("warmup"),
        reps: target,
        weight_kg: outside_weight_kg(value, "targetWeight", row)?,
        duration_secs: measure("targetDurationSeconds")?,
        side: optional(value, "side", at, Value::as_str)?
            .filter(|side| !side.is_empty())
            .map(str::to_string),
        rest_secs: measure("restSeconds")?.map(|secs| secs.round() as u32),
        start: None,
    })
}

/// The one rest a plan's exercise holds: the value most of its sets give, the earliest of those
/// tied.
fn planned_rest(sets: &[ParsedSet]) -> Option<u32> {
    let rests: Vec<u32> = sets.iter().filter_map(|set| set.rest_secs).collect();
    let count = |rest: u32| rests.iter().filter(|&&other| other == rest).count();
    rests.iter().copied().reduce(|kept, next| {
        if count(next) > count(kept) {
            next
        } else {
            kept
        }
    })
}

fn plan_session(
    document: &Value,
    file_name: &str,
    exercises: Vec<ParsedExercise>,
    left_out_sets: u32,
) -> Result<ParsedSession, StrengthDocumentRefusal> {
    with_sets(ParsedSession {
        file_stem: file_stem(file_name),
        activity_id: None,
        start: None,
        length_secs: None,
        sport: None,
        exercises,
        left_out_sets,
        plan: true,
        name: optional(document, "name", None, Value::as_str)?
            .filter(|name| !name.trim().is_empty())
            .map(str::to_string),
    })
}

/// The workout a template of [`strength_workout_json`]'s holds.
fn parse_workout_template(
    document: &Value,
    file_name: &str,
) -> Result<ParsedSession, StrengthDocumentRefusal> {
    checked_version(document)?;
    let exercises = veloq_exercises(document, set_of_template)?;
    plan_session(document, file_name, exercises, 0)
}

/// A log's set, `row` being its place among the file's sets. Zero reps, a failed attempt, is
/// read as no reps.
fn set_of_log(value: &Value, row: u32) -> Result<ParsedSet, StrengthDocumentRefusal> {
    let at = Some(row);
    let text = |key| optional(value, key, at, Value::as_str);
    let measure = |key| {
        optional(value, key, at, Value::as_f64)?
            .map(|number| checked_measure(number, key, row))
            .transpose()
    };
    let weight_kg = outside_weight_kg(value, "weight", row)?;
    Ok(ParsedSet {
        warm_up: text("type")? == Some("warmup"),
        reps: optional(value, "reps", at, small::<u32>)?
            .filter(|&reps| reps != 0)
            .map(|reps| checked_reps(reps, row))
            .transpose()?,
        weight_kg,
        duration_secs: measure("durationSeconds")?,
        rest_secs: measure("restSeconds")?.map(|secs| secs.round() as u32),
        ..ParsedSet::default()
    })
}

/// The exercise a file knows by `name` only: its pair when one exercise answers the name, else
/// the name to choose an exercise for, with the nearest ones.
pub(crate) fn named_exercise(
    name: &str,
    equipment: Option<Equipment>,
) -> (u16, Option<u16>, Option<StrengthUnmatchedName>) {
    match match_name(name, equipment) {
        NameMatch::One(found) => (found.category, Some(found.name), None),
        NameMatch::Unmatched(near) => {
            let hits = near
                .into_iter()
                .map(|e| StrengthExerciseHit {
                    category: e.category,
                    name: e.name,
                    label: exercise_display_name(e.category, Some(e.name)),
                })
                .collect();
            let name = name.to_string();
            (0, None, Some(StrengthUnmatchedName { name, hits }))
        }
    }
}

/// The exercises of a log or a template written elsewhere, in their order, and how many sets
/// carried something left out. They are known by name only, matched against the catalogue.
fn outside_exercises(
    document: &Value,
    set_of: impl Fn(&Value, u32) -> Result<ParsedSet, StrengthDocumentRefusal>,
    left_out: impl Fn(&Value) -> bool,
    is_plan: bool,
) -> Result<(Vec<ParsedExercise>, u32), StrengthDocumentRefusal> {
    let list = document["exercises"].as_array().into_iter().flatten();
    let mut placed: Vec<(u32, ParsedExercise)> = Vec::new();
    let mut row = 0;
    let mut left_out_sets = 0;
    for (place, entry) in (1..).zip(list) {
        let first = Some(row + 1);
        let exercise = &entry["exercise"];
        let name = exercise["name"].as_str().unwrap_or_default();
        let equipment = exercise["equipment"].as_str().and_then(log_equipment);
        let (category, exercise_name, unmatched) = named_exercise(name, equipment);
        let superset = optional(entry, "supersetId", first, |value| {
            small::<u32>(value).and_then(|id| id.checked_sub(1))
        })?;
        let order = optional(entry, "order", first, small::<u32>)?.unwrap_or(place);
        let mut sets = Vec::new();
        for value in entry["sets"]
            .as_array()
            .ok_or_else(|| missing("sets", first))?
        {
            row += 1;
            sets.push(set_of(value, row)?);
        }
        // A rest unlike the exercise's one has nowhere to go in a plan. A log's rests are
        // what happened, and their median is read instead.
        let rest = planned_rest(&sets);
        for (value, set) in entry["sets"].as_array().into_iter().flatten().zip(&sets) {
            let unlike = is_plan && set.rest_secs.is_some() && set.rest_secs != rest;
            left_out_sets += u32::from(unlike || left_out(value));
        }
        placed.push((
            order,
            ParsedExercise {
                category,
                name: exercise_name,
                superset,
                sets,
                group_rest_secs: None,
                unmatched,
            },
        ));
    }
    placed.sort_by_key(|(order, _)| *order);
    let mut exercises: Vec<ParsedExercise> = placed.into_iter().map(|(_, e)| e).collect();
    for (order, set) in (1..).zip(exercises.iter_mut().flat_map(|e| &mut e.sets)) {
        set.order = order;
    }

    Ok((exercises, left_out_sets))
}

/// Whether a set carries any of `keys` with something in it.
fn carries(value: &Value, keys: &[&str]) -> bool {
    keys.iter().any(|key| {
        value
            .get(key)
            .is_some_and(|v| !v.is_null() && *v != Value::Bool(false) && *v != "")
    })
}

/// The session an openweight workout log written elsewhere holds.
fn parse_workout_log(
    document: &Value,
    file_name: &str,
) -> Result<ParsedSession, StrengthDocumentRefusal> {
    let (exercises, left_out_sets) = outside_exercises(
        document,
        set_of_log,
        |value| carries(value, &LEFT_OUT),
        false,
    )?;
    let date = document["date"].as_str().unwrap_or_default();
    with_sets(ParsedSession {
        file_stem: file_stem(file_name),
        activity_id: None,
        start: Some(instant(date, "date", None)?),
        length_secs: optional(document, "durationSeconds", None, small::<u32>)?,
        sport: None,
        exercises,
        left_out_sets,
        plan: false,
        name: None,
    })
}

/// The workout an openweight workout template written elsewhere holds.
fn parse_outside_template(
    document: &Value,
    file_name: &str,
) -> Result<ParsedSession, StrengthDocumentRefusal> {
    let (exercises, left_out_sets) = outside_exercises(
        document,
        set_of_template,
        |value| carries(value, &TEMPLATE_LEFT_OUT),
        true,
    )?;
    plan_session(document, file_name, exercises, left_out_sets)
}

/// The unmatched names of a session in its order, each once.
fn unmatched_names(parsed: &ParsedSession) -> Vec<StrengthUnmatchedName> {
    let mut names: Vec<StrengthUnmatchedName> = Vec::new();
    for found in parsed.exercises.iter().filter_map(|e| e.unmatched.as_ref()) {
        if !names.iter().any(|n| n.name == found.name) {
            names.push(found.clone());
        }
    }
    names
}

/// `parsed` with the athlete's choice put to every unmatched name, refused by the first name
/// that has none or whose choice the catalogue does not hold.
pub(crate) fn with_choices(
    mut parsed: ParsedSession,
    choices: &[StrengthNameChoice],
) -> Result<ParsedSession, StrengthDocumentRefusal> {
    let mut row = 1;
    for exercise in &mut parsed.exercises {
        if let Some(unmatched) = exercise.unmatched.take() {
            let Some(chosen) = choices.iter().find(|c| c.name == unmatched.name) else {
                return Err(StrengthDocumentRefusal::UnmatchedExercise {
                    name: unmatched.name,
                });
            };
            checked_pair(chosen.category, Some(chosen.exercise_name), row)?;
            exercise.category = chosen.category;
            exercise.name = Some(chosen.exercise_name);
        }
        row += exercise.sets.len() as u32;
    }
    Ok(parsed)
}

/// A document's bytes read as a FIT workout file, JSON or CSV, whichever its content is.
pub(crate) fn read_strength_document(
    bytes: &[u8],
    file_name: &str,
) -> Result<ParsedSession, StrengthDocumentRefusal> {
    if crate::fit::file_type(bytes) == Some(FILE_TYPE_WORKOUT) {
        return read_workout_fit(bytes, &file_stem(file_name));
    }
    let text = std::str::from_utf8(bytes).map_err(|_| StrengthDocumentRefusal::Unreadable)?;
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    if text.trim_start().starts_with('{') {
        parse_strength_session_json(text, file_name)
    } else {
        parse_strength_session_csv(text, file_name)
    }
}

/// A parsed session as the exercises and groups of a workout to save. A plan's rest is kept as
/// it is planned; a session's is read from its rests as it is from a logged activity's.
pub(crate) fn workout_parts(parsed: ParsedSession) -> (Vec<SessionExercise>, Vec<SessionGroup>) {
    let plan = parsed.plan;
    let mut groups: Vec<SessionGroup> = Vec::new();
    let exercises = parsed
        .exercises
        .into_iter()
        .map(|exercise| {
            if let Some(group_no) = exercise.superset
                && !groups.iter().any(|g| g.group_no == group_no)
            {
                groups.push(SessionGroup {
                    group_no,
                    rest_secs: exercise.group_rest_secs,
                });
            }
            let planned = planned_rest(&exercise.sets);
            let rests: Vec<f64> = exercise
                .sets
                .iter()
                .filter_map(|set| set.rest_secs.map(f64::from))
                .collect();
            SessionExercise {
                exercise_category: exercise.category,
                exercise_name: exercise.name,
                group_no: exercise.superset,
                rest_secs: if plan { planned } else { inferred_rest(&rests) },
                sets: exercise
                    .sets
                    .into_iter()
                    .map(|set| SessionSet {
                        reps: set.reps,
                        weight_kg: set.weight_kg,
                        duration_secs: set.duration_secs,
                        side: set.side,
                        warm_up: set.warm_up,
                        ..SessionSet::default()
                    })
                    .collect(),
            }
        })
        .collect();
    (exercises, groups)
}

impl PersistentEngine {
    /// Store a document's sets as a new saved workout, named `name` or else after the file.
    /// `choices` names the exercise for each name a log did not match. No activity, recording
    /// or upload is made. A refused document stores nothing.
    pub(crate) fn import_strength_workout(
        &self,
        bytes: &[u8],
        file_name: &str,
        name: Option<&str>,
        choices: &[StrengthNameChoice],
        now: i64,
    ) -> Result<Result<sessions::StrengthSession, StrengthDocumentRefusal>, SavedError> {
        let read = read_strength_document(bytes, file_name)
            .and_then(|parsed| with_choices(parsed, choices));
        let parsed = match read {
            Ok(parsed) => parsed,
            Err(refusal) => return Ok(Err(refusal)),
        };
        let name = name.map_or_else(
            || {
                parsed
                    .name
                    .clone()
                    .unwrap_or_else(|| parsed.file_stem.clone())
            },
            str::to_string,
        );
        let (exercises, groups) = workout_parts(parsed);
        self.save_strength_draft(None, &name, exercises, groups, now)
            .map(Ok)
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;
    use crate::persistence::strength_equipment;
    use crate::persistence::strength_live::StartFrom;
    use crate::persistence::strength_sessions::{SessionKind, SessionRest, StrengthSession};
    use crate::strength::loading::{Bar, BarKind, FixedKind, FixedPiece, PlateStock};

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
        engine
            .save_strength_session(&StrengthSession {
                id: "session-1".into(),
                kind: SessionKind::Finished,
                activity_key: Some("lift-1".into()),
                started_at: Some(START),
                ended_at: Some(START + 600),
                created_at: START,
                exercises: vec![
                    exercise(0, 1, vec![warm_up, working, not_done]),
                    exercise(19, 43, vec![hold]),
                    exercise(23, 24, vec![one_side]),
                ],
                rests: vec![SessionRest {
                    started_at: Some(START + 200),
                    duration_secs: Some(90.6),
                }],
                name: None,
                intervals_id: None,
                last_used_at: None,
                groups: vec![],
                current_exercise: None,
                current_set: None,
                rest_started_at: None,
                rest_target_secs: None,
                heart_rate: vec![],
                notes: vec![],
            })
            .unwrap();
        engine
    }

    const HEADER: &str = "order,exercise_category,exercise_name,exercise,set_type,reps,weight_kg,\
                          duration_secs,start_time,primary_muscles,secondary_muscles,side\r\n";

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_session_is_one_csv_row_a_set_in_the_order_it_happened() {
        let engine = engine_with_session();
        let file = strength_session_csv(&engine.db, "lift-1").unwrap().unwrap();
        assert_eq!(file.filename, "Lifting__Monday.csv");
        let rows = [
            "1,0,1,Barbell Bench Press,warmup,10,20,,2026-01-05T08:01:00+02:00,chest;triceps,deltoids,",
            "2,0,1,Barbell Bench Press,active,5,62.5,30.4,2026-01-05T08:02:50+02:00,chest;triceps,deltoids,",
            "3,,,,rest,,,90.6,2026-01-05T08:03:20+02:00,,,",
            "4,19,43,Plank,active,,,45,2026-01-05T08:05:55+02:00,abs;obliques,lower-back,",
            "5,23,24,Single Arm Neutral Grip Dumbbell Row,active,8,22.5,,2026-01-05T08:08:20+02:00,upper-back;biceps,lower-back;forearm,left",
        ];
        assert_eq!(file.content, format!("{HEADER}{}\r\n", rows.join("\r\n")));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_label_holding_a_comma_or_a_quote_stays_one_field() {
        let engine = engine_with_session();
        let mut session = read_document(&engine.db, "lift-1").unwrap().unwrap();
        session.sets[0].label = "Press, \"paused\"".into();
        let line = csv_of(&session).lines().nth(1).unwrap().to_string();
        assert!(
            line.starts_with("1,0,1,\"Press, \"\"paused\"\"\",warmup,10,20,"),
            "{line}"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_json_document_groups_the_same_sets_by_exercise() {
        let engine = engine_with_session();
        let file = strength_session_json(&engine.db, "lift-1")
            .unwrap()
            .unwrap();
        assert_eq!(file.filename, "Lifting__Monday.json");
        let doc: Value = serde_json::from_str(&file.content).unwrap();
        assert_eq!(doc["format"], "veloq.strengthSession");
        assert_eq!(doc["version"], 1);
        assert_eq!(doc["activityId"], "lift-1");
        assert_eq!(doc["sport"], "WeightTraining");
        assert_eq!(doc["name"], "Lifting, Monday");
        assert_eq!(doc["date"], "2026-01-05T08:00:00+02:00");
        assert_eq!(doc["durationSeconds"], 600);
        assert_eq!(doc["exercises"].as_array().unwrap().len(), 3);
        assert_eq!(
            doc["exercises"][0],
            json!({
                "exercise": {
                    "name": "Barbell Bench Press",
                    "equipment": "barbell",
                    "musclesWorked": ["chest", "triceps"],
                    "secondaryMuscles": ["deltoids"],
                    "fitCategory": 0,
                    "fitName": 1
                },
                "order": 1,
                "sets": [
                    {"order": 1, "type": "warmup", "reps": 10, "weight": 20.0, "unit": "kg",
                     "startedAt": "2026-01-05T08:01:00+02:00"},
                    {"order": 2, "type": "working", "reps": 5, "weight": 62.5, "unit": "kg",
                     "durationSeconds": 30, "durationSecondsExact": 30.4, "restSeconds": 91,
                     "startedAt": "2026-01-05T08:02:50+02:00"}
                ]
            })
        );
        assert_eq!(doc["exercises"][1]["sets"][0]["durationSeconds"], 45);
        assert!(doc["exercises"][1]["sets"][0].get("unit").is_none());
        assert_eq!(doc["exercises"][2]["sets"][0]["side"], "left");
        assert_eq!(doc["exercises"][2]["sets"][0]["order"], 4);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_file_session_is_grouped_by_exercise_across_a_circuit() {
        let engine = PersistentEngine::in_memory().unwrap();
        let set = |order, category, set_type, start| crate::fit::FitExerciseSet {
            set_order: order,
            exercise_category: category,
            exercise_name: None,
            set_type,
            repetitions: Some(8),
            weight_kg: None,
            duration_secs: None,
            start_time: Some(start),
            corrected_from: None,
        };
        engine
            .store_exercise_sets(
                "watch-1",
                &[
                    set(0, 0, 0, START),
                    set(1, 23, 0, START + 60),
                    set(2, 0, 0, START + 120),
                ],
            )
            .unwrap();

        let file = strength_session_json(&engine.db, "watch-1")
            .unwrap()
            .unwrap();
        let doc: Value = serde_json::from_str(&file.content).unwrap();
        // No activity row: the first set dates the session, as an instant.
        assert_eq!(doc["date"], "2026-01-05T06:00:00+00:00");
        assert_eq!(doc["exercises"].as_array().unwrap().len(), 2);
        assert_eq!(doc["exercises"][0]["exercise"]["name"], "Bench Press");
        assert!(doc["exercises"][0]["exercise"].get("fitName").is_none());
        assert_eq!(doc["exercises"][0]["sets"][1]["order"], 3);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_activity_with_no_sets_has_no_file() {
        let engine = engine_with_session();
        assert!(
            strength_session_json(&engine.db, "ride-9")
                .unwrap()
                .is_none()
        );
        assert!(
            strength_session_csv(&engine.db, "ride-9")
                .unwrap()
                .is_none()
        );
    }

    fn setup() -> EquipmentSetup {
        EquipmentSetup {
            bars: vec![Bar {
                kind: BarKind::DumbbellHandle,
                weight_kg: 6.0,
                count: 2,
            }],
            plates: vec![PlateStock {
                weight_kg: 5.0,
                count: 8,
            }],
            fixed: vec![FixedPiece {
                kind: FixedKind::Kettlebell,
                weight_kg: 16.0,
                count: 1,
            }],
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_equipment_setup_is_read_back_from_the_document_it_wrote() {
        let engine = PersistentEngine::in_memory().unwrap();
        strength_equipment::replace(&engine.db, &setup()).unwrap();
        let text = equipment_setup_json(&engine.db).unwrap();
        let doc: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(doc["format"], "veloq.equipmentSetup");
        assert_eq!(doc["version"], 1);
        assert_eq!(doc["bars"][0]["kind"], "dumbbellHandle");
        assert_eq!(parse_equipment_setup_json(&text).unwrap(), setup());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_malformed_setup_is_refused_by_the_field_at_fault() {
        let good = |key: &str, value: Value| {
            let mut doc = json!({
                "format": "veloq.equipmentSetup", "version": 1,
                "bars": [{"kind": "barbell", "weightKg": 20, "count": 1}],
                "plates": [{"weightKg": 5, "count": 2}], "fixed": []
            });
            doc[key] = value;
            doc.to_string()
        };
        let cases = [
            ("not json".to_string(), "document"),
            (good("format", json!("other")), "format"),
            (good("version", json!(2)), "version"),
            (good("bars", json!(null)), "bars"),
            (
                good("bars", json!([{"kind": "rope", "weightKg": 1, "count": 1}])),
                "bars[0].kind",
            ),
            (good("plates", json!([{"count": 2}])), "plates[0].weightKg"),
            (
                good("plates", json!([{"weightKg": 5, "count": 0}])),
                "plates[0].count",
            ),
            (
                good("plates", json!([{"weightKg": -5, "count": 1}])),
                "plates[0].weightKg",
            ),
            (
                good(
                    "plates",
                    json!([{"weightKg": 5, "count": 1}, {"weightKg": 5, "count": 1}]),
                ),
                "plates[1].weightKg",
            ),
            (
                good("fixed", json!([{"kind": "dumbbell", "weightKg": 5}])),
                "fixed[0].count",
            ),
        ];
        for (text, field) in cases {
            let refused = parse_equipment_setup_json(&text).unwrap_err().to_string();
            assert!(refused.contains(&format!("{field}:")), "{field}: {refused}");
        }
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
        assert_eq!(from_csv.activity_id, None);
        assert_eq!(from_csv.start, Some(START + 60));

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

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_byte_order_mark_and_reordered_columns_are_read() {
        let text = "\u{feff}side,set_type,exercise_category,exercise_name,reps,weight_kg,\
                    duration_secs,start_time\r\n,active,0,,8,0,,\r\n\r\n";
        let parsed = read_strength_document(text.as_bytes(), "a.b.csv").unwrap();
        assert_eq!(parsed.file_stem, "a.b");
        assert_eq!(parsed.start, None);
        assert_eq!(parsed.exercises[0].name, None);
        assert_eq!(parsed.exercises[0].sets[0].weight_kg, Some(0.0));
    }

    const CSV_COLUMNS: &str =
        "exercise_category,exercise_name,set_type,reps,weight_kg,duration_secs,start_time,side";

    fn refusal_of(text: &str) -> StrengthDocumentRefusal {
        read_strength_document(text.as_bytes(), "x").unwrap_err()
    }

    fn missing(column: &str, row: Option<u32>) -> StrengthDocumentRefusal {
        StrengthDocumentRefusal::MissingColumn {
            column: column.into(),
            row,
        }
    }

    fn out_of_range(column: &str, row: Option<u32>) -> StrengthDocumentRefusal {
        StrengthDocumentRefusal::OutOfRange {
            column: column.into(),
            row,
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_csv_at_fault_is_refused_by_its_row_and_column() {
        let file = |rows: &str| format!("{CSV_COLUMNS}\r\n0,1,active,5,20,,,\r\n{rows}\r\n");
        let cases = [
            (
                file("0,9999,active,5,20,,,"),
                StrengthDocumentRefusal::UnknownExercise {
                    row: 3,
                    category: 0,
                    name: 9999,
                },
            ),
            (file("0,1,active,0,20,,,"), out_of_range("reps", Some(3))),
            (
                file("0,1,active,5,-1,,,"),
                out_of_range("weight_kg", Some(3)),
            ),
            (
                file("0,1,active,5,inf,,,"),
                out_of_range("weight_kg", Some(3)),
            ),
            (
                file("0,1,active,5,20,x,,"),
                out_of_range("duration_secs", Some(3)),
            ),
            (
                file("0,1,active,5,20,,monday,"),
                out_of_range("start_time", Some(3)),
            ),
            (file("0,1,drop,5,20,,,"), out_of_range("set_type", Some(3))),
            (
                file(",,active,5,20,,,"),
                missing("exercise_category", Some(3)),
            ),
            (file("0,1,active"), missing("reps", Some(3))),
            (
                "set_type,reps\r\nactive,5\r\n".into(),
                missing("exercise_category", None),
            ),
            (
                format!("{CSV_COLUMNS}\r\n"),
                StrengthDocumentRefusal::NoSets,
            ),
            (
                format!("{CSV_COLUMNS}\r\n,,rest,,,60,,\r\n"),
                StrengthDocumentRefusal::NoSets,
            ),
            (String::new(), StrengthDocumentRefusal::NoSets),
        ];
        for (text, refusal) in cases {
            assert_eq!(refusal_of(&text), refusal, "{text}");
        }
        assert_eq!(
            read_strength_document(&[0xff, 0xfe, 0x00], "x").unwrap_err(),
            StrengthDocumentRefusal::Unreadable
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_json_at_fault_is_refused_by_name() {
        let doc = |edit: &dyn Fn(&mut Value)| {
            let mut doc: Value = serde_json::from_str(&written().0).unwrap();
            edit(&mut doc);
            doc.to_string()
        };
        let cases = [
            ("{".to_string(), StrengthDocumentRefusal::Unreadable),
            (
                doc(&|d| d["format"] = json!("other")),
                StrengthDocumentRefusal::UnknownFormat,
            ),
            (
                doc(&|d| d["version"] = json!(2)),
                StrengthDocumentRefusal::NewerVersion { version: 2 },
            ),
            (
                doc(&|d| d["version"] = json!("1")),
                StrengthDocumentRefusal::UnknownFormat,
            ),
            (
                doc(&|d| d["exercises"] = json!([])),
                StrengthDocumentRefusal::NoSets,
            ),
            (
                doc(&|d| d["exercises"] = json!(null)),
                missing("exercises", None),
            ),
            (
                doc(&|d| d["exercises"][1]["exercise"]["fitName"] = json!(9999)),
                StrengthDocumentRefusal::UnknownExercise {
                    row: 3,
                    category: 19,
                    name: 9999,
                },
            ),
            (
                doc(&|d| d["exercises"][0]["sets"][1]["unit"] = json!("lb")),
                out_of_range("unit", Some(2)),
            ),
            (
                doc(&|d| d["exercises"][0]["sets"][1]["unit"] = json!(null)),
                missing("unit", Some(2)),
            ),
            (
                doc(&|d| d["exercises"][0]["sets"][0]["reps"] = json!(70_000)),
                out_of_range("reps", Some(1)),
            ),
        ];
        for (text, refusal) in cases {
            assert_eq!(refusal_of(&text), refusal, "{text}");
        }
    }

    fn count(engine: &PersistentEngine, table: &str) -> i64 {
        engine
            .db
            .query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))
            .unwrap()
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_import_adds_one_saved_workout_of_planned_sets_and_no_recording() {
        let engine = PersistentEngine::in_memory().unwrap();
        let live = engine
            .start_live_strength_session(&StartFrom::Blank, START)
            .unwrap();
        let (_, csv) = written();
        let before = (
            count(&engine, "recordings"),
            count(&engine, "exercise_sets"),
        );

        let saved = engine
            .import_strength_workout(csv.as_bytes(), "Push day.csv", None, &[], START)
            .unwrap()
            .unwrap();

        assert_eq!(saved.name.as_deref(), Some("Push day"));
        assert_eq!(engine.list_strength_workouts().unwrap().len(), 1);
        let stored = engine.get_strength_session(&saved.id).unwrap().unwrap();
        assert_eq!(stored.kind, SessionKind::Saved);
        let sets: Vec<_> = stored.exercises.iter().flat_map(|e| &e.sets).collect();
        assert_eq!(sets.len(), 4);
        assert!(sets.iter().all(|s| !s.done && s.done_at.is_none()));
        assert!(sets[0].warm_up);
        assert_eq!(sets[1].planned_weight_kg, Some(62.5));
        assert_eq!(sets[2].planned_duration_secs, Some(45.0));
        assert_eq!(sets[3].side.as_deref(), Some("left"));
        assert_eq!(stored.exercises[0].rest_secs, Some(90));
        assert_eq!(stored.exercises[1].rest_secs, None);
        assert_eq!(
            before,
            (
                count(&engine, "recordings"),
                count(&engine, "exercise_sets")
            )
        );
        assert_eq!(engine.live_strength_session().unwrap(), Some(live));

        engine
            .import_strength_workout(csv.as_bytes(), "Push day.csv", Some("Again"), &[], START)
            .unwrap()
            .unwrap();
        assert_eq!(engine.list_strength_workouts().unwrap().len(), 2);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_import_keeps_supersets_and_a_refused_one_stores_nothing() {
        let engine = PersistentEngine::in_memory().unwrap();
        let mut doc: Value = serde_json::from_str(&written().0).unwrap();
        doc["exercises"][0]["supersetId"] = json!(1);
        doc["exercises"][1]["supersetId"] = json!(1);
        let saved = engine
            .import_strength_workout(doc.to_string().as_bytes(), "s.json", None, &[], START)
            .unwrap()
            .unwrap();
        let groups: Vec<_> = saved.exercises.iter().map(|e| e.group_no).collect();
        assert_eq!(groups, [Some(0), Some(0), None]);

        doc["version"] = json!(2);
        let refused = engine
            .import_strength_workout(doc.to_string().as_bytes(), "s.json", None, &[], START)
            .unwrap();
        assert_eq!(
            refused.unwrap_err(),
            StrengthDocumentRefusal::NewerVersion { version: 2 }
        );
        let columns = "exercise_category,exercise_name,set_type,reps,weight_kg,duration_secs,\
                       start_time,side";
        for text in [
            format!("{columns}\n0,9999,active,5,20,,,\n"),
            "set_type,reps\nactive,5\n".to_string(),
        ] {
            let refused = engine
                .import_strength_workout(text.as_bytes(), "s.csv", None, &[], START)
                .unwrap();
            assert!(refused.is_err(), "{text}");
        }
        assert_eq!(count(&engine, "strength_sessions"), 1);
    }

    /// A log written elsewhere, in pounds: a warm-up, a superset with a timed hold, and a rest.
    fn outside_log() -> Value {
        json!({
            "date": "2026-02-03T07:00:00Z",
            "exercises": [
                {"order": 2, "supersetId": 1, "exercise": {"name": "Plank"},
                 "sets": [{"durationSeconds": 40}]},
                {"order": 1, "supersetId": 1,
                 "exercise": {"name": "Barbell Bench Presses", "equipment": "barbell"},
                 "sets": [
                     {"type": "warmup", "reps": 10, "weight": 45, "unit": "lb"},
                     {"type": "amrap", "reps": 5, "weight": 135, "unit": "lb", "restSeconds": 90}
                 ]}
            ]
        })
    }

    fn pounds(lb: f64) -> Option<f64> {
        Some(crate::strength::weight::stored_weight_kg(
            lb,
            crate::strength::weight::WeightUnit::Pound,
        ))
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_log_written_elsewhere_reads_in_kilograms_with_its_groups_and_rests() {
        let text = outside_log().to_string();
        let parsed = read_strength_document(text.as_bytes(), "Tuesday.json").unwrap();

        assert_eq!(parsed.start, Some(1_770_102_000));
        let groups: Vec<_> = parsed.exercises.iter().map(|e| e.superset).collect();
        assert_eq!(groups, [Some(0), Some(0)]);
        let press = &parsed.exercises[0].sets;
        assert!(press[0].warm_up && !press[1].warm_up);
        assert_eq!(press[0].weight_kg, pounds(45.0));
        assert_eq!(press[1].weight_kg, pounds(135.0));
        assert_eq!(press[1].rest_secs, Some(90));
        let hold = &parsed.exercises[1].sets[0];
        assert_eq!((hold.order, hold.duration_secs), (3, Some(40.0)));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_unmatched_name_is_offered_hits_and_imports_only_once_chosen() {
        let engine = PersistentEngine::in_memory().unwrap();
        let mut log = outside_log();
        log["exercises"][0]["exercise"]["name"] = json!("EZ-Bar Skullcrusher");
        let text = log.to_string();

        let StrengthDocumentRead::Read { preview } =
            preview_strength_document(text.as_bytes(), "t.json")
        else {
            panic!("refused");
        };
        assert_eq!(
            preview.exercise_names,
            ["Barbell Bench Press", "EZ-Bar Skullcrusher"]
        );
        let [unmatched] = &preview.unmatched[..] else {
            panic!("{:?}", preview.unmatched);
        };
        assert_eq!(unmatched.name, "EZ-Bar Skullcrusher");
        assert!(!unmatched.hits.is_empty());

        let import = |choices: &[StrengthNameChoice]| {
            engine
                .import_strength_workout(text.as_bytes(), "t.json", None, choices, START)
                .unwrap()
        };
        assert_eq!(
            import(&[]).unwrap_err(),
            StrengthDocumentRefusal::UnmatchedExercise {
                name: "EZ-Bar Skullcrusher".into()
            }
        );
        let mut choice = StrengthNameChoice {
            name: "EZ-Bar Skullcrusher".into(),
            category: 0,
            exercise_name: 9999,
        };
        assert!(matches!(
            import(std::slice::from_ref(&choice)),
            Err(StrengthDocumentRefusal::UnknownExercise { row: 3, .. })
        ));
        assert_eq!(count(&engine, "strength_sessions"), 0);

        choice.exercise_name = 1;
        let saved = import(&[choice]).unwrap();
        let pairs: Vec<_> = saved
            .exercises
            .iter()
            .map(|e| (e.exercise_category, e.exercise_name))
            .collect();
        assert_eq!(pairs, [(0, Some(1)), (0, Some(1))]);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_log_weight_with_no_unit_is_refused_by_its_row() {
        let mut log = outside_log();
        log["exercises"][1]["sets"][1]["unit"] = json!(null);
        assert_eq!(refusal_of(&log.to_string()), missing("unit", Some(3)));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_log_set_carrying_what_is_not_kept_is_kept_and_counted() {
        let mut log = outside_log();
        log["exercises"][0]["sets"][0]["distance"] = json!(20);
        log["exercises"][1]["sets"][0]["toFailure"] = json!(false);
        log["exercises"][1]["sets"][1]["rpe"] = json!(8);
        log["exercises"][1]["sets"][1]["reps"] = json!(0);
        let StrengthDocumentRead::Read { preview } =
            preview_strength_document(log.to_string().as_bytes(), "t.json")
        else {
            panic!("refused");
        };
        assert_eq!((preview.set_count, preview.left_out_set_count), (3, 2));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_veloq_document_reads_by_its_pairs_whatever_its_names_say() {
        let mut doc: Value = serde_json::from_str(&written().0).unwrap();
        doc["exercises"][0]["exercise"]["name"] = json!("Zzyzx");
        let parsed = read_strength_document(doc.to_string().as_bytes(), "x").unwrap();
        assert_eq!(parsed.exercises[0].name, Some(1));
        assert_eq!(parsed.exercises[0].unmatched, None);
        doc.as_object_mut().unwrap().remove("version");
        assert_eq!(
            refusal_of(&doc.to_string()),
            StrengthDocumentRefusal::UnknownFormat
        );
    }

    /// A warm-up and a press rested 150 s, then a superset of a timed hold and a one-sided row
    /// rested 45 s as a group.
    fn saved_plan(engine: &PersistentEngine) -> String {
        let set = |reps, weight_kg| SessionSet {
            reps,
            weight_kg,
            ..SessionSet::default()
        };
        let press = SessionExercise {
            rest_secs: Some(150),
            ..exercise(
                0,
                1,
                vec![
                    SessionSet {
                        warm_up: true,
                        ..set(Some(10), Some(20.0))
                    },
                    set(Some(5), Some(62.5)),
                ],
            )
        };
        let hold = SessionExercise {
            group_no: Some(0),
            ..exercise(
                19,
                43,
                vec![SessionSet {
                    duration_secs: Some(45.0),
                    ..SessionSet::default()
                }],
            )
        };
        let row = SessionExercise {
            group_no: Some(0),
            rest_secs: Some(20),
            ..exercise(
                23,
                24,
                vec![SessionSet {
                    side: Some("left".into()),
                    ..set(Some(8), Some(22.5))
                }],
            )
        };
        let groups = vec![SessionGroup {
            group_no: 0,
            rest_secs: Some(45),
        }];
        engine
            .save_strength_draft(None, "Upper day", vec![press, hold, row], groups, START)
            .unwrap()
            .id
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_saved_workout_is_written_as_a_template_and_reads_back_the_same() {
        let engine = PersistentEngine::in_memory().unwrap();
        let id = saved_plan(&engine);

        let file = strength_workout_json(&engine.db, &id).unwrap();
        assert_eq!(file.filename, "Upper_day.json");
        let doc: Value = serde_json::from_str(&file.content).unwrap();
        assert_eq!(doc["format"], "veloq.strengthWorkout");
        assert_eq!(doc["version"], 1);
        assert_eq!(doc["name"], "Upper day");
        for absent in ["id", "date", "activityId", "createdAt"] {
            assert!(doc.get(absent).is_none(), "{absent}");
        }
        let press = &doc["exercises"][0];
        assert_eq!(press["order"], 1);
        assert!(press.get("supersetId").is_none());
        assert_eq!(press["exercise"]["name"], "Barbell Bench Press");
        assert_eq!(press["exercise"]["fitCategory"], 0);
        assert_eq!(press["exercise"]["fitName"], 1);
        assert_eq!(
            press["exercise"]["musclesWorked"],
            json!(["chest", "triceps"])
        );
        assert_eq!(
            press["sets"],
            json!([
                {"type": "warmup", "targetReps": 10, "targetWeight": 20.0, "unit": "kg",
                 "restSeconds": 150},
                {"type": "working", "targetReps": 5, "targetWeight": 62.5, "unit": "kg",
                 "restSeconds": 150}
            ])
        );
        let hold = &doc["exercises"][1];
        assert_eq!(
            (hold["order"].as_u64(), hold["supersetId"].as_u64()),
            (Some(2), Some(1))
        );
        assert_eq!(hold["supersetRestSeconds"], 45);
        assert_eq!(
            hold["sets"],
            json!([{"type": "working", "targetDurationSeconds": 45.0}])
        );
        assert_eq!(doc["exercises"][2]["sets"][0]["side"], "left");

        let saved = engine
            .import_strength_workout(file.content.as_bytes(), "x.json", None, &[], START + 1)
            .unwrap()
            .unwrap();
        let original = engine.get_strength_session(&id).unwrap().unwrap();
        assert_eq!(saved.name.as_deref(), Some("Upper day"));
        assert_eq!(saved.exercises, original.exercises);
        assert_eq!(saved.groups, original.groups);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn only_a_saved_workout_with_a_set_is_written() {
        let engine = engine_with_session();
        let empty = engine
            .save_strength_draft(None, "Empty", vec![exercise(0, 1, vec![])], vec![], START)
            .unwrap();
        for id in ["absent", "session-1", empty.id.as_str()] {
            assert!(
                matches!(
                    strength_workout_json(&engine.db, id),
                    Err(VeloqError::Refused { .. })
                ),
                "{id}"
            );
        }
    }

    /// A template written elsewhere, in pounds, with a rep range, a percentage set and rests
    /// that differ.
    fn outside_template() -> Value {
        json!({
            "name": "Press day",
            "exercises": [{
                "exercise": {"name": "Barbell Bench Press", "equipment": "barbell"},
                "sets": [
                    {"targetRepsMin": 8, "targetRepsMax": 12, "targetWeight": 135, "unit": "lb",
                     "restSeconds": 90},
                    {"targetReps": 5, "percentage": 80, "percentageOf": "1RM",
                     "restSeconds": 90},
                    {"targetReps": 5, "type": "warmup", "restSeconds": 120},
                    {"targetReps": 5, "restSeconds": 90}
                ]
            }]
        })
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_template_written_elsewhere_plans_the_lower_reps_and_counts_what_is_left_out() {
        let engine = PersistentEngine::in_memory().unwrap();
        let text = outside_template().to_string();
        let StrengthDocumentRead::Read { preview } =
            preview_strength_document(text.as_bytes(), "t.json")
        else {
            panic!("refused");
        };
        assert!(preview.is_plan);
        assert_eq!((preview.set_count, preview.left_out_set_count), (4, 2));

        let saved = engine
            .import_strength_workout(text.as_bytes(), "t.json", None, &[], START)
            .unwrap()
            .unwrap();
        assert_eq!(saved.name.as_deref(), Some("Press day"));
        let press = &saved.exercises[0];
        assert_eq!(press.rest_secs, Some(90));
        let planned: Vec<_> = press
            .sets
            .iter()
            .map(|s| (s.planned_reps, s.planned_weight_kg, s.warm_up))
            .collect();
        assert_eq!(
            planned,
            [
                (Some(8), pounds(135.0), false),
                (Some(5), None, false),
                (Some(5), None, true),
                (Some(5), None, false),
            ]
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_unmatched_name_in_a_template_imports_only_once_chosen() {
        let engine = PersistentEngine::in_memory().unwrap();
        let mut template = outside_template();
        template["exercises"][0]["exercise"]["name"] = json!("Zzyzx Press");
        let text = template.to_string();
        let import = |choices: &[StrengthNameChoice]| {
            engine
                .import_strength_workout(text.as_bytes(), "t.json", None, choices, START)
                .unwrap()
        };
        assert_eq!(
            import(&[]).unwrap_err(),
            StrengthDocumentRefusal::UnmatchedExercise {
                name: "Zzyzx Press".into()
            }
        );
        assert_eq!(count(&engine, "strength_sessions"), 0);
        let saved = import(&[StrengthNameChoice {
            name: "Zzyzx Press".into(),
            category: 0,
            exercise_name: 1,
        }])
        .unwrap();
        assert_eq!(saved.exercises[0].exercise_name, Some(1));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_plan_is_no_finished_session_and_a_log_is() {
        let engine = PersistentEngine::in_memory().unwrap();
        let written = strength_workout_json(&engine.db, &saved_plan(&engine)).unwrap();
        for text in [written.content, outside_template().to_string()] {
            let plan = read_strength_document(text.as_bytes(), "t.json").unwrap();
            assert_eq!(plan.performed(), Err(StrengthDocumentRefusal::PlanNotDone));
        }
        let log = read_strength_document(outside_log().to_string().as_bytes(), "l.json").unwrap();
        assert_eq!(log.performed(), Ok(()));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_workout_file_is_read_and_imported_as_a_saved_workout_and_a_cut_one_stores_nothing() {
        let engine = PersistentEngine::in_memory().unwrap();
        let id = saved_plan(&engine);
        let file = engine.export_strength_workout_fit(&id).unwrap();
        let shared = strength_workout_fit(&engine.db, &id).unwrap();
        assert_eq!(
            shared.filename,
            format!("{}.fit", gpx_file_stem("Upper day"))
        );
        assert!(matches!(
            strength_workout_fit(&engine.db, "absent"),
            Err(VeloqError::Refused { .. })
        ));
        let held = count(&engine, "strength_sessions");

        for cut in [file.len() - 1, file.len() / 2, 20] {
            let import = engine
                .import_strength_workout(&file[..cut], "x.fit", None, &[], START + 1)
                .unwrap();
            assert_eq!(import, Err(StrengthDocumentRefusal::Unreadable), "{cut}");
        }
        assert_eq!(count(&engine, "strength_sessions"), held);

        let StrengthDocumentRead::Read { preview } = preview_strength_document(&file, "x.fit")
        else {
            panic!("refused");
        };
        assert!(preview.is_plan);
        assert_eq!((preview.set_count, preview.left_out_set_count), (4, 0));

        let saved = engine
            .import_strength_workout(&file, "x.fit", None, &[], START + 1)
            .unwrap()
            .unwrap();
        let original = engine.get_strength_session(&id).unwrap().unwrap();
        assert_eq!(saved.name.as_deref(), Some("Upper day"));
        // A grouped exercise's own rest is not written to the file.
        let mut expected = original.exercises.clone();
        for exercise in expected.iter_mut().filter(|e| e.group_no.is_some()) {
            exercise.rest_secs = None;
        }
        assert_eq!(saved.exercises, expected);
        assert_eq!(saved.groups, original.groups);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_program_of_weeks_is_refused_as_one() {
        let program = json!({"name": "Two days", "weeks": [{"workouts": [outside_template()]}]});
        assert_eq!(
            refusal_of(&program.to_string()),
            StrengthDocumentRefusal::MultiWeekProgram
        );
    }
}
