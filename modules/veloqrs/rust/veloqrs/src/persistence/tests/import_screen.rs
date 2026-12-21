//! Scenario: a collection is scanned: five new rides over two calendar years
//! and three months (one starting late on the last evening of a year in UTC
//! and early the next morning on the wall clock, one with two candidate rows),
//! two rides the library holds under another row (one with no start), one
//! file it holds already, and three files refused for two reasons.
//!
//! Expected behaviour: one read answers the totals, the possible duplicates,
//! the new rides' span, distance, time and sports, a row per year and month
//! newest first by the wall-clock start, the undated entry outside any year,
//! and the refusals grouped by reason with the commonest first. An import
//! that does not exist answers nothing.

use crate::ffi_types::{
    FfiImportClass, FfiImportEntriesPage, FfiImportFilter, FfiImportFilterKind, FfiImportHalt,
    FfiImportOutcomeFilter, FfiImportResult, FfiImportRunState, FfiImportSummary,
};
use crate::persistence::PersistentEngine;
use crate::persistence::import_runs::{
    Class, EntryRecord, FileFacts, Origin, Outcome, RunState, ScannedEntry, confirm_run, end_run,
    end_scan, open_scan, record_entry, record_scanned,
};
use rusqlite::Connection;

const HOUR: i64 = 3600;

fn entry(idx: u64, class: Class) -> ScannedEntry {
    ScannedEntry {
        idx,
        path: format!("ride-{idx}.fit"),
        size: Some(10),
        sha256: None,
        class,
        activity_id: None,
        adds: Vec::new(),
        reason: None,
        rivals: Vec::new(),
        facts: FileFacts::default(),
        listed_name: None,
    }
}

/// A new ride starting at `start_utc` with a wall clock `offset_hours` ahead.
fn ride(
    idx: u64,
    class: Class,
    start_utc: i64,
    offset_hours: i64,
    sport: &str,
    distance_m: f64,
    elapsed_s: Option<i64>,
) -> ScannedEntry {
    ScannedEntry {
        facts: FileFacts {
            distance_m: Some(distance_m),
            start_utc: Some(start_utc),
            start_local: Some(start_utc + offset_hours * HOUR),
            sport: Some(sport.to_string()),
            elapsed_s,
            ..FileFacts::default()
        },
        ..entry(idx, class)
    }
}

fn refused(idx: u64, class: Class, name: &str, reason: &str) -> ScannedEntry {
    ScannedEntry {
        path: name.to_string(),
        reason: Some(reason.to_string()),
        ..entry(idx, class)
    }
}

fn scanned(conn: &Connection, entries: &[ScannedEntry]) -> i64 {
    let id = open_scan(
        conn,
        Origin::Picker,
        Some("archive"),
        "/pick",
        "digest",
        1_700_000_000,
    )
    .unwrap();
    for e in entries {
        record_scanned(conn, id, e, 1_700_000_000).unwrap();
    }
    end_scan(conn, id, entries.len() as u64, 1_700_000_001).unwrap();
    id
}

fn collection() -> Vec<ScannedEntry> {
    let mut late_evening = ride(
        3,
        Class::New,
        1_735_675_200,
        10,
        "running",
        2_500.0,
        Some(250),
    );
    late_evening.rivals = vec!["a".to_string(), "b".to_string()];
    vec![
        ride(
            0,
            Class::New,
            1_710_072_000,
            10,
            "cycling",
            10_000.0,
            Some(1_000),
        ),
        ride(
            1,
            Class::New,
            1_710_936_000,
            10,
            "cycling",
            20_000.0,
            Some(2_000),
        ),
        ride(
            2,
            Class::New,
            1_730_808_000,
            10,
            "running",
            5_000.0,
            Some(500),
        ),
        late_evening,
        ride(4, Class::New, 1_736_942_400, 10, "cycling", 1_000.0, None),
        ride(
            5,
            Class::Enhances,
            1_710_072_000,
            10,
            "cycling",
            9_000.0,
            Some(900),
        ),
        entry(6, Class::Enhances),
        ride(7, Class::Held, 1_736_942_400, 10, "cycling", 1_000.0, None),
        refused(8, Class::Unreadable, "a.fit", "the file did not decode"),
        refused(9, Class::Unreadable, "b.fit", "the file did not decode"),
        refused(10, Class::Unreadable, "c.fit", "the file is cut short"),
    ]
}

