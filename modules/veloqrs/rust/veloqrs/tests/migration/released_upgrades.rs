//! Every release's library before and after this build upgrades it, built once
//! per run, and the comparison that says what the upgrade lost.
//!
//! Each release in the field is replayed as its install left it, then opened
//! through `PersistentEngine::new`, the call the app makes, so the Rust hooks
//! that run around the SQL chain run too. Both files are kept in the build
//! profile's directory beside the engine template, keyed on the test binary,
//! so a run reuses the files a run of the same binary built and a rebuilt
//! binary builds its own. A check reads them and never writes them: one that
//! needs to open an engine copies the file first.
//!
//! [`rows_lost`] reads two snapshots and a ledger and nothing else, so what it
//! calls a loss is decided without a database.

use super::change_ledger::{Change, EVERY_OPEN, Kind};
use super::migration_support::{rows_of, signed_in_v12_fixture, user_version};
use rusqlite::{Connection, OpenFlags};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

/// The 0.3.x install every 0.3.0 to 0.3.8 user carries, captured from a device.
const V12_DUMP: &str = include_str!("../fixtures/v12_demo.sql");

/// One table's columns and its rows over them, each value in the form
/// [`rows_of`] writes, the rows sorted so two snapshots compare as multisets.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Table {
    pub columns: Vec<String>,
    pub rows: Vec<Vec<String>>,
}

impl Table {
    /// The value of `column` in `row`, `None` where the table has no such column.
    pub fn cell<'a>(&self, row: &'a [String], column: &str) -> Option<&'a str> {
        self.columns
            .iter()
            .position(|c| c == column)
            .map(|at| row[at].as_str())
    }
}

/// Every user table of a database by name.
pub type Snapshot = BTreeMap<String, Table>;

/// The text a `Text` cell holds, `None` for any other kind of value.
pub fn text(cell: &str) -> Option<&str> {
    cell.strip_prefix("Text(\"")
        .and_then(|rest| rest.strip_suffix("\")"))
}

/// The cell form of a text value, as [`rows_of`] writes it.
pub fn text_cell(value: &str) -> String {
    format!("{:?}", rusqlite::types::Value::Text(value.to_string()))
}

/// Every user table of `conn` with every row over every column.
pub fn snapshot(conn: &Connection) -> Snapshot {
    let names: Vec<String> = conn
        .prepare(
            "SELECT name FROM sqlite_master
             WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
        )
        .and_then(|mut stmt| {
            stmt.query_map([], |row| row.get(0))?
                .collect::<Result<_, _>>()
        })
        .expect("read the table names");
    names
        .into_iter()
        .map(|name| {
            let columns = super::migration_support::columns_of(conn, &name);
            let rows = rows_of(conn, &name, &columns);
            (name, Table { columns, rows })
        })
        .collect()
}

