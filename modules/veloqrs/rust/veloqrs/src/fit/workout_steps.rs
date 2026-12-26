//! A run, bike or swim workout of steps as a FIT workout file, both ways. The file names the
//! sport, holds one `workout_step` per step with a repeat step after the steps it repeats, and
//! gives each target in the form the format has a field for: watts, beats per minute, a speed or
//! a zone. A target the format cannot hold is left out and named in the answer, never guessed.
//!
//! Read: the repeat steps are folded back into one level of repeats, so a file written here reads
//! back as the same steps, less what the writer named as lost. A pace comes back in seconds per
//! kilometre, and a percentage of a threshold comes back as the figure it was converted to.

use fitparser::profile::MesgNum;

use crate::fit::workout::{Fields, code, fields, number, string_field, text};
use crate::fit::write::{
    BASE_ENUM, BASE_STRING, BASE_UINT16, BASE_UINT32, FILE_TYPE_WORKOUT, FIT_EPOCH_UNIX,
    INVALID_UINT32, MESG_WORKOUT, MESG_WORKOUT_STEP, definition, file_id, wrap,
};
use crate::persistence::plan_steps::{
    self, BPM, Cadence, HR_ZONE, Item, Length, MAX_REPEAT, MAX_WORDS_CHARS, Metric,
    PERCENT_FTP, PERCENT_LTHR, PERCENT_MAX_HR, POWER_ZONE, Repeat, SECS_PER_100M, SECS_PER_KM,
    SECS_PER_MILE, STEPS_VERSION, Step, StepKind, StepsBody, Target, Thresholds, WATTS,
};
use crate::strength::endurance_line::EnduranceSport;

const DURATION_TIME: u8 = 0;
const DURATION_DISTANCE: u8 = 1;
const DURATION_OPEN: u8 = 5;
const DURATION_REPEAT: u8 = 6;
const INTENSITY_ACTIVE: u8 = 0;
const INTENSITY_REST: u8 = 1;
const INTENSITY_WARM_UP: u8 = 2;
const INTENSITY_COOL_DOWN: u8 = 3;
const INTENSITY_RECOVERY: u8 = 4;
const INTENSITY_INTERVAL: u8 = 5;
const INTENSITY_OTHER: u8 = 6;
const TARGET_SPEED: u8 = 0;
const TARGET_HEART_RATE: u8 = 1;
const TARGET_OPEN: u8 = 2;
const TARGET_CADENCE: u8 = 3;
const TARGET_POWER: u8 = 4;
const SPORT_RUNNING: u8 = 1;
const SPORT_CYCLING: u8 = 2;
const SPORT_SWIMMING: u8 = 5;
/// A power figure above this is watts plus it, and one at or below is a percentage of FTP.
const POWER_WATTS_OFFSET: u32 = 1_000;
/// A heart rate figure above this is beats per minute plus it, and one at or below is a
/// percentage of the max.
const HR_BPM_OFFSET: u32 = 100;
/// Bytes a step's notes field holds.
const NOTES_BYTES: usize = 50;
/// Bytes the workout's name is cut to.
const NAME_BYTES: usize = 64;
/// The most step messages one file is read with.
const MAX_STEP_MESSAGES: usize = 1_000;
const METRES_PER_MILE: f64 = 1_609.344;

/// What a file could not hold of the workout.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum LostKind {
    /// The target ran from one figure to another, and the file holds its range.
    Ramp,
    /// A target relative to a threshold with none stored, so it is left out.
    NoThreshold(String),
    /// The target's measure has no field in the file.
    Target(String),
    /// A zone range, of which the file holds the first zone.
    ZoneRange,
    /// The words were past the field and are cut on a character.
    Words,
}

/// One thing lost, and the step (as numbered in the file) it was lost from.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Lost {
    pub step: usize,
    pub kind: LostKind,
}

/// A workout file and what it could not hold.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct StepsFile {
    pub bytes: Vec<u8>,
    pub lost: Vec<Lost>,
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) enum StepsFitError {
    /// The steps are not a workout this build writes.
    Invalid(String),
}