#[test]
fn one_read_answers_what_the_import_would_do() {
    let engine = PersistentEngine::in_memory().unwrap();
    let conn = &engine.db;
    hold(conn, "a", "Lunch ride", 1_700_000_000);
    hold(conn, "b", "Lunch ride again", 1_700_000_100);
    let run = scanned(conn, &collection());

    let summary = FfiImportSummary::read(conn, run).expect("the run is scanned");

    assert_eq!(summary.run_id, u32::try_from(run).unwrap());
    assert!(!summary.confirmed);
    assert_eq!(
        (
            summary.totals.new,
            summary.totals.enhances,
            summary.totals.held,
            summary.totals.unreadable
        ),
        (5, 2, 1, 3)
    );
    assert_eq!(summary.possible_duplicates, 1);
    assert_eq!(summary.first_start, Some(1_710_072_000.0));
    assert_eq!(summary.last_start, Some(1_736_942_400.0));
    assert!((summary.distance - 38_500.0).abs() < f64::EPSILON);
    assert!((summary.elapsed - 3_750.0).abs() < f64::EPSILON);
    let sports: Vec<(&str, u32)> = summary
        .sports
        .iter()
        .map(|s| (s.sport.as_str(), s.count))
        .collect();
    assert_eq!(sports, [("cycling", 3), ("running", 2)]);

    let years: Vec<u32> = summary.years.iter().map(|y| y.year).collect();
    assert_eq!(years, [2025, 2024], "newest first");
    let counts = |p: crate::ffi_types::FfiImportPeriod| (p.new, p.enhances, p.held);
    assert_eq!(counts(summary.years[0].counts), (2, 0, 1));
    assert_eq!(counts(summary.years[1].counts), (3, 1, 0));
    let months = |year: usize| -> Vec<(u32, (u32, u32, u32))> {
        summary.years[year]
            .months
            .iter()
            .map(|m| (m.month, counts(m.counts)))
            .collect()
    };
    assert_eq!(
        months(0),
        [(1, (2, 0, 1))],
        "the ride that began late on the last evening of 2024 by UTC is in January 2025"
    );
    assert_eq!(months(1), [(11, (1, 0, 0)), (3, (2, 1, 0))]);
    assert_eq!(counts(summary.undated), (0, 1, 0));

    let refusals: Vec<(FfiImportClass, &str, u32, Vec<&str>)> = summary
        .refusals
        .iter()
        .map(|r| {
            (
                r.kind,
                r.reason.as_str(),
                r.count,
                r.names.iter().map(String::as_str).collect(),
            )
        })
        .collect();
    assert_eq!(
        refusals,
        [
            (
                FfiImportClass::Unreadable,
                "the file did not decode",
                2,
                vec!["a.fit", "b.fit"]
            ),
            (
                FfiImportClass::Unreadable,
                "the file is cut short",
                1,
                vec!["c.fit"]
            ),
        ]
    );
}

#[test]
fn an_import_that_does_not_exist_answers_nothing() {
    let engine = PersistentEngine::in_memory().unwrap();
    assert_eq!(FfiImportSummary::read(&engine.db, 99), None);
}

#[test]
fn refusals_name_only_the_first_three_files_of_a_reason() {
    let engine = PersistentEngine::in_memory().unwrap();
    let entries: Vec<ScannedEntry> = (0..5)
        .map(|i| {
            refused(
                i,
                Class::Unsupported,
                &format!("note-{i}.txt"),
                "not a ride file",
            )
        })
        .collect();
    let run = scanned(&engine.db, &entries);

    let summary = FfiImportSummary::read(&engine.db, run).unwrap();

    assert_eq!(summary.refusals.len(), 1);
    assert_eq!(summary.refusals[0].count, 5);
    assert_eq!(
        summary.refusals[0].names,
        ["note-0.txt", "note-1.txt", "note-2.txt"]
    );
    assert!(summary.years.is_empty());
}

const DAY: i64 = 86_400;

