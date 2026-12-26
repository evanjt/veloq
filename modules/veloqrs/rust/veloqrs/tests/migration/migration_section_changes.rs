//! Scenario: a library written by each release in the field is opened by this
//! build, which fills in what its section changes never stored.
//!
//! Expected behaviour: a re-cut gains a length, a moved end or a quiet mark
//! only where the stored lines prove it. The line before a change is the one
//! the latest earlier row put in force, with no unnamed version between, so a
//! revert or an adoption is not read as version minus one. Every row keeps its
//! id, and a second pass changes nothing. A 0.3.x library gains its baseline
//! rows, each measuring its first line.

use super::migration_support::*;
use rusqlite::{Connection, params};
use std::collections::BTreeMap;
use std::path::Path;
use tempfile::TempDir;
use veloqrs::persistence::codec::encode_polyline;
use veloqrs::{GpsPoint, PersistentEngine};

const MIGRATION: &str =
    include_str!("../../src/migrations/m20261224_182841_section_change_fill.sql");

const SECTION: &str = "sec-ledger";

/// Metres per degree of latitude, for drawing lines of a chosen length.
const METRES_PER_DEGREE: f64 = 111_195.0;

/// A line due north from one start, `metres` long, `east` metres to the side.
fn line(metres: f64, east: f64) -> Vec<GpsPoint> {
    let steps = (metres / 50.0).round() as usize;
    let lng = 7.0 + east / (METRES_PER_DEGREE * 46.0_f64.to_radians().cos());
    (0..=steps)
        .map(|i| {
            GpsPoint::new(
                46.0 + (i as f64 * metres / steps as f64) / METRES_PER_DEGREE,
                lng,
            )
        })
        .collect()
}

fn length(points: &[GpsPoint]) -> f64 {
    let decoded = veloqrs::persistence::codec::decode_polyline(&encode_polyline(points)).unwrap();
    veloqrs::matching::calculate_route_distance(&decoded)
}

/// The lines stored by version. A version missing here was pruned.
fn stored_lines() -> BTreeMap<i64, Vec<GpsPoint>> {
    BTreeMap::from([
        (1, line(500.0, 0.0)),
        (2, line(600.0, 0.0)),
        (4, line(800.0, 0.0)),
        (5, line(900.0, 0.0)),
        (6, line(950.0, 0.0)),
        (7, line(1000.0, 0.0)),
        (8, line(1000.0, 4.0)),
        (9, line(1100.0, 0.0)),
        (10, line(1200.0, 0.0)),
    ])
}

