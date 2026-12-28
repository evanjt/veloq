//! The upgrade each release's installs take on their next update, against the
//! library that release's engine wrote.
//!
//! Every release in `RELEASES` with a library fixture is replayed as its
//! install left it and opened by this build. Every row an athlete would miss
//! has to come through with its values, and the screens have to read it back.
//! A migration that drops or rewrites one of those rows fails here, naming the
//! table, before it reaches a device. The engine quarantines a database it
//! cannot open, so a broken upgrade would otherwise reach the athlete as a
//! working app with an empty library.

use super::migration_support::*;
use super::released_upgrades::{Snapshot, Table};
use rusqlite::Connection;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use tempfile::TempDir;
use veloqrs::PersistentEngine;

/// The tables holding what the athlete made or synced. Caches the engine
/// rebuilds on open are left out, since rewriting those loses nothing.
pub(super) const LIBRARY_TABLES: &[&str] = &[
    "activities",
    "activity_metrics",
    "gps_tracks",
    "signatures",
    "sections",
    "section_activities",
    "section_history",
    "section_geometry",
    "section_pins",
    "section_numbers",
    "section_intents",
    "route_groups",
    "route_names",
    "route_numbers",
    "activity_matches",
    "activity_bodies",
    "activity_census",
    "activity_streams",
    "settings",
    "recordings",
    "section_forced_matches",
    "activity_held_back",
    "sport_settings",
    "wellness",
    "exercise_sets",
];

/// Names `examples/released_library/main.rs` writes into every release's library.
const AUTO_SECTION_NAME: &str = "Vineyard climb";
const CUSTOM_SECTION_NAME: &str = "Lake sprint";
const RETIRED_SECTION_NAME: &str = "Old drag";
const ROUTE_ID: &str = "lib-route-1";
const ROUTE_NAME: &str = "Vineyard loop";
const RIDE_IDS: [&str; 3] = ["lib-ride-1", "lib-ride-2", "lib-ride-3"];
const RUN_ID: &str = "lib-run-1";
/// The athlete `examples/released_library/main.rs` signs every library in as.
const INVENTED_ATHLETE: &str = "i900100";

fn libraries() -> Vec<(&'static Release, &'static str)> {
    let found: Vec<_> = RELEASES
        .iter()
        .filter_map(|release| release.library.map(|sql| (release, sql)))
        .collect();
    assert!(!found.is_empty(), "no release carries a library fixture");
    found
}

fn replay(sql: &str) -> (TempDir, PathBuf) {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");
    replay_library(
        &Connection::open(&path).expect("open fixture database"),
        sql,
    );
    (dir, path)
}

fn ids(conn: &Connection, sql: &str) -> Vec<String> {
    let mut stmt = conn.prepare(sql).expect(sql);
    stmt.query_map([], |row| row.get(0))
        .expect(sql)
        .collect::<Result<_, _>>()
        .expect(sql)
}

fn one_id(conn: &Connection, sql: &str) -> String {
    let found = ids(conn, sql);
    assert_eq!(found.len(), 1, "{sql} found {found:?}");
    found.into_iter().next().unwrap()
}

/// The library's rows table by table, over every column the table has now.
fn snapshot(conn: &Connection) -> Snapshot {
    LIBRARY_TABLES
        .iter()
        .map(|table| {
            let columns = columns_of(conn, table);
            let rows = rows_of(conn, table, &columns);
            (table.to_string(), Table { columns, rows })
        })
        .collect()
}

fn open_and_load(path: &Path) -> PersistentEngine {
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open engine");
    engine.load().expect("load");
    engine
}

#[test]
fn each_release_library_is_that_release_schema_holding_no_real_athlete_data() {
    let _serial_state = super::serial_state();
    for (release, sql) in libraries() {
        let (_dir, path) = replay(sql);
        let conn = Connection::open(&path).expect("reopen");
        assert_eq!(
            user_version(&conn),
            release.user_version,
            "the {} library must replay at its own version; a dump without its trailing \
             PRAGMA replays as v0 and the whole chain runs from scratch",
            release.name
        );

        let seed_dir = TempDir::new().expect("tempdir");
        let seed = seed_at_version(&seed_dir.path().join("seed.db"), release.user_version);
        assert_eq!(
            tables_at(&conn),
            tables_at(&seed),
            "the {} library holds other tables than its migrations make",
            release.name
        );

        for table in LIBRARY_TABLES {
            assert!(
                row_count(&conn, table).is_some_and(|n| n > 0),
                "the {} library has no {table} row to carry",
                release.name
            );
        }
        assert!(
            conn.query_row(
                "SELECT COUNT(*) FROM activity_census
                 WHERE fetched_sync_date IS NOT NULL AND fetched_sync_date = icu_sync_date",
                [],
                |row| row.get::<_, i64>(0)
            )
            .is_ok_and(|n| n > 0),
            "the {} library holds no census row marked fetched at its version; a migration \
             that clears the mark would re-owe every window and pass every other check",
            release.name
        );
        assert_eq!(
            ids(
                &conn,
                "SELECT id FROM activities WHERE id NOT LIKE 'lib-%' ORDER BY id"
            ),
            Vec::<String>::new(),
            "the {} library holds activity ids it did not invent",
            release.name
        );
        assert_eq!(
            ids(
                &conn,
                &format!(
                    "SELECT value FROM settings
                     WHERE key = '__athlete_id' AND value <> '{INVENTED_ATHLETE}'"
                )
            ),
            Vec::<String>::new(),
            "the {} library holds a real athlete id",
            release.name
        );
    }
}

/// Scenario: a release library opens on this build, its sport settings
/// stored as the athlete endpoint sends them, a list of entries.
/// Expected behaviour: the thresholds screen reads each sport's zones from that
/// entry rather than falling back to the default bands, so every figure a zone
/// feeds is the athlete's own.
#[test]
fn each_release_library_reads_its_zones_from_its_sport_settings() {
    let _serial_state = super::serial_state();
    for (release, sql) in libraries() {
        let (_dir, path) = replay(sql);
        let engine = open_and_load(&path);
        let screen = engine.thresholds_screen_data();
        for sport in ["Ride", "Run"] {
            let card = screen
                .sports
                .iter()
                .find(|card| card.sport == sport)
                .unwrap_or_else(|| panic!("{}: no {sport} card", release.name));
            assert_eq!(
                card.hr_zones.source,
                veloqrs::FfiZoneSource::SportSettings,
                "{}: the {sport} heart rate zones are not read from its sport settings",
                release.name
            );
            assert_eq!(
                card.power_zone_source,
                veloqrs::FfiZoneSource::SportSettings,
                "{}: the {sport} power zones are not read from its sport settings",
                release.name
            );
        }
    }
}

/// What the library held that the opened database no longer reads as it did,
/// once every change the ledger names is set aside.
fn rows_lost(before: Snapshot, after_conn: &Connection) -> Vec<String> {
    super::released_upgrades::rows_lost(
        &before,
        &super::released_upgrades::snapshot(after_conn),
        super::change_ledger::CHANGES,
    )
}

