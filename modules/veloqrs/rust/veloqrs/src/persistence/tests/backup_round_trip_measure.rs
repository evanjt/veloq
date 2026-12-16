//! A measurement, not a regression test: it fills every declared table,
//! writes a library export in each form, restores it on a fresh engine and
//! prints, table by table, what came back different. It asserts nothing.
//!
//! Run with:
//! `cargo test -p veloqrs --lib backup_round_trip_measure -- --ignored --nocapture`

use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

use rusqlite::Connection;
use rusqlite::types::Value;

use super::library_export_tests::{RECOVERY_KEY, all, export, export_sealed, sealing, seeded};
use crate::persistence::PersistentEngine;
use crate::persistence::archive_import::{ArchiveKey, FitOutcome, import_rides, prepare};
use crate::persistence::tables::{TableClass, declared_tables};

const RIDES: [&str; 2] = ["i-1001", "file-1"];

struct Column {
    name: String,
    kind: String,
    key: bool,
}

fn columns(db: &Connection, table: &str) -> Vec<Column> {
    db.prepare(&format!("PRAGMA table_info({table})"))
        .unwrap()
        .query_map([], |r| {
            Ok(Column {
                name: r.get(1)?,
                kind: r.get::<_, String>(2)?.to_uppercase(),
                key: r.get::<_, i64>(5)? > 0,
            })
        })
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

fn count(db: &Connection, table: &str) -> i64 {
    db.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
        .unwrap()
}

/// A value for row `n` of `column`, chosen by its name and then its type.
fn value(table: &str, column: &Column, n: usize) -> Value {
    let name = column.name.as_str();
    let text = |s: String| Value::Text(s);
    match name {
        "activity_id" | "activity_key" | "engine_activity_id" => text(RIDES[n % 2].to_string()),
        "intervals_id" | "intervals_activity_id" => text("i-1001".to_string()),
        "section_id" => text("sec-1".to_string()),
        "athlete_id" => text("i-athlete".to_string()),
        "session_id" => text(format!("strength_sessions-id-{}", n % 2)),
        "date" if column.kind == "TEXT" => text(format!("2026-03-0{}", n + 1)),
        "at" if column.kind == "TEXT" => text(format!("2026-03-0{}T10:00:00Z", n + 1)),
        "created_at" | "updated_at" if column.kind == "TEXT" => {
            text(format!("2025-06-0{}T10:00:00Z", n + 1))
        }
        "bounds_json" => text("[0.55,0.75,0.9,1.05,1.2]".to_string()),
        "address" => text(format!("/activities?sport=Ride&n={n}")),
        _ if name.ends_with("_json") || name == "raw" || name == "data" || name == "details" => {
            if column.kind == "BLOB" {
                Value::Blob(vec![1, 2, 3, n as u8])
            } else {
                text(format!("{{\"n\":{n},\"f\":0.1,\"s\":\"\"}}"))
            }
        }
        _ => match column.kind.as_str() {
            "TEXT" => text(format!("{table}-{name}-{n}")),
            "REAL" => Value::Real(0.1 + 0.2 + n as f64),
            "BLOB" => Value::Blob(vec![0, 255, 7, n as u8]),
            _ => Value::Integer(1_700_000_000 + n as i64),
        },
    }
}

/// Fill each empty table with two rows. Answers the tables a row could not be
/// written to, each with the refusal.
fn fill(db: &Connection) -> Vec<(String, String)> {
    let mut refused = Vec::new();
    db.execute("DELETE FROM wellness", []).unwrap();
    for table in declared_tables() {
        if count(db, table.name) > 0 {
            continue;
        }
        let columns = columns(db, table.name);
        let names: Vec<&str> = columns.iter().map(|c| c.name.as_str()).collect();
        let marks: Vec<String> = (1..=columns.len()).map(|i| format!("?{i}")).collect();
        let sql = format!(
            "INSERT INTO {} ({}) VALUES ({})",
            table.name,
            names.join(", "),
            marks.join(", ")
        );
        for n in 0..2 {
            let values: Vec<Value> = columns.iter().map(|c| value(table.name, c, n)).collect();
            if let Err(e) = db.execute(&sql, rusqlite::params_from_iter(values)) {
                refused.push((table.name.to_string(), e.to_string()));
                break;
            }
        }
    }
    realistic(db);
    refused
}

/// Rows the restore reads, in place of the generic ones it refuses for their
/// words, and the cases the generic fill cannot make.
fn realistic(db: &Connection) {
    db.execute_batch(
        "DELETE FROM activity_edits;
         INSERT INTO activity_edits (activity_id, name, sport, description, rpe, edited_at,
             source_name, source_sport, source_description, source_rpe)
         VALUES ('i-1001', 'Morning lap', 'Run', '', 7, 1700000100, 'Lake loop', 'Ride', NULL, 3),
                ('file-1', 'Evening lap', NULL, 'windy', NULL, 1700000200, NULL, NULL, NULL, NULL);
         DELETE FROM activity_labels;
         INSERT INTO activity_labels (activity_id, label, label_key, added_at)
         VALUES ('i-1001', 'Commute', 'commute', 1700000300),
                ('file-1', 'Race', 'race', 1700000301),
                ('file-1', 'Commute', 'commute', 1700000302);
         DELETE FROM library_sources;
         INSERT INTO library_sources (kind, scheme, account_ref, enabled, added_at, removed_at,
             last_success_at, last_error, cursor_json)
         VALUES ('intervals', 'oauth', 'i-athlete', 1, 1700000400, NULL, 1700000500, NULL, '{}'),
                ('garmin', 'personal_key', NULL, 0, 1700000401, 1700009999, NULL, 'x', NULL);
         DELETE FROM athlete_thresholds;
         INSERT INTO athlete_thresholds (sport_key, field, value, effective_from, set_at)
         VALUES ('Ride', 'ftp', 251.5, 1690000000, 1700000600),
                ('Ride', 'ftp', 260.0, 1695000000, 1700000601),
                ('Run', 'threshold_pace', 4.1, NULL, 1700000602);
         DELETE FROM profile_values;
         INSERT INTO profile_values (source, field, value, seen_at)
         VALUES ('athlete', 'name', 'Lake Rider', 1700000650),
                ('garmin', 'birth_date', '1990-05-01', 1700000651);
         DELETE FROM zone_settings;
         INSERT INTO zone_settings (sport_key, kind, bounds_json, set_at)
         VALUES ('Ride', 'power', '[0.55,0.75,0.9,1.05,1.2]', 1700000700);
         DELETE FROM strength_equipment_bars;
         INSERT INTO strength_equipment_bars (id, kind, weight_kg, count, position)
         VALUES (1, 'dumbbell_handle', 6.0, 2, 0), (2, 'barbell', 20.0, 1, 1);
         DELETE FROM strength_equipment_fixed;
         INSERT INTO strength_equipment_fixed (kind, weight_kg, count)
         VALUES ('kettlebell', 16.0, 1);
         DELETE FROM saved_views;
         INSERT INTO saved_views (id, name, address, position, created_at, updated_at)
         VALUES ('view-a', 'Long rides', '/activities?sport=Ride', 3, 1700000800, 1700000801),
                ('view-b', 'Runs', '/activities?sport=Run', 7, 1700000802, 1700000803);
         INSERT OR REPLACE INTO activity_census
            (athlete_id, intervals_id, start_date_local, created, icu_sync_date, has_latlng, has_series)
         VALUES ('i-athlete', 'i-2002', '2024-01-01T09:00:00', '2024-01-01T10:00:00',
                 '2024-01-01T11:00:00', 1, 1);
         DELETE FROM ride_original_extras;",
    )
    .unwrap();
    // A ride whose kept original is a GPX file, and one with a second file held beside it.
    db.execute(
        "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng, created_at,
             start_date, name, distance_meters, duration_secs)
         VALUES ('src-file-00000000000000aa', 'Ride', 46.2, 46.3, 7.3, 7.4, 1700100000,
             1700100000, 'From a GPX', 1000.5, 600)",
        [],
    )
    .unwrap();
    db.execute(
        "INSERT INTO activity_bodies (activity_id, date, raw)
         VALUES ('src-file-00000000000000aa', 1700100000, '{\"type\":\"Ride\"}')",
        [],
    )
    .unwrap();
    crate::persistence::originals::keep_original(
        db,
        "src-file-00000000000000aa",
        crate::persistence::SourceKind::Files,
        "gpx",
        b"<gpx><trk/></gpx>",
        5,
    )
    .unwrap();
    crate::persistence::originals::set_aside(
        db,
        "file-1",
        crate::persistence::SourceKind::Files,
        "fit",
        b"second file",
        6,
    )
    .unwrap();
    for (table, id) in [
        ("heatmap_hidden_activities", "src-file-00000000000000aa"),
        ("activity_labels", "src-file-00000000000000aa"),
    ] {
        let sql = if table == "activity_labels" {
            format!(
                "INSERT INTO {table} (activity_id, label, label_key, added_at) VALUES (?1, 'Gravel', 'gravel', 1700000310)"
            )
        } else {
            format!("INSERT INTO {table} (activity_id, hidden_at) VALUES (?1, 1700000311)")
        };
        db.execute(&sql, [id]).unwrap();
    }
}

