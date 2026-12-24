use super::super::*;
use crate::clock::{trailing_days_bounds, week_of_day, week_start_seconds};
use crate::{FfiActivityMetrics, FfiWellnessSparklines, FfiWidgetSnapshotData};

const DAY: i64 = 86_400;

// 2026-09-12 10:00, a Saturday, on the device's wall clock.
const LOCAL_NOW: i64 = 1_789_207_200;

// 2026-09-12 09:00 on the same wall clock: a ride an hour ago.
const RIDE: i64 = 1_789_203_600;

fn series(last: i32) -> Vec<i32> {
    vec![last - 2, last - 1, last]
}

fn ride(date: i64) -> FfiActivityMetrics {
    FfiActivityMetrics {
        activity_id: "i1".to_string(),
        name: "Morning Ride".to_string(),
        date: date as f64,
        distance: 42_100.0,
        moving_time: 5660,
        training_load: Some(62.0),
        sport_type: "Ride".to_string(),
        ..Default::default()
    }
}

fn data(ride_date: i64) -> FfiWidgetSnapshotData {
    FfiWidgetSnapshotData {
        sparklines: Some(FfiWellnessSparklines {
            fitness: series(50),
            fatigue: series(40),
            form: series(10),
            ..Default::default()
        }),
        latest: Some(ride(ride_date)),
        ..Default::default()
    }
}

fn context() -> FfiWidgetContext {
    FfiWidgetContext {
        locale: "en-AU".to_string(),
        is_metric: true,
        ..Default::default()
    }
}

// The true instant behind the same local wall clock, seen `offset_hours` east of Greenwich.
fn clock(offset_hours: i64) -> Clock {
    Clock {
        now_seconds: LOCAL_NOW - offset_hours * 3600,
        now_wall_seconds: LOCAL_NOW,
    }
}

fn at_wall(now_wall_seconds: i64) -> Clock {
    Clock {
        now_seconds: now_wall_seconds,
        now_wall_seconds,
    }
}

#[test]
fn shows_the_impact_of_a_ride_an_hour_ago_east_of_greenwich() {
    assert!(compose(&data(RIDE), &context(), clock(2)).impact.is_some());
}

#[test]
fn a_ride_taken_today_reads_as_today_whatever_the_offset() {
    for offset in [-8, 0, 2] {
        let s = compose(&data(RIDE), &context(), clock(offset));
        assert_eq!(
            s.latest.unwrap().date_label,
            "time.today",
            "offset {offset}"
        );
        assert_eq!(
            s.impact.unwrap().date_label,
            "time.today",
            "offset {offset}"
        );
    }
}

fn english() -> FfiWidgetContext {
    let months = [
        "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
    ];
    let part = |kind: &str, value: &str| DatePart {
        r#type: kind.to_string(),
        value: value.to_string(),
    };
    let month_day = vec![part("month", ""), part("literal", " "), part("day", "")];
    let mut month_day_year = month_day.clone();
    month_day_year.extend([part("literal", ", "), part("year", "")]);
    FfiWidgetContext {
        strings: [("time.today", "Today"), ("time.yesterday", "Yesterday")]
            .into_iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect(),
        dates: DateWords {
            weekdays: [
                "Sunday",
                "Monday",
                "Tuesday",
                "Wednesday",
                "Thursday",
                "Friday",
                "Saturday",
            ]
            .iter()
            .map(|s| s.to_string())
            .collect(),
            month_day: DatePattern {
                parts: month_day,
                months: months.iter().map(|s| s.to_string()).collect(),
            },
            month_day_year: DatePattern {
                parts: month_day_year,
                months: months.iter().map(|s| s.to_string()).collect(),
            },
            months: Vec::new(),
        },
        ..context()
    }
}

fn label(ctx: &FfiWidgetContext, ride_date: i64, now_wall_seconds: i64) -> String {
    compose(&data(ride_date), ctx, at_wall(now_wall_seconds))
        .latest
        .unwrap()
        .date_label
}

#[test]
fn the_latest_activity_carries_the_word_for_each_following_day() {
    let latest = compose(&data(RIDE), &english(), at_wall(LOCAL_NOW))
        .latest
        .unwrap();
    assert_eq!(latest.date_day, RIDE.div_euclid(DAY));
    assert_eq!(latest.date_labels.len(), 8);
    assert_eq!(latest.date_labels[0], "Today");
    assert_eq!(latest.date_labels[1], "Yesterday");
    assert_eq!(latest.date_labels[2], "Saturday");
    assert_eq!(latest.date_labels[6], "Saturday");
    assert_eq!(latest.date_labels[7], "Sep 12");
    for (age, word) in latest.date_labels.iter().enumerate() {
        let now = RIDE.div_euclid(DAY) * DAY + age as i64 * DAY + 3_600;
        assert_eq!(word, &label(&english(), RIDE, now), "age {age}");
    }
}