#[test]
fn upgrading_each_release_library_keeps_every_row_with_its_values() {
    let _serial_state = super::serial_state();
    for (release, sql) in libraries() {
        let (_dir, path) = replay(sql);
        let before = snapshot(&Connection::open(&path).expect("open before"));

        drop(open_and_load(&path));

        let after_conn = Connection::open(&path).expect("open after");
        assert_eq!(user_version(&after_conn), latest_version());
        let lost = rows_lost(before, &after_conn);
        assert!(
            lost.is_empty(),
            "upgrading the {} library lost what the athlete had:\n{}",
            release.name,
            lost.join("\n")
        );
    }
}

/// Scenario: a release stored its tracks with the elevation a terrain model
/// made, and had given up asking for the recorded one.
/// Expected behaviour: the upgrade changes no row, names each of those tracks
/// as owed the recorded elevation, and lets it be asked for again.
#[test]
fn upgrading_a_library_on_corrected_elevation_keeps_every_row_and_owes_the_recorded_one() {
    let _serial_state = super::serial_state();
    for (release, sql) in libraries() {
        let (_dir, path) = replay(sql);
        let before = {
            let conn = Connection::open(&path).expect("open before");
            conn.execute(
                "UPDATE gps_tracks SET elevation_source = 1, elevation_state = 1
                 WHERE activity_id <> ?1",
                [RUN_ID],
            )
            .expect("store the rides on the corrected series");
            conn.execute(
                "UPDATE settings SET value = 'i1001' WHERE key = '__athlete_id'",
                [],
            )
            .expect("sign the library in");
            let before = snapshot(&conn);
            conn.execute(
                "UPDATE gps_tracks SET elevation_attempts = 1000 WHERE elevation_source = 1",
                [],
            )
            .expect("spend the asks");
            before
        };

        let engine = open_and_load(&path);
        let mut owed = engine
            .tracks_owed_elevation_source()
            .expect("read the queue");
        owed.retain(|id| id != RUN_ID);
        owed.sort();
        assert_eq!(owed, RIDE_IDS, "{}", release.name);
        drop(engine);

        let lost = rows_lost(before, &Connection::open(&path).expect("open after"));
        assert!(
            lost.is_empty(),
            "upgrading the {} library lost what the athlete had:\n{}",
            release.name,
            lost.join("\n")
        );
    }
}

#[test]
fn an_upgraded_release_library_reads_back_through_the_screens() {
    let _serial_state = super::serial_state();
    for (release, sql) in libraries() {
        let (_dir, path) = replay(sql);
        let (auto, custom, retired) = {
            let conn = Connection::open(&path).expect("open fixture");
            (
                one_id(&conn, "SELECT id FROM sections WHERE section_type = 'auto'"),
                one_id(
                    &conn,
                    "SELECT id FROM sections WHERE section_type = 'custom'",
                ),
                one_id(
                    &conn,
                    "SELECT DISTINCT section_id FROM section_history
                     WHERE section_id NOT IN (SELECT id FROM sections)",
                ),
            )
        };
        let engine = open_and_load(&path);
        let name = release.name;

        let detail = engine.section_detail_data(&auto);
        let section = detail
            .section
            .as_ref()
            .unwrap_or_else(|| panic!("{name}: the auto section is gone"));
        assert_eq!(section.name.as_deref(), Some(AUTO_SECTION_NAME), "{name}");
        let mut riders: Vec<&str> = detail
            .activity_rows
            .iter()
            .map(|r| r.activity_id.as_str())
            .collect();
        riders.sort();
        assert_eq!(riders, RIDE_IDS, "{name}: the auto section's rides");
        assert_eq!(detail.pinned_version, Some(1.0), "{name}: the pin");
        assert!(
            detail.geometry_versions.iter().any(|v| v.pinned),
            "{name}: the pinned version is not listed"
        );

        let detail = engine.section_detail_data(&custom);
        let section = detail
            .section
            .as_ref()
            .unwrap_or_else(|| panic!("{name}: the custom section is gone"));
        assert_eq!(section.name.as_deref(), Some(CUSTOM_SECTION_NAME), "{name}");
        assert_eq!(
            detail
                .activity_rows
                .iter()
                .map(|r| r.activity_id.as_str())
                .collect::<Vec<_>>(),
            [RUN_ID],
            "{name}: the custom section's run"
        );

        let detail = engine.section_detail_data(&retired);
        assert!(
            detail.section.is_none(),
            "{name}: the retired section is live"
        );
        let retirement = detail
            .retirement
            .unwrap_or_else(|| panic!("{name}: the retirement is gone"));
        assert_eq!(retirement.kind, "superseded", "{name}");
        assert_eq!(retirement.into.as_deref(), Some(auto.as_str()), "{name}");
        assert_eq!(
            retirement.into_name.as_deref(),
            Some(AUTO_SECTION_NAME),
            "{name}"
        );
        assert!(
            detail.history_count > 0,
            "{name}: the retired section's history is gone"
        );
        assert!(
            !detail.geometry_versions.is_empty(),
            "{name}: the retired section's line is gone"
        );

        let retired_map = engine.retired_map_data();
        let listed = format!("{retired_map:?}");
        assert!(
            listed.contains(&retired) && listed.contains(RETIRED_SECTION_NAME),
            "{name}: the retired map does not list {retired}"
        );

        let route = engine.route_detail_data(ROUTE_ID);
        let group = route
            .group
            .as_ref()
            .unwrap_or_else(|| panic!("{name}: the route group is gone"));
        assert_eq!(group.custom_name.as_deref(), Some(ROUTE_NAME), "{name}");
        let mut members: Vec<&str> = group.activity_ids.iter().map(String::as_str).collect();
        members.sort();
        assert_eq!(members, RIDE_IDS, "{name}: the route's rides");
        assert!(
            !route.encoded_representative.is_empty(),
            "{name}: the route has no line"
        );

        let activity = engine.activity_detail_data(RUN_ID, 1);
        let listed = format!("{activity:?}");
        assert!(
            listed.contains(&custom),
            "{name}: the run's detail does not name its custom section"
        );

        assert_eq!(
            engine.get_setting("unit_system").expect("read setting"),
            Some("metric".to_string()),
            "{name}: settings"
        );
    }
}

/// The sections the routes screen lists nearest first from a point among them,
/// with their distances.
fn nearby_sections(engine: &PersistentEngine, at: (f64, f64)) -> Vec<(String, Option<f64>)> {
    let data = engine.get_routes_screen_data(veloqrs::FfiRoutesScreenQuery {
        user_lat: at.0,
        user_lng: at.1,
        section_sort: veloqrs::FfiSectionSort::Nearby,
        section_limit: 50,
        ..Default::default()
    });
    data.sections
        .into_iter()
        .map(|s| (s.id, s.nearby_distance_meters))
        .collect()
}

