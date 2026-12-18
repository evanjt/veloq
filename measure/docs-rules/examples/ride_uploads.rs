// Worked examples of the upload retry waits, printed from the owning function.
use super::*;

#[test]
fn docs_rules() {
    let waits: Vec<i64> = (1..=8).map(|n| eligible_at("pending", n, Some(0)).unwrap() / 1000).collect();
    println!("RULE|upload-retry|after attempts 1 to 8|{waits:?} s, {MAX_AUTO_RETRIES} automatic tries");
}
