//! The recording index: what the athlete has recorded on this device.
//!
//! The FIT file and a manual entry's body stay on the filesystem, because the
//! upload streams the FIT rather than reading it into memory. What lives here
//! is where they are and the metadata the library screen lists. How far the
//! upload of a recording's ride has got is its `ride_uploads` row
//! (`ride_uploads.rs`), which an entry is read with.

use rusqlite::{Connection, OptionalExtension, Result as SqlResult, Row, params};

use super::PersistentEngine;
use super::ride_sources;
use super::ride_uploads::{self, INTERVALS, RideUpload, UploadKey, UploadStatus};

pub use super::ride_uploads::{
    FfiUploadTransitionAnswer, MAX_AUTO_RETRIES, UploadRefusal, UploadTransition,
};

/// One recording, as the library screen and the upload processor see it.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRecordingEntry {
    pub id: String,
    /// `fit` for a ride this device recorded, `manual` for an entry the athlete
    /// typed. A manual row has no FIT and an empty `fit_path`, so the upload path
    /// branches on this rather than on whether a file happens to be there.
    pub kind: String,
    pub fit_path: String,
    /// A manual entry's request body. On a ride an earlier build saved, a
    /// streams copy that is no longer written or read, kept only so a delete
    /// takes the file with the row.
    pub streams_path: Option<String>,
    pub activity_type: String,
    pub name: String,
    /// Milliseconds since the epoch, when the ride started.
    /// Unit: epoch_millisecond.
    pub start_time: f64,
    /// Unit: second.
    pub duration_seconds: f64,
    /// Unit: metre.
    pub distance_meters: f64,
    /// Unit: metre.
    pub elevation_gain: Option<f64>,
    /// Unit: beat_per_minute.
    pub avg_heartrate: Option<f64>,
    /// Unit: identifier.
    pub paired_event_id: Option<f64>,
    /// Milliseconds since the epoch, when the recording was saved.
    /// Unit: epoch_millisecond.
    pub created_at: f64,
    /// The engine's one summary of the ride's uploads: the least settled state
    /// among them, `localOnly` when there is none. On a read made for the
    /// upload processor it is the state of the intervals.icu upload alone.
    pub upload_status: String,
    /// Unit: count.
    pub retry_count: u32,
    /// Unit: epoch_millisecond.
    pub last_attempt_at: Option<f64>,
    pub last_error: Option<String>,
    /// The engine key the recording was written under at save time.
    pub engine_activity_id: Option<String>,
    /// The intervals.icu account the recording is queued to upload to, `None`
    /// when none was connected at save. The library lists every row whatever
    /// this holds; an unstamped entry is held from automatic upload and goes
    /// up by hand.
    pub athlete_id: Option<String>,
    /// What the athlete wrote on the review screen. It goes up as the
    /// activity's description.
    pub notes: Option<String>,
    /// The effort from 1 to 10 the athlete set on the review screen, `None`
    /// when the slider was never moved.
    /// Unit: point.
    pub rpe: Option<u32>,
    /// Every upload of the recording's ride, one per target and account, read
    /// from `ride_uploads`. A write of an entry takes the reference, link and
    /// effort of the one to intervals.icu under its athlete from here.
    #[serde(default)]
    pub uploads: Vec<FfiRideUpload>,
}

/// One upload of a recording's ride to one target under one account, as the
/// library lists it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRideUpload {
    /// The kind word of the target the ride is owed to.
    pub target: String,
    /// The account the upload goes to, empty for one under none.
    pub account_ref: String,
    /// Where the upload has got, one of the upload state words.
    pub state: String,
    /// What the target calls the ride, once it has answered with one.
    pub upstream_ref: Option<String>,
    /// Unit: count.
    pub attempts: u32,
    /// Unit: epoch_millisecond.
    pub last_attempt_at: Option<f64>,
    pub last_error: Option<String>,
    /// The ride's own row has taken `upstream_ref`.
    pub linked: bool,
    /// The target has the effort the athlete set.
    pub effort_sent: bool,
}

impl From<&RideUpload> for FfiRideUpload {
    fn from(upload: &RideUpload) -> Self {
        Self {
            target: upload.target.clone(),
            account_ref: upload.account_ref.clone(),
            state: upload.state.clone(),
            upstream_ref: upload.upstream_ref.clone(),
            attempts: upload.attempts,
            last_attempt_at: upload.last_attempt_at.map(|at| at as f64),
            last_error: upload.last_error.clone(),
            linked: upload.linked,
            effort_sent: upload.effort_sent,
        }
    }
}

impl FfiRecordingEntry {
    /// The upload to intervals.icu under the account the entry is read for,
    /// which is what an entry read for the upload processor carries.
    pub fn intervals_upload(&self) -> Option<&FfiRideUpload> {
        let account = self.athlete_id.as_deref().unwrap_or_default();
        self.uploads
            .iter()
            .find(|u| u.target == INTERVALS && u.account_ref == account)
    }

    /// The entry with its intervals.icu upload holding the reference the target
    /// gave it, as a recording read back from a library that has landed it.
    #[doc(hidden)]
    #[must_use]
    pub fn landed(mut self, upstream_ref: &str, linked: bool) -> Self {
        self.uploads.push(FfiRideUpload {
            target: INTERVALS.to_string(),
            account_ref: self.athlete_id.clone().unwrap_or_default(),
            state: self.upload_status.clone(),
            upstream_ref: Some(upstream_ref.to_string()),
            attempts: self.retry_count,
            last_attempt_at: self.last_attempt_at,
            last_error: self.last_error.clone(),
            linked,
            effort_sent: false,
        });
        self
    }

    /// The reference intervals.icu gave the upload.
    pub fn intervals_ref(&self) -> Option<&str> {
        self.intervals_upload()?.upstream_ref.as_deref()
    }

    /// Whether intervals.icu has the effort.
    pub fn effort_sent(&self) -> bool {
        self.intervals_upload().is_some_and(|u| u.effort_sent)
    }

    /// Whether the ride's own row has taken the reference.
    pub fn linked(&self) -> bool {
        self.intervals_upload().is_some_and(|u| u.linked)
    }
}

/// Keep the FIT file at `fit_path` as the original of the ride `key`.
fn keep_fit_file(db: &Connection, id: &str, fit_path: &str, key: &str) {
    let Some(path) = crate::net::upload_recording::recording_file(fit_path) else {
        return;
    };
    let kept = std::fs::read(&path)
        .map_err(|e| e.to_string())
        .and_then(|bytes| {
            super::originals::keep_original(
                db,
                key,
                super::SourceKind::Phone,
                "fit",
                &bytes,
                chrono::Utc::now().timestamp(),
            )
            .map_err(|e| e.to_string())
        });
    if let Err(error) = kept {
        log::warn!("veloqrs: [recordings] {id}: FIT not kept: {error}");
    }
}

/// Keep the FIT of every phone recording whose ride holds no original, which
/// is a recording saved before its file was kept. A pack run calls this before
/// it lists the rides, so the file travels with the ride it made.
pub(crate) fn keep_unkept_recording_fits(db: &Connection) -> SqlResult<()> {
    let mut statement = db.prepare(
        "SELECT r.id, r.fit_path, r.engine_activity_id FROM recordings r
         WHERE r.kind = 'fit' AND r.fit_path <> '' AND r.engine_activity_id IS NOT NULL
           AND EXISTS (SELECT 1 FROM activities a WHERE a.id = r.engine_activity_id)
           AND NOT EXISTS (SELECT 1 FROM ride_originals o WHERE o.activity_id = r.engine_activity_id)",
    )?;
    let owed = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        })?
        .collect::<SqlResult<Vec<_>>>()?;
    for (id, fit_path, key) in owed {
        keep_fit_file(db, &id, &fit_path, &key);
    }
    Ok(())
}

/// The key a recording's library row is written under before the upload gives
/// it an id.
pub fn provisional_activity_id(recording_id: &str) -> String {
    format!("{PROVISIONAL_PREFIX}{recording_id}")
}

const PROVISIONAL_PREFIX: &str = "local-recording-";

/// The recording a key [`provisional_activity_id`] minted names, none for any
/// other key.
pub fn recording_id_of(activity_id: &str) -> Option<&str> {
    activity_id
        .strip_prefix(PROVISIONAL_PREFIX)
        .filter(|id| !id.is_empty())
}

/// The key of the ride a recording's upload row is written under: the engine
/// key the recording names, or the key its ride takes before an upload names
/// it when it names none. `alias` is the recording's table alias.
pub(crate) fn ride_key_sql(alias: &str) -> String {
    format!("COALESCE({alias}.engine_activity_id, 'local-recording-' || {alias}.id)")
}

/// The alias of the upload row a ride owed with no recording is listed from.
const OWED_RIDE: &str = "o";

/// The rows the library lists: every recording, and each ride owed an upload
/// to intervals.icu that no recording names, read from the ride's body.
///
/// A ride the phone did not record is owed through its `ride_uploads` row
/// alone: a live Garmin holder, a body and an upload the target has not read
/// back. Its bytes are its kept original, so it reads as kind `garmin`, with
/// the file name its staged copy takes. It stops being listed once the target
/// has confirmed the upload.
fn listed_rows() -> String {
    format!(
        "(SELECT id, kind, fit_path, streams_path, activity_type, name, start_time,
                 duration_seconds, distance_meters, elevation_gain, avg_heartrate,
                 paired_event_id, created_at, engine_activity_id, athlete_id, notes, rpe
          FROM recordings
          UNION ALL
          SELECT {OWED_RIDE}.activity_id, 'garmin',
                 '{dir}/' || {OWED_RIDE}.activity_id || '.fit', NULL,
                 COALESCE(json_extract(b.raw, '$.type'), ''),
                 COALESCE(json_extract(b.raw, '$.name'), ''),
                 b.date * 1000.0,
                 COALESCE(json_extract(b.raw, '$.elapsed_time'),
                          json_extract(b.raw, '$.moving_time'), 0),
                 COALESCE(json_extract(b.raw, '$.distance'), 0.0),
                 json_extract(b.raw, '$.total_elevation_gain'),
                 json_extract(b.raw, '$.average_heartrate'),
                 NULL, b.date * 1000.0, {OWED_RIDE}.activity_id,
                 NULLIF({OWED_RIDE}.account_ref, ''), NULL, NULL
          FROM ride_uploads {OWED_RIDE}
          JOIN activity_bodies b ON b.activity_id = {OWED_RIDE}.activity_id
          WHERE {OWED_RIDE}.target = '{target}' AND {OWED_RIDE}.confirmed_at IS NULL
            AND {OWED_RIDE}.rowid = (SELECT MIN(x.rowid) FROM ride_uploads x
                                     WHERE x.activity_id = {OWED_RIDE}.activity_id
                                       AND x.target = '{target}' AND x.confirmed_at IS NULL)
            AND EXISTS (SELECT 1 FROM ride_sources g
                        WHERE g.activity_id = {OWED_RIDE}.activity_id AND g.kind = 'garmin'
                          AND g.gone_at IS NULL)
            AND NOT EXISTS (SELECT 1 FROM recordings n
                            WHERE {named} = {OWED_RIDE}.activity_id))",
        dir = crate::net::upload_recording::RECORDINGS_DIR,
        target = INTERVALS,
        named = ride_key_sql("n"),
    )
}