/// Scenario: a release's library, which stored no section starts, opens on
/// this build.
///
/// Expected behaviour: every section comes through with its start stored, and
/// the Nearby list reads the same sections in the same order at the same
/// distances as it does from each line's first point.
#[test]
fn an_upgraded_release_library_lists_its_sections_nearby_as_its_lines_place_them() {
    let _serial_state = super::serial_state();
    for (release, sql) in libraries() {
        let (_dir, path) = replay(sql);
        let sections_before: i64 = Connection::open(&path)
            .expect("open before")
            .query_row("SELECT COUNT(*) FROM sections", [], |row| row.get(0))
            .expect("count");
        let engine = open_and_load(&path);
        let name = release.name;
        let conn = Connection::open(&path).expect("open after");
        let (sections, unstored, at): (i64, i64, (f64, f64)) = conn
            .query_row(
                "SELECT COUNT(*), SUM(start_lat IS NULL),
                        MIN(bounds_min_lat), MIN(bounds_min_lng)
                 FROM sections",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, (row.get(2)?, row.get(3)?))),
            )
            .expect("the stored starts");
        assert_eq!(sections, sections_before, "{name}: sections lost");
        assert_eq!(unstored, 0, "{name}: sections with no stored start");

        let from_stored = nearby_sections(&engine, at);
        conn.execute("UPDATE sections SET start_lat = NULL, start_lng = NULL", [])
            .expect("forget the starts");
        let from_lines = nearby_sections(&engine, at);

        assert!(!from_lines.is_empty(), "{name}: nothing listed");
        assert_eq!(from_stored, from_lines, "{name}");
    }
}

/// The ground pairs the retired map reads, as the upgraded file stores them.
fn stored_ground_pairs(path: &Path) -> Vec<(String, String)> {
    let conn = Connection::open(path).expect("open after");
    let mut stmt = conn
        .prepare("SELECT retired_id, current_id FROM retired_ground_pairs ORDER BY 1, 2")
        .expect("the stored pairs");
    stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .expect("the stored pairs")
        .collect::<Result<_, _>>()
        .expect("the stored pairs")
}

#[test]
fn an_upgraded_release_library_owes_its_ground_pairs_until_the_worker_measures_them() {
    let _serial_state = super::serial_state();
    for (release, sql) in libraries() {
        let (_dir, path) = replay(sql);
        let (auto, retired) = {
            let conn = Connection::open(&path).expect("open fixture");
            for table in ["retired_ground_pairs", "retired_ground_lines"] {
                if row_count(&conn, table).is_some() {
                    conn.execute(&format!("DELETE FROM {table}"), [])
                        .expect("leave the ground unmeasured");
                }
            }
            (
                one_id(&conn, "SELECT id FROM sections WHERE section_type = 'auto'"),
                one_id(
                    &conn,
                    "SELECT DISTINCT section_id FROM section_history
                     WHERE section_id NOT IN (SELECT id FROM sections)",
                ),
            )
        };
        let engine = open_and_load(&path);
        let name = release.name;

        let owed = engine.retired_map_data();
        assert!(owed.pairs_pending, "{name}: an upgraded table is level");
        assert!(
            stored_ground_pairs(&path).is_empty(),
            "{name}: the upgrade measured ground"
        );

        assert!(engine.level_retired_pairs().expect("level") > 0, "{name}");
        let level = engine.retired_map_data();
        assert!(!level.pairs_pending, "{name}: still owed once measured");
        assert_eq!(
            stored_ground_pairs(&path),
            vec![(retired.clone(), auto.clone())],
            "{name}: the retired line shares the auto section's ground"
        );
        let shown: Vec<(String, String, veloqrs::FfiRetiredPairLink)> = level
            .pairs
            .iter()
            .map(|p| (p.retired_id.clone(), p.current_id.clone(), p.link))
            .collect();
        assert_eq!(
            shown,
            vec![(retired, auto, veloqrs::FfiRetiredPairLink::Ledger)],
            "{name}: the ledger link names the pair the ground also finds"
        );
    }
}

/// Scenario: a release library written under an older pass rule is opened as
/// its install left it, so the open upgrades the schema and starts the recount.
/// Expected behaviour: once the recount ends every table holds the rows it
/// held, each section keeps its traversals, every traversal is timed again from
/// the library's time streams and the ranking inputs are refilled.
#[test]
fn recounting_a_release_library_after_its_upgrade_keeps_every_row() {
    let _serial_state = super::serial_state();
    for (release, sql) in libraries() {
        let dir = TempDir::new().expect("tempdir");
        let path = dir.path().join("routes.db");
        Connection::open(&path)
            .expect("open fixture database")
            .execute_batch(sql)
            .expect("replay the library dump");
        let name = release.name;
        let counts = |conn: &Connection| -> Vec<(&'static str, i64)> {
            LIBRARY_TABLES
                .iter()
                .map(|table| (*table, row_count(conn, table).unwrap_or(0)))
                .collect()
        };
        let traversals = |conn: &Connection| -> Vec<Vec<String>> {
            let columns: Vec<String> = ["section_id", "activity_id", "direction", "excluded"]
                .map(String::from)
                .to_vec();
            rows_of(conn, "section_activities", &columns)
        };
        let before = Connection::open(&path).expect("open before");
        let (held, held_traversals) = (counts(&before), traversals(&before));
        let held_rankings = row_count(&before, "section_rank_inputs").expect("rank inputs");
        drop(before);

        let mut engine = open_and_load(&path);
        let report = engine
            .wait_for_pass_recount()
            .unwrap_or_else(|| panic!("{name}: the stale stamp starts no recount"));
        assert!(report.complete, "{name}: the recount did not finish");
        drop(engine);

        let after = Connection::open(&path).expect("open after");
        for ((table, was), (_, now)) in held.iter().zip(counts(&after)) {
            assert!(now >= *was, "{name}: {table} held {was} rows and now {now}");
        }
        assert_eq!(
            traversals(&after),
            held_traversals,
            "{name}: the recount changed which passes the sections hold"
        );
        let untimed: i64 = after
            .query_row(
                "SELECT COUNT(*) FROM section_activities WHERE lap_time IS NULL",
                [],
                |row| row.get(0),
            )
            .expect("count untimed");
        assert_eq!(untimed, 0, "{name}: the recount left passes untimed");
        assert_eq!(
            row_count(&after, "section_rank_inputs"),
            Some(held_rankings),
            "{name}: the recount did not refill the ranking inputs"
        );
    }
}

