//! The one owner of the library's identity and of each source's account.
//!
//! Nothing else reads a setting or a source column to learn which account a
//! source is signed in with: a reader asks here, so removing a source from the
//! library takes that account out of every answer at once.

use std::collections::HashSet;

use rusqlite::{Connection, OptionalExtension, params};

use super::sources::FfiSourceKind;
use crate::persistence::origin::GARMIN_LIBRARY_PREFIX;
use crate::persistence::record_backup::RecordRow;
use crate::persistence::settings::setting_from;

/// The setting a build before the source table stamped the library's account
/// in. A migration moves it to the source row, so only an older file holds it.
const LEGACY_ATHLETE_STAMP: &str = "__athlete_id";

/// The account the source of `kind` is signed in with, when that source is
/// connected and names one. A removed source, a source with no row and a blank
/// account all answer `None`.
pub(crate) fn account_of(conn: &Connection, kind: FfiSourceKind) -> Option<String> {
    conn.query_row(
        "SELECT account_ref FROM library_sources WHERE kind = ?1 AND enabled",
        params![kind.as_str()],
        |row| row.get::<_, Option<String>>(0),
    )
    .optional()
    .ok()
    .flatten()
    .flatten()
    .map(|account| account.trim().to_owned())
    .filter(|account| !account.is_empty())
}

/// The intervals.icu account a backup written from this library names: the
/// intervals.icu source's account whether or not the source is connected, so a
/// backup written after the source was removed still names where its rides
/// came from. A database with no `library_sources` table is an older file,
/// which names the account the launch stamp of its build held.
pub(crate) fn backup_account(conn: &Connection) -> Option<String> {
    let has_sources = conn
        .query_row(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'library_sources'",
            [],
            |_| Ok(()),
        )
        .optional()
        .ok()
        .flatten()
        .is_some();
    if !has_sources {
        return setting_from(conn, LEGACY_ATHLETE_STAMP)
            .ok()
            .flatten()
            .filter(|id| !id.is_empty());
    }
    conn.query_row(
        "SELECT account_ref FROM library_sources WHERE kind = ?1",
        params![FfiSourceKind::Intervals.as_str()],
        |row| row.get::<_, Option<String>>(0),
    )
    .optional()
    .ok()
    .flatten()
    .flatten()
    .map(|account| account.trim().to_owned())
    .filter(|account| !account.is_empty())
}

/// The accounts one side of a restore has held, as (kind, account) pairs over
/// intervals.icu and Garmin.
pub(crate) type Accounts = HashSet<(FfiSourceKind, String)>;

/// Every account this library has held: each source's account, connected or
/// not, and each account a ride's holder is recorded under.
pub(crate) fn held_accounts(conn: &Connection) -> rusqlite::Result<Accounts> {
    let mut held = Accounts::new();
    held.extend(backup_account(conn).map(|account| (FfiSourceKind::Intervals, account)));
    let mut statement = conn.prepare(
        "SELECT kind, account_ref FROM ride_sources WHERE kind IN (?1, ?2)
         UNION
         SELECT kind, account_ref FROM library_sources WHERE kind = ?2",
    )?;
    let rows = statement.query_map(
        params![
            FfiSourceKind::Intervals.as_str(),
            FfiSourceKind::Garmin.as_str()
        ],
        |row| Ok((row.get(0)?, row.get::<_, Option<String>>(1)?)),
    )?;
    for row in rows {
        let (kind, account): (FfiSourceKind, _) = row?;
        add_account(&mut held, kind, account.as_deref());
    }
    Ok(held)
}

/// The accounts a record names: the intervals.icu account it was written under
/// and the account of each source row it carries. A record written before the
/// source rows existed names the first alone.
pub(crate) fn record_accounts(athlete_id: Option<&str>, rows: &[RecordRow]) -> Accounts {
    let mut named = Accounts::new();
    add_account(&mut named, FfiSourceKind::Intervals, athlete_id);
    for row in rows.iter().filter(|row| row.table == "library_sources") {
        let text = |column: &str| row.values.get(column).and_then(|value| value.as_str());
        if let Some(kind) = text("kind").and_then(FfiSourceKind::parse_any) {
            add_account(&mut named, kind, text("account_ref"));
        }
    }
    named
}

