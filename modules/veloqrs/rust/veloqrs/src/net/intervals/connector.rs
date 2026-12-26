//! The intervals.icu connector of the plan exchange.
//!
//! Two pure functions and a list. [`event_of`] maps one of the athlete's own
//! entries to the event it goes out as, and names each thing the event cannot
//! carry. [`remote_of`] reads a received body as the fields the exchange
//! compares, locked as the calendar read answers it. [`CARRIED`] lists every
//! field a send writes.
//!
//! A received event's words are never rebuilt. Its steps live inside its
//! description beside a coach's words, and a line of ours holds far less, so a
//! change of words is the stored splice laid on the text just read
//! ([`stand_in_of`], [`patch_of`]). When that text is not the one the splice
//! was made on, nothing goes and the words stay in Veloq.
#![allow(dead_code, reason = "the exchange's pass calls these as it lands")]

use std::collections::{BTreeMap, BTreeSet};

use chrono::{Datelike, Duration, NaiveDate};
use serde_json::Value;

use crate::net::exchange::{Entry, Fields, RemoteEvent, StandIn, Stay, Words};
use crate::net::source::CalendarBatch;
use crate::persistence::calendar::{category, paired_activity_id};
use crate::persistence::calendar_fields::changes;
use crate::persistence::plan_links::external_id_of;
use crate::persistence::plan_stand_ins::{
    PlanStandIn, StandInField, WordsSplice, spliced, words_hash,
};
use crate::persistence::plan_steps::{
    self, BPM, HR_ZONE, Item, Length, PACE_ZONE, PERCENT_FTP, PERCENT_LTHR, PERCENT_MAX_HR,
    PERCENT_PACE, POWER_ZONE, SECS_PER_100M, SECS_PER_KM, SECS_PER_MILE, Step, StepKind, Target,
    WATTS,
};
use crate::persistence::plan_workouts::SETS;
use crate::persistence::week_plan::{WeekPlanKind, WeekPlanLine, WeekPlanPriority};

/// The event's kind: `WORKOUT`, `RACE_A` to `RACE_C`, `NOTE`, `HOLIDAY`.
pub(crate) const CATEGORY: &str = "category";
/// The first day and start time, `YYYY-MM-DDTHH:MM:SS`.
pub(crate) const START: &str = "start_date_local";
/// The midnight after the last day of a span.
pub(crate) const END: &str = "end_date_local";
/// A note for the week rather than its day.
pub(crate) const FOR_WEEK: &str = "for_week";
/// The sport.
pub(crate) const TYPE: &str = "type";
pub(crate) const NAME: &str = "name";
/// The words, and the steps inside them.
pub(crate) const DESCRIPTION: &str = "description";
/// Unit: second.
pub(crate) const MOVING_TIME: &str = "moving_time";
/// Unit: metre.
pub(crate) const DISTANCE: &str = "distance";
/// The key an event is sent under, never compared as a field.
pub(crate) const EXTERNAL_ID: &str = "external_id";

/// What a send writes of one field.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Carried {
    pub field: &'static str,
    pub sent: &'static str,
}

const fn carried(field: &'static str, sent: &'static str) -> Carried {
    Carried { field, sent }
}

/// Every field a send writes. The rest of the published fields are kept on
/// the server and never touched by a patch.
pub(crate) const CARRIED: &[Carried] = &[
    carried(CATEGORY, "the kind, a race with its letter"),
    carried(
        START,
        "the first day, and the start time of a session or race",
    ),
    carried(END, "the midnight after the last day, for a span alone"),
    carried(FOR_WEEK, "true for the week's own note"),
    carried(TYPE, "the sport of a session or race"),
    carried(
        NAME,
        "the entry's words, else its workout's name, else its sport",
    ),
    carried(
        DESCRIPTION,
        "the note, a goal time and the steps as workout text, an empty one clearing it",
    ),
    carried(MOVING_TIME, "the planned time, unless every step is timed"),
    carried(DISTANCE, "the planned distance, unless a step is timed"),
];

/// Fields no body this connector sends ever carries. `uid` is ignored by the
/// server, the others are its own or name events beyond the one sent.
pub(crate) const NEVER_SENT: &[&str] = &[
    "id",
    "uid",
    "athlete_id",
    "updated",
    "oauth_client_id",
    "calendar_id",
    "others",
    "workout_doc",
    "workout",
    "file_contents",
    "file_contents_base64",
    "filename",
];

/// The mark a note line that would read as a step goes with, so it stays words.
const BULLET: &str = "\u{2022}";