/// Scenario: a release library is upgraded twice, once with the registry
/// re-cut running behind the open and once with the re-cut run on the
/// opening thread, as the open ran it before.
/// Expected behaviour: both hold the same sections and the same passes, every
/// column alike.
#[test]
fn the_re_cut_behind_the_open_writes_the_rows_the_open_wrote() {
    let _serial_state = super::serial_state();
    const MARKER: &str = "registry_portions_recut";
    let held = |path: &Path| -> Vec<(&'static str, Vec<Vec<String>>)> {
        let conn = Connection::open(path).expect("open after");
        ["sections", "section_activities"]
            .into_iter()
            .map(|table| (table, rows_of(&conn, table, &columns_of(&conn, table))))
            .collect()
    };
    // Upgrade, then shorten one auto section's pass and drop the registry, so
    // the open reseeds a registry holding a pass the re-cut replaces.
    let upgrade_with_a_stale_pass = |sql: &str| -> (TempDir, PathBuf) {
        let (dir, path) = replay(sql);
        drop(PersistentEngine::new(path.to_str().unwrap()).expect("upgrade"));
        Connection::open(&path)
            .expect("open upgraded")
            .execute_batch(
                "DELETE FROM identity_state WHERE key = 'section_identity';
                 UPDATE section_activities SET end_index = end_index - 1
                 WHERE rowid = (SELECT sa.rowid FROM section_activities sa
                                JOIN sections s ON s.id = sa.section_id
                                WHERE s.section_type = 'auto' AND sa.excluded = 0
                                ORDER BY sa.section_id, sa.activity_id LIMIT 1);",
            )
            .expect("stale one pass");
        (dir, path)
    };
    for (release, sql) in libraries() {
        let name = release.name;
        let (_behind_dir, behind) = upgrade_with_a_stale_pass(sql);
        let mut engine = open_and_load(&behind);
        let repairs = engine
            .wait_for_section_repairs()
            .unwrap_or_else(|| panic!("{name}: the upgrade starts no repair"));
        let recut = repairs
            .recut
            .unwrap_or_else(|| panic!("{name}: the upgrade owes no re-cut"));
        assert!(recut.stored, "{name}: the re-cut was not stored");
        assert!(recut.changed > 0, "{name}: the re-cut replaced no pass");
        drop(engine);

        let (_inline_dir, inline) = upgrade_with_a_stale_pass(sql);
        Connection::open(&inline)
            .expect("open upgraded")
            .execute(
                "INSERT INTO schema_info (key, value) VALUES (?1, '1')",
                [MARKER],
            )
            .expect("hold the re-cut back");
        let mut engine = open_and_load(&inline);
        engine.wait_for_section_repairs();
        assert_eq!(
            engine.recut_registry_portions(),
            recut.changed,
            "{name}: the two re-cuts changed different members"
        );
        drop(engine);

        assert_eq!(
            held(&behind),
            held(&inline),
            "{name}: the re-cut behind the open wrote other rows"
        );
    }
}

/// Wellness days written through the columns the seeded schema has. Each
/// statement names the columns it sets, so the same days go in at every
/// version. The raw body is added afterwards, and only where the column exists.
const WELLNESS_SEED: &[&str] = &[
    "INSERT INTO wellness (date, updated_at) VALUES ('2026-03-01', 1772000000)",
    "INSERT INTO wellness (date, hrv, sleep_secs, updated_at)
     VALUES ('2026-03-02', 52.375, 27900, 1772000100)",
    "INSERT INTO wellness (date, ctl, atl, ramp_rate, resting_hr, weight, sleep_score,
                           soreness, fatigue, stress, mood, motivation, updated_at)
     VALUES ('2026-03-03', 61.5, 72.25, 3.5, 44.0, 71.4, 82.0, 2, 3, 1, 4, 5, 1772000200)",
];

/// The untyped body of the last seeded day, with a cycling eFTP entry for the
/// Rust-side derivation to read.
const WELLNESS_RAW: &str = r#"{"sportInfo":[{"type":"Ride","eftp":251.5,"load":42.0},{"type":"Run","load":18.0}],"hrv":52.375}"#;

/// Every wellness day, keyed by date, each column the table still has holding
/// its value in the form `rows_of` compares. A table or column the upgrade
/// removed reads as no days or no value, so the comparison names it.
type Days = BTreeMap<String, BTreeMap<String, String>>;

fn wellness_days(conn: &Connection, columns: &[String]) -> Days {
    let kept = columns_of(conn, "wellness");
    let shared: Vec<&String> = columns.iter().filter(|c| kept.contains(c)).collect();
    if shared.is_empty() {
        return Days::new();
    }
    let at = shared
        .iter()
        .position(|c| *c == "date")
        .expect("the wellness table keeps its date");
    let list: Vec<String> = shared.iter().map(|c| format!("\"{c}\"")).collect();
    let mut stmt = conn
        .prepare(&format!("SELECT {} FROM \"wellness\"", list.join(", ")))
        .expect("read wellness");
    stmt.query_map([], |row| {
        let date: String = row.get(at)?;
        let mut values = BTreeMap::new();
        for (i, column) in shared.iter().enumerate() {
            let value = row.get::<_, rusqlite::types::Value>(i)?;
            values.insert((*column).clone(), format!("{value:?}"));
        }
        Ok((date, values))
    })
    .expect("query wellness")
    .collect::<Result<Days, _>>()
    .expect("read wellness days")
}

/// Each seeded day that `after` no longer holds, and each value it holds
/// differently, as one line naming the day and the column.
fn wellness_changes(before: &Days, after: &Days) -> Vec<String> {
    let mut changes = Vec::new();
    for (date, values) in before {
        let Some(now) = after.get(date) else {
            changes.push(format!("wellness {date}: the day is gone"));
            continue;
        };
        for (column, was) in values {
            match now.get(column) {
                Some(value) if value == was => {}
                Some(value) => {
                    changes.push(format!("wellness {date}.{column}: {was} became {value}"))
                }
                None => changes.push(format!("wellness {date}.{column}: the column is gone")),
            }
        }
    }
    for date in after.keys().filter(|date| !before.contains_key(*date)) {
        changes.push(format!("wellness {date}: a day the library did not hold"));
    }
    changes
}

fn seed_wellness(conn: &Connection) {
    for sql in WELLNESS_SEED {
        conn.execute(sql, []).expect(sql);
    }
    if columns_of(conn, "wellness").iter().any(|c| c == "raw") {
        conn.execute(
            "UPDATE wellness SET raw = ?1 WHERE date = '2026-03-03'",
            [WELLNESS_RAW],
        )
        .expect("the raw body");
    }
}

/// Each group of a wellness day with the values it covers. A released build
/// wrote intervals.icu's days only, so a group names intervals.icu exactly
/// where one of its values is set.
const GROUPS: &[(&str, &str)] = &[
    (
        "load_from",
        "ctl IS NOT NULL OR atl IS NOT NULL OR ramp_rate IS NOT NULL",
    ),
    ("hrv_from", "hrv IS NOT NULL"),
    ("resting_hr_from", "resting_hr IS NOT NULL"),
    (
        "sleep_from",
        "sleep_secs IS NOT NULL OR sleep_score IS NOT NULL",
    ),
    ("weight_from", "weight IS NOT NULL"),
    (
        "self_report_from",
        "soreness IS NOT NULL OR fatigue IS NOT NULL OR stress IS NOT NULL \
         OR mood IS NOT NULL OR motivation IS NOT NULL",
    ),
];

