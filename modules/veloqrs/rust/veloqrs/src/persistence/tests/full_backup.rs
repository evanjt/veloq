//! Scenario: an athlete backs up a library that holds a row in every table a
//! backup is meant to give back, and restores it on a fresh install with no
//! network.
//!
//! Expected behaviour: every Record, Mirror and Device row comes back as it
//! was, every Derived row comes back once the engine derives again, and every
//! section and route is shown under the number it had. A value compares bit
//! for bit: a float by its bits, a NULL apart from an empty string, a blob by
//! its bytes. A difference the design allows is one line of `ALLOWED` with its
//! reason, and a line that no longer occurs fails the test, so the list only
//! shrinks.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use rusqlite::Connection;
use rusqlite::types::ValueRef;
use tracematch::GpsPoint;

use super::PersistentEngine;
use super::archive_import::{ArchiveKey, import_rides, prepare};
use super::export::BulkExportProgress;
use super::library_export::{LibraryExportForm, LibraryExportOptions, write_library_export};
use super::library_export_tests::{RECOVERY_KEY, sealing};
use super::record_backup::is_record_setting;
use super::tables::{Table, TableClass, declared_tables};

const ATHLETE: &str = "i-athlete";
const DAY: i64 = 86_400;
/// 2024-03-04, a Monday, at 08:00 UTC.
const FIRST_START: i64 = 1_709_539_200;

/// The rides that share one road, so a detect cuts a section and a route
/// from them.
const ROAD_RIDES: [&str; 4] = ["i101", "i102", "i103", "i104"];
/// A strength activity from intervals.icu.
const STRENGTH: &str = "i201";
/// A pool swim from intervals.icu.
const SWIM: &str = "i301";
/// A ride about fifty metres off the road, which no detect takes into the
/// hand-cut section and the athlete attached to it by hand.
const WIDE_RIDE: &str = "i105";

// ---------------------------------------------------------------------------
// The library
// ---------------------------------------------------------------------------

/// One road, ridden a metre or two over each time.
fn road(n: usize) -> Vec<GpsPoint> {
    (0..200)
        .map(|p| GpsPoint {
            latitude: 46.0 + f64::from(p) * 0.000_1,
            longitude: 7.0 + n as f64 * 0.000_02,
            elevation: Some(500.0 + f64::from(p) * 0.5),
        })
        .collect()
}

/// The road, about fifty metres to the east.
fn wide_road() -> Vec<GpsPoint> {
    road(0)
        .into_iter()
        .map(|p| GpsPoint {
            longitude: p.longitude + 0.000_7,
            ..p
        })
        .collect()
}

fn body(id: &str, sport: &str, name: &str, start: i64) -> String {
    serde_json::json!({
        "id": id,
        "type": sport,
        "name": name,
        "start_date_local": chrono::DateTime::from_timestamp(start, 0)
            .unwrap()
            .format("%Y-%m-%dT%H:%M:%S")
            .to_string(),
        "distance": 2_900.5,
        "moving_time": 600,
        "icu_training_load": 42,
    })
    .to_string()
}

/// Store what a sync stores for one activity: the census row, the body with
/// its figures, and the track, series, laps and cached pull of its detail.
fn sync_activity(
    engine: &mut PersistentEngine,
    id: &str,
    sport: &str,
    name: &str,
    start: i64,
    track: Option<&[GpsPoint]>,
) {
    engine
        .record_activity_census(
            ATHLETE,
            &[crate::net::types::ActivityCensusEntry {
                id: id.to_string(),
                start_date_local: Some(
                    chrono::DateTime::from_timestamp(start, 0)
                        .unwrap()
                        .format("%Y-%m-%dT%H:%M:%S")
                        .to_string(),
                ),
                icu_sync_date: Some("2024-03-10T10:00:00Z".to_string()),
                has_latlng: track.is_some(),
                ..Default::default()
            }],
        )
        .unwrap();
    let raw = body(id, sport, name, start);
    engine
        .store_synced_activity_bodies(
            ATHLETE,
            &[(id.to_string(), start, raw.clone())],
            &[id.to_string()],
            vec![crate::net::intervals::metrics_from_body(&raw, start, id).unwrap()],
        )
        .unwrap();
    let Some(track) = track else {
        return;
    };
    engine
        .add_activity(id.to_string(), track.to_vec(), sport.to_string())
        .unwrap();
    engine
        .record_elevation_state(&[(id.to_string(), super::ELEVATION_STATE_UNAVAILABLE)])
        .unwrap();
    let count = track.len();
    let times: Vec<u32> = (0..count as u32).map(|i| i * 2).collect();
    engine.store_time_stream(id, &times).unwrap();
    let watts: Vec<f64> = (0..count).map(|i| 180.0 + (i % 40) as f64).collect();
    let heartrate: Vec<f64> = (0..count).map(|i| 130.0 + (i % 20) as f64).collect();
    let pull = serde_json::json!([
        {"type": "watts", "data": watts},
        {"type": "heartrate", "data": heartrate},
    ])
    .to_string();
    engine
        .set_stream_body(id, "watts,heartrate", &pull)
        .unwrap();
    engine
        .set_interval_body(
            id,
            &serde_json::json!({
                "icu_intervals": [{"type": "WORK", "start_index": 10, "end_index": 90,
                                   "average_watts": 201.5}],
                "icu_groups": [],
            })
            .to_string(),
        )
        .unwrap();
}

