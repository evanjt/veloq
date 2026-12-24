//! The activity object: the rows of the activity scope among the tables a
//! record names, and the library-wide mirror tables of that scope, sealed as
//! one object per library under the data key alone.
//!
//! The record every run writes holds the metadata scope only, and on iOS it is
//! the one object that may reach the platform's cloud. What was measured
//! during an activity and exists on no server (the recorded strength sessions,
//! their sets and their heart rate) travels here instead, beside the packs,
//! so it goes only where the rides go. So do the mirror rows no ride owns (the
//! planned workouts, the curves, the pace model and the census), so a library
//! restored offline has them. Which rows travel is read from the scope
//! declaration (`tables.rs`), by `record_backup::collect_activity_payload` and
//! `table_rows::library_rows`.
//!
//! The plaintext is the record zip a record backup seals, so a restore places
//! the record rows through the record restore, after the record, and the
//! mirror rows the payload's `library_rows` holds once those are placed,
//! keeping any row the library already holds. The object is named
//! by key id (`pack::activity_name`) and listed in the manifest. A run seals it
//! again when the rows it would hold, or the key, are not what the last run
//! recorded, or when no destination took the last one and no carrier is owed
//! it, and seals none for a library that holds no such row.

use std::collections::BTreeSet;
use std::io::Cursor;
use std::path::{Path, PathBuf};

use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use super::layout::KEY_ID_LEN;
use super::pack::{ManifestObject, PackError, activity_name, require_kind, seal_bare};
use super::pack_run::{StagedObject, stage};
use super::table_rows::library_rows;
use super::{Dek, Kind, Randomness, Sealing, open_with_dek};
use crate::persistence::export::held_read;
use crate::persistence::record_backup::{
    RecordPayload, collect_activity_payload, garmin_source_rows, read_record_archive,
    record_zip_bytes,
};
use crate::persistence::suspension;
use crate::remote::digest::Sha256Stream;

/// The setting the last run's object is recorded under: its key id, the digest
/// of the rows it holds and its length.
pub const ACTIVITY_STATE_KEY: &str = "__activity_object";

/// The activity rows of the library, with its library-wide mirror rows of the
/// activity scope, or `None` when it holds none.
///
/// # Errors
///
/// Fails when the library cannot be read.
pub(crate) fn activity_rows(conn: &Connection) -> Result<Option<RecordPayload>, String> {
    let mut payload = collect_activity_payload(conn)?;
    payload.library_rows = library_rows(conn)?;
    if payload.entries.is_empty() && payload.library_rows.is_empty() {
        return Ok(None);
    }
    payload.entries.extend(garmin_source_rows(conn)?);
    Ok(Some(payload))
}

/// Seal the activity rows.
///
/// # Errors
///
/// Fails when the rows cannot be written or sealed.
pub(crate) fn write_activity(
    payload: &RecordPayload,
    sealing: &Sealing,
    rng: &mut dyn Randomness,
) -> Result<Vec<u8>, String> {
    seal_bare(&record_zip_bytes(payload)?, Kind::Activity, sealing, rng).map_err(|e| e.to_string())
}

/// Open an activity object under the data key.
///
/// # Errors
///
/// Fails when the bytes are not an activity object, the key does not
/// authenticate them, or the rows inside are not a record this build reads.
pub(crate) fn read_activity(bytes: &[u8], dek: &Dek) -> Result<RecordPayload, String> {
    require_kind(bytes, Kind::Activity).map_err(|e| e.to_string())?;
    let opened = open_with_dek(bytes, dek.clone()).map_err(|e| PackError::from(e).to_string())?;
    let archive = zip::ZipArchive::new(Cursor::new(opened.plaintext)).map_err(|e| e.to_string())?;
    read_record_archive(archive, true)
}

/// What the last run sealed, as the state setting holds it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct State {
    key_id: String,
    digest: String,
    bytes: u64,
    /// Every destination the carry reached took this object. A state saved
    /// before the mark reads as not taken.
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
    let raw = crate::persistence::settings::setting_from(conn, ACTIVITY_STATE_KEY)
        .map_err(|e| e.to_string())?;
    // A state this build cannot read is no state: the object is sealed again.
    Ok(raw.and_then(|raw| serde_json::from_str(&raw).ok()))
}

/// The digest of what the object holds, apart from when it was written.
fn digest_of(payload: &RecordPayload) -> Result<String, String> {
    let mut rows = payload.clone();
    rows.written_at = None;
    let mut digest = Sha256Stream::new();
    digest.update(&serde_json::to_vec(&rows).map_err(|e| e.to_string())?);
    Ok(hex(&digest.finish()))
}

