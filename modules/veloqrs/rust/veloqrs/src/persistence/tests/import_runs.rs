//! Scenario: an athlete scans two collections, confirms the first and leaves
//! the second at its preview, then opens the import screen again.
//!
//! Expected behaviour: the history lists both runs newest first with their
//! counts and whether each was confirmed, and only the unconfirmed one can be
//! dropped, taking its entries with it.
//!
//! Scenario: a collection of 4,000 files is scanned and the import screen
//! reads its preview, history and progress.
//!
//! Expected behaviour: the reads that return one page cost the same number of
//! SQLite virtual machine steps beside a 200-file run as beside a 4,000-file
//! one even when the run has no failed or ambiguous file to list, and the reads that count a run cost steps in proportion to its files.
//! The steps come from SQLite's progress handler, which reads no clock.

use super::{
    Class, FileFacts, Origin, ScannedEntry, class_counts, class_span, confirm_run, drop_scan,
    end_scan, entries_with, history, last_entry, open_scan, record_scanned, run, scanned_page,
};
use crate::persistence::PersistentEngine;
use crate::persistence::import_runs::Outcome;
use rusqlite::Connection;
use std::sync::atomic::{AtomicUsize, Ordering};

fn entry(idx: u64, class: Class) -> ScannedEntry {
    ScannedEntry {
        idx,
        path: format!("ride-{idx}.fit"),
        size: Some(10),
        sha256: None,
        class,
        activity_id: None,
        adds: Vec::new(),
        rivals: Vec::new(),
        reason: None,
        facts: FileFacts::default(),
    }
}

fn scan(conn: &Connection, label: &str, at: i64, classes: &[Class]) -> i64 {
    let id = open_scan(conn, Origin::Picker, Some(label), "/pick", label, at).unwrap();
    for (idx, class) in classes.iter().enumerate() {
        record_scanned(conn, id, &entry(idx as u64, *class), at).unwrap();
    }
    end_scan(conn, id, classes.len() as u64, at + 1).unwrap();
    id
}

fn entries_of(conn: &Connection, run_id: i64) -> i64 {
    conn.query_row(
        "SELECT count(*) FROM import_entries WHERE run_id = ?1",
        [run_id],
        |row| row.get(0),
    )
    .unwrap()
}

#[test]
fn the_history_lists_runs_newest_first_with_counts_and_confirmation() {
    let engine = PersistentEngine::in_memory().unwrap();
    let conn = &engine.db;
    let first = scan(
        conn,
        "spring",
        1_700_000_000,
        &[Class::New, Class::New, Class::Held, Class::Unreadable],
    );
    confirm_run(conn, first, 1_700_000_100).unwrap();
    let second = scan(
        conn,
        "summer",
        1_700_001_000,
        &[Class::New, Class::Enhances],
    );

    let runs = history(conn, 10).unwrap();

    let ids: Vec<i64> = runs.iter().map(|r| r.run.id).collect();
    assert_eq!(ids, [second, first]);
    assert_eq!(runs[0].run.label.as_deref(), Some("summer"));
    assert!(!runs[0].confirmed);
    assert_eq!((runs[0].classes.new, runs[0].classes.enhances), (1, 1));
    assert!(runs[1].confirmed);
    assert_eq!(
        (
            runs[1].classes.new,
            runs[1].classes.held,
            runs[1].classes.unreadable
        ),
        (2, 1, 1)
    );
    assert_eq!(history(conn, 1).unwrap().len(), 1, "the limit holds");
}

#[test]
fn only_a_previewed_unconfirmed_run_can_be_dropped() {
    let engine = PersistentEngine::in_memory().unwrap();
    let conn = &engine.db;
    let confirmed = scan(conn, "kept", 1_700_000_000, &[Class::New]);
    confirm_run(conn, confirmed, 1_700_000_100).unwrap();
    let dismissed = scan(conn, "dismissed", 1_700_001_000, &[Class::New, Class::Held]);

    assert!(
        !drop_scan(conn, confirmed).unwrap(),
        "a confirmed run stays"
    );
    assert_eq!(entries_of(conn, confirmed), 1);
    assert!(drop_scan(conn, dismissed).unwrap());
    assert_eq!(entries_of(conn, dismissed), 0, "its entries go with it");
    assert!(
        !drop_scan(conn, dismissed).unwrap(),
        "a second drop finds nothing"
    );
    assert!(!drop_scan(conn, 9_999).unwrap());
    let ids: Vec<i64> = history(conn, 10)
        .unwrap()
        .iter()
        .map(|r| r.run.id)
        .collect();
    assert_eq!(ids, [confirmed]);
}

