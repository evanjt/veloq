//! The stored calendar events, read into the planned events the screens show.
//!
//! The sync stores each event body as intervals.icu sent it. The today banner,
//! its step bar and the recording's plan follow all read the same workout
//! steps, and they read them through `plan_steps`, the athlete's own and a
//! source's alike, so a repeat, a rest step and a target mean the same thing on
//! every surface.

use serde_json::Value;

use super::calendar_store::EventDays;
use super::fitness::sport_settings::SportSettings;
use super::plan_steps;

/// What kind of entry a calendar event is, one for each category the source
/// publishes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiPlannedCategory {
    Workout,
    /// A race of any level. The level is the entry's `race_level`.
    Race,
    /// A note on its days, or on its week when `for_week` is set.
    Note,
    /// Time away across its days.
    Holiday,
    /// An illness, as received.
    Ill,
    /// An injury, as received.
    Injured,
    /// A target for its week.
    Target,
    /// The start of a season.
    Season,
    /// A training plan applied from this day, named by its `plan_name`.
    Plan,
    /// A change to the fitness settings: an eFTP, the fitness and fatigue
    /// days, or the fitness figures.
    FitnessSetting,
    /// A category this engine does not know, read by its name and days.
    Other,
}

/// The level of a race, A the one the season builds to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiRaceLevel {
    A,
    B,
    C,
}

/// How much the athlete can train on a day, as they set it on the source.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiTrainingAvailability {
    Normal,
    Limited,
    Unavailable,
}

/// A figure the source works out or sets on an event. Each is the source's
/// own, named as its, and never worked out here.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiSourceFigureKind {
    /// The planned intensity, as a percentage of threshold.
    Intensity,
    StrainScore,
    /// The planned work, in joules.
    Joules,
    /// The planned work above threshold power, in joules.
    JoulesAboveFtp,
    /// The threshold power a fitness setting sets, in watts.
    Ftp,
    /// The anaerobic capacity a fitness setting sets, in joules.
    WPrime,
    /// The peak power a fitness setting sets, in watts.
    PMax,
    /// The days fitness is averaged over.
    FitnessDays,
    /// The days fatigue is averaged over.
    FatigueDays,
}

/// One of the source's figures on an event.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSourceFigure {
    pub kind: FfiSourceFigureKind,
    /// Unit: FfiSourceFigureKind.
    pub value: f64,
}

/// A file attached to an event, opened by its address.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiEventAttachment {
    pub name: String,
    pub url: Option<String>,
}

/// Whether the athlete may make one change to an entry.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiMayChange {
    Yes,
    /// Yes, once the athlete confirms it.
    AskFirst,
    No,
}

/// Why an entry cannot be changed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiLockReason {
    /// An illness or injury mark, shown and never changed or sent.
    HealthMark,
    /// A kind received and shown, which this app does not change: a target,
    /// a season start, a plan, a fitness setting or an unknown kind.
    ReceivedOnly,
    /// The source does not let the athlete edit it.
    CoachLocked,
    /// The source holds its steps read only.
    ReadOnlySteps,
    /// A race shared between athletes.
    SharedRace,
}

/// What the athlete may change of an entry on the source it came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiEntryChanges {
    /// Move it to other days.
    pub move_days: FfiMayChange,
    pub name: FfiMayChange,
    /// Its words, steps and time.
    pub words: FfiMayChange,
    pub delete: FfiMayChange,
    /// Pair an activity with it.
    pub pair: FfiMayChange,
    /// Why, when it cannot be moved, named, reworded or deleted.
    pub locked: Option<FfiLockReason>,
}

/// The measure a planned workout is prescribed in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiPlanTarget {
    Power,
    HeartRate,
    Pace,
}

/// What part of a session a plan line is. Every kind but `Rest` is effort.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiPlanLineKind {
    Work,
    /// Recovery between efforts.
    Rest,
    WarmUp,
    CoolDown,
    /// Ridden or run as the athlete likes.
    Open,
}

/// The measure one step target is set in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiTargetMetric {
    Power,
    HeartRate,
    Pace,
}

/// The unit a relative target converts to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiAbsoluteUnits {
    Watts,
    Bpm,
}

/// A relative target converted by the threshold the plan carries.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiAbsoluteTarget {
    /// Unit: FfiAbsoluteUnits.
    pub low: f64,
    /// Unit: FfiAbsoluteUnits.
    pub high: f64,
    pub units: FfiAbsoluteUnits,
}

/// A step's target as the plan supplied it, a single value being a range of one.
/// A range reads low to high. A ramp reads from where it starts, `low`, to where
/// it ends, `high`, so a ramp that falls has `low` above `high`.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiStepTarget {
    pub metric: FfiTargetMetric,
    /// Unit: FfiTargetMetric.
    pub low: f64,
    /// Unit: FfiTargetMetric.
    pub high: f64,
    /// The units as the plan wrote them: `%ftp`, `w`, `power_zone` and so on.
    pub units: String,
    /// Present only when there is a positive threshold to convert by: the one a
    /// source's plan carries, or for the athlete's own the sport's stored one.
    pub absolute: Option<FfiAbsoluteTarget>,
}

/// One line of the flat list the athlete follows.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiPlanLine {
    pub kind: FfiPlanLineKind,
    pub text: String,
    /// Unit: second.
    pub duration_seconds: Option<f64>,
    /// A prescribed distance. Any duration beside it is an estimate, not a countdown.
    /// Unit: metre.
    pub distance_metres: Option<f64>,
    pub targets: Vec<FfiStepTarget>,
    /// Present and true when the step ramps, so its targets read from where it starts to where
    /// it ends. Absent for a range or a single value.
    pub ramp: Option<bool>,
}

/// One block of the step bar, one per plan line.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiStepBlock {
    /// The width the block takes, in seconds of the plan.
    /// Unit: second.
    pub seconds: f64,
    /// The athlete's training zone, 1 to 7, that the step's target falls in.
    /// `None` for a rest step and for a step with no target a zone can be
    /// worked out from.
    /// Unit: index.
    pub zone: Option<u32>,
    pub rest: bool,
}

/// Whose plan a planned entry is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiPlanOwner {
    /// The calendar a source supplies, which only that source changes.
    Source,
    /// A line of the athlete's own week plan.
    Athlete,
}

/// A received session the athlete has not said is one of their own entries,
/// as the list to choose from reads it. Illness and injury marks are not in
/// it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiUnlinkedReceived {
    /// The event's key, what a same command names it by.
    pub event_id: String,
    /// Unit: iso_date.
    pub day: String,
    pub sport: String,
    pub name: String,
    /// The local start time, `HH:MM`, `None` for an event on its day alone.
    pub starts_at: Option<String>,
}

