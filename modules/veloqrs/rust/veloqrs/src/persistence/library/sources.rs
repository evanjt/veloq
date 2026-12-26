//! The sources a library is filled from: intervals.icu, a Garmin key, files
//! the athlete imported, rides recorded on this phone, the phone's health
//! store.
//!
//! The one owner of which sources a library has. A source is one row per
//! kind, and removing it disables the row and stamps it rather than deleting
//! it, so adding it back is the same row. Neither touches a row of any other
//! table: what a source brought stays when it goes. Credentials stay in the
//! keychain; a row names the scheme and the account and never a secret.

use super::capabilities::{FfiDataKind, suppliers_of};
use crate::net::sync::FfiSyncErrorReason;
use crate::poison::Recover;
use rusqlite::{Connection, OptionalExtension, params};
use std::collections::HashMap;
use std::sync::Mutex;

pub use crate::persistence::source_kind::SourceKind as FfiSourceKind;

/// How a source signs in. The credential itself stays in the keychain.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[repr(u8)]
pub enum FfiSourceScheme {
    /// An intervals.icu OAuth token.
    Oauth = 1,
    /// An intervals.icu API key.
    ApiKey = 2,
    /// A Garmin Personal key.
    PersonalKey = 3,
}

impl FfiSourceScheme {
    /// The word the table stores.
    pub const fn as_str(self) -> &'static str {
        match self {
            FfiSourceScheme::Oauth => "oauth",
            FfiSourceScheme::ApiKey => "api_key",
            FfiSourceScheme::PersonalKey => "personal_key",
        }
    }

    /// The scheme a stored word names, or `None` for none or one this build
    /// does not know.
    pub fn parse(word: &str) -> Option<Self> {
        match word {
            "oauth" => Some(FfiSourceScheme::Oauth),
            "api_key" => Some(FfiSourceScheme::ApiKey),
            "personal_key" => Some(FfiSourceScheme::PersonalKey),
            _ => None,
        }
    }
}

/// Whether a source of the library can be used now.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiSourceState {
    /// The source is enabled and holds what it signs in with, or needs none.
    Connected,
    /// The source is enabled and the engine holds no credential for it.
    SignInNeeded,
    /// The source was removed. Its row stays.
    Removed,
}

/// One source of the library, connected now or removed.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLibrarySourceEntry {
    pub kind: FfiSourceKind,
    pub scheme: Option<FfiSourceScheme>,
    /// The account the source names: an intervals.icu athlete id, the id
    /// Garmin keeps for an account. None when the source has no account or
    /// it is not known.
    pub account_ref: Option<String>,
    /// Whether the source is connected now. A removed source keeps its row.
    pub enabled: bool,
    /// Whether the source can be used now. `enabled` says the library has the
    /// source; this also asks whether the engine holds the credential it signs
    /// in with. A read of the row alone says `Connected` for an enabled row,
    /// and the read that serves the library settles it against the held
    /// credentials.
    pub state: FfiSourceState,
    /// When the source was last added.
    /// Unit: epoch_second.
    pub added_at: f64,
    /// When the source was removed, none while it is connected.
    /// Unit: epoch_second.
    pub removed_at: Option<f64>,
    /// When the source last answered in full.
    /// Unit: epoch_second.
    pub last_success_at: Option<f64>,
    /// What the source last failed with, none since it last answered. The
    /// reason's word, kept for a bug report; readers branch on
    /// `last_error_reason`.
    pub last_error: Option<String>,
    /// The kind of failure `last_error` holds. Text no reason names, such as
    /// a message an earlier build stored, reads as `Internal`.
    pub last_error_reason: Option<FfiSyncErrorReason>,
    /// Whether the phone's own permission for this source is still to be
    /// given on this phone: a health source a restore placed, whose grant
    /// lives with the phone and never travelled. Connecting the source again
    /// clears it.
    pub needs_access: bool,
    /// Whether the source is working now. The row never holds it: the read
    /// that serves the library fills it from the sync service, the Garmin pull
    /// and the health reads the app reports, and a read of the row alone says `Idle`.
    pub run: FfiSourceRun,
}

/// Where a source's run stands.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum FfiSourceRun {
    /// Nothing is running and nothing waits.
    Idle,
    Running,
    /// The run is held back and resumes by itself.
    Paused {
        /// Unit: epoch_millisecond.
        resumes_at_ms: f64,
    },
}

/// A connected source that failed, why, and when it last answered in full.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSourceFailure {
    pub kind: FfiSourceKind,
    pub reason: FfiSyncErrorReason,
    /// When this source last answered in full, none if it never has. The
    /// library's newest answer is on `FfiLibraryState`, and may be another
    /// source's.
    /// Unit: epoch_second.
    pub last_success_at: Option<f64>,
}

/// What a wipe of the library does to each ride, each ride in one fate:
/// recorded here and kept, back from intervals.icu, back from Garmin, back
/// from the phone's health store, or deleted for good. A ride held by an
/// imported file is also counted apart.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRideFates {
    /// Rides a connected intervals.icu source holds that were not recorded
    /// here.
    /// Unit: count.
    pub returning: u32,
    /// Rides a connected Garmin key holds that intervals.icu does not and
    /// that were not recorded here: the Garmin pull brings them back.
    /// Unit: count.
    pub from_garmin: u32,
    /// Rides a connected Health Connect or Apple Health source holds that no
    /// intervals.icu or Garmin source does and that were not recorded here.
    /// The health store sends them again only as far back as the phone lets
    /// the app read it, which the engine cannot see, so a surface that counts
    /// them says so.
    /// Unit: count.
    pub from_health_store: u32,
    /// Rides recorded on this phone. A wipe keeps the recording and clears the
    /// edits and labels made on it.
    /// Unit: count.
    pub recorded: u32,
    /// Rides none of those holds: a wipe deletes them for good.
    /// Unit: count.
    pub for_good: u32,
    /// Rides an imported file holds, connected or not.
    /// Unit: count.
    pub imported: u32,
}

/// What the library's sources say together.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLibraryState {
    /// Whether any connected source is running.
    pub running: bool,
    /// When the earliest paused connected source resumes.
    /// Unit: epoch_millisecond.
    pub resumes_at_ms: Option<f64>,
    /// The source that resumes at `resumes_at_ms`.
    pub resumes_kind: Option<FfiSourceKind>,
    /// The connected sources whose last run failed, in the order given. A
    /// paused source is waiting, not failed, and is not here.
    pub failed: Vec<FfiSourceFailure>,
    /// When the newest connected source last answered in full, none while no
    /// connected source has.
    /// Unit: epoch_second.
    pub last_success_at: Option<f64>,
    /// Whether the library has had its first answer: a connected source has a
    /// last success, or no connected source is one that is read (files and
    /// the phone alone) and the library holds a ride.
    pub settled: bool,
    /// What a wipe does to the rides. `library_state` leaves it zero: the read
    /// that has the database fills it from `ride_fates`.
    pub rides: FfiRideFates,
    /// Who answers each kind of data in this library: a connected source,
    /// the phone, or nothing.
    pub capabilities: Vec<super::capabilities::FfiDataCapability>,
}

