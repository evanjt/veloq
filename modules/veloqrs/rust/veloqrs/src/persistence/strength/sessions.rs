//! Strength sessions recorded on the phone, and the workouts the athlete saved.
//!
//! A session recorded here has no other source until its upload lands, and the
//! side and groups on it never reach intervals.icu. So its tables are the
//! athlete's own (`persistence::tables`): a backup carries them and a
//! derived-data clear leaves them.
//!
//! `exercise_sets` is where every strength screen reads, and it holds sets as
//! a FIT file gave them. A finished session writes its done working sets there
//! under the key of the ride its recording made, so the screens see them at
//! once, and that key is the session's claim on them: a FIT import for a
//! claimed key stores nothing, and a clear leaves the rows.

use crate::persistence::sql::{column_names, question_marks};
use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};
use std::collections::HashMap;

use crate::fit::FitExerciseSet;
use crate::persistence::PersistentEngine;
use crate::persistence::climb_bests::in_connection_write_txn;
use crate::persistence::strength::{FitOutcome, write_fit_outcome};
use crate::strength::weight::WeightUnit;

/// The tables a session lives in, parent first, as a record backup carries them.
pub(crate) const SESSION_TABLES: &[&str] = &[
    "strength_sessions",
    "strength_session_exercises",
    "strength_session_sets",
    "strength_session_groups",
    "strength_session_rests",
    "strength_watch_press",
    "strength_session_heart_rate",
];

/// The journal of watch presses, which a save of a session never rewrites: the
/// watch may press after the phone saves.
pub(crate) const PRESS_TABLE: &str = "strength_watch_press";

/// The table of heart rate readings, which a save of a session never rewrites.
pub(crate) const HEART_RATE_TABLE: &str = "strength_session_heart_rate";

/// The session and the `(at, bpm)` readings of a packed heart rate row, or
/// `None` when the row's arrays are missing, differ in length or hold a
/// non-integer.
pub(crate) fn packed_heart_rate_readings(
    row: &crate::persistence::record_backup::RecordRow,
) -> Option<(&str, Vec<(i64, i64)>)> {
    let session_id = row.values.get("session_id")?.as_str()?;
    let first = row.values.get("first_at")?.as_i64()?;
    let offsets = row.values.get("offsets")?.as_array()?;
    let bpm = row.values.get("bpm")?.as_array()?;
    if offsets.len() != bpm.len() {
        return None;
    }
    let readings = offsets
        .iter()
        .zip(bpm)
        .map(|(offset, bpm)| Some((first.checked_add(offset.as_i64()?)?, bpm.as_i64()?)))
        .collect::<Option<Vec<_>>>()?;
    Some((session_id, readings))
}

/// What a session row stands for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SessionKind {
    /// The session in progress.
    Live,
    /// A recording the athlete finished and saved.
    Finished,
    /// A named workout that starting copies into a live session.
    Saved,
    /// A saved workout the athlete deleted. Its rows stay so the phone can
    /// list and recover it, and no reader of saved workouts sees it.
    Removed,
    /// A lift discarded on the phone while a watch followed it, kept so a set
    /// the watch still sends has a lift to be held against. No reader of lifts
    /// sees it.
    Dropped,
}

impl SessionKind {
    pub fn as_str(self) -> &'static str {
        match self {
            SessionKind::Live => "live",
            SessionKind::Finished => "finished",
            SessionKind::Saved => "saved",
            SessionKind::Removed => "removed",
            SessionKind::Dropped => "dropped",
        }
    }

    fn parse(text: &str) -> Option<SessionKind> {
        match text {
            "live" => Some(SessionKind::Live),
            "finished" => Some(SessionKind::Finished),
            "saved" => Some(SessionKind::Saved),
            "removed" => Some(SessionKind::Removed),
            "dropped" => Some(SessionKind::Dropped),
            _ => None,
        }
    }
}

/// One set of an exercise. The planned values are what the athlete set before
/// the session and the others are what was done.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct SessionSet {
    pub reps: Option<u32>,
    pub weight_kg: Option<f64>,
    pub duration_secs: Option<f64>,
    /// Which side of a one-sided exercise. Kept here only: the FIT set message
    /// has no field for it.
    pub side: Option<String>,
    pub warm_up: bool,
    pub planned_reps: Option<u32>,
    pub planned_weight_kg: Option<f64>,
    pub planned_duration_secs: Option<f64>,
    pub done: bool,
    pub done_at: Option<i64>,
    /// The set was done on the watch and the phone never heard it, so its time
    /// came from the file the watch saved. Its reps and weight are the plan's.
    pub from_watch_file: bool,
}

/// An exercise of a session: the FIT profile's category and name pair, the
/// group it is done with and the rest planned after it.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct SessionExercise {
    pub exercise_category: u16,
    pub exercise_name: Option<u16>,
    pub group_no: Option<u32>,
    pub rest_secs: Option<u32>,
    pub sets: Vec<SessionSet>,
}

/// The rest planned after a group of exercises.
#[derive(Debug, Clone, PartialEq)]
pub struct SessionGroup {
    pub group_no: u32,
    pub rest_secs: Option<u32>,
}

/// A rest period as it happened.
#[derive(Debug, Clone, PartialEq)]
pub struct SessionRest {
    pub started_at: Option<i64>,
    pub duration_secs: Option<f64>,
}

/// One heart rate reading taken while the session was live.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SessionHeartRate {
    /// Unix seconds.
    pub at: i64,
    pub bpm: u8,
}

/// How long after it was taken a reading still counts as the live one.
pub const LIVE_HEART_RATE_WINDOW_SECS: i64 = 15;

/// How far back the live header's trace reaches.
pub const HEART_RATE_TRACE_WINDOW_SECS: i64 = 300;

/// The most points the live header's trace holds.
pub const HEART_RATE_TRACE_POINTS: usize = 30;

/// The lowest and highest reading a sensor can report as a heart rate. A
/// strap that has lost contact reports 0, which is no reading.
pub const HEART_RATE_RANGE: std::ops::RangeInclusive<u32> = 20..=250;

/// A session with everything it holds. Exercises and sets are stored in the
/// order they sit in these vectors.
#[derive(Debug, Clone, PartialEq)]
pub struct StrengthSession {
    pub id: String,
    pub kind: SessionKind,
    pub name: Option<String>,
    /// The key the ride this session recorded is stored under, which its
    /// sets in `exercise_sets` are written to.
    pub activity_key: Option<String>,
    /// The id intervals.icu gave that ride once the upload landed.
    pub intervals_id: Option<String>,
    pub started_at: Option<i64>,
    pub ended_at: Option<i64>,
    pub last_used_at: Option<i64>,
    pub created_at: i64,
    pub exercises: Vec<SessionExercise>,
    pub groups: Vec<SessionGroup>,
    pub rests: Vec<SessionRest>,
    /// The exercise and set a live session is at, by index. Empty for a
    /// session that is not live and for one with no set left to do.
    pub current_exercise: Option<u32>,
    pub current_set: Option<u32>,
    /// When the rest in progress began, if one is.
    pub rest_started_at: Option<i64>,
    /// How long that rest runs, in seconds, apart from the planned rest of its
    /// exercise. Empty when no tick set it: the planned rest then stands.
    pub rest_target_secs: Option<u32>,
    /// The planned workout's event a session was started from, which the finish
    /// copies into the recording it writes. Empty when the session was not
    /// started from a plan.
    pub paired_event_id: Option<i64>,
    /// The week plan line a session was started from, which the finish joins
    /// the written activity to. Empty when the session was not started from a
    /// line.
    pub line_id: Option<String>,
    /// The heart rate readings, oldest first, read from their own table:
    /// they are appended one at a time through
    /// [`PersistentEngine::record_live_heart_rate`] and a save of the session
    /// leaves them as they are.
    pub heart_rate: Vec<SessionHeartRate>,
    /// The lines of the plan this session was started from that are not
    /// exercises, as the plan wrote them.
    pub notes: Vec<String>,
}

impl StrengthSession {
    /// The readings that belong to the workout: all of them, or those up to
    /// its end. A workout ended at its last tick holds later ones.
    fn readings(&self) -> impl Iterator<Item = &SessionHeartRate> {
        self.heart_rate
            .iter()
            .filter(|r| self.ended_at.is_none_or(|end| r.at <= end))
    }

    /// The newest reading when it was taken no more than
    /// [`LIVE_HEART_RATE_WINDOW_SECS`] before `now`; empty when the newest is
    /// older, or the session has none. Strap and watch readings share one
    /// table, so this is whichever sent last.
    pub fn fresh_heart_rate(&self, now: i64) -> Option<SessionHeartRate> {
        self.heart_rate
            .iter()
            .max_by_key(|r| r.at)
            .copied()
            .filter(|r| now - r.at <= LIVE_HEART_RATE_WINDOW_SECS)
    }

    /// The readings of the last [`HEART_RATE_TRACE_WINDOW_SECS`] before `now`, oldest first, as
    /// the mean of each of at most [`HEART_RATE_TRACE_POINTS`] equal runs.
    pub fn heart_rate_trace(&self, now: i64) -> Vec<u32> {
        let mut recent: Vec<&SessionHeartRate> = self
            .heart_rate
            .iter()
            .filter(|r| r.at <= now && now - r.at <= HEART_RATE_TRACE_WINDOW_SECS)
            .collect();
        recent.sort_by_key(|r| r.at);
        let points = recent.len().min(HEART_RATE_TRACE_POINTS);
        (0..points)
            .map(|i| {
                let run = &recent[i * recent.len() / points..(i + 1) * recent.len() / points];
                let sum: u32 = run.iter().map(|r| u32::from(r.bpm)).sum();
                (f64::from(sum) / run.len() as f64).round() as u32
            })
            .collect()
    }

    /// The mean of the readings, rounded to a whole beat; empty with none.
    pub fn average_heart_rate(&self) -> Option<u8> {
        let (sum, count) = self.readings().fold((0u64, 0u64), |(sum, count), r| {
            (sum + u64::from(r.bpm), count + 1)
        });
        (count > 0).then(|| (sum as f64 / count as f64).round() as u8)
    }

    pub fn max_heart_rate(&self) -> Option<u8> {
        self.readings().map(|r| r.bpm).max()
    }

    /// The readings as the FIT writer takes them, by seconds after the
    /// session's start. Empty before the session has a start.
    pub fn fit_heart_rate(&self) -> Vec<crate::fit::strength::HeartRateSample> {
        let Some(start) = self.started_at else {
            return Vec::new();
        };
        self.readings()
            .map(|r| crate::fit::strength::HeartRateSample {
                offset_secs: u32::try_from((r.at - start).max(0)).unwrap_or(u32::MAX),
                bpm: r.bpm,
            })
            .collect()
    }

    /// When each done set began and how long it lasted, keyed by exercise and set position.
    /// A set ends at its tick. It begins when the rest before it ended, or at the session's
    /// start for the first, and never before the previous tick. A set whose rest was not
    /// timed has no length of its own, unless it was a timed set that carries one.
    pub(crate) fn set_timings(&self) -> HashMap<(usize, usize), (Option<i64>, Option<f64>)> {
        let session_start = self.started_at.unwrap_or(self.created_at);
        let mut ticked: Vec<(i64, usize, usize)> = Vec::new();
        for (e, exercise) in self.exercises.iter().enumerate() {
            for (i, set) in exercise.sets.iter().enumerate() {
                if let (true, Some(at)) = (set.done, set.done_at) {
                    ticked.push((at, e, i));
                }
            }
        }
        ticked.sort_by_key(|&(at, _, _)| at);
        let mut out = HashMap::new();
        let mut previous: Option<i64> = None;
        for &(tick, e, i) in &ticked {
            let set = &self.exercises[e].sets[i];
            let floor = previous.unwrap_or(session_start).min(tick);
            let rest_end = self
                .rests
                .iter()
                .filter_map(|r| Some(r.started_at? as f64 + r.duration_secs?))
                .map(|end| end.round() as i64)
                .filter(|&end| end >= floor && end <= tick)
                .max();
            let timing = if let Some(own) = set.duration_secs {
                (Some(tick - own.round() as i64), Some(own))
            } else if let Some(end) = rest_end {
                (Some(end), Some((tick - end) as f64))
            } else if previous.is_none() {
                (Some(floor), Some((tick - floor) as f64))
            } else {
                (Some(tick), None)
            };
            out.insert((e, i), timing);
            previous = Some(tick);
        }
        out
    }

