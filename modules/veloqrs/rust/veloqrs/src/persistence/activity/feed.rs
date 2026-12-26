//! Feed cards and activity records built from stored bodies.

use super::*;
use crate::persistence::Origin;
use rusqlite::Connection;

/// A stored body typed under the key it is stored by. The payload's own id
/// can differ from the key for an activity the device recorded and later
/// uploaded, and a payload with no id at all is still read.
fn stored_record(key: &str, raw: &str) -> Option<crate::net::types::ActivityRecord> {
    let mut value: serde_json::Value = serde_json::from_str(raw).ok()?;
    value
        .as_object_mut()?
        .insert("id".into(), serde_json::Value::String(key.to_string()));
    serde_json::from_value(value).ok()
}

/// The verdict a stored body makes on its activity, for a screen that shows
/// the activity alone. A body that will not parse makes no stub.
pub(crate) fn stub_of(
    conn: &Connection,
    key: &str,
    raw: &str,
    key_held: bool,
) -> crate::net::garmin_swap::FfiStubVerdict {
    stored_record(key, raw).map_or(crate::net::garmin_swap::FfiStubVerdict::NotStub, |body| {
        crate::net::garmin_swap::stub_verdict(&body, key_held, || {
            crate::persistence::ride_sources::garmin_id_of(conn, key)
        })
    })
}

/// A stored body typed as one feed card draws it.
pub(crate) fn feed_card(
    linked_garmin_id: impl FnOnce() -> Option<i64>,
    key: &str,
    intervals_web_id: Option<String>,
    raw: &str,
    key_held: bool,
    figures: Option<Origin>,
) -> Option<crate::FfiFeedCard> {
    let body = stored_record(key, raw)?;
    let has_stream = |kind: &str| {
        body.stream_types
            .as_ref()
            .is_some_and(|types| types.iter().any(|t| t == kind))
    };
    let stub = crate::net::garmin_swap::stub_verdict(&body, key_held, linked_garmin_id);
    let sport = body.activity_type.as_deref().unwrap_or_default();
    let cadence = body
        .average_cadence
        .map(|stored| crate::sport::cadence_per_minute(sport, stored));
    let cadence_unit = body
        .average_cadence
        .map(|_| cadence_unit(sport).to_string());
    let max_power = body.peak_power();
    let average_speed = crate::persistence::feed_match::shown_average_speed(
        body.distance,
        body.moving_time.map(|t| t as f64),
        body.average_speed,
    );
    let (average_pace_metric_text, average_pace_imperial_text) = average_speed
        .and_then(|speed| crate::units::sport_pace_text(speed, sport))
        .unzip();
    Some(crate::FfiFeedCard {
        has_gps: has_stream("latlng"),
        has_altitude: has_stream("altitude"),
        intervals_web_id,
        sport_type: body.activity_type,
        name: body.name.unwrap_or_default(),
        start_date_local: body.start_date_local.unwrap_or_default(),
        distance: body.distance,
        moving_time: body.moving_time.map(|t| t as f64),
        elevation_gain: body.total_elevation_gain,
        avg_hr: body.average_heartrate,
        avg_power: body.icu_average_watts,
        training_load: body.icu_training_load,
        calories: body.calories,
        has_weather: body.has_weather.unwrap_or(false),
        average_weather_temp: body.average_weather_temp,
        skyline: body.skyline_chart_bytes.as_deref().and_then(decode_skyline),
        source: crate::persistence::library_sources::FfiSourceKind::Intervals,
        sync_failure: None,
        stub,
        heatmap_hidden: false,
        watch_question_open: false,
        labels: Vec::new(),
        imagery_sharp: None,
        average_speed,
        average_pace_metric_text,
        average_pace_imperial_text,
        max_speed: body.max_speed,
        max_hr: body.max_heartrate,
        max_power,
        normalised_power: body.icu_weighted_avg_watts,
        intensity: body.icu_intensity,
        cadence,
        cadence_unit,
        elapsed_time: body.elapsed_time.map(|t| t as f64),
        effort: body.icu_rpe,
        feel: body.feel,
        device_name: body.device_name,
        id: body.id,
        figures_origin: match figures {
            Some(Origin::Source(kind)) => Some(kind),
            Some(Origin::Veloq) | None => None,
        },
        computed_here: figures == Some(Origin::Veloq),
        terrain_pose: None,
        terrain_pose_panel: None,
    })
}

/// The unit a sport's cadence is counted in: steps per minute for a foot
/// sport, revolutions per minute otherwise.
fn cadence_unit(sport: &str) -> &'static str {
    match crate::sport::cadence_unit(sport) {
        crate::FfiCadenceUnit::StepsPerMinute => "spm",
        _ => "rpm",
    }
}

