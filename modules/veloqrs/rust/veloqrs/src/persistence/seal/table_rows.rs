//! Rows of declared tables carried whole, each value typed as SQLite stored
//! it, read from the library and placed back.
//!
//! The wellness object and the activity object carry their mirror rows this
//! way, and a decrypted export's table files are read into it. A cell is
//! `null`, `{"integer": n}`, `{"real": "<16 hex digits>"}` (the IEEE 754
//! binary64 bits, most significant first), `{"text": "..."}` or
//! `{"blob": "<standard base64>"}`, so a float, a NULL and an empty string
//! come back as they were, bit for bit.
//!
//! Which tables and rows travel is never listed here: the caller passes the
//! declaration it read from `tables.rs`, and a placement writes only the rows
//! that declaration names, so a row for any other table is never written.

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use rusqlite::Connection;
use rusqlite::types::{Value as SqlValue, ValueRef};
use serde::{Deserialize, Serialize};

use crate::persistence::sql::{column_names, table_exists};
use crate::persistence::suspension;
use crate::persistence::tables::{BackupScope, scope_rows_of};

/// One stored value, typed as SQLite stored it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase", deny_unknown_fields)]
pub enum Cell {
    Integer(i64),
    /// The binary64 bits as 16 lowercase hex digits.
    Real(String),
    Text(String),
    /// Standard base64 with padding.
    Blob(String),
}

/// The rows one table gives an object.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TableRows {
    pub name: String,
    pub columns: Vec<String>,
    pub rows: Vec<Vec<Option<Cell>>>,
}

/// One table a set carries: its name, the SQL condition naming its rows and,
/// for a table divided by column, the columns carried, as [`scope_rows_of`]
/// answers them.
pub(crate) type DeclaredTable = (&'static str, String, Option<Vec<&'static str>>);

/// The rows a set of tables carries.
pub(crate) type Declared = [DeclaredTable];

/// What a placement does with a row the library already holds under the same
/// key.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Held {
    /// The carried row replaces it.
    Replaced,
    /// The library's own row stands.
    Kept,
}

fn sql(e: rusqlite::Error) -> String {
    e.to_string()
}

fn cell_of(value: ValueRef<'_>) -> Option<Cell> {
    match value {
        ValueRef::Null => None,
        ValueRef::Integer(n) => Some(Cell::Integer(n)),
        ValueRef::Real(n) => Some(Cell::Real(format!("{:016x}", n.to_bits()))),
        ValueRef::Text(bytes) => Some(Cell::Text(String::from_utf8_lossy(bytes).into_owned())),
        ValueRef::Blob(bytes) => Some(Cell::Blob(STANDARD.encode(bytes))),
    }
}

fn value_of(cell: Option<&Cell>) -> Result<SqlValue, String> {
    Ok(match cell {
        None => SqlValue::Null,
        Some(Cell::Integer(n)) => SqlValue::Integer(*n),
        Some(Cell::Real(bits)) => SqlValue::Real(f64::from_bits(
            u64::from_str_radix(bits, 16)
                .ok()
                .filter(|_| bits.len() == 16)
                .ok_or_else(|| format!("{bits} is not the bits of a real"))?,
        )),
        Some(Cell::Text(text)) => SqlValue::Text(text.clone()),
        Some(Cell::Blob(text)) => SqlValue::Blob(
            STANDARD
                .decode(text.as_bytes())
                .map_err(|_| "a blob is not standard base64".to_string())?,
        ),
    })
}

/// Every row `declared` names, table by table in its order, each table's rows
/// in the order of their columns. A table that holds none is left out.
///
/// # Errors
///
/// Fails when a table cannot be read.
pub(crate) fn rows_of(conn: &Connection, declared: &Declared) -> Result<Vec<TableRows>, String> {
    let mut out = Vec::new();
    for (table, condition, columns) in declared {
        if !table_exists(conn, table).map_err(sql)? {
            continue;
        }
        let columns = match columns {
            Some(columns) => columns.iter().map(|c| (*c).to_string()).collect(),
            None => column_names(conn, table).map_err(sql)?,
        };
        let order: Vec<String> = (1..=columns.len()).map(|n| n.to_string()).collect();
        let mut statement = conn
            .prepare(&format!(
                "SELECT {} FROM {table} WHERE {condition} ORDER BY {}",
                columns.join(", "),
                order.join(", ")
            ))
            .map_err(sql)?;
        let mut rows = statement.query([]).map_err(sql)?;
        let mut listed = Vec::new();
        while let Some(row) = rows.next().map_err(sql)? {
            listed.push(
                (0..columns.len())
                    .map(|i| row.get_ref(i).map(cell_of))
                    .collect::<rusqlite::Result<Vec<_>>>()
                    .map_err(sql)?,
            );
        }
        if listed.is_empty() {
            continue;
        }
        out.push(TableRows {
            name: (*table).to_string(),
            columns,
            rows: listed,
        });
    }
    Ok(out)
}

