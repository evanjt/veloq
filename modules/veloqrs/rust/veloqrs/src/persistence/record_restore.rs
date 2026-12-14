use std::collections::{BTreeMap, BTreeSet};

use rusqlite::{Connection, OptionalExtension, params};
use serde_json::Value;
use tracematch::GpsPoint;
use tracematch::sections::{NamedCandidate, score_named_candidate, select_candidate, trim_core};

use crate::net::upload_recording::RECORDINGS_DIR;

use super::origin::{garmin_id_of_source_key, names_upstream_activity};
use super::record_backup::{
    EXPORT_HOME, RecordGround, RecordPayload, RecordRow, check_record_version, home_as_marker,
    integer, names_setting, string,
};
use super::ride_door::{HolderRef, Placed, RideRef};
use super::{PersistentEngine, codec, ride_rows, ride_sources, sections};

#[cfg(test)]
#[path = "tests/restored_numbers.rs"]
mod restored_number_tests;

#[cfg(test)]
#[path = "tests/restored_route_names.rs"]
mod restored_route_name_tests;

#[cfg(test)]
#[path = "tests/restored_recordings.rs"]
mod restored_recording_tests;

#[cfg(test)]
#[path = "tests/restored_saved_views.rs"]
mod restored_saved_view_tests;

#[cfg(test)]
#[path = "tests/restored_thresholds.rs"]
mod restored_threshold_tests;

/// Restored records still waiting for their activity or ground.
pub(crate) const PENDING_KEY: &str = "__record_restore_pending";
/// Activities a restored record names that this library has not fetched yet.
pub(crate) const OWED_KEY: &str = "__record_activities_owed";
/// Activities the server answered 404 for, never asked for again.
pub(crate) const UNAVAILABLE_KEY: &str = "__record_activities_unavailable";
/// How many history rows no section of this library could take, once detection
/// had settled, over the latest restore and its later passes. They are in the
/// backup file and are not restored.
pub(crate) const NOT_RESTORED_KEY: &str = "__record_restore_not_restored";
/// An accepted import whose placement has not committed yet. It is written in
/// a commit of its own before placement starts and removed in placement's
/// commit, so a storage failure or a killed process leaves it here to resume.
pub(crate) const PAUSED_IMPORT_KEY: &str = "__record_import_paused";
/// What a number held for a restored route or section whose ground is not
/// here yet is keyed by in `route_numbers` and `section_numbers`, in place of
/// a local id. Holding it there is what keeps every minting path off it.
pub(crate) const HELD_NUMBER_PREFIX: &str = "restored:";
/// What a section intent a restore placed is keyed by ahead of the id it had
/// in the backed-up library, so a restored name can be told from one this
/// library's athlete typed.
pub(crate) const RESTORED_INTENT_PREFIX: &str = "ri_";
/// The local routes and sections a restore has given a number, kept while any
/// number from that record still waits, so a later pass leaves them alone.
pub(crate) const RESTORED_NUMBERS_KEY: &str = "__record_restore_numbered";
/// The local routes a restore has given a name, kept while any name from that
/// record still waits, so a later pass leaves them alone.
pub(crate) const RESTORED_NAMES_KEY: &str = "__record_restore_named";
/// Every ride the backed-up library had cut its sections from, while any of
/// them is still to land here. Until then a detect is the restore cutting the
/// record's ground again, which the record's ledger already tells.
pub(crate) const REPLAY_KEY: &str = "__record_restore_replay";
/// The reference of each ride a restored record names that no row of this
/// library has been found for yet, by the key the record used. Kept while its
/// ride may still come, so a file or a health read stored a year later still
/// takes the decisions the record holds for it.
pub(crate) const RIDES_KEY: &str = "__record_restore_rides";
/// What the library held of rides and their sources when the references in
/// [`RIDES_KEY`] were last asked for, so a pass with nothing new stored asks
/// nothing.
pub(crate) const RIDES_ASKED_KEY: &str = "__record_restore_rides_asked";
/// How many route names the latest restore and its later passes gave up on
/// because the route their ground resolves to had already taken another
/// restored name: the grouping here merged routes the backed-up library kept
/// apart.
pub(crate) const NAMES_NOT_RESTORED_KEY: &str = "__record_restore_names_not_restored";

#[cfg(test)]
thread_local! {
    /// The references this thread's restores asked the ride door about.
    static DOOR_ASKS: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
}

/// How many references this thread's restores have asked the ride door about,
/// the work a pass over a settled library must not do.
#[cfg(test)]
pub(crate) fn door_asks() -> u32 {
    DOOR_ASKS.with(std::cell::Cell::get)
}

fn id_set_from_conn(conn: &Connection, key: &str) -> Result<BTreeSet<String>, String> {
    let raw: Option<String> = conn
        .query_row("SELECT value FROM settings WHERE key = ?", [key], |row| {
            row.get(0)
        })
        .optional()
        .map_err(|e| e.to_string())?;
    match raw {
        Some(raw) if !raw.is_empty() => {
            serde_json::from_str(&raw).map_err(|e| format!("Unreadable {key}: {e}"))
        }
        _ => Ok(BTreeSet::new()),
    }
}

/// The references still waiting for a row, by the key the record used.
fn ride_refs_from_conn(conn: &Connection) -> Result<BTreeMap<String, RideRef>, String> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT value FROM settings WHERE key = ?",
            [RIDES_KEY],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    match raw {
        Some(raw) if !raw.is_empty() => {
            serde_json::from_str(&raw).map_err(|e| format!("Unreadable {RIDES_KEY}: {e}"))
        }
        _ => Ok(BTreeMap::new()),
    }
}

/// What the library holds of rides and their sources, as far as a reference
/// could be found by: how many rows and the newest of each. It moves whenever
/// a ride or a holder is stored.
fn arrivals_stamp(conn: &Connection) -> Result<String, String> {
    conn.query_row(
        "SELECT (SELECT COUNT(*) || ':' || IFNULL(MAX(rowid), 0) FROM activities)
             || '/' || (SELECT COUNT(*) || ':' || IFNULL(MAX(rowid), 0)
                            || ':' || IFNULL(MAX(updated_at), 0) FROM activity_bodies)
             || '/' || (SELECT COUNT(*) || ':' || IFNULL(MAX(rowid), 0)
                            || ':' || IFNULL(MAX(first_seen), 0) FROM ride_sources)",
        [],
        |row| row.get(0),
    )
    .map_err(|e| e.to_string())
}

/// Whether a ride is stored under `key`, with a track or without one.
pub(crate) fn ride_stored(conn: &Connection, key: &str) -> Result<bool, String> {
    conn.prepare_cached(
        "SELECT EXISTS (SELECT 1 FROM activities WHERE id = ?1)
             OR EXISTS (SELECT 1 FROM activity_bodies WHERE activity_id = ?1)",
    )
    .and_then(|mut statement| statement.query_row([key], |row| row.get(0)))
    .map_err(|e| e.to_string())
}

/// The payload with a reference for every key its `upstream_ids` names and its
/// `rides` does not: one intervals.icu holder, as a record written before the
/// references knew the ride by.
fn with_upstream_refs(mut payload: RecordPayload) -> RecordPayload {
    let account = payload.athlete_id.clone().unwrap_or_default();
    for (key, id) in std::mem::take(&mut payload.upstream_ids) {
        payload.rides.entry(key).or_insert_with(|| RideRef {
            holders: vec![HolderRef {
                kind: ride_sources::INTERVALS.to_string(),
                account_ref: account.clone(),
                upstream_ref: id,
            }],
            ..RideRef::default()
        });
    }
    payload
}

/// The intervals.icu ids a reference names.
fn intervals_refs(reference: &RideRef) -> impl Iterator<Item = &str> {
    reference
        .holders
        .iter()
        .filter(|holder| holder.kind == ride_sources::INTERVALS)
        .map(|holder| holder.upstream_ref.as_str())
}

/// What a restore owes the ride a record names that this library does not hold.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Owed {
    /// Ask intervals.icu for this id.
    Fetch(String),
    /// Wait for the Garmin backfill to store it.
    Garmin,
    /// No request is spent. The ride waits for what follows the record, and
    /// the settling pass marks it unavailable.
    Nothing,
}

/// The account the library's enabled intervals.icu source is connected as,
/// none while no such source is enabled.
fn intervals_account(conn: &Connection) -> Result<Option<String>, String> {
    source_account(conn, ride_sources::INTERVALS)
}

fn source_account(conn: &Connection, kind: &str) -> Result<Option<String>, String> {
    let enabled: Option<Option<String>> = conn
        .query_row(
            "SELECT account_ref FROM library_sources WHERE kind = ?1 AND enabled = 1",
            [kind],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    Ok(enabled.map(Option::unwrap_or_default))
}

/// Whether `holder` is one a connected source serves: its source is enabled
/// under the holder's account, and the library has not stamped it gone.
fn holder_serves(conn: &Connection, holder: &HolderRef) -> Result<bool, String> {
    let Some(account) = source_account(conn, &holder.kind)? else {
        return Ok(false);
    };
    if !holder.account_ref.is_empty() && holder.account_ref != account {
        return Ok(false);
    }
    let gone: bool = conn
        .query_row(
            "SELECT EXISTS (SELECT 1 FROM ride_sources
                 WHERE kind = ?1 AND account_ref = ?2 AND upstream_ref = ?3
                   AND gone_at IS NOT NULL)",
            params![holder.kind, holder.account_ref, holder.upstream_ref],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())?;
    Ok(!gone)
}

/// What a restore owes the missing ride `key`, read from its reference.
///
/// A connected intervals.icu holder is asked for by its own id, whatever key
/// the ride was stored under. A Garmin holder, or a Garmin key, waits for the
/// backfill while Garmin is connected. A key with no reference falls to the key's
/// shape: an intervals.icu key is owed while that source is connected.
fn owes(conn: &Connection, key: &str, reference: Option<&RideRef>) -> Result<Owed, String> {
    let Some(reference) = reference else {
        if names_upstream_activity(key) && intervals_account(conn)?.is_some() {
            return Ok(Owed::Fetch(key.to_string()));
        }
        return garmin_owed(conn, garmin_id_of_source_key(key).is_some());
    };
    for holder in &reference.holders {
        if holder.kind == ride_sources::INTERVALS && holder_serves(conn, holder)? {
            return Ok(Owed::Fetch(holder.upstream_ref.clone()));
        }
    }
    let garmin_held = garmin_id_of_source_key(key).is_some()
        || reference
            .holders
            .iter()
            .any(|holder| holder.kind == ride_sources::GARMIN);
    garmin_owed(conn, garmin_held)
}

fn garmin_owed(conn: &Connection, garmin_held: bool) -> Result<Owed, String> {
    Ok(
        if garmin_held && source_account(conn, ride_sources::GARMIN)?.is_some() {
            Owed::Garmin
        } else {
            Owed::Nothing
        },
    )
}

/// Name, in a record row, each key that `moves` maps by the row it was found
/// as. A strength session's `intervals_id` is the ride's id upstream rather
/// than its key here, so it stays.
fn rekey_row(row: &mut RecordRow, moves: &BTreeMap<String, String>) -> Result<(), String> {
    let upstream = (row.table == "strength_sessions")
        .then(|| row.values.get("intervals_id").cloned())
        .flatten();
    let mut value = serde_json::to_value(&*row).map_err(|e| e.to_string())?;
    for_each_activity_key(&mut value, &mut |key| {
        if let Some(to) = moves.get(key.as_str()) {
            key.clone_from(to);
        }
    });
    *row = serde_json::from_value(value).map_err(|e| e.to_string())?;
    if let Some(upstream) = upstream {
        row.values.insert("intervals_id".to_string(), upstream);
    }
    Ok(())
}

/// Refuse a record naming an intervals.icu account this library has never
/// held. A record naming none lands anywhere, and so does a library that has
/// held no account.
pub(crate) fn check_record_athlete_from_conn(
    conn: &Connection,
    imported: Option<&str>,
) -> Result<(), String> {
    let Some(imported) = imported.filter(|id| !id.is_empty()) else {
        return Ok(());
    };
    let held =
        super::library::identity::held_intervals_accounts(conn).map_err(|e| e.to_string())?;
    if !held.is_empty() && !held.contains(imported) {
        return Err("Record belongs to another athlete".to_string());
    }
    Ok(())
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiUnplacedRecord")]
pub struct UnplacedRecord {
    pub kind: String,
    pub name: Option<String>,
    pub reason: String,
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct RestoreRecordResult {
    pub placed: u32,
    pub unplaced: u32,
    /// History rows given up on in this pass, counted into `NOT_RESTORED_KEY`.
    pub not_restored: u32,
    /// Route names given up on in this pass because the route their ground
    /// resolves to already took a restored name, counted into
    /// `NAMES_NOT_RESTORED_KEY`.
    pub names_not_restored: u32,
    pub missing_activity_ids: Vec<String>,
    /// The record left out the export privacy home, so it is unset and the
    /// athlete has to set it again.
    pub export_home_left_out: bool,
}

fn paused_import_from_conn(conn: &Connection) -> Result<Option<RecordPayload>, String> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT value FROM settings WHERE key = ?",
            [PAUSED_IMPORT_KEY],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    raw.map(|raw| serde_json::from_str(&raw).map_err(|e| format!("Unreadable paused import: {e}")))
        .transpose()
}

/// The athlete a paused import names, for the signed-in check before it resumes.
pub(crate) fn paused_import_athlete_from_conn(conn: &Connection) -> Result<Option<String>, String> {
    Ok(paused_import_from_conn(conn)?.and_then(|payload| payload.athlete_id))
}

/// The records waiting to be placed. A row an earlier build kept for a table
/// that does not travel is left out, so it is neither listed nor placed.
fn pending_record_rows_from_conn(conn: &Connection) -> Result<Vec<RecordRow>, String> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT value FROM settings WHERE key = ?",
            [PENDING_KEY],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    match raw {
        Some(raw) => serde_json::from_str::<Vec<RecordRow>>(&raw)
            .map(|rows| {
                rows.into_iter()
                    .filter(|row| super::record_backup::travels(&row.table))
                    .collect()
            })
            .map_err(|e| format!("Unreadable pending record: {e}")),
        None => Ok(Vec::new()),
    }
}

/// Backup-settings read on a pooled SQLite connection.
pub(crate) fn unplaced_records_from_conn(conn: &Connection) -> Result<Vec<UnplacedRecord>, String> {
    let mut records = Vec::new();
    if paused_import_from_conn(conn)?.is_some() {
        records.push(UnplacedRecord {
            kind: "import".to_string(),
            name: None,
            reason: "import_paused".to_string(),
        });
    }
    let unavailable = id_set_from_conn(conn, UNAVAILABLE_KEY)?;
    for row in pending_record_rows_from_conn(conn)? {
        if is_number_row(&row) {
            continue;
        }
        let missing = match row
            .ground
            .as_ref()
            .and_then(|ground| ground.rep_activity_id.as_deref())
        {
            Some(id) => conn
                .query_row(
                    "SELECT 1 FROM gps_tracks WHERE activity_id = ?",
                    [id],
                    |_| Ok(()),
                )
                .optional()
                .map_err(|e| e.to_string())?
                .is_none()
                .then_some(id),
            None => None,
        };
        records.push(UnplacedRecord {
            kind: row.table,
            name: string(&row.values, "name")
                .or_else(|| string(&row.values, "custom_name"))
                .map(str::to_owned),
            reason: match missing {
                Some(id) if unavailable.contains(id) => "activity_unavailable",
                Some(_) => "activity_pending",
                None => "ground_not_detected",
            }
            .to_string(),
        });
    }
    records.extend(
        sections::named::compute::compute_overlay(conn)
            .corridors
            .into_iter()
            .filter(|corridor| {
                corridor.section_id.is_none()
                    && corridor.intent_id.starts_with(RESTORED_INTENT_PREFIX)
            })
            .map(|corridor| UnplacedRecord {
                kind: "name".to_string(),
                name: Some(corridor.name),
                reason: "ground_not_detected".to_string(),
            }),
    );
    Ok(records)
}

