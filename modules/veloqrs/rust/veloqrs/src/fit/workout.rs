//! A strength workout as a FIT workout file, both ways. Written: a `workout` message,
//! one `workout_step` per planned set and per rest, repeat steps over runs of
//! equal sets or rounds, and an `exercise_title` per distinct exercise. A step
//! names its exercise by the profile's category and name pair, so a device
//! that reads workout files shows the lift, its reps or time and its weight.
//!
//! Read: the repeats are played out, then the sets are gathered into exercises.
//! Exercises are a group when one repeat plays both, or when they alternate with
//! no rest between one and the next. A step that names no pair is read as a plan
//! line.

use std::collections::{HashMap, HashSet};
use std::fmt;

use fitparser::profile::MesgNum;
use veloq_import::fit::{decode, finite_number};

use crate::fit::write::{
    BASE_ENUM, BASE_STRING, BASE_UINT16, BASE_UINT32, FILE_TYPE_WORKOUT, FIT_EPOCH_UNIX,
    INVALID_UINT16, INVALID_UINT32, MESG_EXERCISE_TITLE, MESG_WORKOUT, MESG_WORKOUT_STEP,
    definition, file_id, wrap,
};
use crate::persistence::export::strength::{
    ParsedExercise, ParsedSession, ParsedSet, StrengthDocumentRefusal, StrengthUnmatchedName,
    checked_measure, checked_reps, named_exercise, out_of_range, with_sets,
};
use crate::persistence::strength_saved::known_exercise;
use crate::persistence::strength_sessions::{SessionExercise, SessionSet, StrengthSession};
use crate::strength::catalogue;
use crate::strength::plan_line::{PlanLineReading, read_line};
use crate::strength::weight::WeightUnit;

const DURATION_TIME: u8 = 0;
const DURATION_OPEN: u8 = 5;
const DURATION_REPEAT_UNTIL_STEPS_COMPLETE: u8 = 6;
const DURATION_REPS: u8 = 29;
const INTENSITY_ACTIVE: u8 = 0;
const INTENSITY_REST: u8 = 1;
const INTENSITY_WARM_UP: u8 = 2;
/// The profile's `target_type` of a step with no target.
const TARGET_OPEN: u8 = 2;
/// The profile's strength sport and sub-sport pair for a workout.
const SPORT_TRAINING: u8 = 10;
const SUB_SPORT_STRENGTH: u8 = 20;
/// The largest weight the step field holds, in hundredths of a kilogram.
const MAX_WEIGHT_CENTI_KG: f64 = 65_534.0;
/// Bytes the workout's name and a step's notes are cut to.
const NAME_BYTES: usize = 64;
/// The most steps and sets one file is read as once its repeats are played out.
const MAX_PLAYED: usize = 1_000;
/// The last of the profile's duration types that repeat earlier steps.
const DURATION_REPEAT_LAST: u8 = 13;

/// Why a workout was not written.
#[derive(Debug, Clone, PartialEq)]
pub enum WorkoutFitError {
    /// The workout holds no set.
    NoSets,
    /// A set's weight is negative, not a number or above what the file holds.
    WeightOutOfRange(f64),
}

impl fmt::Display for WorkoutFitError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            WorkoutFitError::NoSets => write!(f, "the workout has no set"),
            WorkoutFitError::WeightOutOfRange(kg) => {
                write!(f, "{kg} kg does not fit a workout step")
            }
        }
    }
}

impl std::error::Error for WorkoutFitError {}

/// One step as the file holds it. A repeat step has `repeat` set, and then
/// `from` is the step it goes back to and `count` the number of rounds.
#[derive(Debug, Clone, PartialEq)]
enum Step {
    Set {
        duration: Duration,
        category: u16,
        name: Option<u16>,
        weight_centi_kg: Option<u16>,
        warm_up: bool,
        side: Option<String>,
    },
    Rest {
        secs: u32,
    },
    Repeat {
        from: u16,
        count: u32,
    },
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Duration {
    Reps(u32),
    Millis(u32),
    Open,
}

/// The profile's `fit_base_unit` value of a weight unit: 0 is "other", so kilogram is 1.
fn base_unit(unit: WeightUnit) -> u16 {
    match unit {
        WeightUnit::Kilogram => 1,
        WeightUnit::Pound => 2,
    }
}

fn weight_field(kg: Option<f64>) -> Result<Option<u16>, WorkoutFitError> {
    let Some(kg) = kg else { return Ok(None) };
    let centi = (kg * 100.0).round();
    if !centi.is_finite() || !(0.0..=MAX_WEIGHT_CENTI_KG).contains(&centi) {
        return Err(WorkoutFitError::WeightOutOfRange(kg));
    }
    Ok(Some(centi as u16))
}

fn set_step(exercise: &SessionExercise, set: &SessionSet) -> Result<Step, WorkoutFitError> {
    let reps = set.planned_reps.or(set.reps).filter(|r| *r > 0);
    let secs = set
        .planned_duration_secs
        .or(set.duration_secs)
        .filter(|s| s.is_finite() && *s > 0.0);
    let duration = match (reps, secs) {
        (Some(reps), _) => Duration::Reps(reps),
        (None, Some(secs)) => {
            Duration::Millis((secs * 1000.0).round().min(f64::from(u32::MAX - 1)) as u32)
        }
        (None, None) => Duration::Open,
    };
    Ok(Step::Set {
        duration,
        category: exercise.exercise_category,
        name: exercise.exercise_name,
        weight_centi_kg: weight_field(set.planned_weight_kg.or(set.weight_kg))?,
        warm_up: set.warm_up,
        side: set.side.clone(),
    })
}

/// A run of members that is done together: one exercise, or the exercises of a group,
/// and the rest that ends each round.
struct Block<'a> {
    members: Vec<&'a SessionExercise>,
    rest_secs: Option<u32>,
}

fn blocks(workout: &StrengthSession) -> Vec<Block<'_>> {
    let mut blocks: Vec<Block<'_>> = Vec::new();
    let mut seen: Vec<u32> = Vec::new();
    for exercise in &workout.exercises {
        match exercise.group_no {
            None => blocks.push(Block {
                members: vec![exercise],
                rest_secs: exercise.rest_secs,
            }),
            Some(no) if !seen.contains(&no) => {
                seen.push(no);
                let rest_secs = workout
                    .groups
                    .iter()
                    .find(|g| g.group_no == no)
                    .and_then(|g| g.rest_secs);
                blocks.push(Block {
                    members: workout
                        .exercises
                        .iter()
                        .filter(|e| e.group_no == Some(no))
                        .collect(),
                    rest_secs,
                });
            }
            Some(_) => {}
        }
    }
    blocks
}

