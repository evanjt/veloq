//! The athlete's own week plan: a short list of lines for a week, each on a
//! day of it or on none.
//!
//! The one owner of the list. A line holds a sport and a text, a saved
//! strength workout, or both, and nothing scored: no done mark, no state but
//! the activity recorded from it. Every write goes through [`apply`], which
//! answers the lines as they stood before and as they stand after, so an Undo
//! is a [`WeekPlanCommand::Restore`] of the before and a remove of the rest.
//! A fill is previewed by [`fill_preview`], which writes nothing.

use chrono::{Datelike, Duration, NaiveDate};
use rusqlite::{Connection, OptionalExtension, params};

use super::name_fold::fold_name;
use crate::strength::endurance_line::{
    DistanceUnits, EnduranceLineReading, EnduranceSport, EnduranceStepKind, read_endurance_line,
};

/// The most lines one week holds.
pub const MAX_LINES_PER_WEEK: usize = 30;
/// The longest a line's text may be, counted in characters after it is trimmed.
pub const MAX_TEXT_CHARS: usize = 200;
/// The longest a sport may be, counted in characters after it is trimmed.
pub const MAX_SPORT_CHARS: usize = 40;

/// The sport of a line that holds a saved workout.
pub const STRENGTH_SPORT: &str = "WeightTraining";

const DAY_FORMAT: &str = "%Y-%m-%d";

/// One line of the athlete's week plan.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWeekPlanLine")]
pub struct WeekPlanLine {
    pub id: String,
    /// The Monday of the line's week.
    /// Unit: iso_date.
    pub week: String,
    /// The day inside the week the line is on, `None` for any day of it.
    /// Unit: iso_date.
    pub day: Option<String>,
    /// The activity type the line is for, `Ride`, `Run` and so on.
    pub sport: String,
    /// What the athlete wrote, trimmed. Empty for a line that is only a saved
    /// workout.
    pub text: String,
    /// The saved strength workout the line starts from.
    pub saved_workout_id: Option<String>,
    /// The saved workout's name as it stands now, `None` when the line has no
    /// saved workout or the workout was deleted.
    pub saved_workout_name: Option<String>,
    /// The past activity a fill copied the line from, so a copied strength
    /// session can start from its sets.
    pub copied_from_activity_id: Option<String>,
    /// The activity recorded from the line.
    pub recorded_activity_id: Option<String>,
    /// The steps the line's text reads as for its sport, read from the stored
    /// text each time and never stored. Empty when the line stays text.
    pub steps: Vec<WeekPlanStep>,
    /// Whether the athlete accepted `steps`, so a recording of the line follows
    /// them. Never true for a line with no steps.
    pub follow: bool,
    /// Where the line sits among its week's lines, in the order they were added.
    /// Unit: count.
    pub position: u32,
    /// Unit: epoch_second.
    pub created_at: f64,
    /// Unit: epoch_second.
    pub updated_at: f64,
}

/// One step a line's text reads as.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWeekPlanStep")]
pub struct WeekPlanStep {
    /// A rest between works, not a work.
    pub rest: bool,
    /// The step's time, `None` when it is set by distance or waits.
    /// Unit: second.
    pub seconds: Option<f64>,
    /// The step's distance, `None` when it is set by time or waits.
    /// Unit: metre.
    pub metres: Option<f64>,
    /// The words of the line the step came from, targets included.
    pub text: String,
}

/// A line as the athlete writes it, or as a fill offers it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWeekPlanDraft")]
pub struct WeekPlanDraft {
    /// Any day of the line's week.
    /// Unit: iso_date.
    pub week: String,
    /// A day inside that week, `None` for any day of it.
    /// Unit: iso_date.
    #[serde(default)]
    pub day: Option<String>,
    pub sport: String,
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub saved_workout_id: Option<String>,
    #[serde(default)]
    pub copied_from_activity_id: Option<String>,
    /// The athlete's yes to following the line's steps. `None` leaves an
    /// edited line's yes as it is while its reading is the same, and a new
    /// line without one. A yes on a line with no steps is not kept.
    #[serde(default)]
    pub follow: Option<bool>,
}

