//! Scenario: a library from before entries kept the claim they made is opened
//! by this build: once from the schema the 0.3.x releases shipped, and once
//! from each later release's own library holding a run that posted for a ride.
//!
//! Expected behaviour: the upgrade leaves an empty claims table and every run
//! as it was, so the next push for that ride compares against the same entry
//! and the first claim recorded is the first one the build makes.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use std::path::Path;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

type Runs = Vec<(String, String, Option<String>, Option<String>)>;

fn runs(conn: &Connection) -> Runs {
    let mut stmt = conn
        .prepare(
            "SELECT activity_id, outcome, posted_title, posted_body FROM push_runs ORDER BY id",
        )
        .unwrap();
    stmt.query_map([], |row| {
        Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
    })
    .unwrap()
    .map(Result::unwrap)
    .collect()
}

fn upgraded(path: &Path, before: &Runs, from: &str) {
    let engine = PersistentEngine::new(path.to_str().unwrap()).expect("open and migrate");
    let held = engine.last_posted_push("a1").unwrap();
    drop(engine);

    let conn = Connection::open(path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    assert_eq!(
        row_count(&conn, "push_claims"),
        Some(0),
        "an upgrade from {from} starts with no claims"
    );
    assert_eq!(
        &runs(&conn),
        before,
        "an upgrade from {from} keeps every run"
    );
    if !before.is_empty() {
        assert_eq!(
            held,
            Some((
                "posted".to_string(),
                "New PR".to_string(),
                "PR on Hill".to_string()
            )),
            "the entry a run posted before {from}'s upgrade is still the one compared"
        );
    }
}

#[test]
fn an_upgrade_from_the_released_schema_starts_with_no_claims() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let seeded = seed_at_version(&path, 12);
    assert!(!tables_at(&seeded).contains(&"push_claims".to_string()));
    drop(seeded);

    upgraded(&path, &Vec::new(), "v12");
}

#[test]
fn an_upgrade_from_each_release_library_keeps_its_runs_and_starts_with_no_claims() {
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
        assert!(!tables_at(&conn).contains(&"push_claims".to_string()));
        conn.execute(
            "INSERT INTO push_runs (ts, activity_id, outcome, posted_title, posted_body)
             VALUES (100, 'a1', 'posted', 'New PR', 'PR on Hill')",
            [],
        )
        .unwrap();
        let before = runs(&conn);
        drop(conn);

        upgraded(&path, &before, release.name);
    }
}