/// A scanned collection of `stored` new rides a day apart (the last
/// `beside_rivals` of them with a rival row), `linked` enhancing rides, `held`
/// files the library holds, and `failed` files refused for `reason`.
fn collection_of(stored: u32, beside_rivals: u32, linked: u32, held: u32) -> Vec<ScannedEntry> {
    let mut entries = Vec::new();
    let mut idx = 0u64;
    for n in 0..stored {
        let mut e = ride(
            idx,
            Class::New,
            1_600_000_000 + i64::from(n) * DAY,
            0,
            if n % 4 == 0 { "running" } else { "cycling" },
            1_000.0,
            Some(100),
        );
        e.sha256 = Some(format!("new-{n}"));
        if n >= stored - beside_rivals {
            e.rivals = vec!["held-a".to_string(), "held-b".to_string()];
        }
        entries.push(e);
        idx += 1;
    }
    for n in 0..linked {
        let mut e = ride(
            idx,
            Class::Enhances,
            1_500_000_000 + i64::from(n),
            0,
            "cycling",
            1.0,
            None,
        );
        e.sha256 = Some(format!("link-{n}"));
        e.activity_id = Some(format!("held-{n}"));
        entries.push(e);
        idx += 1;
    }
    for n in 0..held {
        let mut e = entry(idx, Class::Held);
        e.sha256 = Some(format!("held-file-{n}"));
        entries.push(e);
        idx += 1;
    }
    entries
}

fn walked(
    conn: &Connection,
    run: i64,
    entries: &[ScannedEntry],
    rivals_from: usize,
    stop_at: usize,
) {
    for (n, e) in entries.iter().enumerate().take(stop_at) {
        let outcome = match e.class {
            Class::New if n >= rivals_from => Outcome::Ambiguous,
            Class::New => Outcome::Stored,
            Class::Enhances => Outcome::Linked,
            _ => continue,
        };
        if matches!(outcome, Outcome::Ambiguous) {
            hold(
                conn,
                &format!("ride-{n}"),
                "Stored ride",
                e.facts.start_utc.unwrap_or_default(),
            );
        }
        let record = EntryRecord {
            idx: e.idx,
            path: e.path.clone(),
            size: e.size,
            sha256: e.sha256.clone(),
            outcome,
            activity_id: Some(format!("ride-{n}")),
            reason: None,
            facts: e.facts.clone(),
            rivals: e.rivals.clone(),
        };
        record_entry(conn, run, &record, 1_700_000_100).unwrap();
    }
}

fn failures(first: u32, second: u32) -> Vec<ScannedEntry> {
    let mut entries = Vec::new();
    for n in 0..first + second {
        let reason = if n < first {
            "the file did not decode"
        } else {
            "the file is cut short"
        };
        entries.push(refused(
            u64::from(n),
            Class::Unreadable,
            &format!("bad-{n}.fit"),
            reason,
        ));
    }
    entries
}

#[test]
fn a_confirmed_run_answers_what_it_did() {
    let engine = PersistentEngine::in_memory().unwrap();
    let conn = &engine.db;
    hold(conn, "held-a", "Held a", 1_600_000_000);
    hold(conn, "held-b", "Held b", 1_600_000_100);
    let mut entries = collection_of(700, 2, 20, 5);
    let offset = entries.len() as u64;
    for mut f in failures(400, 3) {
        f.idx += offset;
        entries.push(f);
    }
    let run = scanned(conn, &entries);
    confirm_run(conn, run, 1_700_000_050).unwrap().unwrap();
    walked(conn, run, &entries, 698, entries.len());
    end_run(conn, run, RunState::Done, None, 1_700_000_200).unwrap();

    let result = FfiImportResult::read(conn, run).expect("the run exists");

    assert_eq!(result.run_id, u32::try_from(run).unwrap());
    assert_eq!(result.state, FfiImportRunState::Done);
    assert_eq!(result.halt, None);
    assert_eq!(result.stored, 700);
    assert_eq!(result.first_start, Some(1_600_000_000.0));
    assert_eq!(
        result.last_start,
        Some(1_600_000_000.0 + 699.0 * DAY as f64)
    );
    assert!((result.distance - 700_000.0).abs() < f64::EPSILON);
    assert!((result.elapsed - 70_000.0).abs() < f64::EPSILON);
    assert_eq!(
        result
            .sports
            .iter()
            .map(|s| (s.sport.as_str(), s.count))
            .collect::<Vec<_>>(),
        [("cycling", 525), ("running", 175)]
    );
    assert_eq!(
        (result.linked, result.held, result.possible_duplicates),
        (20, 5, 2)
    );
    assert_eq!((result.failed, result.skipped), (403, 0));
    let groups: Vec<(&str, u32, Vec<&str>)> = result
        .failures
        .iter()
        .map(|g| {
            (
                g.reason.as_str(),
                g.count,
                g.names.iter().map(String::as_str).collect(),
            )
        })
        .collect();
    assert_eq!(
        groups,
        [
            (
                "the file did not decode",
                400,
                vec!["bad-0.fit", "bad-1.fit", "bad-2.fit"]
            ),
            (
                "the file is cut short",
                3,
                vec!["bad-400.fit", "bad-401.fit", "bad-402.fit"]
            ),
        ]
    );
}

