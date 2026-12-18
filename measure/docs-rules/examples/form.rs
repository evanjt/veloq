// Worked examples of form, printed from the owning functions.
use super::*;

#[test]
fn docs_rules() {
    for (c, a) in [(60.4, 90.45), (60.0, 55.0), (60.0, 70.0), (60.0, 35.0), (0.4, 3.0)] {
        println!("RULE|form|fitness {c}, fatigue {a}|{:?}; percent {:?}", form_reading(Some(c), Some(a), false).map(|r| (r.text, r.zone)), form_reading(Some(c), Some(a), true).map(|r| (r.text, r.zone)));
    }
    for v in [-30.1, -30.0, -10.0, 5.0, 25.0] {
        println!("RULE|form-edge|form {v}|{}", zone_of(v));
    }
}