/// Each way the upgraded file falls short of holding a released day as
/// intervals.icu's: a day with no row in its table, a group not naming it where
/// a value is set or naming it where none is, and a resolve still owed.
fn served_twin_gaps(conn: &Connection) -> Vec<String> {
    let mut gaps = Vec::new();
    let missing: Vec<String> = conn
        .prepare(
            "SELECT date FROM wellness
              WHERE date NOT IN (SELECT date FROM wellness_intervals) ORDER BY date",
        )
        .expect("read the twins")
        .query_map([], |r| r.get(0))
        .expect("query the twins")
        .collect::<Result<_, _>>()
        .expect("twin dates");
    gaps.extend(
        missing
            .iter()
            .map(|d| format!("wellness {d}: no intervals.icu row")),
    );
    for (column, holds) in GROUPS {
        let wrong: Vec<String> = conn
            .prepare(&format!(
                "SELECT date FROM wellness
                  WHERE ({holds}) IS NOT ({column} IS 'intervals') ORDER BY date"
            ))
            .expect("read the groups")
            .query_map([], |r| r.get(0))
            .expect("query the groups")
            .collect::<Result<_, _>>()
            .expect("group dates");
        gaps.extend(wrong.iter().map(|d| format!("wellness {d}.{column}")));
    }
    let pending: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM schema_info WHERE key = 'wellness_resolve_pending'",
            [],
            |r| r.get(0),
        )
        .expect("read the pending flag");
    if pending != 0 {
        gaps.push("the resolve is still owed after the first open".to_string());
    }
    gaps
}

/// Scenario: a wellness day written under the schema a release's install
/// carries, opened by this build, which rebuilds or rewrites the table on the
/// way. The day's values are what the seed wrote, and a second open changes
/// nothing.
/// Expected behaviour: each seeded day keeps every value it held, under the
/// columns the seed had, and every column the upgraded table has reads the
/// same on a second open.
#[test]
fn wellness_days_keep_every_value_through_the_upgrade_from_each_release() {
    let _serial_state = super::serial_state();
    for release in RELEASES {
        let name = release.name;
        let dir = TempDir::new().expect("tempdir");
        let path = dir.path().join("routes.db");
        let seed = seed_at_version(&path, release.user_version);
        seed_wellness(&seed);
        let columns = columns_of(&seed, "wellness");
        let before = wellness_days(&seed, &columns);
        assert_eq!(
            before.len(),
            WELLNESS_SEED.len(),
            "{name}: the seed did not hold every wellness day"
        );
        drop(seed);

        drop(open_and_load(&path));
        let upgraded = Connection::open(&path).expect("open after");
        let all = columns_of(&upgraded, "wellness");
        let first = wellness_days(&upgraded, &all);
        let lost = wellness_changes(&before, &wellness_days(&upgraded, &columns));
        assert!(
            lost.is_empty(),
            "upgrading the {name} install changed what the athlete had:\n{}",
            lost.join("\n")
        );
        let twins = served_twin_gaps(&upgraded);
        assert!(
            twins.is_empty(),
            "upgrading the {name} install did not file every day as intervals.icu's:\n{}",
            twins.join("\n")
        );
        drop(upgraded);

        drop(open_and_load(&path));
        let reopened = Connection::open(&path).expect("reopen");
        let rewritten = wellness_changes(&first, &wellness_days(&reopened, &all));
        assert!(
            rewritten.is_empty(),
            "opening the {name} upgrade a second time rewrote wellness:\n{}",
            rewritten.join("\n")
        );
    }
}

