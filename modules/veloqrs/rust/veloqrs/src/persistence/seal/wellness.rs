//! The wellness object: every row of the library's wellness scope, sealed as
//! one object per library under the data key alone.
//!
//! Which rows travel is read from the scope declaration (`tables.rs`), never
//! listed here: every table and part of a table the declaration puts in
//! [`BackupScope::Wellness`]. The object is named by key id, as the manifest
//! is (`pack::wellness_name`), and a run seals it again only when the rows it
//! would hold, or the key they are sealed under, are not what the last run
//! recorded, so a run on an unchanged library stages nothing.
//!
//! The plaintext is JSON:
//!
//! ```text
//! {"format": 1, "tables": [{"name", "columns": [...], "rows": [[cell, ...], ...]}]}
//! ```
//!
//! A cell is typed as SQLite stored it (`table_rows`), so a float, a NULL and
//! an empty string come back as they were, bit for bit.
//!
//! A restore writes each row back, replacing a row of the same key and leaving
//! one already identical alone. It never deletes. The source rows are placed
//! and the days they hold are resolved by the caller once the rides are back,
//! so a later sync still overwrites a mirrored day with the server's.

use std::path::{Path, PathBuf};

use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use super::layout::KEY_ID_LEN;
use super::pack::{PackError, read_limited, require_kind, seal_bare, wellness_name};
use super::pack_run::{StagedObject, stage};
pub use super::table_rows::{Cell, TableRows};
use super::table_rows::{Held, place_rows, rows_of};
use super::{Dek, Kind, Randomness, Sealing, open_with_dek};
use crate::persistence::export::held_read;
use crate::persistence::sql::table_exists;
use crate::persistence::suspension;
use crate::persistence::tables::{BackupScope, scope_rows_of};
use crate::remote::digest::Sha256Stream;

/// The version of the wellness listing this build writes.
pub const WELLNESS_FORMAT_VERSION: u16 = 1;

/// The largest inflated listing a reader accepts, far above any athlete's
/// years of days.
const PAYLOAD_LIMIT: u64 = 256 * 1024 * 1024;

/// The setting the last run's object is recorded under: its key id, the digest
/// of what it holds, when it was staged and when a destination last took it.
pub const WELLNESS_STATE_KEY: &str = "__wellness_object";

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct WellnessFile {
    format: u16,
    tables: Vec<TableRows>,
}

fn sql(e: rusqlite::Error) -> String {
    e.to_string()
}

/// Every row of the wellness scope, table by table in the order of the
/// declaration, each table's rows in the order of their columns. A table that
/// holds none is left out.
///
/// # Errors
///
/// Fails when a table cannot be read.
pub fn wellness_rows(conn: &Connection) -> Result<Vec<TableRows>, String> {
    rows_of(conn, &scope_rows_of(BackupScope::Wellness))
}

/// Whether the wellness object would hold a row: a table or part of a table the
/// wellness scope declares has one. Read on every backup screen read, so it
/// stops at the first row and reads no values.
///
/// # Errors
///
/// Fails when a table cannot be read.
pub fn wellness_held(conn: &Connection) -> Result<bool, String> {
    for (table, condition, _) in scope_rows_of(BackupScope::Wellness) {
        if !table_exists(conn, table).map_err(sql)? {
            continue;
        }
        let held: bool = conn
            .query_row(
                &format!("SELECT EXISTS(SELECT 1 FROM {table} WHERE {condition})"),
                [],
                |row| row.get(0),
            )
            .map_err(sql)?;
        if held {
            return Ok(true);
        }
    }
    Ok(false)
}

fn listing(tables: &[TableRows]) -> Result<Vec<u8>, PackError> {
    serde_json::to_vec(&WellnessFile {
        format: WELLNESS_FORMAT_VERSION,
        tables: tables.to_vec(),
    })
    .map_err(|e| PackError::Invalid(e.to_string()))
}

/// Seal the wellness rows.
///
/// # Errors
///
/// Fails when sealing does.
pub fn write_wellness(
    tables: &[TableRows],
    sealing: &Sealing,
    rng: &mut dyn Randomness,
) -> Result<Vec<u8>, PackError> {
    seal_bare(&listing(tables)?, Kind::Wellness, sealing, rng)
}

/// Open a wellness object under the data key.
///
/// # Errors
///
/// Fails when the bytes are not a wellness object this build can read, the
/// key does not authenticate it, or a table's rows do not match its columns.
pub fn read_wellness(bytes: &[u8], dek: &Dek) -> Result<Vec<TableRows>, PackError> {
    require_kind(bytes, Kind::Wellness)?;
    let opened = open_with_dek(bytes, dek.clone())?;
    let json = read_limited(
        opened.plaintext.as_slice(),
        PAYLOAD_LIMIT,
        "the wellness rows",
    )?;
    let file: WellnessFile = serde_json::from_slice(&json)
        .map_err(|e| PackError::Invalid(format!("the wellness rows: {e}")))?;
    if file.format != WELLNESS_FORMAT_VERSION {
        return Err(PackError::Invalid(format!(
            "wellness format {} is not supported",
            file.format
        )));
    }
    for table in &file.tables {
        if table
            .rows
            .iter()
            .any(|row| row.len() != table.columns.len())
        {
            return Err(PackError::Invalid(format!(
                "a row of {} does not match its columns",
                table.name
            )));
        }
    }
    Ok(file.tables)
}

