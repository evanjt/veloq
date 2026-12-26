//! The editing half of a live strength session: the edit commands, the rules that
//! apply them to a [`StrengthSession`] and the position the session settles on.
//!
//! Nothing here reads or writes the database. `persistence::strength_live`
//! stores the session after each change.
//!
//! A live session is a [`StrengthSession`] of kind `live`, stored by
//! `persistence::strength_sessions` and written back after every change, so a
//! killed app resumes at the set it was on. Screens and the linked browser
//! call [`PersistentEngine::edit_live_strength_session`] with a [`LiveEdit`]
//! and draw the session it answers with; they keep none of it.
//!
//! The rules live on [`StrengthSession`] as plain methods that touch no
//! database, so each is tested alone:
//!
//! - A change to a set's reps, weight or duration carries down through the
//!   sets directly below that held the same value. It stops at the first set
//!   that differs and at a done set, never moves a set above it and never
//!   moves a done set.
//! - A start begins the workout at once. A row stored before that, with
//!   `started_at` empty, has not begun: its edits change the planned values
//!   with the values. Once it has begun the planned values stay as they were
//!   set.
//! - Any set may be done next. After a set is done the position moves to the
//!   next set still to do: the next member of its group, else the next set of
//!   its exercise, else the next exercise, wrapping to the first one left.

use std::fmt;

use crate::fit::FitExerciseSet;
use crate::persistence::exercise_usage::LastTime;
use crate::persistence::strength_sessions::{
    SessionExercise, SessionGroup, SessionKind, SessionRest, SessionSet, StrengthSession,
};
use crate::strength::catalogue::{self, Equipment};
use crate::strength::focus::last_done_exercise;
use crate::strength::weight::{WeightUnit, step_sizes, step_weight_kg};

/// Why a live-session call did nothing.
#[derive(Debug, PartialEq)]
pub enum LiveError {
    /// No session is live.
    NoLiveSession,
    /// A session is already live, and there is one at a time.
    LiveSessionExists,
    /// The exercise index names no exercise of the session.
    NoSuchExercise(u32),
    /// The set index names no set of the exercise.
    NoSuchSet {
        exercise: u32,
        set: u32,
    },
    /// The session to start from does not exist, or is the live one.
    NoSuchSource(String),
    /// The set is done, so it cannot be the one to do next. Reopen it first.
    SetDone,
    /// A weight or duration is negative or not finite, or a reps count is zero.
    InvalidValue,
    /// A set already done only takes the count, and nothing else moves. A set with neither reps nor a duration has nothing to record as done.
    NothingToRecord,
    /// The workout is stopped. Resume it first.
    Stopped,
    /// No removal to take back, or another edit has been made since it.
    NothingToUndo,
    /// A message from the watch that cannot be read.
    WatchMessage(String),
    Sql(String),
}

impl fmt::Display for LiveError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            LiveError::NoLiveSession => write!(f, "no strength session is live"),
            LiveError::LiveSessionExists => write!(f, "a strength session is already live"),
            LiveError::NoSuchExercise(exercise) => write!(f, "no exercise {exercise}"),
            LiveError::NoSuchSet { exercise, set } => {
                write!(f, "no set {set} of exercise {exercise}")
            }
            LiveError::NoSuchSource(id) => write!(f, "no session {id} to start from"),
            LiveError::SetDone => write!(f, "that set is already done"),
            LiveError::InvalidValue => write!(f, "that value cannot be recorded"),
            LiveError::NothingToRecord => write!(f, "the set has no reps or time to record"),
            LiveError::Stopped => write!(f, "the workout is stopped"),
            LiveError::NothingToUndo => write!(f, "there is nothing to undo"),
            LiveError::WatchMessage(message) => write!(f, "unreadable watch message: {message}"),
            LiveError::Sql(message) => write!(f, "{message}"),
        }
    }
}

impl std::error::Error for LiveError {}

#[derive(Debug, Clone, PartialEq)]
pub enum StartFrom {
    /// No exercises.
    Blank,
    /// A finished session or a saved workout, copied with its sets as planned
    /// values and nothing done. The source is not changed.
    Session(String),
    /// A strength activity in the library, whatever recorded it. A phone
    /// recording that kept its session starts from that session, with its
    /// groups and rests; any other starts from its working sets, each run of
    /// sets of one exercise an exercise.
    Activity(String),
    /// The lines of a planned workout. Each line that reads as an exercise
    /// becomes one with its planned sets, a rest line becomes the rest after
    /// the exercise before it, and every other line is kept as a session note.
    /// Each line's step length rides beside its text: see [`PlanStep`].
    /// `paired_event_id` is the planned workout's event, which the recording
    /// of the session is paired to when it is finished.
    Plan {
        lines: Vec<PlanStep>,
        paired_event_id: Option<i64>,
        /// The week plan line the plan is, which the finish joins the
        /// written activity to.
        line_id: Option<String>,
    },
}

/// One line of a planned workout: its text, and the length of its step in
/// seconds, which the plan holds apart from the text. The text is read alone.
/// The length is the rest of a line with no text, and the hold of a timed
/// exercise named with no sets; for any other line it is ignored.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlanStep")]
pub struct PlanStep {
    pub text: String,
    /// Unit: second.
    pub seconds: Option<f64>,
}

impl PlanStep {
    /// A line of text with no step length.
    pub fn with_text(text: &str) -> Self {
        Self {
            text: text.to_string(),
            seconds: None,
        }
    }
}

