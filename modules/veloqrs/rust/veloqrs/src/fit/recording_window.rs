//! A recording's figures over a run of its samples: the elevation gain by the
//! engine's rule over that run alone, and the mean heart rate, power and
//! cadence. Built once per recording, so a trim handle that moves every frame
//! and each lap the FIT writer summarises read the same figures, and a mean
//! costs the same on a five-hour ride as on a lap of the block.

use super::recording::{FfiRecordingStreams, power_reading, reading};
use crate::GpsPoint;

/// A recording's figures over one window of its samples.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRecordingWindowSummary {
    /// Metres climbed, by the engine's gain rule over the window's altitude
    /// readings alone. Zero when fewer than two samples carry an altitude.
    pub elevation_gain: f64,
    /// Beats a minute, `None` when no sample in the window carries a reading.
    pub avg_heartrate: Option<f64>,
    /// Watts, `None` when no sample carries a reading. Zero is a reading.
    pub avg_power: Option<f64>,
    /// As the recording stores cadence, `None` when no sample carries a reading.
    pub avg_cadence: Option<f64>,
}

impl FfiRecordingWindowSummary {
    pub(crate) const EMPTY: Self = Self {
        elevation_gain: 0.0,
        avg_heartrate: None,
        avg_power: None,
        avg_cadence: None,
    };
}

/// Running sums of one stream's readings. Each entry covers the samples
/// before its index, so the samples `first..=last` are `last + 1` less `first`.
struct Prefix {
    sum: Vec<f64>,
    count: Vec<u32>,
}

impl Prefix {
    fn of(readings: impl Iterator<Item = Option<f64>>, len: usize) -> Self {
        let mut sum = Vec::with_capacity(len + 1);
        let mut count = Vec::with_capacity(len + 1);
        let (mut s, mut c) = (0.0, 0u32);
        sum.push(s);
        count.push(c);
        for value in readings.take(len) {
            if let Some(value) = value {
                s += value;
                c += 1;
            }
            sum.push(s);
            count.push(c);
        }
        Self { sum, count }
    }

    fn mean(&self, first: usize, last: usize) -> Option<f64> {
        let n = self.count[last + 1] - self.count[first];
        (n > 0).then(|| (self.sum[last + 1] - self.sum[first]) / f64::from(n))
    }
}

/// The figures of one recording over any window of its samples.
pub struct StreamWindows {
    /// Samples in the recording, one for each entry of its time stream.
    len: usize,
    /// The altitude readings in order, as the points the gain rule takes.
    climbs: Vec<GpsPoint>,
    /// `carried[i]` is the number of altitude readings before sample `i`.
    carried: Vec<usize>,
    heart: Prefix,
    power: Prefix,
    cadence: Prefix,
}

impl StreamWindows {
    /// Build the sums for one recording. O(n), once. A stream shorter than
    /// `time` has no reading for the samples it lacks.
    #[must_use]
    pub fn new(streams: &FfiRecordingStreams) -> Self {
        let len = streams.time.len();
        let mut climbs = Vec::with_capacity(len);
        let mut carried = Vec::with_capacity(len + 1);
        carried.push(0);
        for i in 0..len {
            if let Some(altitude) = streams.altitude.get(i).copied().filter(|a| a.is_finite()) {
                climbs.push(GpsPoint {
                    latitude: 0.0,
                    longitude: 0.0,
                    elevation: Some(altitude),
                });
            }
            carried.push(climbs.len());
        }
        let at = |values: &[f64], i: usize| reading(values.get(i));
        Self {
            len,
            heart: Prefix::of((0..len).map(|i| at(&streams.heartrate, i)), len),
            power: Prefix::of(
                (0..len).map(|i| power_reading(streams.power.get(i).copied().flatten())),
                len,
            ),
            cadence: Prefix::of((0..len).map(|i| at(&streams.cadence, i)), len),
            climbs,
            carried,
        }
    }

    /// The figures over the samples `start..=end`. An end past the last sample
    /// stops at it; a window that starts past it, or ends before it starts,
    /// holds no sample.
    #[must_use]
    pub fn summary(&self, start: usize, end: usize) -> FfiRecordingWindowSummary {
        if start >= self.len || end < start {
            return FfiRecordingWindowSummary::EMPTY;
        }
        let last = end.min(self.len - 1);
        FfiRecordingWindowSummary {
            elevation_gain: gain(&self.climbs[self.carried[start]..self.carried[last + 1]]),
            avg_heartrate: self.heart.mean(start, last),
            avg_power: self.power.mean(start, last),
            avg_cadence: self.cadence.mean(start, last),
        }
    }
}

/// Metres climbed over altitude readings, by the engine's rule.
pub(crate) fn gain(climbs: &[GpsPoint]) -> f64 {
    tracematch::geo_utils::elevation_stats(climbs).map_or(0.0, |(gain, _, _)| gain)
}
