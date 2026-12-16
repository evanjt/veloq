//! Scenario: the athlete orders the library's connectors, or takes wellness
//! from one connector only.
//!
//! Expected behaviour: the order and the choice decide each shown day, are
//! kept in the library, travel in a record backup, and survive a restore onto
//! a library that already holds the intervals.icu source.

use super::*;
use crate::persistence::PersistentEngine;
use crate::persistence::library_sources::{self, FfiSourceKind, FfiSourceScheme};
use crate::persistence::wellness_resolve::Source;
use crate::persistence::wellness_store;
use crate::persistence::wellness_store::{UpstreamDay, write_upstream_days};

const DAY: &str = "2031-03-04";

fn connect(engine: &PersistentEngine, kind: FfiSourceKind) {
    library_sources::add(
        &engine.db,
        kind,
        Some(FfiSourceScheme::PersonalKey),
        None,
        100,
    )
    .unwrap();
}

/// A day where intervals.icu and a Garmin key both serve HRV and resting HR,
/// and only intervals.icu serves steps.
fn hold_day(engine: &PersistentEngine) {
    engine
        .db
        .execute(
            "INSERT INTO wellness_intervals (date, hrv, resting_hr, steps) VALUES (?1, 60.0, 48.0, 9000.0)",
            [DAY],
        )
        .unwrap();
    write_upstream_days(
        &engine.db,
        Source::GARMIN,
        &[UpstreamDay {
            date: DAY.to_string(),
            hrv: Some(52.0),
            resting_hr: Some(50.0),
            ..UpstreamDay::default()
        }],
    )
    .unwrap();
    wellness_store::resolve_all(&engine.db).unwrap();
}

type Shown = (String, Option<f64>, Option<f64>, Option<f64>);

fn shown(engine: &PersistentEngine) -> Vec<Shown> {
    engine
        .db
        .prepare("SELECT date, hrv, resting_hr, steps FROM wellness ORDER BY date")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

fn engine_with_both() -> PersistentEngine {
    let engine = PersistentEngine::in_memory().unwrap();
    connect(&engine, FfiSourceKind::Intervals);
    connect(&engine, FfiSourceKind::Garmin);
    hold_day(&engine);
    engine
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn moving_garmin_above_intervals_re_resolves_the_days_and_back() {
    let engine = engine_with_both();
    assert_eq!(shown(&engine)[0].1, Some(60.0));

    set_connectors(
        &engine.db,
        &[FfiSourceKind::Garmin, FfiSourceKind::Intervals],
        None,
    )
    .unwrap();
    assert_eq!(
        shown(&engine),
        [(DAY.to_string(), Some(52.0), Some(50.0), Some(9000.0))]
    );

    set_connectors(
        &engine.db,
        &[FfiSourceKind::Intervals, FfiSourceKind::Garmin],
        None,
    )
    .unwrap();
    assert_eq!(
        shown(&engine),
        [(DAY.to_string(), Some(60.0), Some(48.0), Some(9000.0))]
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_listed_connectors_are_the_established_ones_in_the_athletes_order() {
    let engine = engine_with_both();
    let held = connectors(&engine.db).unwrap();
    assert_eq!(
        held.order,
        [FfiSourceKind::Intervals, FfiSourceKind::Garmin]
    );
    assert_eq!(held.exclusive, None);

    set_connectors(
        &engine.db,
        &held.order.iter().rev().copied().collect::<Vec<_>>(),
        None,
    )
    .unwrap();
    connect(&engine, FfiSourceKind::AppleHealth);
    let held = connectors(&engine.db).unwrap();
    assert_eq!(
        held.order,
        [
            FfiSourceKind::Garmin,
            FfiSourceKind::Intervals,
            FfiSourceKind::AppleHealth
        ],
        "a connector added later goes to the end"
    );

    library_sources::remove(&engine.db, FfiSourceKind::Garmin, 200).unwrap();
    assert_eq!(
        connectors(&engine.db).unwrap().order,
        [FfiSourceKind::Intervals, FfiSourceKind::AppleHealth],
        "a removed connector leaves the order"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn exclusive_resolves_from_one_connector_and_switching_back_restores_the_days() {
    let engine = engine_with_both();
    let before = shown(&engine);

    set_connectors(
        &engine.db,
        &[FfiSourceKind::Intervals, FfiSourceKind::Garmin],
        Some(FfiSourceKind::Garmin),
    )
    .unwrap();
    assert_eq!(
        shown(&engine),
        [(DAY.to_string(), Some(52.0), Some(50.0), None)]
    );

    set_connectors(
        &engine.db,
        &[FfiSourceKind::Intervals, FfiSourceKind::Garmin],
        None,
    )
    .unwrap();
    assert_eq!(shown(&engine), before);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_exclusive_connector_that_is_not_connected_is_not_kept() {
    let engine = engine_with_both();
    set_connectors(
        &engine.db,
        &[FfiSourceKind::Intervals],
        Some(FfiSourceKind::AppleHealth),
    )
    .unwrap();
    assert_eq!(connectors(&engine.db).unwrap().exclusive, None);
    assert_eq!(shown(&engine)[0].1, Some(60.0));

    set_connectors(&engine.db, &[], Some(FfiSourceKind::Garmin)).unwrap();
    library_sources::remove(&engine.db, FfiSourceKind::Garmin, 300).unwrap();
    wellness_store::resolve_all(&engine.db).unwrap();
    assert_eq!(
        shown(&engine)[0].1,
        Some(60.0),
        "days do not go empty behind a connector that was removed"
    );
}

fn restored_onto_seeded_intervals(
    exclusive: Option<FfiSourceKind>,
) -> (PersistentEngine, PersistentEngine) {
    let from = engine_with_both();
    set_connectors(
        &from.db,
        &[FfiSourceKind::Garmin, FfiSourceKind::Intervals],
        exclusive,
    )
    .unwrap();
    let payload = crate::persistence::record_backup::collect_record_payload(&from.db).unwrap();

    let mut to = PersistentEngine::in_memory().unwrap();
    // Sign-in has already added the intervals.icu row, after the wellness
    // rows of the same library are back.
    connect(&to, FfiSourceKind::Intervals);
    hold_day(&to);
    to.restore_record_json(&serde_json::to_string(&payload).unwrap())
        .unwrap();
    (from, to)
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_order_survives_a_restore_onto_a_library_with_the_intervals_source_seeded() {
    let (from, to) = restored_onto_seeded_intervals(None);
    assert_eq!(connectors(&to.db).unwrap(), connectors(&from.db).unwrap());
    assert_eq!(
        connectors(&to.db).unwrap().order,
        [FfiSourceKind::Garmin, FfiSourceKind::Intervals]
    );
    assert_eq!(shown(&to), shown(&from));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_exclusive_choice_survives_a_restore_onto_a_seeded_library() {
    let (from, to) = restored_onto_seeded_intervals(Some(FfiSourceKind::Garmin));
    assert_eq!(
        connectors(&to.db).unwrap().exclusive,
        Some(FfiSourceKind::Garmin)
    );
    assert_eq!(shown(&to), shown(&from));
    assert_eq!(shown(&to)[0].3, None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_record_carries_both_settings() {
    for key in [ORDER_KEY, EXCLUSIVE_KEY] {
        assert!(
            crate::persistence::record_backup::is_record_setting(key),
            "{key} stayed behind"
        );
    }
}
