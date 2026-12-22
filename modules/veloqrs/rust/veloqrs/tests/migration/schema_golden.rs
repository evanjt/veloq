//! Golden schema snapshots, one artefact per SCHEMA_VERSION.
//!
//! One side of the comparison must be a checked-in artefact. A schema derived
//! from the same `include_str!` list as the other side moves with it, so an
//! edited `DEFAULT` inside 012 changes both and compares equal.
//!
//! The comparison is semantic, not textual. Columns come from
//! `pragma table_info`, indexes and foreign keys from their pragmas, and the
//! DDL that is only available as text (indexes, triggers, views) is whitespace
//! and quote normalised. SQLite stores DDL verbatim, so a raw string compare
//! would fail on a reindented migration while missing a renamed column.
//!
//! Regenerate after an intended schema change:
//!   UPDATE_GOLDEN=1 cargo test -p veloqrs --test migration

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use std::path::{Path, PathBuf};
use tempfile::TempDir;
use veloqrs::PersistentEngine;

pub(super) fn fixture_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/schema")
}

fn updating() -> bool {
    std::env::var("UPDATE_GOLDEN").is_ok_and(|v| v == "1")
}

// ---------------------------------------------------------------------------
// Canonical form
// ---------------------------------------------------------------------------

/// Collapse the incidental parts of a DDL string: run-length whitespace, the
/// optional `IF NOT EXISTS`, and identifier quoting. Anything that survives is
/// a real difference in what the statement builds.
fn normalise_ddl(sql: &str) -> String {
    let mut out = String::with_capacity(sql.len());
    let mut in_literal = false;
    let mut last_was_space = false;

    for ch in sql.chars() {
        if ch == '\'' {
            in_literal = !in_literal;
            out.push(ch);
            last_was_space = false;
            continue;
        }
        if in_literal {
            out.push(ch);
            continue;
        }
        match ch {
            '"' | '`' | '[' | ']' => {}
            c if c.is_whitespace() => {
                if !last_was_space {
                    out.push(' ');
                    last_was_space = true;
                }
            }
            c => {
                out.push(c);
                last_was_space = false;
            }
        }
    }

    let trimmed = out.trim().to_string();
    let folded = trimmed.replace("IF NOT EXISTS ", "");
    folded
        .replace(" ( ", "(")
        .replace(" )", ")")
        .replace("( ", "(")
}

#[derive(Debug)]
struct Column {
    name: String,
    decl_type: String,
    notnull: i64,
    default: Option<String>,
    pk: i64,
}

fn columns(conn: &Connection, table: &str) -> Vec<Column> {
    let mut stmt = conn
        .prepare(&format!("PRAGMA table_info(\"{table}\")"))
        .expect("prepare table_info");
    let mut cols: Vec<Column> = stmt
        .query_map([], |r| {
            Ok(Column {
                name: r.get(1)?,
                decl_type: r.get(2)?,
                notnull: r.get(3)?,
                default: r.get(4)?,
                pk: r.get(5)?,
            })
        })
        .expect("query table_info")
        .collect::<Result<_, _>>()
        .expect("read table_info");
    // Sorted by name, not by cid: a column added by ALTER lands at the end
    // while the same column written into a consolidated CREATE lands mid-table.
    // That ordering carries no meaning for any query.
    cols.sort_by(|a, b| a.name.cmp(&b.name));
    cols
}

fn index_columns(conn: &Connection, index: &str) -> Vec<String> {
    let Ok(mut stmt) = conn.prepare(&format!("PRAGMA index_info(\"{index}\")")) else {
        return Vec::new();
    };
    stmt.query_map([], |r| r.get::<_, Option<String>>(2))
        .map(|rows| {
            rows.filter_map(|r| r.ok())
                .map(|name| name.unwrap_or_else(|| "<expr>".to_string()))
                .collect()
        })
        .unwrap_or_default()
}

