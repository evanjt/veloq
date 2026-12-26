//! Unit constants, rounding and the pace and duration formatters.

pub(crate) const KM_TO_MI: f64 = 0.621371;
pub(crate) const YARDS_100_IN_METRES: f64 = 91.44;
pub(crate) const MAX_PACE_SECONDS: f64 = 100.0 * 3600.0;
pub(crate) const MAX_DURATION_SECONDS: f64 = 1e9;

/// `Math.round`: halves go up, so -2.5 is -2, which is what the app printed.
pub(crate) fn js_round(v: f64) -> f64 {
    let floor = v.floor();
    if v - floor >= 0.5 { floor + 1.0 } else { floor }
}

/// "1:01:05" from an hour, "45:30" under one.
pub fn format_duration(seconds: f64) -> String {
    if !seconds.is_finite() || !(0.0..=MAX_DURATION_SECONDS).contains(&seconds) {
        return "0:00".to_string();
    }
    let total = js_round(seconds) as i64;
    let (hours, minutes, secs) = (total / 3600, (total % 3600) / 60, total % 60);
    if hours > 0 {
        format!("{hours}:{minutes:02}:{secs:02}")
    } else {
        format!("{minutes}:{secs:02}")
    }
}

/// Minutes and seconds, carrying a rounded 60 into the minutes.
fn min_sec_parts(total: f64) -> (i64, i64) {
    let mut minutes = (total / 60.0).floor() as i64;
    let mut seconds = js_round(total % 60.0) as i64;
    if seconds == 60 {
        minutes += 1;
        seconds = 0;
    }
    (minutes, seconds)
}

fn min_sec(total: f64) -> String {
    let (minutes, seconds) = min_sec_parts(total);
    format!("{minutes}:{seconds:02}")
}

/// Seconds per kilometre, or per mile when imperial, for a speed. `None` for
/// a speed that is not finite and positive, and for a pace past the cap.
pub fn pace_seconds(meters_per_second: f64, is_metric: bool) -> Option<f64> {
    if !meters_per_second.is_finite() || meters_per_second <= 0.0 {
        return None;
    }
    let per_km = 1000.0 / meters_per_second;
    let total = if is_metric { per_km } else { per_km / KM_TO_MI };
    (total.is_finite() && total <= MAX_PACE_SECONDS).then_some(total)
}

/// The distance one pace is quoted over, in metres: a kilometre or a mile on
/// foot, 100 m or 100 yd in the water.
pub(crate) fn pace_unit_metres(is_swim: bool, is_metric: bool) -> f64 {
    match (is_swim, is_metric) {
        (true, true) => 100.0,
        (true, false) => YARDS_100_IN_METRES,
        (false, true) => 1000.0,
        (false, false) => 1000.0 / KM_TO_MI,
    }
}

/// The suffix a pace is written with: `/100m` or `/100yd` in the water,
/// `/km` or `/mi` on foot.
pub(crate) fn pace_unit_label(is_swim: bool, is_metric: bool) -> &'static str {
    match (is_swim, is_metric) {
        (true, true) => "/100m",
        (true, false) => "/100yd",
        (false, true) => "/km",
        (false, false) => "/mi",
    }
}

/// Pace per kilometre or mile with no unit.
pub fn format_pace_compact(meters_per_second: f64, is_metric: bool) -> String {
    pace_seconds(meters_per_second, is_metric).map_or_else(|| "--:--".to_string(), min_sec)
}

/// Seconds per 100 m or 100 yd, rounded to a whole second, or None.
fn swim_pace_total_seconds(meters_per_second: f64, is_metric: bool) -> Option<f64> {
    if !meters_per_second.is_finite() || meters_per_second <= 0.0 {
        return None;
    }
    let distance = if is_metric {
        100.0
    } else {
        YARDS_100_IN_METRES
    };
    let total = js_round(distance / meters_per_second);
    (total.is_finite() && total <= MAX_PACE_SECONDS).then_some(total)
}

/// Swim pace per 100 m, or per 100 yd.
pub fn format_swim_pace(meters_per_second: f64, is_metric: bool) -> String {
    swim_pace_total_seconds(meters_per_second, is_metric)
        .map_or_else(|| "--:--".to_string(), min_sec)
}

