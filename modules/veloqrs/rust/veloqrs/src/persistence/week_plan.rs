//! The athlete's own week plan: a short list of lines for a week, each on a
//! day of it or on none.
//!
//! The one owner of the list. A line holds a sport and a text, its own
//! workout, or both, and nothing scored: no done mark. Which activity answered
//! it is a pair, held by `plan_pairs`. A line owns its workout, a row of
//! `plan_workouts`: naming a saved one in a draft copies it, so changing the
//! saved one never rewrites a week. Every write goes through [`apply`], which
//! answers the lines and the pairs as they stood before and as they stand
//! after, so an Undo is a [`WeekPlanCommand::Restore`] of the lines before, a
//! remove of the rest, and the pairs before put back.
//! A fill is previewed by [`fill_preview`], which writes nothing.

use std::collections::BTreeMap;

use chrono::{Datelike, Duration, NaiveDate};
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::Value;

use super::calendar::{FfiPlanLine, FfiStepBlock};
use super::fitness::sport_settings::SportSettings;
use super::name_fold::fold_name;
use super::plan_steps::{self, endurance_sport};
use super::plan_workouts::{self, PlanWorkout};
use super::record_backup::RecordRow;
use crate::strength::endurance_line::{
    DistanceUnits, EnduranceLineReading, EnduranceStepKind, read_endurance_line,
};

mod activity_entry;
mod commands;
mod edits;
mod fill;
pub(crate) mod fit_session;
mod open_entries;
mod pair_candidates;
mod plan_read;
mod plan_use;
mod race;
mod relocate;
mod restore;
mod screen;
mod series;
mod share;
mod startable;
mod steps_fit;
mod time_off;
mod types;

pub use activity_entry::*;
pub use commands::*;
pub use edits::*;
pub use fill::*;
pub use open_entries::*;
pub use pair_candidates::*;
pub use plan_read::*;
pub use plan_use::*;
pub use race::*;
pub use relocate::*;
pub use restore::*;
pub use screen::*;
pub use series::*;
pub use share::*;
pub use startable::*;
pub use steps_fit::*;
pub use time_off::*;
pub use types::*;

/// The most lines one week holds.
pub const MAX_LINES_PER_WEEK: usize = 30;
/// The longest a line's text may be, counted in characters after it is trimmed.
pub const MAX_TEXT_CHARS: usize = 200;
/// The longest a sport may be, counted in characters after it is trimmed.
pub const MAX_SPORT_CHARS: usize = 40;

/// The sport of a line that holds a saved workout.
pub const STRENGTH_SPORT: &str = "WeightTraining";
/// The longest a line's note may be, counted in characters after it is trimmed.
pub const MAX_NOTE_CHARS: usize = 2_000;

const DAY_FORMAT: &str = "%Y-%m-%d";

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
/// trimmed and within their caps, and the fields its kind needs and no field
/// its kind refuses.
#[derive(Debug, Clone, Default, PartialEq)]
struct Checked {
    week: String,
    day: Option<String>,
    sport: String,
    text: String,
    saved_workout_id: Option<String>,
    copied_from_activity_id: Option<String>,
    /// The athlete's yes as asked, before the line's reading is checked.
    follow: Option<bool>,
    kind: WeekPlanKind,
    /// As written: `None` on a dated entry other than time away reads as its
    /// own day, so a line stored before the column needs no rewrite.
    end_day: Option<String>,
    starts_at: Option<String>,
    planned_seconds: Option<f64>,
    planned_metres: Option<f64>,
    target_load: Option<f64>,
    note: String,
    workout_id: Option<String>,
    priority: Option<WeekPlanPriority>,
    goal_seconds: Option<f64>,
    series_id: Option<String>,
    only_in_veloq: bool,
    /// The workout the line holds or would hold, for comparing two lines by
    /// what their workouts say and never by their ids.
    workout: Option<PlanWorkout>,
}

impl Checked {
    /// The last day the entry covers, inclusive, `None` for an entry on no day
    /// or time away still going.
    fn last_day(&self) -> Option<&str> {
        match (&self.end_day, self.kind) {
            (Some(end), _) => Some(end),
            (None, WeekPlanKind::Away) => None,
            (None, _) => self.day.as_deref(),
        }
    }

    /// A new dated entry stores its last day, its own for one day. Time away
    /// with none is still going.
    fn with_end(mut self) -> Self {
        if self.end_day.is_none() && self.kind != WeekPlanKind::Away {
            self.end_day.clone_from(&self.day);
        }
        self
    }

    fn holds_workout(&self) -> bool {
        self.saved_workout_id.is_some() || self.workout_id.is_some()
    }
}

fn present(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .map(str::to_owned)
}