#[test]
fn an_activity_with_no_date_carries_no_day_words() {
    let latest = compose(&data(0), &context(), at_wall(LOCAL_NOW))
        .latest
        .unwrap();
    assert_eq!(latest.date_day, 0);
    assert!(latest.date_labels.is_empty());
}

// Expected values are worked from the calendar: 2026-09-14 and 2026-09-07 are Mondays.
const MONDAY_14TH: i64 = 1_789_344_000;
const MONDAY_7TH: i64 = 1_788_739_200;

#[test]
fn test_week_bounds_tuesday_matches_the_previous_elapsed_week() {
    let now = MONDAY_14TH + DAY + 8 * 3600;
    let (current_start, current_end, prev_start, prev_end) = week_bounds(now);
    assert_eq!(current_end, now);
    assert_eq!(prev_end, prev_start + (now - current_start));
}

#[test]
fn test_widget_weekly_delta_compares_matching_elapsed_weeks() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("widget_week_delta.db");
    let mut engine =
        crate::persistence::PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    let metric = |id: &str, date: i64, seconds: u32| crate::ActivityMetrics {
        activity_id: id.to_string(),
        name: id.to_string(),
        date,
        distance: 10_000.0,
        moving_time: seconds,
        elapsed_time: seconds,
        elevation_gain: 0.0,
        avg_hr: None,
        avg_power: None,
        sport_type: "Ride".to_string(),
        training_load: Some(seconds as f64 / 3600.0 * 100.0),
        ftp: None,
        power_zone_times: None,
        hr_zone_times: None,
    };
    engine
        .set_activity_metrics(vec![
            metric("current", MONDAY_14TH + DAY + 7 * 3600, 3600),
            metric("previous", MONDAY_7TH + DAY + 7 * 3600, 1800),
            metric("late", MONDAY_7TH + 3 * DAY, 27_000),
        ])
        .expect("metrics");

    let now = MONDAY_14TH + DAY + 8 * 3600;
    let snapshot = compose(
        &data_from(&engine.db, at_wall(now)),
        &context(),
        at_wall(now),
    );
    assert_eq!(snapshot.weekly.delta_pct, Some(100));
    crate::persistence::read_cache::close();
}

// Day zero was a Thursday, so a Monday's day number is divisible by 7 once 3 is added.
fn is_monday_day(day: i64) -> bool {
    (day + 3).rem_euclid(7) == 0
}

const SWEEP_SECONDS: [i64; 6] = [0, 1, 3600, 43_200, DAY - 3600, DAY - 1];

#[test]
fn week_windows_start_on_a_monday_midnight_and_the_previous_one_matches_elapsed_time() {
    assert!(is_monday_day(MONDAY_14TH / DAY) && MONDAY_14TH % DAY == 0);
    assert!(is_monday_day(MONDAY_7TH / DAY) && MONDAY_7TH % DAY == 0);
    assert_eq!(week_bounds(MONDAY_14TH).0, MONDAY_14TH);
    assert_eq!(week_bounds(MONDAY_14TH - 1).0, MONDAY_7TH);
    for day in -800..4000 {
        for second in SWEEP_SECONDS {
            let now = day * DAY + second;
            let (start, end, prev_start, prev_end) = week_bounds(now);
            let tag = format!("now {now}");
            assert!(is_monday_day(start / DAY) && start % DAY == 0, "{tag}");
            assert!(start <= now && now < start + 7 * DAY, "{tag}");
            assert_eq!(end, now, "{tag}");
            assert_eq!(prev_start, start - 7 * DAY, "{tag}");
            assert_eq!(prev_end - prev_start, now - start, "{tag}");
            assert!(prev_end < start, "{tag}");
        }
    }
}

#[test]
fn week_numbers_are_monday_first_and_their_start_inverts_them() {
    assert_eq!(week_start_seconds(0), -3 * DAY);
    assert_eq!(week_of_day(-3), 0);
    assert_eq!(week_of_day(3), 0);
    assert_eq!(week_of_day(4), 1);
    for week in -300..600 {
        let first_day = week_start_seconds(week) / DAY;
        assert!(is_monday_day(first_day), "week {week}");
        assert_eq!(week_of_day(first_day - 1), week - 1, "week {week}");
        for offset in 0..7 {
            assert_eq!(week_of_day(first_day + offset), week, "week {week}");
        }
    }
}