/// A sport's pace without its unit: per 100 m or 100 yd for a swim, per
/// kilometre or mile otherwise.
pub fn format_sport_pace(meters_per_second: f64, is_swim: bool, is_metric: bool) -> String {
    if is_swim {
        format_swim_pace(meters_per_second, is_metric)
    } else {
        format_pace_compact(meters_per_second, is_metric)
    }
}

/// A speed as pace text in both unit systems, metric first, for a sport read
/// as a pace: per kilometre or mile on foot, per 100 m or 100 yd in the water.
/// `None` for any other sport, which reads a speed, and for a speed that has no
/// pace.
pub fn sport_pace_text(meters_per_second: f64, sport: &str) -> Option<(String, String)> {
    if !crate::sport::reads_as_pace(sport) {
        return None;
    }
    let is_swim = crate::sport::is_swimming(sport);
    sport_pace_parts(meters_per_second, is_swim, true)?;
    Some((
        format_sport_pace(meters_per_second, is_swim, true),
        format_sport_pace(meters_per_second, is_swim, false),
    ))
}

/// The figures [`format_sport_pace`] prints, as whole minutes and seconds, and
/// None where it prints the absent mark.
pub fn sport_pace_parts(
    meters_per_second: f64,
    is_swim: bool,
    is_metric: bool,
) -> Option<crate::FfiPaceParts> {
    let total = if is_swim {
        swim_pace_total_seconds(meters_per_second, is_metric)
    } else {
        pace_seconds(meters_per_second, is_metric)
    }?;
    let (minutes, seconds) = min_sec_parts(total);
    Some(crate::FfiPaceParts {
        minutes: u32::try_from(minutes).ok()?,
        seconds: u32::try_from(seconds).ok()?,
    })
}