impl PersistentEngine {
    /// Restore a validated record payload, retaining rows that cannot yet be placed.
    ///
    /// The payload is refused before any write when it cannot be read, is a
    /// newer format, names another athlete or holds a row whose content can
    /// never be placed. Once accepted it is committed as the paused import,
    /// carrying any import already paused, and then placed in one transaction
    /// that also removes it. A failure there is storage, so it leaves the
    /// library as it was and the import paused, and an import of no entries
    /// resumes it.
    pub fn restore_record_json(&mut self, json: &str) -> Result<RestoreRecordResult, String> {
        self.restore_record_payload(parse_record_payload(json)?)
    }

    /// Restore a payload already parsed, as a record zip is: the same checks
    /// and placement as [`Self::restore_record_json`].
    pub(crate) fn restore_record_payload(
        &mut self,
        payload: RecordPayload,
    ) -> Result<RestoreRecordResult, String> {
        self.restore_payload(payload, true)
    }

    /// Place the rows of an activity object (the recorded strength sessions),
    /// after the record they were written with: the same checks and placement
    /// as a record, leaving the not-restored totals of the record's restore as
    /// they stand. Its library-wide mirror rows are placed once the record
    /// rows are, each row the library already holds kept.
    pub(crate) fn restore_activity_payload(
        &mut self,
        mut payload: RecordPayload,
    ) -> Result<RestoreRecordResult, String> {
        let library_rows = std::mem::take(&mut payload.library_rows);
        let result = self.restore_payload(payload, false)?;
        super::seal::table_rows::place_library_rows(&self.db, &library_rows)?;
        Ok(result)
    }

