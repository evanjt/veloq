//! The plan as a file that leaves the phone: a calendar file or a spreadsheet.
//!
//! One read gives the rows and both writers use it, so a calendar file and a
//! spreadsheet of one span never disagree about what the plan holds. The same
//! rows travel in the decrypted library export.

use std::collections::HashSet;

use chrono::{NaiveDateTime, NaiveTime};

use super::*;
use crate::persistence::calendar::FfiPlanOwner;
use crate::persistence::library::export::{csv_cell, formula_safe};

/// The weeks one read of the plan covers, so a long span stays a run of small
/// reads.
const CHUNK_WEEKS: u32 = 52;

/// Which file the plan is written as.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlanShareFormat")]
pub enum PlanShareFormat {
    /// An iCalendar file, `.ics`.
    Calendar,
    /// A CSV spreadsheet.
    Spreadsheet,
}

/// What a written plan file holds.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlanShareResult")]
pub struct PlanShareResult {
    /// The file's text, a calendar file or a spreadsheet.
    pub content: String,
    /// The entries in the file.
    /// Unit: count.
    pub entries: u32,
    /// The entries on any day of a week, which a calendar file cannot hold.
    /// They are in a spreadsheet, and counted here for a calendar file.
    /// Unit: count.
    pub not_in_calendar: u32,
}

/// One entry of the plan as a file writes it.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct ShareRow {
    pub(crate) uid: String,
    pub(crate) owner: FfiPlanOwner,
    pub(crate) kind: PlanEntryKind,
    pub(crate) sport: String,
    pub(crate) name: String,
    /// The Monday of the week the entry is in.
    pub(crate) week: NaiveDate,
    /// `None` for an entry on any day of its week.
    pub(crate) first_day: Option<NaiveDate>,
    pub(crate) last_day: Option<NaiveDate>,
    pub(crate) starts_at: Option<NaiveTime>,
    pub(crate) planned_seconds: Option<f64>,
    pub(crate) planned_metres: Option<f64>,
    pub(crate) planned_load: Option<f64>,
    pub(crate) priority: Option<WeekPlanPriority>,
    pub(crate) note: String,
    /// Epoch seconds the entry last changed, `0` for a received one.
    pub(crate) updated_at: i64,
}

/// The span and the ticks a file is made under.
#[derive(Debug, Clone, Copy)]
pub(crate) struct ShareSpan {
    pub(crate) first: NaiveDate,
    pub(crate) last: NaiveDate,
    pub(crate) notes: bool,
    pub(crate) received: bool,
}

fn kind_word(kind: PlanEntryKind) -> &'static str {
    match kind {
        PlanEntryKind::Race => "race",
        PlanEntryKind::Session => "session",
        PlanEntryKind::Away => "away",
        PlanEntryKind::Ill => "ill",
        PlanEntryKind::Injured => "injured",
        PlanEntryKind::Availability => "availability",
        PlanEntryKind::Note => "note",
        PlanEntryKind::Target => "target",
        PlanEntryKind::Marker => "marker",
        PlanEntryKind::Setting => "setting",
        PlanEntryKind::Other => "other",
    }
}

fn row_of(
    entry: &PlanWeekEntry,
    week: NaiveDate,
    span: ShareSpan,
    notes_ticked: bool,
) -> Option<ShareRow> {
    let first_day = entry.first_day.as_deref().and_then(|d| parse_day(d).ok());
    let last_day = first_day.map(|first| {
        entry
            .last_day
            .as_deref()
            .and_then(|d| parse_day(d).ok())
            // Time away still going runs to the end of the span asked for.
            .unwrap_or(span.last)
            .max(first)
    });
    if let (Some(first), Some(last)) = (first_day, last_day) {
        if first > span.last || last < span.first {
            return None;
        }
    }
    let note = match (&entry.line, notes_ticked) {
        (Some(line), true) => line.note.clone(),
        _ => String::new(),
    };
    let updated_at = entry
        .line
        .as_ref()
        .map_or(0, |line| line.updated_at.max(0.0) as i64);
    Some(ShareRow {
        uid: format!(
            "{}-{}@veloq.fit",
            match entry.owner {
                FfiPlanOwner::Athlete => "line",
                FfiPlanOwner::Source => "event",
            },
            entry.key
        ),
        owner: entry.owner,
        kind: entry.kind,
        sport: entry.sport.clone(),
        name: entry.name.clone(),
        week,
        first_day,
        last_day,
        starts_at: entry
            .starts_at
            .as_deref()
            .and_then(|t| NaiveTime::parse_from_str(t, "%H:%M").ok()),
        planned_seconds: entry.planned_seconds,
        planned_metres: entry.planned_metres,
        planned_load: entry.planned_load,
        priority: entry.priority,
        note,
        updated_at,
    })
}

