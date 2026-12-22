//! The highest heart rate held for each standard duration, per activity and
//! over a window of the library.
//!
//! An activity's figures are kept as an `activity_curves` row of kind `hr` as
//! its streams are stored, at the durations the power curve uses. A run of
//! samples is only as long as the heart-rate stream is unbroken: a missing or
//! zero reading, or a gap in the clock, ends it, and a mean is never taken
//! across one.
//!
//! The library curve of a window is worked out when it is read, as the best of
//! the activities in the sport's family at each duration, whoever's library it
//! is: the server holds no heart-rate curve to defer to. An activity whose
//! figures are not kept yet is counted as owed beside the curve, so a library
//! upgraded from a release that did not keep them never reads as having no
//! heart rate.

use rusqlite::{Connection, Result as SqlResult};
use std::collections::HashMap;

use super::curves_local::{
    POWER_DURATIONS, RideCurve, Sense, best_of, finite_clock, local_stamp, resample_1hz,
    rides_ending, stream_values,
};
use crate::net::offline_prefetch::ALL_TIME_CURVE_DAYS;
use crate::net::types::StreamDto;
use crate::persistence::curves::FfiCurveActivity;
use crate::persistence::fitness::fitness_series::stored_ride_sql;
use crate::persistence::fitness::ride_metrics::hold_by_own_spacing;

/// The `activity_curves.kind` of an activity's heart-rate figures.
pub(crate) const KIND: &str = "hr";

/// The `source` the curve is marked with: worked out here from the library's
/// own streams.
const SOURCE: &str = "veloq";

const DAY_S: i64 = 86_400;

/// A window of the library's heart-rate curve.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiHeartRateCurve {
    pub sport: String,
    /// The durations the curve holds a figure at, in seconds. Empty when no
    /// activity in the window holds one.
    /// Unit: second.
    pub secs: Vec<f64>,
    /// The highest mean heart rate held for each duration.
    /// Unit: beat_per_minute.
    pub bpm: Vec<f64>,
    /// The activity holding each figure, in the order of `secs`.
    pub activity_ids: Vec<String>,
    /// Every activity a point came from, so a checkpoint has a date offline.
    pub activities: HashMap<String, FfiCurveActivity>,
    pub start_date: Option<String>,
    pub end_date: Option<String>,
    /// Unit: day.
    pub days: Option<f64>,
    /// Activities of the window, in the sport's family, whose heart-rate
    /// stream is stored and whose figures the backfill has not yet kept. The
    /// curve leaves them out until it has.
    /// Unit: count.
    pub owed: u32,
    /// Epoch seconds the curve was worked out at.
    /// Unit: epoch_second.
    pub computed_at: f64,
    /// `veloq`: worked out on the phone from the library's own streams.
    pub source: String,
}

/// The best mean of `per_second` over each of `durations` among runs of
/// unbroken readings, nought where no run is that long. A reading of nought
/// or below is a dropout.
pub(crate) fn best_mean_unbroken(per_second: &[f64], durations: &[u32]) -> Vec<f32> {
    let n = per_second.len();
    let mut prefix = Vec::with_capacity(n + 1);
    prefix.push(0.0);
    let mut total = 0.0;
    for v in per_second {
        total += v;
        prefix.push(total);
    }
    // `run[i]` is how many unbroken readings start at `i`.
    let mut run = vec![0_usize; n + 1];
    for i in (0..n).rev() {
        run[i] = if per_second[i] > 0.0 {
            run[i + 1] + 1
        } else {
            0
        };
    }
    durations
        .iter()
        .map(|&d| {
            let d = d as usize;
            if d == 0 || d > n {
                return 0.0;
            }
            let best = (0..=n - d)
                .filter(|&i| run[i] >= d)
                .map(|i| prefix[i + d] - prefix[i])
                .fold(0.0_f64, f64::max);
            (best / d as f64) as f32
        })
        .collect()
}

/// An activity's best heart rate at each of `POWER_DURATIONS`, or `None` when
/// its streams hold no heart rate.
pub(crate) fn heart_rate_points(streams: &[StreamDto]) -> Option<Vec<f32>> {
    let readings = stream_values(streams, "heartrate")?;
    let clock = finite_clock(streams);
    let readings = match clock.as_deref() {
        Some(clock) => hold_by_own_spacing(clock, &readings),
        None => readings,
    };
    let mut per_second = resample_1hz(clock.as_deref(), &readings);
    if let Some(clock) = clock.as_deref() {
        hold_across_cadence(clock, &mut per_second);
    }
    Some(best_mean_unbroken(&per_second, &POWER_DURATIONS))
}