/// Write `tables` back, each row replacing a row of the same key unless the
/// library's own row carries a later stamp, a row already held as it is left
/// alone. Only the tables and rows the wellness scope
/// declares are written, and only the columns this build's table has. Returns
/// the rows written.
///
/// # Errors
///
/// Fails, having written nothing, when a table cannot be written or a value
/// cannot be read.
pub fn place_wellness(conn: &Connection, tables: &[TableRows]) -> Result<u32, String> {
    place_rows(
        conn,
        tables,
        &scope_rows_of(BackupScope::Wellness),
        Held::Newer,
        None,
    )
}

/// Open the wellness object `bytes` with the data key and write its rows back
/// through [`place_wellness`]. The caller resolves the days once the rides
/// are back.
///
/// # Errors
///
/// Fails, having written nothing, when the object does not open or a row
/// cannot be written.
pub fn restore_wellness(conn: &Connection, bytes: &[u8], dek: &Dek) -> Result<u32, String> {
    let tables = read_wellness(bytes, dek).map_err(|e| e.to_string())?;
    place_wellness(conn, &tables)
}

/// Resolve every wellness day from the source rows a restore placed.
///
/// # Errors
///
/// Fails when a day cannot be written.
pub fn resolve_restored(conn: &Connection) -> Result<(), String> {
    crate::persistence::wellness_store::resolve_all(conn)
        .map(|_| ())
        .map_err(sql)
}

/// What a wellness run staged.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[uniffi(name = "FfiWellnessRun")]
#[serde(rename_all = "camelCase")]
pub struct WellnessRun {
    /// The object written this run, none when the scope is not chosen or the
    /// rows are what the last run sealed under this key.
    pub staged: Vec<StagedObject>,
    /// The object an earlier run staged under another key, which this one
    /// replaces.
    pub removed: Vec<String>,
    /// Rows the object holds.
    pub rows: u32,
}

/// What the last run sealed, as the state setting holds it.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct State {
    key_id: String,
    digest: String,
    staged_at: i64,
    carried_at: Option<i64>,
    /// Every destination the carry reached took the object staged at
    /// `staged_at`. A state saved before the mark reads as not taken.
    #[serde(default)]
    carried: bool,
    /// The target each destination took the object at, by destination id.
    #[serde(default)]
    taken: std::collections::BTreeMap<String, String>,
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn key_id_of(text: &str) -> Option<[u8; KEY_ID_LEN]> {
    if text.len() != KEY_ID_LEN * 2 {
        return None;
    }
    let mut out = [0u8; KEY_ID_LEN];
    for (i, byte) in out.iter_mut().enumerate() {
        *byte = u8::from_str_radix(text.get(i * 2..i * 2 + 2)?, 16).ok()?;
    }
    Some(out)
}

fn read_state(conn: &Connection) -> Result<Option<State>, String> {
    let raw = crate::persistence::settings::setting_from(conn, WELLNESS_STATE_KEY).map_err(sql)?;
    // A state this build cannot read is no state: the object is sealed again.
    Ok(raw.and_then(|raw| serde_json::from_str(&raw).ok()))
}

fn save_state(conn: &Connection, state: &State) -> Result<(), String> {
    let _write = suspension::begin_write()
        .ok_or_else(|| "The backup was refused while the engine is suspended".to_string())?;
    let value = serde_json::to_string(state).map_err(|e| e.to_string())?;
    crate::persistence::settings::set_settings_on(conn, &[(WELLNESS_STATE_KEY.to_string(), value)])
        .map(|_| ())
        .map_err(sql)
}

fn now_seconds() -> i64 {
    crate::persistence::streams::wall_now_seconds()
}

