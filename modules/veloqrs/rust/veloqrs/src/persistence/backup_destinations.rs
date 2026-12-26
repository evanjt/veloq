//! Each backup destination's ledger: the failure it last ended with, and
//! whether an upload to it is in flight now.
//!
//! The app's upload loop opens and closes every destination through
//! [`destination_step`]: started, then sent or failed with the failure's kind.
//! The failures are kept as JSON in one settings row, keyed by destination id,
//! in the shape earlier builds wrote, so a row an older build left reads as it
//! is. Which failures the athlete is told of is decided here once, by
//! [`told`], so the backup page and the jobs row give the same answer.

use std::collections::{BTreeMap, BTreeSet};

use crate::poison::Recover;

/// The setting the failures are kept under, as JSON keyed by destination id.
pub const FAILURES_KEY: &str = "__last_backup_failure";

/// The setting naming the destinations still owed the last record, as a JSON
/// array of ids.
pub const OWED_CARRIERS_KEY: &str = "__backup_owed_carriers";

/// The setting naming the owed destinations whose copy the athlete asked for,
/// which turning the schedule off keeps, as a JSON array of ids.
pub const OWED_ASKED_KEY: &str = "__backup_owed_asked";

/// The setting holding when each destination last took a copy and the server,
/// folder or account that was, as JSON keyed by destination id.
pub const STAMPS_KEY: &str = "__last_backup_by_destination";

/// The id the phone's own failure is kept under, beside the destinations':
/// a run that could not write the record archive here.
pub const DEVICE_ID: &str = "device";

/// The slot of a destination's objects failure ends with this, after the
/// destination's id, apart from its record failure.
const OBJECTS_SUFFIX: &str = ":objects";

/// How long a failure that passes on its own may last before the athlete is
/// told of it. A night offline is not worth a line, a week of it is.
/// Unit: millisecond.
pub const TELL_PASSING_AFTER_MS: i64 = 3 * 24 * 60 * 60 * 1000;

/// Why a destination did not take a copy.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "snake_case")]
pub enum FfiBackupFailureKind {
    /// The destination refused the credentials.
    Auth,
    /// The account's sign-in lapsed.
    Signin,
    /// The destination is full.
    Quota,
    /// The destination refused the path.
    Path,
    /// The server failed to answer, or asked for a wait.
    Server,
    /// The connection dropped.
    Transport,
    /// The chosen folder cannot be reached.
    FolderUnavailable,
    /// iCloud Drive cannot be reached.
    IcloudUnavailable,
    /// iCloud Drive may not hold what the backup carries.
    IcloudScope,
    /// The copy did not read back the same.
    Unverified,
    /// The stored address may not carry the credential.
    Address,
    /// The phone could not write the record archive.
    Device,
    /// The pack run is held for rides a destination lists and the library lacks.
    PacksHeld,
}

impl FfiBackupFailureKind {
    /// Whether the failure is still there on the next attempt without the
    /// athlete acting.
    pub fn permanent(self) -> bool {
        use FfiBackupFailureKind::{
            Address, Auth, Device, FolderUnavailable, IcloudScope, IcloudUnavailable, PacksHeld,
            Path, Quota, Server, Signin, Transport, Unverified,
        };
        match self {
            Address | Auth | Signin | Quota | Path | FolderUnavailable | IcloudUnavailable
            | IcloudScope | PacksHeld => true,
            Server | Transport | Unverified | Device => false,
        }
    }
}

/// One step of an upload to a destination.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum FfiDestinationStep {
    /// The upload to the destination begins.
    Started,
    /// The destination took what it was sent, so its failure is forgotten and
    /// it is owed nothing. With a target, the server, folder or account it
    /// took the copy at, the destination's stamp is written.
    Sent {
        target: Option<String>,
        /// The objects this step sent, none for the record copy.
        /// Unit: count.
        objects: u32,
        /// The bytes this step sent.
        /// Unit: byte.
        bytes: crate::WholeNumber,
    },
    /// The destination did not take it. With no kind the upload ended on an
    /// error no kind names, and the failure on record is left as it was. The
    /// copy stays owed unless the kind is one the athlete must act on, and a
    /// lapsed sign-in stays owed for when they sign in again.
    Failed {
        kind: Option<FfiBackupFailureKind>,
        /// The HTTP status the destination answered with, when it answered.
        /// Unit: identifier.
        status: Option<u32>,
        /// Whether the athlete's own Back up now sent it.
        asked: bool,
    },
    /// The upload ended with nothing sent and nothing judged, or the
    /// destination was not tried. `owed` says whether it owes the copy now,
    /// and with none the owed list is left as it was. `asked` is as for a
    /// failure.
    Skipped { owed: Option<bool>, asked: bool },
    /// The failure is forgotten with nothing sent: the athlete signed in again.
    Cleared,
}

