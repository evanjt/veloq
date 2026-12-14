//! What the athlete typed for an activity with no file behind it.
//!
//! A manual entry is the athlete's own figures, in the engine's units, keyed by
//! the ride it became. The upload builds its request from the row and the row
//! stays after the recording is deleted, because once intervals.icu has the
//! activity the typed values would otherwise exist only in a body the next sync
//! rewrites.
//!
//! An earlier build kept the entry as a JSON file named by the recording, in the
//! request's own field names. `StoredManualBody` reads such a file, or a backup
//! that carried one, and nothing else writes that shape.

use std::path::Path;

use rusqlite::{Connection, OptionalExtension, Result as SqlResult, Row, params};
use serde::Deserialize;

use super::PersistentEngine;
use super::recordings::{FfiRecordingEntry, provisional_activity_id};

/// The values the athlete typed on the entry screen.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiManualEntry {
    pub sport: String,
    pub name: String,
    /// Milliseconds since the epoch, when the activity started.
    /// Unit: epoch_millisecond.
    pub start_time: f64,
    /// The device's offset from UTC when the entry was saved, which turns the
    /// start into the wall clock the athlete read. `None` when unknown.
    /// Unit: second.
    pub utc_offset_seconds: Option<i32>,
    /// Unit: second.
    pub elapsed_seconds: f64,
    /// Unit: second.
    pub moving_seconds: Option<f64>,
    /// Unit: metre.
    pub distance_meters: Option<f64>,
    /// Unit: metre.
    pub elevation_gain: Option<f64>,
    /// Unit: beat_per_minute.
    pub avg_heartrate: Option<f64>,
    pub description: Option<String>,
    pub trainer: bool,
    pub commute: bool,
}

/// One stored row.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct StoredEntry {
    pub activity_id: String,
    pub recording_id: Option<String>,
    pub sport: String,
    pub name: String,
    pub start_time: i64,
    pub utc_offset_s: Option<i64>,
    pub elapsed_s: i64,
    pub moving_s: Option<i64>,
    pub distance_m: Option<f64>,
    pub elevation_gain_m: Option<f64>,
    pub avg_heartrate_bpm: Option<f64>,
    pub description: Option<String>,
    pub trainer: bool,
    pub commute: bool,
}

const COLUMNS: &str = "activity_id, recording_id, sport, name, start_time, utc_offset_s, \
     elapsed_s, moving_s, distance_m, elevation_gain_m, avg_heartrate_bpm, description, \
     trainer, commute";

fn stored(row: &Row<'_>) -> SqlResult<StoredEntry> {
    Ok(StoredEntry {
        activity_id: row.get(0)?,
        recording_id: row.get(1)?,
        sport: row.get(2)?,
        name: row.get(3)?,
        start_time: row.get(4)?,
        utc_offset_s: row.get(5)?,
        elapsed_s: row.get(6)?,
        moving_s: row.get(7)?,
        distance_m: row.get(8)?,
        elevation_gain_m: row.get(9)?,
        avg_heartrate_bpm: row.get(10)?,
        description: row.get(11)?,
        trainer: row.get::<_, i64>(12)? != 0,
        commute: row.get::<_, i64>(13)? != 0,
    })
}

/// The key a recording's entry is stored under: the ride it became.
pub(crate) fn key_of(ride: &FfiRecordingEntry) -> String {
    ride.engine_activity_id
        .clone()
        .unwrap_or_else(|| provisional_activity_id(&ride.id))
}

/// Store a row, leaving one already under its key alone. Answers whether a row
/// was written.
pub(crate) fn place(conn: &Connection, entry: &StoredEntry, created_at: i64) -> SqlResult<bool> {
    let changed = conn.execute(
        &format!(
            "INSERT OR IGNORE INTO manual_entries ({COLUMNS}, created_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)"
        ),
        params![
            entry.activity_id,
            entry.recording_id,
            entry.sport,
            entry.name,
            entry.start_time,
            entry.utc_offset_s,
            entry.elapsed_s,
            entry.moving_s,
            entry.distance_m,
            entry.elevation_gain_m,
            entry.avg_heartrate_bpm,
            entry.description,
            i64::from(entry.trainer),
            i64::from(entry.commute),
            created_at,
        ],
    )?;
    Ok(changed > 0)
}