/// Something an entry's event cannot carry.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub(crate) enum Loss {
    /// A heart rate target in beats per minute with no threshold heart rate
    /// stored: the step goes without its target.
    BpmTarget,
    /// A target in units the server does not read: the step goes without it.
    TargetUnits,
    /// A step that waits for a press has no form there: it goes as words.
    PressStep,
    /// A distance the athlete typed beside timed steps, which the server
    /// overwrites: not sent.
    DistanceBesideTimedSteps,
    /// A time the athlete typed, which the server works out from timed steps:
    /// not sent.
    TimeFromSteps,
    /// A strength workout's sets go as words there and stay sets here.
    SetsAsWords,
    /// A race's goal time goes as a line of words.
    GoalAsWords,
    /// A workout of a later version, or one that does not read: its steps
    /// stay here.
    UnreadSteps,
}

/// What the connector is given beside the line.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct Context<'a> {
    /// The steps the entry follows, its workout's or its words' once accepted.
    pub items: &'a [Item],
    /// A strength workout's sets, as words.
    pub sets_words: Option<&'a str>,
    /// The sport's threshold heart rate, when one is stored.
    /// Unit: bpm.
    pub lthr: Option<f64>,
}

/// One entry as the exchange reads it, and what its event cannot carry.
#[derive(Debug, Clone, PartialEq, Default)]
pub(crate) struct Mapped {
    pub entry: Entry,
    /// `veloq:` and the entry's id.
    pub external_id: String,
    pub losses: BTreeSet<Loss>,
}

/// A whole figure as an integer, so it equals what the server answers.
fn number(value: f64) -> Value {
    if value.is_finite() && value.fract() == 0.0 && value.abs() < 9.0e15 {
        Value::from(value as i64)
    } else {
        Value::from(value)
    }
}

/// A figure as workout text writes it: at most one decimal, none when whole.
fn figure(value: f64) -> String {
    let tenths = (value * 10.0).round() / 10.0;
    if tenths.fract() == 0.0 {
        format!("{}", tenths as i64)
    } else {
        format!("{tenths:.1}")
    }
}

fn same(a: f64, b: f64) -> bool {
    (a - b).abs() < 1e-9
}

/// A range as written, a single figure when both ends match and it is no ramp.
fn span(from: f64, to: f64, ramp: bool, write: impl Fn(f64) -> String) -> String {
    if same(from, to) && !ramp {
        write(from)
    } else {
        format!("{}-{}", write(from), write(to))
    }
}

/// Unit of `secs`: second per the distance named beside it.
fn pace(secs: f64) -> String {
    let whole = secs.round().max(0.0) as i64;
    format!("{}:{:02}", whole / 60, whole % 60)
}

fn zone(from: f64, to: f64) -> String {
    let (from, to) = (from.round() as i64, to.round() as i64);
    if from == to {
        format!("Z{from}")
    } else {
        format!("Z{from}-Z{to}")
    }
}

/// A target as the server's workout text writes it, a ramp running from where
/// it starts to where it ends.
fn target_text(target: &Target, ramp: bool, lthr: Option<f64>) -> Result<String, Loss> {
    let (from, to) = (target.from, target.to);
    let text = match target.units.as_str() {
        PERCENT_FTP => format!("{}%", span(from, to, ramp, figure)),
        WATTS => format!("{}w", span(from, to, ramp, figure)),
        POWER_ZONE => zone(from, to),
        PERCENT_LTHR => format!("{}% LTHR", span(from, to, ramp, figure)),
        PERCENT_MAX_HR => format!("{}% HR", span(from, to, ramp, figure)),
        HR_ZONE => format!("{} HR", zone(from, to)),
        BPM => {
            let lthr = lthr
                .filter(|lthr| lthr.is_finite() && *lthr > 0.0)
                .ok_or(Loss::BpmTarget)?;
            let share = |bpm: f64| bpm / lthr * 100.0;
            format!("{}% LTHR", span(share(from), share(to), ramp, figure))
        }
        PERCENT_PACE => format!("{}% Pace", span(from, to, ramp, figure)),
        SECS_PER_KM => format!("{}/km Pace", span(from, to, ramp, pace)),
        SECS_PER_MILE => format!("{}/mi Pace", span(from, to, ramp, pace)),
        SECS_PER_100M => format!("{}/100m Pace", span(from, to, ramp, pace)),
        PACE_ZONE => format!("{} Pace", zone(from, to)),
        _ => return Err(Loss::TargetUnits),
    };
    Ok(if ramp { format!("ramp {text}") } else { text })
}