/// Whether the source is one the app reads from somewhere else, so its first
/// answer is what settles the library.
const fn is_read(kind: FfiSourceKind) -> bool {
    !matches!(kind, FfiSourceKind::Files | FfiSourceKind::Phone)
}

/// The library's state from its sources. A disabled source says nothing.
/// `holds_a_ride` is whether the library stores any ride.
pub fn library_state(sources: &[FfiLibrarySourceEntry], holds_a_ride: bool) -> FfiLibraryState {
    let mut state = FfiLibraryState {
        running: false,
        resumes_at_ms: None,
        resumes_kind: None,
        failed: Vec::new(),
        last_success_at: None,
        settled: false,
        rides: FfiRideFates::default(),
        capabilities: super::capabilities::library_capabilities(sources),
    };
    let mut reads = false;
    for source in sources.iter().filter(|source| source.enabled) {
        reads |= is_read(source.kind);
        if source.state == FfiSourceState::SignInNeeded {
            // An enabled row with no credential cannot run, and says so
            // however the last run ended.
            state.failed.push(FfiSourceFailure {
                kind: source.kind,
                reason: FfiSyncErrorReason::Unauthorized,
                last_success_at: source.last_success_at,
            });
            continue;
        }
        if let Some(at) = source.last_success_at
            && state.last_success_at.is_none_or(|newest| at > newest)
        {
            state.last_success_at = Some(at);
        }
        match source.run {
            FfiSourceRun::Running => state.running = true,
            FfiSourceRun::Paused { resumes_at_ms } => {
                if state
                    .resumes_at_ms
                    .is_none_or(|earliest| resumes_at_ms < earliest)
                {
                    state.resumes_at_ms = Some(resumes_at_ms);
                    state.resumes_kind = Some(source.kind);
                }
            }
            FfiSourceRun::Idle => {
                if let Some(reason) = source.last_error_reason {
                    state.failed.push(FfiSourceFailure {
                        kind: source.kind,
                        reason,
                        last_success_at: source.last_success_at,
                    });
                }
            }
        }
    }
    state.settled = state.last_success_at.is_some() || (!reads && holds_a_ride);
    state
}

/// The library's state read against the database: the library's rides, and
/// for the intervals.icu row the newer of its own last success and the time
/// the sync setting holds, which a library written before the row carried a
/// success still has.
pub fn library_state_in(
    conn: &Connection,
    sources: &[FfiLibrarySourceEntry],
) -> rusqlite::Result<FfiLibraryState> {
    let mut sources = sources.to_vec();
    let older = crate::persistence::settings::setting_from(
        conn,
        crate::persistence::settings_keys::SYNC_LAST_SUCCESS_AT,
    )?
    .and_then(|value| chrono::DateTime::parse_from_rfc3339(&value).ok())
    .map(|at| at.timestamp() as f64);
    if let Some(older) = older
        && let Some(row) = sources
            .iter_mut()
            .find(|source| source.kind == FfiSourceKind::Intervals)
        && row.last_success_at.is_none_or(|own| older > own)
    {
        row.last_success_at = Some(older);
    }
    let holds_a_ride = conn.query_row(
        &format!(
            "SELECT EXISTS (SELECT 1 FROM ({}))",
            crate::persistence::ride_sources::STORED_RIDES_SQL
        ),
        [],
        |row| row.get(0),
    )?;
    Ok(library_state(&sources, holds_a_ride))
}

/// Every source the library has had, connected ones first, then by kind.
pub fn list(conn: &Connection) -> rusqlite::Result<Vec<FfiLibrarySourceEntry>> {
    let mut stmt = conn.prepare_cached(
        "SELECT kind, scheme, account_ref, enabled, added_at, removed_at,
                last_success_at, last_error
         FROM library_sources ORDER BY enabled DESC, kind",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, Option<String>>(1)?,
            row.get::<_, Option<String>>(2)?,
            row.get::<_, bool>(3)?,
            row.get::<_, f64>(4)?,
            row.get::<_, Option<f64>>(5)?,
            row.get::<_, Option<f64>>(6)?,
            row.get::<_, Option<String>>(7)?,
        ))
    })?;
    let mut sources = Vec::new();
    for row in rows {
        let (kind, scheme, account_ref, enabled, added_at, removed_at, success, error) = row?;
        // A kind a later build wrote is passed over rather than misnamed.
        let Some(kind) = FfiSourceKind::parse(&kind) else {
            continue;
        };
        sources.push(FfiLibrarySourceEntry {
            kind,
            scheme: scheme.as_deref().and_then(FfiSourceScheme::parse),
            account_ref,
            enabled,
            state: if enabled {
                FfiSourceState::Connected
            } else {
                FfiSourceState::Removed
            },
            added_at,
            removed_at,
            last_success_at: success,
            last_error_reason: error.as_deref().map(FfiSyncErrorReason::from_word),
            last_error: error,
            needs_access: needs_access(conn, kind),
            run: FfiSourceRun::Idle,
        });
    }
    Ok(sources)
}

/// The sources whose permission the phone holds and a backup cannot carry.
fn holds_phone_permission(kind: FfiSourceKind) -> bool {
    matches!(
        kind,
        FfiSourceKind::HealthConnect | FfiSourceKind::AppleHealth
    )
}

/// The setting that marks a source as needing its permission on this phone.
/// A key under `__` is never part of a backup, so the state stays with the
/// device that holds the missing permission.
fn needs_access_key(kind: FfiSourceKind) -> String {
    format!("__source_needs_access_{}", kind.as_str())
}

/// Whether the source of `kind` still needs its permission on this phone.
fn needs_access(conn: &Connection, kind: FfiSourceKind) -> bool {
    conn.query_row(
        "SELECT 1 FROM settings WHERE key = ?1",
        [needs_access_key(kind)],
        |_| Ok(()),
    )
    .optional()
    .ok()
    .flatten()
    .is_some()
}

