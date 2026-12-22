//! Parsers for the FIT files the engine reads: strength sets, a recording's
//! track and session totals, and a pool swim's lengths. Each decodes the file
//! once and returns the types `fit` declares.

use super::{
    FitExerciseSet, FitParseError, FitPoolLength, FitPoolSwim, FitRecording, FitWatchLift,
    STORED_ACTIVE, STORED_REST,
};
use veloq_import::fit::{
    decode, enum_number, finite_number, max_of, semicircles_to_degrees, sum_of,
};

/// The developer field a watch's data field writes on the session message: the
/// id of the Veloq session it followed, as a string.
pub const VELOQ_SESSION_FIELD: &str = "veloq_session";

/// The developer field a set message carries its side in: 0 none, 1 left, 2 right.
pub const SET_SIDE_FIELD: &str = "side";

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

/// The side each `set` message names in its developer field `side`, one entry per
/// message in file order, so entry `n` belongs to the set with `set_order` `n`. A
/// file with no such field, or a set whose value is 0, reads as no side.
pub fn parse_fit_set_sides(
    data: &[u8],
) -> Result<Vec<Option<crate::fit::strength::SetSide>>, FitParseError> {
    if data.is_empty() {
        return Err(FitParseError::Empty);
    }
    let records = decode(data)?;
    Ok(records
        .iter()
        .filter(|record| record.kind() == fitparser::profile::MesgNum::Set)
        .map(|record| {
            record
                .fields()
                .iter()
                .find(|field| field.name() == SET_SIDE_FIELD)
                .and_then(|field| match field.value() {
                    fitparser::Value::UInt8(v) => {
                        crate::fit::strength::SetSide::from_field_value(*v)
                    }
                    fitparser::Value::UInt8z(v) => {
                        crate::fit::strength::SetSide::from_field_value(*v)
                    }
                    _ => None,
                })
        })
        .collect())
}

/// The Veloq session a watch's file names, with its active sets in the order
/// the file holds them, from one decode. `None` for a file whose session
/// message carries no id, which is every file but one a watch's data field
/// followed a lift in. Rests are left out: each active set is one press of
/// the watch's lap button.
pub fn parse_fit_watch_lift(data: &[u8]) -> Result<Option<FitWatchLift>, FitParseError> {
    if data.is_empty() {
        return Err(FitParseError::Empty);
    }
    let records = decode(data)?;
    let Some(session_id) = named_session(&records) else {
        return Ok(None);
    };
    let active_sets = sets_from_records(&records)
        .into_iter()
        .filter(|set| set.set_type == STORED_ACTIVE)
        .collect();
    Ok(Some(FitWatchLift {
        session_id,
        active_sets,
    }))
}

/// The session id the first session message carries, its padding taken off.
fn named_session(records: &[fitparser::FitDataRecord]) -> Option<String> {
    records
        .iter()
        .filter(|record| record.kind() == fitparser::profile::MesgNum::Session)
        .flat_map(|record| record.fields())
        .find(|field| field.name() == VELOQ_SESSION_FIELD)
        .and_then(|field| match field.value() {
            fitparser::Value::String(text) => Some(text.trim_end_matches('\0').trim().to_string()),
            _ => None,
        })
        .filter(|id| !id.is_empty())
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
    if fit_value == i64::from(crate::fit::write::FIT_SET_TYPE_REST) {
        STORED_REST
    } else {
        STORED_ACTIVE
    }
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
pub(super) fn top_candidate(value: &fitparser::Value) -> Option<u16> {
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