/// Write `tables` back. Only the tables and rows `declared` names are written,
/// and only the columns this build's table has. A row the library holds under
/// the same key is replaced or kept as `held` says, and one already held as it
/// is is left alone either way. It never deletes. Returns the rows written.
///
/// # Errors
///
/// Fails, having written nothing, when a table cannot be written or a value
/// cannot be read.
pub(crate) fn place_rows(
    conn: &Connection,
    tables: &[TableRows],
    declared: &Declared,
    held: Held,
) -> Result<u32, String> {
    let _write = suspension::begin_write()
        .ok_or_else(|| "The restore was refused while the engine is suspended".to_string())?;
    let transaction = crate::persistence::WriteTxn::begin(conn).map_err(sql)?;
    let mut written = 0u32;
    for table in tables {
        let conditions: Vec<&str> = declared
            .iter()
            .filter(|(name, _, _)| *name == table.name)
            .map(|(_, condition, _)| condition.as_str())
            .collect();
        if conditions.is_empty() || !table_exists(&transaction, &table.name).map_err(sql)? {
            continue;
        }
        let present = column_names(&transaction, &table.name).map_err(sql)?;
        let kept: Vec<usize> = (0..table.columns.len())
            .filter(|&i| present.contains(&table.columns[i]))
            .collect();
        if kept.is_empty() {
            continue;
        }
        let names: Vec<&str> = kept.iter().map(|&i| table.columns[i].as_str()).collect();
        let marks: Vec<String> = (1..=names.len()).map(|n| format!("?{n}")).collect();
        let same: Vec<String> = names
            .iter()
            .zip(&marks)
            .map(|(name, mark)| format!("{name} IS {mark}"))
            .collect();
        let row_of = format!(
            "WITH r({}) AS (VALUES ({})) SELECT EXISTS (SELECT 1 FROM r WHERE {})",
            names.join(", "),
            marks.join(", "),
            conditions
                .iter()
                .map(|c| format!("({c})"))
                .collect::<Vec<_>>()
                .join(" OR ")
        );
        let mut in_scope = transaction.prepare(&row_of).map_err(sql)?;
        let mut held_as_is = transaction
            .prepare(&format!(
                "SELECT EXISTS (SELECT 1 FROM {} WHERE {})",
                table.name,
                same.join(" AND ")
            ))
            .map_err(sql)?;
        let verb = match held {
            Held::Replaced => "INSERT OR REPLACE",
            Held::Kept => "INSERT OR IGNORE",
        };
        let mut write = transaction
            .prepare(&format!(
                "{verb} INTO {} ({}) VALUES ({})",
                table.name,
                names.join(", "),
                marks.join(", ")
            ))
            .map_err(sql)?;
        for row in &table.rows {
            let values = kept
                .iter()
                .map(|&i| value_of(row.get(i).and_then(Option::as_ref)))
                .collect::<Result<Vec<_>, _>>()?;
            if !in_scope
                .query_row(rusqlite::params_from_iter(values.iter()), |r| {
                    r.get::<_, bool>(0)
                })
                .map_err(sql)?
            {
                continue;
            }
            if held_as_is
                .query_row(rusqlite::params_from_iter(values.iter()), |r| {
                    r.get::<_, bool>(0)
                })
                .map_err(sql)?
            {
                continue;
            }
            let changed = write
                .execute(rusqlite::params_from_iter(values.iter()))
                .map_err(sql)?;
            written += u32::from(changed > 0);
        }
    }
    transaction.commit().map_err(sql)?;
    Ok(written)
}

/// The library-wide mirror tables of the activity scope: every table the
/// declaration calls mirror and puts whole in [`BackupScope::Activity`] whose
/// rows no ride owns, the ones a decrypted export writes as table files. The
/// planned workouts, the curves, the pace model and the census are among them.
///
/// # Errors
///
/// Fails when the library's tables cannot be read.
pub(crate) fn library_activity_tables(conn: &Connection) -> Result<Vec<DeclaredTable>, String> {
    let library = crate::persistence::library::export::library_tables(conn)?;
    Ok(scope_rows_of(BackupScope::Activity)
        .into_iter()
        .filter(|(table, _, columns)| columns.is_none() && library.contains(table))
        .collect())
}

/// The rows of the library-wide mirror tables of the activity scope.
///
/// # Errors
///
/// Fails when a table cannot be read.
pub(crate) fn library_rows(conn: &Connection) -> Result<Vec<TableRows>, String> {
    rows_of(conn, &library_activity_tables(conn)?)
}

/// Place carried rows of the library-wide mirror tables of the activity scope,
/// keeping every row the library already holds under the same key: its own
/// copy is newer than a backup's, and a later sync overwrites a mirrored row
/// with the server's either way. A row of any other table is not written.
///
/// # Errors
///
/// Fails, having written nothing, when a row cannot be written.
pub(crate) fn place_library_rows(conn: &Connection, tables: &[TableRows]) -> Result<u32, String> {
    if tables.is_empty() {
        return Ok(0);
    }
    place_rows(conn, tables, &library_activity_tables(conn)?, Held::Kept)
}
