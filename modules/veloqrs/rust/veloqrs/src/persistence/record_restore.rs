mod never_places;
use std::collections::{BTreeMap, BTreeSet};

use rusqlite::{Connection, OptionalExtension, params};
use serde_json::Value;
use tracematch::GpsPoint;
use tracematch::sections::{NamedCandidate, score_named_candidate, select_candidate, trim_core};

use crate::net::upload_recording::RECORDINGS_DIR;
use crate::sections::{LapCarry, carried_lap_targets};

use super::library::identity::{self, Accounts};
use super::origin::{garmin_id_of_source_key, names_upstream_activity};
use super::record_backup::{
    EXPORT_HOME, EXPORT_HOME_CHOSEN_BY, RecordGround, RecordPayload, RecordRow,
    check_record_version, home_as_marker, integer, names_setting, string,
};
use super::ride_door::{HolderRef, Placed, RideRef};
use super::{PersistentEngine, SourceKind, codec, ride_rows, ride_sources, sections};

mod ground;
mod ledger;
mod numbers;
mod recording_rows;
mod route_rows;
mod row_kinds;
mod rows;
mod section_rows;
pub(crate) use ground::*;
pub(crate) use ledger::*;
pub(crate) use numbers::*;
pub(crate) use rows::*;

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
    /// Rows of a table this build does not declare, which a newer Veloq wrote
    /// and this restore skipped. A table this build declares and does not carry
    /// is its own bookkeeping, so its rows are not counted.
    pub unknown_rows: u32,
    pub missing_activity_ids: Vec<String>,
    /// The record left out the export privacy home, so it is unset and the
    /// athlete has to set it again.
    pub export_home_left_out: bool,
    /// Scopes the record's library backed up that this install's choice does
    /// not send. The choice itself is left as it was.
    pub wider_scopes: Vec<crate::persistence::tables::BackupScope>,
}

/// The scopes `record` names that `chosen` lacks, metadata excluded, in the
/// order a backup writes them. A name this build does not know is ignored.
pub(crate) fn scopes_wider_than(
    record: &[String],
    chosen: &[crate::persistence::tables::BackupScope],
) -> Vec<crate::persistence::tables::BackupScope> {
    use crate::persistence::tables::BackupScope;
    BackupScope::ALL
        .into_iter()
        .filter(|scope| *scope != BackupScope::Metadata)
        .filter(|scope| record.iter().any(|name| name == scope.name()) && !chosen.contains(scope))
        .collect()
}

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

/// The farthest a lap of a record written before the kept laps were carried
/// may sit from the rebuilt lap it meant and still land on it. Such a record
/// does not say whether the activity had other laps, so the limit is fixed
/// rather than read from the spacing of the laps.
const LEGACY_LAP_LIMIT: u32 = 16;

/// The `start_index` list a record's exclusion row names under `key`, or
/// `None` when the record does not carry it.
fn lap_starts(row: &RecordRow, key: &str) -> Option<Vec<u32>> {
    row.values
        .get(key)?
        .as_array()?
        .iter()
        .map(|lap| lap.as_u64().and_then(|lap| u32::try_from(lap).ok()))
        .collect()
}