    /// The session as the FIT writer takes it: done working sets (warm-ups stay in the
    /// session) and the rests between them in the order they happened, the readings, and
    /// the unit the athlete reads weights in.
    pub fn fit_session(&self, unit: WeightUnit) -> crate::fit::strength::StrengthSession {
        use crate::fit::strength::{SetKind, WrittenSet};
        let start = self.started_at.unwrap_or(self.created_at);
        let offset = |at: i64| u32::try_from((at - start).max(0)).unwrap_or(u32::MAX);
        let mut sets: Vec<WrittenSet> = Vec::new();
        let timings = self.set_timings();
        for (exercise_index, exercise) in self.exercises.iter().enumerate() {
            for (set_index, set) in exercise.sets.iter().enumerate() {
                if !set.done || set.warm_up {
                    continue;
                }
                let (start_at, timed) = timings
                    .get(&(exercise_index, set_index))
                    .copied()
                    .unwrap_or((None, None));
                let duration = timed.unwrap_or(0.0);
                sets.push(WrittenSet {
                    kind: if set.warm_up {
                        SetKind::WarmUp
                    } else {
                        SetKind::Active
                    },
                    category: Some(exercise.exercise_category),
                    name: exercise.exercise_name,
                    repetitions: set.reps.and_then(|r| u16::try_from(r).ok()),
                    weight_kg: set.weight_kg,
                    start_offset_secs: start_at.map_or(0, offset),
                    duration_secs: duration,
                    side: crate::fit::strength::SetSide::from_stored(set.side.as_deref()),
                });
            }
        }
        for rest in &self.rests {
            if let (Some(at), Some(duration)) = (rest.started_at, rest.duration_secs) {
                sets.push(WrittenSet {
                    kind: SetKind::Rest,
                    category: None,
                    name: None,
                    repetitions: None,
                    weight_kg: None,
                    start_offset_secs: offset(at),
                    duration_secs: duration,
                    side: None,
                });
            }
        }
        sets.sort_by_key(|s| s.start_offset_secs);
        crate::fit::strength::StrengthSession {
            start_unix: start,
            sets,
            heart_rate: self.fit_heart_rate(),
            weight_unit: unit,
        }
    }
}

/// The sets a finished session puts in the library: the done working sets, in
/// the order they sit. Warm-ups and rests stay in the session tables; the
/// strength screens count working sets.
pub(crate) fn projected_sets(session: &StrengthSession) -> Vec<FitExerciseSet> {
    let mut order = 0u32;
    let mut sets = Vec::new();
    let timings = session.set_timings();
    for (exercise_index, exercise) in session.exercises.iter().enumerate() {
        for (set_index, set) in exercise.sets.iter().enumerate() {
            if !set.done || set.warm_up {
                continue;
            }
            let (start, duration) = timings
                .get(&(exercise_index, set_index))
                .copied()
                .unwrap_or((set.done_at, set.duration_secs));
            sets.push(FitExerciseSet {
                set_order: order,
                exercise_category: exercise.exercise_category,
                exercise_name: exercise.exercise_name,
                set_type: 0,
                repetitions: set.reps.and_then(|r| u16::try_from(r).ok()),
                weight_kg: set.weight_kg,
                duration_secs: duration,
                start_time: start,
                corrected_from: None,
                side: crate::fit::SetSide::from_stored(set.side.as_deref()),
            });
            order += 1;
        }
    }
    sets
}

/// One correction to a lift finished on the phone. A set is named by its
/// order among the lift's done working sets, which is the order the library
/// rows carry.
#[derive(Debug, Clone, PartialEq)]
pub enum RecordedSetEdit {
    /// The reps, weight in kilograms and side of one set, and its time in
    /// seconds when it has one to correct: `None` leaves the time as it is.
    Values {
        set_order: u32,
        reps: Option<u32>,
        weight_kg: Option<f64>,
        duration_secs: Option<f64>,
        side: Option<String>,
    },
    /// The exercise of the given sets. Every working set of an exercise
    /// changes the exercise itself; some of them move to an exercise of their
    /// own, placed after the one they left.
    Exercise {
        set_orders: Vec<u32>,
        category: u16,
        name: Option<u16>,
    },
    Remove {
        set_order: u32,
    },
    /// A done copy of the set `after`, placed below it.
    Add {
        after: u32,
    },
}

/// Why a correction of a finished lift was not made. Nothing changes in any case.
#[derive(Debug)]
pub enum RecordedEditError {
    /// No lift finished on the phone holds the key.
    NotRecorded,
    /// The lift has no working set with this order.
    UnknownSet(u32),
    /// A reps count of zero, or a weight that is negative or not finite.
    InvalidValue,
    /// The set is the lift's last working set.
    LastSet,
    /// The lift's file could not be written.
    Io(String),
    Sql(rusqlite::Error),
}

impl std::fmt::Display for RecordedEditError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotRecorded => write!(f, "no lift recorded on the phone holds this activity"),
            Self::UnknownSet(order) => write!(f, "the lift has no set {order}"),
            Self::InvalidValue => write!(f, "that value cannot be recorded"),
            Self::LastSet => write!(f, "a lift keeps at least one set"),
            Self::Io(message) => write!(f, "{message}"),
            Self::Sql(error) => write!(f, "{error}"),
        }
    }
}

impl std::error::Error for RecordedEditError {}

impl From<rusqlite::Error> for RecordedEditError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Sql(error)
    }
}

/// Where each done working set sits, by exercise and set index, in the order
/// [`projected_sets`] numbers them.
fn working_positions(session: &StrengthSession) -> Vec<(usize, usize)> {
    session
        .exercises
        .iter()
        .enumerate()
        .flat_map(|(e, exercise)| {
            exercise
                .sets
                .iter()
                .enumerate()
                .filter(|(_, set)| set.done && !set.warm_up)
                .map(move |(i, _)| (e, i))
        })
        .collect()
}

/// The side of each done working set, in the order the library numbers them.
pub(crate) fn working_sides(session: &StrengthSession) -> Vec<Option<String>> {
    working_positions(session)
        .into_iter()
        .map(|(e, i)| session.exercises[e].sets[i].side.clone())
        .collect()
}

/// Note that the athlete corrected the sets of a finished lift.
pub(crate) fn mark_sets_corrected(conn: &Connection, id: &str) -> SqlResult<()> {
    conn.execute(
        "UPDATE strength_sessions SET sets_corrected = 1 WHERE id = ?1",
        [id],
    )?;
    Ok(())
}

/// Make one correction to a finished session, or refuse it and change nothing.
pub(crate) fn apply_recorded_edit(
    session: &mut StrengthSession,
    edit: &RecordedSetEdit,
) -> Result<(), RecordedEditError> {
    let working = working_positions(session);
    let at = |order: u32| {
        working
            .get(order as usize)
            .copied()
            .ok_or(RecordedEditError::UnknownSet(order))
    };
    match edit {
        RecordedSetEdit::Values {
            set_order,
            reps,
            weight_kg,
            duration_secs,
            side,
        } => {
            let (e, i) = at(*set_order)?;
            if reps.is_some_and(|r| r == 0)
                || weight_kg.is_some_and(|w| !StrengthSession::recordable_measure(&w))
                || duration_secs.is_some_and(|d| !StrengthSession::recordable_measure(&d))
            {
                return Err(RecordedEditError::InvalidValue);
            }
            let set = &mut session.exercises[e].sets[i];
            set.reps = *reps;
            set.weight_kg = *weight_kg;
            if duration_secs.is_some() {
                set.duration_secs = *duration_secs;
            }
            set.side.clone_from(side);
        }
        RecordedSetEdit::Remove { set_order } => {
            let (e, i) = at(*set_order)?;
            if working.len() == 1 {
                return Err(RecordedEditError::LastSet);
            }
            session.exercises[e].sets.remove(i);
            if session.exercises[e].sets.is_empty() {
                remove_exercise_at(session, e);
            }
        }
        RecordedSetEdit::Add { after } => {
            let (e, i) = at(*after)?;
            let copy = session.exercises[e].sets[i].clone();
            session.exercises[e].sets.insert(i + 1, copy);
        }
        RecordedSetEdit::Exercise {
            set_orders,
            category,
            name,
        } => {
            let mut chosen = set_orders
                .iter()
                .map(|&order| at(order))
                .collect::<Result<Vec<_>, _>>()?;
            chosen.sort_unstable();
            chosen.dedup();
            let exercises: std::collections::BTreeSet<usize> =
                chosen.iter().map(|&(e, _)| e).collect();
            // From the last exercise back, so a split leaves the earlier indexes where they were.
            for &e in exercises.iter().rev() {
                let exercise = &session.exercises[e];
                if (exercise.exercise_category, exercise.exercise_name) == (*category, *name) {
                    continue;
                }
                let picked: Vec<usize> = chosen
                    .iter()
                    .filter(|&&(at, _)| at == e)
                    .map(|&(_, i)| i)
                    .collect();
                let whole = working.iter().filter(|&&(at, _)| at == e).count() == picked.len();
                if whole {
                    let exercise = &mut session.exercises[e];
                    exercise.exercise_category = *category;
                    exercise.exercise_name = *name;
                    continue;
                }
                let mut moved: Vec<SessionSet> = picked
                    .iter()
                    .rev()
                    .map(|&i| session.exercises[e].sets.remove(i))
                    .collect();
                moved.reverse();
                let left = &session.exercises[e];
                let split = SessionExercise {
                    exercise_category: *category,
                    exercise_name: *name,
                    group_no: left.group_no,
                    rest_secs: left.rest_secs,
                    sets: moved,
                };
                session.exercises.insert(e + 1, split);
            }
        }
    }
    Ok(())
}

/// Take out an exercise left with no set, ending a group it leaves alone.
fn remove_exercise_at(session: &mut StrengthSession, e: usize) {
    let removed = session.exercises.remove(e);
    if let Some(group) = removed.group_no {
        crate::strength::live_edit::dissolve_group_if_alone(
            &mut session.exercises,
            &mut session.groups,
            group,
        );
    }
}

/// The file of the recording a finished session made, resolved under the
/// documents directory `files_root`, or `None` when no recording row is left.
fn recording_fit_path(
    conn: &Connection,
    session: &StrengthSession,
    files_root: &std::path::Path,
) -> SqlResult<Option<std::path::PathBuf>> {
    let Some(key) = session.activity_key.as_deref() else {
        return Ok(None);
    };
    let recording = crate::persistence::recordings::recording_id_of(key).unwrap_or("");
    let stored: Option<String> = conn
        .query_row(
            "SELECT fit_path FROM recordings
             WHERE kind = 'fit' AND fit_path <> ''
               AND (id = ?1 OR engine_activity_id = ?2 OR engine_activity_id = ?3)
             ORDER BY id = ?1 DESC LIMIT 1",
            params![recording, key, session.intervals_id],
            |row| row.get(0),
        )
        .optional()?;
    Ok(stored.and_then(|stored| {
        crate::net::upload_recording::recording_file_under(Some(files_root.to_path_buf()), &stored)
    }))
}

/// A file intervals.icu holds for a lift recorded on the phone that a
/// correction has since changed: the file to send in its place and the count
/// it answers, which [`PersistentEngine::settle_strength_file_replacement`] takes.
#[derive(Debug, Clone, PartialEq)]
pub struct OwedFileReplacement {
    pub session_id: String,
    pub intervals_id: String,
    pub revision: i64,
    pub fit: Vec<u8>,
}

/// The finished session [`claims`] answers for, the one holding `key` as its
/// ride's key first.
pub(crate) fn finished_session_claiming(
    conn: &Connection,
    key: &str,
) -> SqlResult<Option<StrengthSession>> {
    let id: Option<String> = conn
        .query_row(
            "SELECT id FROM strength_sessions
             WHERE kind = 'finished' AND (activity_key = ?1 OR intervals_id = ?1)
             ORDER BY activity_key = ?1 DESC LIMIT 1",
            params![key],
            |row| row.get(0),
        )
        .optional()?;
    id.map_or(Ok(None), |id| read_session(conn, &id))
}

