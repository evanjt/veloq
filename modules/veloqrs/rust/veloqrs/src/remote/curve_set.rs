//! `fitness.curveSet`: several windows of one power, pace or heart-rate curve in one
//! answer, with each checkpoint's best per window and its change against the
//! first window.
//!
//! The differences are worked out here so a page comparing seasons subtracts
//! nothing itself. Each window is read as `fitness.powerCurve` and
//! `fitness.paceCurve` read it, and the checkpoints are those the best efforts
//! read uses; a heart-rate curve is read at the power checkpoints.

use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use crate::clock::Clock;
use crate::persistence::curves::{FfiPaceCurve, FfiPowerCurve};
use crate::persistence::fitness::hr_curve::{
    FfiHeartRateCurve, heart_rate_bests, heart_rate_curve_ending,
};
use crate::persistence::screens::{
    POWER_CHECKPOINTS_S, RUN_CHECKPOINTS, SWIM_CHECKPOINTS, key_efforts_by_library, pace_bests,
    power_bests,
};
use crate::{FfiActivityName, FfiBestEffort, FfiBestEffortKind, FfiPaceText};

/// The most windows one ask may name.
pub const MAX_WINDOWS: usize = 6;

/// Which curve the windows are read as.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiLinkCurveKind {
    Power,
    Pace,
    /// The highest heart rate held for each duration.
    Hr,
}

/// One window of the set: the days it spans, ending at `end_ts` or today.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkCurveWindowAsk {
    /// Unit: day.
    pub days: f64,
    /// The last second of the window, in the wall-clock epoch seconds
    /// activities are dated in; absent is today.
    /// Unit: epoch_second.
    #[serde(default)]
    pub end_ts: Option<f64>,
}

/// What `fitness.curveSet` is asked: a curve kind, a sport and one to six
/// windows. `gap` applies to a pace curve only. A heart-rate curve is worked
/// out from the activities in each window, whatever the library holds.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkCurveSetAsk {
    pub kind: FfiLinkCurveKind,
    pub sport: String,
    #[serde(default)]
    pub gap: bool,
    pub windows: Vec<FfiLinkCurveWindowAsk>,
}

/// One window's curve, as `fitness.powerCurve`, `fitness.paceCurve` or
/// `fitness.hrCurve` answers it. Only the field matching the ask's kind is
/// ever set.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkCurveSetCurve {
    pub power: Option<FfiPowerCurve>,
    pub pace: Option<FfiPaceCurve>,
    pub hr: Option<FfiHeartRateCurve>,
}

/// One window's figure at a checkpoint.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkCurveCheckpointWindow {
    /// The window's best at the checkpoint, with the activity that set it.
    pub effort: FfiBestEffort,
    /// The signed change against the first window: watts for power, seconds
    /// taken for pace, so a negative pace change is faster, beats a minute for
    /// heart rate. None for the first
    /// window and for a window or first window with no figure here.
    pub change: Option<f64>,
    /// `change` as text, the same in both unit systems since watts, seconds
    /// and beats are not pace units. Power reads `+20 W`, pace `-0:05`, heart
    /// rate `+4 bpm`.
    pub change_text: Option<FfiPaceText>,
    /// Whether this window holds the best figure of the set at the checkpoint.
    pub best: bool,
}

/// One checkpoint across the windows, in the ask's order.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkCurveCheckpoint {
    pub kind: FfiBestEffortKind,
    /// Seconds for power and heart rate, metres for pace.
    /// Unit: metre.
    pub checkpoint: f64,
    pub windows: Vec<FfiLinkCurveCheckpointWindow>,
}

/// What `fitness.curveSet` answers.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkCurveSet {
    /// One per window, in the ask's order.
    pub curves: Vec<FfiLinkCurveSetCurve>,
    pub checkpoints: Vec<FfiLinkCurveCheckpoint>,
}

/// A window of the set after the ask's checks: days and the end it closes at.
#[derive(Debug, Clone, Copy)]
pub struct Window {
    pub days: i64,
    pub end: Option<i64>,
}

fn change_text(change: f64, kind: FfiLinkCurveKind) -> FfiPaceText {
    let sign = if change < 0.0 { '-' } else { '+' };
    let text = match kind {
        FfiLinkCurveKind::Power => format!("{sign}{} W", change.abs().round()),
        FfiLinkCurveKind::Hr => format!("{sign}{} bpm", change.abs().round()),
        FfiLinkCurveKind::Pace => {
            let secs = change.abs().round() as u64;
            format!("{sign}{}:{:02}", secs / 60, secs % 60)
        }
    };
    FfiPaceText {
        metric_text: text.clone(),
        imperial_text: text,
    }
}

