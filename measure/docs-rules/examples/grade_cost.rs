// Worked examples of the grade cost curve, printed from the owning functions.
use super::*;

#[test]
fn docs_rules() {
    for g in [-0.1, 0.0, 0.05, 0.1] {
        println!("RULE|grade-cost|gradient {:.0} %|{:.3} times the flat cost", g * 100.0, running_cost_ratio(g));
    }
    let d: Vec<f64> = (0..=40).map(|i| f64::from(i) * 10.0).collect();
    let e: Vec<f64> = d.iter().map(|d| if *d > 200.0 { (d - 200.0) * 0.08 } else { 0.0 }).collect();
    let g = grade_percent(&d, &e);
    println!("RULE|grade-line|flat for 200 m then 8 %|grade at 100, 200, 250 and 300 m: {:.1}, {:.1}, {:.1}, {:.1} %", g[10], g[20], g[25], g[30]);
}
