//! The wellness days a watch's own FIT files hold.
//!
//! Beside its rides, an account export keeps the files a watch writes about
//! the athlete's days: monitoring files with steps and the day's resting heart
//! rate, a file per night of sleep levels and its score, a file per night of
//! HRV, and weighings. They hold years more than the export's JSON, which is
//! why they are read. A file is told by its `file_id` type and only these
//! types are decoded, message by message from the raw tokens, with the scales
//! and field numbers of the FIT profile.
//!
//! A reading is kept with the UTC moment it names and is given its day only
//! once every file is read: a file that says how its local time differs from
//! UTC uses that, and one that does not takes the difference of the file
//! nearest in time that does, so a night's HRV lands on the morning it was
//! read, as the JSON dates it.

use crate::fit::file_type;
use crate::fit_raw::{Definition, Message, RawFit};
use chrono::{NaiveDate, Timelike};
use std::collections::BTreeMap;

/// The `file_id` types read: weight (9) and monitoring (32) as the FIT
/// profile names them, and the types a watch writes its nights of sleep (49)
/// and of HRV (68) under, which the profile leaves unnamed.
pub const WELLNESS_FILE_TYPES: [u8; 4] = [9, 32, 49, 68];

/// Seconds from the Unix epoch to the FIT epoch, 1989-12-31T00:00:00Z.
const FIT_EPOCH: i64 = 631_065_600;

/// The most a local clock stands from UTC, either way.
const MAX_OFFSET_SECS: i64 = 14 * 3_600;

/// Global message numbers, from the FIT profile.
mod mesg {
    pub const WEIGHT_SCALE: u16 = 30;
    pub const MONITORING: u16 = 55;
    pub const MONITORING_INFO: u16 = 103;
    pub const TIMESTAMP_CORRELATION: u16 = 162;
    pub const MONITORING_HR_DATA: u16 = 211;
    pub const SLEEP_LEVEL: u16 = 275;
    pub const SLEEP_ASSESSMENT: u16 = 346;
    pub const HRV_STATUS_SUMMARY: u16 = 370;
}

/// The field every message carries its UTC moment in.
const TIMESTAMP: u8 = 253;

/// `activity_type` values whose cycles are steps.
const RUNNING: u64 = 1;
const WALKING: u64 = 6;

/// `sleep_level` values that are sleep: light, deep and REM.
const ASLEEP: [u64; 3] = [2, 3, 4];

/// Whether `bytes` are a FIT file of a type that holds wellness. Reads the
/// header and the first message only.
pub fn is_wellness_fit(bytes: &[u8]) -> bool {
    file_type(bytes).is_some_and(|kind| WELLNESS_FILE_TYPES.contains(&kind))
}

/// What one reading says of its day.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Figure {
    /// The highest of a run of accumulated steps of one activity type, which
    /// a watch starts again each day.
    Steps {
        activity: u8,
        steps: u32,
    },
    RestingHr(f64),
    Sleep {
        secs: i64,
        score: Option<f64>,
    },
    Hrv(f64),
    Weight {
        kg: f64,
        body_fat: Option<f64>,
    },
}

/// A figure at the UTC moment it names, with the local offset its file gave.
#[derive(Debug, Clone, Copy)]
struct Reading {
    at: i64,
    offset: Option<i64>,
    figure: Figure,
}

/// One day as the FIT files give it.
#[derive(Debug, Clone, Default)]
pub(crate) struct FitDay {
    steps: BTreeMap<u8, u32>,
    pub resting_hr: Option<(i64, f64)>,
    /// Seconds asleep and the night's score.
    pub sleep: Option<(i64, (i64, Option<f64>))>,
    pub hrv: Option<(i64, f64)>,
    /// Kilograms and body fat percent.
    pub weight: Option<(i64, (f64, Option<f64>))>,
}

impl FitDay {
    /// The day's steps: each activity type's highest count, together.
    pub fn steps(&self) -> Option<u32> {
        let total = self
            .steps
            .values()
            .fold(0u32, |sum, steps| sum.saturating_add(*steps));
        (total > 0).then_some(total)
    }
}

/// Keep `value` where it is later than what `slot` holds.
fn latest<T>(slot: &mut Option<(i64, T)>, at: i64, value: T) {
    if slot.as_ref().is_none_or(|(held, _)| at >= *held) {
        *slot = Some((at, value));
    }
}

/// The FIT wellness readings of an export, by the moment they name.
#[derive(Debug, Clone, Default)]
pub(crate) struct FitWellness {
    readings: Vec<Reading>,
    /// Local offsets the files gave, by the UTC moment they were read at.
    offsets: BTreeMap<i64, i64>,
}

impl FitWellness {
    /// Read one FIT file's wellness. Returns whether it held any. A file of
    /// another type is not decoded.
    pub fn add(&mut self, bytes: &[u8]) -> bool {
        if !is_wellness_fit(bytes) {
            return false;
        }
        let file = decode(bytes);
        if let (Some(offset), Some(at)) = (file.offset, file.first_at) {
            self.offsets.insert(at, offset);
        }
        let held = !file.readings.is_empty();
        self.readings
            .extend(file.readings.into_iter().map(|(at, figure)| Reading {
                at,
                offset: file.offset,
                figure,
            }));
        held
    }

