//! Veloq's own workout of steps, and the one reading of any workout's steps.
//!
//! The one owner of the `steps` body of `plan_workouts`. A step is a kind, a length in time,
//! distance or "until I press", at most one target as a range, an optional ramp, a cadence and
//! words. A repeat holds steps and a count, one level deep. Typed words, a source's received
//! workout and a built workout all become this shape, and [`lines_and_bar`] turns it into the
//! lines the athlete follows and the step bar beside them, so the list, the bar and the recorder
//! read one shape.
//!
//! A range is stored as written, a ramp keeping its direction, and converted on reading: the
//! athlete's own by the sport's stored settings and the day's max heart rate, a received one only
//! by the thresholds it carries. With none, the relative figure stands alone. A body of a later
//! version is kept byte for byte and never read as steps.

use serde_json::Value;

use super::calendar::{
    FfiAbsoluteTarget, FfiAbsoluteUnits, FfiPlanLine, FfiPlanLineKind, FfiStepBlock,
    FfiStepTarget, FfiTargetMetric,
};
use super::fitness::sport_settings::SportSettings;
use crate::strength::endurance_line::{
    DistanceUnits, EnduranceItem, EndurancePart, EnduranceSport, EnduranceStep,
    EnduranceStepKind, read_endurance_items,
};

/// The shape of a workout of steps.
pub const STEPS: &str = "steps";

/// The version of a `steps` body this build writes and reads.
pub const STEPS_VERSION: u32 = 1;

/// The most lines one workout expands to. A repeat count past any real session is a corrupt
/// body, not a workout to list.
pub const MAX_LINES: usize = 500;

/// The most passes one repeat makes.
pub const MAX_REPEAT: u32 = 99;

/// The longest a step's words may be, in characters.
pub const MAX_WORDS_CHARS: usize = 200;

/// The width a block takes when its step has no time, so it still shows.
const UNTIMED_BLOCK_SECONDS: f64 = 60.0;

/// The highest training zone a block is coloured by.
const TOP_ZONE: u32 = 7;

/// Units as a calendar writes them. Power: percent of FTP, watts, zone.
pub const PERCENT_FTP: &str = "%ftp";
pub const WATTS: &str = "w";
pub const POWER_ZONE: &str = "power_zone";
/// Heart rate: percent of threshold, percent of max, beats per minute, zone.
pub const PERCENT_LTHR: &str = "%lthr";
pub const PERCENT_MAX_HR: &str = "%hr";
pub const BPM: &str = "bpm";
pub const HR_ZONE: &str = "hr_zone";
/// Pace: percent of threshold pace, seconds per a distance, zone.
pub const PERCENT_PACE: &str = "%pace";
pub const SECS_PER_KM: &str = "secs/km";
pub const SECS_PER_MILE: &str = "secs/mile";
pub const SECS_PER_100M: &str = "secs/100m";
pub const PACE_ZONE: &str = "pace_zone";

/// A workout of steps as stored, versioned.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct StepsBody {
    pub v: u32,
    pub items: Vec<Item>,
}

/// A step, or a repeat of steps.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Item {
    Step(Step),
    Repeat(Repeat),
}

/// Steps done `count` times over. A repeat holds steps, never another repeat.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Repeat {
    pub count: u32,
    pub steps: Vec<Step>,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Step {
    pub kind: StepKind,
    pub length: Length,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<Target>,
    /// The target runs from its `from` to its `to` over the step.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub ramp: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cadence: Option<Cadence>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub words: String,
    /// What a source worked out for a received step, read beside it and never stored.
    #[serde(skip)]
    pub(crate) received: Option<Received>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum StepKind {
    WarmUp,
    Work,
    Recover,
    CoolDown,
    Open,
}

/// How a step ends: after a time, after a distance, or when the athlete presses.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(tag = "by", rename_all = "camelCase")]
pub enum Length {
    /// Unit: second.
    Time { seconds: f64 },
    /// Unit: metre.
    Distance { metres: f64 },
    Press,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Metric {
    Power,
    HeartRate,
    Pace,
}

/// A range in one measure, as written: a single figure is a range of one.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Target {
    pub metric: Metric,
    /// One of the units above. A received target keeps the units its source wrote.
    pub units: String,
    pub from: f64,
    pub to: f64,
}

/// Unit: rpm, or steps per minute on foot.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Cadence {
    pub from: f64,
    pub to: f64,
}