#[test]
fn the_stored_page_reaches_every_ride_newest_first() {
    let engine = PersistentEngine::in_memory().unwrap();
    let conn = &engine.db;
    let entries = collection_of(700, 2, 20, 5);
    let run = scanned(conn, &entries);
    confirm_run(conn, run, 1_700_000_050).unwrap().unwrap();
    walked(conn, run, &entries, 698, entries.len());
    end_run(conn, run, RunState::Done, None, 1_700_000_200).unwrap();

    let first = FfiImportResult::page(conn, run, FfiImportOutcomeFilter::Stored, None, 0, 500);
    let rest = FfiImportResult::page(conn, run, FfiImportOutcomeFilter::Stored, None, 500, 500);

    assert_eq!((first.len(), rest.len()), (500, 200));
    assert_eq!(first[0].ride_id.as_deref(), Some("ride-699"));
    assert_eq!(first[0].start, Some(1_600_000_000.0 + 699.0 * DAY as f64));
    assert_eq!(first[0].name, "ride-699.fit");
    assert_eq!(rest[199].ride_id.as_deref(), Some("ride-0"));
    let possible = FfiImportResult::page(
        conn,
        run,
        FfiImportOutcomeFilter::PossibleDuplicate,
        None,
        0,
        10,
    );
    assert_eq!(possible.len(), 2);
    assert!(
        possible
            .iter()
            .all(|entry| entry.rivals == ["held-a", "held-b"])
    );
    assert!(first[2].rivals.is_empty());
    let linked = FfiImportResult::page(conn, run, FfiImportOutcomeFilter::Linked, None, 0, 50);
    assert_eq!(linked.len(), 20);
}

#[test]
fn a_failed_page_narrows_to_one_reason() {
    let engine = PersistentEngine::in_memory().unwrap();
    let conn = &engine.db;
    let entries = failures(4, 3);
    let run = scanned(conn, &entries);
    confirm_run(conn, run, 1_700_000_050).unwrap().unwrap();
    end_run(conn, run, RunState::Done, None, 1_700_000_200).unwrap();

    let all = FfiImportResult::page(conn, run, FfiImportOutcomeFilter::Failed, None, 0, 50);
    let one = FfiImportResult::page(
        conn,
        run,
        FfiImportOutcomeFilter::Failed,
        Some("the file is cut short".to_string()),
        0,
        50,
    );

    assert_eq!((all.len(), one.len()), (7, 3));
    assert_eq!(one[0].reason.as_deref(), Some("the file is cut short"));
}

#[test]
fn a_run_cancelled_halfway_answers_what_it_stored() {
    let engine = PersistentEngine::in_memory().unwrap();
    let conn = &engine.db;
    let entries = collection_of(10, 0, 0, 0);
    let run = scanned(conn, &entries);
    confirm_run(conn, run, 1_700_000_050).unwrap().unwrap();
    walked(conn, run, &entries, 10, 4);
    end_run(
        conn,
        run,
        RunState::Stopped,
        Some("cancelled"),
        1_700_000_200,
    )
    .unwrap();

    let result = FfiImportResult::read(conn, run).unwrap();

    assert_eq!(result.state, FfiImportRunState::Stopped);
    assert_eq!(result.halt, Some(FfiImportHalt::Cancelled));
    assert_eq!(result.stored, 4);
    assert_eq!(result.last_start, Some(1_600_000_000.0 + 3.0 * DAY as f64));
}

