//! The Plan screen's reads: one week in full, and a run of weeks as rows.
//!
//! One builder makes every week both reads answer, and the week totals of the
//! calendar screen. It joins the athlete's lines, the received events the
//! offered filter passes, read from their typed columns with no body parsed,
//! and the activities. Which activity answered which entry is the pairs'
//! answer, the athlete's word laid over the source's. A week costs the same
//! statements whatever the history holds, and a run of weeks the same as one.

use std::collections::{HashMap, HashSet};

use super::*;
use crate::persistence::calendar::FfiPlanOwner;
use crate::persistence::calendar_store::{Offer, OfferedColumns};
use crate::persistence::library_sources::FfiSourceKind;
use crate::persistence::plan_pairs::{self, SourcePairing};

/// The most weeks one run of weeks answers.
pub const PLAN_WEEKS_MAX: u32 = 104;

const DAY_SECONDS: i64 = 86_400;

/// What a plan entry is, as the Plan screen orders and draws it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlanEntryKind")]
pub enum PlanEntryKind {
    Race,
    Session,
    /// Time off: the athlete's time away, or a holiday received.
    Away,
    /// An illness, as received.
    Ill,
    /// An injury, as received.
    Injured,
    /// A day the source says the athlete can train less, or not at all.
    Availability,
    Note,
    /// A figure for the week. Drawn in the week's head, never on a day.
    Target,
    /// A season start, or a training plan applied from its day.
    Marker,
    /// A change to the fitness settings.
    Setting,
    /// A kind this engine does not know, drawn by its name and days.
    Other,
}

impl PlanEntryKind {
    /// Within a day: race, session, time off, availability, note, then the
    /// kinds no athlete plans.
    fn rank(self) -> u8 {
        match self {
            Self::Race => 0,
            Self::Session => 1,
            Self::Away | Self::Ill | Self::Injured => 2,
            Self::Availability => 3,
            Self::Note => 4,
            Self::Target | Self::Marker | Self::Setting | Self::Other => 5,
        }
    }

    /// Only what is meant to be done adds to planned time.
    fn planned(self) -> bool {
        matches!(self, Self::Race | Self::Session)
    }

    fn time_off(self) -> bool {
        matches!(self, Self::Away | Self::Ill | Self::Injured)
    }

    /// A marker or a settings change is shown, and is nothing the athlete has
    /// to do, so a row of the weeks does not count it.
    fn counted(self) -> bool {
        !matches!(self, Self::Marker | Self::Setting)
    }
}

/// Why the athlete cannot change an entry here.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlanEntryLock")]
pub enum PlanEntryLock {
    /// Received from the source's calendar, where it is changed.
    Received,
    /// An illness or injury mark, shown as received and never changed.
    HealthMark,
}

/// What a target counts.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlanTargetMeasure")]
pub enum PlanTargetMeasure {
    Time,
    Distance,
    Load,
}

/// An activity as the Plan screen names it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlanWeekActivity")]
pub struct PlanWeekActivity {
    /// The id the library keys the activity by.
    pub id: String,
    pub name: String,
    pub sport_type: String,
    /// The local day it started on.
    /// Unit: iso_date.
    pub day: String,
    /// Unit: second.
    pub moving_time: f64,
    /// Unit: metre.
    pub distance: f64,
    /// Unit: tss.
    pub training_load: Option<f64>,
    /// `Some(true)` when the source paired it with its entry, `None` when the
    /// athlete did or it is on no entry.
    pub source_paired: Option<bool>,
}

/// A load a source gave, named by the source.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlanLoad")]
pub struct PlanLoad {
    /// Unit: tss.
    pub load: f64,
    pub source: FfiSourceKind,
}

/// One entry of the plan: the athlete's own, or one a source sent, with the
/// activities that answered it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlanWeekEntry")]
pub struct PlanWeekEntry {
    /// The line's id, or the received event's id.
    pub key: String,
    pub owner: FfiPlanOwner,
    pub kind: PlanEntryKind,
    /// Empty when the entry names no sport.
    pub sport: String,
    /// The words, the workout's name, or the event's name.
    pub name: String,
    /// `None` for an entry on any day of its week.
    /// Unit: iso_date.
    pub first_day: Option<String>,
    /// Inclusive. `None` on any day, and for time away still going.
    /// Unit: iso_date.
    pub last_day: Option<String>,
    /// Local `HH:MM`.
    pub starts_at: Option<String>,
    /// Unit: second.
    pub planned_seconds: Option<f64>,
    /// Unit: metre.
    pub planned_metres: Option<f64>,
    /// The source's planned load. The athlete's entries carry none.
    /// Unit: tss.
    pub planned_load: Option<f64>,
    pub priority: Option<WeekPlanPriority>,
    /// The training plan a received entry came with.
    pub plan_name: Option<String>,
    /// The held activities that answered it. A pair whose activity is not
    /// held is left out.
    pub activities: Vec<PlanWeekActivity>,
    /// `None` when no held activity answered it.
    /// Unit: second.
    pub done_seconds: Option<f64>,
    /// Unit: metre.
    pub done_metres: Option<f64>,
    /// `None` when no answering activity carries a load.
    /// Unit: tss.
    pub done_load: Option<f64>,
    /// Whether the athlete may change it here.
    pub may_change: bool,
    /// Why not, when they may not.
    pub locked: Option<PlanEntryLock>,
    /// The athlete's line in full, `None` for a received entry. Its steps are
    /// read from its words, and a received entry's when its day is opened.
    pub line: Option<WeekPlanLine>,
    /// What the athlete changed of a received entry in Veloq only, `None`
    /// when it is drawn as the source holds it.
    pub changed_here: Option<crate::persistence::plan_stand_ins::StandInMark>,
    /// Planned beside done, read for the one week the Plan screen opens and
    /// the day sheet draws. `None` in a read of many weeks.
    pub beside: Option<crate::persistence::plan_pairs::BesideDoneWire>,
    /// The name of the received event the athlete said this own entry is the
    /// same session as. That event is not drawn, and the entry takes the
    /// activities that answered it.
    pub same_as: Option<String>,
    /// The route or section the athlete chose for the entry, `None` when they
    /// chose none or the one chosen is no longer held.
    pub place: Option<crate::persistence::plan_places::ChosenPlace>,
}

