//! Each release's library upgraded once per run, then checked whole.
//!
//! For every release in the field: every row and value of every table is kept
//! or named in the change ledger, the upgraded schema is the fresh install's,
//! the integrity and foreign-key checks find nothing, a second open changes
//! nothing and takes no copy, and the engine loads the library.

use super::change_ledger::{By, CHANGES, Change, EVERY_OPEN, Kind, Moved};
use super::migration_from_released_library::LIBRARY_TABLES;
use super::released_upgrades::*;
use super::schema_golden::{canonical_schema, diff, fixture_dir, fresh_golden_name};
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

fn table(columns: &[&str], rows: &[&[&str]]) -> Table {
    let mut rows: Vec<Vec<String>> = rows
        .iter()
        .map(|row| row.iter().map(|cell| cell.to_string()).collect())
        .collect();
    rows.sort();
    Table {
        columns: columns.iter().map(|c| c.to_string()).collect(),
        rows,
    }
}

fn snapshot_of(tables: &[(&str, Table)]) -> Snapshot {
    tables
        .iter()
        .map(|(name, table)| (name.to_string(), table.clone()))
        .collect()
}

fn trails(rows: &[&[&str]]) -> Table {
    table(&["id", "grade"], rows)
}

#[test]
fn a_row_missing_from_a_table_the_ledger_does_not_name_is_reported() {
    let before = snapshot_of(&[(
        "trail_log",
        trails(&[&["Text(\"t1\")", "Real(4.5)"], &["Text(\"t2\")", "Null"]]),
    )]);
    let after = snapshot_of(&[("trail_log", trails(&[&["Text(\"t1\")", "Real(4.5)"]]))]);

    let lost = rows_lost(&before, &after, &[]);

    assert_eq!(lost.len(), 1, "{lost:?}");
    assert!(lost[0].starts_with("trail_log: 1 of 2 rows"), "{lost:?}");
}

#[test]
fn a_changed_value_and_a_dropped_table_are_reported() {
    let before = snapshot_of(&[
        ("trail_log", trails(&[&["Text(\"t1\")", "Real(4.5)"]])),
        ("hut_log", table(&["id"], &[&["Integer(1)"]])),
    ]);
    let after = snapshot_of(&[("trail_log", trails(&[&["Text(\"t1\")", "Real(4.0)"]]))]);

    let lost = rows_lost(&before, &after, &[]);

    assert_eq!(lost.len(), 2, "{lost:?}");
    assert!(lost.iter().any(|l| l == "hut_log: the table is gone"));
    assert!(lost.iter().any(|l| l.starts_with("trail_log: 1 of 1 rows")));
}

#[test]
fn a_value_moved_to_the_column_the_ledger_names_is_not_reported() {
    const MOVE: &[Change] = &[Change {
        table: "trail_log",
        kind: Kind::Moved(Moved {
            column: "ranger_ref",
            key: "id",
            to_table: "trail_rangers",
            to_column: "ref",
            to_key: "trail_id",
            with: &[("kind", "warden")],
        }),
        by: By::Migration("invented.sql"),
        reason: "a trail's ranger is its warden row",
    }];
    let before = snapshot_of(&[(
        "trail_log",
        table(
            &["id", "ranger_ref"],
            &[&["Text(\"t1\")", "Text(\"r9\")"], &["Text(\"t2\")", "Null"]],
        ),
    )]);
    let rangers = |kind: &str| {
        table(
            &["trail_id", "kind", "ref"],
            &[&["Text(\"t1\")", &format!("Text(\"{kind}\")"), "Text(\"r9\")"]],
        )
    };
    let kept = snapshot_of(&[
        (
            "trail_log",
            table(&["id"], &[&["Text(\"t1\")"], &["Text(\"t2\")"]]),
        ),
        ("trail_rangers", rangers("warden")),
    ]);
    assert_eq!(rows_lost(&before, &kept, MOVE), Vec::<String>::new());

    let elsewhere = snapshot_of(&[
        (
            "trail_log",
            table(&["id"], &[&["Text(\"t1\")"], &["Text(\"t2\")"]]),
        ),
        ("trail_rangers", rangers("guide")),
    ]);
    let lost = rows_lost(&before, &elsewhere, MOVE);
    assert_eq!(
        lost,
        vec!["trail_log.ranger_ref: Text(\"r9\") of Text(\"t1\") is held by no trail_rangers row"]
    );

    let unnamed = rows_lost(&before, &kept, &[]);
    assert_eq!(
        unnamed,
        vec!["trail_log: columns [\"ranger_ref\"] are gone"],
        "a column the ledger does not name is a loss"
    );
}

