//! Fitness and fatigue folded from the loads of a library with no
//! intervals.icu account.
//!
//! Expected behaviour: one load decays by the time constants after its day; a
//! later ride rewrites only the days from its own; a day intervals.icu served
//! is left as it is; a library holding anything from intervals.icu is not
//! touched; the rows read back marked as Veloq's.

use super::*;
use crate::persistence::PersistentEngine;
use rusqlite::params;

const DAY: i64 = 86_400;
/// 2023-11-14 22:13:20 UTC.
const FIRST_DAY_AT: i64 = 1_700_000_000;

fn engine() -> PersistentEngine {
    PersistentEngine::in_memory().unwrap()
}

fn ride(engine: &PersistentEngine, id: &str, sport: &str, at: i64, load: f64) {
    engine
        .db
        .execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng,
                                     start_date, name, distance_meters, duration_secs)
             VALUES (?1, ?2, 0, 0, 0, 0, ?3, ?1, 0, 0)",
            params![id, sport, at],
        )
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                                           elapsed_time, elevation_gain, sport_type,
                                           training_load)
             VALUES (?1, ?1, ?2, 0, 0, 0, 0, ?3, ?4)",
            params![id, at, sport, load],
        )
        .unwrap();
}

fn day(offset: i64) -> String {
    chrono::DateTime::from_timestamp(FIRST_DAY_AT + offset * DAY, 0)
        .unwrap()
        .date_naive()
        .to_string()
}

/// The figures a wellness day shows, and whose they are.
#[derive(Debug, PartialEq)]
struct Held {
    ctl: Option<f64>,
    atl: Option<f64>,
    ramp_rate: Option<f64>,
    source: Option<String>,
}

fn row(engine: &PersistentEngine, date: &str) -> Option<Held> {
    engine
        .db
        .query_row(
            "SELECT ctl, atl, ramp_rate, source FROM wellness WHERE date = ?1",
            params![date],
            |r| {
                Ok(Held {
                    ctl: r.get(0)?,
                    atl: r.get(1)?,
                    ramp_rate: r.get(2)?,
                    source: r.get(3)?,
                })
            },
        )
        .ok()
}

/// A day intervals.icu served, with its load and its body.
fn served(engine: &PersistentEngine, date: &str, load: Option<(f64, f64, f64)>, raw: Option<&str>) {
    crate::persistence::wellness_store::write_intervals_days(
        &engine.db,
        &[crate::persistence::wellness::WellnessRow {
            date: date.to_string(),
            ctl: load.map(|l| l.0),
            atl: load.map(|l| l.1),
            ramp_rate: load.map(|l| l.2),
            hrv: None,
            resting_hr: None,
            weight: None,
            sleep_secs: None,
            sleep_score: None,
            soreness: None,
            fatigue: None,
            stress: None,
            mood: None,
            motivation: None,
            raw: raw.map(str::to_string),
        }],
    )
    .unwrap();
}

fn weight(days: f64) -> f64 {
    1.0 - (-1.0 / days).exp()
}

#[test]
fn one_load_enters_the_averages_on_its_day_and_decays_after() {
    let engine = engine();
    ride(&engine, "src-a", "Ride", FIRST_DAY_AT, 100.0);

    refresh(&engine.db, &day(3)).unwrap();

    let Held {
        ctl,
        atl,
        ramp_rate: ramp,
        source,
    } = row(&engine, &day(0)).unwrap();
    assert!((ctl.unwrap() - 100.0 * weight(42.0)).abs() < 1e-9);
    assert!((atl.unwrap() - 100.0 * weight(7.0)).abs() < 1e-9);
    assert_eq!(source.as_deref(), Some("veloq"));
    assert!(
        (ramp.unwrap() - ctl.unwrap()).abs() < 1e-9,
        "the week's change from nothing"
    );

    let Held {
        ctl: ctl3,
        atl: atl3,
        ..
    } = row(&engine, &day(3)).unwrap();
    let kept = |days: f64| (-1.0 / days).exp().powi(3);
    assert!((ctl3.unwrap() - 100.0 * weight(42.0) * kept(42.0)).abs() < 1e-9);
    assert!((atl3.unwrap() - 100.0 * weight(7.0) * kept(7.0)).abs() < 1e-9);
}

