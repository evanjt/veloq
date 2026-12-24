//! Form is shown as rounded fitness minus rounded fatigue, the way intervals.icu
//! prints it. The summary card's supporting row read it that way from
//! `wellness_summary`, while its hero sub-line and the widget read the last
//! sparkline point, which rounded the difference. A half-unit day then put two
//! answers on one card.
//!
//! Run: `cargo test --test wellness -p veloqrs -- form_rounding::`

use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::persistence::wellness::WellnessRow;

const TODAY: &str = "2026-09-10";

fn row(date: &str, ctl: f64, atl: f64) -> WellnessRow {
    WellnessRow {
        date: date.to_string(),
        ctl: Some(ctl),
        atl: Some(atl),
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

fn forms(ctl: f64, atl: f64) -> (i32, f64) {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("wellness.db").to_str().unwrap()).expect("engine");
    engine
        .upsert_wellness(&[row("2026-09-09", 30.0, 30.0), row(TODAY, ctl, atl)])
        .expect("seed");
    let sparkline = engine
        .get_wellness_sparklines_to(7, TODAY)
        .expect("read")
        .expect("rows");
    let summary = engine.wellness_summary();
    (
        *sparkline.form.last().unwrap(),
        summary.form.expect("summary form"),
    )
}

#[test]
fn a_half_unit_day_or_a_whole_load_has_one_form() {
    // (label, fitness, fatigue, expected summary, expected sparkline).
    // 51 - 40 = 11, where the unrounded difference 10.1 rounds to 10.
    let cases = [
        (
            "a_positive_half_unit_day_has_one_form",
            50.5,
            40.4,
            11.0,
            11,
        ),
        ("whole_loads_agree_either_way", 50.0, 40.0, 10.0, 10),
    ];
    for (label, fitness, fatigue, summary_form, sparkline_form) in cases {
        let (sparkline, summary) = forms(fitness, fatigue);
        assert_eq!(summary, summary_form, "{label}");
        assert_eq!(sparkline, sparkline_form, "{label}");
    }
}

#[test]
fn a_negative_half_unit_day_has_one_form() {
    // 45 - 51 = -6, where the unrounded difference -5.2 rounds to -5.
    let (sparkline, summary) = forms(45.4, 50.6);
    assert_eq!(summary, -6.0);
    assert_eq!(sparkline, -6);
}

#[test]
fn every_sparkline_form_is_its_own_rounded_fitness_minus_fatigue() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("wellness.db").to_str().unwrap()).expect("engine");
    engine
        .upsert_wellness(&[
            row("2026-09-07", 50.5, 40.4),
            row("2026-09-08", 45.4, 50.6),
            row("2026-09-10", 60.5, 60.4),
        ])
        .expect("seed");
    let sp = engine
        .get_wellness_sparklines_to(7, TODAY)
        .expect("read")
        .expect("rows");
    for i in 0..sp.form.len() {
        assert_eq!(sp.form[i], sp.fitness[i] - sp.fatigue[i], "day {i}");
    }
}

/// Scenario: fitness drawn from whole numbers steps between them, which on a
/// plot ten points tall reads as a staircase.
///
/// Expected behaviour: the lines keep one decimal and the plot's limits are
/// taken from them, while the printed values and the change still come from
/// the rounded ones, so the number beside the plot agrees with it.
#[test]
fn the_drawn_line_keeps_a_decimal_while_the_numbers_stay_whole() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("wellness.db").to_str().unwrap()).expect("engine");
    engine
        .upsert_wellness(&[
            row("2026-09-08", 61.44, 40.0),
            row("2026-09-09", 62.06, 41.25),
            row(TODAY, 62.9, 39.5),
        ])
        .expect("seed");
    let lines = engine
        .get_wellness_sparklines_to(7, TODAY)
        .expect("read")
        .expect("rows");

    assert_eq!(lines.fitness_line, vec![61.4, 62.1, 62.9]);
    assert_eq!(lines.fatigue_line, vec![40.0, 41.3, 39.5]);
    assert_eq!(lines.fitness, vec![61, 62, 63]);
    assert_eq!(
        lines.fitness_delta,
        Some(2),
        "the change is of the printed values"
    );
    let fitness = lines.fitness_scale.expect("a fitness scale");
    assert_eq!((fitness.low, fitness.high, fitness.mid), (57, 67, Some(62)));
    let fatigue = lines.fatigue_scale.expect("a fatigue scale");
    assert_eq!((fatigue.low, fatigue.high), (36, 46));
    assert!(lines.hrv_scale.is_none(), "no HRV reading has no HRV scale");
}