#[test]
fn duplicate_rows_are_matched_as_a_multiset() {
    let twice = trails(&[&["Text(\"t1\")", "Null"], &["Text(\"t1\")", "Null"]]);
    let before = snapshot_of(&[("trail_log", twice.clone())]);

    let once = snapshot_of(&[("trail_log", trails(&[&["Text(\"t1\")", "Null"]]))]);
    let lost = rows_lost(&before, &once, &[]);
    assert_eq!(lost.len(), 1, "one of two equal rows went: {lost:?}");
    assert!(lost[0].starts_with("trail_log: 1 of 2 rows"), "{lost:?}");

    let thrice = snapshot_of(&[(
        "trail_log",
        trails(&[
            &["Text(\"t1\")", "Null"],
            &["Text(\"t1\")", "Null"],
            &["Text(\"t1\")", "Null"],
        ]),
    )]);
    assert_eq!(
        rows_lost(&before, &thrice, &[]),
        Vec::<String>::new(),
        "a row the upgrade adds loses nothing"
    );
}

#[test]
fn a_table_the_ledger_names_a_cache_may_change_freely() {
    const CACHE: &[Change] = &[Change {
        table: "trail_tiles",
        kind: Kind::Cache,
        by: By::Migration("invented.sql"),
        reason: "tiles are drawn from the trails",
    }];
    let before = snapshot_of(&[("trail_tiles", table(&["z"], &[&["Integer(3)"]]))]);
    let after = snapshot_of(&[("trail_tiles", table(&["z"], &[]))]);
    assert_eq!(rows_lost(&before, &after, CACHE), Vec::<String>::new());
    assert_eq!(rows_lost(&before, &after, &[]).len(), 1);
}

#[test]
fn a_null_the_ledger_says_may_be_filled_matches_its_filled_value() {
    const FILL: &[Change] = &[Change {
        table: "trail_log",
        kind: Kind::Filled("grade"),
        by: By::Migration("invented.sql"),
        reason: "a grade is measured once the trail's line arrives",
    }];
    let before = snapshot_of(&[(
        "trail_log",
        trails(&[&["Text(\"t1\")", "Null"], &["Text(\"t2\")", "Real(3.0)"]]),
    )]);
    let filled = snapshot_of(&[(
        "trail_log",
        trails(&[
            &["Text(\"t1\")", "Real(6.5)"],
            &["Text(\"t2\")", "Real(3.0)"],
        ]),
    )]);
    assert_eq!(rows_lost(&before, &filled, FILL), Vec::<String>::new());
    assert_eq!(
        rows_lost(&before, &filled, &[]).len(),
        1,
        "unnamed, a fill is a change"
    );

    let rewritten = snapshot_of(&[(
        "trail_log",
        trails(&[
            &["Text(\"t1\")", "Real(6.5)"],
            &["Text(\"t2\")", "Real(4.0)"],
        ]),
    )]);
    let lost = rows_lost(&before, &rewritten, FILL);
    assert_eq!(
        lost.len(),
        1,
        "a value held is not a null to fill: {lost:?}"
    );
    assert!(lost[0].starts_with("trail_log: 1 of 2 rows"), "{lost:?}");
}

