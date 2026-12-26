//! One workout file of any kind read to a `steps` body, with what the file said and the body
//! cannot hold. ZWO and MRC keep their targets as a percentage of FTP, ERG and the watts of a FIT
//! file stay watts: nothing is converted on the way in. A ramp keeps its start and its end. A file
//! is held to a size, a step count and a repeat count while it is read, so a small file cannot
//! expand without end, and one past a limit is refused with a reason.
//!
//! The XML and text formats have no standard to follow, so a file is read only as far as it is
//! understood: an element or a field this reader does not know is named as not carried.

use crate::fit::workout_steps::{StepsReadError, read_steps_fit};
use crate::persistence::plan_steps::{
    self, Cadence, Item, Length, MAX_REPEAT, Metric, PERCENT_FTP, Repeat, STEPS_VERSION, Step,
    StepKind, StepsBody, Target, WATTS,
};
use crate::strength::endurance_line::EnduranceSport;

/// The largest file read, in bytes.
pub(crate) const MAX_FILE_BYTES: usize = 512 * 1024;
/// The most elements, or data points, one file is read with.
const MAX_ELEMENTS: usize = 2_000;
const FILE_TYPE_WORKOUT: u8 = 5;

/// A thing in the file that the steps do not hold.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct NotCarried {
    /// `message` for text shown on screen, `field` for any element or field not known.
    pub kind: &'static str,
    pub detail: String,
}

fn message(text: &str) -> NotCarried {
    NotCarried {
        kind: "message",
        detail: text.to_owned(),
    }
}

fn field(name: &str) -> NotCarried {
    NotCarried {
        kind: "field",
        detail: name.to_owned(),
    }
}

/// A workout file read.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct WorkoutFile {
    /// `fit`, `zwo`, `mrc` or `erg`.
    pub format: &'static str,
    pub name: Option<String>,
    /// The sport the file states, `None` when it states none.
    pub sport: Option<EnduranceSport>,
    pub items: Vec<Item>,
    pub not_carried: Vec<NotCarried>,
}

impl WorkoutFile {
    /// The `steps` body to store.
    pub(crate) fn body(&self) -> Result<String, String> {
        serde_json::to_string(&StepsBody {
            v: STEPS_VERSION,
            items: self.items.clone(),
        })
        .map_err(|e| e.to_string())
    }
}

/// Why a file is not a workout to add.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Refusal {
    TooBig,
    /// More steps, points or passes than a workout holds.
    TooManySteps,
    /// A recorded activity, for the activity import.
    Activity,
    /// A strength or other workout this reader has no steps for.
    NotEndurance,
    BadRepeat,
    Unreadable(String),
}

impl Refusal {
    pub(crate) fn code(&self) -> &'static str {
        match self {
            Self::TooBig => "too_big",
            Self::TooManySteps => "too_many_steps",
            Self::Activity => "activity",
            Self::NotEndurance => "not_endurance",
            Self::BadRepeat => "bad_repeat",
            Self::Unreadable(_) => "unreadable",
        }
    }

    pub(crate) fn reason(&self) -> String {
        match self {
            Self::TooBig => format!("the file is over {} KB", MAX_FILE_BYTES / 1024),
            Self::TooManySteps => format!(
                "the workout has more than {} steps",
                plan_steps::MAX_LINES
            ),
            Self::Activity => "the file is a recorded activity".into(),
            Self::NotEndurance => "the file is not a run, ride or swim workout".into(),
            Self::BadRepeat => "a repeat has no steps, holds a repeat or runs too many times".into(),
            Self::Unreadable(why) => why.clone(),
        }
    }
}

fn unreadable(why: &str) -> Refusal {
    Refusal::Unreadable(why.to_owned())
}

/// Read `bytes`, named `filename`, as a workout. The format is the file's own: a FIT header, then
/// the extension.
pub(crate) fn read_workout_file(filename: &str, bytes: &[u8]) -> Result<WorkoutFile, Refusal> {
    if bytes.len() > MAX_FILE_BYTES {
        return Err(Refusal::TooBig);
    }
    let lower = filename.to_ascii_lowercase();
    let file = if bytes.get(8..12) == Some(b".FIT") {
        read_fit(bytes)?
    } else if lower.ends_with(".zwo") {
        read_zwo(bytes)?
    } else if lower.ends_with(".mrc") {
        read_course(bytes, "mrc", false)?
    } else if lower.ends_with(".erg") {
        read_course(bytes, "erg", true)?
    } else {
        return Err(unreadable("the file is not a FIT, ZWO, MRC or ERG workout"));
    };
    plan_steps::check(&StepsBody {
        v: STEPS_VERSION,
        items: file.items.clone(),
    })
    .map_err(|why| {
        if why.contains("at most") {
            Refusal::TooManySteps
        } else {
            Refusal::Unreadable(why)
        }
    })?;
    Ok(file)
}

