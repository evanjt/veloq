//! Reading strength documents back, and storing one as a saved workout.

use super::*;

/// Why a document was not read. A row is the CSV record as a spreadsheet numbers it, the
/// header being row 1, for JSON the set counted from 1 through the exercises, and for a workout
/// file the step counted from 1.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum, serde::Serialize)]
#[serde(rename_all = "camelCase")]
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
    /// A FIT file of a recorded activity, which the activity import takes.
    ActivityFile,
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
#[derive(Debug, Clone, PartialEq, uniffi::Record, serde::Serialize)]
#[serde(rename_all = "camelCase")]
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
    /// The start, where the document carries a start or set times.
    /// Unit: epoch_second.
    pub start: Option<f64>,
    /// A finished session from this document needs its length given.
    pub needs_length: bool,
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

#[derive(Debug, Clone, PartialEq, uniffi::Enum, serde::Serialize)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiStrengthDocumentRead")]
pub enum StrengthDocumentRead {
    Read { preview: StrengthDocumentPreview },
    Refused { refusal: StrengthDocumentRefusal },
}

#[derive(Debug, Clone, PartialEq, uniffi::Enum, serde::Serialize)]
#[serde(rename_all = "camelCase")]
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
                start: parsed.began_at().map(|at| at as f64),
                needs_length: parsed.lacks_length(),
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
    /// When the session began: the document's own start, or its earliest set time.
    pub(crate) fn began_at(&self) -> Option<i64> {
        self.start.or_else(|| {
            let sets = self.exercises.iter().flat_map(|e| &e.sets);
            sets.filter_map(|set| set.start).min()
        })
    }

    /// Whether storing this as done training needs a length from the caller: the document
    /// gives no set time to end it by and no length of its own.
    pub(crate) fn lacks_length(&self) -> bool {
        let mut sets = self.exercises.iter().flat_map(|e| &e.sets);
        sets.all(|set| set.start.is_none()) && self.length_secs.unwrap_or(0) == 0
    }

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

/// The columns a CSV may carry: the activity it was written from and the session's start.
const SESSION_COLUMNS: [&str; 2] = ["activity_id", "session_start"];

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

    let session_at =
        SESSION_COLUMNS.map(|column| header.iter().position(|cell| cell.trim() == column));
    let mut activity_id = None;
    let mut session_start = None;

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
        let [id, began] = session_at.map(|index| {
            index
                .and_then(|index| record.get(index))
                .map(|cell| cell.trim())
                .filter(|cell| !cell.is_empty())
        });
        activity_id = activity_id.or_else(|| id.map(str::to_string));
        if let (None, Some(time)) = (session_start, began) {
            session_start = Some(instant(time, "session_start", Some(row))?);
        }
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

    // A session cannot start after its first set, whatever an edit left in the column.
    let start = exercises
        .iter()
        .flat_map(|e| &e.sets)
        .filter_map(|set| set.start)
        .chain(session_start)
        .min();
    with_sets(ParsedSession {
        file_stem: file_stem(file_name),
        activity_id,
        start,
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
    match crate::fit::file_type(bytes) {
        Some(FILE_TYPE_WORKOUT) => return read_workout_fit(bytes, &file_stem(file_name)),
        Some(FILE_TYPE_ACTIVITY) => return Err(StrengthDocumentRefusal::ActivityFile),
        _ => {}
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
