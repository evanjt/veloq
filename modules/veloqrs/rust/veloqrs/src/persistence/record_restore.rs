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
    EXPORT_HOME, RecordGround, RecordPayload, RecordRow, check_record_version, home_as_marker,
    integer, names_setting, string,
};
use super::ride_door::{HolderRef, Placed, RideRef};
use super::{PersistentEngine, SourceKind, codec, ride_rows, ride_sources, sections};

mod ground;
mod ledger;
mod numbers;
mod rows;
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
            let chosen =
                super::seal::scope_choice::chosen_scopes(&engine.db, cfg!(target_os = "ios"))
                    .map_err(|e| e.to_string())?;
            result.wider_scopes = scopes_wider_than(&record_scopes, &chosen);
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
                // A suppression intent recorded while its section's line would
                // not decode carries an empty line, and is kept; any other
                // kind is matched by its ground and needs one.
                let suppresses = matches!(kind, "disabled" | "deleted");
                if points.len() < 2 && !(suppresses && points.is_empty()) {
                    return Ok(false);
                }
                // A removed or not-a-lift intent is keyed by its section's id,
                // which the section is placed under, so it keeps that id. Only
                // a name is told from a typed one by its prefix.
                let stored_id = if matches!(kind, "disabled" | "deleted" | "lift") {
                    id.to_string()
                } else {
                    format!("{RESTORED_INTENT_PREFIX}{id}")
                };
                self.db
                    .execute(
                        "INSERT INTO section_intents (id, kind, polyline_blob, name, sport_type, created_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, COALESCE(?6, datetime('now')))
                     ON CONFLICT(id, kind) DO UPDATE SET polyline_blob = excluded.polyline_blob,
                         polyline_json = NULL,
                         name = excluded.name, sport_type = excluded.sport_type",
                        params![
                            stored_id,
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
                    integer(&row.values, "joined").is_some_and(|joined| joined != 0),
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
            "week_plan_lines" => {
                let (Some(id), Some(week), Some(sport)) = (
                    string(&row.values, "id"),
                    string(&row.values, "week_start"),
                    string(&row.values, "sport"),
                ) else {
                    return Ok(false);
                };
                let owned = |column: &str| string(&row.values, column).map(str::to_owned);
                super::week_plan::place(
                    &self.db,
                    &super::week_plan::PlacedLine {
                        id,
                        draft: super::week_plan::WeekPlanDraft {
                            week: week.to_owned(),
                            day: owned("day"),
                            sport: sport.to_owned(),
                            text: owned("text").unwrap_or_default(),
                            saved_workout_id: owned("saved_workout_id"),
                            copied_from_activity_id: owned("copied_from_activity_id"),
                            follow: Some(integer(&row.values, "follow").unwrap_or(0) != 0),
                        },
                        recorded_activity_id: string(&row.values, "recorded_activity_id"),
                        created_at: integer(&row.values, "created_at").unwrap_or(0),
                        updated_at: integer(&row.values, "updated_at").unwrap_or(0),
                    },
                )
            }
            "library_sources" => {
                use super::library_sources::{FfiSourceScheme, PlacedSource};
                // A kind this build does not know is dropped as placed.
                let Some(kind) = string(&row.values, "kind").and_then(SourceKind::parse_any) else {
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
                // The library's copy of a session stands whole: a session that
                // finished or was edited since the backup is never mixed with
                // the backup's rows or put back to the state it had then.
                if string(&row.values, "id")
                    .or_else(|| string(&row.values, "session_id"))
                    .is_some_and(|id| held.sessions.contains(id))
                {
                    return Ok(true);
                }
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
            "lift_pairs" => {
                let Some(recording) = string(&row.values, "recording_id") else {
                    return Ok(false);
                };
                super::lift_pairing::place(
                    &self.db,
                    recording,
                    integer(&row.values, "parted_at"),
                    string(&row.values, "partner_sets"),
                )
                .map_err(|e| e.to_string())?;
                Ok(true)
            }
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
        let sendable =
            upstream.is_none() && (fit_path.is_some() || streams_path.is_some() || holds_values);
        let owes_upload = sendable
            && matches!(
                recorded_state,
                Some("pending" | "uploading" | "permissionBlocked")
            );
        // An upload that had stopped for good stays stopped, with its file kept, so only the
        // athlete's Upload now sends it: the ride may have been deleted upstream on purpose.
        let parked = sendable && recorded_state == Some("failed");
        let status = if upstream.is_some() {
            "uploaded"
        } else if parked {
            "failed"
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
        // The backup does not carry the doubt mark, and an attempt on the phone that
        // made it may have created the activity, so an owed upload is in doubt and
        // its next attempt looks for the activity before it posts.
        super::ride_uploads::open(
            &self.db,
            &super::ride_uploads::RideUpload {
                upstream_ref: upstream.map(str::to_owned),
                linked: reconciled,
                // A record from before the column reads as not held.
                held: upstream.is_some() && integer(&row.values, "held").is_some_and(|v| v != 0),
                in_doubt: owes_upload || parked,
                effort_sent: !((owes_upload || parked) && rpe.is_some()),
                last_error: parked
                    .then(|| string(&row.values, "last_error").map(str::to_owned))
                    .flatten(),
                ..super::ride_uploads::RideUpload::new(&key, status)
            },
        )
        .map_err(|e| e.to_string())?;
        ride_sources::record(
            &self.db,
            &ride,
            SourceKind::Phone,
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
        let original = original_line(row)?;
        if original.as_ref().is_some_and(|undo| undo.len() < 2) {
            return Ok(false);
        }
        if let Some(held) = matching_section(&self.db, &points, MatchScope::Custom)? {
            if let Some(undo) = original.as_deref() {
                self.db
                    .execute(
                        "UPDATE sections SET original_polyline_blob = ?1
                         WHERE id = ?2 AND original_polyline_blob IS NULL",
                        params![codec::serialize_track_points(undo), held],
                    )
                    .map_err(|e| e.to_string())?;
            }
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
        let id = self.create_section(params)?;
        if let Some(undo) = original.as_deref() {
            self.db
                .execute(
                    "UPDATE sections SET original_polyline_blob = ?1 WHERE id = ?2",
                    params![codec::serialize_track_points(undo), id],
                )
                .map_err(|e| e.to_string())?;
        }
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
        // The start is the placed line's, not the one the record carried.
        let start = crate::persistence::sections::geometry::start_of(&points);
        for name in names {
            let value = match name.as_str() {
                "polyline_blob" => {
                    rusqlite::types::Value::Blob(codec::serialize_track_points(&points))
                }
                "start_lat" => start.map_or(rusqlite::types::Value::Null, |(lat, _)| {
                    rusqlite::types::Value::Real(lat)
                }),
                "start_lng" => start.map_or(rusqlite::types::Value::Null, |(_, lng)| {
                    rusqlite::types::Value::Real(lng)
                }),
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
            // The version is gone from the record, so the row keeps its number
            // and no line is stored under it.
            (Some(imported), Some(ground)) if ground.version_missing => Some(imported),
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
            sections::changes::place_carried_on(
                &self.db,
                &sections::changes::CarriedRow::from_values(
                    &row.values,
                    section_id,
                    at,
                    kind,
                    version,
                ),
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
        let Some(start) = integer(&row.values, "start_index").and_then(|s| u32::try_from(s).ok())
        else {
            return Ok(false);
        };
        let rebuilt: Vec<u32> = {
            let mut statement = self
                .db
                .prepare(
                    "SELECT start_index FROM section_activities
                     WHERE section_id = ?1 AND activity_id = ?2 ORDER BY start_index",
                )
                .map_err(|e| e.to_string())?;
            statement
                .query_map(params![section_id, activity_id], |row| row.get(0))
                .map_err(|e| e.to_string())?
                .collect::<rusqlite::Result<Vec<u32>>>()
                .map_err(|e| e.to_string())?
        };
        let Some(landing) = exclusion_landing(row, start, &rebuilt) else {
            return Ok(false);
        };
        let mut changed = 0usize;
        for lap in landing {
            changed += self
                .db
                .execute(
                    "UPDATE section_activities SET excluded = 1 WHERE section_id = ?1 AND activity_id = ?2 AND start_index = ?3",
                    params![section_id, activity_id, lap],
                )
                .map_err(|e| e.to_string())?;
        }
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
                || row.ground.as_ref().is_some_and(|ground| {
                    ground.version_missing || ground_line(&self.db, ground).is_some()
                });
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
            // A version the record no longer holds keeps its number on the
            // section the row names by id, and none on another section, whose
            // numbering it does not share. No line is stored for it.
            Some(imported) if ground.version_missing => own.then_some(imported),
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
        let carried =
            sections::changes::CarriedRow::from_values(&row.values, &section_id, at, kind, version);
        // A section forms once. The forming this library's detect wrote when
        // the restored rides cut the ground again is the record's, so the
        // record's row takes its place and the ledger reads as it was.
        let reformed = if kind == sections::history::KIND_FORMED {
            sections::changes::reform_carried_on(&self.db, &carried).map_err(|e| e.to_string())?
        } else {
            0
        };
        if reformed == 0 {
            sections::changes::place_carried_on(&self.db, &carried).map_err(|e| e.to_string())?;
        }
        Ok(true)
    }
}

#[cfg(test)]
#[path = "tests/record_restore_tests.rs"]
mod tests;