/// One day of a week, or the entries on any day of it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlanWeekDay")]
pub struct PlanWeekDay {
    /// `None` for any day of the week.
    /// Unit: iso_date.
    pub day: Option<String>,
    /// In the order within a day: race, session, time off, availability,
    /// note. Within a kind those with a start time, earliest first, then the
    /// received ones, then the athlete's in the order they were added. An
    /// entry over several days sits on its first day in the week.
    pub entries: Vec<PlanWeekEntry>,
    /// The day's activities no entry answers.
    pub other_activities: Vec<PlanWeekActivity>,
}

/// A target for the week, beside what was done in its measure and sport.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlanWeekTarget")]
pub struct PlanWeekTarget {
    pub key: String,
    pub owner: FfiPlanOwner,
    /// Empty for every sport.
    pub sport: String,
    pub measure: PlanTargetMeasure,
    /// Unit: FfiPlanTargetMeasure.
    pub target: f64,
    /// The week's activities of that sport in that measure. A load is `None`
    /// when none carries one.
    /// Unit: FfiPlanTargetMeasure.
    pub done: Option<f64>,
    /// The week's sessions and races of that sport that carry a figure in the
    /// measure, summed. `None` for a received target, whose units are unread,
    /// and for a load no named source gave.
    /// Unit: FfiPlanTargetMeasure.
    pub planned: Option<f64>,
    pub may_change: bool,
    pub locked: Option<PlanEntryLock>,
}

/// The figures at the head of a week.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlanWeekHead")]
pub struct PlanWeekHead {
    /// The sessions and races that start in the week and have a time, each
    /// once, whoever wrote it.
    /// Unit: second.
    pub planned_seconds: f64,
    /// The sessions and races that start in the week with a time.
    /// Unit: count.
    pub timed: u32,
    /// The sessions and races that start in the week.
    /// Unit: count.
    pub sessions: u32,
    /// Unit: metre.
    pub planned_metres: f64,
    /// The source's load over its entries that carry one, `None` when none
    /// does. Never worked out.
    pub planned_load: Option<PlanLoad>,
    /// Every activity of the week, on an entry or not.
    /// Unit: second.
    pub done_seconds: f64,
    /// Unit: metre.
    pub done_metres: f64,
    /// Unit: count.
    pub done_count: u32,
    /// The days of the week some time off covers.
    /// Unit: count.
    pub away_days: u32,
    pub targets: Vec<PlanWeekTarget>,
    /// The week's own notes, the athlete's and the source's.
    pub notes: Vec<PlanWeekEntry>,
    /// The week's activities on no entry.
    /// Unit: count.
    pub unplanned_activities: u32,
}

/// One week of the plan as the Plan screen draws it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlanWeek")]
pub struct PlanWeek {
    /// The Monday.
    /// Unit: iso_date.
    pub week: String,
    /// The Sunday.
    /// Unit: iso_date.
    pub last_day: String,
    /// The athlete's day the week was read against.
    /// Unit: iso_date.
    pub today: String,
    pub this_week: bool,
    pub head: PlanWeekHead,
    /// Any day, then Monday to Sunday.
    pub days: Vec<PlanWeekDay>,
    /// The sport the library holds most activities of, which an entry added
    /// from the Plan screen starts on. `None` in a run of weeks.
    pub usual_sport: Option<String>,
}

/// One week as a row of the weeks list. Every figure is its week read's.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlanWeeksRow")]
pub struct PlanWeeksRow {
    /// The Monday.
    /// Unit: iso_date.
    pub week: String,
    /// Unit: second.
    pub planned_seconds: f64,
    /// Unit: second.
    pub done_seconds: f64,
    /// The entries drawn on the week's days and on any day of it.
    /// Unit: count.
    pub entries: u32,
    /// The week's first race.
    pub race_name: Option<String>,
    pub race_priority: Option<WeekPlanPriority>,
    /// Unit: count.
    pub away_days: u32,
    /// The training plan the week's received entries came with.
    pub plan_name: Option<String>,
    /// Whether the source's calendar holds this week. Always true with no
    /// source of a calendar.
    pub held: bool,
    pub this_week: bool,
}

/// The first race from today on.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlanNextRace")]
pub struct PlanNextRace {
    pub key: String,
    pub owner: FfiPlanOwner,
    pub name: String,
    /// Unit: iso_date.
    pub day: String,
    /// Unit: count.
    pub days_away: u32,
    pub priority: Option<WeekPlanPriority>,
}