/// The rounds of a block, each the steps done once through: the member sets of that round
/// in order, then the rest.
fn rounds(block: &Block<'_>) -> Result<Vec<Vec<Step>>, WorkoutFitError> {
    let count = block
        .members
        .iter()
        .map(|e| e.sets.len())
        .max()
        .unwrap_or(0);
    let mut rounds = Vec::with_capacity(count);
    for round in 0..count {
        let mut steps = Vec::new();
        for exercise in &block.members {
            if let Some(set) = exercise.sets.get(round) {
                steps.push(set_step(exercise, set)?);
            }
        }
        if let Some(secs) = block.rest_secs.filter(|s| *s > 0) {
            steps.push(Step::Rest { secs });
        }
        rounds.push(steps);
    }
    Ok(rounds)
}

/// Append the rounds, a run of equal ones as a single pass and a repeat step. Members with
/// different numbers of sets make unequal rounds the file spells out, so they are never
/// folded.
fn push_rounds(steps: &mut Vec<Step>, block: &Block<'_>, rounds: Vec<Vec<Step>>) {
    let even = block
        .members
        .windows(2)
        .all(|pair| pair[0].sets.len() == pair[1].sets.len());
    let block_start = steps.len().min(usize::from(u16::MAX)) as u16;
    let mut index = 0;
    while index < rounds.len() {
        let run = if even {
            rounds[index..]
                .iter()
                .take_while(|round| **round == rounds[index])
                .count()
        } else {
            1
        };
        let from = steps.len().min(usize::from(u16::MAX)) as u16;
        steps.extend(rounds[index].iter().cloned());
        if run > 1 {
            steps.push(Step::Repeat {
                from,
                count: run as u32,
            });
        }
        index += run;
    }
    // The members alternate only when the first comes round again. Without that a repeat of one
    // says the steps are one group.
    if block.members.len() > 1 && block.members[0].sets.len() < 2 {
        steps.push(Step::Repeat {
            from: block_start,
            count: 1,
        });
    }
}

fn steps_of(workout: &StrengthSession) -> Result<Vec<Step>, WorkoutFitError> {
    let mut steps = Vec::new();
    for block in blocks(workout) {
        let rounds = rounds(&block)?;
        push_rounds(&mut steps, &block, rounds);
    }
    if !steps.iter().any(|s| matches!(s, Step::Set { .. })) {
        return Err(WorkoutFitError::NoSets);
    }
    Ok(steps)
}

fn cut(text: &str) -> &str {
    let mut end = text.len().min(NAME_BYTES);
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    &text[..end]
}

fn string_field(out: &mut Vec<u8>, text: &str) {
    out.extend_from_slice(text.as_bytes());
    out.push(0);
}

/// The distinct named exercises in the order they first appear.
fn titles(workout: &StrengthSession) -> Vec<(u16, u16, String)> {
    let mut titles: Vec<(u16, u16, String)> = Vec::new();
    for exercise in &workout.exercises {
        let Some(name) = exercise.exercise_name else {
            continue;
        };
        let category = exercise.exercise_category;
        if titles.iter().any(|t| (t.0, t.1) == (category, name)) {
            continue;
        }
        if let Some(found) = catalogue::lookup(category, name) {
            titles.push((category, name, catalogue::english(found.label_key)));
        }
    }
    titles
}

/// The FIT workout file for a saved workout, its weights shown in `unit`.
pub(crate) fn workout_to_fit(
    workout: &StrengthSession,
    unit: WeightUnit,
) -> Result<Vec<u8>, WorkoutFitError> {
    let steps = steps_of(workout)?;
    let created = (workout.created_at - FIT_EPOCH_UNIX).clamp(0, i64::from(u32::MAX - 1)) as u32;
    let mut data = Vec::new();
    file_id(&mut data, FILE_TYPE_WORKOUT, created);

    let name = cut(workout.name.as_deref().unwrap_or("Workout"));
    definition(
        &mut data,
        1,
        MESG_WORKOUT,
        &[
            (4, 1, BASE_ENUM),
            (11, 1, BASE_ENUM),
            (6, 2, BASE_UINT16),
            (8, (name.len() + 1) as u8, BASE_STRING),
        ],
    );
    data.push(1);
    data.push(SPORT_TRAINING);
    data.push(SUB_SPORT_STRENGTH);
    data.extend_from_slice(&(steps.len().min(usize::from(u16::MAX - 1)) as u16).to_le_bytes());
    string_field(&mut data, name);

    let note_len = steps
        .iter()
        .filter_map(|s| match s {
            Step::Set {
                side: Some(side), ..
            } => Some(cut(side).len()),
            _ => None,
        })
        .max()
        .unwrap_or(0);
    definition(
        &mut data,
        2,
        MESG_WORKOUT_STEP,
        &[
            (254, 2, BASE_UINT16),
            (1, 1, BASE_ENUM),
            (2, 4, BASE_UINT32),
            (3, 1, BASE_ENUM),
            (4, 4, BASE_UINT32),
            (7, 1, BASE_ENUM),
            (8, (note_len + 1) as u8, BASE_STRING),
            (10, 2, BASE_UINT16),
            (11, 2, BASE_UINT16),
            (12, 2, BASE_UINT16),
            (13, 2, BASE_UINT16),
        ],
    );
    for (index, step) in steps.iter().enumerate() {
        data.push(2);
        data.extend_from_slice(&(index.min(usize::from(u16::MAX - 1)) as u16).to_le_bytes());
        let (duration_type, value, target, intensity, note, category, exercise_name, weight, shown) =
            match step {
                Step::Set {
                    duration,
                    category,
                    name,
                    weight_centi_kg,
                    warm_up,
                    side,
                } => {
                    let (kind, value) = match duration {
                        Duration::Reps(reps) => (DURATION_REPS, *reps),
                        Duration::Millis(ms) => (DURATION_TIME, *ms),
                        Duration::Open => (DURATION_OPEN, INVALID_UINT32),
                    };
                    (
                        kind,
                        value,
                        INVALID_UINT32,
                        if *warm_up {
                            INTENSITY_WARM_UP
                        } else {
                            INTENSITY_ACTIVE
                        },
                        side.as_deref().map(cut).unwrap_or(""),
                        *category,
                        name.unwrap_or(INVALID_UINT16),
                        weight_centi_kg.unwrap_or(INVALID_UINT16),
                        if weight_centi_kg.is_some() {
                            base_unit(unit)
                        } else {
                            INVALID_UINT16
                        },
                    )
                }
                Step::Rest { secs } => (
                    DURATION_TIME,
                    secs.saturating_mul(1000).min(u32::MAX - 1),
                    INVALID_UINT32,
                    INTENSITY_REST,
                    "",
                    INVALID_UINT16,
                    INVALID_UINT16,
                    INVALID_UINT16,
                    INVALID_UINT16,
                ),
                Step::Repeat { from, count } => (
                    DURATION_REPEAT_UNTIL_STEPS_COMPLETE,
                    u32::from(*from),
                    *count,
                    INTENSITY_ACTIVE,
                    "",
                    INVALID_UINT16,
                    INVALID_UINT16,
                    INVALID_UINT16,
                    INVALID_UINT16,
                ),
            };
        data.push(duration_type);
        data.extend_from_slice(&value.to_le_bytes());
        data.push(TARGET_OPEN);
        data.extend_from_slice(&target.to_le_bytes());
        data.push(intensity);
        let mut text = note.as_bytes().to_vec();
        text.resize(note_len, 0);
        data.extend_from_slice(&text);
        data.push(0);
        data.extend_from_slice(&category.to_le_bytes());
        data.extend_from_slice(&exercise_name.to_le_bytes());
        data.extend_from_slice(&weight.to_le_bytes());
        data.extend_from_slice(&shown.to_le_bytes());
    }

    for (index, (category, name, label)) in titles(workout).iter().enumerate() {
        definition(
            &mut data,
            3,
            MESG_EXERCISE_TITLE,
            &[
                (254, 2, BASE_UINT16),
                (0, 2, BASE_UINT16),
                (1, 2, BASE_UINT16),
                (2, (cut(label).len() + 1) as u8, BASE_STRING),
            ],
        );
        data.push(3);
        data.extend_from_slice(&(index.min(usize::from(u16::MAX - 1)) as u16).to_le_bytes());
        data.extend_from_slice(&category.to_le_bytes());
        data.extend_from_slice(&name.to_le_bytes());
        string_field(&mut data, cut(label));
    }
    Ok(wrap(data))
}