/// Scenario: the latest release left both rows of one Garmin ride, the
/// original with its track and an intervals.icu import whose `external_id` is
/// the import's file name.
///
/// Expected behaviour: opening the library with this build leaves one row that
/// carries the intervals.icu id and keeps the original's track, and the
/// original's stored rows survive.
#[test]
fn an_upgraded_release_library_holding_both_rows_of_a_garmin_ride_opens_with_one() {
    let _serial = super::serial_state();
    let release = latest_release();
    let (_dir, path) = replay(release.library.expect("a library fixture"));
    let original = "src-garmin-24686966034";
    let copy = "i500";
    {
        let conn = Connection::open(&path).unwrap();
        conn.execute(
            "INSERT INTO activities
                 (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date, name,
                  distance_meters, duration_secs)
             SELECT ?1, sport_type, min_lat, max_lat, min_lng, max_lng, ?2, 'Lake loop',
                    distance_meters, duration_secs FROM activities WHERE id = 'lib-ride-1'",
            rusqlite::params![original, 1_794_000_000_i64],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO gps_tracks (activity_id, track_data, point_count)
             SELECT ?1, track_data, point_count FROM gps_tracks WHERE activity_id = 'lib-ride-1'",
            rusqlite::params![original],
        )
        .unwrap();
        let body = |id: &str, extra: &str| {
            format!(
                r#"{{"id":"{id}","start_date_local":"2026-11-02T09:00:{}","type":"Ride","name":"Lake loop"{extra}}}"#,
                if id == "i500" { "20" } else { "00" }
            )
        };
        for (id, extra) in [
            (original, ""),
            (
                copy,
                r#","source":"GARMIN_CONNECT","external_id":"rider@example.com_123456789012.fit""#,
            ),
        ] {
            conn.execute(
                "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, ?2, ?3)",
                rusqlite::params![
                    id,
                    1_793_610_000_i64 + i64::from(id == copy) * 20,
                    body(id, extra)
                ],
            )
            .unwrap();
        }
    }

    drop(PersistentEngine::new(path.to_str().unwrap()).expect("open"));

    let conn = Connection::open(&path).unwrap();
    let held = |table: &str, column: &str, id: &str| -> i64 {
        conn.query_row(
            &format!("SELECT COUNT(*) FROM {table} WHERE {column} = ?1"),
            [id],
            |r| r.get(0),
        )
        .unwrap()
    };
    assert_eq!(
        held("activity_bodies", "activity_id", copy),
        0,
        "a second row"
    );
    assert_eq!(held("activity_bodies", "activity_id", original), 1);
    assert_eq!(held("gps_tracks", "activity_id", original), 1, "the track");
    let named: Option<String> = conn
        .query_row(
            "SELECT upstream_ref FROM ride_sources WHERE activity_id = ?1 AND kind = 'intervals'",
            [original],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(named.as_deref(), Some(copy));
}

/// The Garmin id of the original the upgraded library is asked to take.
const GARMIN_ORIGINAL_ID: i64 = 18_342_901_776;

/// A ride an upgraded library holds with a stored body, which a Garmin original
/// of the same ride has to match.
struct HeldRide {
    id: String,
    sport: String,
    start: i64,
    duration: i64,
    distance: f64,
    /// Minimum and maximum latitude, then longitude.
    bounds: [f64; 4],
}

fn held_ride(conn: &Connection) -> HeldRide {
    conn.query_row(
        "SELECT a.id, a.sport_type, a.start_date, a.duration_secs, a.distance_meters,
                a.min_lat, a.max_lat, a.min_lng, a.max_lng
         FROM activities a JOIN activity_bodies b ON b.activity_id = a.id
         WHERE a.sport_type IN ('Ride', 'Run')
         ORDER BY a.start_date, a.id LIMIT 1",
        [],
        |row| {
            Ok(HeldRide {
                id: row.get(0)?,
                sport: row.get(1)?,
                start: row.get(2)?,
                duration: row.get(3)?,
                distance: row.get(4)?,
                bounds: [row.get(5)?, row.get(6)?, row.get(7)?, row.get(8)?],
            })
        },
    )
    .expect("an upgraded library holds a ride with a body")
}

/// The library's activity count, which an original stored as a row would raise.
fn activity_count(conn: &Connection) -> i64 {
    conn.query_row("SELECT COUNT(*) FROM activities", [], |row| row.get(0))
        .expect("count the activities")
}

/// The training load of every activity that started on the held ride's day.
fn day_load(conn: &Connection, start: i64) -> f64 {
    conn.query_row(
        "SELECT COALESCE(SUM(m.training_load), 0.0) FROM activity_metrics m
         JOIN activities a ON a.id = m.activity_id
         WHERE a.start_date / 86400 = ?1 / 86400",
        [start],
        |row| row.get(0),
    )
    .expect("sum the day's load")
}

/// Garmin's list entry and FIT file for an original of `held`: one track of
/// five samples over the ride's own duration, distance and bounds, starting
/// when it did.
fn garmin_original_of(held: &HeldRide) -> (veloqrs::net::garmin::wire::ListedActivity, Vec<u8>) {
    use veloqrs::fit::recording::{FfiRecordingFit, FfiRecordingLap, FfiRecordingStreams};

    const SAMPLES: usize = 5;
    let along = |from: f64, to: f64| -> Vec<f64> {
        (0..SAMPLES)
            .map(|i| from + (to - from) * i as f64 / (SAMPLES - 1) as f64)
            .collect()
    };
    let [min_lat, max_lat, min_lng, max_lng] = held.bounds;
    let duration = held.duration as f64;
    let streams = FfiRecordingStreams {
        time: along(0.0, duration),
        latitude: along(min_lat, max_lat),
        longitude: along(min_lng, max_lng),
        altitude: vec![f64::NAN; SAMPLES],
        heartrate: vec![0.0; SAMPLES],
        power: vec![None; SAMPLES],
        cadence: vec![0.0; SAMPLES],
        speed: vec![held.distance / duration; SAMPLES],
        distance: along(0.0, held.distance),
    };
    let fit = FfiRecordingFit {
        activity_type: held.sport.clone(),
        start_unix_millis: held.start as f64 * 1000.0,
        streams,
        laps: vec![FfiRecordingLap {
            start_time: 0.0,
            end_time: duration,
            moving_end_time: duration,
            start_index: 0,
            end_index: Some((SAMPLES - 1) as u32),
        }],
        paused_seconds: 0.0,
    }
    .to_fit();

    let clock = chrono::DateTime::from_timestamp(held.start, 0)
        .expect("a representable start")
        .naive_utc()
        .format("%Y-%m-%d %H:%M:%S")
        .to_string();
    let type_key = if held.sport == "Run" {
        "running"
    } else {
        "cycling"
    };
    let listed = serde_json::from_value(serde_json::json!({
        "activityId": GARMIN_ORIGINAL_ID,
        "activityName": "Lake loop",
        "startTimeLocal": clock,
        "startTimeGMT": clock,
        "activityType": {"typeKey": type_key},
        "duration": duration,
        "elapsedDuration": duration,
        "distance": held.distance
    }))
    .expect("the list entry");
    (listed, fit)
}

/// Upgrade `sql` as the install left it, and return the upgraded library with
/// its ride held by intervals.icu. The copy's body serves the ride's load, as
/// intervals.icu's bodies do, and names its Garmin id before the upgrade when
/// `names_garmin` is set, so the upgrade has to keep both.
fn upgraded_with_held_ride(sql: &str, names_garmin: bool) -> (TempDir, PathBuf, HeldRide) {
    use serde_json::Value;

    let (dir, path) = replay(sql);
    let held = {
        let conn = Connection::open(&path).expect("open the release library");
        let held = held_ride(&conn);
        let load: f64 = conn
            .query_row(
                "SELECT training_load FROM activity_metrics WHERE activity_id = ?1",
                [&held.id],
                |row| row.get(0),
            )
            .expect("the held ride's load");
        let raw: String = conn
            .query_row(
                "SELECT raw FROM activity_bodies WHERE activity_id = ?1",
                [&held.id],
                |row| row.get(0),
            )
            .expect("the held copy's body");
        let mut body: Value = serde_json::from_str(&raw).expect("the body is JSON");
        body["icu_training_load"] = load.into();
        if names_garmin {
            body["source"] = "GARMIN_CONNECT".into();
            body["external_id"] = GARMIN_ORIGINAL_ID.to_string().into();
        }
        conn.execute(
            "UPDATE activity_bodies SET raw = ?2 WHERE activity_id = ?1",
            rusqlite::params![held.id, body.to_string()],
        )
        .expect("write the copy's body");
        held
    };
    drop(open_and_load(&path));
    (dir, path, held)
}

/// Scenario: an athlete on a release updates, then connects Garmin, and Garmin's
/// original of a ride the upgraded library holds arrives. Checked once with the
/// copy naming its Garmin id and once with it naming none.
///
/// Expected behaviour: one ride holds both the intervals.icu copy and Garmin's
/// original, the library keeps the same number of activities, and the day's
/// training load is what intervals.icu served for the copy.
#[test]
fn a_garmin_original_of_a_ride_a_release_holds_joins_it_once_upgraded() {
    use veloqrs::net::garmin::ingest::ingest_into;

    let _serial_state = super::serial_state();
    for (release, sql) in libraries() {
        for names_garmin in [true, false] {
            let case = format!("{} (the copy names Garmin: {names_garmin})", release.name);
            let (_dir, path, held) = upgraded_with_held_ride(sql, names_garmin);
            let (count, load) = {
                let conn = Connection::open(&path).expect("open the upgraded library");
                (activity_count(&conn), day_load(&conn, held.start))
            };

            let (listed, fit) = garmin_original_of(&held);
            let mut engine = open_and_load(&path);
            ingest_into(&mut engine, &listed, &fit)
                .unwrap_or_else(|e| panic!("{case}: the original did not store: {e:?}"));
            drop(engine);

            let conn = Connection::open(&path).expect("open after the original");
            assert_eq!(activity_count(&conn), count, "{case}: a second row");
            assert_eq!(
                day_load(&conn, held.start),
                load,
                "{case}: the day's load moved"
            );
            let joined: Vec<String> = conn
                .prepare(
                    "SELECT g.activity_id FROM ride_sources g
                     JOIN ride_sources i ON i.activity_id = g.activity_id
                     WHERE g.kind = 'garmin' AND g.upstream_ref = ?1 AND g.gone_at IS NULL
                       AND i.kind = 'intervals' AND i.upstream_ref = ?2 AND i.gone_at IS NULL",
                )
                .expect("prepare the ride's holders")
                .query_map(
                    rusqlite::params![GARMIN_ORIGINAL_ID.to_string(), held.id],
                    |row| row.get(0),
                )
                .expect("read the ride's holders")
                .collect::<Result<_, _>>()
                .expect("read the ride's holders");
            assert_eq!(
                joined.len(),
                1,
                "{case}: no ride holds both the copy and Garmin's original: {joined:?}"
            );
        }
    }
}

fn stored_clusters(path: &Path) -> i64 {
    Connection::open(path)
        .expect("open")
        .query_row("SELECT COUNT(*) FROM evidence_clusters", [], |row| {
            row.get(0)
        })
        .expect("the cluster table")
}

fn ride_bounds(path: &Path) -> tracematch::Bounds {
    Connection::open(path)
        .expect("open")
        .query_row(
            "SELECT min_lat, max_lat, min_lng, max_lng FROM activities WHERE id = ?1",
            [RIDE_IDS[0]],
            |row| {
                Ok(tracematch::Bounds {
                    min_lat: row.get(0)?,
                    max_lat: row.get(1)?,
                    min_lng: row.get(2)?,
                    max_lng: row.get(3)?,
                })
            },
        )
        .expect("the ride's bounds")
}

/// Scenario: a release library, written before the evidence clusters were
/// stored beside the cache, is opened by this build and detected once.
///
/// Expected behaviour: every row is kept, the cluster table opens empty and a
/// light run is refused, and the first detection run fills it so a ride on
/// the library's ground joins its cluster.
#[test]
fn an_upgraded_release_library_stores_its_clusters_after_one_detection_run() {
    let _serial_state = super::serial_state();
    for (release, sql) in libraries() {
        let name = release.name;
        let (_dir, path) = replay(sql);
        let before = snapshot(&Connection::open(&path).expect("open before"));
        let bounds = ride_bounds(&path);

        let mut engine = open_and_load(&path);
        let lost = rows_lost(before, &Connection::open(&path).expect("open after"));
        assert!(
            lost.is_empty(),
            "{name}: the upgrade lost\n{}",
            lost.join("\n")
        );
        assert_eq!(
            stored_clusters(&path),
            0,
            "{name}: clusters before any fold"
        );
        assert_eq!(
            engine.cluster_projection_for("Ride", &bounds),
            veloqrs::ClusterProjectionRead::Refused,
            "{name}: a library no fold has stored clusters for routed a light run"
        );

        let handle = engine.detect_sections_background();
        let (main, cache) = handle.recv_with_cache();
        let (sections, processed) = main.unwrap_or_default();
        engine
            .apply_sections_with_cache(sections, cache)
            .expect("apply");
        engine
            .save_processed_activity_ids(&processed)
            .expect("save processed");

        assert!(
            stored_clusters(&path) > 0,
            "{name}: the run stored no clusters"
        );
        assert!(
            matches!(
                engine.cluster_projection_for("Ride", &bounds),
                veloqrs::ClusterProjectionRead::Joins(_)
            ),
            "{name}: a ride on the library's ground joined no stored cluster"
        );
    }
}

#[path = "../../examples/released_library/figures.rs"]
mod figures;

/// A figure this build reads otherwise than the release that wrote the
/// library, and why. An intended change says what the athlete is told; a
/// difference owed a fix says what the fix restores, and goes when it lands.
struct AllowedChange {
    /// The figures it moves, each a name or a prefix ending in `.`, where a
    /// `*` stands for one part of the name.
    figures: &'static [&'static str],
    reason: &'static str,
}

