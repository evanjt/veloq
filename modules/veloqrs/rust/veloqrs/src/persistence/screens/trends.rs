//! Screen reads for the trends family.

use super::insights::{load_comparable, strided};

/// History points a trend carries. The graphic is a strip a few dozen pixels
/// wide, and a trend's series is read whole for its own arithmetic anyway, so
/// the cap is on what crosses the bridge rather than on what is read.
pub(crate) const TREND_HISTORY_POINTS: u32 = 30;

/// The section's line as a card thumbnail draws it. The strip is 48 by 36
/// points, so a six-hundred-point consensus line is six hundred coordinates
/// crossing the FFI on the slowest screen read to paint the same forty pixels.
pub(super) const PREVIEW_POINTS: usize = 64;

pub(crate) fn preview_line(points: &[crate::GpsPoint]) -> Vec<u8> {
    crate::persistence::codec::encode_polyline(&strided(points, PREVIEW_POINTS))
}

/// A week's moving time in hours, rounded to the tenth the summary card and
/// the widget print. A non-finite total reads as none.
pub(crate) fn week_hours(week: &crate::FfiPeriodStats) -> f64 {
    let seconds = if week.total_duration.is_finite() {
        week.total_duration
    } else {
        0.0
    };
    (seconds / 3600.0 * 10.0).round() / 10.0
}

/// The arrows for this week's hours and activity count against the same part
/// of the week before, judged once for the summary card and the widget. Hours
/// are judged as printed, so the arrow never disagrees with the two numbers.
///
/// `whole` says both weeks are fully on the device. The local total of a week
/// the device holds part of is not the week's total, so no arrow is drawn
/// until it is, the rule [`summary_comparison`] holds for the weekly card.
pub(crate) fn week_trends(
    current: &crate::FfiPeriodStats,
    previous: &crate::FfiPeriodStats,
    whole: bool,
) -> (Option<String>, Option<String>) {
    if !whole {
        return (None, None);
    }
    (
        crate::stats::trend_table::glyph(
            "weekHours",
            Some(week_hours(current)),
            Some(week_hours(previous)),
        ),
        crate::stats::trend_table::glyph(
            "weekCount",
            Some(f64::from(current.count)),
            Some(f64::from(previous.count)),
        ),
    )
}

/// One total against the same total of an earlier period, or none when the
/// earlier one is not a positive number. The percent is absent when the move
/// rounds to zero, so an arrow is never drawn beside "0%". The move is judged through the trend
/// table on the values as printed, `(current, previous)`, so the arrow never
/// disagrees with the two numbers, and sized from the raw totals.
pub(crate) fn stat_trend(
    metric: &str,
    printed: (f64, f64),
    current: f64,
    previous: f64,
) -> Option<crate::FfiStatTrend> {
    if !(previous.is_finite() && previous > 0.0 && current.is_finite()) {
        return None;
    }
    let glyph = crate::stats::trend_table::glyph(metric, Some(printed.0), Some(printed.1))?;
    let change = (current - previous) / previous * 100.0;
    let whole_percent = change.abs().round() as u32;
    let percent = (glyph != "→" && whole_percent > 0).then_some(whole_percent);
    Some(crate::FfiStatTrend {
        glyph,
        percent,
        change,
    })
}

/// A period against the one before it, with the four totals judged once.
/// Hours are judged to the tenth, as [`week_trends`] judges them for the home
/// card, distance in kilometres and load in whole points.
///
/// Both periods carry their census coverage, and no total is judged while
/// either is not fully on the device: the local sum of a period the device
/// holds part of is not the period's total, so a move against it is a move
/// the account never made.
pub(crate) fn summary_comparison(
    conn: &rusqlite::Connection,
    bounds: (i64, i64, i64, i64),
) -> rusqlite::Result<crate::FfiSummaryComparison> {
    summary_comparison_in(conn, bounds, &[])
}

