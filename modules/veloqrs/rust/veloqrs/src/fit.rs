//! FIT file parser: strength training exercise sets, a pool swim's lengths and
//! the recorded track.
//!
//! Uses the `fitparser` crate to parse FIT files, extracting `set` messages
//! (MesgNum::Set) and `length` messages (MesgNum::Length). Also provides
//! exercise and swim stroke name tables and the muscle group lookup.
//!
//! Exercise category IDs and set_type values follow the Garmin FIT SDK
//! Profile (v21.133). See FIT SDK Profile.xlsx → Types → ExerciseCategory
//! and SetType for the authoritative enum definitions.
//!
//! An activity file's decode, its peek and its type are `veloq_import::fit`'s,
//! which a computer reads with too, and are named here as the engine has
//! always named them.

/// A route or section line written as a FIT course file.
pub(crate) mod course;
/// The parsers: strength sets, a recording's track and totals, a pool swim's lengths.
pub mod parse;
/// A recorded activity written as a FIT file.
pub mod recording;
/// A recording's figures over any window of its samples.
pub mod recording_window;
/// A strength session written as a FIT file.
pub(crate) mod strength;
pub use strength::SetSide;
/// Activity FIT files built to the profile, for tests.
#[cfg(test)]
pub(crate) mod synthetic;
/// A saved strength workout written as a FIT workout file.
pub(crate) mod workout;
pub use workout::read_workout_steps;
/// A workout file of any kind read to steps, with what it did not carry.
pub(crate) mod workout_file;
/// A run, bike or swim workout of steps as a FIT workout file, both ways.
pub(crate) mod workout_steps;
/// The binary layer shared by the FIT writers.
pub(crate) mod write;

#[cfg(test)]
pub(crate) use veloq_import::fit::decodes;
pub use veloq_import::fit::{
    FILE_TYPE_ACTIVITY, FitActivity, FitLap, FitParseError, FitPeek, FitSample, FitThresholds,
    FitTotals, file_type, file_type_name, parse_fit_activity, peek,
};
use veloq_import::fit::{decode, finite_number, timestamp_of};

// ============================================================================
// FIT Parser (using fitparser crate)
// ============================================================================

/// `exercise_sets.set_type` for a set that counts: every reader keys on it. It is the reverse of
/// FIT's own numbering.
pub const STORED_ACTIVE: u8 = 0;
/// `exercise_sets.set_type` for a rest, and for anything that is not an active set.
pub const STORED_REST: u8 = 1;

/// A parsed exercise set from a FIT file.
#[derive(Debug, Clone)]
pub struct FitExerciseSet {
    pub set_order: u32,
    pub exercise_category: u16,
    pub exercise_name: Option<u16>,
    pub set_type: u8,
    pub repetitions: Option<u16>,
    pub weight_kg: Option<f64>,
    pub duration_secs: Option<f64>,
    pub start_time: Option<i64>,
    /// The exercise the file said, when the athlete chose another for this set.
    /// Set only by a read of the stored sets; a parse and a write leave it `None`.
    pub corrected_from: Option<(u16, Option<u16>)>,
    /// The side of the body a one-sided set worked, when the file or the athlete named one.
    pub side: Option<SetSide>,
}

/// What a watch's strength file says about the Veloq session its data field
/// followed.
#[derive(Debug, Clone)]
pub struct FitWatchLift {
    /// The session the field named.
    pub session_id: String,
    /// The active sets, in the order the file holds them. Their reps and
    /// weight are the watch's guesses unless the athlete edited them there.
    pub active_sets: Vec<FitExerciseSet>,
}

/// A set handed over the FFI, as demo mode and the sample library carry them.
impl From<&crate::FfiExerciseSet> for FitExerciseSet {
    fn from(set: &crate::FfiExerciseSet) -> Self {
        Self {
            set_order: set.set_order,
            exercise_category: set.exercise_category,
            exercise_name: set.exercise_name,
            set_type: set.set_type,
            repetitions: set.repetitions,
            weight_kg: set.weight_kg,
            duration_secs: set.duration_secs,
            start_time: set.start_time.map(|time| time as i64),
            corrected_from: None,
            side: SetSide::from_stored(set.side.as_deref()),
        }
    }
}

/// Adds a record's message type, and each field name it carries, to `out`. A
/// record with no fields is recorded under an empty field name.
fn add_message_fields(
    out: &mut std::collections::BTreeSet<(String, String)>,
    record: &fitparser::FitDataRecord,
) {
    let kind = record.kind().to_string();
    if record.fields().is_empty() {
        out.insert((kind.clone(), String::new()));
    }
    for field in record.fields() {
        out.insert((kind.clone(), field.name().to_string()));
    }
}

