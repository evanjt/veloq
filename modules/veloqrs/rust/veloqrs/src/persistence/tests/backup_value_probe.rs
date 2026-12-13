//! Measurement, run by hand:
//! `cargo test -p veloqrs --lib backup_value_probe -- --ignored --nocapture`
//!
//! Scenario: every column of every table a backup carries is given edge values
//! (floats, integers at the i64 bounds, NULL against the empty string, text
//! with emoji, combining marks, newlines and a NUL, empty and large blobs) and
//! sent through the encoding that carries it: the record's JSON rows inside
//! its zip, the pack's rows entry, and the plain export's table files.
//!
//! Expected behaviour: each value read back is the stored one bit for bit.
//! Every one that is not prints a `DIFF` line, and the columns tried print as
//! `TRIED` lines. Nothing is asserted: this prints what to pin, it pins nothing.

use std::collections::{BTreeMap, BTreeSet};
use std::io::Read;

use rusqlite::Connection;
use rusqlite::types::{Value as Sql, ValueRef};
use serde_json::Value;

use super::PersistentEngine;
use super::library::export::{
    LibraryExportForm, LibraryExportOptions, write_library_export_narrowed,
};
use super::record_backup::{
    RECORD_TABLES, collect_record_payload, read_record_zip, write_record_zip,
};
use super::seal::pack::EntryKind;
use super::seal::ride_bytes::{packed_entries, store_packed_ride, unpack_rows};

/// A stored value as SQLite holds it, floats by their bits and text by its bytes.
#[derive(Clone, PartialEq, Eq)]
enum Stored {
    Null,
    Integer(i64),
    Real(u64),
    Text(Vec<u8>),
    Blob(Vec<u8>),
}

impl std::fmt::Debug for Stored {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Stored::Null => write!(f, "NULL"),
            Stored::Integer(n) => write!(f, "int {n}"),
            Stored::Real(bits) => write!(f, "real {:e} ({bits:#018x})", f64::from_bits(*bits)),
            Stored::Text(bytes) => {
                let text = String::from_utf8_lossy(bytes);
                let short: String = text.chars().take(40).collect();
                write!(f, "text {short:?} ({} B)", bytes.len())
            }
            Stored::Blob(bytes) => write!(f, "blob {} B", bytes.len()),
        }
    }
}