/// What reading a workout file gave.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct ReadSteps {
    pub name: Option<String>,
    pub sport: EnduranceSport,
    pub items: Vec<Item>,
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) enum StepsReadError {
    Unreadable,
    /// The file is a workout of another sport, a strength one included.
    NotEndurance,
    /// A repeat with no steps, inside a repeat, or past what a workout holds.
    BadRepeat,
    TooLong,
}

/// A target as the file holds it.
struct Wire {
    kind: u8,
    value: u32,
    low: u32,
    high: u32,
}

impl Wire {
    fn range(kind: u8, low: f64, high: f64, offset: u32) -> Self {
        let (low, high) = (low.min(high), low.max(high));
        Self {
            kind,
            value: INVALID_UINT32,
            low: whole(low) + offset,
            high: whole(high) + offset,
        }
    }

    fn zone(kind: u8, zone: f64) -> Self {
        Self {
            kind,
            value: whole(zone).max(1),
            low: INVALID_UINT32,
            high: INVALID_UINT32,
        }
    }

    fn open() -> Self {
        Self {
            kind: TARGET_OPEN,
            value: INVALID_UINT32,
            low: INVALID_UINT32,
            high: INVALID_UINT32,
        }
    }
}

fn whole(value: f64) -> u32 {
    value.round().clamp(0.0, 60_000.0) as u32
}

fn cut_words(words: &str, bytes: usize) -> (&str, bool) {
    if words.len() <= bytes {
        return (words, false);
    }
    let mut end = bytes;
    while !words.is_char_boundary(end) {
        end -= 1;
    }
    (&words[..end], true)
}

/// Metres per second of a pace written as seconds over a distance, `None` for a pace of nothing.
fn speed_of(units: &str, secs: f64) -> Option<f64> {
    let metres = match units {
        SECS_PER_KM => 1_000.0,
        SECS_PER_MILE => METRES_PER_MILE,
        SECS_PER_100M => 100.0,
        _ => return None,
    };
    (secs > 0.0).then(|| metres / secs)
}

/// The target as the file holds it, or what stopped that.
fn wire_of(target: &Target, by: Thresholds) -> Result<Wire, LostKind> {
    let (from, to) = (target.from, target.to);
    let lost_without = || LostKind::NoThreshold(target.units.clone());
    match (target.metric, target.units.as_str()) {
        (Metric::Power, WATTS) => Ok(Wire::range(TARGET_POWER, from, to, POWER_WATTS_OFFSET)),
        (Metric::Power, PERCENT_FTP) => {
            let ftp = by.ftp.ok_or_else(lost_without)?;
            Ok(Wire::range(
                TARGET_POWER,
                from * ftp / 100.0,
                to * ftp / 100.0,
                POWER_WATTS_OFFSET,
            ))
        }
        (Metric::Power, POWER_ZONE) => Ok(Wire::zone(TARGET_POWER, from)),
        (Metric::HeartRate, BPM) => Ok(Wire::range(TARGET_HEART_RATE, from, to, HR_BPM_OFFSET)),
        (Metric::HeartRate, PERCENT_MAX_HR) => {
            Ok(Wire::range(TARGET_HEART_RATE, from, to, 0))
        }
        (Metric::HeartRate, PERCENT_LTHR) => {
            let lthr = by.lthr.ok_or_else(lost_without)?;
            Ok(Wire::range(
                TARGET_HEART_RATE,
                from * lthr / 100.0,
                to * lthr / 100.0,
                HR_BPM_OFFSET,
            ))
        }
        (Metric::HeartRate, HR_ZONE) => Ok(Wire::zone(TARGET_HEART_RATE, from)),
        (Metric::Pace, units) => {
            let (a, b) = speed_of(units, from)
                .zip(speed_of(units, to))
                .ok_or_else(|| LostKind::Target(target.units.clone()))?;
            // Speed goes in thousandths of a metre per second.
            let (low, high) = (a.min(b) * 1_000.0, a.max(b) * 1_000.0);
            Ok(Wire {
                kind: TARGET_SPEED,
                value: INVALID_UINT32,
                low: low.round() as u32,
                high: high.round() as u32,
            })
        }
        _ => Err(LostKind::Target(target.units.clone())),
    }
}

