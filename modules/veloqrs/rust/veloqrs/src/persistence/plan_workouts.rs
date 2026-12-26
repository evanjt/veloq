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

/// Every row, oldest first.
pub(crate) fn all(conn: &Connection) -> SqlResult<Vec<PlanWorkout>> {
    conn.prepare_cached(&format!("{SELECT} ORDER BY created_at, id"))?
        .query_map([], read_row)?
        .collect()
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

/// The saved workout `saved_id`, a library row or a saved lift, as a workout
/// no row holds yet, `None` when none has that id.
pub(crate) fn saved_as_workout(
    conn: &Connection,
    saved_id: &str,
    now: i64,
) -> SqlResult<Option<PlanWorkout>> {
    if let Some(library) = library_row(conn, saved_id)? {
        return Ok(Some(PlanWorkout {
            id: mint_id(),
            from_workout_id: Some(saved_id.to_owned()),
            created_at: now as f64,
            updated_at: now as f64,
            ..library
        }));
    }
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

/// Copy the saved workout `saved_id` as it stands now into a new row, the
/// entry's own. Refused when no saved workout has that id.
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

/// Write a new workout of sets for an entry to own, from a builder's
/// exercises and groups. The checks a saved lift gets run here too: a known
/// exercise, and every set planned and none done. It needs one exercise with
/// one set, and its body is at most [`MAX_BODY_BYTES`]. The entry's time is
/// never worked out from the sets.
pub fn write_sets(
    conn: &Connection,
    name: &str,
    exercises: Vec<SessionExercise>,
    groups: Vec<SessionGroup>,
    now: i64,
) -> Result<PlanWorkout, String> {
    let session =
        super::strength_saved::drafted_session(exercises, groups).map_err(|e| e.to_string())?;
    if session
        .exercises
        .iter()
        .all(|exercise| exercise.sets.is_empty())
    {
        return Err("a workout needs an exercise with a set".to_owned());
    }
    let body = sets_body(&session);
    if body.len() > MAX_BODY_BYTES {
        return Err("this workout is too long to keep in the plan".to_owned());
    }
    let workout = PlanWorkout {
        id: mint_id(),
        shape: SETS.to_owned(),
        sport: super::week_plan::STRENGTH_SPORT.to_owned(),
        name: name.trim().to_owned(),
        body,
        from_workout_id: None,
        created_at: now as f64,
        updated_at: now as f64,
    };
    put(conn, &workout).map_err(|e| e.to_string())?;
    Ok(workout)
}

/// Remove the row `id` when no entry holds it: a workout built and then never
/// used. A row an entry holds is kept.
pub fn discard_unused(conn: &Connection, id: &str) -> SqlResult<()> {
    conn.execute(
        "DELETE FROM plan_workouts WHERE id = ?1
           AND NOT EXISTS (SELECT 1 FROM week_plan_lines WHERE workout_id = ?1)",
        [id],
    )?;
    Ok(())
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

/// Take the saved workout's body and name as they stand now into the copy `id`
/// made from it. Refused when the copy came from no saved workout, or that one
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

/// A saved workout of the athlete's library: a row that no entry owns.
pub(crate) fn library_row(conn: &Connection, id: &str) -> SqlResult<Option<PlanWorkout>> {
    conn.prepare_cached(&format!("{SELECT} WHERE id = ?1 AND library = 1"))?
        .query_row([id], read_row)
        .optional()
}

/// Make the row `id` a saved workout, one no entry owns.
pub(crate) fn mark_saved(conn: &Connection, id: &str) -> SqlResult<()> {
    conn.execute("UPDATE plan_workouts SET library = 1 WHERE id = ?1", [id])?;
    Ok(())
}

/// A saved workout as the list of them reads, endurance and strength alike.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlanLibraryEntry")]
pub struct LibraryEntry {
    pub id: String,
    /// How the workout reads: `steps` or `sets`.
    pub shape: String,
    pub sport: String,
    pub name: String,
    /// The last time an entry took a copy of it, or when it was made.
    /// Unit: epoch_second.
    pub last_used_at: f64,
}

/// The saved workouts, the one used last first. A strength workout is read
/// from the saved lifts, an endurance one from its library row.
pub fn library(conn: &Connection) -> SqlResult<Vec<LibraryEntry>> {
    let mut entries: Vec<LibraryEntry> = conn
        .prepare(
            "SELECT w.id, w.shape, w.sport, w.name,
                    COALESCE((SELECT MAX(c.created_at) FROM plan_workouts c
                              WHERE c.from_workout_id = w.id), w.created_at)
             FROM plan_workouts w WHERE w.library = 1",
        )?
        .query_map([], |row| {
            Ok(LibraryEntry {
                id: row.get(0)?,
                shape: row.get(1)?,
                sport: row.get(2)?,
                name: row.get(3)?,
                last_used_at: row.get::<_, i64>(4)? as f64,
            })
        })?
        .collect::<SqlResult<_>>()?;
    for lift in super::strength::saved::saved_workouts(conn)? {
        entries.push(LibraryEntry {
            id: lift.id,
            shape: SETS.to_owned(),
            sport: super::week_plan::STRENGTH_SPORT.to_owned(),
            name: lift.name,
            last_used_at: lift.last_used_at.unwrap_or(lift.created_at) as f64,
        });
    }
    entries.sort_by(|a, b| {
        b.last_used_at
            .total_cmp(&a.last_used_at)
            .then_with(|| a.name.cmp(&b.name))
            .then_with(|| a.id.cmp(&b.id))
    });
    Ok(entries)
}

/// Keep the endurance workout `id` of an entry as a saved one under `name`,
/// a row of its own that no entry shares.
pub fn save_for_reuse(
    conn: &Connection,
    id: &str,
    name: &str,
    now: i64,
) -> Result<PlanWorkout, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("a saved workout needs a name".to_owned());
    }
    let held = read(conn, id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "no such workout".to_owned())?;
    if held.shape != super::plan_steps::STEPS {
        return Err("only a workout of steps is saved here".to_owned());
    }
    let before = bytes_used(conn).map_err(|e| e.to_string())?;
    let saved = PlanWorkout {
        id: mint_id(),
        name: name.to_owned(),
        from_workout_id: None,
        created_at: now as f64,
        updated_at: now as f64,
        ..held
    };
    put(conn, &saved).map_err(|e| e.to_string())?;
    mark_saved(conn, &saved.id).map_err(|e| e.to_string())?;
    let after = bytes_used(conn).map_err(|e| e.to_string())?;
    if after > PLAN_BYTE_BUDGET && after > before {
        return Err(super::week_plan::WeekPlanRefusal::PlanFull.to_string());
    }
    Ok(saved)
}

/// Keep `body`, a workout of steps read from a file, as a saved workout under `name`.
pub fn save_steps_for_reuse(
    conn: &Connection,
    sport: &str,
    name: &str,
    body: &str,
    now: i64,
) -> Result<PlanWorkout, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("a saved workout needs a name".to_owned());
    }
    if super::plan_steps::endurance_sport(sport).is_none() {
        return Err("only a run, ride or swim holds steps".to_owned());
    }
    let before = bytes_used(conn).map_err(|e| e.to_string())?;
    let saved = write_steps(conn, sport, name, body, now)?;
    mark_saved(conn, &saved.id).map_err(|e| e.to_string())?;
    let after = bytes_used(conn).map_err(|e| e.to_string())?;
    if after > PLAN_BYTE_BUDGET && after > before {
        return Err(super::week_plan::WeekPlanRefusal::PlanFull.to_string());
    }
    Ok(saved)
}

