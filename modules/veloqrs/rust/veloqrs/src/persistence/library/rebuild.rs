//! Why a library file was replaced, kept in the file that replaced it.
//!
//! A file that cannot be opened, migrated or read is moved aside and a fresh
//! one takes its place. The log line that says why is out of reach on a
//! release build, so the cause, the old file's version records and what the
//! salvage carried are written into the fresh file. The last five are kept, and
//! one row is told to the app once, which survives a process that dies before
//! the app asks.
//!
//! The message holds what SQLite says about the file: SQL and table names. No
//! row content goes into it.

use rusqlite::{Connection, Result as SqlResult, params};

use crate::objects::quarantine::FfiQuarantineReport;
use crate::persistence::schema_info;
use crate::persistence::sections::SalvageCounts;

/// How many rebuilds are kept.
const KEPT: i64 = 5;

/// The longest message kept, in characters.
const MESSAGE_CHARS: usize = 200;

/// What made the engine replace the library file.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiRebuildCause {
    /// The file carried no SQLite header.
    NoHeader,
    /// The open failed.
    OpenFailed,
    /// A migration failed.
    MigrationFailed,
    /// The library check found damaged pages.
    DamageFound,
    /// Reading the library after the open hit corruption.
    LoadFailed,
}

impl FfiRebuildCause {
    fn token(self) -> &'static str {
        match self {
            Self::NoHeader => "no_header",
            Self::OpenFailed => "open_failed",
            Self::MigrationFailed => "migration_failed",
            Self::DamageFound => "damage_found",
            Self::LoadFailed => "load_failed",
        }
    }

    fn from_token(token: &str) -> Self {
        match token {
            "no_header" => Self::NoHeader,
            "migration_failed" => Self::MigrationFailed,
            "damage_found" => Self::DamageFound,
            "load_failed" => Self::LoadFailed,
            _ => Self::OpenFailed,
        }
    }
}

/// An activity a rebuild lost that no source sends again: where it came from,
/// when it started on the athlete's wall clock and its sport, which is all the
/// library kept of it once its rows went.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LostRide {
    /// The key the library knew it by.
    pub key: String,
    /// The word of the source it came from, as `SourceKind::as_str` spells it.
    pub source_kind: String,
    /// The start as `ride_identity` holds it, when that row survived.
    pub start_local: Option<i64>,
    pub sport: Option<String>,
}

/// What the caller of a rebuild knows of why it is happening.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RebuildFacts {
    pub cause: FfiRebuildCause,
    /// Unit: identifier.
    pub sqlite_code: Option<i32>,
    pub message: String,
    pub migration: Option<String>,
}

impl RebuildFacts {
    /// A cause with nothing more to say about it.
    pub fn bare(cause: FfiRebuildCause) -> Self {
        Self {
            cause,
            sqlite_code: None,
            message: String::new(),
            migration: None,
        }
    }

    /// A cause SQLite reported, with its code and message.
    pub fn from_error(cause: FfiRebuildCause, error: &rusqlite::Error) -> Self {
        let (sqlite_code, message) = match error {
            rusqlite::Error::SqliteFailure(failure, message) => (
                Some(failure.extended_code),
                message.clone().unwrap_or_else(|| error.to_string()),
            ),
            other => (None, other.to_string()),
        };
        Self {
            cause,
            sqlite_code,
            message: cut(&message),
            migration: None,
        }
    }

    /// A cause with a message of its own, such as the lines of a check.
    pub fn with_message(cause: FfiRebuildCause, message: &str) -> Self {
        Self {
            message: cut(message),
            ..Self::bare(cause)
        }
    }

    /// The migration that failed, when one did.
    pub fn in_migration(mut self, migration: Option<String>) -> Self {
        if migration.is_some() {
            self.cause = FfiRebuildCause::MigrationFailed;
            self.migration = migration;
        }
        self
    }
}

fn cut(message: &str) -> String {
    message.chars().take(MESSAGE_CHARS).collect()
}