/// Every file the ledger names is a migration the crate ships, every function
/// it names is the engine's, and every entry says why.
#[test]
fn every_ledger_entry_names_what_makes_it_and_a_reason() {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut sources = String::new();
    let mut dirs = vec![root.join("persistence")];
    while let Some(dir) = dirs.pop() {
        for entry in std::fs::read_dir(&dir).expect("read the sources") {
            let path = entry.expect("an entry").path();
            if path.is_dir() {
                dirs.push(path);
            } else if path.extension().is_some_and(|e| e == "rs") {
                sources.push_str(&std::fs::read_to_string(&path).expect("read a source"));
            }
        }
    }
    let shipped = super::change_ledger::migration_names();
    assert_eq!(
        shipped.len(),
        PersistentEngine::migration_scripts().len(),
        "the migration list read from the engine is not the one it applies"
    );
    for change in CHANGES.iter().chain(EVERY_OPEN) {
        match change.by {
            By::Migration(file) => assert!(
                shipped.contains(&file),
                "{}: {file} is not a migration the engine applies",
                change.table
            ),
            By::Hook(name) => assert!(
                sources.contains(&format!("fn {name}(")),
                "{}: no engine function is named {name}",
                change.table
            ),
        }
        assert!(
            !change.reason.trim().is_empty(),
            "{}: no reason",
            change.table
        );
    }
}

/// The names read from the engine's list are its files in its order.
#[test]
fn the_migration_names_are_the_files_the_engine_applies_in_order() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src/migrations");
    let names = super::change_ledger::migration_names();
    for (name, script) in names.iter().zip(PersistentEngine::migration_scripts()) {
        let read =
            std::fs::read_to_string(dir.join(name)).unwrap_or_else(|e| panic!("{name}: {e}"));
        assert_eq!(read, script, "{name} is not the script at its place");
    }
}

#[test]
fn every_release_is_upgraded() {
    let names: Vec<&str> = upgraded_releases().iter().map(|u| u.name).collect();
    assert_eq!(names, ["0.3.x", "0.3.x signed in", "0.4.0", "0.4.1"]);
    for upgraded in upgraded_releases() {
        assert_eq!(
            user_version_of(&upgraded.before),
            upgraded.user_version,
            "{}: the library before the upgrade",
            upgraded.name
        );
        assert_eq!(
            user_version_of(&upgraded.after),
            PersistentEngine::migration_scripts().len() as u32,
            "{}: the library after the upgrade",
            upgraded.name
        );
    }
}

fn user_version_of(path: &std::path::Path) -> u32 {
    super::migration_support::user_version(&open_read_only(path))
}

#[test]
fn every_release_keeps_every_row_of_every_table_or_the_ledger_names_it() {
    let lost: Vec<String> = upgraded_releases()
        .iter()
        .flat_map(|upgraded| {
            rows_lost(upgraded.before_rows(), upgraded.after_rows(), CHANGES)
                .into_iter()
                .map(move |loss| format!("{}: {loss}", upgraded.name))
        })
        .collect();
    assert!(
        lost.is_empty(),
        "an upgrade lost what the ledger does not name:\n{}",
        lost.join("\n")
    );
}

/// Scenario: each upgraded table holding rows is emptied in turn, among them
/// tables the athlete-data list the older check reads does not name.
/// Expected behaviour: the all-table check reports every one.
#[test]
fn rows_taken_out_of_any_upgraded_table_are_reported() {
    let upgraded = super::migration_support::latest_release().name;
    let upgraded = upgraded_releases()
        .iter()
        .find(|u| u.name == upgraded)
        .expect("the latest release is upgraded");
    let held: Vec<&String> = upgraded
        .before_rows()
        .iter()
        .filter(|(name, table)| {
            !table.rows.is_empty()
                && !CHANGES.iter().any(|c| {
                    c.table == name.as_str() && matches!(c.kind, Kind::Cache | Kind::TableDropped)
                })
        })
        .map(|(name, _)| name)
        .collect();
    assert!(
        held.iter()
            .any(|name| !LIBRARY_TABLES.contains(&name.as_str())),
        "the latest library holds no row outside the athlete-data list: {held:?}"
    );

    let dir = TempDir::new().expect("tempdir");
    let path = upgraded.copy_after_into(dir.path());
    let conn = Connection::open(&path).expect("open the copy");
    // Off, so emptying one table cascades into no other.
    conn.pragma_update(None, "foreign_keys", "OFF")
        .expect("foreign keys off");
    for name in held {
        let tx = conn.unchecked_transaction().expect("begin");
        tx.execute(&format!("DELETE FROM \"{name}\""), [])
            .unwrap_or_else(|e| panic!("empty {name}: {e}"));
        let lost = rows_lost(upgraded.before_rows(), &snapshot(&tx), CHANGES);
        assert!(
            lost.iter().any(|l| l.starts_with(&format!("{name}: "))),
            "the rows taken out of {name} were not reported: {lost:?}"
        );
        tx.rollback().expect("put the rows back");
    }
}