fn index_lines(conn: &Connection, table: &str) -> Vec<String> {
    let mut stmt = conn
        .prepare(&format!("PRAGMA index_list(\"{table}\")"))
        .expect("prepare index_list");
    let mut rows: Vec<(String, i64, String, i64)> = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, i64>(4)?,
            ))
        })
        .expect("query index_list")
        .collect::<Result<_, _>>()
        .expect("read index_list");
    rows.sort_by(|a, b| a.0.cmp(&b.0));

    rows.into_iter()
        .map(|(name, unique, origin, partial)| {
            let cols = index_columns(conn, &name).join(",");
            // Auto-index names are positional (sqlite_autoindex_t_1) and shift
            // when an unrelated constraint is added, so key them by columns.
            let label = if name.starts_with("sqlite_autoindex_") {
                format!("auto({cols})")
            } else {
                name
            };
            format!(
                "  index {label} unique={unique} origin={origin} partial={partial} cols=[{cols}]"
            )
        })
        .collect()
}

/// The `CHECK` clauses a table carries, normalised and sorted.
///
/// No pragma exposes a CHECK, so this parses them out of the stored DDL. That
/// is why they were absent: the dump is built from pragmas, and a migration
/// whose whole content is a widened CHECK, which in SQLite is a
/// create-copy-drop-rename, moves no column and no index. The golden diff for
/// such a migration was one line, the `user_version`.
///
/// Normalised rather than compared as bytes, because the rewrite writes the
/// clause with whatever formatting the migration file had and a byte comparison
/// would report every reflow as drift. Sorted so the clause order inside the
/// statement is not itself a difference.
fn check_lines(conn: &Connection, table: &str) -> Vec<String> {
    let sql: String = conn
        .query_row(
            "SELECT COALESCE(sql, '') FROM sqlite_master
              WHERE type = 'table' AND name = ?1",
            [table],
            |r| r.get(0),
        )
        .unwrap_or_default();

    let mut found: Vec<String> = checks_in(&normalise_ddl(&sql))
        .into_iter()
        .map(|clause| format!("  check {}", tighten(&clause)))
        .collect();
    found.sort_unstable();
    found.dedup();
    found
}

/// A clause with the space around its punctuation removed, outside literals.
///
/// `normalise_ddl` collapses a run of whitespace to one space, which is not
/// enough: `CHECK(k IN ('a','b'))` and the same clause wrapped over three lines
/// then differ by the spaces beside the brackets and the comma. The rewrite a
/// widened CHECK needs carries the migration file's own formatting, so those
/// spaces are noise and this removes them, on both sides of every bracket and
/// comma. `IN(` rather than `IN (` reads slightly worse and is the same in
/// every formatting, which is the property that matters in a tripwire. A space
/// inside a quoted literal is content and is kept.
fn tighten(clause: &str) -> String {
    let mut out = String::with_capacity(clause.len());
    let mut in_literal = false;
    for ch in clause.chars() {
        if ch == '\'' {
            in_literal = !in_literal;
            out.push(ch);
            continue;
        }
        if in_literal {
            out.push(ch);
            continue;
        }
        if ch == ' ' && out.ends_with(['(', ',']) {
            continue;
        }
        if matches!(ch, '(' | ')' | ',') && out.ends_with(' ') {
            out.pop();
        }
        out.push(ch);
    }
    out.trim().to_string()
}

/// Every `CHECK(...)` body in a normalised CREATE TABLE, balanced on brackets.
///
/// Bracket counting rather than a regex: a CHECK body holds its own brackets,
/// `CHECK(kind IN ('a','b'))` among them, so the first closing bracket is not
/// the end of the clause. Quoted literals are skipped, since a bracket inside
/// one is content.
fn checks_in(ddl: &str) -> Vec<String> {
    const KEYWORD: &str = "CHECK(";
    let upper = ddl.to_uppercase();
    let bytes = ddl.as_bytes();
    let mut out = Vec::new();
    let mut at = 0;

    while let Some(found) = upper[at..].find(KEYWORD) {
        let open = at + found + KEYWORD.len();
        let mut depth = 1;
        let mut in_literal = false;
        let mut i = open;
        while i < bytes.len() {
            match bytes[i] {
                b'\'' => in_literal = !in_literal,
                b'(' if !in_literal => depth += 1,
                b')' if !in_literal => {
                    depth -= 1;
                    if depth == 0 {
                        break;
                    }
                }
                _ => {}
            }
            i += 1;
        }
        if depth != 0 {
            break; // unbalanced, so there is nothing honest to report
        }
        out.push(ddl[open..i].trim().to_string());
        at = i;
    }
    out
}