/// One rebuild of the library file, newest first on the status screen.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLibraryRebuild {
    /// When the rebuild happened, in epoch milliseconds.
    pub at: crate::WholeNumber,
    pub cause: FfiRebuildCause,
    /// The extended SQLite result code, when SQLite reported one.
    /// Unit: identifier.
    pub sqlite_code: Option<i32>,
    /// What SQLite said, cut to a fixed length. Empty when it said nothing.
    pub message: String,
    /// The migration that failed, by position and first line, when one did.
    pub migration: Option<String>,
    /// The old file's `schema_info` version, where it could be read.
    /// Unit: identifier.
    pub old_schema_version: Option<i32>,
    /// The old file's `user_version`, where it could be read.
    /// Unit: identifier.
    pub old_user_version: Option<i32>,
    /// The app version that did the rebuild.
    pub build: String,
    /// The name of the file the old library was moved to.
    pub quarantined_file: String,
    /// What the salvage carried across, and what it could not read.
    pub salvaged: FfiQuarantineReport,
    /// The rides this rebuild lost, newest first.
    pub lost: Vec<FfiLostRide>,
}

/// One ride a rebuild could not keep, as the status screen lists it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLostRide {
    /// When the ride started on the athlete's wall clock, in epoch seconds.
    /// None where the library kept no start for it.
    /// Unit: epoch_second.
    pub start_local: Option<crate::WholeNumber>,
    pub sport: Option<String>,
    /// The i18next key of the source's name, empty for a source this build
    /// does not know.
    pub source_label_key: String,
}

/// The version records of the quarantined file: `schema_info` and
/// `user_version`, each `None` where the file would not say.
fn old_versions(path: &str) -> (Option<i32>, Option<i32>) {
    if std::fs::metadata(path)
        .map(|m| m.len() == 0)
        .unwrap_or(true)
    {
        return (None, None);
    }
    let Ok(old) = crate::persistence::library_file::open_library(
        path,
        crate::persistence::library_file::Access::ReadOnly,
    ) else {
        return (None, None);
    };
    let schema = schema_info::get_integer(&old, "schema_version")
        .ok()
        .flatten()
        .and_then(|v| i32::try_from(v).ok());
    let user = old
        .query_row("PRAGMA user_version", [], |row| row.get::<_, i32>(0))
        .ok();
    (schema, user)
}

/// Put the rides a catalogue copy settled on the rebuild of `quarantined`,
/// once the copy that rebuild owed has ended, with the list of those it lost
/// and the rows of the tables no sync refills that it could not read.
pub(crate) fn settle_rides(
    fresh: &Connection,
    quarantined: &str,
    carried: usize,
    lost: &[LostRide],
    unrefillable_unread: usize,
) -> SqlResult<()> {
    let file = std::path::Path::new(quarantined)
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    fresh.execute(
        "UPDATE library_rebuilds SET rides_carried = ?1, rides_lost = ?2, \
         unrefillable_unread = ?4 WHERE quarantined_file = ?3",
        params![
            carried as i64,
            lost.len() as i64,
            file,
            unrefillable_unread as i64
        ],
    )?;
    let rebuild: Option<i64> = fresh
        .query_row(
            "SELECT id FROM library_rebuilds WHERE quarantined_file = ?1 ORDER BY id DESC LIMIT 1",
            params![file],
            |row| row.get(0),
        )
        .ok();
    if let Some(rebuild) = rebuild {
        fresh.execute(
            "DELETE FROM library_rebuild_losses WHERE rebuild_id = ?1",
            params![rebuild],
        )?;
        write_losses(fresh, rebuild, lost)?;
    }
    Ok(())
}

/// Put the lost rides under their rebuild.
fn write_losses(fresh: &Connection, rebuild: i64, lost: &[LostRide]) -> SqlResult<()> {
    let mut insert = fresh.prepare(
        "INSERT OR REPLACE INTO library_rebuild_losses \
         (rebuild_id, activity_key, source_kind, start_local, sport) \
         VALUES (?1, ?2, ?3, ?4, ?5)",
    )?;
    for ride in lost {
        insert.execute(params![
            rebuild,
            ride.key,
            ride.source_kind,
            ride.start_local,
            ride.sport
        ])?;
    }
    Ok(())
}

