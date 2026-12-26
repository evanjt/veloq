//! The athlete's saved plans: weeks of sessions and notes kept for reuse.
//!
//! The one owner of `plan_templates`. A plan holds its own copy of every
//! workout in it, steps and sets alike, so changing or deleting a saved
//! workout never changes a plan, and laying a plan writes a new workout row
//! for each entry. `entries` is versioned JSON: the number of weeks and each
//! entry with its week number and weekday. A body of a version this build does
//! not know is listed, kept byte for byte, and neither edited nor laid.
//!
//! The limits, [`MAX_TEMPLATE_BYTES`], [`MAX_TEMPLATE_WEEKS`] and
//! [`MAX_TEMPLATES`], hold on writing and never on restoring.

use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};
use serde_json::Value;

use super::plan_workouts::{PLAN_BYTE_BUDGET, PlanWorkout, bytes_used};
use super::week_plan::{MAX_LINES_PER_WEEK, WeekPlanKind, WeekPlanRefusal};

/// The most a plan's entries take, as stored.
/// Unit: byte.
pub const MAX_TEMPLATE_BYTES: usize = 64 * 1024;

/// The most weeks a plan holds.
/// Unit: week.
pub const MAX_TEMPLATE_WEEKS: u32 = 52;

/// The most plans the athlete keeps.
/// Unit: count.
pub const MAX_TEMPLATES: usize = 200;

/// The longest name a plan takes.
const MAX_NAME_CHARS: usize = 80;

/// The version of `entries` this build writes and reads.
const ENTRIES_VERSION: u32 = 1;

/// A workout as a plan holds it: a full copy, never a pointer.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlanTemplateWorkout")]
pub struct TemplateWorkout {
    /// How `body` reads: `steps` or `sets`.
    pub shape: String,
    pub sport: String,
    #[serde(default)]
    pub name: String,
    /// Versioned JSON, kept as it was copied.
    pub body: String,
    /// The saved workout it was copied from, kept when that one is deleted.
    #[serde(default)]
    pub from_workout_id: Option<String>,
}

impl TemplateWorkout {
    /// The copy a plan keeps of an entry's workout.
    pub(crate) fn of(workout: &PlanWorkout) -> Self {
        Self {
            shape: workout.shape.clone(),
            sport: workout.sport.clone(),
            name: workout.name.clone(),
            body: workout.body.clone(),
            from_workout_id: workout.from_workout_id.clone(),
        }
    }

    /// The workout an entry laid from the plan owns, under `id`.
    pub(crate) fn as_workout(&self, id: String, now: i64) -> PlanWorkout {
        PlanWorkout {
            id,
            shape: self.shape.clone(),
            sport: self.sport.clone(),
            name: self.name.clone(),
            body: self.body.clone(),
            from_workout_id: self.from_workout_id.clone(),
            created_at: now as f64,
            updated_at: now as f64,
        }
    }
}

/// One entry of a saved plan: a session, or a note on a day.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlanTemplateEntry")]
pub struct TemplateEntry {
    /// The plan's week it is in, the first being 1.
    /// Unit: count.
    pub week: u32,
    /// The day of that week, 0 for Monday, `None` for any day of it.
    /// Unit: index.
    #[serde(default)]
    pub weekday: Option<u32>,
    /// The days it runs past its first, 0 for one day.
    /// Unit: day.
    #[serde(default)]
    pub span_days: u32,
    #[serde(default)]
    pub kind: WeekPlanKind,
    pub sport: String,
    #[serde(default)]
    pub text: String,
    /// The athlete's yes to following the words' steps.
    #[serde(default)]
    pub follow: bool,
    /// Local `HH:MM`.
    #[serde(default)]
    pub starts_at: Option<String>,
    /// Unit: second.
    #[serde(default)]
    pub planned_seconds: Option<f64>,
    /// Unit: metre.
    #[serde(default)]
    pub planned_metres: Option<f64>,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub only_in_veloq: bool,
    #[serde(default)]
    pub workout: Option<TemplateWorkout>,
}

/// A saved plan in full.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlanTemplate")]
pub struct PlanTemplate {
    pub id: String,
    pub name: String,
    /// Unit: week.
    pub weeks: u32,
    /// By week, then any day before each weekday, in the order written.
    pub entries: Vec<TemplateEntry>,
    /// False for a plan a later build wrote: listed and kept, never changed or laid.
    pub readable: bool,
    /// Unit: epoch_second.
    pub created_at: f64,
    /// Unit: epoch_second.
    pub updated_at: f64,
}

/// A saved plan as the list of them reads.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlanTemplateSummary")]
pub struct PlanTemplateSummary {
    pub id: String,
    pub name: String,
    /// Unit: week.
    pub weeks: u32,
    /// Unit: count.
    pub entries: u32,
    pub readable: bool,
    /// Unit: epoch_second.
    pub updated_at: f64,
}

#[derive(serde::Serialize, serde::Deserialize)]
struct Body {
    v: u32,
    weeks: u32,
    #[serde(default)]
    entries: Vec<TemplateEntry>,
}