/// A detect the caller blocks on and applies, the record rows that wait for
/// ground placed on it, the stored ranking inputs brought up to the
/// traversals they changed, and the pass that summarises each ride's curves.
fn derive(engine: &mut PersistentEngine) {
    crate::test_globals::wait_for_regroup_workers();
    let (main, update) = engine.detect_sections_background().recv_with_cache();
    let (sections, processed) = main.expect("the detect ran");
    engine
        .apply_sections_with_cache(sections, update)
        .expect("apply");
    engine
        .save_processed_activity_ids(&processed)
        .expect("processed ids");
    engine.retry_record_restore().expect("placing waiting rows");
    engine.refresh_section_rank_inputs();
    let mut attempted = std::collections::HashSet::new();
    while engine
        .backfill_curve_figures_page(&mut attempted, 50)
        .expect("curve figures")
        > 0
    {}
}

/// A library holding a row in every Record, Mirror and Device table, each
/// written by the call the app makes.
fn library(path: &Path) -> PersistentEngine {
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    engine.set_setting("__athlete_id", ATHLETE).unwrap();
    engine.set_setting("units", "imperial").unwrap();
    let mut config = engine.get_section_config();
    config.min_activities = 3;
    engine.set_section_config(config).unwrap();

    // A fortnight apart: the same rides two days apart cut no section.
    for (n, id) in ROAD_RIDES.iter().enumerate() {
        let start = FIRST_START + n as i64 * 14 * DAY;
        sync_activity(
            &mut engine,
            id,
            "Ride",
            &format!("Lake road {n}"),
            start,
            Some(&road(n)),
        );
    }
    sync_activity(
        &mut engine,
        STRENGTH,
        "WeightTraining",
        "Gym",
        FIRST_START + DAY,
        None,
    );

    sync_activity(
        &mut engine,
        WIDE_RIDE,
        "Ride",
        "Lake road, other lane",
        FIRST_START + 60 * DAY,
        Some(&wide_road()),
    );
    sync_activity(
        &mut engine,
        SWIM,
        "Swim",
        "Pool",
        FIRST_START + 3 * DAY,
        None,
    );
    engine
        .settle_pool_swim(
            SWIM,
            &crate::fit::FitPoolSwim {
                pool_length_m: Some(25.0),
                lengths: (0..4)
                    .map(|i| crate::fit::FitPoolLength {
                        start_time: Some(FIRST_START + 3 * DAY + i * 30),
                        total_elapsed_time: Some(29.5),
                        total_timer_time: Some(29.5),
                        length_type: Some(1),
                        swim_stroke: Some(0),
                        total_strokes: Some(14),
                        avg_speed: Some(0.85),
                    })
                    .collect(),
            },
        )
        .unwrap();
    engine
        .store_exercise_sets(
            STRENGTH,
            &(0..4)
                .map(|order| crate::fit::FitExerciseSet {
                    set_order: order,
                    exercise_category: 23,
                    exercise_name: Some(2),
                    set_type: 0,
                    repetitions: Some(8),
                    weight_kg: Some(40.0),
                    duration_secs: None,
                    start_time: None,
                    corrected_from: None,
                })
                .collect::<Vec<_>>(),
        )
        .unwrap();
    sync_profile(&mut engine);

    derive(&mut engine);
    athlete_work(&mut engine);
    handset(&engine, path);
    derive(&mut engine);
    engine
}