/// One step message, the step's index in the file and what it holds.
struct Message {
    duration: u8,
    duration_value: u32,
    target: Wire,
    intensity: u8,
    notes: String,
    secondary: Option<Wire>,
}

fn intensity_of(kind: StepKind) -> u8 {
    match kind {
        StepKind::WarmUp => INTENSITY_WARM_UP,
        StepKind::Work => INTENSITY_ACTIVE,
        StepKind::Recover => INTENSITY_REST,
        StepKind::CoolDown => INTENSITY_COOL_DOWN,
        StepKind::Open => INTENSITY_OTHER,
    }
}

fn message_of(step: &Step, index: usize, by: Thresholds, lost: &mut Vec<Lost>) -> Message {
    let (duration, duration_value) = match step.length {
        Length::Time { seconds } => (DURATION_TIME, whole_u32(seconds * 1_000.0)),
        Length::Distance { metres } => (DURATION_DISTANCE, whole_u32(metres * 100.0)),
        Length::Press => (DURATION_OPEN, INVALID_UINT32),
    };
    let mut target = Wire::open();
    if let Some(wanted) = &step.target {
        match wire_of(wanted, by) {
            Ok(wire) => {
                let zoned = wanted.units == POWER_ZONE || wanted.units == HR_ZONE;
                if zoned && (wanted.from.round() - wanted.to.round()).abs() > f64::EPSILON {
                    lost.push(Lost {
                        step: index,
                        kind: LostKind::ZoneRange,
                    });
                }
                if step.ramp {
                    lost.push(Lost {
                        step: index,
                        kind: LostKind::Ramp,
                    });
                }
                target = wire;
            }
            Err(kind) => lost.push(Lost { step: index, kind }),
        }
    }
    let mut secondary = None;
    if let Some(Cadence { from, to }) = step.cadence {
        let wire = Wire::range(TARGET_CADENCE, from, to, 0);
        if target.kind == TARGET_OPEN {
            target = wire;
        } else {
            secondary = Some(wire);
        }
    }
    let (words, cut) = cut_words(&step.words, NOTES_BYTES);
    if cut {
        lost.push(Lost {
            step: index,
            kind: LostKind::Words,
        });
    }
    Message {
        duration,
        duration_value,
        target,
        intensity: intensity_of(step.kind),
        notes: words.to_owned(),
        secondary,
    }
}

fn whole_u32(value: f64) -> u32 {
    value.round().clamp(1.0, f64::from(u32::MAX - 1)) as u32
}

/// The messages of a body in file order, a repeat's steps then the repeat step.
fn messages_of(items: &[Item], by: Thresholds, lost: &mut Vec<Lost>) -> Vec<Message> {
    let mut out: Vec<Message> = Vec::new();
    for item in items {
        match item {
            Item::Step(step) => {
                let index = out.len();
                out.push(message_of(step, index, by, lost));
            }
            Item::Repeat(repeat) => {
                let from = out.len();
                for step in &repeat.steps {
                    let index = out.len();
                    out.push(message_of(step, index, by, lost));
                }
                out.push(Message {
                    duration: DURATION_REPEAT,
                    duration_value: from as u32,
                    target: Wire {
                        kind: TARGET_OPEN,
                        value: repeat.count,
                        low: INVALID_UINT32,
                        high: INVALID_UINT32,
                    },
                    intensity: INTENSITY_ACTIVE,
                    notes: String::new(),
                    secondary: None,
                });
            }
        }
    }
    out
}

fn sport_code(sport: EnduranceSport) -> u8 {
    match sport {
        EnduranceSport::Run => SPORT_RUNNING,
        EnduranceSport::Bike => SPORT_CYCLING,
        EnduranceSport::Swim => SPORT_SWIMMING,
    }
}

