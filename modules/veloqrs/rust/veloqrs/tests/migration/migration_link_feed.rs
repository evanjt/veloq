//! Scenario: each released library is opened by the build that adds the change
//! feed and gates it on a linked browser.
//!
//! Expected behaviour: the clock and the marks tables are present, an epoch is
//! minted and the revision starts at zero, every row of the library is kept,
//! and, since no release could link a browser, the feed is closed: the open
//! and the first writes mark nothing. Linking a browser opens it under a new
//! epoch, and the next writes are marked under the revision the next read
//! settles.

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
fn every_released_library_keeps_its_rows_and_opens_with_its_feed_closed_until_a_browser_links() {
    let _serial = super::serial_state();
    for release in RELEASES.iter().filter(|release| release.library.is_some()) {
        let (_dir, path) = replay(release);
        let before = counts(&Connection::open(&path).expect("fixture"));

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
        // No release could link a browser, so the feed opens closed and the
        // writes of the open mark nothing.
        assert!(!linked(&conn), "{}", release.name);
        assert_eq!(marks(&conn), Vec::new(), "{}", release.name);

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

        probe_writes(&conn);
        assert_eq!(
            marks(&conn),
            Vec::new(),
            "{}: a closed feed marked",
            release.name
        );

        link_browser(&conn);
        let linked_epoch: String = conn
            .query_row("SELECT epoch FROM link_clock", [], |row| row.get(0))
            .unwrap();
        assert_ne!(
            linked_epoch, epoch,
            "{}: linking mints an epoch",
            release.name
        );
        conn.execute("UPDATE settings SET value = '2' WHERE key = 'probe'", [])
            .expect("a write once linked");
        conn.execute(
            "UPDATE route_names SET custom_name = 'Probe again' WHERE route_id = 'probe-route'",
            [],
        )
        .expect("a second write once linked");
        let changes = read(&conn, 0);
        assert!(!changes.reset, "{}", release.name);
        assert_eq!(changes.revision, 1, "{}", release.name);
        let marked: Vec<Domain> = changes.domains.iter().map(|d| d.domain).collect();
        assert_eq!(
            marked,
            vec![Domain::Routes, Domain::Settings],
            "{}",
            release.name
        );
        assert_eq!(
            changes.domains[0].items,
            vec!["probe-route".to_string()],
            "{}",
            release.name
        );
    }
}

fn linked(conn: &Connection) -> bool {
    conn.query_row("SELECT linked FROM link_clock", [], |row| row.get(0))
        .expect("the linked column")
}

