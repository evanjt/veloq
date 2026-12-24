use super::{Effort, efficiency_trend, section_traversals_trend};
use crate::EfficiencyDirection;

const DAY: i64 = 86_400;

/// One 1 km effort of 300 s, whose heart rate sits `offset` away from
/// 150 bpm as a fraction of it.
fn effort(day: i64, offset: f64) -> Effort {
    Effort {
        time_secs: 300.0,
        avg_hr: 150.0 * (1.0 + offset),
        distance_meters: 1000.0,
        date: 1_700_000_000 + day * DAY,
        avg_power: None,
    }
}

fn direction(efforts: &[Effort]) -> EfficiencyDirection {
    efficiency_trend("s1", "Run", "Hill", efforts)
        .expect("enough efforts for a trend")
        .direction
}

#[test]
fn a_clean_ten_percent_fall_over_a_season_is_improving() {
    let efforts: Vec<Effort> = (0..12)
        .map(|i| effort(i * 300 / 11, -0.10 * i as f64 / 11.0))
        .collect();
    assert_eq!(direction(&efforts), EfficiencyDirection::Improving);
}

#[test]
fn a_clean_ten_percent_rise_over_a_season_is_worsening() {
    let efforts: Vec<Effort> = (0..12)
        .map(|i| effort(i * 300 / 11, 0.10 * i as f64 / 11.0))
        .collect();
    assert_eq!(direction(&efforts), EfficiencyDirection::Worsening);
}

use super::{EFFICIENCY_NEW_CLAIM_DAYS, Traversal, efficiency_claim, efficiency_comparison_blocks};

/// 2026-12-27, the start of the day the panel is read on.
const TODAY: i64 = 1_798_329_600;
/// 2025-12-01 and 2022-12-01, at midnight.
const LAST_DECEMBER: i64 = 1_764_547_200;
const FOUR_YEARS_AGO: i64 = 1_669_852_800;
/// 2026-12-01 at midnight.
const THIS_DECEMBER: i64 = TODAY - 26 * DAY;
const SECTION_METRES: f64 = 1000.0;

/// One lap of the 1 km section at 300 s, at 08:00 on `day`, taken by
/// `activity` at `bpm`.
fn lap(activity: &str, day: i64, bpm: f64) -> Traversal {
    paced_lap(activity, day, bpm, 300.0)
}

fn paced_lap(activity: &str, day: i64, bpm: f64, secs: f64) -> Traversal {
    Traversal {
        activity_id: activity.to_string(),
        effort: Effort {
            time_secs: secs,
            avg_hr: bpm,
            distance_meters: 1000.0,
            date: day + 8 * 3600,
            avg_power: None,
        },
    }
}

/// `count` activities, one lap each, every `step` days from `start`, at
/// `bpm` plus a scatter of one beat either way.
fn block(tag: &str, start: i64, count: usize, step: i64, bpm: f64) -> Vec<Traversal> {
    (0..count)
        .map(|i| {
            let scatter = if i % 2 == 0 { 1.0 } else { -1.0 };
            lap(
                &format!("{tag}{i}"),
                start + i as i64 * step * DAY,
                bpm + scatter,
            )
        })
        .collect()
}

fn claim(traversals: &[Traversal], today: i64) -> Option<crate::FfiEfficiencyTrend> {
    efficiency_claim("s1", "Run", "Hill", SECTION_METRES, traversals, today)
}

fn last_year_against_this_month() -> Vec<Traversal> {
    let mut traversals = block("old", LAST_DECEMBER, 10, 2, 160.0);
    traversals.extend(block("new", THIS_DECEMBER, 5, 1, 150.0));
    traversals
}

#[test]
fn ten_last_december_against_five_this_december_is_a_new_improvement() {
    let trend = claim(&last_year_against_this_month(), TODAY).expect("fifteen activities");
    assert_eq!(trend.direction, EfficiencyDirection::Improving);
    assert!(
        (trend.hr_change_bpm + 10.0).abs() < 1.0,
        "{}",
        trend.hr_change_bpm
    );
    assert!(trend.hr_change_interval_bpm > 0.0);
    assert_eq!(trend.effort_count, 15);
    assert_eq!(trend.points.len(), 15);
    let comparison = trend.comparison.expect("a claim carries its blocks");
    assert_eq!(
        (comparison.recent_count, comparison.baseline_count),
        (5, 10)
    );
    assert_eq!(comparison.baseline_from, (LAST_DECEMBER + 8 * 3600) as f64);
    assert_eq!(comparison.recent_from, (THIS_DECEMBER + 8 * 3600) as f64);
    assert!((comparison.baseline_hr_bpm - 160.0).abs() < 1.0);
    assert!((comparison.recent_hr_bpm - 150.0).abs() < 1.0);
    assert!(comparison.is_new);
}