/// Every message type a FIT file holds, paired with each field name that
/// message carries anywhere in the file. A field the device wrote as invalid
/// is not decoded and so is not counted.
pub fn message_fields(
    data: &[u8],
) -> Result<std::collections::BTreeSet<(String, String)>, FitParseError> {
    let mut out = std::collections::BTreeSet::new();
    for record in decode(data)? {
        add_message_fields(&mut out, &record);
    }
    Ok(out)
}

/// What a FIT file says about itself: when it starts, what recorded it, how
/// many `record` messages it holds, and every message and field it carries.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct FitInspection {
    /// The session's start, in Unix seconds, else the first record's time.
    pub start_unix: Option<i64>,
    /// The recording device from the `file_id` message, as the profile names it.
    pub device: Option<String>,
    pub record_count: u32,
    /// As [`message_fields`].
    pub fields: std::collections::BTreeSet<(String, String)>,
}

/// Read what a FIT file holds in one decode. A file that does not decode is an
/// error.
pub fn inspect(data: &[u8]) -> Result<FitInspection, FitParseError> {
    let mut out = FitInspection::default();
    let mut session_start = None;
    let mut first_record = None;
    let (mut manufacturer, mut product, mut product_name) = (None, None, None);
    for record in decode(data)? {
        let kind = record.kind();
        add_message_fields(&mut out.fields, &record);
        for field in record.fields() {
            match (kind, field.name()) {
                (fitparser::profile::MesgNum::Session, "start_time") if session_start.is_none() => {
                    session_start = timestamp_of(field.value());
                }
                (fitparser::profile::MesgNum::Record, "timestamp") if first_record.is_none() => {
                    first_record = timestamp_of(field.value());
                }
                (fitparser::profile::MesgNum::FileId, "manufacturer") => {
                    manufacturer = finite_number(field.value());
                }
                (fitparser::profile::MesgNum::FileId, "product" | "garmin_product") => {
                    product = finite_number(field.value());
                }
                (fitparser::profile::MesgNum::FileId, "product_name") => {
                    if let fitparser::Value::String(name) = field.value() {
                        product_name = Some(name.clone());
                    }
                }
                _ => {}
            }
        }
        if kind == fitparser::profile::MesgNum::Record {
            out.record_count += 1;
        }
    }
    out.start_unix = session_start.or(first_record);
    out.device = device_name(manufacturer, product, product_name);
    Ok(out)
}

/// The profile's manufacturer number for Garmin.
const MANUFACTURER_GARMIN: f64 = 1.0;

fn device_name(
    manufacturer: Option<f64>,
    product: Option<f64>,
    product_name: Option<String>,
) -> Option<String> {
    let maker = manufacturer.map(|m| {
        if m == MANUFACTURER_GARMIN {
            "Garmin".to_string()
        } else {
            format!("manufacturer {m}")
        }
    });
    let model = product_name
        .filter(|name| !name.is_empty())
        .or_else(|| product.map(|p| p.to_string()));
    match (maker, model) {
        (Some(maker), Some(model)) => Some(format!("{maker} {model}")),
        (Some(only), None) | (None, Some(only)) => Some(only),
        (None, None) => None,
    }
}

/// Whether `original` holds a message type or a field that `current` lacks.
/// A file that is byte for byte the same holds nothing more, and a file that
/// does not decode cannot be said to hold more.
pub fn holds_more_than(original: &[u8], current: &[u8]) -> Result<bool, FitParseError> {
    if original == current {
        return Ok(false);
    }
    let (original, current) = (message_fields(original)?, message_fields(current)?);
    Ok(original.difference(&current).next().is_some())
}

/// What a recording's FIT holds for its provisional row.
#[derive(Debug, Clone, Default)]
pub struct FitRecording {
    /// The positions the records hold, in order, in degrees.
    pub track: Vec<crate::GpsPoint>,
    /// The session's wall-clock span in seconds, pauses included.
    pub elapsed_seconds: Option<f64>,
    /// The session's top speed in metres per second.
    pub max_speed: Option<f64>,
    /// The sessions' totals combined by the activity parser, for a caller
    /// that wants more than the span and top speed.
    pub totals: FitTotals,
}

/// An activity's record series as the engine stores them.
pub trait ActivityStreams {
    /// The record series in intervals.icu's names and order, one value per
    /// record, a second with no reading as a gap. A series nothing in the
    /// file measured is left out rather than written as all gaps, so the
    /// stored series are the ones the device had.
    ///
    /// This is the one place a FIT file becomes that canonical form. `time` is
    /// seconds after the start, `latlng` carries latitude in `data` and
    /// longitude in `data2`, and `velocity_smooth` is the recorded speed in
    /// metres per second.
    fn streams(&self) -> Vec<crate::net::types::StreamDto>;
}

