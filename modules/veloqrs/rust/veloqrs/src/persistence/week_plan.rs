//! The athlete's own week plan: a short list of lines for a week, each on a
//! day of it or on none.
//!
//! The one owner of the list. A line holds a sport and a text, a saved
//! strength workout, or both, and nothing scored: no done mark, no state but
//! the activity recorded from it. Every write goes through [`apply`], which
//! answers the lines as they stood before and as they stand after, so an Undo
//! is a [`WeekPlanCommand::Restore`] of the before and a remove of the rest.
//! A fill is previewed by [`fill_preview`], which writes nothing.

use std::collections::BTreeMap;

use chrono::{Datelike, Duration, NaiveDate};
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::Value;

use super::name_fold::fold_name;
use super::record_backup::RecordRow;
use crate::strength::endurance_line::{
    DistanceUnits, EnduranceLineReading, EnduranceSport, EnduranceStepKind, read_endurance_line,
};

mod fill;
mod restore;
mod screen;

pub use fill::*;
pub use restore::*;
pub use screen::*;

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

/// What an entry of the plan is. Each kind needs some fields and refuses
/// others, as [`checked`] holds them.
#[derive(
    Debug, Clone, Copy, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum,
)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWeekPlanKind")]
pub enum WeekPlanKind {
    /// Something to do: a sport, and words, a workout, a time or a distance.
    #[default]
    Session,
    /// A race on a day, with its priority.
    Race,
    /// Words on a day, a span, or the week.
    Note,
    /// Time away from a first day, to a last day or still going.
    Away,
    /// A figure for the week: one of a time, a distance or a load.
    Target,
}

impl WeekPlanKind {
    fn stored(self) -> &'static str {
        match self {
            Self::Session => "session",
            Self::Race => "race",
            Self::Note => "note",
            Self::Away => "away",
            Self::Target => "target",
        }
    }

    fn parse(stored: &str) -> Option<Self> {
        [
            Self::Session,
            Self::Race,
            Self::Note,
            Self::Away,
            Self::Target,
        ]
        .into_iter()
        .find(|kind| kind.stored() == stored)
    }
}

/// How much a race matters, A the most.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWeekPlanPriority")]
pub enum WeekPlanPriority {
    // The letters as a calendar writes them, as they are stored.
    #[serde(rename = "A")]
    A,
    #[serde(rename = "B")]
    B,
    #[serde(rename = "C")]
    C,
}

impl WeekPlanPriority {
    fn stored(self) -> &'static str {
        match self {
            Self::A => "A",
            Self::B => "B",
            Self::C => "C",
        }
    }

    fn parse(stored: &str) -> Option<Self> {
        [Self::A, Self::B, Self::C]
            .into_iter()
            .find(|priority| priority.stored() == stored)
    }
}