/// The rebuilt laps a restored exclusion row lands on, or `None` when it
/// waits. A row that names every lap its activity had, excluded and kept,
/// places through the junction rebuild's own matching, so a lap the re-cut
/// moved still lands on the lap the athlete excluded and a lap the athlete
/// kept is never chosen. A row that names every lap as excluded flags every
/// rebuilt lap, as the other paths do. A record from before the kept laps
/// were written places its lap only when a rebuilt lap lies within
/// `LEGACY_LAP_LIMIT`.
fn exclusion_landing(row: &RecordRow, start: u32, rebuilt: &[u32]) -> Option<Vec<u32>> {
    if rebuilt.is_empty() {
        return None;
    }
    let (Some(excluded), Some(included)) = (
        lap_starts(row, "laps_excluded"),
        lap_starts(row, "laps_included"),
    ) else {
        let nearest = rebuilt
            .iter()
            .copied()
            .min_by_key(|lap| lap.abs_diff(start))?;
        return (nearest.abs_diff(start) <= LEGACY_LAP_LIMIT).then_some(vec![nearest]);
    };
    if included.is_empty() {
        return Some(rebuilt.to_vec());
    }
    let carried = LapCarry { excluded, included };
    let index = carried.excluded.iter().position(|lap| *lap == start)?;
    let landed = carried_lap_targets(&carried, rebuilt)
        .get(index)
        .copied()
        .flatten()?;
    Some(vec![landed])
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
        let account = payload.athlete_id.clone();
        let result = self.restore_payload(payload, false)?;
        super::seal::table_rows::place_library_rows(&self.db, &library_rows, account.as_deref())?;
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
        let named = identity::record_accounts(payload.athlete_id.as_deref(), &payload.entries);
        check_record_athlete_from_conn(&self.db, &named, None)?;
        for row in &payload.entries {
            check_record_row(row)?;
        }
        let payload = with_upstream_refs(payload);
        // A payload with entries is a new restore, so the not-restored totals
        // start again; an empty one resumes the restore already under way.
        let fresh = new_restore && !payload.entries.is_empty();
        let payload = match paused_import_from_conn(&self.db)? {
            Some(paused) => {
                let earlier =
                    identity::record_accounts(paused.athlete_id.as_deref(), &paused.entries);
                if !identity::same_athlete(&earlier, &named) {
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
                    merged_rides: paused
                        .merged_rides
                        .into_iter()
                        .chain(payload.merged_rides)
                        .collect(),
                    rides: paused.rides.into_iter().chain(payload.rides).collect(),
                    written_at: payload.written_at,
                    left_out,
                    shown_sections: payload.shown_sections.or(paused.shown_sections),
                    library_rows: Vec::new(),
                    backup_scopes: {
                        let mut scopes = paused.backup_scopes;
                        scopes.extend(payload.backup_scopes);
                        scopes.sort();
                        scopes.dedup();
                        scopes
                    },
                    device_name: payload.device_name,
                    install_id: payload.install_id,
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

    /// Write each join the record carried, for a key this library holds no
    /// ride under and has no join for, so the ride that stays reads what was
    /// written under the key that went.
    fn place_merged_rides(&self, merged: &BTreeMap<String, String>) -> Result<(), String> {
        for (gone, kept) in merged {
            if gone == kept || ride_stored(&self.db, gone)? {
                continue;
            }
            self.db
                .execute(
                    "INSERT OR IGNORE INTO merged_rides (gone_key, kept_key) VALUES (?1, ?2)",
                    [gone, kept],
                )
                .map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    /// A record written before libraries listed their sources carries no source
    /// row, and names the intervals.icu account only as its athlete id. Connect
    /// that source for the account, as opening a library holding the athlete id
    /// does. A library that already holds the row keeps it.
    fn seed_intervals_source(&self, payload: &RecordPayload) -> Result<(), String> {
        use super::library_sources::{FfiSourceKind, PlacedSource};
        if payload
            .entries
            .iter()
            .any(|row| row.table == "library_sources")
        {
            return Ok(());
        }
        let Some(account) = payload
            .athlete_id
            .as_deref()
            .map(str::trim)
            .filter(|id| !id.is_empty() && *id != "demo" && !id.starts_with("garmin:"))
        else {
            return Ok(());
        };
        super::library_sources::place(
            &self.db,
            &PlacedSource {
                kind: FfiSourceKind::Intervals,
                scheme: None,
                account_ref: Some(account),
                enabled: true,
                added_at: chrono::Utc::now().timestamp(),
                removed_at: None,
            },
        )
        .map_err(|e| e.to_string())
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
        let record_scopes = payload.backup_scopes.clone();
        let result = self.place_in_txn(|engine| {
            // Inside the transaction, so a failed import leaves no account
            // connected that the library did not hold before.
            engine.seed_intervals_source(&payload)?;
            if seeded.is_some() {
                replaced = numbers::replace_detected_sections(engine)?;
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
            engine.place_merged_rides(&payload.merged_rides)?;
            let mut entries = engine.pending_record_rows()?;
            entries.extend(payload.entries);
            let mut entries = merge_recording_parts(distinct_rows(readable_rows(entries))?);
            let home_left_out = payload
                .left_out
                .iter()
                .any(|key| EXPORT_HOME_CHOSEN_BY.contains(&key.as_str()));
            // Whatever form the file holds the home in, it is placed as the
            // marker only: the coordinates are never read from a file.
            let home_chosen = home_as_marker(&mut entries, home_left_out);
            // Unset before the rows are placed, so a key the file both left
            // out and carries, as a merged import can, ends as the file's.
            engine.unset_left_out(&payload.left_out)?;
            let mut result = engine.place_record_rows(entries, false, seeded.is_some())?;
            // Chosen and not held: the athlete has to set it again or let it go.
            result.export_home_left_out = home_chosen
                && !EXPORT_HOME_CHOSEN_BY
                    .iter()
                    .all(|key| engine.get_setting(key).ok().flatten().is_some());
            let chosen =
                super::seal::scope_choice::chosen_scopes(&engine.db, cfg!(target_os = "ios"))
                    .map_err(|e| e.to_string())?;
            result.wider_scopes = scopes_wider_than(&record_scopes, &chosen);
            // A new restore is a line of the full log, written with the rows
            // it placed so a rolled-back restore leaves none.
            if fresh {
                let placed = serde_json::json!({
                    "placed": result.placed,
                    "unplaced": result.unplaced,
                });
                super::library_events::record(
                    &engine.db,
                    super::library_events::LibraryEvent::Restore,
                    Some(&placed),
                )
                .map_err(|e| e.to_string())?;
            }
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
                    Placed::Held(row)
                    | Placed::Declared(row)
                    | Placed::Same(row)
                    | Placed::Within(row) => {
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
                ride_rows::move_athlete_rows(self, from, to).map_err(|e| e.to_string())?;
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
            // unscored or scored against a smaller catalogue, so the scores
            // are taken again over what is now held.
            if result.placed > 0 {
                self.rank_after_write();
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
        entries: Vec<RecordRow>,
        settled: bool,
        cut_owed: bool,
    ) -> Result<RestoreRecordResult, String> {
        let (equipment, mut entries): (Vec<RecordRow>, Vec<RecordRow>) = entries
            .into_iter()
            .partition(|row| super::strength_equipment::TABLES.contains(&row.table.as_str()));
        super::strength_equipment::place(&self.db, &equipment)?;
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
        let mut result = RestoreRecordResult {
            placed: equipment.len() as u32,
            ..RestoreRecordResult::default()
        };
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
        // Read before any row lands, since the first row of a session placed
        // here would make the rest of it read as held.
        for row in &entries {
            if row.table == "strength_sessions"
                && let Some(id) = string(&row.values, "id")
                && self
                    .get_strength_session(id)
                    .map_err(|e| e.to_string())?
                    .is_some()
            {
                held.sessions.insert(id.to_string());
            }
        }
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
        // The week plan's lines the library holds before any row lands, so a
        // line is checked against them and not against the restore's own.
        let mut plan = super::week_plan::PlanRestore::begin(&self.db)?;
        for (index, mut row) in entries.into_iter().enumerate() {
            if !super::record_backup::travels(&row.table) {
                // A table this build declares is its own to leave out, not a row lost.
                if crate::persistence::tables::class_of(&row.table).is_none() {
                    result.unknown_rows += 1;
                }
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
            plan.follow(&mut row);
            if self.place_record_row(&row, &mut result.names_not_restored, &held, &mut plan)? {
                result.placed += 1;
            } else if matches!(row.table.as_str(), "week_plan_lines" | "plan_workouts")
                || (!cut_owed && self.history_never_places(&row, &pinned, settled, &unavailable)?)
            {
                // A line that breaks the rules never places, however long the
                // restore waits, so it is counted and not kept pending.
                result.not_restored += 1;
            } else {
                pending.push(row);
            }
        }
        plan.finish(&self.db)?;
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
}

#[cfg(test)]
#[path = "tests/record_restore_tests.rs"]
mod tests;