/// The `latlng` series of a file's sample positions, `None` when none of them
/// has a fix. The one place positions become that series, whether the file was
/// decoded whole or only for its positions.
pub fn latlng_stream(positions: &[Option<(f64, f64)>]) -> Option<crate::net::types::StreamDto> {
    let kept: Vec<Option<(f64, f64)>> = positions
        .iter()
        .map(|p| p.filter(|&(lat, lng)| !veloq_import::fit::is_placeholder_fix(lat, lng)))
        .collect();
    kept.iter()
        .any(Option::is_some)
        .then(|| crate::net::types::StreamDto {
            kind: "latlng".to_string(),
            data: kept.iter().map(|p| p.map(|p| p.0)).collect(),
            data2: Some(kept.iter().map(|p| p.map(|p| p.1)).collect()),
            lists: None,
        })
}

impl ActivityStreams for FitActivity {
    fn streams(&self) -> Vec<crate::net::types::StreamDto> {
        use crate::net::types::StreamDto;
        let series = |kind: &str, read: &dyn Fn(&FitSample) -> Option<f64>| {
            let data: Vec<Option<f64>> = self.samples.iter().map(read).collect();
            data.iter().any(Option::is_some).then(|| StreamDto {
                kind: kind.to_string(),
                data,
                data2: None,
                lists: None,
            })
        };
        let mut out = Vec::new();
        if self.samples.is_empty() {
            return out;
        }
        out.push(StreamDto {
            kind: "time".to_string(),
            data: self
                .samples
                .iter()
                .map(|s| Some((s.timestamp - self.start_unix) as f64))
                .collect(),
            data2: None,
            lists: None,
        });
        let positions: Vec<Option<(f64, f64)>> = self.samples.iter().map(|s| s.position).collect();
        out.extend(latlng_stream(&positions));
        out.extend(series("heartrate", &|s| s.heart_rate));
        out.extend(series("watts", &|s| s.power));
        out.extend(series("cadence", &|s| s.cadence));
        out.extend(series("altitude", &|s| s.altitude));
        out.extend(series("distance", &|s| s.distance));
        out.extend(series("velocity_smooth", &|s| s.speed));
        out.extend(series("temp", &|s| s.temperature));
        out
    }
}

/// What a pool swim's FIT holds of its lengths.
#[derive(Debug, Clone, Default)]
pub struct FitPoolSwim {
    /// The session's pool length in metres, whichever unit the device showed.
    pub pool_length_m: Option<f64>,
    /// One per `Length` message, in file order, idle lengths included.
    pub lengths: Vec<FitPoolLength>,
}

/// One length of the pool, as the device closed it.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct FitPoolLength {
    /// Unix seconds.
    pub start_time: Option<i64>,
    pub total_elapsed_time: Option<f64>,
    pub total_timer_time: Option<f64>,
    /// The profile's LengthType: 0 idle, which is a rest, 1 active.
    pub length_type: Option<u8>,
    /// The profile's SwimStroke number, named by `swim_stroke_key`.
    pub swim_stroke: Option<u8>,
    pub total_strokes: Option<u16>,
    /// Metres per second.
    pub avg_speed: Option<f64>,
}

/// A locale key for a FIT SwimStroke number, the name a screen translates.
pub fn swim_stroke_key(stroke: u8) -> &'static str {
    match stroke {
        0 => "freestyle",
        1 => "backstroke",
        2 => "breaststroke",
        3 => "butterfly",
        4 => "drill",
        5 => "mixed",
        6 | 7 => "im",
        8 => "reverseIm",
        _ => "unknown",
    }
}

/// A FIT the app's own writer produced for a ride of 30 positions, kept as hex
/// text because a binary activity file is refused from the tree.
#[cfg(test)]
pub(crate) fn recorded_ride_fit() -> Vec<u8> {
    let hex: String = include_str!("../tests/fixtures/recorded_ride_fit.hex")
        .split_whitespace()
        .collect();
    (0..hex.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).expect("hex fixture"))
        .collect()
}

/// A 25 m pool swim built to the FIT profile: four active lengths, two of
/// freestyle and two of breaststroke, with an idle length third. Hex text for
/// the same reason as the ride.
#[cfg(test)]
pub(crate) fn pool_swim_fit() -> Vec<u8> {
    let hex: String = include_str!("../tests/fixtures/pool_swim_fit.hex")
        .split_whitespace()
        .collect();
    (0..hex.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).expect("hex fixture"))
        .collect()
}

#[cfg(test)]
pub(crate) mod tests;
