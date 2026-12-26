//! The workout each entry of the athlete's plan owns.
//!
//! The one owner of `plan_workouts`. An entry never points at a saved
//! workout: using one, copying an entry, repeating it or laying a plan each
//! write a new row here, so changing or deleting the saved one never rewrites
//! a week. `body` is versioned JSON. This build reads and writes `sets`, a
//! strength workout as a saved lift holds it, and `steps`, whose body
//! `plan_steps` owns. A body of a version or shape it does not know is kept
//! byte for byte and never rewritten.
//!
//! The plan has one byte budget, [`PLAN_BYTE_BUDGET`], read by
//! [`bytes_used`]: a restore refuses a record far past it, so a write that
//! would take the plan past it is refused, and a restore never is.

use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};

use super::strength_sessions::{
    SessionExercise, SessionGroup, SessionKind, SessionSet, StrengthSession, read_session,
};

/// The bytes the athlete's plan may hold in notes and workouts. A record
/// restore reads at most `RECORD_JSON_LIMIT`, so the plan keeps well under it.
pub const PLAN_BYTE_BUDGET: u64 = 24 * 1024 * 1024;

/// The longest body a write makes. A received or restored one is never cut.
pub const MAX_BODY_BYTES: usize = 16 * 1024;

/// The shape of a strength workout's body.
pub const SETS: &str = "sets";

/// The version of a `sets` body this build writes and reads.
const SETS_VERSION: u32 = 1;