#[test]
fn a_result_for_no_run_answers_nothing() {
    let engine = PersistentEngine::in_memory().unwrap();
    assert_eq!(FfiImportResult::read(&engine.db, 99), None);
}

fn hold(conn: &Connection, id: &str, name: &str, date: i64) {
    conn.execute(
        "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                                       elapsed_time, elevation_gain, sport_type)
         VALUES (?1, ?2, ?3, 0, 0, 0, 0, 'Ride')",
        rusqlite::params![id, name, date],
    )
    .unwrap();
}

fn page(
    conn: &Connection,
    run: i64,
    filter: FfiImportFilter,
    offset: u32,
    limit: u32,
) -> FfiImportEntriesPage {
    FfiImportEntriesPage::read(conn, run, &filter, offset, limit).expect("the run is scanned")
}

fn indexes(page: &FfiImportEntriesPage) -> Vec<u32> {
    page.entries.iter().map(|e| e.index).collect()
}

fn new_filter() -> FfiImportFilter {
    filter(FfiImportFilterKind::New)
}

fn filter(kind: FfiImportFilterKind) -> FfiImportFilter {
    FfiImportFilter { kind, reason: None }
}

#[test]
fn a_class_pages_newest_start_first_whatever_order_it_was_walked_in() {
    let engine = PersistentEngine::in_memory().unwrap();
    let conn = &engine.db;
    let run = scanned(
        conn,
        &[
            ride(0, Class::New, 1_560_000_000, 0, "cycling", 1.0, Some(1)),
            ride(1, Class::New, 1_720_000_000, 0, "cycling", 1.0, Some(1)),
            ride(2, Class::New, 1_620_000_000, 0, "cycling", 1.0, Some(1)),
            entry(3, Class::New),
        ],
    );

    let all = page(conn, run, new_filter(), 0, 10);

    assert_eq!(indexes(&all), [1, 2, 0, 3], "undated entries come last");
    assert_eq!(all.count, 4);
}

#[test]
fn pages_neither_repeat_nor_skip_across_equal_starts() {
    let engine = PersistentEngine::in_memory().unwrap();
    let conn = &engine.db;
    let same: Vec<ScannedEntry> = (0..7)
        .map(|i| ride(i, Class::New, 1_700_000_000, 0, "running", 1.0, Some(1)))
        .collect();
    let run = scanned(conn, &same);

    let mut seen = Vec::new();
    for offset in (0..7).step_by(3) {
        seen.extend(indexes(&page(conn, run, new_filter(), offset, 3)));
    }

    assert_eq!(seen, [0, 1, 2, 3, 4, 5, 6]);
    assert!(page(conn, run, new_filter(), 7, 3).entries.is_empty());
}

#[test]
fn an_enhancing_entry_names_the_held_ride_and_a_removed_one_names_none() {
    let engine = PersistentEngine::in_memory().unwrap();
    let conn = &engine.db;
    hold(conn, "held-1", "Morning loop", 1_700_000_000);
    let mut kept = ride(
        0,
        Class::Enhances,
        1_700_000_005,
        0,
        "cycling",
        9_000.0,
        Some(900),
    );
    kept.activity_id = Some("held-1".to_string());
    kept.adds = vec!["track".to_string()];
    let mut removed = ride(
        1,
        Class::Enhances,
        1_600_000_000,
        0,
        "cycling",
        1.0,
        Some(1),
    );
    removed.activity_id = Some("gone".to_string());
    let run = scanned(conn, &[kept, removed]);

    let enhancing = page(conn, run, filter(FfiImportFilterKind::Enhances), 0, 10);

    let matched = enhancing.entries[0].matched.as_ref().expect("held ride");
    assert_eq!(
        (matched.id.as_str(), matched.name.as_str(), matched.start),
        ("held-1", "Morning loop", Some(1_700_000_000.0))
    );
    assert_eq!(enhancing.entries[0].distance, Some(9_000.0));
    assert_eq!(enhancing.entries[0].elapsed, Some(900.0));
    assert_eq!(enhancing.entries[1].matched, None);
}

