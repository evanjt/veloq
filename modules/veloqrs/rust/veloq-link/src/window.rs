//! The client's clock and the date windows the reads take.
//!
//! An activity is dated in wall-clock seconds: the local date and time read as
//! if they were UTC. A read that takes a window or an instant takes it in those
//! seconds, from the client's own clock, so every client does the same
//! arithmetic from here rather than its own.

use serde_json::{Value, json};

const DAY: i64 = 86_400;

/// The spans `fitness.screen` is asked for, in days, as the page asks.
pub const SCREEN_SPAN_DAYS: [u32; 4] = [42, 90, 180, 365];

/// The wall-clock seconds of an instant `utc_seconds` since the Unix epoch, in
/// a zone `offset_seconds` east of UTC.
pub fn wall_seconds(utc_seconds: i64, offset_seconds: i64) -> i64 {
    utc_seconds + offset_seconds
}

/// The days since 1970-01-01 of a civil date.
pub fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let year = year - i64::from(month <= 2);
    let era = year.div_euclid(400);
    let year_of_era = year.rem_euclid(400);
    let shifted = (month + 9) % 12;
    let day_of_year = (153 * shifted + 2) / 5 + day - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    era * 146_097 + day_of_era - 719_468
}

/// The civil date of a day count since 1970-01-01.
pub fn civil_from_days(days: i64) -> (i64, i64, i64) {
    let shifted = days + 719_468;
    let era = shifted.div_euclid(146_097);
    let day_of_era = shifted.rem_euclid(146_097);
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_part = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_part + 2) / 5 + 1;
    let month = if month_part < 10 {
        month_part + 3
    } else {
        month_part - 9
    };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    (year, month, day)
}

/// Whether a day sits in another calendar year than the day `on`, both day
/// counts since 1970-01-01. The one rule every reader of a date shares.
pub fn year_differs(day: i64, on: i64) -> bool {
    civil_from_days(day).0 != civil_from_days(on).0
}

/// The `YYYY-MM-DD` day a wall-clock second falls on.
pub fn day_of(wall: i64) -> String {
    let (year, month, day) = civil_from_days(wall.div_euclid(DAY));
    format!("{year:04}-{month:02}-{day:02}")
}

/// The first second of the day a wall-clock second falls on.
pub fn start_of_day(wall: i64) -> i64 {
    wall.div_euclid(DAY) * DAY
}

/// The last whole second of the day a wall-clock second falls on.
pub fn end_of_day(wall: i64) -> i64 {
    start_of_day(wall) + DAY - 1
}

/// The first second of January of the year a wall-clock second falls in, `back`
/// years earlier.
pub fn start_of_year(wall: i64, back: i64) -> i64 {
    let (year, _, _) = civil_from_days(wall.div_euclid(DAY));
    days_from_civil(year - back, 1, 1) * DAY
}

/// What `feed.summary` is asked: the instant its weeks run to.
pub fn summary_params(now_wall: i64) -> Value {
    json!({ "nowWallSeconds": now_wall as f64 })
}

/// What `fitness.screen` is asked, as the page asks it: a year of heatmap days
/// ending today and the monthly rows from the start of last year.
pub fn fitness_screen_params(now_wall: i64) -> Value {
    json!({
        "spanDays": SCREEN_SPAN_DAYS,
        "windows": {
            "heatmapFirstDay": day_of(now_wall - 364 * DAY),
            "heatmapLastDay": day_of(now_wall),
            "months": {
                "startTs": start_of_year(now_wall, 1) as f64,
                "endTs": end_of_day(now_wall) as f64,
            },
            "nowWallSeconds": now_wall as f64,
        },
    })
}

/// What `fitness.wellness` is asked for the last `days` days, today included.
pub fn wellness_params(now_wall: i64, days: u32) -> Value {
    let first = now_wall - (i64::from(days).max(1) - 1) * DAY;
    json!({ "oldest": day_of(first), "newest": day_of(now_wall) })
}

/// What `feed.page` is asked for the activities of the last `days` days, newest
/// first, at most `limit` of them.
pub fn recent_feed_params(now_wall: i64, days: u32, limit: u32) -> Value {
    let first = now_wall - (i64::from(days).max(1) - 1) * DAY;
    json!({
        "limit": limit,
        "oldestTs": start_of_day(first) as f64,
        "newestTs": end_of_day(now_wall) as f64,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 2024-03-01 12:00:00 in a zone one hour east of UTC, a leap year.
    const NOW: i64 = 1_709_290_800 + 3_600;

    #[test]
    fn a_wall_second_names_its_day() {
        assert_eq!(day_of(NOW), "2024-03-01");
        assert_eq!(day_of(NOW - DAY), "2024-02-29");
        assert_eq!(day_of(0), "1970-01-01");
        assert_eq!(day_of(-1), "1969-12-31");
    }

    #[test]
    fn civil_dates_round_trip_through_day_counts() {
        for days in [-800_000, -1, 0, 59, 60, 19_783, 2_932_896] {
            let (year, month, day) = civil_from_days(days);
            assert_eq!(days_from_civil(year, month, day), days);
        }
    }

    #[test]
    fn the_fitness_screen_runs_a_year_of_heatmap_back_and_months_from_last_january() {
        let params = fitness_screen_params(NOW);
        let windows = &params["windows"];
        assert_eq!(windows["heatmapLastDay"], "2024-03-01");
        assert_eq!(windows["heatmapFirstDay"], "2023-03-03");
        assert_eq!(
            day_of(windows["months"]["startTs"].as_f64().unwrap() as i64),
            "2023-01-01"
        );
        assert_eq!(
            windows["months"]["endTs"].as_f64().unwrap() as i64,
            end_of_day(NOW)
        );
        assert_eq!(params["spanDays"], json!([42, 90, 180, 365]));
    }

    #[test]
    fn a_window_of_one_day_is_today_alone() {
        assert_eq!(
            wellness_params(NOW, 1),
            json!({ "oldest": "2024-03-01", "newest": "2024-03-01" })
        );
        assert_eq!(wellness_params(NOW, 7)["oldest"], "2024-02-24");
        assert_eq!(wellness_params(NOW, 0)["oldest"], "2024-03-01");
    }
}