/// The listed row `r` joined to the `ride_uploads` row `u` of its ride's
/// upload to intervals.icu, preferring the row under the row's own athlete. A
/// recording with no row reads as `localOnly` with nothing sent.
fn from_recordings() -> String {
    format!(
        "{rows} r LEFT JOIN ride_uploads u ON u.rowid = (
             SELECT x.rowid FROM ride_uploads x
             WHERE x.activity_id = {key} AND x.target = '{target}'
             ORDER BY x.account_ref = COALESCE(r.athlete_id, '') DESC, x.account_ref
             LIMIT 1)",
        rows = listed_rows(),
        key = ride_key_sql("r"),
        target = INTERVALS,
    )
}

/// The columns `row_to_entry` reads, with `athlete` in the athlete's place.
fn entry_columns(athlete: &str) -> String {
    format!(
        "r.id, r.kind, r.fit_path, r.streams_path, r.activity_type, r.name, r.start_time, \
         r.duration_seconds, r.distance_meters, r.elevation_gain, r.avg_heartrate, \
         r.paired_event_id, r.created_at, COALESCE(u.state, 'localOnly'), \
         COALESCE(u.attempts, 0), u.last_attempt_at, u.last_error, \
         r.engine_activity_id, {athlete}, r.notes, r.rpe, u.activity_id, u.account_ref"
    )
}

/// A recording as the library lists it: its athlete is who may see it.
fn select_entries() -> String {
    format!(
        "SELECT {} FROM {}",
        entry_columns("r.athlete_id"),
        from_recordings()
    )
}

/// A recording as its upload sends it: its athlete is the account the upload
/// goes to, read from the upload row, and none where the row names none.
fn select_as_sent() -> String {
    format!(
        "SELECT {} FROM {}",
        entry_columns("NULLIF(u.account_ref, '')"),
        from_recordings()
    )
}

/// The columns a recording row is written with. The upload's state is not
/// among them: it is the ride's `ride_uploads` row.
const RECORDING_COLUMNS: &str = "id, kind, fit_path, streams_path, activity_type, name, \
     start_time, duration_seconds, distance_meters, elevation_gain, avg_heartrate, \
     paired_event_id, created_at, engine_activity_id, athlete_id, notes, rpe";

fn row_to_entry(row: &Row) -> SqlResult<FfiRecordingEntry> {
    Ok(FfiRecordingEntry {
        id: row.get(0)?,
        kind: row.get(1)?,
        fit_path: row.get(2)?,
        streams_path: row.get(3)?,
        activity_type: row.get(4)?,
        name: row.get(5)?,
        start_time: row.get(6)?,
        duration_seconds: row.get(7)?,
        distance_meters: row.get(8)?,
        elevation_gain: row.get(9)?,
        avg_heartrate: row.get(10)?,
        paired_event_id: row.get(11)?,
        created_at: row.get(12)?,
        upload_status: row.get(13)?,
        retry_count: u32::try_from(row.get::<_, i64>(14)?).unwrap_or(u32::MAX),
        last_attempt_at: row.get(15)?,
        last_error: row.get(16)?,
        engine_activity_id: row.get(17)?,
        athlete_id: row.get(18)?,
        notes: row.get(19)?,
        rpe: row.get(20)?,
        uploads: Vec::new(),
    })
}

/// The key of the upload row a recording read with `entry_columns` joined,
/// none when it joined none.
fn row_to_key(row: &Row) -> SqlResult<Option<UploadKey>> {
    let activity_id: Option<String> = row.get(21)?;
    let account_ref: Option<String> = row.get(22)?;
    Ok(activity_id.map(|activity_id| UploadKey {
        activity_id,
        target: INTERVALS.to_string(),
        account_ref: account_ref.unwrap_or_default(),
    }))
}

/// Give `entry` every upload of its ride. With `summarise`, its status is the
/// engine's one summary of them, which is `localOnly` for a ride with none.
fn attach_uploads(
    conn: &Connection,
    mut entry: FfiRecordingEntry,
    summarise: bool,
) -> SqlResult<FfiRecordingEntry> {
    let ride = entry
        .engine_activity_id
        .clone()
        .unwrap_or_else(|| provisional_activity_id(&entry.id));
    let uploads = ride_uploads::of_ride(conn, &ride)?;
    if summarise {
        entry.upload_status = ride_uploads::summary_state(uploads.iter().map(|u| u.state.as_str()));
    }
    entry.uploads = uploads.iter().map(FfiRideUpload::from).collect();
    Ok(entry)
}

fn attach_all(
    conn: &Connection,
    entries: Vec<FfiRecordingEntry>,
    summarise: bool,
) -> SqlResult<Vec<FfiRecordingEntry>> {
    entries
        .into_iter()
        .map(|entry| attach_uploads(conn, entry, summarise))
        .collect()
}

fn list_recordings_on(conn: &Connection) -> SqlResult<Vec<FfiRecordingEntry>> {
    let mut stmt = conn.prepare(&format!("{} ORDER BY r.created_at DESC", select_entries()))?;
    let rows = stmt
        .query_map([], row_to_entry)?
        .collect::<SqlResult<Vec<_>>>()?;
    attach_all(conn, rows, true)
}

/// The upload row a recording's ride is uploaded to intervals.icu through,
/// written as a `localOnly` row when the recording has none, and `None` when
/// no recording has the id.
fn upload_key_of(conn: &Connection, id: &str) -> SqlResult<Option<UploadKey>> {
    let joined = conn
        .query_row(
            &format!("{} WHERE r.id = ?1", select_entries()),
            params![id],
            |row| Ok((row_to_entry(row)?, row_to_key(row)?)),
        )
        .optional()?;
    let Some((entry, key)) = joined else {
        return Ok(None);
    };
    if let Some(key) = key {
        return Ok(Some(key));
    }
    let key = UploadKey::new(
        entry
            .engine_activity_id
            .as_deref()
            .unwrap_or(&provisional_activity_id(&entry.id)),
        INTERVALS,
        entry.athlete_id.as_deref().unwrap_or_default(),
    );
    ride_uploads::open(
        conn,
        &RideUpload::new(&key, UploadStatus::LocalOnly.as_str()),
    )?;
    Ok(Some(key))
}

/// The upload row a recording's entry was written with: its state and retry
/// state, under the recording's athlete, with the reference, link and effort of
/// the intervals.icu upload the entry names.
fn upload_of_entry(entry: &FfiRecordingEntry) -> RideUpload {
    let key = UploadKey::new(
        entry
            .engine_activity_id
            .as_deref()
            .unwrap_or(&provisional_activity_id(&entry.id)),
        INTERVALS,
        entry.athlete_id.as_deref().unwrap_or_default(),
    );
    let held = entry.intervals_upload();
    RideUpload {
        upstream_ref: held.and_then(|u| u.upstream_ref.clone()),
        attempts: entry.retry_count,
        last_attempt_at: entry.last_attempt_at.map(crate::ffi_types::int_from_wire),
        last_error: entry.last_error.clone(),
        linked: held.is_some_and(|u| u.linked),
        effort_sent: held.is_some_and(|u| u.effort_sent),
        ..RideUpload::new(&key, &entry.upload_status)
    }
}

/// When a pending entry becomes eligible for an automatic upload attempt, in
/// epoch milliseconds, and `None` for an entry that is not pending.
fn eligible_at(entry: &FfiRecordingEntry) -> Option<i64> {
    ride_uploads::eligible_at(
        &entry.upload_status,
        entry.retry_count,
        entry.last_attempt_at.map(crate::ffi_types::int_from_wire),
    )
}

/// Whether a pending entry is eligible for an automatic upload attempt now.
fn retry_eligible(entry: &FfiRecordingEntry, now: i64) -> bool {
    eligible_at(entry).is_some_and(|at| now >= at)
}

impl PersistentEngine {
    /// Apply one upload transition to one recording's upload to intervals.icu,
    /// if the table allows it from the state the row is in, in one
    /// transaction.
    ///
    /// The install an outcome carries is not checked here: the engine call
    /// site runs this under it, and fills in the answer's `install`, which is
    /// 0 until then.
    pub fn transition_recording(
        &self,
        id: &str,
        transition: &UploadTransition,
        now: i64,
    ) -> SqlResult<FfiUploadTransitionAnswer> {
        super::begin_write_txn(&self.db)?;
        let applied = upload_key_of(&self.db, id).and_then(|key| match key {
            Some(key) => ride_uploads::apply(&self.db, &key, transition, now),
            None => Ok(FfiUploadTransitionAnswer::refused_unread(
                UploadRefusal::NoRecording,
                0.0,
            )),
        });
        match applied {
            Ok(answer) => {
                super::commit_write_txn(&self.db)?;
                if answer.applied
                    && answer.status.as_deref() == Some(UploadStatus::Pending.as_str())
                {
                    crate::net::connectivity::nudge();
                }
                Ok(answer)
            }
            Err(e) => {
                super::rollback_write_txn(&self.db);
                Err(e)
            }
        }
    }

    /// Insert a recording, or leave an existing row with the same id alone.
    /// Returns whether a row was written, which is what the AsyncStorage
    /// adoption counts. A recording with an engine key holds the phone as a
    /// source of its ride.
    pub fn insert_recording(&self, entry: &FfiRecordingEntry) -> SqlResult<bool> {
        super::begin_write_txn(&self.db)?;
        let written = match self.insert_recording_row(&self.db, entry) {
            Ok(written) => {
                super::commit_write_txn(&self.db)?;
                written
            }
            Err(e) => {
                super::rollback_write_txn(&self.db);
                return Err(e);
            }
        };
        if written {
            self.keep_recording_fit(entry);
        }
        crate::net::connectivity::nudge();
        Ok(written)
    }

    /// Write the row, its ride's upload to intervals.icu and the phone's hold
    /// on its ride, on `conn`, which is the caller's transaction when it has
    /// one. A ride that already has an upload row keeps it.
    pub(super) fn insert_recording_row(
        &self,
        conn: &Connection,
        entry: &FfiRecordingEntry,
    ) -> SqlResult<bool> {
        let changed = conn.execute(
            &format!(
                "INSERT OR IGNORE INTO recordings ({RECORDING_COLUMNS}) \
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
            ),
            params![
                entry.id,
                entry.kind,
                entry.fit_path,
                entry.streams_path,
                entry.activity_type,
                entry.name,
                entry.start_time,
                entry.duration_seconds,
                entry.distance_meters,
                entry.elevation_gain,
                entry.avg_heartrate,
                entry.paired_event_id,
                entry.created_at,
                entry.engine_activity_id,
                entry.athlete_id,
                entry.notes,
                entry.rpe,
            ],
        )?;
        if changed > 0 {
            ride_uploads::open(conn, &upload_of_entry(entry))?;
        }
        if let Some(key) = entry.engine_activity_id.as_deref() {
            ride_sources::record(
                conn,
                key,
                crate::persistence::SourceKind::Phone,
                "",
                &entry.id,
                chrono::Utc::now().timestamp(),
            )?;
        }
        Ok(changed > 0)
    }

    /// Keep the FIT a phone recording was saved with as the original of its
    /// ride, so a pack seals it and a restore can send it again. The file on
    /// disk stays the one the upload streams from; this is the second copy.
    /// A manual entry has no file, a Garmin ride's original is kept by its
    /// ingest, and a file that cannot be read is logged and left to the disk.
    fn keep_recording_fit(&self, entry: &FfiRecordingEntry) {
        if entry.kind != "fit" {
            return;
        }
        if let Some(key) = entry.engine_activity_id.as_deref() {
            keep_fit_file(&self.db, &entry.id, &entry.fit_path, key);
        }
    }

    /// Every recording, newest first. The app reads the list through
    /// `pooled::list`; this is the write-lock path the tests compare it to.
    #[doc(hidden)]
    pub fn list_recordings(&self) -> SqlResult<Vec<FfiRecordingEntry>> {
        pooled::list(&self.db)
    }