/// Change the saved workout `id`: its name, its steps, or both. Only its own
/// row is written. Answers the row as it now stands.
pub fn change_library(
    conn: &Connection,
    id: &str,
    name: Option<&str>,
    body: Option<&str>,
    now: i64,
) -> Result<PlanWorkout, String> {
    let held = library_row(conn, id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "no such saved workout".to_owned())?;
    let name = match name.map(str::trim) {
        Some("") => return Err("a saved workout needs a name".to_owned()),
        Some(name) => name.to_owned(),
        None => held.name.clone(),
    };
    let body = match body {
        Some(body) => super::plan_steps::checked_body(body, MAX_BODY_BYTES)?,
        None => held.body.clone(),
    };
    let before = bytes_used(conn).map_err(|e| e.to_string())?;
    let changed = PlanWorkout {
        name,
        body,
        updated_at: now as f64,
        ..held
    };
    put(conn, &changed).map_err(|e| e.to_string())?;
    let after = bytes_used(conn).map_err(|e| e.to_string())?;
    if after > PLAN_BYTE_BUDGET && after > before {
        return Err(super::week_plan::WeekPlanRefusal::PlanFull.to_string());
    }
    Ok(changed)
}

/// Copy the saved workout `id`, body byte for byte, as a new saved one named
/// `name`. Refused when no saved workout of steps has that id.
pub fn duplicate_library(
    conn: &Connection,
    id: &str,
    name: &str,
    now: i64,
) -> Result<PlanWorkout, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("a saved workout needs a name".to_owned());
    }
    let held = library_row(conn, id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "no such saved workout".to_owned())?;
    let before = bytes_used(conn).map_err(|e| e.to_string())?;
    let copy = PlanWorkout {
        id: mint_id(),
        name: name.to_owned(),
        from_workout_id: None,
        created_at: now as f64,
        updated_at: now as f64,
        ..held
    };
    put(conn, &copy).map_err(|e| e.to_string())?;
    mark_saved(conn, &copy.id).map_err(|e| e.to_string())?;
    let after = bytes_used(conn).map_err(|e| e.to_string())?;
    if after > PLAN_BYTE_BUDGET && after > before {
        return Err(super::week_plan::WeekPlanRefusal::PlanFull.to_string());
    }
    Ok(copy)
}