/// The rides one kept rebuild lost, newest first.
pub(crate) fn losses_of(conn: &Connection, rebuild: i64) -> SqlResult<Vec<LostRide>> {
    let mut read = conn.prepare(
        "SELECT activity_key, source_kind, start_local, sport FROM library_rebuild_losses \
         WHERE rebuild_id = ?1 ORDER BY start_local DESC, activity_key",
    )?;
    read.query_map(params![rebuild], |row| {
        Ok(LostRide {
            key: row.get(0)?,
            source_kind: row.get(1)?,
            start_local: row.get(2)?,
            sport: row.get(3)?,
        })
    })?
    .collect()
}

/// The columns of a report, in the order `report_of` reads them.
const REPORT_COLUMNS: &str = "history, geometry, pins, sections, intents, recordings, \
     route_names, rides_carried, rides_lost, settings, settings_unread, history_unread, \
     geometry_unread, pins_unread, sections_unread, intents_unread, recordings_unread, \
     route_names_unread, details_unread, lifts_unread, files_unread, others_unread, unrefillable_unread";

const COLUMNS: &str = "at_ms, cause, sqlite_code, message, migration, old_schema_version, \
     old_user_version, build, quarantined_file, history, geometry, pins, sections, intents, \
     recordings, route_names, rides_carried, rides_lost, settings, settings_unread, taken, \
     history_unread, geometry_unread, pins_unread, sections_unread, intents_unread, \
     recordings_unread, route_names_unread, details_unread, lifts_unread, files_unread, \
     others_unread, unrefillable_unread";

/// Bring the rebuilds the quarantined file held into the fresh one, so the
/// last five survive a second rebuild. A file that cannot be read carries none.
fn carry_earlier(fresh: &Connection, quarantined: &str) {
    if std::fs::metadata(quarantined)
        .map(|m| m.len() == 0)
        .unwrap_or(true)
    {
        return;
    }
    let Ok(old) = crate::persistence::library_file::open_library(
        quarantined,
        crate::persistence::library_file::Access::ReadOnly,
    ) else {
        return;
    };
    let carried = (|| -> SqlResult<usize> {
        // An earlier build's table may lack the newer columns, which then
        // take their default.
        let held: Vec<String> = old
            .prepare("PRAGMA table_info(library_rebuilds)")?
            .query_map([], |row| row.get::<_, String>(1))?
            .collect::<SqlResult<_>>()?;
        let shared: Vec<&str> = COLUMNS
            .split(", ")
            .map(str::trim)
            .filter(|name| held.iter().any(|h| h == name))
            .collect();
        let list = shared.join(", ");
        let width = shared.len();
        let mut read = old.prepare(&format!(
            "SELECT id, {list} FROM library_rebuilds ORDER BY id DESC LIMIT {KEPT}"
        ))?;
        let rows = read
            .query_map([], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    (0..width)
                        .map(|i| row.get::<_, rusqlite::types::Value>(i + 1))
                        .collect::<SqlResult<Vec<_>>>()?,
                ))
            })?
            .collect::<SqlResult<Vec<_>>>()?;
        let marks = vec!["?"; width].join(", ");
        // Oldest first, so ids keep their order.
        for (earlier, values) in rows.iter().rev() {
            fresh.execute(
                &format!("INSERT INTO library_rebuilds ({list}) VALUES ({marks})"),
                rusqlite::params_from_iter(values.iter()),
            )?;
            // The ids of the new file are its own, so the lost rides follow
            // their rebuild to the id it was given here. An earlier build's
            // file holds no such table, and then there is nothing to carry.
            if let Ok(lost) = losses_of(&old, *earlier) {
                write_losses(fresh, fresh.last_insert_rowid(), &lost)?;
            }
        }
        Ok(rows.len())
    })();
    if let Err(e) = carried {
        log::warn!("veloqrs: [rebuild] Could not carry earlier rebuilds: {e}");
    }
}

/// The `schema_info` key a salvage still to be finished is kept under.
const SALVAGE_OWED_KEY: &str = "salvage_owed";

/// What a fresh file keeps of a rebuild whose salvage has not ended: the
/// quarantined file to read and why the library was replaced.
#[derive(serde::Serialize, serde::Deserialize)]
struct SalvageOwed {
    file: String,
    cause: String,
    sqlite_code: Option<i32>,
    message: String,
    migration: Option<String>,
}