/// An entry's own workout.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlanWorkout")]
pub struct PlanWorkout {
    pub id: String,
    /// How `body` reads: `sets` for a strength workout.
    pub shape: String,
    pub sport: String,
    pub name: String,
    /// Versioned JSON, as stored.
    pub body: String,
    /// The saved workout it was copied from, kept when that one is deleted.
    pub from_workout_id: Option<String>,
    /// Unit: epoch_second.
    pub created_at: f64,
    /// Unit: epoch_second.
    pub updated_at: f64,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct SetsBody {
    v: u32,
    exercises: Vec<BodyExercise>,
    #[serde(default)]
    groups: Vec<BodyGroup>,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct BodyExercise {
    category: u16,
    #[serde(default)]
    name: Option<u16>,
    #[serde(default)]
    group: Option<u32>,
    #[serde(default)]
    rest_secs: Option<u32>,
    sets: Vec<BodySet>,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct BodySet {
    #[serde(default)]
    reps: Option<u32>,
    #[serde(default)]
    weight_kg: Option<f64>,
    #[serde(default)]
    duration_secs: Option<f64>,
    #[serde(default)]
    side: Option<String>,
    #[serde(default)]
    warm_up: bool,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct BodyGroup {
    group_no: u32,
    #[serde(default)]
    rest_secs: Option<u32>,
}

/// A lift as a `sets` body: what the athlete means to do, nothing done.
fn sets_body(session: &StrengthSession) -> String {
    let body = SetsBody {
        v: SETS_VERSION,
        exercises: session
            .exercises
            .iter()
            .map(|exercise| BodyExercise {
                category: exercise.exercise_category,
                name: exercise.exercise_name,
                group: exercise.group_no,
                rest_secs: exercise.rest_secs,
                sets: exercise
                    .sets
                    .iter()
                    .map(|set| BodySet {
                        reps: set.reps.or(set.planned_reps),
                        weight_kg: set.weight_kg.or(set.planned_weight_kg),
                        duration_secs: set.duration_secs.or(set.planned_duration_secs),
                        side: set.side.clone(),
                        warm_up: set.warm_up,
                    })
                    .collect(),
            })
            .collect(),
        groups: session
            .groups
            .iter()
            .map(|group| BodyGroup {
                group_no: group.group_no,
                rest_secs: group.rest_secs,
            })
            .collect(),
    };
    serde_json::to_string(&body).unwrap_or_default()
}

/// The exercises and groups a `sets` body holds, `None` for a body of another
/// shape or a version this build cannot read.
pub(crate) fn sets_of(workout: &PlanWorkout) -> Option<(Vec<SessionExercise>, Vec<SessionGroup>)> {
    if workout.shape != SETS {
        return None;
    }
    let body: SetsBody = serde_json::from_str(&workout.body).ok()?;
    if body.v != SETS_VERSION {
        return None;
    }
    let exercises = body
        .exercises
        .into_iter()
        .map(|exercise| SessionExercise {
            exercise_category: exercise.category,
            exercise_name: exercise.name,
            group_no: exercise.group,
            rest_secs: exercise.rest_secs,
            sets: exercise
                .sets
                .into_iter()
                .map(|set| SessionSet {
                    reps: set.reps,
                    weight_kg: set.weight_kg,
                    duration_secs: set.duration_secs,
                    side: set.side,
                    warm_up: set.warm_up,
                    planned_reps: set.reps,
                    planned_weight_kg: set.weight_kg,
                    planned_duration_secs: set.duration_secs,
                    ..SessionSet::default()
                })
                .collect(),
        })
        .collect();
    let groups = body
        .groups
        .into_iter()
        .map(|group| SessionGroup {
            group_no: group.group_no,
            rest_secs: group.rest_secs,
        })
        .collect();
    Some((exercises, groups))
}

/// Whether two bodies hold the same workout: equal as JSON, whatever order
/// their keys were written in, or equal byte for byte when either is not JSON.
pub(crate) fn same_body(a: &PlanWorkout, b: &PlanWorkout) -> bool {
    if a.shape != b.shape {
        return false;
    }
    match (
        serde_json::from_str::<serde_json::Value>(&a.body),
        serde_json::from_str::<serde_json::Value>(&b.body),
    ) {
        (Ok(a), Ok(b)) => a == b,
        _ => a.body == b.body,
    }
}

const SELECT: &str = "SELECT id, shape, sport, name, body, from_workout_id, created_at, updated_at
     FROM plan_workouts";

fn read_row(row: &rusqlite::Row<'_>) -> SqlResult<PlanWorkout> {
    Ok(PlanWorkout {
        id: row.get(0)?,
        shape: row.get(1)?,
        sport: row.get(2)?,
        name: row.get(3)?,
        body: row.get(4)?,
        from_workout_id: row.get(5)?,
        created_at: row.get::<_, i64>(6)? as f64,
        updated_at: row.get::<_, i64>(7)? as f64,
    })
}

/// One row, or `None` for an id no row holds.
pub fn read(conn: &Connection, id: &str) -> SqlResult<Option<PlanWorkout>> {
    conn.prepare_cached(&format!("{SELECT} WHERE id = ?1"))?
        .query_row([id], read_row)
        .optional()
}

pub(crate) fn mint_id() -> String {
    format!("workout-{}", super::mint_local_activity_id())
}

/// Write a row as given, over any row under its id: an Undo puts back what a
/// write answered as it was, body byte for byte.
pub(crate) fn put(conn: &Connection, workout: &PlanWorkout) -> SqlResult<()> {
    conn.execute(
        "INSERT INTO plan_workouts
             (id, shape, sport, name, body, from_workout_id, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT (id) DO UPDATE SET shape = excluded.shape, sport = excluded.sport,
             name = excluded.name, body = excluded.body,
             from_workout_id = excluded.from_workout_id, created_at = excluded.created_at,
             updated_at = excluded.updated_at",
        params![
            workout.id,
            workout.shape,
            workout.sport,
            workout.name,
            workout.body,
            workout.from_workout_id,
            workout.created_at as i64,
            workout.updated_at as i64
        ],
    )?;
    Ok(())
}

pub(crate) fn remove(conn: &Connection, id: &str) -> SqlResult<()> {
    conn.execute("DELETE FROM plan_workouts WHERE id = ?1", [id])?;
    Ok(())
}

/// The saved lift `saved_id` as a workout no row holds yet, `None` when no
/// saved lift has that id.
pub(crate) fn saved_as_workout(
    conn: &Connection,
    saved_id: &str,
    now: i64,
) -> SqlResult<Option<PlanWorkout>> {
    let Some(saved) = read_session(conn, saved_id)?.filter(|s| s.kind == SessionKind::Saved) else {
        return Ok(None);
    };
    Ok(Some(PlanWorkout {
        id: mint_id(),
        shape: SETS.to_owned(),
        sport: super::week_plan::STRENGTH_SPORT.to_owned(),
        name: saved.name.clone().unwrap_or_default(),
        body: sets_body(&saved),
        from_workout_id: Some(saved_id.to_owned()),
        created_at: now as f64,
        updated_at: now as f64,
    }))
}

/// Copy the saved lift `saved_id` as it stands now into a new row, the
/// entry's own. Refused when no saved lift has that id.
pub(crate) fn copy_saved(
    conn: &Connection,
    saved_id: &str,
    now: i64,
) -> Result<PlanWorkout, String> {
    let workout = saved_as_workout(conn, saved_id, now)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "no such saved workout".to_owned())?;
    put(conn, &workout).map_err(|e| e.to_string())?;
    Ok(workout)
}

/// Write a new workout of steps for an entry to own, its body held to what
/// this build writes and at most [`MAX_BODY_BYTES`]. A restore never comes
/// here: a body it places is kept as it is, whatever its size or version.
pub fn write_steps(
    conn: &Connection,
    sport: &str,
    name: &str,
    body: &str,
    now: i64,
) -> Result<PlanWorkout, String> {
    let body = super::plan_steps::checked_body(body, MAX_BODY_BYTES)?;
    let workout = PlanWorkout {
        id: mint_id(),
        shape: super::plan_steps::STEPS.to_owned(),
        sport: sport.trim().to_owned(),
        name: name.trim().to_owned(),
        body,
        from_workout_id: None,
        created_at: now as f64,
        updated_at: now as f64,
    };
    put(conn, &workout).map_err(|e| e.to_string())?;
    Ok(workout)
}

/// Copy the row `id`, body byte for byte, into a new row for another entry.
/// It keeps the saved workout it came from. Refused when no row has that id.
pub(crate) fn copy_row(conn: &Connection, id: &str, now: i64) -> Result<PlanWorkout, String> {
    let held = read(conn, id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "no such workout".to_owned())?;
    let workout = PlanWorkout {
        id: mint_id(),
        created_at: now as f64,
        updated_at: now as f64,
        ..held
    };
    put(conn, &workout).map_err(|e| e.to_string())?;
    Ok(workout)
}

/// Take the saved lift's sets and name as they stand now into the copy `id`
/// made from it. Refused when the copy came from no saved lift, or that lift
/// is gone.
pub(crate) fn refresh_from_saved(conn: &Connection, id: &str, now: i64) -> Result<(), String> {
    let held = read(conn, id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "no such workout".to_owned())?;
    let saved_id = held
        .from_workout_id
        .as_deref()
        .ok_or_else(|| "this workout came from no saved workout".to_owned())?;
    let fresh = saved_as_workout(conn, saved_id, now)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "no such saved workout".to_owned())?;
    put(
        conn,
        &PlanWorkout {
            id: held.id,
            created_at: held.created_at,
            ..fresh
        },
    )
    .map_err(|e| e.to_string())
}

/// The bytes the plan holds in the athlete's notes and in its workouts, names
/// and bodies. Every kind of plan text that may grow large is counted here and
/// nowhere else.
pub fn bytes_used(conn: &Connection) -> SqlResult<u64> {
    conn.query_row(
        "SELECT
             (SELECT COALESCE(SUM(LENGTH(CAST(note AS BLOB))), 0) FROM week_plan_lines)
           + (SELECT COALESCE(SUM(LENGTH(CAST(body AS BLOB)) + LENGTH(CAST(name AS BLOB))), 0)
              FROM plan_workouts)",
        [],
        |row| row.get::<_, i64>(0),
    )
    .map(|bytes| u64::try_from(bytes).unwrap_or(0))
}

/// The words a line with none is given when the saved lift it named is gone:
/// its sport's name, `WeightTraining` read as `Weight Training`.
fn sport_words(sport: &str) -> String {
    let mut words = String::new();
    for (i, c) in sport.chars().enumerate() {
        if i > 0 && c.is_uppercase() {
            words.push(' ');
        }
        words.push(c);
    }
    words
}

/// A library from before an entry owned its workout holds lines naming a saved
/// lift. Each gets a copy of the lift as it stands now, since what it was on
/// the day is not known. A lift already deleted leaves the line's words, or
/// its sport's name as words where it has none. Nothing reads the old column
/// again, so it is cleared.
pub(crate) fn copy_saved_lifts_to_entries(conn: &Connection) -> SqlResult<()> {
    let lines: Vec<(String, String, String, String, i64)> = conn
        .prepare(
            "SELECT id, saved_workout_id, sport, text, updated_at FROM week_plan_lines
             WHERE saved_workout_id IS NOT NULL AND workout_id IS NULL",
        )?
        .query_map([], |row| {
            Ok((
                row.get(0)?,
                row.get(1)?,
                row.get(2)?,
                row.get(3)?,
                row.get(4)?,
            ))
        })?
        .collect::<SqlResult<_>>()?;
    for (line, saved_id, sport, text, at) in lines {
        match saved_as_workout(conn, &saved_id, at)? {
            Some(workout) => {
                put(conn, &workout)?;
                conn.execute(
                    "UPDATE week_plan_lines SET workout_id = ?2, saved_workout_id = NULL
                     WHERE id = ?1",
                    params![line, workout.id],
                )?;
            }
            None => {
                let words = if text.trim().is_empty() {
                    sport_words(&sport)
                } else {
                    text
                };
                conn.execute(
                    "UPDATE week_plan_lines SET text = ?2, saved_workout_id = NULL WHERE id = ?1",
                    params![line, words],
                )?;
            }
        }
    }
    Ok(())
}

#[cfg(test)]
#[path = "tests/plan_workouts.rs"]
mod tests;
