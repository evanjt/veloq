use crate::error::{VeloqError, with_engine, with_reader};
use crate::net::upload_recording::{
    FfiUploadOutcome, FfiUploadResult, Live, set_files_root, upload_ride,
};
use crate::observer::{self, Announcement};
use crate::persistence::FfiRecordingEntry;
use crate::persistence::export::strength::{StrengthDocumentRefusal, StrengthNameChoice};
use crate::persistence::manual_entries::FfiManualEntry;
use crate::persistence::recording_destination::{
    FfiRecordingDestination, recording_destination_from,
};
use crate::persistence::recordings::pooled;
use std::sync::Arc;

fn db(err: rusqlite::Error) -> VeloqError {
    VeloqError::database(err.to_string())
}

/// How finishing a live strength session ended.
#[derive(serde::Serialize, uniffi::Enum)]
// An exported enum cannot box its payload: uniffi has no `Box` converter.
#[allow(clippy::large_enum_variant)]
#[serde(rename_all = "camelCase")]
pub enum FfiStrengthFinish {
    /// The session is finished and this recording holds its FIT.
    Finished { entry: FfiRecordingEntry },
    /// No set was done: nothing was written and the session is still live.
    NoSets,
}

/// How importing a strength session file ended. Only `Imported` stores anything.
#[derive(uniffi::Enum)]
// An exported enum cannot box its payload: uniffi has no `Box` converter.
#[allow(clippy::large_enum_variant)]
pub enum FfiStrengthImport {
    Imported {
        entry: FfiRecordingEntry,
    },
    /// The file holds no working set.
    NoSets,
    Refused {
        refusal: StrengthDocumentRefusal,
    },
    /// The library already holds the session, as this activity.
    AlreadyHeld {
        activity_id: String,
    },
    /// Neither the file nor the caller gave a start.
    MissingStart,
    /// The file holds no set times and neither it nor the caller gave a length.
    MissingLength,
    FutureStart,
}

/// The recording index's FFI surface.
///
/// Every call is one transaction, so nothing here needs a promise chain around
/// it the way the AsyncStorage index did: two writers racing is what SQLite
/// already answers. The FIT file and a manual entry's body are TypeScript's to
/// write, and a row names each by its path relative to the app's documents
/// directory, which the upload resolves against the directory the app hands
/// over when it starts one. Once
/// intervals.icu reads a landed upload back, the upload worker's sweep deletes
/// the row and both files; a recording the athlete deletes from the library
/// goes through `delete_recording`, and TypeScript deletes its files.
#[derive(uniffi::Object)]
pub struct RecordingManager {
    pub(crate) _private: (),
}

#[uniffi::export]
impl RecordingManager {
    #[uniffi::constructor]
    fn new() -> Arc<Self> {
        Arc::new(Self { _private: () })
    }

    /// Add a recording, or leave an existing row with the same id alone.
    /// Returns whether a row was written, which is what the one-off adoption
    /// of the AsyncStorage index counts.
    fn add_recording(&self, entry: FfiRecordingEntry) -> Result<bool, VeloqError> {
        with_engine(|e| e.insert_recording(&entry).map_err(db))?
    }

    /// Add a manual recording with the values the athlete typed, in one write.
    /// Returns whether a row was written. The entry outlives the recording, so
    /// the typed values stay once the upload is confirmed and the row is gone.
    fn add_manual_recording(
        &self,
        entry: FfiRecordingEntry,
        manual: FfiManualEntry,
    ) -> Result<bool, VeloqError> {
        with_engine(|e| e.insert_manual_recording(&entry, &manual).map_err(db))?
    }

    /// Every recording, newest first.
    fn list_recordings(&self) -> Result<Vec<FfiRecordingEntry>, VeloqError> {
        with_reader(|conn| pooled::list(conn).map_err(db))?
    }

    fn get_recording(&self, id: String) -> Result<Option<FfiRecordingEntry>, VeloqError> {
        with_reader(|conn| pooled::recording(conn, &id).map_err(db))?
    }

    /// Recordings intervals.icu does not hold yet.
    fn unuploaded_count(&self) -> Result<u32, VeloqError> {
        with_reader(|conn| pooled::unuploaded_count(conn).map_err(db))?
    }

    /// Remember the engine key the recording was written under. A ride whose
    /// upload already landed has the server's id written onto that row and is
    /// marked reconciled in the same call.
    fn attach_engine_activity(
        &self,
        id: String,
        engine_activity_id: String,
    ) -> Result<(), VeloqError> {
        with_engine(|e| {
            e.set_recording_engine_activity(&id, &engine_activity_id)
                .map_err(db)
        })?
    }