    pub fn get_recording(&self, id: &str) -> SqlResult<Option<FfiRecordingEntry>> {
        pooled::recording(&self.db, id)
    }

    /// Every recording as its upload sends it, newest first: `athlete_id`
    /// names the account the upload goes to.
    pub fn list_recordings_as_sent(&self) -> SqlResult<Vec<FfiRecordingEntry>> {
        let mut stmt = self
            .db
            .prepare(&format!("{} ORDER BY r.created_at DESC", select_as_sent()))?;
        let rows = stmt
            .query_map([], row_to_entry)?
            .collect::<SqlResult<Vec<_>>>()?;
        attach_all(&self.db, rows, false)
    }

    /// One recording as its upload sends it: `athlete_id` names the account
    /// the upload goes to.
    pub fn get_recording_as_sent(&self, id: &str) -> SqlResult<Option<FfiRecordingEntry>> {
        self.db
            .query_row(
                &format!("{} WHERE r.id = ?1", select_as_sent()),
                params![id],
                row_to_entry,
            )
            .optional()?
            .map(|entry| attach_uploads(&self.db, entry, false))
            .transpose()
    }

    /// The ride's row has taken the id intervals.icu gave the upload, so the
    /// reconcile sweep can stop replaying this one. Idempotent, and a no-op on
    /// an id nothing claims: the sweep is best effort and a row deleted
    /// underneath it is not a failure.
    pub fn set_recording_reconciled(&self, id: &str) -> SqlResult<()> {
        if let Some(key) = upload_key_of(&self.db, id)? {
            ride_uploads::set_linked(&self.db, &key)?;
        }
        Ok(())
    }

    /// intervals.icu has the effort the athlete set. Idempotent, and a no-op on
    /// an id nothing claims.
    pub fn set_recording_rpe_sent(&self, id: &str) -> SqlResult<()> {
        if let Some(key) = upload_key_of(&self.db, id)? {
            ride_uploads::set_effort_sent(&self.db, &key)?;
        }
        Ok(())
    }

    /// The engine key the recording was written under. The ride's upload row
    /// moves with it. A ride whose upload already landed is reconciled in the
    /// same call; one this call could not reconcile still owes it, and the
    /// upload worker's sweep finishes it.
    pub fn set_recording_engine_activity(
        &mut self,
        id: &str,
        engine_activity_id: &str,
    ) -> SqlResult<()> {
        super::begin_write_txn(&self.db)?;
        let moved = (|| {
            let was: Option<String> = self
                .db
                .query_row(
                    &format!(
                        "SELECT {} FROM recordings r WHERE r.id = ?1",
                        ride_key_sql("r")
                    ),
                    params![id],
                    |row| row.get(0),
                )
                .optional()?;
            self.db.execute(
                "UPDATE recordings SET engine_activity_id = ? WHERE id = ?",
                params![engine_activity_id, id],
            )?;
            if let Some(was) = was
                && !self.db.query_row(
                    &format!(
                        "SELECT EXISTS(SELECT 1 FROM recordings r WHERE {} = ?1)",
                        ride_key_sql("r")
                    ),
                    params![was],
                    |row| row.get(0),
                )?
            {
                ride_uploads::rekey(&self.db, &was, engine_activity_id)?;
            }
            Ok(())
        })();
        match moved {
            Ok(()) => super::commit_write_txn(&self.db)?,
            Err(e) => {
                super::rollback_write_txn(&self.db);
                return Err(e);
            }
        }
        self.reconcile_recording_upload(id)?;
        Ok(())
    }

    /// Whether a row under this key still waits for the server's id, with a
    /// track or without one, as `record_upload` reads it.
    fn holds_provisional_row(&self, activity_id: &str) -> SqlResult<bool> {
        self.db.query_row(
            concat!(
                "SELECT (EXISTS(SELECT 1 FROM activities WHERE id = ?1)
                         OR EXISTS(SELECT 1 FROM activity_bodies WHERE activity_id = ?1))
                    AND NOT ",
                crate::persistence::ride_sources::intervals_linked_sql!("?1")
            ),
            [activity_id],
            |row| row.get(0),
        )
    }

    /// Write the id intervals.icu gave a landed ride onto its provisional row,
    /// then mark the ride linked. True when it did both; false when the
    /// ride has no key or no server id yet, or is already settled, or when the
    /// provisional duplicate was kept because a section is cut from it: the
    /// ride then stays unlinked and the recording stays with it. False
    /// from `record_upload` otherwise is settled: the row already carries an
    /// id or has gone. An interruption between the two writes leaves the ride
    /// owing its reconcile, and the next call finds the row settled and marks it.
    pub fn reconcile_recording_upload(&mut self, id: &str) -> SqlResult<bool> {
        let Some(ride) = self.get_recording(id)? else {
            return Ok(false);
        };
        let Some(key) = upload_key_of(&self.db, id)? else {
            return Ok(false);
        };
        let Some(upload) = ride_uploads::get(&self.db, &key)? else {
            return Ok(false);
        };
        let (Some(engine_id), Some(intervals_id)) = (
            ride.engine_activity_id.as_deref(),
            upload.upstream_ref.as_deref(),
        ) else {
            return Ok(false);
        };
        if upload.linked {
            return Ok(false);
        }
        if !self.record_upload(engine_id, intervals_id)? && self.holds_provisional_row(engine_id)? {
            return Ok(false);
        }
        self.set_recording_reconciled(id)?;
        Ok(true)
    }

    /// Release every ride the last launch left mid-upload, and answer how many.
    ///
    /// A `Begin` is written before the request goes out and only a returned
    /// outcome moves it on, so an app kill leaves the row at
    /// `uploading`, where the manual affordance is hidden and the automatic
    /// retry does not look. The attempt is counted, the same as any other that
    /// did not report back: a kill that keeps happening would otherwise retry
    /// the same ride forever. After the last attempt it parks as `failed`,
    /// which is still manually retriable, and the FIT is never deleted. The
    /// request may have landed before the kill, so the ride is left in doubt
    /// and its next attempt looks for it on the server first.
    pub fn release_stranded_uploads(&self, now: i64) -> SqlResult<u32> {
        let changed = ride_uploads::release_stranded(&self.db, now)?;
        if changed > 0 {
            log::info!(
                "veloqrs: [recordings] Released {} ride(s) stranded mid-upload",
                changed
            );
        }
        crate::net::connectivity::nudge();
        Ok(changed as u32)
    }

    /// Whether an earlier attempt at the ride may have created its activity
    /// without the answer saying so. `None` when no recording has the id.
    pub fn recording_upload_in_doubt(&self, id: &str) -> SqlResult<Option<bool>> {
        let Some(key) = upload_key_of(&self.db, id)? else {
            return Ok(None);
        };
        Ok(ride_uploads::get(&self.db, &key)?.map(|u| u.in_doubt))
    }

    /// Mark the ride as having an attempt whose outcome is unknown, before the
    /// request goes out, or clear the mark once an answer or a look at the
    /// server has settled it. Written ahead of the request, so an app killed
    /// mid-request leaves the mark set.
    pub fn set_recording_upload_in_doubt(&self, id: &str, in_doubt: bool) -> SqlResult<()> {
        if let Some(key) = upload_key_of(&self.db, id)? {
            ride_uploads::set_in_doubt(&self.db, &key, in_doubt)?;
        }
        Ok(())
    }

    /// Whether intervals.icu has read the recording's upload back. False when
    /// no recording has the id.
    pub fn recording_upload_confirmed(&self, id: &str) -> SqlResult<bool> {
        let Some(key) = upload_key_of(&self.db, id)? else {
            return Ok(false);
        };
        Ok(ride_uploads::get(&self.db, &key)?.is_some_and(|u| u.confirmed_at.is_some()))
    }

    /// intervals.icu read the recording's landed upload back: stamp its row
    /// confirmed at `now`, and answer whether the recording may go, which is
    /// when no upload of its ride is left unconfirmed. A ride still owed to
    /// another target keeps its recording, and the bytes the recording names.
    pub fn confirm_recording_upload(&self, id: &str, now: i64) -> SqlResult<bool> {
        let Some(key) = upload_key_of(&self.db, id)? else {
            return Ok(false);
        };
        if !ride_uploads::confirm(&self.db, &key, now)? {
            return Ok(false);
        }
        Ok(!ride_uploads::unsettled(&self.db, &key.activity_id)?)
    }

    /// After an OAuth write upgrade, the upgrading athlete's permission-blocked
    /// rides become uploadable again. Nobody else's: the grant is theirs, and
    /// an upload under no account has no owner it could be checked against.
    pub fn clear_recording_permission_blocked(&self, athlete_id: &str) -> SqlResult<u32> {
        let changed = ride_uploads::release_permission_blocked(&self.db, INTERVALS, athlete_id)?;
        crate::net::connectivity::nudge();
        Ok(changed as u32)
    }

    /// An athlete has signed in: stop auto-uploading everything that is not
    /// theirs, and answer how many were held.
    ///
    /// What they recorded keeps its place in the queue and drains on its own.
    /// An upload under someone else's account stops, and so does one under
    /// none, which predates the stamp and belongs to nobody the app can name.
    /// Neither is deleted and neither is hidden: the athlete can still send one
    /// up by hand from the library.
    ///
    /// Only a ride that could still be sent is touched, a permission-blocked
    /// one included, since the next scope upgrade would requeue it. An upload
    /// that already landed is not anybody's to demote.
    pub fn hold_recordings_of_other_athletes(&self, athlete_id: &str) -> SqlResult<u32> {
        let changed = ride_uploads::hold_other_accounts(&self.db, INTERVALS, athlete_id)?;
        Ok(changed as u32)
    }

    /// The next recording due an automatic upload, respecting the backoff, as
    /// its upload sends it. Oldest first, so a queue drains in the order it
    /// was recorded.
    pub fn next_pending_recording(&self, now: i64) -> SqlResult<Option<FfiRecordingEntry>> {
        pooled::next_pending(&self.db, now)
    }

    /// Remove one recording from the library, answering the row it held, or
    /// `None` when no recording has the id.
    ///
    /// An intervals.icu upload of its ride that never landed goes with it,
    /// since nothing is left to send. One that landed stays as the record of
    /// where the ride went.
    pub fn delete_recording(&self, id: &str) -> SqlResult<Option<FfiRecordingEntry>> {
        let Some(entry) = pooled::recording(&self.db, id)? else {
            return Ok(None);
        };
        super::begin_write_txn(&self.db)?;
        let deleted = (|| {
            let ride: String = self.db.query_row(
                &format!(
                    "SELECT {} FROM recordings r WHERE r.id = ?1",
                    ride_key_sql("r")
                ),
                params![id],
                |row| row.get(0),
            )?;
            self.db
                .execute("DELETE FROM recordings WHERE id = ?", params![id])?;
            self.db.execute(
                &format!(
                    "DELETE FROM ride_uploads
                     WHERE activity_id = ?1 AND target = ?2 AND state <> ?3
                       AND NOT EXISTS (SELECT 1 FROM recordings r WHERE {} = ?1)",
                    ride_key_sql("r")
                ),
                params![ride, INTERVALS, UploadStatus::Uploaded.as_str()],
            )?;
            Ok(())
        })();
        match deleted {
            Ok(()) => super::commit_write_txn(&self.db)?,
            Err(e) => {
                super::rollback_write_txn(&self.db);
                return Err(e);
            }
        }
        Ok(Some(entry))
    }

    /// Recordings intervals.icu does not hold yet, which is every status but
    /// `uploaded`.
    pub fn unuploaded_recording_count(&self) -> SqlResult<u32> {
        pooled::unuploaded_count(&self.db)
    }
}

