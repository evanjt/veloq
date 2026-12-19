//! Storing a strength session as a finished recording, from the live session or
//! from an imported document: the FIT file of its done sets, the session
//! finished under the recording's key, and the row the upload reads.

use crate::persistence::PersistentEngine;
use crate::persistence::export::strength::activity_holding_sets;
use crate::persistence::export::strength::{
    ParsedSession, StrengthDocumentRefusal, StrengthNameChoice, read_strength_document,
    with_choices, workout_parts,
};
use crate::persistence::recordings::{FfiRecordingEntry, provisional_activity_id};
use crate::persistence::ride_door::{Placed, place_by_identity};
use crate::persistence::ride_identity::{RideIdentity, START_TOLERANCE_SECS};
use crate::persistence::strength::saved::clean_name;
use crate::persistence::strength_sessions::{SessionKind, SessionRest, StrengthSession};
use chrono::{DateTime, Local, SecondsFormat};
use rusqlite::OptionalExtension;
use std::path::{Path, PathBuf};

/// The directory under the documents directory a recording's FIT sits in.
const RECORDINGS_DIR: &str = "recordings";
/// The activity type a strength recording and its row take.
const ACTIVITY_TYPE: &str = "WeightTraining";

/// What finishing a session needs from the caller.
#[derive(Debug, Clone, Copy)]
pub struct FinishRecording<'a> {
    /// The id the recording row takes and the FIT file is named after.
    pub recording_id: &'a str,
    /// The activity's name on intervals.icu.
    pub name: &'a str,
    /// The athlete signed in, who owns the recording.
    pub athlete_id: Option<&'a str>,
    /// Unix seconds.
    pub now: i64,
    /// The effort from 1 to 10 the athlete gave the session, sent to intervals.icu after the file.
    pub rpe: Option<u32>,
    /// The row waits on the device for the athlete to send it, as when auto-upload is off or the
    /// source has nowhere to send a ride. Otherwise it is queued for upload.
    pub keep_on_device: bool,
    /// The documents directory the FIT is written under, in `recordings/`.
    pub files_root: &'a Path,
    /// Keep a copy of the finished session as a saved workout called `name`, in the same
    /// transaction. Off, no workout is written.
    pub save_as_workout: bool,
}

/// How a finish ended.
#[derive(Debug, Clone)]
pub enum StrengthFinish {
    /// The session is finished and this row holds its FIT.
    Finished(Box<FfiRecordingEntry>),
    /// No set was done. Nothing was written and the session is still live.
    NoSets,
}

/// Why a finish was refused or failed. Nothing is changed in either case.
#[derive(Debug, Clone, PartialEq)]
pub enum FinishError {
    /// No session is live.
    NoLiveSession,
    /// A recording already holds the id.
    RecordingExists,
    /// The file could not be written.
    Io(String),
    /// A saved workout is wanted and the name is empty once trimmed.
    EmptyName,
    Sql(String),
}

impl std::fmt::Display for FinishError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            FinishError::NoLiveSession => write!(f, "no strength session is live"),
            FinishError::RecordingExists => write!(f, "a recording already holds that id"),
            FinishError::EmptyName => write!(f, "a saved workout needs a name"),
            FinishError::Io(msg) | FinishError::Sql(msg) => write!(f, "{msg}"),
        }
    }
}

impl From<rusqlite::Error> for FinishError {
    fn from(error: rusqlite::Error) -> Self {
        FinishError::Sql(error.to_string())
    }
}

impl PersistentEngine {
    /// Finish the live session as the recording `input.recording_id`: write the
    /// FIT of its done working sets under `files_root`, finish the session under the
    /// recording's key and insert the `fit` row, in one transaction. With
    /// `save_as_workout` a copy of the session is saved as a workout called
    /// `input.name` in that transaction too. A
    /// session with no done working set answers [`StrengthFinish::NoSets`] and
    /// changes nothing. A failure after the file was written removes it.
    pub fn finish_strength_recording(
        &self,
        input: &FinishRecording<'_>,
    ) -> Result<StrengthFinish, FinishError> {
        let mut written = None;
        let result = self.finish_in_txn(input, &mut written);
        if !matches!(result, Ok(StrengthFinish::Finished(_))) {
            remove_written(written);
        }
        result
    }

