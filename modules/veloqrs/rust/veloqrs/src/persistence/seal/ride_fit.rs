//! A standard FIT file built from a ride's stored rows.
//!
//! A ride that keeps no original is held only as decoded rows, which nothing
//! but this engine reads. [`activity_fit`] writes those rows through the
//! engine's FIT writer, so the pack also carries a file other software opens.
//!
//! The file is an export. A restore reads `streams.bin` and never this file:
//! FIT stores altitude in 0.2 m steps where the rows hold 0.1 m, and carries no
//! census row.

use super::ride_bytes::{PackedRide, StreamRow};
use crate::fit::recording::{FfiRecordingFit, FfiRecordingLap, FfiRecordingStreams};
use crate::persistence::codec;
use crate::persistence::intervals::{FfiIntervalKind, parse_activity_intervals};

/// The stored series named `kind`, one entry per sample.
fn series(streams: &[StreamRow], kind: &str) -> Vec<Option<f64>> {
    streams
        .iter()
        .find(|s| s.kind == kind)
        .and_then(|s| codec::decode_series(&s.data))
        .unwrap_or_default()
}

/// The ride's track points, a corrected track without its elevation.
fn track_points(ride: &PackedRide) -> Vec<crate::GpsPoint> {
    ride.track
        .as_ref()
        .and_then(|t| {
            let points = codec::deserialize_points(&t.track_data).ok()?;
            // A corrected track has no elevation of the ride's own to write; a
            // held recorded series then supplies it.
            let corrected =
                t.elevation_source == i64::from(crate::persistence::ELEVATION_SOURCE_CORRECTED);
            Some(if corrected {
                crate::persistence::activities::without_elevation(points)
            } else {
                points
            })
        })
        .unwrap_or_default()
}

/// Seconds after the start of each sample, and the points when the ride has a
/// track. A track is timed by its own time index, else by the stored time
/// series, and only by one with an entry for each point; a ride with no track
/// takes its count from the stored time index. `None` when a track has no such
/// times, because a file written from them would number its points as if they
/// were a second apart.
fn clock(ride: &PackedRide, streams: &[StreamRow]) -> Option<(Vec<f64>, Vec<crate::GpsPoint>)> {
    let points = track_points(ride);
    let times: Option<Vec<f64>> = ride
        .time_stream
        .as_ref()
        .and_then(|t| codec::deserialize::<Vec<u32>>(&t.times).ok())
        .map(|t| t.into_iter().map(f64::from).collect::<Vec<f64>>())
        .filter(|t| !t.is_empty());
    let from_series: Vec<f64> = series(streams, "time")
        .into_iter()
        .map(|t| t.unwrap_or(f64::NAN))
        .collect();
    if !points.is_empty() {
        let time = times
            .filter(|t| t.len() == points.len())
            .or_else(|| {
                Some(from_series)
                    .filter(|t| t.len() == points.len() && t.iter().all(|s| s.is_finite()))
            })?;
        return Some((time, points));
    }
    let time = times.or_else(|| (!from_series.is_empty()).then_some(from_series))?;
    Some((time, Vec::new()))
}

/// Whether the ride holds a track that [`clock`] cannot time. Such a ride packs its rows but no
/// standard file. A ride with no track and no times has no rows to write at all, and is not this.
pub(crate) fn track_without_times(ride: &PackedRide) -> bool {
    !track_points(ride).is_empty() && clock(ride, &ride.streams).is_none()
}

/// A distance that accumulates: a sample with no reading keeps the last one.
fn held(mut distance: Vec<f64>) -> Vec<f64> {
    let mut last = 0.0;
    for d in &mut distance {
        if d.is_finite() {
            last = *d;
        } else {
            *d = last;
        }
    }
    distance
}

/// The first and last sample of a lap from `start` to `end` seconds. A lap's
/// samples run from its start up to its end, the sample at the end itself left
/// to the next lap so none is counted twice; the last lap keeps it. The last
/// sample is `None` for a lap that holds none.
fn sample_bounds(time: &[f64], start: f64, end: f64, last: bool) -> (u32, Option<u32>) {
    let first = time.partition_point(|t| *t < start);
    let past = time.partition_point(|t| if last { *t <= end } else { *t < end });
    let end_index = past
        .checked_sub(1)
        .filter(|e| *e >= first)
        .and_then(|e| u32::try_from(e).ok());
    (u32::try_from(first).unwrap_or(u32::MAX), end_index)
}

fn laps(ride: &PackedRide, streams: &FfiRecordingStreams) -> Vec<FfiRecordingLap> {
    let Some(body) = ride
        .interval_body
        .as_deref()
        .and_then(parse_activity_intervals)
    else {
        return Vec::new();
    };
    let found: Vec<_> = body
        .intervals
        .iter()
        .filter(|i| i.kind == FfiIntervalKind::Lap)
        .collect();
    if found.len() < 2 {
        return Vec::new();
    }
    let count = found.len();
    let mut moving = 0.0;
    let mut out = Vec::with_capacity(count);
    for (n, lap) in found.into_iter().enumerate() {
        let (Some(start), Some(end)) = (lap.start_time, lap.end_time) else {
            return Vec::new();
        };
        moving += lap.moving_time.unwrap_or(end - start);
        let (start_index, end_index) = sample_bounds(&streams.time, start, end, n + 1 == count);
        out.push(FfiRecordingLap {
            start_time: start,
            end_time: end,
            moving_end_time: moving,
            start_index,
            end_index,
        });
    }
    let last = streams.time.last().copied().unwrap_or(0.0);
    if out.iter().any(|l| l.end_time > last + 1.0) {
        return Vec::new();
    }
    out
}