/// One change to the live session. The phone and the browser both make these.
#[derive(Debug, Clone, PartialEq)]
pub enum LiveEdit {
    /// Begin a stored session that has not begun, at this time. A start begins
    /// the workout itself, so only a row stored before that is begun by this.
    Begin,
    /// End the workout at this time, or at the last done set's tick when
    /// `at_last_set` is true and a set is done. No heart rate is kept and no
    /// set is ticked while it is stopped.
    Stop {
        at_last_set: bool,
    },
    /// Carry on with a stopped workout.
    Resume,
    /// Append an exercise, its sets filled from the last time it was done.
    AddExercise {
        category: u16,
        name: Option<u16>,
    },
    RemoveExercise {
        exercise: u32,
    },
    MoveExercise {
        from: u32,
        to: u32,
    },
    /// Group `exercise` with `onto`, placing it beside it.
    Group {
        exercise: u32,
        onto: u32,
    },
    Ungroup {
        exercise: u32,
    },
    ExerciseRest {
        exercise: u32,
        secs: Option<u32>,
    },
    GroupRest {
        group_no: u32,
        secs: Option<u32>,
    },
    /// A copy of the set `after`, below it; of the last set when `after` is empty.
    AddSet {
        exercise: u32,
        after: Option<u32>,
    },
    RemoveSet {
        exercise: u32,
        set: u32,
    },
    /// One tap of a stepper: reps up or down by one, never below one.
    StepReps {
        exercise: u32,
        set: u32,
        direction: i32,
    },
    /// One tap of a stepper: weight up or down by the exercise's equipment
    /// step, never below zero.
    StepWeight {
        exercise: u32,
        set: u32,
        direction: i32,
        /// The athlete's unit: the step is taken in it.
        unit: WeightUnit,
    },
    /// One tap of a stepper: duration up or down by five seconds, never below
    /// five.
    StepDuration {
        exercise: u32,
        set: u32,
        direction: i32,
    },
    SetReps {
        exercise: u32,
        set: u32,
        value: Option<u32>,
    },
    SetWeight {
        exercise: u32,
        set: u32,
        value: Option<f64>,
    },
    SetDuration {
        exercise: u32,
        set: u32,
        value: Option<f64>,
    },
    SetSide {
        exercise: u32,
        set: u32,
        side: Option<String>,
    },
    SetWarmUp {
        exercise: u32,
        set: u32,
        warm_up: bool,
    },
    SelectSet {
        exercise: u32,
        set: u32,
    },
    /// Move the focus to any set, done or not. Nothing is marked done.
    Focus {
        exercise: u32,
        set: u32,
    },
    /// Move the focus to the next set still to do, in the group's round order
    /// for a grouped exercise, wrapping to the first one left. Marks nothing done.
    NextSet,
    /// Move the focus to the set before the one in hand, in the order the workout
    /// is done, done or not. Stops at the first set. Marks nothing done.
    PreviousSet,
    /// Move the focus to the first set still to do of the next exercise that
    /// has one, wrapping. Marks nothing done.
    NextExercise,
    /// Mark a set done. `done` is the count really done on it: the set keeps
    /// it in place of its planned value, and the sets below keep theirs.
    CompleteSet {
        exercise: u32,
        set: u32,
        done: Option<u32>,
    },
    ReopenSet {
        exercise: u32,
        set: u32,
    },
    StartRest,
    /// Move the end of the running timed rest, up (1) or down (-1).
    AdjustRest {
        direction: i32,
    },
    EndRest,
    /// Put back what the last removal took out, while no other edit has been
    /// made since.
    Undo,
}

/// What one removal took out of the session and where the position was, which
/// is what an undo puts back.
#[derive(Debug)]
pub(crate) struct Removal {
    taken: Taken,
    position: (Option<u32>, Option<u32>),
}

#[derive(Debug)]
enum Taken {
    Exercise {
        index: usize,
        exercise: SessionExercise,
        /// The group the removal ended, when it left a member alone.
        dissolved: Option<DissolvedGroup>,
    },
    Set {
        exercise: usize,
        index: usize,
        set: SessionSet,
    },
}

#[derive(Debug)]
struct DissolvedGroup {
    /// The members left behind, by their index before the removal.
    left: Vec<usize>,
    /// The group's stored rest, when it had one.
    entry: Option<SessionGroup>,
}

/// The live session after an edit.
#[derive(Debug, Clone, PartialEq)]
pub struct LiveOutcome {
    pub session: StrengthSession,
    /// For an exercise added with sets from an earlier session, the whole days
    /// since that session.
    pub prefilled_days_ago: Option<u32>,
    /// For a change to a set's reps, weight or duration, the index of each set
    /// below the edited one, in the same exercise, that the change carried to.
    pub carried_to: Vec<u32>,
}

/// The categories the profile uses for a set with no named exercise.
pub(crate) const UNNAMED_CATEGORIES: [u16; 2] = [65534, 65535];

fn same_reps(a: &Option<u32>, b: &Option<u32>) -> bool {
    a == b
}

fn same_measure(a: &Option<f64>, b: &Option<f64>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(a), Some(b)) => (a - b).abs() < 1e-9,
        _ => false,
    }
}

/// A group left with one member or none ends: its member is ungrouped and its
/// rest entry dropped. The one rule a live edit and a saved draft share.
pub(crate) fn dissolve_group_if_alone(
    exercises: &mut [SessionExercise],
    groups: &mut Vec<SessionGroup>,
    group: u32,
) {
    let members = exercises
        .iter()
        .filter(|e| e.group_no == Some(group))
        .count();
    if members <= 1 {
        for exercise in exercises.iter_mut() {
            if exercise.group_no == Some(group) {
                exercise.group_no = None;
            }
        }
        groups.retain(|g| g.group_no != group);
    }
}

/// Settle a built workout's groups by the rule a live edit keeps: a group of
/// one ends, a group's members sit together where its first member is, and a
/// group keeps only the rest it was given while some exercise belongs to it.
pub(crate) fn settle_groups(
    mut exercises: Vec<SessionExercise>,
    mut groups: Vec<SessionGroup>,
) -> (Vec<SessionExercise>, Vec<SessionGroup>) {
    let mut numbers: Vec<u32> = Vec::new();
    for no in exercises.iter().filter_map(|e| e.group_no) {
        if !numbers.contains(&no) {
            numbers.push(no);
        }
    }
    for no in &numbers {
        dissolve_group_if_alone(&mut exercises, &mut groups, *no);
    }
    let mut ordered: Vec<SessionExercise> = Vec::with_capacity(exercises.len());
    let mut taken = vec![false; exercises.len()];
    for at in 0..exercises.len() {
        if taken[at] {
            continue;
        }
        let group = exercises[at].group_no;
        for (other, held) in taken.iter_mut().enumerate().skip(at) {
            if !*held && (other == at || (group.is_some() && exercises[other].group_no == group)) {
                *held = true;
                ordered.push(exercises[other].clone());
            }
        }
    }
    let mut kept: Vec<SessionGroup> = Vec::new();
    for exercise in &ordered {
        let Some(group_no) = exercise.group_no else {
            continue;
        };
        if kept.iter().any(|g| g.group_no == group_no) {
            continue;
        }
        let rest_secs = groups
            .iter()
            .find(|g| g.group_no == group_no)
            .and_then(|g| g.rest_secs);
        kept.push(SessionGroup {
            group_no,
            rest_secs,
        });
    }
    (ordered, kept)
}

/// How long after its last activity a running workout counts as forgotten.
pub const FORGOTTEN_AFTER_SECS: i64 = 10_800;

/// The shortest and longest rest read from a logged activity.
const INFERRED_REST_RANGE: std::ops::RangeInclusive<f64> = 15.0..=300.0;
const INFERRED_REST_STEP_SECS: f64 = 15.0;

/// A rest between two changeovers shorter than this, at the median, makes two
/// lifts a superset pair.
const SUPERSET_REST_SECS: f64 = 30.0;

/// The rest between the active rows at `a` and `b` (`a < b`) of a logged
/// activity: the rest rows between them when one carries a length, else the
/// gap from the end of the first set to the start of the next when both times
/// are known, else unknown.
pub(crate) fn rest_between(rows: &[FitExerciseSet], a: usize, b: usize) -> Option<f64> {
    let between = &rows[a + 1..b];
    let rests: Vec<f64> = between
        .iter()
        .filter(|row| row.set_type == crate::fit::STORED_REST)
        .filter_map(|row| row.duration_secs)
        .collect();
    if !rests.is_empty() {
        return Some(rests.iter().sum());
    }
    let (first, next) = (&rows[a], &rows[b]);
    let ended = first.start_time? as f64 + first.duration_secs?;
    Some((next.start_time? as f64 - ended).max(0.0))
}