fn set_needs_access(conn: &Connection, kind: FfiSourceKind, needed: bool) -> rusqlite::Result<()> {
    if needed {
        conn.execute(
            "INSERT OR REPLACE INTO settings (key, value) VALUES (?1, '1')",
            [needs_access_key(kind)],
        )?;
    } else {
        conn.execute(
            "DELETE FROM settings WHERE key = ?1",
            [needs_access_key(kind)],
        )?;
    }
    Ok(())
}

/// The source of `kind`, connected or removed, or `None` when the library
/// has never had it.
pub fn get(
    conn: &Connection,
    kind: FfiSourceKind,
) -> rusqlite::Result<Option<FfiLibrarySourceEntry>> {
    Ok(list(conn)?.into_iter().find(|source| source.kind == kind))
}

/// Whether the source of `kind` is connected now.
pub fn is_enabled(conn: &Connection, kind: FfiSourceKind) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT enabled FROM library_sources WHERE kind = ?1",
        [kind.as_str()],
        |row| row.get::<_, bool>(0),
    )
    .optional()
    .map(|enabled| enabled.unwrap_or(false))
}

/// Whether the source of `kind` was connected and has since been removed. A
/// library with no row for it, or one still connected, is not.
pub fn is_removed(conn: &Connection, kind: FfiSourceKind) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT NOT enabled AND removed_at IS NOT NULL FROM library_sources WHERE kind = ?1",
        [kind.as_str()],
        |row| row.get::<_, bool>(0),
    )
    .optional()
    .map(|removed| removed.unwrap_or(false))
}

/// Whether the library has had a source that supplies `kind` and removed it,
/// with no source that supplies it connected now. A library with no row for
/// such a source is not removed, so its stored data stays offered.
pub fn supplier_removed(conn: &Connection, kind: FfiDataKind) -> rusqlite::Result<bool> {
    let mut removed = false;
    for source in suppliers_of(kind) {
        let enabled: Option<bool> = conn
            .query_row(
                "SELECT enabled FROM library_sources WHERE kind = ?1",
                [source.as_str()],
                |row| row.get(0),
            )
            .optional()?;
        match enabled {
            Some(true) => return Ok(false),
            Some(false) => removed = true,
            None => {}
        }
    }
    Ok(removed)
}

/// What `add` did to the source row.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiSourceAdd {
    /// The source was connected as it is: nothing changed.
    Unchanged,
    /// The library had never had the source; its row is new.
    Added,
    /// A removed source is connected again on its row.
    Reconnected,
    /// A connected source took another scheme, or its first account.
    Updated,
    /// The source now names another account than the one it held. Every ride
    /// the first account brought stays and is no longer held by the source.
    Replaced {
        previous_account: String,
        /// How many rides lost the holder they had under `previous_account`.
        rides_kept: u32,
    },
}

/// Connect the source of `kind`, or say again how it signs in. A removed
/// source is the same row connected again, stamped with when; a connected
/// one keeps when it was added. An account left out keeps the one the row
/// names. A different account replaces it: the holders the old account had
/// are stamped gone, so no ride it brought reads as one the new account can
/// send again, and the old account's checkpoints, last success and last error
/// are cleared. No row of any other table is deleted.
pub fn add(
    conn: &Connection,
    kind: FfiSourceKind,
    scheme: Option<FfiSourceScheme>,
    account_ref: Option<&str>,
    now: i64,
) -> rusqlite::Result<FfiSourceAdd> {
    conn.execute_batch("SAVEPOINT library_source_add")?;
    match add_in_savepoint(conn, kind, scheme, account_ref, now)
        .and_then(|added| set_needs_access(conn, kind, false).map(|()| added))
    {
        Ok(added) => {
            conn.execute_batch("RELEASE library_source_add")?;
            Ok(added)
        }
        Err(err) => {
            let _ =
                conn.execute_batch("ROLLBACK TO library_source_add; RELEASE library_source_add");
            Err(err)
        }
    }
}

/// Connect the source of `kind` with the account a key it holds belongs to,
/// as [`add`] does, and make the row's checkpoints that account's. A different
/// account replaces the first and `add` clears them. A row that named no
/// account has checkpoints no account can vouch for, so they are cleared too:
/// that costs listings only, as rides already held are not fetched again. An
/// account the key does not name leaves a row that names one as it is.
pub fn connect_account(
    conn: &Connection,
    kind: FfiSourceKind,
    scheme: FfiSourceScheme,
    account_ref: Option<&str>,
    now: i64,
) -> rusqlite::Result<FfiSourceAdd> {
    let held_blank = get(conn, kind)?.is_some_and(|row| {
        row.account_ref
            .as_deref()
            .is_none_or(|account| account.trim().is_empty())
    });
    let added = add(conn, kind, Some(scheme), account_ref, now)?;
    if held_blank && !matches!(added, FfiSourceAdd::Replaced { .. }) {
        conn.execute(
            "UPDATE library_sources SET cursor_json = NULL WHERE kind = ?1",
            [kind.as_str()],
        )?;
    }
    Ok(added)
}

/// Whether the connected source of `kind` names no account.
pub fn names_no_account(conn: &Connection, kind: FfiSourceKind) -> rusqlite::Result<bool> {
    Ok(get(conn, kind)?.is_some_and(|row| {
        row.enabled
            && row
                .account_ref
                .as_deref()
                .is_none_or(|account| account.trim().is_empty())
    }))
}

/// Name the account a kept key belongs to on a connected source that names
/// none, as an upgraded library's row does until another key connects. A row
/// that names an account, a removed row, a missing row and a key that names no
/// account are left as they are. Says whether the row was written.
pub fn name_blank_account(
    conn: &Connection,
    kind: FfiSourceKind,
    account_ref: Option<&str>,
    now: i64,
) -> rusqlite::Result<bool> {
    let account_ref = account_ref.map(str::trim).filter(|a| !a.is_empty());
    if account_ref.is_none() || !names_no_account(conn, kind)? {
        return Ok(false);
    }
    let scheme = get(conn, kind)?.and_then(|row| row.scheme);
    connect_account(
        conn,
        kind,
        scheme.unwrap_or(FfiSourceScheme::PersonalKey),
        account_ref,
        now,
    )?;
    Ok(true)
}

