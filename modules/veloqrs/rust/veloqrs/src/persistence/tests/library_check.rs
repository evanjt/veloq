//! Scenario: a library file holds rows of stream data across many pages, and
//! one interior page is overwritten with noise while the engine is closed.
//!
//! Expected behaviour: the check records the file as damaged, the library
//! status read carries the verdict, a clean file records clean with its time,
//! a recent check is not due again, and a clean re-check does not clear a
//! damaged state until a repair does.

use super::{RECHECK_AFTER, check_due, clear_damaged, last_check, run_check};
use crate::persistence::PersistentEngine;
use crate::persistence::job_runs::{BackgroundJob, job_runs};
use crate::persistence::screens::library_status;
use crate::test_globals::serial_global_state;
use rusqlite::Connection;

fn library(dir: &std::path::Path) -> String {
    let path = dir.join("routes.db").to_string_lossy().into_owned();
    let engine = PersistentEngine::new(&path).unwrap();
    let mut insert = engine
        .db
        .prepare(
            "INSERT INTO activity_streams (activity_id, kind, data, sample_count)
             VALUES (?1, 'watts', ?2, 100)",
        )
        .unwrap();
    for n in 0..2000 {
        let data: Vec<u8> = (0..200u32)
            .map(|i| (i.wrapping_mul(2_654_435_761).wrapping_add(n) >> 7) as u8)
            .collect();
        insert
            .execute(rusqlite::params![format!("a{n}"), data])
            .unwrap();
    }
    drop(insert);
    engine
        .db
        .execute_batch("PRAGMA wal_checkpoint(TRUNCATE)")
        .unwrap();
    drop(engine);
    path
}

/// A leaf page of `activity_streams`, counted from zero, taken from the page
/// statistics so a schema change cannot move it onto another table.
fn stream_leaf_page(path: &str) -> u64 {
    let conn = Connection::open(path).unwrap();
    let page: i64 = conn
        .query_row(
            "SELECT pageno FROM dbstat WHERE name = 'activity_streams' AND pagetype = 'leaf'
             ORDER BY pageno LIMIT 1 OFFSET 20",
            [],
            |r| r.get(0),
        )
        .unwrap();
    u64::try_from(page - 1).unwrap()
}

/// Overwrite one page with noise: `target_page` counted from zero.
fn overwrite_page(path: &str, target_page: u64) {
    use std::io::{Seek, SeekFrom, Write};
    let (page_size, pages) = {
        let conn = Connection::open(path).unwrap();
        let size: i64 = conn
            .query_row("PRAGMA page_size", [], |r| r.get(0))
            .unwrap();
        let count: i64 = conn
            .query_row("PRAGMA page_count", [], |r| r.get(0))
            .unwrap();
        (size as u64, count as u64)
    };
    assert!(pages > 20, "the library spans many pages");
    let target = target_page;
    assert!(target < pages, "the page lies inside the file");
    let noise: Vec<u8> = (0..page_size).map(|i| (i * 31 + 7) as u8 ^ 0xA5).collect();
    let mut file = std::fs::OpenOptions::new().write(true).open(path).unwrap();
    file.seek(SeekFrom::Start(target * page_size)).unwrap();
    file.write_all(&noise).unwrap();
}

#[test]
fn a_page_of_noise_is_recorded_as_damage_and_reaches_the_library_status() {
    let dir = tempfile::tempdir().unwrap();
    let path = library(dir.path());
    overwrite_page(&path, stream_leaf_page(&path));

    let conn = Connection::open(&path).unwrap();
    let check = run_check(&conn, &path).expect("the check ran");

    assert!(check.damaged, "{check:?}");
    assert!(!check.report.is_empty());
    assert_eq!(last_check(&conn).unwrap(), Some(check));
    let runs = job_runs(&conn).unwrap();
    assert!(
        runs.iter()
            .any(|run| run.job == BackgroundJob::LibraryCheck)
    );
}

#[test]
fn the_library_status_carries_the_last_check() {
    let engine = PersistentEngine::in_memory().unwrap();
    assert_eq!(library_status(&engine.db).unwrap().check, None);
    crate::persistence::schema_info::set(&engine.db, "library_check_at", "1791000000000").unwrap();
    let check = library_status(&engine.db).unwrap().check.unwrap();
    assert_eq!(check.checked_at.0, 1_791_000_000_000);
    assert!(!check.damaged);
}

