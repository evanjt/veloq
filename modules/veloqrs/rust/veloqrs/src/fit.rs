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

use std::collections::HashMap;

#[cfg(test)]
pub(crate) use veloq_import::fit::decodes;
pub use veloq_import::fit::{
    FILE_TYPE_ACTIVITY, FitActivity, FitLap, FitParseError, FitPeek, FitSample, FitThresholds,
    FitTotals, file_type, file_type_name, parse_fit_activity, peek,
};
use veloq_import::fit::{
    decode, enum_number, finite_number, max_of, semicircles_to_degrees, sum_of, timestamp_of,
};

// ============================================================================
// FIT Parser (using fitparser crate)
// ============================================================================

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
        }
    }
}

/// The unit the first set's weight was displayed in, when the file names one. Weights are
/// kilograms either way; this is only how the athlete read them.
pub fn strength_weight_unit(
    data: &[u8],
) -> Result<Option<crate::strength::weight::WeightUnit>, FitParseError> {
    for record in decode(data)? {
        if record.kind() != fitparser::profile::MesgNum::Set {
            continue;
        }
        for field in record.fields() {
            if field.name() == "weight_display_unit"
                && let fitparser::Value::SInt64(v) = field.value()
                && let Some(unit) = crate::strength::weight::WeightUnit::from_fit_value(*v)
            {
                return Ok(Some(unit));
            }
        }
    }
    Ok(None)
}

/// Parse a FIT binary file and return extracted exercise sets or a typed error.
///
/// The error keeps an unparseable file apart from a valid-but-empty one (e.g.
/// a cardio activity with no `Set` messages).
pub fn parse_fit_strength_sets(data: &[u8]) -> Result<Vec<FitExerciseSet>, FitParseError> {
    if data.is_empty() {
        return Err(FitParseError::Empty);
    }
    let records = decode(data)?;
    Ok(sets_from_records(&records))
}