/// A write to the week plan.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWeekPlanCommand")]
pub enum WeekPlanCommand {
    /// Add a line at the end of its week.
    Add {
        draft: WeekPlanDraft,
    },
    /// Change a line's text, sport, saved workout, week or day. The activity
    /// recorded from it stays joined.
    Edit {
        id: String,
        draft: WeekPlanDraft,
    },
    Remove {
        id: String,
    },
    /// Put lines back exactly as a write's `before` answered them.
    Restore {
        lines: Vec<WeekPlanLine>,
    },
    /// Move a dated line by a number of days, into another week when it
    /// crosses one. With `with_later` the dated lines after it move too, all
    /// but those already recorded from.
    Move {
        id: String,
        days: i32,
        with_later: bool,
    },
    /// Add the drafts a fill offered for `week`, in one transaction, leaving
    /// out any already on the list.
    Fill {
        week: String,
        drafts: Vec<WeekPlanDraft>,
    },
    /// Join the activity recorded from a line to it. A line that is not on
    /// the list is refused.
    Record {
        id: String,
        activity_id: String,
    },
}

/// What a write did: the lines it touched as they stood before, and as they
/// stand after. A line added has no before, a line removed no after.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWeekPlanChange")]
pub struct WeekPlanChange {
    pub before: Vec<WeekPlanLine>,
    pub after: Vec<WeekPlanLine>,
}

/// What filling a week from another would add. Nothing is written.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWeekPlanFill")]
pub struct WeekPlanFill {
    /// The Monday of the week the lines come from.
    /// Unit: iso_date.
    pub from_week: String,
    /// The Sunday of that week.
    /// Unit: iso_date.
    pub from_end: String,
    /// Whether the lines are that week's activities, because it held no list.
    pub from_activities: bool,
    /// The lines on offer, each on the same weekday of the week filled, none
    /// already on its list.
    pub lines: Vec<WeekPlanDraft>,
}

fn parse_day(text: &str) -> Result<NaiveDate, String> {
    NaiveDate::parse_from_str(text.trim(), DAY_FORMAT).map_err(|_| format!("{text} is not a day"))
}

fn monday_of(date: NaiveDate) -> NaiveDate {
    date - Duration::days(i64::from(date.weekday().num_days_from_monday()))
}

fn iso(date: NaiveDate) -> String {
    date.format(DAY_FORMAT).to_string()
}

/// The Monday of the week `day` falls in.
pub fn week_of(day: &str) -> Result<String, String> {
    parse_day(day).map(|date| iso(monday_of(date)))
}

/// A draft as it is stored: week a Monday, the day inside it, the words
/// trimmed and within their caps, and a text or a saved workout.
#[derive(Debug, Clone, PartialEq)]
struct Checked {
    week: String,
    day: Option<String>,
    sport: String,
    text: String,
    saved_workout_id: Option<String>,
    copied_from_activity_id: Option<String>,
    /// The athlete's yes as asked, before the line's reading is checked.
    follow: Option<bool>,
}

fn present(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .map(str::to_owned)
}

fn checked(draft: &WeekPlanDraft) -> Result<Checked, String> {
    let week = monday_of(parse_day(&draft.week)?);
    let day = match draft.day.as_deref() {
        Some(day) => {
            let date = parse_day(day)?;
            if monday_of(date) != week {
                return Err("a line's day is inside its week".into());
            }
            Some(iso(date))
        }
        None => None,
    };
    let sport = draft.sport.trim();
    if sport.is_empty() {
        return Err("a line needs a sport".into());
    }
    if sport.chars().count() > MAX_SPORT_CHARS {
        return Err(format!(
            "a line's sport is at most {MAX_SPORT_CHARS} characters"
        ));
    }
    let text = draft.text.trim();
    if text.chars().count() > MAX_TEXT_CHARS {
        return Err(format!(
            "a line's text is at most {MAX_TEXT_CHARS} characters"
        ));
    }
    let saved_workout_id = present(draft.saved_workout_id.as_deref());
    if text.is_empty() && saved_workout_id.is_none() {
        return Err("a line needs a text or a saved workout".into());
    }
    // A saved workout is a strength session, so its line is stored as one whatever sport came with it.
    let sport = if saved_workout_id.is_some() {
        STRENGTH_SPORT
    } else {
        sport
    };
    Ok(Checked {
        week: iso(week),
        day,
        sport: sport.to_owned(),
        text: text.to_owned(),
        saved_workout_id,
        copied_from_activity_id: present(draft.copied_from_activity_id.as_deref()),
        follow: draft.follow,
    })
}