/// The FIT workout file for a workout of steps in `sport`, its relative targets converted by `by`.
pub(crate) fn steps_to_fit(
    name: Option<&str>,
    sport: EnduranceSport,
    items: &[Item],
    by: Thresholds,
    created_at: i64,
) -> Result<StepsFile, StepsFitError> {
    plan_steps::check(&StepsBody {
        v: STEPS_VERSION,
        items: items.to_vec(),
    })
    .map_err(StepsFitError::Invalid)?;
    let mut lost = Vec::new();
    let messages = messages_of(items, by, &mut lost);
    let created = (created_at - FIT_EPOCH_UNIX).clamp(0, i64::from(u32::MAX - 1)) as u32;
    let mut data = Vec::new();
    file_id(&mut data, FILE_TYPE_WORKOUT, created);

    let (title, _) = cut_words(name.unwrap_or("Workout"), NAME_BYTES);
    definition(
        &mut data,
        1,
        MESG_WORKOUT,
        &[
            (4, 1, BASE_ENUM),
            (11, 1, BASE_ENUM),
            (6, 2, BASE_UINT16),
            (8, (title.len() + 1) as u8, BASE_STRING),
        ],
    );
    data.push(1);
    data.push(sport_code(sport));
    data.push(0);
    data.extend_from_slice(&(messages.len().min(usize::from(u16::MAX - 1)) as u16).to_le_bytes());
    string_field(&mut data, title);

    let note_len = messages.iter().map(|m| m.notes.len()).max().unwrap_or(0);
    definition(
        &mut data,
        2,
        MESG_WORKOUT_STEP,
        &[
            (254, 2, BASE_UINT16),
            (1, 1, BASE_ENUM),
            (2, 4, BASE_UINT32),
            (3, 1, BASE_ENUM),
            (4, 4, BASE_UINT32),
            (5, 4, BASE_UINT32),
            (6, 4, BASE_UINT32),
            (7, 1, BASE_ENUM),
            (8, (note_len + 1) as u8, BASE_STRING),
            (19, 1, BASE_ENUM),
            (20, 4, BASE_UINT32),
            (21, 4, BASE_UINT32),
            (22, 4, BASE_UINT32),
        ],
    );
    let none = Wire::open();
    for (index, message) in messages.iter().enumerate() {
        data.push(2);
        data.extend_from_slice(&(index.min(usize::from(u16::MAX - 1)) as u16).to_le_bytes());
        data.push(message.duration);
        data.extend_from_slice(&message.duration_value.to_le_bytes());
        data.push(message.target.kind);
        data.extend_from_slice(&message.target.value.to_le_bytes());
        data.extend_from_slice(&message.target.low.to_le_bytes());
        data.extend_from_slice(&message.target.high.to_le_bytes());
        data.push(message.intensity);
        let mut notes = message.notes.as_bytes().to_vec();
        notes.resize(note_len, 0);
        data.extend_from_slice(&notes);
        data.push(0);
        let second = message.secondary.as_ref().unwrap_or(&none);
        data.push(second.kind);
        data.extend_from_slice(&second.value.to_le_bytes());
        data.extend_from_slice(&second.low.to_le_bytes());
        data.extend_from_slice(&second.high.to_le_bytes());
    }
    Ok(StepsFile {
        bytes: wrap(data),
        lost,
    })
}

fn positive(value: Option<f64>) -> Option<f64> {
    value.filter(|v| v.is_finite() && *v > 0.0)
}

