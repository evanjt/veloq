//! The denormalised `sections.visit_count` column must agree with the junction
//! table after every mutation path, not just the ones the triggers can see.
//!
//! `get_section_summaries` reads the column instead of counting rows, so a
//! path that moves or removes junction rows without recomputing shows
//! the user a stale visit count until some unrelated write repairs it.
//!
//! Run: `cargo test --test app -p veloqrs -- visit_count_invariant::`

use rusqlite::{Connection, params};
use std::path::PathBuf;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

struct Setup {
    engine: PersistentEngine,
    raw: Connection,
    _tmp: TempDir,
}

fn setup() -> Setup {
    let tmp = TempDir::new().expect("temp dir");
    let path: PathBuf = tmp.path().join("test.db");
    let path_str = path.to_str().unwrap().to_string();
    let engine = PersistentEngine::new(&path_str).expect("engine new");
    let raw = Connection::open(&path).expect("raw open");
    Setup {
        engine,
        raw,
        _tmp: tmp,
    }
}

fn insert_activity(db: &Connection, id: &str, start_unix: i64) {
    db.execute(
        "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng,
                                  start_date, name, distance_meters, duration_secs)
         VALUES (?1, 'Ride', 46.0, 46.1, 7.0, 7.1, ?2, ?3, 1000.0, 300)",
        params![id, start_unix, format!("Activity {}", id)],
    )
    .expect("insert activity");
}

fn insert_section(db: &Connection, id: &str, sport: &str) {
    db.execute(
        "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                               distance_meters, disabled, version,
                               bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng,
                               created_at, updated_at)
         VALUES (?1, 'auto', ?1, ?2, '[]', 500.0, 0, 1,
                 46.0, 46.01, 7.0, 7.01, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
        params![id, sport],
    )
    .expect("insert section");
}

fn insert_traversal(db: &Connection, section_id: &str, activity_id: &str) {
    db.execute(
        "INSERT INTO section_activities (section_id, activity_id, direction, start_index,
                                         end_index, distance_meters, excluded)
         VALUES (?1, ?2, 'same', 0, 0, 500.0, 0)",
        params![section_id, activity_id],
    )
    .expect("insert traversal");
}

/// Every surviving section's column equals its own live junction count.
fn assert_counts_true(db: &Connection, after: &str) {
    let mut stmt = db
        .prepare(
            "SELECT s.id, s.visit_count,
                    (SELECT COUNT(*) FROM section_activities sa
                     WHERE sa.section_id = s.id AND sa.excluded = 0)
             FROM sections s",
        )
        .expect("prepare invariant");
    let rows: Vec<(String, i64, i64)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .expect("query invariant")
        .filter_map(|r| r.ok())
        .collect();
    assert!(!rows.is_empty(), "no sections to check after {}", after);
    for (id, column, junction) in rows {
        assert_eq!(
            column, junction,
            "section {} visit_count {} != {} junction rows after {}",
            id, column, junction, after
        );
    }
}

#[test]
fn direct_junction_writes_keep_the_count_true() {
    let s = setup();
    insert_activity(&s.raw, "a1", 1_700_000_000);
    insert_activity(&s.raw, "a2", 1_700_086_400);
    insert_section(&s.raw, "sec", "Ride");

    insert_traversal(&s.raw, "sec", "a1");
    insert_traversal(&s.raw, "sec", "a2");
    assert_counts_true(&s.raw, "two inserts");

    s.raw
        .execute(
            "DELETE FROM section_activities WHERE section_id = 'sec' AND activity_id = 'a2'",
            [],
        )
        .expect("delete traversal");
    assert_counts_true(&s.raw, "a delete");
}

#[test]
fn removing_an_activity_keeps_the_count_true() {
    let mut s = setup();
    insert_activity(&s.raw, "a1", 1_700_000_000);
    insert_activity(&s.raw, "a2", 1_700_086_400);
    insert_section(&s.raw, "sec", "Ride");
    insert_traversal(&s.raw, "sec", "a1");
    insert_traversal(&s.raw, "sec", "a2");

    s.engine.remove_activity("a2").expect("remove activity");

    assert_counts_true(&s.raw, "an activity removal");
}