/// A run of weeks as the weeks list draws it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlanWeeks")]
pub struct PlanWeeks {
    /// The athlete's day the weeks were read against.
    /// Unit: iso_date.
    pub today: String,
    pub rows: Vec<PlanWeeksRow>,
    pub next_race: Option<PlanNextRace>,
    /// The Monday of the first week any entry is held for.
    /// Unit: iso_date.
    pub first_week: Option<String>,
    /// The Monday of the last week any entry is planned in.
    /// Unit: iso_date.
    pub last_planned_week: Option<String>,
}

/// Where an entry sorts within its day: kind, a start time first and earliest
/// first, received before the athlete's, then the order each came in.
type SortKey = (u8, bool, Option<String>, u8, i64);

fn sort_key(entry: &PlanWeekEntry, order: i64) -> SortKey {
    (
        entry.kind.rank(),
        entry.starts_at.is_none(),
        entry.starts_at.clone(),
        match entry.owner {
            FfiPlanOwner::Source => 0,
            FfiPlanOwner::Athlete => 1,
        },
        order,
    )
}

/// One week as it is gathered, before its head is summed.
struct Gathered {
    /// Any day, then Monday to Sunday. Each entry carries whether it starts
    /// in this week, which alone counts its figures.
    slots: Vec<Vec<(SortKey, PlanWeekEntry, bool)>>,
    notes: Vec<(SortKey, PlanWeekEntry)>,
    targets: Vec<PlanWeekTarget>,
    away: [bool; 7],
}

impl Gathered {
    fn new() -> Self {
        Self {
            slots: (0..8).map(|_| Vec::new()).collect(),
            notes: Vec::new(),
            targets: Vec::new(),
            away: [false; 7],
        }
    }
}

/// The entries and activities of a run of weeks, gathered once.
struct Run {
    first: NaiveDate,
    last: NaiveDate,
    weeks: Vec<Gathered>,
}

impl Run {
    fn week_of_day(&self, day: NaiveDate) -> Option<usize> {
        (self.first..=self.last)
            .contains(&day)
            .then(|| ((day - self.first).num_days() / 7) as usize)
    }

    /// Draw an entry on the first day of each week of the run that `from` to
    /// `to` covers, and mark time off on every day it covers.
    fn place_span(&mut self, from: NaiveDate, to: NaiveDate, key: &SortKey, entry: &PlanWeekEntry) {
        let start_week = monday_of(from);
        let to = to.min(self.last);
        let mut day = from.max(self.first);
        let mut drawn_in = None;
        while day <= to {
            let offset = (day - self.first).num_days();
            let (week, slot) = ((offset / 7) as usize, (offset % 7) as usize);
            if entry.kind.time_off() {
                self.weeks[week].away[slot] = true;
            }
            if drawn_in != Some(week) {
                self.weeks[week].slots[slot + 1].push((
                    key.clone(),
                    entry.clone(),
                    monday_of(day) == start_week,
                ));
                drawn_in = Some(week);
            }
            day += Duration::days(1);
        }
    }

    fn place_any_day(&mut self, week: NaiveDate, key: SortKey, entry: PlanWeekEntry) {
        if let Some(i) = self.week_of_day(week) {
            self.weeks[i].slots[0].push((key, entry, true));
        }
    }

    fn place_note(&mut self, week: NaiveDate, key: SortKey, entry: PlanWeekEntry) {
        if let Some(i) = self.week_of_day(week) {
            self.weeks[i].notes.push((key, entry));
        }
    }

    fn place_target(&mut self, week: NaiveDate, target: PlanWeekTarget) {
        if let Some(i) = self.week_of_day(week) {
            self.weeks[i].targets.push(target);
        }
    }
}

pub(super) fn midnight(day: NaiveDate) -> i64 {
    day.and_time(chrono::NaiveTime::MIN).and_utc().timestamp()
}

pub(super) fn activity_rows(
    conn: &Connection,
    filter: &str,
    args: impl rusqlite::Params,
) -> rusqlite::Result<Vec<PlanWeekActivity>> {
    let mut stmt = conn.prepare_cached(&format!(
        "SELECT activity_id, name, sport_type, date, moving_time, distance, training_load
         FROM activity_metrics {filter} ORDER BY date, activity_id"
    ))?;
    let rows = stmt.query_map(args, |row| {
        Ok((
            PlanWeekActivity {
                id: row.get(0)?,
                name: row.get(1)?,
                sport_type: row.get(2)?,
                day: String::new(),
                moving_time: row.get(4)?,
                distance: row.get(5)?,
                training_load: row.get(6)?,
                source_paired: None,
            },
            row.get::<_, i64>(3)?,
        ))
    })?;
    let mut activities = Vec::new();
    for row in rows {
        let (mut activity, date) = row?;
        // A stored date is local wall time kept as UTC seconds.
        let Some(at) = chrono::DateTime::from_timestamp(date, 0) else {
            continue;
        };
        activity.day = at.format(DAY_FORMAT).to_string();
        activities.push(activity);
    }
    Ok(activities)
}

/// The entry's handle in the pairs' answer, owner and key together.
fn handle(owner: FfiPlanOwner, key: &str) -> String {
    match owner {
        FfiPlanOwner::Source => format!("source:{key}"),
        FfiPlanOwner::Athlete => format!("athlete:{key}"),
    }
}