fn add_in_savepoint(
    conn: &Connection,
    kind: FfiSourceKind,
    scheme: Option<FfiSourceScheme>,
    account_ref: Option<&str>,
    now: i64,
) -> rusqlite::Result<FfiSourceAdd> {
    let account_ref = account_ref.map(str::trim).filter(|a| !a.is_empty());
    let existing = conn
        .query_row(
            "SELECT enabled, account_ref FROM library_sources WHERE kind = ?1",
            [kind.as_str()],
            |row| Ok((row.get::<_, bool>(0)?, row.get::<_, Option<String>>(1)?)),
        )
        .optional()?;
    if let Some(incoming) = account_ref
        && suppliers_of(FfiDataKind::Calendar).any(|source| source == kind)
    {
        let previous = existing
            .as_ref()
            .and_then(|(_, previous)| previous.as_deref())
            .filter(|a| !a.trim().is_empty());
        crate::persistence::calendar_store::follow_account(conn, previous, incoming, now)?;
    }
    let Some((was_enabled, previous)) = existing else {
        insert_or_update(conn, kind, scheme, account_ref, now)?;
        return Ok(FfiSourceAdd::Added);
    };
    let previous = previous.filter(|a| !a.trim().is_empty());
    if let (Some(previous), Some(incoming)) = (previous, account_ref)
        && previous != incoming
    {
        let rides_kept: u32 = conn.query_row(
            "SELECT count(DISTINCT activity_id) FROM ride_sources
             WHERE kind = ?1 AND account_ref = ?2 AND gone_at IS NULL",
            params![kind.as_str(), previous],
            |row| row.get(0),
        )?;
        conn.execute(
            "UPDATE ride_sources SET gone_at = ?3
             WHERE kind = ?1 AND account_ref = ?2 AND gone_at IS NULL",
            params![kind.as_str(), previous, now],
        )?;
        // Going back to an account the library already held makes its rides
        // live again, so the census judges them as ordinary candidates, and
        // their no-file marks from an earlier pass no longer stand.
        if kind == FfiSourceKind::Intervals {
            crate::persistence::originals::clear_original_absent_of_departed(conn, incoming)?;
        }
        conn.execute(
            "UPDATE ride_sources SET gone_at = NULL
             WHERE kind = ?1 AND account_ref = ?2 AND gone_at IS NOT NULL",
            params![kind.as_str(), incoming],
        )?;
        // The days the first account served are shown below every connected
        // source and name none, so each is resolved again now rather than at
        // its next write.
        let departing: Vec<String> = if kind == FfiSourceKind::Intervals {
            let dates = conn
                .prepare_cached("SELECT date FROM wellness_intervals WHERE departed_at IS NULL")?
                .query_map([], |row| row.get(0))?
                .collect::<rusqlite::Result<Vec<String>>>()?;
            conn.execute(
                "UPDATE wellness_intervals SET departed_at = ?1 WHERE departed_at IS NULL",
                [now],
            )?;
            dates
        } else {
            Vec::new()
        };
        conn.execute(
            "UPDATE library_sources
             SET scheme = ?2, account_ref = ?3, added_at = ?4, enabled = 1,
                 removed_at = NULL, cursor_json = NULL, last_success_at = NULL,
                 last_error = NULL
             WHERE kind = ?1",
            params![
                kind.as_str(),
                scheme.map(FfiSourceScheme::as_str),
                incoming,
                now
            ],
        )?;
        crate::persistence::wellness_store::resolve_dates(
            conn,
            departing.iter().map(String::as_str),
        )?;
        return Ok(FfiSourceAdd::Replaced {
            previous_account: previous,
            rides_kept,
        });
    }
    let changed = insert_or_update(conn, kind, scheme, account_ref, now)?;
    Ok(match (changed, was_enabled) {
        (false, _) => FfiSourceAdd::Unchanged,
        (true, false) => FfiSourceAdd::Reconnected,
        (true, true) => FfiSourceAdd::Updated,
    })
}

/// Write the row as `add` names it, and say whether it changed.
fn insert_or_update(
    conn: &Connection,
    kind: FfiSourceKind,
    scheme: Option<FfiSourceScheme>,
    account_ref: Option<&str>,
    now: i64,
) -> rusqlite::Result<bool> {
    let changed = conn.execute(
        "INSERT INTO library_sources (kind, scheme, account_ref, enabled, added_at)
         VALUES (?1, ?2, ?3, 1, ?4)
         ON CONFLICT(kind) DO UPDATE SET
             scheme = excluded.scheme,
             account_ref = COALESCE(excluded.account_ref, account_ref),
             added_at = CASE WHEN enabled THEN added_at ELSE excluded.added_at END,
             enabled = 1,
             removed_at = NULL
         WHERE NOT enabled
            OR scheme IS NOT excluded.scheme
            OR (excluded.account_ref IS NOT NULL AND account_ref IS NOT excluded.account_ref)",
        params![
            kind.as_str(),
            scheme.map(FfiSourceScheme::as_str),
            account_ref,
            now
        ],
    )?;
    Ok(changed > 0)
}

/// Disconnect the source of `kind`. The row stays, stamped with when, and no
/// row any source brought is touched here: the profile values it supplied are
/// removed by the caller that disconnects it. Returns whether a connected
/// source was removed.
pub fn remove(conn: &Connection, kind: FfiSourceKind, now: i64) -> rusqlite::Result<bool> {
    set_needs_access(conn, kind, false)?;
    let changed = conn.execute(
        "UPDATE library_sources SET enabled = 0, removed_at = ?2
         WHERE kind = ?1 AND enabled",
        params![kind.as_str(), now],
    )?;
    Ok(changed > 0)
}

/// What removing a source did and what the library holds after it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSourceRemoval {
    /// Whether a connected source was removed; false for one already removed
    /// or never added.
    pub removed: bool,
    /// Rides that had a connected holder of this kind and have no connected
    /// holder of any kind now. Every one of them stays in the library.
    pub rides_left_unheld: u32,
    /// The kinds still connected.
    pub still_connected: Vec<FfiSourceKind>,
}