fn foreign_key_lines(conn: &Connection, table: &str) -> Vec<String> {
    let mut stmt = conn
        .prepare(&format!("PRAGMA foreign_key_list(\"{table}\")"))
        .expect("prepare foreign_key_list");
    let mut rows: Vec<String> = stmt
        .query_map([], |r| {
            let target: String = r.get(2)?;
            let from: Option<String> = r.get(3)?;
            let to: Option<String> = r.get(4)?;
            let on_update: String = r.get(5)?;
            let on_delete: String = r.get(6)?;
            Ok(format!(
                "  fk {} -> {}.{} on_update={} on_delete={}",
                from.unwrap_or_else(|| "<rowid>".into()),
                target,
                to.unwrap_or_else(|| "<pk>".into()),
                on_update,
                on_delete
            ))
        })
        .expect("query foreign_key_list")
        .collect::<Result<_, _>>()
        .expect("read foreign_key_list");
    rows.sort();
    rows
}

/// Every schema object in one deterministic block of text.
pub(super) fn canonical_schema(conn: &Connection) -> String {
    let mut stmt = conn
        .prepare(
            "SELECT type, name, COALESCE(sql, '') FROM sqlite_master
             WHERE name NOT LIKE 'sqlite_%'
             ORDER BY type, name",
        )
        .expect("prepare sqlite_master query");
    let objects: Vec<(String, String, String)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .expect("query sqlite_master")
        .collect::<Result<_, _>>()
        .expect("read sqlite_master");

    let mut lines: Vec<String> = Vec::new();

    let mut tables: Vec<&str> = objects
        .iter()
        .filter(|(kind, _, _)| kind == "table")
        .map(|(_, name, _)| name.as_str())
        .collect();
    tables.sort_unstable();

    for table in tables {
        lines.push(format!("table {table}"));
        for col in columns(conn, table) {
            lines.push(format!(
                "  column {} type={} notnull={} default={} pk={}",
                col.name,
                if col.decl_type.is_empty() {
                    "<none>"
                } else {
                    &col.decl_type
                },
                col.notnull,
                col.default.as_deref().unwrap_or("<none>"),
                col.pk
            ));
        }
        lines.extend(index_lines(conn, table));
        lines.extend(foreign_key_lines(conn, table));
        lines.extend(check_lines(conn, table));
    }

    for (kind, name, sql) in &objects {
        // Index DDL is kept as text as well as pragma form: the pragmas do not
        // expose the WHERE clause of a partial index or a collation.
        if kind == "table" || sql.is_empty() {
            continue;
        }
        lines.push(format!("{kind} {name} :: {}", normalise_ddl(sql)));
    }

    lines.push(format!("user_version {}", user_version(conn)));
    lines.join("\n") + "\n"
}

// ---------------------------------------------------------------------------
// Golden compare
// ---------------------------------------------------------------------------

pub(super) fn diff(expected: &str, actual: &str) -> String {
    let exp: Vec<&str> = expected.lines().collect();
    let act: Vec<&str> = actual.lines().collect();

    let missing: Vec<&str> = exp.iter().filter(|l| !act.contains(*l)).copied().collect();
    let added: Vec<&str> = act.iter().filter(|l| !exp.contains(*l)).copied().collect();

    let mut report = String::new();
    if !missing.is_empty() {
        report.push_str("only in golden (lost or changed):\n");
        for line in missing.iter().take(40) {
            report.push_str(&format!("  - {line}\n"));
        }
        if missing.len() > 40 {
            report.push_str(&format!("  ... {} more\n", missing.len() - 40));
        }
    }
    if !added.is_empty() {
        report.push_str("only in the live schema (new or changed):\n");
        for line in added.iter().take(40) {
            report.push_str(&format!("  + {line}\n"));
        }
        if added.len() > 40 {
            report.push_str(&format!("  ... {} more\n", added.len() - 40));
        }
    }
    if report.is_empty() {
        report.push_str("line sets match but their order differs\n");
    }
    report
}