/// A step's length as workout text: `1h30m`, `45s`, `5km`, `400mtr`. `None`
/// for a step that waits for a press.
fn length_text(length: Length) -> Option<String> {
    match length {
        Length::Time { seconds } => {
            let total = seconds.round().max(0.0) as i64;
            let (h, m, s) = (total / 3600, total % 3600 / 60, total % 60);
            let mut out = String::new();
            if h > 0 {
                out.push_str(&format!("{h}h"));
            }
            if m > 0 {
                out.push_str(&format!("{m}m"));
            }
            if s > 0 || out.is_empty() {
                out.push_str(&format!("{s}s"));
            }
            Some(out)
        }
        // `m` is minutes there, so metres are `mtr`.
        Length::Distance { metres } if metres >= 1000.0 => {
            let km = format!("{:.3}", metres / 1000.0);
            let km = km.trim_end_matches('0').trim_end_matches('.');
            Some(format!("{km}km"))
        }
        Length::Distance { metres } => Some(format!("{}mtr", metres.round().max(0.0) as i64)),
        Length::Press => None,
    }
}

fn one_line(words: &str) -> String {
    words.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// One step as a line of workout text, its words first.
fn step_line(step: &Step, lthr: Option<f64>, losses: &mut BTreeSet<Loss>) -> String {
    let mut parts = Vec::new();
    let words = one_line(&step.words);
    if !words.is_empty() {
        parts.push(words);
    }
    let length = length_text(step.length);
    if let Some(length) = &length {
        parts.push(length.clone());
    }
    if let Some(target) = &step.target {
        match target_text(target, step.ramp, lthr) {
            Ok(text) => parts.push(text),
            Err(loss) => {
                losses.insert(loss);
            }
        }
    }
    if let Some(cadence) = step.cadence {
        parts.push(format!(
            "{}rpm",
            span(cadence.from, cadence.to, false, figure)
        ));
    }
    if length.is_none() {
        losses.insert(Loss::PressStep);
        if parts.is_empty() {
            parts.push("lap".to_owned());
        }
        return format!("{BULLET} {}", parts.join(" "));
    }
    format!("- {}", parts.join(" "))
}

fn header_of(kind: StepKind) -> Option<&'static str> {
    match kind {
        StepKind::WarmUp => Some("Warmup"),
        StepKind::CoolDown => Some("Cooldown"),
        StepKind::Work | StepKind::Recover | StepKind::Open => None,
    }
}

/// The steps as workout text the server reads: a block a section, a repeat
/// as its count and its steps, blocks apart by a blank line.
pub(crate) fn steps_text(items: &[Item], lthr: Option<f64>, losses: &mut BTreeSet<Loss>) -> String {
    let mut blocks: Vec<Vec<String>> = Vec::new();
    let mut open: Option<Option<&'static str>> = None;
    for item in items {
        match item {
            Item::Step(step) => {
                let header = header_of(step.kind);
                if open != Some(header) {
                    blocks.push(header.map(str::to_owned).into_iter().collect());
                    open = Some(header);
                }
                let line = step_line(step, lthr, losses);
                if let Some(block) = blocks.last_mut() {
                    block.push(line);
                }
            }
            Item::Repeat(repeat) => {
                open = None;
                let mut block = vec![format!("{}x", repeat.count)];
                for step in &repeat.steps {
                    block.push(step_line(step, lthr, losses));
                }
                blocks.push(block);
            }
        }
    }
    blocks
        .iter()
        .map(|block| block.join("\n"))
        .collect::<Vec<_>>()
        .join("\n\n")
}