/// What a sync stores beside the activities: the athlete's profile and sport
/// settings, wellness days, the calendar, the curves and the fitness markers.
fn sync_profile(engine: &mut PersistentEngine) {
    engine
        .set_athlete_profile(r#"{"id":"i-athlete","name":"Test Rider","sex":"F","weight":61.5}"#)
        .unwrap();
    engine
        .set_sport_settings(r#"[{"types":["Ride"],"ftp":250,"lthr":165,"max_hr":188}]"#)
        .unwrap();
    engine
        .upsert_wellness(&[super::wellness::WellnessRow {
            date: "2024-03-05".to_string(),
            ctl: Some(40.25),
            atl: Some(52.5),
            ramp_rate: Some(1.5),
            hrv: Some(61.0),
            resting_hr: Some(48.0),
            weight: Some(61.5),
            sleep_secs: None,
            sleep_score: Some(81.0),
            soreness: Some(2),
            fatigue: Some(3),
            stress: None,
            mood: Some(4),
            motivation: Some(4),
            raw: Some(r#"{"id":"2024-03-05","ctl":40.25}"#.to_string()),
        }])
        .unwrap();
    engine
        .replace_calendar_events(
            FIRST_START,
            FIRST_START + 60 * DAY,
            &[(
                "e-77".to_string(),
                FIRST_START + 20 * DAY,
                r#"{"id":77,"category":"WORKOUT","name":"Tempo"}"#.to_string(),
            )],
        )
        .unwrap();
    engine
        .set_curve_body(
            super::bodies::CurveKind::Power,
            "Ride",
            42,
            false,
            r#"{"list":[{"secs":[1,5,60],"values":[900,700,320]}]}"#,
        )
        .unwrap();
    engine.save_pace_snapshot("Run", 4.1, Some(210.0), Some(0.99), FIRST_START, 42);
    engine
        .set_eftp_change(ROAD_RIDES[0], FIRST_START, 262.0, 3.5, "Lake road 0")
        .unwrap();
}

/// What the athlete made on top of what intervals.icu holds.
fn athlete_work(engine: &mut PersistentEngine) {
    let now = FIRST_START + 70 * DAY;
    let section: String = engine
        .db
        .query_row(
            "SELECT id FROM sections WHERE section_type = 'auto'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    engine
        .set_section_name(&section, Some("Lake climb"))
        .unwrap();
    let version: i64 = engine
        .db
        .query_row(
            "SELECT MAX(version) FROM section_geometry WHERE section_id = ?1",
            [&section],
            |r| r.get(0),
        )
        .unwrap();
    assert!(engine.pin_section_geometry(&section, version).unwrap());
    let track = engine.get_gps_track(ROAD_RIDES[0]).unwrap();
    let cut = track[40..=120].to_vec();
    let custom = engine
        .create_section(crate::sections::CreateSectionParams {
            sport_type: "Ride".to_string(),
            distance_meters: tracematch::matching::calculate_route_distance(&cut),
            polyline: cut,
            name: Some("Bridge sprint".to_string()),
            source_activity_id: Some(ROAD_RIDES[0].to_string()),
            start_index: Some(40),
            end_index: Some(120),
        })
        .unwrap();
    assert!(
        engine
            .rematch_activity_to_section(WIDE_RIDE, &custom)
            .unwrap()
    );
    let route: String = engine
        .db
        .query_row("SELECT id FROM route_groups ORDER BY id LIMIT 1", [], |r| {
            r.get(0)
        })
        .unwrap();
    engine.set_route_name(&route, Some("Lake loop")).unwrap();

    engine.set_heatmap_hidden(ROAD_RIDES[2], true).unwrap();
    engine
        .set_activity_edit(
            ROAD_RIDES[0],
            &super::activity::edits::ActivityEdit {
                name: Some("Morning lake road".to_string()),
                sport: None,
                description: Some("Windy".to_string()),
                rpe: Some(6),
            },
        )
        .unwrap();
    engine
        .set_activity_labels(
            &[ROAD_RIDES[0].to_string(), ROAD_RIDES[1].to_string()],
            &["Commute".to_string()],
            &[],
        )
        .unwrap();
    super::exercise_corrections::correct(&engine.db, STRENGTH, &[1, 2], 28, Some(3)).unwrap();
    super::library_sources::add(
        &engine.db,
        super::library_sources::FfiSourceKind::Intervals,
        Some(super::library_sources::FfiSourceScheme::ApiKey),
        Some(ATHLETE),
        now,
    )
    .unwrap();
    super::fitness::sport_settings::set_threshold_override(
        &engine.db,
        "Ride",
        super::fitness::sport_settings::ThresholdField::Ftp,
        Some(265.0),
        None,
    )
    .unwrap();
    super::fitness::zone_settings::set_zones(
        &engine.db,
        "Ride",
        super::fitness::zone_settings::ZoneKind::Power,
        Some(&[55.0, 75.0, 90.0, 105.0, 120.0, 150.0, 999.0]),
    )
    .unwrap();
    super::saved_views::save(&engine.db, "Lake rides", "#/routes?sport=Ride", now).unwrap();

    engine
        .start_live_strength_session(&crate::strength::live_edit::StartFrom::Blank, now)
        .unwrap();
    engine
        .edit_live_strength_session(&crate::strength::live_edit::LiveEdit::Begin, now)
        .unwrap();
    assert!(engine.record_live_heart_rate(118, now + 30).unwrap());
    let live = engine.live_strength_session().unwrap().unwrap();
    engine
        .save_strength_session(&super::strength::sessions::StrengthSession {
            kind: super::strength::sessions::SessionKind::Finished,
            name: Some("Legs".to_string()),
            started_at: Some(now),
            ended_at: Some(now + 1800),
            exercises: vec![super::strength::sessions::SessionExercise {
                exercise_category: 28,
                exercise_name: Some(3),
                group_no: Some(1),
                rest_secs: Some(90),
                sets: vec![super::strength::sessions::SessionSet {
                    reps: Some(10),
                    weight_kg: Some(60.0),
                    side: Some("left".to_string()),
                    planned_reps: Some(10),
                    planned_weight_kg: Some(60.0),
                    done: true,
                    done_at: Some(now + 120),
                    ..Default::default()
                }],
            }],
            groups: vec![super::strength::sessions::SessionGroup {
                group_no: 1,
                rest_secs: Some(120),
            }],
            rests: vec![super::strength::sessions::SessionRest {
                started_at: Some(now + 130),
                duration_secs: Some(88.5),
            }],
            ..live
        })
        .unwrap();
}

/// What this handset holds and no account does.
fn handset(engine: &PersistentEngine, path: &Path) {
    let now = FIRST_START + 70 * DAY;
    let fit = path.with_file_name("recording.fit");
    std::fs::write(&fit, b"recorded").unwrap();
    engine
        .insert_recording(&super::recordings::FfiRecordingEntry {
            id: "rec-1".to_string(),
            kind: "fit".to_string(),
            fit_path: fit.to_str().unwrap().to_string(),
            streams_path: None,
            activity_type: "Ride".to_string(),
            name: "Evening spin".to_string(),
            start_time: (now * 1000) as f64,
            duration_seconds: 1800.0,
            distance_meters: 12_000.0,
            elevation_gain: Some(80.0),
            avg_heartrate: Some(131.0),
            paired_event_id: None,
            created_at: (now * 1000 + 1_900_000) as f64,
            upload_status: "pending".to_string(),
            retry_count: 0,
            last_attempt_at: None,
            last_error: None,
            intervals_activity_id: None,
            engine_activity_id: None,
            engine_reconciled: false,
            athlete_id: Some(ATHLETE.to_string()),
            notes: Some("Felt fresh".to_string()),
            rpe: Some(4),
            rpe_sent: false,
        })
        .unwrap();
    super::linked_devices::store_identity_if_absent(&engine.db, b"CERTIFICATE").unwrap();
    super::linked_devices::spend_secret(&engine.db, b"spent-secret", now + DAY, now).unwrap();
    super::link_wakes::sending(&engine.db, "link-1", &[7; 32], now + DAY).unwrap();
}

// ---------------------------------------------------------------------------
// Backup and restore
// ---------------------------------------------------------------------------

fn back_up(engine: &PersistentEngine, dir: &Path, form: LibraryExportForm) -> PathBuf {
    let path = dir.join("library.zip");
    let sealing = sealing();
    write_library_export(
        &engine.db,
        path.to_str().unwrap(),
        LibraryExportOptions {
            since: None,
            until: None,
            form,
        },
        (form == LibraryExportForm::Encrypted).then_some(&sealing),
        &BulkExportProgress::default(),
    )
    .unwrap();
    path
}

fn restore(archive: &Path, dir: &Path, form: LibraryExportForm) -> PersistentEngine {
    let path = dir.join("restored.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    let key = match form {
        LibraryExportForm::Encrypted => ArchiveKey::Secret(RECOVERY_KEY.as_bytes()),
        _ => ArchiveKey::None,
    };
    let prepared = prepare(archive, key).unwrap();
    let record = prepared
        .record
        .as_ref()
        .expect("the archive holds a record");
    engine
        .restore_record_payload(record.payload.clone())
        .unwrap();
    let rides = import_rides(&engine.db, archive, &prepared, &mut |name, _| {
        panic!("{name} holds no rows, every ride of this library has them")
    })
    .unwrap();
    assert_eq!(rides.refused, 0, "a ride was refused");
    // The rides land on the database and not in this engine's own tables, so
    // the library is opened again, as the next launch opens it.
    drop(engine);
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    engine.load().unwrap();
    derive(&mut engine);
    engine
}

// ---------------------------------------------------------------------------
// The comparison
// ---------------------------------------------------------------------------

/// One table's rows, each keyed by its primary key, as column and value.
type Rows = BTreeMap<String, BTreeMap<String, String>>;

fn canonical(value: ValueRef<'_>) -> String {
    match value {
        ValueRef::Null => "NULL".to_string(),
        ValueRef::Integer(i) => format!("int {i}"),
        ValueRef::Real(f) => format!("real {:016x} ({f})", f.to_bits()),
        ValueRef::Text(t) => format!("text {:?}", String::from_utf8_lossy(t)),
        ValueRef::Blob(b) => {
            let hex: String = b.iter().map(|byte| format!("{byte:02x}")).collect();
            format!("blob {hex}")
        }
    }
}

fn columns(db: &Connection, table: &str) -> Vec<(String, i64)> {
    let mut statement = db
        .prepare(&format!(
            "SELECT name, pk FROM pragma_table_info('{table}')"
        ))
        .unwrap();
    statement
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

fn dump(db: &Connection, table: &str) -> Rows {
    let columns = columns(db, table);
    let mut keys: Vec<(i64, &str)> = columns
        .iter()
        .filter(|(_, pk)| *pk > 0)
        .map(|(name, pk)| (*pk, name.as_str()))
        .collect();
    keys.sort_unstable();
    let keys: Vec<&str> = keys.into_iter().map(|(_, name)| name).collect();
    let mut statement = db.prepare(&format!("SELECT * FROM {table}")).unwrap();
    let mut rows = statement.query([]).unwrap();
    let mut out = Rows::new();
    while let Some(row) = rows.next().unwrap() {
        let values: BTreeMap<String, String> = columns
            .iter()
            .enumerate()
            .map(|(i, (name, _))| (name.clone(), canonical(row.get_ref(i).unwrap())))
            .collect();
        let key = if keys.is_empty() {
            values.values().cloned().collect::<Vec<_>>().join(" | ")
        } else {
            keys.iter()
                .map(|k| values[*k].clone())
                .collect::<Vec<_>>()
                .join(" | ")
        };
        let mut unique = key.clone();
        let mut n = 1;
        while out.contains_key(&unique) {
            n += 1;
            unique = format!("{key} #{n}");
        }
        out.insert(unique, values);
    }
    out
}

fn rows_of(db: &Connection, table: &str) -> i64 {
    db.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
        .unwrap()
}

/// A column of a table that came back different, or `ROWS` for rows that
/// came back missing or extra.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
struct Difference {
    table: String,
    column: String,
}

const ROWS: &str = "(rows)";

/// The ids a library minted for its sections and routes, by the number the
/// athlete sees each under.
fn numbered(db: &Connection) -> BTreeMap<(String, i64), String> {
    let mut out = BTreeMap::new();
    for (kind, table, column) in [
        ("section", "section_numbers", "section_id"),
        ("route", "route_numbers", "route_id"),
    ] {
        let mut statement = db
            .prepare(&format!("SELECT {column}, number FROM {table}"))
            .unwrap();
        let pairs: Vec<(String, i64)> = statement
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        for (id, number) in pairs {
            out.insert((kind.to_string(), number), id);
        }
    }
    out
}

/// Each id the restored library minted, mapped to the id the backed-up
/// library showed under the same number, and each section intent a restore
/// placed, which it keeps under its old id with `ri_` before it to mark it as
/// placed by a restore.
fn id_map(before: &Connection, after: &Connection) -> Vec<(String, String)> {
    let shown = numbered(before);
    let mut map: Vec<(String, String)> = numbered(after)
        .iter()
        .filter_map(|(number, new)| shown.get(number).map(|old| (new.clone(), old.clone())))
        .filter(|(new, old)| new != old)
        .collect();
    let intents = |db: &Connection| -> BTreeSet<String> {
        let mut statement = db.prepare("SELECT id FROM section_intents").unwrap();
        statement
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap()
    };
    let placed = intents(after);
    map.extend(
        intents(before)
            .into_iter()
            .map(|old| (format!("ri_{old}"), old))
            .filter(|(new, _)| placed.contains(new)),
    );
    // The longest first, so an id inside another is never rewritten first.
    map.sort_by_key(|(new, _)| std::cmp::Reverse(new.len()));
    map
}

fn translated(rows: Rows, map: &[(String, String)]) -> Rows {
    if map.is_empty() {
        return rows;
    }
    let swap = |text: &str| -> String {
        let mut text = text.to_string();
        for (new, old) in map {
            text = text.replace(new.as_str(), old.as_str());
        }
        text
    };
    rows.into_iter()
        .map(|(key, values)| {
            (
                swap(&key),
                values.into_iter().map(|(c, v)| (c, swap(&v))).collect(),
            )
        })
        .collect()
}

/// The rows of a table a restore is held to: every row of what the athlete
/// made, what intervals.icu holds, what this handset holds and what the
/// engine derives from them, and the settings a record carries. `None` for an
/// id registry or the store's own bookkeeping, which is read only through
/// the ids and numbers the athlete sees.
fn kept_rows(db: &Connection, table: &Table) -> Option<Rows> {
    match table.class {
        TableClass::Record | TableClass::Mirror | TableClass::Device | TableClass::Derived => {
            Some(dump(db, table.name))
        }
        TableClass::Meta if table.name == "settings" => {
            let mut statement = db.prepare("SELECT key FROM settings").unwrap();
            let carried: BTreeSet<String> = statement
                .query_map([], |r| r.get::<_, String>(0))
                .unwrap()
                .collect::<Result<Vec<_>, _>>()
                .unwrap()
                .into_iter()
                .filter(|key| is_record_setting(key))
                .map(|key| format!("text {key:?}"))
                .collect();
            let mut rows = dump(db, table.name);
            rows.retain(|_, values| carried.contains(&values["key"]));
            Some(rows)
        }
        TableClass::Meta | TableClass::Identity => None,
    }
}

fn differences(
    before: &Connection,
    after: &Connection,
    compared: &dyn Fn(&Table) -> bool,
    report: &mut Vec<String>,
) -> BTreeSet<Difference> {
    let map = id_map(before, after);
    let mut found = BTreeSet::new();
    for table in declared_tables().iter().filter(|t| compared(t)) {
        let (Some(old), Some(new)) = (kept_rows(before, table), kept_rows(after, table)) else {
            continue;
        };
        let new = translated(new, &map);
        for (key, values) in &old {
            match new.get(key) {
                None => {
                    found.insert(Difference {
                        table: table.name.to_string(),
                        column: ROWS.to_string(),
                    });
                    report.push(format!("{}: missing {key}", table.name));
                }
                Some(restored) => {
                    for (column, value) in values {
                        let back = restored.get(column).map_or("(no column)", String::as_str);
                        if back != value {
                            found.insert(Difference {
                                table: table.name.to_string(),
                                column: column.clone(),
                            });
                            report.push(format!(
                                "{}.{column} at {key}: {} became {}",
                                table.name,
                                short(value),
                                short(back)
                            ));
                        }
                    }
                }
            }
        }
        for key in new.keys().filter(|key| !old.contains_key(*key)) {
            found.insert(Difference {
                table: table.name.to_string(),
                column: ROWS.to_string(),
            });
            report.push(format!("{}: extra {key}", table.name));
        }
    }
    found
}

fn short(value: &str) -> String {
    if value.len() > 120 {
        format!("{}…", &value[..value.floor_char_boundary(120)])
    } else {
        value.to_string()
    }
}

/// The numbers the athlete sees each section and route under, and how many.
fn shown_numbers(db: &Connection) -> BTreeSet<(String, i64)> {
    numbered(db).into_keys().collect()
}

// ---------------------------------------------------------------------------
// What the design allows
// ---------------------------------------------------------------------------

/// A difference a restore makes today: the table, the column or `ROWS`, and
/// the behaviour behind it. Both forms of the backup make the same ones. A
/// line goes when its behaviour is fixed, and the test fails until it does.
type Allowed = (&'static str, &'static str, &'static str);

const NOT_CARRIED: &str = "a library-wide mirror table travels in no sealed object, and the \
    import reads no table file of an open export";
const WELLNESS: &str = "wellness and the athlete profile travel in no backup object";
const PLACED_AS_NEW: &str = "a restored section is placed as a new one: the ledger gains a \
    taken name and a second formed row, the pin moves to a new geometry version of the same \
    ground, and the pin, the ledger and a hand-cut section take the restore's time";
const STORED_HERE: &str = "when this device stored the row: a pack carries none, and no \
    reader orders or dates by it";
const DETECTED_HERE: &str = "when and how this library's own detect ran, which a restored \
    library records for its own runs; nothing shows it";
const HANDSET: &str = "this handset's own, which a backup never carries";

const ALLOWED: &[Allowed] = &[
    ("athlete_profile", ROWS, WELLNESS),
    ("wellness", ROWS, WELLNESS),
    ("sport_settings", ROWS, NOT_CARRIED),
    ("calendar_event_bodies", ROWS, NOT_CARRIED),
    ("curve_bodies", ROWS, NOT_CARRIED),
    ("pace_history", ROWS, NOT_CARRIED),
    (
        "stream_bodies",
        ROWS,
        "a bounded cache of the raw stream payload, which activity_streams holds decoded; \
         the pack leaves it out and the library refills it on use",
    ),
    (
        "fit_file_status",
        ROWS,
        "the pack carries a pool swim's lengths but not that its file was read, so the read \
         is owed again",
    ),
    ("section_history", ROWS, PLACED_AS_NEW),
    ("section_history", "at", PLACED_AS_NEW),
    ("section_history", "details", PLACED_AS_NEW),
    ("section_history", "geometry_version", PLACED_AS_NEW),
    ("section_history", "kind", PLACED_AS_NEW),
    ("section_pins", "created_at", PLACED_AS_NEW),
    ("section_pins", "version", PLACED_AS_NEW),
    ("section_geometry", ROWS, PLACED_AS_NEW),
    ("section_geometry", "created_at", PLACED_AS_NEW),
    ("section_geometry", "milestone", PLACED_AS_NEW),
    ("sections", "created_at", PLACED_AS_NEW),
    ("activity_streams", "updated_at", STORED_HERE),
    ("interval_bodies", "updated_at", STORED_HERE),
    ("activity_census", "census_at", STORED_HERE),
    ("settings", "updated_at", STORED_HERE),
    ("processed_activities", "processed_at", DETECTED_HERE),
    ("evidence_cache", "cache", DETECTED_HERE),
    ("evidence_cache", "updated_at", DETECTED_HERE),
    ("remote_identity", ROWS, HANDSET),
    ("remote_spent", ROWS, HANDSET),
    ("link_wakes", ROWS, HANDSET),
    (
        "recordings",
        ROWS,
        "a recording is placed onto the ride stored from it, and this library's recording \
         names a FIT file on the handset with no ride stored from it",
    ),
];

fn every_kept_table_holds_a_row(db: &Connection) {
    let empty: Vec<&str> = declared_tables()
        .iter()
        .filter(|t| {
            matches!(
                t.class,
                TableClass::Record | TableClass::Mirror | TableClass::Device
            )
        })
        .filter(|t| rows_of(db, t.name) == 0)
        .map(|t| t.name)
        .collect();
    assert!(
        empty.is_empty(),
        "the library holds no row in {empty:?}, so a restore that loses them would pass"
    );
}

fn round_trip(form: LibraryExportForm) {
    let _serial = crate::test_globals::serial_global_state();
    let source_dir = tempfile::tempdir().unwrap();
    let target_dir = tempfile::tempdir().unwrap();
    let source = library(&source_dir.path().join("library.db"));
    every_kept_table_holds_a_row(&source.db);

    let archive = back_up(&source, source_dir.path(), form);
    // A column stamped with the time of the write comes back different only
    // when the restore runs in a later second than the library was built.
    std::thread::sleep(std::time::Duration::from_millis(1_100));
    let restored = restore(&archive, target_dir.path(), form);

    assert_eq!(
        shown_numbers(&restored.db),
        shown_numbers(&source.db),
        "a section or route is shown under another number"
    );
    let mut report = Vec::new();
    let found = differences(&source.db, &restored.db, &|_| true, &mut report);
    let allowed: BTreeSet<Difference> = ALLOWED
        .iter()
        .map(|(table, column, _)| Difference {
            table: (*table).to_string(),
            column: (*column).to_string(),
        })
        .collect();
    let unexplained: Vec<&Difference> = found.difference(&allowed).collect();
    let gone: Vec<&Difference> = allowed.difference(&found).collect();
    assert!(
        unexplained.is_empty() && gone.is_empty(),
        "{form:?}: came back different, and not allowed: {unexplained:#?}\n\
         allowed and no longer different, so the line goes: {gone:#?}\n\
         every difference:\n{}",
        report.join("\n")
    );
}

#[test]
fn a_full_backup_restored_on_a_fresh_engine_gives_back_every_table() {
    for form in [LibraryExportForm::Decrypted, LibraryExportForm::Encrypted] {
        round_trip(form);
    }
}

// ---------------------------------------------------------------------------
// A backup written by the previous release
// ---------------------------------------------------------------------------

/// The library a 0.4.1 install leaves on disk, at schema 81.
const RELEASED_LIBRARY: &str = include_str!("../../../tests/fixtures/v81_library.sql");

/// A difference a restore of the previous release's backup makes beyond those
/// of `ALLOWED`: the table, the column or `ROWS`, and the behaviour behind it.
const ALLOWED_FROM_RELEASED: &[Allowed] = &[
    (
        "route_names",
        ROWS,
        "a route is named again once the re-synced rides form it, and a record carries no \
         ride",
    ),
    (
        "section_pins",
        ROWS,
        "a detected section is pinned once the re-synced rides cut it again",
    ),
    (
        "section_history",
        ROWS,
        "a detected section's history is written when the re-synced rides cut it again",
    ),
    (
        "section_intents",
        "polyline_blob",
        "the line is written again by this build's codec, whose bytes differ and whose points \
         are the same",
    ),
];

/// The library as the previous release's install holds it, opened by this
/// build, and the record backup that release's engine wrote of it, read off
/// the database at its own schema before any migration runs.
fn released_library(dir: &Path) -> (PersistentEngine, PathBuf) {
    let raw_path = dir.join("released.db");
    let raw = Connection::open(&raw_path).unwrap();
    raw.execute_batch(RELEASED_LIBRARY).unwrap();
    let payload = super::record_backup::collect_record_payload(&raw).unwrap();
    assert!(
        !payload.entries.is_empty(),
        "the released library holds no record row, so a restore that loses them would pass"
    );
    let archive = dir.join("released.zip");
    super::record_backup::write_record_zip(&payload, archive.to_str().unwrap()).unwrap();
    drop(raw);
    let mut engine = PersistentEngine::new(raw_path.to_str().unwrap()).unwrap();
    engine.load().unwrap();
    (engine, archive)
}

fn released_round_trip() {
    let form = LibraryExportForm::Decrypted;
    let _serial = crate::test_globals::serial_global_state();
    let source_dir = tempfile::tempdir().unwrap();
    let target_dir = tempfile::tempdir().unwrap();
    let (source, archive) = released_library(source_dir.path());
    let restored = restore(&archive, target_dir.path(), form);

    assert_eq!(
        shown_numbers(&restored.db),
        shown_numbers(&source.db),
        "a section or route is shown under another number"
    );
    let mut report = Vec::new();
    let found = differences(
        &source.db,
        &restored.db,
        &|table| table.class == TableClass::Record,
        &mut report,
    );
    let allowed: BTreeSet<Difference> = ALLOWED_FROM_RELEASED
        .iter()
        .map(|(table, column, _)| Difference {
            table: (*table).to_string(),
            column: (*column).to_string(),
        })
        .collect();
    let unexplained: Vec<&Difference> = found.difference(&allowed).collect();
    let gone: Vec<&Difference> = allowed.difference(&found).collect();
    assert!(
        unexplained.is_empty() && gone.is_empty(),
        "{form:?}: came back different, and not allowed: {unexplained:#?}\n\
         allowed and no longer different, so the line goes: {gone:#?}\n\
         every difference:\n{}",
        report.join("\n")
    );
    assert_eq!(
        intent_lines(&restored.db),
        intent_lines(&source.db),
        "an intent line came back with other points"
    );
}

/// Each section intent's points, by the id it had before a restore placed it.
fn intent_lines(db: &Connection) -> BTreeMap<String, Vec<(u64, u64)>> {
    let mut statement = db
        .prepare("SELECT id, kind, polyline_blob FROM section_intents")
        .unwrap();
    statement
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Vec<u8>>(2)?,
            ))
        })
        .unwrap()
        .map(|row| {
            let (id, kind, blob) = row.unwrap();
            let points = super::codec::deserialize_points(&blob).unwrap();
            let key = format!("{} {kind}", id.strip_prefix("ri_").unwrap_or(&id));
            (
                key,
                points
                    .iter()
                    .map(|p| (p.latitude.to_bits(), p.longitude.to_bits()))
                    .collect(),
            )
        })
        .collect()
}

#[test]
fn a_backup_written_by_the_previous_release_restores_the_same_library() {
    released_round_trip();
}