/// What a wipe does to each ride, read from `ride_holders`: kept when recorded
/// here and a recording with a stored FIT file still names it, since a wipe
/// rebuilds a ride only from that file, back from intervals.icu, from Garmin or
/// from the health store while a connected holder of that kind holds it, and
/// deleted for good otherwise. One fate per ride, in that order, so a recording
/// is kept whoever else holds it. Every stored ride is counted, one with no GPS
/// track included. `intervals_answers` is whether intervals.icu can answer at
/// all: with its sign-in refused it sends nothing again, and each ride falls to
/// its next connected holder.
pub fn ride_fates(conn: &Connection, intervals_answers: bool) -> rusqlite::Result<FfiRideFates> {
    debug_assert!(crate::persistence::ride_sources::refills_whole_ride(
        FfiSourceKind::Intervals
    ));
    conn.query_row(
        &format!(
        "WITH fate AS (
           SELECT
             EXISTS (SELECT 1 FROM ride_holders h
                     WHERE h.activity_id = a.activity_id AND h.kind = 'phone')
             AND EXISTS (SELECT 1 FROM recordings r
                     WHERE r.engine_activity_id = a.activity_id AND r.fit_path <> '') AS recorded,
             EXISTS (SELECT 1 FROM ride_holders h
                     WHERE h.activity_id = a.activity_id AND h.connected AND h.kind = 'intervals' AND ?1) AS icu,
             EXISTS (SELECT 1 FROM ride_holders h
                     WHERE h.activity_id = a.activity_id AND h.connected AND h.kind = 'garmin') AS garmin,
             EXISTS (SELECT 1 FROM ride_holders h
                     WHERE h.activity_id = a.activity_id AND h.connected
                       AND h.kind IN ('health_connect', 'apple_health')) AS health
           FROM ({}) a)
         SELECT
           (SELECT count(*) FROM fate WHERE NOT recorded AND icu),
           (SELECT count(*) FROM fate WHERE NOT recorded AND NOT icu AND garmin),
           (SELECT count(*) FROM fate WHERE NOT recorded AND NOT icu AND NOT garmin AND health),
           (SELECT count(*) FROM fate WHERE recorded),
           (SELECT count(*) FROM fate
             WHERE NOT recorded AND NOT icu AND NOT garmin AND NOT health),
           (SELECT count(DISTINCT activity_id) FROM ride_holders WHERE kind = 'files')",
        crate::persistence::ride_sources::STORED_RIDES_SQL
        ),
        [intervals_answers],
        |row| {
            Ok(FfiRideFates {
                returning: row.get(0)?,
                from_garmin: row.get(1)?,
                from_health_store: row.get(2)?,
                recorded: row.get(3)?,
                for_good: row.get(4)?,
                imported: row.get(5)?,
            })
        },
    )
}

/// Rides held by connected sources of one kind, by what else holds them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct HeldRides {
    pub kind: FfiSourceKind,
    /// Another connected kind that holds the same rides, or `None` for the
    /// rides no other connected kind holds.
    pub also: Option<FfiSourceKind>,
    pub rides: u32,
}

/// Every connected kind's rides, counted by the other connected holder. A ride
/// three kinds hold counts once under each of the other two. Disconnecting a
/// kind leaves its rides with no other holder without a connected one.
pub(crate) fn rides_by_holder(conn: &Connection) -> rusqlite::Result<Vec<HeldRides>> {
    let mut stmt = conn.prepare_cached(
        "SELECT kinds, count(*) FROM (
             SELECT group_concat(DISTINCT source_kind) AS kinds
             FROM ride_holders WHERE connected GROUP BY activity_id)
         GROUP BY kinds",
    )?;
    let sets = stmt.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, u32>(1)?))
    })?;
    let mut counts: HashMap<(FfiSourceKind, Option<FfiSourceKind>), u32> = HashMap::new();
    for set in sets {
        let (words, rides) = set?;
        // A kind a later build wrote is passed over, as `list` does.
        let kinds: Vec<_> = words.split(',').filter_map(FfiSourceKind::parse).collect();
        for &kind in &kinds {
            if kinds.len() == 1 {
                *counts.entry((kind, None)).or_default() += rides;
            }
            for &also in kinds.iter().filter(|&&also| also != kind) {
                *counts.entry((kind, Some(also))).or_default() += rides;
            }
        }
    }
    Ok(counts
        .into_iter()
        .map(|((kind, also), rides)| HeldRides { kind, also, rides })
        .collect())
}

/// Two connected kinds that ride on the same days and share almost no ride.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[uniffi(name = "FfiSourceOverlap")]
#[serde(rename_all = "camelCase")]
pub struct SourceOverlap {
    /// Days on which both kinds hold a ride.
    /// Unit: count.
    pub shared_days: u32,
    /// Rides intervals.icu holds on those days.
    /// Unit: count.
    pub intervals_rides: u32,
    /// Rides Garmin holds on those days.
    /// Unit: count.
    pub garmin_rides: u32,
    /// Rides both hold, of those days' rides.
    /// Unit: count.
    pub shared_rides: u32,
}

/// Whether the connected intervals.icu and Garmin sources cover the same days
/// without agreeing on the rides: on the days both hold a ride, fewer than one
/// in five of the smaller side's rides is held by both. `None` while either is
/// not connected, while they share no day, or when they agree.
pub fn unmatched_overlap(conn: &Connection) -> rusqlite::Result<Option<SourceOverlap>> {
    let overlap = conn.query_row(
        "WITH held AS (
           SELECT h.activity_id, i.start_local / 86400 AS day,
                  max(h.kind = 'intervals') AS icu, max(h.kind = 'garmin') AS garmin
           FROM ride_holders h
           JOIN ride_identity i ON i.activity_id = h.activity_id
           WHERE h.connected AND h.kind IN ('intervals', 'garmin')
           GROUP BY h.activity_id),
         shared_day AS (
           SELECT day FROM held GROUP BY day HAVING max(icu) AND max(garmin))
         SELECT (SELECT count(*) FROM shared_day),
                coalesce(sum(icu), 0), coalesce(sum(garmin), 0),
                coalesce(sum(icu AND garmin), 0)
         FROM held WHERE day IN (SELECT day FROM shared_day)",
        [],
        |row| {
            Ok(SourceOverlap {
                shared_days: row.get(0)?,
                intervals_rides: row.get(1)?,
                garmin_rides: row.get(2)?,
                shared_rides: row.get(3)?,
            })
        },
    )?;
    let smaller = overlap.intervals_rides.min(overlap.garmin_rides);
    Ok((overlap.shared_days > 0 && overlap.shared_rides * 5 < smaller).then_some(overlap))
}

/// Remove the source of `kind`: disconnect it, forget the profile values and
/// dated thresholds it supplied and answer what the library holds after, with
/// the dates whose shown wellness day changed. It keeps every other row: no
/// ride, day or series is deleted, and the checkpoints in `cursor_json` stay,
/// so a source added back resumes. Stopping the source's run and forgetting
/// the credential the engine holds is the caller's, before this writes.
///
/// The days change when the source was the one wellness came from alone: the
/// choice is cleared and every day resolves again, which reads every day the
/// library holds, so a caller on a thread that must not block runs this off it
/// and announces the days.
pub fn remove_source_days(
    conn: &Connection,
    kind: FfiSourceKind,
    now: i64,
) -> rusqlite::Result<(FfiSourceRemoval, Vec<String>)> {
    let rides_left_unheld = rides_by_holder(conn)?
        .into_iter()
        .find(|held| held.kind == kind && held.also.is_none())
        .map_or(0, |held| held.rides);
    let removed = remove(conn, kind, now)?;
    if kind == FfiSourceKind::Garmin {
        // A pause belongs to the connection, so a key added later starts free.
        crate::net::backfill_pass::lift_hold(conn, crate::net::garmin::pull::PULL_HOLD_KEY)?;
    }
    crate::persistence::profile::forget_source(conn, kind)?;
    crate::persistence::fitness::sport_settings::forget_source(conn, kind)?;
    let changed_days = crate::persistence::wellness_order::forget_source(conn, kind)?;
    let still_connected = list(conn)?
        .into_iter()
        .filter(|entry| entry.enabled)
        .map(|entry| entry.kind)
        .collect();
    Ok((
        FfiSourceRemoval {
            removed,
            rides_left_unheld: if removed { rides_left_unheld } else { 0 },
            still_connected,
        },
        changed_days,
    ))
}

