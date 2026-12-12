use super::{Effort, efficiency_trend};
use crate::EfficiencyDirection;

const DAY: i64 = 86_400;

/// One 1 km effort at 150 bpm, `offset` away from 300 seconds as a
/// fraction of it.
fn effort(day: i64, offset: f64) -> Effort {
    Effort {
        time_secs: 300.0 * (1.0 + offset),
        avg_hr: 150.0,
        distance_meters: 1000.0,
        date: 1_700_000_000 + day * DAY,
    }
}

fn direction(efforts: &[Effort]) -> EfficiencyDirection {
    efficiency_trend("s1", "Run", "Hill", efforts)
        .expect("enough efforts for a trend")
        .direction
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_week_of_scatter_whose_fit_leans_down_is_flat() {
    // The fit falls 0.45 % a day, more than twice the old fixed rate, and
    // its standard error is 0.65 % a day.
    let efforts = [
        effort(0, 0.03),
        effort(2, -0.03),
        effort(3, 0.03),
        effort(5, 0.03),
        effort(7, -0.03),
    ];
    assert_eq!(direction(&efforts), EfficiencyDirection::Flat);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_week_of_scatter_whose_fit_leans_up_is_flat() {
    let efforts = [
        effort(0, -0.03),
        effort(2, 0.03),
        effort(3, -0.03),
        effort(5, -0.03),
        effort(7, 0.03),
    ];
    assert_eq!(direction(&efforts), EfficiencyDirection::Flat);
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_season_of_scatter_around_a_steady_fall_is_still_improving() {
    // Half a per cent either side of a 10 % fall: the interval is narrow
    // against a change that size.
    let efforts: Vec<Effort> = (0..12)
        .map(|i| {
            let wobble = if i % 2 == 0 { 0.005 } else { -0.005 };
            effort(i * 300 / 11, -0.10 * i as f64 / 11.0 + wobble)
        })
        .collect();
    assert_eq!(direction(&efforts), EfficiencyDirection::Improving);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_change_the_interval_supports_but_too_small_to_matter_is_flat() {
    // A clean half per cent over a season clears any interval and is not
    // a change in fitness anyone could feel.
    let efforts: Vec<Effort> = (0..12)
        .map(|i| effort(i * 300 / 11, -0.005 * i as f64 / 11.0))
        .collect();
    assert_eq!(direction(&efforts), EfficiencyDirection::Flat);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn four_clean_efforts_are_too_few_to_call() {
    let efforts: Vec<Effort> = (0..4)
        .map(|i| effort(i * 30, -0.10 * i as f64 / 3.0))
        .collect();
    assert_eq!(direction(&efforts), EfficiencyDirection::Flat);
}
