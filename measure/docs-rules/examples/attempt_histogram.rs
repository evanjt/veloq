// Worked examples of the spread view's bins, printed from the owning function.
use super::*;

#[test]
fn docs_rules() {
    let t = [301.0, 305.0, 308.0, 310.0, 311.0, 314.0, 320.0, 333.0];
    let h = bin(&t, None, 0).unwrap();
    println!("RULE|histogram|times {t:?}|bins of {} s from {} s, counts {:?}", h.bin_width_secs, h.start_secs, h.counts);
    println!("RULE|histogram-floor|two attempts|{}", bin(&t[..2], None, 0).is_some());
}