fn show(value: &Value) -> String {
    match value {
        Value::Null => "NULL".to_string(),
        Value::Integer(n) => n.to_string(),
        Value::Real(n) => format!("{n:?}"),
        Value::Text(s) => {
            let short: String = s.chars().take(60).collect();
            format!("'{short}'")
        }
        Value::Blob(b) => format!("blob[{}]", b.len()),
    }
}

/// Every row of `table`, keyed by its primary key columns.
fn dump(db: &Connection, table: &str) -> BTreeMap<String, Vec<(String, Value)>> {
    let columns = columns(db, table);
    let mut statement = db.prepare(&format!("SELECT * FROM {table}")).unwrap();
    let rows: Vec<Vec<Value>> = statement
        .query_map([], |r| {
            (0..columns.len())
                .map(|i| r.get::<_, Value>(i))
                .collect::<Result<Vec<_>, _>>()
        })
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    let keyed = columns.iter().any(|c| c.key);
    rows.into_iter()
        .map(|row| {
            let key: Vec<String> = columns
                .iter()
                .zip(&row)
                .filter(|(c, _)| if keyed { c.key } else { true })
                .map(|(_, v)| show(v))
                .collect();
            let cells = columns
                .iter()
                .zip(row)
                .map(|(c, v)| (c.name.clone(), v))
                .collect();
            (key.join("|"), cells)
        })
        .collect()
}

