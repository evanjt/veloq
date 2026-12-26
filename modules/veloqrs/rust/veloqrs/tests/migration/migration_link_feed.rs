//! Scenario: each released library is opened by the build that adds the change
//! feed.
//!
//! Expected behaviour: the clock and the marks tables are present, an epoch is
//! minted and the revision starts at zero, every row of the library is kept,
//! the only marks are the settings write that mints the library's id, the
//! activities the calendar rows are rebuilt for, the strength sets and the
//! wellness days whose HRV gains its method, and the first write after
//! the upgrade is marked under the revision the next read settles.

use super::change_ledger::cache_tables;
use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use std::path::Path;
use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::persistence::link_feed::{self, Changes};
use veloqrs::persistence::tables::Domain;

fn replay(release: &Release) -> (TempDir, std::path::PathBuf) {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");
    replay_library(
        &Connection::open(&path).expect("open fixture"),
        release.library.expect("a library fixture"),
    );
    (dir, path)
}

fn open(path: &Path) -> PersistentEngine {
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open engine");
    engine.load().expect("load");
    engine
}

fn counts(conn: &Connection) -> Vec<(String, i64)> {
    let mut tables = tables_at(conn);
    tables.retain(|t| !t.starts_with("link_") && !cache_tables().contains(&t.as_str()));
    tables.sort();
    tables
        .into_iter()
        .filter(|t| t != "schema_info")
        .map(|t| {
            let n = row_count(conn, &t).unwrap_or(0);
            (t, n)
        })
        .collect()
}

fn read(conn: &Connection, revision: i64) -> Changes {
    let epoch: String = conn
        .query_row("SELECT epoch FROM link_clock", [], |row| row.get(0))
        .expect("epoch");
    link_feed::changes_since(conn, &epoch, revision).expect("changes")
}

#[test]
fn every_released_library_keeps_its_rows_and_opens_with_a_feed_that_marks_the_first_write() {
    let _serial = super::serial_state();
    for release in RELEASES.iter().filter(|release| release.library.is_some()) {
        let (_dir, path) = replay(release);
        let (before, sections) = {
            let conn = Connection::open(&path).expect("fixture");
            let sections: Vec<(String, String)> = conn
                .prepare("SELECT id FROM sections ORDER BY id")
                .unwrap()
                .query_map([], |row| Ok(("sections".to_string(), row.get(0)?)))
                .unwrap()
                .map(Result::unwrap)
                .collect();
            (counts(&conn), sections)
        };

        drop(open(&path));
        let conn = Connection::open(&path).expect("reopen");

        assert_eq!(user_version(&conn), latest_version(), "{}", release.name);
        let (epoch, revision): (String, i64) = conn
            .query_row("SELECT epoch, revision FROM link_clock", [], |row| {
                Ok((row.get(0)?, row.get(1)?))
            })
            .unwrap_or_else(|e| panic!("{}: no clock: {e}", release.name));
        assert_eq!(epoch.len(), 32, "{}: epoch {epoch:?}", release.name);
        assert_eq!(revision, 0, "{}", release.name);
        // The open mints the library's own id, a settings write, and rebuilds
        // the calendar rows the activities domain carries. The library's
        // strength sets mark the strength domain. Resolving names the method
        // of the five days' intervals.icu HRV, which changes those days.
        // Storing where each section begins, which the release did not,
        // marks every section. The route line layer is redrawn at the
        // current layer version, which marks the routes domain. Reading each
        // received calendar event into its typed columns marks every event.
        // Nothing else is marked.
        let calendar: Vec<(String, String)> = {
            let mut stmt = conn
                .prepare("SELECT event_id FROM calendar_event_bodies ORDER BY event_id")
                .unwrap();
            stmt.query_map([], |row| Ok(("calendar".to_string(), row.get(0)?)))
                .unwrap()
                .map(Result::unwrap)
                .collect()
        };
        let held_events = !calendar.is_empty();
        let marks: Vec<(String, String)> = conn
            .prepare("SELECT domain, item FROM link_marks ORDER BY domain, item")
            .unwrap()
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        let expected: Vec<(String, String)> = [("activities".to_string(), String::new())]
            .into_iter()
            .chain(
                (!calendar.is_empty())
                    .then(|| ("calendar".to_string(), String::new()))
                    .into_iter()
                    .chain(calendar),
            )
            .chain([("routes".to_string(), String::new())])
            .chain([("sections".to_string(), String::new())])
            .chain(sections)
            .chain([
                ("settings".to_string(), String::new()),
                ("strength".to_string(), String::new()),
                ("wellness".to_string(), String::new()),
                ("wellness".to_string(), "2025-10-21".to_string()),
                ("wellness".to_string(), "2025-10-22".to_string()),
                ("wellness".to_string(), "2025-10-23".to_string()),
                ("wellness".to_string(), "2025-10-24".to_string()),
                ("wellness".to_string(), "2025-10-25".to_string()),
            ])
            .collect();
        assert_eq!(marks, expected, "{}", release.name);

        let after = counts(&conn);
        for (table, held) in &before {
            let now = after
                .iter()
                .find(|(t, _)| t == table)
                .map_or(0, |(_, n)| *n);
            assert!(
                now >= *held,
                "{}: {table} held {held} rows and holds {now}",
                release.name
            );
        }

        conn.execute(
            "INSERT INTO settings (key, value, updated_at) VALUES ('probe', '1', 1)",
            [],
        )
        .expect("first write");
        conn.execute(
            "INSERT INTO route_names (route_id, custom_name) VALUES ('probe-route', 'Probe')",
            [],
        )
        .expect("second write");
        let changes = read(&conn, 0);
        assert!(!changes.reset, "{}", release.name);
        assert_eq!(changes.revision, 1, "{}", release.name);
        let marked: Vec<Domain> = changes.domains.iter().map(|d| d.domain).collect();
        let mut expected = vec![
            Domain::Activities,
            Domain::Sections,
            Domain::Routes,
            Domain::Wellness,
            Domain::Strength,
        ];
        if held_events {
            expected.push(Domain::Calendar);
        }
        expected.push(Domain::Settings);
        assert_eq!(marked, expected, "{}", release.name);
        assert_eq!(
            changes.domains[2].items,
            vec!["probe-route".to_string()],
            "{}",
            release.name
        );
    }
}

#[test]
fn a_library_with_its_feed_triggers_dropped_has_them_made_again_on_open() {
    let _serial = super::serial_state();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("library.db");
    drop(open(&path));
    let triggers = |conn: &Connection| -> i64 {
        conn.query_row(
            "SELECT count(*) FROM sqlite_master WHERE type = 'trigger'
             AND name LIKE 'link\\_feed\\_%' ESCAPE '\\'",
            [],
            |row| row.get(0),
        )
        .unwrap()
    };
    let conn = Connection::open(&path).expect("raw");
    let held = triggers(&conn);
    assert_eq!(
        usize::try_from(held).unwrap(),
        link_feed::expected_trigger_count()
    );
    conn.execute_batch(
        "DROP TRIGGER link_feed_sections_ai;
         DROP TRIGGER link_feed_sections_au;
         DROP TRIGGER link_feed_sections_ad;",
    )
    .expect("drop");
    assert_eq!(triggers(&conn), held - 3);
    drop(conn);

    drop(open(&path));

    assert_eq!(triggers(&Connection::open(&path).unwrap()), held);
}