#[test]
fn the_same_efforts_a_week_later_make_no_new_claim() {
    let trend = claim(&last_year_against_this_month(), TODAY + 7 * DAY).expect("still fifteen");
    assert_eq!(trend.direction, EfficiencyDirection::Improving);
    assert!(!trend.comparison.expect("blocks").is_new);
}

#[test]
fn a_claim_that_already_held_four_weeks_ago_is_not_new() {
    let mut traversals = last_year_against_this_month();
    traversals.push(lap("newest", TODAY + 2 * DAY, 150.0));
    let trend = claim(&traversals, TODAY + EFFICIENCY_NEW_CLAIM_DAYS * DAY).expect("sixteen");
    assert_eq!(trend.direction, EfficiencyDirection::Improving);
    assert!(!trend.comparison.expect("blocks").is_new);
}

#[test]
fn efforts_four_years_old_are_no_baseline_though_the_whole_history_reads_improving() {
    let mut traversals = block("old", FOUR_YEARS_AGO, 19, 3, 165.0);
    traversals.extend(block("new", THIS_DECEMBER, 5, 1, 150.0));
    assert!(claim(&traversals, TODAY).is_none());
    let efforts: Vec<Effort> = traversals.iter().map(|t| t.effort).collect();
    assert_eq!(direction(&efforts), EfficiencyDirection::Improving);
}

/// The recent block's shift, as a multiple of the 95 % margin of a
/// two-block comparison with the same scatter and no shift.
fn shifted_by_margins(margins: f64) -> (Vec<Traversal>, f64) {
    let scatter = [6.0, -6.0, 3.0, -3.0, 0.0, 5.0, -5.0, 2.0, -2.0, 0.0];
    let older: Vec<f64> = scatter.iter().map(|s| 150.0 + s).collect();
    let newer: Vec<f64> = scatter[..5].iter().map(|s| 150.0 + s).collect();
    let unshifted = crate::stats::trend::mean_shift(&older, &newer).expect("two blocks");
    let margin = crate::stats::trend::t_critical_95(unshifted.dof) * unshifted.std_error;
    assert!(
        margin > 0.02 * 150.0,
        "the margin, not the 2 % floor, decides"
    );
    let shift = margins * margin;
    let mut traversals: Vec<Traversal> = older
        .iter()
        .enumerate()
        .map(|(i, bpm)| lap(&format!("old{i}"), LAST_DECEMBER + i as i64 * DAY, *bpm))
        .collect();
    traversals.extend(newer.iter().enumerate().map(|(i, bpm)| {
        lap(
            &format!("new{i}"),
            THIS_DECEMBER + i as i64 * DAY,
            bpm + shift,
        )
    }));
    (traversals, margin)
}

#[test]
fn a_change_inside_one_and_a_quarter_margins_is_flat() {
    let (traversals, margin) = shifted_by_margins(1.1);
    let trend = claim(&traversals, TODAY).expect("fifteen activities");
    assert_eq!(trend.direction, EfficiencyDirection::Flat);
    assert!(
        (trend.hr_change_interval_bpm - margin).abs() < 1e-6,
        "the plain 95 % margin"
    );
}

#[test]
fn a_change_past_one_and_a_quarter_margins_is_called() {
    let (traversals, _) = shifted_by_margins(1.4);
    let trend = claim(&traversals, TODAY).expect("fifteen activities");
    assert_eq!(trend.direction, EfficiencyDirection::Worsening);
}

#[test]
fn a_change_under_two_percent_of_heart_rate_is_flat() {
    let mut traversals: Vec<Traversal> = (0..10)
        .map(|i| lap(&format!("old{i}"), LAST_DECEMBER + i * DAY, 160.0))
        .collect();
    traversals.extend((0..5).map(|i| lap(&format!("new{i}"), THIS_DECEMBER + i * DAY, 157.0)));
    let trend = claim(&traversals, TODAY).expect("fifteen activities");
    assert_eq!(trend.direction, EfficiencyDirection::Flat);
}