#[test]
fn a_later_ride_rewrites_only_the_days_from_its_own() {
    let engine = engine();
    ride(&engine, "src-a", "Ride", FIRST_DAY_AT, 100.0);
    refresh(&engine.db, &day(5)).unwrap();
    let before = row(&engine, &day(1)).unwrap();
    engine
        .db
        .execute("UPDATE wellness SET updated_at = 1", [])
        .unwrap();

    ride(&engine, "src-b", "Ride", FIRST_DAY_AT + 3 * DAY, 50.0);
    let written = refresh(&engine.db, &day(5)).unwrap();

    assert_eq!(written, 3, "days 3, 4 and 5");
    assert_eq!(row(&engine, &day(1)).unwrap(), before);
    let touched: i64 = engine
        .db
        .query_row(
            "SELECT COUNT(*) FROM wellness WHERE updated_at > 1",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(touched, 3);
    assert!(
        row(&engine, &day(3)).unwrap().ctl.unwrap() > row(&engine, &day(2)).unwrap().ctl.unwrap()
    );
}

#[test]
fn a_day_intervals_served_keeps_its_figures_and_the_days_around_it_are_folded() {
    let engine = engine();
    ride(&engine, "src-a", "Ride", FIRST_DAY_AT, 100.0);
    served(&engine, &day(1), Some((61.0, 55.0, 2.0)), None);

    assert_eq!(refresh(&engine.db, &day(2)).unwrap(), 2);

    assert_eq!(
        row(&engine, &day(1)).unwrap(),
        Held {
            ctl: Some(61.0),
            atl: Some(55.0),
            ramp_rate: Some(2.0),
            source: None
        }
    );
    near(row(&engine, &day(0)).unwrap().ctl, 100.0 * weight(42.0));
    near(row(&engine, &day(2)).unwrap().ctl, 61.0 * kept(42.0, 1));
}

/// Scenario: a ride Veloq scored is named by an intervals.icu holder that holds
/// it back as an empty stub, and intervals.icu serves the day it falls on.
///
/// Expected behaviour: the stub's load is not added to the served day, so the
/// day keeps the server's figures and the ride is not counted twice.
#[test]
fn a_stubs_load_is_not_added_to_a_day_intervals_serves() {
    use crate::persistence::{Origin, ride_parts};
    let engine = engine();
    ride(&engine, "src-a", "Ride", FIRST_DAY_AT, 100.0);
    ride_parts::stamp(
        &engine.db,
        "src-a",
        ride_parts::Part::Figures,
        Origin::Veloq,
        0,
    )
    .unwrap();
    crate::persistence::ride_sources::hold_for_test(&engine.db, "src-a", "i500");
    engine
        .db
        .execute(
            "INSERT INTO activity_held_back (activity_id, source, external_id)
             VALUES ('src-a', 'GARMIN_CONNECT', '1')",
            [],
        )
        .unwrap();
    served(&engine, &day(0), Some((61.0, 55.0, 2.0)), None);

    assert_eq!(rides_in_share(&engine.db).unwrap(), 0);
    assert!(UnservedShare::read(&engine.db, &day(1)).unwrap().is_none());
}

#[test]
fn a_library_holding_rides_from_intervals_and_no_served_day_is_folded_in_one_run() {
    let engine = engine();
    ride(&engine, "src-a", "Ride", FIRST_DAY_AT, 100.0);
    ride(&engine, "i42", "Ride", FIRST_DAY_AT + DAY, 80.0);
    crate::persistence::ride_sources::hold_for_test(&engine.db, "i42", "i42");

    assert_eq!(refresh(&engine.db, &day(3)).unwrap(), 4);
    near(row(&engine, &day(0)).unwrap().ctl, 100.0 * weight(42.0));
}

// ============================================================================
// The share of rides intervals.icu does not serve, in a library it serves
// ============================================================================

/// A row scored on the phone or served, under `id`, with the server's id
/// when it serves the ride.
fn scored(
    engine: &PersistentEngine,
    id: &str,
    intervals_id: Option<&str>,
    mark: &str,
    at: i64,
    load: f64,
) {
    engine
        .db
        .execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng,
                                     max_lng, start_date, name, distance_meters, duration_secs)
             VALUES (?1, 'Ride', 0, 0, 0, 0, ?2, ?1, 0, 0)",
            params![id, at],
        )
        .unwrap();
    if let Some(intervals_id) = intervals_id {
        crate::persistence::ride_sources::hold_for_test(&engine.db, id, intervals_id);
    }
    engine
        .db
        .execute(
            "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                                           elapsed_time, elevation_gain, sport_type,
                                           training_load)
             VALUES (?1, ?1, ?2, 0, 0, 0, 0, 'Ride', ?3)",
            params![id, at, load],
        )
        .unwrap();
    crate::persistence::ride_parts::stamp(
        &engine.db,
        id,
        crate::persistence::ride_parts::Part::Figures,
        crate::persistence::Origin::parse(mark).expect("an origin word"),
        at,
    )
    .unwrap();
}

