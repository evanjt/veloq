//! The figures of a part of one stored activity, worked out from its streams.
//!
//! A part is an inclusive pair of sample indices. Normalised power, the clock
//! and the pace text come from the functions that work out the whole ride's,
//! so a range over the whole ride agrees with the ride.

use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use veloq_import::fit::FitSample;

use super::ride_metrics::{range_normalised_power, time_axis};
use crate::net::types::StreamDto;
use crate::{FfiCadenceUnit, GpsPoint};

/// A speed read as a pace, in both unit systems, for a sport read that way.
#[derive(Debug, Clone, PartialEq, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRangePace {
    /// Per kilometre on foot, per 100 m in the water.
    pub metric: String,
    /// Per mile on foot, per 100 yd in the water.
    pub imperial: String,
}

/// The figures of a part of one activity. A figure whose stream the activity
/// lacks over the part is absent.
#[derive(Debug, Clone, PartialEq, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiActivityRange {
    /// Samples the part covers, ends included.
    pub samples: u32,
    pub elapsed_seconds: Option<f64>,
    pub moving_seconds: Option<f64>,
    pub distance: Option<f64>,
    pub climb: Option<f64>,
    pub descent: Option<f64>,
    /// Net altitude change over the distance, in percent.
    pub average_grade: Option<f64>,
    pub average_heart_rate: Option<f64>,
    pub max_heart_rate: Option<f64>,
    pub average_watts: Option<f64>,
    pub max_watts: Option<f64>,
    pub normalised_power: Option<f64>,
    /// Metres per second over the moving time.
    pub average_speed: Option<f64>,
    pub pace: Option<FfiRangePace>,
    /// Average cadence in `cadence_unit`: steps a minute on foot, where
    /// intervals.icu stores strides
    /// Unit: FfiCadenceUnit.
    pub average_cadence: Option<f64>,
    /// The unit `average_cadence` is written in.
    pub cadence_unit: FfiCadenceUnit,
}

fn mean(values: &[Option<f64>]) -> Option<f64> {
    let present: Vec<f64> = values.iter().flatten().copied().collect();
    (!present.is_empty()).then(|| present.iter().sum::<f64>() / present.len() as f64)
}

fn max(values: &[Option<f64>]) -> Option<f64> {
    values.iter().flatten().copied().reduce(f64::max)
}

/// The series of `kind`, when it covers every sample of the clock.
fn aligned(streams: &[StreamDto], kind: &str, covered: usize) -> Vec<Option<f64>> {
    streams
        .iter()
        .find(|s| s.kind == kind)
        .map(|s| &s.data)
        .filter(|data| data.len() == covered)
        .cloned()
        .unwrap_or_default()
}

/// The elevation the device recorded, one per sample: the stored track's, or the
/// series where no track carries one.
fn recorded_altitude(
    conn: &Connection,
    id: &str,
    streams: &[StreamDto],
    covered: usize,
) -> Vec<Option<f64>> {
    crate::persistence::activities::pooled::recorded_track(conn, id)
        .filter(|points| points.len() == covered && points.iter().any(|p| p.elevation.is_some()))
        .map_or_else(
            || aligned(streams, "altitude", covered),
            |points| points.iter().map(|p| p.elevation).collect(),
        )
}

/// A reading that is a number and not below zero.
fn reading(series: &[Option<f64>], at: usize) -> Option<f64> {
    series
        .get(at)
        .copied()
        .flatten()
        .filter(|v| v.is_finite() && *v >= 0.0)
}