/// A field an edit empties. An edit leaves a field it does not name and does
/// not set as it was, so a page that knows nothing of a field never blanks it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWeekPlanField")]
pub enum WeekPlanField {
    EndDay,
    StartsAt,
    PlannedSeconds,
    PlannedMetres,
    TargetLoad,
    Note,
    WorkoutId,
    Priority,
    GoalSeconds,
    SeriesId,
}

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
    pub kind: WeekPlanKind,
    /// The last day, inclusive: the line's own day for a one-day entry. `None`
    /// for a line on no day, and for time away that is still going.
    /// Unit: iso_date.
    pub end_day: Option<String>,
    /// The local time it starts, `HH:MM`.
    pub starts_at: Option<String>,
    /// The time the athlete typed.
    /// Unit: second.
    pub planned_seconds: Option<f64>,
    /// The distance the athlete typed.
    /// Unit: metre.
    pub planned_metres: Option<f64>,
    /// The load a target asks for, as the athlete typed it.
    /// Unit: tss.
    pub target_load: Option<f64>,
    /// The athlete's note, trimmed. Empty for none.
    pub note: String,
    /// The entry's own workout.
    pub workout_id: Option<String>,
    /// A race's priority.
    pub priority: Option<WeekPlanPriority>,
    /// A race's goal time.
    /// Unit: second.
    pub goal_seconds: Option<f64>,
    /// Shared by the entries one repeat made.
    pub series_id: Option<String>,
    /// Kept in Veloq and never sent to a calendar.
    pub only_in_veloq: bool,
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
///
/// In an edit the first seven fields say what the line becomes, as they
/// always have. Every field after them left `None` keeps what the line holds,
/// and an edit's `clear` empties one, so a page that predates a field never
/// blanks it. In an add a `None` is empty, and the kind a session.
#[derive(
    Debug, Clone, Default, PartialEq, serde::Serialize, serde::Deserialize, uniffi::Record,
)]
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
    #[serde(default)]
    pub kind: Option<WeekPlanKind>,
    /// The last day, inclusive. An add with none on a dated entry ends on its
    /// day, except time away, which is then still going.
    /// Unit: iso_date.
    #[serde(default)]
    pub end_day: Option<String>,
    /// Local `HH:MM`.
    #[serde(default)]
    pub starts_at: Option<String>,
    /// Unit: second.
    #[serde(default)]
    pub planned_seconds: Option<f64>,
    /// Unit: metre.
    #[serde(default)]
    pub planned_metres: Option<f64>,
    /// Unit: tss.
    #[serde(default)]
    pub target_load: Option<f64>,
    #[serde(default)]
    pub note: Option<String>,
    #[serde(default)]
    pub workout_id: Option<String>,
    #[serde(default)]
    pub priority: Option<WeekPlanPriority>,
    /// Unit: second.
    #[serde(default)]
    pub goal_seconds: Option<f64>,
    #[serde(default)]
    pub series_id: Option<String>,
    #[serde(default)]
    pub only_in_veloq: Option<bool>,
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
    /// Change a line's text, sport, saved workout, week or day, any field the
    /// draft sets, and empty the fields `clear` names. The activity recorded
    /// from it stays joined.
    Edit {
        id: String,
        draft: WeekPlanDraft,
        clear: Vec<WeekPlanField>,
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

/// Where a fill takes its lines from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWeekPlanSource")]
pub enum WeekPlanSource {
    /// The week's own list of lines.
    Planned,
    /// The week's activities, each as a line.
    Done,
}

/// A week a fill can copy from, with what it holds.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWeekPlanFillWeek")]
pub struct WeekPlanFillWeek {
    /// The Monday of the week.
    /// Unit: iso_date.
    pub week: String,
    /// Lines on the week's list.
    /// Unit: count.
    pub planned: u32,
    /// Activities done in the week.
    /// Unit: count.
    pub done: u32,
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
    /// Whether the lines are that week's activities.
    pub from_activities: bool,
    /// The lines on offer, each on the same weekday of the week filled, none
    /// already on its list.
    pub lines: Vec<WeekPlanDraft>,
    /// The weeks a fill can copy from, newest first, each with what it holds,
    /// so a choice of week is offered beside the lines.
    pub weeks: Vec<WeekPlanFillWeek>,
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

fn draft_of(line: &WeekPlanLine) -> WeekPlanDraft {
    WeekPlanDraft {
        week: line.week.clone(),
        day: line.day.clone(),
        sport: line.sport.clone(),
        text: line.text.clone(),
        saved_workout_id: line.saved_workout_id.clone(),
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

/// Whether a kind's words are read as steps: only what is done is followed.
fn reads_steps(kind: WeekPlanKind) -> bool {
    matches!(kind, WeekPlanKind::Session | WeekPlanKind::Race)
}

/// Whether the athlete's yes stands for a line: asked for, and the text reads.
fn accepted(conn: &Connection, line: &Checked, follow: bool) -> bool {
    follow
        && line.saved_workout_id.is_none()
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
        && a.saved_workout_id == b.saved_workout_id
        && a.workout_id == b.workout_id
}

/// The time an entry plans: the athlete's own, else the sum of the steps they
/// accepted when every step is timed. Never worked out from anything else.
pub(crate) fn planned_seconds_of(line: &WeekPlanLine) -> Option<f64> {
    line.planned_seconds.or_else(|| {
        if !line.follow || line.steps.is_empty() {
            return None;
        }
        line.steps.iter().map(|step| step.seconds).sum()
    })
}

const SELECT: &str = "SELECT l.id, l.week_start, l.day, l.sport, l.text, l.saved_workout_id,
        s.name, l.copied_from_activity_id, l.recorded_activity_id, l.position,
        l.created_at, l.updated_at, l.follow, l.kind, l.end_day, l.starts_at,
        l.planned_seconds, l.planned_metres, l.target_load, l.note, l.workout_id,
        l.priority, l.goal_seconds, l.series_id, l.only_in_veloq
     FROM week_plan_lines l
     LEFT JOIN strength_sessions s ON s.id = l.saved_workout_id AND s.kind = 'saved'";

fn read(row: &rusqlite::Row<'_>) -> rusqlite::Result<WeekPlanLine> {
    // A kind or priority this build does not know reads as the default, never as a lost line.
    let kind = WeekPlanKind::parse(&row.get::<_, String>(13)?).unwrap_or_default();
    let day: Option<String> = row.get(2)?;
    let end_day = row
        .get::<_, Option<String>>(14)?
        .or_else(|| (kind != WeekPlanKind::Away).then(|| day.clone()).flatten());
    Ok(WeekPlanLine {
        id: row.get(0)?,
        week: row.get(1)?,
        day,
        sport: row.get(3)?,
        text: row.get(4)?,
        saved_workout_id: row.get(5)?,
        saved_workout_name: row.get(6)?,
        copied_from_activity_id: row.get(7)?,
        recorded_activity_id: row.get(8)?,
        steps: Vec::new(),
        follow: row.get::<_, i64>(12)? != 0,
        kind,
        end_day,
        starts_at: row.get(15)?,
        planned_seconds: row.get(16)?,
        planned_metres: row.get(17)?,
        target_load: row.get(18)?,
        note: row.get(19)?,
        workout_id: row.get(20)?,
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
    if !lines.is_empty() {
        let units = distance_units(conn);
        for line in &mut lines {
            if line.saved_workout_id.is_none() && reads_steps(line.kind) {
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

/// The columns a line is written to, in the order [`line_values`] answers them.
const COLUMNS: &str = "id, week_start, day, sport, text, saved_workout_id,
     copied_from_activity_id, recorded_activity_id, position, created_at, updated_at, follow,
     kind, end_day, starts_at, planned_seconds, planned_metres, target_load, note, workout_id,
     priority, goal_seconds, series_id, only_in_veloq";
const PLACEHOLDERS: &str = "?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15,
     ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24";

/// Where a line is written and what it is joined to, beside what it says.
struct Stored<'a> {
    id: &'a str,
    recorded_activity_id: Option<&'a str>,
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
        text(stored.recorded_activity_id),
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

fn insert(
    conn: &Connection,
    id: &str,
    line: &Checked,
    recorded_activity_id: Option<&str>,
    stamps: (i64, i64),
) -> Result<(), String> {
    let stored = Stored {
        id,
        recorded_activity_id,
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
    let line = checked(draft)?.with_end();
    if let Some(saved) = &line.saved_workout_id {
        saved_workout_exists(conn, saved)?;
    }
    room_in(conn, &line.week)?;
    let id = format!("plan-{}", super::mint_local_activity_id());
    insert(conn, &id, &line, None, (now, now))?;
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
    let position = if week == line.week {
        i64::from(line.position)
    } else {
        room_in(conn, week)?;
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

/// The draft an edit writes: the first seven fields as the edit gives them,
/// and every later field the edit gives, empties through `clear`, or leaves as
/// the line held it.
fn edited(before: &WeekPlanLine, draft: &WeekPlanDraft, clear: &[WeekPlanField]) -> WeekPlanDraft {
    fn pick<T: Clone>(given: &Option<T>, held: &Option<T>, cleared: bool) -> Option<T> {
        match given {
            Some(value) => Some(value.clone()),
            None if cleared => None,
            None => held.clone(),
        }
    }
    let held = draft_of(before);
    let cleared = |field: WeekPlanField| clear.contains(&field);
    // A span left as it was keeps its length from wherever its first day goes.
    let end_day = match (&draft.end_day, cleared(WeekPlanField::EndDay)) {
        (Some(end), _) => Some(end.clone()),
        (None, true) => None,
        (None, false) => {
            let span = (
                before.day.as_deref(),
                before.end_day.as_deref(),
                draft.day.as_deref(),
            );
            match span {
                (Some(first), Some(last), Some(day)) => {
                    match (parse_day(first), parse_day(last), parse_day(day)) {
                        (Ok(first), Ok(last), Ok(day)) => Some(iso(day + (last - first))),
                        _ => None,
                    }
                }
                _ => None,
            }
        }
    };
    WeekPlanDraft {
        kind: draft.kind.or(held.kind),
        end_day,
        starts_at: pick(
            &draft.starts_at,
            &held.starts_at,
            cleared(WeekPlanField::StartsAt),
        ),
        planned_seconds: pick(
            &draft.planned_seconds,
            &held.planned_seconds,
            cleared(WeekPlanField::PlannedSeconds),
        ),
        planned_metres: pick(
            &draft.planned_metres,
            &held.planned_metres,
            cleared(WeekPlanField::PlannedMetres),
        ),
        target_load: pick(
            &draft.target_load,
            &held.target_load,
            cleared(WeekPlanField::TargetLoad),
        ),
        note: pick(&draft.note, &held.note, cleared(WeekPlanField::Note)),
        workout_id: pick(
            &draft.workout_id,
            &held.workout_id,
            cleared(WeekPlanField::WorkoutId),
        ),
        priority: pick(
            &draft.priority,
            &held.priority,
            cleared(WeekPlanField::Priority),
        ),
        goal_seconds: pick(
            &draft.goal_seconds,
            &held.goal_seconds,
            cleared(WeekPlanField::GoalSeconds),
        ),
        series_id: pick(
            &draft.series_id,
            &held.series_id,
            cleared(WeekPlanField::SeriesId),
        ),
        only_in_veloq: draft.only_in_veloq.or(held.only_in_veloq),
        ..draft.clone()
    }
}

fn edit_line(
    conn: &Connection,
    id: &str,
    draft: &WeekPlanDraft,
    clear: &[WeekPlanField],
    now: i64,
) -> Result<WeekPlanChange, WeekPlanRefusal> {
    let before = held(conn, id)?;
    let line = checked(&edited(&before, draft, clear))?;
    if let Some(saved) = &line.saved_workout_id
        && before.saved_workout_id.as_ref() != Some(saved)
    {
        saved_workout_exists(conn, saved)?;
    }
    place_on(
        conn,
        &before,
        &line.week,
        (line.day.as_deref(), line.end_day.as_deref()),
        now,
    )?;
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
             copied_from_activity_id = ?4, follow = ?5, kind = ?6, starts_at = ?7,
             planned_seconds = ?8, planned_metres = ?9, target_load = ?10, note = ?11,
             workout_id = ?12, priority = ?13, goal_seconds = ?14, series_id = ?15,
             only_in_veloq = ?16
         WHERE id = ?17",
        params![
            line.sport,
            line.text,
            line.saved_workout_id,
            line.copied_from_activity_id,
            accepted(conn, &line, follow),
            line.kind.stored(),
            line.starts_at,
            line.planned_seconds,
            line.planned_metres,
            line.target_load,
            line.note,
            line.workout_id,
            line.priority.map(WeekPlanPriority::stored),
            line.goal_seconds,
            line.series_id,
            line.only_in_veloq,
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
    let updates = COLUMNS
        .split(',')
        .map(str::trim)
        .filter(|column| *column != "id")
        .map(|column| format!("{column} = excluded.{column}"))
        .collect::<Vec<_>>()
        .join(", ");
    let sql = format!(
        "INSERT INTO week_plan_lines ({COLUMNS}) VALUES ({PLACEHOLDERS})
         ON CONFLICT (id) DO UPDATE SET {updates}"
    );
    let mut before = Vec::new();
    for restored in lines {
        let line = checked(&draft_of(restored))?;
        if line.week != restored.week {
            return Err("a line's week is a Monday".into());
        }
        if let Some(held) = find(conn, &restored.id)? {
            before.push(held);
        }
        let stored = Stored {
            id: &restored.id,
            recorded_activity_id: restored.recorded_activity_id.as_deref(),
            position: i64::from(restored.position),
            stamps: (restored.created_at as i64, restored.updated_at as i64),
            follow: accepted(conn, &line, restored.follow),
        };
        conn.execute(
            &sql,
            rusqlite::params_from_iter(line_values(&line, &stored)),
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
    let shift = Duration::days(i64::from(days));
    for line in &lines {
        let to = parse_day(line.day.as_deref().unwrap_or(&day))? + shift;
        // A span keeps its length, and time away still going stays open.
        let end = match line.end_day.as_deref() {
            Some(end) => Some(iso(parse_day(end)? + shift)),
            None => None,
        };
        place_on(
            conn,
            line,
            &iso(monday_of(to)),
            (Some(&iso(to)), end.as_deref()),
            now,
        )?;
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
        WeekPlanCommand::Edit { id, draft, clear } => edit_line(&tx, id, draft, clear, now)?,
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