fn draft_of(line: &WeekPlanLine) -> WeekPlanDraft {
    WeekPlanDraft {
        week: line.week.clone(),
        day: line.day.clone(),
        sport: line.sport.clone(),
        text: line.text.clone(),
        saved_workout_id: line.saved_workout_id.clone(),
        copied_from_activity_id: line.copied_from_activity_id.clone(),
        follow: Some(line.follow),
    }
}

/// The endurance sport a line's activity type is read as, `None` for one with
/// no reading.
fn endurance_sport(sport: &str) -> Option<EnduranceSport> {
    if crate::sport::is_running(sport) {
        Some(EnduranceSport::Run)
    } else if crate::sport::is_cycling(sport) {
        Some(EnduranceSport::Bike)
    } else if crate::sport::is_swimming(sport) {
        Some(EnduranceSport::Swim)
    } else {
        None
    }
}

fn distance_units(conn: &Connection) -> DistanceUnits {
    if super::settings::unit_system_on(conn) == "imperial" {
        DistanceUnits::Imperial
    } else {
        DistanceUnits::Metric
    }
}

/// The steps a text reads as for a sport, empty when it stays text.
fn read_steps(sport: &str, text: &str, units: DistanceUnits) -> Vec<WeekPlanStep> {
    let Some(sport) = endurance_sport(sport) else {
        return Vec::new();
    };
    match read_endurance_line(text, sport, units) {
        EnduranceLineReading::Steps(steps) => steps
            .into_iter()
            .map(|step| WeekPlanStep {
                rest: step.kind == EnduranceStepKind::Rest,
                seconds: step.secs,
                metres: step.metres,
                text: step.text,
            })
            .collect(),
        EnduranceLineReading::Text => Vec::new(),
    }
}

/// The steps `text` reads as for `sport` in the athlete's distance unit, empty when the
/// line stays text. The same reading a saved line answers, for words not yet saved.
pub fn read_text_steps(conn: &Connection, sport: &str, text: &str) -> Vec<WeekPlanStep> {
    read_steps(sport, text.trim(), distance_units(conn))
}

/// Whether two readings are the same steps, whatever words they came from.
fn same_shape(a: &[WeekPlanStep], b: &[WeekPlanStep]) -> bool {
    a.len() == b.len()
        && a.iter()
            .zip(b)
            .all(|(a, b)| (a.rest, a.seconds, a.metres) == (b.rest, b.seconds, b.metres))
}

/// Whether the athlete's yes stands for a line: asked for, and the text reads.
fn accepted(conn: &Connection, line: &Checked, follow: bool) -> bool {
    follow
        && line.saved_workout_id.is_none()
        && !read_steps(&line.sport, &line.text, distance_units(conn)).is_empty()
}

/// Whether two lines say the same thing on the same day: a fill leaves out a
/// line already on the list.
fn same_line(a: &Checked, b: &Checked) -> bool {
    a.day == b.day
        && fold_name(&a.sport) == fold_name(&b.sport)
        && fold_name(&a.text) == fold_name(&b.text)
        && a.saved_workout_id == b.saved_workout_id
}

const SELECT: &str = "SELECT l.id, l.week_start, l.day, l.sport, l.text, l.saved_workout_id,
        s.name, l.copied_from_activity_id, l.recorded_activity_id, l.position,
        l.created_at, l.updated_at, l.follow
     FROM week_plan_lines l
     LEFT JOIN strength_sessions s ON s.id = l.saved_workout_id AND s.kind = 'saved'";

