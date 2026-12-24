//! The HRV trend is read over a window ending today, so a stale library
//! answers no verdict. The insights bundle says so, with the date of the
//! newest day holding an HRV reading, so the panel can date the gap. A day
//! a sync wrote with no HRV does not count as the day HRV was served.
//!
//! Run: `cargo test --test wellness -p veloqrs -- hrv_withheld::`

use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::persistence::wellness::WellnessRow;

fn engine(dir: &TempDir) -> PersistentEngine {
    PersistentEngine::new(dir.path().join("wellness.db").to_str().unwrap()).expect("engine")
}

fn row(date: &str, hrv: f64) -> WellnessRow {
    WellnessRow {
        date: date.to_string(),
        ctl: Some(40.0),
        atl: Some(10.0),
        ramp_rate: None,
        hrv: Some(hrv),
        resting_hr: Some(50.0),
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

/// A day a sync wrote with its loads and no vitals.
fn load_only(date: &str) -> WellnessRow {
    WellnessRow {
        date: date.to_string(),
        ctl: Some(40.0),
        atl: Some(10.0),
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

fn seed(engine: &mut PersistentEngine, dates: &[&str]) {
    let rows: Vec<WellnessRow> = dates.iter().map(|d| row(d, 50.0)).collect();
    engine.upsert_wellness(&rows).expect("seed");
}

#[test]
fn a_window_emptied_by_time_names_the_newest_hrv_day() {
    let dir = TempDir::new().unwrap();
    let mut engine = engine(&dir);
    seed(
        &mut engine,
        &[
            "2026-08-31",
            "2026-09-01",
            "2026-09-02",
            "2026-09-03",
            "2026-09-04",
        ],
    );

    let since = engine.hrv_withheld_since_to(7, "2026-09-14").expect("read");

    assert_eq!(since.as_deref(), Some("2026-09-04"));
}

/// Scenario: HRV served through ten days before today, then today's sync
/// answered the loads and no vitals.
///
/// Expected behaviour: the gap is still dated from the last day HRV was
/// served, not from today's row, so the panel names the gap after a sync.
#[test]
fn a_sync_of_today_without_hrv_still_names_the_last_day_hrv_was_served() {
    let dir = TempDir::new().unwrap();
    let mut engine = engine(&dir);
    seed(
        &mut engine,
        &[
            "2026-08-31",
            "2026-09-01",
            "2026-09-02",
            "2026-09-03",
            "2026-09-04",
        ],
    );
    engine
        .upsert_wellness(&[load_only("2026-09-14")])
        .expect("store today");

    let since = engine.hrv_withheld_since_to(7, "2026-09-14").expect("read");

    assert_eq!(since.as_deref(), Some("2026-09-04"));
}

/// The window's oldest day is inside it, so HRV served there is no gap, even
/// when today's row carries none.
#[test]
fn hrv_served_on_the_windows_oldest_day_is_no_gap() {
    let dir = TempDir::new().unwrap();
    let mut engine = engine(&dir);
    seed(&mut engine, &["2026-09-08"]);
    engine
        .upsert_wellness(&[load_only("2026-09-14")])
        .expect("store today");

    let since = engine.hrv_withheld_since_to(7, "2026-09-14").expect("read");

    assert_eq!(since, None);
}
