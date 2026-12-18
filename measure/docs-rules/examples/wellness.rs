// Worked examples of the HRV verdict, printed from the owning function.
use super::*;

#[test]
fn docs_rules() {
    for (what, v) in [
        ("an ordinary week", vec![62.0, 65.0, 63.0, 66.0, 64.0, 65.0, 63.0]),
        ("a clear rise", vec![55.0, 57.0, 56.0, 66.0, 68.0, 67.0, 69.0]),
        ("a clear fall", vec![69.0, 67.0, 68.0, 66.0, 56.0, 57.0, 55.0]),
        ("steady, last two days down", vec![60.0, 70.0, 61.0, 69.0, 62.0, 54.0, 50.0]),
        ("four readings", vec![60.0, 70.0, 61.0, 69.0]),
    ] {
        println!("RULE|hrv|{what} {v:?}|{:?}", hrv_verdict(&v, true));
    }
}