/// The recording reads the library screen and the upload processor make,
/// over a pooled connection. The engine methods above delegate here rather
/// than carrying a second copy.
pub(crate) mod pooled {
    use rusqlite::{Connection, Result as SqlResult, params};

    use super::{
        FfiRecordingEntry, attach_uploads, eligible_at, list_recordings_on, retry_eligible,
        row_to_entry, select_as_sent, select_entries,
    };

    /// Every recording, newest first.
    pub(crate) fn list(conn: &Connection) -> SqlResult<Vec<FfiRecordingEntry>> {
        list_recordings_on(conn)
    }

    /// Recordings intervals.icu does not hold yet.
    pub(crate) fn unuploaded_count(conn: &Connection) -> SqlResult<u32> {
        conn.query_row(
            &format!(
                "SELECT COUNT(*) FROM {} WHERE COALESCE(u.state, 'localOnly') != 'uploaded'",
                super::from_recordings()
            ),
            [],
            |row| row.get::<_, i64>(0).map(|n| n as u32),
        )
    }

    /// Recordings waiting for an upload, which is what the upload queue owes.
    pub(crate) fn pending_count(conn: &Connection) -> SqlResult<u32> {
        conn.query_row(
            &format!(
                "SELECT COUNT(*) FROM {} WHERE u.state = 'pending'",
                super::from_recordings()
            ),
            [],
            |row| row.get::<_, i64>(0).map(|n| n as u32),
        )
    }

    pub(crate) fn recording(conn: &Connection, id: &str) -> SqlResult<Option<FfiRecordingEntry>> {
        let mut stmt = conn.prepare(&format!("{} WHERE r.id = ?1", select_entries()))?;
        let mut rows = stmt.query_map(params![id], row_to_entry)?;
        rows.next()
            .transpose()?
            .map(|entry| attach_uploads(conn, entry, true))
            .transpose()
    }

    /// The next recording due an automatic upload, respecting the backoff, as
    /// its upload sends it. Oldest first, so a queue drains in the order it
    /// was recorded.
    pub(crate) fn next_pending(
        conn: &Connection,
        now: i64,
    ) -> SqlResult<Option<FfiRecordingEntry>> {
        let mut stmt = conn.prepare(&format!(
            "{} WHERE u.state = 'pending' ORDER BY r.created_at ASC",
            select_as_sent()
        ))?;
        let rows = stmt.query_map([], row_to_entry)?;
        for row in rows {
            let entry = row?;
            if retry_eligible(&entry, now) {
                return attach_uploads(conn, entry, false).map(Some);
            }
        }
        Ok(None)
    }

    /// When the earliest pending recording becomes due, in epoch milliseconds:
    /// a value at or before now means one is due already, `None` that nothing is
    /// pending. The upload schedule sleeps until this.
    pub(crate) fn next_due_at(conn: &Connection) -> SqlResult<Option<i64>> {
        let mut stmt = conn.prepare(&format!("{} WHERE u.state = 'pending'", select_entries()))?;
        let rows = stmt.query_map([], row_to_entry)?;
        let mut earliest: Option<i64> = None;
        for row in rows {
            if let Some(at) = eligible_at(&row?) {
                earliest = Some(earliest.map_or(at, |best| best.min(at)));
            }
        }
        Ok(earliest)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::persistence::ride_uploads::BACKOFF_BASE_MS;
    use tempfile::TempDir;

    fn entry(id: &str, created_at: i64, status: &str) -> FfiRecordingEntry {
        FfiRecordingEntry {
            id: id.to_string(),
            kind: "fit".to_string(),
            fit_path: format!("/recordings/{id}.fit"),
            streams_path: None,
            activity_type: "Ride".to_string(),
            name: format!("Ride {id}"),
            start_time: created_at as f64,
            duration_seconds: 3600.0,
            distance_meters: 20_000.0,
            elevation_gain: Some(120.0),
            avg_heartrate: Some(148.0),
            paired_event_id: None,
            created_at: created_at as f64,
            upload_status: status.to_string(),
            retry_count: 0,
            last_attempt_at: None,
            last_error: None,
            engine_activity_id: None,
            athlete_id: Some("i296629".to_string()),
            notes: None,
            rpe: None,
            uploads: Vec::new(),
        }
    }

    /// Scenario: a ride has a confirmed upload to intervals.icu and a failed
    /// one to a second target.
    /// Expected behaviour: the recording lists both uploads, and its summary
    /// is the least settled of them, `failed`; a ride with no row reads
    /// `localOnly` with no uploads.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_recording_lists_every_upload_of_its_ride_and_summarises_them() {
        let (_dir, e) = engine();
        e.insert_recording(&entry("r1", 1_000, "uploaded")).unwrap();
        e.insert_recording(&entry("r2", 2_000, "uploaded")).unwrap();
        e.db.execute(
            "DELETE FROM ride_uploads WHERE activity_id = 'local-recording-r2'",
            [],
        )
        .unwrap();
        let key = UploadKey::new("local-recording-r1", INTERVALS, "i296629");
        ride_uploads::confirm(&e.db, &key, 5).unwrap();
        let second = UploadKey::new("local-recording-r1", "cloudbox", "acct-9");
        ride_uploads::open(
            &e.db,
            &RideUpload {
                attempts: 3,
                last_error: Some("quota".into()),
                ..RideUpload::new(&second, "failed")
            },
        )
        .unwrap();

        let read = e.get_recording("r1").unwrap().unwrap();
        assert_eq!(read.upload_status, "failed");
        let mut targets: Vec<_> = read
            .uploads
            .iter()
            .map(|u| {
                (
                    u.target.as_str(),
                    u.account_ref.as_str(),
                    u.state.as_str(),
                    u.attempts,
                )
            })
            .collect();
        targets.sort_unstable();
        assert_eq!(
            targets,
            vec![
                ("cloudbox", "acct-9", "failed", 3),
                ("intervals", "i296629", "uploaded", 0)
            ]
        );
        let listed = e.list_recordings().unwrap();
        let bare = listed.iter().find(|r| r.id == "r2").unwrap();
        assert_eq!(bare.upload_status, "localOnly");
        assert!(bare.uploads.is_empty());
    }

    /// Scenario: the index carried a flag saying the engine row had taken the
    /// id intervals.icu gave the upload, and the reconcile sweep reads it to
    /// find the rides whose write was lost to a closed engine. The move to a
    /// table dropped it.
    /// Expected behaviour: the flag is a column, it defaults to unreconciled,
    /// and setting it survives a read.
    #[test]
    fn a_reconciled_upload_is_remembered_across_a_read() {
        let (_dir, e) = engine();
        e.insert_recording(&entry("r1", 1_000, "uploaded")).unwrap();
        assert!(
            !e.get_recording("r1").unwrap().unwrap().linked(),
            "a fresh row owes its reconcile"
        );

        e.set_recording_reconciled("r1").unwrap();
        assert!(e.get_recording("r1").unwrap().unwrap().linked());
        // The sweep asks the list, not one row at a time.
        assert!(e.list_recordings().unwrap().iter().all(|r| r.linked()));
    }

    /// Scenario: the athlete saves a recording, and the ride it writes is one
    /// the phone recorded.
    /// Expected behaviour: the save holds the phone as a source of the ride,
    /// keyed by the recording, and saving the same recording again adds no
    /// second source. A recording with no engine key has no ride to hold.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn saving_a_recording_holds_the_phone_as_its_source() {
        let (_dir, e) = engine();
        let mut saved = entry("r1", 1_000, "pending");
        saved.engine_activity_id = Some("local-recording-r1".into());
        e.insert_recording(&saved).unwrap();

        assert!(
            ride_sources::holds(&e.db, crate::persistence::SourceKind::Phone, "", "r1").unwrap()
        );
        e.insert_recording(&saved).unwrap();
        let phone_rows: i64 = e
            .db
            .query_row(
                "SELECT COUNT(*) FROM ride_sources WHERE kind = 'phone' AND activity_id = 'local-recording-r1'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(phone_rows, 1);

        let unkeyed = entry("r2", 2_000, "pending");
        e.insert_recording(&unkeyed).unwrap();
        assert!(
            !ride_sources::holds(&e.db, crate::persistence::SourceKind::Phone, "", "r2").unwrap()
        );
    }

    /// Scenario: a ride's upload landed while its save had written no engine
    /// row, and launch writes the row and attaches its key afterwards.
    /// Expected behaviour: attaching the key writes the server's id onto the
    /// row and settles the ride's reconcile in the same call, so no interrupted
    /// second call can leave a keyed row the next sync stores a second time.
    #[test]
    fn attaching_a_key_to_a_landed_ride_reconciles_its_row() {
        let (_dir, mut e) = engine();
        e.db.execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
             VALUES ('local-r1', 'Ride', 0, 0, 0, 0)",
            [],
        )
        .unwrap();
        let landed = entry("r1", 1_000, "uploaded").landed("i42", false);
        e.insert_recording(&landed).unwrap();

        e.set_recording_engine_activity("r1", "local-r1").unwrap();

        let row = e.get_recording("r1").unwrap().unwrap();
        assert_eq!(row.engine_activity_id.as_deref(), Some("local-r1"));
        assert!(row.linked());
        assert_eq!(e.intervals_id("local-r1").as_deref(), Some("i42"));