struct Column {
    name: String,
    kind: Kind,
    not_null: bool,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Kind {
    Integer,
    Real,
    Text,
    Blob,
}

fn columns(db: &Connection, table: &str) -> Vec<Column> {
    let mut statement = db.prepare(&format!("PRAGMA table_info({table})")).unwrap();
    statement
        .query_map([], |r| {
            let decl: String = r.get::<_, String>(2)?.to_uppercase();
            let kind = if decl.contains("INT") {
                Kind::Integer
            } else if decl.contains("CHAR") || decl.contains("CLOB") || decl.contains("TEXT") {
                Kind::Text
            } else if decl.contains("BLOB") || decl.is_empty() {
                Kind::Blob
            } else {
                Kind::Real
            };
            Ok(Column {
                name: r.get(1)?,
                kind,
                not_null: r.get::<_, i64>(3)? != 0,
            })
        })
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

/// The edge values of one kind. Each is a SQL expression over one parameter
/// and the parameter it takes.
fn edges(kind: Kind) -> Vec<(&'static str, Sql)> {
    match kind {
        Kind::Integer => vec![
            ("?", Sql::Integer(1)),
            ("?", Sql::Integer(0)),
            ("?", Sql::Integer(i64::MAX)),
            ("?", Sql::Integer(i64::MIN)),
            ("?", Sql::Integer(2)),
            ("?", Sql::Integer((1 << 53) + 1)),
            ("?", Sql::Integer(-1)),
        ],
        Kind::Real => vec![
            ("?", Sql::Real(62.5)),
            ("?", Sql::Real(0.1 + 0.2)),
            ("?", Sql::Real(5.0)),
            ("?", Sql::Real(-0.0)),
            ("?", Sql::Real(f64::from_bits(1))),
            ("?", Sql::Real(f64::MAX)),
            ("?", Sql::Real(f64::INFINITY)),
            ("?", Sql::Real(f64::NEG_INFINITY)),
            ("?", Sql::Real(46.519_653_123_456_789)),
            ("?", Sql::Real(1.0e23)),
            ("?", Sql::Real(9_007_199_254_740_993.0)),
            ("?", Sql::Real(102.058_283_250_000_01)),
            ("?", Sql::Real(1_076.784_999_999_999_9)),
            ("?", Sql::Real(215.683_171_935_000_02)),
            ("?", Sql::Real(-21.073_074_909_525_502)),
        ],
        Kind::Text => vec![
            ("?", Sql::Text("plain".into())),
            ("?", Sql::Text(String::new())),
            ("?", Sql::Text("emoji 🚴‍♀️ and e\u{301} combining".into())),
            ("?", Sql::Text("line one\nline two\r\n\ttabbed".into())),
            ("?", Sql::Text("nul \u{0} inside".into())),
            (
                "?",
                Sql::Text("quote \" backslash \\ slash / \u{2028} \u{feff}".into()),
            ),
            ("?", Sql::Text("2026-12-13T08:09:10.123+11:00".into())),
            ("?", Sql::Text("12345".into())),
            ("?", Sql::Text("1.50".into())),
            ("CAST(? AS TEXT)", Sql::Blob(vec![b'a', 0xff, 0xfe, b'b'])),
            ("?", Sql::Text("x".repeat(70_000))),
        ],
        Kind::Blob => vec![
            ("?", Sql::Blob(vec![1, 2, 3, 0, 255])),
            ("?", Sql::Blob(Vec::new())),
            (
                "?",
                Sql::Blob((0..300_000u32).map(|i| (i % 251) as u8).collect()),
            ),
        ],
    }
}

fn rounds() -> usize {
    [Kind::Integer, Kind::Real, Kind::Text, Kind::Blob]
        .into_iter()
        .map(|kind| edges(kind).len())
        .max()
        .unwrap()
        + 1
}

/// Insert one row of `table` whose every column takes its kind's edge for
/// `round`, the last round being NULL wherever the column allows it. `fixed`
/// names the columns that keep a given value. Answers the error when the
/// table refuses the row.
fn insert_edge_row(
    db: &Connection,
    table: &str,
    round: usize,
    fixed: &[(&str, Sql)],
) -> Result<(), String> {
    let all_null = round + 1 == rounds();
    let mut names = Vec::new();
    let mut terms = Vec::new();
    let mut values = Vec::new();
    for column in columns(db, table) {
        names.push(column.name.clone());
        if let Some((_, value)) = fixed.iter().find(|(name, _)| *name == column.name) {
            terms.push("?");
            values.push(value.clone());
            continue;
        }
        let kinds = edges(column.kind);
        let (term, value) = if all_null && !column.not_null {
            ("?", Sql::Null)
        } else {
            kinds[round % kinds.len()].clone()
        };
        terms.push(term);
        values.push(value);
    }
    db.execute(
        &format!(
            "INSERT INTO {table} ({}) VALUES ({})",
            names.join(", "),
            terms.join(", ")
        ),
        rusqlite::params_from_iter(values),
    )
    .map(drop)
    .map_err(|e| e.to_string())
}

fn dump(db: &Connection, sql: &str) -> Vec<BTreeMap<String, Stored>> {
    let mut statement = db.prepare(sql).unwrap();
    let names: Vec<String> = statement.column_names().map(str::to_string).collect();
    let mut rows = statement.query([]).unwrap();
    let mut out = Vec::new();
    while let Some(row) = rows.next().unwrap() {
        let mut values = BTreeMap::new();
        for (index, name) in names.iter().enumerate() {
            let value = match row.get_ref(index).unwrap() {
                ValueRef::Null => Stored::Null,
                ValueRef::Integer(n) => Stored::Integer(n),
                ValueRef::Real(n) => Stored::Real(n.to_bits()),
                ValueRef::Text(bytes) => Stored::Text(bytes.to_vec()),
                ValueRef::Blob(bytes) => Stored::Blob(bytes.to_vec()),
            };
            values.insert(name.clone(), value);
        }
        out.push(values);
    }
    out
}

/// What is wrong with `json` as the carried form of `stored`, if anything.
fn json_difference(stored: &Stored, json: Option<&Value>) -> Option<String> {
    let Some(json) = json else {
        return Some("not carried".into());
    };
    let same = match stored {
        Stored::Null => json.is_null(),
        Stored::Integer(n) => (json.is_i64() || json.is_u64()) && json.as_i64() == Some(*n),
        Stored::Real(bits) => json.is_f64() && json.as_f64().map(f64::to_bits) == Some(*bits),
        Stored::Text(bytes) => json.as_str().map(str::as_bytes) == Some(bytes.as_slice()),
        Stored::Blob(_) => false,
    };
    if same {
        return None;
    }
    let mut shown = json.to_string();
    if shown.len() > 80 {
        shown = format!(
            "{}… ({} B)",
            shown.chars().take(60).collect::<String>(),
            shown.len()
        );
    }
    Some(format!("came back {shown}"))
}

fn open() -> PersistentEngine {
    let engine = PersistentEngine::in_memory().unwrap();
    engine
        .db
        .execute_batch("PRAGMA foreign_keys = OFF; PRAGMA ignore_check_constraints = ON;")
        .unwrap();
    engine
}

/// The columns a record table's probe row keeps fixed so the backup's own
/// filter carries the row.
fn record_fixed(table: &str) -> Vec<(&'static str, Sql)> {
    match table {
        "settings" => vec![("key", Sql::Text("probe_setting".into()))],
        "sections" => vec![("section_type", Sql::Text("custom".into()))],
        "section_activities" | "activity_matches" => vec![("excluded", Sql::Integer(1))],
        "section_forced_matches" => vec![("section_id", Sql::Text("probe-section".into()))],
        _ => Vec::new(),
    }
}

#[test]
#[ignore = "measurement, prints what does not survive"]
fn backup_value_probe_record_rows() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("record.zip");
    let mut differences: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for &(table, _) in RECORD_TABLES {
        let engine = open();
        let db = &engine.db;
        let names: Vec<String> = columns(db, table).iter().map(|c| c.name.clone()).collect();
        println!("TRIED record {table}: {}", names.join(", "));
        if table == "section_forced_matches" {
            // A forced match travels only grounded on its section.
            let line = super::codec::serialize_track_points(&[
                crate::GpsPoint::new(46.5, 6.6),
                crate::GpsPoint::new(46.6, 6.7),
            ]);
            insert_edge_row(
                db,
                "sections",
                0,
                &[
                    ("id", Sql::Text("probe-section".into())),
                    ("section_type", Sql::Text("custom".into())),
                    ("polyline_blob", Sql::Blob(line)),
                ],
            )
            .unwrap();
        }
        for round in 0..rounds() {
            db.execute(&format!("DELETE FROM {table}"), []).unwrap();
            if let Err(error) = insert_edge_row(db, table, round, &record_fixed(table)) {
                println!("REFUSED record {table} round {round}: {error}");
                continue;
            }
            let stored = dump(db, &format!("SELECT * FROM {table}"));
            let payload = match collect_record_payload(db) {
                Ok(payload) => payload,
                Err(error) => {
                    println!("DIFF record {table} round {round}: backup failed: {error}");
                    continue;
                }
            };
            write_record_zip(&payload, path.to_str().unwrap()).unwrap();
            let read = read_record_zip(path.to_str().unwrap()).unwrap();
            let carried: Vec<_> = read
                .entries
                .iter()
                .filter(|row| row.table == table)
                .collect();
            if carried.len() != stored.len() {
                println!(
                    "DIFF record {table} round {round}: {} stored, {} carried",
                    stored.len(),
                    carried.len()
                );
                continue;
            }
            for (stored, carried) in stored.iter().zip(carried) {
                for (column, value) in stored {
                    if table == "strength_session_heart_rate" && column != "session_id" {
                        // One row packs a session's readings as offsets from its first.
                        let packed = super::strength_sessions::packed_heart_rate_readings(carried)
                            .and_then(|(_, readings)| readings.first().copied());
                        let wanted = (stored.get("at").cloned(), stored.get("bpm").cloned());
                        let same = packed.is_some_and(|(at, bpm)| {
                            wanted == (Some(Stored::Integer(at)), Some(Stored::Integer(bpm)))
                        });
                        if !same {
                            differences
                                .entry(format!("{table}.{column}"))
                                .or_default()
                                .push(format!("{value:?} came back in {packed:?}"));
                        }
                        continue;
                    }
                    let json = carried.values.get(column);
                    if json.is_none() {
                        differences
                            .entry(format!("{table}.{column}"))
                            .or_default()
                            .push(format!(
                                "{} not carried",
                                match value {
                                    Stored::Blob(_) => "a blob is",
                                    _ => "the column is",
                                }
                            ));
                        continue;
                    }
                    if let Some(difference) = json_difference(value, json) {
                        differences
                            .entry(format!("{table}.{column}"))
                            .or_default()
                            .push(format!("{value:?} {difference}"));
                    }
                }
            }
        }
    }
    for (column, found) in differences {
        let distinct: BTreeSet<_> = found.into_iter().collect();
        for difference in distinct {
            println!("DIFF record {column}: {difference}");
        }
    }
}

/// The tables a packed ride's rows are written into, each with the column that
/// names the ride.
const RIDE_TABLES: &[(&str, &str)] = &[
    ("activities", "id"),
    ("activity_bodies", "activity_id"),
    ("gps_tracks", "activity_id"),
    ("time_streams", "activity_id"),
    ("activity_streams", "activity_id"),
    ("interval_bodies", "activity_id"),
    ("ride_identity", "activity_id"),
    ("activity_census", "intervals_id"),
    ("ride_sources", "activity_id"),
];

#[test]
#[ignore = "measurement, prints what does not survive"]
fn backup_value_probe_packed_rides() {
    let mut differences: BTreeSet<String> = BTreeSet::new();
    let key = "probe-ride";
    for round in 0..rounds() {
        let from = open();
        let to = open();
        for &(table, key_column) in RIDE_TABLES {
            if round == 0 {
                let names: Vec<String> = columns(&from.db, table)
                    .iter()
                    .map(|c| c.name.clone())
                    .collect();
                println!("TRIED pack {table}: {}", names.join(", "));
            }
            let mut fixed = vec![(key_column, Sql::Text(key.into()))];
            if matches!(table, "activities" | "activity_bodies") {
                fixed.push(("intervals_id", Sql::Text(key.into())));
            }
            from.db
                .execute(
                    &format!("DELETE FROM {table} WHERE {key_column} = ?1"),
                    [key],
                )
                .unwrap();
            if let Err(error) = insert_edge_row(&from.db, table, round, &fixed) {
                println!("REFUSED pack {table} round {round}: {error}");
            }
        }
        let packed = match packed_entries(&from.db, key).map(|entries| {
            entries
                .into_iter()
                .find_map(|(kind, bytes)| (kind == EntryKind::StreamsBin).then_some(bytes))
        }) {
            Ok(Some(bytes)) => bytes,
            Ok(None) => {
                println!("DIFF pack round {round}: the ride packed as nothing");
                continue;
            }
            Err(error) => {
                println!("DIFF pack round {round}: packing failed: {error}");
                continue;
            }
        };
        let ride = unpack_rows(&packed).unwrap();
        match store_packed_ride(&to.db, &ride) {
            Ok(true) => {}
            other => {
                println!("DIFF pack round {round}: storing answered {other:?}");
                continue;
            }
        }
        for &(table, key_column) in RIDE_TABLES {
            let query = format!("SELECT * FROM {table} WHERE {key_column} = '{key}' ORDER BY 1, 2");
            let before = dump(&from.db, &query);
            let after = dump(&to.db, &query);
            if before.len() != after.len() {
                differences.insert(format!(
                    "{table}: {} rows stored, {} restored",
                    before.len(),
                    after.len()
                ));
                continue;
            }
            for (before, after) in before.iter().zip(&after) {
                for (column, value) in before {
                    if after.get(column) != Some(value) {
                        differences.insert(format!(
                            "{table}.{column}: {value:?} came back {:?}",
                            after.get(column)
                        ));
                    }
                }
            }
        }
    }
    for difference in differences {
        println!("DIFF pack {difference}");
    }
}

#[test]
#[ignore = "measurement, prints what does not survive"]
fn backup_value_probe_table_files() {
    use super::tables::{TableClass, declared_tables};
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("library.zip");
    let key = "probe-ride";
    let mut differences: BTreeSet<String> = BTreeSet::new();
    let packed: Vec<&str> = RIDE_TABLES.iter().map(|(table, _)| *table).collect();
    for table in declared_tables() {
        if table.class != TableClass::Mirror || packed.contains(&table.name) {
            continue;
        }
        let engine = open();
        let db = &engine.db;
        let table_columns = columns(db, table.name);
        if table_columns.is_empty() {
            continue;
        }
        let keyed = table_columns.iter().any(|c| c.name == "activity_id");
        let names: Vec<String> = table_columns.iter().map(|c| c.name.clone()).collect();
        println!("TRIED table file {}: {}", table.name, names.join(", "));
        db.execute(
            "INSERT INTO activity_bodies (activity_id, date, raw, intervals_id)
             VALUES (?1, 1700000000, '{\"type\":\"Ride\"}', ?1)",
            [key],
        )
        .unwrap();
        for round in 0..rounds() {
            db.execute(&format!("DELETE FROM {}", table.name), [])
                .unwrap();
            let fixed = if keyed {
                vec![("activity_id", Sql::Text(key.into()))]
            } else {
                Vec::new()
            };
            if let Err(error) = insert_edge_row(db, table.name, round, &fixed) {
                println!("REFUSED table file {} round {round}: {error}", table.name);
                continue;
            }
            let stored = dump(db, &format!("SELECT * FROM {}", table.name));
            if let Err(error) = write_library_export_narrowed(
                db,
                path.to_str().unwrap(),
                LibraryExportOptions {
                    since: None,
                    until: None,
                    form: LibraryExportForm::Decrypted,
                },
                &Default::default(),
                None,
                &Default::default(),
            ) {
                differences.insert(format!(
                    "{} round {round}: export failed: {error}",
                    table.name
                ));
                continue;
            }
            let mut archive = zip::ZipArchive::new(std::fs::File::open(&path).unwrap()).unwrap();
            let base = if keyed {
                format!("rides/{key}/tables/{}", table.name)
            } else {
                format!("tables/{}", table.name)
            };
            let mut entry = |name: String| -> Option<Vec<u8>> {
                let mut bytes = Vec::new();
                archive
                    .by_name(&name)
                    .ok()?
                    .read_to_end(&mut bytes)
                    .unwrap();
                Some(bytes)
            };
            let Some(lines) = entry(format!("{base}.jsonl")) else {
                differences.insert(format!("{} round {round}: no table file", table.name));
                continue;
            };
            let blobs = entry(format!("{base}.bin")).unwrap_or_default();
            let carried: Vec<Value> = lines
                .split(|b| *b == b'\n')
                .filter(|line| !line.is_empty())
                .map(|line| serde_json::from_slice(line).unwrap())
                .collect();
            if carried.len() != stored.len() {
                differences.insert(format!(
                    "{} round {round}: {} stored, {} carried",
                    table.name,
                    stored.len(),
                    carried.len()
                ));
                continue;
            }
            for (stored, carried) in stored.iter().zip(&carried) {
                for (column, value) in stored {
                    let json = carried.get(column);
                    if let Stored::Blob(bytes) = value {
                        let named = json.and_then(|v| v.get("blob")).and_then(|blob| {
                            let offset = usize::try_from(blob.get("offset")?.as_u64()?).ok()?;
                            let len = usize::try_from(blob.get("len")?.as_u64()?).ok()?;
                            blobs.get(offset..offset + len)
                        });
                        if named != Some(bytes.as_slice()) {
                            differences
                                .insert(format!("{}.{column}: {value:?} not carried", table.name));
                        }
                        continue;
                    }
                    if let Some(difference) = json_difference(value, json) {
                        differences
                            .insert(format!("{}.{column}: {value:?} {difference}", table.name));
                    }
                }
            }
        }
    }
    for difference in differences {
        println!("DIFF table file {difference}");
    }
}

/// How often a float printed by the JSON writer parses back to other bits.
#[test]
#[ignore = "measurement, prints what does not survive"]
fn backup_value_probe_float_text() {
    let mut state = 0x9e37_79b9_7f4a_7c15_u64;
    let mut next = move || {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        state
    };
    let report = |name: &str, values: &mut dyn FnMut() -> f64| {
        let (mut tried, mut moved, mut first) = (0u32, 0u32, None);
        while tried < 1_000_000 {
            let value = values();
            if !value.is_finite() {
                continue;
            }
            tried += 1;
            let text = serde_json::to_string(&value).unwrap();
            let back: f64 = serde_json::from_str(&text).unwrap();
            if back.to_bits() != value.to_bits() {
                moved += 1;
                first.get_or_insert((value.to_bits(), back.to_bits(), text));
            }
        }
        println!("FLOAT {name}: {moved} of {tried} parse back to other bits, first {first:x?}");
    };
    let body = serde_json::to_string(
        &(0..2_000_000)
            .map(|_| (next() >> 11) as f64 / (1u64 << 53) as f64 * 180.0 - 90.0)
            .collect::<Vec<f64>>(),
    )
    .unwrap();
    let started = std::time::Instant::now();
    let parsed: Vec<f64> = serde_json::from_str(&body).unwrap();
    println!(
        "FLOAT parse of {} floats with every digit, {} B: {:?}",
        parsed.len(),
        body.len(),
        started.elapsed()
    );
    report("any bit pattern", &mut || f64::from_bits(next()));
    report("a degree with every digit", &mut || {
        (next() >> 11) as f64 / (1u64 << 53) as f64 * 180.0 - 90.0
    });
    report("metres, a sum of float steps", &mut || {
        (0..(next() % 50 + 1))
            .map(|_| (next() % 100_000) as f64 * 0.001)
            .sum()
    });
    report("pounds to kilograms", &mut || {
        (next() % 2000) as f64 * 0.25 * 0.453_592_37
    });
    report("one decimal", &mut || (next() % 100_000) as f64 / 10.0);
    report("six decimals", &mut || (next() % 180_000_000) as f64 / 1e6);
}

/// A stored line goes out as JSON text and is encoded again on restore.
#[test]
#[ignore = "measurement, prints what does not survive"]
fn backup_value_probe_line_blobs() {
    use super::codec;
    let mut state = 0x2545_f491_4f6c_dd1d_u64;
    let mut next = move || {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        state
    };
    let (mut lines, mut moved) = (0u32, 0u32);
    for line in 0..2_000 {
        let points: Vec<crate::GpsPoint> = (0..100)
            .map(|_| crate::GpsPoint {
                latitude: (next() >> 11) as f64 / (1u64 << 53) as f64 * 170.0 - 85.0,
                longitude: (next() >> 11) as f64 / (1u64 << 53) as f64 * 360.0 - 180.0,
                elevation: match line % 3 {
                    0 => None,
                    1 => Some((next() % 90_000) as f64 * 0.1 - 400.0),
                    _ => (next() % 2 == 0).then(|| (next() % 9_000_000) as f64 * 0.001),
                },
            })
            .collect();
        let stored = codec::serialize_track_points(&points);
        let json = serde_json::to_string(&codec::deserialize_points(&stored).unwrap()).unwrap();
        let read: Vec<crate::GpsPoint> = serde_json::from_str(&json).unwrap();
        lines += 1;
        if codec::serialize_track_points(&read) != stored {
            moved += 1;
        }
    }
    println!("LINE quantised track blob: {moved} of {lines} lines restore as other bytes");
    let legacy = codec::serialize_points(&[crate::GpsPoint {
        latitude: 46.519_653_123_456_789,
        longitude: 6.632_273_987_654_321,
        elevation: Some(372.123_456),
    }])
    .unwrap();
    let json = serde_json::to_string(&codec::deserialize_points(&legacy).unwrap()).unwrap();
    let read: Vec<crate::GpsPoint> = serde_json::from_str(&json).unwrap();
    println!(
        "LINE full-precision blob: stored {:?}, restores as {:?}",
        codec::deserialize_points(&legacy).unwrap(),
        codec::deserialize_points(&codec::serialize_track_points(&read)).unwrap()
    );
}