pub(super) fn received_kind(event: &OfferedColumns) -> PlanEntryKind {
    let limited = event
        .availability
        .as_deref()
        .is_some_and(|a| !a.is_empty() && a != "NORMAL");
    match event.category.as_deref().unwrap_or_default() {
        "WORKOUT" => PlanEntryKind::Session,
        "RACE_A" | "RACE_B" | "RACE_C" => PlanEntryKind::Race,
        "HOLIDAY" => PlanEntryKind::Away,
        "SICK" => PlanEntryKind::Ill,
        "INJURED" => PlanEntryKind::Injured,
        "TARGET" => PlanEntryKind::Target,
        "PLAN" | "SEASON_START" => PlanEntryKind::Marker,
        "SET_EFTP" | "FITNESS_DAYS" | "SET_FITNESS" => PlanEntryKind::Setting,
        _ if limited => PlanEntryKind::Availability,
        "NOTE" => PlanEntryKind::Note,
        _ => PlanEntryKind::Other,
    }
}

fn race_letter(category: Option<&str>) -> Option<WeekPlanPriority> {
    match category? {
        "RACE_A" => Some(WeekPlanPriority::A),
        "RACE_B" => Some(WeekPlanPriority::B),
        "RACE_C" => Some(WeekPlanPriority::C),
        _ => None,
    }
}

fn line_kind(kind: WeekPlanKind) -> PlanEntryKind {
    match kind {
        WeekPlanKind::Session => PlanEntryKind::Session,
        WeekPlanKind::Race => PlanEntryKind::Race,
        WeekPlanKind::Note => PlanEntryKind::Note,
        WeekPlanKind::Away => PlanEntryKind::Away,
        WeekPlanKind::Target => PlanEntryKind::Target,
    }
}

pub(super) fn line_name(line: &WeekPlanLine) -> String {
    if line.text.is_empty() {
        line.saved_workout_name.clone().unwrap_or_default()
    } else {
        line.text.clone()
    }
}

/// What the held activities that answered an entry add up to: time,
/// distance and load, each `None` when nothing held answered it.
fn done_of(activities: &[PlanWeekActivity]) -> (Option<f64>, Option<f64>, Option<f64>) {
    if activities.is_empty() {
        return (None, None, None);
    }
    let seconds: f64 = activities.iter().map(|a| a.moving_time).sum();
    let metres: f64 = activities.iter().map(|a| a.distance).sum();
    let load = activities
        .iter()
        .filter_map(|a| a.training_load)
        .reduce(|a, b| a + b);
    (Some(seconds), Some(metres), load)
}

fn target_done(target: &PlanWeekTarget, activities: &[&PlanWeekActivity]) -> Option<f64> {
    let family = (!target.sport.is_empty()).then(|| crate::sport::sport_family_key(&target.sport));
    let of_sport = activities.iter().filter(|a| match &family {
        None => true,
        Some(family) => *family == crate::sport::sport_family_key(&a.sport_type),
    });
    match target.measure {
        PlanTargetMeasure::Time => Some(of_sport.map(|a| a.moving_time).sum::<f64>()),
        PlanTargetMeasure::Distance => Some(of_sport.map(|a| a.distance).sum::<f64>()),
        PlanTargetMeasure::Load => of_sport
            .filter_map(|a| a.training_load)
            .reduce(|a, b| a + b),
    }
}

/// The week's planned entries of the target's sport family, summed in its measure.
fn target_planned(
    target: &PlanWeekTarget,
    asked: &[(String, Option<f64>, Option<f64>, Option<f64>)],
) -> Option<f64> {
    let family = (!target.sport.is_empty()).then(|| crate::sport::sport_family_key(&target.sport));
    let sum: f64 = asked
        .iter()
        .filter(|(sport, ..)| match &family {
            None => true,
            Some(family) => *family == crate::sport::sport_family_key(sport),
        })
        .filter_map(|(_, seconds, metres, load)| match target.measure {
            PlanTargetMeasure::Time => *seconds,
            PlanTargetMeasure::Distance => *metres,
            PlanTargetMeasure::Load => *load,
        })
        .sum();
    Some(sum)
}

fn received_targets(event: &OfferedColumns, locked: Option<PlanEntryLock>) -> Vec<PlanWeekTarget> {
    [
        (
            PlanTargetMeasure::Time,
            event.target_seconds.map(|s| s as f64),
        ),
        (PlanTargetMeasure::Distance, event.target_metres),
        (PlanTargetMeasure::Load, event.target_load),
    ]
    .into_iter()
    .filter_map(|(measure, target)| {
        Some(PlanWeekTarget {
            key: event.event_id.clone(),
            owner: FfiPlanOwner::Source,
            sport: event.sport.clone().unwrap_or_default(),
            measure,
            target: target?,
            done: None,
            planned: None,
            may_change: false,
            locked,
        })
    })
    .collect()
}

fn line_target(line: &WeekPlanLine) -> Option<PlanWeekTarget> {
    let (measure, target) = match (line.planned_seconds, line.planned_metres, line.target_load) {
        (Some(seconds), _, _) => (PlanTargetMeasure::Time, seconds),
        (None, Some(metres), _) => (PlanTargetMeasure::Distance, metres),
        (None, None, Some(load)) => (PlanTargetMeasure::Load, load),
        (None, None, None) => return None,
    };
    Some(PlanWeekTarget {
        key: line.id.clone(),
        owner: FfiPlanOwner::Athlete,
        sport: line.sport.clone(),
        measure,
        target,
        done: None,
        planned: None,
        may_change: true,
        locked: None,
    })
}