/// Store the typed values under `activity_id`, leaving a row already there
/// alone. Answers whether a row was written.
pub(crate) fn write(
    conn: &Connection,
    activity_id: &str,
    recording_id: &str,
    entry: &FfiManualEntry,
    created_at: i64,
) -> SqlResult<bool> {
    let row = StoredEntry {
        activity_id: activity_id.to_string(),
        recording_id: Some(recording_id.to_string()),
        sport: entry.sport.clone(),
        name: entry.name.clone(),
        start_time: entry.start_time.round() as i64,
        utc_offset_s: entry.utc_offset_seconds.map(i64::from),
        elapsed_s: entry.elapsed_seconds.round() as i64,
        moving_s: entry.moving_seconds.map(|t| t.round() as i64),
        distance_m: entry.distance_meters,
        elevation_gain_m: entry.elevation_gain,
        avg_heartrate_bpm: entry.avg_heartrate,
        description: entry.description.clone(),
        trainer: entry.trainer,
        commute: entry.commute,
    };
    place(conn, &row, created_at)
}

/// The entry a recording holds: by the ride's key, else by the recording that
/// wrote it.
pub(crate) fn of_recording(
    conn: &Connection,
    ride: &FfiRecordingEntry,
) -> SqlResult<Option<StoredEntry>> {
    conn.prepare_cached(&format!(
        "SELECT {COLUMNS} FROM manual_entries WHERE activity_id = ?1 OR recording_id = ?2 \
         ORDER BY activity_id = ?1 DESC LIMIT 1"
    ))?
    .query_row(params![key_of(ride), ride.id], stored)
    .optional()
}

/// An entry as an earlier build stored it: the request's own field names, with
/// the times in seconds as the entry screen measured them.
#[derive(Deserialize)]
pub(crate) struct StoredManualBody {
    #[serde(rename = "type")]
    activity_type: String,
    name: String,
    start_date_local: String,
    elapsed_time: f64,
    moving_time: Option<f64>,
    distance: Option<f64>,
    total_elevation_gain: Option<f64>,
    average_heartrate: Option<f64>,
    description: Option<String>,
    trainer: Option<bool>,
    commute: Option<bool>,
}

impl StoredManualBody {
    pub(crate) fn parse(text: &str) -> Option<Self> {
        serde_json::from_str(text).ok()
    }

    /// The typed values, started when `start_ms` says. The wall clock the body
    /// carries gives the offset, so the start reads back as it was typed.
    fn into_entry(self, start_ms: i64) -> FfiManualEntry {
        let offset =
            chrono::NaiveDateTime::parse_from_str(&self.start_date_local, "%Y-%m-%dT%H:%M:%S")
                .ok()
                .and_then(|local| {
                    i32::try_from(local.and_utc().timestamp() - start_ms.div_euclid(1000)).ok()
                });
        FfiManualEntry {
            sport: self.activity_type,
            name: self.name,
            start_time: start_ms as f64,
            utc_offset_seconds: offset,
            elapsed_seconds: self.elapsed_time,
            moving_seconds: self.moving_time,
            distance_meters: self.distance,
            elevation_gain: self.total_elevation_gain,
            avg_heartrate: self.average_heartrate,
            description: self.description,
            trainer: self.trainer.unwrap_or(false),
            commute: self.commute.unwrap_or(false),
        }
    }
}

/// Store an old body as the entry of `ride`, started when the recording
/// started. A row already there is kept. Answers whether the body parsed.
pub(crate) fn adopt_body(conn: &Connection, ride: &FfiRecordingEntry, text: &str) -> bool {
    adopt_body_under(
        conn,
        &key_of(ride),
        &ride.id,
        ride.start_time.round() as i64,
        ride.created_at.round() as i64,
        text,
    )
}

