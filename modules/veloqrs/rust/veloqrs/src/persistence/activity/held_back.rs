//! The activities intervals.icu holds but does not serve to apps.
//!
//! intervals.icu answers an empty stub for an activity it may not serve, and
//! a stub parses as an activity with every figure missing. This module is the
//! one place that decides from a stored body whether the activity is held back
//! and keeps that fact against the activity. The queues that ask intervals.icu
//! for streams or elevation leave a held-back activity out, and the activity
//! screen read carries the fact so the screen can say why it is empty.
//!
//! The row annotates the activity and is rewritten by each list page that
//! carries it, so a lost row costs the mark until the next sync.

use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};

use crate::net::intervals::wire::ActivityRecord;
use crate::persistence::origin::garmin_import_id;
use crate::persistence::settings::{setting_from, settings_keys};

/// An activity intervals.icu holds but does not serve, and where it got it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiActivityHeldBack")]
pub struct ActivityHeldBack {
    /// The service the activity was imported from, as intervals.icu names it.
    pub source: Option<String>,
    /// The id the activity has at that service.
    pub external_id: Option<String>,
}

/// Whether `record` is a stub, and what intervals.icu says about its origin.
pub fn held_back_by(record: &ActivityRecord) -> Option<ActivityHeldBack> {
    record.is_held_back().then(|| ActivityHeldBack {
        source: record.source.clone(),
        external_id: record.external_id.clone(),
    })
}

/// Keep the mark the stored `body` implies for the activity: written when the
/// body is a stub, removed when it is served. A body that does not parse
/// leaves the mark as it was. Returns whether the activity was newly marked as
/// a Garmin import, which the count of the last download adds up. Stubs from
/// other services are marked too, so the activity screen can say why it is
/// empty, but they are not Garmin rides and are not counted.
pub fn sync_from_body(conn: &Connection, activity_id: &str, body: &str) -> SqlResult<bool> {
    let Ok(record) = serde_json::from_str::<ActivityRecord>(body) else {
        return Ok(false);
    };
    match held_back_by(&record) {
        Some(held) => {
            let was_held = of(conn, activity_id)?.is_some();
            let garmin_import =
                garmin_import_id(held.source.as_deref(), held.external_id.as_deref()).is_some();
            conn.prepare_cached(
                "INSERT OR REPLACE INTO activity_held_back (activity_id, source, external_id)
                 VALUES (?1, ?2, ?3)",
            )?
            .execute(params![activity_id, held.source, held.external_id])?;
            Ok(!was_held && garmin_import)
        }
        None => {
            conn.prepare_cached("DELETE FROM activity_held_back WHERE activity_id = ?1")?
                .execute(params![activity_id])?;
            Ok(false)
        }
    }
}

/// Whether the body `raw` intervals.icu sent for `activity_id` is refused in
/// favour of the body the row already keeps.
///
/// A stub says nothing about the ride it names, so it never takes the place of
/// a body the ride keeps: a Garmin row keeps its original, and any other row
/// keeps the stored body whenever that body is not a stub, whatever source
/// stored it. A body that is not a stub is never refused.
pub fn keeps_stored_body(conn: &Connection, activity_id: &str, raw: &str) -> SqlResult<bool> {
    let Ok(incoming) = serde_json::from_str::<ActivityRecord>(raw) else {
        return Ok(false);
    };
    if !incoming.is_held_back() {
        return Ok(false);
    }
    if crate::persistence::ride_sources::garmin_id_of(conn, activity_id).is_some() {
        return Ok(true);
    }
    // A file that filled the stub's figures stamped the body, and a stub says
    // nothing against what a file measured.
    if crate::persistence::ride_parts::origin_of(
        conn,
        activity_id,
        crate::persistence::ride_parts::Part::Body,
    )?
    .is_some()
    {
        return Ok(true);
    }
    let stored: Option<String> = conn
        .query_row(
            "SELECT raw FROM activity_bodies WHERE activity_id = ?1",
            params![activity_id],
            |row| row.get(0),
        )
        .optional()?;
    Ok(stored
        .and_then(|raw| serde_json::from_str::<ActivityRecord>(&raw).ok())
        .is_some_and(|record| !record.is_held_back()))
}

/// Move the mark of `from` to `to`, replacing any `to` carries, or clear `to`'s
/// when `from` has none. A row that absorbs the stub of its own ride keeps the
/// stub's mark, so intervals.icu is not taken to serve figures it withholds.
pub fn carry(conn: &Connection, from: &str, to: &str) -> SqlResult<()> {
    conn.execute(
        "DELETE FROM activity_held_back WHERE activity_id = ?1",
        params![to],
    )?;
    conn.execute(
        "INSERT INTO activity_held_back (activity_id, source, external_id)
         SELECT ?2, source, external_id FROM activity_held_back WHERE activity_id = ?1",
        params![from, to],
    )?;
    Ok(())
}

fn write_count(conn: &Connection, count: u32) -> SqlResult<()> {
    conn.execute(
        "INSERT INTO settings (key, value, updated_at)
         VALUES (?1, ?2, strftime('%s', 'now'))
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        params![settings_keys::HELD_BACK_IN_LAST_DOWNLOAD, count.to_string()],
    )?;
    Ok(())
}

/// Start a download's count at zero.
pub fn begin_download(conn: &Connection) -> SqlResult<()> {
    write_count(conn, 0)
}

/// Add activities a page newly marked to the running download's count.
pub fn add_to_last_download(conn: &Connection, newly_marked: u32) -> SqlResult<()> {
    if newly_marked == 0 {
        return Ok(());
    }
    let held = new_in_last_download(conn)?;
    write_count(conn, held.saturating_add(newly_marked))
}

/// How many activities the last download newly marked as held back; zero
/// before any download has run.
pub fn new_in_last_download(conn: &Connection) -> SqlResult<u32> {
    Ok(
        setting_from(conn, settings_keys::HELD_BACK_IN_LAST_DOWNLOAD)?
            .and_then(|value| value.parse().ok())
            .unwrap_or(0),
    )
}

/// The activity's mark, `None` when intervals.icu serves it or it has not
/// been listed.
pub fn of(conn: &Connection, activity_id: &str) -> SqlResult<Option<ActivityHeldBack>> {
    conn.prepare_cached(
        "SELECT source, external_id FROM activity_held_back WHERE activity_id = ?1",
    )?
    .query_row(params![activity_id], |row| {
        Ok(ActivityHeldBack {
            source: row.get(0)?,
            external_id: row.get(1)?,
        })
    })
    .optional()
}

#[cfg(test)]
#[path = "../tests/activity_held_back.rs"]
mod tests;
