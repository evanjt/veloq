// Worked examples of the insight relevance terms, printed from the owning functions.
use super::*;

#[test]
fn docs_rules() {
    println!("RULE|recency|visited 0, 30, 125 and 180 days ago|{:.3}, {:.3}, {:.3}, {:.3}", recency_score(0), recency_score(30), recency_score(125), recency_score(180));
    let trend = |t: &[f64]| crate::stats::trend::median_window_trend(t, TREND_DEADBAND);
    println!("RULE|section-trend|times 300 302 301 then 295 293 294|{}", trend(&[300.0, 302.0, 301.0, 295.0, 293.0, 294.0]));
    println!("RULE|section-trend-inside|times 300 302 301 then 296 297 295|{}", trend(&[300.0, 302.0, 301.0, 296.0, 297.0, 295.0]));
    println!("RULE|section-trend-five|five times|{}", trend(&[300.0, 302.0, 280.0, 270.0, 260.0]));
}