    /// The local offset of the file read nearest in time to `at`, or UTC when
    /// no file gave one.
    fn offset_near(&self, at: i64) -> i64 {
        let before = self.offsets.range(..=at).next_back();
        let after = self.offsets.range(at..).next();
        match (before, after) {
            (Some((b, ob)), Some((a, oa))) => {
                if at - b <= a - at {
                    *ob
                } else {
                    *oa
                }
            }
            (Some((_, o)), None) | (None, Some((_, o))) => *o,
            (None, None) => 0,
        }
    }

    /// Every reading given its local day.
    pub fn into_days(self) -> BTreeMap<NaiveDate, FitDay> {
        let mut days: BTreeMap<NaiveDate, FitDay> = BTreeMap::new();
        for reading in &self.readings {
            let offset = reading
                .offset
                .unwrap_or_else(|| self.offset_near(reading.at));
            let Some(local) = chrono::DateTime::from_timestamp(reading.at + offset, 0) else {
                continue;
            };
            // A count stamped at midnight is the total the day that ended reached.
            let date = match reading.figure {
                Figure::Steps { .. } if local.time().num_seconds_from_midnight() == 0 => {
                    local.date_naive().pred_opt()
                }
                _ => Some(local.date_naive()),
            };
            let Some(date) = date else {
                continue;
            };
            let day = days.entry(date).or_default();
            match reading.figure {
                Figure::Steps { activity, steps } => {
                    let held = day.steps.entry(activity).or_default();
                    *held = (*held).max(steps);
                }
                Figure::RestingHr(bpm) => latest(&mut day.resting_hr, reading.at, bpm),
                Figure::Sleep { secs, score } => latest(&mut day.sleep, reading.at, (secs, score)),
                Figure::Hrv(ms) => latest(&mut day.hrv, reading.at, ms),
                Figure::Weight { kg, body_fat } => {
                    latest(&mut day.weight, reading.at, (kg, body_fat))
                }
            }
        }
        days
    }
}

/// What one file holds: its readings at their UTC moments, its local offset
/// when it gives one, and its first moment.
#[derive(Debug, Default)]
struct Decoded {
    readings: Vec<(i64, Figure)>,
    offset: Option<i64>,
    first_at: Option<i64>,
}

/// One data message's fields, by number, as unsigned integers; a field
/// holding its type's invalid value is left out.
struct Fields(Vec<(u8, u64)>);

impl Fields {
    fn get(&self, number: u8) -> Option<u64> {
        self.0.iter().find(|(n, _)| *n == number).map(|(_, v)| *v)
    }
}

fn fields_of(definition: &Definition<'_>, body: &[u8]) -> Fields {
    let mut fields = Vec::with_capacity(definition.fields.len());
    let mut at = 0usize;
    for field in &definition.fields {
        let size = usize::from(field.size);
        let Some(raw) = body.get(at..at + size) else {
            break;
        };
        at += size;
        if !matches!(size, 1 | 2 | 4) {
            continue;
        }
        let mut bytes = [0u8; 8];
        if definition.big_endian {
            bytes[8 - size..].copy_from_slice(raw);
            bytes = u64::from_be_bytes(bytes).to_le_bytes();
        } else {
            bytes[..size].copy_from_slice(raw);
        }
        let value = u64::from_le_bytes(bytes);
        // The z types (uint8z, uint16z, uint32z) mark no value with zero, the
        // others with every bit set.
        let zero_invalid = matches!(field.base_type & 0x1F, 0x0A..=0x0C);
        let all_set = (1u64 << (8 * size)) - 1;
        let invalid = if zero_invalid {
            value == 0
        } else {
            value == all_set
        };
        if !invalid {
            fields.push((field.number, value));
        }
    }
    Fields(fields)
}

