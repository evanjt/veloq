//! The device clock and the calendar windows read against it, in the wall-clock seconds an
//! activity's date is recorded in.

use chrono::Datelike;

pub(crate) const SECONDS_PER_DAY: i64 = 86_400;

/// The day count since 1970-01-01 that `veloq_link::window` takes for a date.
/// Chrono counts from the year 1, where 1970-01-01 is day 719,163.
pub(crate) fn day_count(date: chrono::NaiveDate) -> i64 {
    const UNIX_EPOCH_CE_DAY: i32 = 719_163;
    i64::from(date.num_days_from_ce() - UNIX_EPOCH_CE_DAY)
}

/// Whole calendar days from `day_wall` to `now_wall`, both in the zoneless wall clock an
/// activity's date is recorded in. Midnight is the boundary, not 24 hours, and a day in the
/// future counts as today.
pub(crate) fn calendar_days_since(day_wall: i64, now_wall: i64) -> u32 {
    (now_wall.div_euclid(SECONDS_PER_DAY) - day_wall.div_euclid(SECONDS_PER_DAY)).max(0) as u32
}

/// The wall clock a true instant reads on this device, as the zoneless seconds an activity's
/// date is recorded in.
pub(crate) fn wall_of_instant(instant: i64) -> i64 {
    use chrono::TimeZone;
    chrono::Local
        .timestamp_opt(instant, 0)
        .single()
        .map_or(instant, |at| at.naive_local().and_utc().timestamp())
}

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

/// Milliseconds since boot, counting the time the device slept, from a reading of
/// `(seconds, nanoseconds)`. `NaN` when the platform gave no reading, which a caller
/// treats as no clock rather than as zero.
pub(crate) fn boot_elapsed_ms_from(read: impl FnOnce() -> Option<(i64, i64)>) -> f64 {
    read().map_or(f64::NAN, |(seconds, nanos)| {
        seconds as f64 * 1_000.0 + nanos as f64 / 1_000_000.0
    })
}

#[cfg(unix)]
fn read_boot_clock() -> Option<(i64, i64)> {
    // Android and Linux count suspended time on `CLOCK_BOOTTIME`. Apple's
    // `CLOCK_MONOTONIC_RAW` is `mach_continuous_time`, which also runs through sleep.
    #[cfg(target_vendor = "apple")]
    const SOURCE: libc::clockid_t = libc::CLOCK_MONOTONIC_RAW;
    #[cfg(not(target_vendor = "apple"))]
    const SOURCE: libc::clockid_t = libc::CLOCK_BOOTTIME;
    let mut spec = libc::timespec {
        tv_sec: 0,
        tv_nsec: 0,
    };
    // SAFETY: `spec` is a valid, writable timespec for the duration of the call.
    let status = unsafe { libc::clock_gettime(SOURCE, &mut spec) };
    (status == 0).then(|| (i64::from(spec.tv_sec), i64::from(spec.tv_nsec)))
}

#[cfg(not(unix))]
fn read_boot_clock() -> Option<(i64, i64)> {
    None
}

/// Milliseconds since boot on a clock that counts time asleep and ignores the
/// phone's date and time being set: the one clock a recording tells a sleep from a step with.
pub fn boot_elapsed_ms() -> f64 {
    boot_elapsed_ms_from(read_boot_clock)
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

#[cfg(test)]
mod boot_clock_tests {
    use super::*;

    #[test]
    fn a_reading_is_milliseconds() {
        assert_eq!(boot_elapsed_ms_from(|| Some((90, 500_000_000))), 90_500.0);
    }

    #[test]
    fn a_missing_reading_is_not_a_number() {
        assert!(boot_elapsed_ms_from(|| None).is_nan());
    }

    #[cfg(unix)]
    #[test]
    fn the_host_clock_never_goes_backwards() {
        let first = boot_elapsed_ms();
        let second = boot_elapsed_ms();
        assert!(first > 0.0);
        assert!(second >= first);
    }

    #[cfg(unix)]
    #[test]
    fn the_host_clock_advances_with_a_real_sleep() {
        let first = boot_elapsed_ms();
        std::thread::sleep(std::time::Duration::from_millis(50));
        assert!(boot_elapsed_ms() - first >= 50.0);
    }
}

#[cfg(test)]
mod calendar_day_tests {
    use super::*;

    const DAY: i64 = SECONDS_PER_DAY;

    #[test]
    fn yesterday_evening_read_next_morning_is_one_day_ago() {
        let n = 20_000 * DAY;
        assert_eq!(calendar_days_since(n + 18 * 3600, n + DAY + 8 * 3600), 1);
    }

    #[test]
    fn monday_evening_read_thursday_morning_is_three_days_ago() {
        let monday = 20_000 * DAY;
        assert_eq!(
            calendar_days_since(monday + 18 * 3600, monday + 3 * DAY + 7 * 3600),
            3
        );
    }

    #[test]
    fn earlier_the_same_day_and_the_future_are_today() {
        let n = 20_000 * DAY;
        assert_eq!(calendar_days_since(n + 60, n + 23 * 3600), 0);
        assert_eq!(calendar_days_since(n + 3 * DAY, n), 0);
    }

    #[test]
    fn days_before_the_epoch_count_by_floor() {
        assert_eq!(calendar_days_since(-60, 60), 1);
    }
}
