//! Scenario: an athlete's wellness days, from intervals.icu and from every
//! upstream source, their profile and the weight and resting heart rate they
//! set by hand are sealed into the wellness object and restored on a fresh
//! install with no network.
//!
//! Expected behaviour: every source row, the profile and the hand-set figures
//! come back bit for bit, a float by its bits, a NULL apart from an empty
//! string, and each day resolves to the same shown row; with the scope off
//! nothing is staged; an unchanged library stages nothing on its next run.

use std::collections::BTreeMap;

use rusqlite::Connection;
use rusqlite::types::ValueRef;

use super::super::tests::{Counter, cheap_sealing};
use super::*;
use crate::persistence::PersistentEngine;
use crate::persistence::fitness::sport_settings::{ThresholdField, set_threshold_override};
use crate::persistence::seal::pack::wellness_name;
use crate::persistence::wellness::WellnessRow;
use crate::persistence::wellness_resolve::Source;
use crate::persistence::wellness_store::{UpstreamDay, write_intervals_days, write_upstream_days};

fn never() -> Option<String> {
    None
}

/// The ISO date `n` days after 2025-01-01.
fn day(n: i64) -> String {
    (chrono::NaiveDate::from_ymd_opt(2025, 1, 1).unwrap() + chrono::Duration::days(n)).to_string()
}