type Fields<'a> = HashMap<&'a str, &'a fitparser::Value>;

fn fields(record: &fitparser::FitDataRecord) -> Fields<'_> {
    record
        .fields()
        .iter()
        .map(|field| (field.name(), field.value()))
        .collect()
}

fn number(fields: &Fields<'_>, names: &[&str]) -> Option<f64> {
    names
        .iter()
        .find_map(|name| fields.get(name).and_then(|value| finite_number(value)))
}

fn code<T: TryFrom<u64>>(fields: &Fields<'_>, name: &str) -> Option<T> {
    number(fields, &[name]).and_then(|n| T::try_from(n as u64).ok())
}

/// A category or exercise name number, `None` for the field's invalid value.
fn pair_part(fields: &Fields<'_>, name: &str) -> Option<u16> {
    code::<u16>(fields, name).filter(|&n| n < INVALID_UINT16 - 1)
}

fn text(fields: &Fields<'_>, name: &str) -> Option<String> {
    match fields.get(name) {
        Some(fitparser::Value::String(text)) if !text.trim().is_empty() => {
            Some(text.trim().to_string())
        }
        _ => None,
    }
}

/// Which exercise a set is of.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
enum Key {
    Pair(u16, Option<u16>),
    /// A name still to be chosen an exercise for.
    Named(String),
}

/// What one step of a file is, before its repeats are played.
#[derive(Debug, Clone)]
enum Read {
    Sets {
        key: Key,
        unmatched: Option<StrengthUnmatchedName>,
        sets: Vec<ParsedSet>,
        /// The step carried a note that is not a side.
        noted: bool,
    },
    Rest(Option<u32>),
    Repeat {
        from: u16,
        count: u32,
    },
    LeftOut,
}

/// A step's sets when it names its exercise by the pair.
fn pair_step(
    step: &Fields<'_>,
    category: u16,
    titles: &HashMap<(u16, u16), String>,
    row: u32,
) -> Result<Read, StrengthDocumentRefusal> {
    let name = pair_part(step, "exercise_name");
    let (key, unmatched) = match name {
        Some(name) if !known_exercise(category, name) => {
            let title = titles
                .get(&(category, name))
                .cloned()
                .or_else(|| text(step, "wkt_step_name"))
                .ok_or(StrengthDocumentRefusal::UnknownExercise {
                    row,
                    category,
                    name,
                })?;
            match named_exercise(&title, None) {
                (category, name, None) => (Key::Pair(category, name), None),
                (_, _, unmatched) => (Key::Named(title), unmatched),
            }
        }
        _ => (Key::Pair(category, name), None),
    };
    let note = text(step, "notes").map(|note| note.to_lowercase());
    let side = note
        .clone()
        .filter(|note| note == "left" || note == "right");
    let mut set = ParsedSet {
        warm_up: code::<u8>(step, "intensity") == Some(INTENSITY_WARM_UP),
        weight_kg: number(step, &["exercise_weight"])
            .map(|kg| checked_measure(kg, "exercise_weight", row))
            .transpose()?,
        side: side.clone(),
        ..ParsedSet::default()
    };
    match code::<u8>(step, "duration_type") {
        Some(DURATION_REPS) => {
            set.reps = number(step, &["duration_reps", "duration_value"])
                .filter(|&reps| reps >= 1.0)
                .map(|reps| checked_reps(reps.min(f64::from(u32::MAX)) as u32, row))
                .transpose()?;
        }
        Some(DURATION_TIME) => {
            set.duration_secs = number(step, &["duration_time"])
                .map(|secs| checked_measure(secs, "duration_time", row))
                .transpose()?;
        }
        _ => {}
    }
    Ok(Read::Sets {
        key,
        unmatched,
        sets: vec![set],
        noted: note.is_some() && side.is_none(),
    })
}

/// A step that names no pair, read by its words as a line of a plan is.
fn line_step(step: &Fields<'_>, row: u32) -> Result<Read, StrengthDocumentRefusal> {
    let Some(line) = text(step, "wkt_step_name").or_else(|| text(step, "notes")) else {
        return Ok(Read::LeftOut);
    };
    Ok(match read_line(&line) {
        PlanLineReading::Exercise(planned) => {
            let warm_up = code::<u8>(step, "intensity") == Some(INTENSITY_WARM_UP);
            let mut sets = Vec::new();
            for set in &planned.sets {
                sets.push(ParsedSet {
                    warm_up,
                    reps: set
                        .reps
                        .filter(|&reps| reps > 0)
                        .map(|reps| checked_reps(reps, row))
                        .transpose()?,
                    weight_kg: set
                        .weight_kg
                        .map(|kg| checked_measure(kg, "exercise_weight", row))
                        .transpose()?,
                    duration_secs: set
                        .duration_secs
                        .map(|secs| checked_measure(secs, "duration_time", row))
                        .transpose()?,
                    ..ParsedSet::default()
                });
                if sets.len() > MAX_PLAYED {
                    return Err(too_many());
                }
            }
            // A line that only names the exercise is one set with nothing planned.
            if sets.is_empty() {
                sets.push(ParsedSet {
                    warm_up,
                    ..ParsedSet::default()
                });
            }
            Read::Sets {
                key: Key::Pair(planned.category, Some(planned.name)),
                unmatched: None,
                sets,
                noted: false,
            }
        }
        PlanLineReading::Rest { secs } => Read::Rest(Some(secs)),
        PlanLineReading::Note(_) => Read::LeftOut,
    })
}

