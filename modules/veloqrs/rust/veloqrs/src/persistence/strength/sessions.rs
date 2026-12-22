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
    "strength_session_heart_rate",
];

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
}

impl SessionKind {
    pub fn as_str(self) -> &'static str {
        match self {
            SessionKind::Live => "live",
            SessionKind::Finished => "finished",
            SessionKind::Saved => "saved",
            SessionKind::Removed => "removed",
        }
    }

    fn parse(text: &str) -> Option<SessionKind> {
        match text {
            "live" => Some(SessionKind::Live),
            "finished" => Some(SessionKind::Finished),
            "saved" => Some(SessionKind::Saved),
            "removed" => Some(SessionKind::Removed),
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

    /// The session as the FIT writer takes it: done working sets (warm-ups stay in the
    /// session) and the rests between them in the order they happened, the readings, and
    /// the unit the athlete reads weights in.
    pub fn fit_session(&self, unit: WeightUnit) -> crate::fit::strength::StrengthSession {
        use crate::fit::strength::{SetKind, WrittenSet};
        let start = self.started_at.unwrap_or(self.created_at);
        let offset = |at: i64| u32::try_from((at - start).max(0)).unwrap_or(u32::MAX);
        let mut sets: Vec<WrittenSet> = Vec::new();
        for exercise in &self.exercises {
            for set in exercise.sets.iter().filter(|s| s.done && !s.warm_up) {
                let duration = set.duration_secs.unwrap_or(0.0);
                let end = set.done_at.map_or(0, offset);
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
                    start_offset_secs: end.saturating_sub(duration.round() as u32),
                    duration_secs: duration,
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
    for exercise in &session.exercises {
        for set in exercise.sets.iter().filter(|s| s.done && !s.warm_up) {
            sets.push(FitExerciseSet {
                set_order: order,
                exercise_category: exercise.exercise_category,
                exercise_name: exercise.exercise_name,
                set_type: 0,
                repetitions: set.reps.and_then(|r| u16::try_from(r).ok()),
                weight_kg: set.weight_kg,
                duration_secs: set.duration_secs,
                start_time: set.done_at,
                corrected_from: None,
            });
            order += 1;
        }
    }
    sets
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
        .filter(|table| **table != HEART_RATE_TABLE)
    {
        conn.execute(&format!("DELETE FROM {table} WHERE session_id = ?1"), [id])?;
    }
    conn.execute(
        "INSERT OR REPLACE INTO strength_sessions
         (id, kind, name, activity_key, intervals_id, started_at, ended_at,
          last_used_at, created_at, current_exercise, current_set, rest_started_at, notes,
          rest_target_secs)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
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
          warm_up, planned_reps, planned_weight_kg, planned_duration_secs, done, done_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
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

pub(crate) fn read_session(conn: &Connection, id: &str) -> SqlResult<Option<StrengthSession>> {
    let head = conn
        .query_row(
            "SELECT kind, name, activity_key, intervals_id, started_at, ended_at,
                    last_used_at, created_at, current_exercise, current_set,
                    rest_started_at, notes, rest_target_secs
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
                planned_reps, planned_weight_kg, planned_duration_secs, done, done_at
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

/// The unit the athlete reads and enters weight in, read on any connection.
pub(crate) fn athlete_weight_unit_on(
    conn: &Connection,
) -> SqlResult<crate::strength::weight::WeightUnit> {
    let system = crate::persistence::settings::unit_system_on(conn);
    Ok(crate::strength::weight::WeightUnit::for_system(Some(
        system,
    )))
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
            let target =
                crate::persistence::activities::pooled::claiming_key(&self.db, intervals_id)
                    .unwrap_or_else(|| intervals_id.to_string());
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
        Ok(true)
    }

    /// An activity key is about to leave the library for another that stands
    /// for the same ride: the finished sessions held under `from` follow it to
    /// `to`, so removing `from` cannot orphan them. Run inside the caller's
    /// transaction, before the rows under `from` go.
    pub(in crate::persistence) fn rehome_sessions_held_by(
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
        self.db
            .execute(
                &format!(
                    "INSERT OR REPLACE INTO {table} ({}) VALUES ({marks})",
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
}