/// [`remove_source_days`] for a caller that has no announcement to make.
#[cfg(test)]
pub fn remove_source(
    conn: &Connection,
    kind: FfiSourceKind,
    now: i64,
) -> rusqlite::Result<FfiSourceRemoval> {
    remove_source_days(conn, kind, now).map(|(removal, _)| removal)
}

/// The checkpoint `key` a source keeps in its row, or `None` when it has
/// none. A source's checkpoints are one JSON object in `cursor_json`, so a
/// removed source's row carries them and a record backup leaves them out.
pub fn cursor_get(
    conn: &Connection,
    kind: FfiSourceKind,
    key: &str,
) -> rusqlite::Result<Option<String>> {
    let value = conn
        .query_row(
            "SELECT json_extract(cursor_json, ?2) FROM library_sources WHERE kind = ?1",
            params![kind.as_str(), cursor_path(key)],
            |row| row.get::<_, Option<String>>(0),
        )
        .optional()?;
    Ok(value.flatten())
}

/// Keep the checkpoint `key` in the row of `kind`. A source that is running
/// has a row; one a pass finds without it is connected, stamped with `now`.
pub fn cursor_set(
    conn: &Connection,
    kind: FfiSourceKind,
    key: &str,
    value: &str,
    now: i64,
) -> rusqlite::Result<()> {
    let path = cursor_path(key);
    let updated = conn.execute(
        "UPDATE library_sources
         SET cursor_json = json_set(COALESCE(cursor_json, '{}'), ?2, ?3)
         WHERE kind = ?1 AND json_extract(COALESCE(cursor_json, '{}'), ?2) IS NOT ?3",
        params![kind.as_str(), path, value],
    )?;
    if updated == 0 {
        conn.execute(
            "INSERT OR IGNORE INTO library_sources (kind, enabled, added_at, cursor_json)
             VALUES (?1, 1, ?4, json_set('{}', ?2, ?3))",
            params![kind.as_str(), path, value, now],
        )?;
    }
    Ok(())
}

/// Remove the checkpoint `key` from the row of `kind`.
pub fn cursor_delete(conn: &Connection, kind: FfiSourceKind, key: &str) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE library_sources SET cursor_json = json_remove(cursor_json, ?2)
         WHERE kind = ?1 AND cursor_json IS NOT NULL",
        params![kind.as_str(), cursor_path(key)],
    )?;
    Ok(())
}

/// A key as the JSON path that names it, quoted since checkpoint keys carry
/// hyphens.
fn cursor_path(key: &str) -> String {
    format!("$.\"{}\"", key.replace('"', ""))
}

/// The source of `kind` answered in full at `now`: its last success moves
/// and its last error is cleared.
pub fn stamp_success(conn: &Connection, kind: FfiSourceKind, now: i64) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE library_sources SET last_success_at = ?2, last_error = NULL WHERE kind = ?1",
        params![kind.as_str(), now],
    )?;
    Ok(())
}

/// The source of `kind` failed for `reason`. Its last success stays. A run
/// that is only paused is not a failure and is not stamped.
pub fn stamp_error(
    conn: &Connection,
    kind: FfiSourceKind,
    reason: FfiSyncErrorReason,
) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE library_sources SET last_error = ?2 WHERE kind = ?1",
        params![kind.as_str(), reason.as_word()],
    )?;
    Ok(())
}

/// Forget the refusal a source's last run left, once a new credential for it
/// is accepted. Any other failure stays until a run answers.
pub(crate) fn clear_refusal(conn: &Connection, kind: FfiSourceKind) -> rusqlite::Result<()> {
    for reason in FfiSyncErrorReason::ALL {
        if reason.is_credential() {
            conn.execute(
                "UPDATE library_sources SET last_error = NULL
                 WHERE kind = ?1 AND last_error = ?2",
                params![kind.as_str(), reason.as_word()],
            )?;
        }
    }
    Ok(())
}

/// Stamp a source the phone's own store feeds, where the app reads it and the
/// engine does not: `None` is a read that ran to its end, a reason is one that
/// failed. A kind the engine pulls stamps itself and is refused here.
pub fn stamp_platform_source(
    conn: &Connection,
    kind: FfiSourceKind,
    reason: Option<FfiSyncErrorReason>,
    now: i64,
) -> Result<(), crate::VeloqError> {
    use crate::VeloqError;
    if !matches!(
        kind,
        FfiSourceKind::HealthConnect | FfiSourceKind::AppleHealth
    ) {
        return Err(VeloqError::Refused {
            msg: format!("{} stamps its own row", kind.as_str()),
        });
    }
    match reason {
        None => stamp_success(conn, kind, now),
        Some(reason) => stamp_error(conn, kind, reason),
    }
    .map_err(|e| VeloqError::database(format!("{e}")))
}

/// One read of a phone health store under way: when it began and what the
/// pages it stored have added, changed and removed so far.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct HealthRead {
    kind: FfiSourceKind,
    /// The run's key, when its start was recorded: a read the app never closes
    /// then stays in the history as ended with the app.
    key: Option<crate::persistence::job_runs::RunKey>,
    started_ms: i64,
    handled: u32,
    added: u32,
    changed: u32,
    removed: u32,
}

/// The phone health stores the app is reading now. The app reads them and the
/// engine does not, so the app says when a read starts and the stamp that
/// reports its end clears it. The engine counts what each stored page did, so
/// the app sends no count, and the end records the run.
#[derive(Debug, Default)]
pub struct PlatformReads {
    reading: Mutex<Vec<HealthRead>>,
    asked: Mutex<Vec<FfiHealthReadRequest>>,
}

/// What the athlete asked of the app's health read from the jobs page, which
/// only the app can carry out.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiHealthReadRequest {
    /// Read the phone's health stores now.
    Run,
    /// Stop the reads under way.
    Cancel,
}