/// What `after` no longer holds of `before`, table by table, once every change
/// the ledger names is set aside.
///
/// A table is kept when every row of it reads in `after` as it did, over the
/// columns both have, matched as a multiset so two equal rows need two equal
/// rows. Rows `after` adds lose nothing. A column `after` no longer has is a
/// loss unless the ledger says where its values went or that they were
/// discarded, and a moved value is a loss when `after` holds it nowhere the
/// ledger names.
pub fn rows_lost(before: &Snapshot, after: &Snapshot, ledger: &[Change]) -> Vec<String> {
    let mut lost = Vec::new();
    for (name, was) in before {
        let changes: Vec<&Change> = ledger.iter().filter(|c| c.table == name).collect();
        if changes
            .iter()
            .any(|c| matches!(c.kind, Kind::Cache | Kind::TableDropped))
        {
            continue;
        }
        let Some(now) = after.get(name) else {
            lost.push(format!("{name}: the table is gone"));
            continue;
        };

        let mut set_aside: Vec<&str> = Vec::new();
        for change in &changes {
            match &change.kind {
                Kind::Moved(moved) => {
                    set_aside.push(moved.column);
                    lost.extend(moved.lost(name, was, after));
                }
                Kind::Rehomed { columns, held, .. } => {
                    set_aside.extend(columns.iter().copied());
                    lost.extend(held(was, after));
                }
                Kind::ColumnDropped(column) => set_aside.push(column),
                _ => {}
            }
        }

        let gone: Vec<&String> = was
            .columns
            .iter()
            .filter(|c| !now.columns.contains(c) && !set_aside.contains(&c.as_str()))
            .collect();
        if !gone.is_empty() {
            lost.push(format!("{name}: columns {gone:?} are gone"));
        }

        let shared: Vec<usize> = (0..was.columns.len())
            .filter(|&i| {
                now.columns.contains(&was.columns[i])
                    && !set_aside.contains(&was.columns[i].as_str())
            })
            .collect();
        let project = |table: &Table, row: &[String]| -> Vec<String> {
            shared
                .iter()
                .map(|&i| {
                    let at = table
                        .columns
                        .iter()
                        .position(|c| *c == was.columns[i])
                        .expect("a shared column");
                    row[at].clone()
                })
                .collect()
        };
        let exempt = |row: &[String]| {
            changes.iter().any(|change| match &change.kind {
                Kind::RowsRewritten { column, value } => was
                    .cell(row, column)
                    .is_some_and(|cell| text(cell) == Some(value)),
                Kind::Rehomed {
                    rows: Some((column, value)),
                    ..
                } => was
                    .cell(row, column)
                    .is_some_and(|cell| text(cell) == Some(value)),
                _ => false,
            })
        };

        // A column the ledger says may be filled matches anything where the
        // row held a null. Whole rows are matched first, so a row with a null
        // cannot take the one a whole row needs.
        let filled: Vec<usize> = shared
            .iter()
            .enumerate()
            .filter(|&(_, &i)| {
                changes
                    .iter()
                    .any(|c| matches!(c.kind, Kind::Filled(column) if column == was.columns[i]))
            })
            .map(|(at, _)| at)
            .collect();
        let candidates: Vec<Vec<String>> = now.rows.iter().map(|row| project(now, row)).collect();
        let mut free: BTreeMap<&Vec<String>, Vec<usize>> = BTreeMap::new();
        for (at, row) in candidates.iter().enumerate() {
            free.entry(row).or_default().push(at);
        }
        let mut taken = vec![false; candidates.len()];
        let keys: Vec<Vec<String>> = was
            .rows
            .iter()
            .filter(|row| !exempt(row))
            .map(|row| shared.iter().map(|&i| row[i].clone()).collect())
            .collect();
        let (whole, open): (Vec<&Vec<String>>, Vec<&Vec<String>>) = keys
            .iter()
            .partition(|key| filled.iter().all(|&at| key[at] != "Null"));
        let mut missing: Vec<Vec<String>> = Vec::new();
        for key in whole {
            match free.get_mut(key).and_then(Vec::pop) {
                Some(at) => taken[at] = true,
                None => missing.push(key.clone()),
            }
        }
        for key in open {
            let fits = |row: &Vec<String>| {
                (0..key.len())
                    .all(|at| row[at] == key[at] || (filled.contains(&at) && key[at] == "Null"))
            };
            match (0..candidates.len()).find(|&at| !taken[at] && fits(&candidates[at])) {
                Some(at) => {
                    taken[at] = true;
                    if let Some(left) = free.get_mut(&candidates[at]) {
                        left.retain(|&i| i != at);
                    }
                }
                None => missing.push(key.clone()),
            }
        }
        if !missing.is_empty() {
            let shown: Vec<String> = shared.iter().map(|&i| was.columns[i].clone()).collect();
            lost.push(format!(
                "{name}: {} of {} rows no longer read as they did over {shown:?}: {:?}",
                missing.len(),
                was.rows.len(),
                missing.iter().take(5).collect::<Vec<_>>()
            ));
        }
    }
    lost
}