/// The weeks from the one holding `first` on, `weeks` of them, each read
/// against the athlete's `today`. The one builder of a week: the Plan
/// screen's week and weeks, and the calendar screen's week totals.
pub(crate) fn build_weeks(
    conn: &Connection,
    first: NaiveDate,
    weeks: u32,
    today: NaiveDate,
) -> rusqlite::Result<Vec<PlanWeek>> {
    let first = monday_of(first);
    let weeks = weeks.max(1);
    let last_monday = first + Duration::days(7 * (i64::from(weeks) - 1));
    let last = last_monday + Duration::days(6);
    let (first_iso, last_iso, today_iso) = (iso(first), iso(last), iso(today));

    let offer = Offer::on(conn, &today_iso)?;
    // The athlete's changes in Veloq only are laid on here, so the week, its
    // totals and every reader of it count a changed entry once and a hidden
    // one not at all.
    let drawn = crate::persistence::plan_stand_ins::over_columns(
        conn,
        &offer,
        offer.columns(conn, &first_iso, &last_iso)?,
        &first_iso,
        &last_iso,
    )?;
    let (events, marks): (Vec<OfferedColumns>, Vec<_>) = drawn.into_iter().unzip();
    let lines = touching(conn, &first_iso, &iso(last_monday))?;
    let window = activity_rows(
        conn,
        "WHERE date BETWEEN ?1 AND ?2",
        [midnight(first), midnight(last) + DAY_SECONDS - 1],
    )?;

    // The source names its activity by the intervals.icu id, and the library
    // keys it by the key that holds that id.
    let refs: Vec<&str> = events
        .iter()
        .filter_map(|event| event.paired_ref.as_deref())
        .collect();
    let holders = crate::persistence::ride_sources::intervals_holders(conn, &refs)?;
    let source: Vec<SourcePairing> = events
        .iter()
        .filter_map(|event| {
            let id = event.paired_ref.as_deref()?;
            Some(SourcePairing {
                event: event.event_id.clone(),
                activity_id: holders.get(id).cloned().unwrap_or_else(|| id.to_owned()),
            })
        })
        .collect();
    let keys: Vec<(FfiPlanOwner, String)> = events
        .iter()
        .map(|event| (FfiPlanOwner::Source, event.event_id.clone()))
        .chain(
            lines
                .iter()
                .map(|line| (FfiPlanOwner::Athlete, line.id.clone())),
        )
        .collect();
    let mut answered: HashMap<String, Vec<String>> = HashMap::new();
    let mut on_entry: HashSet<String> = HashSet::new();
    let mut by_source: HashSet<String> = HashSet::new();
    for answer in plan_pairs::answers(conn, &source, &keys)? {
        on_entry.insert(answer.activity_id.clone());
        if answer.paired_by == plan_pairs::PairedBy::Source {
            by_source.insert(answer.activity_id.clone());
        }
        answered
            .entry(handle(answer.owner, &answer.entry))
            .or_default()
            .push(answer.activity_id);
    }
    // An activity the athlete put on an entry outside the run is on an entry
    // all the same.
    let window_ids: Vec<String> = window.iter().map(|a| a.id.clone()).collect();
    for row in plan_pairs::rows_of(conn, &window_ids)? {
        if row.owner.is_some() {
            on_entry.insert(row.activity_id);
        }
    }

    let mut known: HashMap<String, PlanWeekActivity> =
        window.iter().map(|a| (a.id.clone(), a.clone())).collect();
    let outside: Vec<String> = answered
        .values()
        .flatten()
        .filter(|id| !known.contains_key(*id))
        .cloned()
        .collect::<HashSet<String>>()
        .into_iter()
        .collect();
    if !outside.is_empty() {
        let listed = serde_json::to_string(&outside).unwrap_or_else(|_| "[]".to_owned());
        for activity in activity_rows(
            conn,
            "WHERE activity_id IN (SELECT value FROM json_each(?1))",
            [listed],
        )? {
            known.insert(activity.id.clone(), activity);
        }
    }
    let answering = |owner: FfiPlanOwner, key: &str| -> Vec<PlanWeekActivity> {
        answered
            .get(&handle(owner, key))
            .into_iter()
            .flatten()
            .filter_map(|id| {
                let mut activity = known.get(id).cloned()?;
                activity.source_paired = by_source.contains(id).then_some(true);
                Some(activity)
            })
            .collect()
    };

    // A received event the athlete said is one of their own entries is that
    // entry: drawn once, by the line, with the activities that answered it.
    let same = crate::persistence::plan_links::same_lines(conn)?;
    let mut adopted: HashMap<&str, (&str, &str)> = HashMap::new();
    for event in &events {
        if let Some(line) = same.get(&event.event_id) {
            adopted.insert(
                line.as_str(),
                (
                    event.event_id.as_str(),
                    event.name.as_deref().unwrap_or_default(),
                ),
            );
        }
    }

    let mut run = Run {
        first,
        last,
        weeks: (0..weeks).map(|_| Gathered::new()).collect(),
    };

    for (order, (event, mark)) in events.iter().zip(marks).enumerate() {
        if same.contains_key(&event.event_id) {
            continue;
        }
        let kind = received_kind(event);
        let locked = Some(
            if matches!(kind, PlanEntryKind::Ill | PlanEntryKind::Injured) {
                PlanEntryLock::HealthMark
            } else {
                PlanEntryLock::Received
            },
        );
        let (Ok(from), Ok(to)) = (parse_day(&event.first_day), parse_day(&event.last_day)) else {
            continue;
        };
        if kind == PlanEntryKind::Target {
            for target in received_targets(event, locked) {
                run.place_target(monday_of(from), target);
            }
            continue;
        }
        let activities = answering(FfiPlanOwner::Source, &event.event_id);
        let (done_seconds, done_metres, done_load) = done_of(&activities);
        let entry = PlanWeekEntry {
            key: event.event_id.clone(),
            owner: FfiPlanOwner::Source,
            kind,
            sport: event.sport.clone().unwrap_or_default(),
            name: event.name.clone().unwrap_or_default(),
            first_day: Some(event.first_day.clone()),
            last_day: Some(event.last_day.clone()),
            starts_at: event.starts_at.clone(),
            planned_seconds: event.planned_seconds.map(|s| s as f64),
            planned_metres: event.planned_metres,
            planned_load: event.load,
            priority: race_letter(event.category.as_deref()),
            plan_name: event.plan_name.clone().filter(|name| !name.is_empty()),
            activities,
            done_seconds,
            done_metres,
            done_load,
            may_change: false,
            locked,
            line: None,
            changed_here: mark,
            beside: None,
            same_as: None,
            place: None,
        };
        let key = sort_key(&entry, order as i64);
        if kind == PlanEntryKind::Note && event.for_week {
            run.place_note(monday_of(from), key, entry);
        } else {
            run.place_span(from, to, &key, &entry);
        }
    }

    for line in lines {
        let kind = line_kind(line.kind);
        let week = parse_day(&line.week).ok();
        if kind == PlanEntryKind::Target {
            if let (Some(week), Some(target)) = (week, line_target(&line)) {
                run.place_target(week, target);
            }
            continue;
        }
        let mut activities = answering(FfiPlanOwner::Athlete, &line.id);
        let same_as = adopted.get(line.id.as_str()).map(|(event, name)| {
            if activities.is_empty() {
                activities = answering(FfiPlanOwner::Source, event);
            }
            (*name).to_owned()
        });
        let (done_seconds, done_metres, done_load) = done_of(&activities);
        let from = line.day.as_deref().and_then(|day| parse_day(day).ok());
        // Time away still going is drawn up to today.
        let to = match (&line.end_day, from) {
            (Some(end), _) => parse_day(end).ok(),
            (None, Some(from)) if kind == PlanEntryKind::Away => Some(from.max(today)),
            (None, from) => from,
        };
        let position = i64::from(line.position);
        let entry = PlanWeekEntry {
            key: line.id.clone(),
            owner: FfiPlanOwner::Athlete,
            kind,
            sport: line.sport.clone(),
            name: line_name(&line),
            first_day: line.day.clone(),
            last_day: line.end_day.clone(),
            starts_at: line.starts_at.clone(),
            planned_seconds: planned_seconds_of(&line),
            planned_metres: line.planned_metres,
            planned_load: None,
            priority: line.priority,
            plan_name: None,
            activities,
            done_seconds,
            done_metres,
            done_load,
            may_change: true,
            locked: None,
            line: Some(line),
            changed_here: None,
            beside: None,
            same_as,
            place: None,
        };
        let key = sort_key(&entry, position);
        match (from, to, week) {
            (Some(from), Some(to), _) => run.place_span(from, to.max(from), &key, &entry),
            (None, _, Some(week)) if kind == PlanEntryKind::Note => {
                run.place_note(week, key, entry);
            }
            (None, _, Some(week)) => run.place_any_day(week, key, entry),
            _ => {}
        }
    }

    let load_source = {
        use crate::persistence::library::capabilities::{FfiDataKind, suppliers_of};
        suppliers_of(FfiDataKind::Calendar).next()
    };
    let mut built = Vec::with_capacity(run.weeks.len());
    for (i, gathered) in run.weeks.into_iter().enumerate() {
        let monday = first + Duration::days(7 * i as i64);
        let sunday = monday + Duration::days(6);
        let (monday_iso, sunday_iso) = (iso(monday), iso(sunday));
        let in_week: Vec<&PlanWeekActivity> = window
            .iter()
            .filter(|a| (monday_iso.as_str()..=sunday_iso.as_str()).contains(&a.day.as_str()))
            .collect();

        let (mut planned_seconds, mut planned_metres) = (0.0, 0.0);
        let (mut timed, mut sessions) = (0_u32, 0_u32);
        let mut planned_load: Option<f64> = None;
        // What each planned entry asks for, kept for a target's own planned.
        let mut asked: Vec<(String, Option<f64>, Option<f64>, Option<f64>)> = Vec::new();
        let mut days = Vec::with_capacity(8);
        for (slot, mut entries) in gathered.slots.into_iter().enumerate() {
            entries.sort_by(|a, b| a.0.cmp(&b.0));
            for (_, entry, starts_here) in &entries {
                if !*starts_here || !entry.kind.planned() {
                    continue;
                }
                sessions += 1;
                asked.push((
                    entry.sport.clone(),
                    entry.planned_seconds,
                    entry.planned_metres,
                    entry.planned_load,
                ));
                if let Some(seconds) = entry.planned_seconds {
                    timed += 1;
                    planned_seconds += seconds;
                }
                if let Some(metres) = entry.planned_metres {
                    planned_metres += metres;
                }
                if let Some(load) = entry.planned_load {
                    planned_load = Some(planned_load.unwrap_or(0.0) + load);
                }
            }
            let day = (slot > 0).then(|| iso(monday + Duration::days(slot as i64 - 1)));
            let other_activities = match &day {
                Some(day) => in_week
                    .iter()
                    .filter(|a| a.day == *day && !on_entry.contains(&a.id))
                    .map(|a| (*a).clone())
                    .collect(),
                None => Vec::new(),
            };
            days.push(PlanWeekDay {
                day,
                entries: entries.into_iter().map(|(_, entry, _)| entry).collect(),
                other_activities,
            });
        }
        let mut notes = gathered.notes;
        notes.sort_by(|a, b| a.0.cmp(&b.0));
        let targets = gathered
            .targets
            .into_iter()
            .map(|target| {
                if target.owner == FfiPlanOwner::Source {
                    return target;
                }
                let named = load_source.is_some();
                let blank = target.measure == PlanTargetMeasure::Load && !named;
                PlanWeekTarget {
                    done: if blank {
                        None
                    } else {
                        target_done(&target, &in_week)
                    },
                    planned: if blank {
                        None
                    } else {
                        target_planned(&target, &asked)
                    },
                    ..target
                }
            })
            .collect();
        let head = PlanWeekHead {
            planned_seconds,
            timed,
            sessions,
            planned_metres,
            planned_load: planned_load
                .zip(load_source)
                .map(|(load, source)| PlanLoad { load, source }),
            done_seconds: in_week.iter().map(|a| a.moving_time).sum(),
            done_metres: in_week.iter().map(|a| a.distance).sum(),
            done_count: in_week.len() as u32,
            away_days: gathered.away.iter().filter(|away| **away).count() as u32,
            targets,
            notes: notes.into_iter().map(|(_, entry)| entry).collect(),
            unplanned_activities: in_week.iter().filter(|a| !on_entry.contains(&a.id)).count()
                as u32,
        };
        built.push(PlanWeek {
            this_week: (monday..=sunday).contains(&today),
            week: monday_iso,
            last_day: sunday_iso,
            today: today_iso.clone(),
            head,
            days,
            usual_sport: None,
        });
    }
    Ok(built)
}