/// Every message type a FIT file holds, paired with each field name that
/// message carries anywhere in the file. A field the device wrote as invalid
/// is not decoded and so is not counted.
pub fn message_fields(
    data: &[u8],
) -> Result<std::collections::BTreeSet<(String, String)>, FitParseError> {
    let mut out = std::collections::BTreeSet::new();
    for record in decode(data)? {
        let kind = record.kind().to_string();
        if record.fields().is_empty() {
            out.insert((kind.clone(), String::new()));
        }
        for field in record.fields() {
            out.insert((kind.clone(), field.name().to_string()));
        }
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
        if record.fields().is_empty() {
            out.fields.insert((kind.to_string(), String::new()));
        }
        for field in record.fields() {
            out.fields
                .insert((kind.to_string(), field.name().to_string()));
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
}

/// The positions a FIT file records, in order, in degrees.
///
/// A record with no fix carries no position and is skipped, which is how an
/// indoor ride comes back as an empty track rather than an error. An
/// unreadable file is an error, so a caller never takes it for a ride that
/// stayed indoors.
#[cfg(test)]
pub fn parse_fit_track(data: &[u8]) -> Result<Vec<crate::GpsPoint>, FitParseError> {
    parse_fit_recording(data).map(|recording| recording.track)
}

/// The track and the session totals a FIT file records, from one decode.
///
/// The totals are every session message's, because the track is every
/// session's. A file with no session leaves
/// them unset rather than zero, so a caller keeps what it already had.
pub fn parse_fit_recording(data: &[u8]) -> Result<FitRecording, FitParseError> {
    if data.is_empty() {
        return Err(FitParseError::Empty);
    }
    let records = decode(data)?;
    let mut recording = FitRecording::default();
    for record in &records {
        match record.kind() {
            fitparser::profile::MesgNum::Record => {
                let mut lat = None;
                let mut lng = None;
                for field in record.fields() {
                    match field.name() {
                        "position_lat" => lat = semicircles_to_degrees(field.value()),
                        "position_long" => lng = semicircles_to_degrees(field.value()),
                        _ => {}
                    }
                }
                if let (Some(lat), Some(lng)) = (lat, lng) {
                    recording.track.push(crate::GpsPoint::new(lat, lng));
                }
            }
            fitparser::profile::MesgNum::Session => {
                let mut elapsed = None;
                let mut max_speed = None;
                let mut enhanced_max_speed = None;
                for field in record.fields() {
                    match field.name() {
                        "total_elapsed_time" => elapsed = finite_number(field.value()),
                        "max_speed" => max_speed = finite_number(field.value()),
                        "enhanced_max_speed" => enhanced_max_speed = finite_number(field.value()),
                        _ => {}
                    }
                }
                // The decoder widens a 16-bit speed into its enhanced field, so
                // the enhanced one is the reading when both are present.
                recording.elapsed_seconds = sum_of(recording.elapsed_seconds, elapsed);
                recording.max_speed = max_of(recording.max_speed, enhanced_max_speed.or(max_speed));
            }
            _ => {}
        }
    }
    Ok(recording)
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

impl ActivityStreams for FitActivity {
    fn streams(&self) -> Vec<crate::net::types::StreamDto> {
        use crate::net::types::StreamDto;
        let series = |kind: &str, read: &dyn Fn(&FitSample) -> Option<f64>| {
            let data: Vec<Option<f64>> = self.samples.iter().map(read).collect();
            data.iter().any(Option::is_some).then(|| StreamDto {
                kind: kind.to_string(),
                data,
                data2: None,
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
        });
        let positions: Vec<Option<(f64, f64)>> = self.samples.iter().map(|s| s.position).collect();
        if positions.iter().any(Option::is_some) {
            out.push(StreamDto {
                kind: "latlng".to_string(),
                data: positions.iter().map(|p| p.map(|p| p.0)).collect(),
                data2: Some(positions.iter().map(|p| p.map(|p| p.1)).collect()),
            });
        }
        out.extend(series("heartrate", &|s| s.heart_rate));
        out.extend(series("watts", &|s| s.power));
        out.extend(series("cadence", &|s| s.cadence));
        out.extend(series("altitude", &|s| s.altitude));
        out.extend(series("distance", &|s| s.distance));
        out.extend(series("velocity_smooth", &|s| s.speed));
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
    /// The profile's SwimStroke number, named by `swim_stroke_display_name`.
    pub swim_stroke: Option<u8>,
    pub total_strokes: Option<u16>,
    /// Metres per second.
    pub avg_speed: Option<f64>,
}

/// The lengths and pool length a FIT file records, from one decode.
///
/// A file with no `Length` messages reads as no lengths, which is how an
/// open-water swim or a ride comes back, and an unreadable file is an error, so
/// a caller never takes it for a swim with no lengths. The pool length is the
/// first session message's.
pub fn parse_fit_pool_swim(data: &[u8]) -> Result<FitPoolSwim, FitParseError> {
    if data.is_empty() {
        return Err(FitParseError::Empty);
    }
    let records = decode(data)?;
    let mut swim = FitPoolSwim::default();
    let mut session_read = false;
    for record in &records {
        match record.kind() {
            fitparser::profile::MesgNum::Length => {
                let mut length = FitPoolLength::default();
                for field in record.fields() {
                    let value = field.value();
                    match field.name() {
                        "start_time" => {
                            if let fitparser::Value::Timestamp(dt) = value {
                                length.start_time = Some(dt.timestamp());
                            }
                        }
                        "total_elapsed_time" => length.total_elapsed_time = finite_number(value),
                        "total_timer_time" => length.total_timer_time = finite_number(value),
                        "length_type" => length.length_type = enum_number(value),
                        "swim_stroke" => length.swim_stroke = enum_number(value),
                        "total_strokes" => {
                            if let fitparser::Value::UInt16(v) = value {
                                length.total_strokes = Some(*v).filter(|v| *v != INVALID_U16);
                            }
                        }
                        "avg_speed" => length.avg_speed = finite_number(value),
                        _ => {}
                    }
                }
                swim.lengths.push(length);
            }
            fitparser::profile::MesgNum::Session if !session_read => {
                session_read = true;
                swim.pool_length_m = record
                    .fields()
                    .iter()
                    .find(|field| field.name() == "pool_length")
                    .and_then(|field| finite_number(field.value()))
                    .filter(|metres| *metres > 0.0);
            }
            _ => {}
        }
    }
    Ok(swim)
}

/// The exercise sets among already-decoded FIT records.
fn sets_from_records(records: &[fitparser::FitDataRecord]) -> Vec<FitExerciseSet> {
    let mut sets = Vec::new();
    let mut set_order: u32 = 0;

    for record in records {
        // Filter for "Set" messages (exercise set records)
        if record.kind() != fitparser::profile::MesgNum::Set {
            continue;
        }

        let mut exercise_category: Option<u16> = None;
        let mut exercise_name_val: Option<u16> = None;
        let mut set_type: Option<u8> = None;
        let mut repetitions: Option<u16> = None;
        let mut weight_kg: Option<f64> = None;
        let mut duration_secs: Option<f64> = None;
        let mut start_time: Option<i64> = None;
        let mut timestamp: Option<i64> = None;

        for field in record.fields() {
            match field.name() {
                "category" | "exercise_category" => {
                    exercise_category = top_candidate(field.value());
                }
                "category_subtype" | "exercise_name" => {
                    exercise_name_val = top_candidate(field.value());
                }
                "set_type" => {
                    if let fitparser::Value::SInt64(v) = field.value() {
                        set_type = Some(stored_set_type(*v));
                    }
                }
                "repetitions" => {
                    if let fitparser::Value::UInt16(v) = field.value() {
                        repetitions = Some(*v);
                    }
                }
                "weight" => match field.value() {
                    fitparser::Value::Float64(v) => weight_kg = Some(*v),
                    fitparser::Value::UInt16(v) => weight_kg = Some(*v as f64 / 16.0),
                    _ => {}
                },
                "duration" => match field.value() {
                    fitparser::Value::Float64(v) => duration_secs = Some(*v),
                    fitparser::Value::UInt32(v) => duration_secs = Some(*v as f64 / 1000.0),
                    _ => {}
                },
                "start_time" => {
                    if let fitparser::Value::Timestamp(dt) = field.value() {
                        start_time = Some(dt.timestamp());
                    }
                }
                "timestamp" => {
                    if let fitparser::Value::Timestamp(dt) = field.value() {
                        timestamp = Some(dt.timestamp());
                    }
                }
                _ => {}
            }
        }

        sets.push(FitExerciseSet {
            set_order,
            exercise_category: exercise_category.unwrap_or(0xFFFF),
            exercise_name: exercise_name_val,
            set_type: set_type.unwrap_or(0),
            repetitions,
            weight_kg,
            duration_secs,
            start_time: start_time.or(timestamp),
            corrected_from: None,
        });
        set_order += 1;
    }

    sets
}

/// The FIT invalid value for a `uint16` field: the slot holds nothing.
const INVALID_U16: u16 = 0xFFFF;

/// FIT's `SetType` (Profile v21.133) numbers rest 0 and active 1. The stored
/// convention is the reverse, 0 active and 1 rest, and every reader of
/// `exercise_sets.set_type` keys on it, so the number is mapped rather than
/// copied. A value the profile does not name counts as active, as it did when
/// the decoder named the field.
fn stored_set_type(fit_value: i64) -> u8 {
    const FIT_REST: i64 = 0;
    if fit_value == FIT_REST { 1 } else { 0 }
}

/// The watch's top candidate from a field that lists several.
///
/// `category` and `category_subtype` are parallel arrays ranked by the
/// watch's confidence, so the first slot is its answer. `0xFFFE` there is the
/// exercise category `unknown` and means the set was not recognised; reading
/// past it to a later slot would name the set by its least likely candidate.
///
/// A field written with one slot decodes as a scalar rather than an array:
/// `category`, an enum, as `SInt64`, and `category_subtype`, a plain `uint16`,
/// as `UInt16`.
fn top_candidate(value: &fitparser::Value) -> Option<u16> {
    let slot = |v: &fitparser::Value| match v {
        fitparser::Value::UInt16(v) => Some(*v),
        fitparser::Value::SInt64(v) => u16::try_from(*v).ok(),
        _ => None,
    };
    let first = match value {
        fitparser::Value::Array(arr) => arr.first().and_then(slot),
        scalar => slot(scalar),
    };
    first.filter(|v| *v != INVALID_U16)
}

// ============================================================================
// Exercise Name Lookup
// ============================================================================

/// Get a human-readable display name for a FIT exercise category and optional sub-type.
/// Category IDs follow FIT SDK Profile v21.133 ExerciseCategory enum.
/// A (category, name) pair the exercise catalogue holds is named exactly; any other pair
/// takes its category's name.
pub fn exercise_display_name(category: u16, subcategory: Option<u16>) -> String {
    if let Some(exact) =
        subcategory.and_then(|n| crate::strength::catalogue::display_name(category, n))
    {
        return exact;
    }
    match category {
        0 => "Bench Press".into(),
        1 => "Calf Raise".into(),
        2 => "Cardio".into(),
        3 => "Carry".into(),
        4 => "Chop".into(),
        5 => "Core".into(),
        6 => "Crunch".into(),
        7 => "Curl".into(),
        8 => "Deadlift".into(),
        9 => "Flye".into(),
        10 => "Hip Raise".into(),
        11 => "Hip Stability".into(),
        12 => "Hip Swing".into(),
        13 => "Hyperextension".into(),
        14 => "Lateral Raise".into(),
        15 => "Leg Curl".into(),
        16 => "Leg Raise".into(),
        17 => "Lunge".into(),
        18 => "Olympic Lift".into(),
        19 => "Plank".into(),
        20 => "Plyo".into(),
        21 => "Pull Up".into(),
        22 => "Push Up".into(),
        23 => "Row".into(),
        24 => "Shoulder Press".into(),
        25 => "Shoulder Stability".into(),
        26 => "Shrug".into(),
        27 => "Sit Up".into(),
        28 => "Squat".into(),
        29 => "Total Body".into(),
        30 => "Triceps Extension".into(),
        31 => "Warm Up".into(),
        32 => "Run".into(),
        0xFFFF | 0xFFFE => "Unknown Exercise".into(),
        other => format!("Exercise {}", other),
    }
}

/// A display name for a FIT SwimStroke number, as the profile names them.
#[cfg(test)]
pub fn swim_stroke_display_name(stroke: u8) -> String {
    match stroke {
        0 => "Freestyle".into(),
        1 => "Backstroke".into(),
        2 => "Breaststroke".into(),
        3 => "Butterfly".into(),
        4 => "Drill".into(),
        5 => "Mixed".into(),
        6 | 7 => "IM".into(),
        8 => "Reverse IM".into(),
        other => format!("Stroke {}", other),
    }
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

// ============================================================================
// Muscle Group Mapping
// ============================================================================

/// Muscle group with activation level.
#[derive(Debug, Clone)]
pub struct MuscleActivation {
    /// Slug matching react-native-body-highlighter format
    pub slug: String,
    /// 1 = secondary, 2 = primary
    pub intensity: u8,
}

/// Get muscle groups targeted by an exercise category.
/// Returns slugs matching react-native-body-highlighter's data format.
///
/// Category IDs follow FIT SDK Profile v21.133 ExerciseCategory enum.
/// A slug added here needs its English name in `exerciseMuscleMap.ts`, which
/// the contract table in `nativeContracts.test.ts` checks.
pub fn exercise_muscle_groups(category: u16) -> Vec<MuscleActivation> {
    let (primary, secondary): (&[&str], &[&str]) = match category {
        0 => (&["chest", "triceps"], &["deltoids"]), // Bench Press
        1 => (&["calves"], &[]),                     // Calf Raise
        2 => (&[], &[]),                             // Cardio
        3 => (&["forearm", "trapezius"], &["abs", "obliques"]), // Carry
        4 => (&["obliques", "abs"], &["deltoids"]),  // Chop
        5 => (&["abs", "obliques"], &["lower-back"]), // Core
        6 => (&["abs"], &["obliques"]),              // Crunch
        7 => (&["biceps"], &["forearm"]),            // Curl
        8 => (
            &["hamstring", "gluteal", "lower-back"],
            &["trapezius", "forearm"],
        ), // Deadlift
        9 => (&["chest"], &["deltoids"]),            // Flye
        10 => (&["gluteal"], &["hamstring"]),        // Hip Raise
        11 => (&["gluteal"], &["adductors"]),        // Hip Stability
        12 => (&["gluteal", "hamstring"], &["abs"]), // Hip Swing
        13 => (&["lower-back"], &["gluteal", "hamstring"]), // Hyperextension
        14 => (&["deltoids"], &["trapezius"]),       // Lateral Raise
        15 => (&["hamstring"], &["calves"]),         // Leg Curl
        16 => (&["abs"], &["obliques"]),             // Leg Raise
        17 => (&["quadriceps", "gluteal"], &["hamstring", "calves"]), // Lunge
        18 => (
            &["quadriceps", "gluteal", "trapezius"],
            &["deltoids", "hamstring"],
        ), // Olympic Lift
        19 => (&["abs", "obliques"], &["lower-back"]), // Plank
        20 => (&["quadriceps", "calves"], &["hamstring", "gluteal"]), // Plyo
        21 => (&["upper-back", "biceps"], &["forearm", "deltoids"]), // Pull Up
        22 => (&["chest", "triceps"], &["deltoids", "abs"]), // Push Up
        23 => (&["upper-back", "biceps"], &["lower-back", "forearm"]), // Row
        24 => (&["deltoids", "triceps"], &["trapezius"]), // Shoulder Press
        25 => (&["deltoids"], &["trapezius"]),       // Shoulder Stability
        26 => (&["trapezius"], &[]),                 // Shrug
        27 => (&["abs"], &["obliques"]),             // Sit Up
        28 => (
            &["quadriceps", "gluteal"],
            &["hamstring", "calves", "lower-back"],
        ), // Squat
        29 => (&["quadriceps", "chest", "deltoids"], &["abs", "triceps"]), // Total Body
        30 => (&["triceps"], &[]),                   // Triceps Extension
        31 | 32 => (&[], &[]),                       // Warm Up / Run (no strength muscles)
        0xFFFF | 0xFFFE => (&[], &[]),               // Unknown / Invalid
        other => {
            log::debug!("[fit] Unknown exercise category {other}, no muscle mapping available");
            (&[], &[])
        }
    };

    let mut groups = Vec::new();
    for slug in primary {
        groups.push(MuscleActivation {
            slug: slug.to_string(),
            intensity: 2,
        });
    }
    for slug in secondary {
        groups.push(MuscleActivation {
            slug: slug.to_string(),
            intensity: 1,
        });
    }
    groups
}

/// Aggregate muscle groups across multiple exercise sets.
/// For each muscle slug, keeps the highest intensity (primary wins over secondary).
pub fn aggregate_muscle_groups(sets: &[FitExerciseSet]) -> Vec<MuscleActivation> {
    let mut map: HashMap<String, u8> = HashMap::new();

    for set in sets {
        // Only count active sets (not rest/warmup)
        if set.set_type != 0 {
            continue;
        }
        for activation in exercise_muscle_groups(set.exercise_category) {
            let entry = map.entry(activation.slug.clone()).or_insert(0);
            if activation.intensity > *entry {
                *entry = activation.intensity;
            }
        }
    }

    let mut result: Vec<MuscleActivation> = map
        .into_iter()
        .map(|(slug, intensity)| MuscleActivation { slug, intensity })
        .collect();
    result.sort_by(|a, b| b.intensity.cmp(&a.intensity).then(a.slug.cmp(&b.slug)));
    result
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
pub(crate) mod tests {
    use super::*;
    use crate::fit_write::{BASE_ENUM, BASE_UINT16, MESG_FILE_ID, definition, wrap};

    /// A file holding only a `file_id` of `kind`, with the fields `fields` (a
    /// number, size and base type each) before the type when `lead` is set.
    pub(crate) fn file_of_type(kind: u8, lead: bool) -> Vec<u8> {
        let mut data = Vec::new();
        if lead {
            definition(
                &mut data,
                0,
                MESG_FILE_ID,
                &[(1, 2, BASE_UINT16), (0, 1, BASE_ENUM)],
            );
            data.push(0);
            data.extend_from_slice(&255u16.to_le_bytes());
        } else {
            definition(&mut data, 0, MESG_FILE_ID, &[(0, 1, BASE_ENUM)]);
            data.push(0);
        }
        data.push(kind);
        wrap(data)
    }

    /// Scenario: files open with a `file_id` naming what they are.
    ///
    /// Expected behaviour: the type is read from the first message wherever the
    /// type field sits in it; a file with no readable `file_id` has none.
    #[test]
    fn the_file_id_type_is_read_from_the_first_message() {
        assert_eq!(file_type(&file_of_type(4, false)), Some(4));
        assert_eq!(file_type(&file_of_type(32, true)), Some(32));
        assert_eq!(file_type(&file_of_type(6, false)), Some(6));
        let mut ride = crate::fit_synthetic::outdoor_ride();
        assert_eq!(file_type(&ride.to_fit()), None, "no file_id");
        ride.serial = Some(7);
        assert_eq!(file_type(&ride.to_fit()), Some(4));
        assert_eq!(file_type(&[]), None);
        assert_eq!(file_type(&[14, 0x20, 0, 0]), None);
        assert_eq!(file_type(&file_of_type(6, false)[..16]), None);
        assert_eq!(file_type(&[0xAB; 64]), None);
    }

    /// Scenario: a file declares a developer field in a `field_description`
    /// message, as running-power and trainer-app files do.
    ///
    /// Expected behaviour: the file decodes, with the developer field's
    /// message among the records, rather than failing as a whole.
    #[test]
    fn a_file_declaring_a_developer_field_decodes() {
        // The FIT SDK's developer data sample, held inline because no .fit file is tracked.
        let bytes: &[u8] = &[
            0x0e, 0x20, 0x68, 0x06, 0xa2, 0x00, 0x00, 0x00, 0x2e, 0x46, 0x49, 0x54, 0xbe, 0xd0,
            0x40, 0x00, 0x01, 0x00, 0x00, 0x04, 0x01, 0x02, 0x84, 0x00, 0x01, 0x00, 0x02, 0x02,
            0x84, 0x03, 0x04, 0x8c, 0x00, 0x00, 0x0f, 0x04, 0x23, 0x29, 0x00, 0x00, 0x06, 0xa5,
            0x40, 0x00, 0x01, 0x00, 0xcf, 0x02, 0x01, 0x10, 0x0d, 0x03, 0x01, 0x02, 0x00, 0x01,
            0x01, 0x02, 0x03, 0x05, 0x08, 0x0d, 0x15, 0x22, 0x37, 0x59, 0x90, 0xe9, 0x79, 0x62,
            0xdb, 0x00, 0x40, 0x00, 0x01, 0x00, 0xce, 0x05, 0x00, 0x01, 0x02, 0x01, 0x01, 0x02,
            0x02, 0x01, 0x02, 0x03, 0x11, 0x07, 0x08, 0x0a, 0x07, 0x00, 0x00, 0x00, 0x01, 0x64,
            0x6f, 0x75, 0x67, 0x68, 0x6e, 0x75, 0x74, 0x73, 0x5f, 0x65, 0x61, 0x72, 0x6e, 0x65,
            0x64, 0x00, 0x64, 0x6f, 0x75, 0x67, 0x68, 0x6e, 0x75, 0x74, 0x73, 0x00, 0x60, 0x00,
            0x01, 0x00, 0x14, 0x04, 0x03, 0x01, 0x02, 0x04, 0x01, 0x02, 0x05, 0x04, 0x86, 0x06,
            0x02, 0x84, 0x01, 0x00, 0x01, 0x00, 0x00, 0x8c, 0x58, 0x00, 0x00, 0xc7, 0x38, 0xb9,
            0x80, 0x01, 0x00, 0x8f, 0x5a, 0x00, 0x03, 0x2c, 0x80, 0x8e, 0x40, 0x02, 0x00, 0x90,
            0x5c, 0x00, 0x05, 0xa9, 0x38, 0x8a, 0x10, 0x03, 0xd3, 0x9e,
        ];
        let records = super::decode(bytes).expect("developer field file decodes");
        assert!(
            records
                .iter()
                .any(|r| r.kind() == fitparser::profile::MesgNum::FieldDescription)
        );
        let parsed = super::parse_fit_activity(bytes);
        assert!(
            !matches!(&parsed, Err(super::FitParseError::Decode(m)) if m.contains("must be string")),
            "{parsed:?}"
        );
    }

    /// Scenario: a device's own file holds fields that intervals.icu's copy of
    /// the same ride dropped.
    ///
    /// Expected behaviour: the original holds more when it has a field the copy
    /// lacks, the copy never holds more than the original it came from, and
    /// identical bytes hold nothing more.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_file_holds_more_only_when_it_has_a_field_the_other_lacks() {
        use crate::fit_synthetic::{indoor_ride, outdoor_ride};
        let full = outdoor_ride().to_fit();
        let thinner = indoor_ride().to_fit();
        assert!(super::holds_more_than(&full, &thinner).unwrap());
        assert!(!super::holds_more_than(&thinner, &full).unwrap());
        assert!(!super::holds_more_than(&full, &full.clone()).unwrap());
    }

    /// Scenario: the check shows both files side by side.
    ///
    /// Expected behaviour: start, device, record count and fields come back
    /// from the file itself.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn inspect_reads_start_device_record_count_and_fields() {
        let mut ride = crate::fit_synthetic::outdoor_ride();
        ride.device = Some((1, 3122));
        let seen = super::inspect(&ride.to_fit()).unwrap();
        assert_eq!(seen.start_unix, Some(1_773_471_600));
        assert_eq!(seen.device.as_deref(), Some("Garmin 3122"));
        assert_eq!(seen.record_count, 30);
        assert!(
            seen.fields
                .contains(&("record".to_string(), "position_lat".to_string()))
        );

        let bare = super::inspect(&crate::fit_synthetic::indoor_ride().to_fit()).unwrap();
        assert_eq!(bare.device, None);
        assert!(super::inspect(b"not a fit file").is_err());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_file_that_does_not_decode_is_an_error_not_a_difference() {
        let full = crate::fit_synthetic::outdoor_ride().to_fit();
        assert!(super::holds_more_than(&full, b"not a fit file").is_err());
        assert!(!super::holds_more_than(b"", &full).unwrap());
    }

    /// Scenario: a ride's provisional row is written from the FIT the device
    /// saved, at save time or by the replay at the next launch, so the track
    /// has to come back out of the file the app's own writer produced.
    ///
    /// Expected behaviour: every record's position, in order, in degrees.
    #[test]
    fn the_track_comes_back_out_of_a_fit_the_app_wrote() {
        let data = super::recorded_ride_fit();
        let track = super::parse_fit_track(&data).expect("a readable FIT");
        assert_eq!(track.len(), 30);
        for (i, point) in track.iter().enumerate() {
            let lat = 46.948 + i as f64 * 0.0001;
            let lng = 7.4474 + i as f64 * 0.00005;
            assert!(
                (point.latitude - lat).abs() < 1e-6 && (point.longitude - lng).abs() < 1e-6,
                "point {i} read as {point:?}"
            );
        }
    }

    /// Scenario: a ride paused for part of its span is saved and never
    /// uploaded, so the provisional row is the only row it will have.
    ///
    /// Expected behaviour: the session's wall-clock span and top speed come
    /// back out of the file the app's own writer produced.
    #[test]
    fn the_session_totals_come_back_out_of_a_fit_the_app_wrote() {
        let recording = super::parse_fit_recording(&super::recorded_ride_fit()).unwrap();
        assert_eq!(recording.track.len(), 30);
        assert_eq!(recording.elapsed_seconds, Some(58.0));
        assert_eq!(recording.max_speed, Some(5.0));
    }

    fn leg(sport: u8, elapsed: f64, timer: f64, distance: f64) -> crate::fit_synthetic::Leg {
        crate::fit_synthetic::Leg {
            sport,
            sub_sport: 0,
            totals: crate::fit_synthetic::SessionTotals {
                elapsed_secs: Some(elapsed),
                timer_secs: Some(timer),
                distance: Some(distance),
                ascent: Some(40),
                max_speed: Some(3.0),
                max_heart_rate: Some(170),
                avg_heart_rate: Some(150),
                calories: Some(100),
                ..Default::default()
            },
        }
    }

    /// Scenario: a device writes a multisport as one Session per leg, with
    /// every Record kept.
    ///
    /// Expected behaviour: the totals are every session's, and the sport is
    /// unset where the sessions differ.
    #[test]
    fn a_multisport_fit_totals_every_session_and_has_no_single_sport() {
        let mut file = crate::fit_synthetic::outdoor_ride();
        file.sport = 5;
        file.totals = leg(5, 1800.0, 1700.0, 1500.0).totals;
        file.totals.max_speed = Some(1.5);
        file.totals.max_heart_rate = Some(160);
        file.totals.avg_heart_rate = Some(130);
        file.legs = vec![leg(1, 3000.0, 2900.0, 10_000.0)];
        let data = file.to_fit();

        let activity = super::parse_fit_activity(&data).unwrap();
        assert_eq!(activity.sport, None);
        assert_eq!(activity.totals.distance, Some(11_500.0));
        assert_eq!(activity.totals.elapsed_secs, Some(4800.0));
        assert_eq!(activity.totals.moving_secs, Some(4600.0));
        assert_eq!(activity.totals.ascent, Some(80.0));
        assert_eq!(activity.totals.calories, Some(200.0));
        assert_eq!(activity.totals.max_speed, Some(3.0));
        assert_eq!(activity.totals.max_heart_rate, Some(170.0));
        let weighted = (130.0 * 1700.0 + 150.0 * 2900.0) / 4600.0;
        let avg = activity.totals.avg_heart_rate.unwrap();
        assert!((avg - weighted).abs() < 0.01, "{avg} vs {weighted}");
        assert_eq!(activity.totals.avg_power, None);

        let recording = super::parse_fit_recording(&data).unwrap();
        assert_eq!(recording.elapsed_seconds, Some(4800.0));
        assert_eq!(recording.max_speed, Some(3.0));
    }

    /// Scenario: a device splits one run into two sessions.
    ///
    /// Expected behaviour: it stays a run, with the summed distance.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn two_sessions_of_one_sport_keep_that_sport() {
        let mut file = crate::fit_synthetic::outdoor_ride();
        file.sport = 1;
        file.totals = leg(1, 1000.0, 900.0, 3000.0).totals;
        file.legs = vec![leg(1, 2000.0, 1900.0, 5000.0)];
        let activity = super::parse_fit_activity(&file.to_fit()).unwrap();
        assert_eq!(activity.sport, Some(1));
        assert_eq!(activity.totals.distance, Some(8000.0));
    }

    #[test]
    fn an_unreadable_fit_is_an_error_not_an_empty_track() {
        assert!(super::parse_fit_track(&[]).is_err());
        assert!(super::parse_fit_track(b"not a fit file").is_err());
    }

    fn kinds(streams: &[crate::net::types::StreamDto]) -> Vec<&str> {
        streams.iter().map(|s| s.kind.as_str()).collect()
    }

    fn stream<'a>(
        streams: &'a [crate::net::types::StreamDto],
        kind: &str,
    ) -> &'a crate::net::types::StreamDto {
        streams.iter().find(|s| s.kind == kind).expect(kind)
    }

    /// Scenario: a Garmin original is the only copy of a ride once the server
    /// stops serving it, so everything a stored activity is made of has to come
    /// out of the file.
    ///
    /// Expected behaviour: the start in UTC with the wall clock's offset, the
    /// sport numbers, every sensor series in intervals.icu's names and order at
    /// the length of `time`, and the session totals.
    #[test]
    fn an_outdoor_ride_reads_back_its_start_series_and_totals() {
        let ride = super::super::fit_synthetic::outdoor_ride();
        let activity = parse_fit_activity(&ride.to_fit()).expect("a readable FIT");

        assert_eq!(activity.start_unix, ride.start_unix);
        assert_eq!(activity.utc_offset_secs, Some(7_200));
        assert_eq!(activity.sport, Some(2));
        assert_eq!(activity.sub_sport, Some(0));

        let streams = activity.streams();
        assert_eq!(
            kinds(&streams),
            [
                "time",
                "latlng",
                "heartrate",
                "watts",
                "cadence",
                "altitude",
                "distance",
                "velocity_smooth"
            ]
        );
        assert!(streams.iter().all(|s| s.data.len() == 30));
        let time = stream(&streams, "time");
        assert_eq!(time.data[0], Some(0.0));
        assert_eq!(time.data[29], Some(29.0));
        assert_eq!(stream(&streams, "heartrate").data[3], Some(123.0));
        assert_eq!(stream(&streams, "watts").data[29], Some(229.0));
        assert_eq!(stream(&streams, "cadence").data[4], Some(84.0));
        let near = |got: Option<f64>, want: f64, tolerance: f64| {
            assert!(
                got.is_some_and(|v| (v - want).abs() <= tolerance),
                "{got:?} is not {want}"
            );
        };
        near(stream(&streams, "altitude").data[2], 501.0, 0.2);
        near(stream(&streams, "distance").data[5], 30.0, 0.01);
        near(stream(&streams, "velocity_smooth").data[7], 6.0, 0.001);
        let latlng = stream(&streams, "latlng");
        near(latlng.data[10], 46.501, 1e-6);
        near(latlng.data2.as_ref().unwrap()[10], 7.2505, 1e-6);

        let totals = &activity.totals;
        assert_eq!(totals.moving_secs, Some(28.0));
        assert_eq!(totals.elapsed_secs, Some(30.0));
        assert_eq!(totals.distance, Some(174.0));
        assert_eq!(totals.ascent, Some(15.0));
        near(totals.avg_speed, 6.2, 0.001);
        near(totals.max_speed, 6.5, 0.001);
        assert_eq!(totals.avg_heart_rate, Some(135.0));
        assert_eq!(totals.max_heart_rate, Some(149.0));
        assert_eq!(totals.avg_cadence, Some(82.0));
        assert_eq!(totals.avg_power, Some(214.0));
        assert_eq!(totals.max_power, Some(229.0));
        assert_eq!(totals.calories, Some(11.0));
    }

    /// Scenario: a trainer ride has no fix and no altitude, and the device
    /// writes those fields as invalid values.
    ///
    /// Expected behaviour: no `latlng` and no `altitude` series, and an invalid
    /// value is not read as a reading, while the sensors that did read stay.
    fn ride_with(thresholds: Option<crate::fit_synthetic::Thresholds>) -> FitActivity {
        let mut ride = crate::fit_synthetic::outdoor_ride();
        ride.thresholds = thresholds;
        parse_fit_activity(&ride.to_fit()).expect("a readable FIT")
    }

    /// Scenario: a head unit writes its serial number and creation time into
    /// `file_id`, and a program that wrote the file again writes neither.
    ///
    /// Expected behaviour: the serial number and creation time come back
    /// whole, and a file with no `file_id` leaves both unset.
    #[test]
    fn a_file_id_serial_and_creation_time_come_back_and_absent_ones_stay_unset() {
        let mut ride = crate::fit_synthetic::outdoor_ride();
        ride.device = Some((1, 3_990));
        ride.serial = Some(3_912_345_678);
        ride.time_created = Some(1_773_471_000);
        let activity = parse_fit_activity(&ride.to_fit()).expect("a readable FIT");
        assert_eq!(activity.serial_number, Some(3_912_345_678));
        assert_eq!(activity.time_created, Some(1_773_471_000));

        let bare = parse_fit_activity(&crate::fit_synthetic::outdoor_ride().to_fit()).unwrap();
        assert_eq!(bare.serial_number, None);
        assert_eq!(bare.time_created, None);
    }

    #[test]
    fn the_laps_of_a_file_come_back_in_order_with_their_figures() {
        use crate::fit_synthetic::Lap;
        let mut ride = crate::fit_synthetic::outdoor_ride();
        ride.laps = vec![
            Lap {
                start: 0,
                elapsed_secs: 10.0,
                timer_secs: Some(9.0),
                distance: Some(60.0),
                avg_speed: Some(6.0),
                avg_heart_rate: Some(125),
                avg_power: Some(205),
                max_power: Some(209),
            },
            Lap {
                start: 10,
                elapsed_secs: 20.0,
                ..Lap::default()
            },
        ];
        let laps = parse_fit_activity(&ride.to_fit()).unwrap().laps;
        assert_eq!(laps.len(), 2);
        assert_eq!(laps[0].start_unix, ride.start_unix);
        assert_eq!(laps[0].elapsed_secs, Some(10.0));
        assert_eq!(laps[0].timer_secs, Some(9.0));
        assert_eq!(laps[0].distance, Some(60.0));
        assert_eq!(laps[0].avg_speed, Some(6.0));
        assert_eq!(laps[0].avg_heart_rate, Some(125.0));
        assert_eq!(laps[0].avg_power, Some(205.0));
        assert_eq!(laps[0].max_power, Some(209.0));
        assert_eq!(laps[1].start_unix, ride.start_unix + 10);
        assert_eq!(laps[1].distance, None);
        assert_eq!(laps[1].avg_power, None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_file_with_no_lap_message_has_no_laps() {
        assert!(ride_with(None).laps.is_empty());
    }

    #[test]
    fn the_athletes_thresholds_and_profile_come_back_out_of_the_file() {
        let activity = ride_with(Some(crate::fit_synthetic::Thresholds {
            ftp: Some(251),
            threshold_hr: Some(177),
            max_hr: Some(199),
            resting_hr: Some(56),
            weight_kg: Some(79.0),
            hr_calc_type: Some(3),
            pwr_calc_type: Some(1),
            hr_zone_bounds: vec![120, 140, 155, 170, 199],
        }));

        let found = activity.thresholds.expect("thresholds");
        assert_eq!(found.ftp, Some(251.0));
        assert_eq!(found.threshold_hr, Some(177.0));
        assert_eq!(found.max_hr, Some(199.0));
        assert_eq!(found.resting_hr, Some(56.0));
        assert_eq!(found.weight_kg, Some(79.0));
        assert_eq!(found.hr_calc_type, Some(3));
        assert_eq!(found.pwr_calc_type, Some(1));
        assert_eq!(found.hr_zone_bounds, [120.0, 140.0, 155.0, 170.0, 199.0]);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_figure_the_file_leaves_unset_is_none_not_zero() {
        let activity = ride_with(Some(crate::fit_synthetic::Thresholds {
            ftp: Some(251),
            ..Default::default()
        }));

        let found = activity.thresholds.expect("thresholds");
        assert_eq!(found.ftp, Some(251.0));
        assert_eq!(found.threshold_hr, None);
        assert_eq!(found.max_hr, None);
        assert_eq!(found.weight_kg, None);
        assert_eq!(found.resting_hr, None);
        assert!(found.hr_zone_bounds.is_empty());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_file_with_none_of_the_messages_has_no_thresholds() {
        assert_eq!(ride_with(None).thresholds, None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_indoor_ride_has_no_position_or_altitude_series() {
        let ride = super::super::fit_synthetic::indoor_ride();
        let activity = parse_fit_activity(&ride.to_fit()).expect("a readable FIT");

        assert_eq!(activity.sub_sport, Some(6));
        assert_eq!(activity.totals.ascent, None);
        let streams = activity.streams();
        assert_eq!(
            kinds(&streams),
            [
                "time",
                "heartrate",
                "watts",
                "cadence",
                "distance",
                "velocity_smooth"
            ]
        );
        assert!(streams.iter().all(|s| s.data.len() == 30));
    }

    /// Scenario: a ride loses its fix and its heart rate strap for a second.
    ///
    /// Expected behaviour: that second is a gap in those series and the series
    /// keep their length, so the others stay aligned with `time`.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_second_with_no_reading_is_a_gap_and_keeps_the_series_aligned() {
        let mut ride = super::super::fit_synthetic::outdoor_ride();
        ride.samples[7].position = None;
        ride.samples[7].heart_rate = None;
        ride.samples[8].altitude = Some(-20.0);
        let activity = parse_fit_activity(&ride.to_fit()).expect("a readable FIT");

        let streams = activity.streams();
        assert!(streams.iter().all(|s| s.data.len() == 30));
        assert_eq!(stream(&streams, "heartrate").data[7], None);
        assert_eq!(stream(&streams, "heartrate").data[8], Some(128.0));
        let latlng = stream(&streams, "latlng");
        assert_eq!(latlng.data[7], None);
        assert_eq!(latlng.data2.as_ref().unwrap()[7], None);
        assert!(latlng.data[6].is_some() && latlng.data[8].is_some());
        assert!(
            stream(&streams, "altitude").data[8].is_some_and(|v| (v + 20.0).abs() < 0.2),
            "a reading below sea level is a reading"
        );
    }

    #[test]
    fn an_unreadable_activity_fit_is_an_error_not_an_empty_activity() {
        assert!(matches!(parse_fit_activity(&[]), Err(FitParseError::Empty)));
        let good = super::super::fit_synthetic::outdoor_ride().to_fit();
        let mut flipped = good.clone();
        let last = flipped.len() - 1;
        flipped[last] ^= 0xFF;
        for data in [
            flipped,
            good[..good.len() / 2].to_vec(),
            b"not a fit file".to_vec(),
        ] {
            assert!(matches!(
                parse_fit_activity(&data),
                Err(FitParseError::Decode(_))
            ));
        }
        for data in oversized_headers() {
            assert!(matches!(
                parse_fit_activity(&data),
                Err(FitParseError::Decode(_))
            ));
        }
    }

    /// A header that claims 255 bytes in a 20-byte file, with a set and with a
    /// zero header CRC, the two branches the decoder slices the header on.
    fn oversized_headers() -> [Vec<u8>; 2] {
        let header = |crc: [u8; 2]| {
            let mut data = vec![255, 0x20, 0x54, 0x08, 0, 0, 0, 0, b'.', b'F', b'I', b'T'];
            data.extend_from_slice(&crc);
            data.extend_from_slice(&[0; 6]);
            data
        };
        [header([0x12, 0x34]), header([0, 0])]
    }

    /// Scenario: an uploaded file's header claims more bytes than the file
    /// holds. The batch that downloads strength sets walks every activity in one
    /// job, so a panic here stops it at the same activity on every retry.
    ///
    /// Expected behaviour: each parser returns a decode error and does not panic.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_header_larger_than_the_file_is_a_decode_error_not_a_panic() {
        for data in oversized_headers() {
            assert!(matches!(
                super::parse_fit_strength_sets(&data),
                Err(super::FitParseError::Decode(_))
            ));
            assert!(matches!(
                super::parse_fit_track(&data),
                Err(super::FitParseError::Decode(_))
            ));
        }
    }

    fn candidates(slots: &[u16]) -> fitparser::Value {
        fitparser::Value::Array(slots.iter().map(|v| fitparser::Value::UInt16(*v)).collect())
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn top_candidate_is_the_first_slot() {
        assert_eq!(top_candidate(&candidates(&[0, 24, 0xFFFE])), Some(0));
        assert_eq!(top_candidate(&candidates(&[23, 0xFFFE, 7])), Some(23));
        assert_eq!(top_candidate(&candidates(&[27, 6, 0xFFFE])), Some(27));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_unrecognised_set_stays_unknown_rather_than_its_last_candidate() {
        assert_eq!(
            top_candidate(&candidates(&[0xFFFE, 0xFFFE, 7])),
            Some(0xFFFE)
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_invalid_first_slot_is_no_category() {
        assert_eq!(top_candidate(&candidates(&[0xFFFF, 0xFFFF, 0xFFFF])), None);
        assert_eq!(top_candidate(&candidates(&[0xFFFF, 7, 0xFFFF])), None);
        assert_eq!(top_candidate(&candidates(&[])), None);
        assert_eq!(top_candidate(&fitparser::Value::UInt16(0xFFFF)), None);
    }

    /// A field holding one slot is not an array once decoded. Asked for numeric
    /// enum values, fitparser hands its value over as `SInt64`.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_single_slot_is_its_own_candidate() {
        assert_eq!(top_candidate(&fitparser::Value::SInt64(28)), Some(28));
        assert_eq!(top_candidate(&fitparser::Value::SInt64(0)), Some(0));
        assert_eq!(
            top_candidate(&fitparser::Value::SInt64(0xFFFE)),
            Some(0xFFFE)
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_single_slot_outside_the_category_range_is_no_category() {
        assert_eq!(top_candidate(&fitparser::Value::SInt64(0xFFFF)), None);
        assert_eq!(top_candidate(&fitparser::Value::SInt64(-1)), None);
        assert_eq!(top_candidate(&fitparser::Value::SInt64(0x1_0000)), None);
    }

    /// The FIT CRC-16 the SDK specifies, over the header and over the file.
    fn fit_crc(bytes: &[u8]) -> u16 {
        const TABLE: [u16; 16] = [
            0x0000, 0xCC01, 0xD801, 0x1400, 0xF001, 0x3C00, 0x2800, 0xE401, 0xA001, 0x6C00, 0x7800,
            0xB401, 0x5000, 0x9C01, 0x8801, 0x4400,
        ];
        bytes.iter().fold(0u16, |crc, byte| {
            let tmp = TABLE[(crc & 0xF) as usize];
            let crc = (crc >> 4) & 0x0FFF;
            let crc = crc ^ tmp ^ TABLE[(byte & 0xF) as usize];
            let tmp = TABLE[(crc & 0xF) as usize];
            let crc = (crc >> 4) & 0x0FFF;
            crc ^ tmp ^ TABLE[((byte >> 4) & 0xF) as usize]
        })
    }

    /// A FIT file of `Set` messages. Local message 0 writes `category` with
    /// one slot and local message 1 with three, which is how a watch that
    /// ranks candidates writes it.
    pub(crate) fn fit_file(sets: &[(u8, u8, u16, &[u16])]) -> Vec<u8> {
        const SET: u16 = 225;
        let definition = |local: u8, slots: u8| {
            let mut bytes = vec![0x40 | local, 0, 0];
            bytes.extend_from_slice(&SET.to_le_bytes());
            bytes.push(3);
            bytes.extend_from_slice(&[5, 1, 0x00]); // set_type, enum
            bytes.extend_from_slice(&[3, 2, 0x84]); // repetitions, uint16
            bytes.extend_from_slice(&[7, 2 * slots, 0x84]); // category, uint16[]
            bytes
        };

        let mut data = definition(0, 1);
        data.extend(definition(1, 3));
        for (local, set_type, reps, category) in sets {
            data.push(*local);
            data.push(*set_type);
            data.extend_from_slice(&reps.to_le_bytes());
            for slot in *category {
                data.extend_from_slice(&slot.to_le_bytes());
            }
        }

        let mut file = vec![14, 0x20];
        file.extend_from_slice(&2132u16.to_le_bytes());
        file.extend_from_slice(&(data.len() as u32).to_le_bytes());
        file.extend_from_slice(b".FIT");
        let header_crc = fit_crc(&file);
        file.extend_from_slice(&header_crc.to_le_bytes());
        file.extend(data);
        let file_crc = fit_crc(&file);
        file.extend_from_slice(&file_crc.to_le_bytes());
        file
    }

    /// Scenario: a device writes a set's `category` as a single `uint16`. The
    /// decoder turns a one-slot enum into its name, `"squat"`, which no slot
    /// reader takes, so the set was stored as no category at all.
    ///
    /// Expected behaviour: the one slot is the category, the three-slot form
    /// still reads its first slot, and a rest set still reads as rest.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_set_written_with_one_category_slot_keeps_its_category() {
        // The file carries FIT's own `set_type`, where 1 is active and 0 rest.
        let file = fit_file(&[
            (0, 1, 5, &[28]),
            (0, 0, 0xFFFF, &[0xFFFF]),
            (1, 1, 8, &[0, 24, 0xFFFE]),
        ]);

        let sets = parse_fit_strength_sets(&file).expect("the file decodes");

        let read: Vec<(u16, u8, Option<u16>)> = sets
            .iter()
            .map(|s| (s.exercise_category, s.set_type, s.repetitions))
            .collect();
        assert_eq!(
            read,
            vec![(28, 0, Some(5)), (0xFFFF, 1, None), (0, 0, Some(8))]
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_exercise_display_name() {
        assert_eq!(exercise_display_name(0, None), "Bench Press");
        assert_eq!(exercise_display_name(28, None), "Squat");
        assert_eq!(exercise_display_name(7, Some(0xFFF0)), "Curl");
        assert_eq!(exercise_display_name(0, Some(6)), "Dumbbell Bench Press");
        assert_eq!(exercise_display_name(0, None), "Bench Press");
        assert_eq!(exercise_display_name(0xFFFF, None), "Unknown Exercise");
        assert_eq!(exercise_display_name(99, None), "Exercise 99");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_muscle_groups() {
        let groups = exercise_muscle_groups(0); // Bench Press
        assert!(groups.iter().any(|g| g.slug == "chest" && g.intensity == 2));
        assert!(
            groups
                .iter()
                .any(|g| g.slug == "triceps" && g.intensity == 2)
        );
        assert!(
            groups
                .iter()
                .any(|g| g.slug == "deltoids" && g.intensity == 1)
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_aggregate_muscle_groups() {
        let sets = vec![
            FitExerciseSet {
                set_order: 0,
                exercise_category: 0, // Bench Press
                exercise_name: None,
                set_type: 0, // active
                repetitions: Some(10),
                weight_kg: Some(60.0),
                duration_secs: None,
                start_time: None,
                corrected_from: None,
            },
            FitExerciseSet {
                set_order: 1,
                exercise_category: 7, // Curl
                exercise_name: None,
                set_type: 0, // active
                repetitions: Some(12),
                weight_kg: Some(15.0),
                duration_secs: None,
                start_time: None,
                corrected_from: None,
            },
        ];

        let groups = aggregate_muscle_groups(&sets);
        assert!(groups.iter().any(|g| g.slug == "chest" && g.intensity == 2));
        assert!(
            groups
                .iter()
                .any(|g| g.slug == "biceps" && g.intensity == 2)
        );
        assert!(
            groups
                .iter()
                .any(|g| g.slug == "forearm" && g.intensity == 1)
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_rest_sets_excluded_from_muscle_groups() {
        let sets = vec![FitExerciseSet {
            set_order: 0,
            exercise_category: 0,
            exercise_name: None,
            set_type: 1, // rest
            repetitions: None,
            weight_kg: None,
            duration_secs: Some(60.0),
            start_time: None,
            corrected_from: None,
        }];

        let groups = aggregate_muscle_groups(&sets);
        assert!(groups.is_empty());
    }

    /// One flipped byte in the trailing CRC fails the whole file, and that
    /// must read as a decode failure, never as a file with no sets.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_file_with_a_broken_crc_is_a_decode_error() {
        let mut file = fit_file(&[(0, 1, 5, &[28])]);
        let last = file.len() - 1;
        file[last] ^= 0xFF;

        assert!(matches!(
            parse_fit_strength_sets(&file),
            Err(FitParseError::Decode(_))
        ));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_parse_fit_strength_sets_empty_is_error() {
        match parse_fit_strength_sets(&[]) {
            Err(FitParseError::Empty) => {}
            other => panic!("expected Empty error, got {:?}", other),
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_parse_fit_strength_sets_malformed_is_decode_error() {
        // Non-empty but invalid FIT header should fail decoding.
        match parse_fit_strength_sets(&[0u8; 16]) {
            Err(FitParseError::Decode(_)) => {}
            other => panic!("expected Decode error, got {:?}", other),
        }
    }

    /// Scenario: a pool swim's per-length structure lives only in its FIT
    /// file, since the activity record carries a count and a pool length.
    ///
    /// Expected behaviour: every length in file order, the idle one kept where
    /// the rest fell, with its stroke, stroke count and times as written, and
    /// the session's pool length in metres.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_pool_swim_reads_back_its_lengths_and_pool_length() {
        let swim = parse_fit_pool_swim(&super::pool_swim_fit()).expect("a readable FIT");
        assert_eq!(swim.pool_length_m, Some(25.0));

        let read: Vec<(Option<u8>, Option<u8>, Option<u16>)> = swim
            .lengths
            .iter()
            .map(|l| (l.length_type, l.swim_stroke, l.total_strokes))
            .collect();
        assert_eq!(
            read,
            vec![
                (Some(1), Some(0), Some(18)),
                (Some(1), Some(0), Some(19)),
                (Some(0), None, None),
                (Some(1), Some(2), Some(14)),
                (Some(1), Some(2), Some(15)),
            ]
        );

        let first = &swim.lengths[0];
        assert_eq!(first.start_time, Some(1_100_000_000 + 631_065_600));
        assert_eq!(first.total_elapsed_time, Some(25.0));
        assert_eq!(first.total_timer_time, Some(25.0));
        assert_eq!(first.avg_speed, Some(1.0));
        assert_eq!(swim.lengths[2].avg_speed, None);
        assert_eq!(swim.lengths[3].total_elapsed_time, Some(32.0));
        assert_eq!(swim.lengths[4].avg_speed, Some(0.8));

        let starts: Vec<i64> = swim.lengths.iter().filter_map(|l| l.start_time).collect();
        assert!(starts.windows(2).all(|w| w[0] < w[1]), "{starts:?}");
    }

    /// A ride has no lengths and no pool, and that is a valid reading rather
    /// than an error, which is also how an open-water swim reads.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_ride_reads_as_no_lengths_and_no_pool() {
        let swim = parse_fit_pool_swim(&super::recorded_ride_fit()).expect("a readable FIT");
        assert!(swim.lengths.is_empty());
        assert_eq!(swim.pool_length_m, None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_pool_swim_from_empty_bytes_is_empty() {
        assert!(matches!(
            parse_fit_pool_swim(&[]),
            Err(FitParseError::Empty)
        ));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_truncated_pool_swim_is_a_decode_error_not_fewer_lengths() {
        let data = super::pool_swim_fit();
        for cut in [data.len() - 1, data.len() / 2, 20] {
            assert!(
                matches!(
                    parse_fit_pool_swim(&data[..cut]),
                    Err(FitParseError::Decode(_))
                ),
                "cut at {cut}"
            );
        }
        let header = oversized_headers();
        assert!(matches!(
            parse_fit_pool_swim(&header[0]),
            Err(FitParseError::Decode(_))
        ));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn swim_strokes_are_named_by_the_profile_number() {
        let names: Vec<String> = (0..=6).map(swim_stroke_display_name).collect();
        assert_eq!(
            names,
            [
                "Freestyle",
                "Backstroke",
                "Breaststroke",
                "Butterfly",
                "Drill",
                "Mixed",
                "IM"
            ]
        );
        assert_eq!(swim_stroke_display_name(42), "Stroke 42");
    }
}

#[cfg(test)]
mod peek_tests {
    use super::{FitParseError, FitPeek, parse_fit_activity, peek};
    use crate::fit_synthetic::{Leg, indoor_ride, outdoor_ride};

    /// What a full decode says about the ride, in the peek's shape.
    fn decoded(data: &[u8]) -> FitPeek {
        let activity = parse_fit_activity(data).unwrap();
        FitPeek {
            start_unix: Some(activity.start_unix),
            utc_offset_secs: activity.utc_offset_secs,
            sport: activity.sport,
            sub_sport: activity.sub_sport,
            serial_number: activity.serial_number,
            time_created: activity.time_created,
            records: u32::try_from(activity.samples.len()).unwrap(),
            positioned: activity.samples.iter().any(|s| s.position.is_some()),
        }
    }

    /// Scenario: rides recorded outdoors, indoors, by a device that names its
    /// serial number, and as a multisport file of two sports.
    ///
    /// Expected behaviour: the peek reads the same start, clock, sport and
    /// device figures as a full decode, so a scan matches a file to the ride
    /// its store would match.
    #[test]
    fn a_peek_reads_the_ride_a_decode_reads() {
        let mut device = outdoor_ride();
        device.device = Some((1, 3_990));
        device.serial = Some(3_456_789_012);
        device.time_created = Some(device.start_unix + 4_000);
        let mut multisport = outdoor_ride();
        multisport.legs.push(Leg {
            sport: 1,
            sub_sport: 0,
            totals: multisport.totals.clone(),
        });
        for ride in [outdoor_ride(), indoor_ride(), device, multisport] {
            let data = ride.to_fit();
            assert_eq!(peek(&data).unwrap(), decoded(&data));
        }
        assert!(peek(&outdoor_ride().to_fit()).unwrap().positioned);
        assert!(!peek(&indoor_ride().to_fit()).unwrap().positioned);
    }

    /// Scenario: a ride cut short, and an empty file.
    ///
    /// Expected behaviour: both are errors, as a full decode makes them.
    #[test]
    fn a_damaged_file_does_not_peek() {
        let ride = outdoor_ride().to_fit();
        assert!(matches!(peek(&ride[..600]), Err(FitParseError::Decode(_))));
        assert!(matches!(peek(&[]), Err(FitParseError::Empty)));
    }
}
