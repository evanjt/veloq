//! Scenario: a library holds wellness days from several sources.
//!
//! Expected behaviour: the read names, per source, the days that source could
//! not give back.
//!
//! A source gives its days back only while it is connected and this platform
//! reads it. A removed source, or a health store this platform does not read,
//! gives none back.

use chrono::NaiveDate;

use super::wellness_unprotected;
use crate::persistence::PersistentEngine;
use crate::persistence::library::sources::{FfiSourceKind, add, remove};
use crate::persistence::source_kind::Origin;
use crate::persistence::wellness_store::{UpstreamDay, write_upstream_days};

const DAYS: u32 = 10;

fn today() -> NaiveDate {
    NaiveDate::from_ymd_opt(2026, 12, 23).unwrap()
}

fn day(date: &str) -> UpstreamDay {
    UpstreamDay {
        date: date.into(),
        hrv: Some(55.0),
        hrv_method: Some("rmssd".into()),
        resting_hr: None,
        weight: None,
        sleep_secs: None,
        sleep_score: None,
        steps: None,
        vo2max: None,
        body_fat: None,
        raw: None,
    }
}

/// A library that has held `kind` for ten old days, connected or removed.
fn library_with(kind: FfiSourceKind, connected: bool) -> PersistentEngine {
    let engine = PersistentEngine::in_memory().unwrap();
    add(&engine.db, kind, None, None, 100).unwrap();
    let days: Vec<UpstreamDay> = (1..=DAYS)
        .map(|d| day(&format!("2020-01-{d:02}")))
        .collect();
    write_upstream_days(&engine.db, Origin::Source(kind), &days).unwrap();
    if !connected {
        remove(&engine.db, kind, 200).unwrap();
    }
    engine
}

#[test]
fn a_source_gives_its_days_back_only_while_connected_and_read_here() {
    let cases = [
        (false, FfiSourceKind::Garmin, true, 0),
        (false, FfiSourceKind::Garmin, false, DAYS),
        (true, FfiSourceKind::Garmin, true, 0),
        (true, FfiSourceKind::Garmin, false, DAYS),
        (false, FfiSourceKind::HealthConnect, true, DAYS),
        (true, FfiSourceKind::HealthConnect, true, DAYS),
        (false, FfiSourceKind::AppleHealth, true, DAYS),
        (true, FfiSourceKind::AppleHealth, true, 0),
    ];
    for (ios, kind, connected, named) in cases {
        let engine = library_with(kind, connected);
        let read = wellness_unprotected(&engine.db, today(), ios).unwrap();
        let days = read
            .iter()
            .find(|entry| entry.source == kind.as_str())
            .map_or(0, |entry| entry.days);
        assert_eq!(
            days, named,
            "{kind} connected {connected} on ios {ios} should name {named} days"
        );
    }
}