/// The figures a source worked out for a received step.
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct Received {
    /// The time beside a distance, an estimate and never a countdown.
    /// Unit: second.
    estimate_seconds: Option<f64>,
    /// Unit: watt.
    watts: Option<f64>,
    /// Unit: bpm.
    bpm: Option<f64>,
}

/// Whether `units` is a measure this build writes for `metric`.
fn known(metric: Metric, units: &str) -> bool {
    match metric {
        Metric::Power => [PERCENT_FTP, WATTS, POWER_ZONE].contains(&units),
        Metric::HeartRate => [PERCENT_LTHR, PERCENT_MAX_HR, BPM, HR_ZONE].contains(&units),
        Metric::Pace => [
            PERCENT_PACE,
            SECS_PER_KM,
            SECS_PER_MILE,
            SECS_PER_100M,
            PACE_ZONE,
        ]
        .contains(&units),
    }
}

/// A stored body as steps, `None` for a body of a later version or one that does not read,
/// which is kept as it is and shown as words.
pub fn read_body(body: &str) -> Option<StepsBody> {
    let parsed: StepsBody = serde_json::from_str(body).ok()?;
    (parsed.v == STEPS_VERSION).then_some(parsed)
}

/// Whether a repeat in the body holds another repeat.
fn nested_repeat(body: &Value) -> bool {
    let Some(items) = body.get("items").and_then(Value::as_array) else {
        return false;
    };
    items
        .iter()
        .filter(|item| item.get("type").and_then(Value::as_str) == Some("repeat"))
        .filter_map(|item| item.get("steps").and_then(Value::as_array))
        .flatten()
        .any(|step| step.get("type").and_then(Value::as_str) == Some("repeat"))
}

fn positive_figure(value: f64) -> bool {
    value.is_finite() && value > 0.0
}

fn check_step(step: &Step) -> Result<(), String> {
    match step.length {
        Length::Time { seconds } if !positive_figure(seconds) => {
            return Err("a step's time is above nothing".into());
        }
        Length::Distance { metres } if !positive_figure(metres) => {
            return Err("a step's distance is above nothing".into());
        }
        _ => {}
    }
    if let Some(target) = &step.target {
        if !known(target.metric, &target.units) {
            return Err(format!("{} is not a measure of the target", target.units));
        }
        if !positive_figure(target.from) || !positive_figure(target.to) {
            return Err("a target's figures are above nothing".into());
        }
    } else if step.ramp {
        return Err("a ramp needs a target".into());
    }
    if let Some(cadence) = step.cadence
        && (!positive_figure(cadence.from) || !positive_figure(cadence.to))
    {
        return Err("a cadence is above nothing".into());
    }
    if step.words.chars().count() > MAX_WORDS_CHARS {
        return Err(format!(
            "a step's words are at most {MAX_WORDS_CHARS} characters"
        ));
    }
    Ok(())
}

