//! Scenario: a library a restore filled holds removed, deleted and lift
//! intents keyed under `ri_` once or several times, some beside the plain row
//! the library already held, and a named intent that rightly keeps its prefix.
//! Every release's library is opened by a build that repairs the keys.
//!
//! Expected behaviour: no removed, deleted or lift intent keeps a prefix. A
//! plain row already held wins over a prefixed copy, two prefixed copies of
//! one section leave one row, and every other row is kept as it was.

use super::migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

const MIGRATION: &str =
    include_str!("../../src/migrations/m20261225_225216_restored_intent_prefixes.sql");

const INTENTS: &str = "
    INSERT INTO section_intents (id, kind, name) VALUES
        ('ri_ri_sec_a', 'disabled', 'once'),
        ('ri_ri_ri_sec_b', 'deleted', 'thrice'),
        ('ri_sec_c', 'lift', 'lone'),
        ('sec_d', 'disabled', 'held'),
        ('ri_ri_sec_d', 'disabled', 'prefixed'),
        ('ri_sec_e', 'deleted', 'short'),
        ('ri_ri_ri_sec_e', 'deleted', 'long'),
        ('ri_sec_f', 'named', 'Typed once'),
        ('sec_g', 'disabled', 'untouched');";

fn intents(conn: &Connection) -> Vec<(String, String, String)> {
    let held: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE name = 'section_intents'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    if held == 0 {
        return Vec::new();
    }
    let mut stmt = conn
        .prepare("SELECT id, kind, COALESCE(name, '') FROM section_intents ORDER BY id, kind")
        .unwrap();
    stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

fn row(id: &str, kind: &str, name: &str) -> (String, String, String) {
    (id.into(), kind.into(), name.into())
}

#[test]
fn a_development_library_loses_the_repeated_prefixes() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    seed_at_version(&path, version_before(MIGRATION))
        .execute_batch(INTENTS)
        .unwrap();

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    drop(engine);

    let conn = Connection::open(&path).unwrap();
    assert_eq!(
        intents(&conn),
        vec![
            row("ri_sec_f", "named", "Typed once"),
            row("sec_a", "disabled", "once"),
            row("sec_b", "deleted", "thrice"),
            row("sec_c", "lift", "lone"),
            row("sec_d", "disabled", "held"),
            row("sec_e", "deleted", "short"),
            row("sec_g", "disabled", "untouched"),
        ]
    );
}

#[test]
fn every_release_keeps_its_intents() {
    let _serial = super::serial_state();
    for release in RELEASES {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("library.db");
        let before = match release.library {
            Some(dump) => {
                let conn = Connection::open(&path).unwrap();
                conn.execute_batch(dump).unwrap();
                intents(&conn)
            }
            None => intents(&seed_at_version(&path, release.user_version)),
        };

        let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
        engine.load().expect("load");
        drop(engine);

        let conn = Connection::open(&path).unwrap();
        assert_eq!(user_version(&conn), latest_version(), "{}", release.name);
        assert_eq!(intents(&conn), before, "{}: every intent is kept", release.name);
    }
}