/// A target read from a step message, from its own fields.
fn target_read(found: &Fields<'_>, kind: u8) -> Option<Target> {
    let (low_name, high_name, zone_name) = match kind {
        TARGET_POWER => ("custom_target_power_low", "custom_target_power_high", "target_power_zone"),
        TARGET_HEART_RATE => (
            "custom_target_heart_rate_low",
            "custom_target_heart_rate_high",
            "target_hr_zone",
        ),
        TARGET_SPEED => ("custom_target_speed_low", "custom_target_speed_high", ""),
        _ => return None,
    };
    let low = positive(number(found, &[low_name]));
    let high = positive(number(found, &[high_name]));
    let (Some(low), Some(high)) = (low, high) else {
        let zone = positive(number(found, &[zone_name]))?;
        return match kind {
            TARGET_POWER => Some(target(Metric::Power, POWER_ZONE, zone, zone)),
            TARGET_HEART_RATE => Some(target(Metric::HeartRate, HR_ZONE, zone, zone)),
            _ => None,
        };
    };
    match kind {
        TARGET_POWER => {
            let watts = low > f64::from(POWER_WATTS_OFFSET);
            let take = |v: f64| if watts { v - f64::from(POWER_WATTS_OFFSET) } else { v };
            let (from, to) = (positive(Some(take(low)))?, positive(Some(take(high)))?);
            Some(target(
                Metric::Power,
                if watts { WATTS } else { PERCENT_FTP },
                from,
                to,
            ))
        }
        TARGET_HEART_RATE => {
            let bpm = low > f64::from(HR_BPM_OFFSET);
            let take = |v: f64| if bpm { v - f64::from(HR_BPM_OFFSET) } else { v };
            let (from, to) = (positive(Some(take(low)))?, positive(Some(take(high)))?);
            Some(target(
                Metric::HeartRate,
                if bpm { BPM } else { PERCENT_MAX_HR },
                from,
                to,
            ))
        }
        // The decoder gives metres per second; the faster end is the shorter pace.
        _ => Some(target(
            Metric::Pace,
            SECS_PER_KM,
            (1_000.0 / high).round(),
            (1_000.0 / low).round(),
        )),
    }
    .filter(|t| t.from > 0.0 && t.to > 0.0)
}

fn target(metric: Metric, units: &str, from: f64, to: f64) -> Target {
    Target {
        metric,
        units: units.to_owned(),
        from,
        to,
    }
}

fn cadence_read(found: &Fields<'_>, low: &[&str], high: &[&str]) -> Option<Cadence> {
    let (from, to) = (positive(number(found, low))?, positive(number(found, high))?);
    Some(Cadence {
        from: from.min(to),
        to: from.max(to),
    })
}

fn kind_read(intensity: Option<u8>) -> StepKind {
    match intensity {
        Some(INTENSITY_WARM_UP) => StepKind::WarmUp,
        Some(INTENSITY_COOL_DOWN) => StepKind::CoolDown,
        Some(INTENSITY_REST | INTENSITY_RECOVERY) => StepKind::Recover,
        Some(INTENSITY_ACTIVE | INTENSITY_INTERVAL) | None => StepKind::Work,
        Some(_) => StepKind::Open,
    }
}

/// One step message read: a step, or a repeat of the step at `from`.
enum Read {
    Step(Step),
    Repeat { from: usize, count: u32 },
}