/// Hold a body to what this build writes: its version, a step at least, repeats one level
/// deep with a count and steps, figures above nothing, and at most [`MAX_LINES`] steps expanded.
pub fn check(body: &StepsBody) -> Result<(), String> {
    if body.v != STEPS_VERSION {
        return Err(format!("this build writes steps of version {STEPS_VERSION}"));
    }
    if body.items.is_empty() {
        return Err("a workout needs a step".into());
    }
    let mut expanded = 0_usize;
    for item in &body.items {
        match item {
            Item::Step(step) => {
                check_step(step)?;
                expanded += 1;
            }
            Item::Repeat(repeat) => {
                if !(2..=MAX_REPEAT).contains(&repeat.count) {
                    return Err(format!("a repeat is done 2 to {MAX_REPEAT} times"));
                }
                if repeat.steps.is_empty() {
                    return Err("a repeat needs a step".into());
                }
                for step in &repeat.steps {
                    check_step(step)?;
                }
                let passes = usize::try_from(repeat.count).unwrap_or(usize::MAX);
                expanded = expanded.saturating_add(repeat.steps.len().saturating_mul(passes));
            }
        }
    }
    if expanded > MAX_LINES {
        return Err(format!("a workout is at most {MAX_LINES} steps"));
    }
    Ok(())
}

/// A body as it is written: read, held to [`check`], and answered in the form stored, at most
/// `max_bytes` long. A repeat inside a repeat is refused.
pub fn checked_body(body: &str, max_bytes: usize) -> Result<String, String> {
    let too_long = || format!("a workout's steps are at most {} KB", max_bytes / 1024);
    if body.len() > max_bytes {
        return Err(too_long());
    }
    let value: Value =
        serde_json::from_str(body).map_err(|_| "a workout's steps do not read".to_owned())?;
    if value.get("v").and_then(Value::as_u64) != Some(u64::from(STEPS_VERSION)) {
        return Err(format!("this build writes steps of version {STEPS_VERSION}"));
    }
    if nested_repeat(&value) {
        return Err("a repeat holds steps, never another repeat".into());
    }
    let parsed: StepsBody = serde_json::from_value(value)
        .map_err(|e| format!("a workout's steps do not read: {e}"))?;
    check(&parsed)?;
    let stored = serde_json::to_string(&parsed).map_err(|e| e.to_string())?;
    if stored.len() > max_bytes {
        return Err(too_long());
    }
    Ok(stored)
}

/// Every step in order, each repeat expanded, at most [`MAX_LINES`].
pub fn expanded(items: &[Item]) -> Vec<&Step> {
    let mut out = Vec::new();
    for item in items {
        match item {
            Item::Step(step) => {
                if out.len() >= MAX_LINES {
                    return out;
                }
                out.push(step);
            }
            Item::Repeat(repeat) => {
                if repeat.steps.is_empty() {
                    continue;
                }
                for _ in 0..repeat.count {
                    for step in &repeat.steps {
                        if out.len() >= MAX_LINES {
                            return out;
                        }
                        out.push(step);
                    }
                }
            }
        }
    }
    out
}

/// The time a workout plans: the sum of its steps' times, `None` when any step has none.
pub fn planned_seconds(items: &[Item]) -> Option<f64> {
    let steps = expanded(items);
    if steps.is_empty() {
        return None;
    }
    steps
        .into_iter()
        .map(|step| match step.length {
            Length::Time { seconds } => Some(seconds),
            Length::Distance { .. } | Length::Press => None,
        })
        .sum()
}

/// The figures a workout's relative targets convert by.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct Thresholds {
    pub(crate) ftp: Option<f64>,
    pub(crate) lthr: Option<f64>,
    pub(crate) max_hr: Option<f64>,
}

fn positive(value: Option<f64>) -> Option<f64> {
    value.filter(|v| positive_figure(*v))
}

/// What a workout's lines and blocks are read against.
pub(crate) struct Basis<'a> {
    settings: &'a SportSettings,
    sport: &'a str,
    /// The max HR the thresholds hold for the sport on the day.
    max_hr: Option<f64>,
    /// What the lines convert relative targets by.
    convert: Thresholds,
    /// The thresholds the workout itself carries, which zone it before the settings.
    carried: Thresholds,
}