/// A released install this build upgrades, by the dump its replay is built from.
pub struct ReleaseLibrary {
    pub name: &'static str,
    pub user_version: u32,
    dump: Dump,
}

enum Dump {
    Captured(&'static str),
    Built(fn() -> String),
}

impl Dump {
    fn sql(&self) -> std::borrow::Cow<'static, str> {
        match self {
            Dump::Captured(sql) => (*sql).into(),
            Dump::Built(build) => build().into(),
        }
    }
}

/// Every library a release in the field leaves on a device, oldest first: the
/// captured 0.3.x install, the same install under a signed-in athlete, whose
/// keys take the census paths a demo library never reaches, and the library
/// each later release's engine wrote.
pub fn release_libraries() -> Vec<ReleaseLibrary> {
    let mut found = vec![
        ReleaseLibrary {
            name: "0.3.x",
            user_version: 12,
            dump: Dump::Captured(V12_DUMP),
        },
        ReleaseLibrary {
            name: "0.3.x signed in",
            user_version: 12,
            dump: Dump::Built(signed_in_v12_fixture),
        },
    ];
    found.extend(
        super::migration_support::RELEASES
            .iter()
            .filter_map(|release| {
                release.library.map(|sql| ReleaseLibrary {
                    name: release.name,
                    user_version: release.user_version,
                    dump: Dump::Captured(sql),
                })
            }),
    );
    found
}

/// One release's library as its install left it and as this build leaves it.
pub struct Upgraded {
    pub name: &'static str,
    pub user_version: u32,
    pub before: PathBuf,
    pub after: PathBuf,
    before_rows: OnceLock<Snapshot>,
    after_rows: OnceLock<Snapshot>,
}

impl Upgraded {
    /// Every row the install held, read once per run.
    pub fn before_rows(&self) -> &Snapshot {
        self.before_rows
            .get_or_init(|| snapshot(&open_read_only(&self.before)))
    }

    /// Every row the upgraded file holds, read once per run.
    pub fn after_rows(&self) -> &Snapshot {
        self.after_rows
            .get_or_init(|| snapshot(&open_read_only(&self.after)))
    }

    /// A writable copy of the upgraded file under `dir`, as `routes.db`.
    pub fn copy_after_into(&self, dir: &Path) -> PathBuf {
        let path = dir.join("routes.db");
        std::fs::copy(&self.after, &path).expect("copy the upgraded library");
        path
    }
}

/// The 0.4.0 release's library, upgraded once per run.
pub fn upgraded_040() -> &'static Upgraded {
    upgraded_releases()
        .iter()
        .find(|upgraded| upgraded.name == "0.4.0")
        .expect("the 0.4.0 release has a library")
}

/// Open a file that nothing may change: read-only, and immutable so no
/// sidecar is made or read beside a file the cache shares between runs.
pub fn open_read_only(path: &Path) -> Connection {
    Connection::open_with_flags(
        format!("file:{}?immutable=1", path.display()),
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_URI,
    )
    .unwrap_or_else(|e| panic!("open {} read-only: {e}", path.display()))
}

/// Every release's library, upgraded once per run.
pub fn upgraded_releases() -> &'static [Upgraded] {
    static UPGRADED: OnceLock<Vec<Upgraded>> = OnceLock::new();
    UPGRADED.get_or_init(|| {
        let root = cache_root();
        if !root.exists() {
            build_cache(&root);
        }
        release_libraries()
            .into_iter()
            .map(|library| {
                let dir = root.join(slug(library.name));
                Upgraded {
                    name: library.name,
                    user_version: library.user_version,
                    before: dir.join("before.db"),
                    after: dir.join("after.db"),
                    before_rows: OnceLock::new(),
                    after_rows: OnceLock::new(),
                }
            })
            .collect()
    })
}

fn slug(name: &str) -> String {
    name.chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect()
}