/// A stored body typed as the detail screen reads it, under the key it is
/// stored by.
pub(crate) fn activity_record(key: &str, raw: &str) -> Option<crate::FfiActivityRecord> {
    let body = stored_record(key, raw)?;
    let positive = |v: Option<f64>| v.filter(|v| v.is_finite()).unwrap_or(0.0).max(0.0);
    let max_power = body.peak_power();
    Some(crate::FfiActivityRecord {
        is_detail: body.is_detail(),
        feels_like: body.feels_like(),
        moving_time: body
            .moving_time
            .map_or(0, |t| u32::try_from(t.max(0)).unwrap_or(u32::MAX)),
        distance: positive(body.distance),
        elevation_gain: positive(body.total_elevation_gain),
        hr_recovery: body.icu_hrr.and_then(|r| r.hrr),
        decoupling: body.decoupling.filter(|d| d.is_finite()),
        has_weather: body.has_weather.unwrap_or(false),
        stream_types: body.stream_types.unwrap_or_default(),
        id: body.id,
        name: body.name,
        sport_type: body.activity_type,
        start_date_local: body.start_date_local,
        description: body.description,
        device_name: body.device_name,
        avg_hr: body.average_heartrate,
        max_hr: body.max_heartrate,
        avg_power: body.icu_average_watts,
        max_power,
        calories: body.calories,
        training_load: body.icu_training_load,
        intensity: body.icu_intensity,
        ftp: body.icu_ftp,
        eftp: body.icu_pm_ftp_watts,
        trimp: body.trimp,
        strain_score: body.strain_score,
        efficiency_factor: body.icu_efficiency_factor,
        weather_temp: body.average_weather_temp,
        sensor_temp: body.average_temp,
        wind_speed: body.average_wind_speed,
    })
}

impl PersistentEngine {
    /// The feed's card read, on this engine's own connection, for the gate
    /// that measures what each screen read hands across. The app reads it
    /// through the reader pool.
    #[doc(hidden)]
    pub fn feed_cards(
        &self,
        query: &crate::FfiActivityBodiesQuery,
    ) -> SqlResult<crate::FfiFeedCardsPage> {
        pooled::feed_card_page(&self.db, query)
    }
}

const SKYLINE_ZONE_COUNT: u64 = 7;

/// A protobuf varint at `pos`, and the position after it. None when the
/// buffer ends first or the varint runs past ten bytes.
fn read_varint(buf: &[u8], mut pos: usize) -> Option<(u64, usize)> {
    let mut value = 0u64;
    for shift in (0..70).step_by(7) {
        let byte = *buf.get(pos)?;
        pos += 1;
        value |= u64::from(byte & 0x7f) << shift;
        if byte & 0x80 == 0 {
            return Some((value, pos));
        }
    }
    None
}

fn read_packed(buf: &[u8], mut pos: usize, end: usize) -> Option<Vec<u64>> {
    let mut values = Vec::new();
    while pos < end {
        let (value, next) = read_varint(buf, pos)?;
        values.push(value);
        pos = next;
    }
    Some(values)
}

/// The skyline intervals.icu stores as base64 protobuf: field 2 the seconds
/// of each step, field 4 its zone, field 5 the basis (2 is heart rate, any
/// other value power). None when either array is missing or the bytes do not
/// parse. Unknown fields are skipped, and a step with no pair in the other
/// array is dropped.
pub(crate) fn decode_skyline(encoded: &str) -> Option<crate::FfiSkyline> {
    use base64::Engine as _;
    let buf = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .ok()?;
    let (mut durations, mut zones, mut basis) = (Vec::new(), Vec::new(), 1u64);
    let mut pos = 0;
    while pos < buf.len() {
        let (tag, next) = read_varint(&buf, pos)?;
        pos = next;
        match tag & 7 {
            0 => {
                let (value, next) = read_varint(&buf, pos)?;
                pos = next;
                if tag >> 3 == 5 {
                    basis = value;
                }
            }
            2 => {
                let (length, next) = read_varint(&buf, pos)?;
                let end = next.checked_add(usize::try_from(length).ok()?)?;
                if end > buf.len() {
                    return None;
                }
                match tag >> 3 {
                    2 => durations = read_packed(&buf, next, end)?,
                    4 => zones = read_packed(&buf, next, end)?,
                    _ => {}
                }
                pos = end;
            }
            _ => break,
        }
    }
    let intervals: Vec<crate::FfiSkylineZone> = durations
        .iter()
        .zip(&zones)
        .map(|(seconds, zone)| crate::FfiSkylineZone {
            zone: u32::try_from((*zone).clamp(1, SKYLINE_ZONE_COUNT)).unwrap_or(1),
            seconds: u32::try_from(*seconds).unwrap_or(u32::MAX),
        })
        .collect();
    if intervals.is_empty() {
        return None;
    }
    let mut totals = std::collections::BTreeMap::<u32, u32>::new();
    for step in &intervals {
        let total = totals.entry(step.zone).or_insert(0);
        *total = total.saturating_add(step.seconds);
    }
    Some(crate::FfiSkyline {
        basis: if basis == 2 {
            crate::FfiSkylineBasis::HeartRate
        } else {
            crate::FfiSkylineBasis::Power
        },
        intervals,
        zones: totals
            .into_iter()
            .filter(|(_, seconds)| *seconds > 0)
            .map(|(zone, seconds)| crate::FfiSkylineZone { zone, seconds })
            .collect(),
    })
}
