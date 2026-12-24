// Worked examples of the curve summaries, printed from the owning functions.
use super::*;

#[test]
fn docs_rules() {
    println!("RULE|mean-max|60 s at 100 W then 60 s at 300 W, best 60 s and 120 s|{:?} W", mean_max(&[vec![100.0; 60], vec![300.0; 60]].concat(), &[60, 120]));
}