/// Every change allowed to move a figure after the upgrade, one line each.
/// Each must still move one somewhere, so the fix that ends a difference also
/// ends its line.
const ALLOWED_CHANGES: &[AllowedChange] = &[
    AllowedChange {
        figures: &["zones.*.hr."],
        reason: "intended: a heart rate on a zone edge counts in the zone below and a gap in \
                 the recording is held as the ride score holds it, so the score, the chart \
                 and the calendar agree",
    },
    AllowedChange {
        figures: &[
            "bests.Ride.15",
            "bests.Ride.30",
            "bests.Ride.120",
            "bests.Run.800",
        ],
        reason: "intended, since 0.4.1: best efforts list the 15 s, 30 s and 2 min powers and \
                 the 800 m run, so a 0.4.0 library gains them",
    },
    AllowedChange {
        figures: &["notice.fitness_source_change"],
        reason: "intended: the fitness read carries no notice of days moving from Veloq's \
                 figures to intervals.icu's, since Veloq works none out",
    },
];

/// Whether `name` is `pattern`, or lies under it when it ends in `.`, with a
/// `*` matching one part of the name.
fn figure_matches(pattern: &str, name: &str) -> bool {
    let (pattern, under) = match pattern.strip_suffix('.') {
        Some(prefix) => (prefix, true),
        None => (pattern, false),
    };
    let wanted: Vec<&str> = pattern.split('.').collect();
    let parts: Vec<&str> = name.split('.').collect();
    let long_enough = if under {
        parts.len() >= wanted.len()
    } else {
        parts.len() == wanted.len()
    };
    long_enough
        && wanted
            .iter()
            .zip(&parts)
            .all(|(want, part)| *want == "*" || want == part)
}

impl AllowedChange {
    fn covers(&self, name: &str) -> bool {
        self.figures
            .iter()
            .any(|pattern| figure_matches(pattern, name))
    }
}

/// The figures a release's run wrote beside its library.
fn recorded_figures(text: &str) -> figures::Figures {
    text.lines()
        .filter(|line| !line.trim().is_empty())
        .map(|line| {
            let (name, value) = line
                .split_once(" = ")
                .unwrap_or_else(|| panic!("not a figure line: {line}"));
            (name.to_string(), value.to_string())
        })
        .collect()
}

/// Each figure that reads otherwise now, as `name: was -> now`.
fn figure_changes(was: &figures::Figures, now: &figures::Figures) -> Vec<(String, String)> {
    let names: std::collections::BTreeSet<&String> = was.keys().chain(now.keys()).collect();
    names
        .into_iter()
        .filter_map(|name| {
            let (before, after) = (was.get(name), now.get(name));
            (before != after).then(|| {
                let shown = |v: Option<&String>| v.map_or("absent", String::as_str).to_string();
                (
                    name.clone(),
                    format!("{name}: {} -> {}", shown(before), shown(after)),
                )
            })
        })
        .collect()
}