    fn finish_in_txn(
        &self,
        input: &FinishRecording<'_>,
        written: &mut Option<PathBuf>,
    ) -> Result<StrengthFinish, FinishError> {
        crate::persistence::climb_bests::in_connection_write_txn(&self.db, |_| {
            let Some(session) = self.live_strength_session()? else {
                return Ok(Err(FinishError::NoLiveSession));
            };
            if !has_working_set(&session) {
                return Ok(Ok(StrengthFinish::NoSets));
            }
            if self.get_recording(input.recording_id)?.is_some() {
                return Ok(Err(FinishError::RecordingExists));
            }
            let workout_name = if input.save_as_workout {
                match clean_name(input.name) {
                    Ok(name) => Some(name),
                    Err(_) => return Ok(Err(FinishError::EmptyName)),
                }
            } else {
                None
            };
            let mut session = session;
            let entry = match self.store_finished_session(&mut session, input, written)? {
                Ok(entry) => entry,
                Err(error) => return Ok(Err(error)),
            };
            if let Some(name) = workout_name {
                self.write_saved_copy(&session, name, input.now)?;
            }
            Ok(Ok(StrengthFinish::Finished(Box::new(entry))))
        })?
    }

    /// Write `session`'s FIT, save it finished under the recording's key and
    /// insert the recording row, inside the caller's transaction. `written`
    /// takes the file's path, for the caller to remove if it does not commit.
    fn store_finished_session(
        &self,
        session: &mut StrengthSession,
        input: &FinishRecording<'_>,
        written: &mut Option<PathBuf>,
    ) -> rusqlite::Result<Result<FfiRecordingEntry, FinishError>> {
        let key = provisional_activity_id(input.recording_id);
        session.finish(&key, input.now);
        let fit_session = session.fit_session(self.athlete_weight_unit()?);
        let fit = fit_session.to_fit();
        let relative = format!("{RECORDINGS_DIR}/{}.fit", input.recording_id);
        let path = input.files_root.join(&relative);
        if let Err(error) = write_file(&path, &fit) {
            return Ok(Err(FinishError::Io(error.to_string())));
        }
        *written = Some(path);

        let start = session.started_at.unwrap_or(input.now);
        let entry = FfiRecordingEntry {
            id: input.recording_id.to_string(),
            kind: "fit".to_string(),
            fit_path: relative,
            streams_path: None,
            activity_type: ACTIVITY_TYPE.to_string(),
            name: input.name.to_string(),
            start_time: start as f64 * 1000.0,
            // The file's span, so the row and the file agree however long the review stays open.
            duration_seconds: f64::from(fit_session.elapsed_secs()),
            distance_meters: 0.0,
            elevation_gain: None,
            avg_heartrate: session.average_heart_rate().map(f64::from),
            paired_event_id: None,
            created_at: input.now as f64 * 1000.0,
            upload_status: if input.keep_on_device {
                "localOnly"
            } else {
                "pending"
            }
            .to_string(),
            retry_count: 0,
            last_attempt_at: None,
            last_error: None,
            engine_activity_id: Some(key),
            athlete_id: input.athlete_id.map(str::to_string),
            notes: None,
            rpe: input.rpe,
            uploads: Vec::new(),
        };
        self.save_strength_session(session)?;
        self.insert_recording(&entry)?;
        Ok(Ok(entry))
    }
}

/// What importing a session document needs from the caller.
#[derive(Debug, Clone, Copy)]
pub struct ImportRecording<'a> {
    /// The document's bytes, JSON or CSV.
    pub data: &'a [u8],
    pub file_name: &'a str,
    /// The exercise for each name a workout log did not match.
    pub choices: &'a [StrengthNameChoice],
    /// The activity's name; the file's when absent or blank.
    pub name: Option<&'a str>,
    /// The athlete signed in, who owns the recording.
    pub athlete_id: Option<&'a str>,
    /// Unix seconds.
    pub now: i64,
    pub keep_on_device: bool,
    /// The documents directory the FIT is written under, in `recordings/`.
    pub files_root: &'a Path,
    /// Unix seconds, for a document that holds no start.
    pub start: Option<i64>,
    /// Seconds, for a document that holds neither set times nor a length.
    pub length_secs: Option<u32>,
}

/// How an import ended. Only `Imported` stores anything.
#[derive(Debug, Clone)]
pub enum StrengthImport {
    Imported(Box<FfiRecordingEntry>),
    /// The document holds no working set.
    NoSets,
    Refused(StrengthDocumentRefusal),
    /// The library holds the session, as this activity.
    AlreadyHeld {
        activity_id: String,
    },
    /// Neither the document nor the caller gave a start.
    MissingStart,
    /// The document holds no set times and neither it nor the caller gave a length.
    MissingLength,
    FutureStart,
}