/// The row the finished session `session_id` is held under, when the library
/// stores that row and the file's span, from `start` for `len` seconds, overlaps
/// the session's own: where a watch's file naming the session belongs. A file
/// that names the session but ran apart from it is another workout. A read that
/// stores nothing asks the same question the store does.
pub(crate) fn row_of_finished_session_on(
    conn: &Connection,
    session_id: &str,
    start: i64,
    len: i64,
) -> SqlResult<Option<String>> {
    conn.query_row(
        "SELECT s.activity_key FROM strength_sessions s
         WHERE s.id = ?1 AND s.kind = 'finished' AND s.activity_key IS NOT NULL
           AND (EXISTS (SELECT 1 FROM activity_bodies b WHERE b.activity_id = s.activity_key)
                OR EXISTS (SELECT 1 FROM activities a WHERE a.id = s.activity_key))
           AND COALESCE(s.started_at, s.created_at) <= ?2 + ?3
           AND COALESCE(s.ended_at, s.started_at, s.created_at) >= ?2",
        params![session_id, start, len.max(0)],
        |row| row.get(0),
    )
    .optional()
}

/// Whether a finished session holds `key` as its ride's key or as the id the
/// upload gave it.
pub(crate) fn claims(conn: &Connection, key: &str) -> SqlResult<bool> {
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM strength_sessions
                       WHERE kind = 'finished'
                         AND (activity_key = ?1 OR intervals_id = ?1))",
        params![key],
        |row| row.get(0),
    )
}

fn write_session(conn: &Connection, session: &StrengthSession) -> SqlResult<()> {
    let id = session.id.as_str();
    for table in SESSION_TABLES[1..]
        .iter()
        .filter(|table| **table != HEART_RATE_TABLE && **table != PRESS_TABLE)
    {
        conn.execute(&format!("DELETE FROM {table} WHERE session_id = ?1"), [id])?;
    }
    // An upsert rather than a replace, so a column the session does not carry,
    // such as a replacement its file owes, survives a save.
    conn.execute(
        "INSERT INTO strength_sessions
         (id, kind, name, activity_key, intervals_id, started_at, ended_at,
          last_used_at, created_at, current_exercise, current_set, rest_started_at, notes,
          rest_target_secs, paired_event_id, line_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
          kind = excluded.kind, name = excluded.name, activity_key = excluded.activity_key,
          intervals_id = excluded.intervals_id, started_at = excluded.started_at,
          ended_at = excluded.ended_at, last_used_at = excluded.last_used_at,
          created_at = excluded.created_at, current_exercise = excluded.current_exercise,
          current_set = excluded.current_set, rest_started_at = excluded.rest_started_at,
          notes = excluded.notes, rest_target_secs = excluded.rest_target_secs,
          paired_event_id = excluded.paired_event_id, line_id = excluded.line_id",
        params![
            id,
            session.kind.as_str(),
            session.name,
            session.activity_key,
            session.intervals_id,
            session.started_at,
            session.ended_at,
            session.last_used_at,
            session.created_at,
            session.current_exercise,
            session.current_set,
            session.rest_started_at,
            (!session.notes.is_empty()).then(|| session.notes.join("\n")),
            session.rest_target_secs,
            session.paired_event_id,
            session.line_id,
        ],
    )?;
    let mut exercise_stmt = conn.prepare(
        "INSERT INTO strength_session_exercises
         (session_id, position, exercise_category, exercise_name, group_no, rest_secs)
         VALUES (?, ?, ?, ?, ?, ?)",
    )?;
    let mut set_stmt = conn.prepare(
        "INSERT INTO strength_session_sets
         (session_id, exercise_position, set_index, reps, weight_kg, duration_secs, side,
          warm_up, planned_reps, planned_weight_kg, planned_duration_secs, done, done_at,
          from_watch_file)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )?;
    for (position, exercise) in session.exercises.iter().enumerate() {
        exercise_stmt.execute(params![
            id,
            position as i64,
            exercise.exercise_category,
            exercise.exercise_name,
            exercise.group_no,
            exercise.rest_secs,
        ])?;
        for (index, set) in exercise.sets.iter().enumerate() {
            set_stmt.execute(params![
                id,
                position as i64,
                index as i64,
                set.reps,
                set.weight_kg,
                set.duration_secs,
                set.side,
                set.warm_up,
                set.planned_reps,
                set.planned_weight_kg,
                set.planned_duration_secs,
                set.done,
                set.done_at,
                set.from_watch_file,
            ])?;
        }
    }
    let mut group_stmt = conn.prepare(
        "INSERT OR REPLACE INTO strength_session_groups (session_id, group_no, rest_secs)
         VALUES (?, ?, ?)",
    )?;
    for group in &session.groups {
        group_stmt.execute(params![id, group.group_no, group.rest_secs])?;
    }
    let mut rest_stmt = conn.prepare(
        "INSERT INTO strength_session_rests (session_id, seq, started_at, duration_secs)
         VALUES (?, ?, ?, ?)",
    )?;
    for (seq, rest) in session.rests.iter().enumerate() {
        rest_stmt.execute(params![id, seq as i64, rest.started_at, rest.duration_secs])?;
    }
    Ok(())
}

/// What saving an ended lift reads of its session beyond what the session carries. A save of the
/// session leaves these columns as they are.
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct SettleState {
    /// The intervals.icu account the lift was started under.
    pub(crate) account_id: Option<String>,
    /// The name typed in the lift's review.
    pub(crate) draft_name: Option<String>,
    /// The lift was ended by a stop, on the phone or the watch, rather than by silence.
    pub(crate) end_proved: bool,
}

/// The [`SettleState`] of `id`, the default for an id nothing holds.
pub(crate) fn settle_state(conn: &Connection, id: &str) -> SqlResult<SettleState> {
    Ok(conn
        .query_row(
            "SELECT account_id, draft_name, end_proved FROM strength_sessions WHERE id = ?1",
            [id],
            |row| {
                Ok(SettleState {
                    account_id: row.get(0)?,
                    draft_name: row.get(1)?,
                    end_proved: row.get(2)?,
                })
            },
        )
        .optional()?
        .unwrap_or_default())
}

/// Keep the account `id` was started under.
pub(crate) fn stamp_account(conn: &Connection, id: &str, account: Option<&str>) -> SqlResult<()> {
    conn.execute(
        "UPDATE strength_sessions SET account_id = ?2 WHERE id = ?1",
        params![id, account],
    )?;
    Ok(())
}

/// Keep the recording of `id` whose file a save could not write, or with `None` that none is
/// owed.
pub(crate) fn owe_file(conn: &Connection, id: &str, recording: Option<&str>) -> SqlResult<()> {
    conn.execute(
        "UPDATE strength_sessions SET unwritten_recording = ?2 WHERE id = ?1",
        params![id, recording],
    )?;
    Ok(())
}

/// Keep whether `id` was ended by a stop.
pub(crate) fn mark_end_proved(conn: &Connection, id: &str, proved: bool) -> SqlResult<()> {
    conn.execute(
        "UPDATE strength_sessions SET end_proved = ?2 WHERE id = ?1",
        params![id, proved],
    )?;
    Ok(())
}

/// Keep the name typed in the review of the live lift `id`, or forget it with `None`. Answers
/// whether `id` is the live lift.
pub(crate) fn keep_draft_name(conn: &Connection, id: &str, name: Option<&str>) -> SqlResult<bool> {
    let name = name.map(str::trim).filter(|name| !name.is_empty());
    Ok(conn.execute(
        "UPDATE strength_sessions SET draft_name = ?2 WHERE id = ?1 AND kind = 'live'",
        params![id, name],
    )? > 0)
}

pub(crate) fn read_session(conn: &Connection, id: &str) -> SqlResult<Option<StrengthSession>> {
    let head = conn
        .query_row(
            "SELECT kind, name, activity_key, intervals_id, started_at, ended_at,
                    last_used_at, created_at, current_exercise, current_set,
                    rest_started_at, notes, rest_target_secs, paired_event_id, line_id
             FROM strength_sessions WHERE id = ?1",
            [id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, Option<String>>(1)?,
                    row.get::<_, Option<String>>(2)?,
                    row.get::<_, Option<String>>(3)?,
                    row.get::<_, Option<i64>>(4)?,
                    row.get::<_, Option<i64>>(5)?,
                    row.get::<_, Option<i64>>(6)?,
                    row.get::<_, i64>(7)?,
                    row.get::<_, Option<u32>>(8)?,
                    row.get::<_, Option<u32>>(9)?,
                    row.get::<_, Option<i64>>(10)?,
                    row.get::<_, Option<String>>(11)?,
                    row.get::<_, Option<u32>>(12)?,
                    row.get::<_, Option<i64>>(13)?,
                    row.get::<_, Option<String>>(14)?,
                ))
            },
        )
        .optional()?;
    let Some((
        kind,
        name,
        activity_key,
        intervals_id,
        started_at,
        ended_at,
        last_used_at,
        created_at,
        current_exercise,
        current_set,
        rest_started_at,
        notes,
        rest_target_secs,
        paired_event_id,
        line_id,
    )) = head
    else {
        return Ok(None);
    };
    let kind = SessionKind::parse(&kind).ok_or_else(|| {
        rusqlite::Error::FromSqlConversionFailure(
            0,
            rusqlite::types::Type::Text,
            format!("unknown session kind {kind:?}").into(),
        )
    })?;

    let mut exercises: Vec<SessionExercise> = conn
        .prepare(
            "SELECT exercise_category, exercise_name, group_no, rest_secs
             FROM strength_session_exercises WHERE session_id = ?1 ORDER BY position",
        )?
        .query_map([id], |row| {
            Ok(SessionExercise {
                exercise_category: row.get(0)?,
                exercise_name: row.get(1)?,
                group_no: row.get(2)?,
                rest_secs: row.get(3)?,
                sets: Vec::new(),
            })
        })?
        .collect::<SqlResult<_>>()?;
    let mut set_stmt = conn.prepare(
        "SELECT exercise_position, reps, weight_kg, duration_secs, side, warm_up,
                planned_reps, planned_weight_kg, planned_duration_secs, done, done_at,
                from_watch_file
         FROM strength_session_sets WHERE session_id = ?1
         ORDER BY exercise_position, set_index",
    )?;
    let sets = set_stmt.query_map([id], |row| {
        Ok((
            row.get::<_, i64>(0)? as usize,
            SessionSet {
                reps: row.get(1)?,
                weight_kg: row.get(2)?,
                duration_secs: row.get(3)?,
                side: row.get(4)?,
                warm_up: row.get(5)?,
                planned_reps: row.get(6)?,
                planned_weight_kg: row.get(7)?,
                planned_duration_secs: row.get(8)?,
                done: row.get(9)?,
                done_at: row.get(10)?,
                from_watch_file: row.get(11)?,
            },
        ))
    })?;
    for set in sets {
        let (position, set) = set?;
        if let Some(exercise) = exercises.get_mut(position) {
            exercise.sets.push(set);
        }
    }
    let groups = conn
        .prepare(
            "SELECT group_no, rest_secs FROM strength_session_groups
             WHERE session_id = ?1 ORDER BY group_no",
        )?
        .query_map([id], |row| {
            Ok(SessionGroup {
                group_no: row.get(0)?,
                rest_secs: row.get(1)?,
            })
        })?
        .collect::<SqlResult<_>>()?;
    let rests = conn
        .prepare(
            "SELECT started_at, duration_secs FROM strength_session_rests
             WHERE session_id = ?1 ORDER BY seq",
        )?
        .query_map([id], |row| {
            Ok(SessionRest {
                started_at: row.get(0)?,
                duration_secs: row.get(1)?,
            })
        })?
        .collect::<SqlResult<_>>()?;

    let heart_rate = conn
        .prepare(
            "SELECT at, bpm FROM strength_session_heart_rate
             WHERE session_id = ?1 ORDER BY at",
        )?
        .query_map([id], |row| {
            Ok(SessionHeartRate {
                at: row.get(0)?,
                bpm: row.get(1)?,
            })
        })?
        .collect::<SqlResult<_>>()?;

    Ok(Some(StrengthSession {
        id: id.to_string(),
        kind,
        name,
        activity_key,
        intervals_id,
        started_at,
        ended_at,
        last_used_at,
        created_at,
        exercises,
        groups,
        rests,
        current_exercise,
        current_set,
        rest_started_at,
        rest_target_secs,
        paired_event_id,
        line_id,
        heart_rate,
        notes: notes
            .map(|text| text.lines().map(str::to_string).collect())
            .unwrap_or_default(),
    }))
}

