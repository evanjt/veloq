//! The sources a library is filled from: intervals.icu, a Garmin key, files
//! the athlete imported, rides recorded on this phone, the phone's health
//! store.
//!
//! The one owner of which sources a library has. A source is one row per
//! kind, and removing it disables the row and stamps it rather than deleting
//! it, so adding it back is the same row. Neither touches a row of any other
//! table: what a source brought stays when it goes. Credentials stay in the
//! keychain; a row names the scheme and the account and never a secret.

use rusqlite::{Connection, OptionalExtension, params};

/// What fills a library.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[repr(u8)]
pub enum FfiSourceKind {
    /// An intervals.icu account.
    Intervals = 1,
    /// A Garmin Personal key.
    Garmin = 2,
    /// Activity files the athlete imported.
    Files = 3,
    /// Rides recorded on this phone.
    Phone = 4,
    /// Sessions the phone's Health Connect store holds.
    HealthConnect = 5,
    /// Workouts the phone's Apple Health store holds.
    AppleHealth = 6,
}

impl FfiSourceKind {
    /// The word the table stores.
    pub const fn as_str(self) -> &'static str {
        match self {
            FfiSourceKind::Intervals => "intervals",
            FfiSourceKind::Garmin => "garmin",
            FfiSourceKind::Files => "files",
            FfiSourceKind::Phone => "phone",
            FfiSourceKind::HealthConnect => "health_connect",
            FfiSourceKind::AppleHealth => "apple_health",
        }
    }

    /// The kind a stored word names, or `None` for one this build does not know.
    pub fn parse(word: &str) -> Option<Self> {
        match word {
            "intervals" => Some(FfiSourceKind::Intervals),
            "garmin" => Some(FfiSourceKind::Garmin),
            "files" => Some(FfiSourceKind::Files),
            "phone" => Some(FfiSourceKind::Phone),
            "health_connect" => Some(FfiSourceKind::HealthConnect),
            "apple_health" => Some(FfiSourceKind::AppleHealth),
            _ => None,
        }
    }
}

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
    /// When the source was last added.
    /// Unit: epoch_second.
    pub added_at: f64,
    /// When the source was removed, none while it is connected.
    /// Unit: epoch_second.
    pub removed_at: Option<f64>,
    /// When the source last answered in full.
    /// Unit: epoch_second.
    pub last_success_at: Option<f64>,
    /// What the source last failed with, none since it last answered.
    pub last_error: Option<String>,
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
            added_at,
            removed_at,
            last_success_at: success,
            last_error: error,
        });
    }
    Ok(sources)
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

/// Connect the source of `kind`, or say again how it signs in. A removed
/// source is the same row connected again, stamped with when; a connected
/// one keeps when it was added. An account left out keeps the one the row
/// names. Returns whether the row changed.
pub fn add(
    conn: &Connection,
    kind: FfiSourceKind,
    scheme: Option<FfiSourceScheme>,
    account_ref: Option<&str>,
    now: i64,
) -> rusqlite::Result<bool> {
    let account_ref = account_ref.map(str::trim).filter(|a| !a.is_empty());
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
/// row any source brought is touched. Returns whether a connected source was
/// removed.
pub fn remove(conn: &Connection, kind: FfiSourceKind, now: i64) -> rusqlite::Result<bool> {
    let changed = conn.execute(
        "UPDATE library_sources SET enabled = 0, removed_at = ?2
         WHERE kind = ?1 AND enabled",
        params![kind.as_str(), now],
    )?;
    Ok(changed > 0)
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

/// The source of `kind` failed with `message`. Its last success stays.
pub fn stamp_error(conn: &Connection, kind: FfiSourceKind, message: &str) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE library_sources SET last_error = ?2 WHERE kind = ?1",
        params![kind.as_str(), message],
    )?;
    Ok(())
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
}

/// The kinds with a wellness writer and whether each serves self-report, in
/// the order their label wins. The order is a subsequence of the vitals order
/// the values resolve in (`wellness_resolve::PRECEDENCE`).
pub(crate) const SERVING: [(FfiSourceKind, bool); 3] = [
    (FfiSourceKind::Intervals, true),
    (FfiSourceKind::Garmin, false),
    (FfiSourceKind::AppleHealth, false),
];

/// The one owner of which kinds serve wellness, in the order they win when
/// several are connected, and whether each serves self-report. A Garmin key
/// and the phone's Apple Health store serve vitals and no self-report. Files
/// and recorded rides carry none.
pub fn wellness_source(conn: &Connection) -> rusqlite::Result<FfiWellnessSource> {
    for (kind, self_report) in SERVING {
        if is_enabled(conn, kind)? {
            return Ok(FfiWellnessSource {
                available: true,
                kind: Some(kind),
                self_report,
            });
        }
    }
    Ok(FfiWellnessSource {
        available: false,
        kind: None,
        self_report: false,
    })
}

/// Place a source a record backup carried. The library's own row wins: what
/// this device says about a source is newer than any backup of it. A removed
/// source keeps the time it was removed, and a record without one stamps now.
pub(crate) fn place(conn: &Connection, source: &PlacedSource<'_>) -> rusqlite::Result<()> {
    conn.execute(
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