#[test]
fn a_clean_library_records_clean_and_is_not_due_again_inside_a_week() {
    let dir = tempfile::tempdir().unwrap();
    let path = library(dir.path());
    let conn = Connection::open(&path).unwrap();
    assert!(check_due(&conn, crate::persistence::attempts::now_ms()));

    let check = run_check(&conn, &path).expect("the check ran");

    assert!(!check.damaged);
    assert_eq!(check.report, "");
    let now = crate::persistence::attempts::now_ms();
    assert!(!check_due(&conn, now));
    let week = i64::try_from(RECHECK_AFTER.as_millis()).unwrap();
    assert!(check_due(&conn, now + week));
}

#[test]
fn a_damaged_state_survives_a_clean_check_until_a_repair_clears_it() {
    let dir = tempfile::tempdir().unwrap();
    let path = library(dir.path());
    let conn = Connection::open(&path).unwrap();
    crate::persistence::schema_info::set(&conn, "library_damaged", "Tree 4 page 9").unwrap();

    let check = run_check(&conn, &path).expect("the check ran");
    assert!(check.damaged);
    assert_eq!(check.report, "Tree 4 page 9");

    clear_damaged(&conn).unwrap();
    assert!(!last_check(&conn).unwrap().unwrap().damaged);
}

/// Walk every stream row on a connection of its own and turn the failure into
/// the engine's error the way a screen read does.
fn read_every_stream(path: &str) -> crate::VeloqError {
    let conn = Connection::open(path).unwrap();
    let tables: Vec<String> = conn
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
        .unwrap()
        .query_map([], |row| row.get(0))
        .unwrap()
        .collect::<rusqlite::Result<_>>()
        .unwrap();
    let error = tables
        .iter()
        .find_map(|table| {
            conn.prepare(&format!("SELECT * FROM \"{table}\""))
                .and_then(|mut stmt| {
                    let mut rows = stmt.query([])?;
                    while rows.next()?.is_some() {}
                    Ok(())
                })
                .err()
        })
        .expect("a read walks the damaged page");
    crate::VeloqError::database(error.to_string())
}

fn wait_for_verdict(path: &str) -> Option<super::LibraryCheck> {
    let conn = Connection::open(path).unwrap();
    for _ in 0..200 {
        if let Some(check) = last_check(&conn).unwrap() {
            return Some(check);
        }
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
    None
}

#[test]
fn a_read_of_a_damaged_page_records_the_damage_without_waiting_for_the_schedule() {
    let _serial = serial_global_state();
    let dir = tempfile::tempdir().unwrap();
    let path = library(dir.path());
    let leaf = stream_leaf_page(&path);
    overwrite_page(&path, leaf);
    crate::persistence::read_pool::bind(&path);

    let error = read_every_stream(&path);
    assert!(matches!(error, crate::VeloqError::Database { .. }));

    let check = wait_for_verdict(&path).expect("a check ran after the failed read");
    assert!(check.damaged, "{check:?}");
    crate::persistence::read_pool::close();
}

#[test]
fn an_ordinary_database_error_starts_no_check() {
    let _serial = serial_global_state();
    let dir = tempfile::tempdir().unwrap();
    let path = library(dir.path());
    crate::persistence::read_pool::bind(&path);

    let _ = crate::VeloqError::database("no such table: nothing");
    std::thread::sleep(std::time::Duration::from_millis(300));

    let conn = Connection::open(&path).unwrap();
    assert_eq!(last_check(&conn).unwrap(), None);
    crate::persistence::read_pool::close();
}

#[test]
fn a_check_is_not_started_again_while_one_runs_or_has_just_run() {
    let path = "/tmp/never-opened-library.db";
    assert!(super::claim_corruption_check(path));
    assert!(!super::claim_corruption_check(path));
    super::release_corruption_check(path);
    assert!(
        !super::claim_corruption_check(path),
        "a check that just finished is not repeated at once"
    );
}