/// Delete every finished session held under `key`, with the rows it owns. The
/// session tables name no activity by a foreign key, so the removal of an
/// activity that left the server reaches them here and nowhere else.
pub(in crate::persistence) fn erase_finished_sessions_under(
    conn: &Connection,
    key: &str,
) -> SqlResult<()> {
    let ids: Vec<String> = conn
        .prepare("SELECT id FROM strength_sessions WHERE kind = 'finished' AND activity_key = ?1")?
        .query_map([key], |row| row.get(0))?
        .collect::<SqlResult<_>>()?;
    for id in ids {
        for table in &SESSION_TABLES[1..] {
            conn.execute(&format!("DELETE FROM {table} WHERE session_id = ?1"), [&id])?;
        }
        conn.execute("DELETE FROM strength_sessions WHERE id = ?1", [&id])?;
    }
    Ok(())
}

/// Replace the library's sets under `key` with the session's done working
/// sets, and settle the FIT verdict so no download is owed for the key.
fn project(engine: &PersistentEngine, key: &str, session: &StrengthSession) -> SqlResult<()> {
    let sets = projected_sets(session);
    if sets.is_empty() {
        return crate::persistence::strength::delete_exercise_sets(&engine.db, key);
    }
    crate::persistence::strength::delete_set_rows(&engine.db, key)?;
    engine.write_exercise_sets(key, &sets, crate::persistence::source_kind::Origin::PHONE)?;
    write_fit_outcome(&engine.db, key, FitOutcome::Parsed)
}

/// Put a file back as it was: its old bytes, or gone when it had none.
pub(crate) fn restore_file(path: &std::path::Path, before: Option<&[u8]>) {
    let restored = match before {
        Some(bytes) => std::fs::write(path, bytes),
        None => std::fs::remove_file(path),
    };
    if let Err(error) = restored
        && error.kind() != std::io::ErrorKind::NotFound
    {
        log::warn!(
            "veloqrs: [strength] could not restore {}: {error}",
            path.display()
        );
    }
}

/// The unit the athlete reads and enters weight in, read on any connection.
pub(crate) fn athlete_weight_unit_on(
    conn: &Connection,
) -> SqlResult<crate::strength::weight::WeightUnit> {
    let system = crate::persistence::settings::unit_system_on(conn);
    Ok(crate::strength::weight::WeightUnit::for_system(Some(
        system,
    )))
}

/// Whether the session's intervals.icu id is the one its own upload landed as,
/// so the file held there is the phone's and a correction owes it a
/// replacement.
fn owes_own_upload(conn: &Connection, session: &StrengthSession) -> SqlResult<bool> {
    match (
        session.activity_key.as_deref(),
        session.intervals_id.as_deref(),
    ) {
        (Some(key), Some(id)) => crate::persistence::ride_uploads::landed_as(conn, key, id),
        _ => Ok(false),
    }
}

/// Take `fit` as the phone's file for the ride `key`. A ride whose original is
/// the phone's takes it as the original, the earlier file set beside it. A ride
/// whose original came from another source keeps it, and the phone's file held
/// beside it is replaced. Nothing is done for a ride that keeps no original.
fn keep_phone_file(conn: &Connection, key: &str, fit: &[u8]) -> SqlResult<()> {
    use crate::persistence::{SourceKind, originals};
    let Some(kept) = originals::stored_original_of(conn, key)? else {
        return Ok(());
    };
    let now = chrono::Utc::now().timestamp();
    if kept.source == SourceKind::Phone.as_str() {
        originals::replace_original(conn, key, SourceKind::Phone, "fit", fit, now)?;
        if originals::original_of(conn, key)?.as_deref() != Some(fit) {
            return Err(rusqlite::Error::StatementChangedRows(0));
        }
    } else {
        conn.execute(
            "DELETE FROM ride_original_extras WHERE activity_id = ?1 AND source = ?2",
            params![key, SourceKind::Phone],
        )?;
        originals::set_aside(conn, key, SourceKind::Phone, "fit", fit, now)?;
    }
    Ok(())
}

/// The FIT file of the session stored under `id`, weights in the athlete's unit, read on any
/// connection.
pub(crate) fn strength_session_fit_on(conn: &Connection, id: &str) -> SqlResult<Option<Vec<u8>>> {
    let Some(session) = read_session(conn, id)? else {
        return Ok(None);
    };
    let unit = athlete_weight_unit_on(conn)?;
    Ok(Some(session.fit_session(unit).to_fit()))
}

impl PersistentEngine {
    /// Store a session, replacing the rows it had. A finished session with a
    /// ride key writes its done working sets to the library at once, under
    /// that key, in the same transaction.
    pub fn save_strength_session(&self, session: &StrengthSession) -> SqlResult<()> {
        in_connection_write_txn(&self.db, |_| {
            let before = read_session(&self.db, &session.id)?;
            write_session(&self.db, session)?;
            // A session that moved off a key, or stopped being finished, no
            // longer claims the sets it wrote there.
            if let Some(before) = before
                && before.kind == SessionKind::Finished
                && let Some(old) = before.activity_key.as_deref()
                && (session.kind != SessionKind::Finished
                    || session.activity_key.as_deref() != Some(old))
            {
                crate::persistence::strength::delete_exercise_sets(&self.db, old)?;
            }
            if session.kind == SessionKind::Finished
                && let Some(key) = session.activity_key.as_deref()
            {
                project(self, key, session)?;
            }
            Ok(())
        })
    }

    /// Write a changed finished session everywhere the phone keeps it: the
    /// recording's file under `files_root` when one is known and still held,
    /// the session and its library rows, and the kept phone original. `written`
    /// takes the file as it was, so a caller whose transaction fails can put
    /// it back. A failed write of the file changes nothing.
    pub(crate) fn rewrite_recorded_files(
        &self,
        session: &StrengthSession,
        files_root: Option<&std::path::Path>,
        written: &mut Option<(std::path::PathBuf, Option<Vec<u8>>)>,
    ) -> SqlResult<Result<(), RecordedEditError>> {
        let fit = session.fit_session(self.athlete_weight_unit()?).to_fit();
        if let Some(root) = files_root
            && let Some(path) = recording_fit_path(&self.db, session, root)?
        {
            let before = std::fs::read(&path).ok();
            if let Err(error) = crate::strength::recording::write_file(&path, &fit) {
                restore_file(&path, before.as_deref());
                return Ok(Err(RecordedEditError::Io(error.to_string())));
            }
            *written = Some((path, before));
        }
        self.save_strength_session(session)?;
        if let Some(key) = session.activity_key.as_deref() {
            keep_phone_file(&self.db, key, &fit)?;
        }
        Ok(Ok(()))
    }

    /// Correct a lift finished on the phone, held under `activity_id`, in one
    /// transaction: its session, the library rows projected from it, the kept
    /// original and the recording's file under `files_root` all take the
    /// change. A lift whose upload has landed owes intervals.icu the new file.
    /// A refusal or a failure leaves all of them as they were. Answers whether
    /// the lift now owes intervals.icu its file.
    pub fn edit_recorded_strength_set(
        &self,
        activity_id: &str,
        edit: &RecordedSetEdit,
        files_root: &std::path::Path,
    ) -> Result<bool, RecordedEditError> {
        // The file as it was, put back when the database does not take the change.
        let mut written: Option<(std::path::PathBuf, Option<Vec<u8>>)> = None;
        let outcome = in_connection_write_txn(&self.db, |_| {
            let Some(mut session) = finished_session_claiming(&self.db, activity_id)? else {
                return Ok(Err(RecordedEditError::NotRecorded));
            };
            if let Err(refused) = apply_recorded_edit(&mut session, edit) {
                return Ok(Err(refused));
            }
            if let Err(refused) =
                self.rewrite_recorded_files(&session, Some(files_root), &mut written)?
            {
                return Ok(Err(refused));
            }
            // A correction also owes the file while an upload that may have
            // landed is in doubt: whichever way the next attempt settles, it
            // may be the earlier file that intervals.icu holds.
            mark_sets_corrected(&self.db, &session.id)?;
            let owes = owes_own_upload(&self.db, &session)?
                || match session.activity_key.as_deref() {
                    Some(key) => crate::persistence::ride_uploads::in_doubt_for(&self.db, key)?,
                    None => false,
                };
            if owes {
                self.db.execute(
                    "UPDATE strength_sessions SET file_replace_owed = file_replace_owed + 1,
                         file_replace_attempts = 0, file_replace_next_at = NULL,
                         file_replace_parked = NULL
                     WHERE id = ?1",
                    [&session.id],
                )?;
            }
            Ok(Ok(owes))
        });
        match outcome {
            Ok(answer) => answer,
            Err(error) => {
                if let Some((path, before)) = written {
                    restore_file(&path, before.as_deref());
                }
                Err(RecordedEditError::Sql(error))
            }
        }
    }

    /// Every lift recorded on the phone whose file intervals.icu holds as it
    /// was before a correction, with the file to send in its place, for the
    /// lifts whose upload landed under `athlete` (or under no stamped account)
    /// and that are neither parked nor waiting past `now_ms`.
    pub fn owed_strength_file_replacements(
        &self,
        athlete: &str,
        now_ms: i64,
    ) -> SqlResult<Vec<OwedFileReplacement>> {
        let owed: Vec<(String, String, i64)> = self
            .db
            .prepare(
                "SELECT id, intervals_id, file_replace_owed FROM strength_sessions
                 WHERE kind = 'finished' AND intervals_id IS NOT NULL AND file_replace_owed > 0
                   AND file_replace_parked IS NULL
                   AND (file_replace_next_at IS NULL OR file_replace_next_at <= ?2)
                   AND EXISTS (SELECT 1 FROM ride_uploads u
                               WHERE u.activity_id = strength_sessions.activity_key
                                 AND u.target = 'intervals' AND u.state = 'uploaded'
                                 AND u.upstream_ref = strength_sessions.intervals_id
                                 AND (u.account_ref = '' OR u.account_ref = ?1))
                 ORDER BY created_at, id",
            )?
            .query_map(params![athlete, now_ms], |row| {
                Ok((row.get(0)?, row.get(1)?, row.get(2)?))
            })?
            .collect::<SqlResult<_>>()?;
        let mut replacements = Vec::with_capacity(owed.len());
        for (session_id, intervals_id, revision) in owed {
            let paired = match self.owed_file_key(&session_id)? {
                Some(key) => crate::persistence::export::paired_lift_fit(&self.db, &key)
                    .map_err(|e| rusqlite::Error::ToSqlConversionFailure(e.into()))?,
                None => None,
            };
            let fit = match paired {
                Some(fit) => Some(fit),
                None => strength_session_fit_on(&self.db, &session_id)?,
            };
            if let Some(fit) = fit {
                replacements.push(OwedFileReplacement {
                    session_id,
                    intervals_id,
                    revision,
                    fit,
                });
            }
        }
        Ok(replacements)
    }

    /// Whether a lift's replacement for a landed upload under `athlete` is
    /// still being sent again, neither parked nor settled, so a sweep that finds
    /// none due yet has work owed.
    pub fn strength_file_replacement_waiting(&self, athlete: &str) -> SqlResult<bool> {
        self.db
            .prepare(
                "SELECT 1 FROM strength_sessions
                 WHERE kind = 'finished' AND intervals_id IS NOT NULL AND file_replace_owed > 0
                   AND file_replace_parked IS NULL
                   AND EXISTS (SELECT 1 FROM ride_uploads u
                               WHERE u.activity_id = strength_sessions.activity_key
                                 AND u.target = 'intervals' AND u.state = 'uploaded'
                                 AND u.upstream_ref = strength_sessions.intervals_id
                                 AND (u.account_ref = '' OR u.account_ref = ?1))",
            )?
            .exists(params![athlete])
    }

    fn owed_file_key(&self, session_id: &str) -> SqlResult<Option<String>> {
        self.db.query_row(
            "SELECT activity_key FROM strength_sessions WHERE id = ?1",
            [session_id],
            |row| row.get(0),
        )
    }

