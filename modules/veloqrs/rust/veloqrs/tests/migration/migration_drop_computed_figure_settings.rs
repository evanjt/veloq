//! Scenario: a library holds the switch an earlier build kept for showing its
//! own fitness, fatigue, form and ramp rate, and the notice it kept of days
//! that moved from those figures to intervals.icu's, beside the athlete's other
//! settings. It is opened by a build that works none of those figures out.
//!
//! Expected behaviour: the upgrade deletes both rows and keeps every other
//! setting with its value, so no stored row names a figure Veloq does not have.

use super::migration_support::*;
use rusqlite::Connection;
use rusqlite_migration::{M, Migrations};
use tempfile::TempDir;
use veloqrs::PersistentEngine;

const MIGRATION: &str =
    include_str!("../../src/migrations/m20261223_053255_drop_computed_figure_settings.sql");

/// The two rows the earlier builds wrote, with the values they wrote.
const RETIRED: [(&str, &str); 2] = [
    ("veloq-use-computed-figures", "1"),
    ("__fitness_source_change", "2023-11-15 2023-11-16"),
];

/// A setting of the athlete's own, which the upgrade must leave alone.
const KEPT: (&str, &str) = ("unit_system", "imperial");

fn migrate(conn: &mut Connection, up_to: usize) {
    let prefix: Vec<M> = PersistentEngine::migration_scripts()[..up_to]
        .iter()
        .copied()
        .map(M::up)
        .collect();
    Migrations::new(prefix).to_latest(conn).unwrap();
}

fn put(conn: &Connection, (key, value): (&str, &str)) {
    conn.execute(
        "INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?1, ?2, 0)",
        [key, value],
    )
    .unwrap();
}

fn value_of(conn: &Connection, key: &str) -> Option<String> {
    conn.query_row("SELECT value FROM settings WHERE key = ?1", [key], |row| {
        row.get(0)
    })
    .ok()
}

#[test]
fn the_upgrade_deletes_both_rows_and_keeps_every_other_setting() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let mut conn = Connection::open(dir.path().join("library.db")).unwrap();
    let at = version_before(MIGRATION) as usize;
    migrate(&mut conn, at);
    for row in RETIRED {
        put(&conn, row);
    }
    put(&conn, KEPT);

    migrate(&mut conn, at + 1);

    for (key, _) in RETIRED {
        assert_eq!(value_of(&conn, key), None, "{key} is deleted");
    }
    assert_eq!(value_of(&conn, KEPT.0).as_deref(), Some(KEPT.1));
}

#[test]
fn a_library_from_0_4_0_holds_neither_row_once_opened() {
    let _serial = super::serial_state();
    let release = RELEASES
        .iter()
        .find(|release| release.name == "0.4.0")
        .expect("0.4.0 is a release in the field");
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    {
        let conn = Connection::open(&path).unwrap();
        replay_library(&conn, release.library.expect("0.4.0 carries a library"));
        for row in RETIRED {
            put(&conn, row);
        }
    }

    drop(PersistentEngine::new(path.to_str().unwrap()).expect("open"));

    let conn = Connection::open(&path).unwrap();
    for (key, _) in RETIRED {
        assert_eq!(value_of(&conn, key), None, "{key} is deleted");
    }
    assert_eq!(
        value_of(&conn, "unit_system").as_deref(),
        Some("metric"),
        "the 0.4.0 library's own setting stays"
    );
}