/// A failure on record for one destination.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiDestinationFailure {
    /// The destination, its objects slot (`webdav:objects`) or `device`.
    pub id: String,
    pub kind: FfiBackupFailureKind,
    /// Unit: identifier.
    pub status: Option<u32>,
    /// The latest attempt.
    /// Unit: epoch_millisecond.
    pub at_ms: crate::WholeNumber,
    /// The first attempt of the run of failures this one ends.
    /// Unit: epoch_millisecond.
    pub since_ms: crate::WholeNumber,
    /// Whether the athlete is told of it now.
    pub told: bool,
}

/// One destination as the backup job's page lists it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiBackupJobDestination {
    /// The destination: `device`, `webdav`, `folder`, `googleDrive` or `icloud`.
    pub id: String,
    /// When it last took a copy.
    /// Unit: epoch_millisecond.
    pub sent_at_ms: Option<crate::WholeNumber>,
    /// Whether it is owed the last copy: left owed by the last run, or failing.
    pub owed: bool,
    /// When the copy it is owed began to fail, or the last copy it took when
    /// it failed nothing. Nothing when it is not owed or neither is known.
    /// Unit: epoch_millisecond.
    pub owed_since_ms: Option<crate::WholeNumber>,
    /// The failure on record for it, with its kind and whether the athlete
    /// is told of it. `None` when it has none.
    pub failure: Option<FfiDestinationFailure>,
}

/// A failure as the row keeps it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Failure {
    pub(crate) kind: FfiBackupFailureKind,
    pub(crate) status: Option<u32>,
    pub(crate) at_ms: i64,
    pub(crate) since_ms: i64,
}

/// Whether the athlete is told of `failure` at `now_ms`: the phone's own
/// failure and a permanent one at once, since the athlete has to act on them,
/// and one that passes on its own only once it has lasted
/// [`TELL_PASSING_AFTER_MS`].
pub(crate) fn told(failure: &Failure, now_ms: i64) -> bool {
    failure.kind == FfiBackupFailureKind::Device
        || failure.kind.permanent()
        || now_ms.saturating_sub(failure.since_ms) >= TELL_PASSING_AFTER_MS
}

/// The destination a slot belongs to: `webdav:objects` is WebDAV's.
pub(crate) fn destination_of(slot: &str) -> &str {
    slot.strip_suffix(OBJECTS_SUFFIX).unwrap_or(slot)
}

fn stored_failures(
    conn: &rusqlite::Connection,
) -> rusqlite::Result<BTreeMap<String, serde_json::Value>> {
    Ok(
        crate::persistence::settings::setting_from(conn, FAILURES_KEY)?
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default(),
    )
}

/// One stored entry, or `None` for one whose kind this build cannot read.
/// An entry with no `since` started at its `at`, as older builds wrote it.
fn read_entry(entry: &serde_json::Value) -> Option<Failure> {
    let kind = serde_json::from_value(entry.get("kind")?.clone()).ok()?;
    let at_ms = entry
        .get("at")
        .and_then(serde_json::Value::as_f64)
        .map_or(0, |at| at as i64);
    Some(Failure {
        kind,
        status: entry
            .get("status")
            .and_then(serde_json::Value::as_u64)
            .and_then(|status| u32::try_from(status).ok()),
        at_ms,
        since_ms: entry
            .get("since")
            .and_then(serde_json::Value::as_f64)
            .map_or(at_ms, |since| since as i64),
    })
}

