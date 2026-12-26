//! Shared seeding for migration tests.
//!
//! Every released 0.3.0 to 0.3.8 shipped `user_version = 12`. Tests that want to
//! reproduce the upgrade a live user actually takes need a database that is
//! genuinely at that version, built from the migrations that shipped rather than
//! from a hand-copied list that drifts silently.
//!
//! `seed_at_version` applies a prefix of `PersistentEngine::migration_scripts()`,
//! the same vector `init_schema` runs, so a seed can never disagree with the
//! production chain.

#![allow(dead_code)]

use rusqlite::Connection;
use rusqlite_migration::{M, Migrations};
use std::path::Path;
use veloqrs::PersistentEngine;

/// Highest migration number the crate ships. A seed above this is a bug in the
/// caller, not something to clamp silently.
pub fn latest_version() -> u32 {
    PersistentEngine::migration_scripts().len() as u32
}

/// The schema version just before `script` runs: the number of migrations the
/// chain applies ahead of it. A test that seeds the database a migration
/// upgrades names that migration rather than counting back from the latest,
/// so a later migration does not move its seed past the one it tests.
pub fn version_before(script: &str) -> u32 {
    PersistentEngine::migration_scripts()
        .iter()
        .position(|listed| *listed == script)
        .expect("the migration is listed") as u32
}

/// A released build and the database its install leaves behind.
pub struct Release {
    pub name: &'static str,
    /// The `PRAGMA user_version` every install of it reports.
    pub user_version: u32,
    /// The last migration it applied, which pins `user_version` to a file.
    pub last_migration: &'static str,
    /// A `.dump` of the library its engine wrote, for the upgrade every row
    /// must survive. Absent for 0.3.x, whose captured dump has its own tests
    /// because the chain since rewrites its rows on purpose.
    pub library: Option<&'static str>,
    /// The figures its screens read off that library, written by the same
    /// run, for the upgrade to read back the same.
    pub figures: Option<&'static str>,
}

/// Every release whose installs are in the field, oldest first. Cutting a
/// release adds its row here and its library fixture, written by
/// `examples/released_library/main.rs` from the release tag, so the next change
/// is gated on upgrading what that release wrote.
pub const RELEASES: &[Release] = &[
    Release {
        name: "0.3.0 to 0.3.8",
        user_version: 12,
        last_migration: "012_v030.sql",
        library: None,
        figures: None,
    },
    Release {
        name: "0.4.0",
        user_version: 79,
        last_migration: "m20261030_225057_drop_rank_record_flag.sql",
        library: Some(include_str!("../fixtures/v79_library.sql")),
        figures: Some(include_str!("../fixtures/v79_figures.txt")),
    },
    Release {
        name: "0.4.1",
        user_version: 81,
        last_migration: "m20261108_130440_section_rep_reversed.sql",
        library: Some(include_str!("../fixtures/v81_library.sql")),
        figures: Some(include_str!("../fixtures/v81_figures.txt")),
    },
];

pub mod sealed;

/// A released build and the sealed archive its writer produced.
pub struct SealedRelease {
    pub name: &'static str,
    /// Bytes written by `examples/sealed_release_fixture.rs` from the release
    /// tag, under `tests/fixtures/sealed/releases/`.
    pub archive: &'static [u8],
    /// The activity object the same run wrote beside it, for a release whose
    /// pack run seals one.
    pub activity: Option<&'static [u8]>,
}

/// Every release that writes the sealed container, oldest first. Cutting a
/// release that ships a new writer or record version adds its row and its
/// archive beside its library fixture, so a later build is gated on opening
/// and restoring what that release wrote. Empty until the first release that
/// carries the container ships.
pub const SEALED_RELEASES: &[SealedRelease] = &[];

/// The newest release in the field, the one the next build upgrades from.
pub fn latest_release() -> &'static Release {
    RELEASES.last().expect("at least one release")
}

