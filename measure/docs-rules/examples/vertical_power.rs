// Worked examples of climb rate, printed from the owning functions.
use super::*;

#[test]
fn docs_rules() {
    let time: Vec<u32> = (0..=600).collect();
    let rise: Vec<Option<f64>> = (0..=600).map(|s| Some(f64::from(s) / 3.0)).collect();
    let best = best_climb_windows(&time, &rise, &[300, 600, 1200]);
    println!("RULE|climb-rate|200 m up in 600 s|5, 10 and 20 min windows {best:?}; 1200 m/h is {:.2} W/kg", watts_per_kg_of_vam(1200.0));
}