fn too_many() -> StrengthDocumentRefusal {
    StrengthDocumentRefusal::TooManySteps {
        limit: MAX_PLAYED as u32,
    }
}

fn size(step: &Read) -> usize {
    match step {
        Read::Sets { sets, .. } => sets.len(),
        _ => 1,
    }
}

/// The steps in the order done, and the start and end of each repeat among them.
type Played<'a> = (Vec<&'a Read>, Vec<(usize, usize)>);

fn played(steps: &[(u16, Read)]) -> Result<Played<'_>, StrengthDocumentRefusal> {
    let mut out: Vec<&Read> = Vec::new();
    let mut spans = Vec::new();
    // Where each step's first playing starts, by its message index.
    let mut starts: HashMap<u16, usize> = HashMap::new();
    let mut total = 0usize;
    for (row, (index, step)) in (1..).zip(steps) {
        let Read::Repeat { from, count } = step else {
            starts.insert(*index, out.len());
            total = total.saturating_add(size(step));
            if total > MAX_PLAYED {
                return Err(too_many());
            }
            out.push(step);
            continue;
        };
        let start = *starts
            .get(from)
            .ok_or(StrengthDocumentRefusal::BadRepeat { row })?;
        starts.insert(*index, start);
        let once = out[start..].to_vec();
        let once_size: usize = once.iter().map(|step| size(step)).sum();
        let again = usize::try_from(count.saturating_sub(1)).unwrap_or(usize::MAX);
        total = total.saturating_add(once_size.saturating_mul(again));
        if total > MAX_PLAYED {
            return Err(too_many());
        }
        if !once.is_empty() {
            for _ in 0..again {
                out.extend_from_slice(&once);
            }
        }
        spans.push((start, out.len()));
    }
    Ok((out, spans))
}

/// A set in the order done.
struct Done {
    key: Key,
    unmatched: Option<StrengthUnmatchedName>,
    set: ParsedSet,
    /// The rests taken before it, which number its round.
    round: usize,
}

/// The sets in order, each with the rest after it, and the span of each repeat among them.
fn sets_done(steps: &[&Read], repeats: &[(usize, usize)]) -> (Vec<Done>, Vec<(usize, usize)>, u32) {
    let mut done: Vec<Done> = Vec::new();
    // The sets before each played step.
    let mut before = Vec::with_capacity(steps.len() + 1);
    let mut round = 0;
    let mut left_out = 0;
    for step in steps {
        before.push(done.len());
        match step {
            Read::Sets {
                key,
                unmatched,
                sets,
                noted,
            } => {
                left_out += u32::from(*noted);
                done.extend(sets.iter().map(|set| Done {
                    key: key.clone(),
                    unmatched: unmatched.clone(),
                    set: set.clone(),
                    round,
                }));
            }
            Read::Rest(secs) => {
                round += 1;
                if let (Some(last), Some(secs)) = (done.last_mut(), secs) {
                    let held = last.set.rest_secs.unwrap_or(0);
                    last.set.rest_secs = Some(held.saturating_add(*secs));
                }
            }
            Read::LeftOut => left_out += 1,
            Read::Repeat { .. } => {}
        }
    }
    before.push(done.len());
    let spans = repeats
        .iter()
        .map(|&(start, end)| (before[start], before[end]))
        .collect();
    (done, spans, left_out)
}

/// The spans of sets that are done as a group: each repeat of two or more exercises, and each
/// stretch where one comes back after another it was done with in one round. Overlapping spans
/// are one.
fn group_spans(done: &[Done], repeats: &[(usize, usize)]) -> Vec<(usize, usize)> {
    let mut spans: Vec<(usize, usize)> = repeats
        .iter()
        .copied()
        .filter(|&(start, end)| {
            done[start..end]
                .iter()
                .map(|d| &d.key)
                .collect::<HashSet<_>>()
                .len()
                > 1
        })
        .collect();
    // Runs of one exercise, as (first set, end).
    let mut runs: Vec<(usize, usize)> = Vec::new();
    for (at, set) in done.iter().enumerate() {
        match runs.last_mut() {
            Some(run) if done[run.0].key == set.key => run.1 = at + 1,
            _ => runs.push((at, at + 1)),
        }
    }
    let joined = |a: (usize, usize), b: (usize, usize)| done[a.1 - 1].round == done[b.0].round;
    let mut seen: HashMap<&Key, usize> = HashMap::new();
    for (at, &run) in runs.iter().enumerate() {
        if let Some(earlier) = seen.insert(&done[run.0].key, at)
            && (earlier..at).any(|i| joined(runs[i], runs[i + 1]))
        {
            spans.push((runs[earlier].0, run.1));
        }
    }
    spans.sort_unstable();
    let mut merged: Vec<(usize, usize)> = Vec::new();
    for span in spans {
        match merged.last_mut() {
            Some(last) if span.0 < last.1 => last.1 = last.1.max(span.1),
            _ => merged.push(span),
        }
    }
    merged
}

/// The exercises of a group's sets, in the order first done, with the group's rest: the one
/// most of its rounds end with.
fn grouped(done: &[Done], group_no: u32) -> Vec<ParsedExercise> {
    let mut keys: Vec<&Key> = Vec::new();
    let mut places = Vec::with_capacity(done.len());
    for set in done {
        let place = keys.iter().position(|k| **k == set.key).unwrap_or_else(|| {
            keys.push(&set.key);
            keys.len() - 1
        });
        places.push(place);
    }
    let mut exercises: Vec<ParsedExercise> = Vec::with_capacity(keys.len());
    let mut round_rests = Vec::new();
    for (at, (found, &place)) in done.iter().zip(&places).enumerate() {
        let mut set = found.set.clone();
        // A round ends where the order starts again.
        if places.get(at + 1).is_none_or(|&next| next <= place) {
            round_rests.extend(set.rest_secs.take());
        }
        if place == exercises.len() {
            exercises.push(exercise_of(found, Some(group_no)));
        }
        exercises[place].sets.push(set);
    }
    let count = |rest: u32| round_rests.iter().filter(|&&r| r == rest).count();
    let rest = round_rests.iter().copied().max_by_key(|&r| count(r));
    for exercise in &mut exercises {
        exercise.group_rest_secs = rest;
    }
    exercises
}