#[test]
fn trailing_windows_run_whole_days_to_the_last_second_of_today() {
    for day in -400..4000 {
        for second in SWEEP_SECONDS {
            let now = day * DAY + second;
            for days in [1, 2, 7, 30, 31] {
                let (start, end) = trailing_days_bounds(now, days);
                let tag = format!("now {now}, {days} days");
                assert_eq!(start % DAY, 0, "{tag}");
                assert_eq!((end + 1) % DAY, 0, "{tag}");
                assert_eq!(end - start + 1, days * DAY, "{tag}");
                assert!(start <= now && now <= end, "{tag}");
                assert_eq!(end, (day + 1) * DAY - 1, "{tag}");
            }
            assert_eq!(
                strength_bounds(now),
                trailing_days_bounds(now, STRENGTH_WINDOW_DAYS),
                "now {now}"
            );
        }
    }
}

#[test]
fn impact_pairs_the_ride_day_with_the_day_before_within_two_days_and_the_series() {
    use chrono::DateTime;
    let mut fixture = data(RIDE);
    let len = 6usize;
    let form: Vec<i32> = (0..len as i32).map(|i| 100 + i * i).collect();
    let fitness: Vec<i32> = (0..len as i32).map(|i| 200 + 3 * i).collect();
    let fatigue: Vec<i32> = (0..len as i32).map(|i| 300 + 7 * i).collect();
    fixture.sparklines = Some(FfiWellnessSparklines {
        fitness: fitness.clone(),
        fatigue: fatigue.clone(),
        form: form.clone(),
        ..Default::default()
    });
    for now in [
        LOCAL_NOW,
        MONDAY_14TH,
        MONDAY_14TH + 1,
        MONDAY_14TH + DAY - 1,
    ] {
        for age in (-2 * 3600..=3 * DAY)
            .step_by(1_801)
            .chain([2 * DAY - 1, 2 * DAY, 2 * DAY + 1])
        {
            let ride_date = now - age;
            fixture.latest = Some(ride(ride_date));
            let got = compose(&fixture, &context(), at_wall(now)).impact;
            let days_back = (DateTime::from_timestamp(now, 0).unwrap().date_naive()
                - DateTime::from_timestamp(ride_date, 0).unwrap().date_naive())
            .num_days();
            let day = len as i64 - 1 - days_back;
            let tag = format!("now {now}, age {age}");
            if !(0..=2 * DAY).contains(&age) || day < 1 {
                assert!(got.is_none(), "{tag}");
                continue;
            }
            let impact = got.unwrap_or_else(|| panic!("{tag}"));
            let day = day as usize;
            assert_eq!(impact.form_after, f64::from(form[day]), "{tag}");
            assert_eq!(impact.form_before, f64::from(form[day - 1]), "{tag}");
            assert_eq!(impact.ctl_delta, 3.0, "{tag}");
            assert_eq!(impact.atl_delta, 7.0, "{tag}");
            assert_eq!(impact.tss_added, Some(62.0), "{tag}");
        }
    }
}

#[test]
fn the_date_label_follows_calendar_days_on_the_wall_clock() {
    use chrono::{DateTime, Datelike};
    let words = english();
    let plain = context();
    let months = [
        "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
    ];
    for now in [LOCAL_NOW, MONDAY_14TH + 1, MONDAY_14TH + DAY - 1] {
        let today = DateTime::from_timestamp(now, 0).unwrap().date_naive();
        for age in (0..=500 * DAY).step_by(20_011) {
            let ride_date = now - age;
            let date = DateTime::from_timestamp(ride_date, 0).unwrap().date_naive();
            let diff = (today - date).num_days();
            let tag = format!("now {now}, age {age}");
            let iso = date.format("%Y-%m-%d").to_string();
            let expected = match diff {
                0 => "Today".to_string(),
                1 => "Yesterday".to_string(),
                2..=6 => date.format("%A").to_string(),
                _ if date.year() == today.year() => {
                    format!("{} {}", months[date.month0() as usize], date.day())
                }
                _ => format!(
                    "{} {}, {}",
                    months[date.month0() as usize],
                    date.day(),
                    date.year()
                ),
            };
            assert_eq!(label(&words, ride_date, now), expected, "{tag}");
            if diff >= 2 {
                assert_eq!(label(&plain, ride_date, now), iso, "{tag}");
            }
        }
    }
}