fn compare_to_golden(name: &str, actual: &str) {
    let path = fixture_dir().join(format!("{name}.txt"));

    if updating() {
        std::fs::create_dir_all(fixture_dir()).expect("create fixture dir");
        std::fs::write(&path, actual).expect("write golden");
        eprintln!("UPDATE_GOLDEN: rewrote {}", path.display());
        return;
    }

    let expected = std::fs::read_to_string(&path).unwrap_or_else(|e| {
        panic!(
            "golden {} is missing ({e}). It is checked in on purpose. \
             Regenerate deliberately with UPDATE_GOLDEN=1 and read the diff before committing.",
            path.display()
        )
    });

    assert!(
        expected == actual,
        "schema drifted from golden {}\n\n{}\nRegenerate with UPDATE_GOLDEN=1 once the change is intended.",
        path.display(),
        diff(&expected, actual)
    );
}

fn fresh_engine_schema() -> (TempDir, String) {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("fresh.db");
    {
        let _engine = PersistentEngine::new(path.to_str().unwrap()).expect("fresh engine");
    }
    let conn = Connection::open(&path).expect("reopen fresh");
    let dump = canonical_schema(&conn);
    (dir, dump)
}

fn upgraded_from_schema(seed: u32) -> (TempDir, String) {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join(format!("from_v{seed}.db"));
    drop(seed_at_version(&path, seed));
    {
        let _engine = PersistentEngine::new(path.to_str().unwrap()).expect("upgraded engine");
    }
    let conn = Connection::open(&path).expect("reopen upgraded");
    let dump = canonical_schema(&conn);
    (dir, dump)
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

/// One file for every version: two builds that each add a migration replay in
/// file-name order and the golden is regenerated from the merged list, not
/// renamed by hand.
pub(super) fn fresh_golden_name() -> String {
    "fresh".to_string()
}

/// The supported version is the migration count, with no typed number to
/// disagree with it, and the golden's stamp follows the same count.
#[test]
fn the_supported_version_is_the_migration_count_and_stamps_the_golden() {
    assert_eq!(
        veloqrs::persistence::SUPPORTED_SCHEMA_VERSION as u32,
        latest_version()
    );
    let golden = std::fs::read_to_string(fixture_dir().join("fresh.txt")).expect("fresh golden");
    assert!(
        golden
            .lines()
            .any(|l| l == format!("user_version {}", latest_version())),
        "the fresh golden does not stamp user_version {}",
        latest_version()
    );
}

/// Scenario: the golden records a line per column, per index and per foreign
/// key, and nothing for a table-level `CHECK`. A migration whose whole content
/// is a widened `CHECK`, which in SQLite is a create-copy-drop-rename, changes
/// no column and no index, so the golden diff for it was one line, the
/// `user_version`.
///
/// Expected behaviour: a `CHECK` a table carries is in the dump, so narrowing
/// one, dropping one or adding one moves the golden and has to be looked at.
#[test]
fn the_golden_records_the_check_constraints_a_table_carries() {
    let _serial_state = super::serial_state();
    let conn = Connection::open_in_memory().expect("in-memory");
    conn.execute_batch(
        "CREATE TABLE intents (
             id   TEXT PRIMARY KEY,
             kind TEXT NOT NULL
                  CHECK(kind IN ('disabled', 'deleted', 'named', 'fixed')),
             n    INTEGER CHECK(n >= 0)
         );",
    )
    .expect("create");

    let dump = canonical_schema(&conn);

    assert!(
        dump.contains("check kind IN('disabled','deleted','named','fixed')"),
        "the column CHECK is missing from:\n{dump}"
    );
    assert!(
        dump.contains("check n >= 0"),
        "the second CHECK is missing from:\n{dump}"
    );
}

