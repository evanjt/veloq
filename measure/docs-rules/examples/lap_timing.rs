// Worked examples of how a section is timed, printed from the owning function.
use super::*;

#[test]
fn docs_rules() {
    let at = |east: f64| GpsPoint::new(47.0, 7.0 + east / (METRES_PER_DEGREE * 47f64.to_radians().cos()));
    let line: Vec<GpsPoint> = (0..=10).map(|i| at(f64::from(i) * 50.0)).collect();
    let section = SectionTiming::from_line(&line, 500.0).unwrap();
    let mut pass = |what: &str, from: f64, to: f64| {
        let n = ((to - from) / 15.0).floor() as u32;
        let times: Vec<u32> = (0..=n).map(|i| i * 3).collect();
        let track: Vec<GpsPoint> = (0..=n).map(|i| at(from + f64::from(i) * 15.0)).collect();
        let t = time_pass(Some(&times), Some(&track), Some(&section), &PassSpan { direction: "same", start_index: 0, end_index: n + 1, distance_meters: to - from });
        println!("RULE|section-time|500 m section at 5 m/s, one fix every 3 s, {what}|{:?} s, projected {:?} m, estimated {}", t.time.map(|t| (t * 100.0).round() / 100.0), t.projected_m.map(|p| p.round()), is_estimated(t.projected_m));
    };
    pass("ridden through both ends", -40.0, 545.0);
    pass("stopping 8 m short", -40.0, 492.0);
    pass("stopping 30 m short", -40.0, 470.0);
    pass("only the first 200 m", -40.0, 200.0);
}