/// The figures of samples `from..=to` of a stored activity. `to` past the end
/// is clamped to it. `None` for an activity with no clock, and for a part with
/// no sample in it.
pub(crate) fn activity_range(
    conn: &Connection,
    id: &str,
    from: u32,
    to: u32,
) -> Option<FfiActivityRange> {
    let streams = crate::persistence::streams::pooled::activity_streams(conn, id).ok()?;
    let time = time_axis(conn, id, &streams)?;
    let from = from as usize;
    let to = (to as usize).min(time.len() - 1);
    if from > to {
        return None;
    }
    let covered = time.len();
    let part = |series: Vec<Option<f64>>| -> Vec<Option<f64>> {
        if series.is_empty() {
            Vec::new()
        } else {
            series[from..=to].to_vec()
        }
    };
    let watts = part(aligned(&streams, "watts", covered));
    let heart_rate = part(aligned(&streams, "heartrate", covered));
    let speed = part(aligned(&streams, "velocity_smooth", covered));
    let cadence = part(aligned(&streams, "cadence", covered));
    let distance = aligned(&streams, "distance", covered);
    let altitude = part(recorded_altitude(conn, id, &streams, covered));
    let time = &time[from..=to];

    let covered_by = |series: &[Option<f64>]| series.iter().any(Option::is_some);
    let elapsed = time[time.len() - 1] - time[0];

    let sport: Option<String> = conn
        .query_row(
            "SELECT sport_type FROM activity_metrics WHERE activity_id = ?",
            params![id],
            |row| row.get(0),
        )
        .optional()
        .ok()
        .flatten();
    let fit_sport = sport.as_deref().map(|sport| crate::sport::to_fit(sport).0);
    let moving = covered_by(&speed)
        .then(|| {
            let samples: Vec<FitSample> = time
                .iter()
                .enumerate()
                .map(|(i, &at)| FitSample {
                    timestamp: at.round() as i64,
                    distance: reading(&distance, from + i),
                    speed: reading(&speed, i),
                    ..FitSample::default()
                })
                .collect();
            veloq_import::fit::moving_seconds(&samples, fit_sport)
        })
        .flatten();
    let travelled = match (reading(&distance, from), reading(&distance, to)) {
        (Some(start), Some(end)) if end >= start => Some(end - start),
        _ => None,
    };
    let (climb, descent) = {
        let points: Vec<GpsPoint> = altitude
            .iter()
            .flatten()
            .filter(|a| a.is_finite())
            .map(|a| GpsPoint {
                latitude: 0.0,
                longitude: 0.0,
                elevation: Some(*a),
            })
            .collect();
        match tracematch::geo_utils::elevation_stats(&points) {
            Some((gain, loss, _)) => (Some(gain), Some(loss)),
            None => (None, None),
        }
    };
    let average_grade = travelled.filter(|d| *d > 0.0).and_then(|d| {
        let first = altitude.iter().flatten().next()?;
        let last = altitude.iter().flatten().next_back()?;
        Some((last - first) / d * 100.0)
    });
    let average_speed = travelled
        .zip(moving)
        .filter(|(_, seconds)| *seconds > 0.0)
        .map(|(metres, seconds)| metres / seconds);
    let pace = average_speed.and_then(|speed| {
        let sport = sport.as_deref()?;
        crate::units::sport_pace_text(speed, sport)
            .map(|(metric, imperial)| FfiRangePace { metric, imperial })
    });
    let normalised_power = covered_by(&watts)
        .then(|| range_normalised_power(time, &watts))
        .flatten();

    let cadence_sport = sport.as_deref().unwrap_or("");
    Some(FfiActivityRange {
        samples: (to - from + 1) as u32,
        elapsed_seconds: Some(elapsed),
        moving_seconds: moving,
        distance: travelled,
        climb,
        descent,
        average_grade,
        average_heart_rate: mean(&heart_rate),
        max_heart_rate: max(&heart_rate),
        average_watts: mean(&watts),
        max_watts: max(&watts),
        normalised_power,
        average_speed,
        pace,
        average_cadence: mean(&cadence)
            .map(|stored| crate::sport::cadence_per_minute(cadence_sport, stored)),
        cadence_unit: crate::sport::cadence_unit(cadence_sport),
    })
}

#[cfg(test)]
#[path = "tests/activity_range.rs"]
mod tests;
