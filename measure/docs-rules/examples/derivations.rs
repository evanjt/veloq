// Worked examples of heart rate at a matched pace, printed from the owning function.
use super::*;

#[test]
fn docs_rules() {
    let effort = |i: i64, hr: f64, secs: f64| Effort { time_secs: secs, avg_hr: hr, distance_meters: 2000.0, date: i * 7 * 86_400, avg_power: None };
    let wobble = [0.4, -0.3, 0.2, -0.4, 0.3, -0.2, 0.4, -0.4];
    let pace = [600.0, 590.0, 605.0, 595.0, 600.0, 588.0, 602.0, 594.0];
    for (n, per_week) in [(8usize, -1.0), (7, -1.0), (8, -0.3)] {
        let efforts: Vec<Effort> = (0..n).map(|i| effort(i as i64, 155.0 + per_week * i as f64 + wobble[i], pace[i])).collect();
        let t = efficiency_trend("s", "Run", "Lantern Lane", &efforts).unwrap();
        println!("RULE|matched-pace|{n} weekly 10 min runs of 2 km, heart rate moving {per_week} bpm a week|{:?}, change {:.1} +/- {:.1} bpm at {:.0} s/km, efforts needed {}", t.direction, t.hr_change_bpm, t.hr_change_interval_bpm, t.reference_pace_secs_per_km.unwrap(), t.efforts_needed);
    }
    let short: Vec<Effort> = (0..8).map(|i| effort(i, 150.0, 179.0)).collect();
    println!("RULE|matched-pace-short|8 efforts of 179 s|{}", efficiency_trend("s", "Run", "Lantern Lane", &short).is_some());
}