/// A sensor that reads every few seconds holds each reading until the next
/// one: a stream whose usual spacing is `n` seconds has each reading stand for
/// the `n` seconds it opens, so a steady ten-second stream is unbroken. A gap
/// longer than the usual spacing is still a dropout and stays nought.
fn hold_across_cadence(clock: &[f64], per_second: &mut [f64]) {
    let first = clock.first().copied().unwrap_or(0.0);
    let seconds: Vec<Option<usize>> = clock
        .iter()
        .map(|t| {
            let at = (t - first).round();
            (at >= 0.0 && (at as usize) < per_second.len()).then_some(at as usize)
        })
        .collect();
    let mut steps: Vec<usize> = seconds
        .windows(2)
        .filter_map(|pair| pair[1]?.checked_sub(pair[0]?))
        .filter(|step| *step > 0)
        .collect();
    if steps.is_empty() {
        return;
    }
    steps.sort_unstable();
    let cadence = steps[steps.len() / 2];
    for pair in seconds.windows(2) {
        let (Some(from), Some(to)) = (pair[0], pair[1]) else {
            continue;
        };
        if to > from + 1 && to - from <= cadence {
            let held = per_second[from];
            per_second[from + 1..to].fill(held);
        }
    }
}

/// Activities of `sport`'s family dated within the window whose heart-rate
/// stream is stored and whose figures are not kept.
fn owed_in(conn: &Connection, sport: &str, from: Option<i64>, end: i64) -> SqlResult<u32> {
    let family = crate::sport::sql_list(&crate::sport::family_of(sport));
    conn.query_row(
        &format!(
            "SELECT COUNT(*) FROM activity_metrics m
              WHERE m.sport_type IN ({family})
                AND m.date <= ?1 AND (?2 IS NULL OR m.date >= ?2)
                AND {stored}
                AND EXISTS (SELECT 1 FROM activity_streams s
                             WHERE s.activity_id = m.activity_id AND s.kind = 'heartrate')
                AND NOT EXISTS (SELECT 1 FROM activity_curves c
                                 WHERE c.activity_id = m.activity_id AND c.kind = '{KIND}')",
            stored = stored_ride_sql!("m.activity_id")
        ),
        rusqlite::params![end, from],
        |row| row.get(0),
    )
}

/// The heart-rate curve of the activities of `sport`'s family inside the
/// `days` days to `end`, in the wall-clock seconds activities are dated in.
/// `days` 0 is every activity up to `end`. `computed_at` stamps the curve.
pub(crate) fn heart_rate_curve_ending(
    conn: &Connection,
    sport: &str,
    days: i64,
    end: i64,
    computed_at: i64,
) -> SqlResult<FfiHeartRateCurve> {
    let (rides, window) = rides_ending(conn, KIND, sport, days, end)?;
    let inside: Vec<&RideCurve> = rides.iter().collect();
    let best = best_of(&inside, POWER_DURATIONS.len(), Sense::Highest);
    let mut curve = FfiHeartRateCurve {
        sport: sport.to_string(),
        secs: Vec::new(),
        bpm: Vec::new(),
        activity_ids: Vec::new(),
        activities: HashMap::new(),
        start_date: Some(local_stamp(window.start())),
        end_date: Some(local_stamp(end)),
        days: (days != ALL_TIME_CURVE_DAYS).then_some(days as f64),
        owed: owed_in(
            conn,
            sport,
            (days != ALL_TIME_CURVE_DAYS).then(|| end - days * DAY_S),
            end,
        )?,
        computed_at: computed_at as f64,
        source: SOURCE.to_string(),
    };
    for (slot, &secs) in POWER_DURATIONS.iter().enumerate() {
        let (Some(owner), true) = (best.owner[slot], best.values[slot] > 0.0) else {
            continue;
        };
        let ride = inside[owner];
        curve.secs.push(f64::from(secs));
        curve.bpm.push(best.values[slot]);
        curve.activity_ids.push(ride.id.clone());
        curve
            .activities
            .entry(ride.id.clone())
            .or_insert_with(|| FfiCurveActivity {
                id: ride.id.clone(),
                name: ride.name.clone(),
                distance: ride.distance,
                moving_time: ride.moving_time,
                training_load: 0.0,
                weight: 0.0,
                start_date_local: local_stamp(ride.at),
                race: false,
                source: super::curves_local::SOURCE_LOCAL.to_string(),
            });
    }
    Ok(curve)
}

/// The curve read at `checkpoints`, in seconds, as best efforts: the heart
/// rate in `value`, with the activity that held it.
pub(crate) fn heart_rate_bests(
    curve: &FfiHeartRateCurve,
    checkpoints: &[f64],
) -> Vec<crate::FfiBestEffort> {
    checkpoints
        .iter()
        .map(|&checkpoint| {
            let at = curve.secs.iter().position(|s| *s == checkpoint);
            crate::FfiBestEffort {
                kind: crate::FfiBestEffortKind::Duration,
                checkpoint,
                value: at.map(|i| curve.bpm[i]),
                time: None,
                activity_id: at.map(|i| curve.activity_ids[i].clone()),
                watts_per_kg: None,
                wkg_activity_id: None,
                activity: None,
                pace_metric_text: None,
                pace_imperial_text: None,
                is_new: false,
            }
        })
        .collect()
}

#[cfg(test)]
#[path = "tests/hr_curve.rs"]
mod tests;