#[test]
fn every_release_upgrades_to_the_fresh_schema() {
    let path = fixture_dir().join(format!("{}.txt", fresh_golden_name()));
    let golden = std::fs::read_to_string(&path)
        .unwrap_or_else(|e| panic!("golden {} is missing: {e}", path.display()));
    for upgraded in upgraded_releases() {
        let schema = canonical_schema(&open_read_only(&upgraded.after));
        assert!(
            schema == golden,
            "upgrading the {} library gives another schema than a fresh install\n\n{}",
            upgraded.name,
            diff(&golden, &schema)
        );
    }
}

/// Scenario: a library from each shipped release, from before the athlete
/// could keep a week plan, is upgraded and a line is written to it.
/// Expected behaviour: the list starts empty and keeps the line, on a day and
/// in its week, while every other row stands as the row check above holds it.
#[test]
fn every_upgraded_release_starts_with_an_empty_week_plan_that_keeps_a_line() {
    use veloqrs::persistence::week_plan::{WeekPlanCommand, WeekPlanDraft, apply, list_week};
    for upgraded in upgraded_releases() {
        let dir = TempDir::new().expect("tempdir");
        let path = upgraded.copy_after_into(dir.path());
        let conn = Connection::open(&path).expect("open the copy");
        let held: i64 = conn
            .query_row("SELECT count(*) FROM week_plan_lines", [], |row| row.get(0))
            .unwrap_or_else(|e| panic!("the upgraded {} library: {e}", upgraded.name));
        assert_eq!(held, 0, "the upgraded {} library", upgraded.name);

        let draft = WeekPlanDraft {
            week: "2026-01-05".into(),
            day: Some("2026-01-08".into()),
            sport: "Ride".into(),
            text: "Hill repeats".into(),
            saved_workout_id: None,
            copied_from_activity_id: None,
            follow: None,
        };
        apply(&conn, WeekPlanCommand::Add { draft }, 1).expect("add a line");
        let lines = list_week(&conn, "2026-01-05").expect("list the week");
        assert_eq!(lines.len(), 1, "the upgraded {} library", upgraded.name);
        assert_eq!(lines[0].day.as_deref(), Some("2026-01-08"));
    }
}

#[test]
fn every_upgraded_release_passes_the_integrity_and_foreign_key_checks() {
    for upgraded in upgraded_releases() {
        let faults = integrity_faults(&open_read_only(&upgraded.after));
        assert!(
            faults.is_empty(),
            "the upgraded {} library:\n{}",
            upgraded.name,
            faults.join("\n")
        );
    }
}

/// Scenario: a row naming a parent that is not there is planted in an
/// upgraded library.
/// Expected behaviour: the integrity case reports it.
#[test]
fn a_violated_foreign_key_in_an_upgraded_library_is_reported() {
    let upgraded = upgraded_releases().last().expect("a release");
    let dir = TempDir::new().expect("tempdir");
    let path = upgraded.copy_after_into(dir.path());
    let conn = Connection::open(&path).expect("open the copy");
    let keyed: Vec<(String, String)> = conn
        .prepare(
            "SELECT m.name, f.\"from\"
               FROM sqlite_master m, pragma_foreign_key_list(m.name) f
              WHERE m.type = 'table' AND f.\"table\" = 'activities'
              ORDER BY m.name",
        )
        .and_then(|mut stmt| {
            stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
                .collect::<Result<_, _>>()
        })
        .expect("the tables keyed on activities");
    let (child, column) = keyed
        .into_iter()
        .find(|(child, _)| super::migration_support::row_count(&conn, child).is_some_and(|n| n > 0))
        .expect("a table keyed on activities holds a row");
    conn.pragma_update(None, "foreign_keys", "OFF")
        .expect("plant without enforcement");
    let planted = conn
        .execute(
            &format!(
                "UPDATE \"{child}\" SET \"{column}\" = 'no-such-ride'
                  WHERE \"{column}\" = (SELECT \"{column}\" FROM \"{child}\" LIMIT 1)"
            ),
            [],
        )
        .expect("plant the orphan");
    assert!(planted > 0, "{child} holds no row to plant on");

    let faults = integrity_faults(&conn);
    assert!(
        faults
            .iter()
            .any(|f| f.starts_with(&format!("foreign key: {child} ")) && f.contains("activities")),
        "{faults:?}"
    );
}

