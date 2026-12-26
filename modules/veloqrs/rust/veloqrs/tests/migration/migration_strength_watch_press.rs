//! Scenario: a library written by each release in the field, and a library
//! holding a live lift a watch follows, are opened by a build that stores every
//! watch press before it answers.
//!
//! Expected behaviour: every release upgrades with no press stored. The
//! followed lift keeps its link and every value in it, the place number at
//! which the phone last moved the set in hand takes the address number, so a
//! press judged stale before the upgrade stays stale, and the watch's next
//! press is taken while one it already sent is not taken twice.

use super::migration_support::*;
use rusqlite::Connection;
use std::path::Path;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

const MIGRATION: &str =
    include_str!("../../src/migrations/m20261225_030358_strength_watch_press.sql");

fn reopen(path: &Path) -> PersistentEngine {
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    engine
}

fn count(conn: &Connection, sql: &str) -> i64 {
    conn.query_row(sql, [], |row| row.get(0)).unwrap()
}

#[test]
fn every_release_upgrades_with_no_press_stored() {
    let _serial = super::serial_state();
    for release in RELEASES {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("library.db");
        let before = match release.library {
            Some(dump) => {
                let conn = Connection::open(&path).unwrap();
                conn.execute_batch(dump).unwrap();
                count(&conn, "SELECT COUNT(*) FROM activities")
            }
            None => {
                let conn = seed_at_version(&path, release.user_version);
                count(&conn, "SELECT COUNT(*) FROM activities")
            }
        };

        drop(reopen(&path));

        let conn = Connection::open(&path).unwrap();
        assert_eq!(user_version(&conn), latest_version(), "{}", release.name);
        assert_eq!(
            count(&conn, "SELECT COUNT(*) FROM activities"),
            before,
            "{}: every activity is kept",
            release.name
        );
        assert_eq!(
            count(&conn, "SELECT COUNT(*) FROM strength_watch_press"),
            0,
            "{}",
            release.name
        );
    }
}

#[test]
fn a_followed_live_lift_keeps_its_link_and_its_count_of_presses() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let seed = seed_at_version(&path, version_before(MIGRATION));
    seed.execute_batch(
        "INSERT INTO strength_sessions (id, kind, started_at, created_at, current_exercise, current_set)
             VALUES ('lift', 'live', 1800000000, 1800000000, 0, 1);
         INSERT INTO strength_session_exercises (session_id, position, exercise_category, exercise_name, rest_secs)
             VALUES ('lift', 0, 23, 2, 90);
         INSERT INTO strength_session_sets (session_id, exercise_position, set_index, reps, weight_kg, done, done_at)
             VALUES ('lift', 0, 0, 8, 40.0, 1, 1800000040), ('lift', 0, 1, 8, 40.0, 0, NULL),
                    ('lift', 0, 2, 8, 40.0, 0, NULL);
         INSERT INTO strength_watch_link
             (session_id, last_seq, place_no, plan_rev, owed, address_no, addresses)
             VALUES ('lift', 1, 2, 1, 0, 2, '[{\"category\":23,\"name\":2,\"sets\":3}]');",
    )
    .unwrap();
    drop(seed);

    let engine = reopen(&path);
    let conn = Connection::open(&path).unwrap();
    let link: (i64, i64, i64, i64, String) = conn
        .query_row(
            "SELECT last_seq, place_no, address_no, moved_no, addresses
             FROM strength_watch_link WHERE session_id = 'lift'",
            [],
            |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                ))
            },
        )
        .unwrap();
    assert_eq!(
        link,
        (
            1,
            2,
            2,
            2,
            r#"[{"category":23,"name":2,"sets":3}]"#.to_string()
        )
    );

    let sent_before = engine
        .watch_message(
            r#"{"k":"ev","v":1,"id":"lift","q":1,"p":2,"t":1800000040,"e":0,"s":0,"m":"end"}"#,
        )
        .expect("press");
    let next = engine
        .watch_message(
            r#"{"k":"ev","v":1,"id":"lift","q":2,"p":2,"t":1800000100,"e":0,"s":1,"m":"end"}"#,
        )
        .expect("press");

    assert_eq!(sent_before.reply.unwrap()["q"], 1);
    assert!(!sent_before.changed);
    assert_eq!(next.reply.unwrap()["q"], 2);
    let session = engine.live_strength_session().unwrap().expect("live");
    let done: Vec<bool> = session.exercises[0].sets.iter().map(|s| s.done).collect();
    assert_eq!(done, vec![true, true, false]);
}