fn exercise_of(found: &Done, superset: Option<u32>) -> ParsedExercise {
    let (category, name) = match found.key {
        Key::Pair(category, name) => (category, name),
        Key::Named(_) => (0, None),
    };
    ParsedExercise {
        category,
        name,
        superset,
        sets: Vec::new(),
        group_rest_secs: None,
        unmatched: found.unmatched.clone(),
    }
}

/// Consecutive sets of one exercise as one exercise, and each group's members together.
fn gathered(done: &[Done], groups: &[(usize, usize)]) -> Vec<ParsedExercise> {
    let mut exercises: Vec<ParsedExercise> = Vec::new();
    let mut groups = (0..).zip(groups).peekable();
    let mut at = 0;
    let mut last: Option<&Key> = None;
    while at < done.len() {
        if let Some((group_no, &(start, end))) = groups.next_if(|(_, span)| span.0 == at) {
            exercises.extend(grouped(&done[start..end], group_no));
            at = end;
            last = None;
            continue;
        }
        let found = &done[at];
        if last != Some(&found.key) {
            exercises.push(exercise_of(found, None));
            last = Some(&found.key);
        }
        if let Some(exercise) = exercises.last_mut() {
            exercise.sets.push(found.set.clone());
        }
        at += 1;
    }
    for (order, set) in (1..).zip(exercises.iter_mut().flat_map(|e| &mut e.sets)) {
        set.order = order;
    }
    exercises
}

