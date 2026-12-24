//! A record backup carries the figures and zone bounds an earlier build let
//! the athlete set by hand, and a restore puts each row back as it was
//! written. Nothing reads those rows: the thresholds and zones answer from the
//! sources alone. A backup made before figures were dated carries them as one
//! undated map, and a restore moves that map into the table the same way.

use crate::persistence::PersistentEngine;
use crate::persistence::fitness::sport_settings::{
    AthleteThresholds, place_threshold_row, thresholds_for,
};
use crate::persistence::record_backup::collect_record_payload;
use crate::persistence::settings::settings_keys::THRESHOLD_OVERRIDES;

fn at(text: &str) -> i64 {
    chrono::NaiveDate::parse_from_str(text, "%Y-%m-%d")
        .unwrap()
        .and_time(chrono::NaiveTime::MIN)
        .and_utc()
        .timestamp()
}

/// Every row `sql` reads, each column as its debug text.
fn rows(engine: &PersistentEngine, sql: &str) -> Vec<String> {
    let mut stmt = engine.db.prepare(sql).unwrap();
    let count = stmt.column_count();
    stmt.query_map([], |row| {
        Ok((0..count)
            .map(|i| format!("{:?}", row.get::<_, rusqlite::types::Value>(i).unwrap()))
            .collect::<Vec<_>>()
            .join("|"))
    })
    .unwrap()
    .map(Result::unwrap)
    .collect()
}

const THRESHOLD_ROWS: &str = "SELECT source, sport_key, field, value, effective_from
                              FROM athlete_thresholds ORDER BY 1, 2, 3, 5";
const ZONE_ROWS: &str = "SELECT sport_key, kind, bounds_json FROM zone_settings ORDER BY 1, 2";

#[test]
fn a_restore_keeps_the_athletes_rows_and_reads_nothing_from_them() {
    use crate::FfiZoneSource;
    use crate::persistence::fitness::sport_settings::SportSettings;
    use crate::persistence::fitness::zone_settings::{ZoneKind, place_zone_row, zone_bounds};
    let source = PersistentEngine::in_memory().unwrap();
    for (key, field, value, from) in [
        ("Ride", "ftp", 220.0, None),
        ("Ride", "ftp", 250.0, Some(at("2026-01-01"))),
        ("__athlete", "weight_kg", 68.5, None),
    ] {
        assert!(place_threshold_row(&source.db, "athlete", key, field, value, from, 1).unwrap());
    }
    assert!(place_zone_row(&source.db, "Ride", "power", "[50,70,85,100,115,140]", 1).unwrap());
    assert!(place_zone_row(&source.db, "Run", "hr", "[130,150,165,178]", 1).unwrap());
    let json = serde_json::to_string(&collect_record_payload(&source.db).unwrap()).unwrap();

    let mut fresh = PersistentEngine::in_memory().unwrap();
    let result = fresh.restore_record_json(&json).unwrap();
    assert_eq!(result.unplaced, 0);

    assert_eq!(rows(&fresh, THRESHOLD_ROWS), rows(&source, THRESHOLD_ROWS));
    assert_eq!(rows(&fresh, THRESHOLD_ROWS).len(), 3);
    assert_eq!(rows(&fresh, ZONE_ROWS), rows(&source, ZONE_ROWS));
    assert_eq!(rows(&fresh, ZONE_ROWS).len(), 2);

    for when in ["2025-06-14", "2026-03-14"] {
        for sport in ["Ride", "Run"] {
            assert_eq!(
                thresholds_for(&fresh.db, sport, at(when)),
                AthleteThresholds::default(),
                "{sport} on {when}"
            );
        }
    }
    let settings = SportSettings::read(&fresh.db);
    for (sport, kind) in [("Ride", ZoneKind::Power), ("Run", ZoneKind::HeartRate)] {
        assert_eq!(
            zone_bounds(&settings, sport, kind).source,
            FfiZoneSource::Default,
            "{sport}"
        );
    }
}

#[test]
fn a_backup_from_before_the_dated_figures_moves_its_map_in_and_reads_nothing_from_it() {
    let source = PersistentEngine::in_memory().unwrap();
    source
        .db
        .execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2)",
            [
                THRESHOLD_OVERRIDES,
                r#"{"Ride":{"ftp":240.0,"weight_kg":71.0}}"#,
            ],
        )
        .unwrap();
    let json = serde_json::to_string(&collect_record_payload(&source.db).unwrap()).unwrap();

    let mut fresh = PersistentEngine::in_memory().unwrap();
    fresh.restore_record_json(&json).unwrap();

    assert_eq!(
        rows(
            &fresh,
            "SELECT source, sport_key, field, value FROM athlete_thresholds ORDER BY 2, 3"
        ),
        vec![
            r#"Text("athlete")|Text("Ride")|Text("ftp")|Real(240.0)"#,
            r#"Text("athlete")|Text("__athlete")|Text("weight_kg")|Real(71.0)"#,
        ],
        "a profile figure under a sport moves to the athlete"
    );
    assert_eq!(
        crate::persistence::settings::setting_from(&fresh.db, THRESHOLD_OVERRIDES).unwrap(),
        None
    );
    assert_eq!(
        thresholds_for(&fresh.db, "Ride", at("2026-03-14")),
        AthleteThresholds::default()
    );
}
