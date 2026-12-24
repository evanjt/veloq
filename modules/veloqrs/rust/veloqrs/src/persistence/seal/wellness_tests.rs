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
use crate::persistence::fitness::sport_settings::place_threshold_row;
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
    for (field, value) in [("weight_kg", 62.5), ("resting_hr", 46.5)] {
        place_threshold_row(&engine.db, "athlete", "__athlete", field, value, None, 1).unwrap();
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

/// Scenario: a run stages the wellness object and the app is ended before any
/// destination took it, after one took it and another missed it, after every
/// destination took it, or once a carrier owes it.
///
/// Expected behaviour: the next run on unchanged rows stages the object again
/// only when a destination the run reached lacks it and no carrier owes it.
#[test]
fn a_wellness_object_no_destination_took_and_no_carrier_owes_is_staged_again() {
    // (took, missed, owed, staged again)
    let cases: [(&[&str], &[&str], bool, bool); 5] = [
        (&[], &[], false, true),
        (&["folder"], &["webdav"], false, true),
        (&["folder"], &[], false, false),
        (&[], &[], true, false),
        (&["folder"], &["webdav"], true, false),
    ];
    for (took, missed, owed, staged_again) in cases {
        let engine = PersistentEngine::in_memory().expect("in-memory engine");
        write_intervals_days(
            &engine.db,
            &[WellnessRow {
                date: day(0),
                ctl: Some(40.0),
                atl: None,
                ramp_rate: None,
                hrv: None,
                resting_hr: Some(48.0),
                weight: None,
                sleep_secs: None,
                sleep_score: None,
                soreness: None,
                fatigue: None,
                stress: None,
                mood: None,
                motivation: None,
                raw: None,
            }],
        )
        .unwrap();
        let staging = tempfile::tempdir().unwrap();
        let sealing = cheap_sealing(b"1234");
        let stage = || {
            run_wellness_backup(
                &engine.db,
                staging.path(),
                &sealing,
                true,
                &mut Counter(7),
                &never,
            )
            .unwrap()
        };
        stage();
        let name = wellness_name(&sealing.key_id);
        let strings = |ids: &[&str]| ids.iter().map(ToString::to_string).collect::<Vec<_>>();
        if !took.is_empty() {
            mark_wellness_carried(&engine.db, &name, &strings(took), &strings(missed)).unwrap();
        }
        if owed {
            let owed = serde_json::json!({ "webdav": { "packs": [name], "manifest": null } });
            crate::persistence::settings::set_settings_on(
                &engine.db,
                &[(
                    crate::persistence::seal::pack_run::OWED_OBJECTS_KEY.to_string(),
                    owed.to_string(),
                )],
            )
            .unwrap();
        }

        let next = stage();

        let staged: Vec<&str> = next.staged.iter().map(|o| o.name.as_str()).collect();
        let expected: Vec<&str> = if staged_again {
            vec![name.as_str()]
        } else {
            vec![]
        };
        assert_eq!(
            staged, expected,
            "took {took:?}, missed {missed:?}, owed {owed}"
        );
    }
}

/// Scenario: a folder and a server have taken the wellness object, then the
/// folder is pointed at another place and the rows have not changed.
///
/// Expected behaviour: the next run stages the object again, because the new
/// place holds none of it, and once the new place took it a run stages nothing.
#[test]
fn a_wellness_object_is_staged_again_for_a_destination_pointed_elsewhere() {
    let engine = PersistentEngine::in_memory().expect("in-memory engine");
    write_intervals_days(
        &engine.db,
        &[WellnessRow {
            date: day(0),
            ctl: Some(40.0),
            atl: None,
            ramp_rate: None,
            hrv: None,
            resting_hr: Some(48.0),
            weight: None,
            sleep_secs: None,
            sleep_score: None,
            soreness: None,
            fatigue: None,
            stress: None,
            mood: None,
            motivation: None,
            raw: None,
        }],
    )
    .unwrap();
    let staging = tempfile::tempdir().unwrap();
    let sealing = cheap_sealing(b"1234");
    let stage = || {
        run_wellness_backup(
            &engine.db,
            staging.path(),
            &sealing,
            true,
            &mut Counter(7),
            &never,
        )
        .unwrap()
    };
    let point = |folder_to: &str| {
        crate::persistence::settings::set_settings_on(
            &engine.db,
            &[(
                crate::persistence::seal::pack_run::DESTINATION_STAMPS_KEY.to_string(),
                format!(
                    r#"{{"folder":{{"at":2,"to":"{folder_to}"}},"webdav":{{"at":3,"to":"https://dav.example"}}}}"#
                ),
            )],
        )
        .unwrap();
    };
    for (destination, target) in [("folder", "folder-a"), ("webdav", "https://dav.example")] {
        engine
            .db
            .execute(
                "INSERT INTO pack_carried (destination, month, target, key_id, rides)
                 VALUES (?1, '2025-01', ?2, ?3, 1)",
                rusqlite::params![destination, target, sealing.key_id.as_slice()],
            )
            .unwrap();
    }
    point("folder-a");
    let name = wellness_name(&sealing.key_id);
    let both = vec!["folder".to_string(), "webdav".to_string()];
    stage();
    mark_wellness_carried(&engine.db, &name, &both, &[]).unwrap();
    assert!(stage().staged.is_empty());

    point("folder-b");
    let moved = stage();
    assert_eq!(
        moved
            .staged
            .iter()
            .map(|o| o.name.as_str())
            .collect::<Vec<_>>(),
        [name.as_str()]
    );

    mark_wellness_carried(&engine.db, &name, &["folder".to_string()], &[]).unwrap();
    assert!(stage().staged.is_empty());
}

/// Scenario: an athlete imports an account archive with years of sleep and
/// weight and connects no source. The library holds days only from files.
///
/// Expected behaviour: the wellness object would hold rows, so the backup
/// screen lists the wellness switch. An empty library holds none.
#[test]
fn a_library_with_only_file_days_has_wellness_for_the_object_to_hold() {
    let engine = PersistentEngine::in_memory().expect("in-memory engine");
    assert!(!wellness_held(&engine.db).unwrap());

    write_upstream_days(
        &engine.db,
        Source::FILES,
        &[UpstreamDay {
            date: day(3),
            sleep_secs: Some(26_000),
            weight: Some(61.0),
            ..UpstreamDay::default()
        }],
    )
    .unwrap();
    assert!(wellness_held(&engine.db).unwrap());
}

/// Scenario: a backup of the wellness object was taken at 08:00, and the phone
/// it is restored on has since stored a later reading of the same day and a
/// later profile value from a connected source, besides an older reading of
/// another day.
///
/// Expected behaviour: the later rows stay as the phone holds them, the older
/// one takes the object's row.
#[test]
fn a_restored_wellness_object_never_puts_an_earlier_row_over_a_later_one() {
    let source = filled();
    source
        .db
        .execute(
            "INSERT INTO profile_values (source, field, value, seen_at)
             VALUES ('garmin', 'birth_date', '1980-01-01', 5)",
            [],
        )
        .unwrap();
    let tables = rows_of(&source.db, &scope_rows_of(BackupScope::Wellness)).unwrap();

    let target = PersistentEngine::in_memory().expect("a fresh engine");
    target
        .db
        .execute_batch(&format!(
            "INSERT INTO wellness_upstream (date, source, steps, updated_at)
               VALUES ('{later}', 'garmin', 99999,
                       CAST(strftime('%s', 'now') AS INTEGER) + 100000);
             INSERT INTO wellness_upstream (date, source, steps, updated_at)
               VALUES ('{earlier}', 'files', 1, 1);
             INSERT INTO profile_values (source, field, value, seen_at)
               VALUES ('garmin', 'birth_date', '1990-05-05', 9);",
            later = day(20),
            earlier = day(22),
        ))
        .unwrap();

    place_wellness(&target.db, &tables).unwrap();

    let steps = |date: String, source: &str| -> Option<f64> {
        target
            .db
            .query_row(
                "SELECT steps FROM wellness_upstream WHERE date = ?1 AND source = ?2",
                [date.as_str(), source],
                |r| r.get(0),
            )
            .unwrap()
    };
    assert_eq!(
        steps(day(20), "garmin"),
        Some(99999.0),
        "the later reading was replaced"
    );
    assert_eq!(
        steps(day(22), "files"),
        Some(11_234.0),
        "the earlier reading stayed"
    );
    let birth: String = target
        .db
        .query_row(
            "SELECT value FROM profile_values WHERE source = 'garmin' AND field = 'birth_date'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(birth, "1990-05-05", "the later profile value was replaced");
}