/// The reads under way in this process.
pub static PLATFORM_READS: PlatformReads = PlatformReads::new();

impl PlatformReads {
    pub const fn new() -> Self {
        Self {
            reading: Mutex::new(Vec::new()),
            asked: Mutex::new(Vec::new()),
        }
    }

    /// Queue a request for the app, which takes it with [`Self::take_asked`].
    pub fn ask(&self, request: FfiHealthReadRequest) {
        let mut asked = self.asked.lock_recover();
        if !asked.contains(&request) {
            asked.push(request);
        }
        drop(asked);
        crate::observer::notify(crate::observer::Announcement::SyncSettled);
    }

    /// The requests queued since the app last took them, oldest first.
    pub fn take_asked(&self) -> Vec<FfiHealthReadRequest> {
        std::mem::take(&mut *self.asked.lock_recover())
    }

    /// [`Self::begin`], and the read's start written as a run that ended with
    /// the app, which [`Self::finish`] replaces. A process that dies mid-read
    /// leaves that run, so the next launch reads "the app closed".
    pub fn begin_recorded(
        &self,
        conn: &Connection,
        kind: FfiSourceKind,
    ) -> Result<(), crate::VeloqError> {
        let opened = self.is_reading(kind);
        self.begin(kind)?;
        if !opened {
            let mut reading = self.reading.lock_recover();
            if let Some(read) = reading.iter_mut().find(|read| read.kind == kind) {
                let key = crate::persistence::job_runs::RunKey::mint();
                record_health_read_as(conn, read, &key, None);
                read.key = Some(key);
            }
        }
        Ok(())
    }

    fn is_reading(&self, kind: FfiSourceKind) -> bool {
        self.reading.lock_recover().iter().any(|read| read.kind == kind)
    }

    /// The read of `kind` started. A kind the engine pulls is refused.
    pub fn begin(&self, kind: FfiSourceKind) -> Result<(), crate::VeloqError> {
        if !kind.is_health_store() {
            return Err(crate::VeloqError::Refused {
                msg: format!("{} runs in the engine", kind.as_str()),
            });
        }
        let mut reading = self.reading.lock_recover();
        if !reading.iter().any(|read| read.kind == kind) {
            reading.push(HealthRead {
                kind,
                key: None,
                started_ms: crate::persistence::attempts::now_ms(),
                handled: 0,
                added: 0,
                changed: 0,
                removed: 0,
            });
        }
        Ok(())
    }

    /// Count what a stored page of sessions did to the read of `kind`: a new
    /// ride is added, a session linked to a held ride changes it, and one
    /// already held or refused is only handled. A page stored with no read
    /// open is not counted.
    pub fn note_outcomes(&self, kind: FfiSourceKind, outcomes: &[crate::FfiHealthSessionOutcome]) {
        use crate::FfiHealthSessionOutcome as Outcome;
        self.with_read(kind, |read| {
            for outcome in outcomes {
                read.handled = read.handled.saturating_add(1);
                match outcome {
                    Outcome::Stored { .. } => read.added = read.added.saturating_add(1),
                    Outcome::Linked { .. } => read.changed = read.changed.saturating_add(1),
                    Outcome::AlreadyHeld | Outcome::Refused { .. } => {}
                }
            }
        });
    }

    /// Count `rides` the platform deleted that the read took out of the library.
    pub fn note_removed(&self, kind: FfiSourceKind, rides: u32) {
        self.with_read(kind, |read| {
            read.removed = read.removed.saturating_add(rides);
        });
    }

    fn with_read(&self, kind: FfiSourceKind, count: impl FnOnce(&mut HealthRead)) {
        if let Some(read) = self.reading.lock_recover().iter_mut().find(|r| r.kind == kind) {
            count(read);
        }
    }

    /// The read of `kind` is over.
    pub(crate) fn end(&self, kind: FfiSourceKind) -> Option<HealthRead> {
        let mut reading = self.reading.lock_recover();
        let at = reading.iter().position(|read| read.kind == kind)?;
        Some(reading.remove(at))
    }

    /// End the read of `kind`, record its run and stamp its row, see
    /// [`stamp_platform_source`]. `reason` is why the workout read failed and
    /// `wellness` why the wellness read did. A workout read that failed after
    /// it stored something ends partly done, one that stored nothing ends
    /// failed, and a wellness failure alone ends partly done, since the
    /// workouts it stored stand. The row carries the workout reason first.
    pub fn finish(
        &self,
        conn: &Connection,
        kind: FfiSourceKind,
        reason: Option<FfiSyncErrorReason>,
        wellness: Option<FfiSyncErrorReason>,
        now: i64,
    ) -> Result<(), crate::VeloqError> {
        if let Some(read) = self.end(kind) {
            let key = read.key.clone().unwrap_or_else(crate::persistence::job_runs::RunKey::mint);
            record_health_read_as(conn, &read, &key, Some((reason, wellness)));
        }
        stamp_platform_source(conn, kind, reason.or(wellness), now)
    }

    /// Where the read of `kind` stands, as a source's run.
    pub fn run(&self, kind: FfiSourceKind) -> FfiSourceRun {
        if self.reading.lock_recover().iter().any(|read| read.kind == kind) {
            FfiSourceRun::Running
        } else {
            FfiSourceRun::Idle
        }
    }

    /// Whether any health store is being read now.
    pub fn reading(&self) -> bool {
        !self.reading.lock_recover().is_empty()
    }

    /// The counts of the reads under way, as the jobs list draws a run.
    pub fn counted(&self) -> Option<(u32, u32)> {
        let reading = self.reading.lock_recover();
        if reading.is_empty() {
            return None;
        }
        let handled = reading.iter().map(|read| read.handled).sum();
        Some((handled, 0))
    }
}