/// A figure the athlete typed: finite and above nothing.
fn figure(value: Option<f64>, what: &str) -> Result<Option<f64>, String> {
    match value {
        Some(v) if !v.is_finite() || v <= 0.0 => Err(format!("a line's {what} is above nothing")),
        other => Ok(other),
    }
}

/// A local start time as `HH:MM`.
fn start_time(value: Option<&str>) -> Result<Option<String>, String> {
    let Some(value) = present(value) else {
        return Ok(None);
    };
    chrono::NaiveTime::parse_from_str(&value, "%H:%M")
        .map(|time| Some(time.format("%H:%M").to_string()))
        .map_err(|_| format!("{value} is not a time of day"))
}

fn checked(draft: &WeekPlanDraft) -> Result<Checked, String> {
    let week = monday_of(parse_day(&draft.week)?);
    let day = match draft.day.as_deref() {
        Some(day) => {
            let date = parse_day(day)?;
            if monday_of(date) != week {
                return Err("a line's day is inside its week".into());
            }
            Some(date)
        }
        None => None,
    };
    let end_day = match (present(draft.end_day.as_deref()), day) {
        (None, _) => None,
        (Some(_), None) => return Err("a line on no day has no last day".into()),
        (Some(end), Some(first)) => {
            let end = parse_day(&end)?;
            if end < first {
                return Err("a line's last day is on or after its first".into());
            }
            Some(iso(end))
        }
    };
    let sport = draft.sport.trim();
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
    let note = draft.note.as_deref().unwrap_or("").trim();
    if note.chars().count() > MAX_NOTE_CHARS {
        return Err(format!(
            "a line's note is at most {MAX_NOTE_CHARS} characters"
        ));
    }
    let mut line = Checked {
        week: iso(week),
        day: day.map(iso),
        sport: sport.to_owned(),
        text: text.to_owned(),
        saved_workout_id: present(draft.saved_workout_id.as_deref()),
        copied_from_activity_id: present(draft.copied_from_activity_id.as_deref()),
        follow: draft.follow,
        kind: draft.kind.unwrap_or_default(),
        end_day,
        starts_at: start_time(draft.starts_at.as_deref())?,
        planned_seconds: figure(draft.planned_seconds, "time")?,
        planned_metres: figure(draft.planned_metres, "distance")?,
        target_load: figure(draft.target_load, "load")?,
        note: note.to_owned(),
        workout_id: present(draft.workout_id.as_deref()),
        priority: draft.priority,
        goal_seconds: figure(draft.goal_seconds, "goal time")?,
        series_id: present(draft.series_id.as_deref()),
        only_in_veloq: draft.only_in_veloq.unwrap_or(false),
        workout: None,
    };
    kind_rules(&mut line)?;
    Ok(line)
}

/// A field a line may set, as the kinds' rules name it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Part {
    Sport,
    Words,
    Day,
    Span,
    Start,
    Time,
    Distance,
    Load,
    Workout,
    Priority,
    Goal,
    Series,
    CopiedFrom,
}

impl Part {
    fn named(self) -> &'static str {
        match self {
            Self::Sport => "sport",
            Self::Words => "words",
            Self::Day => "day",
            Self::Span => "last day",
            Self::Start => "start time",
            Self::Time => "time",
            Self::Distance => "distance",
            Self::Load => "load",
            Self::Workout => "workout",
            Self::Priority => "priority",
            Self::Goal => "goal time",
            Self::Series => "repeat",
            Self::CopiedFrom => "copied activity",
        }
    }
}

impl WeekPlanKind {
    fn named(self) -> &'static str {
        match self {
            Self::Session => "session",
            Self::Race => "race",
            Self::Note => "note",
            Self::Away => "time away",
            Self::Target => "target",
        }
    }

    /// The fields an entry of the kind may hold. A note holds a note on every kind.
    fn holds(self) -> &'static [Part] {
        use Part::*;
        match self {
            Self::Session => &[
                Sport, Words, Day, Start, Time, Distance, Workout, Series, CopiedFrom,
            ],
            Self::Race => &[
                Sport, Words, Day, Span, Start, Time, Distance, Workout, Priority, Goal,
            ],
            Self::Note => &[Words, Day, Span],
            Self::Away => &[Words, Day, Span],
            Self::Target => &[Sport, Words, Time, Distance, Load],
        }
    }
}

/// The fields a checked line sets.
fn parts_of(line: &Checked) -> Vec<Part> {
    [
        (Part::Sport, !line.sport.is_empty()),
        (Part::Words, !line.text.is_empty()),
        (Part::Day, line.day.is_some()),
        (
            Part::Span,
            line.end_day.is_some() && line.end_day != line.day,
        ),
        (Part::Start, line.starts_at.is_some()),
        (Part::Time, line.planned_seconds.is_some()),
        (Part::Distance, line.planned_metres.is_some()),
        (Part::Load, line.target_load.is_some()),
        (Part::Workout, line.holds_workout()),
        (Part::Priority, line.priority.is_some()),
        (Part::Goal, line.goal_seconds.is_some()),
        (Part::Series, line.series_id.is_some()),
        (Part::CopiedFrom, line.copied_from_activity_id.is_some()),
    ]
    .into_iter()
    .filter_map(|(part, set)| set.then_some(part))
    .collect()
}