fn median(mut values: Vec<f64>) -> Option<f64> {
    if values.is_empty() {
        return None;
    }
    values.sort_by(f64::total_cmp);
    let mid = values.len() / 2;
    Some(if values.len() % 2 == 1 {
        values[mid]
    } else {
        (values[mid - 1] + values[mid]) / 2.0
    })
}

/// The rest a logged activity shows, from the rests `known` between its sets:
/// the median, rounded to 15 s and held between 15 s and 300 s. None when no
/// rest is known, which leaves the stored rest unset.
pub(crate) fn inferred_rest(known: &[f64]) -> Option<u32> {
    let secs = median(known.to_vec())?;
    let rounded = (secs / INFERRED_REST_STEP_SECS).round() * INFERRED_REST_STEP_SECS;
    Some(rounded.clamp(*INFERRED_REST_RANGE.start(), *INFERRED_REST_RANGE.end()) as u32)
}

fn same_lift(a: &FitExerciseSet, b: &FitExerciseSet) -> bool {
    a.exercise_category == b.exercise_category && a.exercise_name == b.exercise_name
}

/// One section per lift of a logged activity, in the order each lift first
/// appears, with its sets in time order. Two lifts done alternately, with a
/// median changeover rest under half a minute, form one group; an unknown
/// rest is not short. Groups chain: lifts joined by pairs share one group.
pub(crate) fn merged_lifts(rows: &[FitExerciseSet]) -> (Vec<SessionExercise>, Vec<SessionGroup>) {
    let active: Vec<usize> = (0..rows.len())
        .filter(|&i| {
            rows[i].set_type == crate::fit::STORED_ACTIVE
                && !UNNAMED_CATEGORIES.contains(&rows[i].exercise_category)
        })
        .collect();
    let mut exercises: Vec<SessionExercise> = Vec::new();
    let mut lift_of: Vec<usize> = Vec::with_capacity(active.len());
    for &i in &active {
        let row = &rows[i];
        let reps = row.repetitions.map(u32::from);
        let duration = carried_duration(
            row.exercise_category,
            row.exercise_name,
            reps,
            row.duration_secs,
            false,
        );
        let set = SessionSet {
            reps,
            weight_kg: row.weight_kg,
            duration_secs: duration,
            planned_reps: reps,
            planned_weight_kg: row.weight_kg,
            planned_duration_secs: duration,
            ..SessionSet::default()
        };
        let at = active
            .iter()
            .take(lift_of.len())
            .position(|&j| same_lift(&rows[j], row))
            .map(|earlier| lift_of[earlier]);
        match at {
            Some(lift) => {
                exercises[lift].sets.push(set);
                lift_of.push(lift);
            }
            None => {
                exercises.push(SessionExercise {
                    exercise_category: row.exercise_category,
                    exercise_name: row.exercise_name,
                    sets: vec![set],
                    ..SessionExercise::default()
                });
                lift_of.push(exercises.len() - 1);
            }
        }
    }
    let count = exercises.len();
    let mut changeovers: Vec<((usize, usize), f64)> = Vec::new();
    for pair in 1..active.len() {
        let (from, to) = (lift_of[pair - 1], lift_of[pair]);
        if from != to {
            let rest = rest_between(rows, active[pair - 1], active[pair]).unwrap_or(f64::INFINITY);
            changeovers.push(((from, to), rest));
        }
    }
    let mut parent: Vec<usize> = (0..count).collect();
    fn root(parent: &[usize], mut at: usize) -> usize {
        while parent[at] != at {
            at = parent[at];
        }
        at
    }
    for a in 0..count {
        for b in a + 1..count {
            let mut rests: Vec<f64> = changeovers
                .iter()
                .filter(|((from, to), _)| (*from, *to) == (a, b) || (*from, *to) == (b, a))
                .map(|(_, rest)| *rest)
                .collect();
            let both_ways = changeovers.iter().any(|((f, t), _)| (*f, *t) == (a, b))
                && changeovers.iter().any(|((f, t), _)| (*f, *t) == (b, a));
            if !both_ways {
                continue;
            }
            rests.sort_by(f64::total_cmp);
            let mid = rests.len() / 2;
            let median = if rests.len() % 2 == 1 {
                rests[mid]
            } else {
                (rests[mid - 1] + rests[mid]) / 2.0
            };
            if median < SUPERSET_REST_SECS {
                let (ra, rb) = (root(&parent, a), root(&parent, b));
                parent[rb.max(ra)] = ra.min(rb);
            }
        }
    }
    let mut numbers: Vec<(usize, u32)> = Vec::new();
    let mut lift_group: Vec<Option<u32>> = vec![None; count];
    for (lift, exercise) in exercises.iter_mut().enumerate() {
        let top = root(&parent, lift);
        if (0..count).filter(|&o| root(&parent, o) == top).count() < 2 {
            continue;
        }
        let no = match numbers.iter().find(|(r, _)| *r == top) {
            Some((_, no)) => *no,
            None => {
                let no = numbers.len() as u32 + 1;
                numbers.push((top, no));
                no
            }
        };
        exercise.group_no = Some(no);
        lift_group[lift] = Some(no);
    }
    let rest_after = |pair: usize| rest_between(rows, active[pair - 1], active[pair]);
    for (lift, exercise) in exercises.iter_mut().enumerate() {
        if lift_group[lift].is_some() {
            continue;
        }
        let own: Vec<f64> = (1..active.len())
            .filter(|&pair| lift_of[pair - 1] == lift && lift_of[pair] == lift)
            .filter_map(rest_after)
            .collect();
        let known = if own.is_empty() {
            (1..active.len())
                .filter(|&pair| lift_of[pair - 1] == lift)
                .filter_map(rest_after)
                .collect()
        } else {
            own
        };
        exercise.rest_secs = inferred_rest(&known);
    }
    let mut groups: Vec<SessionGroup> = Vec::new();
    for (_, no) in &numbers {
        let members: Vec<usize> = (0..count).filter(|&l| lift_group[l] == Some(*no)).collect();
        let (Some(&first), Some(&last)) = (members.first(), members.last()) else {
            continue;
        };
        let known: Vec<f64> = (1..active.len())
            .filter(|&pair| lift_of[pair - 1] == last && lift_of[pair] == first)
            .filter_map(rest_after)
            .collect();
        groups.push(SessionGroup {
            group_no: *no,
            rest_secs: inferred_rest(&known),
        });
    }
    settle_groups(exercises, groups)
}

/// How one set field is read, planned, compared and validated by `flow_down`.
struct FlowField<T> {
    value_of: fn(&mut SessionSet) -> &mut Option<T>,
    plan_of: fn(&mut SessionSet) -> &mut Option<T>,
    same: fn(&Option<T>, &Option<T>) -> bool,
    valid: fn(&T) -> bool,
}