#[test]
fn possible_duplicates_are_new_entries_with_rivals_and_stay_under_new() {
    let engine = PersistentEngine::in_memory().unwrap();
    let conn = &engine.db;
    hold(conn, "a", "Lunch ride", 1_700_000_000);
    hold(conn, "b", "Lunch ride again", 1_700_000_100);
    let mut doubtful = ride(0, Class::New, 1_700_000_050, 0, "cycling", 1.0, Some(1));
    doubtful.rivals = vec!["a".to_string(), "b".to_string(), "gone".to_string()];
    let run = scanned(
        conn,
        &[
            doubtful,
            ride(1, Class::New, 1_650_000_000, 0, "cycling", 1.0, Some(1)),
        ],
    );

    let doubts = page(
        conn,
        run,
        filter(FfiImportFilterKind::PossibleDuplicates),
        0,
        10,
    );
    let fresh = page(conn, run, new_filter(), 0, 10);

    assert_eq!(indexes(&doubts), [0]);
    assert_eq!(doubts.count, 1);
    let names: Vec<&str> = doubts.entries[0]
        .rivals
        .iter()
        .map(|r| r.name.as_str())
        .collect();
    assert_eq!(
        names,
        ["Lunch ride", "Lunch ride again"],
        "a removed rival is left out"
    );
    assert_eq!(indexes(&fresh), [0, 1]);
}

/// A possible duplicate the import stored: its file is now a ride of its own,
/// `stored`, held beside the rides it may repeat.
fn stored_doubt(conn: &Connection, rivals: &[&str]) -> i64 {
    hold(conn, "stored", "Lunch ride (file)", 1_700_000_050);
    conn.execute(
        "UPDATE activity_metrics SET distance = 12000.0, elapsed_time = 2700
         WHERE activity_id = 'stored'",
        [],
    )
    .unwrap();
    let mut doubtful = ride(0, Class::New, 1_700_000_050, 0, "cycling", 1.0, Some(1));
    doubtful.sha256 = Some("digest-doubt".to_string());
    doubtful.rivals = rivals.iter().map(|id| id.to_string()).collect();
    let run = scanned(conn, &[doubtful]);
    record_entry(
        conn,
        run,
        &EntryRecord {
            idx: 0,
            path: "ride-0.fit".to_string(),
            size: Some(10),
            sha256: Some("digest-doubt".to_string()),
            outcome: Outcome::Ambiguous,
            activity_id: Some("stored".to_string()),
            reason: None,
            facts: FileFacts::default(),
            rivals: rivals.iter().map(|id| id.to_string()).collect(),
        },
        1_700_000_002,
    )
    .unwrap();
    run
}

#[test]
fn a_stored_possible_duplicate_pairs_the_stored_ride_with_its_rivals() {
    let engine = PersistentEngine::in_memory().unwrap();
    let conn = &engine.db;
    hold(conn, "a", "Lunch ride", 1_700_000_000);
    hold(conn, "b", "Lunch ride again", 1_700_000_100);
    let run = stored_doubt(conn, &["a", "b"]);

    let pairs = page(
        conn,
        run,
        filter(FfiImportFilterKind::PossibleDuplicates),
        0,
        10,
    );

    assert_eq!(indexes(&pairs), [0]);
    let stored = pairs.entries[0].matched.as_ref().expect("the stored ride");
    assert_eq!(
        (stored.id.as_str(), stored.name.as_str(), stored.distance),
        ("stored", "Lunch ride (file)", Some(12_000.0))
    );
    assert_eq!(stored.elapsed, Some(2_700.0));
    let rivals: Vec<&str> = pairs.entries[0]
        .rivals
        .iter()
        .map(|r| r.name.as_str())
        .collect();
    assert_eq!(rivals, ["Lunch ride", "Lunch ride again"]);
    assert_eq!(
        FfiImportResult::read(conn, run)
            .unwrap()
            .possible_duplicates,
        pairs.count,
        "the result's count is the list's"
    );
}