/// A planned entry as the screens read it: a source's calendar event, or a
/// dated line of the athlete's own week plan.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiPlannedEvent {
    /// The source's event id. `None` for the athlete's line, so no line can
    /// be sent to the source as a paired event.
    /// Unit: identifier.
    pub id: Option<f64>,
    pub owner: FfiPlanOwner,
    /// The entry's key among both plans: the source's id as text, or the
    /// line's id.
    pub key: String,
    /// The athlete's line in full, `None` for a source's event.
    pub line: Option<crate::persistence::week_plan::WeekPlanLine>,
    pub name: String,
    /// The first local day the event covers, `YYYY-MM-DD`.
    /// Unit: iso_date.
    pub day: String,
    /// The last local day the event covers, inclusive. The first day for a
    /// one-day event.
    /// Unit: iso_date.
    pub last_day: String,
    /// The local start time, `HH:MM`, `None` for an event on its day alone.
    pub starts_at: Option<String>,
    /// Whether the entry is its week's rather than its day's: a week note, or
    /// a target.
    pub for_week: bool,
    /// The activity type the event is planned as, `Ride`, `Run` and so on.
    pub sport: String,
    pub category: FfiPlannedCategory,
    /// The level of a race. `None` for any other kind, or a race with none.
    pub race_level: Option<FfiRaceLevel>,
    /// The category as the source named it. `None` for the athlete's line.
    pub source_category: Option<String>,
    pub target: Option<FfiPlanTarget>,
    /// The planned moving time, in seconds.
    /// Unit: second.
    pub moving_time: Option<f64>,
    /// Unit: tss.
    pub training_load: Option<f64>,
    /// The workout's steps as the lines the athlete follows. Empty for an
    /// event that is not a workout, or a workout with nothing to follow.
    pub lines: Vec<FfiPlanLine>,
    /// The step bar, one block per line.
    pub bar: Vec<FfiStepBlock>,
    /// The id, as the library keys activities, of the first activity that
    /// answered this event: the athlete's word, else the source's pairing.
    /// `None` when nothing answered it.
    pub paired_activity_id: Option<String>,
    /// The planned distance, in metres.
    /// Unit: metre.
    pub distance: Option<f64>,
    /// The description as the athlete or coach wrote it.
    pub description: Option<String>,
    /// The fitness the source projects for the event's day.
    /// Unit: tss.
    pub fitness: Option<f64>,
    /// The fatigue the source projects for the event's day.
    /// Unit: tss.
    pub fatigue: Option<f64>,
    /// Whether the session is planned indoors.
    pub indoor: bool,
    /// A target's time.
    /// Unit: second.
    pub target_seconds: Option<f64>,
    /// A target's distance.
    /// Unit: metre.
    pub target_metres: Option<f64>,
    /// A target's load, as the source counts it.
    /// Unit: tss.
    pub target_load: Option<f64>,
    /// How much the athlete can train on the day.
    pub availability: Option<FfiTrainingAvailability>,
    /// The most the athlete can train on the day.
    /// Unit: second.
    pub max_training_seconds: Option<f64>,
    /// The sports the athlete can train on the day, as the source names them.
    pub can_train_sports: Vec<String>,
    pub tags: Vec<String>,
    pub attachments: Vec<FfiEventAttachment>,
    /// The name of the training plan the event came from.
    pub plan_name: Option<String>,
    /// Whether someone other than the athlete made the event. No name is
    /// given.
    pub made_elsewhere: bool,
    /// The source's own figures on the event, each named as its.
    pub figures: Vec<FfiSourceFigure>,
    /// What the athlete may change of it on the source.
    pub changes: FfiEntryChanges,
    /// What the athlete changed of a received entry in Veloq only. `None` for
    /// one drawn as the source holds it, and for the athlete's own.
    pub changed_here: Option<crate::persistence::plan_stand_ins::StandInMark>,
}

fn positive(value: Option<&Value>) -> Option<f64> {
    value
        .and_then(Value::as_f64)
        .filter(|v| v.is_finite() && *v > 0.0)
}

fn finite(value: Option<&Value>) -> Option<f64> {
    value.and_then(Value::as_f64).filter(|v| v.is_finite())
}

/// A source's workout as the flat list the athlete follows and the step bar
/// beside it. Repeats expand in order, a repeat with no count runs once, and a
/// step with no text, duration, distance or target is no line. A rest line
/// exists only where the plan has a rest step: the plan prescribes no rest
/// between lines, so none is made up.
#[cfg(test)]
fn expand_plan(
    doc: &Value,
    settings: &SportSettings,
    max_hr: Option<f64>,
    sport: &str,
) -> (Vec<FfiPlanLine>, Vec<FfiStepBlock>) {
    expand_plan_for(doc, settings, max_hr, sport, None)
}

/// A source's workout as lines and bar, each step keeping the target in the
/// measure its event names where it has one.
fn expand_plan_for(
    doc: &Value,
    settings: &SportSettings,
    max_hr: Option<f64>,
    sport: &str,
    prefer: Option<plan_steps::Metric>,
) -> (Vec<FfiPlanLine>, Vec<FfiStepBlock>) {
    let items = plan_steps::received_items(doc, prefer);
    let basis = plan_steps::Basis::received(
        settings,
        sport,
        max_hr,
        plan_steps::received_thresholds(doc),
    );
    plan_steps::lines_and_bar(&items, &basis)
}

/// The kind a received category names, and a race's level.
pub(crate) fn category(raw: Option<&str>) -> (FfiPlannedCategory, Option<FfiRaceLevel>) {
    use FfiPlannedCategory as Kind;
    match raw.unwrap_or("") {
        "WORKOUT" => (Kind::Workout, None),
        "RACE" => (Kind::Race, None),
        "RACE_A" => (Kind::Race, Some(FfiRaceLevel::A)),
        "RACE_B" => (Kind::Race, Some(FfiRaceLevel::B)),
        "RACE_C" => (Kind::Race, Some(FfiRaceLevel::C)),
        "NOTE" => (Kind::Note, None),
        "HOLIDAY" => (Kind::Holiday, None),
        "SICK" => (Kind::Ill, None),
        "INJURED" => (Kind::Injured, None),
        "TARGET" => (Kind::Target, None),
        "SEASON" | "SEASON_START" => (Kind::Season, None),
        "PLAN" => (Kind::Plan, None),
        "SET_EFTP" | "FITNESS_DAYS" | "SET_FITNESS" => (Kind::FitnessSetting, None),
        _ => (Kind::Other, None),
    }
}

fn availability(raw: Option<&str>) -> Option<FfiTrainingAvailability> {
    match raw? {
        "NORMAL" => Some(FfiTrainingAvailability::Normal),
        "LIMITED" => Some(FfiTrainingAvailability::Limited),
        "UNAVAILABLE" => Some(FfiTrainingAvailability::Unavailable),
        _ => None,
    }
}

fn words(value: Option<&Value>) -> Vec<String> {
    value
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default()
}