/// Record in the fresh file that the salvage of `quarantined` is owed. Written
/// right after the fresh open and removed by `record`, in the transaction that
/// writes the rebuild's row, so a process that dies part way through the
/// salvage leaves the debt behind for the next open.
pub(crate) fn owe_salvage(fresh: &Connection, facts: &RebuildFacts, quarantined: &str) {
    let owed = SalvageOwed {
        file: quarantined.to_string(),
        cause: facts.cause.token().to_string(),
        sqlite_code: facts.sqlite_code,
        message: facts.message.clone(),
        migration: facts.migration.clone(),
    };
    let stored = serde_json::to_string(&owed)
        .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))
        .and_then(|value| schema_info::set(fresh, SALVAGE_OWED_KEY, &value));
    if let Err(e) = stored {
        log::warn!("veloqrs: [rebuild] Could not record the salvage owed: {e}");
    }
}

/// The salvage this file still owes, as the facts of its rebuild and the
/// quarantined file to read.
pub(crate) fn salvage_owed(fresh: &Connection) -> Option<(RebuildFacts, String)> {
    let value = schema_info::get(fresh, SALVAGE_OWED_KEY).ok().flatten()?;
    let owed: SalvageOwed = serde_json::from_str(&value).ok()?;
    let facts = RebuildFacts {
        cause: FfiRebuildCause::from_token(&owed.cause),
        sqlite_code: owed.sqlite_code,
        message: owed.message,
        migration: owed.migration,
    };
    Some((facts, owed.file))
}

/// Give up a salvage that cannot be read: the debt is removed and nothing is
/// recorded.
pub(crate) fn forget_salvage(fresh: &Connection) {
    if let Err(e) = schema_info::delete(fresh, SALVAGE_OWED_KEY) {
        log::warn!("veloqrs: [rebuild] Could not clear the salvage owed: {e}");
    }
}

/// Write the record of a rebuild into the fresh file, after carrying the
/// earlier ones across, and keep the last five. The salvage owed is removed
/// in the same transaction.
pub(crate) fn record(
    fresh: &Connection,
    facts: &RebuildFacts,
    quarantined: &str,
    salvaged: &SalvageCounts,
) -> SqlResult<()> {
    let kept = crate::persistence::in_write_txn(fresh, || {
        record_in_txn(fresh, facts, quarantined, salvaged)
    });
    if let Err(e) = &kept {
        log::warn!("veloqrs: [rebuild] Could not record the rebuild: {e}");
    }
    kept
}

fn record_in_txn(
    fresh: &Connection,
    facts: &RebuildFacts,
    quarantined: &str,
    salvaged: &SalvageCounts,
) -> SqlResult<()> {
    carry_earlier(fresh, quarantined);
    let (old_schema, old_user) = old_versions(quarantined);
    let file = std::path::Path::new(quarantined)
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    let written = fresh.execute(
        &format!(
            "INSERT INTO library_rebuilds ({COLUMNS}) VALUES \
             (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, 0, \
             ?21, ?22, ?23, ?24, ?25, ?26, ?27, ?28, ?29, ?30, ?31, ?32)"
        ),
        params![
            crate::persistence::attempts::now_ms(),
            facts.cause.token(),
            facts.sqlite_code,
            facts.message,
            facts.migration,
            old_schema,
            old_user,
            env!("CARGO_PKG_VERSION"),
            file,
            salvaged.history as i64,
            salvaged.geometry as i64,
            salvaged.pins as i64,
            salvaged.sections as i64,
            salvaged.intents as i64,
            salvaged.recordings as i64,
            salvaged.route_names as i64,
            salvaged.rides_carried as i64,
            salvaged.rides_lost as i64,
            salvaged.settings as i64,
            salvaged.settings_unread,
            salvaged.unread.history as i64,
            salvaged.unread.geometry as i64,
            salvaged.unread.pins as i64,
            salvaged.unread.sections as i64,
            salvaged.unread.intents as i64,
            salvaged.unread.recordings as i64,
            salvaged.unread.route_names as i64,
            salvaged.unread.details as i64,
            salvaged.unread.lifts as i64,
            salvaged.unread.files as i64,
            salvaged.unread.others as i64,
            salvaged.unread.unrefillable as i64,
        ],
    );
    let kept = written
        .and_then(|_| write_losses(fresh, fresh.last_insert_rowid(), &salvaged.losses))
        .and_then(|_| {
            fresh.execute(
                "DELETE FROM library_rebuilds WHERE id NOT IN \
                 (SELECT id FROM library_rebuilds ORDER BY id DESC LIMIT ?1)",
                [KEPT],
            )
        })
        .and_then(|_| {
            fresh.execute(
                "DELETE FROM library_rebuild_losses WHERE rebuild_id NOT IN \
                 (SELECT id FROM library_rebuilds)",
                [],
            )
        });
    kept.and_then(|_| schema_info::delete(fresh, SALVAGE_OWED_KEY))
}