#[test]
fn a_possible_duplicate_whose_stored_ride_was_removed_is_left_out() {
    let engine = PersistentEngine::in_memory().unwrap();
    let conn = &engine.db;
    hold(conn, "a", "Lunch ride", 1_700_000_000);
    let run = stored_doubt(conn, &["a"]);
    conn.execute(
        "DELETE FROM activity_metrics WHERE activity_id = 'stored'",
        [],
    )
    .unwrap();

    let pairs = page(
        conn,
        run,
        filter(FfiImportFilterKind::PossibleDuplicates),
        0,
        10,
    );

    assert!(pairs.entries.is_empty());
    assert_eq!(pairs.count, 0);
    assert_eq!(
        FfiImportResult::read(conn, run)
            .unwrap()
            .possible_duplicates,
        0
    );
}

#[test]
fn a_possible_duplicate_whose_every_rival_was_removed_is_left_out() {
    let engine = PersistentEngine::in_memory().unwrap();
    let conn = &engine.db;
    hold(conn, "a", "Lunch ride", 1_700_000_000);
    hold(conn, "b", "Lunch ride again", 1_700_000_100);
    let run = stored_doubt(conn, &["a", "b"]);
    conn.execute(
        "DELETE FROM activity_metrics WHERE activity_id IN ('a', 'b')",
        [],
    )
    .unwrap();

    let pairs = page(
        conn,
        run,
        filter(FfiImportFilterKind::PossibleDuplicates),
        0,
        10,
    );

    assert!(pairs.entries.is_empty());
    assert_eq!(pairs.count, 0);
    assert_eq!(
        FfiImportResult::read(conn, run)
            .unwrap()
            .possible_duplicates,
        0
    );
}

#[test]
fn a_reason_filter_answers_only_that_reasons_entries() {
    let engine = PersistentEngine::in_memory().unwrap();
    let conn = &engine.db;
    let run = scanned(conn, &collection());

    let cut = page(
        conn,
        run,
        FfiImportFilter {
            kind: FfiImportFilterKind::Unreadable,
            reason: Some("the file is cut short".to_string()),
        },
        0,
        10,
    );

    assert_eq!(indexes(&cut), [10]);
    assert_eq!(cut.count, 1);
    assert_eq!(cut.entries[0].name, "c.fit");
    assert_eq!(
        cut.entries[0].reason.as_deref(),
        Some("the file is cut short")
    );
}

#[test]
fn the_first_page_carries_the_months_and_later_pages_do_not() {
    let engine = PersistentEngine::in_memory().unwrap();
    let conn = &engine.db;
    let run = scanned(
        conn,
        &[
            ride(0, Class::New, 1_560_000_000, 0, "cycling", 1.0, Some(1)),
            ride(1, Class::New, 1_720_000_000, 0, "cycling", 1.0, Some(1)),
            ride(2, Class::New, 1_620_000_000, 0, "cycling", 1.0, Some(1)),
            ride(3, Class::New, 1_620_100_000, 0, "cycling", 1.0, Some(1)),
            entry(4, Class::New),
        ],
    );

    let first = page(conn, run, new_filter(), 0, 2);
    let later = page(conn, run, new_filter(), 2, 2);

    let months: Vec<(u32, u32, u32)> = first
        .months
        .iter()
        .map(|m| (m.year, m.month, m.count))
        .collect();
    assert_eq!(months, [(2024, 7, 1), (2021, 5, 2), (2019, 6, 1)]);
    assert_eq!(first.undated, 1);
    assert!(later.months.is_empty());
    assert_eq!(later.undated, 0);
}

#[test]
fn a_file_name_is_the_last_path_component() {
    let engine = PersistentEngine::in_memory().unwrap();
    let conn = &engine.db;
    let mut nested = entry(0, Class::New);
    nested.path = "activities/2019/10234123.fit.gz".to_string();
    let run = scanned(conn, &[nested]);

    let listed = page(conn, run, new_filter(), 0, 10);

    assert_eq!(listed.entries[0].name, "10234123.fit.gz");
    assert_eq!(listed.entries[0].path, "activities/2019/10234123.fit.gz");
}

#[test]
fn an_import_that_does_not_exist_answers_no_page() {
    let engine = PersistentEngine::in_memory().unwrap();
    assert_eq!(
        FfiImportEntriesPage::read(&engine.db, 99, &new_filter(), 0, 10),
        None
    );
}