/// Open a connection for writing a fixture, with no fsync on commit.
///
/// A seed is rebuilt on every run, so surviving a power cut buys it nothing,
/// and a seed written one commit at a time spends its run in fsync on a real
/// disk where tmpfs spends none: tens of seconds a test against a fraction of
/// one. `synchronous` decides only what reaches the platter, never what another
/// connection reads, so the engine opening the file afterwards sees the same
/// database either way.
pub fn open_seed(path: &Path) -> Connection {
    let conn = Connection::open(path).expect("open seed database");
    conn.pragma_update(None, "synchronous", "OFF")
        .expect("seed connection skips fsync");
    conn
}

/// Build a database at `path` holding exactly migrations `1..=n` and nothing
/// after them, then return an open connection to it.
///
/// `PRAGMA user_version` lands on `n` because rusqlite_migration stamps it as it
/// applies, so the engine opening this file later sees a real vN database and
/// runs the real remaining migrations. `schema_info.schema_version` is stamped
/// too: the app reads it to decide which post-migration hooks to run, and from
/// 012 onward it tracks `user_version` one for one. Seeds below 012 that need
/// the historical divergence (0.2.2 shipped `user_version = 11` while stamping
/// `schema_version = 7`) should call `stamp_app_schema_version` afterwards.
///
/// Panics rather than returning a Result: a seed that cannot be built is a
/// broken test, and a silently skipped precondition would print green.
pub fn seed_at_version(path: &Path, n: u32) -> Connection {
    let scripts = PersistentEngine::migration_scripts();
    assert!(n >= 1, "seed_at_version needs at least migration 1");
    assert!(
        n as usize <= scripts.len(),
        "cannot seed at v{n}, the crate ships {} migrations",
        scripts.len()
    );

    let prefix: Vec<M> = scripts[..n as usize].iter().copied().map(M::up).collect();
    let mut conn = open_seed(path);
    Migrations::new(prefix)
        .to_latest(&mut conn)
        .unwrap_or_else(|e| panic!("apply migrations 1..={n}: {e}"));

    let applied = user_version(&conn);
    assert_eq!(
        applied, n,
        "seeded database must report v{n}, reported v{applied}"
    );

    stamp_app_schema_version(&conn, n);
    conn
}

/// Write the app-level version the released build would have left in
/// `schema_info`. Separate from `seed_at_version` so a test reproducing a
/// version pair that diverged can set its own.
pub fn stamp_app_schema_version(conn: &Connection, version: u32) {
    conn.execute(
        "CREATE TABLE IF NOT EXISTS schema_info (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
        [],
    )
    .expect("create schema_info");
    conn.execute(
        "INSERT OR REPLACE INTO schema_info(key, value) VALUES ('schema_version', ?)",
        [version.to_string()],
    )
    .expect("stamp schema_version");
}

/// The app-level version in `schema_info`, or `None` where the table or the row
/// is absent, which is every database older than 012.
pub fn app_schema_version(conn: &Connection) -> Option<u32> {
    conn.query_row(
        "SELECT value FROM schema_info WHERE key = 'schema_version'",
        [],
        |row| row.get::<_, String>(0),
    )
    .ok()
    .and_then(|v| v.parse().ok())
}

/// Sorted user table names, SQLite internals excluded.
pub fn tables_at(conn: &Connection) -> Vec<String> {
    let mut stmt = conn
        .prepare(
            "SELECT name FROM sqlite_master
             WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
             ORDER BY name",
        )
        .expect("prepare sqlite_master query");

    stmt.query_map([], |row| row.get::<_, String>(0))
        .expect("query sqlite_master")
        .collect::<Result<Vec<_>, _>>()
        .expect("read table names")
}

pub fn user_version(conn: &Connection) -> u32 {
    conn.query_row("PRAGMA user_version", [], |row| row.get::<_, i64>(0))
        .expect("read user_version") as u32
}

/// Replay a released library's dump into `conn`, stamped as already counted
/// under the current pass rule. A library whose stamp is behind is recounted
/// on a thread of its own as it opens, which rewrites the section junction and
/// empties the ranking inputs the fixture has no time streams to refill, and
/// a test that compares the library's rows, values or change marks with what it
/// held would read either side of that rewrite depending on the thread's pace.
/// The recount has its own tests in `pass_rule_recount`.
pub fn replay_library(conn: &Connection, dump: &str) {
    conn.execute_batch(dump).expect("replay the library dump");
    conn.execute(
        "INSERT OR REPLACE INTO schema_info (key, value) VALUES ('pass_rule_version', '1000')",
        [],
    )
    .expect("stamp the pass rule as counted");
}

