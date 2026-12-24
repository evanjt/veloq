//! Scenario: the athlete orders the library's connectors, or takes wellness
//! from one connector only.
//!
//! Expected behaviour: the order and the choice decide each shown day, are
//! kept in the library, travel in a record backup, and survive a restore onto
//! a library that already holds the intervals.icu source.

use crate::persistence::PersistentEngine;
use crate::persistence::fitness::sport_settings::thresholds_for;
use crate::persistence::library::sources::{FfiSourceKind, FfiSourceScheme};
use crate::persistence::profile::profile_fields;
use crate::persistence::wellness_order::{connectors, set_connectors};

fn connect(engine: &PersistentEngine, kind: FfiSourceKind) {
    crate::persistence::library::sources::add(
        &engine.db,
        kind,
        Some(FfiSourceScheme::PersonalKey),
        None,
        100,
    )
    .unwrap();
}

fn ride_ftp(engine: &PersistentEngine) -> Option<(f64, crate::FfiThresholdSource)> {
    thresholds_for(&engine.db, "Ride", 2_000_000_000)
        .ftp
        .map(|f| (f.value, f.source.into()))
}

/// Scenario: a files figure and an intervals.icu figure for the same
/// threshold, with the athlete moving files above intervals.icu, then taking
/// wellness from one connector only.
///
/// Expected behaviour: the figure follows the one order in both cases.
#[test]
fn a_thresholds_source_follows_the_order_even_with_one_wellness_source_chosen() {
    let engine = PersistentEngine::in_memory().unwrap();
    connect(&engine, FfiSourceKind::Garmin);
    connect(&engine, FfiSourceKind::Files);
    engine
        .db
        .execute(
            "INSERT INTO athlete_thresholds (source, sport_key, field, value, effective_from, set_at)
             VALUES ('files', 'Ride', 'ftp', 255.0, 1, 1)",
            [],
        )
        .unwrap();
    engine
        .set_sport_settings(r#"[{"types":["Ride"],"ftp":280}]"#)
        .unwrap();
    assert_eq!(ride_ftp(&engine).unwrap().0, 280.0);

    set_connectors(
        &engine.db,
        &[FfiSourceKind::Files, FfiSourceKind::Intervals],
        None,
    )
    .unwrap();
    assert_eq!(ride_ftp(&engine).unwrap().0, 255.0);

    set_connectors(
        &engine.db,
        &[FfiSourceKind::Files, FfiSourceKind::Intervals],
        Some(FfiSourceKind::Garmin),
    )
    .unwrap();
    assert_eq!(ride_ftp(&engine).unwrap().0, 255.0);
}

/// Scenario: a Garmin name and an intervals.icu name, with Garmin moved above
/// intervals.icu, with and without one wellness source chosen.
///
/// Expected behaviour: the profile's sourced name follows the order.
#[test]
fn a_profile_names_source_follows_the_order() {
    let engine = PersistentEngine::in_memory().unwrap();
    connect(&engine, FfiSourceKind::Garmin);
    connect(&engine, FfiSourceKind::HealthConnect);
    engine
        .set_athlete_profile(r#"{"id":"a1","name":"Ana Reed"}"#)
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO profile_values (source, field, value, seen_at)
             VALUES ('garmin', 'name', 'A. Reed', 1)",
            [],
        )
        .unwrap();
    let name = |engine: &PersistentEngine| {
        profile_fields(&engine.db)
            .into_iter()
            .find(|e| e.field == crate::persistence::profile::FfiProfileField::Name)
            .and_then(|e| e.value)
    };
    assert_eq!(name(&engine).as_deref(), Some("Ana Reed"));

    set_connectors(
        &engine.db,
        &[FfiSourceKind::Garmin, FfiSourceKind::Intervals],
        None,
    )
    .unwrap();
    assert_eq!(name(&engine).as_deref(), Some("A. Reed"));

    set_connectors(
        &engine.db,
        &[FfiSourceKind::Garmin, FfiSourceKind::Intervals],
        Some(FfiSourceKind::HealthConnect),
    )
    .unwrap();
    assert_eq!(name(&engine).as_deref(), Some("A. Reed"));
}

fn put_steps(
    engine: &PersistentEngine,
    source: Option<crate::persistence::wellness_resolve::Source>,
    date: &str,
    steps: f64,
) {
    use crate::persistence::wellness_store::{UpstreamDay, write_upstream_days};
    match source {
        Some(source) => {
            write_upstream_days(
                &engine.db,
                source,
                &[UpstreamDay {
                    date: date.to_string(),
                    steps: Some(steps),
                    ..UpstreamDay::default()
                }],
            )
            .unwrap();
        }
        None => {
            engine
                .db
                .execute(
                    "INSERT INTO wellness_intervals (date, steps, updated_at) VALUES (?1, ?2, 1)",
                    rusqlite::params![date, steps],
                )
                .unwrap();
            crate::persistence::wellness_store::resolve_dates(&engine.db, [date]).unwrap();
        }
    }
}

fn steps_on(engine: &PersistentEngine, date: &str) -> Option<f64> {
    engine
        .db
        .query_row("SELECT steps FROM wellness WHERE date = ?1", [date], |r| {
            r.get(0)
        })
        .ok()
        .flatten()
}

/// Scenario: intervals.icu was first, then Garmin, Health Connect and the
/// files; intervals.icu is removed and the other three are reordered.
///
/// Expected behaviour: the removed source keeps its place, so a day all four
/// hold still shows intervals.icu's figure.
#[test]
fn reordering_the_rest_keeps_a_removed_sources_place() {
    use crate::persistence::wellness_resolve::Source;
    let engine = PersistentEngine::in_memory().unwrap();
    for kind in [
        FfiSourceKind::Garmin,
        FfiSourceKind::HealthConnect,
        FfiSourceKind::Files,
    ] {
        connect(&engine, kind);
    }
    connect(&engine, FfiSourceKind::Intervals);
    set_connectors(
        &engine.db,
        &[
            FfiSourceKind::Intervals,
            FfiSourceKind::Garmin,
            FfiSourceKind::HealthConnect,
            FfiSourceKind::Files,
        ],
        None,
    )
    .unwrap();
    put_steps(&engine, None, "2025-03-04", 1.0);
    put_steps(&engine, Some(Source::GARMIN), "2025-03-04", 2.0);
    put_steps(&engine, Some(Source::HEALTH_CONNECT), "2025-03-04", 3.0);
    put_steps(&engine, Some(Source::FILES), "2025-03-04", 4.0);
    crate::persistence::library_sources::remove(&engine.db, FfiSourceKind::Intervals, 200).unwrap();

    set_connectors(
        &engine.db,
        &[
            FfiSourceKind::Files,
            FfiSourceKind::HealthConnect,
            FfiSourceKind::Garmin,
        ],
        None,
    )
    .unwrap();

    assert_eq!(steps_on(&engine, "2025-03-04"), Some(1.0));
}

/// Scenario: the same order is written twice, then another.
///
/// Expected behaviour: the write answers the days it changed, none when the
/// order decides the same figures.
#[test]
fn a_write_answers_the_days_it_changed() {
    use crate::persistence::wellness_resolve::Source;
    let engine = PersistentEngine::in_memory().unwrap();
    connect(&engine, FfiSourceKind::Garmin);
    connect(&engine, FfiSourceKind::HealthConnect);
    let order = [FfiSourceKind::Garmin, FfiSourceKind::HealthConnect];
    set_connectors(&engine.db, &order, None).unwrap();
    put_steps(&engine, Some(Source::GARMIN), "2025-03-04", 2.0);
    put_steps(&engine, Some(Source::HEALTH_CONNECT), "2025-03-04", 3.0);

    assert!(set_connectors(&engine.db, &order, None).unwrap().is_empty());
    let moved = set_connectors(
        &engine.db,
        &[FfiSourceKind::HealthConnect, FfiSourceKind::Garmin],
        None,
    )
    .unwrap();
    assert_eq!(moved, vec!["2025-03-04".to_string()]);
}

/// Scenario: Garmin is moved above intervals.icu and wellness is taken from
/// Garmin alone, then the record is restored onto a library where the
/// intervals.icu source is already signed in.
///
/// Expected behaviour: the order, the choice and the day that shows the
/// connector's figure come back as they were.
#[test]
fn the_order_and_choice_survive_a_restore_onto_a_seeded_library() {
    use crate::persistence::wellness_resolve::Source;
    let _serial = crate::test_globals::serial_global_state();
    let from = PersistentEngine::in_memory().unwrap();
    connect(&from, FfiSourceKind::Intervals);
    connect(&from, FfiSourceKind::Garmin);
    put_steps(&from, None, "2025-03-04", 1.0);
    put_steps(&from, Some(Source::GARMIN), "2025-03-04", 2.0);
    let order = [FfiSourceKind::Garmin, FfiSourceKind::Intervals];
    set_connectors(&from.db, &order, Some(FfiSourceKind::Garmin)).unwrap();
    assert_eq!(steps_on(&from, "2025-03-04"), Some(2.0));

    let payload = crate::persistence::record_backup::collect_record_payload(&from.db).unwrap();
    let wellness = crate::persistence::seal::wellness::wellness_rows(&from.db).unwrap();
    let mut to = PersistentEngine::in_memory().unwrap();
    connect(&to, FfiSourceKind::Intervals);
    to.restore_record_json(&serde_json::to_string(&payload).unwrap())
        .unwrap();
    crate::persistence::seal::wellness::place_wellness(&to.db, &wellness).unwrap();
    crate::persistence::seal::wellness::resolve_restored(&to.db).unwrap();

    assert_eq!(connectors(&to.db).unwrap(), connectors(&from.db).unwrap());
    assert_eq!(steps_on(&to, "2025-03-04"), Some(2.0));
}

fn file_steps(engine: &PersistentEngine, date: &str, steps: f64) {
    use crate::persistence::wellness_store::{UpstreamDay, write_file_days};
    write_file_days(
        &engine.db,
        &[UpstreamDay {
            date: date.to_string(),
            steps: Some(steps),
            ..UpstreamDay::default()
        }],
    )
    .unwrap();
}

/// Scenario: an account export holds 12,400 steps for a day. A week later a
/// folder copied from the watch holds only the morning's monitoring file for
/// the same day, which counts 3,100 steps so far.
///
/// Expected behaviour: both files count up from the same midnight, so the day
/// keeps the higher count and a later import of files that end earlier in the
/// day does not lower the total.
#[test]
fn a_later_files_import_does_not_lower_a_days_steps() {
    let engine = PersistentEngine::in_memory().unwrap();
    connect(&engine, FfiSourceKind::Files);
    file_steps(&engine, "2025-03-04", 12_400.0);
    file_steps(&engine, "2025-03-04", 3_100.0);

    assert_eq!(steps_on(&engine, "2025-03-04"), Some(12_400.0));
}

/// Scenario: a first files import holds 3,100 steps for a day, and a later
/// fuller export holds 12,400 for the same day.
///
/// Expected behaviour: the day takes the higher count, so the rule that keeps
/// the higher figure is not a rule that keeps the first one.
#[test]
fn a_later_fuller_files_import_raises_a_days_steps() {
    let engine = PersistentEngine::in_memory().unwrap();
    connect(&engine, FfiSourceKind::Files);
    file_steps(&engine, "2025-03-04", 3_100.0);
    file_steps(&engine, "2025-03-04", 12_400.0);

    assert_eq!(steps_on(&engine, "2025-03-04"), Some(12_400.0));
}

/// Scenario: a health platform gives a day's steps on a first read, then a
/// second read of the same day gives a lower figure, as a correction does.
///
/// Expected behaviour: the platform's later figure replaces the earlier one.
/// The rule that keeps the higher count is for files only.
#[test]
fn a_health_platform_correction_still_takes_a_lower_step_count() {
    use crate::persistence::wellness_resolve::Source;
    use crate::persistence::wellness_store::{UpstreamDay, write_merged_days};
    let engine = PersistentEngine::in_memory().unwrap();
    connect(&engine, FfiSourceKind::HealthConnect);
    let read = |steps: f64| UpstreamDay {
        date: "2025-03-04".to_string(),
        steps: Some(steps),
        ..UpstreamDay::default()
    };
    write_merged_days(&engine.db, Source::HEALTH_CONNECT, &[read(12_400.0)]).unwrap();
    write_merged_days(&engine.db, Source::HEALTH_CONNECT, &[read(3_100.0)]).unwrap();

    assert_eq!(steps_on(&engine, "2025-03-04"), Some(3_100.0));
}

/// Scenario: the athlete never reordered, so no order is stored. They remove
/// intervals.icu, then move files above the rest.
///
/// Expected behaviour: intervals.icu keeps its default first place, so a day
/// all four hold still shows its figure.
#[test]
fn a_removed_source_keeps_its_default_place_when_no_order_was_stored() {
    use crate::persistence::wellness_resolve::Source;
    let engine = PersistentEngine::in_memory().unwrap();
    for kind in [
        FfiSourceKind::Intervals,
        FfiSourceKind::Garmin,
        FfiSourceKind::HealthConnect,
        FfiSourceKind::Files,
    ] {
        connect(&engine, kind);
    }
    put_steps(&engine, None, "2025-03-04", 1.0);
    put_steps(&engine, Some(Source::GARMIN), "2025-03-04", 2.0);
    put_steps(&engine, Some(Source::HEALTH_CONNECT), "2025-03-04", 3.0);
    put_steps(&engine, Some(Source::FILES), "2025-03-04", 4.0);
    crate::persistence::library_sources::remove(&engine.db, FfiSourceKind::Intervals, 200).unwrap();

    set_connectors(
        &engine.db,
        &[
            FfiSourceKind::Files,
            FfiSourceKind::HealthConnect,
            FfiSourceKind::Garmin,
        ],
        None,
    )
    .unwrap();

    assert_eq!(steps_on(&engine, "2025-03-04"), Some(1.0));
}