    /// An athlete signed in: stop auto-uploading every ride that is not
    /// theirs, unstamped ones included. Returns how many were held.
    fn hold_other_athletes(&self, athlete_id: String) -> Result<u32, VeloqError> {
        with_engine(|e| e.hold_recordings_of_other_athletes(&athlete_id).map_err(db))?
    }

    /// After an OAuth write upgrade, the upgrading athlete's permission-blocked
    /// rides become uploadable again, and nobody else's. Returns how many moved.
    fn clear_permission_blocked(&self, athlete_id: String) -> Result<u32, VeloqError> {
        with_engine(|e| {
            e.clear_recording_permission_blocked(&athlete_id)
                .map_err(db)
        })?
    }

    /// Start the upload schedule if it is not running, and wake it. Called when
    /// the engine is ready and when the athlete grants write permission, the one
    /// trigger that is theirs rather than the schedule's. `files_root` is the
    /// app's documents directory as it is now, which the rows' file names are
    /// relative to.
    fn wake_upload_schedule(&self, files_root: String) {
        set_files_root(&files_root);
        crate::net::upload_schedule::start_or_wake();
    }

    /// Upload one recording now, the whole sequence the schedule runs for a
    /// due ride, and answer how it ended. `manual` is the athlete asking, from
    /// the review save or Upload now: a parked ride is requeued first and its
    /// backoff does not apply. `files_root` is the app's documents directory
    /// as it is now, which the row's file names are relative to.
    ///
    /// The requests block, so the sequence runs on a thread of its own and
    /// this resolves when it has finished.
    async fn upload_recording(
        &self,
        id: String,
        manual: bool,
        files_root: String,
    ) -> FfiUploadResult {
        set_files_root(&files_root);
        let (tx, rx) = tokio::sync::oneshot::channel();
        crate::threads::spawn_named("veloq-upload", move || {
            let now = || chrono::Utc::now().timestamp_millis();
            let _ = tx.send(upload_ride(&id, manual, &Live, &now));
        });
        // A sequence that died without answering sent something or nothing,
        // and either way the row says which: nothing was settled by this call.
        rx.await.unwrap_or(FfiUploadResult {
            outcome: FfiUploadOutcome::NotStarted,
            error_detail: None,
        })
    }

    /// Finish the live strength session as the recording `recording_id`: write
    /// the FIT of its done sets under `files_root`, finish the session under
    /// the recording's key and add the row, or answer `NoSets` and change
    /// nothing. `now` is Unix seconds and `rpe` the athlete's effort, 1 to 10, and
    /// `keep_on_device` leaves the row out of the upload queue. `save_as_workout`
    /// also keeps a copy of the session as a saved workout called `name`.
    // The FFI signature, which takes each field as its own argument.
    #[allow(clippy::too_many_arguments)]
    fn finish_strength_recording(
        &self,
        recording_id: String,
        name: String,
        athlete_id: Option<String>,
        now: f64,
        rpe: Option<u32>,
        keep_on_device: bool,
        files_root: String,
        save_as_workout: bool,
    ) -> Result<FfiStrengthFinish, VeloqError> {
        use crate::strength::recording::{FinishError, FinishRecording, StrengthFinish};
        let files_root = crate::net::transport::strip_file_scheme(&files_root).to_string();
        let answer = with_engine(|e| {
            e.finish_strength_recording(&FinishRecording {
                recording_id: &recording_id,
                name: &name,
                athlete_id: athlete_id.as_deref(),
                now: now as i64,
                rpe,
                keep_on_device,
                files_root: std::path::Path::new(&files_root),
                save_as_workout,
            })
        })?;
        match answer {
            Ok(StrengthFinish::Finished(entry)) => {
                Ok(FfiStrengthFinish::Finished { entry: *entry })
            }
            Ok(StrengthFinish::NoSets) => Ok(FfiStrengthFinish::NoSets),
            Err(error @ FinishError::NoLiveSession) => Err(VeloqError::NotFound {
                msg: error.to_string(),
            }),
            Err(error @ FinishError::RecordingExists) => Err(VeloqError::Busy {
                msg: error.to_string(),
            }),
            Err(error @ FinishError::EmptyName) => Err(VeloqError::Refused {
                msg: error.to_string(),
            }),
            Err(error) => Err(VeloqError::database(error.to_string())),
        }
    }

