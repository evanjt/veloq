use super::{Effort, efficiency_trend};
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

/// An effort of `secs` over 1 km at `hr`, `day` days in.
fn at(day: i64, secs: f64, hr: f64) -> Effort {
    Effort {
        time_secs: secs,
        avg_hr: hr,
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

fn trend(efforts: &[Effort]) -> crate::FfiEfficiencyTrend {
    efficiency_trend("s1", "Run", "Hill", efforts).expect("enough efforts for a trend")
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
fn seven_efforts_with_a_clear_fall_call_no_direction_and_need_one_more() {
    let efforts: Vec<Effort> = (0..7)
        .map(|i| effort(i * 40, -0.10 * i as f64 / 6.0))
        .collect();
    let t = trend(&efforts);
    assert_eq!(t.direction, EfficiencyDirection::Flat);
    assert_eq!(t.efforts_needed, 1);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn eight_efforts_with_a_clear_fall_call_the_direction_and_need_none() {
    let efforts: Vec<Effort> = (0..8)
        .map(|i| effort(i * 40, -0.10 * i as f64 / 7.0))
        .collect();
    let t = trend(&efforts);
    assert_eq!(t.direction, EfficiencyDirection::Improving);
    assert_eq!(t.efforts_needed, 0);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn efforts_under_the_length_floor_are_not_counted() {
    let mut efforts: Vec<Effort> = (0..6)
        .map(|i| at(i * 10, 200.0, 150.0 - i as f64))
        .collect();
    efforts.push(at(70, 150.0, 140.0));
    efforts.push(at(80, 150.0, 140.0));
    let t = trend(&efforts);
    assert_eq!(t.effort_count, 6);
    assert_eq!(t.efforts_needed, 2);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn unchanged_fitness_at_a_slower_pace_is_flat() {
    // Heart rate follows speed exactly: 40 bpm for each metre per second.
    let efforts: Vec<Effort> = (0..10)
        .map(|i| {
            let secs = 300.0 + 6.0 * i as f64;
            at(
                i * 30,
                secs,
                150.0 + 40.0 * (1000.0 / secs - 1000.0 / 300.0),
            )
        })
        .collect();
    let t = trend(&efforts);
    assert_eq!(t.direction, EfficiencyDirection::Flat);
    assert!(t.hr_change_bpm.abs() < 0.01, "{}", t.hr_change_bpm);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_fitter_athlete_who_also_slowed_falls_by_the_fitted_amount() {
    // Heart rate falls 6 bpm over the window at a matched pace while the
    // efforts get slower, which on its own lowers heart rate further.
    // Day and pace are not collinear: the paces alternate.
    let efforts: Vec<Effort> = (0..10)
        .map(|i| {
            let drift = 6.0 * i as f64;
            let wobble = if i % 2 == 0 { 0.0 } else { 12.0 };
            let secs = 300.0 + drift + wobble;
            let hr = 150.0 - 6.0 * i as f64 / 9.0 + 40.0 * (1000.0 / secs - 1000.0 / 300.0);
            at(i * 30, secs, hr)
        })
        .collect();
    let t = trend(&efforts);
    assert!((t.hr_change_bpm + 6.0).abs() < 0.05, "{}", t.hr_change_bpm);
    assert_eq!(t.direction, EfficiencyDirection::Improving);
    assert!(t.reference_pace_secs_per_km.is_some());
    assert!(t.reference_power_watts.is_none());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_constant_pace_equals_the_day_only_regression() {
    let efforts: Vec<Effort> = (0..8)
        .map(|i| at(i * 30, 300.0, 150.0 - i as f64))
        .collect();
    let t = trend(&efforts);
    assert!((t.hr_change_bpm + 7.0).abs() < 1e-6, "{}", t.hr_change_bpm);
    for (p, e) in t.points.iter().zip(&efforts) {
        assert!((p.hr_at_reference_pace - e.avg_hr).abs() < 1e-6);
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_run_with_power_matches_on_pace_not_power() {
    // Equal pace and heart rate, different power: the change is the same.
    let plain: Vec<Effort> = (0..9)
        .map(|i| at(i * 30, 300.0 + (i % 3) as f64 * 9.0, 150.0 - i as f64 * 0.5))
        .collect();
    let powered: Vec<Effort> = plain
        .iter()
        .enumerate()
        .map(|(i, e)| Effort {
            avg_power: Some(200.0 + (i * 17 % 5) as f64 * 10.0),
            ..*e
        })
        .collect();
    assert_eq!(trend(&plain).hr_change_bpm, trend(&powered).hr_change_bpm);
    assert!(trend(&powered).reference_power_watts.is_none());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_ride_is_matched_on_power_over_the_efforts_that_carry_it() {
    let mut efforts: Vec<Effort> = (0..9)
        .map(|i| Effort {
            avg_power: Some(200.0 + (i % 3) as f64 * 20.0),
            ..at(
                i * 30,
                300.0 + (i * 7 % 4) as f64 * 10.0,
                140.0 + (i % 3) as f64 * 4.0,
            )
        })
        .collect();
    efforts.push(at(5, 300.0, 120.0));
    let t = efficiency_trend("s1", "Ride", "Hill", &efforts).expect("a trend");
    assert_eq!(t.effort_count, 9, "the effort with no power is not counted");
    assert!((t.reference_power_watts.expect("watts") - 220.0).abs() < 1e-6);
    assert!(t.reference_pace_secs_per_km.is_none());
}
