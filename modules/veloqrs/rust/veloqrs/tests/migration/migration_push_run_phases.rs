//! Scenario: a library holding native push runs from before a run recorded
//! when it started and how long each phase took is opened by this build: once
//! from the schema the 0.3.x releases shipped, and once from each later
//! release's own library.
//!
//! Expected behaviour: every run is kept as it was, with no start and no phase
//! durations, and the entry a run posted is still the one the next push for
//! that ride is compared against.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use std::path::Path;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

const TIMES: [&str; 6] = [
    "started_ms",
    "fetch_ms",
    "index_ms",
    "regroup_ms",
    "sections_ms",
    "ladder_ms",
];

type Runs = Vec<(i64, String, String, Option<String>, Option<String>)>;

fn runs(conn: &Connection) -> Runs {
    let mut stmt = conn
        .prepare(
            "SELECT ts, activity_id, outcome, posted_title, posted_body FROM push_runs
             ORDER BY id",
        )
        .unwrap();
    stmt.query_map([], |row| {
        Ok((
            row.get(0)?,
            row.get(1)?,
            row.get(2)?,
            row.get(3)?,
            row.get(4)?,
        ))
    })
    .unwrap()
    .map(Result::unwrap)
    .collect()
}

/// A failed run and a posted one, where the schema has the table for them.
fn seed_runs(conn: &Connection) -> Runs {
    if !tables_at(conn).contains(&"push_runs".to_string()) {
        return Vec::new();
    }
    conn.execute_batch(
        "INSERT INTO push_runs (ts, activity_id, outcome, detail)
         VALUES (90, 'a2', 'failed', 'the detail of a2: offline');",
    )
    .unwrap();
    if columns_of(conn, "push_runs").contains(&"posted_title".to_string()) {
        conn.execute_batch(
            "INSERT INTO push_runs (ts, activity_id, outcome, posted_title, posted_body)
             VALUES (100, 'a1', 'posted', 'New PR', 'PR on Hill');",
        )
        .unwrap();
    }
    runs(conn)
}

fn upgraded(path: &Path, before: &Runs, from: &str) {
    let engine = PersistentEngine::new(path.to_str().unwrap()).expect("open and migrate");
    let held = engine.last_posted_push("a1").unwrap();
    drop(engine);

    let conn = Connection::open(path).unwrap();
    assert_eq!(user_version(&conn), latest_version(), "{from}");
    let columns = columns_of(&conn, "push_runs");
    for column in TIMES {
        assert!(
            columns.contains(&column.to_string()),
            "an upgrade from {from} adds {column}"
        );
    }
    assert_eq!(
        &runs(&conn),
        before,
        "an upgrade from {from} keeps every run"
    );
    let timed: i64 = conn
        .query_row(
            &format!(
                "SELECT COUNT(*) FROM push_runs WHERE {}",
                TIMES.map(|c| format!("{c} IS NOT NULL")).join(" OR ")
            ),
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(timed, 0, "a run kept from {from} carries no times");
    let posted = before.iter().any(|run| run.1 == "a1" && run.3.is_some());
    assert_eq!(
        held,
        posted.then(|| {
            (
                "posted".to_string(),
                "New PR".to_string(),
                "PR on Hill".to_string(),
            )
        }),
        "the entry a run posted before {from}'s upgrade is still the one compared"
    );
}

#[test]
fn an_upgrade_from_the_released_schema_adds_the_times() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let seeded = seed_at_version(&path, 12);
    let before = seed_runs(&seeded);
    drop(seeded);

    upgraded(&path, &before, "v12");
}

#[test]
fn an_upgrade_from_each_release_library_keeps_its_runs_untimed() {
    let _serial = super::serial_state();
    let libraries: Vec<_> = RELEASES
        .iter()
        .filter_map(|release| release.library.map(|sql| (release, sql)))
        .collect();
    assert!(
        !libraries.is_empty(),
        "no release carries a library fixture"
    );
    for (release, sql) in libraries {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("routes.db");
        let conn = Connection::open(&path).unwrap();
        replay_library(&conn, sql);
        let before = seed_runs(&conn);
        assert!(!before.is_empty(), "{} holds push runs", release.name);
        drop(conn);

        upgraded(&path, &before, release.name);
    }
}