fn read_message(found: &Fields<'_>) -> Result<Read, StepsReadError> {
    let duration = code::<u8>(found, "duration_type");
    if duration == Some(DURATION_REPEAT) {
        let from = number(found, &["duration_step", "duration_value"])
            .ok_or(StepsReadError::BadRepeat)?;
        let count = number(found, &["repeat_steps", "target_value"]).unwrap_or(1.0);
        if !(from >= 0.0 && count >= 1.0 && count <= f64::from(MAX_REPEAT)) {
            return Err(StepsReadError::BadRepeat);
        }
        return Ok(Read::Repeat {
            from: from as usize,
            count: count as u32,
        });
    }
    let length = match duration {
        Some(DURATION_TIME) => positive(number(found, &["duration_time"]))
            .map(|seconds| Length::Time { seconds })
            .ok_or(StepsReadError::Unreadable)?,
        Some(DURATION_DISTANCE) => positive(number(found, &["duration_distance"]))
            .map(|metres| Length::Distance { metres })
            .ok_or(StepsReadError::Unreadable)?,
        // A duration this reader has no step for is followed as "until I press".
        _ => Length::Press,
    };
    let target_kind = code::<u8>(found, "target_type");
    let primary = target_kind.and_then(|kind| target_read(found, kind));
    let mut cadence = None;
    if target_kind == Some(TARGET_CADENCE) {
        cadence = cadence_read(
            found,
            &["custom_target_cadence_low"],
            &["custom_target_cadence_high"],
        );
    }
    if code::<u8>(found, "secondary_target_type") == Some(TARGET_CADENCE) {
        cadence = cadence.or_else(|| {
            cadence_read(
                found,
                &["secondary_custom_target_cadence_low"],
                &["secondary_custom_target_cadence_high"],
            )
        });
    }
    let words = text(found, "notes")
        .or_else(|| text(found, "wkt_step_name"))
        .map(|w| w.chars().take(MAX_WORDS_CHARS).collect())
        .unwrap_or_default();
    Ok(Read::Step(Step {
        kind: kind_read(code::<u8>(found, "intensity")),
        length,
        target: primary,
        ramp: false,
        cadence,
        words,
        received: None,
    }))
}

/// The steps a FIT workout file holds, for a run, a ride or a swim.
pub(crate) fn read_steps_fit(data: &[u8]) -> Result<ReadSteps, StepsReadError> {
    let mut name = None;
    let mut sport = None;
    let mut reads: Vec<(usize, Result<Read, StepsReadError>)> = Vec::new();
    let mut too_long = false;
    veloq_import::fit::for_each_record(data, |record| {
        let found = fields(record);
        match record.kind() {
            MesgNum::Workout => {
                name = text(&found, "wkt_name");
                sport = match code::<u8>(&found, "sport") {
                    Some(SPORT_RUNNING) => Some(EnduranceSport::Run),
                    Some(SPORT_CYCLING) => Some(EnduranceSport::Bike),
                    Some(SPORT_SWIMMING) => Some(EnduranceSport::Swim),
                    _ => None,
                };
            }
            MesgNum::WorkoutStep => {
                if reads.len() >= MAX_STEP_MESSAGES {
                    too_long = true;
                    return Err(veloq_import::fit::FitParseError::Empty);
                }
                let index = code::<u16>(&found, "message_index").map_or(reads.len(), usize::from);
                reads.push((index, read_message(&found)));
            }
            _ => {}
        }
        Ok(())
    })
    .map_err(|_| {
        if too_long {
            StepsReadError::TooLong
        } else {
            StepsReadError::Unreadable
        }
    })?;
    let sport = sport.ok_or(StepsReadError::NotEndurance)?;

    let mut items: Vec<Item> = Vec::new();
    // Where each message's step sits in `items`, by the index the file gave it.
    let mut placed: Vec<(usize, usize)> = Vec::new();
    for (index, read) in reads {
        match read? {
            Read::Step(step) => {
                placed.push((index, items.len()));
                items.push(Item::Step(step));
            }
            Read::Repeat { from, count } => {
                let at = placed
                    .iter()
                    .find(|(i, _)| *i == from)
                    .map(|(_, at)| *at)
                    .ok_or(StepsReadError::BadRepeat)?;
                placed.retain(|(_, p)| *p < at);
                let mut steps = Vec::new();
                for item in items.split_off(at) {
                    match item {
                        Item::Step(step) => steps.push(step),
                        Item::Repeat(_) => return Err(StepsReadError::BadRepeat),
                    }
                }
                // One pass is the steps as they are.
                if count < 2 {
                    for step in steps {
                        placed.push((usize::MAX, items.len()));
                        items.push(Item::Step(step));
                    }
                } else {
                    items.push(Item::Repeat(Repeat { count, steps }));
                }
            }
        }
    }
    plan_steps::check(&StepsBody {
        v: STEPS_VERSION,
        items: items.clone(),
    })
    .map_err(|_| StepsReadError::Unreadable)?;
    Ok(ReadSteps { name, sport, items })
}