/// Days 0 to `days - 1` as intervals.icu serves them: fitness 50, fatigue 40,
/// no ramp.
fn served_days(engine: &PersistentEngine, days: i64) {
    for n in 0..days {
        served(engine, &day(n), Some((50.0, 40.0, 0.0)), None);
    }
}

fn kept(days: f64, after: i32) -> f64 {
    (-1.0 / days).exp().powi(after)
}

fn near(actual: Option<f64>, expected: f64) {
    let actual = actual.expect("a figure");
    assert!(
        (actual - expected).abs() < 1e-9,
        "{actual} is not {expected}"
    );
}

/// Scenario: intervals.icu serves a fortnight at fitness 50 and fatigue 40.
/// On day 7 the athlete rode once on a watch it never saw, scored on the
/// phone at a load of 100, and once on a ride it serves, at the same load,
/// once as its own row and once as an import linked to it.
///
/// Expected behaviour: the days before the watch ride read the server's
/// figures; from day 7 each reads the server's figure plus the watch ride's
/// load folded from nothing, decaying after; the ramp rate gains the week's
/// change of that share; form is the difference; the stored rows still hold
/// what the server sent; the served rides add nothing.
#[test]
fn an_unserved_ride_adds_its_load_to_the_served_figures_from_its_day() {
    use crate::persistence::wellness::pooled::{days_with_coverage, wellness_days};

    let engine = engine();
    served_days(&engine, 14);
    scored(
        &engine,
        "src-watch",
        None,
        "veloq",
        FIRST_DAY_AT + 7 * DAY,
        100.0,
    );
    scored(
        &engine,
        "i7",
        Some("i7"),
        "intervals",
        FIRST_DAY_AT + 7 * DAY,
        100.0,
    );
    scored(
        &engine,
        "src-linked",
        Some("i8"),
        "veloq",
        FIRST_DAY_AT + 7 * DAY,
        100.0,
    );

    let days = wellness_days(&engine.db, &day(0), &day(13)).unwrap();

    assert_eq!(days.len(), 14);
    for early in &days[..7] {
        near(early.ctl, 50.0);
        near(early.atl, 40.0);
        near(early.ramp_rate, 0.0);
    }
    near(days[7].ctl, 50.0 + 100.0 * weight(42.0));
    near(days[7].atl, 40.0 + 100.0 * weight(7.0));
    near(days[7].ramp_rate, 100.0 * weight(42.0));
    near(days[10].ctl, 50.0 + 100.0 * weight(42.0) * kept(42.0, 3));
    near(days[10].atl, 40.0 + 100.0 * weight(7.0) * kept(7.0, 3));
    near(days[13].ramp_rate, 100.0 * weight(42.0) * kept(42.0, 6));

    let read = days_with_coverage(&engine.db, &day(0), &day(13)).unwrap();
    let rounded = |v: Option<f64>| v.unwrap().round();
    assert_eq!(
        read.form[7],
        Some(rounded(days[7].ctl) - rounded(days[7].atl)),
        "form is the difference of the composed figures"
    );
    assert_eq!(read.form[0], Some(10.0));

    for n in 0..14 {
        let Held { ctl, atl, .. } = row(&engine, &day(n)).unwrap();
        assert_eq!(
            (ctl, atl),
            (Some(50.0), Some(40.0)),
            "day {n} is stored as served"
        );
    }
}

/// Scenario: intervals.icu has served up to day 9, and the watch ride it does
/// not hold was on day 11, read on day 12.
///
/// Expected behaviour: the days the server has not served carry its last
/// figure forward and add the share, in the sparklines, the ramp rate and the
/// newest form.
#[test]
fn a_day_the_server_has_not_served_adds_the_share_to_the_carried_figure() {
    use crate::persistence::wellness::pooled::{latest_ramp_rate_to, sparklines_to};

    let engine = engine();
    served_days(&engine, 10);
    scored(
        &engine,
        "src-watch",
        None,
        "veloq",
        FIRST_DAY_AT + 11 * DAY,
        100.0,
    );

    let lines = sparklines_to(&engine.db, 14, &day(12)).unwrap().unwrap();

    let fitness_12 = 50.0 + 100.0 * weight(42.0) * kept(42.0, 1);
    let fatigue_12 = 40.0 + 100.0 * weight(7.0) * kept(7.0, 1);
    assert_eq!(lines.fitness.len(), 13);
    assert_eq!(lines.fitness[9], 50);
    assert_eq!(*lines.fitness.last().unwrap(), fitness_12.round() as i32);
    assert_eq!(*lines.fatigue.last().unwrap(), fatigue_12.round() as i32);
    near(
        latest_ramp_rate_to(&engine.db, 14, &day(12)),
        100.0 * weight(42.0) * kept(42.0, 1),
    );
}

