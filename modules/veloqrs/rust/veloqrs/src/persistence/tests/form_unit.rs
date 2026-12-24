//! Scenario: an athlete reads form either as absolute TSB or as a share of
//! fitness, and a page that draws form, its zone bands and today's reading
//! takes the number and the unit from the read rather than working them out.
//!
//! Expected behaviour: every form the engine sends is in the athlete's unit,
//! a day that cannot be read in that unit carries none, and the zone edges
//! come with it.

use crate::form::{FORM_ZONE_EDGES, form_in_unit};
use crate::persistence::PersistentEngine;
use crate::persistence::wellness::{WellnessRow, pooled};

fn day(date: &str, ctl: Option<f64>, atl: Option<f64>) -> WellnessRow {
    WellnessRow {
        date: date.into(),
        ctl,
        atl,
        ramp_rate: None,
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
        raw: None,
    }
}

fn engine_with(profile: Option<&str>) -> PersistentEngine {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .upsert_wellness(&[
            day("2026-03-01", Some(50.4), Some(39.6)),
            day("2026-03-02", Some(0.0), Some(10.0)),
            day("2026-03-03", None, Some(10.0)),
            day("2026-03-04", Some(80.0), None),
        ])
        .unwrap();
    if let Some(profile) = profile {
        engine.set_athlete_profile(profile).unwrap();
    }
    engine
}

#[test]
fn absolute_form_is_rounded_fitness_less_rounded_fatigue() {
    assert_eq!(form_in_unit(Some(50.4), Some(39.6), false), Some(10.0));
    assert_eq!(form_in_unit(Some(30.0), Some(55.0), false), Some(-25.0));
}

#[test]
fn percent_form_is_the_difference_over_rounded_fitness() {
    assert_eq!(form_in_unit(Some(50.4), Some(39.6), true), Some(20.0));
    assert_eq!(form_in_unit(Some(80.0), Some(100.0), true), Some(-25.0));
}

#[test]
fn a_day_missing_a_load_or_with_no_fitness_has_no_form_in_percent() {
    assert_eq!(form_in_unit(None, Some(10.0), false), None);
    assert_eq!(form_in_unit(Some(80.0), None, false), None);
    assert_eq!(form_in_unit(Some(0.0), Some(10.0), true), None);
    assert_eq!(form_in_unit(Some(0.4), Some(10.0), true), None);
    assert_eq!(form_in_unit(Some(0.0), Some(10.0), false), Some(-10.0));
}

#[test]
fn the_zone_edges_are_the_intervals_boundaries_lowest_first() {
    assert_eq!(FORM_ZONE_EDGES, [-30.0, -10.0, 5.0, 25.0]);
}

