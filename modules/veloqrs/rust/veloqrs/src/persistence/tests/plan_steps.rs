//! Scenario: an athlete types "4x8min @ 95-100%, 2min easy" for a ride, a source sends a ramp
//! that falls, and a workout is stored, read back and followed on a bike with and without a
//! stored FTP.
//!
//! Expected behaviour: typed words read as a repeat of four with a power target as a share of
//! FTP, a falling ramp keeps falling, no FTP leaves the percentage and no watts, and a body
//! written reads back equal with one bar block for each expanded step.

use super::*;
use crate::persistence::fitness::sport_settings::SportSettings;

fn work(target: Option<Target>, ramp: bool) -> Step {
    Step {
        kind: StepKind::Work,
        length: Length::Time { seconds: 480.0 },
        target,
        ramp,
        cadence: None,
        words: String::new(),
        received: None,
    }
}

fn power(units: &str, from: f64, to: f64) -> Target {
    Target {
        metric: Metric::Power,
        units: units.into(),
        from,
        to,
    }
}

fn ride_settings(ftp: Option<f64>) -> SportSettings {
    let entry = match ftp {
        Some(ftp) => format!(r#"[{{"types":["Ride"],"ftp":{ftp}}}]"#),
        None => r#"[{"types":["Ride"]}]"#.to_owned(),
    };
    SportSettings::parse(Some(&entry))
}

#[test]
fn typed_bike_words_read_as_a_repeat_with_a_target_of_ftp() {
    let items = typed_items("Ride", "4x8min @ 95-100%, 2min easy", DistanceUnits::Metric);
    let repeat = items
        .iter()
        .find_map(|item| match item {
            Item::Repeat(repeat) => Some(repeat),
            Item::Step(_) => None,
        })
        .expect("a repeat");
    assert_eq!(repeat.count, 4);
    assert_eq!(repeat.steps.len(), 2);
    assert_eq!(repeat.steps[0].kind, StepKind::Work);
    assert_eq!(repeat.steps[0].length, Length::Time { seconds: 480.0 });
    assert_eq!(repeat.steps[0].target, Some(power(PERCENT_FTP, 95.0, 100.0)));
    assert_eq!(repeat.steps[1].kind, StepKind::Recover);
    assert_eq!(repeat.steps[1].length, Length::Time { seconds: 120.0 });
}

#[test]
fn a_received_ramp_from_200_to_100_watts_still_falls() {
    let ramp = step_target(&power(WATTS, 200.0, 100.0), true, Thresholds::default());
    assert_eq!((ramp.low, ramp.high), (200.0, 100.0));
    let range = step_target(&power(WATTS, 200.0, 100.0), false, Thresholds::default());
    assert_eq!((range.low, range.high), (100.0, 200.0));
}

#[test]
fn no_stored_ftp_gives_the_percentage_and_no_watts() {
    let items = vec![Item::Step(work(Some(power(PERCENT_FTP, 95.0, 100.0)), false))];
    let none = ride_settings(None);
    let (lines, _) = lines_and_bar(&items, &Basis::own(&none, "Ride", None));
    let target = &lines[0].targets[0];
    assert_eq!((target.low, target.high), (95.0, 100.0));
    assert_eq!(target.absolute, None);

    let set = ride_settings(Some(250.0));
    let (lines, _) = lines_and_bar(&items, &Basis::own(&set, "Ride", None));
    let absolute = lines[0].targets[0].absolute.as_ref().expect("watts");
    assert_eq!((absolute.low, absolute.high), (238.0, 250.0));
    assert_eq!(absolute.units, FfiAbsoluteUnits::Watts);
}

/// A small seeded generator, so a failing body repeats.
struct Seed(u64);

impl Seed {
    fn next(&mut self, below: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0 % below
    }

    fn figure(&mut self) -> f64 {
        (self.next(399) + 1) as f64
    }
}

fn random_step(seed: &mut Seed) -> Step {
    let target = (seed.next(3) > 0).then(|| {
        let (metric, units): (Metric, &[&str]) = match seed.next(3) {
            0 => (Metric::Power, &[PERCENT_FTP, WATTS, POWER_ZONE]),
            1 => (Metric::HeartRate, &[PERCENT_LTHR, PERCENT_MAX_HR, BPM, HR_ZONE]),
            _ => (Metric::Pace, &[PERCENT_PACE, SECS_PER_KM, SECS_PER_MILE, SECS_PER_100M]),
        };
        Target {
            metric,
            units: units[seed.next(units.len() as u64) as usize].to_owned(),
            from: seed.figure(),
            to: seed.figure(),
        }
    });
    Step {
        kind: [
            StepKind::WarmUp,
            StepKind::Work,
            StepKind::Recover,
            StepKind::CoolDown,
            StepKind::Open,
        ][seed.next(5) as usize],
        length: match seed.next(3) {
            0 => Length::Time { seconds: seed.figure() },
            1 => Length::Distance { metres: seed.figure() },
            _ => Length::Press,
        },
        ramp: target.is_some() && seed.next(2) == 0,
        target,
        cadence: (seed.next(3) == 0).then(|| Cadence {
            from: seed.figure(),
            to: seed.figure(),
        }),
        words: "hard".repeat(seed.next(4) as usize),
        received: None,
    }
}

fn random_body(seed: &mut Seed) -> StepsBody {
    let items = (0..=seed.next(6))
        .map(|_| {
            if seed.next(3) == 0 {
                Item::Repeat(Repeat {
                    count: 2 + seed.next(8) as u32,
                    steps: (0..=seed.next(3)).map(|_| random_step(seed)).collect(),
                })
            } else {
                Item::Step(random_step(seed))
            }
        })
        .collect();
    StepsBody {
        v: STEPS_VERSION,
        items,
    }
}

#[test]
fn a_body_written_reads_back_equal_with_one_bar_block_for_each_expanded_step() {
    let settings = ride_settings(Some(250.0));
    for case in 1..=200_u64 {
        let mut seed = Seed(case.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
        let body = random_body(&mut seed);
        let written = serde_json::to_string(&body).unwrap();
        let stored = checked_body(&written, 16 * 1024).unwrap_or_else(|e| panic!("{case}: {e}"));
        let read = read_body(&stored).unwrap_or_else(|| panic!("{case}: does not read"));
        assert_eq!(read, body, "case {case}");
        assert_eq!(serde_json::to_string(&read).unwrap(), stored, "case {case}");

        let passes: usize = body
            .items
            .iter()
            .map(|item| match item {
                Item::Step(_) => 1,
                Item::Repeat(repeat) => repeat.steps.len() * repeat.count as usize,
            })
            .sum();
        let (lines, bar) = lines_and_bar(&read.items, &Basis::own(&settings, "Ride", None));
        assert_eq!(bar.len(), passes, "case {case}");
        assert_eq!(lines.len(), passes, "case {case}");
    }
}

#[test]
fn a_body_of_a_later_version_does_not_read_as_steps() {
    let later = r#"{"v":2,"items":[{"type":"step","kind":"work","length":{"by":"press"},"hold":1}]}"#;
    assert_eq!(read_body(later), None);
    assert!(checked_body(later, 16 * 1024).is_err());
}