/// The figure a window is compared on: watts or beats a minute, or seconds
/// taken.
fn compared(effort: &FfiBestEffort, kind: FfiLinkCurveKind) -> Option<f64> {
    match kind {
        FfiLinkCurveKind::Power | FfiLinkCurveKind::Hr => effort.value,
        FfiLinkCurveKind::Pace => effort.time,
    }
}

/// Read every window and compare them at the checkpoints.
pub fn curve_set(
    conn: &Connection,
    kind: FfiLinkCurveKind,
    sport: &str,
    gap: bool,
    windows: &[Window],
    clock: Clock,
) -> rusqlite::Result<FfiLinkCurveSet> {
    use crate::persistence::curves::pooled::{pace_curve_ending, power_curve_ending};

    let mut curves = Vec::with_capacity(windows.len());
    let mut per_window: Vec<Vec<FfiBestEffort>> = Vec::with_capacity(windows.len());
    for window in windows {
        match kind {
            FfiLinkCurveKind::Power => {
                let (_, curve) = power_curve_ending(conn, sport, window.days, window.end, clock)?;
                per_window.push(power_bests(curve.as_ref()));
                curves.push(FfiLinkCurveSetCurve {
                    power: curve,
                    pace: None,
                    hr: None,
                });
            }
            FfiLinkCurveKind::Pace => {
                let (_, curve) =
                    pace_curve_ending(conn, sport, window.days, gap, window.end, clock)?;
                let checkpoints: &[(f64, FfiBestEffortKind)] = if sport == "Swim" {
                    &SWIM_CHECKPOINTS
                } else {
                    &RUN_CHECKPOINTS
                };
                per_window.push(pace_bests(curve.as_ref(), sport, checkpoints));
                curves.push(FfiLinkCurveSetCurve {
                    power: None,
                    pace: curve,
                    hr: None,
                });
            }
            FfiLinkCurveKind::Hr => {
                let end = window.end.unwrap_or(clock.now_wall_seconds);
                let curve =
                    heart_rate_curve_ending(conn, sport, window.days, end, clock.now_seconds)?;
                per_window.push(heart_rate_bests(&curve, &POWER_CHECKPOINTS_S));
                curves.push(FfiLinkCurveSetCurve {
                    power: None,
                    pace: None,
                    hr: Some(curve),
                });
            }
        }
    }

    for window in &mut per_window {
        key_efforts_by_library(conn, window)?;
    }
    let ids: Vec<String> = {
        let mut ids = Vec::new();
        for id in per_window
            .iter()
            .flatten()
            .filter_map(|e| e.activity_id.as_ref())
        {
            if !ids.contains(id) {
                ids.push(id.clone());
            }
        }
        ids
    };
    let named = crate::persistence::strength::pooled::activity_names(conn, &ids)?;

    let count = per_window.first().map_or(0, Vec::len);
    let mut checkpoints = Vec::with_capacity(count);
    for index in 0..count {
        let efforts: Vec<&FfiBestEffort> = per_window.iter().map(|w| &w[index]).collect();
        let figures: Vec<Option<f64>> = efforts.iter().map(|e| compared(e, kind)).collect();
        let base = figures.first().copied().flatten();
        // Power and heart rate are best when highest, pace when the time is
        // lowest.
        let best = figures.iter().flatten().copied().reduce(|a, b| match kind {
            FfiLinkCurveKind::Power | FfiLinkCurveKind::Hr => a.max(b),
            FfiLinkCurveKind::Pace => a.min(b),
        });
        let windows = efforts
            .iter()
            .zip(&figures)
            .enumerate()
            .map(|(i, (effort, figure))| {
                let mut effort = (*effort).clone();
                effort.activity = effort.activity_id.as_ref().and_then(|id| {
                    named.get(id).map(|(name, date)| FfiActivityName {
                        activity_id: id.clone(),
                        name: name.clone(),
                        date: *date as f64,
                    })
                });
                let change = match (i, base, figure) {
                    (0, _, _) => None,
                    (_, Some(base), Some(figure)) => Some(figure - base),
                    _ => None,
                };
                FfiLinkCurveCheckpointWindow {
                    effort,
                    change,
                    change_text: change.map(|c| change_text(c, kind)),
                    best: figure.is_some() && *figure == best,
                }
            })
            .collect();
        checkpoints.push(FfiLinkCurveCheckpoint {
            kind: efforts[0].kind,
            checkpoint: efforts[0].checkpoint,
            windows,
        });
    }
    Ok(FfiLinkCurveSet {
        curves,
        checkpoints,
    })
}

#[cfg(test)]
#[path = "tests/curve_set.rs"]
mod tests;