impl StrengthSession {
    fn exercise_mut(&mut self, exercise: u32) -> Result<&mut SessionExercise, LiveError> {
        self.exercises
            .get_mut(exercise as usize)
            .ok_or(LiveError::NoSuchExercise(exercise))
    }

    fn check_set(&self, exercise: u32, set: u32) -> Result<(), LiveError> {
        let found = self
            .exercises
            .get(exercise as usize)
            .ok_or(LiveError::NoSuchExercise(exercise))?;
        if (set as usize) < found.sets.len() {
            Ok(())
        } else {
            Err(LiveError::NoSuchSet { exercise, set })
        }
    }

    pub(crate) fn preparing(&self) -> bool {
        self.started_at.is_none()
    }

    pub(crate) fn first_undone(&self, exercise: usize, from: usize) -> Option<(u32, u32)> {
        let sets = &self.exercises.get(exercise)?.sets;
        (from..sets.len())
            .find(|&i| !sets[i].done)
            .map(|i| (exercise as u32, i as u32))
    }

    /// The first set still to do, in the order the exercises sit.
    fn earliest_undone(&self) -> Option<(u32, u32)> {
        (0..self.exercises.len()).find_map(|e| self.first_undone(e, 0))
    }

    pub(crate) fn put_position(&mut self, position: Option<(u32, u32)>) {
        self.current_exercise = position.map(|p| p.0);
        self.current_set = position.map(|p| p.1);
    }

    /// Keep the position on a set that exists: if it names none, move it to
    /// the first set still to do.
    pub(crate) fn settle_position(&mut self) {
        let valid = self
            .current_exercise
            .zip(self.current_set)
            .is_some_and(|(e, s)| self.check_set(e, s).is_ok());
        if !valid {
            let first = self.earliest_undone();
            self.put_position(first);
        }
    }

    /// The set to go to once `(exercise, set)` is done: the next set still to do after it in
    /// the order the workout is done, else the earliest one still to do.
    pub(crate) fn position_after(&self, exercise: u32, set: u32) -> Option<(u32, u32)> {
        let order = self.done_order();
        let undone = |&(e, s): &(u32, u32)| !self.exercises[e as usize].sets[s as usize].done;
        let after = order
            .iter()
            .position(|&p| p == (exercise, set))
            .map_or(0, |at| at + 1);
        order[after..]
            .iter()
            .find(|p| undone(p))
            .or_else(|| order.iter().find(|p| undone(p)))
            .copied()
    }

    /// After a tick in a group, a member's set of the same round that is still to do: a round is
    /// not over while a member has skipped it, so it is finished before the next round starts.
    pub(crate) fn round_mate_undone(&self, exercise: u32, set: u32) -> Option<(u32, u32)> {
        let group = self.exercises.get(exercise as usize)?.group_no?;
        let here = exercise as usize;
        let members =
            || (0..self.exercises.len()).filter(|&m| self.exercises[m].group_no == Some(group));
        members()
            .filter(|&m| m > here)
            .chain(members().filter(|&m| m < here))
            .find(|&m| {
                self.exercises[m]
                    .sets
                    .get(set as usize)
                    .is_some_and(|s| !s.done)
            })
            .map(|m| (m as u32, set))
    }

    /// Every set in the order the workout is done: an exercise's sets in turn,
    /// a group's by rounds from where its first member sits.
    fn done_order(&self) -> Vec<(u32, u32)> {
        let mut order = Vec::new();
        let mut walked = Vec::new();
        for (e, exercise) in self.exercises.iter().enumerate() {
            match exercise.group_no {
                None => order.extend((0..exercise.sets.len()).map(|s| (e as u32, s as u32))),
                Some(group) if !walked.contains(&group) => {
                    walked.push(group);
                    let members: Vec<usize> = (0..self.exercises.len())
                        .filter(|&m| self.exercises[m].group_no == Some(group))
                        .collect();
                    let rounds = members
                        .iter()
                        .map(|&m| self.exercises[m].sets.len())
                        .max()
                        .unwrap_or(0);
                    for round in 0..rounds {
                        order.extend(
                            members
                                .iter()
                                .filter(|&&m| round < self.exercises[m].sets.len())
                                .map(|&m| (m as u32, round as u32)),
                        );
                    }
                }
                Some(_) => {}
            }
        }
        order
    }

    /// The set before `(exercise, set)` in the order the workout is done, done
    /// or not. None at the first set.
    pub(crate) fn position_before(&self, exercise: u32, set: u32) -> Option<(u32, u32)> {
        let order = self.done_order();
        let at = order.iter().position(|&here| here == (exercise, set))?;
        at.checked_sub(1).map(|before| order[before])
    }

    /// Set a value on a set and carry it down the sets that held the value it
    /// replaces. Answers the indexes of the sets it carried to. A value that
    /// `valid` refuses changes nothing.
    fn flow_down<T: Copy>(
        &mut self,
        exercise: u32,
        set: u32,
        value: Option<T>,
        field: FlowField<T>,
    ) -> Result<Vec<u32>, LiveError> {
        let FlowField {
            value_of,
            plan_of,
            same,
            valid,
        } = field;
        self.check_set(exercise, set)?;
        if value.as_ref().is_some_and(|value| !valid(value)) {
            return Err(LiveError::InvalidValue);
        }
        let preparing = self.preparing();
        let sets = &mut self.exercises[exercise as usize].sets;
        let old = *value_of(&mut sets[set as usize]);
        let mut carried_to = Vec::new();
        for (offset, row) in sets[set as usize..].iter_mut().enumerate() {
            if offset > 0 && (row.done || !same(value_of(row), &old)) {
                break;
            }
            *value_of(row) = value;
            if preparing {
                *plan_of(row) = value;
            }
            if offset > 0 {
                carried_to.push(set + offset as u32);
            }
        }
        Ok(carried_to)
    }

    /// Whether a reps count can be recorded: one or more.
    pub(crate) fn recordable_reps(reps: &u32) -> bool {
        *reps > 0
    }

    /// Whether a weight or duration can be recorded: a finite amount of zero or more.
    pub(crate) fn recordable_measure(value: &f64) -> bool {
        value.is_finite() && *value >= 0.0
    }

    /// Change a set's reps, carrying the change down the sets that held the
    /// same value. Zero reps are refused.
    pub fn set_reps(
        &mut self,
        exercise: u32,
        set: u32,
        value: Option<u32>,
    ) -> Result<Vec<u32>, LiveError> {
        self.flow_down(
            exercise,
            set,
            value,
            FlowField {
                value_of: |s| &mut s.reps,
                plan_of: |s| &mut s.planned_reps,
                same: same_reps,
                valid: Self::recordable_reps,
            },
        )
    }