/// The directory this test binary's upgraded libraries live in, beside the
/// engine template. Keyed on the binary's length and write time, since every
/// change to a migration, a hook or a fixture rebuilds it.
fn cache_root() -> PathBuf {
    use std::hash::{Hash, Hasher};
    let exe = std::env::current_exe().expect("the test binary");
    let meta = std::fs::metadata(&exe).expect("the test binary's metadata");
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    meta.len().hash(&mut hasher);
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .hash(&mut hasher);
    exe.hash(&mut hasher);
    // target/<profile>/deps/<binary>
    let profile = exe
        .parent()
        .and_then(Path::parent)
        .expect("the build profile directory");
    profile.join(format!("veloq-upgraded-{:016x}", hasher.finish()))
}

/// Build every release's pair under a private name, then rename the whole
/// directory into place, so a process that loses the race reads a whole set.
fn build_cache(root: &Path) {
    let parent = root.parent().expect("the build profile directory");
    let building = parent.join(format!(
        "{}.tmp{}",
        root.file_name().unwrap().to_string_lossy(),
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&building);
    std::fs::create_dir_all(&building).expect("make the cache directory");
    for library in release_libraries() {
        let dir = building.join(slug(library.name));
        std::fs::create_dir_all(&dir).expect("make the release directory");
        build_release(
            &dir,
            &library.dump.sql(),
            library.user_version,
            library.name,
        );
    }
    if std::fs::rename(&building, root).is_err() {
        // Another process put a whole set there first.
        let _ = std::fs::remove_dir_all(&building);
        assert!(root.exists(), "the upgraded libraries were never built");
    }
    prune_older(parent, root);
}

/// Remove the sets an earlier build of this binary left, once they are an
/// hour old, so a run still reading one is not cut short.
fn prune_older(parent: &Path, keep: &Path) {
    let Ok(entries) = std::fs::read_dir(parent) else {
        return;
    };
    let hour_ago = std::time::SystemTime::now() - std::time::Duration::from_secs(3600);
    for entry in entries.filter_map(Result::ok) {
        let path = entry.path();
        let named = path
            .file_name()
            .is_some_and(|n| n.to_string_lossy().starts_with("veloq-upgraded-"));
        let old = entry
            .metadata()
            .and_then(|m| m.modified())
            .is_ok_and(|t| t < hour_ago);
        if named && old && path != keep {
            let _ = std::fs::remove_dir_all(&path);
        }
    }
}

fn build_release(dir: &Path, dump: &str, version: u32, name: &str) {
    let before = dir.join("before.db");
    {
        let conn = Connection::open(&before).expect("open the release library");
        super::migration_support::replay_library(&conn, dump);
        assert_eq!(
            user_version(&conn),
            version,
            "the {name} library replays at another version"
        );
        conn.pragma_update(None, "journal_mode", "DELETE")
            .expect("one file for the release library");
    }
    let after = dir.join("after.db");
    std::fs::copy(&before, &after).expect("copy the release library");
    drop(PersistentEngine::new(after.to_str().expect("utf-8 path")).expect("upgrade the library"));
    // The engine leaves the file in WAL. Back to one file, so the set is whole
    // without its sidecars and opens read-only.
    {
        let conn = Connection::open(&after).expect("reopen the upgraded library");
        conn.pragma_update(None, "journal_mode", "DELETE")
            .expect("one file for the upgraded library");
    }
    // The copy the upgrade takes is checked by its own tests, and the set has
    // no use for it.
    for entry in std::fs::read_dir(dir).expect("read the release directory") {
        let path = entry.expect("a directory entry").path();
        if path
            .file_name()
            .is_some_and(|n| n.to_string_lossy().starts_with("after.db.pre-upgrade-"))
        {
            std::fs::remove_file(&path).expect("remove the pre-upgrade copy");
        }
    }
}

/// The rows of `PRAGMA integrity_check` that are not `ok`, and every row of
/// `PRAGMA foreign_key_check`, each as one line.
pub fn integrity_faults(conn: &Connection) -> Vec<String> {
    let mut faults: Vec<String> = conn
        .prepare("PRAGMA integrity_check")
        .and_then(|mut stmt| {
            stmt.query_map([], |row| row.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()
        })
        .expect("run integrity_check")
        .into_iter()
        .filter(|verdict| verdict != "ok")
        .map(|verdict| format!("integrity: {verdict}"))
        .collect();
    let violations: Vec<String> = conn
        .prepare("SELECT * FROM pragma_foreign_key_check")
        .and_then(|mut stmt| {
            stmt.query_map([], |row| {
                Ok(format!(
                    "foreign key: {} row {:?} names a missing {} ({})",
                    row.get::<_, String>(0)?,
                    row.get::<_, Option<i64>>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, i64>(3)?
                ))
            })?
            .collect::<Result<Vec<_>, _>>()
        })
        .expect("run foreign_key_check");
    faults.extend(violations);
    faults
}

/// The ways a second open of an already upgraded file was not a no-op: a
/// version or schema it changed, a row it changed, a pre-upgrade copy it took.
pub fn second_open_changes(
    upgraded: &Upgraded,
    canonical: fn(&Connection) -> String,
) -> Vec<String> {
    let dir = TempDir::new().expect("tempdir");
    let path = upgraded.copy_after_into(dir.path());
    let was = upgraded.after_rows();
    let (was_version, was_schema) = {
        let conn = open_read_only(&upgraded.after);
        (user_version(&conn), canonical(&conn))
    };

    drop(PersistentEngine::new(path.to_str().expect("utf-8 path")).expect("open again"));

    let conn = Connection::open(&path).expect("read the reopened library");
    let mut changes = Vec::new();
    if user_version(&conn) != was_version {
        changes.push(format!(
            "user_version {was_version} became {}",
            user_version(&conn)
        ));
    }
    if canonical(&conn) != was_schema {
        changes.push("the schema changed".to_string());
    }
    let reopened = snapshot(&conn);
    for (name, table) in was {
        let Some(now) = reopened.get(name) else {
            changes.push(format!("{name}: the table is gone"));
            continue;
        };
        let kept = |table: &Table| -> Vec<Vec<String>> {
            table
                .rows
                .iter()
                .filter(|row| !rewritten_on_every_open(name, table, row))
                .cloned()
                .collect()
        };
        let (was_rows, now_rows) = (kept(table), kept(now));
        if table.columns != now.columns || was_rows != now_rows {
            let gone: Vec<&Vec<String>> =
                was_rows.iter().filter(|r| !now_rows.contains(r)).collect();
            let came: Vec<&Vec<String>> =
                now_rows.iter().filter(|r| !was_rows.contains(r)).collect();
            changes.push(format!(
                "{name}: {} rows became {}, gone {:?}, came {:?}",
                was_rows.len(),
                now_rows.len(),
                gone.iter().take(3).collect::<Vec<_>>(),
                came.iter().take(3).collect::<Vec<_>>()
            ));
        }
    }
    for name in reopened.keys().filter(|n| !was.contains_key(*n)) {
        changes.push(format!("{name}: a table the upgrade did not leave"));
    }
    for entry in std::fs::read_dir(dir.path()).expect("read the copy's directory") {
        let file = entry.expect("a directory entry").file_name();
        if file.to_string_lossy().starts_with("routes.db.pre-upgrade-") {
            changes.push(format!("a pre-upgrade copy was taken: {file:?}"));
        }
    }
    changes
}

/// Whether `row` of `table` is one the ledger says any open may rewrite.
fn rewritten_on_every_open(name: &str, table: &Table, row: &[String]) -> bool {
    EVERY_OPEN.iter().any(|change| {
        change.table == name
            && matches!(change.kind, Kind::RowsRewritten { column, value }
                if table.cell(row, column).and_then(text) == Some(value))
    })
}