fn marks(conn: &Connection) -> Vec<(String, String, i64)> {
    conn.prepare("SELECT domain, item, revision FROM link_marks ORDER BY domain, item")
        .unwrap()
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

fn link_browser(conn: &Connection) {
    veloqrs::persistence::linked_devices::add(conn, "Desk", "fp-desk", None, 1).expect("link");
}

fn probe_writes(conn: &Connection) {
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
}

/// Scenario: a library a build before the gate made, with a browser linked
/// and marks pending, is opened by the build that gates the feed. No release
/// links a browser, since the linked devices postdate every one, so such a
/// library is one the unreleased builds made.
///
/// Expected behaviour: the feed stays open, the epoch, the revision and every
/// mark are kept, so the browser's copy stays current, and the first write
/// after the upgrade writes each of its marks once.
#[test]
fn a_library_with_a_browser_linked_keeps_its_epoch_and_marks_through_the_gate() {
    let _serial = super::serial_state();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("linked.db");
    let names = PersistentEngine::migration_names();
    let scripts = PersistentEngine::migration_scripts();
    let gate = names
        .iter()
        .position(|name| *name == link_feed::GATE_MIGRATION)
        .expect("the gate migration");
    let before_gate: Vec<(&'static str, &'static str)> = names[..gate]
        .iter()
        .copied()
        .zip(scripts[..gate].iter().copied())
        .collect();
    let (epoch, held) = {
        let mut conn = Connection::open(&path).expect("open");
        PersistentEngine::migrate_with(&mut conn, &before_gate).expect("the build before");
        link_browser(&conn);
        probe_writes(&conn);
        let (epoch, revision): (String, i64) = conn
            .query_row("SELECT epoch, revision FROM link_clock", [], |row| {
                Ok((row.get(0)?, row.get(1)?))
            })
            .unwrap();
        let settled = link_feed::changes_since(&conn, &epoch, revision).expect("settle");
        conn.execute(
            "UPDATE route_names SET custom_name = 'Pending' WHERE route_id = 'probe-route'",
            [],
        )
        .expect("a pending write");
        (settled.epoch, marks(&conn))
    };
    assert!(!held.is_empty());

    drop(open(&path));
    let conn = Connection::open(&path).expect("reopen");

    assert_eq!(user_version(&conn), latest_version());
    assert!(linked(&conn), "the feed of a linked library stays open");
    let (now_epoch, revision): (String, i64) = conn
        .query_row("SELECT epoch, revision FROM link_clock", [], |row| {
            Ok((row.get(0)?, row.get(1)?))
        })
        .unwrap();
    assert_eq!(now_epoch, epoch, "the browser's copy stays this library's");
    let now = marks(&conn);
    for mark in &held {
        let kept = now
            .iter()
            .find(|(domain, item, _)| (domain, item) == (&mark.0, &mark.1))
            .unwrap_or_else(|| panic!("{mark:?} was dropped"));
        assert!(kept.2 >= mark.2, "{mark:?} went back to {kept:?}");
    }

    let total = |conn: &Connection| -> i64 {
        conn.query_row("SELECT total_changes()", [], |row| row.get(0))
            .unwrap()
    };
    let settled = link_feed::changes_since(&conn, &now_epoch, revision).expect("settle");
    let before = total(&conn);
    conn.execute(
        "UPDATE route_names SET custom_name = 'After' WHERE route_id = 'probe-route'",
        [],
    )
    .expect("a write after the gate");
    let written = total(&conn) - before;
    let marked: i64 = conn
        .query_row(
            "SELECT count(*) FROM link_marks WHERE revision > ?1",
            [settled.revision],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(marked, 2, "the routes domain and the route");
    assert_eq!(written, 1 + marked, "a mark was written more than once");
    let changes = read(&conn, settled.revision);
    assert_eq!(changes.domains.len(), 1);
    assert_eq!(changes.domains[0].items, vec!["probe-route".to_string()]);
}

#[test]
fn a_library_with_its_feed_triggers_dropped_or_old_has_them_made_again_on_open() {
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
    let body = |conn: &Connection| -> String {
        conn.query_row(
            "SELECT sql FROM sqlite_master WHERE name = 'link_feed_settings_ai'",
            [],
            |row| row.get(0),
        )
        .unwrap()
    };
    let conn = Connection::open(&path).expect("raw");
    let held = triggers(&conn);
    let made = body(&conn);
    assert_eq!(
        usize::try_from(held).unwrap(),
        link_feed::expected_trigger_count()
    );
    // A trigger a past build made marks with no browser linked.
    conn.execute_batch(
        "DROP TRIGGER link_feed_sections_ai;
         DROP TRIGGER link_feed_sections_au;
         DROP TRIGGER link_feed_sections_ad;
         DROP TRIGGER link_feed_settings_ai;
         CREATE TRIGGER link_feed_settings_ai AFTER INSERT ON settings
         BEGIN
             INSERT INTO link_marks (domain, item, revision)
             SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
             ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
         END;",
    )
    .expect("drop");
    assert_eq!(triggers(&conn), held - 3);
    drop(conn);

    drop(open(&path));

    let conn = Connection::open(&path).unwrap();
    assert_eq!(triggers(&conn), held);
    assert_eq!(body(&conn), made, "a trigger with a past body was kept");
}