/// A year of intervals.icu days, one holding nothing but its date and one with
/// an empty body, every upstream source on a served day with its own HRV
/// method, a hand-set weight and resting heart rate, and the athlete profile.
fn filled() -> PersistentEngine {
    let engine = PersistentEngine::in_memory().expect("in-memory engine");
    let mut served: Vec<WellnessRow> = (0..365)
        .map(|n| WellnessRow {
            date: day(n),
            ctl: Some(40.0 + n as f64 / 7.0),
            atl: Some(52.5),
            ramp_rate: Some(-0.1),
            hrv: Some(61.0 + 1.0 / 3.0),
            resting_hr: Some(48.0),
            weight: Some(61.5),
            sleep_secs: Some(crate::WholeNumber(26_100 + n)),
            sleep_score: Some(81.0),
            soreness: Some(2),
            fatigue: None,
            stress: None,
            mood: Some(4),
            motivation: Some(4),
            raw: Some(format!(r#"{{"id":"{}","ctl":40.25}}"#, day(n))),
        })
        .collect();
    served[10] = WellnessRow {
        date: day(10),
        ctl: None,
        atl: None,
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
    };
    served[11].raw = Some(String::new());
    write_intervals_days(&engine.db, &served).unwrap();
    for (source, method, n) in [
        (Source::GARMIN, None, 20),
        (Source::APPLE_HEALTH, Some("sdnn"), 20),
        (Source::HEALTH_CONNECT, Some("rmssd"), 21),
        (Source::FILES, Some("rmssd"), 22),
    ] {
        write_upstream_days(
            &engine.db,
            source,
            &[
                UpstreamDay {
                    date: day(n),
                    hrv: Some(58.123_456_789),
                    hrv_method: method.map(str::to_string),
                    resting_hr: Some(47.0),
                    weight: Some(60.25),
                    sleep_secs: Some(27_000),
                    sleep_score: None,
                    steps: Some(11_234.0),
                    vo2max: Some(51.5),
                    body_fat: Some(0.1),
                    raw: Some(r#"{"dailySummary":{"stress":{"avgStressLevel":30}}}"#.to_string()),
                },
                UpstreamDay {
                    date: day(400),
                    ..UpstreamDay::default()
                },
            ],
        )
        .unwrap();
    }
    engine
        .set_athlete_profile(r#"{"id":"i-athlete","name":"Test Rider","weight":61.5}"#)
        .unwrap();
    for (field, value) in [
        (ThresholdField::WeightKg, 62.5),
        (ThresholdField::RestingHr, 46.5),
    ] {
        set_threshold_override(&engine.db, "Ride", field, Some(value), None).unwrap();
    }
    engine
}

/// Every row of a table as typed text, in a stable order.
fn dump(db: &Connection, table: &str, condition: &str) -> Vec<Vec<String>> {
    let mut statement = db
        .prepare(&format!("SELECT * FROM {table} WHERE {condition}"))
        .unwrap();
    let width = statement.column_count();
    let mut rows: Vec<Vec<String>> = statement
        .query_map([], |row| {
            (0..width)
                .map(|i| {
                    Ok(match row.get_ref(i)? {
                        ValueRef::Null => "null".to_string(),
                        ValueRef::Integer(n) => format!("integer {n}"),
                        ValueRef::Real(n) => format!("real {:016x}", n.to_bits()),
                        ValueRef::Text(t) => format!("text {:?}", String::from_utf8_lossy(t)),
                        ValueRef::Blob(b) => format!("blob {b:?}"),
                    })
                })
                .collect()
        })
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    rows.sort();
    rows
}

/// What the wellness scope holds, and the days as they show.
fn held(db: &Connection) -> BTreeMap<&'static str, Vec<Vec<String>>> {
    [
        ("wellness_intervals", "1 = 1"),
        ("wellness_upstream", "1 = 1"),
        ("athlete_profile", "1 = 1"),
        ("athlete_thresholds", "field IN ('weight_kg', 'resting_hr')"),
        ("wellness", "1 = 1"),
    ]
    .into_iter()
    .map(|(table, condition)| (table, dump(db, table, condition)))
    .collect()
}

fn staged_files(dir: &std::path::Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dir)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    names
}

#[test]
fn a_staged_wellness_object_restores_every_row_bit_for_bit_with_no_network() {
    let source = filled();
    let before = held(&source.db);
    for table in [
        "wellness_intervals",
        "wellness_upstream",
        "athlete_profile",
        "wellness",
    ] {
        assert!(!before[table].is_empty(), "{table} holds no row");
    }
    assert_eq!(before["athlete_thresholds"].len(), 2);
    let sources: i64 = source
        .db
        .query_row(
            "SELECT COUNT(DISTINCT source) FROM wellness_upstream",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(sources, 4, "every upstream source holds a row");

    let staging = tempfile::tempdir().unwrap();
    let sealing = cheap_sealing(b"1234");
    let run = run_wellness_backup(
        &source.db,
        staging.path(),
        &sealing,
        true,
        &mut Counter(7),
        &never,
    )
    .unwrap();
    let name = wellness_name(&sealing.key_id);
    assert_eq!(staged_files(staging.path()), vec![name.clone()]);
    assert_eq!(run.staged.len(), 1);
    assert_eq!(run.staged[0].name, name);

    let restored = PersistentEngine::in_memory().expect("a fresh engine");
    let bytes = std::fs::read(staging.path().join(&name)).unwrap();
    let opened = crate::persistence::seal::open_with_dek(&bytes, sealing.dek.clone()).unwrap();
    assert_eq!(opened.kind, Kind::Wellness);
    restore_wellness(&restored.db, &bytes, &sealing.dek).unwrap();
    resolve_restored(&restored.db).unwrap();

    let after = held(&restored.db);
    for (table, rows) in &before {
        assert_eq!(&after[table], rows, "{table} came back different");
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn with_the_wellness_scope_off_no_object_is_staged() {
    let source = filled();
    let staging = tempfile::tempdir().unwrap();
    let sealing = cheap_sealing(b"1234");
    let run = run_wellness_backup(
        &source.db,
        staging.path(),
        &sealing,
        false,
        &mut Counter(7),
        &never,
    )
    .unwrap();
    assert!(run.staged.is_empty());
    assert!(staged_files(staging.path()).is_empty());
    assert_eq!(
        crate::persistence::settings::setting_from(&source.db, WELLNESS_STATE_KEY).unwrap(),
        None
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_unchanged_library_stages_nothing_and_a_changed_day_stages_the_object_again() {
    let source = filled();
    let staging = tempfile::tempdir().unwrap();
    let sealing = cheap_sealing(b"1234");
    let run = |rng: u8| {
        run_wellness_backup(
            &source.db,
            staging.path(),
            &sealing,
            true,
            &mut Counter(rng),
            &never,
        )
        .unwrap()
    };
    assert_eq!(run(1).staged.len(), 1);
    assert!(run(2).staged.is_empty(), "nothing changed");
    source
        .db
        .execute(
            "UPDATE wellness_upstream SET hrv = 59.5 WHERE source = 'garmin' AND hrv IS NOT NULL",
            [],
        )
        .unwrap();
    assert_eq!(run(3).staged.len(), 1, "a day changed");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_stopped_run_stages_nothing_and_keeps_the_state() {
    let source = filled();
    let staging = tempfile::tempdir().unwrap();
    let sealing = cheap_sealing(b"1234");
    let stopped = run_wellness_backup(
        &source.db,
        staging.path(),
        &sealing,
        true,
        &mut Counter(1),
        &|| Some("Cancelled".to_string()),
    );
    assert_eq!(stopped, Err("Cancelled".to_string()));
    assert!(staged_files(staging.path()).is_empty());
    assert_eq!(
        crate::persistence::settings::setting_from(&source.db, WELLNESS_STATE_KEY).unwrap(),
        None
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_destination_taking_the_object_marks_it_carried_and_the_backup_screen_reads_when() {
    let source = filled();
    let staging = tempfile::tempdir().unwrap();
    let sealing = cheap_sealing(b"1234");
    run_wellness_backup(
        &source.db,
        staging.path(),
        &sealing,
        true,
        &mut Counter(1),
        &never,
    )
    .unwrap();
    let name = wellness_name(&sealing.key_id);
    assert_eq!(wellness_carried_at(&source.db).unwrap(), None);
    mark_wellness_carried(
        &source.db,
        "veloq-pack-x-2025-01.sealed",
        &["a".into()],
        &[],
    )
    .unwrap();
    assert_eq!(
        wellness_carried_at(&source.db).unwrap(),
        None,
        "another object"
    );
    mark_wellness_carried(&source.db, &name, &["a".into()], &["b".into()]).unwrap();
    assert_eq!(
        wellness_carried_at(&source.db).unwrap(),
        None,
        "a destination lacks it"
    );
    let screen = || crate::persistence::screens::backup_screen_data(&source.db).unwrap();
    assert_eq!(screen().wellness_written_at, None);
    mark_wellness_carried(&source.db, &name, &["a".into(), "b".into()], &[]).unwrap();
    let carried = wellness_carried_at(&source.db).unwrap().expect("carried");
    assert_eq!(screen().wellness_written_at, Some(carried as f64 * 1000.0));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_restore_writes_no_row_outside_the_wellness_scope() {
    let restored = PersistentEngine::in_memory().expect("a fresh engine");
    let tables = vec![
        TableRows {
            name: "athlete_thresholds".to_string(),
            columns: vec![
                "sport_key".to_string(),
                "field".to_string(),
                "value".to_string(),
                "effective_from".to_string(),
                "set_at".to_string(),
            ],
            rows: vec![
                vec![
                    Some(Cell::Text("Ride".to_string())),
                    Some(Cell::Text("ftp".to_string())),
                    Some(Cell::Real(format!("{:016x}", 300f64.to_bits()))),
                    None,
                    Some(Cell::Integer(1)),
                ],
                vec![
                    Some(Cell::Text("Ride".to_string())),
                    Some(Cell::Text("weight_kg".to_string())),
                    Some(Cell::Real(format!("{:016x}", 70f64.to_bits()))),
                    None,
                    Some(Cell::Integer(1)),
                ],
            ],
        },
        TableRows {
            name: "settings".to_string(),
            columns: vec!["key".to_string(), "value".to_string()],
            rows: vec![vec![
                Some(Cell::Text("stray".to_string())),
                Some(Cell::Text("1".to_string())),
            ]],
        },
    ];
    assert_eq!(place_wellness(&restored.db, &tables).unwrap(), 1);
    assert_eq!(
        dump(&restored.db, "athlete_thresholds", "1 = 1")
            .iter()
            .map(|row| row[1].clone())
            .collect::<Vec<_>>(),
        vec!["text \"weight_kg\"".to_string()]
    );
    assert!(dump(&restored.db, "settings", "key = 'stray'").is_empty());
}
