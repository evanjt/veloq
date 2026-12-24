//! Which source follows a started intervals.icu run: Garmin does, and no other
//! kind does.

use super::*;

#[test]
fn garmin_waits_for_a_started_intervals_run() {
    assert!(follows_intervals_run(FfiSourceKind::Garmin, true));
}

#[test]
fn garmin_starts_when_intervals_did_not() {
    assert!(!follows_intervals_run(FfiSourceKind::Garmin, false));
}

#[test]
fn only_garmin_follows_the_run() {
    assert!(!follows_intervals_run(FfiSourceKind::Intervals, true));
    assert!(!follows_intervals_run(FfiSourceKind::Files, true));
}