/// The athlete's offset from UTC at the start, in seconds: the body's wall-clock
/// start less its UTC start. `None` when the body names either start in a form
/// that does not parse, so the stored start is then written as it is.
fn utc_offset_secs(body: Option<&super::ride_bytes::BodyRow>) -> Option<i64> {
    body_utc_offset_secs(&body?.raw)
}

/// [`utc_offset_secs`] of an activity body as the server sent it.
pub(crate) fn body_utc_offset_secs(raw: &str) -> Option<i64> {
    let raw: serde_json::Value = serde_json::from_str(raw).ok()?;
    let utc = chrono::DateTime::parse_from_rfc3339(raw.get("start_date")?.as_str()?).ok()?;
    let local = chrono::NaiveDateTime::parse_from_str(
        raw.get("start_date_local")?.as_str()?,
        "%Y-%m-%dT%H:%M:%S",
    )
    .ok()?;
    Some(local.and_utc().timestamp() - utc.timestamp())
}

/// The FIT file for a ride's rows, or `None` when the rows hold no start or no
/// samples to write.
#[must_use]
pub fn activity_fit(ride: &PackedRide) -> Option<Vec<u8>> {
    activity_recording(ride).map(|recording| recording.to_fit())
}

/// A ride's rows as the recording the FIT writer takes, or `None` when the rows
/// hold no start or no samples to write. The seal and the export both write
/// their file from this, so the two cannot disagree on what a ride holds.
///
/// The start and sport are the `activities` row's when it has them. A ride with
/// no track has no such row, so they come from its body, read the way the
/// write path reads it when it saves the body.
#[must_use]
pub fn activity_recording(ride: &PackedRide) -> Option<FfiRecordingFit> {
    let from_body = || {
        let body = ride.body.as_ref()?;
        crate::net::intervals::metrics_from_body(&body.raw, body.date, &ride.key).ok()
    };
    let stored = ride.activity.as_ref();
    // The body's date is the wall-clock start that the activities row takes its
    // own start from, so the offset below applies to either the same way.
    let start = match stored.and_then(|a| a.start_date) {
        Some(start) => start,
        None => from_body()?.date,
    };
    let sport = match stored {
        Some(activity) => activity.sport_type.clone(),
        None => from_body()?.sport_type,
    };
    // The stored start is the wall clock read as UTC; FIT timestamps are UTC.
    let start = start - utc_offset_secs(ride.body.as_ref()).unwrap_or(0);
    let (time, points) = clock(ride, &ride.streams)?;
    let count = time.len();
    let column = |kind: &str, zero_for_none: bool| -> Vec<f64> {
        series(&ride.streams, kind)
            .into_iter()
            .take(count)
            .map(|v| v.unwrap_or(if zero_for_none { 0.0 } else { f64::NAN }))
            .collect()
    };
    let altitude = if points.iter().any(|p| p.elevation.is_some()) {
        points
            .iter()
            .map(|p| p.elevation.unwrap_or(f64::NAN))
            .collect()
    } else {
        column("altitude", false)
    };
    let streams = FfiRecordingStreams {
        latitude: points.iter().map(|p| p.latitude).collect(),
        longitude: points.iter().map(|p| p.longitude).collect(),
        altitude,
        heartrate: column("heartrate", true),
        power: series(&ride.streams, "watts")
            .into_iter()
            .take(count)
            .collect(),
        cadence: column("cadence", true),
        speed: column("velocity_smooth", false),
        distance: held(column("distance", false)),
        time,
    };
    let laps = laps(ride, &streams);
    let paused_seconds = paused_seconds(ride.body.as_ref(), &streams.time);
    Some(FfiRecordingFit {
        activity_type: sport,
        start_unix_millis: start as f64 * 1000.0,
        streams,
        laps,
        paused_seconds,
    })
}

/// The seconds the clock ran with the timer stopped: the clock's span less the
/// body's `moving_time`, held between none and the span. None is written as no pause when the
/// body holds no moving time.
fn paused_seconds(body: Option<&super::ride_bytes::BodyRow>, time: &[f64]) -> f64 {
    let elapsed = time.last().copied().filter(|t| t.is_finite());
    let moving = body
        .and_then(|b| serde_json::from_str::<serde_json::Value>(&b.raw).ok())
        .and_then(|raw| raw.get("moving_time")?.as_f64())
        .filter(|m| m.is_finite());
    elapsed
        .zip(moving)
        .map_or(0.0, |(elapsed, moving)| (elapsed - moving).clamp(0.0, elapsed))
}