    /// Restore `payload`. A `new_restore` with entries starts the not-restored
    /// totals again.
    fn restore_payload(
        &mut self,
        mut payload: RecordPayload,
        new_restore: bool,
    ) -> Result<RestoreRecordResult, String> {
        // Library-wide mirror rows are placed by the caller that carried them,
        // never by the record restore, nor kept with a paused import.
        payload.library_rows = Vec::new();
        check_record_version(payload.version)?;
        check_record_athlete_from_conn(&self.db, payload.athlete_id.as_deref())?;
        for row in &payload.entries {
            check_record_row(row)?;
        }
        let payload = with_upstream_refs(payload);
        // A payload with entries is a new restore, so the not-restored totals
        // start again; an empty one resumes the restore already under way.
        let fresh = new_restore && !payload.entries.is_empty();
        let payload = match paused_import_from_conn(&self.db)? {
            Some(paused) => {
                if let (Some(earlier), Some(later)) = (&paused.athlete_id, &payload.athlete_id)
                    && earlier != later
                {
                    return Err("Record belongs to another athlete".to_string());
                }
                // The later file's rows come last, so its values are the ones
                // that stand where both name the same thing. A setting it left
                // out stands the same way, so the earlier row for it goes.
                let later_left_out: Vec<&str> =
                    payload.left_out.iter().map(String::as_str).collect();
                let mut entries: Vec<RecordRow> = readable_rows(paused.entries)
                    .into_iter()
                    .filter(|row| !names_setting(row, &later_left_out))
                    .collect();
                entries.extend(payload.entries);
                let mut left_out = paused.left_out;
                left_out.extend(payload.left_out);
                left_out.sort();
                left_out.dedup();
                RecordPayload {
                    version: payload.version,
                    athlete_id: payload.athlete_id.or(paused.athlete_id),
                    entries,
                    upstream_ids: BTreeMap::new(),
                    rides: paused.rides.into_iter().chain(payload.rides).collect(),
                    written_at: payload.written_at,
                    left_out,
                    shown_sections: payload.shown_sections.or(paused.shown_sections),
                    library_rows: Vec::new(),
                }
            }
            None => payload,
        };
        self.set_setting(
            PAUSED_IMPORT_KEY,
            &serde_json::to_string(&payload).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;
        let result = self.place_import(payload, fresh)?;
        // The athlete's connector order is placed with the record, after the
        // wellness days that were already here, so every day shows by it.
        super::wellness_store::resolve_all(&self.db).map_err(|e| e.to_string())?;
        Ok(result)
    }

    /// Every record and the removal of the paused import commit
    /// together or not at all, so a retry finds the import whole. A `fresh`
    /// import clears the not-restored totals in the same transaction, so they
    /// count the latest restore and every pass after it.
    fn place_import(
        &mut self,
        payload: RecordPayload,
        fresh: bool,
    ) -> Result<RestoreRecordResult, String> {
        // The registry the backup carried replaces this library's own, which
        // the re-sync may already have cut from the rides stored so far. Its
        // detected sections are taken out with the records, so every record
        // finds the ground it was taken on as a fresh library does: held
        // until the backed-up catalogue is written, then placed on it.
        // Every id the record names keeps its section, a section that left the
        // list among them, so no section is minted under one.
        let mut recorded = super::kept_ids::kept_ids(&self.db)
            .map_err(|e| e.to_string())?
            .sections;
        recorded.extend(recorded_section_ids(&payload.entries));
        let seeded = payload
            .shown_sections
            .as_deref()
            .and_then(|carried| self.section_registry_from_backup(carried, &recorded));
        let replayed = seeded.as_ref().map(|seeded| seeded.rides().clone());
        let mut replaced = false;
        let result = self.place_in_txn(|engine| {
            if seeded.is_some() {
                replaced = super::sections::wipe_detected_sections(&engine.db)
                    .map_err(|e| e.to_string())?
                    > 0;
                if replaced {
                    engine.load_sections().map_err(|e| e.to_string())?;
                }
            }
            if fresh {
                for key in [NOT_RESTORED_KEY, NAMES_NOT_RESTORED_KEY] {
                    engine.delete_setting(key).map_err(|e| e.to_string())?;
                }
            }
            if let Some(rides) = &replayed {
                let mut held = id_set_from_conn(&engine.db, REPLAY_KEY)?;
                held.extend(rides.iter().cloned());
                engine.write_id_set(REPLAY_KEY, &held)?;
            }
            engine.hold_ride_refs(payload.rides)?;
            let mut entries = engine.pending_record_rows()?;
            entries.extend(payload.entries);
            let mut entries = merge_recording_parts(distinct_rows(readable_rows(entries))?);
            let home_left_out = payload
                .left_out
                .iter()
                .any(|key| EXPORT_HOME.contains(&key.as_str()));
            // Whatever form the file holds the home in, it is placed as the
            // marker only: the coordinates are never read from a file.
            let home_chosen = home_as_marker(&mut entries, home_left_out);
            // Unset before the rows are placed, so a key the file both left
            // out and carries, as a merged import can, ends as the file's.
            engine.unset_left_out(&payload.left_out)?;
            let mut result = engine.place_record_rows(entries, false, seeded.is_some())?;
            // Chosen and not held: the athlete has to set it again or let it go.
            result.export_home_left_out = home_chosen
                && !EXPORT_HOME
                    .iter()
                    .all(|key| engine.get_setting(key).ok().flatten().is_some());
            engine
                .delete_setting(PAUSED_IMPORT_KEY)
                .map_err(|e| e.to_string())?;
            // The curves under the seen figures belong to the library that was
            // there before the import.
            engine
                .delete_setting(super::settings::settings_keys::BEST_EFFORTS_SEEN)
                .map_err(|e| e.to_string())?;
            Ok(result)
        })?;
        // The settings rows are committed, and the engine has to run on what
        // they now say rather than on what it loaded.
        self.adopt_stored_detection_configs()
            .map_err(|e| e.to_string())?;
        // Under the configs it was cut with, and only once the records are
        // committed, so a rolled-back import seeds nothing. A library whose
        // own catalogue went shows the backed-up one at once, and the records
        // held for it are placed as it is saved. Should that save fail, the
        // next detect is owed and writes it.
        if let Some(seeded) = seeded {
            self.section_identity_install_seeded(seeded);
            if replaced && let Err(e) = self.apply_section_registry_view() {
                log::warn!("[record] Writing the restored section catalogue failed: {e}");
            }
        }
        Ok(result)
    }

    /// Unset each setting a record left out, so the value this library held
    /// does not stand in for the one the file did not carry. Only a key a
    /// backup carries is touched, so a file cannot clear this library's own
    /// state. Answers the keys unset.
    fn unset_left_out<'a>(&self, left_out: &'a [String]) -> Result<Vec<&'a String>, String> {
        let keys: Vec<&String> = left_out
            .iter()
            .filter(|key| {
                (super::record_backup::is_record_setting(key)
                    || EXPORT_HOME.contains(&key.as_str()))
                    && !self.is_held_section_config_key(key)
            })
            .collect();
        for key in &keys {
            self.delete_setting(key).map_err(|e| e.to_string())?;
        }
        Ok(keys)
    }

    /// Drop the paused import, at the athlete's word. The library and the
    /// records already waiting are untouched.
    pub fn discard_paused_import(&self) -> Result<(), String> {
        self.delete_setting(PAUSED_IMPORT_KEY)
            .map_err(|e| e.to_string())
    }

    /// Drop what an import left waiting, at the athlete's word: the records
    /// not placed yet, the activities fetched for them, the numbers held for
    /// their ground and the restored names no section has taken. What was
    /// placed stays, and a paused import is its own to discard.
    pub fn discard_unplaced_records(&mut self) -> Result<(), String> {
        self.in_write_txn(|engine| {
            for key in [
                PENDING_KEY,
                OWED_KEY,
                RESTORED_NUMBERS_KEY,
                RESTORED_NAMES_KEY,
                REPLAY_KEY,
            ] {
                engine.delete_setting(key).map_err(|e| e.to_string())?;
            }
            for store in [NumberStore::Routes, NumberStore::Sections] {
                engine
                    .db
                    .execute(
                        &format!(
                            "DELETE FROM {} WHERE substr({}, 1, ?2) = ?1",
                            store.table(),
                            store.key()
                        ),
                        params![HELD_NUMBER_PREFIX, HELD_NUMBER_PREFIX.len() as i64],
                    )
                    .map_err(|e| e.to_string())?;
            }
            let unresolved: Vec<String> = engine
                .get_named_corridors()
                .into_iter()
                .filter(|corridor| {
                    corridor.section_id.is_none()
                        && corridor.intent_id.starts_with(RESTORED_INTENT_PREFIX)
                })
                .map(|corridor| corridor.intent_id)
                .collect();
            for intent_id in unresolved {
                engine
                    .remove_named_corridor(&intent_id)
                    .map_err(|e| e.to_string())?;
            }
            Ok(())
        })
    }

    /// Reconsider every unresolved record after an activity or catalogue change.
    pub fn retry_record_restore(&mut self) -> Result<RestoreRecordResult, String> {
        let entries = self.pending_record_rows()?;
        if entries.is_empty() {
            return self.resolve_waiting_refs();
        }
        let entries = readable_rows(entries);
        self.place_in_txn(|engine| engine.place_record_rows(entries, false, false))
    }

    /// Reconsider every unresolved record once detection has cut the
    /// catalogue. History whose ground is stored but which no section of this
    /// library covers will not be placed by anything later, so it is counted
    /// as not restored and left in the backup file.
    ///
    /// It runs after each detect's save, so once every ride the backed-up
    /// library had has landed and been cut, the replay is over: the record's
    /// ledger lands, and the next change a detect finds is the library's own.
    pub fn settle_record_restore(&mut self) -> Result<RestoreRecordResult, String> {
        self.end_landed_replay()?;
        let entries = self.pending_record_rows()?;
        if entries.is_empty() {
            return self.resolve_waiting_refs();
        }
        let entries = readable_rows(entries);
        self.place_in_txn(|engine| engine.place_record_rows(entries, true, false))
    }

    /// With no row waiting, the decisions already placed under a key no ride
    /// holds still follow their ride when it arrives.
    fn resolve_waiting_refs(&mut self) -> Result<RestoreRecordResult, String> {
        if ride_refs_from_conn(&self.db)?.is_empty() {
            return Ok(RestoreRecordResult::default());
        }
        self.place_in_txn(|engine| {
            engine.resolve_ride_refs(&mut Vec::new())?;
            Ok(RestoreRecordResult::default())
        })
    }

    /// Keep the references a restore brought until each finds its row, beside
    /// those an earlier restore left. They are all asked for in the next pass,
    /// whatever has been stored since.
    fn hold_ride_refs(&self, rides: BTreeMap<String, RideRef>) -> Result<(), String> {
        if rides.is_empty() {
            return Ok(());
        }
        let mut held = ride_refs_from_conn(&self.db)?;
        held.extend(rides);
        self.set_setting(
            RIDES_KEY,
            &serde_json::to_string(&held).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;
        self.delete_setting(RIDES_ASKED_KEY)
            .map_err(|e| e.to_string())
    }

    /// Find the row of each ride a restored record names that this library
    /// does not hold under the record's key, and put the record on it.
    ///
    /// A key this library holds is its own row, and its reference is done
    /// with. Otherwise a row holding one of the ride's sources, else the one
    /// row of the same start and sport, through the ride door; two such rows
    /// find nothing. A key found as another row is renamed to it in every row
    /// of `entries`, in the replay and in the owed and unavailable sets, and
    /// what an earlier pass placed under it moves to that row. A reference
    /// that finds nothing stays, and is asked again only once a ride or a
    /// source has been stored since it was last asked.
    ///
    /// Answers the references that found nothing, by key, which [`owes`]
    /// reads to say what each missing ride is asked for.
    fn resolve_ride_refs(
        &mut self,
        entries: &mut [RecordRow],
    ) -> Result<BTreeMap<String, RideRef>, String> {
        let waiting = ride_refs_from_conn(&self.db)?;
        if waiting.is_empty() {
            return Ok(BTreeMap::new());
        }
        let stamp = arrivals_stamp(&self.db)?;
        let ask = self
            .get_setting(RIDES_ASKED_KEY)
            .map_err(|e| e.to_string())?
            .as_deref()
            != Some(stamp.as_str());
        let mut moves: BTreeMap<String, String> = BTreeMap::new();
        let mut kept: BTreeMap<String, RideRef> = BTreeMap::new();
        for (key, reference) in waiting {
            if ride_stored(&self.db, &key)? {
                continue;
            }
            // A key intervals.icu minted is its own id.
            let mut own = None;
            for id in intervals_refs(&reference) {
                if ride_stored(&self.db, id)? {
                    own = Some(id.to_string());
                    break;
                }
            }
            if let Some(row) = own {
                moves.insert(key, row);
                continue;
            }
            if ask {
                #[cfg(test)]
                DOOR_ASKS.with(|asks| asks.set(asks.get() + 1));
                match super::ride_door::find(&self.db, &reference).map_err(|e| e.to_string())? {
                    Placed::Held(row) | Placed::Declared(row) | Placed::Same(row) => {
                        moves.insert(key, row);
                        continue;
                    }
                    Placed::New { .. } => {}
                }
            }
            kept.insert(key, reference);
        }
        if !moves.is_empty() {
            for row in entries.iter_mut() {
                rekey_row(row, &moves)?;
            }
            let mut replay = id_set_from_conn(&self.db, REPLAY_KEY)?;
            let mut owed = id_set_from_conn(&self.db, OWED_KEY)?;
            let mut unavailable = id_set_from_conn(&self.db, UNAVAILABLE_KEY)?;
            for (from, to) in &moves {
                let upstream = ride_sources::intervals_ref_of(&self.db, to);
                ride_rows::move_athlete_rows(self, from, to, upstream.as_deref())
                    .map_err(|e| e.to_string())?;
                if replay.remove(from) {
                    replay.insert(to.clone());
                }
                owed.remove(from);
                unavailable.remove(from);
            }
            if !replay.is_empty() {
                self.write_id_set(REPLAY_KEY, &replay)?;
            }
            self.write_id_set(OWED_KEY, &owed)?;
            self.write_id_set(UNAVAILABLE_KEY, &unavailable)?;
        }
        if kept.is_empty() {
            for key in [RIDES_KEY, RIDES_ASKED_KEY] {
                self.delete_setting(key).map_err(|e| e.to_string())?;
            }
        } else {
            self.set_setting(
                RIDES_KEY,
                &serde_json::to_string(&kept).map_err(|e| e.to_string())?,
            )
            .map_err(|e| e.to_string())?;
            self.set_setting(RIDES_ASKED_KEY, &stamp)
                .map_err(|e| e.to_string())?;
        }
        Ok(kept)
    }

    /// End the replay once every ride it waits for is stored here or known
    /// to be gone upstream.
    fn end_landed_replay(&self) -> Result<(), String> {
        let rides = id_set_from_conn(&self.db, REPLAY_KEY)?;
        if rides.is_empty() {
            return Ok(());
        }
        let unavailable = id_set_from_conn(&self.db, UNAVAILABLE_KEY)?;
        let refs = ride_refs_from_conn(&self.db)?;
        let mut landed = true;
        for id in &rides {
            let settled = self.has_activity(id)
                || unavailable.contains(id)
                || matches!(
                    owes(&self.db, id, refs.get(id))?,
                    Owed::Fetch(upstream) if unavailable.contains(&upstream)
                );
            if !settled {
                landed = false;
                break;
            }
        }
        if landed {
            self.delete_setting(REPLAY_KEY).map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    /// Place records in one transaction, and on a rollback put memory back to
    /// what SQLite holds.
    ///
    /// Placement creates sections, rematches rides and renames routes, and
    /// each of those refreshes memory from rows the transaction has not yet
    /// committed. A rollback takes the rows away and leaves memory alone, so
    /// the section tiers, the hidden set and the route names are reloaded,
    /// and every cache built from them is emptied. Whether detection is owed
    /// is not a fact the database holds, so it is kept as it was.
    fn place_in_txn(
        &mut self,
        work: impl FnOnce(&mut Self) -> Result<RestoreRecordResult, String>,
    ) -> Result<RestoreRecordResult, String> {
        let placed = self.in_write_txn(work);
        if let Ok(result) = &placed {
            // A route given its recorded id moved the stored groups, which the
            // engine reads again now the transaction is over.
            self.follow_committed_groups();
            // A section or traversal placed after the detect's own ranking is
            // unscored or scored against a smaller catalogue, so the
            // scores are taken again over what is now held.
            if result.placed > 0
                && let Err(e) = self.rank_catalogue()
            {
                log::warn!("[record] Ranking the restored catalogue failed: {e}");
            }
        }
        if placed.is_err() {
            let sections_dirty = self.sections_dirty;
            if let Err(e) = self.load_sections() {
                log::error!("[record] Reloading sections after a rolled-back import failed: {e}");
            }
            self.sections_dirty = sections_dirty;
            if let Err(e) = self.apply_route_names() {
                log::error!(
                    "[record] Reloading route names after a rolled-back import failed: {e}"
                );
            }
            // A kept id moves the registries in memory with its rows, so they
            // go back to the blobs the rollback left.
            if !self.section_identity_restore() {
                self.section_identity_reseed();
            }
            if let Err(e) = self.load_groups_with_registry() {
                log::error!("[record] Reloading routes after a rolled-back import failed: {e}");
            }
            self.share_loaded_sections();
            self.clear_memory_caches();
        }
        placed
    }

    /// History rows a restore reported as not restored.
    pub fn not_restored_history_count(&self) -> Result<u32, String> {
        Ok(self
            .get_setting(NOT_RESTORED_KEY)
            .map_err(|e| e.to_string())?
            .and_then(|raw| raw.parse().ok())
            .unwrap_or(0))
    }

    /// Route names a restore reported as not restored.
    pub fn not_restored_name_count(&self) -> Result<u32, String> {
        Ok(self
            .get_setting(NAMES_NOT_RESTORED_KEY)
            .map_err(|e| e.to_string())?
            .and_then(|raw| raw.parse().ok())
            .unwrap_or(0))
    }

    /// Records awaiting their source activity or a matching local corridor.
    pub fn unplaced_records(&self) -> Result<Vec<UnplacedRecord>, String> {
        unplaced_records_from_conn(&self.db)
    }

    /// Activities restored records still need fetched, owed until one lands
    /// or the server answers 404 for it. A ride is settled once its metrics
    /// row exists, the last write of the store, so one interrupted after its
    /// track was written is still owed and is stored again whole.
    pub fn owed_record_activities(&self) -> Result<Vec<String>, String> {
        if intervals_account(&self.db)?.is_none() {
            return Ok(Vec::new());
        }
        Ok(id_set_from_conn(&self.db, OWED_KEY)?
            .into_iter()
            .filter(|id| {
                names_upstream_activity(id)
                    && !(self.has_activity(id) && self.activity_metrics.contains_key(id))
            })
            .collect())
    }

    /// The server has no such activity: stop asking for it.
    pub fn mark_record_activity_unavailable(&mut self, activity_id: &str) -> Result<(), String> {
        let mut owed = id_set_from_conn(&self.db, OWED_KEY)?;
        let mut unavailable = id_set_from_conn(&self.db, UNAVAILABLE_KEY)?;
        owed.remove(activity_id);
        unavailable.insert(activity_id.to_string());
        self.write_id_set(OWED_KEY, &owed)?;
        self.write_id_set(UNAVAILABLE_KEY, &unavailable)
    }

    fn write_id_set(&self, key: &str, ids: &BTreeSet<String>) -> Result<(), String> {
        self.set_setting(key, &serde_json::to_string(ids).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())
    }

    fn pending_record_rows(&self) -> Result<Vec<RecordRow>, String> {
        pending_record_rows_from_conn(&self.db)
    }

    /// Place each row, or keep it waiting. `cut_owed` says the catalogue the
    /// rows match ground on is about to be written afresh, as a restore that
    /// replaces this library's own leaves it: no ground is then judged
    /// missing, and every row waits for that catalogue.
    fn place_record_rows(
        &mut self,
        mut entries: Vec<RecordRow>,
        settled: bool,
        cut_owed: bool,
    ) -> Result<RestoreRecordResult, String> {
        let fetch_refs = self.resolve_ride_refs(&mut entries)?;
        // A pinned section is the athlete's own, so its history keeps waiting
        // for the pin to land.
        let pinned: BTreeSet<String> = entries
            .iter()
            .filter(|row| row.table == "section_pins")
            .filter_map(|row| string(&row.values, "section_id").map(str::to_owned))
            .collect();
        // A ledger row lands on the section holding the id it names, which a
        // section takes when its number places, so the ledger goes after
        // every number of the pass.
        // A number whose section the backed-up library still held, which
        // carries the section's type, goes before one of a section that had
        // left the list, so a retired section never takes the live section
        // on the ground it once covered.
        let (mut entries, named_rows): (Vec<RecordRow>, Vec<RecordRow>) = entries
            .into_iter()
            .partition(|row| !names_section_by_id(row));
        let first_retired = entries
            .iter()
            .position(is_retired_section_number)
            .unwrap_or(entries.len());
        let (held, retired): (Vec<RecordRow>, Vec<RecordRow>) = entries
            .split_off(first_retired)
            .into_iter()
            .partition(|row| !is_retired_section_number(row));
        entries.extend(held);
        entries.extend(retired);
        entries.extend(named_rows);
        let mut result = RestoreRecordResult::default();
        let mut pending = Vec::new();
        let mut missing = BTreeSet::new();
        let mut numbered = restored_numbers_from_conn(&self.db)?;
        let mut named = restored_names_from_conn(&self.db)?;
        let name_claims = route_name_claims(&self.db, &entries)?;
        // Every id the backed-up library showed is kept from the mints before
        // any ground forms, so this library never gives one to other ground.
        // A record that numbers its sections keeps every id its ledger and
        // pins name too, so a section that left its list is not minted for
        // other ground and the split or merge that names it reads as it did.
        let mut recorded = super::kept_ids::KeptIds::default();
        for row in &entries {
            match number_row(row) {
                Some((NumberStore::Sections, id, _)) => {
                    recorded.sections.insert(id.to_string());
                }
                Some((NumberStore::Routes, id, _)) => {
                    recorded.routes.insert(id.to_string());
                }
                None => {}
            }
        }
        if !recorded.sections.is_empty() {
            recorded.sections.extend(recorded_section_ids(&entries));
        }
        super::kept_ids::keep_ids(&self.db, &recorded).map_err(|e| e.to_string())?;
        // A record that puts each section's type on its number tells the
        // sections it showed from those that had left its list.
        let types_numbers = entries.iter().any(|row| {
            row.table == "section_numbers" && string(&row.values, "section_type").is_some()
        });
        // What holds a ledger row back in this pass. A number whose ground is
        // cut and went to another section holds nothing back: it is not
        // coming.
        let mut held = HeldBack::default();
        // Whether the pass has reached the ledger rows, which follow every
        // number.
        let mut ledger_checked = false;
        // The ledger lands once the restore has landed every ride its record
        // was cut from, whole and in the record's order.
        let replaying = replaying(&self.db).map_err(|e| e.to_string())?;
        let remaining_history: Vec<RecordRow> = entries
            .iter()
            .filter(|row| row.table == "section_history")
            .cloned()
            .collect();
        // The local routes this pass gave their recorded id, so a name claimed
        // under the local id lands on the route under its kept one.
        let mut kept_routes: BTreeMap<String, String> = BTreeMap::new();
        let mut routes_touched = false;
        let mut sessions_touched = false;
        let mut unavailable = id_set_from_conn(&self.db, UNAVAILABLE_KEY)?;
        let unavailable_before = unavailable.len();
        let garmin_backfill_done =
            crate::net::garmin::pull::checkpoint(&self.db, crate::net::garmin::pull::BACKFILL_DONE)
                .is_some();
        let imported_names: BTreeSet<String> = entries
            .iter()
            .filter_map(|row| match row.table.as_str() {
                "section_intents" if string(&row.values, "kind") == Some("named") => {
                    string(&row.values, "id").map(|id| format!("{RESTORED_INTENT_PREFIX}{id}"))
                }
                "sections" if string(&row.values, "section_type") != Some("custom") => {
                    string(&row.values, "id")
                        .map(|id| format!("{RESTORED_INTENT_PREFIX}section_{id}"))
                }
                _ => None,
            })
            .collect();
        for (index, row) in entries.into_iter().enumerate() {
            if !super::record_backup::travels(&row.table) {
                log::warn!(
                    "[record] Skipped a {} row, which no library imports",
                    row.table
                );
                continue;
            }
            for id in record_activity_ids(&row) {
                if self.has_activity(&id) {
                    continue;
                }
                let owed_as = match owes(&self.db, &id, fetch_refs.get(&id))? {
                    Owed::Fetch(upstream) if !unavailable.contains(&upstream) => Some(upstream),
                    Owed::Garmin if !garmin_backfill_done => continue,
                    _ => None,
                };
                if let Some(upstream) = owed_as {
                    missing.insert(upstream);
                } else if settled
                    || (garmin_id_of_source_key(&id).is_some() && garmin_backfill_done)
                {
                    // Written at once: this row's own cut reads the stored set.
                    // A Garmin key arrives only through the backfill, so once
                    // that is done no pack or archive ride can bring it.
                    if unavailable.insert(id) {
                        self.write_id_set(UNAVAILABLE_KEY, &unavailable)?;
                    }
                }
                // Otherwise an imported or recorded ride may still arrive
                // with the packs or archive rides that follow the record, so
                // its rows wait and detection's settling pass decides.
            }
            routes_touched |= matches!(row.table.as_str(), "route_names" | "route_numbers");
            sessions_touched |=
                super::strength_sessions::SESSION_TABLES.contains(&row.table.as_str());
            if is_number_row(&row) {
                if !self.place_number(
                    &row,
                    &mut numbered,
                    &mut kept_routes,
                    &mut named,
                    types_numbers,
                )? {
                    if !cut_owed
                        && self.ground_never_places(&row, &pinned, settled, &unavailable)?
                    {
                        release_held_number(&self.db, &row)?;
                    } else {
                        if let Some((NumberStore::Sections, id, _)) = number_row(&row)
                            && !self.ground_cut(&row)?
                        {
                            held.numbers.insert(id.to_string());
                        }
                        pending.push(row);
                    }
                }
                continue;
            }
            if row.table == "route_names" {
                match self.place_route_name(index, &name_claims, &mut named, &kept_routes)? {
                    NamePlacement::Placed => result.placed += 1,
                    NamePlacement::Merged => result.names_not_restored += 1,
                    NamePlacement::Waiting => pending.push(row),
                }
                continue;
            }
            if names_section_by_id(&row) && replaying {
                pending.push(row);
                continue;
            }
            if names_section_by_id(&row) && !ledger_checked {
                ledger_checked = true;
                // A section's recorded ledger lands whole and in the record's
                // order, so a row whose line is not here yet holds back every
                // row of its section.
                held.ledgers = self.unready_ledgers(&remaining_history, &held)?;
            }
            if self.place_record_row(&row, &mut result.names_not_restored, &held)? {
                result.placed += 1;
            } else if !cut_owed
                && self.history_never_places(&row, &pinned, settled, &unavailable)?
            {
                result.not_restored += 1;
            } else {
                pending.push(row);
            }
        }
        if routes_touched {
            self.apply_route_names().map_err(|e| e.to_string())?;
            // The map's line layer carries each route's number, which a placed
            // number has just changed under it.
            super::route_lines::rebuild(&self.db).map_err(|e| e.to_string())?;
        }
        if sessions_touched {
            self.project_recorded_sessions()
                .map_err(|e| e.to_string())?;
        }
        if pending.iter().any(is_number_row) {
            let held: Vec<(NumberStore, String, u32)> = numbered
                .into_iter()
                .map(|((store, local), number)| (store, local, number))
                .collect();
            self.set_setting(
                RESTORED_NUMBERS_KEY,
                &serde_json::to_string(&held).map_err(|e| e.to_string())?,
            )
            .map_err(|e| e.to_string())?;
        } else {
            self.delete_setting(RESTORED_NUMBERS_KEY)
                .map_err(|e| e.to_string())?;
        }
        if pending.iter().any(|row| row.table == "route_names") {
            self.set_setting(
                RESTORED_NAMES_KEY,
                &serde_json::to_string(&named).map_err(|e| e.to_string())?,
            )
            .map_err(|e| e.to_string())?;
        } else {
            self.delete_setting(RESTORED_NAMES_KEY)
                .map_err(|e| e.to_string())?;
        }
        let unresolved_names: BTreeSet<String> = self
            .get_named_corridors()
            .into_iter()
            .filter(|corridor| corridor.section_id.is_none())
            .map(|corridor| corridor.intent_id)
            .collect();
        let restored_unresolved_names = imported_names.intersection(&unresolved_names).count();
        result.placed = result
            .placed
            .saturating_sub(restored_unresolved_names as u32);
        // A held number is not a decision left to place: the athlete has
        // nothing to do about it, and it lands with its ground.
        let waiting = pending.iter().filter(|row| !is_number_row(row)).count();
        result.unplaced = (waiting + restored_unresolved_names) as u32;
        let mut owed = id_set_from_conn(&self.db, OWED_KEY)?;
        owed.extend(missing.iter().cloned());
        // An earlier build owed device keys too, and the server never had them.
        unavailable.extend(
            owed.iter()
                .filter(|id| !names_upstream_activity(id))
                .cloned(),
        );
        owed.retain(|id| !unavailable.contains(id) && !self.has_activity(id));
        self.write_id_set(OWED_KEY, &owed)?;
        if unavailable.len() != unavailable_before {
            self.write_id_set(UNAVAILABLE_KEY, &unavailable)?;
        }
        if result.not_restored > 0 {
            let total = self.not_restored_history_count()? + result.not_restored;
            self.set_setting(NOT_RESTORED_KEY, &total.to_string())
                .map_err(|e| e.to_string())?;
        }
        if result.names_not_restored > 0 {
            let total = self.not_restored_name_count()? + result.names_not_restored;
            self.set_setting(NAMES_NOT_RESTORED_KEY, &total.to_string())
                .map_err(|e| e.to_string())?;
        }
        result.missing_activity_ids = missing.into_iter().collect();
        self.set_setting(
            PENDING_KEY,
            &serde_json::to_string(&pending).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;
        Ok(result)
    }

    fn place_record_row(
        &mut self,
        row: &RecordRow,
        names_dropped: &mut u32,
        held: &HeldBack,
    ) -> Result<bool, String> {
        match row.table.as_str() {
            "settings" => {
                let (Some(key), Some(value)) =
                    (string(&row.values, "key"), string(&row.values, "value"))
                else {
                    return Ok(false);
                };
                // Earlier builds kept the Garmin connector as a flag, and a
                // record they wrote carries it; the library's sources hold it now.
                if key == super::settings::settings_keys::GARMIN_CONNECTOR_ENABLED {
                    super::library_sources::place(
                        &self.db,
                        &super::library_sources::PlacedSource {
                            kind: super::library_sources::FfiSourceKind::Garmin,
                            scheme: Some(super::library_sources::FfiSourceScheme::PersonalKey),
                            account_ref: None,
                            enabled: value == "true",
                            added_at: chrono::Utc::now().timestamp(),
                            removed_at: None,
                        },
                    )
                    .map_err(|e| e.to_string())?;
                    return Ok(true);
                }
                // A key a backup never carries is dropped as placed, so the
                // import does not wait on it.
                if !super::record_backup::is_record_setting(key) {
                    log::info!("[RecordRestore] Skipped setting {key}, not carried by a backup");
                    return Ok(true);
                }
                if self.is_held_section_config_key(key) {
                    log::info!(
                        "[RecordRestore] Skipped setting {key}, held while the cutover is owed"
                    );
                    return Ok(true);
                }
                self.set_setting(key, value).map_err(|e| e.to_string())?;
                if key == super::settings::settings_keys::THRESHOLD_OVERRIDES {
                    super::fitness::sport_settings::adopt_legacy_overrides(&self.db)
                        .map_err(|e| e.to_string())?;
                }
                Ok(true)
            }
            "athlete_thresholds" => {
                let (Some(key), Some(field), Some(value)) = (
                    string(&row.values, "sport_key"),
                    string(&row.values, "field"),
                    row.values.get("value").and_then(Value::as_f64),
                ) else {
                    return Ok(false);
                };
                // A backup made before the column carried the athlete's rows only.
                super::fitness::sport_settings::place_threshold_row(
                    &self.db,
                    string(&row.values, "source").unwrap_or("athlete"),
                    key,
                    field,
                    value,
                    integer(&row.values, "effective_from"),
                    integer(&row.values, "set_at").unwrap_or(0),
                )
                .map_err(|e| e.to_string())
            }
            "profile_values" => {
                let (Some(source), Some(field), Some(value)) = (
                    string(&row.values, "source"),
                    string(&row.values, "field"),
                    string(&row.values, "value"),
                ) else {
                    return Ok(false);
                };
                super::profile::place(
                    &self.db,
                    source,
                    field,
                    value,
                    integer(&row.values, "seen_at").unwrap_or(0),
                    chrono::Local::now().date_naive(),
                )
                .map_err(|e| e.to_string())
            }
            "sport_settings" => {
                let Some(data) = string(&row.values, "data") else {
                    return Ok(false);
                };
                // A sync that ran since the backup holds newer figures.
                self.db
                    .execute(
                        "INSERT INTO sport_settings (id, data, updated_at) VALUES ('current', ?1, ?2)
                         ON CONFLICT(id) DO UPDATE SET data = excluded.data,
                             updated_at = excluded.updated_at
                         WHERE excluded.updated_at > sport_settings.updated_at",
                        params![data, integer(&row.values, "updated_at").unwrap_or(0)],
                    )
                    .map_err(|e| e.to_string())?;
                Ok(true)
            }
            "zone_settings" => {
                let (Some(key), Some(kind), Some(bounds)) = (
                    string(&row.values, "sport_key"),
                    string(&row.values, "kind"),
                    string(&row.values, "bounds_json"),
                ) else {
                    return Ok(false);
                };
                super::fitness::zone_settings::place_zone_row(
                    &self.db,
                    key,
                    kind,
                    bounds,
                    integer(&row.values, "set_at").unwrap_or(0),
                )
                .map_err(|e| e.to_string())
            }
            "section_intents" => {
                let (Some(id), Some(kind), Some(points)) = (
                    string(&row.values, "id"),
                    string(&row.values, "kind"),
                    intent_line(row)?,
                ) else {
                    return Ok(false);
                };
                if points.len() < 2 {
                    return Ok(false);
                }
                self.db
                    .execute(
                        "INSERT INTO section_intents (id, kind, polyline_blob, name, sport_type, created_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, COALESCE(?6, datetime('now')))
                     ON CONFLICT(id, kind) DO UPDATE SET polyline_blob = excluded.polyline_blob,
                         polyline_json = NULL,
                         name = excluded.name, sport_type = excluded.sport_type",
                        params![
                            format!("{RESTORED_INTENT_PREFIX}{id}"),
                            kind,
                            codec::serialize_track_points(&points),
                            string(&row.values, "name"),
                            string(&row.values, "sport_type"),
                            string(&row.values, "created_at")
                        ],
                    )
                    .map_err(|e| e.to_string())?;
                Ok(true)
            }
            "section_pins" => self.place_pin(row),
            "heatmap_hidden_activities" => {
                let Some(activity_id) = string(&row.values, "activity_id") else {
                    return Ok(false);
                };
                self.set_heatmap_hidden_at(
                    &[activity_id.to_string()],
                    true,
                    integer(&row.values, "hidden_at"),
                )
                .map_err(|e| e.to_string())?;
                Ok(true)
            }
            "activity_edits" => {
                let Some(activity_id) = string(&row.values, "activity_id") else {
                    return Ok(false);
                };
                let edit = super::activity_edits::ActivityEdit {
                    name: string(&row.values, "name").map(str::to_owned),
                    sport: string(&row.values, "sport").map(str::to_owned),
                    description: string(&row.values, "description").map(str::to_owned),
                    rpe: integer(&row.values, "rpe").and_then(|rpe| u32::try_from(rpe).ok()),
                };
                // A field a later build could not read is dropped as placed,
                // rather than holding the import.
                let Ok(edit) = super::activity_edits::checked(&edit) else {
                    return Ok(true);
                };
                // What the source last said, as the row kept it. A record from
                // before those columns carries none, and the body supplies them.
                let source = super::activity_edits::ActivityEdit {
                    name: string(&row.values, "source_name").map(str::to_owned),
                    sport: string(&row.values, "source_sport").map(str::to_owned),
                    description: string(&row.values, "source_description").map(str::to_owned),
                    rpe: super::activity_edits::rpe_of(
                        row.values.get("source_rpe").and_then(Value::as_f64),
                    ),
                };
                super::activity_edits::place(
                    &self.db,
                    activity_id,
                    &edit,
                    &source,
                    integer(&row.values, "edited_at").unwrap_or(0),
                )
                .map_err(|e| e.to_string())?;
                Ok(true)
            }
            "activity_labels" => {
                let (Some(activity_id), Some(label)) = (
                    string(&row.values, "activity_id"),
                    string(&row.values, "label"),
                ) else {
                    return Ok(false);
                };
                // A label a later build could not read is dropped as placed,
                // rather than holding the import.
                super::activity_labels::place(
                    &self.db,
                    activity_id,
                    label,
                    integer(&row.values, "added_at").unwrap_or(0),
                )
                .map_err(|e| e.to_string())?;
                Ok(true)
            }
            "saved_views" => {
                let (Some(id), Some(name), Some(address)) = (
                    string(&row.values, "id"),
                    string(&row.values, "name"),
                    string(&row.values, "address"),
                ) else {
                    return Ok(false);
                };
                super::saved_views::place(
                    &self.db,
                    id,
                    name,
                    address,
                    (
                        integer(&row.values, "created_at").unwrap_or(0),
                        integer(&row.values, "updated_at").unwrap_or(0),
                    ),
                )
            }
            "library_sources" => {
                use super::library_sources::{FfiSourceKind, FfiSourceScheme, PlacedSource};
                // A kind this build does not know is dropped as placed.
                let Some(kind) = string(&row.values, "kind").and_then(FfiSourceKind::parse) else {
                    return Ok(true);
                };
                super::library_sources::place(
                    &self.db,
                    &PlacedSource {
                        kind,
                        scheme: string(&row.values, "scheme").and_then(FfiSourceScheme::parse),
                        account_ref: string(&row.values, "account_ref"),
                        enabled: integer(&row.values, "enabled").unwrap_or(0) != 0,
                        added_at: integer(&row.values, "added_at")
                            .unwrap_or_else(|| chrono::Utc::now().timestamp()),
                        removed_at: integer(&row.values, "removed_at"),
                    },
                )
                .map_err(|e| e.to_string())?;
                Ok(true)
            }
            "exercise_set_corrections" => {
                let (Some(activity_id), Some(set_order), Some(from_category), Some(category)) = (
                    string(&row.values, "activity_id"),
                    integer(&row.values, "set_order"),
                    integer(&row.values, "from_category"),
                    integer(&row.values, "exercise_category"),
                ) else {
                    return Ok(false);
                };
                let Ok(set_order) = u32::try_from(set_order) else {
                    return Ok(false);
                };
                super::exercise_corrections::place(
                    &self.db,
                    activity_id,
                    set_order,
                    &super::exercise_corrections::PlacedCorrection {
                        from: (from_category, integer(&row.values, "from_name")),
                        chosen: (category, integer(&row.values, "exercise_name")),
                        corrected_at: integer(&row.values, "corrected_at")
                            .unwrap_or_else(|| chrono::Utc::now().timestamp()),
                    },
                )
                .map_err(|e| e.to_string())?;
                Ok(true)
            }
            table if super::strength_sessions::SESSION_TABLES.contains(&table) => {
                self.place_strength_session_row(row)
            }
            "manual_entries" => {
                use super::manual_entries::StoredEntry;
                let (Some(activity_id), Some(sport), Some(name), Some(start), Some(elapsed)) = (
                    string(&row.values, "activity_id"),
                    string(&row.values, "sport"),
                    string(&row.values, "name"),
                    integer(&row.values, "start_time"),
                    integer(&row.values, "elapsed_s"),
                ) else {
                    return Ok(false);
                };
                let figure = |key: &str| row.values.get(key).and_then(Value::as_f64);
                super::manual_entries::place(
                    &self.db,
                    &StoredEntry {
                        activity_id: activity_id.to_owned(),
                        recording_id: string(&row.values, "recording_id").map(str::to_owned),
                        sport: sport.to_owned(),
                        name: name.to_owned(),
                        start_time: start,
                        utc_offset_s: integer(&row.values, "utc_offset_s"),
                        elapsed_s: elapsed,
                        moving_s: integer(&row.values, "moving_s"),
                        distance_m: figure("distance_m"),
                        elevation_gain_m: figure("elevation_gain_m"),
                        avg_heartrate_bpm: figure("avg_heartrate_bpm"),
                        description: string(&row.values, "description").map(str::to_owned),
                        trainer: integer(&row.values, "trainer").unwrap_or(0) != 0,
                        commute: integer(&row.values, "commute").unwrap_or(0) != 0,
                    },
                    integer(&row.values, "created_at").unwrap_or(0),
                )
                .map_err(|e| e.to_string())?;
                Ok(true)
            }
            "recordings" => self.place_recording_words(row),
            "section_forced_matches" => self.place_forced_match(row),
            "section_history"
                if integer(&row.values, super::record_backup::DEPARTED) == Some(1) =>
            {
                self.place_departed_history(row)
            }
            "section_history" => self.place_history(row, held),
            super::record_backup::LEGACY_SECTION_NAME
            | super::record_backup::LEGACY_SECTION_DISABLED
            | super::record_backup::LEGACY_SECTION_SUPERSEDED => {
                // The legacy file carries only an old section ID. Keep its name
                // or state pending until a recovery route can identify the ground.
                Ok(false)
            }
            "sections" => self.place_section(row, names_dropped),
            "section_activities" => self.place_section_exclusion(row),
            "activity_matches" => self.place_route_exclusion(row),
            "route_groups" => self.place_route_reference(row),
            _ => Ok(false),
        }
    }

    /// The file names a restored recording's row takes: the FIT when the ride's
    /// kept original holds it, and a manual entry's body once it is written
    /// back to the documents directory. Neither when the bytes cannot be had,
    /// and then the row is not offered to the upload queue.
    fn restored_files(&self, id: &str, kind: &str, ride: &str) -> (Option<String>, Option<String>) {
        if kind == "manual" {
            return (None, None);
        }
        let kept = matches!(super::originals::original_of(&self.db, ride), Ok(Some(_)));
        (kept.then(|| format!("{RECORDINGS_DIR}/{id}.fit")), None)
    }

    /// The typed values of a restored manual recording, under its ride's key.
    /// A record written before they were a table carries the body as text,
    /// which is read into a row. Whether the recording now holds its values.
    fn restore_manual_values(
        &self,
        id: &str,
        ride: &str,
        start_ms: i64,
        row: &RecordRow,
    ) -> Result<bool, String> {
        use super::manual_entries as entries;
        if let Some(body) = string(&row.values, "manual_body") {
            entries::adopt_body_under(&self.db, ride, id, start_ms, start_ms, body);
        }
        entries::rekey(&self.db, id, ride).map_err(|e| e.to_string())?;
        self.db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM manual_entries WHERE recording_id = ?1)",
                params![id],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())
    }

    /// Put the measured columns of a recording this library holds back, by
    /// id. A recording it does not hold yet keeps the row waiting, so it takes
    /// them with its words.
    fn place_recording_figures(&self, id: &str, row: &RecordRow) -> Result<bool, String> {
        let held: Option<(Option<String>, i64, String)> = self
            .db
            .query_row(
                "SELECT engine_activity_id, start_time, kind FROM recordings WHERE id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        let Some((ride, start, kind)) = held else {
            return Ok(false);
        };
        for column in measured_columns().iter().filter(|c| **c != "manual_body") {
            if let Some(value) = row.values.get(*column) {
                self.db
                    .execute(
                        &format!("UPDATE recordings SET {column} = ?1 WHERE id = ?2"),
                        params![value.as_f64(), id],
                    )
                    .map_err(|e| e.to_string())?;
            }
        }
        if kind == "manual"
            && let Some(ride) = ride
        {
            self.restore_manual_values(id, &ride, start, row)?;
        }
        Ok(true)
    }

    /// Put a recording's name, notes, effort and paired workout back.
    ///
    /// A recording this library holds takes the four on its row. One it does
    /// not hold is placed once the ride it names is stored, matched by the
    /// recording's own id, the key a recording is written under, or the id
    /// intervals.icu knows it by. A row that places is marked uploaded when
    /// intervals.icu has the ride. Otherwise it is offered to the upload queue
    /// again when the record says the upload was owed and the ride's kept
    /// original (or a manual entry's carried body) can be sent, and is local
    /// only when not.
    fn place_recording_words(&self, row: &RecordRow) -> Result<bool, String> {
        let Some(id) = string(&row.values, "id") else {
            return Ok(false);
        };
        if !row.values.contains_key("name") {
            return self.place_recording_figures(id, row);
        }
        let words = params![
            string(&row.values, "name").unwrap_or_default(),
            string(&row.values, "notes"),
            integer(&row.values, "rpe"),
            integer(&row.values, "paired_event_id"),
            id,
        ];
        let updated = self
            .db
            .execute(
                "UPDATE recordings SET name = ?1, notes = ?2, rpe = ?3, paired_event_id = ?4
                 WHERE id = ?5",
                words,
            )
            .map_err(|e| e.to_string())?;
        if updated > 0 {
            return Ok(true);
        }
        // A record carries its ride's intervals.icu upload as `state` and
        // `upstream_ref`; one written before the upload was its own row
        // carries the recording's `upload_status` and `intervals_activity_id`.
        let upstream = string(&row.values, "upstream_ref")
            .or_else(|| string(&row.values, "intervals_activity_id"));
        let recorded_state =
            string(&row.values, "state").or_else(|| string(&row.values, "upload_status"));
        let ride: Option<String> = self
            .db
            .query_row(
                concat!(
                    "SELECT id FROM activities
                 WHERE id = ?1 OR id = 'local-' || ?1 OR id = 'local-recording-' || ?1
                    OR (?2 IS NOT NULL AND (id = ?2 OR id = ",
                    crate::persistence::ride_sources::intervals_holder_sql!("?2"),
                    "))
                 UNION ALL
                 SELECT activity_id FROM activity_bodies
                 WHERE activity_id = ?1 OR activity_id = 'local-' || ?1
                    OR activity_id = 'local-recording-' || ?1
                    OR (?2 IS NOT NULL AND activity_id = ?2)
                 LIMIT 1"
                ),
                params![id, upstream],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        let Some(ride) = ride else {
            return Ok(false);
        };
        let start = integer(&row.values, "start_time").unwrap_or_default();
        let kind = string(&row.values, "kind").unwrap_or("fit");
        let figure = |key: &str| row.values.get(key).and_then(Value::as_f64);
        let (fit_path, streams_path) = self.restored_files(id, kind, &ride);
        let holds_values = kind == "manual" && self.restore_manual_values(id, &ride, start, row)?;
        let owes_upload = upstream.is_none()
            && (fit_path.is_some() || streams_path.is_some() || holds_values)
            && matches!(
                recorded_state,
                Some("pending" | "uploading" | "failed" | "permissionBlocked")
            );
        let status = if upstream.is_some() {
            "uploaded"
        } else if owes_upload {
            "pending"
        } else {
            "localOnly"
        };
        let rpe = integer(&row.values, "rpe");
        let athlete = string(&row.values, "athlete_id");
        // A record from before the column carries none, and its ride is as reconciled as
        // any the engine wrote.
        let reconciled = integer(&row.values, "engine_reconciled").is_none_or(|v| v != 0);
        // The upload is the ride's `ride_uploads` row.
        self.db
            .execute(
                "INSERT INTO recordings (id, kind, fit_path, streams_path, activity_type, name,
                     start_time, duration_seconds, distance_meters, elevation_gain, avg_heartrate,
                     paired_event_id, created_at, engine_activity_id, athlete_id,
                     notes, rpe)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?7, ?13, ?14,
                     ?15, ?16)",
                params![
                    id,
                    kind,
                    fit_path.unwrap_or_default(),
                    streams_path,
                    string(&row.values, "activity_type").unwrap_or("Ride"),
                    string(&row.values, "name").unwrap_or_default(),
                    start,
                    figure("duration_seconds").unwrap_or(0.0),
                    figure("distance_meters").unwrap_or(0.0),
                    figure("elevation_gain"),
                    figure("avg_heartrate"),
                    integer(&row.values, "paired_event_id"),
                    ride,
                    athlete,
                    string(&row.values, "notes"),
                    rpe,
                ],
            )
            .map_err(|e| e.to_string())?;
        let key = super::ride_uploads::UploadKey::new(
            &ride,
            super::ride_uploads::INTERVALS,
            athlete.unwrap_or_default(),
        );
        super::ride_uploads::open(
            &self.db,
            &super::ride_uploads::RideUpload {
                upstream_ref: upstream.map(str::to_owned),
                linked: reconciled,
                effort_sent: !(owes_upload && rpe.is_some()),
                ..super::ride_uploads::RideUpload::new(&key, status)
            },
        )
        .map_err(|e| e.to_string())?;
        ride_sources::record(
            &self.db,
            &ride,
            ride_sources::PHONE,
            "",
            id,
            chrono::Utc::now().timestamp(),
        )
        .map_err(|e| e.to_string())?;
        Ok(true)
    }

    /// The restored name of a section, or none where the library already shows
    /// it elsewhere: the local name stays and the loss is counted.
    fn restorable_section_name(
        &self,
        row: &RecordRow,
        ground: &[GpsPoint],
        names_dropped: &mut u32,
    ) -> Option<String> {
        let name = string(&row.values, "name")?;
        if self.check_new_section_name(ground, name).is_err() {
            *names_dropped += 1;
            return None;
        }
        Some(name.to_owned())
    }

    fn place_section(&mut self, row: &RecordRow, names_dropped: &mut u32) -> Result<bool, String> {
        let Some(ground) = row.ground.as_ref() else {
            return Ok(false);
        };
        if integer(&row.values, "disabled") == Some(1)
            && string(&row.values, "superseded_by").is_none()
        {
            return self.place_removed_section(row, ground);
        }
        let user_defined = integer(&row.values, "is_user_defined") == Some(1)
            || string(&row.values, "original_polyline_json").is_some();
        if string(&row.values, "section_type") == Some("auto") && user_defined {
            let Some(points) = ground_line(&self.db, ground) else {
                return Ok(false);
            };
            if matching_section(&self.db, &points, MatchScope::UserAuto)?.is_some() {
                return Ok(true);
            }
            let Some(sport_type) = string(&row.values, "sport_type") else {
                return Ok(false);
            };
            let original = original_line(row)?;
            if original.as_ref().is_some_and(|undo| undo.len() < 2) {
                return Ok(false);
            }
            let name = self.restorable_section_name(row, &points, names_dropped);
            let params = crate::sections::CreateSectionParams {
                sport_type: sport_type.to_string(),
                polyline: points,
                distance_meters: row
                    .values
                    .get("distance_meters")
                    .and_then(Value::as_f64)
                    .unwrap_or(0.0),
                name,
                source_activity_id: None,
                start_index: None,
                end_index: None,
            };
            let id = self.create_section(params)?;
            self.db
                .execute(
                    "UPDATE sections SET original_polyline_blob = ?1,
                     representative_activity_id = ?2, rep_start_index = ?3,
                     rep_end_index = ?4, rep_reversed = ?5 WHERE id = ?6",
                    params![
                        original.as_deref().map(codec::serialize_track_points),
                        ground.rep_activity_id,
                        ground.rep_start_index,
                        ground.rep_end_index,
                        ground.rep_reversed,
                        id
                    ],
                )
                .map_err(|e| e.to_string())?;
            return Ok(true);
        }
        if string(&row.values, "section_type") != Some("custom") {
            let Some(name) = string(&row.values, "name") else {
                return Ok(false);
            };
            let Some(points) = ground_line(&self.db, ground) else {
                return Ok(false);
            };
            if self
                .restorable_section_name(row, &points, names_dropped)
                .is_none()
            {
                return Ok(true);
            }
            let source_id = string(&row.values, "id").unwrap_or("unnamed");
            self.db
                .execute(
                    "INSERT INTO section_intents (id, kind, polyline_blob, name, sport_type)
                 VALUES (?1, 'named', ?2, ?3, ?4)
                 ON CONFLICT(id, kind) DO UPDATE SET name = excluded.name,
                     polyline_blob = excluded.polyline_blob, polyline_json = NULL",
                    params![
                        format!("{RESTORED_INTENT_PREFIX}section_{source_id}"),
                        codec::serialize_track_points(&points),
                        name,
                        string(&row.values, "sport_type")
                    ],
                )
                .map_err(|e| e.to_string())?;
            return Ok(true);
        }
        let Some(CutGround {
            source,
            range,
            points,
        }) = cut_line(&self.db, ground)
        else {
            return Ok(false);
        };
        if matching_section(&self.db, &points, MatchScope::Custom)?.is_some() {
            return Ok(true);
        }
        let Some(sport_type) = string(&row.values, "sport_type") else {
            return Ok(false);
        };
        let name = self.restorable_section_name(row, &points, names_dropped);
        let params = crate::sections::CreateSectionParams {
            sport_type: sport_type.to_string(),
            polyline: points,
            distance_meters: row
                .values
                .get("distance_meters")
                .and_then(Value::as_f64)
                .unwrap_or(0.0),
            name,
            source_activity_id: Some(source),
            start_index: range.map(|(start, _)| start),
            end_index: range.map(|(_, end)| end - 1),
        };
        self.create_section(params)?;
        Ok(true)
    }

    /// Put a section the athlete removed back as a removed section, under the
    /// id the record names. A removed section is no corridor detection cuts, so
    /// nothing on its ground stands in for it, and its ledger and number are
    /// placed on it by that id. The rides it held are matched afresh, then it
    /// leaves the list again.
    fn place_removed_section(
        &mut self,
        row: &RecordRow,
        ground: &RecordGround,
    ) -> Result<bool, String> {
        let (Some(id), Some(sport_type)) =
            (string(&row.values, "id"), string(&row.values, "sport_type"))
        else {
            return Ok(false);
        };
        let Some(points) = ground_line(&self.db, ground) else {
            return Ok(false);
        };
        let held: bool = self
            .db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM sections WHERE id = ?1)",
                [id],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        if held {
            return Ok(true);
        }
        let mut columns: Vec<String> = Vec::new();
        let mut values: Vec<rusqlite::types::Value> = Vec::new();
        let mut statement = self
            .db
            .prepare("SELECT name FROM pragma_table_info('sections')")
            .map_err(|e| e.to_string())?;
        let names = statement
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(|e| e.to_string())?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|e| e.to_string())?;
        drop(statement);
        let original = original_line(row)?;
        for name in names {
            let value = match name.as_str() {
                "polyline_blob" => {
                    rusqlite::types::Value::Blob(codec::serialize_track_points(&points))
                }
                "original_polyline_blob" => original
                    .as_deref()
                    .map_or(rusqlite::types::Value::Null, |line| {
                        rusqlite::types::Value::Blob(codec::serialize_track_points(line))
                    }),
                "superseded_by" => continue,
                _ => match row.values.get(&name) {
                    Some(Value::String(text)) => rusqlite::types::Value::Text(text.clone()),
                    Some(Value::Number(n)) => n.as_i64().map_or_else(
                        || rusqlite::types::Value::Real(n.as_f64().unwrap_or_default()),
                        rusqlite::types::Value::Integer,
                    ),
                    Some(Value::Bool(b)) => rusqlite::types::Value::Integer(i64::from(*b)),
                    Some(Value::Null) => rusqlite::types::Value::Null,
                    _ => continue,
                },
            };
            columns.push(name);
            values.push(value);
        }
        let marks = vec!["?"; columns.len()].join(", ");
        self.db
            .execute(
                &format!(
                    "INSERT INTO sections ({}) VALUES ({marks})",
                    columns.join(", ")
                ),
                rusqlite::params_from_iter(values),
            )
            .map_err(|e| e.to_string())?;
        self.rescan_section_rides(id, &points, sport_type)?;
        Ok(true)
    }

    /// Place a ledger row of a section that left the list under the id it
    /// names. Such a section has no other on its ground that it can be placed
    /// on, and a retired one has no row at all.
    fn place_departed_history(&self, row: &RecordRow) -> Result<bool, String> {
        let (Some(section_id), Some(at), Some(kind)) = (
            string(&row.values, "section_id"),
            string(&row.values, "at"),
            string(&row.values, "kind"),
        ) else {
            return Ok(false);
        };
        let details = string(&row.values, "details");
        let version = match (
            integer(&row.values, "geometry_version"),
            row.ground.as_ref(),
        ) {
            (Some(imported), Some(ground)) => ground_line(&self.db, ground)
                .map(|points| {
                    store_restored_geometry(
                        &self.db,
                        section_id,
                        imported,
                        Some(at),
                        ground,
                        &points,
                        true,
                    )
                })
                .transpose()?,
            _ => None,
        };
        let placed: bool = self
            .db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM section_history WHERE section_id = ?1 AND at = ?2
                     AND kind = ?3 AND details IS ?4 AND geometry_version IS ?5)",
                params![section_id, at, kind, details, version],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        if !placed {
            sections::history::append_history_on(
                &self.db,
                section_id,
                kind,
                details,
                version,
                Some(at),
            )
            .map_err(|e| e.to_string())?;
        }
        Ok(true)
    }

    /// Give a restored route name to the local route on its ground.
    ///
    /// A local route takes one restored name per restore, whichever pass
    /// placed it. Where the grouping here merged routes the backed-up library
    /// kept apart, the name whose old route matches the local one closest is
    /// written, and the others are given up on rather than written over it.
    /// A name equal to the one the route took is not lost, so it counts as
    /// placed.
    fn place_route_name(
        &self,
        index: usize,
        claims: &RouteNameClaims,
        named: &mut BTreeMap<String, String>,
        kept_routes: &BTreeMap<String, String>,
    ) -> Result<NamePlacement, String> {
        let Some((claimed, name)) = claims.rows.get(&index) else {
            return Ok(NamePlacement::Waiting);
        };
        let route_id = kept_routes.get(claimed).unwrap_or(claimed);
        let taken = match named.get(route_id) {
            Some(taken) => Some(taken.as_str()),
            None => claims
                .winners
                .get(claimed)
                .filter(|(_, winner)| *winner != index)
                .and_then(|(_, winner)| claims.rows.get(winner))
                .map(|(_, winning)| winning.as_str()),
        };
        if let Some(taken) = taken {
            return Ok(if taken == name {
                NamePlacement::Placed
            } else {
                NamePlacement::Merged
            });
        }
        if self
            .route_name_shown_by_another(route_id, name)
            .map_err(|e| e.to_string())?
        {
            return Ok(NamePlacement::Merged);
        }
        self.db
            .execute(
                "INSERT INTO route_names (route_id, custom_name) VALUES (?, ?)
             ON CONFLICT(route_id) DO UPDATE SET custom_name = excluded.custom_name",
                params![route_id, name],
            )
            .map_err(|e| e.to_string())?;
        named.insert(route_id.clone(), name.clone());
        Ok(NamePlacement::Placed)
    }

    /// Give a restored number back to the route or section on its ground.
    ///
    /// Whatever local row holds the number now moves to the lowest free one
    /// in the same write, so no read sees two holders. With no ground here
    /// yet the number is held under the record's own key until it lands. A
    /// local row takes one restored number from a record, whichever pass
    /// placed it, so two old numbers whose ground resolves to it do not
    /// displace each other.
    ///
    /// The local row takes the record's id with its number, so every address
    /// that named it in the backed-up library opens the same ground here.
    fn place_number(
        &mut self,
        row: &RecordRow,
        numbered: &mut BTreeMap<(NumberStore, String), u32>,
        kept_routes: &mut BTreeMap<String, String>,
        named: &mut BTreeMap<String, String>,
        retired_held: bool,
    ) -> Result<bool, String> {
        let Some((store, source_id, number)) = number_row(row) else {
            return Ok(true);
        };
        let held = format!("{HELD_NUMBER_PREFIX}{}:{source_id}", store.kind());
        // A section that left the list keeps its number under its own id, which
        // its ledger and, when removed, its row are placed under.
        if store == NumberStore::Sections
            && integer(&row.values, super::record_backup::DEPARTED) == Some(1)
        {
            hold_number(&self.db, store, source_id, number)?;
            numbered.insert((store, source_id.to_string()), number);
            return Ok(true);
        }
        // A record from before that mark still tells a section that had left
        // its list by the type missing from its number. That number is held
        // off the mints and given to no ground: a section that forms there now
        // is not the one that left.
        if retired_held && is_retired_section_number(row) {
            hold_number(&self.db, store, &held, number)?;
            return Ok(true);
        }
        let claimed = |id: &str| {
            numbered
                .get(&(store, id.to_string()))
                .is_some_and(|restored| *restored != number)
        };
        let local = match (store, row.ground.as_ref()) {
            (_, None) => None,
            (NumberStore::Routes, Some(ground)) => {
                route_group_match(&self.db, ground, &claimed)?.map(|(id, _)| id)
            }
            (NumberStore::Sections, Some(ground)) => {
                let scope = number_scope(row);
                match ground_line(&self.db, ground) {
                    Some(points) => matching_unclaimed_section(&self.db, &points, scope, &claimed)?,
                    None => None,
                }
            }
        };
        let Some(local) = local else {
            hold_number(&self.db, store, &held, number)?;
            return Ok(false);
        };
        self.db
            .execute(
                &format!("DELETE FROM {} WHERE {} = ?1", store.table(), store.key()),
                [&held],
            )
            .map_err(|e| e.to_string())?;
        let local = if local == source_id {
            local
        } else {
            let kept = source_id.to_string();
            match store {
                NumberStore::Sections => self.keep_section_id(&local, &kept)?,
                NumberStore::Routes => {
                    self.keep_route_id(&local, &kept)?;
                    if let Some(name) = named.remove(&local) {
                        named.insert(kept.clone(), name);
                    }
                    kept_routes.insert(local.clone(), kept.clone());
                }
            }
            numbered.remove(&(store, local));
            kept
        };
        hold_number(&self.db, store, &local, number)?;
        if store == NumberStore::Sections {
            self.keep_recorded_birth(&local, row)?;
        }
        numbered.insert((store, local), number);
        Ok(true)
    }

    /// Give the section a restored number landed on the birth its number row
    /// carries, when that is earlier than the one this library stamped: it is
    /// the backed-up section, cut again here. A stamp that does not read as a
    /// time is left alone.
    fn keep_recorded_birth(&mut self, section_id: &str, row: &RecordRow) -> Result<(), String> {
        let Some(recorded) = string(&row.values, "created_at") else {
            return Ok(());
        };
        let Ok(recorded_at) = chrono::DateTime::parse_from_rfc3339(recorded) else {
            return Ok(());
        };
        let local: Option<String> = self
            .db
            .query_row(
                "SELECT created_at FROM sections WHERE id = ?1",
                [section_id],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?
            .flatten();
        let later_here = local
            .as_deref()
            .and_then(|local| chrono::DateTime::parse_from_rfc3339(local).ok())
            .is_none_or(|local_at| recorded_at < local_at);
        if !later_here {
            return Ok(());
        }
        self.db
            .execute(
                "UPDATE sections SET created_at = ?1 WHERE id = ?2",
                params![recorded, section_id],
            )
            .map_err(|e| e.to_string())?;
        // The registry is what a detect writes the row from, so it takes the
        // birth too, and the blob follows at once.
        let recorded = recorded.to_string();
        if self.edit_section(section_id, |section| {
            section.created_at = Some(recorded.clone());
        }) {
            self.section_identity_persist();
        }
        Ok(())
    }

    fn place_section_exclusion(&self, row: &RecordRow) -> Result<bool, String> {
        if integer(&row.values, "excluded") != Some(1) {
            return Ok(true);
        }
        let Some(ground) = row.ground.as_ref() else {
            return Ok(false);
        };
        let Some(points) = ground_line(&self.db, ground) else {
            return Ok(false);
        };
        let Some(section_id) = matching_section(&self.db, &points, MatchScope::Any)? else {
            return Ok(false);
        };
        let Some(activity_id) = string(&row.values, "activity_id") else {
            return Ok(false);
        };
        let Some(start) = integer(&row.values, "start_index") else {
            return Ok(false);
        };
        let changed = self.db.execute(
            "UPDATE section_activities SET excluded = 1 WHERE section_id = ?1 AND activity_id = ?2 AND start_index = ?3",
            params![section_id, activity_id, start],
        ).map_err(|e| e.to_string())?;
        Ok(changed > 0)
    }

    fn place_route_exclusion(&self, row: &RecordRow) -> Result<bool, String> {
        if integer(&row.values, "excluded") != Some(1) {
            return Ok(true);
        }
        let Some(route_id) = row
            .ground
            .as_ref()
            .map(|ground| route_group(&self.db, ground))
            .transpose()?
            .flatten()
        else {
            return Ok(false);
        };
        let Some(activity_id) = string(&row.values, "activity_id") else {
            return Ok(false);
        };
        let changed = self
            .db
            .execute(
                "UPDATE activity_matches SET excluded = 1 WHERE route_id = ?1 AND activity_id = ?2",
                params![route_id, activity_id],
            )
            .map_err(|e| e.to_string())?;
        Ok(changed > 0)
    }

    /// The athlete's choice of a route's reference ride, set on the route the
    /// row's ground resolves to. It waits while no route holds the ground or
    /// the chosen ride is not yet one of its members.
    fn place_route_reference(&self, row: &RecordRow) -> Result<bool, String> {
        let Some(representative_id) = string(&row.values, "representative_id") else {
            return Ok(false);
        };
        let Some(route_id) = row
            .ground
            .as_ref()
            .map(|ground| route_group(&self.db, ground))
            .transpose()?
            .flatten()
        else {
            return Ok(false);
        };
        self.place_chosen_representative(&route_id, representative_id)
    }

    fn place_pin(&mut self, row: &RecordRow) -> Result<bool, String> {
        let Some(ground) = row.ground.as_ref() else {
            return Ok(false);
        };
        let named = self.pinned_section(row)?;
        if ground_reference(ground).is_none() {
            return self.place_line_pin(row, ground, named);
        }
        let Some((reference, points)) = exact_line(&self.db, ground).or_else(|| {
            // A stored ride that no longer rebuilds the slice still lets the
            // carried line place, as an orphaned version.
            let reference = ground_reference(ground)?;
            let stored = self
                .db
                .query_row(
                    "SELECT 1 FROM gps_tracks WHERE activity_id = ?",
                    [reference.0],
                    |_| Ok(()),
                )
                .optional()
                .ok()
                .flatten()
                .is_some();
            stored
                .then(|| carried_line(ground))
                .flatten()
                .map(|points| (reference, points))
        }) else {
            return Ok(false);
        };
        let section_id = match named.map_or_else(
            || matching_section(&self.db, &points, MatchScope::Any),
            |id| Ok(Some(id)),
        )? {
            Some(id) => id,
            None => {
                let sport_type: Option<String> = self
                    .db
                    .query_row(
                        "SELECT sport_type FROM activities WHERE id = ?",
                        [reference.0],
                        |r| r.get(0),
                    )
                    .optional()
                    .map_err(|e| e.to_string())?;
                let Some(sport_type) = sport_type else {
                    return Ok(false);
                };
                let id = self.create_section(crate::sections::CreateSectionParams {
                    sport_type,
                    distance_meters: tracematch::matching::calculate_route_distance(&points),
                    polyline: points.clone(),
                    name: None,
                    source_activity_id: None,
                    start_index: None,
                    end_index: None,
                })?;
                self.db
                    .execute(
                        "UPDATE sections SET representative_activity_id = ?1,
                         rep_start_index = ?2, rep_end_index = ?3, rep_reversed = ?4,
                         geometry_source = 'exact'
                     WHERE id = ?5",
                        params![reference.0, reference.1, reference.2, reference.3, id],
                    )
                    .map_err(|e| e.to_string())?;
                id
            }
        };
        let Some(imported_version) = integer(&row.values, "version") else {
            return Ok(false);
        };
        place_restored_pin(
            &self.db,
            &section_id,
            imported_version,
            row,
            ground,
            &points,
        )?;
        Ok(true)
    }

    /// A consensus version names no ride, so its line is its only ground: it
    /// lands on the local section that line resolves to, or waits for one.
    fn place_line_pin(
        &mut self,
        row: &RecordRow,
        ground: &RecordGround,
        named: Option<String>,
    ) -> Result<bool, String> {
        let Some(points) = ground_line(&self.db, ground) else {
            return Ok(false);
        };
        let Some(section_id) = named.map_or_else(
            || matching_section(&self.db, &points, MatchScope::Any),
            |id| Ok(Some(id)),
        )?
        else {
            return Ok(false);
        };
        let Some(imported_version) = integer(&row.values, "version") else {
            return Ok(false);
        };
        place_restored_pin(
            &self.db,
            &section_id,
            imported_version,
            row,
            ground,
            &points,
        )?;
        Ok(true)
    }

    /// A force-match lands on the local section its ground resolves to, once
    /// the ride is here: the ride is cut at the forced bar and the record
    /// kept, with the time it was first attached.
    fn place_forced_match(&mut self, row: &RecordRow) -> Result<bool, String> {
        let Some(ground) = row.ground.as_ref() else {
            return Ok(false);
        };
        let (Some(activity_id), Some(forced_at)) = (
            string(&row.values, "activity_id"),
            integer(&row.values, "forced_at"),
        ) else {
            return Ok(false);
        };
        let Some(points) = ground_line(&self.db, ground) else {
            return Ok(false);
        };
        // A hand-cut section is told apart from a detected one lying on the
        // same road by the type the backup carries; a row without one takes
        // the hand-cut section first, then any.
        let section_id = match string(&row.values, "section_type") {
            Some("custom") => matching_section(&self.db, &points, MatchScope::Custom)?,
            Some(_) => matching_section(&self.db, &points, MatchScope::Any)?,
            None => match matching_section(&self.db, &points, MatchScope::Custom)? {
                Some(id) => Some(id),
                None => matching_section(&self.db, &points, MatchScope::Any)?,
            },
        };
        let Some(section_id) = section_id else {
            return Ok(false);
        };
        if !self.rematch_activity_to_section(activity_id, &section_id)? {
            return Ok(false);
        }
        self.db
            .execute(
                "INSERT INTO section_forced_matches (section_id, activity_id, forced_at)
                 VALUES (?1, ?2, ?3)
                 ON CONFLICT(section_id, activity_id) DO UPDATE SET forced_at = excluded.forced_at",
                params![section_id, activity_id, forced_at],
            )
            .map_err(|e| e.to_string())?;
        Ok(true)
    }

    /// Whether a history row can never be placed in this library, for a
    /// section the athlete never pinned. A row with no line to match, and none
    /// coming, never places. A row whose line is here places only on a section
    /// detection cuts over it, so it is given up once detection has cut the
    /// catalogue with its ride, or has settled when the row names no ride.
    fn history_never_places(
        &self,
        row: &RecordRow,
        pinned: &BTreeSet<String>,
        settled: bool,
        unavailable: &BTreeSet<String>,
    ) -> Result<bool, String> {
        if row.table == "section_forced_matches" {
            return Ok(row.ground.is_none());
        }
        if row.table != "section_history" {
            return Ok(false);
        }
        if string(&row.values, "at").is_none() || string(&row.values, "kind").is_none() {
            return Ok(!string(&row.values, "section_id").is_some_and(|id| pinned.contains(id)));
        }
        self.ground_never_places(row, pinned, settled, unavailable)
    }

    /// The ground rule history and section numbers share, for a section the
    /// athlete never pinned. Route numbers follow route groups, not cuts, so
    /// they keep waiting.
    fn ground_never_places(
        &self,
        row: &RecordRow,
        pinned: &BTreeSet<String>,
        settled: bool,
        unavailable: &BTreeSet<String>,
    ) -> Result<bool, String> {
        if !matches!(row.table.as_str(), "section_history" | "section_numbers")
            || string(&row.values, "section_id").is_some_and(|id| pinned.contains(id))
        {
            return Ok(false);
        }
        let Some(ground) = row.ground.as_ref() else {
            return Ok(true);
        };
        let ride = ground
            .rep_activity_id
            .as_deref()
            .filter(|id| !id.is_empty());
        let Some(points) = ground_line(&self.db, ground) else {
            return Ok(ride.is_none_or(|id| self.has_activity(id) || unavailable.contains(id)));
        };
        let detected = match ride {
            Some(id) if self.has_activity(id) || unavailable.contains(id) => {
                settled || self.processed_activity_ids.contains(id)
            }
            Some(_) => false,
            None => settled,
        };
        Ok(detected && matching_section(&self.db, &points, MatchScope::Any)?.is_none())
    }

    fn holds_section(&self, id: &str) -> Result<bool, String> {
        self.db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM sections WHERE id = ?1)",
                [id],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())
    }

    /// The section holding the id a recorded pin names, or none when the pin
    /// goes by ground. A pin does not wait for its section's number: a pinned
    /// section the catalogue no longer cuts comes back from its pin, and its
    /// number then lands on it.
    fn pinned_section(&self, row: &RecordRow) -> Result<Option<String>, String> {
        match string(&row.values, "section_id") {
            Some(id) if self.holds_section(id)? => Ok(Some(id.to_string())),
            _ => Ok(None),
        }
    }

    /// Whether a section of this library of the kind a section number looks
    /// for covers the ground it names.
    fn ground_cut(&self, row: &RecordRow) -> Result<bool, String> {
        let Some(points) = row.ground.as_ref().and_then(|g| ground_line(&self.db, g)) else {
            return Ok(false);
        };
        Ok(matching_section(&self.db, &points, number_scope(row))?.is_some())
    }

    /// The sections named by id some of whose recorded ledger rows cannot be
    /// placed yet: the version a row names is drawn by a line not here.
    fn unready_ledgers(
        &self,
        history: &[RecordRow],
        held: &HeldBack,
    ) -> Result<BTreeSet<String>, String> {
        let mut unready = BTreeSet::new();
        for row in history {
            let Named::Here(id) = self.named_section(row, held)? else {
                continue;
            };
            let drawn = integer(&row.values, "geometry_version").is_none()
                || row
                    .ground
                    .as_ref()
                    .is_some_and(|ground| ground_line(&self.db, ground).is_some());
            if !drawn {
                unready.insert(id);
            }
        }
        Ok(unready)
    }

    /// The section a recorded ledger row lands on.
    ///
    /// A record that numbers its sections names each by the id this restore
    /// keeps for it, so a row lands on the section that holds its id, never on
    /// another that shares its ground. It waits while `held` holds that
    /// section back, and once nothing does and no section holds the id it
    /// stays under that id, as the ledger of a section the library no longer
    /// shows. A
    /// record from before the numbers names ids no restore keeps, so its rows
    /// are placed by ground.
    fn named_section(&self, row: &RecordRow, held: &HeldBack) -> Result<Named, String> {
        let Some(id) = string(&row.values, "section_id") else {
            return Ok(Named::ByGround);
        };
        if held.ledgers.contains(id) {
            return Ok(Named::Waiting);
        }
        if self.holds_section(id)? {
            return Ok(Named::Here(id.to_string()));
        }
        if held.numbers.contains(id) {
            return Ok(Named::Waiting);
        }
        let kept = super::kept_ids::kept_ids(&self.db)
            .map_err(|e| e.to_string())?
            .sections;
        Ok(if kept.contains(id) {
            Named::Here(id.to_string())
        } else {
            Named::ByGround
        })
    }

    fn place_history(&self, row: &RecordRow, held: &HeldBack) -> Result<bool, String> {
        let Some(ground) = row.ground.as_ref() else {
            return Ok(false);
        };
        let points = ground_line(&self.db, ground);
        let named = self.named_section(row, held)?;
        let own = matches!(named, Named::Here(_));
        let section_id = match named {
            Named::Here(id) => id,
            Named::Waiting => return Ok(false),
            Named::ByGround => {
                let Some(points) = points.as_deref() else {
                    return Ok(false);
                };
                let Some(id) = matching_section(&self.db, points, MatchScope::Any)? else {
                    return Ok(false);
                };
                id
            }
        };
        let (Some(at), Some(kind)) = (string(&row.values, "at"), string(&row.values, "kind"))
        else {
            return Ok(false);
        };
        let details = string(&row.values, "details");
        let version = match integer(&row.values, "geometry_version") {
            // A version is drawn by its own line, which has to be here to store.
            Some(imported) => {
                let Some(points) = points.as_deref() else {
                    return Ok(false);
                };
                Some(store_restored_geometry(
                    &self.db,
                    &section_id,
                    imported,
                    Some(at),
                    ground,
                    points,
                    own,
                )?)
            }
            None => None,
        };
        let placed: bool = self
            .db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM section_history WHERE section_id = ?1 AND at = ?2
                     AND kind = ?3 AND details IS ?4 AND geometry_version IS ?5)",
                params![section_id, at, kind, details, version],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        if placed {
            return Ok(true);
        }
        // A section forms once. The forming this library's detect wrote when
        // the restored rides cut the ground again is the record's, so the
        // record's row takes its place and the ledger reads as it was.
        let reformed = if kind == sections::history::KIND_FORMED {
            self.db
                .execute(
                    "UPDATE section_history SET at = ?2, details = ?3, geometry_version = ?4
                     WHERE id = (SELECT id FROM section_history
                                 WHERE section_id = ?1 AND kind = ?5 AND at > ?2
                                 ORDER BY id LIMIT 1)",
                    params![section_id, at, details, version, kind],
                )
                .map_err(|e| e.to_string())?
        } else {
            0
        };
        if reformed == 0 {
            sections::history::append_history_on(
                &self.db,
                &section_id,
                kind,
                details,
                version,
                Some(at),
            )
            .map_err(|e| e.to_string())?;
        }
        Ok(true)
    }
}