static STEPS: AtomicUsize = AtomicUsize::new(0);

fn count_step() -> bool {
    STEPS.fetch_add(1, Ordering::SeqCst);
    false
}

/// The virtual machine steps `read` costs on `conn`.
fn steps_in<T>(engine: &mut PersistentEngine, read: impl FnOnce(&Connection) -> T) -> usize {
    STEPS.store(0, Ordering::SeqCst);
    engine.db.progress_handler(1, Some(count_step)).unwrap();
    let result = read(&engine.db);
    engine.db.progress_handler(1, None::<fn() -> bool>).unwrap();
    std::hint::black_box(result);
    STEPS.load(Ordering::SeqCst)
}

/// A run of `files` entries cycling through the classes, each with a start
/// and a sport so the span read has something to group.
fn scan_of_size(conn: &Connection, files: u64) -> i64 {
    let classes = [Class::New, Class::Held, Class::Enhances, Class::Unreadable];
    let id = open_scan(conn, Origin::Picker, None, "/pick", &format!("c{files}"), 0).unwrap();
    conn.execute_batch("BEGIN").unwrap();
    for idx in 0..files {
        let mut e = entry(idx, classes[usize::try_from(idx % 4).unwrap()]);
        e.facts.start_utc = Some(i64::try_from(idx).unwrap() * 3_600);
        e.facts.sport = Some(if idx % 3 == 0 { "Ride" } else { "Run" }.to_owned());
        record_scanned(conn, id, &e, 0).unwrap();
    }
    conn.execute(
        "UPDATE import_entries SET outcome = CASE idx % 4
             WHEN 0 THEN 'stored' WHEN 2 THEN 'linked' ELSE 'held' END
         WHERE run_id = ?1",
        [id],
    )
    .unwrap();
    conn.execute_batch("COMMIT").unwrap();
    end_scan(conn, id, files, 1).unwrap();
    id
}

#[cfg_attr(not(feature = "vault"), ignore = "vault")]
#[test]
fn the_import_screen_reads_scale_with_the_page_not_the_collection() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let small = scan_of_size(&engine.db, 200);
    let large = scan_of_size(&engine.db, 4_000);

    let mut page = |id| {
        steps_in(&mut engine, |conn| {
            (
                run(conn, id).unwrap(),
                scanned_page(conn, id, Class::New, 0, 50).unwrap(),
                last_entry(conn, id).unwrap(),
                entries_with(conn, id, &[Outcome::Unreadable], 50).unwrap(),
                entries_with(conn, id, &[Outcome::Stored, Outcome::Ambiguous], 50).unwrap(),
            )
        })
    };
    let (page_small, page_large) = (page(small), page(large));
    assert!(
        page_large <= page_small + page_small / 4,
        "a page and progress read costs {page_small} steps beside 200 files and {page_large} beside 4,000"
    );

    let mut count = |id| {
        steps_in(&mut engine, |conn| {
            (
                class_counts(conn, id).unwrap(),
                class_span(conn, id, Class::New).unwrap(),
            )
        })
    };
    let (count_small, count_large) = (count(small), count(large));
    assert!(
        count_large <= count_small * 20 * 2,
        "a count read costs {count_small} steps beside 200 files and {count_large} beside 4,000"
    );

    let listed = steps_in(&mut engine, |conn| history(conn, 20).unwrap());
    assert_eq!(history(&engine.db, 20).unwrap().len(), 2);
    assert!(
        listed <= (count_small + count_large) * 2,
        "the history of both runs costs {listed} steps, its counts cost {}",
        count_small + count_large
    );
}
