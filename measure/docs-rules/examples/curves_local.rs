// Worked examples of the curve fits, printed from the owning functions.
use super::*;

#[test]
fn docs_rules() {
    let best = |values: Vec<f64>| Best { owner: vec![None; values.len()], values };
    let cp = best(POWER_DURATIONS.iter().map(|&d| 250.0 + 20_000.0 / f64::from(d)).collect());
    let fit = power_fit(&cp).unwrap();
    println!("RULE|critical-power|bests of 250 W + 20 kJ / t at every duration|CP {:.1} W, W' {:.0} J, R2 {:.3}, eFTP {:.1} W", fit.critical, fit.prime, fit.r2, eftp_of(&cp).unwrap());
    let used: Vec<u32> = POWER_DURATIONS.iter().copied().filter(|d| (FIT_FROM_S..=FIT_TO_S).contains(&f64::from(*d))).collect();
    println!("RULE|critical-power-points|durations the fit reads|{} points, {} s to {} s", used.len(), used[0], used[used.len() - 1]);
    let twenty = best(POWER_DURATIONS.iter().map(|&d| if d == 1200 { 280.0 } else { 0.0 }).collect());
    println!("RULE|eftp-fallback|only a 20 min best of 280 W|eFTP {:.1} W", eftp_of(&twenty).unwrap());
    let cs = best(PACE_DISTANCES.iter().map(|&d| (f64::from(d) - 200.0).max(0.0) / 4.0).collect());
    let fit = pace_fit(&cs).unwrap();
    println!("RULE|critical-speed|times of (d - 200 m) / 4 m/s at every distance|CS {:.3} m/s, D' {:.0} m", fit.critical, fit.prime);
    println!("RULE|mean-max|60 s at 100 W then 60 s at 300 W, best 60 s and 120 s|{:?} W", mean_max(&[vec![100.0; 60], vec![300.0; 60]].concat(), &[60, 120]));
}
