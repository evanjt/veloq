//! The one owner of the library's identity and of each source's account.
//!
//! Nothing else reads a setting or a source column to learn which account a
//! source is signed in with: a reader asks here, so removing a source from the
//! library takes that account out of every answer at once.

use rusqlite::{Connection, OptionalExtension, params};

use super::sources::FfiSourceKind;
use crate::persistence::origin::GARMIN_LIBRARY_PREFIX;
use crate::persistence::settings::{setting_from, settings_keys};

/// The id the library carries from its first open, none before one is minted.
#[cfg_attr(
    not(test),
    expect(
        dead_code,
        reason = "the readers of the library id move here in later work"
    )
)]
pub(crate) fn library_id(conn: &Connection) -> Option<String> {
    setting_from(conn, settings_keys::LIBRARY_ID)
        .ok()
        .flatten()
        .filter(|id| !id.is_empty())
}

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
/// which names the account its launch setting holds.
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
        return setting_from(conn, settings_keys::ATHLETE_ID)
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

/// Every intervals.icu account this library has held: the intervals.icu
/// source's account, connected or not, and each account a ride's intervals.icu
/// holder is recorded under.
pub(crate) fn held_intervals_accounts(
    conn: &Connection,
) -> rusqlite::Result<std::collections::BTreeSet<String>> {
    let mut held = std::collections::BTreeSet::new();
    held.extend(backup_account(conn));
    let mut statement = conn.prepare(
        "SELECT DISTINCT account_ref FROM ride_sources
         WHERE kind = ?1 AND TRIM(account_ref) <> ''",
    )?;
    let accounts = statement.query_map(params![FfiSourceKind::Intervals.as_str()], |row| {
        row.get::<_, String>(0)
    })?;
    for account in accounts {
        held.insert(account?.trim().to_owned());
    }
    Ok(held)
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
    /// sign-in does: the source row and the launch stamp.
    pub(crate) fn sign_in_for_test(&self, athlete: &str) -> rusqlite::Result<()> {
        super::sources::add(&self.db, FfiSourceKind::Intervals, None, Some(athlete), 1)?;
        self.set_setting(settings_keys::ATHLETE_ID, athlete)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::persistence::PersistentEngine;
    use crate::persistence::library::sources;

    fn engine_with(kind: FfiSourceKind, account: Option<&str>) -> PersistentEngine {
        let engine = PersistentEngine::in_memory().unwrap();
        sources::add(&engine.db, kind, None, account, 1).unwrap();
        engine
    }

    #[test]
    fn a_connected_source_answers_its_account() {
        let engine = engine_with(FfiSourceKind::Intervals, Some("i1"));
        assert_eq!(
            account_of(&engine.db, FfiSourceKind::Intervals).as_deref(),
            Some("i1")
        );
        assert_eq!(account_of(&engine.db, FfiSourceKind::Garmin), None);
        assert_eq!(stored_athlete_id(&engine.db), "i1");
    }

    #[test]
    fn a_removed_source_answers_nothing_and_adding_it_again_restores_it() {
        let engine = engine_with(FfiSourceKind::Intervals, Some("i1"));
        sources::remove(&engine.db, FfiSourceKind::Intervals, 2).unwrap();
        assert_eq!(account_of(&engine.db, FfiSourceKind::Intervals), None);
        assert_eq!(stored_athlete_id(&engine.db), "");
        sources::add(&engine.db, FfiSourceKind::Intervals, None, Some("i1"), 3).unwrap();
        assert_eq!(stored_athlete_id(&engine.db), "i1");
    }

    #[test]
    fn a_garmin_only_library_reads_as_a_garmin_identity() {
        let engine = engine_with(FfiSourceKind::Garmin, Some("g9"));
        assert_eq!(stored_athlete_id(&engine.db), "garmin:g9");
        let blank = engine_with(FfiSourceKind::Garmin, None);
        assert_eq!(stored_athlete_id(&blank.db), "garmin:");
    }

    #[test]
    fn the_setting_alone_names_no_account() {
        let engine = PersistentEngine::in_memory().unwrap();
        engine.set_setting(settings_keys::ATHLETE_ID, "i1").unwrap();
        assert_eq!(account_of(&engine.db, FfiSourceKind::Intervals), None);
        assert_eq!(stored_athlete_id(&engine.db), "");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_blank_account_on_an_enabled_row_answers_none() {
        let engine = engine_with(FfiSourceKind::Intervals, Some("i1"));
        engine
            .db
            .execute("UPDATE library_sources SET account_ref = '  '", [])
            .unwrap();
        assert_eq!(account_of(&engine.db, FfiSourceKind::Intervals), None);
    }

    #[test]
    fn the_library_id_is_the_minted_one() {
        let engine = PersistentEngine::in_memory().unwrap();
        assert_eq!(
            library_id(&engine.db),
            engine.get_setting(settings_keys::LIBRARY_ID).unwrap()
        );
        assert!(library_id(&engine.db).is_some());
    }
}