/// An intent's line, or `None` when the row lacks what placing it needs.
///
/// A kind the table does not allow is refused here, since placing it would
/// fail on the table's constraint rather than on storage.
fn intent_line(row: &RecordRow) -> Result<Option<Vec<GpsPoint>>, String> {
    let (Some(_), Some(kind), Some(polyline)) = (
        string(&row.values, "id"),
        string(&row.values, "kind"),
        string(&row.values, "polyline_json"),
    ) else {
        return Ok(None);
    };
    if !sections::SECTION_INTENT_KINDS.contains(&kind) {
        return Err(format!("Unknown section intent kind {kind}"));
    }
    serde_json::from_str(polyline)
        .map(Some)
        .map_err(|e| format!("Unreadable section line: {e}"))
}

/// The undo line an edited auto section carries, when it carries one.
fn original_line(row: &RecordRow) -> Result<Option<Vec<GpsPoint>>, String> {
    string(&row.values, "original_polyline_json")
        .map(|original| {
            serde_json::from_str(original)
                .map_err(|e| format!("Unreadable original section ground: {e}"))
        })
        .transpose()
}

/// Refuse a row whose own content no library could ever place.
///
/// Placement reads these lines through the same two helpers, so a row that
/// passes here fails placement only on storage, and only storage pauses an
/// import.
fn check_record_row(row: &RecordRow) -> Result<(), String> {
    match row.table.as_str() {
        "section_intents" => intent_line(row).map(drop),
        "sections" if string(&row.values, "section_type") == Some("auto") => {
            original_line(row).map(drop)
        }
        super::strength_sessions::HEART_RATE_TABLE
            if row.values.contains_key("offsets")
                && super::strength_sessions::packed_heart_rate_readings(row).is_none() =>
        {
            Err("Unreadable heart rate row".to_string())
        }
        "section_numbers" | "route_numbers" => number_row(row)
            .map(drop)
            .ok_or_else(|| format!("Unreadable {} row", row.table)),
        _ => Ok(()),
    }
}