    /// Change a set's weight in kilograms, carrying the change down. A negative
    /// or non-finite weight is refused.
    pub fn set_weight(
        &mut self,
        exercise: u32,
        set: u32,
        value: Option<f64>,
    ) -> Result<Vec<u32>, LiveError> {
        self.flow_down(
            exercise,
            set,
            value,
            FlowField {
                value_of: |s| &mut s.weight_kg,
                plan_of: |s| &mut s.planned_weight_kg,
                same: same_measure,
                valid: Self::recordable_measure,
            },
        )
    }

    /// Change a set's duration in seconds, carrying the change down. A negative
    /// or non-finite duration is refused.
    pub fn set_duration(
        &mut self,
        exercise: u32,
        set: u32,
        value: Option<f64>,
    ) -> Result<Vec<u32>, LiveError> {
        self.flow_down(
            exercise,
            set,
            value,
            FlowField {
                value_of: |s| &mut s.duration_secs,
                plan_of: |s| &mut s.planned_duration_secs,
                same: same_measure,
                valid: Self::recordable_measure,
            },
        )
    }

    /// One stepper tap on a set's reps, carried down like any change.
    pub fn step_reps(
        &mut self,
        exercise: u32,
        set: u32,
        direction: i32,
    ) -> Result<Vec<u32>, LiveError> {
        self.check_set(exercise, set)?;
        let current = self.exercises[exercise as usize].sets[set as usize].reps;
        let step = step_sizes(Equipment::Other, WeightUnit::Kilogram).reps;
        let next = (i64::from(current.unwrap_or(0))
            + i64::from(step) * i64::from(direction.signum()))
        .max(1);
        self.set_reps(exercise, set, Some(next as u32))
    }

    /// One stepper tap on a set's weight, by the step its exercise's
    /// equipment takes in the athlete's `unit`, carried down like any change.
    pub fn step_weight(
        &mut self,
        exercise: u32,
        set: u32,
        direction: i32,
        unit: WeightUnit,
    ) -> Result<Vec<u32>, LiveError> {
        self.check_set(exercise, set)?;
        let found = &self.exercises[exercise as usize];
        let equipment = found
            .exercise_name
            .and_then(|name| catalogue::lookup(found.exercise_category, name))
            .map_or(Equipment::Other, |entry| entry.equipment);
        let current = found.sets[set as usize].weight_kg.unwrap_or(0.0);
        let next = step_weight_kg(current, equipment, unit, direction);
        self.set_weight(exercise, set, Some(next))
    }

    /// One stepper tap on a set's duration, carried down like any change.
    pub fn step_duration(
        &mut self,
        exercise: u32,
        set: u32,
        direction: i32,
    ) -> Result<Vec<u32>, LiveError> {
        self.check_set(exercise, set)?;
        let current = self.exercises[exercise as usize].sets[set as usize]
            .duration_secs
            .unwrap_or(0.0);
        let step = f64::from(step_sizes(Equipment::Other, WeightUnit::Kilogram).duration_secs);
        let next = (current + step * f64::from(direction.signum())).max(step);
        self.set_duration(exercise, set, Some(next))
    }

    pub fn set_side(
        &mut self,
        exercise: u32,
        set: u32,
        side: Option<String>,
    ) -> Result<(), LiveError> {
        self.check_set(exercise, set)?;
        self.exercises[exercise as usize].sets[set as usize].side = side;
        Ok(())
    }

    pub fn set_warm_up(&mut self, exercise: u32, set: u32, warm_up: bool) -> Result<(), LiveError> {
        self.check_set(exercise, set)?;
        self.exercises[exercise as usize].sets[set as usize].warm_up = warm_up;
        Ok(())
    }

    /// Add a set below `after`, a copy of it that is not done; with no `after`,
    /// a copy of the exercise's last set, or an empty set when it has none.
    pub fn add_set(&mut self, exercise: u32, after: Option<u32>) -> Result<(), LiveError> {
        let count = self.exercise_mut(exercise)?.sets.len();
        let index = match after {
            Some(index) => {
                self.check_set(exercise, index)?;
                index as usize + 1
            }
            None => count,
        };
        let mut added = match index.checked_sub(1) {
            Some(source) => self.exercises[exercise as usize].sets[source].clone(),
            None => SessionSet::default(),
        };
        added.done = false;
        added.done_at = None;
        added.from_watch_file = false;
        self.exercises[exercise as usize].sets.insert(index, added);
        if self.current_exercise == Some(exercise)
            && let Some(current) = self.current_set
            && current as usize >= index
        {
            self.current_set = Some(current + 1);
        }
        self.settle_position();
        Ok(())
    }

    /// What `edit` is about to remove, or none when it removes nothing that is
    /// there.
    pub(crate) fn removal_of(&self, edit: &LiveEdit) -> Option<Removal> {
        let taken = match *edit {
            LiveEdit::RemoveExercise { exercise } => {
                let index = exercise as usize;
                let found = self.exercises.get(index)?;
                let dissolved = found.group_no.and_then(|group| {
                    let left: Vec<usize> = (0..self.exercises.len())
                        .filter(|&i| i != index && self.exercises[i].group_no == Some(group))
                        .collect();
                    (left.len() <= 1).then(|| DissolvedGroup {
                        left,
                        entry: self.groups.iter().find(|g| g.group_no == group).cloned(),
                    })
                });
                Taken::Exercise {
                    index,
                    exercise: found.clone(),
                    dissolved,
                }
            }
            LiveEdit::RemoveSet { exercise, set } => Taken::Set {
                exercise: exercise as usize,
                index: set as usize,
                set: self
                    .exercises
                    .get(exercise as usize)?
                    .sets
                    .get(set as usize)?
                    .clone(),
            },
            _ => return None,
        };
        Some(Removal {
            taken,
            position: (self.current_exercise, self.current_set),
        })
    }

    /// Put a removal back. Only for the session the removal left, with no edit
    /// made since: its indexes are read as they were then.
    pub(crate) fn restore(&mut self, removal: Removal) {
        match removal.taken {
            Taken::Exercise {
                index,
                exercise,
                dissolved,
            } => {
                let group = exercise.group_no;
                self.exercises.insert(index, exercise);
                if let Some(dissolved) = dissolved {
                    for left in dissolved.left {
                        self.exercises[left].group_no = group;
                    }
                    if let Some(entry) = dissolved.entry {
                        self.groups.push(entry);
                        self.groups.sort_by_key(|g| g.group_no);
                    }
                }
            }
            Taken::Set {
                exercise,
                index,
                set,
            } => self.exercises[exercise].sets.insert(index, set),
        }
        (self.current_exercise, self.current_set) = removal.position;
    }

    pub fn remove_set(&mut self, exercise: u32, set: u32) -> Result<(), LiveError> {
        self.check_set(exercise, set)?;
        self.exercises[exercise as usize].sets.remove(set as usize);
        if self.current_exercise == Some(exercise)
            && let Some(current) = self.current_set
            && current > set
        {
            self.current_set = Some(current - 1);
        }
        self.settle_position();
        Ok(())
    }

    /// Append an exercise and give back its index.
    pub fn insert_exercise(&mut self, exercise: SessionExercise) -> u32 {
        self.exercises.push(exercise);
        self.settle_position();
        (self.exercises.len() - 1) as u32
    }

