//! A trend prints a percent only when it rounds to at least one, so an arrow is
//! never drawn beside "0%".

use super::stat_trend;

#[test]
fn a_move_that_rounds_to_zero_percent_carries_no_percent() {
    let trend = stat_trend("weekDistance", (8001.0, 8000.0), 8001.0, 8000.0).unwrap();
    assert_eq!(trend.glyph, "↑");
    assert_eq!(trend.percent, None);
    assert!(trend.change > 0.0);
}

#[test]
fn a_fall_that_rounds_to_zero_percent_carries_no_percent() {
    let trend = stat_trend("weekDistance", (7999.0, 8000.0), 7999.0, 8000.0).unwrap();
    assert_eq!(trend.glyph, "↓");
    assert_eq!(trend.percent, None);
}

#[test]
fn a_move_of_a_whole_percent_keeps_it() {
    let up = stat_trend("weekDistance", (103.0, 100.0), 103.0, 100.0).unwrap();
    assert_eq!((up.glyph.as_str(), up.percent), ("↑", Some(3)));
    let edge = stat_trend("weekDistance", (1000.5, 1000.0), 1000.5, 1000.0).unwrap();
    assert_eq!(edge.percent, None);
    let half = stat_trend("weekDistance", (201.0, 200.0), 201.0, 200.0).unwrap();
    assert_eq!(half.percent, Some(1));
}