#[test]
fn seven_activities_make_no_claim_and_laps_of_one_activity_count_once() {
    let mut traversals = block("old", LAST_DECEMBER, 4, 2, 160.0);
    traversals.extend(block("new", THIS_DECEMBER, 3, 1, 150.0));
    assert!(claim(&traversals, TODAY).is_none());
    traversals.push(lap("new0", THIS_DECEMBER, 150.0));
    traversals.push(lap("new0", THIS_DECEMBER, 152.0));
    assert!(
        claim(&traversals, TODAY).is_none(),
        "three laps of one activity are one"
    );
    traversals.push(lap("one-more", THIS_DECEMBER + 3 * DAY, 150.0));
    let trend = claim(&traversals, TODAY).expect("eight activities");
    assert_eq!(trend.effort_count, 8);
}

#[test]
fn laps_shorter_than_three_minutes_are_not_read() {
    let mut traversals = block("old", LAST_DECEMBER, 10, 2, 160.0);
    traversals.extend(
        (0..5).map(|i| paced_lap(&format!("new{i}"), THIS_DECEMBER + i * DAY, 150.0, 170.0)),
    );
    let trend = claim(&traversals, TODAY).expect("the ten older activities");
    assert_eq!(trend.effort_count, 10);
    assert_eq!(trend.direction, EfficiencyDirection::Flat);
}

#[test]
fn heart_rate_that_follows_pace_in_both_blocks_is_flat() {
    // Heart rate rises 20 bpm per metre a second on this section, and the
    // recent block was run faster.
    let at_pace = |activity: String, day: i64, secs: f64| {
        paced_lap(&activity, day, 100.0 + 20.0 * 1000.0 / secs, secs)
    };
    let mut traversals: Vec<Traversal> = (0..10)
        .map(|i| {
            let secs = [330.0, 300.0, 315.0, 345.0][i as usize % 4];
            at_pace(format!("old{i}"), LAST_DECEMBER + i * DAY, secs)
        })
        .collect();
    traversals.extend((0..5).map(|i| {
        let secs = [250.0, 270.0, 260.0, 280.0, 300.0][i as usize];
        at_pace(format!("new{i}"), THIS_DECEMBER + i * DAY, secs)
    }));
    let trend = claim(&traversals, TODAY).expect("fifteen activities");
    assert_eq!(trend.direction, EfficiencyDirection::Flat);
}

#[test]
fn block_sizes_follow_the_number_of_activities() {
    assert_eq!(efficiency_comparison_blocks(7), None);
    let table = [
        (8, (3, 5)),
        (10, (5, 5)),
        (13, (5, 8)),
        (14, (4, 10)),
        (15, (5, 10)),
        (30, (5, 10)),
    ];
    for (activities, blocks) in table {
        assert_eq!(
            efficiency_comparison_blocks(activities),
            Some(blocks),
            "{activities}"
        );
        let traversals = block("a", THIS_DECEMBER - 40 * DAY, activities, 1, 150.0);
        let trend = claim(&traversals, TODAY).expect("eight or more");
        let comparison = trend.comparison.expect("blocks");
        assert_eq!(
            (
                comparison.recent_count as usize,
                comparison.baseline_count as usize
            ),
            blocks,
            "{activities}"
        );
        assert_eq!(trend.points.len(), blocks.0 + blocks.1);
    }
}

#[test]
fn efforts_past_the_outer_limit_are_not_compared() {
    let mut traversals = block("older", TODAY - 770 * DAY, 5, 1, 160.0);
    traversals.extend(block("old", LAST_DECEMBER, 5, 2, 160.0));
    traversals.extend(block("new", THIS_DECEMBER, 5, 1, 150.0));
    let trend = claim(&traversals, TODAY).expect("ten within the limit");
    assert_eq!(trend.effort_count, 10);
}

/// Scenario: three activities of four laps each, heart rate moving between
/// days and by one beat between laps.
///
/// Expected behaviour: the laps pool to one effort per activity, so the trend
/// counts three, still needs five, and calls no direction.
#[test]
fn laps_of_one_activity_are_one_effort_in_a_section_trend() {
    let bpm = [150.0, 156.0, 162.0];
    let traversals: Vec<Traversal> = bpm
        .iter()
        .enumerate()
        .flat_map(|(a, base)| {
            (0..4).map(move |l| {
                paced_lap(
                    &format!("a{a}"),
                    a as i64 * 30 * DAY,
                    base + l as f64,
                    300.0,
                )
            })
        })
        .collect();
    let trend = section_traversals_trend("s1", "Run", "Hill", SECTION_METRES, &traversals)
        .expect("three activities make a trend");
    assert_eq!(trend.effort_count, 3);
    assert_eq!(trend.efforts_needed, 5);
    assert_eq!(trend.direction, EfficiencyDirection::Flat);
    assert_eq!(trend.points.len(), 3);
}