impl PersistentEngine {
    /// Store a document's session as finished training: the session, its FIT under
    /// `files_root`, the recording row the upload reads and the activity row the feed
    /// reads, in one transaction. A live session is not touched. A session the library
    /// already holds, by the document's activity id, its sets, its start or its file, is refused
    /// and nothing is stored.
    pub fn import_strength_recording(
        &mut self,
        input: &ImportRecording<'_>,
    ) -> Result<StrengthImport, FinishError> {
        let read = read_strength_document(input.data, input.file_name).and_then(|parsed| {
            parsed.performed()?;
            with_choices(parsed, input.choices)
        });
        let parsed = match read {
            Ok(parsed) => parsed,
            Err(StrengthDocumentRefusal::NoSets) => return Ok(StrengthImport::NoSets),
            Err(refusal) => return Ok(StrengthImport::Refused(refusal)),
        };
        let file_id = document_id(input.data);
        let activity_id = parsed.activity_id.clone();
        let name = input
            .name
            .map(str::trim)
            .filter(|name| !name.is_empty())
            .unwrap_or(&parsed.file_stem)
            .to_string();
        // The sets the document times, taken before any are spread over a length.
        let timed: Vec<(u16, Option<u16>, i64)> = parsed
            .exercises
            .iter()
            .flat_map(|e| {
                e.sets
                    .iter()
                    .filter_map(|set| Some((e.category, e.name, set.start?)))
            })
            .collect();
        let session = match session_of(parsed, &file_id, &name, input) {
            Ok(session) => session,
            Err(outcome) => return Ok(outcome),
        };

        let mut written = None;
        let mut stored = None;
        let result = crate::persistence::climb_bests::in_connection_write_txn(&self.db, |_| {
            if let Some(holder) =
                self.holder_of_session(&session, activity_id.as_deref(), &timed)?
            {
                return Ok(Ok(StrengthImport::AlreadyHeld {
                    activity_id: holder,
                }));
            }
            // A removed ride can leave its recording behind, which keeps its id.
            let mut recording_id = file_id.clone();
            let mut attempt = 1;
            while self.get_recording(&recording_id)?.is_some() {
                attempt += 1;
                recording_id = format!("{file_id}-{attempt}");
            }
            let finish = FinishRecording {
                recording_id: &recording_id,
                name: &name,
                athlete_id: input.athlete_id,
                now: input.now,
                rpe: None,
                keep_on_device: input.keep_on_device,
                files_root: input.files_root,
                save_as_workout: false,
            };
            let entry =
                match self.store_finished_session(&mut session.clone(), &finish, &mut written)? {
                    Ok(entry) => entry,
                    Err(error) => return Ok(Err(error)),
                };
            stored = Some(self.write_untracked_activity(&activity_body(&entry))?);
            Ok(Ok(StrengthImport::Imported(Box::new(entry))))
        });
        let outcome = match result {
            Ok(Ok(outcome)) => outcome,
            Ok(Err(error)) => {
                remove_written(written);
                return Err(error);
            }
            Err(error) => {
                remove_written(written);
                return Err(error.into());
            }
        };
        if let Some(metrics) = stored {
            self.publish_untracked_activity(metrics);
        }
        Ok(outcome)
    }

    /// The activity the library holds `session` as, if it does.
    fn holder_of_session(
        &self,
        session: &StrengthSession,
        activity_id: Option<&str>,
        timed: &[(u16, Option<u16>, i64)],
    ) -> rusqlite::Result<Option<String>> {
        // The same file again, whatever start it was given.
        if let Some(held) = self.get_strength_session(&session.id)? {
            return Ok(Some(held.activity_key.unwrap_or(held.id)));
        }
        if let Some(id) = activity_id {
            let row: Option<String> = self
                .db
                .query_row(
                    "SELECT id FROM (
                         SELECT activity_id AS id FROM activity_bodies WHERE activity_id = ?1
                         UNION ALL SELECT id FROM activities WHERE id = ?1
                         UNION ALL SELECT s.activity_id FROM ride_sources s
                             JOIN activity_bodies b ON b.activity_id = s.activity_id
                             WHERE s.upstream_ref = ?1
                         UNION ALL SELECT COALESCE(activity_key, intervals_id)
                             FROM strength_sessions
                             WHERE kind = 'finished'
                               AND (activity_key = ?1 OR intervals_id = ?1)
                     ) LIMIT 1",
                    [id],
                    |row| row.get(0),
                )
                .optional()?;
            if row.is_some() {
                return Ok(row);
            }
        }
        // A document that lost its id and start, its sets still at the times they were done.
        if let Some(holder) = activity_holding_sets(&self.db, timed)? {
            return Ok(Some(holder));
        }
        let start = session.started_at.unwrap_or(session.created_at);
        let identity = RideIdentity {
            device_serial: None,
            created_unix: None,
            start_local: wall_clock(start),
            start_utc: Some(start),
            sport: ACTIVITY_TYPE.to_string(),
            elapsed_secs: None,
        };
        match place_by_identity(&self.db, Some(&identity))? {
            Placed::Held(row) | Placed::Declared(row) | Placed::Same(row) => return Ok(Some(row)),
            Placed::New { rivals } if !rivals.is_empty() => return Ok(rivals.into_iter().next()),
            Placed::New { .. } => {}
        }
        // A finished session whose activity row has not been written yet.
        self.db
            .query_row(
                "SELECT activity_key FROM strength_sessions
                 WHERE kind = 'finished' AND activity_key IS NOT NULL
                   AND started_at BETWEEN ?1 - ?2 AND ?1 + ?2",
                [start, START_TOLERANCE_SECS],
                |row| row.get(0),
            )
            .optional()
    }
}