/// One week of the plan in full, `week` any day of it, read against the
/// athlete's `today`: the head's figures, and the entries of any day and of
/// each day with the activities that answered each.
pub fn plan_week(conn: &Connection, week: &str, today: &str) -> Result<PlanWeek, String> {
    let monday = parse_day(&week_of(week)?)?;
    let today = parse_day(today)?;
    let mut week = build_weeks(conn, monday, 1, today)
        .map_err(|e| e.to_string())?
        .pop()
        .ok_or_else(|| "no week was read".to_owned())?;
    week.usual_sport = usual_sport(conn)?;
    let load_source = super::screen::load_source_name();
    for entry in week.days.iter_mut().flat_map(|day| day.entries.iter_mut()) {
        entry.beside = Some(super::screen::beside_of(conn, entry, load_source.as_deref())?);
    }
    let keys: Vec<(FfiPlanOwner, String)> = week
        .days
        .iter()
        .flat_map(|day| day.entries.iter())
        .map(|entry| (entry.owner, entry.key.clone()))
        .collect();
    let chosen = crate::persistence::plan_places::chosen_for(conn, &keys)?;
    for entry in week.days.iter_mut().flat_map(|day| day.entries.iter_mut()) {
        let owner = crate::persistence::plan_pairs::owner_word(entry.owner);
        entry.place = chosen.get(&(owner, entry.key.clone())).cloned();
    }
    Ok(week)
}