fn class_name(class: TableClass) -> &'static str {
    match class {
        TableClass::Mirror => "Mirror",
        TableClass::Derived => "Derived",
        TableClass::Record => "Record",
        TableClass::Identity => "Identity",
        TableClass::Meta => "Meta",
        TableClass::Device => "Device",
    }
}

fn compare(label: &str, source: &Connection, target: &Connection) {
    println!("\n==== {label} ====");
    for table in declared_tables() {
        let before = dump(source, table.name);
        let after = dump(target, table.name);
        if before.is_empty() && after.is_empty() {
            continue;
        }
        let missing: Vec<&String> = before.keys().filter(|k| !after.contains_key(*k)).collect();
        let extra: Vec<&String> = after.keys().filter(|k| !before.contains_key(*k)).collect();
        let mut differing: BTreeMap<String, (String, String)> = BTreeMap::new();
        for (key, cells) in &before {
            let Some(other) = after.get(key) else {
                continue;
            };
            for ((name, was), (_, is)) in cells.iter().zip(other) {
                if was != is {
                    differing
                        .entry(name.clone())
                        .or_insert_with(|| (show(was), show(is)));
                }
            }
        }
        let verdict = if missing.is_empty() && extra.is_empty() && differing.is_empty() {
            "same".to_string()
        } else {
            format!(
                "rows {}->{} missing {} extra {}",
                before.len(),
                after.len(),
                missing.len(),
                extra.len()
            )
        };
        println!("{:8} {:32} {verdict}", class_name(table.class), table.name);
        for key in missing.iter().take(2) {
            println!("             missing key {key}");
        }
        for key in extra.iter().take(2) {
            println!("             extra key {key}");
        }
        for (column, (was, is)) in &differing {
            println!("             column {column}: {was} -> {is}");
        }
    }
}