/// The entries of the plan from `span.first` to `span.last`, each once, the
/// athlete's and, when ticked, the source's. A note is left out unless
/// `span.notes`, and a received entry unless `span.received`.
pub(crate) fn share_rows(
    conn: &Connection,
    span: ShareSpan,
    today: NaiveDate,
) -> rusqlite::Result<Vec<ShareRow>> {
    let mut rows: Vec<ShareRow> = Vec::new();
    let mut seen: HashSet<(bool, String)> = HashSet::new();
    let mut monday = monday_of(span.first);
    while monday <= span.last {
        let remaining = ((span.last - monday).num_days() / 7 + 1).clamp(1, i64::from(CHUNK_WEEKS));
        for week in build_weeks(conn, monday, remaining as u32, today)? {
            let week_monday = parse_day(&week.week).unwrap_or(monday);
            let entries = week
                .days
                .iter()
                .flat_map(|day| day.entries.iter())
                .chain(week.head.notes.iter());
            for entry in entries {
                if entry.kind == PlanEntryKind::Target
                    || (entry.owner == FfiPlanOwner::Source && !span.received)
                    || (entry.kind == PlanEntryKind::Note && !span.notes)
                {
                    continue;
                }
                let from_athlete = entry.owner == FfiPlanOwner::Athlete;
                if !seen.insert((from_athlete, entry.key.clone())) {
                    continue;
                }
                let anchor = entry
                    .first_day
                    .as_deref()
                    .and_then(|d| parse_day(d).ok())
                    .map_or(week_monday, monday_of);
                if let Some(row) = row_of(entry, anchor, span, span.notes) {
                    rows.push(row);
                }
            }
        }
        monday += Duration::days(7 * remaining);
    }
    rows.sort_by(|a, b| {
        (a.first_day.unwrap_or(a.week), a.first_day.is_none(), a.starts_at, &a.uid).cmp(&(
            b.first_day.unwrap_or(b.week),
            b.first_day.is_none(),
            b.starts_at,
            &b.uid,
        ))
    });
    Ok(rows)
}

/// The span the whole plan covers: the first and last day any entry names,
/// `None` for a library with no plan.
pub(crate) fn plan_extent(conn: &Connection) -> rusqlite::Result<Option<(NaiveDate, NaiveDate)>> {
    let (line_first, line_last): (Option<String>, Option<String>) = conn.query_row(
        "SELECT MIN(week_start), MAX(week_start) FROM week_plan_lines",
        [],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    let (event_first, event_last): (Option<String>, Option<String>) = conn.query_row(
        "SELECT MIN(first_day), MAX(COALESCE(last_day, first_day)) FROM calendar_event_bodies",
        [],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    let day = |text: Option<String>| text.and_then(|t| parse_day(&t).ok());
    let first = [day(line_first), day(event_first)].into_iter().flatten().min();
    let last = [
        day(line_last).map(|monday| monday + Duration::days(6)),
        day(event_last),
    ]
    .into_iter()
    .flatten()
    .max();
    Ok(first.zip(last))
}

fn number(value: Option<f64>) -> String {
    value
        .filter(|v| v.is_finite())
        .map_or_else(String::new, |v| v.to_string())
}

fn text_cell(text: &str) -> String {
    csv_cell(&formula_safe(text))
}

/// The rows as one CSV under RFC 4180: a header, then a row an entry. Days
/// are `YYYY-MM-DD` and a start time local `HH:MM`, both with no zone, and
/// every figure is in base units. An entry on any day of its week has no day
/// and names the week's Monday.
pub(crate) fn csv_of(rows: &[ShareRow]) -> String {
    let mut out = String::from(
        "first_day,last_day,week,start_time,kind,owner,sport,name,planned_seconds,planned_metres,planned_load,priority,note\r\n",
    );
    for row in rows {
        let cells = [
            row.first_day.map(iso).unwrap_or_default(),
            row.last_day.map(iso).unwrap_or_default(),
            iso(row.week),
            row.starts_at
                .map(|t| t.format("%H:%M").to_string())
                .unwrap_or_default(),
            kind_word(row.kind).to_owned(),
            match row.owner {
                FfiPlanOwner::Athlete => "athlete",
                FfiPlanOwner::Source => "source",
            }
            .to_owned(),
            text_cell(&row.sport),
            text_cell(&row.name),
            number(row.planned_seconds),
            number(row.planned_metres),
            number(row.planned_load),
            row.priority
                .map(|p| match p {
                    WeekPlanPriority::A => "A",
                    WeekPlanPriority::B => "B",
                    WeekPlanPriority::C => "C",
                })
                .unwrap_or_default()
                .to_owned(),
            text_cell(&row.note),
        ];
        out.push_str(&cells.join(","));
        out.push_str("\r\n");
    }
    out
}

/// Text as a calendar file holds it: a backslash, a semicolon, a comma and a
/// line break are each escaped.
fn ics_escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for ch in text.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            ';' => out.push_str("\\;"),
            ',' => out.push_str("\\,"),
            '\n' => out.push_str("\\n"),
            '\r' => {}
            other => out.push(other),
        }
    }
    out
}

