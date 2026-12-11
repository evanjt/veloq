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
fn weeks_the_device_holds_in_full_read_their_change_as_an_arrow() {
    // (label, first week (sessions, hours), second week (sessions, hours), arrow)
    let cases = [
        (
            "weeks_the_device_holds_in_full_draw_the_arrows",
            (4, 6.0),
            (1, 1.0),
            "↑",
        ),
        (
            "an_unchanged_week_in_full_reads_flat",
            (3, 4.0),
            (3, 4.0),
            "→",
        ),
    ];
    for (label, first, second, arrow) in cases {
        let (hours, count) = week_trends(&week(first.0, first.1), &week(second.0, second.1), true);

        assert_eq!(hours.as_deref(), Some(arrow), "{label}");
        assert_eq!(count.as_deref(), Some(arrow), "{label}");
    }
}