/// The wellness messages of a FIT file, read from its raw tokens.
fn decode(bytes: &[u8]) -> Decoded {
    let raw = RawFit::tokenise(bytes);
    let mut out = Decoded::default();
    let mut levels: Vec<(i64, u64)> = Vec::new();
    let mut score = None;
    let mut steps: Vec<(i64, u8, u32)> = Vec::new();
    for segment in &raw.segments {
        let mut slots: [Option<&Definition<'_>>; 16] = [None; 16];
        // The last full timestamp, in FIT seconds, which a compressed header
        // and a 16-bit timestamp count on from.
        let mut last: Option<u64> = None;
        for message in &segment.messages {
            let data = match message {
                Message::Definition(definition) => {
                    slots[usize::from(definition.local & 0x0F)] = Some(definition);
                    continue;
                }
                Message::Data(data) => data,
            };
            let Some(definition) = slots[usize::from(data.local & 0x0F)] else {
                continue;
            };
            let fields = fields_of(definition, data.body);
            let stamp = match (fields.get(TIMESTAMP), data.time_offset, last) {
                (Some(full), _, _) => Some(full),
                (None, Some(offset), Some(last)) => {
                    let offset = u64::from(offset);
                    Some((last & !0x1F) + offset + if offset < (last & 0x1F) { 0x20 } else { 0 })
                }
                (None, None, Some(last)) if definition.global == mesg::MONITORING => fields
                    .get(26)
                    .map(|t16| last + (t16.wrapping_sub(last) & 0xFFFF)),
                _ => None,
            };
            if stamp.is_some() {
                last = stamp;
            }
            // The public profile gives a sleep assessment no timestamp; the
            // night's moment comes from its levels.
            if definition.global == mesg::SLEEP_ASSESSMENT {
                score = fields
                    .get(6)
                    .filter(|s| (1..=100).contains(s))
                    .map(|s| s as f64);
                continue;
            }
            let Some(at) = stamp
                .and_then(|s| i64::try_from(s).ok())
                .map(|s| s + FIT_EPOCH)
            else {
                continue;
            };
            out.first_at = Some(out.first_at.map_or(at, |first| first.min(at)));
            match definition.global {
                mesg::MONITORING_INFO | mesg::TIMESTAMP_CORRELATION => {
                    let local_field = if definition.global == mesg::MONITORING_INFO {
                        0
                    } else {
                        3
                    };
                    if let Some(local) = fields.get(local_field) {
                        let offset = i64::try_from(local).unwrap_or(0) + FIT_EPOCH - at;
                        if offset.abs() <= MAX_OFFSET_SECS {
                            out.offset = Some(offset);
                        }
                    }
                }
                mesg::MONITORING => {
                    let activity = fields.get(5).or_else(|| fields.get(24).map(|t| t & 0x1F));
                    if let (Some(activity @ (RUNNING | WALKING)), Some(cycles)) =
                        (activity, fields.get(3))
                    {
                        steps.push((
                            at,
                            activity as u8,
                            u32::try_from(cycles).unwrap_or(u32::MAX),
                        ));
                    }
                }
                // Field 1 is the day's own resting heart rate; field 0 is the
                // average of the last seven days.
                mesg::MONITORING_HR_DATA => {
                    if let Some(bpm) = fields.get(1).filter(|bpm| *bpm > 0) {
                        out.readings.push((at, Figure::RestingHr(bpm as f64)));
                    }
                }
                mesg::SLEEP_LEVEL => {
                    if let Some(level) = fields.get(0) {
                        levels.push((at, level));
                    }
                }
                // `last_night_average` is the night's RMSSD, stored as ms × 128.
                mesg::HRV_STATUS_SUMMARY => {
                    if let Some(raw) = fields.get(1).filter(|v| *v > 0) {
                        out.readings.push((at, Figure::Hrv(raw as f64 / 128.0)));
                    }
                }
                // `weight` and `percent_fat` are stored × 100.
                mesg::WEIGHT_SCALE => {
                    if let Some(raw) = fields.get(0).filter(|v| *v > 0 && *v < 0xFFFE) {
                        let body_fat = fields.get(1).filter(|v| *v > 0).map(|v| v as f64 / 100.0);
                        out.readings.push((
                            at,
                            Figure::Weight {
                                kg: raw as f64 / 100.0,
                                body_fat,
                            },
                        ));
                    }
                }
                _ => {}
            }
        }
    }
    if let Some(night) = night_of(&mut levels, score) {
        out.readings.push(night);
    }
    out.readings.extend(step_runs(steps));
    out
}

/// A night's sleep from its levels: each level lasts until the next, and the
/// light, deep and REM spans together are the night, dated by its last level.
fn night_of(levels: &mut [(i64, u64)], score: Option<f64>) -> Option<(i64, Figure)> {
    levels.sort_by_key(|(at, _)| *at);
    let secs: i64 = levels
        .windows(2)
        .filter(|pair| ASLEEP.contains(&pair[0].1))
        .map(|pair| pair[1].0 - pair[0].0)
        .sum();
    let woke = levels.last()?.0;
    let max = crate::wellness::MAX_NIGHT_SECS as i64;
    (secs > 0 && secs <= max).then_some((woke, Figure::Sleep { secs, score }))
}

/// Accumulated steps cut into runs, one per activity type and day: a count
/// that falls is a new day's, so each run is its highest count, at its last
/// reading.
fn step_runs(mut steps: Vec<(i64, u8, u32)>) -> Vec<(i64, Figure)> {
    steps.sort_by_key(|(at, activity, _)| (*activity, *at));
    let mut runs = Vec::new();
    let mut run: Option<(i64, u8, u32)> = None;
    for (at, activity, count) in steps {
        match run {
            Some((_, held_activity, held)) if held_activity == activity && count >= held => {
                run = Some((at, activity, count));
            }
            _ => {
                if let Some((at, activity, steps)) = run.take() {
                    runs.push((at, Figure::Steps { activity, steps }));
                }
                run = Some((at, activity, count));
            }
        }
    }
    if let Some((at, activity, steps)) = run {
        runs.push((at, Figure::Steps { activity, steps }));
    }
    runs.retain(|(_, figure)| !matches!(figure, Figure::Steps { steps: 0, .. }));
    runs
}