#[test]
fn the_wellness_read_carries_form_per_day_in_the_athletes_percent_unit() {
    let engine = engine_with(Some(r#"{"id":"i1","icu_form_as_percent":true}"#));

    let read = pooled::days_with_coverage(&engine.db, "2026-03-01", "2026-03-04").unwrap();

    assert!(read.form_as_percent);
    assert_eq!(read.form, vec![Some(20.0), None, None, None]);
    assert_eq!(read.form_zone_edges, FORM_ZONE_EDGES.to_vec());
    assert_eq!(read.form.len(), read.days.len());
}

#[test]
fn the_wellness_read_carries_each_days_zone_and_text_beside_its_form() {
    let percent = engine_with(Some(r#"{"id":"i1","icu_form_as_percent":true}"#));
    let read = pooled::days_with_coverage(&percent.db, "2026-03-01", "2026-03-04").unwrap();
    assert_eq!(
        read.form_zone,
        vec![Some("fresh".to_string()), None, None, None]
    );
    assert_eq!(
        read.form_text,
        vec![Some("+20%".to_string()), None, None, None]
    );
    // The absolute reading stays on offer for a row that prints TSB beside the percentage.
    assert_eq!(
        read.tsb_text,
        vec![Some("+10".to_string()), Some("-10".to_string()), None, None]
    );

    let absolute = engine_with(None);
    let read = pooled::days_with_coverage(&absolute.db, "2026-03-01", "2026-03-04").unwrap();
    assert_eq!(
        read.form_zone,
        vec![
            Some("fresh".to_string()),
            Some("greyZone".to_string()),
            None,
            None
        ]
    );
    assert_eq!(
        read.form_text,
        vec![Some("+10".to_string()), Some("-10".to_string()), None, None]
    );
}

#[test]
fn the_wellness_read_prints_each_days_fitness_and_fatigue_as_form_rounds_them() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .upsert_wellness(&[
            day("2026-03-01", Some(42.5), Some(12.49)),
            day("2026-03-02", Some(0.0), Some(0.2)),
            day("2026-03-03", None, Some(1234.6)),
            day("2026-03-04", Some(80.0), None),
        ])
        .unwrap();

    let read = pooled::days_with_coverage(&engine.db, "2026-03-01", "2026-03-04").unwrap();

    let text = |s: &str| Some(s.to_string());
    assert_eq!(
        read.fitness_text,
        vec![text("43"), text("0"), None, text("80")]
    );
    assert_eq!(
        read.fatigue_text,
        vec![text("12"), text("0"), text("1235"), None]
    );
    // The printed loads are the ones form is the difference of.
    assert_eq!(read.form_text[0], text("+31"));
}

#[test]
fn the_summary_zones_and_prints_its_form_on_the_athletes_denominator() {
    // Fitness 80, fatigue 100: form -20, a quarter of fitness below it.
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .upsert_wellness(&[
            day("2026-03-01", Some(60.0), Some(70.0)),
            day("2026-03-02", Some(80.4), Some(100.2)),
        ])
        .unwrap();

    let absolute = pooled::summary(&engine.db);
    assert_eq!(absolute.form_zone.as_deref(), Some("optimal"));
    assert_eq!(absolute.form_text.as_deref(), Some("-20"));
    assert_eq!(absolute.form_previous_text.as_deref(), Some("-10"));

    engine
        .set_athlete_profile(r#"{"id":"i1","icu_form_as_percent":true}"#)
        .unwrap();
    let percent = pooled::summary(&engine.db);
    assert_eq!(percent.form_zone.as_deref(), Some("optimal"));
    assert_eq!(percent.form_text.as_deref(), Some("-25%"));
    assert_eq!(percent.form_previous_text.as_deref(), Some("-17%"));
}

#[test]
fn the_sparklines_zone_and_print_each_day_against_its_own_fitness() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .upsert_wellness(&[
            day("2026-03-01", Some(30.0), Some(50.0)),
            day("2026-03-02", Some(150.0), Some(170.0)),
        ])
        .unwrap();
    engine
        .set_athlete_profile(r#"{"id":"i1","icu_form_as_percent":true}"#)
        .unwrap();

    let sp = pooled::sparklines_to(&engine.db, 7, "2026-03-02")
        .unwrap()
        .unwrap();

    // Both days print -20 absolute, but 30 is two thirds below fitness and 150 an eighth.
    assert_eq!(sp.form, vec![-20, -20]);
    assert_eq!(
        sp.form_zone,
        vec![Some("highRisk".to_string()), Some("optimal".to_string())]
    );
    assert_eq!(
        sp.form_text,
        vec![Some("-67%".to_string()), Some("-13%".to_string())]
    );
}

#[test]
fn the_wellness_read_carries_absolute_form_when_the_athlete_reads_it_so() {
    for profile in [Some(r#"{"id":"i1","icu_form_as_percent":false}"#), None] {
        let engine = engine_with(profile);

        let read = pooled::days_with_coverage(&engine.db, "2026-03-01", "2026-03-04").unwrap();

        assert!(!read.form_as_percent);
        assert_eq!(read.form, vec![Some(10.0), Some(-10.0), None, None]);
    }
}

/// Scenario: the newest day holds a resting heart rate, or one load, because
/// the phone wrote the day before fitness synced, and the days before it hold
/// both loads.
///
/// Expected behaviour: one reading answers for fitness, fatigue and form on
/// the card, the widget and the end of the sparkline: the
/// newest day holding both, dated as such. The newest day still speaks for the
/// figures it does hold, and no load is read as zero.
#[test]
fn a_newest_day_missing_a_load_reads_the_newest_day_with_both() {
    for (ctl, atl) in [(None, None), (Some(70.0), None), (None, Some(30.0))] {
        let mut engine = PersistentEngine::in_memory().unwrap();
        engine
            .upsert_wellness(&[
                day("2026-03-01", Some(60.0), Some(52.0)),
                day("2026-03-02", Some(62.0), Some(55.0)),
                WellnessRow {
                    resting_hr: Some(48.0),
                    ..day("2026-03-03", ctl, atl)
                },
            ])
            .unwrap();

        let widget = pooled::widget_summary(&engine.db);
        assert_eq!(
            (widget.fitness, widget.fatigue, widget.form),
            (Some(62.0), Some(55.0), Some(7.0))
        );
        assert_eq!(
            (widget.fitness_previous, widget.form_previous),
            (Some(60.0), Some(8.0))
        );
        assert_eq!(
            widget.load_previous_date,
            Some(super::date_epoch("2026-03-01"))
        );
        assert_eq!(widget.rhr, Some(48.0));

        let summary = pooled::summary(&engine.db);
        assert_eq!(summary.fitness, Some(62.0));
        assert_eq!(summary.form, Some(7.0));
        assert_eq!(summary.form_text.as_deref(), Some("+7"));

        let lines = pooled::sparklines_to(&engine.db, 7, "2026-03-03")
            .unwrap()
            .unwrap();
        assert_eq!(lines.fitness, vec![60, 62, 62]);
        assert_eq!(lines.fatigue, vec![52, 55, 55]);
        assert_eq!(lines.form, vec![8, 7, 7]);
    }
}

/// Scenario: no day in the library holds both loads, as every day of a library
/// with no load from any source, or with only one, does.
///
/// Expected behaviour: there is no form reading, rather than one of zero
/// fitness and zero fatigue.
#[test]
fn a_library_with_no_day_holding_both_loads_is_no_reading() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .upsert_wellness(&[
            day("2026-03-01", Some(50.4), None),
            WellnessRow {
                hrv: Some(55.0),
                ..day("2026-03-05", None, Some(20.0))
            },
        ])
        .unwrap();

    let widget = pooled::widget_summary(&engine.db);
    assert_eq!(
        (widget.fitness, widget.fatigue, widget.form),
        (None, None, None)
    );
    assert_eq!(widget.hrv, Some(55.0));
}