/// The reason the clause is normalised rather than compared as bytes: widening
/// a CHECK rewrites the table with whatever formatting the migration file had,
/// and a byte comparison would report every reflow as drift.
#[test]
fn a_check_reads_the_same_however_the_migration_formatted_it() {
    let _serial_state = super::serial_state();
    let tight = Connection::open_in_memory().expect("in-memory");
    tight
        .execute_batch("CREATE TABLE t (k TEXT CHECK(k IN ('a','b')));")
        .expect("create tight");
    let loose = Connection::open_in_memory().expect("in-memory");
    loose
        .execute_batch(
            "CREATE TABLE t (\n  k TEXT\n    CHECK( k IN ( 'a',\n                  'b' ) )\n);",
        )
        .expect("create loose");

    assert_eq!(canonical_schema(&tight), canonical_schema(&loose));
}

/// And the half that matters: a widened CHECK must move the dump. This is the
/// case the golden was blind to.
#[test]
fn widening_a_check_moves_the_golden() {
    let _serial_state = super::serial_state();
    let before = Connection::open_in_memory().expect("in-memory");
    before
        .execute_batch("CREATE TABLE t (k TEXT CHECK(k IN ('a','b')));")
        .expect("create before");
    let after = Connection::open_in_memory().expect("in-memory");
    after
        .execute_batch("CREATE TABLE t (k TEXT CHECK(k IN ('a','b','c')));")
        .expect("create after");

    assert_ne!(canonical_schema(&before), canonical_schema(&after));
}

#[test]
fn fresh_install_stamps_the_migration_count() {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("fresh.db");
    {
        let _engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    }
    let conn = Connection::open(&path).expect("reopen");

    let expected = PersistentEngine::migration_scripts().len() as i64;

    let user_version: i64 = conn
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .expect("user_version");
    assert_eq!(
        user_version, expected,
        "every migration in the chain is applied"
    );

    let schema_version: String = conn
        .query_row(
            "SELECT value FROM schema_info WHERE key = 'schema_version'",
            [],
            |r| r.get(0),
        )
        .expect("schema_version");
    assert_eq!(
        schema_version,
        expected.to_string(),
        "the stamped version and the applied version agree"
    );
}

#[test]
fn fresh_install_matches_its_golden() {
    let _serial_state = super::serial_state();
    let (_dir, dump) = fresh_engine_schema();
    compare_to_golden(&fresh_golden_name(), &dump);
}

#[test]
fn seed_at_v7_matches_golden() {
    let _serial_state = super::serial_state();
    let dir = TempDir::new().expect("tempdir");
    let conn = seed_at_version(&dir.path().join("v7.db"), 7);
    compare_to_golden("v07", &canonical_schema(&conn));
}

#[test]
fn seed_at_v12_matches_golden() {
    let _serial_state = super::serial_state();
    let dir = TempDir::new().expect("tempdir");
    let conn = seed_at_version(&dir.path().join("v12.db"), 12);
    compare_to_golden("v12", &canonical_schema(&conn));
}

/// The path every released 0.3.0 to 0.3.8 install takes. A user upgrading must
/// end on exactly the schema a new install gets, not merely on the same
/// version number.
#[test]
fn upgrade_from_v12_lands_on_the_fresh_schema() {
    let _serial_state = super::serial_state();
    let (_a, upgraded) = upgraded_from_schema(12);
    compare_to_golden(&fresh_golden_name(), &upgraded);

    let (_b, fresh) = fresh_engine_schema();
    assert!(
        upgraded == fresh,
        "upgrading a v12 database gives a different schema than a fresh install\n\n{}",
        diff(&fresh, &upgraded)
    );
}