/// Parse record JSON into the one payload type both restore paths take.
pub(crate) fn parse_record_payload(json: &str) -> Result<RecordPayload, String> {
    serde_json::from_str(json).map_err(|e| format!("Unreadable record payload: {e}"))
}

/// The content check a restore of this payload runs, writing nothing.
pub(crate) fn check_record_rows(payload: &RecordPayload) -> Result<(), String> {
    payload.entries.iter().try_for_each(check_record_row)
}

/// How many rows of each kind a record would place.
#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct RecordCounts {
    /// Route names, section names, and hand-cut sections that carry a name.
    pub(crate) names: u32,
    pub(crate) settings: u32,
    /// Every other row.
    pub(crate) decisions: u32,
}

pub(crate) fn record_counts(payload: &RecordPayload) -> RecordCounts {
    let mut counts = RecordCounts::default();
    for row in &payload.entries {
        let named = match row.table.as_str() {
            "route_names" | "legacy_section_name" => true,
            "sections" => string(&row.values, "name").is_some_and(|name| !name.is_empty()),
            _ => false,
        };
        let count = if named {
            &mut counts.names
        } else if row.table == "settings" {
            &mut counts.settings
        } else {
            &mut counts.decisions
        };
        *count = count.saturating_add(1);
    }
    counts
}