    /// The finished session that recorded the ride under `key` and the count of
    /// corrections made to its file so far, which a send keeps so a landing can
    /// tell whether the file it sent is still the current one.
    pub fn strength_file_revision(&self, key: &str) -> SqlResult<Option<(String, i64)>> {
        self.db
            .query_row(
                "SELECT id, file_replace_owed FROM strength_sessions
                 WHERE kind = 'finished' AND activity_key = ?1",
                [key],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
    }

    /// A replacement built at `revision` landed: the session owes nothing,
    /// unless a correction made since counted it on. True when it was settled.
    pub fn settle_strength_file_replacement(
        &self,
        session_id: &str,
        revision: i64,
    ) -> SqlResult<bool> {
        Ok(self.db.execute(
            "UPDATE strength_sessions SET file_replace_owed = 0
             WHERE id = ?1 AND file_replace_owed = ?2",
            params![session_id, revision],
        )? > 0)
    }

    /// A replacement built at `revision` was refused in a way that retrying
    /// cannot change: it is not sent again, and `reason` is what the lift
    /// shows. Ignored when a correction has counted on since.
    pub fn park_strength_file_replacement(
        &self,
        session_id: &str,
        revision: i64,
        reason: &str,
    ) -> SqlResult<bool> {
        Ok(self.db.execute(
            "UPDATE strength_sessions SET file_replace_parked = ?3,
                 file_replace_attempts = file_replace_attempts + 1
             WHERE id = ?1 AND file_replace_owed = ?2",
            params![session_id, revision, reason],
        )? > 0)
    }

    /// A replacement built at `revision` was not answered: it is sent again
    /// once `next_at_ms` has passed, and the try is counted. Answers the
    /// tries made including this one, `None` when a correction has counted on
    /// since and the count starts again.
    pub fn defer_strength_file_replacement(
        &self,
        session_id: &str,
        revision: i64,
        next_at_ms: impl FnOnce(i64) -> i64,
    ) -> SqlResult<Option<i64>> {
        let attempts: Option<i64> = self
            .db
            .query_row(
                "SELECT file_replace_attempts + 1 FROM strength_sessions
                 WHERE id = ?1 AND file_replace_owed = ?2",
                params![session_id, revision],
                |row| row.get(0),
            )
            .optional()?;
        let Some(attempts) = attempts else {
            return Ok(None);
        };
        self.db.execute(
            "UPDATE strength_sessions SET file_replace_attempts = ?3, file_replace_next_at = ?4
             WHERE id = ?1 AND file_replace_owed = ?2",
            params![session_id, revision, attempts, next_at_ms(attempts)],
        )?;
        Ok(Some(attempts))
    }

    /// Keep the description an upload sent for the lift and the notes it
    /// carried, `None` for a description with nothing in it.
    pub fn record_strength_description_sent(
        &self,
        session_id: &str,
        text: Option<&str>,
        notes: Option<&str>,
    ) -> SqlResult<()> {
        self.db.execute(
            "UPDATE strength_sessions SET description_sent = ?2, description_sent_notes = ?3
             WHERE id = ?1",
            params![session_id, text, notes],
        )?;
        Ok(())
    }

    /// The description an upload sent for the lift and the notes it carried,
    /// `None` when none was kept.
    pub fn strength_description_sent(
        &self,
        session_id: &str,
    ) -> SqlResult<Option<(String, Option<String>)>> {
        let kept: Option<(Option<String>, Option<String>)> = self
            .db
            .query_row(
                "SELECT description_sent, description_sent_notes FROM strength_sessions
                 WHERE id = ?1",
                [session_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;
        Ok(kept.and_then(|(text, notes)| text.map(|text| (text, notes))))
    }

    /// Why the lift's replacement is parked, `None` while it is still sent.
    #[doc(hidden)]
    pub fn strength_file_replacement_parked(&self, session_id: &str) -> SqlResult<Option<String>> {
        self.db.query_row(
            "SELECT file_replace_parked FROM strength_sessions WHERE id = ?1",
            [session_id],
            |row| row.get(0),
        )
    }

    /// The finished session that recorded the ride stored under `key`, or
    /// `None` when none did.
    pub fn finished_strength_session_for(&self, key: &str) -> SqlResult<Option<StrengthSession>> {
        let id: Option<String> = self
            .db
            .query_row(
                "SELECT id FROM strength_sessions
                 WHERE kind = 'finished' AND activity_key = ?1",
                [key],
                |row| row.get(0),
            )
            .optional()?;
        id.map_or(Ok(None), |id| read_session(&self.db, &id))
    }

    /// The finished session stored under `session_id`.
    pub fn finished_strength_session_by_id(
        &self,
        session_id: &str,
    ) -> SqlResult<Option<StrengthSession>> {
        read_session(&self.db, session_id)
    }

    /// Fill the sets the phone missed in the session a watch's file names,
    /// from that file, when the session is finished and held under `row`, and
    /// write its sets to the library again. A session held elsewhere, or one
    /// with nothing to fill, is left as it is. Answers how many sets were
    /// filled.
    pub(crate) fn fill_from_watch_file(
        &self,
        row: &str,
        lift: &crate::fit::FitWatchLift,
    ) -> SqlResult<usize> {
        let mut written: Option<(std::path::PathBuf, Option<Vec<u8>>)> = None;
        let outcome = in_connection_write_txn(&self.db, |_| {
            let Some(mut session) = read_session(&self.db, &lift.session_id)? else {
                return Ok(0);
            };
            if session.kind != SessionKind::Finished || session.activity_key.as_deref() != Some(row)
            {
                return Ok(0);
            }
            let corrected: bool = self.db.query_row(
                "SELECT sets_corrected FROM strength_sessions WHERE id = ?1",
                [&session.id],
                |row| row.get(0),
            )?;
            if corrected {
                return Ok(0);
            }
            let filled =
                crate::strength::watch_link::fill_from_watch_file(&mut session, &lift.active_sets);
            if filled > 0 {
                // The sets a fill gives are the athlete's own lift, so the file the
                // phone holds says so too. Whether intervals.icu is sent the new file
                // is not decided here: only a correction the athlete makes owes it.
                let root = crate::net::upload_recording::files_root();
                if let Err(refused) =
                    self.rewrite_recorded_files(&session, root.as_deref(), &mut written)?
                {
                    log::warn!("veloqrs: [strength] file of {row} not rewritten: {refused}");
                    self.save_strength_session(&session)?;
                }
            }
            Ok(filled)
        });
        if outcome.is_err()
            && let Some((path, before)) = written
        {
            restore_file(&path, before.as_deref());
        }
        outcome
    }

    /// A session with everything it holds, or `None` for an id nothing holds.
    pub fn get_strength_session(&self, id: &str) -> SqlResult<Option<StrengthSession>> {
        read_session(&self.db, id)
    }

    /// The session's FIT file, weights displayed in the athlete's resolved unit system, or
    /// `None` for an id nothing holds.
    pub fn strength_session_fit(&self, id: &str) -> SqlResult<Option<Vec<u8>>> {
        strength_session_fit_on(&self.db, id)
    }

    /// The unit the athlete reads and enters weight in, from their resolved unit system.
    pub fn athlete_weight_unit(&self) -> SqlResult<crate::strength::weight::WeightUnit> {
        athlete_weight_unit_on(&self.db)
    }

    /// What the live session shows now, weights in the athlete's unit, or `None` when no session
    /// is live.
    pub fn live_focus_state(&self) -> SqlResult<Option<crate::strength::focus::FocusState>> {
        let Some(session) = self.live_strength_session()? else {
            return Ok(None);
        };
        let setup = crate::persistence::strength_equipment::read(&self.db)?;
        Ok(Some(
            session.focus_state(self.athlete_weight_unit()?, &setup),
        ))
    }

    /// A recorded ride's upload landed as `intervals_id`: the session that
    /// wrote its sets under `from_key` takes the id, its sets move to the key
    /// the ride is stored under now, and no download is owed for that key.
    /// False when no finished session holds `from_key` or `intervals_id`.
    ///
    /// Safe to call again: the second call finds the session by the id the
    /// first gave it and writes the same rows.
    pub fn relink_recorded_session(&self, from_key: &str, intervals_id: &str) -> SqlResult<bool> {
        in_connection_write_txn(&self.db, |_| {
            let Some(id) = self
                .db
                .query_row(
                    "SELECT id FROM strength_sessions
                     WHERE kind = 'finished' AND (activity_key = ?1 OR intervals_id = ?2)
                     ORDER BY activity_key = ?1 DESC LIMIT 1",
                    params![from_key, intervals_id],
                    |row| row.get::<_, String>(0),
                )
                .optional()?
            else {
                return Ok(false);
            };
            // No row holding the id means the ride joined another and this id
            // names nothing stored: the session stays with the row that has it.
            let Some(target) =
                crate::persistence::activities::pooled::claiming_key(&self.db, intervals_id)
            else {
                return Ok(false);
            };
            self.rehome_session(&id, &target, Some(intervals_id))
        })
    }

    /// Move one finished session to the key its ride is stored under, with
    /// the id the server gave it, and write its sets under that key in place
    /// of those under the old one.
    fn rehome_session(
        &self,
        id: &str,
        target: &str,
        intervals_id: Option<&str>,
    ) -> SqlResult<bool> {
        let Some(mut session) = read_session(&self.db, id)? else {
            return Ok(false);
        };
        if let Some(old) = session.activity_key.as_deref()
            && old != target
        {
            crate::persistence::strength::delete_exercise_sets(&self.db, old)?;
        }
        session.activity_key = Some(target.to_string());
        if let Some(intervals_id) = intervals_id {
            session.intervals_id = Some(intervals_id.to_string());
        }
        self.db.execute(
            "UPDATE strength_sessions SET activity_key = ?1, intervals_id = ?2 WHERE id = ?3",
            params![target, session.intervals_id, id],
        )?;
        project(self, target, &session)?;
        crate::persistence::activity::edits::join_sport(&self.db, target)?;
        Ok(true)
    }

    /// An activity key is about to leave the library for another that stands
    /// for the same ride: the finished sessions held under `from` follow it to
    /// `to`, so removing `from` cannot orphan them. Run inside the caller's
    /// transaction, before the rows under `from` go.
    pub(crate) fn rehome_sessions_held_by(
        &self,
        from: &str,
        to: &str,
        intervals_id: Option<&str>,
    ) -> SqlResult<()> {
        let ids: Vec<String> = self
            .db
            .prepare(
                "SELECT id FROM strength_sessions
                 WHERE kind = 'finished' AND activity_key = ?1",
            )?
            .query_map([from], |row| row.get(0))?
            .collect::<SqlResult<_>>()?;
        for id in ids {
            self.rehome_session(&id, to, intervals_id)?;
        }
        Ok(())
    }

    /// Place one row of a record backup's session tables, replacing the row
    /// with the same key. Only the columns the table has are read, so a record
    /// written by a build with more columns still places. False for a row
    /// that names no session.
    pub(crate) fn place_strength_session_row(
        &self,
        row: &crate::persistence::record_backup::RecordRow,
    ) -> Result<bool, String> {
        let table = row.table.as_str();
        if !SESSION_TABLES.contains(&table) {
            return Ok(false);
        }
        if table == HEART_RATE_TABLE && row.values.contains_key("offsets") {
            return self.place_packed_heart_rate(row);
        }
        let key = if table == "strength_sessions" {
            "id"
        } else {
            "session_id"
        };
        if !matches!(row.values.get(key), Some(serde_json::Value::String(_))) {
            return Ok(false);
        }
        let columns = column_names(&self.db, table).map_err(|e| e.to_string())?;
        let mut names = Vec::new();
        let mut values = Vec::new();
        for column in columns {
            if table == PRESS_TABLE && column == "no" {
                continue;
            }
            let Some(value) = row.values.get(&column) else {
                continue;
            };
            let value = match value {
                serde_json::Value::Null => rusqlite::types::Value::Null,
                serde_json::Value::Bool(b) => rusqlite::types::Value::Integer(i64::from(*b)),
                serde_json::Value::Number(n) => match n.as_i64() {
                    Some(i) => rusqlite::types::Value::Integer(i),
                    None => rusqlite::types::Value::Real(n.as_f64().unwrap_or_default()),
                },
                serde_json::Value::String(text) => rusqlite::types::Value::Text(text.clone()),
                _ => return Ok(false),
            };
            names.push(column);
            values.push(value);
        }
        let marks = question_marks(names.len());
        // The place `no` is this phone's own order, so a press lands after the
        // ones held and a press already stored is kept.
        let verb = if table == PRESS_TABLE {
            "INSERT OR IGNORE"
        } else {
            "INSERT OR REPLACE"
        };
        self.db
            .execute(
                &format!(
                    "{verb} INTO {table} ({}) VALUES ({marks})",
                    names.join(", ")
                ),
                rusqlite::params_from_iter(values),
            )
            .map_err(|e| e.to_string())?;
        Ok(true)
    }

    /// Place the readings of a session carried as one row: the session, the
    /// time of the first reading, and each reading's seconds after it and beats
    /// a minute. A record written before readings were packed carries one row
    /// each and places through the generic path.
    fn place_packed_heart_rate(
        &self,
        row: &crate::persistence::record_backup::RecordRow,
    ) -> Result<bool, String> {
        let Some((session_id, readings)) = packed_heart_rate_readings(row) else {
            return Ok(false);
        };
        let mut insert = self
            .db
            .prepare_cached(&format!(
                "INSERT OR REPLACE INTO {HEART_RATE_TABLE} (session_id, at, bpm)
                 VALUES (?1, ?2, ?3)"
            ))
            .map_err(|e| e.to_string())?;
        for (at, bpm) in readings {
            insert
                .execute(params![session_id, at, bpm])
                .map_err(|e| e.to_string())?;
        }
        Ok(true)
    }

    /// Write again the sets of every finished session whose ride key holds
    /// none, such as after a restore placed the session rows. Answers how many
    /// sessions it wrote.
    pub fn project_recorded_sessions(&self) -> SqlResult<usize> {
        in_connection_write_txn(&self.db, |_| {
            let owed: Vec<(String, String)> = self
                .db
                .prepare(
                    "SELECT s.id, s.activity_key FROM strength_sessions s
                     WHERE s.kind = 'finished' AND s.activity_key IS NOT NULL
                       AND NOT EXISTS (SELECT 1 FROM exercise_sets e
                                       WHERE e.activity_id = s.activity_key)",
                )?
                .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
                .collect::<SqlResult<_>>()?;
            let mut written = 0;
            for (id, key) in owed {
                if let Some(session) = read_session(&self.db, &id)? {
                    project(self, &key, &session)?;
                    written += 1;
                }
            }
            Ok(written)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    fn session(key: &str) -> StrengthSession {
        StrengthSession {
            id: "session-1".to_string(),
            kind: SessionKind::Finished,
            name: None,
            activity_key: Some(key.to_string()),
            intervals_id: None,
            started_at: Some(900),
            ended_at: Some(2_000),
            last_used_at: None,
            created_at: 900,
            exercises: vec![SessionExercise {
                exercise_category: 7,
                exercise_name: Some(3),
                group_no: Some(2),
                rest_secs: Some(60),
                sets: vec![
                    SessionSet {
                        reps: Some(12),
                        weight_kg: Some(10.0),
                        side: Some("left".to_string()),
                        planned_reps: Some(12),
                        planned_weight_kg: Some(10.0),
                        done: true,
                        done_at: Some(1_000),
                        ..SessionSet::default()
                    },
                    SessionSet {
                        reps: Some(12),
                        weight_kg: Some(10.0),
                        side: Some("right".to_string()),
                        done: true,
                        done_at: Some(1_060),
                        ..SessionSet::default()
                    },
                ],
            }],
            groups: vec![SessionGroup {
                group_no: 2,
                rest_secs: Some(120),
            }],
            rests: vec![SessionRest {
                started_at: Some(1_030),
                duration_secs: Some(30.0),
            }],
            current_exercise: None,
            current_set: None,
            rest_started_at: None,
            rest_target_secs: None,
            paired_event_id: None,
            line_id: None,
            heart_rate: Vec::new(),
            notes: Vec::new(),
        }
    }

    fn saved_workout() -> StrengthSession {
        StrengthSession {
            id: "workout-1".to_string(),
            kind: SessionKind::Saved,
            name: Some("Arms".to_string()),
            activity_key: None,
            ..session("unused")
        }
    }

    /// Scenario: the athlete recorded a session with a left and a right set,
    /// a group and a saved workout, backed up and restored onto a new phone
    /// whose sync has not stored that ride yet.
    ///
    /// Expected behaviour: side, groups, planned values, rest and the saved
    /// workout come back whole, the sets enter the library under the ride's
    /// key, and nothing is left waiting.
    #[test]
    fn a_backup_and_restore_keeps_side_groups_and_saved_workouts() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = TempDir::new().unwrap();
        let source =
            PersistentEngine::new(dir.path().join("sessions-source.db").to_str().unwrap()).unwrap();
        source.save_strength_session(&session("local-r1")).unwrap();
        source.save_strength_session(&saved_workout()).unwrap();
        let payload =
            crate::persistence::record_backup::collect_record_payload(&source.db).unwrap();

        let mut restored =
            PersistentEngine::new(dir.path().join("sessions-restored.db").to_str().unwrap())
                .unwrap();
        let json = serde_json::to_string(&payload).unwrap();
        let result = restored.restore_record_json(&json).unwrap();

        assert_eq!(result.unplaced, 0);
        assert_eq!(
            restored.get_strength_session("session-1").unwrap(),
            Some(session("local-r1"))
        );
        assert_eq!(
            restored.get_strength_session("workout-1").unwrap(),
            Some(saved_workout())
        );
        assert_eq!(restored.get_exercise_sets("local-r1").unwrap().len(), 2);

        let again = restored.restore_record_json(&json).unwrap();
        assert_eq!(again.unplaced, 0);
        assert_eq!(restored.get_exercise_sets("local-r1").unwrap().len(), 2);
    }

    /// Scenario: the ride's upload landed before the backup was taken, so the
    /// record names the ride by the id intervals.icu gave it.
    ///
    /// Expected behaviour: the restored session claims that id, and the copy
    /// the sync downloads for it adds no second set of rows.
    #[test]
    fn a_restored_session_claims_the_id_its_upload_was_given() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = TempDir::new().unwrap();
        let source =
            PersistentEngine::new(dir.path().join("claim-source.db").to_str().unwrap()).unwrap();
        let mut landed = session("i700");
        landed.intervals_id = Some("i700".to_string());
        source.save_strength_session(&landed).unwrap();
        let payload =
            crate::persistence::record_backup::collect_record_payload(&source.db).unwrap();
        let mut restored =
            PersistentEngine::new(dir.path().join("claim-restored.db").to_str().unwrap()).unwrap();
        restored
            .restore_record_json(&serde_json::to_string(&payload).unwrap())
            .unwrap();

        let copy: Vec<FitExerciseSet> = (0..5)
            .map(|i| FitExerciseSet {
                set_order: i,
                exercise_category: 7,
                exercise_name: Some(3),
                set_type: 0,
                repetitions: Some(12),
                weight_kg: Some(10.0),
                duration_secs: None,
                start_time: None,
                corrected_from: None,
                side: None,
            })
            .collect();
        restored
            .settle_exercise_sets("i700", &copy, crate::persistence::Origin::INTERVALS)
            .unwrap();

        assert_eq!(restored.get_exercise_sets("i700").unwrap().len(), 2);
    }

    fn trackless(engine: &mut PersistentEngine, ids: &[&str]) {
        let bodies: Vec<_> = ids
            .iter()
            .map(|id| (id.to_string(), 1_700_000_000, "{}".to_string()))
            .collect();
        engine.upsert_activity_bodies(&bodies).unwrap();
    }

    /// Scenario: a finished session is held under a ride that then leaves
    /// intervals.icu.
    ///
    /// Expected behaviour: the session and its sets leave with the ride.
    #[test]
    fn a_session_held_by_a_departed_ride_is_deleted_with_it() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = TempDir::new().unwrap();
        let mut engine =
            PersistentEngine::new(dir.path().join("departed.db").to_str().unwrap()).unwrap();
        trackless(&mut engine, &["i500"]);
        engine.save_strength_session(&session("i500")).unwrap();
        engine.save_strength_session(&saved_workout()).unwrap();

        engine.remove_departed_activity("i500").unwrap();

        assert_eq!(engine.get_strength_session("session-1").unwrap(), None);
        assert!(engine.get_strength_session("workout-1").unwrap().is_some());
        assert!(engine.get_exercise_sets("i500").unwrap().is_empty());
    }

    /// Scenario: a recorded ride's upload lands after the sync stored the
    /// server's copy, so the provisional row is removed as a duplicate.
    ///
    /// Expected behaviour: the finished session moves to the server's copy
    /// with its side and groups kept, and its sets sit under that key.
    #[test]
    fn a_duplicate_removed_after_upload_hands_its_session_to_the_kept_copy() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = TempDir::new().unwrap();
        let mut engine =
            PersistentEngine::new(dir.path().join("dedupe.db").to_str().unwrap()).unwrap();
        trackless(&mut engine, &["local-r1", "i42"]);
        engine.save_strength_session(&session("local-r1")).unwrap();

        assert!(engine.record_upload("local-r1", "i42").unwrap());

        let moved = engine.get_strength_session("session-1").unwrap().unwrap();
        assert_eq!(moved.activity_key.as_deref(), Some("i42"));
        assert_eq!(moved.intervals_id.as_deref(), Some("i42"));
        assert_eq!(moved.exercises, session("local-r1").exercises);
        assert_eq!(moved.groups, session("local-r1").groups);
        assert_eq!(engine.get_exercise_sets("i42").unwrap().len(), 2);
        assert!(engine.get_exercise_sets("local-r1").unwrap().is_empty());
    }

    fn ticked(at: i64) -> SessionSet {
        SessionSet {
            reps: Some(8),
            weight_kg: Some(40.0),
            done: true,
            done_at: Some(at),
            ..SessionSet::default()
        }
    }

    /// Scenario: a set ticked at 40 s, a 90 s rest, then a set ticked at 170 s.
    ///
    /// Expected behaviour: the first set lasts 40 s, the rest 90 s, the second set
    /// 40 s, in the projected rows and in the FIT messages.
    #[test]
    fn a_repeated_lift_measures_its_sets_and_does_not_copy_last_times_lengths() {
        use crate::persistence::exercise_usage::{LastTime, LastTimeSet};
        let last = LastTime {
            days_ago: 7,
            sets: vec![LastTimeSet {
                reps: Some(8),
                weight_kg: Some(60.0),
                duration_secs: Some(35.0),
            }],
        };
        let mut s = session("k");
        s.started_at = Some(0);
        s.exercises[0].sets = crate::strength::live_edit::prefilled_sets(0, Some(1), &last, false);
        assert_eq!(s.exercises[0].sets[0].duration_secs, None);
        s.exercises[0].sets[0].done = true;
        s.exercises[0].sets[0].done_at = Some(150);
        s.rests = vec![SessionRest {
            started_at: Some(0),
            duration_secs: Some(90.0),
        }];
        let rows = projected_sets(&s);
        assert_eq!(
            (rows[0].start_time, rows[0].duration_secs),
            (Some(90), Some(60.0))
        );
    }

    #[test]
    fn a_set_starts_when_the_rest_before_it_ended() {
        let mut s = session("k");
        s.started_at = Some(0);
        s.exercises[0].sets = vec![ticked(40), ticked(170)];
        s.rests = vec![SessionRest {
            started_at: Some(40),
            duration_secs: Some(90.0),
        }];

        let rows = projected_sets(&s);
        assert_eq!(
            (rows[0].start_time, rows[0].duration_secs),
            (Some(0), Some(40.0))
        );
        assert_eq!(
            (rows[1].start_time, rows[1].duration_secs),
            (Some(130), Some(40.0))
        );
        let rest = crate::strength::aggregate::rest_between(
            rows[0].start_time.unwrap() as f64,
            rows[0].duration_secs,
            rows[1].start_time.unwrap() as f64,
        );
        assert_eq!(rest, Some(90.0));

        let fit = s.fit_session(WeightUnit::Kilogram);
        let spans: Vec<_> = fit
            .sets
            .iter()
            .map(|w| (w.start_offset_secs, w.duration_secs))
            .collect();
        assert_eq!(spans, vec![(0, 40.0), (40, 90.0), (130, 40.0)]);
    }

    const LIFT_START: i64 = 1_800_000_000;
    const PRESS: (u16, u16) = (0, 1);
    const ROW: (u16, u16) = (23, 2);

    /// A lift finished on the phone as the recording `r1`, under the key
    /// `local-recording-r1`, its file written under `dir`: two sets of the
    /// press at 8 reps and 21 kg, then one row at 10 reps and 30 kg.
    fn finished_lift(dir: &TempDir) -> PersistentEngine {
        use crate::strength::live_edit::{LiveEdit, StartFrom};
        use crate::strength::recording::{FinishRecording, StrengthFinish};
        let engine = PersistentEngine::new(dir.path().join("lift.db").to_str().unwrap()).unwrap();
        engine
            .start_live_strength_session(&StartFrom::Blank, LIFT_START)
            .unwrap();
        let mut at = LIFT_START;
        for (exercise, (lift, sets, reps, weight)) in [(PRESS, 2, 8, 21.0), (ROW, 1, 10, 30.0)]
            .into_iter()
            .enumerate()
        {
            let exercise = exercise as u32;
            let mut edits = vec![LiveEdit::AddExercise {
                category: lift.0,
                name: Some(lift.1),
            }];
            // A new exercise with no history comes with one empty set.
            for set in 0..sets {
                if set > 0 {
                    edits.push(LiveEdit::AddSet {
                        exercise,
                        after: None,
                    });
                }
                edits.extend([
                    LiveEdit::SetReps {
                        exercise,
                        set,
                        value: Some(reps),
                    },
                    LiveEdit::SetWeight {
                        exercise,
                        set,
                        value: Some(weight),
                    },
                    LiveEdit::CompleteSet {
                        exercise,
                        set,
                        done: None,
                    },
                ]);
            }
            for edit in edits {
                at += 30;
                engine.edit_live_strength_session(&edit, at).unwrap();
            }
        }
        let finished = engine
            .finish_strength_recording(&FinishRecording {
                recording_id: "r1",
                name: "Lift",
                athlete_id: None,
                now: at + 60,
                rpe: None,
                keep_on_device: true,
                files_root: dir.path(),
                save_as_workout: false,
            })
            .unwrap();
        assert!(matches!(finished, StrengthFinish::Finished(_)));
        engine
    }

    const LIFT_KEY: &str = "local-recording-r1";

    fn rows(engine: &PersistentEngine) -> Vec<(u16, Option<u16>, Option<f64>)> {
        engine
            .get_exercise_sets(LIFT_KEY)
            .unwrap()
            .iter()
            .map(|s| (s.exercise_category, s.repetitions, s.weight_kg))
            .collect()
    }

    fn file_sets(dir: &TempDir) -> Vec<(u16, Option<u16>, Option<f64>)> {
        let bytes = std::fs::read(dir.path().join("recordings/r1.fit")).unwrap();
        crate::fit::parse::parse_fit_strength_sets(&bytes)
            .unwrap()
            .iter()
            .filter(|s| s.set_type == 0)
            .map(|s| (s.exercise_category, s.repetitions, s.weight_kg))
            .collect()
    }

    fn volume(engine: &PersistentEngine) -> f64 {
        crate::objects::strength::exercise_session_from(&engine.db, LIFT_KEY)
            .unwrap()
            .total_volume_kg
    }

    fn values(set_order: u32, reps: u32, weight_kg: f64) -> RecordedSetEdit {
        RecordedSetEdit::Values {
            set_order,
            reps: Some(reps),
            weight_kg: Some(weight_kg),
            duration_secs: None,
            side: None,
        }
    }

    /// Scenario: a lift finished on the phone holds a press set of 8 reps at
    /// 21 kg that was really 6 at 18.5.
    ///
    /// Expected behaviour: the set rows, the volume and the recording's file
    /// all carry 6 at 18.5, and the other sets are as they were.
    #[test]
    fn a_finished_lift_takes_a_corrected_set_into_its_rows_volume_and_file() {
        let dir = TempDir::new().unwrap();
        let engine = finished_lift(&dir);
        assert_eq!(volume(&engine), 2.0 * 8.0 * 21.0 + 10.0 * 30.0);

        let owes = engine
            .edit_recorded_strength_set(LIFT_KEY, &values(0, 6, 18.5), dir.path())
            .unwrap();
        assert!(!owes, "a lift not yet on intervals.icu owes no replacement");

        let expected = vec![
            (PRESS.0, Some(6), Some(18.5)),
            (PRESS.0, Some(8), Some(21.0)),
            (ROW.0, Some(10), Some(30.0)),
        ];
        assert_eq!(rows(&engine), expected);
        assert_eq!(volume(&engine), 6.0 * 18.5 + 8.0 * 21.0 + 10.0 * 30.0);
        assert_eq!(file_sets(&dir), expected);
    }

    /// Scenario: a 60 s plank is ended at the planned time and was really held
    /// for 40 s, noticed after Finish.
    ///
    /// Expected behaviour: the library row and the rebuilt file read 40 s; an
    /// edit that names no time leaves it; a negative time is refused.
    #[test]
    fn a_finished_lift_takes_a_corrected_hold_time_into_its_row_and_file() {
        use crate::strength::live_edit::{LiveEdit, StartFrom};
        use crate::strength::recording::{FinishRecording, StrengthFinish};
        let dir = TempDir::new().unwrap();
        let engine = PersistentEngine::new(dir.path().join("hold.db").to_str().unwrap()).unwrap();
        engine
            .start_live_strength_session(&StartFrom::Blank, LIFT_START)
            .unwrap();
        for (i, edit) in [
            LiveEdit::AddExercise {
                category: 19,
                name: Some(43),
            },
            LiveEdit::SetDuration {
                exercise: 0,
                set: 0,
                value: Some(60.0),
            },
            LiveEdit::CompleteSet {
                exercise: 0,
                set: 0,
                done: None,
            },
        ]
        .iter()
        .enumerate()
        {
            engine
                .edit_live_strength_session(edit, LIFT_START + 30 * (i as i64 + 1))
                .unwrap();
        }
        let finished = engine
            .finish_strength_recording(&FinishRecording {
                recording_id: "r1",
                name: "Plank",
                athlete_id: None,
                now: LIFT_START + 200,
                rpe: None,
                keep_on_device: true,
                files_root: dir.path(),
                save_as_workout: false,
            })
            .unwrap();
        assert!(matches!(finished, StrengthFinish::Finished(_)));
        let hold = |engine: &PersistentEngine| {
            let row = engine.get_exercise_sets(LIFT_KEY).unwrap()[0].duration_secs;
            let bytes = std::fs::read(dir.path().join("recordings/r1.fit")).unwrap();
            let file = crate::fit::parse::parse_fit_strength_sets(&bytes)
                .unwrap()
                .iter()
                .find(|s| s.set_type == 0)
                .and_then(|s| s.duration_secs);
            (row, file)
        };
        assert_eq!(hold(&engine), (Some(60.0), Some(60.0)));
        let edit = |duration_secs| RecordedSetEdit::Values {
            set_order: 0,
            reps: None,
            weight_kg: None,
            duration_secs,
            side: None,
        };

        engine
            .edit_recorded_strength_set(LIFT_KEY, &edit(None), dir.path())
            .unwrap();
        assert_eq!(hold(&engine), (Some(60.0), Some(60.0)));

        let refused = engine.edit_recorded_strength_set(LIFT_KEY, &edit(Some(-1.0)), dir.path());
        assert!(matches!(refused, Err(RecordedEditError::InvalidValue)));
        assert_eq!(hold(&engine), (Some(60.0), Some(60.0)));

        engine
            .edit_recorded_strength_set(LIFT_KEY, &edit(Some(40.0)), dir.path())
            .unwrap();
        assert_eq!(hold(&engine), (Some(40.0), Some(40.0)));
    }

    /// Expected behaviour: the side of a set is kept on the session, which
    /// the file has no field for.
    #[test]
    fn a_finished_lift_takes_a_set_s_side() {
        let dir = TempDir::new().unwrap();
        let engine = finished_lift(&dir);

        engine
            .edit_recorded_strength_set(
                LIFT_KEY,
                &RecordedSetEdit::Values {
                    set_order: 2,
                    reps: Some(10),
                    weight_kg: Some(30.0),
                    duration_secs: None,
                    side: Some("left".to_string()),
                },
                dir.path(),
            )
            .unwrap();

        let session = engine
            .finished_strength_session_for(LIFT_KEY)
            .unwrap()
            .unwrap();
        assert_eq!(session.exercises[1].sets[0].side.as_deref(), Some("left"));
        let read = crate::objects::strength::exercise_session_from(&engine.db, LIFT_KEY).unwrap();
        let sides: Vec<_> = read.sets.iter().map(|s| s.side.clone()).collect();
        assert_eq!(sides, vec![None, None, Some("left".to_string())]);
    }

    /// Expected behaviour: a removed set leaves the rows, the volume and the
    /// file, and an added one is a copy of the set it follows, in all three.
    #[test]
    fn a_finished_lift_loses_a_removed_set_and_gains_an_added_one() {
        let dir = TempDir::new().unwrap();
        let engine = finished_lift(&dir);

        engine
            .edit_recorded_strength_set(
                LIFT_KEY,
                &RecordedSetEdit::Remove { set_order: 1 },
                dir.path(),
            )
            .unwrap();
        let after_remove = vec![
            (PRESS.0, Some(8), Some(21.0)),
            (ROW.0, Some(10), Some(30.0)),
        ];
        assert_eq!(rows(&engine), after_remove);
        assert_eq!(file_sets(&dir), after_remove);
        assert_eq!(volume(&engine), 8.0 * 21.0 + 10.0 * 30.0);

        engine
            .edit_recorded_strength_set(LIFT_KEY, &RecordedSetEdit::Add { after: 1 }, dir.path())
            .unwrap();
        let after_add = vec![
            (PRESS.0, Some(8), Some(21.0)),
            (ROW.0, Some(10), Some(30.0)),
            (ROW.0, Some(10), Some(30.0)),
        ];
        assert_eq!(rows(&engine), after_add);
        assert_eq!(file_sets(&dir), after_add);
        assert_eq!(volume(&engine), 8.0 * 21.0 + 2.0 * 10.0 * 30.0);
    }

    /// Expected behaviour: the last working set cannot be removed, since a
    /// lift with none is no lift, and nothing changes.
    #[test]
    fn the_last_set_of_a_finished_lift_is_not_removed() {
        let dir = TempDir::new().unwrap();
        let engine = finished_lift(&dir);
        for order in [2, 1] {
            engine
                .edit_recorded_strength_set(
                    LIFT_KEY,
                    &RecordedSetEdit::Remove { set_order: order },
                    dir.path(),
                )
                .unwrap();
        }
        let before = (rows(&engine), file_sets(&dir));

        let refused = engine.edit_recorded_strength_set(
            LIFT_KEY,
            &RecordedSetEdit::Remove { set_order: 0 },
            dir.path(),
        );

        assert!(matches!(refused, Err(RecordedEditError::LastSet)));
        assert_eq!((rows(&engine), file_sets(&dir)), before);
    }

    /// Scenario: the second press set was a row.
    ///
    /// Expected behaviour: that set alone becomes a row, after the press, and
    /// a change of every set of an exercise changes the exercise itself.
    #[test]
    fn a_finished_lift_moves_a_set_to_the_exercise_chosen_for_it() {
        let dir = TempDir::new().unwrap();
        let engine = finished_lift(&dir);

        engine
            .edit_recorded_strength_set(
                LIFT_KEY,
                &RecordedSetEdit::Exercise {
                    set_orders: vec![1],
                    category: ROW.0,
                    name: Some(ROW.1),
                },
                dir.path(),
            )
            .unwrap();
        let moved = vec![
            (PRESS.0, Some(8), Some(21.0)),
            (ROW.0, Some(8), Some(21.0)),
            (ROW.0, Some(10), Some(30.0)),
        ];
        assert_eq!(rows(&engine), moved);
        assert_eq!(file_sets(&dir), moved);
        let session = engine
            .finished_strength_session_for(LIFT_KEY)
            .unwrap()
            .unwrap();
        assert_eq!(session.exercises.len(), 3);

        engine
            .edit_recorded_strength_set(
                LIFT_KEY,
                &RecordedSetEdit::Exercise {
                    set_orders: vec![0],
                    category: 7,
                    name: Some(3),
                },
                dir.path(),
            )
            .unwrap();
        let session = engine
            .finished_strength_session_for(LIFT_KEY)
            .unwrap()
            .unwrap();
        assert_eq!(session.exercises.len(), 3);
        assert_eq!(
            (
                session.exercises[0].exercise_category,
                session.exercises[0].exercise_name
            ),
            (7, Some(3))
        );
    }

    /// Expected behaviour: a value that cannot be recorded, a set the lift
    /// lacks and a key no phone session holds are refused, and nothing changes.
    #[test]
    fn a_refused_correction_changes_nothing() {
        let dir = TempDir::new().unwrap();
        let engine = finished_lift(&dir);
        let before = (rows(&engine), file_sets(&dir));

        for (key, edit) in [
            (LIFT_KEY, values(0, 0, 18.5)),
            (LIFT_KEY, values(0, 6, -1.0)),
            (LIFT_KEY, values(3, 6, 18.5)),
            ("i-elsewhere", values(0, 6, 18.5)),
        ] {
            assert!(
                engine
                    .edit_recorded_strength_set(key, &edit, dir.path())
                    .is_err()
            );
        }

        assert_eq!((rows(&engine), file_sets(&dir)), before);
    }

    /// Scenario: the recording's file cannot be written, its directory gone
    /// and a plain file standing in its place.
    ///
    /// Expected behaviour: the correction fails and the session, its rows
    /// and the file are as they were.
    #[test]
    fn a_correction_whose_file_cannot_be_written_changes_nothing() {
        let dir = TempDir::new().unwrap();
        let engine = finished_lift(&dir);
        let before_rows = rows(&engine);
        let before_session = engine.finished_strength_session_for(LIFT_KEY).unwrap();
        let blocked = TempDir::new().unwrap();
        std::fs::write(blocked.path().join("recordings"), b"not a directory").unwrap();

        let failed =
            engine.edit_recorded_strength_set(LIFT_KEY, &values(0, 6, 18.5), blocked.path());

        assert!(matches!(failed, Err(RecordedEditError::Io(_))));
        assert_eq!(rows(&engine), before_rows);
        assert_eq!(
            engine.finished_strength_session_for(LIFT_KEY).unwrap(),
            before_session
        );
    }

    /// Scenario: an upload landed as an id that no stored row holds, because
    /// the ride joined another row.
    /// Expected behaviour: the session stays with the row it is on.
    #[test]
    fn a_session_is_not_moved_to_an_id_no_row_holds() {
        let dir = TempDir::new().unwrap();
        let engine = finished_lift(&dir);
        assert!(!engine.relink_recorded_session(LIFT_KEY, "i900").unwrap());
        assert!(
            engine
                .finished_strength_session_for("i900")
                .unwrap()
                .is_none()
        );
        assert!(
            engine
                .finished_strength_session_for(LIFT_KEY)
                .unwrap()
                .is_some()
        );
    }

    /// Scenario: the lift's upload has landed, so intervals.icu holds the
    /// file as it was, and the athlete then corrects a set twice.
    ///
    /// Expected behaviour: the session owes a replacement of that file, and
    /// a replacement of an earlier version settles nothing a later
    /// correction owes.
    #[test]
    fn a_landed_lift_owes_a_replacement_of_its_file_after_a_correction() {
        let dir = TempDir::new().unwrap();
        let engine = finished_lift(&dir);
        crate::persistence::ride_sources::record(
            &engine.db,
            LIFT_KEY,
            crate::persistence::SourceKind::Intervals,
            "",
            "i900",
            1,
        )
        .unwrap();
        assert!(engine.relink_recorded_session(LIFT_KEY, "i900").unwrap());
        engine
            .db
            .execute(
                "INSERT OR REPLACE INTO ride_uploads (activity_id, target, state, upstream_ref)
                 VALUES (?1, 'intervals', 'uploaded', 'i900')",
                [LIFT_KEY],
            )
            .unwrap();
        let key = engine
            .finished_strength_session_for(LIFT_KEY)
            .unwrap()
            .map(|s| s.activity_key.unwrap())
            .unwrap();
        assert!(
            engine
                .owed_strength_file_replacements("", i64::MAX)
                .unwrap()
                .is_empty()
        );

        assert!(
            engine
                .edit_recorded_strength_set(&key, &values(0, 6, 18.5), dir.path())
                .unwrap()
        );
        let owed = engine
            .owed_strength_file_replacements("", i64::MAX)
            .unwrap();
        assert_eq!(owed.len(), 1);
        assert_eq!(owed[0].intervals_id, "i900");
        let sent = parse_sets(&owed[0].fit);
        assert_eq!(sent[0], (PRESS.0, Some(6), Some(18.5)));

        engine
            .edit_recorded_strength_set(&key, &values(0, 5, 18.5), dir.path())
            .unwrap();
        engine
            .settle_strength_file_replacement(&owed[0].session_id, owed[0].revision)
            .unwrap();
        let still = engine
            .owed_strength_file_replacements("", i64::MAX)
            .unwrap();
        assert_eq!(still.len(), 1);
        assert_eq!(parse_sets(&still[0].fit)[0], (PRESS.0, Some(5), Some(18.5)));

        engine
            .settle_strength_file_replacement(&still[0].session_id, still[0].revision)
            .unwrap();
        assert!(
            engine
                .owed_strength_file_replacements("", i64::MAX)
                .unwrap()
                .is_empty()
        );
    }

    /// A file that names a lift joins it only when the two spans overlap: a
    /// file named for it that ran hours after it ended is another activity.
    #[test]
    fn a_named_file_joins_a_lift_only_when_the_times_overlap() {
        let dir = TempDir::new().unwrap();
        let engine = finished_lift(&dir);
        let session = engine
            .finished_strength_session_for(LIFT_KEY)
            .unwrap()
            .unwrap();
        engine
            .db
            .execute(
                "INSERT OR IGNORE INTO activity_bodies (activity_id, date, raw) VALUES (?1, 0, '{}')",
                [LIFT_KEY],
            )
            .unwrap();
        let on = |start: i64, len: i64| {
            row_of_finished_session_on(&engine.db, &session.id, start, len).unwrap()
        };
        assert_eq!(on(LIFT_START + 60, 600).as_deref(), Some(LIFT_KEY));
        assert_eq!(on(LIFT_START - 300, 600).as_deref(), Some(LIFT_KEY));
        assert_eq!(on(LIFT_START + 3 * 3600, 3600), None);
        assert_eq!(on(LIFT_START - 3 * 3600, 600), None);
    }

    /// A set the phone missed that the watch's file supplies is in the
    /// recording's file and the kept original once it is filled, and filling
    /// sends nothing upstream on its own.
    #[test]
    fn a_fill_from_the_watch_rewrites_the_recording_file_and_kept_original() {
        let dir = TempDir::new().unwrap();
        // The app hands over its documents directory at launch, so the finish keeps the file.
        crate::net::upload_recording::set_files_root(dir.path().to_str().unwrap());
        let engine = finished_lift(&dir);
        let mut session = engine
            .finished_strength_session_for(LIFT_KEY)
            .unwrap()
            .unwrap();
        let last = session
            .exercises
            .last_mut()
            .unwrap()
            .sets
            .last_mut()
            .unwrap();
        last.done = false;
        last.done_at = None;
        let unit = engine.athlete_weight_unit().unwrap();
        let short = session.fit_session(unit).to_fit();
        std::fs::write(dir.path().join("recordings/r1.fit"), &short).unwrap();
        engine.save_strength_session(&session).unwrap();
        keep_phone_file(&engine.db, LIFT_KEY, &short).unwrap();
        assert_eq!(file_sets(&dir).len(), 2);

        let lift = crate::fit::FitWatchLift {
            session_id: session.id.clone(),
            active_sets: vec![crate::fit::FitExerciseSet {
                set_order: 0,
                exercise_category: 99,
                exercise_name: None,
                set_type: crate::fit::STORED_ACTIVE,
                repetitions: Some(15),
                weight_kg: Some(99.0),
                duration_secs: Some(30.0),
                start_time: Some(LIFT_START + 340),
                corrected_from: None,
                side: None,
            }],
        };
        assert_eq!(engine.fill_from_watch_file(LIFT_KEY, &lift).unwrap(), 1);

        assert_eq!(file_sets(&dir).len(), 3);
        let kept = crate::persistence::originals::original_of(&engine.db, LIFT_KEY)
            .unwrap()
            .unwrap();
        assert_eq!(parse_sets(&kept).len(), 3);
        let owed: i64 = engine
            .db
            .query_row(
                "SELECT file_replace_owed FROM strength_sessions WHERE id = ?1",
                [&session.id],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(owed, 0);
    }

    /// Scenario: a lift saved on the watch offline pairs with the phone's
    /// session, which holds 8, 8 and 10 reps, and the watch's own file kept
    /// beside the phone's reads 5 reps for the first set, the same 8 for the
    /// second and 0 for the third.
    ///
    /// Expected behaviour: the screen read offers 5 for the first set alone
    /// and the sets keep the athlete's own counts.
    #[test]
    fn the_finished_lift_read_offers_the_watchs_reps_beside_the_athletes_own() {
        use crate::fit::strength::{SetKind, StrengthSession as FitSession, WrittenSet};
        let dir = TempDir::new().unwrap();
        crate::net::upload_recording::set_files_root(dir.path().to_str().unwrap());
        let engine = finished_lift(&dir);
        let session = engine
            .finished_strength_session_for(LIFT_KEY)
            .unwrap()
            .unwrap();
        let ends: Vec<i64> = session
            .exercises
            .iter()
            .flat_map(|e| e.sets.iter().filter_map(|s| s.done_at))
            .collect();
        let reps = [5, 8, 0];
        let sets = ends
            .iter()
            .zip(reps.into_iter().zip([21.0, 21.0, 30.0]))
            .map(|(end, (reps, kg))| WrittenSet {
                kind: SetKind::Active,
                category: Some(PRESS.0),
                name: Some(PRESS.1),
                repetitions: Some(reps),
                weight_kg: Some(kg),
                start_offset_secs: (end - 20 - LIFT_START) as u32,
                duration_secs: 20.0,
                side: None,
            })
            .collect();
        let watch = FitSession {
            start_unix: LIFT_START,
            sets,
            heart_rate: Vec::new(),
            weight_unit: crate::strength::weight::WeightUnit::Kilogram,
        };
        crate::persistence::originals::set_aside(
            &engine.db,
            LIFT_KEY,
            crate::persistence::SourceKind::Garmin,
            "fit",
            &watch.to_fit_naming(&session.id),
            LIFT_START,
        )
        .unwrap();

        let read = crate::objects::strength::exercise_session_from(&engine.db, LIFT_KEY).unwrap();

        assert_eq!(
            read.watch_offers,
            vec![crate::FfiWatchSetOffer {
                set_order: 0,
                reps: Some(5),
                weight_kg: None
            }]
        );
        let own: Vec<_> = read.sets.iter().map(|s| s.repetitions).collect();
        assert_eq!(own, vec![Some(8), Some(8), Some(10)]);
    }

    /// Scenario: the athlete corrected a set of a finished lift, then the
    /// watch's file arrives with a set the phone never heard.
    ///
    /// Expected behaviour: nothing is filled, so a correction is never
    /// overwritten by a file the athlete has already judged.
    #[test]
    fn a_watch_file_fills_nothing_after_the_athlete_corrected_the_lift() {
        let dir = TempDir::new().unwrap();
        crate::net::upload_recording::set_files_root(dir.path().to_str().unwrap());
        let engine = finished_lift(&dir);
        let mut session = engine
            .finished_strength_session_for(LIFT_KEY)
            .unwrap()
            .unwrap();
        let last = session
            .exercises
            .last_mut()
            .unwrap()
            .sets
            .last_mut()
            .unwrap();
        last.done = false;
        last.done_at = None;
        engine.save_strength_session(&session).unwrap();
        engine
            .edit_recorded_strength_set(LIFT_KEY, &values(0, 6, 18.5), dir.path())
            .unwrap();
        let lift = crate::fit::FitWatchLift {
            session_id: session.id.clone(),
            active_sets: vec![crate::fit::FitExerciseSet {
                set_order: 0,
                exercise_category: 99,
                exercise_name: None,
                set_type: crate::fit::STORED_ACTIVE,
                repetitions: Some(15),
                weight_kg: Some(99.0),
                duration_secs: Some(30.0),
                start_time: Some(LIFT_START + 340),
                corrected_from: None,
                side: None,
            }],
        };

        assert_eq!(engine.fill_from_watch_file(LIFT_KEY, &lift).unwrap(), 0);
    }

    fn parse_sets(bytes: &[u8]) -> Vec<(u16, Option<u16>, Option<f64>)> {
        crate::fit::parse::parse_fit_strength_sets(bytes)
            .unwrap()
            .iter()
            .filter(|s| s.set_type == 0)
            .map(|s| (s.exercise_category, s.repetitions, s.weight_kg))
            .collect()
    }

    /// Expected behaviour: a set after an untimed rest keeps no duration.
    #[test]
    fn a_set_after_an_untimed_rest_keeps_no_duration() {
        let mut s = session("k");
        s.started_at = Some(0);
        s.exercises[0].sets = vec![ticked(40), ticked(170)];
        s.rests.clear();
        let rows = projected_sets(&s);
        assert_eq!(
            (rows[1].start_time, rows[1].duration_secs),
            (Some(170), None)
        );
    }
}