/// Scenario: the newest day intervals.icu served holds the watch ride.
///
/// Expected behaviour: the summary card, the widget and the form verdict read
/// the composed figures.
#[test]
fn the_summary_and_the_form_verdict_read_the_composed_figures() {
    use crate::persistence::wellness::pooled::{latest_form, widget_summary};

    let engine = engine();
    served_days(&engine, 14);
    scored(
        &engine,
        "src-watch",
        None,
        "veloq",
        FIRST_DAY_AT + 13 * DAY,
        100.0,
    );

    let fitness = (50.0 + 100.0 * weight(42.0)).round();
    let fatigue = (40.0 + 100.0 * weight(7.0)).round();
    let summary = widget_summary(&engine.db);
    assert_eq!(summary.fitness, Some(fitness));
    assert_eq!(summary.fatigue, Some(fatigue));
    assert_eq!(summary.form, Some(fitness - fatigue));
    assert_eq!(summary.fitness_previous, Some(50.0));

    let form = latest_form(&engine.db, &day(0), &day(13)).unwrap();
    near(Some(form.ctl), 50.0 + 100.0 * weight(42.0));
    near(Some(form.atl), 40.0 + 100.0 * weight(7.0));
}

/// Scenario: a library with no intervals.icu account folds every ride into
/// its own rows.
///
/// Expected behaviour: the share is not added on top, so a ride counts once.
#[test]
fn a_files_only_library_reads_its_own_fold_once() {
    use crate::persistence::wellness::pooled::wellness_days;

    let engine = engine();
    scored(&engine, "src-watch", None, "veloq", FIRST_DAY_AT, 100.0);
    refresh(&engine.db, &day(1)).unwrap();

    let days = wellness_days(&engine.db, &day(0), &day(1)).unwrap();

    near(days[0].ctl, 100.0 * weight(42.0));
    near(days[0].atl, 100.0 * weight(7.0));
}

/// Scenario: a library intervals.icu serves holds one watch ride scored on
/// the phone and one with no load, beside a ride it serves.
///
/// Expected behaviour: the card's count names the one whose load fitness now
/// holds, and the other stays left out.
#[test]
fn the_count_names_the_rides_the_share_holds() {
    use crate::persistence::fitness::curves_local::imports_outside_server_figures;

    let engine = engine();
    served_days(&engine, 3);
    scored(
        &engine,
        "src-watch",
        None,
        "veloq",
        FIRST_DAY_AT + DAY,
        100.0,
    );
    scored(
        &engine,
        "i7",
        Some("i7"),
        "intervals",
        FIRST_DAY_AT + DAY,
        80.0,
    );
    engine
        .db
        .execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng,
                                     start_date, name, distance_meters, duration_secs)
             VALUES ('src-bare', 'Ride', 0, 0, 0, 0, ?1, 'bare', 0, 0)",
            params![FIRST_DAY_AT],
        )
        .unwrap();

    assert_eq!(rides_in_share(&engine.db).unwrap(), 1);
    assert_eq!(imports_outside_server_figures(&engine.db).unwrap(), 1);
}

// ============================================================================
// The athlete's switch for Veloq's own figures
// ============================================================================

fn switch_figures(engine: &PersistentEngine, value: &str) {
    engine
        .set_setting(
            crate::persistence::settings::settings_keys::USE_COMPUTED_FIGURES,
            value,
        )
        .unwrap();
}

/// Scenario: intervals.icu served three days and was removed, Veloq's fold
/// continued from them over later days, and the athlete switched the figures
/// off.
///
/// Expected behaviour: the newest day with a load is Veloq's, so the switch is
/// withholding the series, though the library still holds the days intervals.icu
/// served.
#[test]
fn the_fold_is_withheld_after_a_removal_leaves_continued_days_newest() {
    let engine = engine();
    served_days(&engine, 3);
    scored(
        &engine,
        "src-watch",
        None,
        "veloq",
        FIRST_DAY_AT + 5 * DAY,
        100.0,
    );
    remove_intervals(&engine);
    refresh(&engine.db, &day(8)).unwrap();
    assert!(!fold_withheld(&engine.db).unwrap());

    switch_figures(&engine, "0");

    assert!(fold_withheld(&engine.db).unwrap());
}

// ============================================================================
// Removing the intervals.icu source
// ============================================================================

/// A ride intervals.icu served: its connected holder, its streams, a body
/// carrying the load it served and figures marked as its.
fn served_ride(engine: &PersistentEngine, id: &str, at: i64, load: f64) {
    scored(engine, id, Some(id), "intervals", at, load);
    let time: Vec<Option<f64>> = (0..600).map(|s| Some(f64::from(s))).collect();
    let watts = vec![Some(250.0); 600];
    engine
        .store_trackless_streams(
            id,
            &[
                crate::net::types::StreamDto {
                    kind: "time".into(),
                    data: time,
                    data2: None,
                    lists: None,
                },
                crate::net::types::StreamDto {
                    kind: "watts".into(),
                    data: watts,
                    data2: None,
                    lists: None,
                },
            ],
        )
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, ?2, ?3)",
            params![id, at, format!("{{\"icu_training_load\":{load}}}")],
        )
        .unwrap();
}