    /// Store a strength session file, JSON or CSV, as finished training: the session, its
    /// FIT under `files_root`, the recording row and the activity row, or nothing. `now` and
    /// `start` are Unix seconds. `start` and `length_secs` are read only for a file that
    /// holds none. `choices` names the exercise for each name a log did not match.
    /// `keep_on_device` leaves the row out of the upload queue.
    // The FFI signature, which takes each field as its own argument.
    #[allow(clippy::too_many_arguments)]
    fn import_strength_recording(
        &self,
        data: Vec<u8>,
        file_name: String,
        name: Option<String>,
        choices: Vec<StrengthNameChoice>,
        athlete_id: Option<String>,
        now: f64,
        start: Option<f64>,
        length_secs: Option<u32>,
        keep_on_device: bool,
        files_root: String,
    ) -> Result<FfiStrengthImport, VeloqError> {
        use crate::strength::recording::{ImportRecording, StrengthImport};
        let files_root = crate::net::transport::strip_file_scheme(&files_root).to_string();
        let answer = with_engine(|e| {
            e.import_strength_recording(&ImportRecording {
                data: &data,
                file_name: &file_name,
                choices: &choices,
                name: name.as_deref(),
                athlete_id: athlete_id.as_deref(),
                now: now as i64,
                keep_on_device,
                files_root: std::path::Path::new(&files_root),
                start: start.map(|at| at as i64),
                length_secs,
            })
        })?;
        Ok(
            match answer.map_err(|error| VeloqError::database(error.to_string()))? {
                StrengthImport::Imported(entry) => {
                    observer::notify(Announcement::ActivitiesStored);
                    observer::notify(Announcement::RecordingsChanged);
                    FfiStrengthImport::Imported { entry: *entry }
                }
                StrengthImport::NoSets => FfiStrengthImport::NoSets,
                StrengthImport::Refused(refusal) => FfiStrengthImport::Refused { refusal },
                StrengthImport::AlreadyHeld { activity_id } => {
                    FfiStrengthImport::AlreadyHeld { activity_id }
                }
                StrengthImport::MissingStart => FfiStrengthImport::MissingStart,
                StrengthImport::MissingLength => FfiStrengthImport::MissingLength,
                StrengthImport::FutureStart => FfiStrengthImport::FutureStart,
            },
        )
    }

    /// Where a recording finished now goes: queued for upload, or kept on the
    /// device with the reason. Read from the held credential and the stored
    /// settings, so the caller passes nothing.
    fn recording_destination(&self) -> Result<FfiRecordingDestination, VeloqError> {
        with_reader(recording_destination_from)
    }

    /// The FIT file of a recorded activity, written from the streams and laps
    /// the recording store holds. Nothing is stored: the caller writes the
    /// bytes under the recording's file name.
    fn write_recording_fit(&self, recording: crate::fit::recording::FfiRecordingFit) -> Vec<u8> {
        recording.to_fit()
    }

    /// A recording's figures over any window of its samples, built once from
    /// its streams so the review's trim drag reads each window with one call
    /// that carries only its two ends.
    fn recording_window(
        &self,
        streams: crate::fit::recording::FfiRecordingStreams,
    ) -> Arc<RecordingWindow> {
        Arc::new(RecordingWindow {
            windows: crate::fit::recording_window::StreamWindows::new(&streams),
        })
    }

    /// The pace a live recording shows for a speed in metres per second, and
    /// the seconds behind it. Pure arithmetic over its arguments, called once a
    /// second per figure on screen.
    fn live_pace(
        &self,
        meters_per_second: f64,
        activity_type: Option<String>,
        is_metric: bool,
    ) -> crate::FfiLivePace {
        crate::live_pace::live_pace(meters_per_second, activity_type.as_deref(), is_metric)
    }

    /// Remove one recording, handing back the row so the caller can delete
    /// the files it names. An id with no row answers `None`.
    fn delete_recording(&self, id: String) -> Result<Option<FfiRecordingEntry>, VeloqError> {
        with_engine(|e| e.delete_recording(&id).map_err(db))?
    }
}

/// One recording's streams, held for the figures of any window of them. Built
/// once by [`RecordingManager::recording_window`]; each window is then one
/// `summary` call.
#[derive(uniffi::Object)]
pub struct RecordingWindow {
    windows: crate::fit::recording_window::StreamWindows,
}

#[uniffi::export]
impl RecordingWindow {
    /// The elevation gain and the mean heart rate, power and cadence over the
    /// samples `start..=end`. The means come from running sums and the gain
    /// replays only the window, so a call costs the same wherever the window
    /// sits in the ride.
    pub fn summary(
        &self,
        start: u32,
        end: u32,
    ) -> crate::fit::recording_window::FfiRecordingWindowSummary {
        self.windows.summary(start as usize, end as usize)
    }
}

#[cfg(test)]
#[path = "tests/recordings_pooled.rs"]
mod pooled_tests;