/// The weeks and entries a stored body holds, `None` for a version or shape
/// this build cannot read.
fn parse(text: &str) -> Option<(u32, Vec<TemplateEntry>)> {
    let version = serde_json::from_str::<Value>(text)
        .ok()?
        .get("v")
        .and_then(Value::as_u64)?;
    if version != u64::from(ENTRIES_VERSION) {
        return None;
    }
    let body: Body = serde_json::from_str(text).ok()?;
    Some((body.weeks, body.entries))
}

const SELECT: &str = "SELECT id, name, entries, created_at, updated_at FROM plan_templates";

fn read_row(row: &rusqlite::Row<'_>) -> SqlResult<PlanTemplate> {
    let stored: String = row.get(2)?;
    let (readable, weeks, entries) = match parse(&stored) {
        Some((weeks, entries)) => (true, weeks, entries),
        None => (false, 0, Vec::new()),
    };
    Ok(PlanTemplate {
        id: row.get(0)?,
        name: row.get(1)?,
        weeks,
        entries,
        readable,
        created_at: row.get::<_, i64>(3)? as f64,
        updated_at: row.get::<_, i64>(4)? as f64,
    })
}

/// Every saved plan, the one changed last first.
pub fn list(conn: &Connection) -> SqlResult<Vec<PlanTemplateSummary>> {
    conn.prepare_cached(&format!("{SELECT} ORDER BY updated_at DESC, name, id"))?
        .query_map([], read_row)?
        .map(|plan| {
            plan.map(|plan| PlanTemplateSummary {
                entries: u32::try_from(plan.entries.len()).unwrap_or(u32::MAX),
                id: plan.id,
                name: plan.name,
                weeks: plan.weeks,
                readable: plan.readable,
                updated_at: plan.updated_at,
            })
        })
        .collect()
}

/// One saved plan, or `None` for an id no plan has.
pub fn read(conn: &Connection, id: &str) -> SqlResult<Option<PlanTemplate>> {
    conn.prepare_cached(&format!("{SELECT} WHERE id = ?1"))?
        .query_row([id], read_row)
        .optional()
}

/// One saved plan this build can change, refused for an unknown id or a plan
/// a later build wrote.
pub(crate) fn readable(conn: &Connection, id: &str) -> Result<PlanTemplate, String> {
    let plan = read(conn, id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "no such saved plan".to_owned())?;
    if !plan.readable {
        return Err("This plan was saved by a newer version of Veloq.".to_owned());
    }
    Ok(plan)
}

fn mint_id() -> String {
    format!("plan-template-{}", super::mint_local_activity_id())
}

fn checked_name(name: &str) -> Result<String, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("a saved plan needs a name".to_owned());
    }
    if name.chars().count() > MAX_NAME_CHARS {
        return Err(format!(
            "a saved plan's name is at most {MAX_NAME_CHARS} characters"
        ));
    }
    Ok(name.to_owned())
}

/// The stored body of a plan of `weeks` weeks holding `entries`, sorted by
/// week and day, held to the limits a write keeps.
fn checked_body(weeks: u32, mut entries: Vec<TemplateEntry>) -> Result<String, String> {
    if weeks == 0 || weeks > MAX_TEMPLATE_WEEKS {
        return Err(format!(
            "a saved plan holds 1 to {MAX_TEMPLATE_WEEKS} weeks"
        ));
    }
    for entry in &entries {
        if entry.week == 0 || entry.week > weeks {
            return Err("an entry is on a week the plan does not hold".to_owned());
        }
        if entry.weekday.is_some_and(|day| day > 6) {
            return Err("an entry's day is inside its week".to_owned());
        }
        match entry.kind {
            WeekPlanKind::Session => {}
            WeekPlanKind::Note if entry.weekday.is_some() => {}
            _ => return Err("a saved plan holds sessions, and notes on a day".to_owned()),
        }
    }
    // Any day first, then each weekday, keeping the order within each.
    entries.sort_by_key(|entry| (entry.week, entry.weekday.map_or(0, |day| day + 1)));
    for week in 1..=weeks {
        if entries.iter().filter(|entry| entry.week == week).count() > MAX_LINES_PER_WEEK {
            return Err(format!(
                "Week {week} of the plan is full ({MAX_LINES_PER_WEEK} entries)"
            ));
        }
    }
    let body = serde_json::to_string(&Body {
        v: ENTRIES_VERSION,
        weeks,
        entries,
    })
    .map_err(|e| e.to_string())?;
    if body.len() > MAX_TEMPLATE_BYTES {
        return Err("This plan is too long to keep. Remove some entries or weeks.".to_owned());
    }
    Ok(body)
}