/// The id a document's session and recording are stored under, from its bytes.
fn document_id(data: &[u8]) -> String {
    let digest = veloq_link::digest::sha256(&[data]);
    let hex: String = digest[..12].iter().map(|b| format!("{b:02x}")).collect();
    format!("strength-import-{hex}")
}

/// The finished session a document describes, its sets done at the times it gives
/// or spread over its length, or why there is none.
fn session_of(
    parsed: ParsedSession,
    id: &str,
    name: &str,
    input: &ImportRecording<'_>,
) -> Result<StrengthSession, StrengthImport> {
    let parsed_sets = || parsed.exercises.iter().flat_map(|e| &e.sets);
    if parsed_sets().all(|set| set.warm_up) {
        return Err(StrengthImport::NoSets);
    }
    let start = parsed
        .began_at()
        .or(input.start)
        .ok_or(StrengthImport::MissingStart)?;
    let length = if parsed_sets().all(|set| set.start.is_none()) {
        let length = parsed
            .length_secs
            .filter(|secs| *secs > 0)
            .or(input.length_secs)
            .filter(|secs| *secs > 0)
            .ok_or(StrengthImport::MissingLength)?;
        Some(i64::from(length))
    } else {
        None
    };
    if start > input.now {
        return Err(StrengthImport::FutureStart);
    }

    // Where each set ends and the rest after it, by place in the session.
    let mut order: Vec<_> = parsed_sets().collect();
    order.sort_by_key(|set| set.order);
    let last_working = order.iter().rposition(|set| !set.warm_up).unwrap_or(0) as i64 + 1;
    let mut done_at = std::collections::HashMap::new();
    let mut rests = Vec::new();
    let mut previous_end = start;
    for (place, set) in (1..).zip(&order) {
        let duration = set.duration_secs.unwrap_or(0.0).round() as i64;
        let end = match length {
            Some(length) => start + (length * place / last_working).min(length),
            None => set.start.unwrap_or(previous_end) + duration,
        };
        previous_end = end;
        done_at.insert(set.order, end);
        if let Some(rest) = set.rest_secs {
            rests.push(SessionRest {
                started_at: Some(end),
                duration_secs: Some(f64::from(rest)),
            });
        }
    }
    let ended_at = match length {
        Some(length) => start + length,
        None => done_at.values().copied().max().unwrap_or(start),
    };
    if let Some(length) = length {
        // Spread sets have no measured gaps, so a rest stops where the session does.
        for rest in &mut rests {
            let left = (start + length - rest.started_at.unwrap_or(start)).max(0) as f64;
            rest.duration_secs = rest.duration_secs.map(|secs| secs.min(left));
        }
    }

    let ends: Vec<Vec<i64>> = parsed
        .exercises
        .iter()
        .map(|e| e.sets.iter().map(|set| done_at[&set.order]).collect())
        .collect();
    let (mut exercises, groups) = workout_parts(parsed);
    for (exercise, ends) in exercises.iter_mut().zip(ends) {
        for (set, end) in exercise.sets.iter_mut().zip(ends) {
            set.done = true;
            set.done_at = Some(end);
        }
    }
    Ok(StrengthSession {
        id: id.to_string(),
        kind: SessionKind::Finished,
        name: Some(name.to_string()),
        activity_key: None,
        intervals_id: None,
        started_at: Some(start),
        ended_at: Some(ended_at),
        last_used_at: None,
        created_at: input.now,
        exercises,
        groups,
        rests,
        current_exercise: None,
        current_set: None,
        rest_started_at: None,
        rest_target_secs: None,
        heart_rate: Vec::new(),
        notes: Vec::new(),
    })
}

/// The instant on the athlete's wall clock, in seconds, as a body's date holds it.
fn wall_clock(at: i64) -> i64 {
    DateTime::from_timestamp(at, 0).map_or(at, |utc| {
        utc.with_timezone(&Local)
            .naive_local()
            .and_utc()
            .timestamp()
    })
}

