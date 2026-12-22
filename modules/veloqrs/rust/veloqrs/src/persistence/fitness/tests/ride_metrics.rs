//! Scenario: a ride's streams and the athlete's thresholds go in.
//!
//! Expected behaviour: normalised power, intensity, load, zone seconds,
//! efficiency factor and decoupling come out as the formulas give them, and a
//! figure the streams cannot give is absent rather than zero.

use super::*;

const FTP: f64 = 250.0;

fn judged() -> Judged {
    Judged {
        ftp: Some(FTP),
        threshold_hr: Some(170.0),
        max_hr: Some(190.0),
        resting_hr: Some(50.0),
        threshold_pace: None,
        ..Judged::default()
    }
}

fn ride(seconds: usize, watts: impl Fn(usize) -> f64, hr: impl Fn(usize) -> f64) -> Samples {
    Samples {
        time: (0..seconds).map(|s| s as f64).collect(),
        watts: (0..seconds).map(|s| Some(watts(s))).collect(),
        heart_rate: (0..seconds).map(|s| Some(hr(s))).collect(),
        speed: Vec::new(),
    }
}

fn near(got: Option<f64>, want: f64) {
    let got = got.expect("a figure");
    assert!(
        (got - want).abs() < 1e-6 * want.abs().max(1.0),
        "{got} != {want}"
    );
}

#[test]
fn an_hour_at_ftp_is_a_hundred_load_at_intensity_one() {
    let m = compute(&ride(3600, |_| FTP, |_| 150.0), &judged());
    near(m.normalised_power, FTP);
    near(m.intensity, 1.0);
    near(m.training_load, 100.0);
    assert_eq!(m.load_basis, Some(LoadBasis::Power));
}

#[test]
fn surges_lift_normalised_power_above_average_power() {
    let steady = compute(&ride(1800, |_| 200.0, |_| 140.0), &judged());
    let surging = compute(
        &ride(
            1800,
            |s| if (s / 30) % 2 == 0 { 350.0 } else { 50.0 },
            |_| 140.0,
        ),
        &judged(),
    );
    near(steady.normalised_power, 200.0);
    assert!(surging.normalised_power.unwrap() > 200.0);
}

#[test]
fn a_ride_without_power_takes_its_load_from_threshold_heart_rate() {
    let samples = Samples {
        time: (0..3600).map(f64::from).collect(),
        watts: Vec::new(),
        heart_rate: vec![Some(170.0); 3600],
        speed: Vec::new(),
    };
    let m = compute(&samples, &judged());
    near(m.training_load, 100.0);
    assert_eq!(m.load_basis, Some(LoadBasis::HeartRate));
    assert_eq!(m.intensity, None);
    assert_eq!(m.normalised_power, None);
    assert_eq!(m.efficiency_factor, None);
    assert_eq!(m.power_zone_seconds, None);
    assert_eq!(m.hr_zone_seconds.map(|z| z.iter().sum::<u32>()), Some(3600));
}

#[test]
fn zone_seconds_follow_percent_of_ftp_bounds() {
    // 100 W is 40 % of FTP (zone 1), 200 W is 80 % (zone 3), 400 W is 160 % (zone 7).
    let m = compute(
        &ride(
            90,
            |s| match s / 30 {
                0 => 100.0,
                1 => 200.0,
                _ => 400.0,
            },
            |_| 140.0,
        ),
        &judged(),
    );
    assert_eq!(m.power_zone_seconds, Some([30, 0, 30, 0, 0, 0, 30]));
}

#[test]
fn efficiency_factor_is_normalised_power_over_average_heart_rate() {
    let m = compute(&ride(1200, |_| 200.0, |_| 125.0), &judged());
    near(m.efficiency_factor, 200.0 / 125.0);
}

#[test]
fn decoupling_is_the_fall_in_efficiency_from_the_first_half_to_the_second() {
    // The first half runs 200 W at 100 bpm, the second 200 W at 125 bpm.
    let m = compute(
        &ride(1200, |_| 200.0, |s| if s < 600 { 100.0 } else { 125.0 }),
        &judged(),
    );
    // EF 2.0 then 1.6.
    near(m.decoupling, 20.0);
    let level = compute(&ride(1200, |_| 200.0, |_| 125.0), &judged());
    near(level.decoupling, 0.0);
}

fn sparse_hr(seconds: usize, every: usize, bpm: f64) -> Samples {
    Samples {
        time: (0..seconds).map(|s| s as f64).collect(),
        watts: Vec::new(),
        heart_rate: (0..seconds)
            .map(|s| (s % every == 0).then_some(bpm))
            .collect(),
        speed: Vec::new(),
    }
}

#[test]
fn heart_rate_read_every_fifth_second_on_a_one_second_clock_counts_the_whole_hour() {
    let sparse = compute(&sparse_hr(3600, 5, 150.0), &judged());
    let dense = compute(&sparse_hr(3600, 1, 150.0), &judged());
    assert_eq!(sparse.hr_zone_seconds, dense.hr_zone_seconds);
    assert_eq!(
        sparse.hr_zone_seconds.map(|z| z.iter().sum::<u32>()),
        Some(3600)
    );
    near(sparse.training_load, dense.training_load.unwrap());
}

#[test]
fn heart_rate_read_every_fifteen_seconds_counts_the_whole_hour() {
    let samples = Samples {
        time: (0..240).map(|s| f64::from(s) * 15.0).collect(),
        watts: Vec::new(),
        heart_rate: vec![Some(150.0); 240],
        speed: Vec::new(),
    };
    let m = compute(&samples, &judged());
    // The last reading has no next stamp, so it counts one second.
    assert_eq!(m.hr_zone_seconds, Some(vec![0, 0, 239 * 15 + 1, 0, 0]));
    let dense = compute(&sparse_hr(3586, 1, 150.0), &judged());
    near(m.training_load, dense.training_load.unwrap());
}

#[test]
fn a_dropout_longer_than_the_usual_spacing_is_still_not_counted() {
    let mut samples = sparse_hr(3600, 5, 150.0);
    for hr in &mut samples.heart_rate[1800..2400] {
        *hr = None;
    }
    let m = compute(&samples, &judged());
    let total = m.hr_zone_seconds.map(|z| z.iter().sum::<u32>()).unwrap();
    assert!((3000..3010).contains(&total), "{total}");
}