impl<'a> Basis<'a> {
    /// A received workout, converted only by the thresholds it carries.
    pub(crate) fn received(
        settings: &'a SportSettings,
        sport: &'a str,
        max_hr: Option<f64>,
        carried: Thresholds,
    ) -> Self {
        Self {
            settings,
            sport,
            max_hr,
            convert: carried,
            carried,
        }
    }

    /// The figures the basis converts relative targets by.
    pub(crate) fn thresholds(&self) -> Thresholds {
        self.convert
    }

    /// The athlete's own workout, converted by the sport's stored settings and the day's max HR.
    pub(crate) fn own(settings: &'a SportSettings, sport: &'a str, max_hr: Option<f64>) -> Self {
        let entry = settings.entry_for(sport);
        Self {
            settings,
            sport,
            max_hr,
            convert: Thresholds {
                ftp: positive(entry.and_then(|e| e.ftp)),
                lthr: positive(entry.and_then(|e| e.lthr)),
                max_hr: positive(max_hr).or_else(|| positive(entry.and_then(|e| e.max_hr))),
            },
            carried: Thresholds::default(),
        }
    }
}

/// The flat list the athlete follows and the step bar beside it, one block a line.
pub(crate) fn lines_and_bar(
    items: &[Item],
    basis: &Basis,
) -> (Vec<FfiPlanLine>, Vec<FfiStepBlock>) {
    expanded(items)
        .into_iter()
        .map(|step| (line(step, basis), block(step, basis)))
        .unzip()
}

fn time_of(step: &Step) -> Option<f64> {
    match step.length {
        Length::Time { seconds } => Some(seconds),
        Length::Distance { .. } => step.received.as_ref().and_then(|r| r.estimate_seconds),
        Length::Press => None,
    }
}

fn line(step: &Step, basis: &Basis) -> FfiPlanLine {
    FfiPlanLine {
        kind: match step.kind {
            StepKind::WarmUp => FfiPlanLineKind::WarmUp,
            StepKind::Work => FfiPlanLineKind::Work,
            StepKind::Recover => FfiPlanLineKind::Rest,
            StepKind::CoolDown => FfiPlanLineKind::CoolDown,
            StepKind::Open => FfiPlanLineKind::Open,
        },
        text: step.words.clone(),
        duration_seconds: time_of(step),
        distance_metres: match step.length {
            Length::Distance { metres } => Some(metres),
            Length::Time { .. } | Length::Press => None,
        },
        targets: step
            .target
            .iter()
            .map(|target| step_target(target, step.ramp, basis.convert))
            .collect(),
        ramp: step.ramp.then_some(true),
    }
}

/// A target on a line. A range reads low to high, and a ramp from where it starts to where it
/// ends, so one falling keeps falling.
fn step_target(target: &Target, ramp: bool, by: Thresholds) -> FfiStepTarget {
    let (low, high) = if ramp {
        (target.from, target.to)
    } else {
        (target.from.min(target.to), target.from.max(target.to))
    };
    // Pace is left as written: converting it needs which way the percentage runs, and a wrong
    // pace is worse than none.
    let reference = match target.units.as_str() {
        PERCENT_FTP => by.ftp.map(|ftp| (ftp, FfiAbsoluteUnits::Watts)),
        PERCENT_LTHR => by.lthr.map(|lthr| (lthr, FfiAbsoluteUnits::Bpm)),
        PERCENT_MAX_HR => by.max_hr.map(|max| (max, FfiAbsoluteUnits::Bpm)),
        _ => None,
    };
    FfiStepTarget {
        metric: match target.metric {
            Metric::Power => FfiTargetMetric::Power,
            Metric::HeartRate => FfiTargetMetric::HeartRate,
            Metric::Pace => FfiTargetMetric::Pace,
        },
        low,
        high,
        units: target.units.clone(),
        absolute: reference.map(|(by, units)| FfiAbsoluteTarget {
            low: (low * by / 100.0).round(),
            high: (high * by / 100.0).round(),
            units,
        }),
    }
}

