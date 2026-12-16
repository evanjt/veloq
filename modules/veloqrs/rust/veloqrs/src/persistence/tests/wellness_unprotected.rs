//! Scenario: a library holds wellness days from several sources. Expected
//! behaviour: the read names, per source, the days that source could not give
//! back, and the backup screen carries it only while wellness is not backed up.

use chrono::{Duration, NaiveDate};

use super::*;
use crate::persistence::PersistentEngine;
use crate::persistence::tables::BackupScope;
use crate::persistence::wellness_resolve::Source;
use crate::persistence::wellness_store::{UpstreamDay, write_upstream_days};

fn today() -> NaiveDate {
    chrono::Local::now().date_naive()
}

fn hold(engine: &PersistentEngine, source: Source, age_days: i64, hrv: bool) {
    let day = UpstreamDay {
        date: (today() - Duration::days(age_days)).to_string(),
        hrv: hrv.then_some(55.0),
        weight: (!hrv).then_some(70.0),
        ..UpstreamDay::default()
    };
    write_upstream_days(&engine.db, source, &[day]).unwrap();
}

fn seeded() -> PersistentEngine {
    let engine = PersistentEngine::in_memory().unwrap();
    hold(&engine, Source::HEALTH_CONNECT, 10, true);
    hold(&engine, Source::HEALTH_CONNECT, 40, true);
    hold(&engine, Source::GARMIN, 3 * 365, true);
    hold(&engine, Source::FILES, 5, false);
    hold(&engine, Source::APPLE_HEALTH, 3 * 365, true);
    engine
}

fn count(found: &[crate::FfiWellnessUnprotected], source: &str) -> u32 {
    found
        .iter()
        .find(|f| f.source == source)
        .map_or(0, |f| f.days)
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn each_source_names_the_days_beyond_its_reach() {
    let engine = seeded();
    let found = wellness_unprotected(&engine.db, today()).unwrap();
    assert_eq!(count(&found, "health_connect"), 1);
    assert_eq!(count(&found, "files"), 1);
    assert_eq!(count(&found, "garmin"), 0);
    assert_eq!(count(&found, "apple_health"), 0);
    let hc = found.iter().find(|f| f.source == "health_connect").unwrap();
    assert_eq!(hc.oldest_date, (today() - Duration::days(40)).to_string());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_day_exactly_at_the_reach_is_protected_and_an_empty_row_is_not_counted() {
    let engine = PersistentEngine::in_memory().unwrap();
    hold(&engine, Source::HEALTH_CONNECT, 30, true);
    write_upstream_days(
        &engine.db,
        Source::FILES,
        &[UpstreamDay {
            date: (today() - Duration::days(5)).to_string(),
            ..UpstreamDay::default()
        }],
    )
    .unwrap();
    assert!(
        wellness_unprotected(&engine.db, today())
            .unwrap()
            .is_empty()
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_screen_omits_the_read_once_wellness_is_on_and_an_object_is_written() {
    let engine = seeded();
    let screen = crate::persistence::screens::backup_screen_data;
    crate::persistence::seal::scope_choice::set_scope(&engine.db, BackupScope::Wellness, false)
        .unwrap();
    assert_eq!(screen(&engine.db).unwrap().wellness_unprotected.len(), 2);
    crate::persistence::seal::scope_choice::set_scope(&engine.db, BackupScope::Wellness, true)
        .unwrap();
    assert_eq!(
        screen(&engine.db).unwrap().wellness_unprotected.len(),
        2,
        "no object written yet"
    );
    crate::persistence::settings::set_settings_on(
        &engine.db,
        &[(
            crate::persistence::seal::wellness::WELLNESS_STATE_KEY.to_string(),
            r#"{"keyId":"00","digest":"00","stagedAt":1,"carriedAt":1}"#.to_string(),
        )],
    )
    .unwrap();
    assert!(screen(&engine.db).unwrap().wellness_unprotected.is_empty());
}