/// Row count for a table, or None when the table does not exist. Migration
/// tests use it to assert data survived rather than that the schema landed.
pub fn row_count(conn: &Connection, table: &str) -> Option<i64> {
    conn.query_row(&format!("SELECT COUNT(*) FROM \"{table}\""), [], |row| {
        row.get(0)
    })
    .ok()
}

/// The settings rows an open writes for the library itself, in key order: its
/// own id, and the seed that displaces the export privacy zone, drawn for every
/// library because an unanswered one still trims its exports. Neither is a row
/// an upgrade kept or a choice the athlete made.
pub const MINTED_AT_OPEN: &[&str] = &["__export_zone_seed", "__library_id"];

/// Settings rows other than the ones an open mints, so an upgrade can show it
/// kept every row the library held and added none of the athlete's.
pub fn kept_settings(conn: &Connection) -> i64 {
    let minted = MINTED_AT_OPEN
        .iter()
        .map(|key| format!("'{key}'"))
        .collect::<Vec<_>>()
        .join(", ");
    conn.query_row(
        &format!("SELECT COUNT(*) FROM settings WHERE key NOT IN ({minted})"),
        [],
        |row| row.get(0),
    )
    .expect("count the kept settings")
}

/// Keep `bytes` as the original of `key` in the shape `ride_originals` had
/// when it was created: one raw deflate stream and the seven columns of its
/// first migration. A test that seeds a library from before a later column
/// writes the row this way, because the crate's own writer fills every column
/// the latest schema has.
pub fn keep_original_as_first_stored(
    conn: &Connection,
    key: &str,
    source: &str,
    format: &str,
    bytes: &[u8],
    kept_at: i64,
) {
    use sha2::{Digest, Sha256};
    use std::io::Write;
    let mut encoder =
        flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
    encoder.write_all(bytes).expect("deflate the original");
    let body = encoder.finish().expect("deflate the original");
    let digest = Sha256::digest(bytes);
    conn.execute(
        "INSERT INTO ride_originals
            (activity_id, source, format, raw_len, sha256, body, kept_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        rusqlite::params![
            key,
            source,
            format,
            bytes.len() as i64,
            digest.as_slice(),
            body,
            kept_at
        ],
    )
    .expect("keep the original");
}

/// Column names on a table, empty when the table does not exist.
pub fn columns_of(conn: &Connection, table: &str) -> Vec<String> {
    let Ok(mut stmt) = conn.prepare(&format!("PRAGMA table_info(\"{table}\")")) else {
        return Vec::new();
    };
    stmt.query_map([], |row| row.get::<_, String>(1))
        .map(|rows| rows.filter_map(|r| r.ok()).collect())
        .unwrap_or_default()
}

/// One row or value a table rebuild failed to carry across its migration.
#[derive(Debug, Clone, PartialEq)]
pub struct CarryLoss {
    /// The migration's number, 1-based like `user_version`.
    pub migration: usize,
    pub table: String,
    /// The shared column whose values moved, `None` for a loss of whole rows.
    pub column: Option<String>,
    pub what: String,
    /// The hooks that ran at this migration's step, which may have made the
    /// change as the migration's SQL did.
    pub hooks: Vec<&'static str>,
}

impl std::fmt::Display for CarryLoss {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match &self.column {
            Some(column) => write!(
                f,
                "migration {} {}.{}: {}",
                self.migration, self.table, column, self.what
            ),
            None => write!(
                f,
                "migration {} {}: {}",
                self.migration, self.table, self.what
            ),
        }
    }
}