fn block(step: &Step, basis: &Basis) -> FfiStepBlock {
    let rest = step.kind == StepKind::Recover;
    FfiStepBlock {
        seconds: time_of(step).unwrap_or(UNTIMED_BLOCK_SECONDS),
        zone: if rest { None } else { zone(step, basis) },
        rest,
    }
}

fn midpoint(target: &Target) -> f64 {
    (target.from + target.to) / 2.0
}

/// A zone the target names outright.
fn named_zone(target: &Target) -> Option<u32> {
    let zone = midpoint(target).round();
    (zone >= 1.0).then(|| (zone as u32).min(TOP_ZONE))
}

/// The training zone a step's target falls in for this athlete. Power comes first: the watts a
/// source worked out, else the target itself, placed in the sport's power zones at the
/// workout's FTP, else the set one. Heart rate goes through the live heart rate lookup. Pace has
/// no zone.
fn zone(step: &Step, basis: &Basis) -> Option<u32> {
    let entry = basis.settings.entry_for(basis.sport);
    let ftp = basis
        .carried
        .ftp
        .or_else(|| positive(entry.and_then(|e| e.ftp)));
    let lthr = basis
        .carried
        .lthr
        .or_else(|| positive(entry.and_then(|e| e.lthr)));
    let max_hr = positive(basis.max_hr).or_else(|| positive(entry.and_then(|e| e.max_hr)));
    let received = step.received.as_ref();
    let of = |metric: Metric| step.target.as_ref().filter(|t| t.metric == metric);
    let power_zone = of(Metric::Power)
        .filter(|t| t.units == POWER_ZONE)
        .and_then(named_zone)
        .or_else(|| {
            let watts = received.and_then(|r| r.watts).or_else(|| {
                let target = of(Metric::Power)?;
                match target.units.as_str() {
                    WATTS | "W" | "watts" => Some(midpoint(target)),
                    PERCENT_FTP => ftp.map(|ftp| midpoint(target) * ftp / 100.0),
                    _ => None,
                }
            })?;
            entry?.zone_for_power(watts, ftp?)
        });
    if let Some(zone) = power_zone {
        return Some(zone.min(TOP_ZONE));
    }
    of(Metric::HeartRate)
        .filter(|t| t.units == HR_ZONE)
        .and_then(named_zone)
        .or_else(|| {
            let bpm = received.and_then(|r| r.bpm).or_else(|| {
                let target = of(Metric::HeartRate)?;
                match target.units.as_str() {
                    BPM => Some(midpoint(target)),
                    PERCENT_LTHR => lthr.map(|lthr| midpoint(target) * lthr / 100.0),
                    PERCENT_MAX_HR => max_hr.map(|max| midpoint(target) * max / 100.0),
                    _ => None,
                }
            })?;
            super::screens::hr_zone_in(basis.settings, basis.max_hr, basis.sport, bpm)
        })
        .map(|zone| zone.min(TOP_ZONE))
}

// A received workout, as a source's parsed body holds it.

fn finite(value: Option<&Value>) -> Option<f64> {
    value.and_then(Value::as_f64).filter(|v| v.is_finite())
}

fn positive_value(value: Option<&Value>) -> Option<f64> {
    positive(value.and_then(Value::as_f64))
}

/// A supplied range as written, a single value being a range of one.
fn range_as_written(supplied: &Value) -> Option<(f64, f64)> {
    if !supplied.is_object() {
        return None;
    }
    let value = finite(supplied.get("value"));
    let from = finite(supplied.get("start")).or(value)?;
    let to = finite(supplied.get("end")).or(value).unwrap_or(from);
    Some((from, to))
}

fn received_midpoint(supplied: Option<&Value>) -> Option<f64> {
    let (from, to) = range_as_written(supplied?)?;
    positive(Some((from + to) / 2.0))
}