/// One content line folded at 75 bytes, each continuation starting with a
/// space, and never inside a character.
fn ics_fold(line: &str) -> String {
    let mut out = String::with_capacity(line.len() + 8);
    let mut used = 0usize;
    for ch in line.chars() {
        let size = ch.len_utf8();
        if used + size > 75 {
            out.push_str("\r\n ");
            used = 1;
        }
        out.push(ch);
        used += size;
    }
    out.push_str("\r\n");
    out
}

fn stamp(epoch: i64) -> String {
    chrono::DateTime::from_timestamp(epoch, 0)
        .unwrap_or_default()
        .format("%Y%m%dT%H%M%SZ")
        .to_string()
}

fn description_of(row: &ShareRow) -> String {
    let mut lines: Vec<String> = Vec::new();
    if !row.sport.is_empty() {
        lines.push(row.sport.clone());
    }
    if let Some(seconds) = row.planned_seconds.filter(|s| s.is_finite() && *s > 0.0) {
        let total = seconds.round() as i64;
        lines.push(format!("{}:{:02}", total / 3600, total % 3600 / 60));
    }
    if let Some(metres) = row.planned_metres.filter(|m| m.is_finite() && *m > 0.0) {
        lines.push(format!("{} m", metres.round() as i64));
    }
    if let Some(priority) = row.priority {
        lines.push(format!(
            "Priority {}",
            match priority {
                WeekPlanPriority::A => "A",
                WeekPlanPriority::B => "B",
                WeekPlanPriority::C => "C",
            }
        ));
    }
    if !row.note.is_empty() {
        lines.push(row.note.clone());
    }
    lines.join("\n")
}

/// The rows as one calendar file, and how many it left out because they sit
/// on no day. An entry with no time is all day and ends the day after its
/// last day. A start time is floating, with no zone, so a trip does not move
/// it. The id is fixed for an entry and the sequence is its `updated_at`, so
/// a second import updates the first. There is no alarm.
pub(crate) fn ics_of(rows: &[ShareRow]) -> (String, u32) {
    let mut out = String::new();
    let mut left_out = 0u32;
    let mut push = |line: String| out.push_str(&ics_fold(&line));
    push("BEGIN:VCALENDAR".into());
    push("VERSION:2.0".into());
    push("PRODID:-//Veloq//Plan//EN".into());
    push("CALSCALE:GREGORIAN".into());
    for row in rows {
        let (Some(first), Some(last)) = (row.first_day, row.last_day) else {
            left_out += 1;
            continue;
        };
        push("BEGIN:VEVENT".into());
        push(format!("UID:{}", ics_escape(&row.uid)));
        push(format!("DTSTAMP:{}", stamp(row.updated_at)));
        push(format!("SEQUENCE:{}", row.updated_at));
        match row.starts_at.filter(|_| first == last) {
            Some(time) => {
                let start = NaiveDateTime::new(first, time);
                push(format!("DTSTART:{}", start.format("%Y%m%dT%H%M%S")));
                if let Some(seconds) = row.planned_seconds.filter(|s| s.is_finite() && *s > 0.0) {
                    let end = start + Duration::seconds(seconds.round() as i64);
                    push(format!("DTEND:{}", end.format("%Y%m%dT%H%M%S")));
                }
            }
            None => {
                push(format!("DTSTART;VALUE=DATE:{}", first.format("%Y%m%d")));
                push(format!(
                    "DTEND;VALUE=DATE:{}",
                    (last + Duration::days(1)).format("%Y%m%d")
                ));
            }
        }
        push(format!("SUMMARY:{}", ics_escape(&row.name)));
        let description = description_of(row);
        if !description.is_empty() {
            push(format!("DESCRIPTION:{}", ics_escape(&description)));
        }
        push("TRANSP:TRANSPARENT".into());
        push("END:VEVENT".into());
    }
    push("END:VCALENDAR".into());
    (out, left_out)
}