/// What a pack run did with the activity object.
#[derive(Debug, Default)]
pub(super) struct Staged {
    /// The object as the manifest lists it, none when the library holds no
    /// activity rows.
    pub listed: Option<ManifestObject>,
    /// The object written this run, none when the rows and key are what the
    /// last run sealed.
    pub staged: Option<StagedObject>,
    /// The object an earlier run listed that this one no longer does.
    pub removed: Option<String>,
    /// The state to save once the manifest is staged.
    state: Option<State>,
}

/// Seal the activity rows into `staging` when they or the key changed since
/// the last run. The state is saved by [`save`] once the run's manifest is.
///
/// # Errors
///
/// Fails when the library cannot be read or the object cannot be sealed or
/// written.
pub(super) fn stage_activity(
    conn: &Connection,
    staging: &Path,
    sealing: &Sealing,
    rng: &mut dyn Randomness,
    owed: &BTreeSet<String>,
    written: &mut Vec<PathBuf>,
) -> Result<Staged, String> {
    let previous = held_read(|| read_state(conn))?;
    let key_id = hex(&sealing.key_id);
    let removed_of = |listed: bool| {
        previous
            .as_ref()
            .filter(|state| !listed || state.key_id != key_id)
            .and_then(|state| key_id_of(&state.key_id))
            .map(|old| activity_name(&old))
    };
    let Some(payload) = held_read(|| activity_rows(conn))? else {
        return Ok(Staged {
            removed: removed_of(false),
            ..Staged::default()
        });
    };
    let digest = digest_of(&payload)?;
    let name = activity_name(&sealing.key_id);
    if let Some(state) = previous
        .as_ref()
        .filter(|state| state.key_id == key_id && state.digest == digest)
        .filter(|state| state.carried || owed.contains(&name))
        .filter(|state| {
            owed.contains(&name)
                || !state.carried
                || !held_read(|| super::pack_run::some_destination_lacks(conn, &state.taken))
                    .unwrap_or(true)
        })
    {
        return Ok(Staged {
            listed: Some(ManifestObject {
                name,
                bytes: state.bytes,
            }),
            ..Staged::default()
        });
    }
    let object = write_activity(&payload, sealing, rng)?;
    written.push(stage(staging, &name, &object, sealing)?);
    let bytes = object.len() as u64;
    Ok(Staged {
        listed: Some(ManifestObject {
            name: name.clone(),
            bytes,
        }),
        staged: Some(StagedObject {
            name,
            bytes: bytes as f64,
            only_for: Vec::new(),
        }),
        removed: removed_of(true),
        state: Some(State {
            key_id: key_id.clone(),
            digest: digest.clone(),
            bytes,
            carried: false,
            // A destination that took the same object keeps what it took.
            taken: previous
                .as_ref()
                .filter(|state| state.key_id == key_id && state.digest == digest)
                .map(|state| state.taken.clone())
                .unwrap_or_default(),
        }),
    })
}

/// Record that a destination took the staged activity object `name`: when
/// `took` is not empty and no destination in `missed`, the others the run
/// reached, still lacks it. A name that is not the object the last run staged
/// marks nothing.
///
/// # Errors
///
/// Fails when the state cannot be read or written.
pub fn mark_activity_carried(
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
    if key_id_of(&state.key_id)
        .map(|key_id| activity_name(&key_id))
        .as_deref()
        != Some(name)
    {
        return Ok(());
    }
    super::pack_run::note_taken(conn, took, &mut state.taken)?;
    if missed.is_empty() {
        state.carried = true;
    }
    write_state(conn, &state)
}

fn write_state(conn: &Connection, state: &State) -> Result<(), String> {
    let _write = suspension::begin_write()
        .ok_or_else(|| "The backup was refused while the engine is suspended".to_string())?;
    let value = serde_json::to_string(state).map_err(|e| e.to_string())?;
    crate::persistence::settings::set_settings_on(conn, &[(ACTIVITY_STATE_KEY.to_string(), value)])
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// Save what a run staged as the state the next run compares against. A run
/// that left the object as it was keeps the state, and one that found no rows
/// clears it.
///
/// # Errors
///
/// Fails when the state cannot be written.
pub(super) fn save(conn: &Connection, staged: &Staged) -> Result<(), String> {
    if staged.listed.is_some() && staged.state.is_none() {
        return Ok(());
    }
    if let Some(state) = &staged.state {
        return write_state(conn, state);
    }
    let _write = suspension::begin_write()
        .ok_or_else(|| "The backup was refused while the engine is suspended".to_string())?;
    conn.execute("DELETE FROM settings WHERE key = ?1", [ACTIVITY_STATE_KEY])
        .map(|_| ())
        .map_err(|e| e.to_string())
}