/// A step is a rest when the source says so, or when its text starts with the word.
fn is_rest(step: &Value) -> bool {
    if step.get("intensity").and_then(Value::as_str) == Some("rest") {
        return true;
    }
    let text = step.get("text").and_then(Value::as_str).unwrap_or("");
    let lower = text.to_lowercase();
    lower.strip_prefix("rest").is_some_and(|after| {
        after
            .chars()
            .next()
            .is_none_or(|c| !(c.is_alphanumeric() || c == '_'))
    })
}

fn received_kind(step: &Value) -> StepKind {
    let flag = |key: &str| step.get(key).and_then(Value::as_bool) == Some(true);
    let intensity = step.get("intensity").and_then(Value::as_str).unwrap_or("");
    if flag("warmup") || intensity == "warmup" {
        StepKind::WarmUp
    } else if flag("cooldown") || intensity == "cooldown" {
        StepKind::CoolDown
    } else if is_rest(step) || intensity == "recovery" {
        StepKind::Recover
    } else {
        StepKind::Work
    }
}

/// The measure the source's event names first, then power, heart rate and pace.
pub(crate) fn received_metric(event_target: Option<&str>) -> Option<Metric> {
    match event_target? {
        "POWER" => Some(Metric::Power),
        "HR" => Some(Metric::HeartRate),
        "PACE" => Some(Metric::Pace),
        _ => None,
    }
}

/// One received step. `None` for a step with no text, time, distance or target.
fn received_step(step: &Value, prefer: Option<Metric>) -> Option<Step> {
    if !step.is_object() {
        return None;
    }
    let words = step
        .get("text")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("")
        .to_owned();
    let seconds = positive_value(step.get("duration"));
    let metres = positive_value(step.get("distance"));
    let targets: Vec<Target> = [
        (Metric::Power, "power"),
        (Metric::HeartRate, "hr"),
        (Metric::Pace, "pace"),
    ]
    .into_iter()
    .filter_map(|(metric, key)| {
        let supplied = step.get(key)?;
        let (from, to) = range_as_written(supplied)?;
        Some(Target {
            metric,
            units: supplied
                .get("units")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_owned(),
            from,
            to,
        })
    })
    .collect();
    if words.is_empty() && seconds.is_none() && metres.is_none() && targets.is_empty() {
        return None;
    }
    let target = prefer
        .and_then(|metric| targets.iter().find(|t| t.metric == metric))
        .or_else(|| targets.first())
        .cloned();
    let length = match (metres, seconds) {
        (Some(metres), _) => Length::Distance { metres },
        (None, Some(seconds)) => Length::Time { seconds },
        (None, None) => Length::Press,
    };
    Some(Step {
        kind: received_kind(step),
        length,
        target,
        ramp: step.get("ramp").and_then(Value::as_bool).unwrap_or(false),
        cadence: step
            .get("cadence")
            .and_then(range_as_written)
            .map(|(from, to)| Cadence { from, to }),
        words,
        received: Some(Received {
            estimate_seconds: metres.and(seconds),
            watts: received_midpoint(step.get("_power")),
            bpm: received_midpoint(step.get("_hr")),
        }),
    })
}

/// The passes a received repeat makes: none for a count that is not a positive number, one
/// with no count, and a part pass counted whole.
fn received_reps(step: &Value) -> usize {
    let reps = match step.get("reps") {
        None | Some(Value::Null) => 1.0,
        Some(reps) => reps.as_f64().unwrap_or(0.0),
    };
    if reps.is_nan() || reps <= 0.0 {
        return 0;
    }
    reps.ceil().min(MAX_LINES as f64) as usize
}

fn children(step: &Value) -> Option<&Vec<Value>> {
    step.get("steps")
        .and_then(Value::as_array)
        .filter(|children| !children.is_empty())
}