/// Hold a line to its kind: refused when a field it needs is missing or a
/// field it cannot hold is set.
fn kind_rules(line: &mut Checked) -> Result<(), String> {
    use WeekPlanKind::*;
    let kind = line.kind;
    let set = parts_of(line);
    if let Some(part) = set.iter().find(|part| !kind.holds().contains(part)) {
        return Err(format!("a {} holds no {}", kind.named(), part.named()));
    }
    let has = |part: Part| set.contains(&part);
    let needs = |part: Part| {
        if has(part) {
            Ok(())
        } else {
            Err(format!("a {} needs a {}", kind.named(), part.named()))
        }
    };
    match kind {
        Session => {
            needs(Part::Sport)?;
            if ![Part::Words, Part::Workout, Part::Time, Part::Distance]
                .into_iter()
                .any(has)
            {
                return Err("a session needs words, a workout, a time or a distance".into());
            }
            // A saved workout is a strength session, so its line is stored as one whatever sport came with it.
            if line.saved_workout_id.is_some() {
                line.sport = STRENGTH_SPORT.to_owned();
            }
        }
        Race => {
            needs(Part::Day)?;
            needs(Part::Sport)?;
            needs(Part::Words)?;
            line.priority.get_or_insert(WeekPlanPriority::A);
        }
        Note => needs(Part::Words)?,
        Away => {
            needs(Part::Words)?;
            needs(Part::Day)?;
        }
        Target => {
            let figures = [Part::Time, Part::Distance, Part::Load]
                .into_iter()
                .filter(|part| has(*part))
                .count();
            if figures != 1 {
                return Err("a target is exactly one of a time, a distance or a load".into());
            }
        }
    }
    Ok(())
}

/// The draft a stored line says, naming its own workout and never the saved
/// one it was copied from.
fn draft_of(line: &WeekPlanLine) -> WeekPlanDraft {
    WeekPlanDraft {
        week: line.week.clone(),
        day: line.day.clone(),
        sport: line.sport.clone(),
        text: line.text.clone(),
        saved_workout_id: None,
        copied_from_activity_id: line.copied_from_activity_id.clone(),
        follow: Some(line.follow),
        kind: Some(line.kind),
        end_day: line.end_day.clone(),
        starts_at: line.starts_at.clone(),
        planned_seconds: line.planned_seconds,
        planned_metres: line.planned_metres,
        target_load: line.target_load,
        note: Some(line.note.clone()),
        workout_id: line.workout_id.clone(),
        priority: line.priority,
        goal_seconds: line.goal_seconds,
        series_id: line.series_id.clone(),
        only_in_veloq: Some(line.only_in_veloq),
    }
}

/// Write a line as a calendar's fields left it, for "Use theirs": the line
/// the connector's pull answered, through the edit every change makes, so it
/// is asked with it. A field the pull emptied is cleared. Its workout stays.
pub(crate) fn take_theirs(
    conn: &Connection,
    pulled: &WeekPlanLine,
    now: i64,
) -> Result<WeekPlanChange, WeekPlanRefusal> {
    apply(conn, pulled_edit(conn, pulled)?, now)
}

/// Write a line as a pass's pull left it, as [`take_theirs`] does, with no
/// link asked: the calendar already holds it.
pub(crate) fn take_pulled(
    conn: &Connection,
    pulled: &WeekPlanLine,
    now: i64,
) -> Result<WeekPlanChange, WeekPlanRefusal> {
    apply_unasked(conn, pulled_edit(conn, pulled)?, now)
}

/// The edit that writes `pulled` over the line it came from, clearing each
/// field the pull emptied.
fn pulled_edit(
    conn: &Connection,
    pulled: &WeekPlanLine,
) -> Result<WeekPlanCommand, WeekPlanRefusal> {
    let line = held(conn, &pulled.id)?;
    let emptied = [
        (
            line.end_day.is_some() && pulled.end_day.is_none(),
            WeekPlanField::EndDay,
        ),
        (
            line.starts_at.is_some() && pulled.starts_at.is_none(),
            WeekPlanField::StartsAt,
        ),
        (
            line.planned_seconds.is_some() && pulled.planned_seconds.is_none(),
            WeekPlanField::PlannedSeconds,
        ),
        (
            line.planned_metres.is_some() && pulled.planned_metres.is_none(),
            WeekPlanField::PlannedMetres,
        ),
        (
            !line.note.is_empty() && pulled.note.is_empty(),
            WeekPlanField::Note,
        ),
    ];
    let clear = emptied
        .into_iter()
        .filter_map(|(gone, field)| gone.then_some(field))
        .collect();
    Ok(WeekPlanCommand::Edit {
        id: pulled.id.clone(),
        draft: draft_of(pulled),
        clear,
    })
}