    pub fn remove_exercise(&mut self, exercise: u32) -> Result<(), LiveError> {
        self.exercise_mut(exercise)?;
        let removed = self.exercises.remove(exercise as usize);
        if let Some(group) = removed.group_no {
            self.dissolve_group_if_alone(group);
        }
        match self.current_exercise {
            Some(current) if current == exercise => self.put_position(None),
            Some(current) if current > exercise => self.current_exercise = Some(current - 1),
            _ => {}
        }
        self.settle_position();
        Ok(())
    }

    /// Move an exercise so it ends at index `to`, the position following it.
    pub fn move_exercise(&mut self, from: u32, to: u32) -> Result<(), LiveError> {
        self.exercise_mut(from)?;
        self.exercise_mut(to)?;
        let moved = self.exercises.remove(from as usize);
        self.exercises.insert(to as usize, moved);
        if let Some(current) = self.current_exercise {
            self.current_exercise = Some(if current == from {
                to
            } else if from < to && current > from && current <= to {
                current - 1
            } else if to < from && current >= to && current < from {
                current + 1
            } else {
                current
            });
        }
        Ok(())
    }

    fn dissolve_group_if_alone(&mut self, group: u32) {
        dissolve_group_if_alone(&mut self.exercises, &mut self.groups, group);
    }

    /// Put `exercise` in the group of `onto`, making one if `onto` has none,
    /// and move it to sit right after that group's other members.
    pub fn group_exercises(&mut self, exercise: u32, onto: u32) -> Result<(), LiveError> {
        self.exercise_mut(exercise)?;
        self.exercise_mut(onto)?;
        if exercise == onto {
            return Ok(());
        }
        let previous = self.exercises[exercise as usize].group_no;
        let group = match self.exercises[onto as usize].group_no {
            Some(group) => group,
            None => {
                let used = self
                    .exercises
                    .iter()
                    .filter_map(|e| e.group_no)
                    .chain(self.groups.iter().map(|g| g.group_no))
                    .max()
                    .unwrap_or(0);
                self.exercises[onto as usize].group_no = Some(used + 1);
                used + 1
            }
        };
        self.exercises[exercise as usize].group_no = Some(group);
        if let Some(previous) = previous
            && previous != group
        {
            self.dissolve_group_if_alone(previous);
        }
        let last_other = self
            .exercises
            .iter()
            .enumerate()
            .filter(|&(i, e)| i != exercise as usize && e.group_no == Some(group))
            .map(|(i, _)| i)
            .max()
            .expect("the target is a member");
        let to = if (exercise as usize) < last_other {
            last_other
        } else {
            last_other + 1
        };
        self.move_exercise(exercise, to as u32)
    }

    /// Take an exercise out of its group; a group left with one member ends.
    pub fn ungroup(&mut self, exercise: u32) -> Result<(), LiveError> {
        let group = self.exercise_mut(exercise)?.group_no.take();
        if let Some(group) = group {
            self.dissolve_group_if_alone(group);
        }
        Ok(())
    }

    pub fn set_exercise_rest(&mut self, exercise: u32, secs: Option<u32>) -> Result<(), LiveError> {
        self.exercise_mut(exercise)?.rest_secs = secs;
        Ok(())
    }

    pub fn set_group_rest(&mut self, group_no: u32, secs: Option<u32>) -> Result<(), LiveError> {
        match self.groups.iter_mut().find(|g| g.group_no == group_no) {
            Some(group) => group.rest_secs = secs,
            None => {
                self.groups.push(SessionGroup {
                    group_no,
                    rest_secs: secs,
                });
                self.groups.sort_by_key(|g| g.group_no);
            }
        }
        Ok(())
    }

    /// The rest planned after a set of this exercise: its group's when the
    /// group has one stored, else its own. None when neither is stored, and
    /// None when the stored rest is Off (0). A tick then starts a rest with no
    /// planned end, which counts up, and the header reads Rest off.
    pub fn rest_secs_after(&self, exercise: u32) -> Option<u32> {
        let found = self.exercises.get(exercise as usize)?;
        found
            .group_no
            .and_then(|no| self.groups.iter().find(|g| g.group_no == no))
            .and_then(|g| g.rest_secs)
            .or(found.rest_secs)
            .filter(|&secs| secs > 0)
    }

    /// Point the position at a set, to do it next. A done set is refused and
    /// nothing changes: reopening it is the way back to it.
    pub fn select_set(&mut self, exercise: u32, set: u32) -> Result<(), LiveError> {
        self.check_set(exercise, set)?;
        if self.exercises[exercise as usize].sets[set as usize].done {
            return Err(LiveError::SetDone);
        }
        self.put_position(Some((exercise, set)));
        Ok(())
    }

    /// Move the focus to any set without marking anything. A rest in progress
    /// ends unrecorded as a set.
    pub fn focus_set(&mut self, exercise: u32, set: u32, now: i64) -> Result<(), LiveError> {
        self.check_set(exercise, set)?;
        self.end_rest(now);
        self.put_position(Some((exercise, set)));
        Ok(())
    }

    /// Move the focus to the next set still to do. With none left the focus stays.
    pub fn next_set(&mut self, now: i64) {
        let Some((exercise, set)) = self.current_exercise.zip(self.current_set) else {
            return;
        };
        if let Some(next) = self.position_after(exercise, set) {
            self.end_rest(now);
            self.put_position(Some(next));
        }
    }

    /// Move the focus to the set before the one in hand, done or not. With
    /// none before it the focus stays.
    pub fn previous_set(&mut self, now: i64) {
        let Some((exercise, set)) = self.current_exercise.zip(self.current_set) else {
            return;
        };
        if let Some(before) = self.position_before(exercise, set) {
            self.end_rest(now);
            self.put_position(Some(before));
        }
    }

    /// Move the focus to the first set still to do of the next exercise that
    /// has one, wrapping. With no other exercise left to do the focus stays.
    pub fn next_exercise(&mut self, now: i64) {
        let count = self.exercises.len();
        let Some(here) = self.current_exercise.map(|e| e as usize) else {
            return;
        };
        let next = (1..count)
            .map(|offset| (here + offset) % count)
            .find_map(|e| self.first_undone(e, 0));
        if let Some(next) = next {
            self.end_rest(now);
            self.put_position(Some(next));
        }
    }

    /// Mark a set done at `now`. A rest in progress ends, and a session still
    /// being prepared begins. When a set is left and the round is over, a rest
    /// starts: timed when a rest is planned, else open-ended and counting up.
    /// A set already done only takes the count, and nothing else moves. A set with neither reps nor a duration has nothing to record unless
    /// `done` gives the count, and a stopped workout takes no tick. `done` is
    /// what was really done on this set: it is written to this set alone, to
    /// its duration for a timed set and to its reps otherwise, so the sets
    /// below keep their values. Zero is refused.
    pub fn complete_set(
        &mut self,
        exercise: u32,
        set: u32,
        done: Option<u32>,
        now: i64,
    ) -> Result<(), LiveError> {
        self.complete_set_counting(exercise, set, done, now, false)
    }

