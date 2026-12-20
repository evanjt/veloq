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
use rusqlite::Connection;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use tempfile::TempDir;
use veloqrs::PersistentEngine;

/// The tables holding what the athlete made or synced. Caches the engine
/// rebuilds on open are left out, since rewriting those loses nothing.
const LIBRARY_TABLES: &[&str] = &[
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

/// Names `examples/released_library.rs` writes into every release's library.
const AUTO_SECTION_NAME: &str = "Vineyard climb";
const CUSTOM_SECTION_NAME: &str = "Lake sprint";
const RETIRED_SECTION_NAME: &str = "Old drag";
const ROUTE_ID: &str = "lib-route-1";
const ROUTE_NAME: &str = "Vineyard loop";
const RIDE_IDS: [&str; 3] = ["lib-ride-1", "lib-ride-2", "lib-ride-3"];
const RUN_ID: &str = "lib-run-1";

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
fn snapshot(conn: &Connection) -> Vec<(String, Vec<String>, Vec<Vec<String>>)> {
    LIBRARY_TABLES
        .iter()
        .map(|table| {
            let columns = columns_of(conn, table);
            let rows = rows_of(conn, table, &columns);
            (table.to_string(), columns, rows)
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
                "SELECT value FROM settings WHERE key = '__athlete_id' AND value <> 'demo'"
            ),
            Vec::<String>::new(),
            "the {} library holds a real athlete id",
            release.name
        );
    }
}

/// Columns whose values moved to `ride_sources`, as (table, column, key column).
/// The upgrade keeps each value as the held `'intervals'` source of the row's key.
const MOVED_TO_RIDE_SOURCES: [(&str, &str, &str); 2] = [
    ("activities", "intervals_id", "id"),
    ("activity_bodies", "intervals_id", "activity_id"),
];

/// The values of a moved column that the upgraded database no longer holds as
/// a source of the row's key.
fn moved_values_lost(
    table: &str,
    columns: &[String],
    rows: &[Vec<String>],
    after_conn: &Connection,
) -> Vec<String> {
    let mut lost = Vec::new();
    for (moved_table, column, key_column) in MOVED_TO_RIDE_SOURCES {
        if moved_table != table {
            continue;
        }
        let (Some(at), Some(key_at)) = (
            columns.iter().position(|c| c == column),
            columns.iter().position(|c| c == key_column),
        ) else {
            continue;
        };
        let text = |cell: &str| {
            cell.strip_prefix("Text(\"")
                .and_then(|rest| rest.strip_suffix("\")"))
                .map(str::to_owned)
        };
        for row in rows {
            let Some(value) = text(&row[at]) else {
                continue;
            };
            let key = text(&row[key_at]).expect("a text key");
            let held: bool = after_conn
                .query_row(
                    "SELECT EXISTS (SELECT 1 FROM ride_sources
                     WHERE activity_id = ?1 AND kind = 'intervals' AND upstream_ref = ?2)",
                    [&key, &value],
                    |r| r.get(0),
                )
                .expect("read ride_sources");
            if !held {
                lost.push(format!(
                    "{table}.{column}: {value} of {key} is held by no source"
                ));
            }
        }
    }
    lost
}

/// The upload columns of a recording that moved to its ride's `ride_uploads`
/// row, with the column of that row each one's value is held in.
const MOVED_TO_RIDE_UPLOADS: [(&str, &str); 8] = [
    ("upload_status", "state"),
    ("retry_count", "attempts"),
    ("last_attempt_at", "last_attempt_at"),
    ("last_error", "last_error"),
    ("intervals_activity_id", "upstream_ref"),
    ("engine_reconciled", "linked"),
    ("rpe_sent", "effort_sent"),
    ("upload_in_doubt", "in_doubt"),
];

/// The upload values of a recording that the upgraded database holds on no
/// `ride_uploads` row of its ride to intervals.icu.
fn moved_upload_values_lost(
    table: &str,
    columns: &[String],
    rows: &[Vec<String>],
    after_conn: &Connection,
) -> Vec<String> {
    let mut lost = Vec::new();
    if table != "recordings" {
        return lost;
    }
    let text = |cell: &str| {
        cell.strip_prefix("Text(\"")
            .and_then(|rest| rest.strip_suffix("\")"))
            .map(str::to_owned)
    };
    let at = |name: &str| columns.iter().position(|c| c == name);
    let (Some(id_at), Some(engine_at), Some(athlete_at)) =
        (at("id"), at("engine_activity_id"), at("athlete_id"))
    else {
        return lost;
    };
    for row in rows {
        let id = text(&row[id_at]).expect("a text key");
        let ride = text(&row[engine_at]).unwrap_or_else(|| format!("local-recording-{id}"));
        let account = text(&row[athlete_at]).unwrap_or_default();
        // Two recordings of one ride hold one row, the earlier recording's.
        let held: i64 = after_conn
            .query_row(
                "SELECT COUNT(*) FROM ride_uploads WHERE activity_id = ?1 AND target = 'intervals'",
                [&ride],
                |r| r.get(0),
            )
            .expect("read ride_uploads");
        if held == 0 {
            lost.push(format!("recordings.{id}: no upload row for {ride}"));
            continue;
        }
        for (column, held_in) in [
            ("upload_status", "state"),
            ("intervals_activity_id", "upstream_ref"),
        ] {
            let Some(column_at) = at(column) else {
                continue;
            };
            let Some(value) = text(&row[column_at]) else {
                continue;
            };
            let found: bool = after_conn
                .query_row(
                    &format!(
                        "SELECT EXISTS (SELECT 1 FROM ride_uploads WHERE activity_id = ?1
                         AND target = 'intervals' AND account_ref = ?2 AND {held_in} = ?3)"
                    ),
                    [&ride, &account, &value],
                    |r| r.get(0),
                )
                .expect("read ride_uploads");
            if !found {
                lost.push(format!(
                    "recordings.{column}: {value} of {id} is held by no upload row"
                ));
            }
        }
    }
    lost
}