/// The draft a checked line is written from, for a fill to offer.
fn draft_of_checked(line: &Checked) -> WeekPlanDraft {
    WeekPlanDraft {
        week: line.week.clone(),
        day: line.day.clone(),
        sport: line.sport.clone(),
        text: line.text.clone(),
        saved_workout_id: line.saved_workout_id.clone(),
        copied_from_activity_id: line.copied_from_activity_id.clone(),
        follow: None,
        kind: Some(line.kind),
        end_day: line.end_day.clone(),
        starts_at: line.starts_at.clone(),
        planned_seconds: line.planned_seconds,
        planned_metres: line.planned_metres,
        target_load: line.target_load,
        note: Some(line.note.clone()).filter(|note| !note.is_empty()),
        workout_id: line.workout_id.clone(),
        priority: line.priority,
        goal_seconds: line.goal_seconds,
        series_id: line.series_id.clone(),
        only_in_veloq: Some(line.only_in_veloq),
    }
}

pub(crate) fn distance_units(conn: &Connection) -> DistanceUnits {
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

/// Whether a kind's words are read as steps: only what is done is followed.
fn reads_steps(kind: WeekPlanKind) -> bool {
    matches!(kind, WeekPlanKind::Session | WeekPlanKind::Race)
}

/// Whether the athlete's yes stands for a line: asked for, and the text reads.
fn accepted(conn: &Connection, line: &Checked, follow: bool) -> bool {
    follow
        && !line.holds_workout()
        && reads_steps(line.kind)
        && !read_steps(&line.sport, &line.text, distance_units(conn)).is_empty()
}

/// Whether two lines say the same thing on the same days: every field the
/// athlete wrote is equal, the words folded. A fill leaves out a line already
/// on the list, and a restore lets a held line stand for its twin.
fn same_line(a: &Checked, b: &Checked) -> bool {
    a.kind == b.kind
        && a.day == b.day
        && a.last_day() == b.last_day()
        && fold_name(&a.sport) == fold_name(&b.sport)
        && fold_name(&a.text) == fold_name(&b.text)
        && fold_name(&a.note) == fold_name(&b.note)
        && a.starts_at == b.starts_at
        && a.planned_seconds == b.planned_seconds
        && a.planned_metres == b.planned_metres
        && a.target_load == b.target_load
        && a.priority == b.priority
        && a.goal_seconds == b.goal_seconds
        && match (&a.workout, &b.workout) {
            (None, None) => a.holds_workout() == b.holds_workout(),
            (Some(a), Some(b)) => plan_workouts::same_body(a, b),
            _ => false,
        }
}

/// The time an entry plans: the athlete's own, else the sum of the steps it
/// follows when every step is timed. Never worked out from anything else.
pub(crate) fn planned_seconds_of(line: &WeekPlanLine) -> Option<f64> {
    line.planned_seconds.or_else(|| {
        if line.lines.is_empty() {
            return None;
        }
        line.lines
            .iter()
            .map(|step| step.distance_metres.map_or(step.duration_seconds, |_| None))
            .sum()
    })
}

/// The steps a line follows: its own workout's, or its words' once accepted.
/// A workout of a later version is kept as it is and followed by nothing.
pub(crate) fn followed_items(line: &WeekPlanLine, units: DistanceUnits) -> Vec<plan_steps::Item> {
    match &line.workout {
        Some(workout) if workout.shape == plan_steps::STEPS => plan_steps::read_body(&workout.body)
            .map(|body| body.items)
            .unwrap_or_default(),
        Some(_) => Vec::new(),
        None if line.follow && line.workout_id.is_none() => {
            plan_steps::typed_items(&line.sport, &line.text, units)
        }
        None => Vec::new(),
    }
}

/// The start of the line's day, or of its week's Monday for a line on no day,
/// as the thresholds read it.
fn day_start(line: &WeekPlanLine) -> i64 {
    let day = line.day.as_deref().unwrap_or(&line.week);
    NaiveDate::parse_from_str(day, DAY_FORMAT)
        .ok()
        .and_then(|date| date.and_hms_opt(0, 0, 0))
        .map_or_else(
            || chrono::Utc::now().timestamp(),
            |start| start.and_utc().timestamp(),
        )
}

// The pairs come joined by the unit separator, which no key holds.
const SELECT: &str = "SELECT l.id, l.week_start, l.day, l.sport, l.text, w.from_workout_id,
        w.name, l.copied_from_activity_id,
        (SELECT group_concat(p.activity_id, char(31)) FROM
            (SELECT activity_id FROM plan_pairs
             WHERE owner = 'athlete' AND entry = l.id
             ORDER BY decided_at, activity_id) p),
        l.position,
        l.created_at, l.updated_at, l.follow, l.kind, l.end_day, l.starts_at,
        l.planned_seconds, l.planned_metres, l.target_load, l.note, l.workout_id,
        l.priority, l.goal_seconds, l.series_id, l.only_in_veloq,
        w.id, w.shape, w.sport, w.body, w.created_at, w.updated_at
     FROM week_plan_lines l
     LEFT JOIN plan_workouts w ON w.id = l.workout_id";

fn read(row: &rusqlite::Row<'_>) -> rusqlite::Result<WeekPlanLine> {
    // A kind or priority this build does not know reads as the default, never as a lost line.
    let kind = WeekPlanKind::parse(&row.get::<_, String>(13)?).unwrap_or_default();
    let day: Option<String> = row.get(2)?;
    let end_day = row
        .get::<_, Option<String>>(14)?
        .or_else(|| (kind != WeekPlanKind::Away).then(|| day.clone()).flatten());
    let workout = match row.get::<_, Option<String>>(25)? {
        Some(id) => Some(PlanWorkout {
            id,
            shape: row.get(26)?,
            sport: row.get(27)?,
            name: row.get::<_, Option<String>>(6)?.unwrap_or_default(),
            body: row.get(28)?,
            from_workout_id: row.get(5)?,
            created_at: row.get::<_, i64>(29)? as f64,
            updated_at: row.get::<_, i64>(30)? as f64,
        }),
        None => None,
    };
    Ok(WeekPlanLine {
        id: row.get(0)?,
        week: row.get(1)?,
        day,
        sport: row.get(3)?,
        text: row.get(4)?,
        saved_workout_id: row.get(5)?,
        saved_workout_name: row.get(6)?,
        copied_from_activity_id: row.get(7)?,
        activity_ids: row
            .get::<_, Option<String>>(8)?
            .map(|ids| ids.split('\u{1f}').map(str::to_owned).collect())
            .unwrap_or_default(),
        steps: Vec::new(),
        follow: row.get::<_, i64>(12)? != 0,
        lines: Vec::new(),
        bar: Vec::new(),
        kind,
        end_day,
        starts_at: row.get(15)?,
        planned_seconds: row.get(16)?,
        planned_metres: row.get(17)?,
        target_load: row.get(18)?,
        note: row.get(19)?,
        workout_id: row.get(20)?,
        workout,
        priority: row
            .get::<_, Option<String>>(21)?
            .as_deref()
            .and_then(WeekPlanPriority::parse),
        goal_seconds: row.get(22)?,
        series_id: row.get(23)?,
        only_in_veloq: row.get::<_, i64>(24)? != 0,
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
    read_through(conn, &mut lines);
    if !lines.is_empty() {
        take_sent_pairs(conn, &mut lines)?;
    }
    Ok(lines)
}

/// Fill what a line answers but never stores: the steps its words read as,
/// and what a recording of it follows, with the step bar.
fn read_through(conn: &Connection, lines: &mut [WeekPlanLine]) {
    if lines.is_empty() {
        return;
    }
    let units = distance_units(conn);
    let mut settings: Option<SportSettings> = None;
    for line in lines {
        if line.workout_id.is_none() && reads_steps(line.kind) {
            line.steps = read_steps(&line.sport, &line.text, units);
        }
        line.follow = line.follow && !line.steps.is_empty();
        let items = followed_items(line, units);
        if items.is_empty() {
            continue;
        }
        let settings = settings.get_or_insert_with(|| SportSettings::read(conn));
        let max_hr = super::screens::threshold_max_hr(conn, &line.sport, day_start(line));
        let basis = plan_steps::Basis::own(settings, &line.sport, max_hr);
        let (followed, bar) = plan_steps::lines_and_bar(&items, &basis);
        line.lines = followed;
        line.bar = bar;
    }
}

/// An event Veloq sent for a line is that line, so the activities that
/// answered the event answer the line: the athlete's pairs on the event laid
/// over the source's pairing, each after the line's own and once.
fn take_sent_pairs(conn: &Connection, lines: &mut [WeekPlanLine]) -> rusqlite::Result<()> {
    use crate::persistence::calendar::FfiPlanOwner;
    use crate::persistence::plan_pairs::{SourcePairing, answers};
    let ids: Vec<String> = lines.iter().map(|line| line.id.clone()).collect();
    let sent = super::plan_links::sent_events(conn, &ids)?;
    if sent.is_empty() {
        return Ok(());
    }
    // The source names its activity by the intervals.icu id, held under a key.
    let refs: Vec<&str> = sent
        .iter()
        .filter_map(|event| event.paired_ref.as_deref())
        .collect();
    let holders = super::ride_sources::intervals_holders(conn, &refs)?;
    let source: Vec<SourcePairing> = sent
        .iter()
        .filter_map(|event| {
            let paired = event.paired_ref.as_deref()?;
            Some(SourcePairing {
                event: event.event.clone(),
                activity_id: holders
                    .get(paired)
                    .cloned()
                    .unwrap_or_else(|| paired.to_owned()),
            })
        })
        .collect();
    let keys: Vec<(FfiPlanOwner, String)> = sent
        .iter()
        .map(|event| (FfiPlanOwner::Source, event.event.clone()))
        .collect();
    for answer in answers(conn, &source, &keys)? {
        if answer.owner != FfiPlanOwner::Source {
            continue;
        }
        let Some(event) = sent.iter().find(|event| event.event == answer.entry) else {
            continue;
        };
        if let Some(line) = lines.iter_mut().find(|line| line.id == event.line)
            && !line.activity_ids.contains(&answer.activity_id)
        {
            line.activity_ids.push(answer.activity_id);
        }
    }
    Ok(())
}

fn find(conn: &Connection, id: &str) -> Result<Option<WeekPlanLine>, String> {
    let mut lines = query(conn, "WHERE l.id = ?1", [id]).map_err(|e| e.to_string())?;
    Ok(lines.pop())
}

fn held(conn: &Connection, id: &str) -> Result<WeekPlanLine, String> {
    find(conn, id)?.ok_or_else(|| "no such line".to_owned())
}

/// One line by its id, as a write answers it, or `None` for a line that is
/// not on the list.
pub(crate) fn line_of(conn: &Connection, id: &str) -> Result<Option<WeekPlanLine>, String> {
    find(conn, id)
}

/// A stored line as checked, with the workout it holds, for comparing.
fn checked_line(line: &WeekPlanLine) -> Result<Checked, String> {
    Ok(Checked {
        workout: line.workout.clone(),
        ..checked(&draft_of(line))?
    })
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

/// The lines of the weeks whose Mondays are `first_monday` to `last_monday`,
/// and every earlier line that reaches into the first of them: a span, or
/// time away still going. By week, the lines on no day first, then by day in
/// the order they were added. Each branch takes its own index.
pub(crate) fn touching(
    conn: &Connection,
    first_monday: &str,
    last_monday: &str,
) -> rusqlite::Result<Vec<WeekPlanLine>> {
    query(
        conn,
        "WHERE l.id IN (
            SELECT id FROM week_plan_lines WHERE week_start BETWEEN ?1 AND ?2
            UNION SELECT id FROM week_plan_lines
                WHERE end_day > day AND end_day >= ?1 AND day < ?1
            UNION SELECT id FROM week_plan_lines
                WHERE kind = 'away' AND end_day IS NULL AND day < ?1)
         ORDER BY l.week_start, l.day IS NOT NULL, l.day, l.position, l.id",
        [first_monday, last_monday],
    )
}

/// The first race the athlete planned on `from` or later.
pub(crate) fn next_race_line(
    conn: &Connection,
    from: &str,
) -> rusqlite::Result<Option<WeekPlanLine>> {
    Ok(query(
        conn,
        "WHERE l.kind = 'race' AND l.day >= ?1 ORDER BY l.day, l.position, l.id LIMIT 1",
        [from],
    )?
    .pop())
}

/// The Mondays of the first and the last week holding a line.
pub(crate) fn held_weeks(conn: &Connection) -> rusqlite::Result<Option<(String, String)>> {
    let (first, last): (Option<String>, Option<String>) = conn
        .prepare_cached(
            "SELECT (SELECT MIN(week_start) FROM week_plan_lines),
                    (SELECT MAX(week_start) FROM week_plan_lines)",
        )?
        .query_row([], |row| Ok((row.get(0)?, row.get(1)?)))?;
    Ok(first.zip(last))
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
    /// The plan would hold more than [`plan_workouts::PLAN_BYTE_BUDGET`] in
    /// notes and workouts.
    PlanFull,
    /// An Undo found this entry changed since the change it would undo. The
    /// id names it, and nothing was written.
    Changed(String),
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
            Self::PlanFull => f.write_str(
                "The plan is full. Remove old entries or long notes and workouts to make room.",
            ),
            Self::Changed(id) => write!(f, "the entry {id} has changed since"),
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

/// The workout a draft names, as it would be copied: a saved one as it stands
/// now, or an entry's own. Nothing is written. Refused when none has the id.
fn named_workout(conn: &Connection, line: &Checked) -> Result<Option<PlanWorkout>, String> {
    if let Some(saved) = &line.saved_workout_id {
        return plan_workouts::saved_as_workout(conn, saved, 0)
            .map_err(|e| e.to_string())?
            .map(Some)
            .ok_or_else(|| "no such saved workout".to_owned());
    }
    match &line.workout_id {
        Some(id) => plan_workouts::read(conn, id)
            .map_err(|e| e.to_string())?
            .map(Some)
            .ok_or_else(|| "no such workout".to_owned()),
        None => Ok(None),
    }
}

/// Give a new line a workout of its own: a copy of the saved one or the
/// entry's one its draft names. The one way a line comes to hold a workout.
fn own_workout(conn: &Connection, line: &mut Checked, now: i64) -> Result<(), String> {
    let copy = if let Some(saved) = line.saved_workout_id.take() {
        plan_workouts::copy_saved(conn, &saved, now)?
    } else if let Some(id) = &line.workout_id {
        plan_workouts::copy_row(conn, id, now)?
    } else {
        return Ok(());
    };
    line.workout_id = Some(copy.id.clone());
    line.workout = Some(copy);
    Ok(())
}

/// The columns a line is written to, in the order [`line_values`] answers them.
const COLUMNS: &str = "id, week_start, day, sport, text, saved_workout_id,
     copied_from_activity_id, position, created_at, updated_at, follow,
     kind, end_day, starts_at, planned_seconds, planned_metres, target_load, note, workout_id,
     priority, goal_seconds, series_id, only_in_veloq";
const PLACEHOLDERS: &str = "?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15,
     ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23";

/// Where a line is written, beside what it says.
struct Stored<'a> {
    id: &'a str,
    position: i64,
    stamps: (i64, i64),
    follow: bool,
}

fn line_values(line: &Checked, stored: &Stored<'_>) -> Vec<rusqlite::types::Value> {
    use rusqlite::types::Value as V;
    let text = |v: Option<&str>| v.map_or(V::Null, |v| V::Text(v.to_owned()));
    let real = |v: Option<f64>| v.map_or(V::Null, V::Real);
    vec![
        V::Text(stored.id.to_owned()),
        V::Text(line.week.clone()),
        text(line.day.as_deref()),
        V::Text(line.sport.clone()),
        V::Text(line.text.clone()),
        text(line.saved_workout_id.as_deref()),
        text(line.copied_from_activity_id.as_deref()),
        V::Integer(stored.position),
        V::Integer(stored.stamps.0),
        V::Integer(stored.stamps.1),
        V::Integer(i64::from(stored.follow)),
        V::Text(line.kind.stored().to_owned()),
        text(line.end_day.as_deref()),
        text(line.starts_at.as_deref()),
        real(line.planned_seconds),
        real(line.planned_metres),
        real(line.target_load),
        V::Text(line.note.clone()),
        text(line.workout_id.as_deref()),
        text(line.priority.map(WeekPlanPriority::stored)),
        real(line.goal_seconds),
        text(line.series_id.as_deref()),
        V::Integer(i64::from(line.only_in_veloq)),
    ]
}

fn insert(conn: &Connection, id: &str, line: &Checked, stamps: (i64, i64)) -> Result<(), String> {
    let stored = Stored {
        id,
        position: next_position(conn, &line.week)?,
        stamps,
        follow: accepted(conn, line, line.follow == Some(true)),
    };
    conn.execute(
        &format!("INSERT INTO week_plan_lines ({COLUMNS}) VALUES ({PLACEHOLDERS})"),
        rusqlite::params_from_iter(line_values(line, &stored)),
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

fn add_line(
    conn: &Connection,
    draft: &WeekPlanDraft,
    now: i64,
) -> Result<WeekPlanLine, WeekPlanRefusal> {
    let mut line = checked(draft)?.with_end();
    room_in(conn, &line.week)?;
    own_workout(conn, &mut line, now)?;
    let id = format!("plan-{}", super::mint_local_activity_id());
    insert(conn, &id, &line, (now, now))?;
    Ok(held(conn, &id)?)
}

/// Put `line` on `week`, `day` and `end_day`, at the end of the new week when
/// it changes.
fn place_on(
    conn: &Connection,
    line: &WeekPlanLine,
    week: &str,
    (day, end_day): (Option<&str>, Option<&str>),
    now: i64,
) -> Result<(), WeekPlanRefusal> {
    if week != line.week {
        room_in(conn, week)?;
    }
    place_unchecked(conn, line, week, (day, end_day), now)
}

/// [`place_on`] without the room check, for a change that counted its weeks first.
fn place_unchecked(
    conn: &Connection,
    line: &WeekPlanLine,
    week: &str,
    (day, end_day): (Option<&str>, Option<&str>),
    now: i64,
) -> Result<(), WeekPlanRefusal> {
    let position = if week == line.week {
        i64::from(line.position)
    } else {
        next_position(conn, week)?
    };
    conn.execute(
        "UPDATE week_plan_lines SET week_start = ?1, day = ?2, end_day = ?3, position = ?4,
             updated_at = ?5
         WHERE id = ?6",
        params![week, day, end_day, position, now, line.id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

fn activity_key(activity_id: &str) -> Result<&str, String> {
    let activity_id = activity_id.trim();
    if activity_id.is_empty() {
        return Err("an activity has an id".into());
    }
    Ok(activity_id)
}

/// Write the pairs of `activities` through `write`, answering each activity's
/// row before and after.
fn pairs_change(
    conn: &Connection,
    activities: &[String],
    write: impl FnOnce() -> rusqlite::Result<()>,
) -> Result<WeekPlanChange, String> {
    use crate::persistence::plan_pairs::rows_of;
    let pairs_before = rows_of(conn, activities).map_err(|e| e.to_string())?;
    write().map_err(|e| e.to_string())?;
    Ok(WeekPlanChange {
        pairs_before,
        pairs_after: rows_of(conn, activities).map_err(|e| e.to_string())?,
        ..WeekPlanChange::default()
    })
}

fn record_line(
    conn: &Connection,
    id: &str,
    activity_id: &str,
    now: i64,
) -> Result<WeekPlanChange, String> {
    use crate::persistence::{calendar::FfiPlanOwner, plan_pairs};
    let activity_id = activity_key(activity_id)?;
    let before = held(conn, id)?;
    let pairs = pairs_change(conn, &[activity_id.to_owned()], || {
        plan_pairs::assign(
            conn,
            activity_id,
            (FfiPlanOwner::Athlete, id),
            plan_pairs::FfiPairOrigin::Recording,
            now,
        )?;
        ask_while_on(conn, &[activity_id.to_owned()], now)
    })?;
    Ok(WeekPlanChange {
        after: vec![held(conn, id)?],
        before: vec![before],
        ..pairs
    })
}

fn assign_activity(
    conn: &Connection,
    activity_id: &str,
    owner: crate::persistence::calendar::FfiPlanOwner,
    entry: &str,
    now: i64,
) -> Result<WeekPlanChange, String> {
    use crate::persistence::{calendar::FfiPlanOwner, plan_pairs};
    let activity_id = activity_key(activity_id)?;
    let entry = entry.trim();
    if entry.is_empty() {
        return Err("an entry has an id".into());
    }
    if owner == FfiPlanOwner::Athlete {
        held(conn, entry)?;
    }
    pairs_change(conn, &[activity_id.to_owned()], || {
        plan_pairs::assign(
            conn,
            activity_id,
            (owner, entry),
            plan_pairs::FfiPairOrigin::Athlete,
            now,
        )?;
        ask_while_on(conn, &[activity_id.to_owned()], now)
    })
}

/// Mark the pairs of `activities` asked when the exchange is on: a pairing
/// the athlete makes then goes to the calendar's account. Made while it is
/// off, a pair waits for its own tick in the list.
fn ask_while_on(conn: &Connection, activities: &[String], now: i64) -> rusqlite::Result<()> {
    if crate::persistence::plan_links::on_for(conn)?.is_none() {
        return Ok(());
    }
    crate::persistence::plan_pairs::ask(conn, activities, now)
}

fn assign_many(
    conn: &Connection,
    pairs: &[crate::persistence::plan_pairs::PlanPair],
    now: i64,
) -> Result<WeekPlanChange, String> {
    let mut activities = Vec::new();
    for pair in pairs {
        activity_key(&pair.activity_id)?;
        if pair.owner.is_some() != pair.entry.is_some() {
            return Err("a pair names both whose entry it is and which, or neither".into());
        }
        activities.push(pair.activity_id.trim().to_owned());
    }
    pairs_change(conn, &activities, || {
        pairs.iter().try_for_each(|pair| {
            crate::persistence::plan_pairs::put(
                conn,
                &crate::persistence::plan_pairs::PlanPair {
                    activity_id: pair.activity_id.trim().to_owned(),
                    ..pair.clone()
                },
            )
        })?;
        ask_while_on(conn, &activities, now)
    })
}

/// Follow an activity whose key changes, inside the caller's transaction.
pub(crate) fn rehome(conn: &Connection, from: &str, to: &str) -> rusqlite::Result<()> {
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
        "UPDATE week_plan_lines SET copied_from_activity_id = NULL
         WHERE copied_from_activity_id = ?1",
        [id],
    )?;
    Ok(())
}

#[cfg(test)]
#[path = "tests/week_plan.rs"]
mod tests;