fn read_fit(bytes: &[u8]) -> Result<WorkoutFile, Refusal> {
    match veloq_import::fit::file_type(bytes) {
        Some(veloq_import::fit::FILE_TYPE_ACTIVITY) => return Err(Refusal::Activity),
        Some(FILE_TYPE_WORKOUT) | None => {}
        Some(_) => return Err(unreadable("the FIT file is not a workout")),
    }
    let read = read_steps_fit(bytes).map_err(|e| match e {
        StepsReadError::Unreadable => unreadable("the FIT workout does not read"),
        StepsReadError::NotEndurance => Refusal::NotEndurance,
        StepsReadError::BadRepeat => Refusal::BadRepeat,
        StepsReadError::TooLong => Refusal::TooManySteps,
    })?;
    Ok(WorkoutFile {
        format: "fit",
        name: read.name,
        sport: Some(read.sport),
        items: read.items,
        not_carried: Vec::new(),
    })
}

// ---- ZWO ----

struct Tag {
    name: String,
    attrs: Vec<(String, String)>,
    closing: bool,
    /// The text after the tag, up to the next one.
    text: String,
}

fn unescape(raw: &str) -> String {
    raw.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&amp;", "&")
}

/// The tags of a document, in order. A doctype or entity declaration is refused, so nothing
/// expands, and the count is held while scanning.
fn scan(text: &str) -> Result<Vec<Tag>, Refusal> {
    let mut tags = Vec::new();
    let mut rest = text;
    while let Some(open) = rest.find('<') {
        rest = &rest[open + 1..];
        if rest.starts_with("!--") {
            let end = rest.find("-->").ok_or_else(|| unreadable("a comment never ends"))?;
            rest = &rest[end + 3..];
            continue;
        }
        if rest.starts_with('!') || rest.starts_with('?') {
            if rest.starts_with("!DOCTYPE") || rest.starts_with("!ENTITY") || rest.starts_with("![") {
                return Err(unreadable("the file declares a document type"));
            }
            let end = rest.find('>').ok_or_else(|| unreadable("a tag never ends"))?;
            rest = &rest[end + 1..];
            continue;
        }
        let end = rest.find('>').ok_or_else(|| unreadable("a tag never ends"))?;
        let inner = &rest[..end];
        rest = &rest[end + 1..];
        let after = rest.find('<').unwrap_or(rest.len());
        let following = unescape(rest[..after].trim());
        let closing = inner.starts_with('/');
        let inner = inner.trim_start_matches('/').trim_end_matches('/').trim();
        let name_end = inner.find(char::is_whitespace).unwrap_or(inner.len());
        let name = inner[..name_end].to_owned();
        if name.is_empty() {
            return Err(unreadable("a tag has no name"));
        }
        let mut attrs = Vec::new();
        let mut attr_text = inner[name_end..].trim();
        while !attr_text.is_empty() {
            let eq = attr_text.find('=').ok_or_else(|| unreadable("an attribute has no value"))?;
            let key = attr_text[..eq].trim().to_owned();
            let value_text = attr_text[eq + 1..].trim_start();
            let quote = value_text
                .chars()
                .next()
                .filter(|c| *c == '"' || *c == '\'')
                .ok_or_else(|| unreadable("an attribute value is not quoted"))?;
            let close = value_text[1..]
                .find(quote)
                .ok_or_else(|| unreadable("an attribute value never ends"))?;
            attrs.push((key, unescape(&value_text[1..1 + close])));
            attr_text = value_text[close + 2..].trim_start();
        }
        tags.push(Tag {
            name,
            attrs,
            closing,
            text: following,
        });
        if tags.len() > MAX_ELEMENTS {
            return Err(Refusal::TooManySteps);
        }
    }
    Ok(tags)
}

struct Attrs<'a> {
    tag: &'a Tag,
    used: Vec<&'static str>,
}

impl<'a> Attrs<'a> {
    fn new(tag: &'a Tag) -> Self {
        Self {
            tag,
            used: Vec::new(),
        }
    }