/// What one day of the fortnight reads: fitness, fatigue, ramp rate and the source mark.
type DayReading = (Option<f64>, Option<f64>, Option<f64>, Option<String>);

/// The figures and mark each day of the fortnight reads.
fn read_days(engine: &PersistentEngine) -> Vec<DayReading> {
    use crate::persistence::wellness::pooled::wellness_days;

    wellness_days(&engine.db, &day(0), &day(13))
        .unwrap()
        .into_iter()
        .map(|d| (d.ctl, d.atl, d.ramp_rate, d.source))
        .collect()
}

/// The training load and the origin of the figures of each ride in `ids`.
fn read_rides(engine: &PersistentEngine, ids: &[&str]) -> Vec<(Option<f64>, Option<Origin>)> {
    ids.iter()
        .map(|id| {
            let load = engine
                .db
                .query_row(
                    "SELECT training_load FROM activity_metrics WHERE activity_id = ?1",
                    params![id],
                    |row| row.get(0),
                )
                .unwrap();
            let origin = crate::persistence::ride_parts::origin_of(
                &engine.db,
                id,
                crate::persistence::ride_parts::Part::Figures,
            )
            .unwrap();
            (load, origin)
        })
        .collect()
}

/// Scenario: intervals.icu serves a fortnight at fitness 50 and fatigue 40 and
/// holds two rides it scored, at a load of 100 on day 7 and 60 on day 10, each
/// with its streams and a body carrying its load. A ride Veloq scored at 40 on
/// day 5 is an import intervals.icu does not hold. The athlete removes the
/// intervals.icu source, then the scorer's backfill page and the day roll run,
/// then the source is connected again under the same account.
///
/// Expected behaviour: the removal deletes no ride or day, so the three rides
/// keep their loads and their figures' origin; no ride is owed a score, so the
/// backfill page finds nothing and the roll rolls nothing; the fourteen days
/// read as they did before the removal, the days from the import marked as
/// holding Veloq's share; reconnecting reads the same again.
#[test]
fn removing_intervals_leaves_every_served_ride_figure_and_fitness_day_as_it_was() {
    use crate::persistence::fitness::curves_local::settle_day;
    use crate::persistence::library_sources::FfiSourceKind;
    use std::collections::HashSet;

    let mut engine = engine();
    crate::persistence::library_sources::add(
        &engine.db,
        FfiSourceKind::Intervals,
        None,
        Some("a1"),
        10,
    )
    .unwrap();
    served_days(&engine, 14);
    scored(
        &engine,
        "src-watch",
        None,
        "veloq",
        FIRST_DAY_AT + 5 * DAY,
        40.0,
    );
    served_ride(&engine, "i7", FIRST_DAY_AT + 7 * DAY, 100.0);
    served_ride(&engine, "i8", FIRST_DAY_AT + 10 * DAY, 60.0);
    let rides = ["i7", "i8", "src-watch"];
    let kept_rides = vec![
        (Some(100.0), Some(Origin::INTERVALS)),
        (Some(60.0), Some(Origin::INTERVALS)),
        (Some(40.0), Some(Origin::Veloq)),
    ];
    let before = read_days(&engine);
    assert_eq!(read_rides(&engine, &rides), kept_rides);
    assert_eq!(before[5].3.as_deref(), Some("intervals+veloq"));
    assert_eq!(
        crate::persistence::fitness::ride_metrics::owed_count(&engine.db).unwrap(),
        0
    );

    let removal = crate::persistence::library_sources::remove_source(
        &engine.db,
        FfiSourceKind::Intervals,
        20,
    )
    .unwrap();
    assert!(removal.removed);

    assert_eq!(
        crate::persistence::fitness::ride_metrics::owed_count(&engine.db).unwrap(),
        0,
        "no ride intervals.icu served is owed a score once the source is removed"
    );
    let mut attempted = HashSet::new();
    assert_eq!(
        engine
            .backfill_ride_metrics_page(&mut attempted, 25)
            .unwrap(),
        0
    );
    refresh(&engine.db, &day(13)).unwrap();
    assert!(!settle_day(&engine.db, FIRST_DAY_AT + 13 * DAY).unwrap());

    assert_eq!(read_rides(&engine, &rides), kept_rides);
    assert_eq!(read_days(&engine), before);
    assert_eq!(before[5].3.as_deref(), Some("intervals+veloq"));
    let held: i64 = engine
        .db
        .query_row("SELECT COUNT(*) FROM wellness_intervals", [], |row| {
            row.get(0)
        })
        .unwrap();
    assert_eq!(held, 14);

    crate::persistence::library_sources::add(
        &engine.db,
        FfiSourceKind::Intervals,
        None,
        Some("a1"),
        30,
    )
    .unwrap();

    assert_eq!(
        crate::persistence::fitness::ride_metrics::owed_count(&engine.db).unwrap(),
        0
    );
    assert_eq!(read_rides(&engine, &rides), kept_rides);
    assert_eq!(read_days(&engine), before);
}

