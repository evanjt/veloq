//! Scenario: a ride's streams and the zone edges and FTP a source gave go in.
//!
//! Expected behaviour: the time in each zone comes out as the readings give
//! it, held across the gaps the recorder leaves; a kind with no edges given,
//! or power zones with no FTP, comes out absent rather than binned against
//! default bands.

use super::*;

const FTP: f64 = 250.0;

/// The default power percents and heart rate edges in bpm, as a source gives
/// them.
fn judged() -> Judged {
    Judged {
        ftp: Some(FTP),
        power_zones: vec![55.0, 75.0, 90.0, 105.0, 120.0, 150.0, 999.0],
        hr_zone_bpm: vec![114.0, 133.0, 152.0, 171.0, 190.0],
    }
}

fn ride(seconds: usize, watts: impl Fn(usize) -> f64, hr: impl Fn(usize) -> f64) -> Samples {
    Samples {
        time: (0..seconds).map(|s| s as f64).collect(),
        watts: (0..seconds).map(|s| Some(watts(s))).collect(),
        heart_rate: (0..seconds).map(|s| Some(hr(s))).collect(),
    }
}

#[test]
fn zone_seconds_follow_percent_of_ftp_bounds() {
    // 100 W is 40 % of FTP (zone 1), 200 W is 80 % (zone 3), 400 W is 160 % (zone 7).
    let z = zone_times(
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
    assert_eq!(z.power_zone_seconds, Some([30, 0, 30, 0, 0, 0, 30]));
    assert_eq!(z.hr_zone_seconds, Some(vec![0, 0, 90, 0, 0]));
}

#[test]
fn a_ride_with_no_zones_given_keeps_no_zone_times() {
    let samples = ride(600, |_| 200.0, |_| 140.0);
    let none_given = zone_times(
        &samples,
        &Judged {
            ftp: Some(FTP),
            ..Judged::default()
        },
    );
    assert_eq!(none_given, ZoneTimes::default());

    let no_ftp = zone_times(
        &samples,
        &Judged {
            ftp: None,
            ..judged()
        },
    );
    assert_eq!(no_ftp.power_zone_seconds, None);
    assert_eq!(no_ftp.hr_zone_seconds, Some(vec![0, 0, 600, 0, 0]));
}

fn sparse_hr(seconds: usize, every: usize, bpm: f64) -> Samples {
    Samples {
        time: (0..seconds).map(|s| s as f64).collect(),
        watts: Vec::new(),
        heart_rate: (0..seconds)
            .map(|s| (s % every == 0).then_some(bpm))
            .collect(),
    }
}

#[test]
fn heart_rate_read_every_fifth_second_on_a_one_second_clock_counts_the_whole_hour() {
    let sparse = zone_times(&sparse_hr(3600, 5, 150.0), &judged());
    let dense = zone_times(&sparse_hr(3600, 1, 150.0), &judged());
    assert_eq!(sparse.hr_zone_seconds, dense.hr_zone_seconds);
    assert_eq!(
        sparse.hr_zone_seconds.map(|z| z.iter().sum::<u32>()),
        Some(3600)
    );
}

#[test]
fn heart_rate_read_every_fifteen_seconds_counts_the_whole_hour() {
    let samples = Samples {
        time: (0..240).map(|s| f64::from(s) * 15.0).collect(),
        watts: Vec::new(),
        heart_rate: vec![Some(150.0); 240],
    };
    let z = zone_times(&samples, &judged());
    // The last reading has no next stamp, so it counts one second.
    assert_eq!(z.hr_zone_seconds, Some(vec![0, 0, 239 * 15 + 1, 0, 0]));
}

#[test]
fn a_dropout_longer_than_the_usual_spacing_is_still_not_counted() {
    let mut samples = sparse_hr(3600, 5, 150.0);
    for hr in &mut samples.heart_rate[1800..2400] {
        *hr = None;
    }
    let z = zone_times(&samples, &judged());
    let total = z.hr_zone_seconds.map(|z| z.iter().sum::<u32>()).unwrap();
    assert!((3000..3010).contains(&total), "{total}");
}

#[test]
fn a_power_meter_that_drops_out_is_not_binned_as_zero_watts() {
    let samples = Samples {
        time: (0..10_800).map(f64::from).collect(),
        watts: (0..10_800).map(|s| (s < 1200).then_some(200.0)).collect(),
        heart_rate: vec![Some(150.0); 10_800],
    };
    let z = zone_times(&samples, &judged());
    assert_eq!(
        z.power_zone_seconds.map(|z| z.iter().sum::<u32>()),
        Some(1200)
    );
}

#[test]
fn surges_lift_a_ranges_normalised_power_above_its_average() {
    let time: Vec<f64> = (0..1800).map(f64::from).collect();
    let steady = vec![Some(200.0); 1800];
    let surging: Vec<Option<f64>> = (0..1800)
        .map(|s| Some(if (s / 30) % 2 == 0 { 350.0 } else { 50.0 }))
        .collect();
    let steady = range_normalised_power(&time, &steady).unwrap();
    assert!((steady - 200.0).abs() < 1e-6, "{steady}");
    assert!(range_normalised_power(&time, &surging).unwrap() > 200.0);
    assert_eq!(range_normalised_power(&time[..20], &surging[..20]), None);
}
