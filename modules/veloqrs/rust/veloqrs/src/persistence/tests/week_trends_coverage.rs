//! Scenario: the home card and the widget draw week arrows against last week
//! while the device holds only part of last week.
//!
//! Expected behaviour: no arrow is drawn until both weeks are fully on the
//! device; once they are, the arrows are the shared table's verdicts.

use super::week_trends;
use crate::FfiPeriodStats;

fn week(count: u32, hours: f64) -> FfiPeriodStats {
    FfiPeriodStats {
        count,
        total_duration: hours * 3600.0,
        ..Default::default()
    }
}

#[test]
fn a_week_the_device_holds_in_part_draws_no_arrow() {
    let (hours, count) = week_trends(&week(4, 6.0), &week(1, 1.0), false);

    assert_eq!(hours, None);
    assert_eq!(count, None);
}

#[test]
fn weeks_the_device_holds_in_full_draw_the_arrows() {
    let (hours, count) = week_trends(&week(4, 6.0), &week(1, 1.0), true);

    assert_eq!(hours.as_deref(), Some("↑"));
    assert_eq!(count.as_deref(), Some("↑"));
}

#[test]
fn an_unchanged_week_in_full_reads_flat() {
    let (hours, count) = week_trends(&week(3, 4.0), &week(3, 4.0), true);

    assert_eq!(hours.as_deref(), Some("→"));
    assert_eq!(count.as_deref(), Some("→"));
}