/// Scenario: a library stored before the climb bests table, holding an activity
/// with its track and time stream, opens on this build.
///
/// Expected behaviour: the table is there and empty, since the upgrade measures
/// nothing, and the activity it would measure is untouched.
#[test]
fn upgrade_from_v57_opens_with_the_climb_bests_table_empty() {
    let _serial_state = super::serial_state();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("v57.db");
    let conn = seed_at_version(&path, 57);
    conn.execute_batch(
        "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
             VALUES ('hill', 'Run', 46.0, 46.1, 7.0, 7.1);
         INSERT INTO gps_tracks (activity_id, track_data, point_count)
             VALUES ('hill', X'00', 3);
         INSERT INTO time_streams (activity_id, times, point_count)
             VALUES ('hill', X'00', 3);",
    )
    .expect("seed an activity");
    drop(conn);
    {
        let _engine = PersistentEngine::new(path.to_str().unwrap()).expect("upgraded engine");
    }
    let conn = Connection::open(&path).expect("reopen");

    assert_eq!(row_count(&conn, "activity_climb_bests"), Some(0));
    assert_eq!(row_count(&conn, "activities"), Some(1));
    assert_eq!(row_count(&conn, "time_streams"), Some(1));
    let (_b, fresh) = fresh_engine_schema();
    let upgraded = canonical_schema(&conn);
    assert!(
        upgraded == fresh,
        "upgrading a v57 database gives a different schema than a fresh install\n\n{}",
        diff(&fresh, &upgraded)
    );
}

/// 0.2.2 stamped `schema_version = 7` while sitting on `user_version = 11`, so
/// the oldest supported upgrade needs its own run.
#[test]
fn upgrade_from_v11_stamped_seven_lands_on_the_fresh_schema() {
    let _serial_state = super::serial_state();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("v11.db");
    let conn = seed_at_version(&path, 11);
    stamp_app_schema_version(&conn, 7);
    drop(conn);
    {
        let _engine = PersistentEngine::new(path.to_str().unwrap()).expect("upgraded engine");
    }
    let conn = Connection::open(&path).expect("reopen");
    let upgraded = canonical_schema(&conn);

    let (_b, fresh) = fresh_engine_schema();
    assert!(
        upgraded == fresh,
        "upgrading a 0.2.2-shaped database gives a different schema than a fresh install\n\n{}",
        diff(&fresh, &upgraded)
    );
}

/// The old table-list assertion stopped at the tables migration 012 created and
/// silently ignored everything 013 to 017 add, `section_pins` among them.
#[test]
fn fresh_install_carries_every_table_including_the_post_012_ones() {
    let _serial_state = super::serial_state();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("fresh.db");
    {
        let _engine = PersistentEngine::new(path.to_str().unwrap()).expect("fresh engine");
    }
    let conn = Connection::open(&path).expect("reopen");
    let tables = tables_at(&conn);

    // Named individually so a dropped table names itself in the failure rather
    // than showing up as a count that moved.
    let required = [
        "activities",
        "activity_bodies",
        "activity_heatmap",
        "activity_indicators",
        "activity_matches",
        "activity_metrics",
        "athlete_profile",
        "calendar_event_bodies",
        "curve_bodies",
        "exercise_sets",
        "fit_file_status",
        "gps_tracks",
        "identity_state",
        "interval_bodies",
        "overlap_cache",
        "pace_history",
        "processed_activities",
        "route_groups",
        "route_names",
        "schema_info",
        "section_activities",
        "section_geometry",
        "section_history",
        "section_intents",
        "section_pins",
        "sections",
        "settings",
        "signatures",
        "sport_settings",
        "stream_bodies",
        "time_streams",
        "wellness",
    ];
    for table in required {
        assert!(
            tables.contains(&table.to_string()),
            "fresh install is missing table '{table}'. Present: {tables:?}"
        );
    }

    // section_pins had no existence assertion anywhere, so pin an interrogation
    // of its shape too. Losing the columns would leave pins unreadable while
    // the table itself still existed.
    let pin_columns = columns_of(&conn, "section_pins");
    for column in ["section_id", "version", "created_at"] {
        assert!(
            pin_columns.contains(&column.to_string()),
            "section_pins is missing '{column}'. Present: {pin_columns:?}"
        );
    }
    assert_eq!(
        row_count(&conn, "section_pins"),
        Some(0),
        "section_pins must exist and be readable on a fresh install"
    );
}