/// [`summary_comparison`] over the sport families chosen, every sport when
/// none is. Coverage is the account's, so it does not move with the sport.
pub(crate) fn summary_comparison_in(
    conn: &rusqlite::Connection,
    (current_start, current_end, previous_start, previous_end): (i64, i64, i64, i64),
    families: &[crate::FfiSportFamily],
) -> rusqlite::Result<crate::FfiSummaryComparison> {
    use crate::persistence::activities::pooled::period_coverage;
    use crate::persistence::fitness::derivations::pooled::try_period_stats_in;
    let current = try_period_stats_in(conn, current_start, current_end, families)?;
    let previous = try_period_stats_in(conn, previous_start, previous_end, families)?;
    let current_coverage = period_coverage(conn, current_start, current_end);
    let previous_coverage = period_coverage(conn, previous_start, previous_end);
    let whole = current_coverage != crate::RangeCoverage::NotFetched
        && previous_coverage != crate::RangeCoverage::NotFetched;
    let stat_trend = |metric: &str, printed: (f64, f64), current: f64, previous: f64| {
        if whole {
            stat_trend(metric, printed, current, previous)
        } else {
            None
        }
    };
    let range = |start: i64, end: i64| crate::FfiTimestampRange {
        start_ts: start as f64,
        end_ts: end as f64,
    };
    let (count, prev_count) = (f64::from(current.count), f64::from(previous.count));
    let (km, prev_km) = (
        current.total_distance / 1000.0,
        previous.total_distance / 1000.0,
    );
    let (load, prev_load) = (current.total_tss.round(), previous.total_tss.round());
    Ok(crate::FfiSummaryComparison {
        current: range(current_start, current_end),
        previous: range(previous_start, previous_end),
        count: stat_trend("weekCount", (count, prev_count), count, prev_count),
        duration: stat_trend(
            "weekHours",
            (week_hours(&current), week_hours(&previous)),
            current.total_duration,
            previous.total_duration,
        ),
        distance: stat_trend("weekDistance", (km, prev_km), km, prev_km),
        load: if load_comparable(&current, &previous) {
            stat_trend("weekTss", (load, prev_load), load, prev_load)
        } else {
            None
        },
        current_stats: current,
        previous_stats: previous,
        current_coverage,
        previous_coverage,
    })
}

/// The season card's four windows, each `(first second, last second)` inclusive
/// in the wall-clock seconds an activity's date is recorded in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct SeasonWindows {
    pub year_current: (i64, i64),
    pub year_previous: (i64, i64),
    pub month_current: (i64, i64),
    pub month_previous: (i64, i64),
}

/// The year and the month to date, each against the same elapsed span of the
/// year before, to the second `now_wall_seconds` names.
///
/// Every window starts at midnight on its first day. The current windows end
/// at the instant, as the weekly card's do; a previous window starts on the
/// same calendar day a year back and runs as many seconds as the current one
/// has, and never past the last second of its own year or month, so 29
/// February is set against the whole of the previous February.
pub(crate) fn season_windows(now_wall_seconds: i64) -> SeasonWindows {
    use chrono::{Datelike, NaiveDate};
    let today = chrono::DateTime::from_timestamp(now_wall_seconds, 0)
        .map_or(NaiveDate::default(), |now| now.date_naive());
    let midnight = |date: NaiveDate| date.and_time(chrono::NaiveTime::MIN).and_utc().timestamp();
    let last_second =
        |date: NaiveDate| midnight(date) + chrono::Duration::days(1).num_seconds() - 1;
    let now = now_wall_seconds;
    let last_day_of_month = |year: i32, month: u32| {
        let next = if month == 12 {
            NaiveDate::from_ymd_opt(year + 1, 1, 1)
        } else {
            NaiveDate::from_ymd_opt(year, month + 1, 1)
        };
        next.and_then(|first| first.pred_opt())
    };
    let window = |first: NaiveDate, previous_first: NaiveDate, previous_last: NaiveDate| {
        let elapsed = now - midnight(first);
        let previous_end = (midnight(previous_first) + elapsed).min(last_second(previous_last));
        (
            (midnight(first), now),
            (midnight(previous_first), previous_end),
        )
    };
    let (year, month) = (today.year(), today.month());
    let year_start = NaiveDate::from_ymd_opt(year, 1, 1).unwrap_or(today);
    let month_start = NaiveDate::from_ymd_opt(year, month, 1).unwrap_or(today);
    let previous_year_start = NaiveDate::from_ymd_opt(year - 1, 1, 1).unwrap_or(year_start);
    let previous_month_start = NaiveDate::from_ymd_opt(year - 1, month, 1).unwrap_or(month_start);
    let (year_current, year_previous) = window(
        year_start,
        previous_year_start,
        NaiveDate::from_ymd_opt(year - 1, 12, 31).unwrap_or(previous_year_start),
    );
    let (month_current, month_previous) = window(
        month_start,
        previous_month_start,
        last_day_of_month(year - 1, month).unwrap_or(previous_month_start),
    );
    SeasonWindows {
        year_current,
        year_previous,
        month_current,
        month_previous,
    }
}