/// A section's ledger as a 0.4.x build wrote it: a re-cut whose earlier line is
/// stored, one whose own line is pruned, one whose earlier line is pruned, one
/// after a revert, an adoption, a redraw of unmoved ground, and one after a
/// version no row names. Beside it, rows the actor rules read.
fn seed_ledger(conn: &Connection) {
    for (version, points) in stored_lines() {
        conn.execute(
            "INSERT INTO section_geometry (section_id, version, created_at, blob)
             VALUES (?1, ?2, '2026-01-01 00:00:00', ?3)",
            params![SECTION, version, encode_polyline(&points)],
        )
        .unwrap();
    }
    let rows: &[(i64, &str, &str, &str, Option<i64>)] = &[
        (9001, SECTION, "formed", "{}", Some(1)),
        (
            9002,
            SECTION,
            "recut",
            r#"{"around":["ghost-ride"]}"#,
            Some(2),
        ),
        (9003, SECTION, "recut", "{}", Some(3)),
        (9004, SECTION, "recut", "{}", Some(4)),
        (9005, SECTION, "reverted", r#"{"version":2}"#, Some(2)),
        (9006, SECTION, "recut", "{}", Some(5)),
        (
            9007,
            SECTION,
            "recut",
            r#"{"reason":"adopted","from_distance_m":950.0,"to_distance_m":1000.0}"#,
            Some(7),
        ),
        (9008, SECTION, "recut", "{}", Some(8)),
        (9009, SECTION, "recut", "{}", Some(10)),
        (
            9010,
            SECTION,
            "renamed",
            r#"{"from":null,"to":"Hill"}"#,
            None,
        ),
        (
            9011,
            SECTION,
            "algorithm_changed",
            r#"{"around":["kept-ride"]}"#,
            None,
        ),
        (9012, "sec-gone", "dissolved", r#"{"prs":[]}"#, None),
        (9013, "sec-deleted", "archived", r#"{"name":"Mine"}"#, None),
        (9014, "sec-deleted", "dissolved", r#"{"name":"Mine"}"#, None),
        (9015, "sec-other", "dissolved", r#"{"name":"Other"}"#, None),
    ];
    for &(id, section, kind, details, version) in rows {
        conn.execute(
            "INSERT INTO section_history (id, section_id, at, kind, details, geometry_version)
             VALUES (?1, ?2, datetime('2026-01-01', '+' || (?1 - 9000) || ' days'), ?3, ?4, ?5)",
            params![id, section, kind, details, version],
        )
        .unwrap();
    }
}

/// Each ledger row: its id, kind, details, quiet mark and actor.
type Ledger = BTreeMap<i64, (String, Option<String>, i64, Option<String>)>;

fn ledger(conn: &Connection) -> Ledger {
    conn.prepare("SELECT id, kind, details, quiet, actor FROM section_history")
        .unwrap()
        .query_map([], |row| {
            Ok((
                row.get(0)?,
                (row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?),
            ))
        })
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

fn details(ledger: &Ledger, id: i64) -> serde_json::Value {
    serde_json::from_str(ledger[&id].1.as_deref().unwrap()).unwrap()
}

/// The lengths a row measured, before and after, to the decimetre.
fn lengths(ledger: &Ledger, id: i64) -> (Option<i64>, Option<i64>) {
    let measured = details(ledger, id)["measured"].clone();
    assert!(measured.is_object(), "row {id} is measured: {measured}");
    let decimetres = |key: &str| measured[key].as_f64().map(|m| (m * 10.0).round() as i64);
    (decimetres("length_before"), decimetres("length_after"))
}

fn decimetres(metres: f64) -> Option<i64> {
    Some((metres * 10.0).round() as i64)
}

fn upgrade(path: &Path) {
    drop(PersistentEngine::new(path.to_str().unwrap()).expect("open"));
}

#[test]
fn an_upgrade_fills_section_changes_only_where_the_stored_lines_prove_them() {
    let _serial = super::serial_state();
    let lines = stored_lines();
    let len = |version: i64| decimetres(length(&lines[&version]));
    for release in RELEASES.iter().filter(|release| release.library.is_some()) {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("library.db");
        let ids_before: Vec<i64> = {
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch(release.library.unwrap()).unwrap();
            seed_ledger(&conn);
            conn.prepare("SELECT id FROM section_history ORDER BY id")
                .unwrap()
                .query_map([], |row| row.get(0))
                .unwrap()
                .map(Result::unwrap)
                .collect()
        };

        upgrade(&path);

        let conn = Connection::open(&path).unwrap();
        // The open measures and leaves the `around` lists to the pass after it.
        PersistentEngine::judge_section_changes(&conn).unwrap();
        let after = ledger(&conn);
        let name = release.name;
        assert_eq!(
            after.keys().copied().collect::<Vec<_>>(),
            ids_before,
            "{name}: every row keeps its id"
        );
        assert_eq!(
            lengths(&after, 9002),
            (len(1), len(2)),
            "{name}: stored pair"
        );
        assert_eq!(
            details(&after, 9002)["measured"]["moved"],
            "end",
            "{name}: the far end moved"
        );
        assert_eq!(
            lengths(&after, 9003),
            (len(2), None),
            "{name}: own line pruned"
        );
        assert_eq!(
            lengths(&after, 9004),
            (None, len(4)),
            "{name}: earlier line pruned"
        );
        assert_eq!(
            lengths(&after, 9006),
            (len(2), len(5)),
            "{name}: after a revert"
        );
        assert_eq!(
            lengths(&after, 9007),
            (decimetres(950.0), decimetres(1000.0)),
            "{name}: an adoption copies its pair"
        );
        assert_eq!(
            lengths(&after, 9008),
            (len(7), len(8)),
            "{name}: unmoved ground"
        );
        assert_eq!(
            lengths(&after, 9009),
            (None, len(10)),
            "{name}: a version no row names stands between"
        );
        let quiet: Vec<i64> = after
            .iter()
            .filter(|(_, row)| row.2 != 0)
            .map(|(id, _)| *id)
            .collect();
        assert_eq!(quiet, [9008], "{name}: only the proven redraw is quiet");

        assert_eq!(details(&after, 9002)["around_judged"], true, "{name}");
        let unproven = details(&after, 9011);
        assert_eq!(
            unproven["around"],
            serde_json::json!(["kept-ride"]),
            "{name}"
        );
        assert_eq!(unproven["around_judged"], true, "{name}");
        assert_eq!(unproven["around_unproven"], true, "{name}");

        let actors: BTreeMap<i64, Option<&str>> = after
            .iter()
            .map(|(id, row)| (*id, row.3.as_deref()))
            .filter(|(id, _)| [9005, 9010, 9012, 9014, 9015, 9002].contains(id))
            .collect();
        assert_eq!(
            actors,
            BTreeMap::from([
                (9002, None),
                (9005, Some("athlete")),
                (9010, Some("athlete")),
                (9012, Some("detector")),
                (9014, Some("athlete")),
                (9015, None),
            ]),
            "{name}: actors only where the kind proves them"
        );

        let step = version_before(MIGRATION) as i32 + 1;
        let ran = PersistentEngine::run_step_hooks(&conn, step).unwrap();
        assert!(
            !ran.is_empty(),
            "{name}: the fill is a hook of its own step"
        );
        assert_eq!(
            ledger(&conn),
            after,
            "{name}: a second pass changes nothing"
        );
        drop(conn);
        upgrade(&path);
        let conn = Connection::open(&path).unwrap();
        assert_eq!(
            ledger(&conn),
            after,
            "{name}: a second open changes nothing"
        );
    }
}

#[test]
fn an_upgrade_from_0_3_measures_each_baseline_line() {
    let _serial = super::serial_state();
    let release = RELEASES
        .iter()
        .find(|release| release.library.is_none())
        .expect("a 0.3.x release");
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let drawn = line(700.0, 0.0);
    {
        let conn = seed_at_version(&path, release.user_version);
        conn.execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date)
             VALUES ('ride-1', 'Ride', 46.0, 46.1, 7.0, 7.1, 1600000000)",
            [],
        )
        .unwrap();
        let polyline: Vec<serde_json::Value> = drawn
            .iter()
            .map(|p| serde_json::json!({"latitude": p.latitude, "longitude": p.longitude}))
            .collect();
        conn.execute(
            "INSERT INTO sections (id, section_type, sport_type, polyline_json, distance_meters)
             VALUES ('sec-old', 'auto', 'Ride', ?1, 700.0)",
            [serde_json::to_string(&polyline).unwrap()],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO section_activities (section_id, activity_id, start_index, end_index)
             VALUES ('sec-old', 'ride-1', 0, 10)",
            [],
        )
        .unwrap();
    }

    upgrade(&path);

    let conn = Connection::open(&path).unwrap();
    let after = ledger(&conn);
    let baselines: Vec<i64> = after
        .iter()
        .filter(|(_, row)| row.0 == "baseline")
        .map(|(id, _)| *id)
        .collect();
    assert_eq!(baselines.len(), 1, "one baseline row: {after:?}");
    assert_eq!(
        lengths(&after, baselines[0]),
        (None, decimetres(length(&drawn))),
        "the baseline measures version 1"
    );
}
