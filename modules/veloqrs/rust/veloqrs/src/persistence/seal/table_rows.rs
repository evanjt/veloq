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

use crate::persistence::calendar_store::TABLE as CALENDAR_EVENTS;
use crate::persistence::sql::{column_names, table_exists};
use crate::persistence::suspension;
use crate::persistence::tables::{BackupScope, scope_rows_of};

/// The tables a placement settles by the stamp each row carries: the stamp
/// column, and the columns that name the row. A carried row older than the one
/// the library holds under the same key is left out, so a restore never puts an
/// earlier reading over a later one.
const STAMPED: &[(&str, &str, &[&str])] = &[
    ("wellness_intervals", "updated_at", &["date"]),
    ("wellness_upstream", "updated_at", &["date", "source"]),
    ("athlete_profile", "updated_at", &["id"]),
    (
        "athlete_thresholds",
        "set_at",
        &["sport_key", "field", "effective_from"],
    ),
];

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
    /// The carried row replaces it unless the library's own carries a later
    /// stamp, in which case the library's stands. A table with no stamp the
    /// rule knows is replaced outright.
    Newer,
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
    account: Option<&str>,
) -> Result<u32, String> {
    let _write = suspension::begin_write()
        .ok_or_else(|| "The restore was refused while the engine is suspended".to_string())?;
    let transaction = crate::persistence::WriteTxn::begin(conn).map_err(sql)?;
    let mut written = 0u32;
    let mut events_placed = Vec::new();
    for table in tables {
        let conditions: Vec<&str> = declared
            .iter()
            .filter(|(name, _, _)| *name == table.name)
            .map(|(_, condition, _)| condition.as_str())
            .collect();
        if conditions.is_empty() || !table_exists(&transaction, &table.name).map_err(sql)? {
            continue;
        }
        if held == Held::Newer && table.name == "profile_values" {
            written += place_profile_values(&transaction, table)?;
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
            Held::Newer => "INSERT OR REPLACE",
            Held::Kept => "INSERT OR IGNORE",
        };
        // The statement that asks whether the library holds a later row under the key, and
        // where its values sit in a carried row.
        let stamped = if held == Held::Newer {
            STAMPED
                .iter()
                .find(|(name, _, _)| *name == table.name)
                .and_then(|(_, stamp, keys)| {
                    let at = |column: &str| names.iter().position(|n| *n == column);
                    let positions: Vec<usize> =
                        keys.iter().map(|key| at(*key)).collect::<Option<_>>()?;
                    let stamp_at = at(*stamp)?;
                    let tests: Vec<String> = keys
                        .iter()
                        .enumerate()
                        .map(|(n, key)| format!("{key} IS ?{}", n + 1))
                        .collect();
                    let sql = format!(
                        "SELECT EXISTS (SELECT 1 FROM {} WHERE {} AND {stamp} > ?{})",
                        table.name,
                        tests.join(" AND "),
                        keys.len() + 1
                    );
                    Some((sql, positions, stamp_at))
                })
        } else {
            None
        };
        let mut later_held = stamped
            .as_ref()
            .map(|(sql_text, _, _)| transaction.prepare(sql_text).map_err(sql))
            .transpose()?;
        // A received event's typed columns are read from its body, so a row
        // carried with fewer columns than this build's table answers its day.
        let event_id_at = (table.name == CALENDAR_EVENTS)
            .then(|| names.iter().position(|n| *n == "event_id"))
            .flatten();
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
            if let (Some(statement), Some((_, positions, stamp_at))) =
                (later_held.as_mut(), stamped.as_ref())
            {
                let probe: Vec<&SqlValue> = positions
                    .iter()
                    .chain(std::iter::once(stamp_at))
                    .map(|&at| &values[at])
                    .collect();
                if statement
                    .query_row(rusqlite::params_from_iter(probe), |r| r.get::<_, bool>(0))
                    .map_err(sql)?
                {
                    continue;
                }
            }
            let changed = write
                .execute(rusqlite::params_from_iter(values.iter()))
                .map_err(sql)?;
            written += u32::from(changed > 0);
            if changed > 0
                && let Some(SqlValue::Text(id)) = event_id_at.map(|at| &values[at])
            {
                events_placed.push(id.clone());
            }
        }
    }
    crate::persistence::calendar_store::fill_placed(&transaction, &events_placed, account)
        .map_err(sql)?;
    transaction.commit().map_err(sql)?;
    Ok(written)
}

/// Place the rows of `profile_values` a wellness object carries, each through
/// the rule a record restore uses, so a value the library saw later stays and
/// a source or field this build does not know is dropped.
fn place_profile_values(conn: &Connection, table: &TableRows) -> Result<u32, String> {
    let at = |column: &str| table.columns.iter().position(|c| c == column);
    let (Some(source), Some(field), Some(value)) = (at("source"), at("field"), at("value")) else {
        return Ok(0);
    };
    let seen_at = at("seen_at");
    let today = chrono::Utc::now().date_naive();
    let text = |row: &[Option<Cell>], at: usize| match row.get(at) {
        Some(Some(Cell::Text(text))) => Some(text.clone()),
        _ => None,
    };
    let mut written = 0u32;
    for row in &table.rows {
        let (Some(source), Some(field), Some(value)) =
            (text(row, source), text(row, field), text(row, value))
        else {
            continue;
        };
        let seen = match seen_at.and_then(|at| row.get(at)) {
            Some(Some(Cell::Integer(n))) => *n,
            _ => 0,
        };
        if crate::persistence::profile::place(conn, &source, &field, &value, seen, today)
            .map_err(sql)?
        {
            written += 1;
        }
    }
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
pub(crate) fn place_library_rows(
    conn: &Connection,
    tables: &[TableRows],
    account: Option<&str>,
) -> Result<u32, String> {
    if tables.is_empty() {
        return Ok(0);
    }
    place_rows(
        conn,
        tables,
        &library_activity_tables(conn)?,
        Held::Kept,
        account,
    )
}