/// What a speed step did to the pace printed in one unit system: the pace after
/// with no unit, and the whole seconds the printed pace gained, negative when it
/// lost them. `None` when the printed pace does not change, since the step then
/// states nothing an athlete reads.
pub(crate) fn pace_step_change(
    before: f64,
    after: f64,
    is_swim: bool,
    is_metric: bool,
) -> Option<(String, i32)> {
    let printed = |speed: f64| {
        let parts = sport_pace_parts(speed, is_swim, is_metric)?;
        i32::try_from(parts.minutes * 60 + parts.seconds).ok()
    };
    let gained = printed(before)? - printed(after)?;
    (gained != 0).then(|| (format_sport_pace(after, is_swim, is_metric), gained))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// SplitMix64 from a fixed seed, so a value that fails reproduces on every run.
    struct Seeded(u64);

    impl Seeded {
        fn new() -> Self {
            Self(0x5EED_0001_CAFE_F00D)
        }

        /// The next value in `[lo, hi)`.
        fn in_range(&mut self, lo: f64, hi: f64) -> f64 {
            self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
            let mut z = self.0;
            z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
            z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
            z ^= z >> 31;
            let unit = (z >> 11) as f64 / (1u64 << 53) as f64;
            lo + (hi - lo) * unit
        }
    }

    fn assert_close(actual: f64, expected: f64, relative: f64) {
        let allowed = expected.abs() * relative;
        assert!(
            (actual - expected).abs() <= allowed,
            "{actual} is not {expected} within {allowed}"
        );
    }

    /// Reads `m:ss` or `h:mm:ss` back into seconds, failing on any other shape.
    fn parse_seconds(text: &str) -> u64 {
        let fields: Vec<u64> = text
            .split(':')
            .map(|field| field.parse().expect("a numeric field"))
            .collect();
        match fields.as_slice() {
            [minutes, seconds] => {
                assert!(*seconds < 60, "{text}");
                minutes * 60 + seconds
            }
            [hours, minutes, seconds] => {
                assert!(*minutes < 60 && *seconds < 60, "{text}");
                hours * 3600 + minutes * 60 + seconds
            }
            _ => panic!("not a duration: {text}"),
        }
    }

    #[test]
    fn a_kilometre_is_a_thousand_metres_and_a_mile_is_1609_344() {
        assert_close(pace_unit_metres(false, true), 1000.0, 1e-12);
        // KM_TO_MI carries six figures, so the implied mile is within 3e-7 of the defined one.
        assert_close(pace_unit_metres(false, false), 1609.344, 1e-6);
    }

    #[test]
    fn a_hundred_yards_is_91_44_metres_and_a_hundred_metres_is_100() {
        assert_close(pace_unit_metres(true, false), 91.44, 1e-12);
        assert_close(pace_unit_metres(true, true), 100.0, 1e-12);
    }

    #[test]
    fn a_five_minute_kilometre_is_three_hundred_seconds() {
        let speed = 1000.0 / 300.0;
        assert_close(pace_seconds(speed, true).unwrap(), 300.0, 1e-12);
        assert_eq!(format_pace_compact(speed, true), "5:00");
    }

    #[test]
    fn a_five_minute_kilometre_is_eight_minutes_three_seconds_a_mile() {
        let speed = 1000.0 / 300.0;
        // 300 s per kilometre is 482.80 s per mile at the six-figure factor.
        assert_close(pace_seconds(speed, false).unwrap(), 482.8, 1e-4);
        assert_eq!(format_pace_compact(speed, false), "8:03");
    }

    #[test]
    fn an_eight_minute_mile_is_four_hundred_and_eighty_seconds() {
        let speed = 1609.344 / 480.0;
        assert_close(pace_seconds(speed, false).unwrap(), 480.0, 1e-6);
        assert_eq!(format_pace_compact(speed, false), "8:00");
    }

    #[test]
    fn a_hundred_yards_at_one_metre_a_second_is_ninety_one_seconds() {
        assert_eq!(format_swim_pace(1.0, false), "1:31");
        assert_eq!(format_swim_pace(1.0, true), "1:40");
    }

    #[test]
    fn a_run_reads_as_pace_in_both_systems_and_a_ride_reads_none() {
        assert_eq!(
            sport_pace_text(1000.0 / 300.0, "Run"),
            Some(("5:00".to_string(), "8:03".to_string()))
        );
        assert_eq!(sport_pace_text(1000.0 / 300.0, "Ride"), None);
    }

    #[test]
    fn halves_round_up_towards_positive_infinity() {
        assert_eq!(js_round(2.5), 3.0);
        assert_eq!(js_round(-2.5), -2.0);
        assert_eq!(js_round(2.4), 2.0);
        assert_eq!(js_round(-2.6), -3.0);
    }

    #[test]
    fn durations_read_as_minutes_and_seconds_or_hours() {
        assert_eq!(format_duration(0.0), "0:00");
        assert_eq!(format_duration(2730.0), "45:30");
        assert_eq!(format_duration(3600.0), "1:00:00");
        assert_eq!(format_duration(3665.0), "1:01:05");
        assert_eq!(format_duration(59.4), "0:59");
        assert_eq!(format_duration(59.5), "1:00");
    }

    #[test]
    fn a_duration_outside_its_range_reads_as_zero_and_the_cap_is_included() {
        for seconds in [f64::NAN, f64::INFINITY, -1.0, MAX_DURATION_SECONDS * 1.5] {
            assert_eq!(format_duration(seconds), "0:00");
        }
        assert_eq!(format_duration(MAX_DURATION_SECONDS), "277777:46:40");
    }

    #[test]
    fn a_pace_past_a_hundred_hours_has_no_value() {
        assert!(pace_seconds(1000.0 / 359_999.0, true).is_some());
        assert!(pace_seconds(1000.0 / 360_001.0, true).is_none());
        assert_eq!(format_pace_compact(1000.0 / 360_001.0, true), "--:--");
    }

    #[test]
    fn a_speed_with_no_pace_reads_as_the_absent_mark() {
        for speed in [0.0, -1.0, f64::NAN, f64::INFINITY] {
            assert!(pace_seconds(speed, true).is_none());
            assert_eq!(format_pace_compact(speed, false), "--:--");
            assert_eq!(format_swim_pace(speed, true), "--:--");
        }
    }

    #[test]
    fn js_round_lands_on_a_whole_number_within_half_of_its_input() {
        let mut rng = Seeded::new();
        for _ in 0..2_000 {
            let value = rng.in_range(-1.0e6, 1.0e6);
            let rounded = js_round(value);
            assert_eq!(rounded, rounded.floor(), "{value} rounds to {rounded}");
            assert!(
                (value - rounded).abs() <= 0.5,
                "{value} rounds to {rounded}"
            );
        }
    }

    #[test]
    fn a_metric_pace_inverts_to_the_speed_it_came_from() {
        let mut rng = Seeded::new();
        for _ in 0..2_000 {
            let speed = rng.in_range(0.5, 10.0);
            let seconds_per_km = pace_seconds(speed, true).expect("a positive speed has a pace");
            assert_close(1000.0 / seconds_per_km, speed, 1e-12);
        }
    }

    #[test]
    fn an_imperial_pace_inverts_through_the_mile_it_is_quoted_over() {
        let mut rng = Seeded::new();
        for _ in 0..2_000 {
            let speed = rng.in_range(0.5, 10.0);
            let seconds_per_mile = pace_seconds(speed, false).expect("a positive speed has a pace");
            assert_close(
                pace_unit_metres(false, false) / seconds_per_mile,
                speed,
                1e-12,
            );
        }
    }

    #[test]
    fn a_pace_per_mile_is_the_pace_per_kilometre_times_the_defined_mile() {
        let mut rng = Seeded::new();
        for _ in 0..2_000 {
            let speed = rng.in_range(0.5, 10.0);
            let seconds_per_km = pace_seconds(speed, true).expect("a positive speed has a pace");
            let seconds_per_mile = pace_seconds(speed, false).expect("a positive speed has a pace");
            // A mile is 1.609344 kilometres by definition; the factor carries six figures.
            assert_close(seconds_per_mile, seconds_per_km * 1.609344, 1e-6);
        }
    }

    #[test]
    fn a_swim_pace_is_its_distance_over_the_speed_to_the_second() {
        let mut rng = Seeded::new();
        for _ in 0..2_000 {
            let speed = rng.in_range(0.3, 3.0);
            for is_metric in [true, false] {
                let distance = pace_unit_metres(true, is_metric);
                let total = parse_seconds(&format_swim_pace(speed, is_metric)) as f64;
                assert!(
                    (distance / speed - total).abs() <= 0.5,
                    "{distance} m at {speed} m/s reads as {total} s"
                );
            }
        }
    }

    #[test]
    fn a_pace_text_reads_back_to_the_rounded_pace() {
        let mut rng = Seeded::new();
        for _ in 0..2_000 {
            let speed = rng.in_range(0.5, 10.0);
            for is_metric in [true, false] {
                let pace = pace_seconds(speed, is_metric).expect("a positive speed has a pace");
                let text = format_pace_compact(speed, is_metric);
                assert_eq!(parse_seconds(&text), js_round(pace) as u64, "{text}");
            }
        }
    }

    #[test]
    fn a_speed_step_states_the_printed_pace_it_moved_in_either_direction() {
        let cases = [
            ("a rise on foot", 3.70, 3.80, false, Some(("4:23", 7))),
            ("a fall on foot", 3.80, 3.70, false, Some(("4:30", -7))),
            ("a rise in the water", 1.25, 1.30, true, Some(("1:17", 3))),
            (
                "a step inside the printed second",
                3.800,
                3.801,
                false,
                None,
            ),
        ];
        for (name, before, after, is_swim, expected) in cases {
            let change = pace_step_change(before, after, is_swim, true);
            let read = change
                .as_ref()
                .map(|(pace, seconds)| (pace.as_str(), *seconds));
            assert_eq!(read, expected, "{name}");
        }
    }

    #[test]
    fn a_duration_text_reads_back_to_the_rounded_seconds() {
        let mut rng = Seeded::new();
        for _ in 0..2_000 {
            let seconds = rng.in_range(0.0, 1.0e6);
            let text = format_duration(seconds);
            assert_eq!(parse_seconds(&text), js_round(seconds) as u64, "{text}");
        }
    }
}