fn stage_wellness(
    conn: &Connection,
    staging: &Path,
    sealing: &Sealing,
    rng: &mut dyn Randomness,
    stop: &dyn Fn() -> Option<String>,
    written: &mut Option<PathBuf>,
) -> Result<WellnessRun, String> {
    if let Some(why) = stop() {
        return Err(why);
    }
    let tables = held_read(|| wellness_rows(conn))?;
    let rows = tables.iter().map(|table| table.rows.len()).sum::<usize>();
    let rows = u32::try_from(rows).unwrap_or(u32::MAX);
    let plaintext = listing(&tables).map_err(|e| e.to_string())?;
    let mut digest = Sha256Stream::new();
    digest.update(&plaintext);
    let digest = hex(&digest.finish());
    let key_id = hex(&sealing.key_id);
    let previous = held_read(|| read_state(conn))?;
    let name = wellness_name(&sealing.key_id);
    // An object no reached destination took and no carrier owes was staged by
    // a run the app did not live to carry, so it is sealed again.
    let owed = held_read(|| super::pack_run::owed_objects(conn))?;
    if previous.as_ref().is_some_and(|state| {
        state.key_id == key_id
            && state.digest == digest
            && (state.carried || owed.contains(&name))
            && !(state.carried
                && !owed.contains(&name)
                && held_read(|| super::pack_run::some_destination_lacks(conn, &state.taken))
                    .unwrap_or(true))
    }) {
        return Ok(WellnessRun {
            staged: Vec::new(),
            removed: Vec::new(),
            rows,
        });
    }
    if let Some(why) = stop() {
        return Err(why);
    }
    let object = seal_bare(&plaintext, Kind::Wellness, sealing, rng).map_err(|e| e.to_string())?;
    *written = Some(stage(staging, &name, &object, sealing)?);
    let same_key = previous.as_ref().filter(|state| state.key_id == key_id);
    save_state(
        conn,
        &State {
            key_id: key_id.clone(),
            digest: digest.clone(),
            staged_at: now_seconds(),
            carried_at: same_key.and_then(|state| state.carried_at),
            carried: false,
            // A destination that took the same object keeps what it took.
            taken: previous
                .as_ref()
                .filter(|state| state.key_id == key_id && state.digest == digest)
                .map(|state| state.taken.clone())
                .unwrap_or_default(),
        },
    )?;
    let removed = previous
        .filter(|state| state.key_id != key_id)
        .and_then(|state| key_id_of(&state.key_id))
        .map(|old| vec![wellness_name(&old)])
        .unwrap_or_default();
    Ok(WellnessRun {
        staged: vec![StagedObject {
            name,
            bytes: object.len() as f64,
            only_for: Vec::new(),
        }],
        removed,
        rows,
    })
}

/// Seal the library's wellness rows into `staging` when `chosen`, the athlete's
/// choice of the wellness scope, holds. The object is staged only when its rows
/// or key changed since the last run, or when no destination took the last one
/// and no carrier is owed it.
///
/// `stop` is asked before the rows are read and before the object is sealed,
/// and answers why the run must end. A run that ends early or fails stages
/// nothing and leaves the saved state as it was.
///
/// # Errors
///
/// Fails when the library cannot be read, the object cannot be sealed or
/// written, or `stop` gives a reason.
pub fn run_wellness_backup(
    conn: &Connection,
    staging: &Path,
    sealing: &Sealing,
    chosen: bool,
    rng: &mut dyn Randomness,
    stop: &dyn Fn() -> Option<String>,
) -> Result<WellnessRun, String> {
    if !chosen {
        return Ok(WellnessRun {
            staged: Vec::new(),
            removed: Vec::new(),
            rows: 0,
        });
    }
    let mut written = None;
    let outcome = stage_wellness(conn, staging, sealing, rng, stop, &mut written);
    if outcome.is_err()
        && let Some(path) = written
    {
        let _ = std::fs::remove_file(path);
    }
    outcome
}

/// [`run_wellness_backup`] on a connection it opens to the library at
/// `db_path`, sealing with the operating system's randomness.
///
/// # Errors
///
/// As [`run_wellness_backup`], and when the library cannot be opened.
pub fn run_wellness_backup_at(
    db_path: &str,
    staging: &Path,
    sealing: &Sealing,
    chosen: bool,
    stop: &dyn Fn() -> Option<String>,
) -> Result<WellnessRun, String> {
    let conn = super::pack_run::open_run_connection(db_path)?;
    run_wellness_backup(&conn, staging, sealing, chosen, &mut super::OsRandom, stop)
}

/// Record that a destination took the staged wellness object `name`: when
/// `took` is not empty and no destination in `missed`, the others the run
/// reached, still lacks it. A name that is not the object the last run staged
/// marks nothing.
///
/// # Errors
///
/// Fails when the state cannot be read or written.
pub fn mark_wellness_carried(
    conn: &Connection,
    name: &str,
    took: &[String],
    missed: &[String],
) -> Result<(), String> {
    if took.is_empty() {
        return Ok(());
    }
    let Some(mut state) = read_state(conn)? else {
        return Ok(());
    };
    let Some(key_id) = key_id_of(&state.key_id) else {
        return Ok(());
    };
    if wellness_name(&key_id) != name {
        return Ok(());
    }
    super::pack_run::note_taken(conn, took, &mut state.taken)?;
    if missed.is_empty() {
        state.carried_at = Some(now_seconds());
        state.carried = true;
    }
    save_state(conn, &state)
}

/// When a destination last took the wellness object, in Unix seconds, or
/// `None` while none holds one.
///
/// # Errors
///
/// Fails when the state cannot be read.
pub fn wellness_carried_at(conn: &Connection) -> Result<Option<i64>, String> {
    Ok(read_state(conn)?.and_then(|state| state.carried_at))
}

#[cfg(test)]
#[path = "wellness_tests.rs"]
mod tests;