    fn get(&mut self, key: &'static str) -> Option<&'a str> {
        self.used.push(key);
        self.tag
            .attrs
            .iter()
            .find(|(k, _)| k == key)
            .map(|(_, v)| v.as_str())
    }

    fn number(&mut self, key: &'static str) -> Result<Option<f64>, Refusal> {
        match self.get(key) {
            None => Ok(None),
            Some(v) => v
                .trim()
                .parse::<f64>()
                .ok()
                .filter(|n| n.is_finite() && *n >= 0.0)
                .map(Some)
                .ok_or_else(|| unreadable(&format!("{key} is not a number"))),
        }
    }

    fn required(&mut self, key: &'static str) -> Result<f64, Refusal> {
        self.number(key)?
            .filter(|n| *n > 0.0)
            .ok_or_else(|| unreadable(&format!("{} needs {key}", self.tag.name)))
    }

    /// Every attribute the reader did not take.
    fn left(&self) -> impl Iterator<Item = &'a str> + '_ {
        self.tag
            .attrs
            .iter()
            .map(|(k, _)| k.as_str())
            .filter(|k| !self.used.contains(k))
    }
}

/// A figure written as a fraction of FTP, as a percentage to one place.
fn percent(fraction: f64) -> f64 {
    (fraction * 1_000.0).round() / 10.0
}

fn power(from: f64, to: f64) -> Option<Target> {
    (from > 0.0 && to > 0.0).then(|| Target {
        metric: Metric::Power,
        units: PERCENT_FTP.to_owned(),
        from: percent(from),
        to: percent(to),
    })
}

fn step(kind: StepKind, seconds: f64, target: Option<Target>, ramp: bool, cadence: Option<Cadence>) -> Step {
    Step {
        kind,
        length: if kind == StepKind::Open {
            Length::Press
        } else {
            Length::Time { seconds }
        },
        ramp: ramp && target.as_ref().is_some_and(|t| (t.from - t.to).abs() > f64::EPSILON),
        target,
        cadence,
        words: String::new(),
        received: None,
    }
}

fn cadence_of(attrs: &mut Attrs<'_>, key: &'static str) -> Result<Option<Cadence>, Refusal> {
    Ok(attrs.number(key)?.filter(|c| *c > 0.0).map(|c| Cadence { from: c, to: c }))
}

fn read_zwo(bytes: &[u8]) -> Result<WorkoutFile, Refusal> {
    let text = std::str::from_utf8(bytes).map_err(|_| unreadable("the file is not text"))?;
    let tags = scan(text.trim_start_matches('\u{feff}'))?;
    if tags.first().map(|t| t.name.as_str()) != Some("workout_file") {
        return Err(unreadable("the file is not a ZWO workout"));
    }
    let mut file = WorkoutFile {
        format: "zwo",
        name: None,
        sport: None,
        items: Vec::new(),
        not_carried: Vec::new(),
    };
    let mut in_workout = false;
    for tag in &tags {
        if tag.closing {
            if tag.name == "workout" {
                in_workout = false;
            }
            continue;
        }
        let mut attrs = Attrs::new(tag);
        match tag.name.as_str() {
            "workout_file" | "author" | "description" | "tags" | "tag" | "category"
            | "subcategory" => {}
            "name" => file.name = Some(tag.text.clone()).filter(|n| !n.is_empty()),
            "sport" | "sportType" => {
                file.sport = match tag.text.to_ascii_lowercase().as_str() {
                    "bike" | "cycling" => Some(EnduranceSport::Bike),
                    "run" | "running" => Some(EnduranceSport::Run),
                    "" => None,
                    other => {
                        file.not_carried.push(field(&format!("sport {other}")));
                        None
                    }
                };
            }
            "workout" => in_workout = true,
            "textevent" => {
                let said = attrs.get("message").unwrap_or_default().to_owned();
                attrs.get("timeoffset");
                file.not_carried.push(message(&said));
            }
            "Warmup" | "Cooldown" | "Ramp" if in_workout => {
                let kind = match tag.name.as_str() {
                    "Warmup" => StepKind::WarmUp,
                    "Cooldown" => StepKind::CoolDown,
                    _ => StepKind::Work,
                };
                let seconds = attrs.required("Duration")?;
                let low = attrs.number("PowerLow")?.unwrap_or(0.0);
                let high = attrs.number("PowerHigh")?.unwrap_or(0.0);
                let cadence = cadence_of(&mut attrs, "Cadence")?;
                file.items
                    .push(Item::Step(step(kind, seconds, power(low, high), true, cadence)));
            }
            "SteadyState" if in_workout => {
                let seconds = attrs.required("Duration")?;
                let level = attrs.number("Power")?.unwrap_or(0.0);
                let cadence = cadence_of(&mut attrs, "Cadence")?;
                file.items.push(Item::Step(step(
                    StepKind::Work,
                    seconds,
                    power(level, level),
                    false,
                    cadence,
                )));
            }
            "FreeRide" if in_workout => {
                let seconds = attrs.required("Duration")?;
                attrs.get("FlatRoad");
                file.items
                    .push(Item::Step(step(StepKind::Work, seconds, None, false, None)));
            }
            "IntervalsT" if in_workout => {
                let count = attrs.required("Repeat")?;
                if count.fract() != 0.0 || !(1.0..=f64::from(MAX_REPEAT)).contains(&count) {
                    return Err(Refusal::BadRepeat);
                }
                let on = attrs.required("OnDuration")?;
                let off = attrs.required("OffDuration")?;
                let on_power = attrs.number("OnPower")?.unwrap_or(0.0);
                let off_power = attrs.number("OffPower")?.unwrap_or(0.0);
                let on_cadence = cadence_of(&mut attrs, "Cadence")?;
                let off_cadence = cadence_of(&mut attrs, "CadenceResting")?;
                let steps = vec![
                    step(StepKind::Work, on, power(on_power, on_power), false, on_cadence),
                    step(
                        StepKind::Recover,
                        off,
                        power(off_power, off_power),
                        false,
                        off_cadence,
                    ),
                ];
                if count < 2.0 {
                    file.items.extend(steps.into_iter().map(Item::Step));
                } else {
                    file.items.push(Item::Repeat(Repeat {
                        count: count as u32,
                        steps,
                    }));
                }
            }
            other => {
                file.not_carried.push(field(other));
                continue;
            }
        }
        attrs.get("show_avg");
        let unknown: Vec<String> = attrs.left().map(|k| format!("{}.{k}", tag.name)).collect();
        file.not_carried.extend(unknown.iter().map(|k| field(k)));
    }
    if file.items.is_empty() {
        return Err(unreadable("the workout has no steps"));
    }
    Ok(file)
}

// ---- MRC and ERG ----

/// A course file: a header, then minute and level points between which the level holds or
/// ramps. `watts` is the units its extension implies, which its header may change.
fn read_course(bytes: &[u8], format: &'static str, mut watts: bool) -> Result<WorkoutFile, Refusal> {
    let text = std::str::from_utf8(bytes).map_err(|_| unreadable("the file is not text"))?;
    let mut file = WorkoutFile {
        format,
        name: None,
        sport: None,
        items: Vec::new(),
        not_carried: Vec::new(),
    };
    let mut section = String::new();
    let mut description = None;
    let mut points: Vec<(f64, f64)> = Vec::new();
    for raw in text.trim_start_matches('\u{feff}').lines() {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        if let Some(name) = line.strip_prefix('[').and_then(|l| l.strip_suffix(']')) {
            section = name.trim().to_ascii_uppercase();
            continue;
        }
        match section.as_str() {
            "COURSE HEADER" => {
                let upper = line.to_ascii_uppercase();
                if upper == "MINUTES PERCENT" {
                    watts = false;
                } else if upper == "MINUTES WATTS" {
                    watts = true;
                } else if let Some((key, value)) = line.split_once('=') {
                    let value = value.trim();
                    match key.trim().to_ascii_uppercase().as_str() {
                        "FILE NAME" => file.name = Some(value.to_owned()).filter(|n| !n.is_empty()),
                        "DESCRIPTION" => description = Some(value.to_owned()).filter(|n| !n.is_empty()),
                        "VERSION" | "UNITS" | "DATA TYPE" => {}
                        other => file.not_carried.push(field(other)),
                    }
                } else {
                    file.not_carried.push(field(line));
                }
            }
            "COURSE DATA" => {
                let mut parts = line.split_whitespace();
                let (Some(t), Some(p), None) = (parts.next(), parts.next(), parts.next()) else {
                    return Err(unreadable("a data line is not a minute and a level"));
                };
                let t: f64 = t.parse().map_err(|_| unreadable("a minute is not a number"))?;
                let p: f64 = p.parse().map_err(|_| unreadable("a level is not a number"))?;
                if !(t.is_finite() && p.is_finite() && t >= 0.0 && p >= 0.0) {
                    return Err(unreadable("a data line is out of range"));
                }
                if points.last().is_some_and(|(last, _)| t < *last) {
                    return Err(unreadable("the minutes run backwards"));
                }
                points.push((t, p));
                if points.len() > MAX_ELEMENTS {
                    return Err(Refusal::TooManySteps);
                }
            }
            "COURSE TEXT" => {
                // Ticks, a message and how long it shows, split on tabs.
                let said = line.split('\t').nth(1).unwrap_or(line).trim();
                file.not_carried.push(message(said));
            }
            "" => {}
            other => file.not_carried.push(field(other)),
        }
    }
    if file.name.is_none() {
        file.name = description;
    }
    let units = if watts { WATTS } else { PERCENT_FTP };
    for pair in points.windows(2) {
        let ((t0, p0), (t1, p1)) = (pair[0], pair[1]);
        let seconds = ((t1 - t0) * 6_000.0).round() / 100.0;
        // A jump in level at one minute is the next step's start, not a step.
        if seconds <= 0.0 {
            continue;
        }
        let target = (p0 > 0.0 && p1 > 0.0).then(|| Target {
            metric: Metric::Power,
            units: units.to_owned(),
            from: p0,
            to: p1,
        });
        file.items
            .push(Item::Step(step(StepKind::Work, seconds, target, true, None)));
    }
    if file.items.is_empty() {
        return Err(unreadable("the workout has no steps"));
    }
    Ok(file)
}