/// Write the row as given, refused when the plan's notes and workouts would
/// pass their byte budget.
fn put(
    conn: &Connection,
    id: &str,
    name: &str,
    body: &str,
    stamps: (i64, i64),
) -> Result<(), String> {
    let before = bytes_used(conn).map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO plan_templates (id, name, entries, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (id) DO UPDATE SET name = excluded.name, entries = excluded.entries,
             updated_at = excluded.updated_at",
        params![id, name, body, stamps.0, stamps.1],
    )
    .map_err(|e| e.to_string())?;
    let after = bytes_used(conn).map_err(|e| e.to_string())?;
    if after > PLAN_BYTE_BUDGET && after > before {
        return Err(WeekPlanRefusal::PlanFull.to_string());
    }
    Ok(())
}

fn room_for_one_more(conn: &Connection) -> Result<(), String> {
    let held: i64 = conn
        .query_row("SELECT COUNT(*) FROM plan_templates", [], |row| row.get(0))
        .map_err(|e| e.to_string())?;
    if usize::try_from(held).unwrap_or(usize::MAX) >= MAX_TEMPLATES {
        return Err(format!(
            "Veloq keeps {MAX_TEMPLATES} plans at most. Delete one to save another."
        ));
    }
    Ok(())
}

fn held(conn: &Connection, id: &str) -> Result<PlanTemplate, String> {
    read(conn, id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "no such saved plan".to_owned())
}

/// Write a new plan, or replace the weeks and entries of the plan `id`.
pub(crate) fn write(
    conn: &Connection,
    id: Option<&str>,
    name: &str,
    weeks: u32,
    entries: Vec<TemplateEntry>,
    now: i64,
) -> Result<PlanTemplate, String> {
    let name = checked_name(name)?;
    let body = checked_body(weeks, entries)?;
    let (id, created) = match id {
        Some(id) => {
            let before = readable(conn, id)?;
            (before.id, before.created_at as i64)
        }
        None => {
            room_for_one_more(conn)?;
            (mint_id(), now)
        }
    };
    put(conn, &id, &name, &body, (created, now))?;
    held(conn, &id)
}

/// A new empty plan of `weeks` weeks.
pub fn create(conn: &Connection, name: &str, weeks: u32, now: i64) -> Result<PlanTemplate, String> {
    write(conn, None, name, weeks, Vec::new(), now)
}

/// Give the plan `id` a new name. Its body is kept byte for byte.
pub fn rename(conn: &Connection, id: &str, name: &str, now: i64) -> Result<PlanTemplate, String> {
    let name = checked_name(name)?;
    let gone = conn
        .execute(
            "UPDATE plan_templates SET name = ?2, updated_at = ?3 WHERE id = ?1",
            params![id, name, now],
        )
        .map_err(|e| e.to_string())?;
    if gone == 0 {
        return Err("no such saved plan".to_owned());
    }
    held(conn, id)
}

/// Copy the plan `id`, body byte for byte, as a new plan named `name`.
pub fn duplicate(
    conn: &Connection,
    id: &str,
    name: &str,
    now: i64,
) -> Result<PlanTemplate, String> {
    let name = checked_name(name)?;
    let body: String = conn
        .query_row(
            "SELECT entries FROM plan_templates WHERE id = ?1",
            [id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "no such saved plan".to_owned())?;
    room_for_one_more(conn)?;
    let copy = mint_id();
    put(conn, &copy, &name, &body, (now, now))?;
    held(conn, &copy)
}

/// Delete the plan `id` alone: every entry laid from it stays.
pub fn delete(conn: &Connection, id: &str) -> Result<(), String> {
    let gone = conn
        .execute("DELETE FROM plan_templates WHERE id = ?1", [id])
        .map_err(|e| e.to_string())?;
    if gone == 0 {
        return Err("no such saved plan".to_owned());
    }
    Ok(())
}

/// Change the number of weeks the plan `id` holds. Fewer weeks drop the
/// entries of the weeks taken off.
pub fn set_weeks(
    conn: &Connection,
    id: &str,
    weeks: u32,
    now: i64,
) -> Result<PlanTemplate, String> {
    let plan = readable(conn, id)?;
    let entries = plan
        .entries
        .into_iter()
        .filter(|entry| entry.week <= weeks)
        .collect();
    write(conn, Some(id), &plan.name, weeks, entries, now)
}

/// Place a plan a backup carried, as it was: no limit is held, and a body of
/// any version is kept byte for byte. A plan held here under its id is kept
/// when it changed later than the backup's.
pub(crate) fn place(
    conn: &Connection,
    values: &serde_json::Map<String, Value>,
) -> Result<bool, String> {
    let text = |key: &str| values.get(key).and_then(Value::as_str).map(str::to_owned);
    let integer = |key: &str| values.get(key).and_then(Value::as_i64).unwrap_or(0);
    // A row with no id, name or body holds nothing to place.
    let (Some(id), Some(name), Some(entries)) = (text("id"), text("name"), text("entries")) else {
        return Ok(true);
    };
    conn.execute(
        "INSERT INTO plan_templates (id, name, entries, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (id) DO UPDATE SET name = excluded.name, entries = excluded.entries,
             created_at = excluded.created_at, updated_at = excluded.updated_at
         WHERE excluded.updated_at > plan_templates.updated_at",
        params![
            id,
            name,
            entries,
            integer("created_at"),
            integer("updated_at")
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(true)
}