/// Every row or shared value a table rebuild in `scripts` failed to carry.
///
/// Two in-memory databases walk the chain one migration at a time. The shape
/// database stays empty and finds the rebuilds: a table present before and
/// after step `n` whose `rootpage` moved was dropped and created again under
/// its name, which is what a create-copy-drop-rename does, while `ADD COLUMN`,
/// `DROP COLUMN` and `RENAME COLUMN` rewrite in place and keep the page. Before
/// step `n` the data database gets one row from `fill` in each table step `n`
/// rebuilds, and every row in it is compared, as a multiset projected onto the
/// columns shared before and after, with what the step left.
///
/// A rebuilt table with no row to carry is itself a loss, so the check never
/// passes for want of data. The detector cannot see a bare `DROP TABLE x;
/// CREATE TABLE x` that copies nothing and reuses the freed page; a script
/// like that discards its rows on purpose.
pub fn rebuild_losses(
    scripts: &[&'static str],
    fill: &dyn Fn(&Connection, &str),
) -> Vec<CarryLoss> {
    let mut shape = Connection::open_in_memory().expect("open shape database");
    let mut data = Connection::open_in_memory().expect("open data database");
    let mut losses = Vec::new();

    for n in 1..=scripts.len() {
        // Auto-vacuum moves root pages on any drop, and the detector rests on
        // a page moving only when its table is created again.
        let auto_vacuum: i64 = shape
            .query_row("PRAGMA auto_vacuum", [], |row| row.get(0))
            .expect("read auto_vacuum");
        assert_eq!(auto_vacuum, 0, "auto_vacuum is on before migration {n}");

        let before = root_pages(&shape);
        apply_through(&mut shape, scripts, n);
        let after = root_pages(&shape);

        let mut carried = Vec::new();
        for (table, page) in &before {
            if after.get(table).is_some_and(|moved| moved != page) {
                fill(&data, table);
                let columns = columns_of(&data, table);
                let rows = rows_of(&data, table, &columns);
                carried.push((table.clone(), columns, rows));
            }
        }

        apply_through(&mut data, scripts, n);

        for (table, columns, rows) in carried {
            let loss = |column: Option<&str>, what: String| CarryLoss {
                migration: n,
                table: table.clone(),
                column: column.map(str::to_string),
                what,
                hooks: Vec::new(),
            };
            if rows.is_empty() {
                losses.push(loss(None, "rebuilt with no row to carry".to_string()));
                continue;
            }

            losses.extend(compare_carried(n, &table, &columns, rows, &data));
        }
    }
    losses
}

/// What a step left of one table's rows: whole rows lost, a shared column whose
/// values moved, or the same values in other rows. `columns` and `rows` are the
/// table as it stood before step `n`, and `data` holds it after.
fn compare_carried(
    n: usize,
    table: &str,
    columns: &[String],
    rows: Vec<Vec<String>>,
    data: &Connection,
) -> Vec<CarryLoss> {
    let loss = |column: Option<&str>, what: String| CarryLoss {
        migration: n,
        table: table.to_string(),
        column: column.map(str::to_string),
        what,
        hooks: Vec::new(),
    };
    if row_count(data, table).is_none() {
        return vec![loss(None, format!("dropped with {} rows", rows.len()))];
    }
    let kept = columns_of(data, table);
    let shared: Vec<usize> = (0..columns.len())
        .filter(|&i| kept.contains(&columns[i]))
        .collect();
    let shared_names: Vec<String> = shared.iter().map(|&i| columns[i].clone()).collect();
    let was: Vec<Vec<String>> = rows
        .into_iter()
        .map(|row| shared.iter().map(|&i| row[i].clone()).collect())
        .collect();
    let now = rows_of(data, table, &shared_names);

    if was.len() != now.len() {
        return vec![loss(
            None,
            format!("{} rows became {}", was.len(), now.len()),
        )];
    }
    let mut losses = Vec::new();
    for (at, name) in shared_names.iter().enumerate() {
        let column = |rows: &[Vec<String>]| -> Vec<String> {
            let mut values: Vec<String> = rows.iter().map(|row| row[at].clone()).collect();
            values.sort();
            values
        };
        let (was_values, now_values) = (column(&was), column(&now));
        if was_values != now_values {
            losses.push(loss(
                Some(name),
                format!("{was_values:?} became {now_values:?}"),
            ));
        }
    }
    if losses.is_empty() && was != now {
        losses.push(loss(None, "the same values sit in other rows".to_string()));
    }
    losses
}

/// Every row or value any step in `scripts` changed in a table it left in
/// place or rebuilt, by `UPDATE`, `DELETE` or a copy alike.
///
/// One in-memory database walks the chain. Before step `n` every table that
/// holds no row gets one from `fill`, then every table is read whole, the step
/// runs, and each table is compared as [`rebuild_losses`] compares a rebuilt
/// one: its rows, and the values of the columns shared before and after.
pub fn step_losses(scripts: &[&'static str], fill: &dyn Fn(&Connection, &str)) -> Vec<CarryLoss> {
    step_losses_with_hooks(scripts, fill, &|_, _| Vec::new())
}

/// [`step_losses`] with `hooks` run on the connection straight after each
/// step's SQL, given the step counted from 1. It returns the name of each
/// hook it ran, and a change a step or its hooks make is one loss.
pub fn step_losses_with_hooks(
    scripts: &[&'static str],
    fill: &dyn Fn(&Connection, &str),
    hooks: &dyn Fn(&Connection, usize) -> Vec<&'static str>,
) -> Vec<CarryLoss> {
    let mut data = Connection::open_in_memory().expect("open data database");
    let mut losses = Vec::new();
    for n in 1..=scripts.len() {
        let mut before = Vec::new();
        for table in root_pages(&data).into_keys() {
            if row_count(&data, &table) == Some(0) {
                fill(&data, &table);
            }
        }
        for table in root_pages(&data).into_keys() {
            let columns = columns_of(&data, &table);
            let rows = rows_of(&data, &table, &columns);
            before.push((table, columns, rows));
        }
        apply_through(&mut data, scripts, n);
        let ran = hooks(&data, n);
        for (table, columns, rows) in before {
            let mut found = compare_carried(n, &table, &columns, rows, &data);
            for loss in &mut found {
                loss.hooks = ran.clone();
            }
            losses.extend(found);
        }
    }
    losses
}

/// Apply migration `n` to a connection already holding `1..n`.
fn apply_through(conn: &mut Connection, scripts: &[&'static str], n: usize) {
    let prefix: Vec<M> = scripts[..n].iter().copied().map(M::up).collect();
    Migrations::new(prefix)
        .to_latest(conn)
        .unwrap_or_else(|e| panic!("apply migration {n}: {e}"));
}

/// Each user table's root page, which moves when the table is created again.
fn root_pages(conn: &Connection) -> std::collections::BTreeMap<String, i64> {
    let mut stmt = conn
        .prepare(
            "SELECT name, rootpage FROM sqlite_master
             WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
        )
        .expect("prepare root page query");
    stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .expect("query root pages")
        .collect::<Result<_, _>>()
        .expect("read root pages")
}

/// Every row of `table` over `columns`, each value in a form that sorts and
/// compares exactly, the rows sorted so two snapshots compare as multisets.
pub fn rows_of(conn: &Connection, table: &str, columns: &[String]) -> Vec<Vec<String>> {
    if columns.is_empty() {
        let count = row_count(conn, table).unwrap_or(0);
        return vec![Vec::new(); count as usize];
    }
    let list: Vec<String> = columns.iter().map(|c| format!("\"{c}\"")).collect();
    let mut stmt = conn
        .prepare(&format!("SELECT {} FROM \"{table}\"", list.join(", ")))
        .unwrap_or_else(|e| panic!("read {table}: {e}"));
    let mut rows: Vec<Vec<String>> = stmt
        .query_map([], |row| {
            (0..columns.len())
                .map(|i| {
                    row.get::<_, rusqlite::types::Value>(i)
                        .map(|v| format!("{v:?}"))
                })
                .collect()
        })
        .expect("query rows")
        .collect::<Result<_, _>>()
        .expect("read rows");
    rows.sort();
    rows
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn seeds_land_on_the_requested_version_with_a_growing_table_set() {
    let dir = tempfile::TempDir::new().expect("tempdir");

    let mut previous: Vec<String> = Vec::new();
    for n in [11u32, 12, 16] {
        let conn = seed_at_version(&dir.path().join(format!("v{n}.db")), n);
        assert_eq!(
            user_version(&conn),
            n,
            "seed at v{n} reported another value"
        );

        let tables = tables_at(&conn);
        assert!(
            tables.contains(&"sections".to_string()),
            "v{n} seed is missing the sections table"
        );
        for table in &previous {
            assert!(
                tables.contains(table),
                "table {table} present below v{n} disappeared at v{n}"
            );
        }
        assert!(
            tables.len() > previous.len(),
            "v{n} added no tables over the previous seed"
        );
        previous = tables;
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn seeding_short_of_the_latest_leaves_later_migrations_unapplied() {
    let dir = tempfile::TempDir::new().expect("tempdir");
    let conn = seed_at_version(&dir.path().join("v12.db"), 12);

    // 013 adds it, so a genuine v12 database must not have it yet. Without this
    // the seed could be quietly running the whole chain and every upgrade test
    // built on it would assert nothing.
    assert!(
        !columns_of(&conn, "wellness").contains(&"raw".to_string()),
        "a v12 seed already carries the column migration 013 adds"
    );
    assert!(
        !tables_at(&conn).contains(&"section_history".to_string()),
        "a v12 seed already carries a table migration 017 adds"
    );
}

/// The released v12 dump with every demo key rewritten to a signed-in shape.
///
/// `census_candidates` skips `demo-` keys, so the shipped fixture reaches the
/// census reconcile with nothing to compare. This gives every distinct demo
/// key an invented server-style key of the same byte length, `i` and then
/// zero-padded digits from a counter over the sorted keys, in the quoted text
/// and in the hex of every `X'…'` blob. Same length keeps each bincode length
/// prefix inside the route group and section blobs valid. The athlete becomes
/// the invented `i900001`.
///
/// Built in memory and never written to `tests/fixtures/`: the dump stays the
/// captured bytes and every key here is invented. Panics when a `demo-` key
/// survives in either form, so a missed site fails here rather than leaving a
/// row the census rule skips.
pub fn signed_in_v12_fixture() -> String {
    const DEMO: &str = include_str!("../fixtures/v12_demo.sql");
    const DEMO_HEX: &str = "64656d6f2d";

    // The header comment describes the capture in words, not keys.
    let mut sql: String = DEMO
        .lines()
        .filter(|line| !line.starts_with("--"))
        .flat_map(|line| [line, "\n"])
        .collect();

    let mut keys: Vec<&str> = DEMO
        .match_indices("demo-")
        .map(|(at, _)| {
            let tail = &DEMO[at..];
            let end = tail
                .find(|c: char| !(c.is_ascii_alphanumeric() || c == '-' || c == '_'))
                .unwrap_or(tail.len());
            &tail[..end]
        })
        .filter(|key| key.len() > "demo-".len())
        .collect();
    keys.sort_unstable();
    keys.dedup();

    let mut renamed: Vec<(&str, String)> = keys
        .iter()
        .enumerate()
        .map(|(n, key)| (*key, format!("i{:0width$}", n + 1, width = key.len() - 1)))
        .collect();
    // Longest first, so a key that is a prefix of another never splits it.
    renamed.sort_by_key(|(key, _)| std::cmp::Reverse(key.len()));

    let hex = |text: &str| -> String { text.bytes().map(|b| format!("{b:02x}")).collect() };
    for (key, invented) in &renamed {
        assert_eq!(
            key.len(),
            invented.len(),
            "{invented} changes the key length"
        );
        sql = sql
            .replace(key, invented)
            .replace(&hex(key), &hex(invented));
    }

    sql = sql
        .replace(
            "INSERT INTO settings VALUES('__athlete_id','demo',",
            "INSERT INTO settings VALUES('__athlete_id','i900001',",
        )
        .replace("{\"id\":\"demo\",", "{\"id\":\"i900001\",");

    assert!(!sql.contains("demo-"), "a demo key survives as text");
    assert!(!sql.contains(DEMO_HEX), "a demo key survives inside a blob");
    assert!(
        !sql.contains("'demo'") && !sql.contains("\"demo\""),
        "the demo athlete survives"
    );
    sql
}