/// Rows an earlier build stored, paused or waiting, less any that fail on
/// content: such a row can never be placed, and carried along it would stop
/// every later import.
fn readable_rows(rows: Vec<RecordRow>) -> Vec<RecordRow> {
    rows.into_iter()
        .filter(|row| match check_record_row(row) {
            Ok(()) => true,
            Err(reason) => {
                log::warn!("[record] Dropped a stored {} row: {reason}", row.table);
                false
            }
        })
        .collect()
}

/// One row per serialised form, first occurrence kept, so importing the same
/// record again adds nothing to what is waiting.
fn distinct_rows(rows: Vec<RecordRow>) -> Result<Vec<RecordRow>, String> {
    let mut seen = std::collections::HashSet::new();
    let mut distinct = Vec::with_capacity(rows.len());
    for row in rows {
        if seen.insert(serde_json::to_string(&row).map_err(|e| e.to_string())?) {
            distinct.push(row);
        }
    }
    Ok(distinct)
}

/// The columns of a recording row that its measured part carries.
fn measured_columns() -> &'static [&'static str] {
    super::tables::part_columns_of("recordings", super::tables::BackupScope::Activity)
}

/// One row per recording: the record's part (the athlete's words) and the
/// activity object's part (the measured columns) of the same id are joined, so
/// a row that waits for its ride places with both. A row that holds the whole
/// recording, as an earlier record wrote it, is unchanged.
fn merge_recording_parts(rows: Vec<RecordRow>) -> Vec<RecordRow> {
    let mut first: BTreeMap<String, usize> = BTreeMap::new();
    let mut merged: Vec<RecordRow> = Vec::with_capacity(rows.len());
    for row in rows {
        let id = (row.table == "recordings")
            .then(|| string(&row.values, "id").map(str::to_owned))
            .flatten();
        match id.map(|id| first.get(&id).copied().ok_or(id)) {
            Some(Ok(at)) => {
                for (key, value) in row.values {
                    merged[at].values.entry(key).or_insert(value);
                }
            }
            Some(Err(id)) => {
                first.insert(id, merged.len());
                merged.push(row);
            }
            None => merged.push(row),
        }
    }
    merged
}