        // A second attach finds it settled and changes nothing.
        e.set_recording_engine_activity("r1", "local-r1").unwrap();
        assert!(e.get_recording("r1").unwrap().unwrap().linked());
        assert_eq!(e.intervals_id("local-r1").as_deref(), Some("i42"));
    }

    /// Scenario: the review save attaches the key of a ride that has not
    /// uploaded yet.
    /// Expected behaviour: there is no server id to write, so the row keeps
    /// none and the ride still owes its reconcile.
    #[test]
    fn attaching_a_key_to_an_unsent_ride_leaves_its_reconcile_owed() {
        let (_dir, mut e) = engine();
        e.db.execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
             VALUES ('local-r1', 'Ride', 0, 0, 0, 0)",
            [],
        )
        .unwrap();
        e.insert_recording(&entry("r1", 1_000, "pending")).unwrap();

        e.set_recording_engine_activity("r1", "local-r1").unwrap();

        let row = e.get_recording("r1").unwrap().unwrap();
        assert_eq!(row.engine_activity_id.as_deref(), Some("local-r1"));
        assert!(!row.linked());
        assert_eq!(e.intervals_id("local-r1"), None);
    }

    fn activity_ids(e: &PersistentEngine) -> Vec<String> {
        let mut stmt =
            e.db.prepare(
                "SELECT id FROM activities UNION SELECT activity_id FROM activity_bodies ORDER BY 1",
            )
            .unwrap();
        stmt.query_map([], |r| r.get(0))
            .unwrap()
            .map(Result::unwrap)
            .collect()
    }

    /// The page write the sync makes for one listed activity.
    fn sync_lists(e: &mut PersistentEngine, server_id: &str) {
        let local = e
            .local_ids_for_intervals_ids(&[server_id.to_string()])
            .unwrap();
        let key = local.get(server_id).cloned().unwrap_or(server_id.into());
        sync_lists_under(e, &key, server_id);
    }

    /// The page write with the key the sync chose before the write ran.
    fn sync_lists_under(e: &mut PersistentEngine, key: &str, server_id: &str) {
        let key = key.to_string();
        let metrics = crate::net::intervals::metrics_from_body(
            &format!(r#"{{"id":"{key}","start_date_local":"2026-01-02T08:00:00","type":"Walk"}}"#),
            1_767_340_800,
            &key,
        )
        .unwrap();
        e.store_synced_activity_bodies(
            "i1",
            &[(
                key.clone(),
                1_767_340_800,
                format!(
                    r#"{{"id":"{key}","start_date_local":"2026-01-02T08:00:00","type":"Walk"}}"#
                ),
            )],
            &[server_id.to_string()],
            vec![metrics],
        )
        .unwrap();
    }

    fn track() -> Vec<crate::GpsPoint> {
        (0..3)
            .map(|i| crate::GpsPoint {
                latitude: 46.0 + f64::from(i) * 0.001,
                longitude: 7.0,
                elevation: None,
            })
            .collect()
    }

    fn provisional_body(id: &str) -> crate::FfiActivityBody {
        crate::FfiActivityBody {
            activity_id: id.into(),
            date: 1_767_340_800.0,
            raw: format!(
                r#"{{"id":"{id}","start_date_local":"2026-01-02T08:00:00","type":"Walk","distance":738.0,"moving_time":578}}"#
            ),
        }
    }

    /// Scenario: a walk is saved, its upload lands, and the sync lists the
    /// server's copy and stores its track before the provisional row has
    /// taken the server id.
    /// Expected behaviour: the track lands on the row that claimed the server
    /// id, and the library holds the ride once, under that key.
    #[test]
    fn a_ride_the_sync_stored_before_the_id_arrived_is_held_once() {
        let (_dir, mut e) = engine();
        let landed = entry("r1", 1_000, "uploaded").landed("i42", false);
        e.insert_recording(&landed).unwrap();
        e.save_provisional_activity("local-r1", track(), &provisional_body("local-r1"))
            .unwrap();
        sync_lists(&mut e, "i42");
        e.add_activity("i42".into(), track(), "Walk".into())
            .unwrap();

        e.set_recording_engine_activity("r1", "local-r1").unwrap();

        assert_eq!(activity_ids(&e), vec!["local-r1".to_string()]);
        assert!(e.get_recording("r1").unwrap().unwrap().linked());
    }

    /// Scenario: the sync claimed a saved walk for a server id, then a batch
    /// arrives keyed by that server id.
    /// Expected behaviour: the batch succeeds and the server id stays on one row.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_batch_keyed_by_a_claimed_server_id_stores_on_the_claimant() {
        let (_dir, mut e) = engine();
        let landed = entry("r1", 1_000, "uploaded").landed("i42", false);
        e.insert_recording(&landed).unwrap();
        e.save_provisional_activity("local-r1", track(), &provisional_body("local-r1"))
            .unwrap();
        sync_lists(&mut e, "i42");

        e.add_activities_batch(vec![("i42".into(), track(), "Walk".into())])
            .unwrap();

        let holders: i64 =
            e.db.query_row(
                "SELECT COUNT(*) FROM ride_sources WHERE kind = 'intervals' AND upstream_ref = 'i42'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(holders, 1);
        assert_eq!(e.intervals_id("local-r1").as_deref(), Some("i42"));
    }

    /// Scenario: the same walk, the id reaches the row first and the sync
    /// lists the server's copy afterwards.
    /// Expected behaviour: the listed ride lands on the provisional row.
    #[test]
    fn a_ride_the_sync_lists_after_the_id_arrived_is_held_once() {
        let (_dir, mut e) = engine();
        let landed = entry("r1", 1_000, "uploaded").landed("i42", false);
        e.insert_recording(&landed).unwrap();
        e.save_provisional_activity("local-r1", track(), &provisional_body("local-r1"))
            .unwrap();
        e.set_recording_engine_activity("r1", "local-r1").unwrap();

        sync_lists(&mut e, "i42");

        assert_eq!(activity_ids(&e), vec!["local-r1".to_string()]);
    }

    /// Scenario: the walk has no track, and the sync lists the server's copy
    /// before the id reaches the row.
    /// Expected behaviour: the library holds the ride once.
    #[test]
    fn a_trackless_ride_the_sync_stored_first_is_held_once() {
        let (_dir, mut e) = engine();
        let landed = entry("r1", 1_000, "uploaded").landed("i42", false);
        e.insert_recording(&landed).unwrap();
        e.save_provisional_activity("local-r1", Vec::new(), &provisional_body("local-r1"))
            .unwrap();
        sync_lists(&mut e, "i42");

        e.set_recording_engine_activity("r1", "local-r1").unwrap();

        assert_eq!(activity_ids(&e).len(), 1, "{:?}", activity_ids(&e));
    }

    /// Scenario: the sync reads which stored row claims the listed id, the
    /// upload's id then reaches the provisional row, and only then does the
    /// page write land, still keyed by the server's id.
    /// Expected behaviour: the page is stored on the claiming row, the ride is
    /// held once, and a later track under the server's id is not refused.
    #[test]
    fn a_page_keyed_before_the_claim_lands_on_the_claiming_row() {
        let (_dir, mut e) = engine();
        e.save_provisional_activity("local-r1", track(), &provisional_body("local-r1"))
            .unwrap();
        assert!(e.record_upload("local-r1", "i42").unwrap());

        sync_lists_under(&mut e, "i42", "i42");

        assert_eq!(activity_ids(&e), vec!["local-r1".to_string()]);
        assert!(e.activity_metrics.contains_key("local-r1"));
        assert!(!e.activity_metrics.contains_key("i42"));
    }

    /// Scenario: a library already holds the server-keyed copy beside the row
    /// that claims the id, as that race left it.
    /// Expected behaviour: the next page write removes the copy.
    #[test]
    fn a_server_keyed_copy_beside_the_claiming_row_is_removed_by_the_next_page() {
        let (_dir, mut e) = engine();
        e.save_provisional_activity("local-r1", track(), &provisional_body("local-r1"))
            .unwrap();
        assert!(e.record_upload("local-r1", "i42").unwrap());
        // The state the race left: a body and metrics under the server's key.
        e.db.execute(
            "INSERT INTO activity_bodies (activity_id, date, raw, updated_at) VALUES ('i42', 1767340800, '{}', 0)",
            [],
        )
        .unwrap();
        assert_eq!(activity_ids(&e).len(), 2);

        sync_lists_under(&mut e, "local-r1", "i42");

        assert_eq!(activity_ids(&e), vec!["local-r1".to_string()]);
    }

    fn stamped(id: &str, created_at: i64, athlete: Option<&str>) -> FfiRecordingEntry {
        let mut row = entry(id, created_at, "pending");
        row.athlete_id = athlete.map(str::to_string);
        row
    }

    fn library_of_two_athletes() -> (TempDir, PersistentEngine) {
        let (dir, e) = engine();
        e.insert_recording(&stamped("a1", 3_000, Some("iA")))
            .unwrap();
        e.insert_recording(&stamped("b1", 2_000, Some("iB")))
            .unwrap();
        e.insert_recording(&stamped("u1", 1_000, None)).unwrap();
        (dir, e)
    }

    /// Scenario: rows queued to `iA`, to `iB` and to no account, whichever
    /// account is connected.
    /// Expected behaviour: the list, the single read and the pending count all
    /// take every row.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_library_reads_every_row_whatever_account_it_names() {
        let (_dir, e) = library_of_two_athletes();
        let ids = |rows: Vec<FfiRecordingEntry>| rows.into_iter().map(|r| r.id).collect::<Vec<_>>();

        assert_eq!(ids(pooled::list(&e.db).unwrap()), vec!["a1", "b1", "u1"]);
        for id in ["a1", "b1", "u1"] {
            assert!(pooled::recording(&e.db, id).unwrap().is_some());
        }
        assert_eq!(pooled::unuploaded_count(&e.db).unwrap(), 3);
        assert_eq!(e.unuploaded_recording_count().unwrap(), 3);
    }

    /// Scenario: the library holds rows for two accounts and one with none.
    /// Expected behaviour: a delete removes any of them and returns its row;
    /// an id with no row answers nothing.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn delete_recording_removes_a_row_whatever_account_it_names() {
        let (_dir, e) = library_of_two_athletes();

        for id in ["a1", "b1", "u1"] {
            assert_eq!(
                e.delete_recording(id).unwrap().map(|r| r.id),
                Some(id.to_string())
            );
            assert!(e.get_recording(id).unwrap().is_none());
        }
        assert!(e.delete_recording("missing").unwrap().is_none());
    }

    fn engine() -> (TempDir, PersistentEngine) {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("routes.db");
        let engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
        (dir, engine)
    }

    fn uploaded_recording(e: &mut PersistentEngine) {
        e.db.execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
             VALUES ('local-r1', 'Ride', 0, 0, 0, 0)",
            [],
        )
        .unwrap();
        super::ride_sources::link_intervals(&e.db, "local-r1", "i-old", 0).unwrap();
        let mut row = entry("r1", 1_000, "uploaded").landed("i-old", true);
        row.engine_activity_id = Some("local-r1".into());
        e.insert_recording(&row).unwrap();
    }

    #[test]
    fn rejected_upload_reuses_the_provisional_row_on_manual_retry() {
        let (_dir, mut e) = engine();
        uploaded_recording(&mut e);
        apply(
            &e,
            "r1",
            rejected("intervals.icu no longer has the activity"),
            2_000,
        );
        let row = e.get_recording("r1").unwrap().unwrap();
        assert_eq!(row.upload_status, "failed");
        assert_eq!(row.intervals_ref(), None);
        assert!(!row.linked());
        assert_eq!(row.fit_path, "/recordings/r1.fit");
        assert_eq!(row.engine_activity_id.as_deref(), Some("local-r1"));
        assert!(row.last_error.unwrap().contains("intervals.icu"));
        assert!(e.next_pending_recording(1_000_000).unwrap().is_none());
        assert_eq!(e.intervals_id("local-r1"), None);
        refuse(&e, "r1", rejected("still missing"), 3_000);
        assert!(e.record_upload("local-r1", "i-new").unwrap());
        assert_eq!(
            e.activity_id_for_intervals_id("i-new").as_deref(),
            Some("local-r1")
        );
        assert_eq!(e.activity_id_for_intervals_id("i-old"), None);
    }

    #[test]
    fn rejected_upload_rolls_back_the_activity_link_when_recording_write_fails() {
        let (_dir, mut e) = engine();
        uploaded_recording(&mut e);
        e.db.execute_batch("CREATE TRIGGER fail_rejection BEFORE UPDATE ON ride_uploads BEGIN SELECT RAISE(ABORT, 'injected failure'); END;").unwrap();
        assert!(
            e.transition_recording("r1", &rejected("missing"), 2_000)
                .is_err()
        );
        assert_eq!(e.intervals_id("local-r1").as_deref(), Some("i-old"));
        assert_eq!(
            e.get_recording("r1").unwrap().unwrap().upload_status,
            "uploaded"
        );
    }

    #[test]
    fn rejected_upload_preserves_another_remote_link_and_handles_missing_rows() {
        let (_dir, mut e) = engine();
        uploaded_recording(&mut e);
        e.db.execute(
            "UPDATE ride_sources SET upstream_ref = 'i-other' WHERE kind = 'intervals'",
            [],
        )
        .unwrap();
        apply(&e, "r1", rejected("missing"), 2_000);
        assert_eq!(e.intervals_id("local-r1").as_deref(), Some("i-other"));
        assert_eq!(
            refuse(&e, "absent", rejected("missing"), 2_000).refusal,
            Some(UploadRefusal::NoRecording)
        );
        e.insert_recording(&entry("manual", 1_000, "pending"))
            .unwrap();
        apply(&e, "manual", rejected("invalid"), 2_000);
        assert_eq!(
            e.get_recording("manual").unwrap().unwrap().upload_status,
            "failed"
        );
    }

    #[test]
    fn a_recording_round_trips_every_field() {
        let (_dir, e) = engine();
        let mut row = entry("r1", 1_000, "pending");
        row.streams_path = Some("/recordings/r1.streams.json".to_string());
        row.paired_event_id = Some(42.0);
        row.engine_activity_id = Some("local-r1".to_string());
        assert!(e.insert_recording(&row).unwrap());

        let read = e.get_recording("r1").unwrap().unwrap();
        assert_eq!(
            read.streams_path.as_deref(),
            Some("/recordings/r1.streams.json")
        );
        assert_eq!(read.paired_event_id, Some(42.0));
        assert_eq!(read.engine_activity_id.as_deref(), Some("local-r1"));
        assert_eq!(read.distance_meters, 20_000.0);
    }

    /// Scenario: the athlete drags the effort slider to 8 and types "legs
    /// heavy", saves with no signal, and the ride waits in the queue across a
    /// relaunch.
    ///
    /// Expected behaviour: both are on the row the upload reads, and the
    /// effort is owed to intervals.icu until it is marked sent, which only
    /// the row it belongs to records.
    #[test]
    fn the_review_notes_and_effort_wait_on_the_row_until_sent() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("routes.db");
        {
            let e = PersistentEngine::new(path.to_str().unwrap()).unwrap();
            let mut row = entry("r1", 1_000, "pending");
            row.notes = Some("legs heavy".to_string());
            row.rpe = Some(8);
            e.insert_recording(&row).unwrap();
            e.insert_recording(&entry("r2", 2_000, "pending")).unwrap();
        }

        let e = PersistentEngine::new(path.to_str().unwrap()).unwrap();
        let read = e.get_recording("r1").unwrap().unwrap();
        assert_eq!(read.notes.as_deref(), Some("legs heavy"));
        assert_eq!(read.rpe, Some(8));
        assert!(
            !read.effort_sent(),
            "the effort has not reached intervals.icu"
        );
        let untouched = e.get_recording("r2").unwrap().unwrap();
        assert_eq!(untouched.notes, None);
        assert_eq!(untouched.rpe, None);

        e.set_recording_rpe_sent("r1").unwrap();
        assert!(e.get_recording("r1").unwrap().unwrap().effort_sent());
        assert!(!e.get_recording("r2").unwrap().unwrap().effort_sent());
    }

    #[test]
    fn a_second_insert_of_the_same_id_leaves_the_first_alone() {
        let (_dir, e) = engine();
        assert!(e.insert_recording(&entry("r1", 1_000, "pending")).unwrap());
        let mut later = entry("r1", 2_000, "uploaded");
        later.name = "clobbered".to_string();
        assert!(!e.insert_recording(&later).unwrap());

        let read = e.get_recording("r1").unwrap().unwrap();
        assert_eq!(read.upload_status, "pending");
        assert_eq!(read.name, "Ride r1");
    }

    #[test]
    fn the_library_lists_newest_first() {
        let (_dir, e) = engine();
        e.insert_recording(&entry("old", 1_000, "pending")).unwrap();
        e.insert_recording(&entry("new", 3_000, "pending")).unwrap();
        e.insert_recording(&entry("mid", 2_000, "pending")).unwrap();

        let ids: Vec<String> = e
            .list_recordings()
            .unwrap()
            .into_iter()
            .map(|r| r.id)
            .collect();
        assert_eq!(ids, vec!["new", "mid", "old"]);
    }

    #[test]
    fn the_next_due_time_is_the_earliest_backoff_among_pending_rides() {
        let (_dir, e) = engine();
        assert_eq!(pooled::next_due_at(&e.db).unwrap(), None, "empty queue");

        e.insert_recording(&entry("held", 1_000, "uploaded"))
            .unwrap();
        assert_eq!(pooled::next_due_at(&e.db).unwrap(), None, "nothing pending");

        e.insert_recording(&entry("a", 1_000, "pending")).unwrap();
        apply(&e, "a", UploadTransition::Begin, 0);
        apply(&e, "a", failed("network"), 100_000);
        assert_eq!(
            pooled::next_due_at(&e.db).unwrap(),
            Some(100_000 + BACKOFF_BASE_MS * 2)
        );

        e.insert_recording(&entry("fresh", 2_000, "pending"))
            .unwrap();
        assert!(
            pooled::next_due_at(&e.db).unwrap().unwrap() <= 0,
            "a ride never tried is due now"
        );
    }

    #[test]
    fn retries_park_the_entry_as_failed_on_the_last_one() {
        let (_dir, e) = engine();
        e.insert_recording(&entry("r1", 1_000, "pending")).unwrap();

        for attempt in 1..MAX_AUTO_RETRIES {
            apply(&e, "r1", UploadTransition::Begin, 0);
            let count = apply(&e, "r1", failed("network"), 10_000).retry_count;
            assert_eq!(count, attempt);
            assert_eq!(
                e.get_recording("r1").unwrap().unwrap().upload_status,
                "pending"
            );
        }

        apply(&e, "r1", UploadTransition::Begin, 0);
        let count = apply(&e, "r1", failed("network"), 10_000).retry_count;
        assert_eq!(count, MAX_AUTO_RETRIES);
        let read = e.get_recording("r1").unwrap().unwrap();
        assert_eq!(read.upload_status, "failed");
        assert_eq!(read.last_error.as_deref(), Some("network"));
    }

    #[test]
    fn the_backoff_holds_a_failed_entry_back_and_then_releases_it() {
        let (_dir, e) = engine();
        e.insert_recording(&entry("r1", 1_000, "pending")).unwrap();
        assert!(e.next_pending_recording(0).unwrap().is_some());

        apply(&e, "r1", UploadTransition::Begin, 0);
        apply(&e, "r1", failed("network"), 100_000);
        assert!(
            e.next_pending_recording(100_000 + BACKOFF_BASE_MS - 1)
                .unwrap()
                .is_none(),
            "an entry that just failed is not due again immediately"
        );
        assert!(
            e.next_pending_recording(100_000 + BACKOFF_BASE_MS * 2)
                .unwrap()
                .is_some(),
            "the backoff after one failure is two base intervals"
        );
    }

    #[test]
    fn only_pending_entries_are_ever_picked_up() {
        let (_dir, e) = engine();
        e.insert_recording(&entry("local", 1_000, "localOnly"))
            .unwrap();
        e.insert_recording(&entry("blocked", 2_000, "permissionBlocked"))
            .unwrap();
        e.insert_recording(&entry("done", 3_000, "uploaded"))
            .unwrap();

        assert!(e.next_pending_recording(9_999_999).unwrap().is_none());
    }

    #[test]
    fn the_queue_drains_oldest_first() {
        let (_dir, e) = engine();
        e.insert_recording(&entry("new", 3_000, "pending")).unwrap();
        e.insert_recording(&entry("old", 1_000, "pending")).unwrap();

        assert_eq!(e.next_pending_recording(9_999).unwrap().unwrap().id, "old");
    }

    #[test]
    fn an_upgrade_releases_the_blocked_and_leaves_the_rest_alone() {
        let (_dir, e) = engine();
        e.insert_recording(&entry("blocked", 1_000, "permissionBlocked"))
            .unwrap();
        e.insert_recording(&entry("pending", 2_000, "pending"))
            .unwrap();
        e.insert_recording(&entry("done", 3_000, "uploaded"))
            .unwrap();

        assert_eq!(e.clear_recording_permission_blocked("i296629").unwrap(), 1);
        assert_eq!(
            e.get_recording("blocked").unwrap().unwrap().upload_status,
            "pending"
        );
        assert_eq!(
            e.get_recording("done").unwrap().unwrap().upload_status,
            "uploaded"
        );
    }

    /// Scenario: a credential dies while the queue drains. The ride is not the
    /// athlete's mistake and re-sending it against a dead credential cannot
    /// help, so it waits rather than being spent or parked.
    #[test]
    fn a_rejected_credential_leaves_the_ride_waiting_with_its_attempts_intact() {
        let (_dir, e) = engine();
        let mut held = entry("held", 1_000, "uploading");
        held.retry_count = 3;
        held.last_attempt_at = Some(900.0);
        e.insert_recording(&held).unwrap();

        apply(&e, "held", held_for_auth("unauthorized"), 0);

        let row = e.get_recording("held").unwrap().unwrap();
        assert_eq!(row.upload_status, "pending");
        assert_eq!(row.retry_count, 3, "a 401 is not an attempt the ride spent");
        assert_eq!(row.last_attempt_at, Some(900.0));
        assert_eq!(row.last_error.as_deref(), Some("unauthorized"));
    }

    /// Scenario: the athlete records a ride, then the phone spends a week with
    /// no usable network. Every cold launch tries the upload and the transport
    /// fails before the server is ever reached.
    ///
    /// Expected behaviour: the ride stays in the queue however many times the
    /// transport fails. A failure that never reached intervals.icu says nothing
    /// about the ride, so it must not spend one of the five attempts that park
    /// it as `failed`.
    #[test]
    fn an_unreachable_network_never_parks_the_ride() {
        let (_dir, e) = engine();
        e.insert_recording(&entry("ride", 1_000, "pending"))
            .unwrap();

        for i in 0..(MAX_AUTO_RETRIES + 3) {
            let now = 100_000 + i as i64 * BACKOFF_BASE_MS * 64;
            apply(&e, "ride", UploadTransition::Begin, 0);
            apply(&e, "ride", held_for_network("Network request failed"), now);

            let row = e.get_recording("ride").unwrap().unwrap();
            assert_eq!(
                row.upload_status,
                "pending",
                "transport failure {} parked the ride",
                i + 1
            );
            assert_eq!(
                row.retry_count,
                0,
                "transport failure {} spent an attempt",
                i + 1
            );
            assert_eq!(row.last_attempt_at, Some(now as f64));
        }

        assert_eq!(
            e.get_recording("ride")
                .unwrap()
                .unwrap()
                .last_error
                .as_deref(),
            Some("Network request failed")
        );
    }

    /// The stamp is what stops a hot loop: an entry held for the network is
    /// eligible again on the ordinary backoff, not immediately.
    #[test]
    fn a_network_held_ride_waits_out_its_backoff_before_the_next_attempt() {
        let (_dir, e) = engine();
        e.insert_recording(&entry("ride", 1_000, "uploading"))
            .unwrap();

        apply(&e, "ride", held_for_network("offline"), 100_000);

        assert!(
            e.next_pending_recording(100_000 + BACKOFF_BASE_MS - 1)
                .unwrap()
                .is_none(),
            "a ride held for the network retried before its backoff elapsed"
        );
        assert!(
            e.next_pending_recording(100_000 + BACKOFF_BASE_MS)
                .unwrap()
                .is_some(),
            "a ride held for the network never became eligible again"
        );
    }

    /// Scenario: the phone is signed out by a 401 and someone else signs in.
    /// Every held ride is still on the device and none of them is theirs.
    ///
    /// Expected behaviour: what the signing-in athlete recorded keeps its place
    /// in the queue, and everything else stops auto-uploading. An unstamped row
    /// predates the column and is nobody's, so it is held too.
    #[test]
    fn signing_in_holds_every_ride_that_is_not_the_signing_athletes() {
        let (_dir, e) = engine();
        let mine = entry("mine", 1_000, "pending");
        let mut theirs = entry("theirs", 2_000, "pending");
        theirs.athlete_id = Some("i111111".to_string());
        let mut unstamped = entry("unstamped", 3_000, "pending");
        unstamped.athlete_id = None;
        let mut uploaded = entry("uploaded", 4_000, "uploaded");
        uploaded.athlete_id = Some("i111111".to_string());
        for row in [&mine, &theirs, &unstamped, &uploaded] {
            e.insert_recording(row).unwrap();
        }

        assert_eq!(e.hold_recordings_of_other_athletes("i296629").unwrap(), 2);

        assert_eq!(
            e.get_recording("mine").unwrap().unwrap().upload_status,
            "pending"
        );
        assert_eq!(
            e.get_recording("theirs").unwrap().unwrap().upload_status,
            "localOnly"
        );
        assert_eq!(
            e.get_recording("unstamped").unwrap().unwrap().upload_status,
            "localOnly"
        );
        assert_eq!(
            e.get_recording("uploaded").unwrap().unwrap().upload_status,
            "uploaded",
            "a landed upload is nobody's to demote"
        );
    }

    /// Scenario: athlete A's ride was refused for scope and sits
    /// permission-blocked. A session expiry signs A out, B signs in and grants
    /// write scope.
    ///
    /// Expected behaviour: the hold at B's sign-in takes A's blocked ride and
    /// an unstamped one, and B's upgrade requeues only B's own.
    #[test]
    fn a_scope_upgrade_requeues_only_the_signed_in_athletes_blocked_rides() {
        let (_dir, e) = engine();
        let mut theirs = entry("theirs", 1_000, "permissionBlocked");
        theirs.athlete_id = Some("iA".to_string());
        let mut unstamped = entry("unstamped", 2_000, "permissionBlocked");
        unstamped.athlete_id = None;
        let mut mine = entry("mine", 3_000, "permissionBlocked");
        mine.athlete_id = Some("iB".to_string());
        for row in [&theirs, &unstamped, &mine] {
            e.insert_recording(row).unwrap();
        }

        assert_eq!(e.hold_recordings_of_other_athletes("iB").unwrap(), 2);
        assert_eq!(e.clear_recording_permission_blocked("iB").unwrap(), 1);

        let next = e.next_pending_recording(9_999_999).unwrap().unwrap();
        assert_eq!(next.id, "mine");
        for id in ["theirs", "unstamped"] {
            assert_eq!(
                e.get_recording(id).unwrap().unwrap().upload_status,
                "localOnly",
                "{id} left the hold"
            );
        }
    }

    /// The hold is not the only thing that can leave a blocked row behind: one
    /// written while nobody was signed in is never met by it. The clear still
    /// takes only the athlete it names.
    #[test]
    fn a_scope_upgrade_leaves_another_athletes_blocked_ride_alone_without_a_hold() {
        let (_dir, e) = engine();
        let mut theirs = entry("theirs", 1_000, "permissionBlocked");
        theirs.athlete_id = Some("iA".to_string());
        let mut unstamped = entry("unstamped", 2_000, "permissionBlocked");
        unstamped.athlete_id = None;
        e.insert_recording(&theirs).unwrap();
        e.insert_recording(&unstamped).unwrap();

        assert_eq!(e.clear_recording_permission_blocked("iB").unwrap(), 0);
        assert!(e.next_pending_recording(9_999_999).unwrap().is_none());
    }

    /// Scenario: A's ride is uploading on a slow link when B signs in, and the
    /// hold takes it. A's request then comes back with an outcome.
    ///
    /// Expected behaviour: no failure or hold outcome puts the held ride back
    /// in the queue, where B's credentials would send it.
    #[test]
    fn a_late_outcome_does_not_undo_a_hold() {
        let outcomes = [
            ("failed", failed("500")),
            ("network", held_for_network("offline")),
            ("auth", held_for_auth("401")),
            (
                "blocked",
                UploadTransition::PermissionBlocked { install: ATTEMPT },
            ),
        ];
        for (name, outcome) in outcomes {
            let (_dir, e) = engine();
            let mut ride = entry("ride", 1_000, "pending");
            ride.athlete_id = Some("iA".to_string());
            e.insert_recording(&ride).unwrap();
            apply(&e, "ride", UploadTransition::Begin, 0);
            e.hold_recordings_of_other_athletes("iB").unwrap();

            let answer = refuse(&e, "ride", outcome, 5_000);
            assert_eq!(answer.refusal, Some(UploadRefusal::IllegalTransition));

            assert_eq!(
                e.get_recording("ride").unwrap().unwrap().upload_status,
                "localOnly",
                "the {name} outcome undid the hold"
            );
            assert!(e.next_pending_recording(9_999_999).unwrap().is_none());
        }
    }

    /// A landed upload is a fact about the server, and dropping it would have
    /// a manual retry post the same ride twice.
    #[test]
    fn a_late_success_is_still_recorded_over_a_hold() {
        let (_dir, e) = engine();
        let mut ride = entry("ride", 1_000, "pending");
        ride.athlete_id = Some("iA".to_string());
        e.insert_recording(&ride).unwrap();
        apply(&e, "ride", UploadTransition::Begin, 0);
        e.hold_recordings_of_other_athletes("iB").unwrap();

        apply(&e, "ride", landed("i9"), 0);
        let row = e.get_recording("ride").unwrap().unwrap();
        assert_eq!(row.upload_status, "uploaded");
        assert_eq!(row.intervals_ref(), Some("i9"));
    }

    #[test]
    fn signing_in_again_as_the_same_athlete_changes_nothing() {
        let (_dir, e) = engine();
        e.insert_recording(&entry("mine", 1_000, "pending"))
            .unwrap();

        assert_eq!(e.hold_recordings_of_other_athletes("i296629").unwrap(), 0);
        assert_eq!(
            e.get_recording("mine").unwrap().unwrap().upload_status,
            "pending"
        );
    }

    #[test]
    fn a_delete_hands_back_the_row_so_its_files_can_go_too() {
        let (_dir, e) = engine();
        let mut row = entry("r1", 1_000, "pending");
        row.streams_path = Some("/recordings/r1.streams.json".to_string());
        e.insert_recording(&row).unwrap();

        let deleted = e.delete_recording("r1").unwrap().unwrap();
        assert_eq!(deleted.fit_path, "/recordings/r1.fit");
        assert_eq!(
            deleted.streams_path.as_deref(),
            Some("/recordings/r1.streams.json")
        );
        assert!(e.get_recording("r1").unwrap().is_none());
        assert!(e.delete_recording("r1").unwrap().is_none());
    }

    #[test]
    fn the_counts_answer_what_the_badges_ask() {
        let (_dir, e) = engine();
        e.insert_recording(&entry("a", 1_000, "pending")).unwrap();
        e.insert_recording(&entry("b", 2_000, "permissionBlocked"))
            .unwrap();
        e.insert_recording(&entry("c", 3_000, "uploaded")).unwrap();

        assert_eq!(e.unuploaded_recording_count().unwrap(), 2);
    }

    #[test]
    fn a_requeue_clears_the_retry_state_the_failure_left() {
        let (_dir, e) = engine();
        e.insert_recording(&entry("r1", 1_000, "pending")).unwrap();
        apply(&e, "r1", UploadTransition::Begin, 0);
        apply(&e, "r1", failed("network"), 100_000);

        e.transition_recording("r1", &UploadTransition::Requeue, 0)
            .unwrap();
        let read = e.get_recording("r1").unwrap().unwrap();
        assert_eq!(read.upload_status, "pending");
        assert_eq!(read.retry_count, 0);
        assert_eq!(read.last_attempt_at, None);
        assert_eq!(read.last_error, None);
    }

    #[test]
    fn a_successful_upload_clears_the_error_the_last_attempt_left() {
        let (_dir, e) = engine();
        e.insert_recording(&entry("r1", 1_000, "pending")).unwrap();
        apply(&e, "r1", UploadTransition::Begin, 0);
        apply(&e, "r1", failed("network"), 100_000);

        apply(&e, "r1", landed("i12345"), 0);
        let read = e.get_recording("r1").unwrap().unwrap();
        assert_eq!(read.upload_status, "uploaded");
        assert_eq!(read.intervals_ref(), Some("i12345"));
        assert_eq!(read.last_error, None);
    }

    /// Scenario: the app is killed while a ride is uploading. The row is left
    /// at `uploading`, which hides the manual retry and is skipped by the
    /// automatic one, so the ride is stuck with no way out.
    #[test]
    fn a_launch_releases_a_ride_the_last_one_was_still_uploading() {
        let (_dir, e) = engine();
        e.insert_recording(&entry("r1", 1_000, "pending")).unwrap();
        apply(&e, "r1", UploadTransition::Begin, 0);

        assert_eq!(e.release_stranded_uploads(200_000).unwrap(), 1);
        let read = e.get_recording("r1").unwrap().unwrap();
        assert_eq!(read.upload_status, "pending");
        assert_eq!(read.retry_count, 1);
        assert_eq!(read.last_attempt_at, Some(200_000.0));
    }

    /// A kill that keeps happening has to stop costing attempts forever, so it
    /// is counted the same as any other attempt that did not report back.
    #[test]
    fn a_ride_killed_on_every_launch_parks_for_a_manual_retry() {
        let (_dir, e) = engine();
        e.insert_recording(&entry("r1", 1_000, "pending")).unwrap();

        for launch in 0..MAX_AUTO_RETRIES {
            apply(&e, "r1", UploadTransition::Begin, 0);
            e.release_stranded_uploads(200_000 + launch as i64).unwrap();
        }

        let read = e.get_recording("r1").unwrap().unwrap();
        assert_eq!(read.upload_status, "failed");
        assert_eq!(read.retry_count, MAX_AUTO_RETRIES);
    }

    #[test]
    fn a_launch_leaves_every_other_status_alone() {
        let (_dir, e) = engine();
        e.insert_recording(&entry("a", 1_000, "pending")).unwrap();
        e.insert_recording(&entry("b", 2_000, "uploaded")).unwrap();
        e.insert_recording(&entry("c", 3_000, "localOnly")).unwrap();
        e.insert_recording(&entry("d", 4_000, "permissionBlocked"))
            .unwrap();

        assert_eq!(e.release_stranded_uploads(200_000).unwrap(), 0);
        for (id, status) in [
            ("a", "pending"),
            ("b", "uploaded"),
            ("c", "localOnly"),
            ("d", "permissionBlocked"),
        ] {
            assert_eq!(e.get_recording(id).unwrap().unwrap().upload_status, status);
        }
    }

    /// The sweep runs at construction, so a database opened after a kill comes
    /// up with nothing stranded.
    #[test]
    fn opening_the_database_releases_what_the_last_launch_stranded() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("routes.db");
        {
            let e = PersistentEngine::new(path.to_str().unwrap()).unwrap();
            e.insert_recording(&entry("r1", 1_000, "pending")).unwrap();
            apply(&e, "r1", UploadTransition::Begin, 0);
        }

        let e = PersistentEngine::new(path.to_str().unwrap()).unwrap();
        assert_eq!(
            e.get_recording("r1").unwrap().unwrap().upload_status,
            "pending"
        );
    }

    /// The install an outcome hands back. The engine call site checks it, so
    /// at this level any value stands for the attempt's own.
    const ATTEMPT: f64 = 1.0;

    fn status_of(e: &PersistentEngine, id: &str) -> String {
        e.get_recording(id).unwrap().unwrap().upload_status
    }

    /// Apply a transition the test expects the table to allow.
    fn apply(
        e: &PersistentEngine,
        id: &str,
        transition: UploadTransition,
        now: i64,
    ) -> FfiUploadTransitionAnswer {
        let answer = e.transition_recording(id, &transition, now).unwrap();
        assert!(
            answer.applied,
            "{transition:?} on {id} was refused: {:?} from {:?}",
            answer.refusal, answer.found
        );
        answer
    }

    /// Apply a transition the test expects the table to refuse.
    fn refuse(
        e: &PersistentEngine,
        id: &str,
        transition: UploadTransition,
        now: i64,
    ) -> FfiUploadTransitionAnswer {
        let answer = e.transition_recording(id, &transition, now).unwrap();
        assert!(!answer.applied, "{transition:?} on {id} was applied");
        answer
    }

    fn failed(error: &str) -> UploadTransition {
        UploadTransition::Failed {
            install: ATTEMPT,
            error: error.to_string(),
        }
    }

    fn rejected(error: &str) -> UploadTransition {
        UploadTransition::Rejected {
            install: ATTEMPT,
            error: error.to_string(),
        }
    }

    fn held_for_network(error: &str) -> UploadTransition {
        UploadTransition::HeldForNetwork {
            install: ATTEMPT,
            error: error.to_string(),
        }
    }

    fn held_for_auth(error: &str) -> UploadTransition {
        UploadTransition::HeldForAuth {
            install: ATTEMPT,
            error: error.to_string(),
        }
    }

    fn landed(intervals_activity_id: &str) -> UploadTransition {
        UploadTransition::Uploaded {
            install: ATTEMPT,
            upstream_ref: Some(intervals_activity_id.to_string()),
        }
    }

    #[test]
    fn a_begun_upload_that_lands_keeps_the_server_id() {
        let (_dir, e) = engine();
        e.insert_recording(&entry("r1", 1_000, "pending")).unwrap();

        let begun = e
            .transition_recording("r1", &UploadTransition::Begin, 2_000)
            .unwrap();
        assert!(begun.applied);
        assert_eq!(begun.found.as_deref(), Some("pending"));
        assert_eq!(begun.status.as_deref(), Some("uploading"));

        let landed = e
            .transition_recording(
                "r1",
                &UploadTransition::Uploaded {
                    install: ATTEMPT,
                    upstream_ref: Some("i77".to_string()),
                },
                3_000,
            )
            .unwrap();
        assert!(landed.applied);
        let row = e.get_recording("r1").unwrap().unwrap();
        assert_eq!(row.upload_status, "uploaded");
        assert_eq!(row.intervals_ref(), Some("i77"));
    }

    /// Scenario: a stale library screen offers "upload now" on a ride that
    /// has already landed.
    /// Expected behaviour: the requeue is refused and the row is unchanged,
    /// because a pending row is what the drain sends, and it would send the
    /// ride a second time.
    #[test]
    fn a_requeue_of_an_uploaded_ride_is_refused() {
        let (_dir, e) = engine();
        let row = entry("r1", 1_000, "uploaded").landed("i77", false);
        e.insert_recording(&row).unwrap();

        let answer = e
            .transition_recording("r1", &UploadTransition::Requeue, 2_000)
            .unwrap();
        assert!(!answer.applied);
        assert_eq!(answer.refusal, Some(UploadRefusal::IllegalTransition));
        assert_eq!(answer.found.as_deref(), Some("uploaded"));
        assert_eq!(status_of(&e, "r1"), "uploaded");

        let read = e.get_recording("r1").unwrap().unwrap();
        assert_eq!(read.upload_status, "uploaded");
        assert_eq!(read.intervals_ref(), Some("i77"));
        assert!(e.next_pending_recording(9_999_999).unwrap().is_none());
    }

    /// A requeue of a ride mid-upload would let the next drain send it while
    /// the first request is still in flight.
    #[test]
    fn a_requeue_of_a_ride_mid_upload_is_refused() {
        let (_dir, e) = engine();
        e.insert_recording(&entry("r1", 1_000, "pending")).unwrap();
        e.transition_recording("r1", &UploadTransition::Begin, 2_000)
            .unwrap();

        let answer = e
            .transition_recording("r1", &UploadTransition::Requeue, 3_000)
            .unwrap();
        assert!(!answer.applied);
        assert_eq!(status_of(&e, "r1"), "uploading");
    }

    /// Scenario: a ride held for another athlete is offered to the drain.
    /// Expected behaviour: the begin is refused and the hold stands, so the
    /// signed-in athlete's credentials never send someone else's ride.
    #[test]
    fn a_begin_on_a_held_ride_is_refused() {
        let (_dir, e) = engine();
        e.insert_recording(&entry("r1", 1_000, "localOnly"))
            .unwrap();

        let answer = e
            .transition_recording("r1", &UploadTransition::Begin, 2_000)
            .unwrap();
        assert!(!answer.applied);
        assert_eq!(answer.refusal, Some(UploadRefusal::IllegalTransition));
        assert_eq!(answer.found.as_deref(), Some("localOnly"));
        assert_eq!(status_of(&e, "r1"), "localOnly");
    }

    /// Two drains reaching one ride: the second begin is refused, which is the
    /// answer that stops it sending.
    #[test]
    fn a_second_begin_is_refused() {
        let (_dir, e) = engine();
        e.insert_recording(&entry("r1", 1_000, "pending")).unwrap();

        assert!(
            e.transition_recording("r1", &UploadTransition::Begin, 2_000)
                .unwrap()
                .applied
        );
        let again = e
            .transition_recording("r1", &UploadTransition::Begin, 2_001)
            .unwrap();
        assert!(!again.applied);
        assert_eq!(again.found.as_deref(), Some("uploading"));
    }

    #[test]
    fn a_second_failure_does_not_count_a_second_attempt() {
        let (_dir, e) = engine();
        e.insert_recording(&entry("r1", 1_000, "pending")).unwrap();
        e.transition_recording("r1", &UploadTransition::Begin, 2_000)
            .unwrap();
        let failed = UploadTransition::Failed {
            install: ATTEMPT,
            error: "503".to_string(),
        };

        let first = e.transition_recording("r1", &failed, 3_000).unwrap();
        assert!(first.applied);
        assert_eq!(first.retry_count, 1);
        let second = e.transition_recording("r1", &failed, 4_000).unwrap();
        assert!(!second.applied);
        assert_eq!(second.retry_count, 1);

        let row = e.get_recording("r1").unwrap().unwrap();
        assert_eq!(row.upload_status, "pending");
        assert_eq!(row.retry_count, 1);
        assert_eq!(row.last_attempt_at, Some(3_000.0));
    }

    /// The server holding the activity is a fact: the same answer twice is
    /// one upload, and a different id for one ride is refused rather than
    /// overwriting the link to the first.
    #[test]
    fn a_second_success_is_applied_once() {
        let (_dir, e) = engine();
        e.insert_recording(&entry("r1", 1_000, "pending")).unwrap();
        e.transition_recording("r1", &UploadTransition::Begin, 2_000)
            .unwrap();
        let landed = |id: &str| UploadTransition::Uploaded {
            install: ATTEMPT,
            upstream_ref: Some(id.to_string()),
        };
        assert!(
            e.transition_recording("r1", &landed("i77"), 3_000)
                .unwrap()
                .applied
        );
        e.set_recording_reconciled("r1").unwrap();

        let repeat = e.transition_recording("r1", &landed("i77"), 4_000).unwrap();
        assert!(repeat.applied);
        assert_eq!(repeat.found.as_deref(), Some("uploaded"));
        assert!(e.get_recording("r1").unwrap().unwrap().linked());

        let other = e.transition_recording("r1", &landed("i88"), 5_000).unwrap();
        assert!(!other.applied);
        assert_eq!(other.refusal, Some(UploadRefusal::AnotherActivity));
        assert_eq!(
            e.get_recording("r1").unwrap().unwrap().intervals_ref(),
            Some("i77")
        );
    }

    /// Scenario: the app is killed between the begin and the outcome, and the
    /// next launch releases the ride before the old attempt reports back.
    /// Expected behaviour: the release counts one attempt and leaves the ride
    /// pending; a late failure of the released attempt is refused, so it is
    /// not counted twice, and a late success is still recorded, since the
    /// server has the ride.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_interrupted_attempt_is_counted_once_and_its_late_failure_refused() {
        let (_dir, e) = engine();
        e.insert_recording(&entry("r1", 1_000, "pending")).unwrap();
        e.transition_recording("r1", &UploadTransition::Begin, 2_000)
            .unwrap();

        assert_eq!(e.release_stranded_uploads(3_000).unwrap(), 1);
        let row = e.get_recording("r1").unwrap().unwrap();
        assert_eq!(row.upload_status, "pending");
        assert_eq!(row.retry_count, 1);

        let late_failure = e
            .transition_recording(
                "r1",
                &UploadTransition::Failed {
                    install: ATTEMPT,
                    error: "503".to_string(),
                },
                4_000,
            )
            .unwrap();
        assert!(!late_failure.applied);
        assert_eq!(e.get_recording("r1").unwrap().unwrap().retry_count, 1);

        let late_success = e
            .transition_recording(
                "r1",
                &UploadTransition::Uploaded {
                    install: ATTEMPT,
                    upstream_ref: Some("i77".to_string()),
                },
                5_000,
            )
            .unwrap();
        assert!(late_success.applied);
        assert_eq!(status_of(&e, "r1"), "uploaded");
    }

    /// Every outcome a failed request can report is refused once the row has
    /// left `uploading`, and writes nothing.
    #[test]
    fn an_outcome_without_a_begin_is_refused() {
        let outcomes = [
            UploadTransition::Failed {
                install: ATTEMPT,
                error: "503".to_string(),
            },
            UploadTransition::PermissionBlocked { install: ATTEMPT },
            UploadTransition::HeldForAuth {
                install: ATTEMPT,
                error: "401".to_string(),
            },
            UploadTransition::HeldForNetwork {
                install: ATTEMPT,
                error: "offline".to_string(),
            },
        ];
        for outcome in outcomes {
            let (_dir, e) = engine();
            e.insert_recording(&entry("r1", 1_000, "pending")).unwrap();
            let before = e.get_recording("r1").unwrap().unwrap();

            let answer = e.transition_recording("r1", &outcome, 2_000).unwrap();
            assert!(!answer.applied, "{outcome:?} was applied to a pending row");
            let after = e.get_recording("r1").unwrap().unwrap();
            assert_eq!(after.upload_status, before.upload_status);
            assert_eq!(after.last_attempt_at, before.last_attempt_at);
            assert_eq!(after.last_error, before.last_error);
        }
    }

    #[test]
    fn a_transition_on_a_missing_ride_is_refused() {
        let (_dir, e) = engine();
        let answer = e
            .transition_recording("absent", &UploadTransition::Begin, 2_000)
            .unwrap();
        assert!(!answer.applied);
        assert_eq!(answer.refusal, Some(UploadRefusal::NoRecording));
        assert_eq!(answer.found, None);
    }

    /// The confirmation reads an uploaded ride gone from intervals.icu, and
    /// a body missing before the begin rejects a pending one: both park it
    /// for the athlete. A ride already parked is not rejected again.
    #[test]
    fn a_rejection_parks_a_pending_or_uploaded_ride_and_nothing_else() {
        let (_dir, mut e) = engine();
        uploaded_recording(&mut e);
        e.insert_recording(&entry("p1", 2_000, "pending")).unwrap();
        let rejected = UploadTransition::Rejected {
            install: ATTEMPT,
            error: "gone".to_string(),
        };

        assert!(
            e.transition_recording("r1", &rejected, 3_000)
                .unwrap()
                .applied
        );
        assert_eq!(e.intervals_id("local-r1"), None);
        assert!(
            e.transition_recording("p1", &rejected, 3_000)
                .unwrap()
                .applied
        );
        for id in ["r1", "p1"] {
            assert_eq!(status_of(&e, id), "failed");
        }
        let again = e.transition_recording("r1", &rejected, 4_000).unwrap();
        assert!(!again.applied);
        assert_eq!(
            e.get_recording("r1").unwrap().unwrap().last_attempt_at,
            Some(3_000.0)
        );
    }
}