// ============================================================================
// Days no source serves, folded from the figure before them
// ============================================================================

/// Days `from` to `to` as intervals.icu serves them, at one fitness and fatigue.
fn serve(engine: &PersistentEngine, from: i64, to: i64, ctl: f64, atl: f64) {
    for n in from..=to {
        served(engine, &day(n), Some((ctl, atl, 0.0)), None);
    }
}

/// The library's intervals.icu source, connected: one ride it names.
fn connect_intervals(engine: &PersistentEngine) {
    crate::persistence::ride_sources::hold_for_test(&engine.db, "i-held", "i-held");
}

fn remove_intervals(engine: &PersistentEngine) {
    connect_intervals(engine);
    crate::persistence::library_sources::remove_source(
        &engine.db,
        crate::persistence::library_sources::FfiSourceKind::Intervals,
        200,
    )
    .unwrap();
}

fn computed_has_load(engine: &PersistentEngine, date: &str) -> bool {
    engine
        .db
        .query_row(
            "SELECT ctl IS NOT NULL FROM wellness_computed WHERE date = ?1",
            params![date],
            |r| r.get(0),
        )
        .unwrap_or(false)
}

/// Scenario: intervals.icu was removed; it served days 0 to 3 at fitness 40
/// and fatigue 30, and no ride follows.
///
/// Expected behaviour: day 4 decays the day-3 figures by one day, marked
/// Veloq's, and the served days keep the server's values.
#[test]
fn days_after_the_last_served_day_fold_from_its_figures_when_intervals_is_removed() {
    let engine = engine();
    ride(&engine, "src-a", "Ride", FIRST_DAY_AT, 0.0);
    serve(&engine, 0, 3, 40.0, 30.0);
    remove_intervals(&engine);

    refresh(&engine.db, &day(5)).unwrap();

    let held = row(&engine, &day(4)).expect("a folded day");
    near(held.ctl, 40.0 * kept(42.0, 1));
    near(held.atl, 30.0 * kept(7.0, 1));
    assert_eq!(held.source.as_deref(), Some("veloq"));
    near(row(&engine, &day(5)).unwrap().ctl, 40.0 * kept(42.0, 2));
    near(row(&engine, &day(3)).unwrap().ctl, 40.0);
    assert_eq!(row(&engine, &day(3)).unwrap().source, None);
}

/// Expected behaviour: a ride on day 5 enters the fold over the day-4 figures,
/// and the second call writes no day.
#[test]
fn an_imported_ride_after_the_served_days_enters_the_fold_over_the_carried_figures() {
    let engine = engine();
    ride(&engine, "src-a", "Ride", FIRST_DAY_AT, 0.0);
    ride(&engine, "src-b", "Ride", FIRST_DAY_AT + 5 * DAY, 100.0);
    serve(&engine, 0, 3, 40.0, 30.0);
    remove_intervals(&engine);

    refresh(&engine.db, &day(6)).unwrap();

    let day4 = 40.0 * kept(42.0, 1);
    near(
        row(&engine, &day(5)).unwrap().ctl,
        day4 + (100.0 - day4) * weight(42.0),
    );
    near(row(&engine, &day(3)).unwrap().ctl, 40.0);
    assert_eq!(refresh(&engine.db, &day(6)).unwrap(), 0);
}

/// Scenario: intervals.icu is connected, an unserved ride was on day 1, and
/// the server's last day is 3.
///
/// Expected behaviour: the seed on day 3 is the server's figure plus the
/// ride's share, and day 4 continues from that sum.
#[test]
fn a_run_is_seeded_from_the_served_figure_plus_the_unserved_share() {
    let engine = engine();
    connect_intervals(&engine);
    scored(&engine, "src-a", None, "veloq", FIRST_DAY_AT + DAY, 100.0);
    serve(&engine, 0, 3, 40.0, 30.0);

    refresh(&engine.db, &day(5)).unwrap();

    let seed = 40.0 + 100.0 * weight(42.0) * kept(42.0, 2);
    near(row(&engine, &day(4)).unwrap().ctl, seed * kept(42.0, 1));
    let atl_seed = 30.0 + 100.0 * weight(7.0) * kept(7.0, 2);
    near(row(&engine, &day(4)).unwrap().atl, atl_seed * kept(7.0, 1));
}