/// Keep `account` when its kind is one that identifies an athlete and it is
/// not blank.
pub(crate) fn add_account(accounts: &mut Accounts, kind: FfiSourceKind, account: Option<&str>) {
    let account = account.map(str::trim).filter(|account| !account.is_empty());
    if let Some(account) = account
        && matches!(kind, FfiSourceKind::Intervals | FfiSourceKind::Garmin)
    {
        accounts.insert((kind, account.to_owned()));
    }
}

/// What a record's accounts say about the library they would restore into.
///
/// `Matched` means the record names an account the library holds, so the
/// record is this library's. `Unmatched` means it names accounts, none of them
/// held here, and the library does not know them: a backup of another source's
/// account, or of an intervals.icu account that is not connected on this
/// phone. `Unnamed` means the record names no account at all.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[uniffi(name = "FfiRecordAccount")]
#[repr(u8)]
pub enum RecordAccount {
    /// The record names no account. The discriminants start at one so no member is falsy.
    Unnamed = 1,
    /// The record names an account this library holds.
    Matched = 2,
    /// The record names accounts, none of which this library holds.
    Unmatched = 3,
}

/// How the accounts `record` names meet the `held` ones, or `None` when they
/// are another athlete's and the restore must refuse them.
///
/// A shared account says they are one athlete's. With none shared they are
/// another athlete's only where both name an account of one kind, so a side
/// naming none, or only the other kind, conflicts with nothing.
pub(crate) fn account_match(held: &Accounts, record: &Accounts) -> Option<RecordAccount> {
    if record.is_empty() {
        return Some(RecordAccount::Unnamed);
    }
    if !held.is_disjoint(record) {
        return Some(RecordAccount::Matched);
    }
    let kind_shared = held
        .iter()
        .any(|(kind, _)| record.iter().any(|(theirs, _)| theirs == kind));
    (!kind_shared).then_some(RecordAccount::Unmatched)
}

/// Whether two sets of accounts can be one athlete's. See `account_match`.
pub(crate) fn same_athlete(one: &Accounts, other: &Accounts) -> bool {
    account_match(one, other).is_some()
}

/// The kinds of the accounts a set names, intervals.icu first and then Garmin,
/// each once. The order is fixed so the answer does not change between reads.
pub(crate) fn account_kinds(accounts: &Accounts) -> Vec<FfiSourceKind> {
    let mut kinds: Vec<FfiSourceKind> = accounts.iter().map(|(kind, _)| *kind).collect();
    kinds.sort_by_key(|kind| *kind as u8);
    kinds.dedup();
    kinds
}

/// The identity the census and the held-window keys carry: the connected
/// intervals.icu account; else `garmin:<account>` while a Garmin source is
/// connected, its account possibly blank; else empty. A library with neither
/// source is empty, which reads as a Garmin-only library.
pub(crate) fn stored_athlete_id(conn: &Connection) -> String {
    if let Some(account) = account_of(conn, FfiSourceKind::Intervals) {
        return account;
    }
    if super::sources::is_enabled(conn, FfiSourceKind::Garmin).unwrap_or(false) {
        let account = account_of(conn, FfiSourceKind::Garmin).unwrap_or_default();
        return format!("{GARMIN_LIBRARY_PREFIX}{account}");
    }
    String::new()
}

#[cfg(test)]
impl crate::persistence::PersistentEngine {
    /// Name `athlete` as the library's connected intervals.icu account, as a
    /// sign-in does.
    pub(crate) fn sign_in_for_test(&self, athlete: &str) -> rusqlite::Result<()> {
        super::sources::add(&self.db, FfiSourceKind::Intervals, None, Some(athlete), 1)?;
        Ok(())
    }
}