/// Every failure on record, by slot, the ones that pass on their own included.
pub(crate) fn failures(conn: &rusqlite::Connection) -> rusqlite::Result<BTreeMap<String, Failure>> {
    Ok(stored_failures(conn)?
        .iter()
        .filter_map(|(id, entry)| Some((id.clone(), read_entry(entry)?)))
        .collect())
}

/// Every failure on record, each marked with whether the athlete is told of
/// it at `now_ms`, in slot order.
pub fn failures_at(
    conn: &rusqlite::Connection,
    now_ms: i64,
) -> rusqlite::Result<Vec<FfiDestinationFailure>> {
    Ok(failures(conn)?
        .into_iter()
        .map(|(id, failure)| FfiDestinationFailure {
            told: told(&failure, now_ms),
            id,
            kind: failure.kind,
            status: failure.status,
            at_ms: crate::WholeNumber(failure.at_ms),
            since_ms: crate::WholeNumber(failure.since_ms),
        })
        .collect())
}

/// The destinations still owed the last record, as the run left them.
pub(crate) fn owed_destinations(conn: &rusqlite::Connection) -> rusqlite::Result<BTreeSet<String>> {
    Ok(
        crate::persistence::settings::setting_from(conn, OWED_CARRIERS_KEY)?
            .and_then(|raw| serde_json::from_str::<Vec<serde_json::Value>>(&raw).ok())
            .into_iter()
            .flatten()
            .filter_map(|id| id.as_str().map(str::to_string))
            .collect(),
    )
}

/// Every destination that took a copy, is owed one or has a failure on
/// record, each once, in id order: the backup job page's list. Each carries
/// its failure as it reads at `now_ms`, the record slot ahead of its objects
/// slot, with whether the athlete is told of it.
pub fn job_destinations_at(
    conn: &rusqlite::Connection,
    now_ms: i64,
) -> rusqlite::Result<Vec<FfiBackupJobDestination>> {
    let stamps: BTreeMap<String, serde_json::Value> = crate::persistence::settings::setting_from(
        conn,
        crate::persistence::seal::pack_run::DESTINATION_STAMPS_KEY,
    )?
    .and_then(|raw| serde_json::from_str(&raw).ok())
    .unwrap_or_default();
    let mut owed_since: BTreeMap<String, Option<i64>> = BTreeMap::new();
    for id in owed_destinations(conn)? {
        owed_since.entry(id).or_insert(None);
    }
    let mut failed: BTreeMap<String, FfiDestinationFailure> = BTreeMap::new();
    for failure in failures_at(conn, now_ms)? {
        let id = destination_of(&failure.id).to_string();
        let entry = owed_since.entry(id.clone()).or_insert(None);
        *entry = Some(entry.map_or(failure.since_ms.0, |since| since.min(failure.since_ms.0)));
        if failure.id == id || !failed.contains_key(&id) {
            failed.insert(id, failure);
        }
    }
    let sent = |id: &str| {
        stamps
            .get(id)
            .and_then(|stamp| stamp.get("at")?.as_f64())
            .map(|at| at as i64)
    };
    let mut ids: BTreeSet<String> = stamps.keys().cloned().collect();
    ids.extend(owed_since.keys().cloned());
    Ok(ids
        .into_iter()
        .map(|id| {
            let owed = owed_since.contains_key(&id);
            let sent_at = sent(&id);
            let since = owed_since
                .get(&id)
                .copied()
                .flatten()
                .or(sent_at.filter(|_| owed));
            FfiBackupJobDestination {
                sent_at_ms: sent_at.map(crate::WholeNumber),
                owed,
                owed_since_ms: since.map(crate::WholeNumber),
                failure: failed.remove(&id),
                id,
            }
        })
        .collect())
}

/// The destinations an upload is in flight to now. Kept in this process only:
/// a kill ends every upload.
static UPLOADING: std::sync::Mutex<BTreeSet<String>> = std::sync::Mutex::new(BTreeSet::new());

/// Set when the athlete stopped the backup while an upload was in flight, and
/// answered at the end of that upload, so the loop sends nothing more.
static STOP_ASKED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// What each destination has been sent since its record upload last opened,
/// as objects and bytes, so a destination's objects slot adds to the tally its
/// record slot began. Kept in this process only.
static SENT: std::sync::Mutex<BTreeMap<String, (u32, u64)>> =
    std::sync::Mutex::new(BTreeMap::new());