/// Scenario: day 4 was folded; a synced page then serves it at 45 and 35,
/// beside a ride on day 5.
///
/// Expected behaviour: day 4 reads the server's figure and its computed row
/// holds no load; day 5 is folded again from the new day 4.
#[test]
fn a_day_the_server_then_serves_loses_its_fold_and_the_next_day_is_refolded() {
    let engine = engine();
    connect_intervals(&engine);
    ride(&engine, "src-a", "Ride", FIRST_DAY_AT + 5 * DAY, 100.0);
    serve(&engine, 0, 3, 40.0, 30.0);
    refresh(&engine.db, &day(6)).unwrap();
    assert!(computed_has_load(&engine, &day(4)));

    served(&engine, &day(4), Some((45.0, 35.0, 0.0)), None);
    refresh(&engine.db, &day(6)).unwrap();

    near(row(&engine, &day(4)).unwrap().ctl, 45.0);
    assert_eq!(row(&engine, &day(4)).unwrap().source, None);
    assert!(!computed_has_load(&engine, &day(4)));
    near(
        row(&engine, &day(5)).unwrap().ctl,
        45.0 + (100.0 - 45.0) * weight(42.0),
    );
}

/// Scenario: the first served day is 12 and a ride was on day 2.
///
/// Expected behaviour: days 2 to 11 read the fold from nothing, and day 12
/// reads the server's figure plus the same ride's share.
#[test]
fn days_before_the_first_served_day_fold_from_nothing() {
    use crate::persistence::wellness::pooled::wellness_days;
    let engine = engine();
    connect_intervals(&engine);
    scored(
        &engine,
        "src-a",
        None,
        "veloq",
        FIRST_DAY_AT + 2 * DAY,
        100.0,
    );
    serve(&engine, 12, 13, 50.0, 40.0);

    refresh(&engine.db, &day(13)).unwrap();

    near(row(&engine, &day(2)).unwrap().ctl, 100.0 * weight(42.0));
    near(
        row(&engine, &day(11)).unwrap().ctl,
        100.0 * weight(42.0) * kept(42.0, 9),
    );
    let days = wellness_days(&engine.db, &day(12), &day(12)).unwrap();
    near(days[0].ctl, 50.0 + 100.0 * weight(42.0) * kept(42.0, 10));
}

/// Expected behaviour: the athlete's own time constants apply to an unserved
/// day once intervals.icu is removed, from the day they are dated.
#[test]
fn the_athletes_time_constants_apply_to_the_folded_days_after_removal() {
    use crate::persistence::fitness::sport_settings::{ThresholdField, set_threshold_override};
    let engine = engine();
    ride(&engine, "src-a", "Ride", FIRST_DAY_AT, 0.0);
    serve(&engine, 0, 3, 40.0, 30.0);
    remove_intervals(&engine);
    let from = chrono::NaiveDate::parse_from_str(&day(0), "%Y-%m-%d").unwrap();
    set_threshold_override(
        &engine.db,
        "Ride",
        ThresholdField::FitnessDays,
        Some(20.0),
        Some(from),
    )
    .unwrap();

    refresh(&engine.db, &day(4)).unwrap();

    near(row(&engine, &day(4)).unwrap().ctl, 40.0 * kept(20.0, 1));
}

mod fold {
    use super::super::*;
    use crate::persistence::screens::FitnessDaysModel;

    fn d(n: i64) -> NaiveDate {
        NaiveDate::from_ymd_opt(2023, 11, 14).unwrap() + Duration::days(n)
    }

    fn loads(entries: &[(i64, f64, f64)]) -> HashMap<NaiveDate, Load> {
        entries
            .iter()
            .map(|&(n, all, fitness)| (d(n), Load { all, fitness }))
            .collect()
    }

    fn defaults() -> FitnessDaysModel {
        FitnessDaysModel::from_events("")
    }

    #[test]
    fn the_ramp_rate_is_the_change_in_fitness_over_the_week() {
        let out = series(&loads(&[(0, 100.0, 100.0)]), d(0), d(9), &defaults());
        let fitness = |n: usize| out[n].1.fitness;
        assert!((out[9].1.ramp_rate - (fitness(9) - fitness(2))).abs() < 1e-9);
        assert!((out[0].1.ramp_rate - fitness(0)).abs() < 1e-9);
    }

