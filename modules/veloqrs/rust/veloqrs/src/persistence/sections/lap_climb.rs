//! The climb rate of one pass over a section.
//!
//! A pass climbs at the net gain between the samples its index range spans,
//! per hour of its lap time, over the elevation the watch or the phone
//! recorded. The corrected series an earlier build stored is not read, and
//! neither is a track whose source is unknown: such a pass has no rate.

use rusqlite::{Connection, params};

use crate::metrics::vertical_power::lap_climb_rate;
use crate::persistence::{ELEVATION_SOURCE_DEVICE, ELEVATION_SOURCE_RECORDED};

/// One activity's clock and recorded elevation, a sample each.
pub(crate) struct ClimbSeries {
    time: Vec<u32>,
    elevation: Vec<Option<f64>>,
}

impl ClimbSeries {
    pub(crate) fn new(time: Vec<u32>, elevation: Vec<Option<f64>>) -> Option<Self> {
        (time.len() == elevation.len()).then_some(Self { time, elevation })
    }

    /// The rate of the pass over samples `start` to `end` that took
    /// `lap_time_s`, in metres per hour. `None` as [`lap_climb_rate`] gives it,
    /// and for a lap whose time is an estimate.
    pub(crate) fn rate(
        &self,
        start: u32,
        end: u32,
        lap_time_s: f64,
        estimated: bool,
    ) -> Option<f64> {
        if estimated {
            return None;
        }
        lap_climb_rate(
            &self.time,
            &self.elevation,
            start as usize,
            end as usize,
            lap_time_s,
        )
    }
}

/// Whether the section is one the engine marks as a lift.
pub(crate) fn is_lift(conn: &Connection, section_id: &str) -> bool {
    conn.query_row(
        "SELECT is_lift FROM sections WHERE id = ?1",
        params![section_id],
        |row| row.get::<_, i64>(0),
    )
    .is_ok_and(|v| v != 0)
}

thread_local! {
    static SERIES_DECODES: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

/// How many activities' series this thread has read since the last reset.
#[cfg(test)]
pub(crate) fn series_decodes() -> usize {
    SERIES_DECODES.with(std::cell::Cell::get)
}

#[cfg(test)]
pub(crate) fn reset_series_decodes() {
    SERIES_DECODES.with(|count| count.set(0));
}

/// The series of an activity whose track carries the device's or the phone's
/// elevation and whose clock matches the track sample for sample.
pub(crate) fn series_of(conn: &Connection, activity_id: &str) -> Option<ClimbSeries> {
    SERIES_DECODES.with(|count| count.set(count.get() + 1));
    let source: i64 = conn
        .query_row(
            "SELECT elevation_source FROM gps_tracks WHERE activity_id = ?1",
            params![activity_id],
            |row| row.get(0),
        )
        .ok()?;
    if source != i64::from(ELEVATION_SOURCE_DEVICE)
        && source != i64::from(ELEVATION_SOURCE_RECORDED)
    {
        return None;
    }
    let points = crate::persistence::activity::pooled::gps_track(conn, activity_id)?;
    let (time, _) =
        crate::persistence::fitness::performances::laps::time_stream(conn, activity_id)?;
    ClimbSeries::new(time, points.iter().map(|p| p.elevation).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn series(n: u32, per_second: f64) -> ClimbSeries {
        ClimbSeries::new(
            (0..n).collect(),
            (0..n)
                .map(|t| Some(100.0 + per_second * f64::from(t)))
                .collect(),
        )
        .unwrap()
    }

    #[test]
    fn a_plain_climb_lap_has_a_rate_and_an_estimated_one_has_none() {
        let s = series(61, 0.5);
        assert!((s.rate(0, 60, 60.0, false).unwrap() - 1800.0).abs() < 1e-9);
        assert_eq!(s.rate(0, 60, 60.0, true), None);
    }

    #[test]
    fn a_clock_that_does_not_match_the_track_makes_no_series() {
        assert!(ClimbSeries::new(vec![0, 1, 2], vec![Some(1.0); 2]).is_none());
    }
}