    /// `complete_set`, with `uncounted` letting a set that has no count be
    /// marked done and left empty, as a watch press does: the athlete did the
    /// set and can give the count after.
    pub(crate) fn complete_set_counting(
        &mut self,
        exercise: u32,
        set: u32,
        done: Option<u32>,
        now: i64,
        uncounted: bool,
    ) -> Result<(), LiveError> {
        self.check_set(exercise, set)?;
        if self.ended_at.is_some() {
            return Err(LiveError::Stopped);
        }
        if done.is_some_and(|done| !Self::recordable_reps(&done)) {
            return Err(LiveError::InvalidValue);
        }
        let found = &self.exercises[exercise as usize].sets[set as usize];
        let timed = found.reps.is_none() && found.duration_secs.is_some();
        if !uncounted && found.reps.is_none() && found.duration_secs.is_none() && done.is_none() {
            return Err(LiveError::NothingToRecord);
        }
        let already_done = found.done;
        if !already_done {
            self.end_rest(now);
            self.started_at.get_or_insert(now);
        }
        let row = &mut self.exercises[exercise as usize].sets[set as usize];
        if let Some(done) = done {
            if timed {
                row.duration_secs = Some(f64::from(done));
            } else {
                row.reps = Some(done);
            }
        }
        if already_done {
            return Ok(());
        }
        row.done = true;
        row.done_at = Some(now);
        let next = self
            .round_mate_undone(exercise, set)
            .or_else(|| self.position_after(exercise, set));
        self.put_position(next);
        if next.is_some_and(|(next_exercise, _)| !self.round_goes_on(exercise, next_exercise)) {
            self.rest_started_at = Some(now);
            self.rest_target_secs = self.rest_secs_after(exercise);
        }
        Ok(())
    }

    /// Whether the set after a tick is in a later member of the same group, so
    /// the round is not over and no rest falls yet.
    pub(crate) fn round_goes_on(&self, exercise: u32, next_exercise: u32) -> bool {
        let group = self.exercises[exercise as usize].group_no;
        group.is_some()
            && next_exercise > exercise
            && self.exercises[next_exercise as usize].group_no == group
    }

    /// Make a done set not done and the one to do next. The rest the set's own
    /// tick started, still running, is taken back unrecorded.
    pub fn reopen_set(&mut self, exercise: u32, set: u32) -> Result<(), LiveError> {
        self.check_set(exercise, set)?;
        let row = &mut self.exercises[exercise as usize].sets[set as usize];
        if row.done && row.done_at.is_some() && row.done_at == self.rest_started_at {
            self.clear_rest();
        }
        let row = &mut self.exercises[exercise as usize].sets[set as usize];
        row.done = false;
        row.done_at = None;
        row.from_watch_file = false;
        self.put_position(Some((exercise, set)));
        Ok(())
    }

    /// Begin a rest at `now`; one already running keeps its start.
    pub fn start_rest(&mut self, now: i64) {
        self.rest_started_at.get_or_insert(now);
    }

    /// How long the running rest lasts, in seconds: what it was set to, else
    /// the rest planned after the set just done. None when no timed rest runs.
    pub(crate) fn running_rest_secs(&self) -> Option<u32> {
        self.rest_started_at?;
        self.current_exercise.zip(self.current_set)?;
        self.rest_target_secs.or_else(|| {
            last_done_exercise(self).and_then(|exercise| self.rest_secs_after(exercise))
        })
    }

    /// Lengthen (`direction` 1) or shorten (-1) the running timed rest by one
    /// step, never below one step. The planned rest stays as it is.
    pub fn adjust_rest(&mut self, direction: i32) {
        let Some(secs) = self.running_rest_secs() else {
            return;
        };
        let step = step_sizes(Equipment::Other, WeightUnit::Kilogram).rest_secs;
        let next = match direction.signum() {
            1 => secs.saturating_add(step),
            -1 => secs.saturating_sub(step).max(step),
            _ => return,
        };
        self.rest_target_secs = Some(next);
    }

    fn clear_rest(&mut self) {
        self.rest_started_at = None;
        self.rest_target_secs = None;
    }

    /// End the rest in progress at `now` and record it.
    pub fn end_rest(&mut self, now: i64) {
        self.rest_target_secs = None;
        if let Some(start) = self.rest_started_at.take() {
            self.rests.push(SessionRest {
                started_at: Some(start),
                duration_secs: Some((now - start).max(0) as f64),
            });
        }
    }

    /// Stop the workout at `now`, or at the last tick when `at_last_set` is
    /// true and a set is done.
    pub fn stop(&mut self, at_last_set: bool, now: i64) {
        let last_tick = at_last_set.then(|| self.last_tick()).flatten();
        self.ended_at = Some(last_tick.unwrap_or(now));
    }

    /// Carry on with a stopped workout.
    pub fn resume(&mut self) {
        self.ended_at = None;
    }

    /// When the latest done set was ticked.
    pub(crate) fn last_tick(&self) -> Option<i64> {
        self.exercises
            .iter()
            .flat_map(|e| &e.sets)
            .filter_map(|s| s.done_at)
            .max()
    }

    /// The time after which a running workout counts as forgotten: a while
    /// after the latest of its start, its last tick and the running rest's
    /// start. None before the workout has begun.
    pub fn stale_after(&self) -> Option<i64> {
        let started = self.started_at?;
        let latest = [self.last_tick(), self.rest_started_at]
            .into_iter()
            .flatten()
            .fold(started, i64::max);
        Some(latest + FORGOTTEN_AFTER_SECS)
    }

    /// End the session as a finished one for the ride stored under
    /// `activity_key`: at the stop when it was stopped, else at `now`. A rest
    /// that no working set follows, running or recorded, is dropped.
    pub fn finish(&mut self, activity_key: &str, now: i64) {
        self.clear_rest();
        let last_working_tick = self
            .exercises
            .iter()
            .flat_map(|e| &e.sets)
            .filter(|s| !s.warm_up)
            .filter_map(|s| s.done_at)
            .max();
        self.rests
            .retain(|rest| rest.started_at.is_none() || rest.started_at < last_working_tick);
        self.kind = SessionKind::Finished;
        self.started_at.get_or_insert(now);
        self.ended_at.get_or_insert(now);
        self.last_used_at = Some(now);
        self.activity_key = Some(activity_key.to_string());
        self.put_position(None);
    }

    /// Start the session at `now` if it has not begun.
    pub fn begin(&mut self, now: i64) {
        self.started_at.get_or_insert(now);
    }