/// The objects and bytes every destination has been sent this run, for the
/// jobs row.
pub(crate) fn sent_this_run() -> (u32, u64) {
    SENT.lock_recover()
        .values()
        .fold((0, 0), |all, (objects, bytes)| {
            (all.0.saturating_add(*objects), all.1.saturating_add(*bytes))
        })
}

/// Whether an upload to some destination is in flight now.
pub(crate) fn uploading() -> bool {
    !UPLOADING.lock_recover().is_empty()
}

/// Ask the upload in flight to stop once the destination in hand ends.
/// Answers whether one was going; with none going nothing is kept, so a stop
/// never lands on a later run.
pub(crate) fn ask_upload_stop() -> bool {
    let uploads = UPLOADING.lock_recover();
    if uploads.is_empty() {
        return false;
    }
    STOP_ASKED.store(true, std::sync::atomic::Ordering::SeqCst);
    true
}

/// Record `step` for the destination or slot `id` at `now_ms`, and answer
/// whether the upload goes on: false once, at the end of the destination in
/// hand, after the athlete stopped the backup. A failure keeps the first
/// attempt of its run of failures, so a destination failing for a week says
/// so; a sent copy and a clear forget it.
pub fn destination_step_at(
    conn: &rusqlite::Connection,
    id: &str,
    step: &FfiDestinationStep,
    now_ms: i64,
) -> rusqlite::Result<bool> {
    let go_on = match step {
        FfiDestinationStep::Started => {
            if destination_of(id) == id {
                SENT.lock_recover().remove(id);
            }
            UPLOADING.lock_recover().insert(id.to_string());
            return Ok(!STOP_ASKED.load(std::sync::atomic::Ordering::SeqCst));
        }
        FfiDestinationStep::Sent { .. }
        | FfiDestinationStep::Failed { .. }
        | FfiDestinationStep::Skipped { .. } => {
            if let FfiDestinationStep::Sent { objects, bytes, .. } = step {
                let mut sent = SENT.lock_recover();
                let tally = sent.entry(destination_of(id).to_string()).or_default();
                tally.0 = tally.0.saturating_add(*objects);
                tally.1 = tally.1.saturating_add(u64::try_from(bytes.0).unwrap_or(0));
            }
            let mut uploads = UPLOADING.lock_recover();
            uploads.remove(id);
            !(uploads.is_empty() && STOP_ASKED.swap(false, std::sync::atomic::Ordering::SeqCst))
        }
        FfiDestinationStep::Cleared => true,
    };
    write_failure(conn, id, step, now_ms)?;
    write_owed(conn, id, step)?;
    if let FfiDestinationStep::Sent {
        target: Some(target),
        ..
    } = step
        && destination_of(id) == id
    {
        write_stamp(conn, id, target, now_ms)?;
    }
    Ok(go_on)
}

fn write_failure(
    conn: &rusqlite::Connection,
    id: &str,
    step: &FfiDestinationStep,
    now_ms: i64,
) -> rusqlite::Result<()> {
    let mut stored = stored_failures(conn)?;
    let earlier = stored.get(id).and_then(read_entry);
    if matches!(step, FfiDestinationStep::Skipped { .. }) {
        return Ok(());
    }
    if let FfiDestinationStep::Failed { kind, status, .. } = step {
        let Some(kind) = kind else {
            return Ok(());
        };
        let since_ms = earlier.map_or(now_ms, |failure| failure.since_ms);
        stored.insert(
            id.to_string(),
            serde_json::json!({
                "kind": kind,
                "status": status,
                "at": now_ms,
                "since": since_ms,
            }),
        );
    } else if stored.remove(id).is_none() {
        return Ok(());
    }
    let value = if stored.is_empty() {
        String::new()
    } else {
        serde_json::to_string(&stored).unwrap_or_default()
    };
    crate::persistence::settings::set_settings_on(conn, &[(FAILURES_KEY.to_string(), value)])
        .map(|_| ())
}

