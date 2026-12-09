//! Libraries as an earlier build left them, made by applying the migration
//! list up to a schema, so a later migration never has to be undone by hand.

use super::super::PersistentEngine;
use super::super::schema_info;
use rusqlite::Connection;
use rusqlite_migration::{M, Migrations};
use std::collections::BTreeSet;
use std::path::Path;

/// Creates the database file at `path` as a build at `schema` left it: the
/// first `schema` migrations applied, both version records stamped, and none of
/// the post-migration hooks run.
pub(crate) fn create_at_schema(path: &Path, schema: usize) -> Connection {
    let scripts = PersistentEngine::migration_scripts();
    assert!(schema <= scripts.len(), "schema {schema} is not yet built");
    let mut conn = Connection::open(path).unwrap();
    Migrations::new(scripts[..schema].iter().copied().map(M::up).collect())
        .to_latest(&mut conn)
        .unwrap();
    conn.execute(
        "CREATE TABLE IF NOT EXISTS schema_info (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
        [],
    )
    .unwrap();
    schema_info::set(&conn, "schema_version", &schema.to_string()).unwrap();
    conn
}

fn columns(conn: &Connection, schema: &str, table: &str) -> Vec<String> {
    conn.prepare(&format!("PRAGMA {schema}.table_info(\"{table}\")"))
        .unwrap()
        .query_map([], |row| row.get::<_, String>(1))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

/// Copies into `old` every row a current library at `current` holds, table by
/// table and column by column over what both schemas share, so a library
/// written through the engine's own writers can stand as the earlier build's
/// rows. A column the older schema lacks is dropped; one the current schema
/// lacks is left to its default.
pub(crate) fn carry_rows_from(old: &Connection, current: &Path) {
    old.execute("ATTACH DATABASE ?1 AS current", [current.to_str().unwrap()])
        .unwrap();
    old.pragma_update(None, "foreign_keys", false).unwrap();
    let tables: Vec<String> = old
        .prepare(
            "SELECT name FROM main.sqlite_master
             WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'schema_info'",
        )
        .unwrap()
        .query_map([], |row| row.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    for table in tables {
        let there: BTreeSet<String> = columns(old, "current", &table).into_iter().collect();
        let shared: Vec<String> = columns(old, "main", &table)
            .into_iter()
            .filter(|column| there.contains(column))
            .map(|column| format!("\"{column}\""))
            .collect();
        if shared.is_empty() {
            continue;
        }
        let list = shared.join(", ");
        old.execute(
            &format!(
                "INSERT OR IGNORE INTO main.\"{table}\" ({list})
                 SELECT {list} FROM current.\"{table}\""
            ),
            [],
        )
        .unwrap();
    }
    old.execute("DETACH DATABASE current", []).unwrap();
}