/// The settings key a release stamped with the library's athlete. The upgrade
/// moves it: a demo stamp becomes the demo marker, an account becomes the
/// intervals source's account, and the key itself is deleted.
const MOVED_ATHLETE_STAMP: &str = "__athlete_id";

/// Splits the athlete stamp out of the settings rows, naming it lost when the
/// upgraded database holds its value nowhere it moved to.
fn athlete_stamp_lost(
    columns: &[String],
    rows: Vec<Vec<String>>,
    after_conn: &Connection,
) -> (Vec<Vec<String>>, Vec<String>) {
    let (Some(key_at), Some(value_at)) = (
        columns.iter().position(|c| c == "key"),
        columns.iter().position(|c| c == "value"),
    ) else {
        return (rows, Vec::new());
    };
    let stamp = format!("Text(\"{MOVED_ATHLETE_STAMP}\")");
    let (moved, kept): (Vec<_>, Vec<_>) = rows.into_iter().partition(|row| row[key_at] == stamp);
    let mut lost = Vec::new();
    for row in moved {
        let value = row[value_at]
            .strip_prefix("Text(\"")
            .and_then(|rest| rest.strip_suffix("\")"))
            .map(str::trim)
            .unwrap_or_default()
            .to_owned();
        let held: bool = if value == "demo" {
            after_conn
                .query_row(
                    "SELECT EXISTS (SELECT 1 FROM settings
                     WHERE key = '__demo_library' AND value = '1')",
                    [],
                    |r| r.get(0),
                )
                .expect("read the demo marker")
        } else if value.is_empty() {
            true
        } else {
            after_conn
                .query_row(
                    "SELECT EXISTS (SELECT 1 FROM library_sources
                     WHERE kind = 'intervals' AND account_ref = ?1)",
                    [&value],
                    |r| r.get(0),
                )
                .expect("read library_sources")
        };
        if !held {
            lost.push(format!(
                "settings.{MOVED_ATHLETE_STAMP}: {value} is held by no source and no marker"
            ));
        }
    }
    (kept, lost)
}

/// What the library held that the opened database no longer reads as it did.
fn rows_lost(
    before: Vec<(String, Vec<String>, Vec<Vec<String>>)>,
    after_conn: &Connection,
) -> Vec<String> {
    let mut lost = Vec::new();
    for (table, columns, rows) in before {
        let kept = columns_of(after_conn, &table);
        if kept.is_empty() {
            lost.push(format!("{table}: the table is gone"));
            continue;
        }
        let shared: Vec<String> = columns
            .iter()
            .filter(|c| kept.contains(c))
            .cloned()
            .collect();
        lost.extend(moved_values_lost(&table, &columns, &rows, after_conn));
        lost.extend(moved_upload_values_lost(
            &table, &columns, &rows, after_conn,
        ));
        let rows = if table == "settings" {
            let (kept, stamp_lost) = athlete_stamp_lost(&columns, rows, after_conn);
            lost.extend(stamp_lost);
            kept
        } else {
            rows
        };
        let dropped: Vec<&String> = columns
            .iter()
            .filter(|c| !kept.contains(c))
            .filter(|c| {
                !MOVED_TO_RIDE_SOURCES
                    .iter()
                    .any(|(t, column, _)| *t == table && column == c)
            })
            .filter(|c| {
                table != "recordings"
                    || !MOVED_TO_RIDE_UPLOADS.iter().any(|(column, _)| column == c)
            })
            .collect();
        if !dropped.is_empty() {
            lost.push(format!("{table}: columns {dropped:?} are gone"));
        }
        let was: Vec<Vec<String>> = {
            let at: Vec<usize> = shared
                .iter()
                .map(|c| columns.iter().position(|o| o == c).unwrap())
                .collect();
            let mut projected: Vec<Vec<String>> = rows
                .iter()
                .map(|row| at.iter().map(|&i| row[i].clone()).collect())
                .collect();
            projected.sort();
            projected
        };
        // A row the open adds, a route number say, loses nothing.
        let mut now = rows_of(after_conn, &table, &shared);
        let missing: Vec<Vec<String>> = was
            .into_iter()
            .filter(|row| match now.iter().position(|kept| kept == row) {
                Some(at) => {
                    now.swap_remove(at);
                    false
                }
                None => true,
            })
            .collect();
        if !missing.is_empty() {
            lost.push(format!(
                "{table}: {} rows no longer read as they did: {missing:?}",
                missing.len()
            ));
        }
    }
    lost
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
            !detail.history.is_empty(),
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