/// The most days the reminder looks ahead.
pub const PLAN_REMINDER_DAYS_MAX: u32 = 14;

/// A day with open sessions or races, as the reminder names it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlanReminderDay")]
pub struct PlanReminderDay {
    /// Unit: iso_date.
    pub day: String,
    /// Up to two names, in the day's order.
    pub names: Vec<String>,
    /// Every open entry of the day, named or not.
    /// Unit: count.
    pub count: u32,
}

/// The days from `today` over the next `days` (at most 14) that hold a
/// session or race no activity has answered, received ones included. Only
/// sessions and races count, so an illness or injury mark is never named.
pub fn plan_reminder_days(
    conn: &Connection,
    today: &str,
    days: u32,
) -> Result<Vec<PlanReminderDay>, String> {
    let today = parse_day(today)?;
    let days = days.clamp(1, PLAN_REMINDER_DAYS_MAX);
    let last = iso(today + Duration::days(i64::from(days) - 1));
    let first = iso(today);
    let weeks = (days / 7) + 2;
    let built = build_weeks(conn, today, weeks, today).map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for day in built.iter().flat_map(|week| week.days.iter()) {
        let Some(date) = day.day.as_deref() else {
            continue;
        };
        if date < first.as_str() || date > last.as_str() {
            continue;
        }
        let open: Vec<&PlanWeekEntry> = day
            .entries
            .iter()
            .filter(|entry| {
                matches!(entry.kind, PlanEntryKind::Race | PlanEntryKind::Session)
                    && entry.activities.is_empty()
                    && entry.first_day.as_deref() == Some(date)
            })
            .collect();
        if open.is_empty() {
            continue;
        }
        out.push(PlanReminderDay {
            day: date.to_owned(),
            names: open
                .iter()
                .take(2)
                .map(|entry| entry.name.clone())
                .collect(),
            count: open.len() as u32,
        });
    }
    Ok(out)
}