/// The activity row an imported recording takes, as intervals.icu spells a body.
fn activity_body(entry: &FfiRecordingEntry) -> crate::FfiActivityBody {
    let start = (entry.start_time / 1000.0) as i64;
    let utc = DateTime::from_timestamp(start, 0).unwrap_or_default();
    let local = utc.with_timezone(&Local).format("%Y-%m-%dT%H:%M:%S");
    let id = entry.engine_activity_id.clone().unwrap_or_default();
    let seconds = entry.duration_seconds as i64;
    let raw = serde_json::json!({
        "id": id,
        "name": entry.name,
        "type": entry.activity_type,
        "start_date": utc.to_rfc3339_opts(SecondsFormat::Secs, true),
        "start_date_local": local.to_string(),
        "moving_time": seconds,
        "elapsed_time": seconds,
        "distance": 0,
        "total_elevation_gain": 0,
        "average_speed": 0,
        "max_speed": 0,
    });
    crate::FfiActivityBody {
        activity_id: id,
        date: wall_clock(start) as f64,
        raw: raw.to_string(),
    }
}

fn has_working_set(session: &StrengthSession) -> bool {
    session
        .exercises
        .iter()
        .any(|e| e.sets.iter().any(|s| s.done && !s.warm_up))
}

fn remove_written(written: Option<PathBuf>) {
    if let Some(path) = written {
        let _ = std::fs::remove_file(path);
    }
}

