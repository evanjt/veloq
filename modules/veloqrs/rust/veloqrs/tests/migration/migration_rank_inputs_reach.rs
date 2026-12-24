//! Scenario: a library whose stored section ranking inputs were judged by the
//! rule that compared efforts at any age is opened by this build, once from the
//! schema the 0.3.x releases shipped and once from each later release's own
//! library, with one stored row carrying a verdict its efforts do not give.
//!
//! Expected behaviour: the upgrade keeps every section and every stored row,
//! adds the column for how far a comparison went back, and marks every section
//! so its row is judged again: the first read gives the verdict the efforts
//! give, not the stored one.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use rusqlite_migration::{M, Migrations};
use std::path::Path;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

const MIGRATION: &str = include_str!("../../src/migrations/m20261223_014704_rank_inputs_reach.sql");

fn ids(conn: &Connection, sql: &str) -> Vec<String> {
    let mut stmt = conn.prepare(sql).unwrap();
    stmt.query_map([], |row| row.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

fn section_ids(conn: &Connection) -> Vec<String> {
    ids(conn, "SELECT id FROM sections ORDER BY id")
}

fn stored_ids(conn: &Connection) -> Vec<String> {
    ids(
        conn,
        "SELECT section_id || '/' || sport_type FROM section_rank_inputs ORDER BY 1",
    )
}

/// Applies the chain from where the library stands up to and including this
/// migration, and no further, so what the migration itself did is read before
/// any later migration or engine hook runs.
fn migrated_to_this(path: &Path, from: &str) -> Connection {
    let mut conn = Connection::open(path).unwrap();
    let at = version_before(MIGRATION) as usize;
    assert!(
        user_version(&conn) as usize <= at,
        "{from} is already past the migration under test"
    );
    let prefix: Vec<M> = PersistentEngine::migration_scripts()[..=at]
        .iter()
        .copied()
        .map(M::up)
        .collect();
    Migrations::new(prefix)
        .to_latest(&mut conn)
        .unwrap_or_else(|e| panic!("{from}: migrating to this migration failed: {e}"));
    conn
}

fn the_migration_marks_every_section_and_keeps_every_row(path: &Path, from: &str) {
    let conn = Connection::open(path).unwrap();
    let sections = section_ids(&conn);
    let stored = if tables_at(&conn).contains(&"section_rank_inputs".to_string()) {
        stored_ids(&conn)
    } else {
        Vec::new()
    };
    drop(conn);

    let conn = migrated_to_this(path, from);
    assert!(
        columns_of(&conn, "section_rank_inputs").contains(&"improvement_since".to_string()),
        "{from}: the stored inputs gain the date the comparison went back to"
    );
    assert_eq!(
        section_ids(&conn),
        sections,
        "{from}: every section is kept"
    );
    assert_eq!(
        stored_ids(&conn),
        stored,
        "{from}: every stored row is kept"
    );
    assert_eq!(
        ids(
            &conn,
            "SELECT section_id FROM section_rank_dirty ORDER BY section_id"
        ),
        sections,
        "{from}: every section is marked to be judged again"
    );
}

#[test]
fn an_upgrade_from_the_released_schema_marks_every_section() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    Connection::open(&path)
        .unwrap()
        .execute_batch(&signed_in_v12_fixture())
        .expect("replay the 0.3.x library");
    assert_eq!(user_version(&Connection::open(&path).unwrap()), 12);
    the_migration_marks_every_section_and_keeps_every_row(&path, "v12");
}

#[test]
fn an_upgrade_from_each_release_library_judges_every_stored_verdict_again() {
    let _serial = super::serial_state();
    let libraries: Vec<_> = RELEASES
        .iter()
        .filter_map(|release| release.library.map(|sql| (release.name, sql)))
        .collect();
    assert!(!libraries.is_empty(), "a release ships a library fixture");
    for (name, sql) in libraries {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("library.db");
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch(sql).expect("replay the library");
        // A verdict the section's few efforts cannot give: faster, by half.
        let planted = conn
            .execute(
                "UPDATE section_rank_inputs
                 SET trend = 1, improvement_change = 0.5, improvement_basis = 0,
                     improvement_score = 0.75
                 WHERE sport_type = 'Ride'",
                [],
            )
            .unwrap();
        assert!(
            planted > 0,
            "{name}: the library stores a Ride section's inputs"
        );
        let planted_ids: Vec<String> = ids(
            &conn,
            "SELECT section_id FROM section_rank_inputs WHERE sport_type = 'Ride'",
        );
        drop(conn);

        let check = dir.path().join("migrated.db");
        std::fs::copy(&path, &check).unwrap();
        the_migration_marks_every_section_and_keeps_every_row(&check, name);

        let engine = PersistentEngine::new(path.to_str().unwrap()).expect("open and migrate");
        let ranked = engine.get_ranked_sections("Ride", 50);
        for id in &planted_ids {
            let row = ranked
                .iter()
                .find(|s| &s.section_id == id)
                .unwrap_or_else(|| panic!("{name}: {id} is ranked"));
            assert_eq!(row.trend, 0, "{name}: {id} keeps no stored verdict");
            assert_ne!(
                row.improvement_change,
                Some(0.5),
                "{name}: {id} is judged from its efforts"
            );
        }
    }
}