/// The sport the library holds most activities of, `None` with none held.
fn usual_sport(conn: &Connection) -> Result<Option<String>, String> {
    conn.query_row(
        "SELECT sport_type FROM activity_metrics WHERE TRIM(sport_type) != ''
         GROUP BY sport_type ORDER BY COUNT(*) DESC, sport_type LIMIT 1",
        [],
        |row| row.get(0),
    )
    .optional()
    .map_err(|e| e.to_string())
}

/// `count` weeks from the one holding `from` as rows, at most
/// [`PLAN_WEEKS_MAX`], read against the athlete's `today`, with the next race,
/// the first week held and the last one planned.
pub fn plan_weeks(
    conn: &Connection,
    from: &str,
    count: u32,
    today: &str,
) -> Result<PlanWeeks, String> {
    let monday = parse_day(&week_of(from)?)?;
    let today = parse_day(today)?;
    weeks_read(conn, monday, count.clamp(1, PLAN_WEEKS_MAX), today).map_err(|e| e.to_string())
}

fn weeks_read(
    conn: &Connection,
    monday: NaiveDate,
    count: u32,
    today: NaiveDate,
) -> rusqlite::Result<PlanWeeks> {
    let today_iso = iso(today);
    let offer = Offer::on(conn, &today_iso)?;
    let span = offer
        .span(conn)?
        .and_then(|(first, last)| Some((parse_day(&first).ok()?, parse_day(&last).ok()?)));
    let plan_source =
        crate::persistence::library::sources::is_enabled(conn, FfiSourceKind::Intervals)?;
    let rows = build_weeks(conn, monday, count, today)?
        .into_iter()
        .map(|week| {
            let entries = week.days.iter().flat_map(|day| day.entries.iter());
            let race = week
                .days
                .iter()
                .flat_map(|day| day.entries.iter())
                .find(|entry| entry.kind == PlanEntryKind::Race);
            let monday = parse_day(&week.week).ok();
            let held = !plan_source
                || match (span, monday) {
                    (Some((first, last)), Some(monday)) => {
                        monday <= last && monday + Duration::days(6) >= first
                    }
                    _ => false,
                };
            PlanWeeksRow {
                planned_seconds: week.head.planned_seconds,
                done_seconds: week.head.done_seconds,
                entries: entries.clone().filter(|entry| entry.kind.counted()).count() as u32,
                race_name: race.map(|race| race.name.clone()),
                race_priority: race.and_then(|race| race.priority),
                away_days: week.head.away_days,
                plan_name: entries.clone().find_map(|entry| entry.plan_name.clone()),
                held,
                this_week: week.this_week,
                week: week.week,
            }
        })
        .collect();

    let own = next_race_line(conn, &today_iso)?.and_then(|line| {
        Some(PlanNextRace {
            day: line.day.clone()?,
            key: line.id.clone(),
            owner: FfiPlanOwner::Athlete,
            name: line_name(&line),
            days_away: 0,
            priority: line.priority,
        })
    });
    let received = offer
        .next_race(conn, &today_iso)?
        .map(|(key, day, name, category)| PlanNextRace {
            key,
            owner: FfiPlanOwner::Source,
            name: name.unwrap_or_default(),
            day,
            days_away: 0,
            priority: race_letter(category.as_deref()),
        });
    let next_race = match (received, own) {
        (Some(received), Some(own)) if own.day < received.day => Some(own),
        (Some(received), _) => Some(received),
        (None, own) => own,
    }
    .and_then(|race| {
        let days = (parse_day(&race.day).ok()? - today).num_days();
        Some(PlanNextRace {
            days_away: u32::try_from(days).unwrap_or(0),
            ..race
        })
    });

    let lines = held_weeks(conn)?
        .and_then(|(first, last)| Some((parse_day(&first).ok()?, parse_day(&last).ok()?)));
    let span = span.map(|(first, last)| (monday_of(first), monday_of(last)));
    Ok(PlanWeeks {
        today: today_iso,
        rows,
        next_race,
        first_week: either(
            lines.map(|(first, _)| first),
            span.map(|(first, _)| first),
            std::cmp::min::<NaiveDate>,
        ),
        last_planned_week: either(
            lines.map(|(_, last)| last),
            span.map(|(_, last)| last),
            std::cmp::max::<NaiveDate>,
        ),
    })
}

/// The day `pick` chooses of two, or the one there is.
fn either(
    a: Option<NaiveDate>,
    b: Option<NaiveDate>,
    pick: fn(NaiveDate, NaiveDate) -> NaiveDate,
) -> Option<String> {
    let picked = match (a, b) {
        (Some(a), Some(b)) => Some(pick(a, b)),
        (a, b) => a.or(b),
    };
    picked.map(iso)
}

/// The Monday of the first week the plan holds, from the athlete's lines or
/// the source's received entries, `None` when it holds none.
pub(super) fn first_held_week(conn: &Connection, today: &str) -> rusqlite::Result<Option<String>> {
    let offer = Offer::on(conn, today)?;
    let received = offer
        .span(conn)?
        .and_then(|(first, _)| parse_day(&first).ok())
        .map(monday_of);
    let own = held_weeks(conn)?.and_then(|(first, _)| parse_day(&first).ok());
    Ok(either(own, received, std::cmp::min::<NaiveDate>))
}