/// The two number stores, each a key column and a number unique across it.
#[derive(
    Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, serde::Serialize, serde::Deserialize,
)]
enum NumberStore {
    Routes,
    Sections,
}

impl NumberStore {
    fn table(self) -> &'static str {
        match self {
            NumberStore::Routes => "route_numbers",
            NumberStore::Sections => "section_numbers",
        }
    }

    fn key(self) -> &'static str {
        match self {
            NumberStore::Routes => "route_id",
            NumberStore::Sections => "section_id",
        }
    }

    fn kind(self) -> &'static str {
        match self {
            NumberStore::Routes => "route",
            NumberStore::Sections => "section",
        }
    }
}

/// What holds a recorded ledger row back in one pass.
#[derive(Default)]
struct HeldBack {
    /// Sections whose number waits for ground not cut here yet, which a row
    /// naming one waits for while no section holds its id.
    numbers: BTreeSet<String>,
    /// Sections some row of whose ledger waits for its line. A ledger lands
    /// whole and in the record's order, so none of their rows lands yet.
    ledgers: BTreeSet<String>,
}

/// Where [`PersistentEngine::named_section`] puts a recorded ledger row.
enum Named {
    /// On the section under this id, live or gone.
    Here(String),
    /// Nowhere yet: see [`HeldBack`].
    Waiting,
    /// On the section the row's ground resolves to.
    ByGround,
}

/// What became of a restored route name in one pass.
enum NamePlacement {
    Placed,
    /// Its route already took another restored name, or another route shows
    /// the name, so it is not restored.
    Merged,
    Waiting,
}

/// The route names of one pass, resolved before any is written, so the
/// closest match to a route wins wherever it sits in the record.
struct RouteNameClaims {
    /// The local route and the name of each resolvable row, by record index.
    rows: BTreeMap<usize, (String, String)>,
    /// Each claimed route's closest match and the index of the row holding it.
    winners: BTreeMap<String, (RouteMatch, usize)>,
}

fn route_name_claims(conn: &Connection, entries: &[RecordRow]) -> Result<RouteNameClaims, String> {
    let mut claims = RouteNameClaims {
        rows: BTreeMap::new(),
        winners: BTreeMap::new(),
    };
    for (index, row) in entries.iter().enumerate() {
        if row.table != "route_names" {
            continue;
        }
        let (Some(name), Some(ground)) = (string(&row.values, "custom_name"), row.ground.as_ref())
        else {
            continue;
        };
        let Some((route_id, rank)) = route_group_match(conn, ground, &|_| false)? else {
            continue;
        };
        // Ties go to the earlier row, so only a strictly closer match replaces it.
        if claims
            .winners
            .get(&route_id)
            .is_none_or(|(best, _)| rank > *best)
        {
            claims.winners.insert(route_id.clone(), (rank, index));
        }
        claims.rows.insert(index, (route_id, name.to_string()));
    }
    Ok(claims)
}

/// The local routes an earlier pass of this restore gave a name, and the name.
fn restored_names_from_conn(conn: &Connection) -> Result<BTreeMap<String, String>, String> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT value FROM settings WHERE key = ?",
            [RESTORED_NAMES_KEY],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    match raw {
        Some(raw) if !raw.is_empty() => {
            serde_json::from_str(&raw).map_err(|e| format!("Unreadable {RESTORED_NAMES_KEY}: {e}"))
        }
        _ => Ok(BTreeMap::new()),
    }
}

/// Delete the number a waiting row held under its record key, so the number
/// can be given out again.
fn release_held_number(conn: &Connection, row: &RecordRow) -> Result<(), String> {
    let Some((store, source_id, _)) = number_row(row) else {
        return Ok(());
    };
    let held = format!("{HELD_NUMBER_PREFIX}{}:{source_id}", store.kind());
    conn.execute(
        &format!("DELETE FROM {} WHERE {} = ?1", store.table(), store.key()),
        [held],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Whether a restore is still landing the rides its record was cut from.
/// Until it has, every change a detect finds is one the record's ledger
/// already tells, so a detect writes no ledger row or version.
pub(crate) fn replaying(conn: &Connection) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM settings WHERE key = ?1)",
        [REPLAY_KEY],
        |r| r.get(0),
    )
}

/// The sections a section number looks among: a hand-cut's among hand-cuts,
/// any other among detected ones.
fn number_scope(row: &RecordRow) -> MatchScope {
    if string(&row.values, "section_type") == Some("custom") {
        MatchScope::Custom
    } else {
        MatchScope::Auto
    }
}

/// Whether `row` is the number of a section the backed-up library no longer
/// held: a record puts the section's type on the number of every section it
/// holds.
fn is_retired_section_number(row: &RecordRow) -> bool {
    row.table == "section_numbers" && string(&row.values, "section_type").is_none()
}

/// Whether `row` is a ledger row, which lands on the section holding the id
/// it names.
fn names_section_by_id(row: &RecordRow) -> bool {
    row.table == "section_history"
}

/// Every section id the record's numbers, ledger, pins and forced matches
/// name.
fn recorded_section_ids(entries: &[RecordRow]) -> BTreeSet<String> {
    entries
        .iter()
        .filter(|row| {
            matches!(
                row.table.as_str(),
                "section_numbers" | "section_history" | "section_pins" | "section_forced_matches"
            )
        })
        .filter_map(|row| string(&row.values, "section_id"))
        .filter(|id| !id.starts_with(HELD_NUMBER_PREFIX))
        .map(str::to_owned)
        .collect()
}

fn is_number_row(row: &RecordRow) -> bool {
    matches!(row.table.as_str(), "section_numbers" | "route_numbers")
}

/// The store, the backed-up library's id and the number a number row carries.
fn number_row(row: &RecordRow) -> Option<(NumberStore, &str, u32)> {
    let store = match row.table.as_str() {
        "route_numbers" => NumberStore::Routes,
        "section_numbers" => NumberStore::Sections,
        _ => return None,
    };
    let id = string(&row.values, store.key())?;
    let number = integer(&row.values, "number")
        .and_then(|n| u32::try_from(n).ok())
        .filter(|n| *n > 0)?;
    Some((store, id, number))
}

/// The local rows an earlier pass gave a restored number, less any that has
/// since lost it.
fn restored_numbers_from_conn(
    conn: &Connection,
) -> Result<BTreeMap<(NumberStore, String), u32>, String> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT value FROM settings WHERE key = ?",
            [RESTORED_NUMBERS_KEY],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let Some(raw) = raw.filter(|raw| !raw.is_empty()) else {
        return Ok(BTreeMap::new());
    };
    let placed: Vec<(NumberStore, String, u32)> = serde_json::from_str(&raw)
        .map_err(|e| format!("Unreadable {RESTORED_NUMBERS_KEY}: {e}"))?;
    let mut numbered = BTreeMap::new();
    for (store, local, number) in placed {
        let holds: Option<u32> = conn
            .query_row(
                &format!(
                    "SELECT number FROM {} WHERE {} = ?1",
                    store.table(),
                    store.key()
                ),
                [&local],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        if holds == Some(number) {
            numbered.insert((store, local), number);
        }
    }
    Ok(numbered)
}

/// Make `holder` the one holder of `number`, giving up any number it held,
/// and move whoever held `number` to the lowest number nobody holds.
fn hold_number(
    conn: &Connection,
    store: NumberStore,
    holder: &str,
    number: u32,
) -> Result<(), String> {
    let (table, key) = (store.table(), store.key());
    let current: Option<String> = conn
        .query_row(
            &format!("SELECT {key} FROM {table} WHERE number = ?1"),
            [number],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    if current.as_deref() == Some(holder) {
        return Ok(());
    }
    conn.execute(&format!("DELETE FROM {table} WHERE {key} = ?1"), [holder])
        .map_err(|e| e.to_string())?;
    if let Some(current) = current {
        let fresh = lowest_free_number(conn, store)?;
        conn.execute(
            &format!("UPDATE {table} SET number = ?1 WHERE {key} = ?2"),
            params![fresh, current],
        )
        .map_err(|e| e.to_string())?;
    }
    conn.execute(
        &format!("INSERT INTO {table} ({key}, number) VALUES (?1, ?2)"),
        params![holder, number],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

fn lowest_free_number(conn: &Connection, store: NumberStore) -> Result<u32, String> {
    let mut stmt = conn
        .prepare(&format!(
            "SELECT number FROM {} ORDER BY number",
            store.table()
        ))
        .map_err(|e| e.to_string())?;
    let held = stmt
        .query_map([], |row| row.get::<_, u32>(0))
        .map_err(|e| e.to_string())?;
    let mut candidate = 1;
    for number in held {
        let number = number.map_err(|e| e.to_string())?;
        if number > candidate {
            break;
        }
        candidate = number + 1;
    }
    Ok(candidate)
}

fn record_activity_ids(row: &RecordRow) -> Vec<String> {
    let mut ids = Vec::new();
    if let Some(id) = row
        .ground
        .as_ref()
        .and_then(|g| g.rep_activity_id.as_deref())
    {
        ids.push(id.to_string());
    }
    if matches!(
        row.table.as_str(),
        "sections" | "section_activities" | "activity_matches" | "section_forced_matches"
    ) {
        for key in [
            "activity_id",
            "source_activity_id",
            "representative_activity_id",
        ] {
            if let Some(id) = string(&row.values, key) {
                ids.push(id.to_string());
            }
        }
    }
    if row.table == "section_history" {
        let details = row.values.get("details").and_then(|value| match value {
            Value::String(raw) => serde_json::from_str::<Value>(raw).ok(),
            Value::Object(_) => Some(value.clone()),
            _ => None,
        });
        if let Some(details) = details.as_ref() {
            collect_ledger_activity_ids(details, &mut ids);
        }
    }
    ids
}

/// Visit every string in a serialised record row that can be an activity key,
/// the ledger's details included whether they travel as an object or as JSON
/// text. A section or route id is never a device key, so matching on the key
/// itself is exact.
pub(crate) fn for_each_activity_key(value: &mut Value, visit: &mut dyn FnMut(&mut String)) {
    match value {
        Value::String(text) => visit(text),
        Value::Array(values) => {
            for value in values {
                for_each_activity_key(value, visit);
            }
        }
        Value::Object(fields) => {
            for (key, value) in fields.iter_mut() {
                if key == "details"
                    && let Value::String(raw) = value
                    && let Ok(mut details) = serde_json::from_str::<Value>(raw)
                {
                    let before = details.clone();
                    for_each_activity_key(&mut details, visit);
                    if details != before {
                        *raw = details.to_string();
                    }
                    continue;
                }
                for_each_activity_key(value, visit);
            }
        }
        _ => {}
    }
}

fn collect_ledger_activity_ids(value: &Value, ids: &mut Vec<String>) {
    let Value::Object(fields) = value else { return };
    for (key, value) in fields {
        match key.as_str() {
            "pr_activity_id" | "activity_id" | "rep_activity_id" | "source_activity_id" => {
                if let Some(id) = value.as_str() {
                    ids.push(id.to_string());
                }
            }
            "around" | "fork_around" | "activity_ids" => {
                if let Some(values) = value.as_array() {
                    ids.extend(values.iter().filter_map(Value::as_str).map(str::to_string));
                }
            }
            _ => collect_ledger_activity_ids(value, ids),
        }
    }
}

/// An archived section state the record carried whose ground is readable here
/// but covered by no local section yet.
struct PendingArchived {
    row: RecordRow,
    section_id: String,
    version: i64,
    points: Vec<GpsPoint>,
}

fn pending_archived(conn: &Connection) -> Vec<PendingArchived> {
    let Ok(rows) = pending_record_rows_from_conn(conn) else {
        return Vec::new();
    };
    rows.into_iter()
        .filter_map(|row| {
            if row.table != "section_history"
                || string(&row.values, "kind") != Some(sections::KIND_ARCHIVED)
            {
                return None;
            }
            let section_id = string(&row.values, "section_id")?.to_string();
            let version = integer(&row.values, "geometry_version")?;
            let points = ground_line(conn, row.ground.as_ref()?)?;
            if matches!(
                matching_section(conn, &points, MatchScope::Any),
                Ok(Some(_))
            ) {
                return None;
            }
            Some(PendingArchived {
                row,
                section_id,
                version,
                points,
            })
        })
        .collect()
}

/// The pending archived states as retired sections, so the athlete can roll
/// back to one before any local section stands on its ground.
pub(crate) fn pending_retired_sections(conn: &Connection) -> Vec<sections::RetiredSection> {
    let mut retired: Vec<sections::RetiredSection> = Vec::new();
    for state in pending_archived(conn) {
        let at = string(&state.row.values, "at")
            .unwrap_or_default()
            .to_string();
        match retired
            .iter_mut()
            .find(|r| r.section_id == state.section_id)
        {
            Some(existing) => {
                existing.versions.push(crate::WholeNumber(state.version));
                existing.at = existing.at.clone().max(at);
            }
            None => retired.push(sections::RetiredSection {
                section_id: state.section_id,
                kind: "superseded".to_string(),
                at,
                into: None,
                versions: vec![crate::WholeNumber(state.version)],
                name: None,
                distance_meters: None,
                visit_count: None,
                restorable_version: None,
            }),
        }
    }
    for r in &mut retired {
        r.versions.sort_unstable();
        r.name = sections::history::pooled::retired_name(conn, &r.section_id);
        r.distance_meters =
            sections::history::pooled::retired_distance(conn, &r.section_id, &r.versions);
        r.visit_count = sections::history::pooled::archived_visit_count(conn, &r.section_id);
    }
    retired
}

/// The line of one pending archived state, for drawing it before it is placed.
pub(crate) fn pending_archived_line(
    conn: &Connection,
    section_id: &str,
    version: i64,
) -> Option<Vec<GpsPoint>> {
    pending_archived(conn)
        .into_iter()
        .find(|s| s.section_id == section_id && s.version == version)
        .map(|s| s.points)
}

impl PersistentEngine {
    /// Place a pending archived state under its own id: its geometry is stored
    /// from the row's ground, its ledger row is written and the pending row is
    /// dropped. False when no pending state names that id and version. The
    /// caller then recreates the section from the ledger row, as it does for
    /// any retired section.
    pub(crate) fn adopt_pending_archived_state(
        &mut self,
        section_id: &str,
        version: i64,
    ) -> Result<bool, String> {
        let Some(state) = pending_archived(&self.db)
            .into_iter()
            .find(|s| s.section_id == section_id && s.version == version)
        else {
            return Ok(false);
        };
        let live: bool = self
            .db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM sections WHERE id = ?)",
                [section_id],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        if live {
            return Ok(false);
        }
        let (Some(ground), Some(at), Some(kind)) = (
            state.row.ground.as_ref(),
            string(&state.row.values, "at"),
            string(&state.row.values, "kind"),
        ) else {
            return Ok(false);
        };
        let stored = store_restored_geometry(
            &self.db,
            section_id,
            version,
            Some(at),
            ground,
            &state.points,
            false,
        )?;
        self.db
            .execute(
                "INSERT INTO section_history (section_id, at, kind, details, geometry_version)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    section_id,
                    at,
                    kind,
                    string(&state.row.values, "details"),
                    stored
                ],
            )
            .map_err(|e| e.to_string())?;
        let remaining: Vec<RecordRow> = self
            .pending_record_rows()?
            .into_iter()
            .filter(|row| {
                !(row.table == "section_history"
                    && string(&row.values, "section_id") == Some(section_id)
                    && integer(&row.values, "geometry_version") == Some(version)
                    && string(&row.values, "kind") == Some(sections::KIND_ARCHIVED))
            })
            .collect();
        self.set_setting(
            PENDING_KEY,
            &serde_json::to_string(&remaining).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;
        Ok(true)
    }
}

/// A section's reference (activity id, start and end index, read backwards) and the line
/// rebuilt from it.
type ReferencedLine<'a> = ((&'a str, u32, u32, bool), Vec<GpsPoint>);