    /// Apply one edit and answer the indexes of the sets a value change carried
    /// to, empty for any other edit.
    pub(crate) fn apply(&mut self, edit: &LiveEdit, now: i64) -> Result<Vec<u32>, LiveError> {
        Ok(match edit {
            LiveEdit::Begin => {
                self.begin(now);
                Vec::new()
            }
            LiveEdit::Stop { at_last_set } => {
                self.stop(*at_last_set, now);
                Vec::new()
            }
            LiveEdit::Resume => {
                self.resume();
                Vec::new()
            }
            LiveEdit::AddExercise { category, name } => {
                self.insert_exercise(SessionExercise {
                    exercise_category: *category,
                    exercise_name: *name,
                    ..SessionExercise::default()
                });
                Vec::new()
            }
            LiveEdit::RemoveExercise { exercise } => {
                self.remove_exercise(*exercise)?;
                Vec::new()
            }
            LiveEdit::MoveExercise { from, to } => {
                self.move_exercise(*from, *to)?;
                Vec::new()
            }
            LiveEdit::Group { exercise, onto } => {
                self.group_exercises(*exercise, *onto)?;
                Vec::new()
            }
            LiveEdit::Ungroup { exercise } => {
                self.ungroup(*exercise)?;
                Vec::new()
            }
            LiveEdit::ExerciseRest { exercise, secs } => {
                self.set_exercise_rest(*exercise, *secs)?;
                Vec::new()
            }
            LiveEdit::GroupRest { group_no, secs } => {
                self.set_group_rest(*group_no, *secs)?;
                Vec::new()
            }
            LiveEdit::AddSet { exercise, after } => {
                self.add_set(*exercise, *after)?;
                Vec::new()
            }
            LiveEdit::RemoveSet { exercise, set } => {
                self.remove_set(*exercise, *set)?;
                Vec::new()
            }
            LiveEdit::StepReps {
                exercise,
                set,
                direction,
            } => self.step_reps(*exercise, *set, *direction)?,
            LiveEdit::StepWeight {
                exercise,
                set,
                direction,
                unit,
            } => self.step_weight(*exercise, *set, *direction, *unit)?,
            LiveEdit::StepDuration {
                exercise,
                set,
                direction,
            } => self.step_duration(*exercise, *set, *direction)?,
            LiveEdit::SetReps {
                exercise,
                set,
                value,
            } => self.set_reps(*exercise, *set, *value)?,
            LiveEdit::SetWeight {
                exercise,
                set,
                value,
            } => self.set_weight(*exercise, *set, *value)?,
            LiveEdit::SetDuration {
                exercise,
                set,
                value,
            } => self.set_duration(*exercise, *set, *value)?,
            LiveEdit::SetSide {
                exercise,
                set,
                side,
            } => {
                self.set_side(*exercise, *set, side.clone())?;
                Vec::new()
            }
            LiveEdit::SetWarmUp {
                exercise,
                set,
                warm_up,
            } => {
                self.set_warm_up(*exercise, *set, *warm_up)?;
                Vec::new()
            }
            LiveEdit::SelectSet { exercise, set } => {
                self.select_set(*exercise, *set)?;
                Vec::new()
            }
            LiveEdit::Focus { exercise, set } => {
                self.focus_set(*exercise, *set, now)?;
                Vec::new()
            }
            LiveEdit::NextSet => {
                self.next_set(now);
                Vec::new()
            }
            LiveEdit::PreviousSet => {
                self.previous_set(now);
                Vec::new()
            }
            LiveEdit::NextExercise => {
                self.next_exercise(now);
                Vec::new()
            }
            LiveEdit::CompleteSet {
                exercise,
                set,
                done,
            } => {
                self.complete_set(*exercise, *set, *done, now)?;
                Vec::new()
            }
            LiveEdit::ReopenSet { exercise, set } => {
                self.reopen_set(*exercise, *set)?;
                Vec::new()
            }
            // Needs the removal the engine kept, so it is done there.
            LiveEdit::Undo => return Err(LiveError::NothingToUndo),
            LiveEdit::StartRest => {
                self.start_rest(now);
                Vec::new()
            }
            LiveEdit::AdjustRest { direction } => {
                self.adjust_rest(*direction);
                Vec::new()
            }
            LiveEdit::EndRest => {
                self.end_rest(now);
                Vec::new()
            }
        })
    }
}

/// The length of a set that is carried to a later session: only a timed set's, one with no
/// reps on a hold or planned by time. A rep set's length is how long it took, which the next
/// session measures for itself.
pub(crate) fn carried_duration(
    category: u16,
    name: Option<u16>,
    reps: Option<u32>,
    duration: Option<f64>,
    planned_by_time: bool,
) -> Option<f64> {
    duration.filter(|_| reps.is_none() && (planned_by_time || catalogue::is_hold(category, name)))
}

/// The sets of an exercise added from an earlier session, as planned sets when
/// the session is still being prepared.
pub(crate) fn prefilled_sets(
    category: u16,
    name: Option<u16>,
    last: &LastTime,
    preparing: bool,
) -> Vec<SessionSet> {
    last.sets
        .iter()
        .map(|set| {
            let duration = carried_duration(category, name, set.reps, set.duration_secs, false);
            SessionSet {
                reps: set.reps,
                weight_kg: set.weight_kg,
                duration_secs: duration,
                planned_reps: set.reps.filter(|_| preparing),
                planned_weight_kg: set.weight_kg.filter(|_| preparing),
                planned_duration_secs: duration.filter(|_| preparing),
                ..SessionSet::default()
            }
        })
        .collect()
}

/// A copy of a session to start from: every set as a planned set, none done,
/// and nothing of the recording it came from.
pub(crate) fn prepared_from(source: &StrengthSession, id: String, now: i64) -> StrengthSession {
    let exercises = source
        .exercises
        .iter()
        .map(|exercise| SessionExercise {
            sets: exercise
                .sets
                .iter()
                .map(|set| {
                    let reps = set.reps.or(set.planned_reps);
                    let weight = set.weight_kg.or(set.planned_weight_kg);
                    let duration = carried_duration(
                        exercise.exercise_category,
                        exercise.exercise_name,
                        reps,
                        set.duration_secs.or(set.planned_duration_secs),
                        set.planned_duration_secs.is_some(),
                    );
                    SessionSet {
                        reps,
                        weight_kg: weight,
                        duration_secs: duration,
                        side: set.side.clone(),
                        warm_up: set.warm_up,
                        planned_reps: reps,
                        planned_weight_kg: weight,
                        planned_duration_secs: duration,
                        done: false,
                        done_at: None,
                        from_watch_file: false,
                    }
                })
                .collect(),
            ..exercise.clone()
        })
        .collect();
    let mut session = StrengthSession {
        id,
        kind: SessionKind::Live,
        name: None,
        activity_key: None,
        intervals_id: None,
        started_at: None,
        ended_at: None,
        last_used_at: None,
        created_at: now,
        exercises,
        groups: source.groups.clone(),
        rests: Vec::new(),
        current_exercise: None,
        current_set: None,
        rest_started_at: None,
        rest_target_secs: None,
        paired_event_id: None,
        line_id: None,
        heart_rate: Vec::new(),
        notes: Vec::new(),
    };
    session.settle_position();
    session
}