fn read(row: &rusqlite::Row<'_>) -> rusqlite::Result<WeekPlanLine> {
    Ok(WeekPlanLine {
        id: row.get(0)?,
        week: row.get(1)?,
        day: row.get(2)?,
        sport: row.get(3)?,
        text: row.get(4)?,
        saved_workout_id: row.get(5)?,
        saved_workout_name: row.get(6)?,
        copied_from_activity_id: row.get(7)?,
        recorded_activity_id: row.get(8)?,
        steps: Vec::new(),
        follow: row.get::<_, i64>(12)? != 0,
        position: row.get(9)?,
        created_at: row.get::<_, i64>(10)? as f64,
        updated_at: row.get::<_, i64>(11)? as f64,
    })
}

fn query(
    conn: &Connection,
    filter: &str,
    args: impl rusqlite::Params,
) -> rusqlite::Result<Vec<WeekPlanLine>> {
    let mut lines: Vec<WeekPlanLine> = conn
        .prepare_cached(&format!("{SELECT} {filter}"))?
        .query_map(args, read)?
        .collect::<Result<_, _>>()?;
    if !lines.is_empty() {
        let units = distance_units(conn);
        for line in &mut lines {
            if line.saved_workout_id.is_none() {
                line.steps = read_steps(&line.sport, &line.text, units);
            }
            line.follow = line.follow && !line.steps.is_empty();
        }
    }
    Ok(lines)
}

fn find(conn: &Connection, id: &str) -> Result<Option<WeekPlanLine>, String> {
    let mut lines = query(conn, "WHERE l.id = ?1", [id]).map_err(|e| e.to_string())?;
    Ok(lines.pop())
}

fn held(conn: &Connection, id: &str) -> Result<WeekPlanLine, String> {
    find(conn, id)?.ok_or_else(|| "no such line".to_owned())
}

/// A week's lines, `week` any day of it: the lines on no day first, then each
/// day's in the order they were added.
pub fn list_week(conn: &Connection, week: &str) -> Result<Vec<WeekPlanLine>, String> {
    let week = week_of(week)?;
    query(
        conn,
        "WHERE l.week_start = ?1 ORDER BY l.day IS NOT NULL, l.day, l.position, l.id",
        [week],
    )
    .map_err(|e| e.to_string())
}

/// The lines on a day between `first` and `last`, both `YYYY-MM-DD` and
/// inclusive, by day and then in the order they were added.
pub(crate) fn dated_between(
    conn: &Connection,
    first: &str,
    last: &str,
) -> rusqlite::Result<Vec<WeekPlanLine>> {
    query(
        conn,
        "WHERE l.day BETWEEN ?1 AND ?2 ORDER BY l.day, l.position, l.id",
        [first, last],
    )
}

/// The lines on no day of the weeks whose Mondays are `first` to `last`, by
/// week and then in the order they were added.
pub(crate) fn undated_between(
    conn: &Connection,
    first_monday: &str,
    last_monday: &str,
) -> rusqlite::Result<Vec<WeekPlanLine>> {
    query(
        conn,
        "WHERE l.day IS NULL AND l.week_start BETWEEN ?1 AND ?2
         ORDER BY l.week_start, l.position, l.id",
        [first_monday, last_monday],
    )
}

fn count_in(conn: &Connection, week: &str) -> Result<usize, String> {
    conn.query_row(
        "SELECT COUNT(*) FROM week_plan_lines WHERE week_start = ?1",
        [week],
        |row| row.get::<_, i64>(0),
    )
    .map(|n| usize::try_from(n).unwrap_or(usize::MAX))
    .map_err(|e| e.to_string())
}

fn next_position(conn: &Connection, week: &str) -> Result<i64, String> {
    conn.query_row(
        "SELECT COALESCE(MAX(position) + 1, 0) FROM week_plan_lines WHERE week_start = ?1",
        [week],
        |row| row.get(0),
    )
    .map_err(|e| e.to_string())
}

/// Why a week plan write was refused whole. A full week is its own case so
/// the athlete is told what to do; the engine's other reasons stay words.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WeekPlanRefusal {
    /// The week the line would land in already holds `MAX_LINES_PER_WEEK`.
    WeekFull,
    /// Any other rule the write broke, in the engine's own words.
    Other(String),
}

impl From<String> for WeekPlanRefusal {
    fn from(msg: String) -> Self {
        Self::Other(msg)
    }
}