fn write_file(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(path, bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fit::parse::parse_fit_strength_sets;
    use crate::persistence::export::strength::strength_session_csv;
    use crate::persistence::strength_live::StartFrom;
    use crate::persistence::strength_sessions::{SessionExercise, SessionKind, SessionSet};
    use serde_json::{Value, json};
    use tempfile::TempDir;

    /// 2026-01-05T06:00:00Z.
    const START: i64 = 1_767_592_800;
    const NOW: i64 = START + 86_400;

    fn engine() -> PersistentEngine {
        PersistentEngine::in_memory().unwrap()
    }

    /// A warm-up, then two working sets of one exercise and one of another. `timed` gives
    /// every set a start time.
    fn document(timed: bool) -> Value {
        let set = |kind: &str, reps: u32, weight: f64, at: &str| {
            let mut set = json!({
                "type": kind, "reps": reps, "weight": weight, "unit": "kg",
                "durationSeconds": 30, "restSeconds": 60,
            });
            if timed {
                set["startedAt"] = json!(at);
            }
            set
        };
        let mut document = json!({
            "format": "veloq.strengthSession",
            "version": 1,
            "exercises": [
                {"exercise": {"fitCategory": 0, "fitName": 1}, "sets": [
                    set("warmup", 10, 20.0, "2026-01-05T06:00:00Z"),
                    set("working", 5, 60.0, "2026-01-05T06:02:00Z"),
                    set("working", 5, 62.5, "2026-01-05T06:04:00Z"),
                ]},
                {"exercise": {"fitCategory": 28, "fitName": 0}, "sets": [
                    set("working", 8, 40.0, "2026-01-05T06:10:00Z"),
                ]},
            ],
        });
        if timed {
            document["date"] = json!("2026-01-05T06:00:00Z");
        }
        document
    }

    struct Import {
        dir: TempDir,
        data: Vec<u8>,
        start: Option<i64>,
        length: Option<u32>,
        choices: Vec<StrengthNameChoice>,
        keep: bool,
    }

    impl Import {
        fn of(document: &Value) -> Self {
            Self {
                dir: TempDir::new().unwrap(),
                data: document.to_string().into_bytes(),
                start: None,
                length: None,
                choices: Vec::new(),
                keep: false,
            }
        }

        fn run(&self, engine: &mut PersistentEngine) -> StrengthImport {
            engine
                .import_strength_recording(&ImportRecording {
                    data: &self.data,
                    file_name: "monday.json",
                    choices: &self.choices,
                    name: Some("Monday lifting"),
                    athlete_id: Some("athlete"),
                    now: NOW,
                    keep_on_device: self.keep,
                    files_root: self.dir.path(),
                    start: self.start,
                    length_secs: self.length,
                })
                .unwrap()
        }

        fn files(&self) -> usize {
            std::fs::read_dir(self.dir.path().join(RECORDINGS_DIR))
                .map_or(0, |entries| entries.count())
        }
    }

    fn imported(outcome: StrengthImport) -> FfiRecordingEntry {
        match outcome {
            StrengthImport::Imported(entry) => *entry,
            other => panic!("not imported: {other:?}"),
        }
    }

    fn count(engine: &PersistentEngine, table: &str) -> i64 {
        engine
            .db
            .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                row.get(0)
            })
            .unwrap()
    }

    fn stored_rows(engine: &PersistentEngine) -> (i64, i64, i64) {
        (
            count(engine, "strength_sessions"),
            count(engine, "recordings"),
            count(engine, "activity_bodies"),
        )
    }

    fn file_of(import: &Import, entry: &FfiRecordingEntry) -> Vec<u8> {
        std::fs::read(import.dir.path().join(&entry.fit_path)).unwrap()
    }

    fn file_span(fit: &[u8]) -> (i64, f64) {
        let info = crate::fit::inspect(fit).unwrap();
        let elapsed = crate::fit::parse::parse_fit_recording(fit)
            .unwrap()
            .elapsed_seconds
            .unwrap();
        (info.start_unix.unwrap(), elapsed)
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_document_becomes_one_finished_session_recording_and_activity() {
        let mut engine = engine();
        let import = Import::of(&document(true));

        let entry = imported(import.run(&mut engine));

        assert_eq!(stored_rows(&engine), (1, 1, 1));
        let key = entry.engine_activity_id.clone().unwrap();
        let session = engine.finished_strength_session_for(&key).unwrap().unwrap();
        assert_eq!(session.kind, SessionKind::Finished);
        assert_eq!(session.started_at, Some(START));
        // The last set starts ten minutes in and lasts thirty seconds.
        assert_eq!(session.ended_at, Some(START + 630));
        assert!(
            session
                .exercises
                .iter()
                .flat_map(|e| &e.sets)
                .all(|s| s.done)
        );
        assert_eq!(entry.start_time, START as f64 * 1000.0);
        assert_eq!(entry.duration_seconds, 630.0);
        assert_eq!(entry.name, "Monday lifting");
        assert_eq!(entry.activity_type, "WeightTraining");
        assert_eq!(entry.athlete_id.as_deref(), Some("athlete"));
        assert!(engine.has_stored_activity(&key));

        let fit = file_of(&import, &entry);
        assert_eq!(file_span(&fit), (START, 630.0));
        let working: Vec<_> = parse_fit_strength_sets(&fit)
            .unwrap()
            .into_iter()
            .filter(|s| s.set_type == 0)
            .map(|s| {
                (
                    s.exercise_category,
                    s.repetitions,
                    s.weight_kg,
                    s.start_time,
                )
            })
            .collect();
        assert_eq!(
            working,
            vec![
                (0, Some(5), Some(60.0), Some(START + 120)),
                (0, Some(5), Some(62.5), Some(START + 240)),
                (28, Some(8), Some(40.0), Some(START + 600)),
            ]
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_document_without_set_times_spreads_the_sets_over_the_length() {
        let mut engine = engine();
        let mut import = Import::of(&document(false));
        import.start = Some(START);
        import.length = Some(2_700);

        let entry = imported(import.run(&mut engine));

        assert_eq!(entry.duration_seconds, 2_700.0);
        let fit = file_of(&import, &entry);
        assert_eq!(file_span(&fit), (START, 2_700.0));
        let working: Vec<_> = parse_fit_strength_sets(&fit)
            .unwrap()
            .into_iter()
            .filter(|s| s.set_type == 0)
            .map(|s| (s.weight_kg.unwrap(), s.start_time.unwrap()))
            .collect();
        assert_eq!(
            working.iter().map(|s| s.0).collect::<Vec<_>>(),
            [60.0, 62.5, 40.0]
        );
        assert!(
            working.windows(2).all(|pair| pair[0].1 < pair[1].1),
            "{working:?}"
        );
    }

    /// A workout log written elsewhere, its exercises known by name.
    fn outside_log(name: &str) -> Value {
        json!({
            "date": "2026-01-05T06:00:00Z",
            "durationSeconds": 900,
            "exercises": [
                {"exercise": {"name": name},
                 "sets": [{"reps": 5, "weight": 60, "unit": "kg"}]},
            ]
        })
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_log_with_an_unmatched_name_imports_only_once_chosen() {
        let mut engine = engine();
        let mut import = Import::of(&outside_log("Wobble Press Invention"));
        assert!(matches!(
            import.run(&mut engine),
            StrengthImport::Refused(StrengthDocumentRefusal::UnmatchedExercise { .. })
        ));
        assert_eq!(stored_rows(&engine), (0, 0, 0));
        assert_eq!(import.files(), 0);

        import.choices = vec![StrengthNameChoice {
            name: "Wobble Press Invention".into(),
            category: 28,
            exercise_name: 0,
        }];
        let entry = imported(import.run(&mut engine));

        // The log says how long it lasted, so no length is asked for.
        assert_eq!(entry.duration_seconds, 900.0);
        let sets = parse_fit_strength_sets(&file_of(&import, &entry)).unwrap();
        assert_eq!(sets[0].exercise_category, 28);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_missing_start_or_length_is_refused_and_nothing_is_written() {
        let mut engine = engine();
        let mut import = Import::of(&document(false));
        import.length = Some(2_700);
        assert!(matches!(
            import.run(&mut engine),
            StrengthImport::MissingStart
        ));
        import.start = Some(START);
        import.length = None;
        assert!(matches!(
            import.run(&mut engine),
            StrengthImport::MissingLength
        ));
        import.start = Some(NOW + 1);
        import.length = Some(2_700);
        assert!(matches!(
            import.run(&mut engine),
            StrengthImport::FutureStart
        ));

        assert_eq!(stored_rows(&engine), (0, 0, 0));
        assert_eq!(import.files(), 0);
    }

    /// An activity another source stored, starting at `start`.
    fn hold_activity(engine: &PersistentEngine, id: &str, start: &str) {
        let raw = json!({"id": id, "type": "WeightTraining", "start_date": start,
                         "start_date_local": start.trim_end_matches('Z')});
        engine
            .db
            .execute(
                "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, ?2, ?3)",
                rusqlite::params![id, START, raw.to_string()],
            )
            .unwrap();
    }

    fn held_as(outcome: StrengthImport) -> String {
        match outcome {
            StrengthImport::AlreadyHeld { activity_id } => activity_id,
            other => panic!("not held: {other:?}"),
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_session_the_library_holds_is_refused_by_name_with_no_file_left() {
        let mut engine = engine();
        hold_activity(&engine, "lift-1", "2025-03-01T06:00:00Z");
        let mut named = document(true);
        named["activityId"] = json!("lift-1");
        let import = Import::of(&named);
        assert_eq!(held_as(import.run(&mut engine)), "lift-1");
        assert_eq!(import.files(), 0);

        hold_activity(&engine, "ride-at-start", "2026-01-05T06:00:40Z");
        let import = Import::of(&document(true));
        assert_eq!(held_as(import.run(&mut engine)), "ride-at-start");
        assert_eq!(import.files(), 0);
        assert_eq!(stored_rows(&engine), (0, 0, 2));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_held_strength_session_and_the_same_file_again_are_refused() {
        let mut engine = engine();
        let import = Import::of(&document(true));
        let key = imported(import.run(&mut engine))
            .engine_activity_id
            .unwrap();
        assert_eq!(held_as(import.run(&mut engine)), key);

        // Another file of a session that started at the same time.
        let mut other = document(true);
        other["name"] = json!("another export");
        assert_eq!(held_as(Import::of(&other).run(&mut engine)), key);
        assert_eq!(import.files(), 1);
        assert_eq!(stored_rows(&engine), (1, 1, 1));

        // The same file given another start is the same file.
        let mut untimed = Import::of(&document(false));
        untimed.start = Some(START - 7_200);
        untimed.length = Some(600);
        let first = imported(untimed.run(&mut engine))
            .engine_activity_id
            .unwrap();
        untimed.start = Some(START - 14_400);
        assert_eq!(held_as(untimed.run(&mut engine)), first);
    }

    /// A held session that started well before its first set, and its CSV.
    fn held_csv(engine: &mut PersistentEngine) -> (String, String) {
        let mut late = document(true);
        late["date"] = json!("2026-01-05T05:48:00Z");
        let key = imported(Import::of(&late).run(engine))
            .engine_activity_id
            .unwrap();
        let csv = strength_session_csv(&engine.db, &key).unwrap().unwrap();
        (key, csv.content)
    }

    /// `csv` with `edit` applied to every row's cells, the header included.
    fn edited(csv: &str, edit: impl Fn(usize, &mut Vec<String>)) -> String {
        let rows = csv.lines().enumerate().map(|(row, line)| {
            let mut cells: Vec<String> = line.split(',').map(str::to_string).collect();
            edit(row, &mut cells);
            cells.join(",")
        });
        rows.map(|row| row + "\r\n").collect()
    }

    fn import_csv(csv: &str) -> Import {
        let mut import = Import::of(&Value::Null);
        import.data = csv.as_bytes().to_vec();
        import
    }

    #[test]
    fn a_held_session_exported_as_csv_is_refused_whatever_its_first_set_time() {
        let mut engine = engine();
        let (key, csv) = held_csv(&mut engine);

        let import = import_csv(&csv);
        assert_eq!(held_as(import.run(&mut engine)), key);

        assert_eq!(import.files(), 0);
        assert_eq!(stored_rows(&engine), (1, 1, 1));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_csv_that_lost_or_moved_its_id_and_start_is_refused_by_its_sets() {
        let mut engine = engine();
        let (key, csv) = held_csv(&mut engine);
        let columns = csv.lines().next().unwrap().split(',').count();

        // The two columns deleted, then the start moved and the id cleared.
        let removed = edited(&csv, |_, cells| cells.truncate(columns - 2));
        let moved = edited(&csv, |row, cells| {
            if row > 0 {
                cells[columns - 2] = String::new();
                cells[columns - 1] = "2026-01-05T03:00:00+00:00".into();
            }
        });
        for text in [removed, moved] {
            let import = import_csv(&text);
            assert_eq!(held_as(import.run(&mut engine)), key, "{text}");
            assert_eq!(import.files(), 0);
        }
        assert_eq!(stored_rows(&engine), (1, 1, 1));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn other_sets_at_other_times_are_another_session() {
        let mut engine = engine();
        let (_, csv) = held_csv(&mut engine);
        let columns = csv.lines().next().unwrap().split(',').count();
        // A day later, with neither an id nor a session start.
        let later = edited(&csv, |_, cells| cells.truncate(columns - 2))
            .replace("2026-01-05T", "2026-01-06T");

        imported(import_csv(&later).run(&mut engine));

        assert_eq!(stored_rows(&engine), (2, 2, 2));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_finished_session_with_no_activity_row_yet_still_holds_its_start() {
        let mut engine = engine();
        let import = Import::of(&document(true));
        let key = imported(import.run(&mut engine))
            .engine_activity_id
            .unwrap();
        engine
            .db
            .execute("DELETE FROM activity_bodies", [])
            .unwrap();

        let mut other = document(true);
        other["name"] = json!("another export");
        assert_eq!(held_as(Import::of(&other).run(&mut engine)), key);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_removed_session_can_be_imported_again() {
        let mut engine = engine();
        let import = Import::of(&document(true));
        let key = imported(import.run(&mut engine))
            .engine_activity_id
            .unwrap();
        engine.remove_activity(&key).unwrap();

        let again = imported(import.run(&mut engine));
        assert!(engine.has_stored_activity(again.engine_activity_id.as_deref().unwrap()));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_document_of_warm_ups_only_answers_no_sets_and_writes_nothing() {
        let mut engine = engine();
        let mut warm_ups = document(true);
        warm_ups["exercises"].as_array_mut().unwrap().truncate(1);
        warm_ups["exercises"][0]["sets"]
            .as_array_mut()
            .unwrap()
            .truncate(1);
        let import = Import::of(&warm_ups);

        assert!(matches!(import.run(&mut engine), StrengthImport::NoSets));
        assert_eq!(stored_rows(&engine), (0, 0, 0));
        assert_eq!(import.files(), 0);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_plan_is_refused_as_a_finished_session_and_nothing_is_written() {
        let mut engine = engine();
        let saved = engine
            .save_strength_draft(
                None,
                "Press day",
                vec![SessionExercise {
                    exercise_category: 0,
                    exercise_name: Some(1),
                    rest_secs: Some(90),
                    sets: vec![SessionSet {
                        reps: Some(5),
                        weight_kg: Some(60.0),
                        ..SessionSet::default()
                    }],
                    ..SessionExercise::default()
                }],
                Vec::new(),
                NOW,
            )
            .unwrap();
        let veloq_template =
            crate::persistence::export::strength::strength_workout_json(&engine.db, &saved.id)
                .unwrap()
                .content;
        let other_template = json!({
            "name": "Press day",
            "exercises": [{
                "exercise": {"name": "Barbell Bench Press"},
                "sets": [{"targetReps": 5, "restSeconds": 90}],
            }],
        });
        let before = stored_rows(&engine);

        for text in [veloq_template, other_template.to_string()] {
            let mut import = Import::of(&Value::Null);
            import.data = text.into_bytes();
            import.start = Some(START);
            import.length = Some(2_700);

            assert!(matches!(
                import.run(&mut engine),
                StrengthImport::Refused(StrengthDocumentRefusal::PlanNotDone)
            ));
            assert_eq!(stored_rows(&engine), before);
            assert_eq!(import.files(), 0);
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_live_session_is_left_as_it_was() {
        let mut engine = engine();
        engine
            .start_live_strength_session(&StartFrom::Blank, NOW)
            .unwrap();
        let before = engine.live_strength_session().unwrap();

        imported(Import::of(&document(true)).run(&mut engine));

        assert_eq!(engine.live_strength_session().unwrap(), before);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn keeping_on_the_device_is_local_only_and_otherwise_pending() {
        let mut engine = engine();
        let mut import = Import::of(&document(true));
        import.keep = true;
        assert_eq!(imported(import.run(&mut engine)).upload_status, "localOnly");

        let mut engine = self::engine();
        let import = Import::of(&document(true));
        assert_eq!(imported(import.run(&mut engine)).upload_status, "pending");
    }
}
