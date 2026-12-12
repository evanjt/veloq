//! The device clock and the calendar windows read against it, in the wall-clock seconds an
//! activity's date is recorded in.

pub(crate) const SECONDS_PER_DAY: i64 = 86_400;

/// Now, twice: the true instant the snapshot is stamped with, and the same
/// moment as the zoneless wall clock an activity's date is recorded in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Clock {
    pub now_seconds: i64,
    pub now_wall_seconds: i64,
}

impl Clock {
    /// The device clock, read through the local zone.
    pub fn now() -> Self {
        let now = chrono::Local::now();
        Clock {
            now_seconds: now.timestamp(),
            now_wall_seconds: now.naive_local().and_utc().timestamp(),
        }
    }
}

/// The Monday-first week a wall-clock day falls in, numbered from the epoch. Day zero was a
/// Thursday, so week `n` begins on day `7n - 3`, and [`week_start_seconds`] is its inverse.
pub(crate) fn week_of_day(day: i64) -> i64 {
    (day + 3).div_euclid(7)
}

/// The first wall-clock second of week `week`, its Monday at midnight.
pub(crate) fn week_start_seconds(week: i64) -> i64 {
    (week * 7 - 3) * SECONDS_PER_DAY
}

/// Monday of this week to now, and the same elapsed part of the week before, in the wall-clock
/// seconds an activity's date is recorded in.
pub fn week_bounds(now_wall_seconds: i64) -> (i64, i64, i64, i64) {
    let current_start =
        week_start_seconds(week_of_day(now_wall_seconds.div_euclid(SECONDS_PER_DAY)));
    (
        current_start,
        now_wall_seconds,
        current_start - 7 * SECONDS_PER_DAY,
        now_wall_seconds - 7 * SECONDS_PER_DAY,
    )
}

/// The weekly card's four periods to now, each against the period before it,
/// as `(current_start, current_end, previous_start, previous_end)`: the week,
/// the calendar month, and three and six calendar months. The calendar year
/// is the season card's, which compares it on its own.
///
/// Every previous window ends the same elapsed span after its own start as the
/// current one has run, to the second, as [`week_bounds`] does for the week.
/// It never runs into the current period, so a previous month shorter than
/// the elapsed part of this one is taken whole.
pub fn summary_period_bounds(now_wall_seconds: i64) -> [(i64, i64, i64, i64); 4] {
    use chrono::{Datelike, Months, NaiveDate};
    let today = chrono::DateTime::from_timestamp(now_wall_seconds, 0)
        .map_or(NaiveDate::default(), |now| now.date_naive());
    let first = NaiveDate::from_ymd_opt(today.year(), today.month(), 1).unwrap_or(today);
    let midnight = |date: NaiveDate| date.and_time(chrono::NaiveTime::MIN).and_utc().timestamp();
    let months_back = |n: u32| midnight(first.checked_sub_months(Months::new(n)).unwrap_or(first));
    let bounds = |current_start: i64, previous_start: i64| {
        let previous_end =
            (previous_start + (now_wall_seconds - current_start)).min(current_start - 1);
        (
            current_start,
            now_wall_seconds,
            previous_start,
            previous_end,
        )
    };
    [
        week_bounds(now_wall_seconds),
        bounds(months_back(0), months_back(1)),
        bounds(months_back(2), months_back(5)),
        bounds(months_back(5), months_back(11)),
    ]
}

/// The wall-clock seconds of the `days` days ending today, from midnight on the first day to the
/// last second of today, in the space an activity's date is recorded in.
pub(crate) fn trailing_days_bounds(now_wall_seconds: i64, days: i64) -> (i64, i64) {
    let today = now_wall_seconds.div_euclid(SECONDS_PER_DAY);
    let end = (today + 1) * SECONDS_PER_DAY - 1;
    let start = (today - (days - 1)) * SECONDS_PER_DAY;
    (start, end)
}
