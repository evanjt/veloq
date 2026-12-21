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