fn report_of(row: &rusqlite::Row<'_>, from: usize) -> SqlResult<FfiQuarantineReport> {
    let count = |i: usize| row.get::<_, u32>(from + i);
    let mut report = FfiQuarantineReport {
        history: count(0)?,
        geometry: count(1)?,
        pins: count(2)?,
        sections: count(3)?,
        intents: count(4)?,
        recordings: count(5)?,
        route_names: count(6)?,
        rides_carried: count(7)?,
        rides_lost: count(8)?,
        settings: count(9)?,
        settings_unread: row.get(from + 10)?,
        history_unread: count(11)?,
        geometry_unread: count(12)?,
        pins_unread: count(13)?,
        sections_unread: count(14)?,
        intents_unread: count(15)?,
        recordings_unread: count(16)?,
        route_names_unread: count(17)?,
        activity_details_unread: count(18)?,
        lifts_unread: count(19)?,
        files_unread: count(20)?,
        others_unread: count(21)?,
        unrefillable_unread: count(22)?,
        anything_lost: false,
    };
    report.anything_lost = report.lost_anything();
    Ok(report)
}

/// The kept rebuilds, newest first.
pub fn rebuilds(conn: &Connection) -> SqlResult<Vec<FfiLibraryRebuild>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT id, at_ms, cause, sqlite_code, message, migration, old_schema_version, \
         old_user_version, build, quarantined_file, {REPORT_COLUMNS} \
         FROM library_rebuilds ORDER BY id DESC"
    ))?;
    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                FfiLibraryRebuild {
                    at: row.get::<_, i64>(1)?.into(),
                    cause: FfiRebuildCause::from_token(&row.get::<_, String>(2)?),
                    sqlite_code: row.get(3)?,
                    message: row.get(4)?,
                    migration: row.get(5)?,
                    old_schema_version: row.get(6)?,
                    old_user_version: row.get(7)?,
                    build: row.get(8)?,
                    quarantined_file: row.get(9)?,
                    salvaged: report_of(row, 10)?,
                    lost: Vec::new(),
                },
            ))
        })?
        .collect::<SqlResult<Vec<_>>>()?;
    rows.into_iter()
        .map(|(id, mut rebuild)| {
            rebuild.lost = losses_of(conn, id)?
                .into_iter()
                .map(|ride| FfiLostRide {
                    start_local: ride.start_local.map(Into::into),
                    sport: ride.sport,
                    source_label_key: crate::persistence::source_kind::SourceKind::parse_any(
                        &ride.source_kind,
                    )
                    .map(|kind| kind.label_key().to_string())
                    .unwrap_or_default(),
                })
                .collect();
            Ok(rebuild)
        })
        .collect()
}

/// What the app is still owed: the newest rebuild it was not told of. Every
/// rebuild before it is marked told too, so a read is once per rebuild.
pub(crate) fn take_owed(conn: &Connection) -> SqlResult<Option<FfiQuarantineReport>> {
    let owed = conn
        .query_row(
            &format!(
                "SELECT {REPORT_COLUMNS} \
                 FROM library_rebuilds WHERE taken = 0 ORDER BY id DESC LIMIT 1"
            ),
            [],
            |row| report_of(row, 0),
        )
        .map(Some)
        .or_else(|e| match e {
            rusqlite::Error::QueryReturnedNoRows => Ok(None),
            other => Err(other),
        })?;
    if owed.is_some() {
        conn.execute("UPDATE library_rebuilds SET taken = 1 WHERE taken = 0", [])?;
    }
    Ok(owed)
}