/// A note as words there. A line that starts `- ` would be read as a step, so
/// it goes with a bullet in place of the dash.
pub(crate) fn note_words(note: &str) -> String {
    note.split('\n')
        .map(|line| {
            let indent = line.len() - line.trim_start().len();
            match line[indent..].strip_prefix("- ") {
                Some(rest) => format!("{}{BULLET} {rest}", &line[..indent]),
                None => line.to_owned(),
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// Unit of `seconds`: second.
fn goal_line(seconds: f64) -> String {
    let whole = seconds.round().max(0.0) as i64;
    format!(
        "Goal time {}:{:02}:{:02}",
        whole / 3600,
        whole % 3600 / 60,
        whole % 60
    )
}

fn category_of(kind: WeekPlanKind, priority: Option<WeekPlanPriority>) -> String {
    match kind {
        WeekPlanKind::Session => "WORKOUT".to_owned(),
        WeekPlanKind::Race => format!("RACE_{}", priority.unwrap_or(WeekPlanPriority::A).stored()),
        WeekPlanKind::Note => "NOTE".to_owned(),
        WeekPlanKind::Away => "HOLIDAY".to_owned(),
        // Never sent: a target stays in Veloq.
        WeekPlanKind::Target => "TARGET".to_owned(),
    }
}

fn parse_day(day: &str) -> Option<NaiveDate> {
    NaiveDate::parse_from_str(day, "%Y-%m-%d").ok()
}

/// The midnight after `last`, which is where the server ends a span.
fn end_after(last: &str) -> Option<String> {
    parse_day(last).map(|day| format!("{}T00:00:00", (day + Duration::days(1)).format("%Y-%m-%d")))
}

/// The entry's title: its words, else its workout's name, else its sport.
fn name_of(line: &WeekPlanLine) -> String {
    let words = one_line(&line.text);
    if !words.is_empty() {
        return words;
    }
    line.saved_workout_name
        .as_deref()
        .map(one_line)
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| line.sport.clone())
}

/// One of the athlete's own entries as the event it goes out as, with each
/// thing the event cannot carry named. An entry on any day of its week, a
/// target and time away still going are not sent, each with its reason.
pub(crate) fn event_of(line: &WeekPlanLine, context: Context<'_>) -> Mapped {
    let week_note = line.kind == WeekPlanKind::Note && line.day.is_none();
    let cannot = match line.kind {
        WeekPlanKind::Target => Some(Stay::Target),
        WeekPlanKind::Away if line.end_day.is_none() => Some(Stay::StillAway),
        _ if line.day.is_none() && !week_note => Some(Stay::AnyDay),
        _ => None,
    };
    let first = if week_note {
        Some(line.week.clone())
    } else {
        line.day.clone()
    };
    let mut losses = BTreeSet::new();
    let mut lost = BTreeSet::new();
    let mut fields = Fields::new();
    if let (None, Some(first)) = (cannot, first.as_deref()) {
        let does = matches!(line.kind, WeekPlanKind::Session | WeekPlanKind::Race);
        fields.insert(
            CATEGORY.to_owned(),
            Value::from(category_of(line.kind, line.priority)),
        );
        let time = line
            .starts_at
            .as_deref()
            .filter(|_| does)
            .unwrap_or("00:00");
        fields.insert(START.to_owned(), Value::from(format!("{first}T{time}:00")));
        let last = line.end_day.as_deref().filter(|_| !week_note);
        let spans = line.kind == WeekPlanKind::Away || last.is_some_and(|last| last != first);
        if let Some(end) = last.filter(|_| spans).and_then(end_after) {
            fields.insert(END.to_owned(), Value::from(end));
        }
        fields.insert(FOR_WEEK.to_owned(), Value::Bool(week_note));
        if does && !line.sport.is_empty() {
            fields.insert(TYPE.to_owned(), Value::from(line.sport.clone()));
        }
        fields.insert(NAME.to_owned(), Value::from(name_of(line)));

        let mut words = Vec::new();
        if !line.note.is_empty() {
            words.push(note_words(&line.note));
        }
        if let Some(goal) = line.goal_seconds.filter(|g| g.is_finite() && *g > 0.0) {
            words.push(goal_line(goal));
            losses.insert(Loss::GoalAsWords);
        }
        let steps = steps_text(context.items, context.lthr, &mut losses);
        if !steps.is_empty() {
            words.push(steps);
        }
        if let Some(workout) = &line.workout {
            if workout.shape == SETS {
                losses.insert(Loss::SetsAsWords);
                if let Some(sets) = context.sets_words.filter(|sets| !sets.trim().is_empty()) {
                    words.push(note_words(sets));
                }
            } else if plan_steps::read_body(&workout.body).is_none() {
                losses.insert(Loss::UnreadSteps);
            }
        }
        fields.insert(DESCRIPTION.to_owned(), Value::from(words.join("\n\n")));

        if does {
            let every = plan_steps::expanded(context.items);
            let any_timed = every
                .iter()
                .any(|step| matches!(step.length, Length::Time { .. }));
            let all_timed =
                !context.items.is_empty() && plan_steps::planned_seconds(context.items).is_some();
            if all_timed {
                lost.insert(MOVING_TIME.to_owned());
                if line.planned_seconds.is_some() {
                    losses.insert(Loss::TimeFromSteps);
                }
            } else if let Some(seconds) = line.planned_seconds {
                fields.insert(MOVING_TIME.to_owned(), number(seconds.round()));
            }
            if any_timed {
                lost.insert(DISTANCE.to_owned());
                if line.planned_metres.is_some() {
                    losses.insert(Loss::DistanceBesideTimedSteps);
                }
            } else if let Some(metres) = line.planned_metres {
                fields.insert(DISTANCE.to_owned(), number(metres));
            }
        }
    }
    Mapped {
        entry: Entry {
            id: line.id.clone(),
            day: first,
            fields,
            cannot,
            only_in_veloq: line.only_in_veloq,
            lost,
        },
        external_id: external_id_of(&line.id),
        losses,
    }
}

/// A text field as the server answers it: absent and null read as empty.
fn text_field(body: &Value, key: &str) -> Value {
    Value::from(body.get(key).and_then(Value::as_str).unwrap_or_default())
}

/// Whether a received body holds parsed steps.
fn has_steps(body: &Value) -> bool {
    body.get("workout_doc")
        .and_then(|doc| doc.get("steps"))
        .and_then(Value::as_array)
        .is_some_and(|steps| !steps.is_empty())
}

/// The id as the store keys it: the server sends a number.
fn id_text(value: &Value) -> Option<String> {
    match value {
        Value::String(id) => Some(id.clone()).filter(|id| !id.is_empty()),
        Value::Number(id) => Some(id.to_string()),
        _ => None,
    }
}

/// A received body as the fields the exchange compares, read the way the
/// calendar reads it. `None` for a body with no id.
pub(crate) fn remote_of(body: &Value) -> Option<RemoteEvent> {
    let id = body.get("id").and_then(id_text)?;
    let mut fields = Fields::new();
    for key in [CATEGORY, START, END, TYPE, MOVING_TIME, DISTANCE] {
        if let Some(found) = body.get(key).filter(|found| !found.is_null()) {
            fields.insert(key.to_owned(), found.clone());
        }
    }
    fields.insert(
        FOR_WEEK.to_owned(),
        Value::Bool(body.get(FOR_WEEK).and_then(Value::as_bool).unwrap_or(false)),
    );
    fields.insert(NAME.to_owned(), text_field(body, NAME));
    let words = body
        .get(DESCRIPTION)
        .and_then(Value::as_str)
        .unwrap_or_default();
    fields.insert(DESCRIPTION.to_owned(), Value::from(words));

    let (kind, _) = category(body.get(CATEGORY).and_then(Value::as_str));
    let mut whole = BTreeSet::new();
    if divide(words).is_none() {
        whole.insert(DESCRIPTION.to_owned());
    }
    let mut worked_out = BTreeSet::new();
    if has_steps(body) {
        worked_out.insert(MOVING_TIME.to_owned());
        worked_out.insert(DISTANCE.to_owned());
    }
    Some(RemoteEvent {
        id,
        external_id: body
            .get(EXTERNAL_ID)
            .and_then(Value::as_str)
            .filter(|external| !external.is_empty())
            .map(str::to_owned),
        day: body
            .get(START)
            .and_then(Value::as_str)
            .and_then(|start| start.get(..10))
            .map(str::to_owned),
        fields,
        paired: paired_activity_id(body.get("paired_activity_id")).is_some(),
        locked: changes(body, kind).locked.is_some(),
        whole,
        worked_out,
        words_hash: Some(words_hash(words)),
    })
}

/// A description as the note before its steps and the steps.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub(crate) struct Divided {
    pub note: String,
    pub steps: String,
}

/// The note and the steps as one description, a blank line between.
pub(crate) fn join(note: &str, steps: &str) -> String {
    match (note.is_empty(), steps.is_empty()) {
        (_, true) => note.to_owned(),
        (true, false) => steps.to_owned(),
        (false, false) => format!("{note}\n\n{steps}"),
    }
}

/// A line the server reads as a step.
fn is_step(line: &str) -> bool {
    line.trim_start().starts_with("- ")
}

/// A repeat's count: `3x`, `3 x`, `3x Main set`.
fn is_repeat(line: &str) -> bool {
    let line = line.trim();
    let digits = line.bytes().take_while(u8::is_ascii_digit).count();
    if digits == 0 {
        return false;
    }
    let rest = line[digits..].trim_start();
    let mut chars = rest.chars();
    matches!(chars.next(), Some('x' | 'X')) && chars.next().is_none_or(char::is_whitespace)
}

fn opens_steps(line: &str) -> bool {
    is_step(line) || is_repeat(line)
}

/// A description divided into the note before its steps and the steps, when
/// joining the two again gives it back byte for byte. A heading is one line
/// just above a step with a blank line or nothing above it, and a heading
/// just above the first step belongs to the steps. Words anywhere among the
/// steps other than a heading leave it undivided, and so does a note not set
/// apart by a blank line.
pub(crate) fn divide(description: &str) -> Option<Divided> {
    let lines: Vec<&str> = description.split('\n').collect();
    let starts: Vec<usize> = lines
        .iter()
        .scan(0usize, |at, line| {
            let start = *at;
            *at += line.len() + 1;
            Some(start)
        })
        .collect();
    let Some(first) = lines.iter().position(|line| opens_steps(line)) else {
        return Some(Divided {
            note: description.to_owned(),
            steps: String::new(),
        });
    };
    let blank = |i: usize| lines[i].trim().is_empty();
    let headed = first > 0 && !blank(first - 1) && (first == 1 || blank(first - 2));
    let begin = if headed { first - 1 } else { first };
    let tail = &lines[begin..];
    let stray = tail.iter().enumerate().any(|(i, line)| {
        let heading = tail.get(i + 1).is_some_and(|next| opens_steps(next))
            && (i == 0 || tail[i - 1].trim().is_empty());
        !line.trim().is_empty() && !opens_steps(line) && !heading
    });
    if stray {
        return None;
    }
    let at = starts[begin];
    let before = &description[..at];
    let note = if before.is_empty() {
        ""
    } else {
        before.strip_suffix("\n\n")?
    };
    let divided = Divided {
        note: note.to_owned(),
        steps: description[at..].to_owned(),
    };
    (join(&divided.note, &divided.steps) == description).then_some(divided)
}

/// A pulled event's changes laid on the entry they belong to.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Pulled {
    pub line: WeekPlanLine,
    /// The steps the description now holds, for the caller to write as the
    /// line's own workout. `None` when the description was not pulled.
    pub steps: Option<String>,
}

/// A note as the athlete wrote it, the bullet `note_words` put in place of a
/// dash taken back out.
fn unnote_words(words: &str) -> String {
    words
        .split('\n')
        .map(|line| {
            let indent = line.len() - line.trim_start().len();
            match line[indent..].strip_prefix(&format!("{BULLET} ")) {
                Some(rest) => format!("{}- {rest}", &line[..indent]),
                None => line.to_owned(),
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// The Monday of the week a day is in.
fn monday_of(day: NaiveDate) -> String {
    let back = i64::from(day.weekday().num_days_from_monday());
    (day - Duration::days(back)).format("%Y-%m-%d").to_string()
}

/// The reverse of `event_of` for the fields a pull carries: each one laid on
/// `line`, and nothing else touched. A description that cannot be divided
/// into note and steps changes neither.
pub(crate) fn line_pulled(line: &WeekPlanLine, pulled: &Fields) -> Pulled {
    let mut next = line.clone();
    let mut steps = None;
    if let Some(name) = pulled.get(NAME).and_then(Value::as_str) {
        // The title `event_of` falls back to is not words the athlete wrote.
        let fallback = line.text.is_empty() && name == name_of(line);
        if !fallback {
            next.text = name.trim().to_owned();
        }
    }
    if let Some(sport) = pulled.get(TYPE).and_then(Value::as_str) {
        next.sport = sport.to_owned();
    }
    if let Some(start) = pulled.get(START).and_then(Value::as_str) {
        if let Some(day) = start.get(..10).and_then(parse_day) {
            let text = day.format("%Y-%m-%d").to_string();
            next.week = monday_of(day);
            if line.day.is_some() || line.kind != WeekPlanKind::Note {
                // A start moved with no end named keeps the line as many days long.
                let first = line.day.as_deref().and_then(parse_day);
                let last = line.end_day.as_deref().and_then(parse_day);
                if let (Some(first), Some(last)) = (first, last) {
                    next.end_day = Some((day + (last - first)).format("%Y-%m-%d").to_string());
                }
                next.day = Some(text);
            }
        }
        if let Some(time) = start.get(11..16).filter(|time| *time != "00:00") {
            next.starts_at = Some(time.to_owned());
        } else if matches!(line.kind, WeekPlanKind::Session | WeekPlanKind::Race) {
            next.starts_at = None;
        }
    }
    if let Some(end) = pulled.get(END) {
        next.end_day = end
            .as_str()
            .and_then(|end| end.get(..10))
            .and_then(parse_day)
            .map(|midnight| (midnight - Duration::days(1)).format("%Y-%m-%d").to_string());
    }
    if let Some(seconds) = pulled.get(MOVING_TIME) {
        next.planned_seconds = seconds.as_f64().filter(|s| *s > 0.0);
    }
    if let Some(metres) = pulled.get(DISTANCE) {
        next.planned_metres = metres.as_f64().filter(|m| *m > 0.0);
    }
    if let Some(words) = pulled.get(DESCRIPTION).and_then(Value::as_str) {
        if let Some(divided) = divide(words) {
            next.note = unnote_words(&divided.note);
            steps = Some(divided.steps);
        }
    }
    Pulled { line: next, steps }
}

/// The day part of a `start_date_local` moved by `days`, the rest as received.
fn shifted(form: &str, days: i64) -> Option<String> {
    let day = parse_day(form.get(..10)?)?;
    let moved = day.checked_add_signed(Duration::days(days))?;
    Some(format!("{}{}", moved.format("%Y-%m-%d"), &form[10..]))
}

fn with_time(form: &str, starts_at: &str) -> Option<String> {
    Some(format!("{}T{starts_at}:00", form.get(..10)?))
}

/// The fields a change of `field` to an event made elsewhere sends. Steps
/// send none, since they live inside the words.
pub(crate) fn stand_in_keys(field: StandInField) -> &'static [&'static str] {
    match field {
        StandInField::Day | StandInField::StartsAt => &[START, END],
        StandInField::Name => &[NAME],
        StandInField::Sport => &[TYPE],
        StandInField::Priority => &[CATEGORY],
        StandInField::PlannedSeconds => &[MOVING_TIME],
        StandInField::PlannedMetres => &[DISTANCE],
        StandInField::Words => &[DESCRIPTION],
        StandInField::Steps => &[],
    }
}

/// What a change to an event made elsewhere sends, as the exchange reads it:
/// only the fields the athlete changed, each beside what it was when
/// received. A move goes as start and end together, by the same days, in the
/// form `read` holds. The words go as the splice laid on `read`'s text, and
/// stay in Veloq when that text is not the one the splice was made on. Steps
/// replaced here are never sent, since they live inside the words.
pub(crate) fn stand_in_of(stand_in: &PlanStandIn, read: Option<&Value>) -> StandIn {
    let base = &stand_in.base;
    let mut changes = Fields::new();
    let mut before = Fields::new();
    let read_start = read
        .and_then(|body| body.get(START))
        .and_then(Value::as_str);
    let read_end = read.and_then(|body| body.get(END)).and_then(Value::as_str);
    let base_start = format!(
        "{}T{}:00",
        base.first_day,
        base.starts_at.as_deref().unwrap_or("00:00")
    );
    let moved_by = stand_in
        .day
        .as_deref()
        .and_then(parse_day)
        .zip(parse_day(&base.first_day))
        .map(|(to, from)| (to - from).num_days())
        .filter(|days| *days != 0);
    let mut words = None;
    for field in &stand_in.fields {
        match field {
            StandInField::Day | StandInField::StartsAt => {
                let Some(start) = read_start else { continue };
                let mut next = start.to_owned();
                if let Some(days) = moved_by {
                    next = shifted(&next, days).unwrap_or(next);
                    if let Some(end) = read_end.and_then(|end| shifted(end, days)) {
                        changes.insert(END.to_owned(), Value::from(end));
                        if let Some(end) = read_end {
                            before.insert(END.to_owned(), Value::from(end));
                        }
                    }
                }
                if let Some(time) = stand_in.starts_at.as_deref() {
                    next = with_time(&next, time).unwrap_or(next);
                }
                changes.insert(START.to_owned(), Value::from(next));
                before.insert(START.to_owned(), Value::from(base_start.clone()));
            }
            StandInField::Name => {
                changes.insert(
                    NAME.to_owned(),
                    Value::from(stand_in.name.clone().unwrap_or_default()),
                );
                before.insert(NAME.to_owned(), Value::from(base.name.clone()));
            }
            StandInField::Sport => {
                changes.insert(
                    TYPE.to_owned(),
                    Value::from(stand_in.sport.clone().unwrap_or_default()),
                );
                before.insert(TYPE.to_owned(), Value::from(base.sport.clone()));
            }
            StandInField::Priority => {
                if let Some(priority) = stand_in.priority {
                    changes.insert(
                        CATEGORY.to_owned(),
                        Value::from(category_of(WeekPlanKind::Race, Some(priority))),
                    );
                    before.insert(CATEGORY.to_owned(), Value::from(base.category.clone()));
                }
            }
            StandInField::PlannedSeconds => {
                changes.insert(
                    MOVING_TIME.to_owned(),
                    stand_in
                        .planned_seconds
                        .map_or(Value::Null, |s| number(s.round())),
                );
                before.insert(
                    MOVING_TIME.to_owned(),
                    base.planned_seconds
                        .map_or(Value::Null, |s| number(s.round())),
                );
            }
            StandInField::PlannedMetres => {
                changes.insert(
                    DISTANCE.to_owned(),
                    stand_in.planned_metres.map_or(Value::Null, number),
                );
                before.insert(
                    DISTANCE.to_owned(),
                    base.planned_metres.map_or(Value::Null, number),
                );
            }
            StandInField::Words => {
                let Some(splice) = &stand_in.words_edit else {
                    continue;
                };
                let held = read
                    .and_then(|body| body.get(DESCRIPTION))
                    .and_then(Value::as_str)
                    .unwrap_or_default();
                // A splice that does not fit stays null, and the hash check keeps it unsent.
                let text = spliced(held, splice).map_or(Value::Null, Value::from);
                changes.insert(DESCRIPTION.to_owned(), text);
                words = Some(Words {
                    field: DESCRIPTION.to_owned(),
                    made_on: splice.made_on.clone(),
                });
            }
            StandInField::Steps => {}
        }
    }
    StandIn {
        event_id: stand_in.event_id.clone(),
        changes,
        base: before,
        day: stand_in.day.clone(),
        words,
    }
}

/// What a patch of an event made elsewhere sends, re-checked against the
/// event just read: only the fields given, the words as the splice laid on
/// the text read, or left out when they stay in Veloq.
#[derive(Debug, Clone, PartialEq, Default)]
pub(crate) struct Patched {
    pub fields: Fields,
    /// The words were left out: the text read is not the one the splice was
    /// made on.
    pub words_stay: bool,
}

/// The fields a patch of an event made elsewhere sends. `changes` holds only
/// what the athlete changed. The words never go as given: they are `splice`
/// laid on the text `read` holds, or left out when the splice does not fit.
pub(crate) fn patch_of(changes: &Fields, splice: Option<&WordsSplice>, read: &Value) -> Patched {
    let mut fields: Fields = changes
        .iter()
        .filter(|(key, _)| key.as_str() != DESCRIPTION && !NEVER_SENT.contains(&key.as_str()))
        .map(|(key, sent)| (key.clone(), cleared(key, sent)))
        .collect();
    let mut words_stay = false;
    if changes.contains_key(DESCRIPTION) {
        let held = read
            .get(DESCRIPTION)
            .and_then(Value::as_str)
            .unwrap_or_default();
        match splice.and_then(|splice| spliced(held, splice)) {
            Some(text) => {
                fields.insert(DESCRIPTION.to_owned(), Value::from(text));
            }
            None => words_stay = true,
        }
    }
    Patched { fields, words_stay }
}

/// An emptied text field goes as an empty string, which clears it there.
fn cleared(key: &str, sent: &Value) -> Value {
    if sent.is_null() && [NAME, DESCRIPTION, TYPE].contains(&key) {
        Value::from("")
    } else {
        sent.clone()
    }
}

/// One event as the bulk call sends it: its fields, less any the server owns,
/// and its external id.
fn event_json(external_id: &str, fields: &BTreeMap<String, Value>) -> Value {
    let mut out = serde_json::Map::new();
    for (key, sent) in fields {
        if !NEVER_SENT.contains(&key.as_str()) && key != EXTERNAL_ID {
            out.insert(key.clone(), cleared(key, sent));
        }
    }
    out.insert(EXTERNAL_ID.to_owned(), Value::from(external_id));
    Value::Object(out)
}

/// The body of one bulk call: an array of events, each under its external id.
pub(crate) fn bulk_body(batch: &CalendarBatch) -> Value {
    Value::Array(
        batch
            .events()
            .iter()
            .map(|send| event_json(&send.external_id, &send.fields))
            .collect(),
    )
}

/// The body of a patch by id: only the fields given, less any the server owns.
pub(crate) fn patch_body(fields: &BTreeMap<String, Value>) -> Value {
    Value::Object(
        fields
            .iter()
            .filter(|(key, _)| !NEVER_SENT.contains(&key.as_str()) && key.as_str() != EXTERNAL_ID)
            .map(|(key, sent)| (key.clone(), cleared(key, sent)))
            .collect(),
    )
}

#[cfg(test)]
#[path = "tests/connector_pull.rs"]
mod connector_pull_tests;