/// The wellness days the library holds, as the server serves them back to a
/// sync that finds nothing new.
fn served_days(conn: &Connection) -> Vec<veloqrs::persistence::wellness::WellnessRow> {
    let mut stmt = conn
        .prepare(
            "SELECT date, ctl, atl, ramp_rate, hrv, resting_hr, weight, sleep_secs, sleep_score,
                    soreness, fatigue, stress, mood, motivation
             FROM wellness ORDER BY date",
        )
        .expect("read the served days");
    stmt.query_map([], |row| {
        Ok(veloqrs::persistence::wellness::WellnessRow {
            date: row.get(0)?,
            ctl: row.get(1)?,
            atl: row.get(2)?,
            ramp_rate: row.get(3)?,
            hrv: row.get(4)?,
            resting_hr: row.get(5)?,
            weight: row.get(6)?,
            sleep_secs: row.get::<_, Option<i64>>(7)?.map(Into::into),
            sleep_score: row.get(8)?,
            soreness: row.get(9)?,
            fatigue: row.get(10)?,
            stress: row.get(11)?,
            mood: row.get(12)?,
            motivation: row.get(13)?,
            raw: None,
        })
    })
    .expect("read the served days")
    .collect::<Result<_, _>>()
    .expect("read the served days")
}

/// Scenario: a signed-in athlete on each release updates. The library opens,
/// its passes are recounted, and the app is opened on the next day and the
/// day after, each launch rolling the day over and syncing with nothing new
/// on the server.
///
/// Expected behaviour: at every step the screens read the figures the release
/// read off the same library: totals, form, vitals, zones, thresholds, trends,
/// bests, lap times, visit counts, record marks and calendar levels. A figure
/// may differ only under a line of `ALLOWED_CHANGES`, and every line there
/// still names a difference.
#[test]
fn an_upgraded_release_library_reads_the_figures_its_release_read() {
    let _serial_state = super::serial_state();
    let mut unexplained = Vec::new();
    let mut explained = vec![false; ALLOWED_CHANGES.len()];
    for (release, sql) in libraries() {
        let recorded = recorded_figures(
            release
                .figures
                .unwrap_or_else(|| panic!("the {} library has no figures", release.name)),
        );
        assert!(
            !recorded.is_empty(),
            "the {} figures are empty",
            release.name
        );
        // Replayed as the release left it, with its passes counted by the old
        // rule, so the open recounts them as the update does.
        let dir = TempDir::new().expect("tempdir");
        let path = dir.path().join("routes.db");
        Connection::open(&path)
            .expect("open fixture database")
            .execute_batch(sql)
            .expect("replay the library dump");
        let (activity_ids, section_ids, served) = {
            let conn = Connection::open(&path).expect("open fixture");
            (
                ids(&conn, "SELECT id FROM activities ORDER BY id"),
                ids(&conn, "SELECT id FROM sections ORDER BY id"),
                served_days(&conn),
            )
        };
        let activity_ids: Vec<&str> = activity_ids.iter().map(String::as_str).collect();

        let mut engine = open_and_load(&path);
        let report = engine
            .wait_for_pass_recount()
            .unwrap_or_else(|| panic!("{}: the upgrade starts no recount", release.name));
        assert!(
            report.complete,
            "{}: the recount did not finish",
            release.name
        );
        let mut steps = vec![(
            "upgraded",
            figures::read(&engine, &activity_ids, &section_ids),
        )];
        for (step, day) in [("first day", 0), ("second day", 1)] {
            engine
                .settle_day_at(figures::NOW_WALL + day * 86_400)
                .expect("roll the day over");
            engine
                .upsert_wellness(&served)
                .expect("sync the served days again");
            steps.push((step, figures::read(&engine, &activity_ids, &section_ids)));
        }
        drop(engine);

        for (step, read) in &steps {
            for (name, line) in figure_changes(&recorded, read) {
                match ALLOWED_CHANGES.iter().position(|c| c.covers(&name)) {
                    Some(i) => explained[i] = true,
                    None => unexplained.push(format!("{} {step}: {line}", release.name)),
                }
            }
        }
    }
    assert!(
        unexplained.is_empty(),
        "the upgraded libraries read figures their releases did not, with no line in \
         ALLOWED_CHANGES:\n{}",
        unexplained.join("\n")
    );
    let stale: Vec<String> = ALLOWED_CHANGES
        .iter()
        .zip(&explained)
        .filter(|(_, seen)| !**seen)
        .map(|(change, _)| format!("{:?}: {}", change.figures, change.reason))
        .collect();
    assert!(
        stale.is_empty(),
        "ALLOWED_CHANGES names figures that now read as their release read them:\n{}",
        stale.join("\n")
    );
}

/// Scenario: a release stocked rides with heart rate before the library ask
/// named weather, and its athlete upgrades. Upstream says some of those rides
/// hold weather.
///
/// Expected behaviour: every stored series row comes through the upgrade, and
/// the rides whose bodies say weather and hold no weather row are queued for
/// the weather ask alone, while a ride whose body says none is not.
#[test]
fn a_release_library_stocked_before_weather_keeps_its_series_and_owes_the_weather() {
    let _serial_state = super::serial_state();
    for upgraded in super::released_upgrades::upgraded_releases() {
        let streams = |rows: &super::released_upgrades::Snapshot| {
            rows.get("activity_streams").cloned().unwrap_or_default()
        };
        let before = streams(upgraded.before_rows());
        let after = streams(upgraded.after_rows());
        for row in &before.rows {
            let kept = after.rows.iter().any(|r| {
                ["activity_id", "kind", "data"]
                    .iter()
                    .all(|c| before.cell(row, c) == after.cell(r, c))
            });
            assert!(
                kept,
                "{}: a stored series row was lost: {row:?}",
                upgraded.name
            );
        }
        assert_eq!(before.rows.len(), after.rows.len(), "{}", upgraded.name);

        let dir = TempDir::new().expect("tempdir");
        let path = upgraded.copy_after_into(dir.path());
        let held: Vec<String> = ids(
            &Connection::open(&path).expect("open copy"),
            "SELECT DISTINCT activity_id FROM activity_streams ORDER BY activity_id",
        );
        if held.is_empty() {
            continue;
        }
        let conn = Connection::open(&path).expect("open copy");
        for (at, id) in held.iter().enumerate() {
            // The first holds weather upstream, the rest say none.
            conn.execute(
                "UPDATE activity_bodies
                    SET raw = json_set(raw, '$.has_weather', json(?2)) WHERE activity_id = ?1",
                rusqlite::params![id, if at == 0 { "true" } else { "false" }],
            )
            .expect("set the body flag");
        }
        drop(conn);

        let engine = open_and_load(&path);
        let owed = engine.activities_missing_streams(3).expect("queue");
        let weather: Vec<&str> = owed
            .iter()
            .filter(|gap| gap.weather_only)
            .map(|gap| gap.activity_id.as_str())
            .collect();
        assert_eq!(
            weather,
            vec![held[0].as_str()],
            "{}: {owed:?}",
            upgraded.name
        );
        assert!(
            owed.iter().all(|gap| gap.weather_only),
            "{}: {owed:?}",
            upgraded.name
        );
    }
}