fn ground_reference(ground: &RecordGround) -> Option<(&str, u32, u32, bool)> {
    sections::geometry::reference(
        ground.rep_activity_id.as_deref(),
        ground.rep_start_index.and_then(|n| u32::try_from(n).ok()),
        ground.rep_end_index.and_then(|n| u32::try_from(n).ok()),
        ground.rep_reversed,
    )
}

fn exact_line<'a>(
    conn: &rusqlite::Connection,
    ground: &'a RecordGround,
) -> Option<ReferencedLine<'a>> {
    let reference = ground_reference(ground)?;
    let points = sections::geometry::rebuild_counted(conn, reference, ground.point_count)?;
    Some((reference, points))
}

/// How far a re-sliced point may sit from the carried line and still be the
/// same point, in metres. Wide enough for the polyline codec's rounding.
const CARRIED_LINE_TOLERANCE_M: f64 = 1.0;

fn carried_line(ground: &RecordGround) -> Option<Vec<GpsPoint>> {
    serde_json::from_str::<Vec<GpsPoint>>(ground.polyline_json.as_deref()?)
        .ok()
        .filter(|points| points.len() >= 2)
}

/// Where a restored hand-cut lands: its source ride, its half-open range when
/// the ride still indexes it, and its line.
struct CutGround {
    source: String,
    range: Option<(u32, u32)>,
    points: Vec<GpsPoint>,
}

/// A hand-cut's ground, or `None` while the source ride is not stored here
/// and the server has not answered that it is gone.
///
/// A counted triple rebuilds as it stands. An uncounted one, which is what an
/// older backup carries, is trusted only where its slice is the carried line
/// point for point. Anything else keeps the ride and takes the carried line,
/// and a triple with neither count nor line is trusted where it indexes the ride.
fn cut_line(conn: &rusqlite::Connection, ground: &RecordGround) -> Option<CutGround> {
    let source = ground
        .rep_activity_id
        .as_deref()
        .filter(|id| !id.is_empty())?;
    if let Some(((_, start, end, _), points)) = exact_line(conn, ground) {
        return Some(CutGround {
            source: source.to_string(),
            range: Some((start, end)),
            points,
        });
    }
    let stored: bool = conn
        .query_row(
            "SELECT 1 FROM gps_tracks WHERE activity_id = ?",
            [source],
            |_| Ok(()),
        )
        .optional()
        .ok()
        .flatten()
        .is_some();
    if !stored {
        // A ride the server no longer has never arrives, so its line is all
        // the ground the cut will ever have.
        let gone = id_set_from_conn(conn, UNAVAILABLE_KEY)
            .ok()?
            .contains(source);
        return gone
            .then(|| carried_line(ground))
            .flatten()
            .map(|points| CutGround {
                source: source.to_string(),
                range: None,
                points,
            });
    }
    let Some(carried) = carried_line(ground) else {
        // A `.veloq` file kept only the triple, so with no count and no line a
        // slice that indexes the stored ride is all the ground it can name.
        if ground.point_count.is_some() {
            return None;
        }
        let reference = ground_reference(ground)?;
        let points = sections::geometry::rebuild(conn, reference)?;
        return Some(CutGround {
            source: source.to_string(),
            range: Some((reference.1, reference.2)),
            points,
        });
    };
    if ground.point_count.is_none()
        && let Some(reference) = ground_reference(ground)
        && let Some(slice) = sections::geometry::rebuild(conn, reference)
        && slice.len() == carried.len()
        && slice.iter().zip(&carried).all(|(a, b)| {
            tracematch::geo_utils::haversine_distance(a, b) <= CARRIED_LINE_TOLERANCE_M
        })
    {
        return Some(CutGround {
            source: source.to_string(),
            range: Some((reference.1, reference.2)),
            points: slice,
        });
    }
    Some(CutGround {
        source: source.to_string(),
        range: None,
        points: carried,
    })
}

fn ground_line(conn: &rusqlite::Connection, ground: &RecordGround) -> Option<Vec<GpsPoint>> {
    exact_line(conn, ground)
        .map(|(_, points)| points)
        .or_else(|| carried_line(ground))
}

/// The version of `section_id` that draws a restored record's line, written
/// when none does, and returned. A version this library already stores that
/// draws the line over the record's range is the one, `imported_version` first;
/// a new one takes `imported_version` while it is free. Either is a milestone,
/// so retention keeps what a record names, and is dated no later than
/// `named_at`, the time of the record that names it.
fn store_restored_geometry(
    conn: &rusqlite::Connection,
    section_id: &str,
    imported_version: i64,
    named_at: Option<&str>,
    ground: &RecordGround,
    points: &[GpsPoint],
    own: bool,
) -> Result<i64, String> {
    let reference = ground_reference(ground);
    let occupied: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM section_geometry WHERE section_id = ?1 AND version = ?2)",
            params![section_id, imported_version],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())?;
    // On the section the row names, a free version number is that section's
    // own version, kept apart from an earlier one that drew the same line.
    let drawn = if own && !occupied {
        None
    } else {
        sections::history::version_drawing_on(
            conn,
            section_id,
            points,
            reference,
            Some(imported_version),
        )
        .map_err(|e| e.to_string())?
    };
    // The mark the library kept the version under. A record that does not
    // say keeps it as a milestone, so nothing prunes a version a row names.
    let milestone = ground.milestone.unwrap_or(true);
    if let Some(version) = drawn {
        conn.execute(
            "UPDATE section_geometry SET milestone = MAX(milestone, ?4),
                 created_at = CASE WHEN ?3 IS NOT NULL AND ?3 < created_at THEN ?3
                                   ELSE created_at END
             WHERE section_id = ?1 AND version = ?2",
            params![section_id, version, named_at, milestone],
        )
        .map_err(|e| e.to_string())?;
        return Ok(version);
    }
    let version = if occupied {
        conn.query_row(
            "SELECT MAX(version) + 1 FROM section_geometry WHERE section_id = ?1",
            [section_id],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())?
    } else {
        imported_version
    };
    let exact = exact_line(conn, ground);
    let source = if exact.is_some() {
        "exact"
    } else if reference.is_some() {
        "orphaned"
    } else {
        "consensus"
    };
    // Stored as the ledger stores a version: a range that re-slices to the
    // line here holds no second copy of it.
    let blob = sections::history::version_blob(points, exact.as_ref().map(|(_, p)| p.as_slice()));
    conn.execute(
        "INSERT INTO section_geometry (section_id, version, created_at, encoding, blob, milestone,
             rep_activity_id, rep_start_index, rep_end_index, rep_reversed, source, point_count)
         VALUES (?1, ?2, COALESCE(?10, datetime('now')), 1, ?3, ?11, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            section_id,
            version,
            blob,
            reference.map(|r| r.0),
            reference.map(|r| r.1),
            reference.map(|r| r.2),
            reference.is_some_and(|r| r.3),
            source,
            ground.point_count,
            named_at,
            milestone
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(version)
}

/// Pin `section_id` at the version that draws a restored pin's line, at the
/// time the pin was made.
fn place_restored_pin(
    conn: &rusqlite::Connection,
    section_id: &str,
    imported_version: i64,
    row: &RecordRow,
    ground: &RecordGround,
    points: &[GpsPoint],
) -> Result<(), String> {
    let pinned_at = string(&row.values, "created_at");
    let version = store_restored_geometry(
        conn,
        section_id,
        imported_version,
        pinned_at,
        ground,
        points,
        false,
    )?;
    conn.execute(
        "INSERT INTO section_pins (section_id, version, created_at)
         VALUES (?1, ?2, COALESCE(?3, datetime('now')))
         ON CONFLICT(section_id) DO UPDATE SET version = excluded.version,
             created_at = excluded.created_at",
        params![section_id, version, pinned_at],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// The local route group a restored route decision belongs to, by membership.
///
/// A group holding the old representative wins, since that ride defined the
/// route the athlete named. Otherwise the group sharing the most of the old
/// members does, ties to the lowest id. No shared member means no ground here
/// yet, and the decision waits.
fn route_group(conn: &Connection, ground: &RecordGround) -> Result<Option<String>, String> {
    Ok(route_group_match(conn, ground, &|_| false)?.map(|(id, _)| id))
}

/// How closely a local route matches a restored ground: whether it holds the
/// old representative, then how many of the old members it shares.
type RouteMatch = (bool, usize);

/// [`route_group`] with the match that chose it.
fn route_group_match(
    conn: &Connection,
    ground: &RecordGround,
    claimed: &dyn Fn(&str) -> bool,
) -> Result<Option<(String, RouteMatch)>, String> {
    let representative = ground.rep_activity_id.as_deref();
    let mut members: BTreeSet<&str> = ground
        .activity_ids
        .iter()
        .flatten()
        .map(String::as_str)
        .collect();
    members.extend(representative);
    if members.is_empty() {
        return Ok(None);
    }
    let mut stmt = conn
        .prepare(
            "SELECT id, representative_id, activity_ids, activity_ids_blob FROM route_groups
             ORDER BY id",
        )
        .map_err(|e| e.to_string())?;
    let groups = stmt
        .query_map([], |row| {
            let id: String = row.get(0)?;
            let mut local = super::routes::decode_activity_ids(row, &id, 2, 3)?;
            local.push(row.get(1)?);
            Ok((id, local))
        })
        .map_err(|e| e.to_string())?;
    let mut best: Option<(bool, usize, String)> = None;
    for group in groups {
        let Ok((id, local)) = group else { continue };
        if claimed(&id) {
            continue;
        }
        let holds_representative = representative.is_some_and(|rep| local.iter().any(|a| a == rep));
        let shared = local
            .iter()
            .map(String::as_str)
            .collect::<BTreeSet<_>>()
            .intersection(&members)
            .count();
        if shared == 0 {
            continue;
        }
        if best
            .as_ref()
            .is_none_or(|(rep, count, _)| (holds_representative, shared) > (*rep, *count))
        {
            best = Some((holds_representative, shared, id));
        }
    }
    Ok(best.map(|(rep, shared, id)| (id, (rep, shared))))
}

#[derive(Clone, Copy)]
enum MatchScope {
    Any,
    Custom,
    UserAuto,
    Auto,
}

fn matching_section(
    conn: &rusqlite::Connection,
    footprint: &[GpsPoint],
    scope: MatchScope,
) -> Result<Option<String>, String> {
    matching_unclaimed_section(conn, footprint, scope, &|_| false)
}

/// [`matching_section`] among the sections `claimed` does not hold, so a
/// record whose closest ground another record of the restore already took
/// lands on the next closest.
fn matching_unclaimed_section(
    conn: &rusqlite::Connection,
    footprint: &[GpsPoint],
    scope: MatchScope,
    claimed: &dyn Fn(&str) -> bool,
) -> Result<Option<String>, String> {
    let core = trim_core(footprint);
    let mut stmt = conn
        .prepare(
            "SELECT id, polyline_blob, polyline_json, created_at FROM sections
         WHERE disabled = 0 AND (?1 = 0 OR (?1 = 1 AND section_type = 'custom')
             OR (?1 = 2 AND section_type = 'auto' AND is_user_defined = 1)
             OR (?1 = 3 AND section_type = 'auto'))",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(
            [match scope {
                MatchScope::Any => 0,
                MatchScope::Custom => 1,
                MatchScope::UserAuto => 2,
                MatchScope::Auto => 3,
            }],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, Option<Vec<u8>>>(1)?,
                    row.get::<_, Option<String>>(2)?,
                    row.get::<_, String>(3)?,
                ))
            },
        )
        .map_err(|e| e.to_string())?;
    let mut candidates = Vec::new();
    for row in rows {
        let (id, blob, json, created_at) = row.map_err(|e| e.to_string())?;
        if claimed(&id) {
            continue;
        }
        let Ok(line) = codec::decode_polyline_row(blob.as_deref(), json.as_deref()) else {
            continue;
        };
        let Some(score) = score_named_candidate(&core, footprint, &line) else {
            continue;
        };
        candidates.push((id, created_at, score));
    }
    let scored: Vec<NamedCandidate> = candidates
        .iter()
        .map(|(id, created_at, score)| NamedCandidate {
            score: *score,
            created_at,
            id,
        })
        .collect();
    Ok(select_candidate(&scored).map(|(index, _)| candidates[index].0.clone()))
}

#[cfg(test)]
#[path = "tests/record_restore_tests.rs"]
mod tests;
