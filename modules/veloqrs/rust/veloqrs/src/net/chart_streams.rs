//! A stored stream body as the typed series the detail charts read.
//!
//! The body is the intervals.icu array, or one rebuilt from the stored track.
//! It is parsed here once, and the series cross the bridge as float buffers
//! rather than as the JSON text for the JavaScript thread to parse again.

use crate::FfiActivityStreams;
use crate::metrics::grade_cost::grade_percent;
use crate::net::types::{ParsedStreams, StreamDto, parse_streams};
use tracematch::geo_utils::haversine_distance;

/// The series in a stream body for an activity of `sport`, or `None` when the
/// body is not a stream array, which reads as nothing stored so the caller
/// refetches it.
pub fn chart_streams_from_body(body: &str, sport: &str) -> Option<FfiActivityStreams> {
    chart_streams_in_shape(body, sport, false)
}

/// [`chart_streams_from_body`] in either shape: float runs, or with `packed`
/// each series in the store's own quantised encoding. This is the one reader
/// of a body into the answer, so the two shapes cannot drift apart.
pub fn chart_streams_in_shape(body: &str, sport: &str, packed: bool) -> Option<FfiActivityStreams> {
    let raw: Vec<StreamDto> = match serde_json::from_str(body) {
        Ok(raw) => raw,
        Err(error) => {
            log::warn!("[Streams] a stored stream body did not parse: {error}");
            return None;
        }
    };
    Some(encode_chart_streams_in_shape(
        &parse_streams(raw),
        sport,
        packed,
    ))
}

/// The wire form of parsed streams: little-endian floats per series, and the
/// engine's track encoding for the coordinates. Cadence is in the sport's
/// cadence unit, the one the activity summary gives.
pub fn encode_chart_streams(parsed: &ParsedStreams, sport: &str) -> FfiActivityStreams {
    encode_chart_streams_in_shape(parsed, sport, false)
}

/// The counts per unit a packed series is quantised at, by the answer's field
/// name. The stored series keep the codec's own scale for their kind; altitude
/// is the track's decimetre, and pace, a quotient of two stored values, takes
/// a thousandth of a minute a kilometre so the quantisation stays below what a
/// chart can show.
pub fn packed_scale(field: &str) -> f64 {
    match field {
        "altitude" => 10.0,
        "gap" => 1000.0,
        other => crate::persistence::codec::series_scale(other),
    }
}

/// [`encode_chart_streams`], with `packed` answering every series but the
/// track in the store's quantised encoding, which records its own sample count
/// and scale. A gap stays a gap and an absent series an empty buffer.
pub fn encode_chart_streams_in_shape(
    parsed: &ParsedStreams,
    sport: &str,
    packed: bool,
) -> FfiActivityStreams {
    let series = |field: &str, values: &mut dyn Iterator<Item = f64>| {
        if !packed {
            return floats(values);
        }
        let samples: Vec<Option<f64>> = values.map(|v| v.is_finite().then_some(v)).collect();
        if samples.is_empty() {
            return Vec::new();
        }
        crate::persistence::codec::encode_series(&samples, packed_scale(field))
    };
    let latlng = if parsed.latlng.is_empty() {
        Vec::new()
    } else {
        let points: Vec<crate::GpsPoint> = parsed
            .latlng
            .iter()
            .map(|[lat, lng]| crate::GpsPoint::new(*lat, *lng))
            .collect();
        crate::persistence::codec::encode_polyline(&points)
    };
    let grade = grade_of(parsed);
    FfiActivityStreams {
        latlng,
        time: series("time", &mut parsed.time.iter().map(|t| *t as f64)),
        altitude: series("altitude", &mut parsed.altitude.iter().copied()),
        heartrate: series("heartrate", &mut parsed.heartrate.iter().copied()),
        watts: series("watts", &mut parsed.watts.iter().copied()),
        cadence: series(
            "cadence",
            &mut parsed
                .cadence
                .iter()
                .map(|c| crate::sport::cadence_per_minute(sport, *c)),
        ),
        velocity_smooth: series(
            "velocity_smooth",
            &mut parsed.velocity_smooth.iter().copied(),
        ),
        distance: series("distance", &mut parsed.distance.iter().copied()),
        grade_smooth: series("grade_smooth", &mut grade.iter().copied()),
        temp: series("temp", &mut parsed.temp.iter().copied()),
        weather_temp: series("weather_temp", &mut parsed.weather_temp.iter().copied()),
        feels_like: series("feels_like", &mut parsed.feels_like.iter().copied()),
        wind_speed: series("wind_speed", &mut parsed.wind_speed.iter().copied()),
        wind_gust: series("wind_gust", &mut parsed.wind_gust.iter().copied()),
        wind_deg: series("wind_deg", &mut parsed.wind_deg.iter().copied()),
        wbal: series("wbal", &mut parsed.wbal.iter().copied()),
        gap: series("gap", &mut parsed.gap.iter().copied()),
        // A trackless activity has no hill to expect, and a simulated world
        // is indoors.
        no_elevation: !parsed.latlng.is_empty()
            && parsed.altitude.is_empty()
            && !crate::sport::is_virtual(sport),
        elevation_owed: false,
    }
}

/// Grade from the recorded elevation over the distance series, or over the
/// positions where the body holds none.
fn grade_of(parsed: &ParsedStreams) -> Vec<f64> {
    if parsed.distance.iter().any(|d| d.is_finite()) {
        return grade_percent(&parsed.distance, &parsed.altitude);
    }
    let mut along = 0.0;
    let mut distance = Vec::with_capacity(parsed.latlng.len());
    let mut last: Option<crate::GpsPoint> = None;
    for [lat, lng] in &parsed.latlng {
        let point = crate::GpsPoint::new(*lat, *lng);
        along += last.map_or(0.0, |from| haversine_distance(&from, &point));
        distance.push(along);
        last = Some(point);
    }
    grade_percent(&distance, &parsed.altitude)
}

fn floats(values: &mut dyn Iterator<Item = f64>) -> Vec<u8> {
    let mut out = Vec::new();
    for value in values {
        out.extend_from_slice(&value.to_le_bytes());
    }
    out
}

#[cfg(test)]
#[path = "tests/chart_streams.rs"]
mod tests;