    #[test]
    fn weight_training_adds_fatigue_and_no_fitness() {
        let out = series(&loads(&[(0, 100.0, 0.0)]), d(0), d(0), &defaults());
        assert_eq!(out[0].1.fitness, 0.0);
        assert!((out[0].1.fatigue - 100.0 * smoothing_weight(7)).abs() < 1e-9);
    }

    #[test]
    fn the_time_constants_in_effect_on_a_day_apply_from_its_date() {
        let events = format!(
            "[{{\"category\":\"FITNESS_DAYS\",\"start_date_local\":\"{}T00:00:00\",\"ctl_days\":30,\"atl_days\":5}}]",
            d(1)
        );
        let out = series(
            &loads(&[(0, 100.0, 100.0), (1, 100.0, 100.0)]),
            d(0),
            d(1),
            &FitnessDaysModel::from_events(&events),
        );
        let day0_fitness = 100.0 * smoothing_weight(42);
        assert!((out[0].1.fitness - day0_fitness).abs() < 1e-9);
        let day1_fitness = day0_fitness + (100.0 - day0_fitness) * smoothing_weight(30);
        assert!((out[1].1.fitness - day1_fitness).abs() < 1e-9);
    }

    #[test]
    fn a_served_day_shows_the_servers_figure_plus_the_share_and_seeds_the_days_after() {
        let served: HashMap<NaiveDate, wellness_store::ServedLoad> =
            HashMap::from([(d(0), (Some(50.0), Some(60.0)))]);
        let out = fold_around_served(&HashMap::new(), &served, None, d(0), d(1), &defaults());
        assert!(out[0].2);
        assert_eq!((out[0].1.fitness, out[0].1.fatigue), (50.0, 60.0));
        assert!(!out[1].2);
        let decayed = 50.0 - 50.0 * smoothing_weight(42);
        assert!((out[1].1.fitness - decayed).abs() < 1e-9);
    }

    #[test]
    fn a_run_before_the_first_served_day_starts_from_nothing() {
        let out = fold_around_served(
            &loads(&[(0, 100.0, 100.0)]),
            &HashMap::new(),
            None,
            d(0),
            d(0),
            &defaults(),
        );
        assert!((out[0].1.fitness - 100.0 * smoothing_weight(42)).abs() < 1e-9);
    }

    #[test]
    fn the_ramp_rate_of_a_folded_day_reads_the_shown_fitness_a_week_before() {
        let served: HashMap<NaiveDate, wellness_store::ServedLoad> =
            HashMap::from([(d(0), (Some(50.0), Some(0.0)))]);
        let out = fold_around_served(&HashMap::new(), &served, None, d(0), d(7), &defaults());
        assert!((out[7].1.ramp_rate - (out[7].1.fitness - 50.0)).abs() < 1e-9);
    }
}

const FAR_FUTURE_AT: i64 = 253_402_214_400 - DAY;
const YEAR_ONE_AT: i64 = -62_135_596_800;

fn computed_days(engine: &PersistentEngine) -> i64 {
    engine
        .db
        .query_row("SELECT COUNT(*) FROM wellness_computed", [], |r| r.get(0))
        .unwrap()
}

#[test]
fn a_load_dated_far_in_the_future_writes_no_day_past_today() {
    let engine = engine();
    ride(&engine, "src-a", "Ride", FIRST_DAY_AT, 100.0);
    ride(&engine, "src-far", "Ride", FAR_FUTURE_AT, 100.0);

    refresh(&engine.db, &day(5)).unwrap();

    assert_eq!(computed_days(&engine), 6, "days 0 through 5 only");
    assert!(row(&engine, &day(6)).is_none());
}

#[test]
fn a_load_dated_in_year_one_does_not_pull_the_series_back_to_it() {
    let engine = engine();
    ride(&engine, "src-a", "Ride", FIRST_DAY_AT, 100.0);
    ride(&engine, "src-early", "Ride", YEAR_ONE_AT, 100.0);

    refresh(&engine.db, &day(5)).unwrap();

    assert_eq!(computed_days(&engine), 6);
}

#[test]
fn computed_days_left_past_today_are_removed_by_the_next_refresh() {
    let engine = engine();
    ride(&engine, "src-a", "Ride", FIRST_DAY_AT, 100.0);
    refresh(&engine.db, &day(5)).unwrap();
    crate::persistence::wellness_store::write_computed_days(
        &engine.db,
        &[(
            day(40),
            crate::persistence::wellness_store::Computed::Load {
                ctl: 1.0,
                atl: 1.0,
                ramp_rate: 0.0,
            },
        )],
    )
    .unwrap();
    assert!(row(&engine, &day(40)).is_some());

    refresh(&engine.db, &day(5)).unwrap();

    assert!(row(&engine, &day(40)).is_none());
    assert_eq!(computed_days(&engine), 6);
}