/// `adopt_body` for a recording known only by its parts, as a restore has it.
pub(crate) fn adopt_body_under(
    conn: &Connection,
    activity_id: &str,
    recording_id: &str,
    start_ms: i64,
    created_at: i64,
    text: &str,
) -> bool {
    let Some(body) = StoredManualBody::parse(text) else {
        return false;
    };
    write(
        conn,
        activity_id,
        recording_id,
        &body.into_entry(start_ms),
        created_at,
    )
    .is_ok()
}

/// Move the entry a recording wrote to the key its ride now has, which a
/// restore may have placed under another. A row already under the new key stays.
pub(crate) fn rekey(conn: &Connection, recording_id: &str, activity_id: &str) -> SqlResult<()> {
    conn.execute(
        "UPDATE OR IGNORE manual_entries SET activity_id = ?2 \
         WHERE recording_id = ?1 AND activity_id <> ?2",
        params![recording_id, activity_id],
    )?;
    Ok(())
}

/// Read the file a manual recording names into a row, then delete it and clear
/// the name. A file that cannot be read leaves the recording as it is, so the
/// upload answers that its body is missing.
pub(crate) fn adopt_file(conn: &Connection, ride: &FfiRecordingEntry, file: &Path) -> bool {
    let Ok(text) = std::fs::read_to_string(file) else {
        return false;
    };
    if !adopt_body(conn, ride, &text) {
        return false;
    }
    if conn
        .execute(
            "UPDATE recordings SET streams_path = NULL WHERE id = ?1",
            params![ride.id],
        )
        .is_err()
    {
        return false;
    }
    if let Err(error) = std::fs::remove_file(file)
        && error.kind() != std::io::ErrorKind::NotFound
    {
        log::warn!(
            "veloqrs: [manual] could not delete {}: {error}",
            file.display()
        );
    }
    true
}

impl PersistentEngine {
    /// Insert a manual recording and its typed values in one transaction, so a
    /// recording never exists without the values its upload is built from.
    /// Returns whether a row was written.
    pub fn insert_manual_recording(
        &self,
        entry: &FfiRecordingEntry,
        manual: &FfiManualEntry,
    ) -> SqlResult<bool> {
        if entry.kind != "manual" {
            return Err(rusqlite::Error::InvalidParameterName(
                "a manual entry is saved on a recording of kind manual".into(),
            ));
        }
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;
        let written = self.insert_recording_row(&tx, entry)?;
        if written {
            write(
                &tx,
                &key_of(entry),
                &entry.id,
                manual,
                entry.created_at.round() as i64,
            )?;
        }
        tx.commit()?;
        crate::net::connectivity::nudge();
        Ok(written)
    }

    /// The typed values of a recording, `None` when it holds none.
    pub(crate) fn manual_entry_of(
        &self,
        ride: &FfiRecordingEntry,
    ) -> SqlResult<Option<StoredEntry>> {
        of_recording(&self.db, ride)
    }

    /// Read every manual recording that still names a body file into a row.
    /// Idempotent: a recording with a row has its file removed and its name
    /// cleared, and one without a readable file is left for the upload to
    /// answer. Answers how many files it adopted.
    pub fn adopt_manual_files(&self) -> SqlResult<u32> {
        let mut statement = self.db.prepare(
            "SELECT id FROM recordings WHERE kind = 'manual' AND streams_path IS NOT NULL \
             AND streams_path <> ''",
        )?;
        let ids = statement
            .query_map([], |row| row.get::<_, String>(0))?
            .collect::<SqlResult<Vec<_>>>()?;
        let mut adopted = 0;
        for id in ids {
            let Some(ride) = self.get_recording(&id)? else {
                continue;
            };
            let Some(file) = ride
                .streams_path
                .as_deref()
                .and_then(crate::net::upload_recording::recording_file)
            else {
                continue;
            };
            if of_recording(&self.db, &ride)?.is_some() {
                // The values are held already: only the leftover file goes.
                self.db.execute(
                    "UPDATE recordings SET streams_path = NULL WHERE id = ?1",
                    params![id],
                )?;
                let _ = std::fs::remove_file(&file);
                continue;
            }
            if adopt_file(&self.db, &ride, &file) {
                adopted += 1;
            }
        }
        Ok(adopted)
    }
}

#[cfg(test)]
#[path = "tests/manual_entries.rs"]
mod tests;
