//! Unit constants, rounding and the pace and duration formatters.

pub(crate) const KM_TO_MI: f64 = 0.621371;
pub(crate) const YARDS_100_IN_METRES: f64 = 91.44;
pub(crate) const MAX_PACE_SECONDS: f64 = 100.0 * 3600.0;
pub(crate) const MAX_DURATION_SECONDS: f64 = 1e9;

/// `Math.round`: halves go up, so -2.5 is -2, which is what the app printed.
pub(crate) fn js_round(v: f64) -> f64 {
    let floor = v.floor();
    if v - floor >= 0.5 { floor + 1.0 } else { floor }
}

/// "1:01:05" from an hour, "45:30" under one.
pub fn format_duration(seconds: f64) -> String {
    if !seconds.is_finite() || !(0.0..=MAX_DURATION_SECONDS).contains(&seconds) {
        return "0:00".to_string();
    }
    let total = js_round(seconds) as i64;
    let (hours, minutes, secs) = (total / 3600, (total % 3600) / 60, total % 60);
    if hours > 0 {
        format!("{hours}:{minutes:02}:{secs:02}")
    } else {
        format!("{minutes}:{secs:02}")
    }
}

/// Minutes and seconds, carrying a rounded 60 into the minutes.
fn min_sec_parts(total: f64) -> (i64, i64) {
    let mut minutes = (total / 60.0).floor() as i64;
    let mut seconds = js_round(total % 60.0) as i64;
    if seconds == 60 {
        minutes += 1;
        seconds = 0;
    }
    (minutes, seconds)
}

fn min_sec(total: f64) -> String {
    let (minutes, seconds) = min_sec_parts(total);
    format!("{minutes}:{seconds:02}")
}

/// Seconds per kilometre, or per mile when imperial, for a speed. `None` for
/// a speed that is not finite and positive, and for a pace past the cap.
pub fn pace_seconds(meters_per_second: f64, is_metric: bool) -> Option<f64> {
    if !meters_per_second.is_finite() || meters_per_second <= 0.0 {
        return None;
    }
    let per_km = 1000.0 / meters_per_second;
    let total = if is_metric { per_km } else { per_km / KM_TO_MI };
    (total.is_finite() && total <= MAX_PACE_SECONDS).then_some(total)
}

/// The distance one pace is quoted over, in metres: a kilometre or a mile on
/// foot, 100 m or 100 yd in the water.
pub(crate) fn pace_unit_metres(is_swim: bool, is_metric: bool) -> f64 {
    match (is_swim, is_metric) {
        (true, true) => 100.0,
        (true, false) => YARDS_100_IN_METRES,
        (false, true) => 1000.0,
        (false, false) => 1000.0 / KM_TO_MI,
    }
}

/// The suffix a pace is written with: `/100m` or `/100yd` in the water,
/// `/km` or `/mi` on foot.
pub(crate) fn pace_unit_label(is_swim: bool, is_metric: bool) -> &'static str {
    match (is_swim, is_metric) {
        (true, true) => "/100m",
        (true, false) => "/100yd",
        (false, true) => "/km",
        (false, false) => "/mi",
    }
}

/// Pace per kilometre or mile with no unit.
pub fn format_pace_compact(meters_per_second: f64, is_metric: bool) -> String {
    pace_seconds(meters_per_second, is_metric).map_or_else(|| "--:--".to_string(), min_sec)
}

/// Seconds per 100 m or 100 yd, rounded to a whole second, or None.
fn swim_pace_total_seconds(meters_per_second: f64, is_metric: bool) -> Option<f64> {
    if !meters_per_second.is_finite() || meters_per_second <= 0.0 {
        return None;
    }
    let distance = if is_metric {
        100.0
    } else {
        YARDS_100_IN_METRES
    };
    let total = js_round(distance / meters_per_second);
    (total.is_finite() && total <= MAX_PACE_SECONDS).then_some(total)
}

/// Swim pace per 100 m, or per 100 yd.
pub fn format_swim_pace(meters_per_second: f64, is_metric: bool) -> String {
    swim_pace_total_seconds(meters_per_second, is_metric)
        .map_or_else(|| "--:--".to_string(), min_sec)
}

/// A sport's pace without its unit: per 100 m or 100 yd for a swim, per
/// kilometre or mile otherwise.
pub fn format_sport_pace(meters_per_second: f64, is_swim: bool, is_metric: bool) -> String {
    if is_swim {
        format_swim_pace(meters_per_second, is_metric)
    } else {
        format_pace_compact(meters_per_second, is_metric)
    }
}

/// A speed as pace text in both unit systems, metric first, for a sport read
/// as a pace: per kilometre or mile on foot, per 100 m or 100 yd in the water.
/// `None` for any other sport, which reads a speed, and for a speed that has no
/// pace.
pub fn sport_pace_text(meters_per_second: f64, sport: &str) -> Option<(String, String)> {
    if !crate::sport::reads_as_pace(sport) {
        return None;
    }
    let is_swim = crate::sport::is_swimming(sport);
    sport_pace_parts(meters_per_second, is_swim, true)?;
    Some((
        format_sport_pace(meters_per_second, is_swim, true),
        format_sport_pace(meters_per_second, is_swim, false),
    ))
}

/// The figures [`format_sport_pace`] prints, as whole minutes and seconds, and
/// None where it prints the absent mark.
pub fn sport_pace_parts(
    meters_per_second: f64,
    is_swim: bool,
    is_metric: bool,
) -> Option<crate::FfiPaceParts> {
    let total = if is_swim {
        swim_pace_total_seconds(meters_per_second, is_metric)
    } else {
        pace_seconds(meters_per_second, is_metric)
    }?;
    let (minutes, seconds) = min_sec_parts(total);
    Some(crate::FfiPaceParts {
        minutes: u32::try_from(minutes).ok()?,
        seconds: u32::try_from(seconds).ok()?,
    })
}
