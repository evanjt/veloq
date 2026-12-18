// Worked examples of the smallest change that counts, printed from the owning table.
use super::*;

#[test]
fn docs_rules() {
    for m in TREND_METRICS { println!("RULE|deadband|{}|{} {:?}", m.name, m.deadband, m.polarity); }
    println!("RULE|deadband-edge|HRV 60 to 62, 60 to 61.9|{:?}, {:?}", judge("hrv", 62.0, 60.0), judge("hrv", 61.9, 60.0));
}
