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
/// could keep a week plan, is upgraded, and a line and a race over a weekend
/// are written to it.
/// Expected behaviour: the list starts empty and keeps both, each on its days
/// and in its week, the race with its priority, while every other row stands
/// as the row check above holds it.
#[test]
fn every_upgraded_release_starts_with_an_empty_week_plan_that_keeps_a_line_and_a_race() {
    use veloqrs::persistence::week_plan::{
        WeekPlanCommand, WeekPlanDraft, WeekPlanKind, WeekPlanPriority, apply, list_week,
    };
    for upgraded in upgraded_releases() {
        let dir = TempDir::new().expect("tempdir");
        let path = upgraded.copy_after_into(dir.path());
        let conn = Connection::open(&path).expect("open the copy");
        for table in ["week_plan_lines", "plan_workouts", "plan_pairs"] {
            let held: i64 = conn
                .query_row(&format!("SELECT count(*) FROM {table}"), [], |row| {
                    row.get(0)
                })
                .unwrap_or_else(|e| panic!("the upgraded {} library: {e}", upgraded.name));
            assert_eq!(held, 0, "{table} of the upgraded {} library", upgraded.name);
        }

        let draft = WeekPlanDraft {
            week: "2026-01-05".into(),
            day: Some("2026-01-08".into()),
            sport: "Ride".into(),
            text: "Hill repeats".into(),
            ..WeekPlanDraft::default()
        };
        apply(&conn, WeekPlanCommand::Add { draft }, 1).expect("add a line");
        let race = WeekPlanDraft {
            week: "2026-01-05".into(),
            day: Some("2026-01-10".into()),
            sport: "Run".into(),
            text: "Harbour half".into(),
            kind: Some(WeekPlanKind::Race),
            end_day: Some("2026-01-11".into()),
            priority: Some(WeekPlanPriority::B),
            ..WeekPlanDraft::default()
        };
        apply(&conn, WeekPlanCommand::Add { draft: race }, 2).expect("add a race");
        let lines = list_week(&conn, "2026-01-05").expect("list the week");
        let held: Vec<_> = lines
            .iter()
            .map(|line| {
                (
                    line.kind,
                    line.day.as_deref(),
                    line.end_day.as_deref(),
                    line.priority,
                )
            })
            .collect();
        assert_eq!(
            held,
            [
                (
                    WeekPlanKind::Session,
                    Some("2026-01-08"),
                    Some("2026-01-08"),
                    None
                ),
                (
                    WeekPlanKind::Race,
                    Some("2026-01-10"),
                    Some("2026-01-11"),
                    Some(WeekPlanPriority::B)
                ),
            ],
            "the upgraded {} library",
            upgraded.name
        );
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

/// The received events an upgraded library holds: id, body, first day, name,
/// reader version and account, by id.
type HeldEvent = (
    String,
    String,
    Option<String>,
    Option<String>,
    i64,
    Option<String>,
);

fn held_events(conn: &Connection) -> Vec<HeldEvent> {
    conn.prepare(
        "SELECT event_id, raw, first_day, name, reader_version, account_ref
         FROM calendar_event_bodies ORDER BY event_id",
    )
    .expect("events")
    .query_map([], |row| {
        Ok((
            row.get(0)?,
            row.get(1)?,
            row.get(2)?,
            row.get(3)?,
            row.get(4)?,
            row.get(5)?,
        ))
    })
    .expect("events")
    .collect::<Result<_, _>>()
    .expect("events")
}

fn intervals_account(conn: &Connection) -> Option<String> {
    conn.query_row(
        "SELECT account_ref FROM library_sources WHERE kind = 'intervals'",
        [],
        |row| row.get(0),
    )
    .unwrap_or(None)
}

/// Scenario: each shipped release's library is upgraded. The 0.4.x libraries
/// hold two received events, a dated workout and an empty body.
/// Expected behaviour: from 0.3.x the table is empty. From 0.4.x both events
/// stay with their bodies as they were, the workout's day and name are read
/// into their columns under the account the source names, and the empty body
/// keeps empty columns, marked read so no pass reads it again.
#[test]
fn every_upgraded_release_keeps_its_received_events_and_fills_the_readable_one() {
    for upgraded in upgraded_releases() {
        let conn = open_read_only(&upgraded.after);
        let events = held_events(&conn);
        if upgraded.user_version == 12 {
            assert!(events.is_empty(), "{}: {events:?}", upgraded.name);
            continue;
        }
        let before: Vec<(String, String)> = open_read_only(&upgraded.before)
            .prepare("SELECT event_id, raw FROM calendar_event_bodies ORDER BY event_id")
            .expect("events")
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .expect("events")
            .collect::<Result<_, _>>()
            .expect("events");
        let after: Vec<(String, String)> = events
            .iter()
            .map(|event| (event.0.clone(), event.1.clone()))
            .collect();
        assert_eq!(after, before, "{}", upgraded.name);
        let account = intervals_account(&conn);
        assert_eq!(
            events,
            [
                (
                    before[0].0.clone(),
                    before[0].1.clone(),
                    Some("2025-10-27".to_string()),
                    Some("Hill repeats".to_string()),
                    1,
                    account.clone(),
                ),
                (
                    "lib-event-2".to_string(),
                    "{}".to_string(),
                    None,
                    None,
                    1,
                    account,
                ),
            ],
            "{}",
            upgraded.name
        );
    }
}

/// Scenario: a 0.5.0 development library, from before the received events had typed columns,
/// holds a week plan line, an intervals.icu source, and three received events:
/// a workout, an empty body and one that is not JSON. The source is connected
/// with an account, removed with it, or connected with none.
/// Expected behaviour: the upgrade keeps the line and every event as they
/// were, fills the workout's columns under the account the source names, even
/// a removed one, and keeps the two unreadable events with empty columns. No
/// event departs, so the account offers them as it did before.
/// Scenario: every shipped release, each storing a ride FTP of 250 W, is upgraded, then the
/// athlete accepts the steps of a typed ride and plans a swim they do not accept.
/// Expected behaviour: the ride reads as eight lines and a bar of eight blocks with a power
/// target of 95 to 100 % of FTP on each work line, converted by the stored FTP to 238 to
/// 250 W, and the swim follows nothing.
#[test]
fn every_upgraded_release_reads_a_followed_line_as_steps_and_an_unaccepted_one_as_none() {
    use veloqrs::persistence::calendar::{FfiAbsoluteTarget, FfiAbsoluteUnits};
    use veloqrs::persistence::week_plan::{WeekPlanCommand, WeekPlanDraft, apply, list_week};
    for upgraded in upgraded_releases() {
        let dir = TempDir::new().expect("tempdir");
        let path = upgraded.copy_after_into(dir.path());
        let conn = Connection::open(&path).expect("open the copy");
        for (day, sport, text, follow) in [
            ("2026-01-08", "Ride", "4x8min @ 95-100%, 2min easy", true),
            ("2026-01-09", "Swim", "4x100m easy", false),
        ] {
            let draft = WeekPlanDraft {
                week: "2026-01-05".into(),
                day: Some(day.into()),
                sport: sport.into(),
                text: text.into(),
                follow: Some(follow),
                ..WeekPlanDraft::default()
            };
            apply(&conn, WeekPlanCommand::Add { draft }, 1).expect("add a line");
        }
        let lines = list_week(&conn, "2026-01-05").expect("list the week");
        let ride = lines.iter().find(|l| l.sport == "Ride").expect("the ride");
        let swim = lines.iter().find(|l| l.sport == "Swim").expect("the swim");
        let name = upgraded.name;
        assert_eq!(ride.lines.len(), 8, "{name}");
        assert_eq!(ride.bar.len(), 8, "{name}");
        for work in ride.lines.iter().step_by(2) {
            let target = &work.targets[0];
            assert_eq!((target.low, target.high), (95.0, 100.0), "{name}");
            assert_eq!(
                target.absolute,
                Some(FfiAbsoluteTarget {
                    low: 238.0,
                    high: 250.0,
                    units: FfiAbsoluteUnits::Watts,
                }),
                "{name}"
            );
        }
        assert!(swim.lines.is_empty() && swim.bar.is_empty(), "{name}");
    }
}

#[test]
fn a_development_library_keeps_its_plan_lines_and_events_and_fills_the_events() {
    let present = "INSERT INTO library_sources (kind, scheme, account_ref, enabled, added_at)
         VALUES ('intervals', 'oauth', 'i40001', 1, 1);";
    let removed = "INSERT INTO library_sources
             (kind, scheme, account_ref, enabled, added_at, removed_at)
         VALUES ('intervals', 'oauth', 'i40001', 0, 1, 1798329600);";
    let unnamed = "INSERT INTO library_sources (kind, scheme, account_ref, enabled, added_at)
         VALUES ('intervals', 'oauth', NULL, 1, 1);";
    for (state, source, account) in [
        ("present", present, Some("i40001".to_string())),
        ("removed", removed, Some("i40001".to_string())),
        ("without an account", unnamed, None),
    ] {
        let dir = TempDir::new().expect("tempdir");
        let path = dir.path().join("routes.db");
        let short_of = super::migration_support::version_before(include_str!(
            "../../src/migrations/m20261225_032656_calendar_event_columns.sql"
        ));
        {
            let conn = super::migration_support::seed_at_version(&path, short_of);
            conn.execute_batch(source).expect("seed the source");
            conn.execute_batch(
                r#"
                INSERT INTO week_plan_lines
                    (id, week_start, day, sport, text, position, created_at, updated_at)
                    VALUES ('line-1', '2026-12-21', '2026-12-23', 'Run', 'Easy by the river', 0, 5, 5);
                INSERT INTO calendar_event_bodies (event_id, date, raw, updated_at) VALUES
                    ('8001', 1798416000,
                     '{"id":8001,"category":"WORKOUT","type":"Ride","name":"Threshold 4x8","start_date_local":"2026-12-28T18:00:00","moving_time":4200}',
                     7),
                    ('8002', 0, '{}', NULL),
                    ('8003', 1798502400, 'not json', 8);
                "#,
            )
            .expect("seed the development library");
        }
        let lines_before: Vec<(String, String, Option<String>, String, String)> = {
            let conn = Connection::open(&path).expect("open");
            lines_of(&conn)
        };

        drop(PersistentEngine::new(path.to_str().unwrap()).expect("upgrade"));

        let conn = Connection::open(&path).expect("reopen");
        assert_eq!(lines_of(&conn), lines_before, "{state}");
        let threshold = r#"{"id":8001,"category":"WORKOUT","type":"Ride","name":"Threshold 4x8","start_date_local":"2026-12-28T18:00:00","moving_time":4200}"#;
        assert_eq!(
            held_events(&conn),
            [
                (
                    "8001".to_string(),
                    threshold.to_string(),
                    Some("2026-12-28".to_string()),
                    Some("Threshold 4x8".to_string()),
                    1,
                    account.clone(),
                ),
                (
                    "8002".to_string(),
                    "{}".to_string(),
                    None,
                    None,
                    1,
                    account.clone()
                ),
                (
                    "8003".to_string(),
                    "not json".to_string(),
                    None,
                    None,
                    1,
                    account
                ),
            ],
            "{state}"
        );
        let departed: i64 = conn
            .query_row(
                "SELECT count(*) FROM calendar_event_bodies WHERE departed_at IS NOT NULL",
                [],
                |row| row.get(0),
            )
            .expect("departed");
        assert_eq!(departed, 0, "{state}");
    }
}

fn lines_of(conn: &Connection) -> Vec<(String, String, Option<String>, String, String)> {
    conn.prepare("SELECT id, week_start, day, sport, text FROM week_plan_lines ORDER BY id")
        .expect("lines")
        .query_map([], |row| {
            Ok((
                row.get(0)?,
                row.get(1)?,
                row.get(2)?,
                row.get(3)?,
                row.get(4)?,
            ))
        })
        .expect("lines")
        .collect::<Result<_, _>>()
        .expect("lines")
}

/// Scenario: a 0.5.0 development library from before a plan line had a kind
/// holds a line on a day, one on no day, one the athlete accepted the steps
/// of, one an activity was recorded from, one naming a saved lift it still
/// holds and one naming a lift already deleted.
/// Expected behaviour: the upgrade keeps every line and every value it held
/// but the saved lift's id, the recorded activity as the line's pair, and each
/// reads as a session: a dated one on its own day alone, with no note, figure
/// or priority. The line naming a held lift owns a copy of its sets, and the
/// other reads as its sport's name.
#[test]
fn a_development_library_keeps_every_plan_line_as_a_session() {
    use veloqrs::persistence::week_plan::{WeekPlanKind, list_week};
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");
    let short_of = super::migration_support::version_before(include_str!(
        "../../src/migrations/m20261225_161036_week_plan_entry_kinds.sql"
    ));
    {
        let conn = super::migration_support::seed_at_version(&path, short_of);
        conn.execute_batch(
            r#"
            INSERT INTO week_plan_lines
                (id, week_start, day, sport, text, saved_workout_id, copied_from_activity_id,
                 recorded_activity_id, position, created_at, updated_at, follow)
            VALUES
                ('line-day', '2026-12-21', '2026-12-22', 'Run', 'Easy by the river',
                 NULL, NULL, NULL, 0, 5, 5, 0),
                ('line-any', '2026-12-21', NULL, 'Ride', 'Coffee ride',
                 NULL, NULL, NULL, 1, 6, 6, 0),
                ('line-followed', '2026-12-21', '2026-12-23', 'Run', '4x8min hard, 2min easy',
                 NULL, NULL, NULL, 2, 7, 7, 1),
                ('line-recorded', '2026-12-21', '2026-12-24', 'Ride', 'Hill repeats',
                 NULL, 'i500', 'i501', 3, 8, 9, 0),
                ('line-saved', '2026-12-21', '2026-12-25', 'WeightTraining', '',
                 'saved-upper-b', NULL, NULL, 4, 10, 10, 0),
                ('line-gone', '2026-12-21', '2026-12-26', 'WeightTraining', '',
                 'saved-gone', NULL, NULL, 5, 11, 11, 0);
            INSERT INTO strength_sessions (id, kind, name, created_at)
                VALUES ('saved-upper-b', 'saved', 'Upper B', 3);
            INSERT INTO strength_session_exercises
                (session_id, position, exercise_category, exercise_name, rest_secs)
                VALUES ('saved-upper-b', 0, 28, 1, 90);
            INSERT INTO strength_session_sets
                (session_id, exercise_position, set_index, reps, weight_kg, planned_reps,
                 planned_weight_kg)
                VALUES ('saved-upper-b', 0, 0, 8, 60.0, 8, 60.0),
                       ('saved-upper-b', 0, 1, 8, 60.0, 8, 60.0);
            "#,
        )
        .expect("seed the development library");
    }
    // The recorded activity moves to the pairs, and is held to it below.
    let held_columns = "id, week_start, day, sport, position, created_at, updated_at, follow, \
        copied_from_activity_id";
    let before = {
        let conn = Connection::open(&path).expect("open");
        super::migration_support::rows_of(
            &conn,
            "week_plan_lines",
            &held_columns
                .split(", ")
                .map(str::to_owned)
                .collect::<Vec<_>>(),
        )
    };
    assert_eq!(before.len(), 6);

    drop(PersistentEngine::new(path.to_str().unwrap()).expect("upgrade"));

    let conn = Connection::open(&path).expect("reopen");
    assert_eq!(
        super::migration_support::rows_of(
            &conn,
            "week_plan_lines",
            &held_columns
                .split(", ")
                .map(str::to_owned)
                .collect::<Vec<_>>(),
        ),
        before
    );
    let lines = list_week(&conn, "2026-12-21").expect("list the week");
    assert_eq!(lines.len(), 6);
    for line in &lines {
        let recorded: &[&str] = if line.id == "line-recorded" {
            &["i501"]
        } else {
            &[]
        };
        assert_eq!(line.activity_ids, recorded, "{}", line.id);
        assert_eq!(line.kind, WeekPlanKind::Session, "{}", line.id);
        assert_eq!(line.end_day, line.day, "{}", line.id);
        assert_eq!(
            (
                line.note.as_str(),
                line.planned_seconds,
                line.planned_metres,
                line.priority,
                line.only_in_veloq,
            ),
            ("", None, None, None, false),
            "{}",
            line.id
        );
    }
    let followed = lines
        .iter()
        .find(|line| line.id == "line-followed")
        .unwrap();
    assert!(followed.follow, "the accepted steps stay accepted");
    let words = |id: &str| {
        let line = lines.iter().find(|line| line.id == id).unwrap();
        (line.text.clone(), line.saved_workout_id.clone())
    };
    assert_eq!(words("line-day"), ("Easy by the river".into(), None));
    assert_eq!(words("line-gone"), ("Weight Training".into(), None));
    let copied = lines.iter().find(|line| line.id == "line-saved").unwrap();
    assert_eq!(copied.saved_workout_id.as_deref(), Some("saved-upper-b"));
    let workout = copied.workout.as_ref().expect("the line owns a copy");
    assert_eq!(workout.name, "Upper B");
    let body: serde_json::Value = serde_json::from_str(&workout.body).expect("a JSON body");
    let reps: Vec<_> = body["exercises"][0]["sets"]
        .as_array()
        .unwrap()
        .iter()
        .map(|set| (set["reps"].as_u64(), set["weightKg"].as_f64()))
        .collect();
    assert_eq!(reps, vec![(Some(8), Some(60.0)); 2]);
    let old_column: i64 = conn
        .query_row(
            "SELECT count(*) FROM week_plan_lines WHERE saved_workout_id IS NOT NULL",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(old_column, 0, "nothing reads the old column again");
}

/// Scenario: a reader filed Apple Health days under a wrong year before the
/// engine refused them, and each left a row the charts could not place.
/// Expected behaviour: the upgrade drops the Apple Health days past tomorrow
/// or before 1970 and the shown days they made, and keeps every other day,
/// including a Health Connect day under a wrong year, which is not its to drop.
#[test]
fn an_upgrade_drops_apple_health_days_under_a_wrong_year() {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");
    let short_of = super::migration_support::version_before(include_str!(
        "../../src/migrations/m20261225_234500_health_platform_wrong_year_days.sql"
    ));
    {
        let conn = super::migration_support::seed_at_version(&path, short_of);
        conn.execute_batch(
            r#"
            INSERT INTO wellness_upstream (date, source, steps) VALUES
                ('2025-03-04', 'apple_health', 8000),
                ('2569-03-04', 'apple_health', 1),
                ('0008-03-04', 'apple_health', 2),
                ('2569-03-05', 'health_connect', 3);
            INSERT INTO wellness (date, steps, steps_from) VALUES
                ('2025-03-04', 8000, 'apple_health'),
                ('2569-03-04', 1, 'apple_health'),
                ('0008-03-04', 2, 'apple_health'),
                ('2569-03-05', 3, 'health_connect');
            "#,
        )
        .expect("seed the library");
    }

    drop(PersistentEngine::new(path.to_str().unwrap()).expect("upgrade"));

    let conn = Connection::open(&path).expect("reopen");
    let dates = |table: &str| -> Vec<String> {
        conn.prepare(&format!("SELECT date FROM {table} ORDER BY date"))
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap()
    };
    let kept = vec!["2025-03-04".to_string(), "2569-03-05".to_string()];
    assert_eq!(dates("wellness_upstream"), kept);
    assert_eq!(dates("wellness"), kept);
}

/// Scenario: the latest release's library was opened by a development build
/// whose list ended on the migration before `m20261225_192601_garmin_skip_causes.sql`,
/// recording each name it ran.
/// Expected behaviour: the open applies the rest in the order this build lists
/// them, records every name, and every table keeps every row unless the ledger
/// names it a cache or dropped.
#[test]
fn a_development_library_from_before_the_unshipped_tail_keeps_every_row() {
    let release = super::migration_support::latest_release();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");
    let stood = super::migration_support::version_before(include_str!(
        "../../src/migrations/m20261225_192601_garmin_skip_causes.sql"
    ));
    let before = {
        let mut conn = super::migration_support::open_seed(&path);
        conn.execute_batch(release.library.expect("the release keeps its library"))
            .expect("restore the release library");
        let listed: Vec<(&'static str, &'static str)> = PersistentEngine::migration_names()
            .into_iter()
            .zip(PersistentEngine::migration_scripts())
            .take(stood as usize)
            .collect();
        PersistentEngine::migrate_with(&mut conn, &listed).expect("the development build");
        super::migration_support::stamp_app_schema_version(&conn, stood);
        snapshot(&conn)
    };

    drop(PersistentEngine::new(path.to_str().unwrap()).expect("upgrade"));

    let conn = Connection::open(&path).expect("reopen");
    let recorded: Vec<String> = conn
        .prepare("SELECT name FROM schema_migrations ORDER BY name")
        .expect("the record")
        .query_map([], |row| row.get(0))
        .expect("the record")
        .collect::<Result<_, _>>()
        .expect("the record");
    let mut listed: Vec<&str> = PersistentEngine::migration_names();
    listed.sort_unstable();
    assert_eq!(recorded, listed);
    let after = snapshot(&conn);
    let lost: Vec<String> = before
        .iter()
        .filter(|(name, _)| {
            !CHANGES.iter().any(|c| {
                c.table == name.as_str() && matches!(c.kind, Kind::Cache | Kind::TableDropped)
            })
        })
        .filter_map(|(name, was)| {
            let now = after.get(name).map_or(0, |table| table.rows.len());
            (now < was.rows.len()).then(|| format!("{name}: {} rows, now {now}", was.rows.len()))
        })
        .collect();
    assert!(
        lost.is_empty(),
        "the upgrade lost rows:\n{}",
        lost.join("\n")
    );
}

/// Scenario: a 0.5.0 development library was opened by a build that listed
/// the unshipped migrations in another order and stopped short of the one
/// giving each plan entry its own workout, at the same count that migration
/// now takes. It holds a line naming a saved lift.
/// Expected behaviour: the upgrade applies the missing migration and the line
/// owns a copy of the lift, as from any count below it.
#[test]
fn a_development_library_stamped_at_the_plan_workouts_count_still_copies_its_saved_lift() {
    use std::collections::BTreeMap;
    use veloqrs::persistence::week_plan::list_week;
    let by_name: BTreeMap<&'static str, &'static str> = PersistentEngine::migration_names()
        .into_iter()
        .zip(PersistentEngine::migration_scripts())
        .collect();
    let plan_workouts = "m20261225_224251_plan_workouts.sql";
    let at = PersistentEngine::migration_names()
        .iter()
        .position(|name| *name == plan_workouts)
        .expect("listed")
        + 1;
    let prefix = super::migration_support::version_before(include_str!(
        "../../src/migrations/m20261225_192601_garmin_skip_causes.sql"
    )) as usize;
    let mut listed: Vec<(&'static str, &'static str)> = PersistentEngine::migration_names()
        .into_iter()
        .take(prefix)
        .map(|name| (name, by_name[name]))
        .collect();
    for name in [
        "m20261225_203000_job_run_log_job_index.sql",
        "m20261225_215053_strength_sets_corrected.sql",
        "m20261225_225850_watch_section_choices.sql",
        "m20261225_235504_lift_settle_state.sql",
        "m20261225_225322_route_usual_time_counted.sql",
        "m20261226_012413_library_events.sql",
        "m20261225_234514_library_rebuilds_unrefillable_unread.sql",
        "m20261225_234500_health_platform_wrong_year_days.sql",
        "m20261225_235921_ride_source_checked_at.sql",
    ] {
        if listed.len() == at {
            break;
        }
        listed.push((name, by_name[name]));
    }
    assert_eq!(
        listed.len(),
        at,
        "the development list reaches the same count"
    );
    assert!(listed.iter().all(|(name, _)| *name != plan_workouts));

    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");
    {
        let mut conn = super::migration_support::open_seed(&path);
        PersistentEngine::migrate_with(&mut conn, &listed).expect("the development build");
        super::migration_support::stamp_app_schema_version(&conn, at as u32);
        conn.execute_batch(
            r#"
            INSERT INTO week_plan_lines
                (id, week_start, day, sport, text, saved_workout_id, copied_from_activity_id,
                 position, created_at, updated_at, follow)
            VALUES ('line-saved', '2026-12-21', '2026-12-25', 'WeightTraining', '',
                    'saved-upper-b', NULL, 0, 10, 10, 0);
            INSERT INTO strength_sessions (id, kind, name, created_at)
                VALUES ('saved-upper-b', 'saved', 'Upper B', 3);
            INSERT INTO strength_session_exercises
                (session_id, position, exercise_category, exercise_name, rest_secs)
                VALUES ('saved-upper-b', 0, 28, 1, 90);
            INSERT INTO strength_session_sets
                (session_id, exercise_position, set_index, reps, weight_kg, planned_reps,
                 planned_weight_kg)
                VALUES ('saved-upper-b', 0, 0, 8, 60.0, 8, 60.0);
            "#,
        )
        .expect("seed the development library");
    }

    drop(PersistentEngine::new(path.to_str().unwrap()).expect("upgrade"));

    let conn = Connection::open(&path).expect("reopen");
    let lines = list_week(&conn, "2026-12-21").expect("list the week");
    let line = lines
        .iter()
        .find(|line| line.id == "line-saved")
        .expect("the line");
    let workout = line.workout.as_ref().expect("the line owns a copy");
    assert_eq!(workout.name, "Upper B");
}

/// Scenario: a 0.5.0 development library holds lines an activity was recorded
/// from: one on its own, two naming one activity, the earlier changed first,
/// and one naming a key parked while a health session was replaced.
/// Expected behaviour: each activity becomes one pair of a recording on its
/// line, the line changed last keeping a shared one, the parked key as it
/// stood, and the lines keep their every other value.
#[test]
fn a_development_library_moves_each_recorded_activity_into_its_pair() {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");
    let short_of = super::migration_support::version_before(include_str!(
        "../../src/migrations/m20261225_223959_plan_pairs.sql"
    ));
    {
        let conn = super::migration_support::seed_at_version(&path, short_of);
        conn.execute_batch(
            r#"
            INSERT INTO week_plan_lines
                (id, week_start, day, sport, text, recorded_activity_id, position,
                 created_at, updated_at)
            VALUES
                ('line-alone', '2026-12-21', '2026-12-22', 'Run', 'Easy', 'i500', 0, 5, 5),
                ('line-earlier', '2026-12-21', '2026-12-23', 'Ride', 'Spin', 'i600', 1, 6, 7),
                ('line-later', '2026-12-21', '2026-12-23', 'Ride', 'Tempo', 'i600', 2, 6, 9),
                ('line-parked', '2026-12-21', '2026-12-24', 'Ride', 'Hills',
                 'health:hc-1#parked', 3, 8, 8),
                ('line-none', '2026-12-21', NULL, 'Swim', 'Pool', NULL, 4, 10, 10);
            "#,
        )
        .expect("seed the development library");
    }

    drop(PersistentEngine::new(path.to_str().unwrap()).expect("upgrade"));

    let conn = Connection::open(&path).expect("reopen");
    let pairs: Vec<(String, String, String, String, i64)> = conn
        .prepare(
            "SELECT activity_id, owner, entry, origin, decided_at FROM plan_pairs
             ORDER BY activity_id",
        )
        .expect("pairs")
        .query_map([], |row| {
            Ok((
                row.get(0)?,
                row.get(1)?,
                row.get(2)?,
                row.get(3)?,
                row.get(4)?,
            ))
        })
        .expect("pairs")
        .collect::<Result<_, _>>()
        .expect("pairs");
    let pair = |activity: &str, line: &str, at: i64| {
        (
            activity.to_owned(),
            "athlete".to_owned(),
            line.to_owned(),
            "recording".to_owned(),
            at,
        )
    };
    assert_eq!(
        pairs,
        [
            pair("health:hc-1#parked", "line-parked", 8),
            pair("i500", "line-alone", 5),
            pair("i600", "line-later", 9),
        ]
    );
    assert!(
        !super::migration_support::columns_of(&conn, "week_plan_lines")
            .iter()
            .any(|column| column == "recorded_activity_id"),
        "the column is gone"
    );
    assert_eq!(lines_of(&conn).len(), 5, "every line stays");
}