/// The workout a FIT workout file plans.
pub(crate) fn read_workout_fit(
    data: &[u8],
    file_stem: &str,
) -> Result<ParsedSession, StrengthDocumentRefusal> {
    let records = decode(data).map_err(|_| StrengthDocumentRefusal::Unreadable)?;
    let mut name = None;
    let mut strength = false;
    let mut titles: HashMap<(u16, u16), String> = HashMap::new();
    for record in &records {
        let found = fields(record);
        match record.kind() {
            MesgNum::Workout => {
                name = text(&found, "wkt_name");
                strength = code::<u8>(&found, "sub_sport") == Some(SUB_SPORT_STRENGTH);
            }
            MesgNum::ExerciseTitle => {
                if let (Some(category), Some(exercise), Some(title)) = (
                    pair_part(&found, "exercise_category"),
                    pair_part(&found, "exercise_name"),
                    text(&found, "wkt_step_name"),
                ) {
                    titles.insert((category, exercise), title);
                }
            }
            _ => {}
        }
    }

    let mut steps: Vec<(u16, Read)> = Vec::new();
    let mut named = false;
    let mut total = 0;
    for record in records.iter().filter(|r| r.kind() == MesgNum::WorkoutStep) {
        if steps.len() >= MAX_PLAYED {
            return Err(too_many());
        }
        let step = fields(record);
        let row = steps.len() as u32 + 1;
        let index = code::<u16>(&step, "message_index").unwrap_or(row as u16 - 1);
        let duration = code::<u8>(&step, "duration_type");
        let read = if duration == Some(DURATION_REPEAT_UNTIL_STEPS_COMPLETE) {
            Read::Repeat {
                from: number(&step, &["duration_step", "duration_value"])
                    .and_then(|n| u16::try_from(n as u64).ok())
                    .ok_or(StrengthDocumentRefusal::BadRepeat { row })?,
                count: number(&step, &["repeat_steps", "target_value"])
                    .map_or(1, |n| n.min(f64::from(u32::MAX)) as u32),
            }
        } else if duration.is_some_and(|d| {
            (DURATION_REPEAT_UNTIL_STEPS_COMPLETE..=DURATION_REPEAT_LAST).contains(&d)
        }) {
            // A repeat until a time, a distance or an effort has no count of rounds.
            return Err(out_of_range("duration_type", Some(row)));
        } else if code::<u8>(&step, "intensity") == Some(INTENSITY_REST) {
            let secs = number(&step, &["duration_time"])
                .filter(|_| duration == Some(DURATION_TIME))
                .map(|secs| checked_measure(secs, "duration_time", row))
                .transpose()?;
            Read::Rest(secs.map(|secs| secs.round() as u32))
        } else if let Some(category) = pair_part(&step, "exercise_category") {
            pair_step(&step, category, &titles, row)?
        } else {
            line_step(&step, row)?
        };
        named |= matches!(read, Read::Sets { .. });
        total += size(&read);
        if total > MAX_PLAYED {
            return Err(too_many());
        }
        steps.push((index, read));
    }
    if !strength && !named {
        return Err(StrengthDocumentRefusal::NotStrength);
    }

    let (order, repeats) = played(&steps)?;
    let (done, repeats, left_out_sets) = sets_done(&order, &repeats);
    let exercises = gathered(&done, &group_spans(&done, &repeats));
    with_sets(ParsedSession {
        file_stem: file_stem.to_string(),
        activity_id: None,
        start: None,
        length_secs: None,
        sport: None,
        exercises,
        left_out_sets,
        plan: true,
        name,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::persistence::strength_sessions::{SessionGroup, SessionKind};
    use fitparser::Value;
    use fitparser::profile::MesgNum;

    fn planned(reps: Option<u32>, kg: Option<f64>, secs: Option<f64>) -> SessionSet {
        SessionSet {
            reps,
            weight_kg: kg,
            duration_secs: secs,
            planned_reps: reps,
            planned_weight_kg: kg,
            planned_duration_secs: secs,
            ..SessionSet::default()
        }
    }

    fn lift(
        category: u16,
        name: u16,
        group: Option<u32>,
        rest: Option<u32>,
        sets: Vec<SessionSet>,
    ) -> SessionExercise {
        SessionExercise {
            exercise_category: category,
            exercise_name: Some(name),
            group_no: group,
            rest_secs: rest,
            sets,
        }
    }

    fn workout(exercises: Vec<SessionExercise>, groups: Vec<SessionGroup>) -> StrengthSession {
        StrengthSession {
            id: "saved-1".into(),
            kind: SessionKind::Saved,
            name: Some("Push day".into()),
            activity_key: None,
            intervals_id: None,
            started_at: None,
            ended_at: None,
            last_used_at: None,
            created_at: 1_773_471_600,
            exercises,
            groups,
            rests: Vec::new(),
            current_exercise: None,
            current_set: None,
            rest_started_at: None,
            rest_target_secs: None,
            heart_rate: Vec::new(),
            notes: Vec::new(),
        }
    }

    fn records(file: &[u8], kind: MesgNum) -> Vec<Vec<(String, String)>> {
        fitparser::from_bytes(file)
            .expect("the file decodes")
            .iter()
            .filter(|r| r.kind() == kind)
            .map(|r| {
                r.fields()
                    .iter()
                    .filter(|f| !matches!(f.value(), Value::Invalid))
                    .map(|f| (f.name().to_string(), f.value().to_string()))
                    .collect()
            })
            .collect()
    }

    fn get<'a>(row: &'a [(String, String)], field: &str) -> Option<&'a str> {
        row.iter().find(|f| f.0 == field).map(|f| f.1.as_str())
    }

    /// The steps as (duration type, duration value, intensity, exercise name, weight).
    fn shape(file: &[u8]) -> Vec<(String, String, String, String, String)> {
        let of = |row: &[(String, String)], key: &str| get(row, key).unwrap_or("-").to_string();
        records(file, MesgNum::WorkoutStep)
            .iter()
            .map(|row| {
                (
                    of(row, "duration_type"),
                    ["duration_time", "duration_reps", "duration_step"]
                        .iter()
                        .find_map(|key| get(row, key))
                        .unwrap_or("-")
                        .to_string(),
                    of(row, "intensity"),
                    of(row, "exercise_name"),
                    of(row, "exercise_weight"),
                )
            })
            .collect()
    }

    fn step(
        kind: &str,
        value: &str,
        intensity: &str,
        name: &str,
        weight: &str,
    ) -> (String, String, String, String, String) {
        (
            kind.into(),
            value.into(),
            intensity.into(),
            name.into(),
            weight.into(),
        )
    }

    /// Scenario: a warm-up, three equal weighted sets with rest, and a timed hold.
    /// Expected behaviour: the three sets are one set, its rest and a repeat of three.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn equal_sets_are_written_once_with_a_repeat() {
        let mut warm = planned(Some(10), Some(20.0), None);
        warm.warm_up = true;
        let working = planned(Some(5), Some(62.5), None);
        let file = workout_to_fit(
            &workout(
                vec![
                    lift(0, 1, None, None, vec![warm]),
                    lift(
                        0,
                        2,
                        None,
                        Some(90),
                        vec![working.clone(), working.clone(), working],
                    ),
                    lift(19, 0, None, None, vec![planned(None, None, Some(45.0))]),
                ],
                Vec::new(),
            ),
            WeightUnit::Kilogram,
        )
        .unwrap();
        let steps = shape(&file);
        assert_eq!(steps.len(), 5, "{steps:?}");
        assert_eq!(steps[0], step("reps", "10", "warmup", "1", "20"));
        assert_eq!(steps[1], step("reps", "5", "active", "2", "62.5"));
        assert_eq!(steps[2], step("time", "90", "rest", "-", "-"));
        assert_eq!(steps[3].0, "repeat_until_steps_cmplt");
        assert_eq!(steps[3].1, "1");
        assert_eq!(steps[4], step("time", "45", "active", "0", "-"));
        let repeat = &records(&file, MesgNum::WorkoutStep)[3];
        assert_eq!(get(repeat, "repeat_steps"), Some("3"));
        let head = &records(&file, MesgNum::Workout)[0];
        assert_eq!(get(head, "num_valid_steps"), Some("5"));
        assert_eq!(get(head, "wkt_name"), Some("Push day"));
    }

    /// Scenario: two lifts done as a superset, three rounds, a rest after each round.
    /// Expected behaviour: one pass over both lifts and the group's rest, repeated three times.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_superset_is_one_repeat_over_both_lifts_and_the_group_rest() {
        let set = planned(Some(8), Some(30.0), None);
        let file = workout_to_fit(
            &workout(
                vec![
                    lift(0, 1, Some(1), Some(10), vec![set.clone(); 3]),
                    lift(5, 2, Some(1), Some(10), vec![set.clone(); 3]),
                ],
                vec![SessionGroup {
                    group_no: 1,
                    rest_secs: Some(120),
                }],
            ),
            WeightUnit::Kilogram,
        )
        .unwrap();
        let steps = shape(&file);
        assert_eq!(steps.len(), 4, "{steps:?}");
        assert_eq!(steps[0].3, "1");
        assert_eq!(steps[1].3, "2");
        assert_eq!(steps[2], step("time", "120", "rest", "-", "-"));
        assert_eq!(steps[3].1, "0");
        let repeat = &records(&file, MesgNum::WorkoutStep)[3];
        assert_eq!(get(repeat, "repeat_steps"), Some("3"));
    }

    /// Scenario: a superset whose lifts have different numbers of sets.
    /// Expected behaviour: the rounds are written out in the order done, with no repeat.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_superset_with_unequal_sets_is_written_out() {
        let set = planned(Some(8), Some(30.0), None);
        let file = workout_to_fit(
            &workout(
                vec![
                    lift(0, 1, Some(1), None, vec![set.clone(); 2]),
                    lift(5, 2, Some(1), None, vec![set.clone(); 3]),
                ],
                vec![SessionGroup {
                    group_no: 1,
                    rest_secs: Some(60),
                }],
            ),
            WeightUnit::Kilogram,
        )
        .unwrap();
        let names: Vec<_> = shape(&file).into_iter().map(|s| (s.0, s.3)).collect();
        let set_step = |name: &str| ("reps".to_string(), name.to_string());
        let rest = ("time".to_string(), "-".to_string());
        assert_eq!(
            names,
            vec![
                set_step("1"),
                set_step("2"),
                rest.clone(),
                set_step("1"),
                set_step("2"),
                rest.clone(),
                set_step("2"),
                rest,
            ]
        );
    }

    /// Scenario: weights at the edge of the field. Expected behaviour: 62.5 kg reads back as
    /// 62.5, the pound unit is carried, and a weight past the field's range is refused.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn weights_round_trip_and_an_oversized_one_is_refused() {
        let one = |kg| {
            workout(
                vec![lift(
                    0,
                    1,
                    None,
                    None,
                    vec![planned(Some(1), Some(kg), None)],
                )],
                Vec::new(),
            )
        };
        let file = workout_to_fit(&one(62.5), WeightUnit::Pound).unwrap();
        let row = &records(&file, MesgNum::WorkoutStep)[0];
        assert_eq!(get(row, "exercise_weight"), Some("62.5"));
        assert_eq!(get(row, "weight_display_unit"), Some("pound"));
        assert!(workout_to_fit(&one(655.34), WeightUnit::Kilogram).is_ok());
        assert_eq!(
            workout_to_fit(&one(655.36), WeightUnit::Kilogram),
            Err(WorkoutFitError::WeightOutOfRange(655.36))
        );
        assert!(workout_to_fit(&one(-1.0), WeightUnit::Kilogram).is_err());
    }

    /// Scenario: a set with neither reps nor time, a one-sided set and an empty workout.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn open_steps_sides_exercise_titles_and_the_empty_workout() {
        let mut left = planned(Some(8), None, None);
        left.side = Some("left".into());
        let open = planned(None, None, None);
        let file = workout_to_fit(
            &workout(vec![lift(0, 1, None, None, vec![open, left])], Vec::new()),
            WeightUnit::Kilogram,
        )
        .unwrap();
        let rows = records(&file, MesgNum::WorkoutStep);
        assert_eq!(get(&rows[0], "duration_type"), Some("open"));
        assert_eq!(get(&rows[1], "notes"), Some("left"));
        let titles = records(&file, MesgNum::ExerciseTitle);
        assert_eq!(titles.len(), 1);
        assert_eq!(get(&titles[0], "exercise_category"), Some("bench_press"));

        assert_eq!(
            workout_to_fit(&workout(Vec::new(), Vec::new()), WeightUnit::Kilogram),
            Err(WorkoutFitError::NoSets)
        );
        assert_eq!(
            workout_to_fit(
                &workout(vec![lift(0, 1, None, None, Vec::new())], Vec::new()),
                WeightUnit::Kilogram
            ),
            Err(WorkoutFitError::NoSets)
        );
    }

    /// Scenario: the file's type and checksums. Expected behaviour: the importer's
    /// `file_type` answers workout, so no importer reads it as an activity, and both CRCs hold.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_file_is_typed_a_workout_with_valid_checksums() {
        let file = workout_to_fit(
            &workout(
                vec![lift(0, 1, None, None, vec![planned(Some(5), None, None)])],
                Vec::new(),
            ),
            WeightUnit::Kilogram,
        )
        .unwrap();
        assert_eq!(crate::fit::file_type(&file), Some(5));
        let body = file.len() - 2;
        assert_eq!(
            u16::from_le_bytes(file[body..].try_into().unwrap()),
            crate::fit::write::crc(&file[..body])
        );
        assert_eq!(
            u16::from_le_bytes(file[12..14].try_into().unwrap()),
            crate::fit::write::crc(&file[..12])
        );
    }

    /// The exercises as read back: pair, group, rest after a set, and each set's values.
    type Held = (
        u16,
        Option<u16>,
        Option<u32>,
        Option<u32>,
        Vec<(Option<u32>, Option<f64>, Option<f64>, bool, Option<String>)>,
    );

    fn read(file: &[u8]) -> Result<ParsedSession, StrengthDocumentRefusal> {
        read_workout_fit(file, "file")
    }

    fn held(parsed: &ParsedSession) -> Vec<Held> {
        parsed
            .exercises
            .iter()
            .map(|e| {
                let rest = match e.superset {
                    Some(_) => e.group_rest_secs,
                    None => e.sets.iter().find_map(|s| s.rest_secs),
                };
                let sets = e
                    .sets
                    .iter()
                    .map(|s| {
                        let side = s.side.clone();
                        (s.reps, s.weight_kg, s.duration_secs, s.warm_up, side)
                    })
                    .collect();
                (e.category, e.name, e.superset, rest, sets)
            })
            .collect()
    }

    /// The same view of a saved workout, its groups numbered in the order met.
    fn expected(workout: &StrengthSession) -> Vec<Held> {
        let mut numbers: Vec<u32> = Vec::new();
        workout
            .exercises
            .iter()
            .map(|e| {
                let group = e.group_no.map(|no| {
                    let found = numbers.iter().position(|&n| n == no);
                    found.unwrap_or_else(|| {
                        numbers.push(no);
                        numbers.len() - 1
                    }) as u32
                });
                let rest = match e.group_no {
                    Some(no) => workout
                        .groups
                        .iter()
                        .find(|g| g.group_no == no)
                        .and_then(|g| g.rest_secs),
                    None => e.rest_secs,
                };
                let sets = e
                    .sets
                    .iter()
                    .map(|s| {
                        (
                            s.planned_reps,
                            s.planned_weight_kg,
                            s.planned_duration_secs,
                            s.warm_up,
                            s.side.clone(),
                        )
                    })
                    .collect();
                (e.exercise_category, e.exercise_name, group, rest, sets)
            })
            .collect()
    }

    #[test]
    fn every_written_workout_reads_back_the_same() {
        let set = planned(Some(8), Some(30.0), None);
        let heavy = planned(Some(5), Some(62.5), None);
        let mut warm = planned(Some(10), Some(20.0), None);
        warm.warm_up = true;
        let mut left = planned(Some(8), None, None);
        left.side = Some("left".into());
        let rest = |secs| {
            vec![SessionGroup {
                group_no: 1,
                rest_secs: secs,
            }]
        };
        let pair = |first: usize, second: usize, secs| {
            workout(
                vec![
                    lift(0, 1, Some(1), None, vec![set.clone(); first]),
                    lift(5, 2, Some(1), None, vec![set.clone(); second]),
                ],
                rest(secs),
            )
        };
        let cases = [
            workout(
                vec![
                    lift(0, 1, None, None, vec![warm]),
                    lift(0, 2, None, Some(90), vec![heavy.clone(); 3]),
                    lift(19, 0, None, None, vec![planned(None, None, Some(45.0))]),
                ],
                Vec::new(),
            ),
            pair(3, 3, Some(120)),
            pair(3, 3, None),
            pair(2, 3, Some(60)),
            pair(3, 2, Some(60)),
            pair(1, 1, Some(60)),
            pair(1, 3, Some(60)),
            workout(
                vec![lift(
                    0,
                    1,
                    None,
                    None,
                    vec![planned(None, None, None), left],
                )],
                Vec::new(),
            ),
            workout(
                vec![
                    lift(0, 1, None, Some(60), vec![heavy.clone(); 2]),
                    lift(5, 2, None, Some(60), vec![heavy.clone()]),
                    lift(0, 1, None, Some(60), vec![heavy.clone()]),
                ],
                Vec::new(),
            ),
            workout(
                vec![
                    lift(0, 1, None, None, vec![heavy.clone(); 2]),
                    lift(5, 2, None, Some(30), vec![heavy; 2]),
                ],
                Vec::new(),
            ),
        ];
        for (at, case) in cases.iter().enumerate() {
            let file = workout_to_fit(case, WeightUnit::Pound).unwrap();
            let parsed = read(&file).unwrap();
            assert_eq!(held(&parsed), expected(case), "case {at}");
            assert_eq!(parsed.name.as_deref(), Some("Push day"));
            assert!(parsed.plan);
            assert_eq!(parsed.left_out_sets, 0);
        }
    }

    /// A step of a hand-built file: its duration, target, intensity, words and pair.
    #[derive(Clone, Copy)]
    struct Raw<'a> {
        duration_type: u8,
        value: u32,
        target: u32,
        intensity: u8,
        name: &'a str,
        pair: (u16, u16),
    }

    const NO_PAIR: (u16, u16) = (INVALID_UINT16, INVALID_UINT16);

    fn timed(name: &str) -> Raw<'_> {
        Raw {
            duration_type: DURATION_TIME,
            value: 60_000,
            target: INVALID_UINT32,
            intensity: INTENSITY_ACTIVE,
            name,
            pair: NO_PAIR,
        }
    }

    fn reps(pair: (u16, u16)) -> Raw<'static> {
        Raw {
            duration_type: DURATION_REPS,
            value: 5,
            pair,
            ..timed("")
        }
    }

    fn repeat(from: u32, count: u32) -> Raw<'static> {
        Raw {
            duration_type: DURATION_REPEAT_UNTIL_STEPS_COMPLETE,
            value: from,
            target: count,
            ..timed("")
        }
    }

    fn built(sport: (u8, u8), steps: &[Raw<'_>], title: Option<((u16, u16), &str)>) -> Vec<u8> {
        let mut data = Vec::new();
        file_id(&mut data, FILE_TYPE_WORKOUT, 1);
        definition(
            &mut data,
            1,
            MESG_WORKOUT,
            &[(4, 1, BASE_ENUM), (11, 1, BASE_ENUM)],
        );
        data.extend_from_slice(&[1, sport.0, sport.1]);
        definition(
            &mut data,
            2,
            MESG_WORKOUT_STEP,
            &[
                (254, 2, BASE_UINT16),
                (0, 32, BASE_STRING),
                (1, 1, BASE_ENUM),
                (2, 4, BASE_UINT32),
                (4, 4, BASE_UINT32),
                (7, 1, BASE_ENUM),
                (10, 2, BASE_UINT16),
                (11, 2, BASE_UINT16),
            ],
        );
        let padded = |text: &str| {
            let mut bytes = text.as_bytes().to_vec();
            bytes.resize(32, 0);
            bytes
        };
        for (index, step) in steps.iter().enumerate() {
            data.push(2);
            data.extend_from_slice(&(index as u16).to_le_bytes());
            data.extend(padded(step.name));
            data.push(step.duration_type);
            data.extend_from_slice(&step.value.to_le_bytes());
            data.extend_from_slice(&step.target.to_le_bytes());
            data.push(step.intensity);
            data.extend_from_slice(&step.pair.0.to_le_bytes());
            data.extend_from_slice(&step.pair.1.to_le_bytes());
        }
        if let Some(((category, name), title)) = title {
            definition(
                &mut data,
                3,
                MESG_EXERCISE_TITLE,
                &[
                    (0, 2, BASE_UINT16),
                    (1, 2, BASE_UINT16),
                    (2, 32, BASE_STRING),
                ],
            );
            data.push(3);
            data.extend_from_slice(&category.to_le_bytes());
            data.extend_from_slice(&name.to_le_bytes());
            data.extend(padded(title));
        }
        wrap(data)
    }

    const STRENGTH: (u8, u8) = (SPORT_TRAINING, SUB_SPORT_STRENGTH);
    const RUN: (u8, u8) = (1, 0);

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn timed_text_steps_read_as_plan_lines_and_the_rest_are_counted() {
        let file = built(
            STRENGTH,
            &[
                timed("Mobility 10 min"),
                timed("Goblet squat 16kg 3x10"),
                timed("Rest 90s"),
                timed(""),
                timed("Goblet squat"),
            ],
            None,
        );
        let parsed = read(&file).unwrap();
        assert_eq!(parsed.left_out_sets, 2);
        let exercises = held(&parsed);
        assert_eq!(exercises.len(), 1, "{exercises:?}");
        assert_eq!(exercises[0].3, Some(90));
        assert_eq!(exercises[0].4.len(), 4);
        assert_eq!(exercises[0].4[0].0, Some(10));
        assert_eq!(exercises[0].4[0].1, Some(16.0));
    }

    /// Scenario: a repeat inside a repeat.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn nested_repeats_are_followed() {
        let file = built(
            STRENGTH,
            &[reps((0, 1)), repeat(0, 2), reps((5, 2)), repeat(0, 3)],
            None,
        );
        let exercises = held(&read(&file).unwrap());
        let sets: Vec<_> = exercises.iter().map(|e| (e.0, e.2, e.4.len())).collect();
        assert_eq!(sets, [(0, Some(0), 6), (5, Some(0), 3)]);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_repeat_that_does_not_go_back_or_grows_past_the_limit_is_refused() {
        for from in [1, 2, 9] {
            let file = built(STRENGTH, &[reps((0, 1)), repeat(from, 2)], None);
            assert_eq!(
                read(&file).unwrap_err(),
                StrengthDocumentRefusal::BadRepeat { row: 2 },
                "{from}"
            );
        }
        let over = StrengthDocumentRefusal::TooManySteps {
            limit: MAX_PLAYED as u32,
        };
        let one = |count| built(STRENGTH, &[reps((0, 1)), repeat(0, count)], None);
        assert_eq!(read(&one(1_000)).unwrap().exercises[0].sets.len(), 1_000);
        assert_eq!(read(&one(1_001)).unwrap_err(), over);
        assert_eq!(read(&one(u32::MAX - 1)).unwrap_err(), over);
        let nested = [reps((0, 1)), repeat(0, 100), repeat(0, 100)];
        assert_eq!(read(&built(STRENGTH, &nested, None)).unwrap_err(), over);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_run_workout_is_refused_and_one_that_names_a_lift_is_read() {
        let file = built(RUN, &[timed("Easy 10 min"), timed("")], None);
        assert_eq!(
            read(&file).unwrap_err(),
            StrengthDocumentRefusal::NotStrength
        );
        let file = built(RUN, &[reps((0, 1))], None);
        assert_eq!(read(&file).unwrap().exercises.len(), 1);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_pair_the_catalogue_does_not_hold_goes_by_its_title() {
        let pair = (0, 900);
        let file = built(STRENGTH, &[reps(pair)], Some((pair, "Zzyzx Press")));
        let parsed = read(&file).unwrap();
        let unmatched = parsed.exercises[0].unmatched.as_ref().unwrap();
        assert_eq!(unmatched.name, "Zzyzx Press");

        let named = Raw {
            name: "Zzyzx Row",
            ..reps(pair)
        };
        let parsed = read(&built(STRENGTH, &[named], None)).unwrap();
        let unmatched = parsed.exercises[0].unmatched.as_ref().unwrap();
        assert_eq!(unmatched.name, "Zzyzx Row");

        assert_eq!(
            read(&built(STRENGTH, &[reps(pair)], None)).unwrap_err(),
            StrengthDocumentRefusal::UnknownExercise {
                row: 1,
                category: 0,
                name: 900
            }
        );
    }
}
