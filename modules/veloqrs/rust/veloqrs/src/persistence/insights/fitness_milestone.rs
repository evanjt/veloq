//! Fitness milestones: a card when eFTP, running critical speed or swimming
//! CSS moved past its threshold between two readings.
//!
//! The read has already picked the two readings and measured the move, so
//! this decides whether the move is large enough, and real enough, to say.

use crate::{FfiFtpTrend, FfiInsightCandidate, FfiPaceTrend};

pub const CATEGORY: &str = "fitness_milestone";

/// eFTP rose. Arguments `change`, `latest` and `previous`, in watts.
pub const EFTP_UP: &str = "fitness_milestone.eftp_up";
/// eFTP fell, with the arguments of [`EFTP_UP`].
pub const EFTP_DOWN: &str = "fitness_milestone.eftp_down";
/// Running critical speed rose. Argument `gain`, the whole percent it moved
/// by, and `change`, the read's change in seconds per kilometre, signed as
/// the gain.
pub const RUN_UP: &str = "fitness_milestone.run_up";
/// Running critical speed fell, with the arguments of [`RUN_UP`].
pub const RUN_DOWN: &str = "fitness_milestone.run_down";
/// Swimming CSS rose, with the arguments of [`RUN_UP`], `change` in seconds
/// per 100 metres.
pub const SWIM_UP: &str = "fitness_milestone.swim_up";
/// Swimming CSS fell, with the arguments of [`SWIM_UP`].
pub const SWIM_DOWN: &str = "fitness_milestone.swim_down";

const PRIORITY: u8 = 2;

/// The smallest eFTP rise worth a card.
/// Unit: watt.
pub const MIN_FTP_RISE_WATTS: i32 = 5;
/// The smallest eFTP fall worth a card, wider than a rise so the day-to-day
/// wobble of an estimate is not reported as a loss.
/// Unit: watt.
pub const MIN_FTP_FALL_WATTS: i32 = 10;
/// The smallest critical speed fall worth a card.
/// Unit: percent.
pub const MIN_PACE_FALL_PERCENT: f64 = 2.0;

/// Snapshots at which the claim is as well founded as it gets. eFTP and pace
/// histories are both read in snapshots, and the pace query caps at twenty.
const CONFIDENCE_SATURATION: f64 = 20.0;

/// 2000-01-01, before which a reading's date is a placeholder, not a day.
/// Unit: epoch_second.
const YEAR_2000: f64 = 946_684_800.0;

/// The arrow the read gives a move inside its deadband.
const FLAT_GLYPH: &str = "→";

/// Every milestone the readings give, eFTP first, then running, then swimming.
pub fn candidates(
    ftp: &FfiFtpTrend,
    run: &FfiPaceTrend,
    swim: &FfiPaceTrend,
    now: i64,
) -> Vec<FfiInsightCandidate> {
    let mut found = Vec::new();
    found.extend(eftp(ftp, now));
    found.extend(pace(run, RUN_UP, RUN_DOWN, now));
    found.extend(pace(swim, SWIM_UP, SWIM_DOWN, now));
    found
}

/// A reading's date in epoch seconds, or none for a date that is no day. A
/// value past 1e12 is taken as milliseconds.
fn seconds_of(date: Option<f64>) -> Option<f64> {
    let date = date.filter(|d| d.is_finite() && *d > 0.0)?;
    let seconds = if date < 1e12 { date } else { date / 1000.0 };
    (seconds >= YEAR_2000).then_some(seconds)
}

/// Rounded half up, as the card prints it.
fn rounded(value: f64) -> f64 {
    (value + 0.5).floor()
}

fn moved(declining: bool) -> (&'static str, &'static str) {
    if declining {
        ("down", "declined")
    } else {
        ("up", "improved")
    }
}

fn eftp(ftp: &FfiFtpTrend, now: i64) -> Option<FfiInsightCandidate> {
    let latest = ftp.latest_ftp.filter(|w| *w > 0)?;
    let previous = ftp.previous_ftp.filter(|w| *w > 0)?;
    let delta = ftp.delta_watts?;
    if latest == previous {
        return None;
    }
    let declining = latest < previous;
    let floor = if declining {
        MIN_FTP_FALL_WATTS
    } else {
        MIN_FTP_RISE_WATTS
    };
    // The read's delta has to agree with the readings it was taken from.
    if delta.signum() != if declining { -1 } else { 1 } || delta.abs() < floor {
        return None;
    }
    Some(candidate(
        if declining { EFTP_DOWN } else { EFTP_UP },
        vec![
            super::number("change", f64::from(delta)),
            super::number("latest", f64::from(latest)),
            super::number("previous", f64::from(previous)),
        ],
        declining,
        ftp.sample_count,
        ftp.latest_date,
        now,
    ))
}

fn pace(
    trend: &FfiPaceTrend,
    up: &'static str,
    down: &'static str,
    now: i64,
) -> Option<FfiInsightCandidate> {
    let latest = trend.latest_pace.filter(|p| *p > 0.0)?;
    let previous = trend.previous_pace.filter(|p| *p > 0.0)?;
    let gain = trend.gain_percent?;
    let delta = trend.delta_seconds?;
    if latest == previous {
        return None;
    }
    let declining = latest < previous;
    let sign = if declining { -1.0 } else { 1.0 };
    let agrees = |value: f64| value != 0.0 && value.signum() == sign;
    if !agrees(gain)
        || !agrees(delta)
        || (declining && gain.abs() < MIN_PACE_FALL_PERCENT)
        // The read's arrow is the one judge of a gain: flat is inside its
        // deadband.
        || trend.glyph.as_deref() == Some(FLAT_GLYPH)
        || rounded(gain) == 0.0
    {
        return None;
    }
    Some(candidate(
        if declining { down } else { up },
        vec![
            super::number("gain", rounded(gain)),
            super::number("change", delta),
        ],
        declining,
        trend.sample_count,
        trend.latest_date,
        now,
    ))
}

fn candidate(
    key: &str,
    args: Vec<crate::FfiInsightArg>,
    declining: bool,
    samples: u32,
    latest_date: Option<f64>,
    now: i64,
) -> FfiInsightCandidate {
    let (direction, verdict) = moved(declining);
    FfiInsightCandidate {
        category: CATEGORY.to_string(),
        key: key.to_string(),
        args,
        // Dated by the newer reading, or now for one that carries no day.
        source_date: seconds_of(latest_date).unwrap_or(now as f64),
        section_id: None,
        route_id: None,
        sport_type: None,
        priority: PRIORITY,
        // A step measured off three snapshots is a thinner claim than the
        // same step off twenty.
        confidence: Some(super::confidence_from(
            f64::from(samples),
            CONFIDENCE_SATURATION,
        )),
        repetition_count: None,
        signal_delta: None,
        direction: Some(direction.to_string()),
        verdict: Some(verdict.to_string()),
        rows: Vec::new(),
        history: Vec::new(),
        changes: Vec::new(),
    }
}