/// The season card's months, each against the same month a year before:
/// every whole month of this year before the current one, then the month to
/// date against the same span of last year's. The months are read off the
/// season windows of the instant the screen names.
pub(super) fn season_month_bounds(
    year_current: (i64, i64),
    month_current: (i64, i64),
    month_previous: (i64, i64),
) -> Vec<(i64, i64, i64, i64)> {
    use chrono::{Datelike, NaiveDate};
    let date = |ts: i64| chrono::DateTime::from_timestamp(ts, 0).map(|t| t.date_naive());
    let first = |year: i32, month: u32| {
        NaiveDate::from_ymd_opt(year, month, 1)
            .and_then(|d| d.and_hms_opt(0, 0, 0))
            .map(|t| t.and_utc().timestamp())
    };
    let whole = |year: i32, month: u32| {
        let (next_year, next_month) = if month == 12 {
            (year + 1, 1)
        } else {
            (year, month + 1)
        };
        Some((first(year, month)?, first(next_year, next_month)? - 1))
    };
    let mut bounds = Vec::new();
    if let (Some(year_start), Some(month_start)) = (date(year_current.0), date(month_current.0))
        && year_start.year() == month_start.year()
    {
        let year = month_start.year();
        for month in 1..month_start.month() {
            if let (Some(current), Some(previous)) = (whole(year, month), whole(year - 1, month)) {
                bounds.push((current.0, current.1, previous.0, previous.1));
            }
        }
    }
    bounds.push((
        month_current.0,
        month_current.1,
        month_previous.0,
        month_previous.1,
    ));
    bounds
}

/// The tail of a series, oldest first, capped.
///
/// Every insight card draws a graphic of its own history, and the points come
/// from whatever the generator already holds: a section's laps, a trend's daily
/// estimates. Taking the tail rather than the head because a card shows the
/// run-up to now, and capping because the graphic is a strip a few dozen pixels
/// wide and the bridge is not free.
///
/// A non-finite value is left out rather than carried: the strip is drawn from
/// these and one NaN takes the whole path with it.
pub(crate) fn series_tail<T>(
    points: impl IntoIterator<Item = T>,
    limit: u32,
    mut point: impl FnMut(T) -> (f64, f64),
) -> Vec<crate::FfiSeriesPoint> {
    activity_series_tail(points, limit, |p| {
        let (value, date) = point(p);
        (value, date, None)
    })
}

/// Gives each point of a pace series its pace text in both unit systems, per
/// 100 m and 100 yd for a swim and per kilometre and mile otherwise.
pub(crate) fn with_pace_text(
    mut points: Vec<crate::FfiSeriesPoint>,
    is_swim: bool,
) -> Vec<crate::FfiSeriesPoint> {
    for p in &mut points {
        p.metric_text = Some(crate::units::format_sport_pace(p.value, is_swim, true));
        p.imperial_text = Some(crate::units::format_sport_pace(p.value, is_swim, false));
    }
    points
}

/// [`series_tail`] for points that stand on an activity, each carrying the id
/// of the activity it was recorded in.
pub(crate) fn activity_series_tail<T>(
    points: impl IntoIterator<Item = T>,
    limit: u32,
    mut point: impl FnMut(T) -> (f64, f64, Option<String>),
) -> Vec<crate::FfiSeriesPoint> {
    let mut all: Vec<crate::FfiSeriesPoint> = points
        .into_iter()
        .map(|p| {
            let (value, date, activity_id) = point(p);
            crate::FfiSeriesPoint {
                value,
                date,
                activity_id,
                metric_text: None,
                imperial_text: None,
            }
        })
        .filter(|p| p.value.is_finite() && p.date.is_finite())
        .collect();
    if limit == 0 {
        return Vec::new();
    }
    let keep = limit as usize;
    if all.len() > keep {
        all.drain(..all.len() - keep);
    }
    all
}