/// Write the run a health read made: the job's last run and its history row.
/// `ended` is the workout and wellness reasons of a read that is over, `None`
/// for its start, which reads as ended with the app until the end replaces it.
fn record_health_read_as(
    conn: &Connection,
    read: &HealthRead,
    key: &crate::persistence::job_runs::RunKey,
    ended: Option<(Option<FfiSyncErrorReason>, Option<FfiSyncErrorReason>)>,
) {
    use crate::persistence::job_failures::FfiJobFailureReason as Failure;
    use crate::persistence::job_runs::{
        BackgroundJob, FfiRunEnd, JobRun, RunOutcome, record_keyed_job_run,
    };
    let (outcome, ended_because) = match ended {
        None => (RunOutcome::Stopped, FfiRunEnd::AppClosed),
        Some((None, None)) => (RunOutcome::Complete, FfiRunEnd::Finished),
        Some((reason, wellness)) => {
            let outcome = if reason.is_none() || read.handled > 0 {
                RunOutcome::Partial
            } else {
                RunOutcome::Failed
            };
            let failure = match reason.or(wellness) {
                Some(FfiSyncErrorReason::Network) => Failure::Offline,
                Some(FfiSyncErrorReason::Storage) => Failure::UnreadableFile,
                Some(FfiSyncErrorReason::StorageFull) => Failure::StorageFull,
                Some(FfiSyncErrorReason::PermissionWithdrawn) => Failure::PermissionWithdrawn,
                _ => Failure::Other,
            };
            (outcome, FfiRunEnd::error(failure))
        }
    };
    let now = crate::persistence::attempts::now_ms();
    record_keyed_job_run(
        conn,
        &JobRun {
            job: BackgroundJob::HealthRead,
            finished_at: crate::WholeNumber(now),
            outcome,
            handled: read.handled,
            added: read.added,
            changed: read.changed,
            retired: read.removed,
            failed: 0,
            ended_because: Some(ended_because),
            left: None,
        },
        Some(read.started_ms),
        key,
    );
}

/// Whether the library has a source that serves wellness, and which one.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiWellnessSource {
    /// False when no connected source serves wellness: the surfaces that need
    /// it are hidden, or say the library has none.
    pub available: bool,
    /// The source that serves it, none when `available` is false.
    pub kind: Option<FfiSourceKind>,
    /// Whether that source serves the self-report figures (soreness, fatigue,
    /// mood, motivation). False when no source serves wellness.
    pub self_report: bool,
    /// Whether any stored day holds a served ctl or atl, whatever the state of
    /// the source that served it. The fitness chart draws from these days.
    pub fitness_held: bool,
}

/// The kinds with a wellness writer and whether each serves self-report, in
/// the order their label wins. The order is a subsequence of the vitals order
/// the values resolve in (`wellness_resolve::PRECEDENCE`).
pub(crate) const SERVING: [(FfiSourceKind, bool); 5] = [
    (FfiSourceKind::Intervals, true),
    (FfiSourceKind::Garmin, false),
    (FfiSourceKind::HealthConnect, false),
    (FfiSourceKind::AppleHealth, false),
    (FfiSourceKind::Files, false),
];

/// A file export serves through its held days alone: an empty connection shows
/// no wellness.
fn serves_when_connected(kind: FfiSourceKind) -> bool {
    kind != FfiSourceKind::Files
}

/// The newest stored day `kind` gave, `None` when it holds none. Rows stay
/// when their source is removed, so this reads the per-source tables and not
/// the connection.
fn newest_held_day(conn: &Connection, kind: FfiSourceKind) -> rusqlite::Result<Option<String>> {
    if kind == FfiSourceKind::Intervals {
        conn.query_row("SELECT max(date) FROM wellness_intervals", [], |row| {
            row.get(0)
        })
    } else {
        conn.query_row(
            "SELECT max(date) FROM wellness_upstream WHERE source = ?1",
            [kind.as_str()],
            |row| row.get(0),
        )
    }
}

/// Whether any stored day holds a served ctl or atl.
pub(crate) fn fitness_held(conn: &Connection) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM wellness_intervals WHERE ctl IS NOT NULL OR atl IS NOT NULL)",
        [],
        |row| row.get(0),
    )
}

/// The one owner of which kinds serve wellness, in the order they win when
/// several are connected, and whether each serves self-report. A Garmin key,
/// the phone's health stores and imported files serve vitals and no
/// self-report. Recorded rides carry none.
///
/// Stored days outlive their source, so the surfaces follow held rows too:
/// `available` holds while a serving source is connected or any serving
/// source's days are held. A file export counts by its days alone. `kind` is
/// the first connected serving source, else the source of the newest held day.
/// `self_report` holds while intervals.icu is connected or its days are held.
pub fn wellness_source(conn: &Connection) -> rusqlite::Result<FfiWellnessSource> {
    let mut enabled = None;
    let mut newest: Option<(String, FfiSourceKind)> = None;
    let mut intervals_held = false;
    for (kind, _) in SERVING {
        if enabled.is_none() && serves_when_connected(kind) && is_enabled(conn, kind)? {
            enabled = Some(kind);
        }
        if let Some(day) = newest_held_day(conn, kind)? {
            intervals_held |= kind == FfiSourceKind::Intervals;
            if newest.as_ref().is_none_or(|(best, _)| day > *best) {
                newest = Some((day, kind));
            }
        }
    }
    let kind = enabled.or(newest.map(|(_, kind)| kind));
    let intervals_enabled = is_enabled(conn, FfiSourceKind::Intervals)?;
    Ok(FfiWellnessSource {
        available: kind.is_some(),
        kind,
        self_report: intervals_enabled || intervals_held,
        fitness_held: fitness_held(conn)?,
    })
}

/// Place a source a record backup carried. The library's own row wins: what
/// this device says about a source is newer than any backup of it. A removed
/// source keeps the time it was removed, and a record without one stamps now.
pub(crate) fn place(conn: &Connection, source: &PlacedSource<'_>) -> rusqlite::Result<()> {
    let placed = conn.execute(
        "INSERT OR IGNORE INTO library_sources
             (kind, scheme, account_ref, enabled, added_at, removed_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            source.kind.as_str(),
            source.scheme.map(FfiSourceScheme::as_str),
            source.account_ref,
            source.enabled,
            source.added_at,
            if source.enabled {
                None
            } else {
                Some(
                    source
                        .removed_at
                        .unwrap_or_else(|| chrono::Utc::now().timestamp()),
                )
            },
        ],
    )?;
    // The phone's grant for a health source does not travel with the record, so
    // a connected one placed here waits for the athlete to allow it on this phone.
    if placed > 0 && source.enabled && holds_phone_permission(source.kind) {
        set_needs_access(conn, source.kind, true)?;
    }
    Ok(())
}

/// The part of a source a record backup carries: which source, how it signs
/// in, whose account and whether it is connected. When it last answered and
/// where its pull stands belong to the device that ran it.
pub(crate) struct PlacedSource<'a> {
    pub kind: FfiSourceKind,
    pub scheme: Option<FfiSourceScheme>,
    pub account_ref: Option<&'a str>,
    pub enabled: bool,
    pub added_at: i64,
    /// When the source was removed, carried from the record. Read only when
    /// `enabled` is false.
    pub removed_at: Option<i64>,
}

#[cfg(test)]
#[path = "../tests/library_sources.rs"]
mod tests;