/// A database written by a build whose triggers missed row moves carries counts
/// that disagree with the junction. Opening it again repairs them.
#[test]
fn a_database_left_stale_by_an_older_build_repairs_on_open() {
    let tmp = TempDir::new().expect("temp dir");
    let path: PathBuf = tmp.path().join("test.db");
    let path_str = path.to_str().unwrap().to_string();
    let raw = {
        let _engine = PersistentEngine::new(&path_str).expect("engine new");
        let raw = Connection::open(&path).expect("raw open");
        insert_activity(&raw, "a1", 1_700_000_000);
        insert_activity(&raw, "a2", 1_700_086_400);
        insert_section(&raw, "primary", "Ride");
        insert_traversal(&raw, "primary", "a1");
        insert_traversal(&raw, "primary", "a2");
        raw.execute("DROP TRIGGER section_activities_visit_count_amove", [])
            .expect("drop move trigger");
        raw.execute(
            "UPDATE sections SET visit_count = 1 WHERE id = 'primary'",
            [],
        )
        .expect("write stale count");
        raw
    };

    let _engine = PersistentEngine::new(&path_str).expect("reopen");
    assert_counts_true(&raw, "a reopen");
}

// --- Traversals vs outings ---
//
// A lapped section is the only case that separates the two counts, and both
// summary read paths must report it the same way.

/// One pass over `section_id`, keyed apart by `start_index`.
fn insert_pass(db: &Connection, section_id: &str, activity_id: &str, start_index: i64) {
    db.execute(
        "INSERT INTO section_activities (section_id, activity_id, direction, start_index,
                                         end_index, distance_meters, excluded)
         VALUES (?1, ?2, 'same', ?3, ?4, 500.0, 0)",
        params![section_id, activity_id, start_index, start_index + 50],
    )
    .expect("insert pass");
}

/// Four traversals across two outings: three laps plus a single pass.
fn setup_lapped_oval() -> Setup {
    let s = setup();
    insert_activity(&s.raw, "act_intervals", 1_700_000_000);
    insert_activity(&s.raw, "act_single", 1_700_100_000);
    insert_section(&s.raw, "sec_oval", "Run");
    for (i, start) in [0, 100, 200].into_iter().enumerate() {
        let _ = i;
        insert_pass(&s.raw, "sec_oval", "act_intervals", start);
    }
    insert_pass(&s.raw, "sec_oval", "act_single", 0);
    s
}

#[test]
fn both_summary_paths_agree_on_a_lapped_section() {
    let mut s = setup_lapped_oval();
    s.engine.load().expect("load");

    let from_persistence = s
        .engine
        .get_section_summaries()
        .into_iter()
        .find(|x| x.id == "sec_oval")
        .expect("persistence summary");
    let from_crud = s
        .engine
        .get_all_section_summaries(None)
        .into_iter()
        .find(|x| x.id == "sec_oval")
        .expect("crud summary");

    assert_eq!(
        (
            from_persistence.visit_count,
            from_persistence.activity_count
        ),
        (from_crud.visit_count, from_crud.activity_count),
        "the two read paths must not disagree about the same section"
    );
}

// --- Repetition floors count outings ---
//
// Laps say how much ground was covered in one go, never that the athlete came
// back. Every "minimum visits" floor is a question about returning.

/// Scenario: a section with four passes, only one carrying a lap time.
/// Expected behaviour: after a restart the in-memory catalogue reports the
/// same visit count as the summaries column. Counting only timed passes
/// makes the number DROP when a time stream arrives for one lap.
#[test]
fn a_restart_keeps_the_visit_count_at_the_column() {
    let tmp = TempDir::new().expect("temp dir");
    let path: PathBuf = tmp.path().join("restart.db");
    let path_str = path.to_str().unwrap().to_string();
    {
        let _engine = PersistentEngine::new(&path_str).expect("engine new");
    }
    let raw = Connection::open(&path).expect("raw open");
    insert_activity(&raw, "act_a", 1_600_000_000);
    insert_activity(&raw, "act_b", 1_600_100_000);
    insert_section(&raw, "sec_col", "Ride");
    insert_pass(&raw, "sec_col", "act_a", 0);
    insert_pass(&raw, "sec_col", "act_a", 100);
    insert_pass(&raw, "sec_col", "act_a", 200);
    insert_pass(&raw, "sec_col", "act_b", 0);
    raw.execute(
        "UPDATE section_activities SET lap_time = 120.0
         WHERE section_id = 'sec_col' AND activity_id = 'act_a' AND start_index = 0",
        [],
    )
    .unwrap();
    let column: u32 = raw
        .query_row(
            "SELECT visit_count FROM sections WHERE id = 'sec_col'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(column, 4);
    drop(raw);

    let mut engine = PersistentEngine::new(&path_str).expect("reopen");
    engine.load().expect("load");
    let in_memory = engine
        .get_sections()
        .iter()
        .find(|s| s.id == "sec_col")
        .map(|s| s.visit_count)
        .unwrap_or(0);
    assert_eq!(
        in_memory, column,
        "in-memory visit count diverges from the column after a restart"
    );
}