fn restore(path: &Path, key: ArchiveKey<'_>) -> PersistentEngine {
    let mut target = PersistentEngine::in_memory().unwrap();
    let prepared = prepare(path, key).unwrap();
    if let Some(record) = &prepared.record {
        let first = target
            .restore_record_payload(record.payload.clone())
            .unwrap();
        println!(
            "record before rides: placed {} unplaced {} missing {:?}",
            first.placed, first.unplaced, first.missing_activity_ids
        );
    }
    let rides = import_rides(&target.db, path, &prepared, &mut |_, _| FitOutcome::Refused).unwrap();
    println!("rides: {rides:?}");
    for key in [
        "__record_activities_owed",
        "__record_activities_unavailable",
        "__record_restore_not_restored",
    ] {
        println!("{key} = {:?}", target.get_setting(key).unwrap());
    }
    // What the next sync step does once the rides are stored: reload and retry.
    target.reload_external_writes().unwrap();
    let again = target.retry_record_restore().unwrap();
    println!(
        "record after rides: placed {} unplaced {} missing {:?}",
        again.placed, again.unplaced, again.missing_activity_ids
    );
    target
}

#[test]
#[ignore = "measurement"]
fn backup_round_trip_measure() {
    let dir = tempfile::tempdir().unwrap();
    let source = seeded();
    let refused = fill(&source.db);
    println!("==== tables the fill could not write ====");
    for (table, why) in &refused {
        println!("{table}: {why}");
    }
    let filled: BTreeSet<&str> = declared_tables()
        .iter()
        .filter(|t| count(&source.db, t.name) > 0)
        .map(|t| t.name)
        .collect();
    println!(
        "filled {} of {} tables",
        filled.len(),
        declared_tables().len()
    );

    let open = export(&source, dir.path(), "all.zip", all());
    let names: Vec<String> = {
        let mut archive = zip::ZipArchive::new(std::fs::File::open(&open).unwrap()).unwrap();
        (0..archive.len())
            .map(|i| archive.by_index_raw(i).unwrap().name().unwrap().to_string())
            .collect()
    };
    println!("==== decrypted entries ====\n{}", names.join("\n"));
    let target = restore(&open, ArchiveKey::None);
    compare("decrypted export, restored", &source.db, &target.db);

    let sealing = sealing();
    let sealed = export_sealed(&source, dir.path(), "all.sealed.zip", None, &sealing);
    let target = restore(&sealed, ArchiveKey::Secret(RECOVERY_KEY.as_bytes()));
    compare("encrypted export, restored", &source.db, &target.db);
}

/// What a restored library reads of its rides once it is closed and opened
/// again with no sync: the metrics rows the feed and the totals read.
#[test]
#[ignore = "measurement"]
fn restored_rides_after_a_reopen_measure() {
    use super::library_export_tests::sampled;
    let dir = tempfile::tempdir().unwrap();
    let sealing = sealing();
    let sealed = export_sealed(&sampled(), dir.path(), "all.sealed.zip", None, &sealing);
    let open = export(&sampled(), dir.path(), "all.zip", all());
    for (label, path, key) in [
        (
            "encrypted",
            &sealed,
            ArchiveKey::Secret(RECOVERY_KEY.as_bytes()),
        ),
        ("decrypted", &open, ArchiveKey::None),
    ] {
        let db = dir.path().join(format!("{label}.db"));
        {
            let mut target = PersistentEngine::new(db.to_str().unwrap()).unwrap();
            let prepared = prepare(path, key).unwrap();
            if let Some(record) = &prepared.record {
                target
                    .restore_record_payload(record.payload.clone())
                    .unwrap();
            }
            import_rides(&target.db, path, &prepared, &mut |_, _| FitOutcome::Refused).unwrap();
        }
        let mut target = PersistentEngine::new(db.to_str().unwrap()).unwrap();
        target.reload_external_writes().unwrap();
        target.retry_record_restore().unwrap();
        println!(
            "{label}: bodies {} activities {} metrics rows {} bodies without metrics {}",
            count(&target.db, "activity_bodies"),
            count(&target.db, "activities"),
            count(&target.db, "activity_metrics"),
            target.activity_bodies_without_metrics().unwrap().len(),
        );
    }
}