impl From<&str> for WeekPlanRefusal {
    fn from(msg: &str) -> Self {
        Self::Other(msg.to_owned())
    }
}

impl std::fmt::Display for WeekPlanRefusal {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::WeekFull => write!(f, "a week holds at most {MAX_LINES_PER_WEEK} lines"),
            Self::Other(msg) => f.write_str(msg),
        }
    }
}

fn room_in(conn: &Connection, week: &str) -> Result<(), WeekPlanRefusal> {
    if count_in(conn, week)? >= MAX_LINES_PER_WEEK {
        return Err(WeekPlanRefusal::WeekFull);
    }
    Ok(())
}

fn saved_workout_exists(conn: &Connection, id: &str) -> Result<(), String> {
    let found: Option<i64> = conn
        .query_row(
            "SELECT 1 FROM strength_sessions WHERE id = ?1 AND kind = 'saved'",
            [id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    found
        .map(|_| ())
        .ok_or_else(|| "no such saved workout".into())
}

fn insert(
    conn: &Connection,
    id: &str,
    line: &Checked,
    recorded_activity_id: Option<&str>,
    (created_at, updated_at): (i64, i64),
) -> Result<(), String> {
    conn.execute(
        "INSERT INTO week_plan_lines (id, week_start, day, sport, text, saved_workout_id,
             copied_from_activity_id, recorded_activity_id, position, created_at, updated_at,
             follow)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
        params![
            id,
            line.week,
            line.day,
            line.sport,
            line.text,
            line.saved_workout_id,
            line.copied_from_activity_id,
            recorded_activity_id,
            next_position(conn, &line.week)?,
            created_at,
            updated_at,
            accepted(conn, line, line.follow == Some(true))
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

fn add_line(
    conn: &Connection,
    draft: &WeekPlanDraft,
    now: i64,
) -> Result<WeekPlanLine, WeekPlanRefusal> {
    let line = checked(draft)?;
    if let Some(saved) = &line.saved_workout_id {
        saved_workout_exists(conn, saved)?;
    }
    room_in(conn, &line.week)?;
    let id = format!("plan-{}", super::mint_local_activity_id());
    insert(conn, &id, &line, None, (now, now))?;
    Ok(held(conn, &id)?)
}

/// Put `line` on `week` and `day`, at the end of the new week when it changes.
fn place_on(
    conn: &Connection,
    line: &WeekPlanLine,
    week: &str,
    day: Option<&str>,
    now: i64,
) -> Result<(), WeekPlanRefusal> {
    let position = if week == line.week {
        i64::from(line.position)
    } else {
        room_in(conn, week)?;
        next_position(conn, week)?
    };
    conn.execute(
        "UPDATE week_plan_lines SET week_start = ?1, day = ?2, position = ?3, updated_at = ?4
         WHERE id = ?5",
        params![week, day, position, now, line.id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

fn record_line(conn: &Connection, id: &str, activity_id: &str) -> Result<WeekPlanChange, String> {
    let activity_id = activity_id.trim();
    if activity_id.is_empty() {
        return Err("an activity has an id".into());
    }
    let before = held(conn, id)?;
    conn.execute(
        "UPDATE week_plan_lines SET recorded_activity_id = ?2 WHERE id = ?1",
        params![id, activity_id],
    )
    .map_err(|e| e.to_string())?;
    Ok(WeekPlanChange {
        after: vec![held(conn, id)?],
        before: vec![before],
    })
}

fn edit_line(
    conn: &Connection,
    id: &str,
    draft: &WeekPlanDraft,
    now: i64,
) -> Result<WeekPlanChange, WeekPlanRefusal> {
    let before = held(conn, id)?;
    let line = checked(draft)?;
    if let Some(saved) = &line.saved_workout_id
        && before.saved_workout_id.as_ref() != Some(saved)
    {
        saved_workout_exists(conn, saved)?;
    }
    place_on(conn, &before, &line.week, line.day.as_deref(), now)?;
    // Without an answer the yes stays only while the line reads the same.
    let follow = line.follow.unwrap_or_else(|| {
        before.follow
            && same_shape(
                &before.steps,
                &read_steps(&line.sport, &line.text, distance_units(conn)),
            )
    });
    conn.execute(
        "UPDATE week_plan_lines SET sport = ?1, text = ?2, saved_workout_id = ?3,
             copied_from_activity_id = ?4, follow = ?5
         WHERE id = ?6",
        params![
            line.sport,
            line.text,
            line.saved_workout_id,
            line.copied_from_activity_id,
            accepted(conn, &line, follow),
            id
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(WeekPlanChange {
        after: vec![held(conn, id)?],
        before: vec![before],
    })
}

fn remove_line(conn: &Connection, id: &str) -> Result<WeekPlanChange, String> {
    let before = held(conn, id)?;
    conn.execute("DELETE FROM week_plan_lines WHERE id = ?1", [id])
        .map_err(|e| e.to_string())?;
    Ok(WeekPlanChange {
        before: vec![before],
        after: Vec::new(),
    })
}

/// Write each line back as it was, under its id, week, day and place. A line
/// that breaks the rules is refused, so the list never holds one.
fn restore_lines(conn: &Connection, lines: &[WeekPlanLine]) -> Result<WeekPlanChange, String> {
    let mut before = Vec::new();
    for restored in lines {
        let line = checked(&draft_of(restored))?;
        if line.week != restored.week {
            return Err("a line's week is a Monday".into());
        }
        if let Some(held) = find(conn, &restored.id)? {
            before.push(held);
        }
        conn.execute(
            "INSERT INTO week_plan_lines (id, week_start, day, sport, text, saved_workout_id,
                 copied_from_activity_id, recorded_activity_id, position, created_at, updated_at,
                 follow)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
             ON CONFLICT (id) DO UPDATE SET week_start = excluded.week_start,
                 day = excluded.day, sport = excluded.sport, text = excluded.text,
                 saved_workout_id = excluded.saved_workout_id,
                 copied_from_activity_id = excluded.copied_from_activity_id,
                 recorded_activity_id = excluded.recorded_activity_id,
                 position = excluded.position, created_at = excluded.created_at,
                 updated_at = excluded.updated_at, follow = excluded.follow",
            params![
                restored.id,
                line.week,
                line.day,
                line.sport,
                line.text,
                line.saved_workout_id,
                line.copied_from_activity_id,
                restored.recorded_activity_id,
                restored.position,
                restored.created_at as i64,
                restored.updated_at as i64,
                accepted(conn, &line, restored.follow)
            ],
        )
        .map_err(|e| e.to_string())?;
    }
    let after = lines
        .iter()
        .map(|restored| held(conn, &restored.id))
        .collect::<Result<_, _>>()?;
    Ok(WeekPlanChange { before, after })
}

fn move_lines(
    conn: &Connection,
    id: &str,
    days: i32,
    with_later: bool,
    now: i64,
) -> Result<WeekPlanChange, WeekPlanRefusal> {
    let first = held(conn, id)?;
    let Some(day) = first.day.clone() else {
        return Err("a line on no day has no day to move from".into());
    };
    let mut lines = vec![first.clone()];
    if with_later {
        lines.extend(
            query(
                conn,
                "WHERE l.day IS NOT NULL AND l.recorded_activity_id IS NULL AND l.id != ?1
                   AND (l.day > ?2 OR (l.day = ?2 AND l.position > ?3))
                 ORDER BY l.day, l.position, l.id",
                params![first.id, day, first.position],
            )
            .map_err(|e| e.to_string())?,
        );
    }
    if days == 0 {
        return Ok(WeekPlanChange {
            after: lines.clone(),
            before: lines,
        });
    }
    for line in &lines {
        let from = parse_day(line.day.as_deref().unwrap_or(&day))?;
        let to = from + Duration::days(i64::from(days));
        place_on(conn, line, &iso(monday_of(to)), Some(&iso(to)), now)?;
    }
    let after = lines
        .iter()
        .map(|line| held(conn, &line.id))
        .collect::<Result<_, _>>()?;
    Ok(WeekPlanChange {
        before: lines,
        after,
    })
}

fn fill_week(
    conn: &Connection,
    week: &str,
    drafts: &[WeekPlanDraft],
    now: i64,
) -> Result<WeekPlanChange, WeekPlanRefusal> {
    let week = week_of(week)?;
    let mut listed: Vec<Checked> = list_week(conn, &week)?
        .iter()
        .map(|line| checked(&draft_of(line)))
        .collect::<Result<_, _>>()?;
    let mut after = Vec::new();
    for draft in drafts {
        let line = checked(draft)?;
        if line.week != week {
            return Err("a fill adds lines to the week it fills".into());
        }
        if listed.iter().any(|held| same_line(held, &line)) {
            continue;
        }
        if let Some(saved) = &line.saved_workout_id {
            saved_workout_exists(conn, saved)?;
        }
        room_in(conn, &week)?;
        let id = format!("plan-{}", super::mint_local_activity_id());
        insert(conn, &id, &line, None, (now, now))?;
        after.push(held(conn, &id)?);
        listed.push(line);
    }
    Ok(WeekPlanChange {
        before: Vec::new(),
        after,
    })
}

/// Make one write to the week plan, in one transaction: refused whole, with
/// the list as it was, or done whole.
pub fn apply(
    conn: &Connection,
    command: WeekPlanCommand,
    now: i64,
) -> Result<WeekPlanChange, WeekPlanRefusal> {
    let tx = crate::persistence::WriteTxn::begin(conn).map_err(|e| e.to_string())?;
    let change = match &command {
        WeekPlanCommand::Add { draft } => WeekPlanChange {
            before: Vec::new(),
            after: vec![add_line(&tx, draft, now)?],
        },
        WeekPlanCommand::Edit { id, draft } => edit_line(&tx, id, draft, now)?,
        WeekPlanCommand::Remove { id } => remove_line(&tx, id)?,
        WeekPlanCommand::Restore { lines } => restore_lines(&tx, lines)?,
        WeekPlanCommand::Move {
            id,
            days,
            with_later,
        } => move_lines(&tx, id, *days, *with_later, now)?,
        WeekPlanCommand::Fill { week, drafts } => fill_week(&tx, week, drafts, now)?,
        WeekPlanCommand::Record { id, activity_id } => record_line(&tx, id, activity_id)?,
    };
    tx.commit().map_err(|e| e.to_string())?;
    Ok(change)
}

/// The activities stored for a week, as lines: each on its weekday, its sport,
/// its name, and its id as the activity it was copied from.
fn activity_drafts(
    conn: &Connection,
    from: NaiveDate,
) -> Result<Vec<(NaiveDate, Checked)>, String> {
    let midnight = |date: NaiveDate| date.and_time(chrono::NaiveTime::MIN).and_utc().timestamp();
    let start = midnight(from);
    let end = midnight(from + Duration::days(7)) - 1;
    let mut statement = conn
        .prepare_cached(
            "SELECT activity_id, name, sport_type, date FROM activity_metrics
             WHERE date BETWEEN ?1 AND ?2 ORDER BY date, activity_id",
        )
        .map_err(|e| e.to_string())?;
    let rows = statement
        .query_map(params![start, end], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, i64>(3)?,
            ))
        })
        .map_err(|e| e.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())?;
    Ok(rows
        .into_iter()
        .filter_map(|(id, name, sport, date)| {
            let day = chrono::DateTime::from_timestamp(date, 0)?.date_naive();
            let sport = sport
                .trim()
                .chars()
                .take(MAX_SPORT_CHARS)
                .collect::<String>();
            let name = name.trim();
            let text = if name.is_empty() {
                sport.as_str()
            } else {
                name
            };
            let text: String = text.chars().take(MAX_TEXT_CHARS).collect();
            (!sport.is_empty()).then(|| {
                (
                    day,
                    Checked {
                        week: iso(from),
                        day: Some(iso(day)),
                        sport,
                        text: text.trim().to_owned(),
                        saved_workout_id: None,
                        copied_from_activity_id: Some(id),
                        follow: None,
                    },
                )
            })
        })
        .collect())
}

/// What filling `week` from `from_week` would add, each any day of its week:
/// that week's lines, or its activities when it held none, each moved to the
/// same weekday and none already on the list. Writes nothing.
pub fn fill_preview(
    conn: &Connection,
    week: &str,
    from_week: &str,
) -> Result<WeekPlanFill, String> {
    let target = monday_of(parse_day(week)?);
    let from = monday_of(parse_day(from_week)?);
    let shift = target - from;
    let source_lines = list_week(conn, &iso(from))?;
    let from_activities = source_lines.is_empty();
    let offered: Vec<Checked> = if from_activities {
        activity_drafts(conn, from)?
            .into_iter()
            .map(|(_, line)| line)
            .collect()
    } else {
        source_lines
            .iter()
            .map(|line| checked(&draft_of(line)))
            .collect::<Result<_, _>>()?
    };
    let mut listed: Vec<Checked> = list_week(conn, &iso(target))?
        .iter()
        .map(|line| checked(&draft_of(line)))
        .collect::<Result<_, _>>()?;
    let mut lines = Vec::new();
    for line in offered {
        let day = match &line.day {
            Some(day) => Some(iso(parse_day(day)? + shift)),
            None => None,
        };
        let moved = Checked {
            week: iso(target),
            day,
            ..line
        };
        if listed.iter().any(|held| same_line(held, &moved)) {
            continue;
        }
        lines.push(WeekPlanDraft {
            week: moved.week.clone(),
            day: moved.day.clone(),
            sport: moved.sport.clone(),
            text: moved.text.clone(),
            saved_workout_id: moved.saved_workout_id.clone(),
            copied_from_activity_id: moved.copied_from_activity_id.clone(),
            follow: None,
        });
        listed.push(moved);
    }
    Ok(WeekPlanFill {
        from_week: iso(from),
        from_end: iso(from + Duration::days(6)),
        from_activities,
        lines,
    })
}

/// A line a backup carried, as the restore reads it.
pub(crate) struct PlacedLine<'a> {
    pub id: &'a str,
    pub draft: WeekPlanDraft,
    pub recorded_activity_id: Option<&'a str>,
    pub created_at: i64,
    pub updated_at: i64,
}

/// Put a line a backup carried back at the end of its week, under the id it
/// had. A line already held under that id, or saying the same on the same
/// day, is the athlete's newer choice and is kept; a full week takes no more.
/// Answers whether the row is dealt with, which is false only for a row that
/// breaks the rules and so can never be placed.
pub(crate) fn place(conn: &Connection, placed: &PlacedLine<'_>) -> Result<bool, String> {
    let Ok(line) = checked(&placed.draft) else {
        return Ok(false);
    };
    if find(conn, placed.id)?.is_some() {
        return Ok(true);
    }
    let listed = list_week(conn, &line.week)?;
    let duplicate = listed
        .iter()
        .filter_map(|held| checked(&draft_of(held)).ok())
        .any(|held| same_line(&held, &line));
    if !duplicate && listed.len() < MAX_LINES_PER_WEEK {
        insert(
            conn,
            placed.id,
            &line,
            placed.recorded_activity_id,
            (placed.created_at, placed.updated_at),
        )?;
    }
    Ok(true)
}

/// Follow an activity whose key changes, in both columns that name one,
/// inside the caller's transaction.
pub(crate) fn rehome(conn: &Connection, from: &str, to: &str) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE week_plan_lines SET recorded_activity_id = ?2 WHERE recorded_activity_id = ?1",
        params![from, to],
    )?;
    conn.execute(
        "UPDATE week_plan_lines SET copied_from_activity_id = ?2
         WHERE copied_from_activity_id = ?1",
        params![from, to],
    )?;
    Ok(())
}

/// Let go of an activity that is removed: the lines stay, and no longer name it.
pub(crate) fn forget_activity(conn: &Connection, id: &str) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE week_plan_lines SET recorded_activity_id = NULL WHERE recorded_activity_id = ?1",
        [id],
    )?;
    conn.execute(
        "UPDATE week_plan_lines SET copied_from_activity_id = NULL
         WHERE copied_from_activity_id = ?1",
        [id],
    )?;
    Ok(())
}

#[cfg(test)]
#[path = "tests/week_plan.rs"]
mod tests;