fn attachments(value: Option<&Value>) -> Vec<FfiEventAttachment> {
    value
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    let text = |key: &str| {
                        item.get(key)
                            .and_then(Value::as_str)
                            .filter(|s| !s.trim().is_empty())
                            .map(str::to_string)
                    };
                    let url = text("url");
                    Some(FfiEventAttachment {
                        name: text("filename").or_else(|| url.clone())?,
                        url,
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

fn plan_target(raw: Option<&str>) -> Option<FfiPlanTarget> {
    match raw? {
        "POWER" => Some(FfiPlanTarget::Power),
        "HR" => Some(FfiPlanTarget::HeartRate),
        "PACE" => Some(FfiPlanTarget::Pace),
        _ => None,
    }
}

/// One offered row: the stored body, and the days and week mark the store
/// read from it.
#[derive(Debug, Clone)]
pub(crate) struct Offered {
    pub(crate) raw: String,
    pub(crate) days: EventDays,
    pub(crate) for_week: bool,
}

/// One stored event body as the screens read it, its days from the row's
/// columns. `None` when the body does not parse or has no numeric id.
fn planned_event(
    row: &Offered,
    settings: &SportSettings,
    max_hr_on: &dyn Fn(&str, &str) -> Option<f64>,
) -> Option<FfiPlannedEvent> {
    let event: Value = serde_json::from_str(&row.raw).ok()?;
    let id = event.get("id").and_then(|id| {
        id.as_f64()
            .or_else(|| id.as_str().and_then(|s| s.parse::<f64>().ok()))
    })?;
    let day = row.days.first_day.clone();
    let text = |key: &str| event.get(key).and_then(Value::as_str);
    let sport = text("type").unwrap_or("").to_string();
    let (category, race_level) = category(text("category"));
    let (lines, bar) = match (category, event.get("workout_doc")) {
        (FfiPlannedCategory::Workout, Some(doc)) => expand_plan_for(
            doc,
            settings,
            max_hr_on(&sport, &day),
            &sport,
            plan_steps::received_metric(text("target")),
        ),
        _ => (Vec::new(), Vec::new()),
    };
    let named = |key: &str| {
        text(key)
            .filter(|s| !s.trim().is_empty())
            .map(str::to_string)
    };
    Some(FfiPlannedEvent {
        id: Some(id),
        owner: FfiPlanOwner::Source,
        key: format!("{id}"),
        line: None,
        name: text("name").unwrap_or("").to_string(),
        day,
        last_day: row.days.last_day.clone(),
        starts_at: row.days.starts_at.clone(),
        // A target is always its week's, whatever day it was given.
        for_week: row.for_week || category == FfiPlannedCategory::Target,
        sport,
        category,
        race_level,
        source_category: text("category").map(str::to_string),
        target: plan_target(text("target")),
        moving_time: positive(event.get("moving_time")),
        training_load: positive(event.get("icu_training_load")),
        lines,
        bar,
        paired_activity_id: paired_activity_id(event.get("paired_activity_id")),
        distance: positive(event.get("distance")),
        description: text("description")
            .filter(|d| !d.trim().is_empty())
            .map(str::to_string),
        fitness: finite(event.get("icu_ctl")),
        fatigue: finite(event.get("icu_atl")),
        indoor: event
            .get("indoor")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        target_seconds: positive(event.get("time_target")),
        target_metres: positive(event.get("distance_target")),
        target_load: positive(event.get("load_target")),
        availability: availability(text("training_availability")),
        max_training_seconds: positive(event.get("max_training_time")),
        can_train_sports: words(event.get("can_train_sports")),
        tags: words(event.get("tags")),
        attachments: attachments(event.get("attachments")),
        plan_name: named("plan_name"),
        made_elsewhere: super::calendar_fields::made_elsewhere(&event),
        figures: super::calendar_fields::figures(&event),
        changes: super::calendar_fields::changes(&event, category),
        changed_here: None,
    })
}

/// A received event not held yet, drawn from what the athlete's change kept
/// of it: its kind, days, sport, name and figures. It has no words or steps
/// until the event arrives.
fn event_from_base(
    stand_in: &crate::persistence::plan_stand_ins::PlanStandIn,
) -> Option<FfiPlannedEvent> {
    let base = &stand_in.base;
    let id = stand_in.event_id.parse::<f64>().ok()?;
    let (category, race_level) = category(Some(base.category.as_str()));
    Some(FfiPlannedEvent {
        id: Some(id),
        owner: FfiPlanOwner::Source,
        key: stand_in.event_id.clone(),
        line: None,
        name: base.name.clone(),
        day: base.first_day.clone(),
        last_day: base.last_day.clone(),
        starts_at: base.starts_at.clone(),
        for_week: category == FfiPlannedCategory::Target,
        sport: base.sport.clone(),
        category,
        race_level,
        source_category: Some(base.category.clone()),
        target: None,
        moving_time: base.planned_seconds.filter(|s| *s > 0.0),
        training_load: base.load.filter(|l| *l > 0.0),
        lines: Vec::new(),
        bar: Vec::new(),
        paired_activity_id: None,
        distance: base.planned_metres.filter(|m| *m > 0.0),
        description: None,
        fitness: None,
        fatigue: None,
        indoor: false,
        target_seconds: None,
        target_metres: None,
        target_load: None,
        availability: None,
        max_training_seconds: None,
        can_train_sports: Vec::new(),
        tags: Vec::new(),
        attachments: Vec::new(),
        plan_name: base.plan_name.clone().filter(|name| !name.is_empty()),
        made_elsewhere: false,
        figures: Vec::new(),
        changes: super::calendar_fields::changes(&serde_json::json!({}), category),
        changed_here: None,
    })
}

/// The paired activity's id as text: a string as stored, a number as its
/// decimal form. Empty and zero mean no pairing.
pub(crate) fn paired_activity_id(value: Option<&Value>) -> Option<String> {
    match value? {
        Value::String(s) => Some(s.trim().to_string()).filter(|s| !s.is_empty() && s != "0"),
        Value::Number(n) => n.as_u64().filter(|n| *n > 0).map(|n| n.to_string()),
        _ => None,
    }
}

/// A dated line of the athlete's week plan as a planned entry: its text, or
/// its saved workout's name, as the name, its kind as the category, its own
/// time, distance, note, lines and bar, and the first activity paired with
/// it as the one that answered it. Time away has no category of its own and
/// reads as Other.
fn line_event(line: crate::persistence::week_plan::WeekPlanLine) -> Option<FfiPlannedEvent> {
    use crate::persistence::week_plan::{WeekPlanKind, planned_seconds_of};
    let name = if line.text.is_empty() {
        line.saved_workout_name.clone().unwrap_or_default()
    } else {
        line.text.clone()
    };
    let category = match line.kind {
        WeekPlanKind::Session => FfiPlannedCategory::Workout,
        WeekPlanKind::Race => FfiPlannedCategory::Race,
        WeekPlanKind::Note => FfiPlannedCategory::Note,
        WeekPlanKind::Target => FfiPlannedCategory::Target,
        WeekPlanKind::Away => FfiPlannedCategory::Other,
    };
    let day = line.day.clone()?;
    Some(FfiPlannedEvent {
        id: None,
        owner: FfiPlanOwner::Athlete,
        key: line.id.clone(),
        name,
        last_day: day.clone(),
        day,
        starts_at: None,
        for_week: false,
        sport: line.sport.clone(),
        category,
        race_level: None,
        source_category: None,
        target: None,
        moving_time: planned_seconds_of(&line),
        training_load: None,
        lines: line.lines.clone(),
        bar: line.bar.clone(),
        paired_activity_id: line.activity_ids.first().cloned(),
        distance: line.planned_metres,
        description: Some(line.note.clone()).filter(|note| !note.is_empty()),
        fitness: None,
        fatigue: None,
        indoor: false,
        target_seconds: None,
        target_metres: None,
        target_load: None,
        availability: None,
        max_training_seconds: None,
        can_train_sports: Vec::new(),
        tags: Vec::new(),
        attachments: Vec::new(),
        plan_name: None,
        made_elsewhere: false,
        figures: Vec::new(),
        changes: super::calendar_fields::own_line_changes(),
        changed_here: None,
        line: Some(line),
    })
}

/// Where an entry sorts within its day: race, session, time off, availability,
/// note, then the kinds no athlete plans. Within a kind a start time comes
/// first and earliest first, then received entries before the athlete's.
pub(crate) fn plan_order(a: &FfiPlannedEvent, b: &FfiPlannedEvent) -> std::cmp::Ordering {
    fn rank(event: &FfiPlannedEvent) -> u8 {
        let limited = matches!(
            event.availability,
            Some(FfiTrainingAvailability::Limited | FfiTrainingAvailability::Unavailable)
        );
        match event.category {
            FfiPlannedCategory::Race => 0,
            FfiPlannedCategory::Workout => 1,
            FfiPlannedCategory::Holiday | FfiPlannedCategory::Ill | FfiPlannedCategory::Injured => {
                2
            }
            FfiPlannedCategory::Note | FfiPlannedCategory::Other if limited => 3,
            FfiPlannedCategory::Note => 4,
            _ => 5,
        }
    }
    let key = |e: &FfiPlannedEvent| {
        (
            rank(e),
            e.starts_at.is_none(),
            e.starts_at.clone(),
            matches!(e.owner, FfiPlanOwner::Athlete),
        )
    };
    key(a).cmp(&key(b))
}

pub(crate) mod pooled {
    use rusqlite::{Connection, Result};

    use super::{
        FfiPlannedCategory, FfiPlannedEvent, FfiUnlinkedReceived, SportSettings, event_from_base,
        line_event, planned_event,
    };
    use crate::persistence::calendar_store::Offer;

    /// The day a stored `date` falls on: local wall time kept as UTC seconds.
    fn iso_day(seconds: i64) -> Option<String> {
        chrono::DateTime::from_timestamp(seconds, 0).map(|at| at.format("%Y-%m-%d").to_string())
    }

    /// The received workouts and races over a window the athlete has not said
    /// are one of their own entries, in day and time order.
    pub(crate) fn unlinked_received(
        conn: &Connection,
        oldest_ts: i64,
        newest_ts: i64,
    ) -> Result<Vec<FfiUnlinkedReceived>> {
        let mut listed: Vec<FfiUnlinkedReceived> =
            source_events_answered(conn, oldest_ts, newest_ts)?
                .into_iter()
                .map(|(event, _)| event)
                .filter(|event| {
                    matches!(
                        event.category,
                        FfiPlannedCategory::Workout | FfiPlannedCategory::Race
                    ) && !event.for_week
                })
                .map(|event| FfiUnlinkedReceived {
                    event_id: event.key,
                    day: event.day,
                    sport: event.sport,
                    name: event.name,
                    starts_at: event.starts_at,
                })
                .collect();
        listed.sort_by(|a, b| {
            (&a.day, &a.starts_at, &a.event_id).cmp(&(&b.day, &b.starts_at, &b.event_id))
        });
        Ok(listed)
    }

    /// The first and last local day of the source's calendar that lists read
    /// whole for the account it names now, `None` when none has. The athlete's
    /// own lines are not in it: it says which days were fetched, not which
    /// hold an event.
    pub(crate) fn stored_span(conn: &Connection) -> Result<Option<(String, String)>> {
        crate::persistence::calendar_store::covered(conn)
    }

    /// Both plans over an inclusive window: the source's stored calendar
    /// events that cover any day of it, each once, and the athlete's dated
    /// lines, by first day, each day's source events first. A body that does
    /// not parse, or has no id or day, is skipped. Of the source's events only
    /// the offered ones are answered: a removed source keeps the days before
    /// its removal. The athlete's lines are answered in any library. Each
    /// entry names the first activity the athlete's pairs or, where they say
    /// nothing, the source's give it.
    pub(crate) fn planned_events(
        conn: &Connection,
        oldest_ts: i64,
        newest_ts: i64,
    ) -> Result<Vec<FfiPlannedEvent>> {
        let same = crate::persistence::plan_links::same_lines(conn)?;
        let mut events: Vec<FfiPlannedEvent> = Vec::new();
        // An event the athlete said is one of their own entries is that entry:
        // drawn once, and the entry takes the activity that answered it.
        let mut adopted: std::collections::HashMap<String, String> =
            std::collections::HashMap::new();
        for (event, activities) in answered(conn, oldest_ts, newest_ts)? {
            match same.get(&event.key) {
                Some(line) => {
                    if let Some(activity) = activities.first() {
                        adopted
                            .entry(line.clone())
                            .or_insert_with(|| activity.clone());
                    }
                }
                None => events.push(event),
            }
        }
        if let (Some(first), Some(last)) = (iso_day(oldest_ts), iso_day(newest_ts)) {
            events.extend(
                crate::persistence::week_plan::dated_between(conn, &first, &last)?
                    .into_iter()
                    .filter_map(line_event)
                    .map(|mut event| {
                        if event.paired_activity_id.is_none() {
                            event.paired_activity_id = adopted.remove(&event.key);
                        }
                        event
                    }),
            );
        }
        // Stable, so equal entries keep the order they were read in.
        events.sort_by(|a, b| a.day.cmp(&b.day).then_with(|| super::plan_order(a, b)));
        Ok(events)
    }

    /// The source's offered events over an inclusive window, each with every
    /// activity that answered it: the athlete's pairs laid over the source's
    /// own, `paired_activity_id` the first of them.
    pub(crate) fn source_events_answered(
        conn: &Connection,
        oldest_ts: i64,
        newest_ts: i64,
    ) -> Result<Vec<(FfiPlannedEvent, Vec<String>)>> {
        let same = crate::persistence::plan_links::same_lines(conn)?;
        Ok(answered(conn, oldest_ts, newest_ts)?
            .into_iter()
            .filter(|(event, _)| !same.contains_key(&event.key))
            .collect())
    }

    /// Every offered event with its answers, folded or not.
    fn answered(
        conn: &Connection,
        oldest_ts: i64,
        newest_ts: i64,
    ) -> Result<Vec<(FfiPlannedEvent, Vec<String>)>> {
        use crate::persistence::plan_pairs::{SourcePairing, answers};
        let mut events = source_events(conn, oldest_ts, newest_ts)?;
        let source: Vec<SourcePairing> = events
            .iter()
            .filter_map(|event| {
                Some(SourcePairing {
                    event: event.key.clone(),
                    activity_id: event.paired_activity_id.clone()?,
                })
            })
            .collect();
        let keys: Vec<(super::FfiPlanOwner, String)> = events
            .iter()
            .map(|event| (super::FfiPlanOwner::Source, event.key.clone()))
            .collect();
        let mut by_event: std::collections::HashMap<String, Vec<String>> =
            std::collections::HashMap::new();
        for answer in answers(conn, &source, &keys)? {
            if answer.owner == super::FfiPlanOwner::Source {
                by_event
                    .entry(answer.entry)
                    .or_default()
                    .push(answer.activity_id);
            }
        }
        Ok(events
            .drain(..)
            .map(|mut event| {
                let activities = by_event.remove(&event.key).unwrap_or_default();
                event.paired_activity_id = activities.first().cloned();
                (event, activities)
            })
            .collect())
    }

    fn source_events(
        conn: &Connection,
        oldest_ts: i64,
        newest_ts: i64,
    ) -> Result<Vec<FfiPlannedEvent>> {
        let (Some(first), Some(last)) = (iso_day(oldest_ts), iso_day(newest_ts)) else {
            return Ok(Vec::new());
        };
        use crate::persistence::plan_stand_ins::{self, lay_on_event, words_of};
        let offer = Offer::now(conn)?;
        let rows = offer.touching(conn, &first, &last)?;
        // The athlete's changes in Veloq only: a hidden event left out, a moved
        // one on its new days, one not held yet drawn from what was kept.
        let (rows, from_base) = plan_stand_ins::over_bodies(conn, &offer, rows, &first, &last)?;
        let settings = SportSettings::read(conn);
        let max_hr_on = |sport: &str, day: &str| {
            let at = chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d")
                .ok()
                .and_then(|d| d.and_hms_opt(0, 0, 0))
                .map_or_else(
                    || chrono::Utc::now().timestamp(),
                    |d| d.and_utc().timestamp(),
                );
            crate::persistence::screens::threshold_max_hr(conn, sport, at)
        };
        // Steps replaced here are the entry's own workout, drawn as the athlete's are.
        let own_steps = |event: &mut FfiPlannedEvent, stand_in: &plan_stand_ins::PlanStandIn| {
            let Some(workout) = &stand_in.workout else {
                return;
            };
            let Some(body) = crate::persistence::plan_steps::read_body(&workout.body) else {
                return;
            };
            let basis = crate::persistence::plan_steps::Basis::own(
                &settings,
                &event.sport,
                max_hr_on(event.sport.as_str(), event.day.as_str()),
            );
            let (lines, bar) = crate::persistence::plan_steps::lines_and_bar(&body.items, &basis);
            event.lines = lines;
            event.bar = bar;
        };
        let window = (first.as_str(), last.as_str());
        let mut events: Vec<FfiPlannedEvent> = Vec::with_capacity(rows.len());
        for (row, stand_in) in &rows {
            let Some(mut event) = planned_event(row, &settings, &max_hr_on) else {
                continue;
            };
            if let Some(stand_in) = stand_in {
                if !lay_on_event(
                    &mut event,
                    stand_in,
                    Some(words_of(&row.raw).as_str()),
                    window,
                ) {
                    continue;
                }
                own_steps(&mut event, stand_in);
            }
            events.push(event);
        }
        for stand_in in &from_base {
            let Some(mut event) = event_from_base(stand_in) else {
                continue;
            };
            if lay_on_event(&mut event, stand_in, None, window) {
                own_steps(&mut event, stand_in);
                events.push(event);
            }
        }
        // The source names its activity by the intervals.icu id. The library keys the
        // ride by the key that holds that id, so each id is translated here, once. An
        // id no key holds stays as the source sent it.
        let refs: Vec<&str> = events
            .iter()
            .filter_map(|event| event.paired_activity_id.as_deref())
            .collect();
        let holders = crate::persistence::ride_sources::intervals_holders(conn, &refs)?;
        for event in &mut events {
            let Some(id) = event.paired_activity_id.as_mut() else {
                continue;
            };
            if let Some(key) = holders.get(id.as_str()) {
                id.clone_from(key);
            }
        }
        Ok(events)
    }
}

#[cfg(test)]
mod tests {
    use rusqlite::Connection;
    use tempfile::TempDir;

    use serde_json::json;

    use super::*;
    use crate::persistence::PersistentEngine;

    const DAY: i64 = 1_767_312_000;

    fn engine_and_reader() -> (TempDir, PersistentEngine, Connection) {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("calendar.db");
        let engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
        let reader = Connection::open(path).unwrap();
        (dir, engine, reader)
    }

    fn store(engine: &mut PersistentEngine, events: &[Value]) {
        let rows: Vec<(String, i64, String)> = events
            .iter()
            .enumerate()
            .map(|(i, event)| (i.to_string(), DAY + i as i64, event.to_string()))
            .collect();
        engine
            .replace_calendar_events(DAY, DAY + 86_399, &rows)
            .unwrap();
    }

    fn day_events() -> Vec<Value> {
        vec![
            serde_json::json!({
                "id": 7001, "name": "Lantern hill repeats", "category": "WORKOUT",
                "start_date_local": "2026-01-02T00:00:00", "type": "Ride",
                "moving_time": 840, "icu_training_load": 21, "target": "POWER",
                "workout_doc": { "ftp": 180, "steps": [{ "reps": 2, "steps": [
                    { "duration": 300, "power": { "value": 110, "units": "%ftp" },
                      "_power": { "value": 198 } },
                    { "duration": 120, "text": "Rest" }
                ]}]}
            }),
            serde_json::json!({
                "id": 7002, "name": "Oil the chain", "category": "NOTE",
                "start_date_local": "2026-01-02T00:00:00", "type": "Ride"
            }),
            serde_json::json!({
                "id": 7003, "name": "Weekly load", "category": "TARGET",
                "start_date_local": "2026-01-02T00:00:00", "type": "Ride"
            }),
        ]
    }

    #[test]
    fn a_workout_reads_as_lines_and_zoned_blocks_beside_a_note_and_a_target() {
        let (_dir, mut engine, reader) = engine_and_reader();
        engine
            .set_sport_settings(
                r#"[{"types":["Ride"],"ftp":250,"power_zones":[55,75,90,105,120,150,999]}]"#,
            )
            .unwrap();
        store(&mut engine, &day_events());

        let events = pooled::planned_events(&reader, DAY, DAY + 86_399).unwrap();
        assert_eq!(events.len(), 3);

        let workout = &events[0];
        assert_eq!(workout.id, Some(7001.0));
        assert_eq!(workout.owner, FfiPlanOwner::Source);
        assert_eq!(workout.key, "7001");
        assert_eq!(workout.name, "Lantern hill repeats");
        assert_eq!(workout.day, "2026-01-02");
        assert_eq!(workout.sport, "Ride");
        assert_eq!(workout.category, FfiPlannedCategory::Workout);
        assert_eq!(workout.target, Some(FfiPlanTarget::Power));
        assert_eq!(workout.moving_time, Some(840.0));
        assert_eq!(workout.training_load, Some(21.0));
        assert_eq!(
            workout.lines.iter().map(|l| l.kind).collect::<Vec<_>>(),
            vec![
                FfiPlanLineKind::Work,
                FfiPlanLineKind::Rest,
                FfiPlanLineKind::Work,
                FfiPlanLineKind::Rest
            ]
        );
        assert_eq!(
            workout.lines[0].targets,
            vec![FfiStepTarget {
                metric: FfiTargetMetric::Power,
                low: 110.0,
                high: 110.0,
                units: "%ftp".into(),
                absolute: Some(FfiAbsoluteTarget {
                    low: 198.0,
                    high: 198.0,
                    units: FfiAbsoluteUnits::Watts
                }),
            }]
        );
        // 198 W is 110 % of the plan's own 180 W FTP, not of the 250 W setting.
        assert_eq!(
            workout.bar,
            vec![
                FfiStepBlock {
                    seconds: 300.0,
                    zone: Some(5),
                    rest: false
                },
                FfiStepBlock {
                    seconds: 120.0,
                    zone: None,
                    rest: true
                },
                FfiStepBlock {
                    seconds: 300.0,
                    zone: Some(5),
                    rest: false
                },
                FfiStepBlock {
                    seconds: 120.0,
                    zone: None,
                    rest: true
                },
            ]
        );

        let note = &events[1];
        assert_eq!(note.category, FfiPlannedCategory::Note);
        assert!(note.lines.is_empty() && note.bar.is_empty());
        assert_eq!(note.target, None);
        let target = &events[2];
        assert_eq!(target.category, FfiPlannedCategory::Target);
        assert!(target.lines.is_empty() && target.bar.is_empty());
    }

    fn read_one(body: Value) -> FfiPlannedEvent {
        let mut body = body;
        body["id"] = json!(9100);
        if body.get("start_date_local").is_none() {
            body["start_date_local"] = json!("2026-01-02T00:00:00");
        }
        let raw = body.to_string();
        let columns = crate::persistence::calendar_store::read(&raw);
        let row = Offered {
            days: columns.days.expect("a dated start"),
            for_week: columns.for_week.unwrap_or(false),
            raw,
        };
        planned_event(&row, &SportSettings::default(), &|_, _| None).unwrap()
    }

    #[test]
    fn a_planned_event_carries_its_pairing_distance_description_and_projection() {
        let event = read_one(json!({
            "name": "Lantern hill repeats", "category": "WORKOUT", "type": "Ride",
            "paired_activity_id": "i4242", "distance": 52_300.0,
            "description": "Steady, then two hard efforts",
            "icu_ctl": 61.5, "icu_atl": 70.25
        }));
        assert_eq!(event.paired_activity_id.as_deref(), Some("i4242"));
        assert_eq!(event.distance, Some(52_300.0));
        assert_eq!(
            event.description.as_deref(),
            Some("Steady, then two hard efforts")
        );
        assert_eq!(event.fitness, Some(61.5));
        assert_eq!(event.fatigue, Some(70.25));
    }

    #[test]
    fn a_planned_event_without_them_reads_none_for_each() {
        let event = read_one(json!({ "name": "Rest", "category": "WORKOUT", "type": "Ride" }));
        assert_eq!(event.paired_activity_id, None);
        assert_eq!(event.distance, None);
        assert_eq!(event.description, None);
        assert_eq!(event.fitness, None);
        assert_eq!(event.fatigue, None);
    }

    #[test]
    fn an_empty_or_zero_pairing_and_an_empty_description_read_none() {
        for paired in [json!(""), json!(0), json!("0"), json!(null)] {
            let event = read_one(json!({ "paired_activity_id": paired, "description": "" }));
            assert_eq!(event.paired_activity_id, None, "{paired}");
            assert_eq!(event.description, None);
        }
        let event = read_one(json!({ "distance": 0, "icu_ctl": 0, "icu_atl": 0 }));
        assert_eq!(event.distance, None);
        assert_eq!(event.fitness, Some(0.0));
        assert_eq!(event.fatigue, Some(0.0));
    }

    #[test]
    fn a_numeric_pairing_reads_as_its_decimal_text() {
        let event = read_one(json!({ "paired_activity_id": 4242 }));
        assert_eq!(event.paired_activity_id.as_deref(), Some("4242"));
    }

    fn expand(doc: Value) -> Vec<FfiPlanLine> {
        expand_plan(&doc, &SportSettings::default(), None, "Ride").0
    }

    fn bar(doc: Value, settings: &str, sport: &str) -> Vec<FfiStepBlock> {
        expand_plan(&doc, &SportSettings::parse(Some(settings)), None, sport).1
    }

    fn zones(blocks: &[FfiStepBlock]) -> Vec<Option<u32>> {
        blocks.iter().map(|b| b.zone).collect()
    }

    const RIDE_ZONES: &str = r#"[{"types":["Ride"],"ftp":200,"lthr":160,"power_zones":[55,75,90,105,120,150,999],
            "hr_zones":[120,140,150,160,170,180,190]}]"#;

    #[test]
    fn a_relative_target_converts_only_by_a_positive_threshold_the_plan_carries() {
        let step = json!({"duration":600,"hr":{"start":75,"end":85,"units":"%lthr"}});
        let [with] = expand(json!({"lthr":170,"steps":[step.clone()]}))
            .try_into()
            .unwrap();
        assert_eq!(
            with.targets[0].absolute,
            Some(FfiAbsoluteTarget {
                low: 128.0,
                high: 145.0,
                units: FfiAbsoluteUnits::Bpm
            })
        );
        for lthr in [json!(null), json!(0), json!(-1), json!("170")] {
            let [without] = expand(json!({"lthr":lthr,"steps":[step.clone()]}))
                .try_into()
                .unwrap();
            assert_eq!(without.targets[0].absolute, None, "{lthr}");
            assert_eq!(
                (without.targets[0].low, without.targets[0].high),
                (75.0, 85.0)
            );
        }
    }

    #[test]
    fn power_converts_relative_to_ftp_and_keeps_watts_and_zones_as_supplied() {
        let lines = expand(json!({"ftp":250,"steps":[
            {"duration":300,"power":{"value":105,"units":"%ftp"}},
            {"duration":300,"power":{"start":220,"end":200,"units":"w"}},
            {"duration":300,"power":{"value":2,"units":"power_zone"}},
            {"duration":60,"power":{"units":"%ftp"}}]}));
        assert_eq!(
            lines[0].targets[0].absolute,
            Some(FfiAbsoluteTarget {
                low: 263.0,
                high: 263.0,
                units: FfiAbsoluteUnits::Watts
            })
        );
        let watts = &lines[1].targets[0];
        assert_eq!(
            (watts.low, watts.high, watts.units.as_str()),
            (200.0, 220.0, "w")
        );
        assert_eq!(watts.absolute, None);
        assert_eq!(lines[2].targets[0].units, "power_zone");
        assert!(
            lines[3].targets.is_empty(),
            "a target with no number is left out"
        );
    }

    #[test]
    fn a_block_is_zoned_from_the_plan_ftp_else_the_set_one() {
        let doc = |ftp: Value| {
            json!({"ftp":ftp,"steps":[
            {"duration":300,"power":{"value":110,"units":"%ftp"},"_power":{"value":198}},
            {"duration":300,"power":{"value":95,"units":"%ftp"}}]})
        };
        // 198 W of the plan's 180 W is zone 5; 95 % of 180 W is zone 4.
        assert_eq!(
            zones(&bar(doc(json!(180)), RIDE_ZONES, "Ride")),
            vec![Some(5), Some(4)]
        );
        // With no plan FTP, 198 W of the set 200 W is zone 4, and 95 % of it zone 4.
        assert_eq!(
            zones(&bar(doc(json!(null)), RIDE_ZONES, "Ride")),
            vec![Some(4), Some(4)]
        );
    }

    #[test]
    fn a_ramp_is_zoned_at_its_midpoint() {
        let blocks = bar(
            json!({"ftp":200,"steps":[{"duration":600,"ramp":true,"_power":{"start":100,"end":200}}]}),
            RIDE_ZONES,
            "Ride",
        );
        assert_eq!(zones(&blocks), vec![Some(2)], "150 W is 75 % of 200 W");
    }

    #[test]
    fn a_named_zone_is_the_zone() {
        let blocks = bar(
            json!({"steps":[{"duration":60,"power":{"value":3,"units":"power_zone"}},
                            {"duration":60,"hr":{"value":9,"units":"hr_zone"}}]}),
            "[]",
            "Ride",
        );
        assert_eq!(zones(&blocks), vec![Some(3), Some(7)]);
    }

    #[test]
    fn heart_rate_is_zoned_through_the_live_heart_rate_lookup() {
        let blocks = bar(
            json!({"lthr":150,"steps":[
                {"duration":60,"_hr":{"value":145}},
                {"duration":60,"hr":{"value":165,"units":"bpm"}},
                {"duration":60,"hr":{"value":100,"units":"%lthr"}}]}),
            RIDE_ZONES,
            "Ride",
        );
        let lookup = |bpm| {
            super::super::screens::hr_zone_in(
                &SportSettings::parse(Some(RIDE_ZONES)),
                None,
                "Ride",
                bpm,
            )
        };
        assert_eq!(
            zones(&blocks),
            vec![lookup(145.0), lookup(165.0), lookup(150.0)]
        );
        assert_eq!(zones(&blocks), vec![Some(3), Some(5), Some(3)]);
    }

    #[test]
    fn a_relative_heart_rate_with_no_plan_threshold_is_zoned_at_the_set_lthr() {
        // The shape the live account sends: %lthr ranges, no resolved bpm and
        // no threshold on the plan itself.
        let doc = json!({"steps":[
            {"duration":600,"hr":{"start":90,"end":100,"units":"%lthr"}},
            {"duration":600,"pace":{"start":300,"end":310,"units":"secs/km"}}]});
        let settings = r#"[{"types":["Run"],"lthr":160,"hr_zones":[120,140,150,160,170,180,190]}]"#;
        let (lines, blocks) = expand_plan(&doc, &SportSettings::parse(Some(settings)), None, "Run");
        // 95 % of 160 bpm is 152 bpm, zone 4.
        assert_eq!(zones(&blocks), vec![Some(4), None]);
        assert_eq!(
            lines[0].targets[0].absolute, None,
            "the line converts only by the plan's own threshold"
        );
    }

    fn epoch(day: &str) -> i64 {
        chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d")
            .unwrap()
            .and_hms_opt(0, 0, 0)
            .unwrap()
            .and_utc()
            .timestamp()
    }

    #[test]
    fn a_holiday_over_christmas_covers_its_days_and_is_read_from_any_one_of_them() {
        let (_dir, mut engine, reader) = engine_and_reader();
        let holiday = json!({
            "id": 9201, "name": "Family at the coast", "category": "HOLIDAY",
            "start_date_local": "2026-12-24T00:00:00",
            "end_date_local": "2026-12-27T00:00:00",
        });
        engine
            .replace_calendar_events(
                epoch("2026-12-20"),
                epoch("2026-12-31"),
                &[("9201".into(), epoch("2026-12-24"), holiday.to_string())],
            )
            .unwrap();

        let christmas = epoch("2026-12-25");
        let events = pooled::planned_events(&reader, christmas, christmas + 86_399).unwrap();
        assert_eq!(events.len(), 1, "the one holiday, once");
        let away = &events[0];
        assert_eq!(away.category, FfiPlannedCategory::Holiday);
        assert_eq!(
            (away.day.as_str(), away.last_day.as_str()),
            ("2026-12-24", "2026-12-26")
        );
        assert_eq!(away.starts_at, None);

        // A read of the days either side of it holds it once, not once a day.
        let week =
            pooled::planned_events(&reader, epoch("2026-12-21"), epoch("2026-12-28")).unwrap();
        assert_eq!(week.len(), 1);
        // And the day after it ends holds nothing.
        let after = epoch("2026-12-27");
        assert!(
            pooled::planned_events(&reader, after, after + 86_399)
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn each_received_category_reads_as_its_own_kind() {
        let cases = [
            ("WORKOUT", FfiPlannedCategory::Workout, None),
            ("RACE_A", FfiPlannedCategory::Race, Some(FfiRaceLevel::A)),
            ("RACE_B", FfiPlannedCategory::Race, Some(FfiRaceLevel::B)),
            ("RACE_C", FfiPlannedCategory::Race, Some(FfiRaceLevel::C)),
            ("NOTE", FfiPlannedCategory::Note, None),
            ("HOLIDAY", FfiPlannedCategory::Holiday, None),
            ("SICK", FfiPlannedCategory::Ill, None),
            ("INJURED", FfiPlannedCategory::Injured, None),
            ("TARGET", FfiPlannedCategory::Target, None),
            ("SEASON_START", FfiPlannedCategory::Season, None),
            ("PLAN", FfiPlannedCategory::Plan, None),
            ("SET_EFTP", FfiPlannedCategory::FitnessSetting, None),
            ("FITNESS_DAYS", FfiPlannedCategory::FitnessSetting, None),
            ("SET_FITNESS", FfiPlannedCategory::FitnessSetting, None),
            ("TAPER_BLOCK", FfiPlannedCategory::Other, None),
        ];
        for (received, kind, level) in cases {
            let event = read_one(json!({ "category": received, "name": "Entry" }));
            assert_eq!(
                (event.category, event.race_level),
                (kind, level),
                "{received}"
            );
            assert_eq!(event.source_category.as_deref(), Some(received));
        }
    }

    #[test]
    fn a_b_race_at_half_past_nine_reads_its_level_and_start() {
        let race = read_one(json!({
            "category": "RACE_B", "name": "Harbour half", "type": "Run",
            "start_date_local": "2026-01-02T09:30:00",
        }));
        assert_eq!(race.category, FfiPlannedCategory::Race);
        assert_eq!(race.race_level, Some(FfiRaceLevel::B));
        assert_eq!(race.starts_at.as_deref(), Some("09:30"));
        assert_eq!(
            (race.day.as_str(), race.last_day.as_str()),
            ("2026-01-02", "2026-01-02")
        );
    }

    #[test]
    fn an_unknown_category_and_field_answers_a_row_with_its_name_and_days() {
        let (_dir, mut engine, reader) = engine_and_reader();
        store(
            &mut engine,
            &[json!({
                "id": 9301, "name": "Altitude block", "category": "ALTITUDE_CAMP",
                "start_date_local": "2026-01-02T00:00:00",
                "end_date_local": "2026-01-05T00:00:00",
                "oxygen_tent": { "hours": 10 },
            })],
        );
        let events = pooled::planned_events(&reader, DAY, DAY + 86_399).unwrap();
        assert_eq!(events.len(), 1);
        let camp = &events[0];
        assert_eq!(camp.category, FfiPlannedCategory::Other);
        assert_eq!(camp.source_category.as_deref(), Some("ALTITUDE_CAMP"));
        assert_eq!(camp.name, "Altitude block");
        assert_eq!(
            (camp.day.as_str(), camp.last_day.as_str()),
            ("2026-01-02", "2026-01-04")
        );
        assert_eq!(camp.changes, locked(FfiLockReason::ReceivedOnly));
        // An absent field shows nothing.
        assert!(camp.tags.is_empty() && camp.attachments.is_empty() && camp.figures.is_empty());
        assert_eq!((camp.plan_name.as_deref(), camp.availability), (None, None));
        assert!(!camp.indoor && !camp.made_elsewhere && !camp.for_week);
    }

    #[test]
    fn a_received_event_carries_every_fact_a_plan_entry_shows() {
        let event = read_one(json!({
            "category": "WORKOUT", "name": "Turbo sweet spot", "type": "VirtualRide",
            "start_date_local": "2026-01-02T18:15:00", "indoor": true,
            "tags": ["base", "turbo"],
            "attachments": [{ "id": "a1", "filename": "route.gpx", "url": "https://example.invalid/route.gpx" }],
            "plan_name": "Spring base", "athlete_id": "i100", "created_by_id": "i200",
            "time_target": 3600, "distance_target": 40_000.0, "load_target": 80,
            "training_availability": "LIMITED", "max_training_time": 3600,
            "can_train_sports": ["Ride", "Swim"],
            "icu_intensity": 88.5, "strain_score": 120.0, "joules": 900_000,
            "joules_above_ftp": 60_000, "icu_ftp": 280, "w_prime": 20_000, "p_max": 900,
            "ctl_days": 42, "atl_days": 7,
        }));
        assert_eq!(event.starts_at.as_deref(), Some("18:15"));
        assert!(event.indoor);
        assert_eq!(event.tags, vec!["base".to_string(), "turbo".to_string()]);
        assert_eq!(
            event.attachments,
            vec![FfiEventAttachment {
                name: "route.gpx".into(),
                url: Some("https://example.invalid/route.gpx".into()),
            }]
        );
        assert_eq!(event.plan_name.as_deref(), Some("Spring base"));
        assert!(event.made_elsewhere);
        assert_eq!(
            (event.target_seconds, event.target_metres, event.target_load),
            (Some(3600.0), Some(40_000.0), Some(80.0))
        );
        assert_eq!(event.availability, Some(FfiTrainingAvailability::Limited));
        assert_eq!(event.max_training_seconds, Some(3600.0));
        assert_eq!(
            event.can_train_sports,
            vec!["Ride".to_string(), "Swim".to_string()]
        );
        let figure = |kind| {
            event
                .figures
                .iter()
                .find(|f| f.kind == kind)
                .map(|f| f.value)
        };
        assert_eq!(figure(FfiSourceFigureKind::Intensity), Some(88.5));
        assert_eq!(figure(FfiSourceFigureKind::StrainScore), Some(120.0));
        assert_eq!(figure(FfiSourceFigureKind::Joules), Some(900_000.0));
        assert_eq!(figure(FfiSourceFigureKind::JoulesAboveFtp), Some(60_000.0));
        assert_eq!(figure(FfiSourceFigureKind::Ftp), Some(280.0));
        assert_eq!(figure(FfiSourceFigureKind::WPrime), Some(20_000.0));
        assert_eq!(figure(FfiSourceFigureKind::PMax), Some(900.0));
        assert_eq!(figure(FfiSourceFigureKind::FitnessDays), Some(42.0));
        assert_eq!(figure(FfiSourceFigureKind::FatigueDays), Some(7.0));

        let mine = read_one(json!({ "athlete_id": "i100", "created_by_id": "i100" }));
        assert!(!mine.made_elsewhere);
    }

    #[test]
    fn a_received_target_is_its_weeks_and_a_week_note_keeps_its_day() {
        let target = read_one(json!({
            "category": "TARGET", "type": "Run", "time_target": 18_000,
            "start_date_local": "2026-01-05T00:00:00", "for_week": false,
        }));
        assert!(target.for_week);
        assert_eq!(target.day, "2026-01-05");
        let note = read_one(json!({
            "category": "NOTE", "name": "Travel week",
            "start_date_local": "2026-01-07T00:00:00", "for_week": true,
        }));
        assert!(note.for_week);
        assert_eq!(note.day, "2026-01-07");
    }

    fn answers(
        move_days: FfiMayChange,
        name: FfiMayChange,
        words: FfiMayChange,
        delete: FfiMayChange,
        pair: FfiMayChange,
        locked: Option<FfiLockReason>,
    ) -> FfiEntryChanges {
        FfiEntryChanges {
            move_days,
            name,
            words,
            delete,
            pair,
            locked,
        }
    }

    fn locked(reason: FfiLockReason) -> FfiEntryChanges {
        use FfiMayChange::No;
        answers(No, No, No, No, No, Some(reason))
    }

    #[test]
    fn what_may_be_changed_follows_one_answer_for_each_kind_of_event() {
        use FfiMayChange::{AskFirst, No, Yes};
        let own = json!({ "athlete_id": "i100", "created_by_id": "i100" });
        let with = |extra: Value| {
            let mut body = own.clone();
            for (key, value) in extra.as_object().unwrap() {
                body[key] = value.clone();
            }
            body
        };
        let cases = [
            (
                "made by this app",
                with(json!({ "category": "WORKOUT", "external_id": "veloq:line-1" })),
                answers(Yes, Yes, Yes, Yes, Yes, None),
            ),
            (
                "the athlete's own, made there",
                with(json!({ "category": "WORKOUT" })),
                answers(Yes, Yes, Yes, AskFirst, Yes, None),
            ),
            (
                "the athlete's own race",
                with(json!({ "category": "RACE_A" })),
                answers(Yes, Yes, Yes, AskFirst, Yes, None),
            ),
            (
                "the athlete's own note takes no activity",
                with(json!({ "category": "NOTE" })),
                answers(Yes, Yes, Yes, AskFirst, No, None),
            ),
            (
                "made by someone else",
                with(json!({ "category": "WORKOUT", "created_by_id": "i200" })),
                answers(Yes, AskFirst, AskFirst, AskFirst, Yes, None),
            ),
            (
                "steps that are read only",
                with(json!({ "category": "WORKOUT", "structure_read_only": true })),
                answers(No, No, No, No, Yes, Some(FfiLockReason::ReadOnlySteps)),
            ),
            (
                "a shared race",
                with(json!({ "category": "RACE_A", "shared_event_id": 77 })),
                answers(No, No, No, No, Yes, Some(FfiLockReason::SharedRace)),
            ),
            (
                "the athlete may not edit it",
                with(json!({ "category": "WORKOUT", "athlete_cannot_edit": true })),
                answers(No, No, No, No, Yes, Some(FfiLockReason::CoachLocked)),
            ),
            (
                "a target",
                with(json!({ "category": "TARGET", "external_id": "veloq:line-2" })),
                locked(FfiLockReason::ReceivedOnly),
            ),
            (
                "a season start",
                with(json!({ "category": "SEASON_START" })),
                locked(FfiLockReason::ReceivedOnly),
            ),
            (
                "a plan",
                with(json!({ "category": "PLAN" })),
                locked(FfiLockReason::ReceivedOnly),
            ),
            (
                "a settings event",
                with(json!({ "category": "SET_EFTP" })),
                locked(FfiLockReason::ReceivedOnly),
            ),
            (
                "an unknown kind",
                with(json!({ "category": "ALTITUDE_CAMP" })),
                locked(FfiLockReason::ReceivedOnly),
            ),
            (
                "an illness",
                with(json!({ "category": "SICK" })),
                locked(FfiLockReason::HealthMark),
            ),
            (
                "an injury",
                with(json!({ "category": "INJURED" })),
                locked(FfiLockReason::HealthMark),
            ),
            (
                "an injury this app wrote",
                with(json!({ "category": "INJURED", "external_id": "veloq:line-3" })),
                locked(FfiLockReason::HealthMark),
            ),
        ];
        for (case, body, expected) in cases {
            assert_eq!(read_one(body).changes, expected, "{case}");
        }
    }

    #[test]
    fn the_athletes_own_line_may_be_changed_in_every_way() {
        let (_dir, engine, reader) = engine_and_reader();
        let draft = serde_json::from_value(json!({
            "week": "2025-12-29", "day": "2026-01-02", "sport": "Run", "text": "Easy run",
        }))
        .expect("a draft");
        crate::persistence::week_plan::apply(
            &engine.db,
            crate::persistence::week_plan::WeekPlanCommand::Add { draft },
            DAY,
        )
        .expect("added");
        let entries = pooled::planned_events(&reader, DAY, DAY + 86_399).unwrap();
        let entry = entries
            .iter()
            .find(|e| e.owner == FfiPlanOwner::Athlete)
            .expect("the line");
        assert_eq!(entry.last_day, "2026-01-02");
        use FfiMayChange::Yes;
        assert_eq!(entry.changes, answers(Yes, Yes, Yes, Yes, Yes, None));
    }

    /// A small seeded generator, so every run walks the same cases.
    struct SplitMix(u64);

    impl SplitMix {
        fn below(&mut self, n: u64) -> i64 {
            self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
            let mut z = self.0;
            z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
            z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
            ((z ^ (z >> 31)) % n) as i64
        }
    }

    /// A body's local stamp moved by whole days, its time and form kept.
    fn moved(stamp: &str, days: i64) -> String {
        let day = chrono::NaiveDate::parse_from_str(&stamp[..10], "%Y-%m-%d").unwrap()
            + chrono::Duration::days(days);
        format!("{day}{}", &stamp[10..])
    }

    #[test]
    fn moving_an_event_by_whole_days_moves_its_days_and_moving_back_restores_them() {
        let mut rng = SplitMix(0x0c41_e7da);
        let base = chrono::NaiveDate::from_ymd_opt(2026, 12, 20).unwrap();
        let stamp = |rng: &mut SplitMix| {
            let day = base + chrono::Duration::days(rng.below(40) - 20);
            match rng.below(3) {
                0 => format!("{day}T00:00:00"),
                _ => format!("{day}T{:02}:{:02}:00", rng.below(24), rng.below(60)),
            }
        };
        for _ in 0..2_000 {
            let start = stamp(&mut rng);
            let end = (rng.below(3) > 0).then(|| stamp(&mut rng));
            let shift = rng.below(800) - 400;
            let body = |start: &str, end: Option<&str>| {
                let mut body = json!({ "category": "HOLIDAY", "start_date_local": start });
                if let Some(end) = end {
                    body["end_date_local"] = json!(end);
                }
                read_one(body)
            };
            let before = body(&start, end.as_deref());
            let there = body(
                &moved(&start, shift),
                end.as_deref().map(|e| moved(e, shift)).as_deref(),
            );
            let by = |day: &str| {
                (chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d").unwrap()
                    + chrono::Duration::days(shift))
                .to_string()
            };
            assert_eq!(
                (
                    there.day.clone(),
                    there.last_day.clone(),
                    there.starts_at.clone()
                ),
                (
                    by(&before.day),
                    by(&before.last_day),
                    before.starts_at.clone()
                ),
                "{start} to {end:?} moved {shift}"
            );
            let back = body(
                &moved(&moved(&start, shift), -shift),
                end.as_deref()
                    .map(|e| moved(&moved(e, shift), -shift))
                    .as_deref(),
            );
            assert_eq!(
                (back.day, back.last_day, back.starts_at),
                (before.day, before.last_day, before.starts_at),
                "{start} to {end:?} moved {shift} and back"
            );
        }
    }

    #[test]
    fn an_illness_and_its_words_stay_out_of_the_metadata_record() {
        let (_dir, mut engine, _reader) = engine_and_reader();
        let words = "Chest infection, antibiotics until Friday";
        store(
            &mut engine,
            &[json!({
                "id": 9401, "name": "Chest infection", "category": "SICK",
                "start_date_local": "2026-01-02T00:00:00", "description": words,
            })],
        );
        for scope in [
            crate::persistence::record_backup::RecordScope::Whole,
            crate::persistence::record_backup::RecordScope::Automatic,
        ] {
            let payload =
                crate::persistence::record_backup::collect_record_payload_for(&engine.db, scope)
                    .unwrap();
            let written = serde_json::to_string(&payload.entries).unwrap();
            assert!(!written.contains("antibiotics"), "{scope:?}");
            assert!(!written.contains("Chest infection"), "{scope:?}");
        }
    }
}