/// Received steps with every repeat expanded, at most [`MAX_LINES`].
fn flatten_received(steps: &[Value], prefer: Option<Metric>, out: &mut Vec<Step>) {
    for step in steps {
        if out.len() >= MAX_LINES {
            return;
        }
        if let Some(inner) = children(step) {
            let mut pass = Vec::new();
            flatten_received(inner, prefer, &mut pass);
            if pass.is_empty() {
                continue;
            }
            for _ in 0..received_reps(step) {
                for one in &pass {
                    if out.len() >= MAX_LINES {
                        return;
                    }
                    out.push(one.clone());
                }
            }
            continue;
        }
        out.extend(received_step(step, prefer));
    }
}

/// A source's parsed workout as steps. Its own repeats stay repeats, and a repeat inside one is
/// expanded into the outer one's steps, for drawing only: the stored body is untouched.
pub(crate) fn received_items(doc: &Value, prefer: Option<Metric>) -> Vec<Item> {
    let mut items = Vec::new();
    let Some(steps) = doc.get("steps").and_then(Value::as_array) else {
        return items;
    };
    let mut size = 0_usize;
    for step in steps {
        if size >= MAX_LINES {
            break;
        }
        if let Some(inner) = children(step) {
            let mut pass = Vec::new();
            flatten_received(inner, prefer, &mut pass);
            let count = received_reps(step);
            if pass.is_empty() || count == 0 {
                continue;
            }
            size = size.saturating_add(pass.len().saturating_mul(count));
            if count == 1 {
                items.extend(pass.into_iter().map(Item::Step));
            } else {
                items.push(Item::Repeat(Repeat {
                    count: u32::try_from(count).unwrap_or(u32::MAX),
                    steps: pass,
                }));
            }
            continue;
        }
        if let Some(one) = received_step(step, prefer) {
            size += 1;
            items.push(Item::Step(one));
        }
    }
    items
}

/// The thresholds a received workout carries.
pub(crate) fn received_thresholds(doc: &Value) -> Thresholds {
    Thresholds {
        ftp: positive_value(doc.get("ftp")),
        lthr: positive_value(doc.get("lthr")),
        max_hr: None,
    }
}

// Typed words.

/// The endurance sport an activity type's words are read as, `None` for one with no reading.
pub(crate) fn endurance_sport(sport: &str) -> Option<EnduranceSport> {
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

fn typed_step(step: EnduranceStep) -> Step {
    let length = match (step.secs, step.metres) {
        (Some(seconds), _) => Length::Time { seconds },
        (None, Some(metres)) => Length::Distance { metres },
        (None, None) => Length::Press,
    };
    let kind = match (step.kind, step.part) {
        (EnduranceStepKind::Rest, _) => StepKind::Recover,
        (EnduranceStepKind::Work, EndurancePart::WarmUp) => StepKind::WarmUp,
        (EnduranceStepKind::Work, EndurancePart::CoolDown) => StepKind::CoolDown,
        (EnduranceStepKind::Work, EndurancePart::Main) => StepKind::Work,
    };
    Step {
        kind,
        length,
        target: step.target,
        ramp: false,
        cadence: step.cadence,
        words: step.text,
        received: None,
    }
}

/// The steps typed words read as for an activity type, empty when they stay words.
pub(crate) fn typed_items(sport: &str, text: &str, units: DistanceUnits) -> Vec<Item> {
    let Some(sport) = endurance_sport(sport) else {
        return Vec::new();
    };
    read_endurance_items(text, sport, units)
        .unwrap_or_default()
        .into_iter()
        .map(|item| match item {
            EnduranceItem::Step(step) => Item::Step(typed_step(step)),
            EnduranceItem::Repeat { count, steps } => Item::Repeat(Repeat {
                count,
                steps: steps.into_iter().map(typed_step).collect(),
            }),
        })
        .collect()
}

#[cfg(test)]
#[path = "tests/plan_steps.rs"]
mod tests;