/// The plan from `first` to `last` as the format asks, as the text of a file.
/// `today` is the athlete's day the received entries are offered against.
pub fn plan_share_file(
    conn: &Connection,
    first: &str,
    last: &str,
    format: PlanShareFormat,
    notes: bool,
    received: bool,
    today: &str,
) -> Result<PlanShareResult, String> {
    let (first, last) = (parse_day(first)?, parse_day(last)?);
    if last < first {
        return Err("the last day is before the first".to_owned());
    }
    let rows = share_rows(
        conn,
        ShareSpan {
            first,
            last,
            notes,
            received,
        },
        parse_day(today)?,
    )
    .map_err(|e| e.to_string())?;
    let (content, not_in_calendar) = match format {
        PlanShareFormat::Calendar => ics_of(&rows),
        PlanShareFormat::Spreadsheet => (csv_of(&rows), 0),
    };
    Ok(PlanShareResult {
        content,
        entries: u32::try_from(rows.len()).unwrap_or(u32::MAX),
        not_in_calendar,
    })
}

/// The whole plan as the decrypted library export holds it: the spreadsheet,
/// the calendar file and one FIT file for each workout it can write, notes and
/// received entries in. `None` for a library with no plan.
pub(crate) fn plan_files(
    conn: &Connection,
    today: NaiveDate,
) -> Result<Option<PlanFiles>, String> {
    let Some((first, last)) = plan_extent(conn).map_err(|e| e.to_string())? else {
        return Ok(None);
    };
    let rows = share_rows(
        conn,
        ShareSpan {
            first,
            last,
            notes: true,
            received: true,
        },
        today,
    )
    .map_err(|e| e.to_string())?;
    let workouts = plan_workouts::all(conn).map_err(|e| e.to_string())?;
    let unit = crate::persistence::strength_sessions::athlete_weight_unit_on(conn)
        .map_err(|e| e.to_string())?;
    let mut fits = Vec::new();
    for workout in &workouts {
        // An endurance body has no writer yet, so only a sets body is written.
        if let Some(bytes) = workout_fit(workout, unit) {
            fits.push((workout.id.clone(), bytes));
        }
    }
    Ok(Some(PlanFiles {
        csv: csv_of(&rows),
        ics: ics_of(&rows).0,
        fits,
    }))
}

/// The files of the plan a decrypted export holds.
pub(crate) struct PlanFiles {
    pub(crate) csv: String,
    pub(crate) ics: String,
    /// A workout's id and its FIT workout file.
    pub(crate) fits: Vec<(String, Vec<u8>)>,
}

fn workout_fit(workout: &PlanWorkout, unit: crate::strength::weight::WeightUnit) -> Option<Vec<u8>> {
    use crate::persistence::strength_sessions::{SessionKind, StrengthSession};
    let (exercises, groups) = plan_workouts::sets_of(workout)?;
    let session = StrengthSession {
        id: workout.id.clone(),
        kind: SessionKind::Saved,
        name: Some(workout.name.clone()).filter(|name| !name.is_empty()),
        activity_key: None,
        intervals_id: None,
        started_at: None,
        ended_at: None,
        last_used_at: None,
        created_at: workout.created_at as i64,
        exercises,
        groups,
        rests: Vec::new(),
        current_exercise: None,
        current_set: None,
        rest_started_at: None,
        rest_target_secs: None,
        paired_event_id: None,
        line_id: None,
        heart_rate: Vec::new(),
        notes: Vec::new(),
        next_set_key: 0,
    };
    crate::fit::workout::workout_to_fit(&session, unit).ok()
}