/// Whether `id` is a destination a copy of the record is owed to, not its
/// objects slot or the phone.
fn is_destination(id: &str) -> bool {
    id != DEVICE_ID && destination_of(id) == id
}

fn stored_ids(conn: &rusqlite::Connection, key: &str) -> rusqlite::Result<Vec<String>> {
    Ok(crate::persistence::settings::setting_from(conn, key)?
        .and_then(|raw| serde_json::from_str::<Vec<serde_json::Value>>(&raw).ok())
        .into_iter()
        .flatten()
        .filter_map(|id| id.as_str().map(str::to_string))
        .collect())
}

fn write_ids(conn: &rusqlite::Connection, key: &str, ids: &[String]) -> rusqlite::Result<()> {
    let value = if ids.is_empty() {
        String::new()
    } else {
        serde_json::to_string(ids).unwrap_or_default()
    };
    if crate::persistence::settings::setting_from(conn, key)?.unwrap_or_default() == value {
        return Ok(());
    }
    crate::persistence::settings::set_settings_on(conn, &[(key.to_string(), value)]).map(|_| ())
}

/// Keep the owed list as the step leaves it: a sent copy takes the
/// destination out, a failure or skip puts it in or takes it out by what the
/// step says. A run the athlete asked for marks the copy asked, and a
/// scheduled one keeps that word for a destination already owed.
fn write_owed(
    conn: &rusqlite::Connection,
    id: &str,
    step: &FfiDestinationStep,
) -> rusqlite::Result<()> {
    if !is_destination(id) {
        return Ok(());
    }
    let (owes, asked) = match step {
        FfiDestinationStep::Sent { .. } => (false, false),
        FfiDestinationStep::Failed { kind, asked, .. } => (
            kind.is_none_or(|kind| !kind.permanent() || kind == FfiBackupFailureKind::Signin),
            *asked,
        ),
        FfiDestinationStep::Skipped {
            owed: Some(owed),
            asked,
        } => (*owed, *asked),
        FfiDestinationStep::Skipped { owed: None, .. } => return Ok(()),
        FfiDestinationStep::Started | FfiDestinationStep::Cleared => return Ok(()),
    };
    let mut owed = stored_ids(conn, OWED_CARRIERS_KEY)?;
    let mut kept_asked = stored_ids(conn, OWED_ASKED_KEY)?;
    owed.retain(|held| held != id);
    kept_asked.retain(|held| held != id);
    if owes {
        owed.push(id.to_string());
        owed.sort();
        if asked
            || stored_ids(conn, OWED_ASKED_KEY)?
                .iter()
                .any(|held| held == id)
        {
            kept_asked.push(id.to_string());
            kept_asked.sort();
        }
    }
    write_ids(conn, OWED_ASKED_KEY, &kept_asked)?;
    write_ids(conn, OWED_CARRIERS_KEY, &owed)
}

fn write_stamp(
    conn: &rusqlite::Connection,
    id: &str,
    target: &str,
    now_ms: i64,
) -> rusqlite::Result<()> {
    let mut stamps: BTreeMap<String, serde_json::Value> =
        crate::persistence::settings::setting_from(conn, STAMPS_KEY)?
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default();
    stamps.insert(
        id.to_string(),
        serde_json::json!({ "at": now_ms, "to": target }),
    );
    crate::persistence::settings::set_settings_on(
        conn,
        &[(
            STAMPS_KEY.to_string(),
            serde_json::to_string(&stamps).unwrap_or_default(),
        )],
    )
    .map(|_| ())
}

/// [`destination_step_at`] now.
pub fn destination_step(
    conn: &rusqlite::Connection,
    id: &str,
    step: &FfiDestinationStep,
) -> rusqlite::Result<bool> {
    destination_step_at(conn, id, step, crate::persistence::attempts::now_ms())
}

/// Forget every upload in flight, for a test that starts one.
#[cfg(test)]
pub(crate) fn forget_uploads() {
    UPLOADING.lock_recover().clear();
    STOP_ASKED.store(false, std::sync::atomic::Ordering::SeqCst);
}

#[cfg(test)]
#[path = "tests/backup_destinations.rs"]
mod tests;