/// Delete the saved workout `id`, its own row alone: every copy keeps its
/// steps. Refused when no saved workout has that id.
pub fn delete_library(conn: &Connection, id: &str) -> Result<(), String> {
    let gone = conn
        .execute("DELETE FROM plan_workouts WHERE id = ?1 AND library = 1", [id])
        .map_err(|e| e.to_string())?;
    if gone == 0 {
        return Err("no such saved workout".to_owned());
    }
    Ok(())
}

/// The bytes the plan holds in the athlete's notes, in its workouts, names
/// and bodies, in their changes to received events, in what its links to a
/// calendar hold, and in their saved plans. Every kind of plan text that may
/// grow large is counted here and nowhere else.
pub fn bytes_used(conn: &Connection) -> SqlResult<u64> {
    conn.query_row(
        &format!(
            "SELECT
             (SELECT COALESCE(SUM(LENGTH(CAST(note AS BLOB))), 0) FROM week_plan_lines)
           + (SELECT COALESCE(SUM(LENGTH(CAST(body AS BLOB)) + LENGTH(CAST(name AS BLOB))), 0)
              FROM plan_workouts)
           + (SELECT COALESCE(SUM(LENGTH(CAST(fields AS BLOB)) + LENGTH(CAST(base AS BLOB))
                 + COALESCE(LENGTH(CAST(words_edit AS BLOB)), 0)
                 + COALESCE(LENGTH(CAST(name AS BLOB)), 0)), 0)
              FROM plan_stand_ins)
           + (SELECT COALESCE(SUM(LENGTH(CAST(entries AS BLOB)) + LENGTH(CAST(name AS BLOB))), 0)
              FROM plan_templates)
           + ({})",
            super::plan_links::BYTES_SQL
        ),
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