#[test]
fn a_second_open_of_every_upgraded_release_changes_nothing() {
    let changes: Vec<String> = upgraded_releases()
        .iter()
        .flat_map(|upgraded| {
            second_open_changes(upgraded, canonical_schema)
                .into_iter()
                .map(move |change| format!("{}: {change}", upgraded.name))
        })
        .collect();
    assert!(
        changes.is_empty(),
        "opening an upgraded library again changed it:\n{}",
        changes.join("\n")
    );
}

#[test]
fn the_first_open_of_every_upgraded_release_gives_a_recorded_ride_its_start() {
    let unfilled: Vec<String> = upgraded_releases()
        .iter()
        .filter(|upgraded| upgraded.user_version >= 79)
        .filter(|upgraded| {
            let start: Option<i64> = open_read_only(&upgraded.after)
                .query_row(
                    "SELECT start_utc FROM ride_identity WHERE activity_id = 'lib-run-1'",
                    [],
                    |r| r.get(0),
                )
                .expect("the recorded ride has an identity row");
            start != Some(1_761_436_800)
        })
        .map(|upgraded| upgraded.name.to_string())
        .collect();
    assert!(
        unfilled.is_empty(),
        "no recording start after the first open: {unfilled:?}"
    );
}

#[test]
fn the_engine_loads_every_upgraded_release() {
    for upgraded in upgraded_releases() {
        let dir = TempDir::new().expect("tempdir");
        let path = upgraded.copy_after_into(dir.path());
        let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
        engine.load().unwrap_or_else(|e| {
            panic!("the upgraded {} library does not load: {e}", upgraded.name)
        });
        let activities = open_read_only(&upgraded.after)
            .query_row("SELECT COUNT(*) FROM activities", [], |r| {
                r.get::<_, i64>(0)
            })
            .expect("count");
        assert!(activities > 0, "{}: no activity to load", upgraded.name);
        assert_eq!(
            engine.get_activity_ids().len() as i64,
            activities,
            "{}: the loaded library",
            upgraded.name
        );
    }
}

/// Tables the schema holds to one row: a check pins `id` to 1, or the row is
/// the athlete's one record under the key `current`.
const ONE_ROW_BY_DESIGN: &[&str] = &[
    "athlete_profile",
    "sport_settings",
    "evidence_cache",
    "route_line_layer",
];

#[test]
fn every_table_of_a_captured_release_holds_two_rows_unless_the_ledger_names_it_a_cache() {
    let thin: Vec<String> = upgraded_releases()
        .iter()
        .filter(|upgraded| upgraded.user_version > 12)
        .flat_map(|upgraded| {
            upgraded
                .before_rows()
                .iter()
                .filter(|(name, table)| {
                    let wanted = if ONE_ROW_BY_DESIGN.contains(&name.as_str()) {
                        1
                    } else {
                        2
                    };
                    table.rows.len() < wanted
                        && !CHANGES
                            .iter()
                            .any(|c| c.table == name.as_str() && matches!(c.kind, Kind::Cache))
                })
                .map(move |(name, table)| {
                    format!("{}: {name} holds {} rows", upgraded.name, table.rows.len())
                })
                .collect::<Vec<_>>()
        })
        .collect();
    assert!(
        thin.is_empty(),
        "an upgrade that drops these tables' rows would pass:\n{}",
        thin.join("\n")
    );
}
