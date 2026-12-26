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
use crate::persistence::ride_uploads::{self, UploadKey};
use crate::persistence::strength::saved::clean_name;
use crate::persistence::strength_sessions::claims;
use crate::persistence::strength_sessions::{SessionKind, SessionRest, StrengthSession};
use crate::strength::plan_answer::PlanWrite;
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

/// What a store does when the file cannot be written.
#[derive(Debug, Clone, Copy, PartialEq)]
enum FileFailure {
    /// Nothing is stored.
    Refuse,
    /// The session and its row are stored, the row kept on the device.
    KeepRow,
}

/// The name an ended lift is saved under before the app has handed over its own.
const FALLBACK_NAME: &str = "Strength session";

/// What saving an ended lift needs from outside the session.
#[derive(Debug, Clone)]
pub struct SettleContext {
    /// The documents directory the FIT is written under, in `recordings/`.
    pub files_root: PathBuf,
    /// The intervals.icu account the library is connected as, which owns the recording.
    pub library_account: Option<String>,
    /// The account whose credential is held now.
    pub signed_in: Option<String>,
    /// Whether a recording finished now goes to intervals.icu.
    pub can_upload: bool,
    /// The name a lift with none is saved under.
    pub default_name: String,
}

impl SettleContext {
    /// Another account signed in than `owner`, the one the lift was started under, keeps the
    /// lift on the phone, as does a library that sends nothing.
    fn keep_on_device(&self, owner: Option<&str>) -> bool {
        let other = matches!(
            (self.signed_in.as_deref(), owner),
            (Some(signed_in), Some(owner)) if signed_in != owner
        );
        !self.can_upload || other
    }
}

/// The one engine change that writes a saved lift's plan answer for its activity `activity_id`.
fn plan_command(
    plan: PlanWrite,
    activity_id: &str,
    now: i64,
) -> crate::persistence::week_plan::WeekPlanCommand {
    use crate::persistence::calendar::FfiPlanOwner;
    use crate::persistence::plan_pairs::{FfiPairOrigin, PlanPair};
    use crate::persistence::week_plan::WeekPlanCommand;
    let activity_id = activity_id.to_string();
    match plan {
        PlanWrite::Part => WeekPlanCommand::Part { activity_id },
        PlanWrite::Assign {
            owner: FfiPlanOwner::Athlete,
            key,
            origin: FfiPairOrigin::Recording,
        } => WeekPlanCommand::Record {
            id: key,
            activity_id,
        },
        PlanWrite::Assign {
            owner: FfiPlanOwner::Athlete,
            key,
            origin: FfiPairOrigin::Athlete,
        } => WeekPlanCommand::Assign {
            activity_id,
            owner: FfiPlanOwner::Athlete,
            entry: key,
        },
        PlanWrite::Assign {
            owner: FfiPlanOwner::Source,
            key,
            origin,
        } => WeekPlanCommand::AssignMany {
            pairs: vec![PlanPair {
                activity_id,
                owner: Some(FfiPlanOwner::Source),
                entry: Some(key),
                origin,
                decided_at: now as f64,
            }],
        },
    }
}

/// What the athlete's own save in the review gives the lift it saves.
#[derive(Debug, Clone, Copy)]
pub struct Reviewed<'a> {
    /// The name in the review's field.
    pub name: &'a str,
    /// The athlete changed the name rather than leaving the suggestion.
    pub name_typed: bool,
    /// The row stays on the phone whatever the library would send, as when the athlete chose to
    /// record without the upload scope.
    pub keep_on_device: bool,
}

/// How long after its last activity a lift whose ending was assumed waits before it saves itself.
pub const ASSUMED_SAVE_AFTER_SECS: i64 = 21_600;

/// The latest moment the athlete was seen at `session`: its start, its last tick, the start of
/// its last rest and its end.
fn last_activity(session: &StrengthSession) -> Option<i64> {
    [
        session.started_at,
        session.last_tick(),
        session.rest_started_at,
        session
            .rests
            .iter()
            .filter_map(|rest| rest.started_at)
            .max(),
        session.ended_at,
    ]
    .into_iter()
    .flatten()
    .max()
}

/// Whether the watch's own copy of `session_id` is stored and its sets read.
fn watch_copy_read(conn: &rusqlite::Connection, session_id: &str) -> rusqlite::Result<bool> {
    let Some(row) = crate::persistence::ride_identity::row_naming_session(conn, session_id)? else {
        return Ok(false);
    };
    conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM exercise_sets WHERE activity_id = ?1 AND set_type = ?2)",
        rusqlite::params![row, crate::fit::STORED_ACTIVE],
        |found| found.get(0),
    )
}

/// What became of an ended lift a new start found.
#[derive(Debug, Clone)]
pub enum Settled {
    /// It is finished as this recording, whose activity row is written after the transaction.
    Saved {
        entry: Box<FfiRecordingEntry>,
        plan: Option<PlanWrite>,
    },
    /// No set was done, so it is kept as dropped, where a late press still finds it.
    Dropped,
}

/// A saved lift whose activity row and plan entry wait for the transaction that saved it.
#[derive(Debug, Clone)]
pub(crate) struct SettledLift {
    pub(crate) entry: FfiRecordingEntry,
    pub(crate) file: Option<PathBuf>,
    pub(crate) plan: Option<PlanWrite>,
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
        let followed = match self.live_strength_session() {
            Ok(Some(session)) => {
                crate::persistence::strength::watch_link::is_followed(&self.db, &session.id)?
                    .then_some(session.id)
            }
            _ => None,
        };
        let result = self.finish_in_txn(input, &mut written, followed.is_some());
        if matches!(result, Ok(StrengthFinish::Finished(_))) {
            if followed.is_some() {
                self.live_undo().over = followed;
            }
        } else {
            remove_written(written);
        }
        result
    }

    fn finish_in_txn(
        &self,
        input: &FinishRecording<'_>,
        written: &mut Option<PathBuf>,
        followed: bool,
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
            // The watch's copy comes through intervals.icu, so the phone's file waits for it,
            // unless an earlier wait ran out with no copy.
            if followed && !input.keep_on_device && !ride_uploads::hold_lapsed(&self.db)? {
                let end_ms = entry.start_time as i64 + (entry.duration_seconds as i64) * 1000;
                let key = UploadKey::new(
                    entry.engine_activity_id.as_deref().unwrap_or_default(),
                    ride_uploads::INTERVALS,
                    entry.athlete_id.as_deref().unwrap_or_default(),
                );
                ride_uploads::set_hold(&self.db, &key, end_ms + ride_uploads::HOLD_MS)?;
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
        self.store_finished_session_as(session, input, written, FileFailure::Refuse)
    }

    /// [`Self::store_finished_session`], where `on_failure` says whether a file that cannot be
    /// written refuses the store or leaves the row on the device to be written again.
    fn store_finished_session_as(
        &self,
        session: &mut StrengthSession,
        input: &FinishRecording<'_>,
        written: &mut Option<PathBuf>,
        on_failure: FileFailure,
    ) -> rusqlite::Result<Result<FfiRecordingEntry, FinishError>> {
        let key = provisional_activity_id(input.recording_id);
        session.finish(&key, input.now);
        let fit_session = session.fit_session(self.athlete_weight_unit()?);
        let fit = fit_session.to_fit();
        let relative = format!("{RECORDINGS_DIR}/{}.fit", input.recording_id);
        let path = input.files_root.join(&relative);
        let mut keep_on_device = input.keep_on_device;
        let mut unwritten = false;
        match (write_file(&path, &fit), on_failure) {
            (Ok(()), _) => *written = Some(path),
            (Err(error), FileFailure::Refuse) => {
                return Ok(Err(FinishError::Io(error.to_string())));
            }
            (Err(error), FileFailure::KeepRow) => {
                log::warn!(
                    "veloqrs: [strength] file of {} not written, kept on the device: {error}",
                    session.id
                );
                // Nothing can be sent until the file exists, so the row is not queued.
                keep_on_device = true;
                unwritten = true;
            }
        }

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
            // The source hears of the event only while it is still the entry the lift answers.
            paired_event_id: crate::strength::plan_answer::sent_event(
                crate::persistence::strength_sessions::settle_state(&self.db, &session.id)?
                    .plan_answer
                    .as_ref(),
                session.paired_event_id,
                session.line_id.as_deref(),
            )
            .map(|event| event as f64),
            created_at: input.now as f64 * 1000.0,
            upload_status: if keep_on_device {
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
            name_typed: None,
            uploads: Vec::new(),
        };
        self.save_strength_session(session)?;
        if unwritten {
            crate::persistence::strength_sessions::owe_file(
                &self.db,
                &session.id,
                Some(&entry.id),
            )?;
        }
        self.insert_recording(&entry)?;
        Ok(Ok(entry))
    }
}

impl PersistentEngine {
    /// What saving an ended lift reads from outside the session: the documents directory the
    /// app last handed over, else the one holding the library, the accounts, where a finished
    /// recording goes, and the name the app handed over in its language.
    pub(crate) fn settle_context(&self) -> rusqlite::Result<SettleContext> {
        let files_root = crate::net::upload_recording::files_root()
            .or_else(|| {
                self.db
                    .path()
                    .and_then(|db| Path::new(db).parent().map(Path::to_path_buf))
            })
            .unwrap_or_default();
        let default_name = crate::persistence::settings::notification_templates_from(&self.db)?
            .and_then(|held| {
                held.templates
                    .get(crate::notifications::STRENGTH_NAME_KEY)
                    .cloned()
            })
            .map(|name| name.trim().to_string())
            .filter(|name| !name.is_empty())
            .unwrap_or_else(|| FALLBACK_NAME.to_string());
        Ok(SettleContext {
            files_root,
            library_account: crate::persistence::library::identity::account_of(
                &self.db,
                crate::persistence::library_sources::FfiSourceKind::Intervals,
            ),
            signed_in: crate::net::sync::signed_in_athlete_id(),
            can_upload: matches!(
                crate::persistence::recording_destination::recording_destination_from(&self.db),
                crate::persistence::recording_destination::FfiRecordingDestination::Upload
            ),
            default_name,
        })
    }

    /// Save the ended lift `session` inside the caller's transaction, so a new start never waits
    /// on it: its FIT, the session finished and its recording row, queued for upload unless it
    /// stays on the device. A file that cannot be written leaves the row on the device rather
    /// than refusing. A lift with no working set done is kept as dropped. `written` takes the
    /// file's path, for the caller to remove if the transaction does not commit.
    pub(crate) fn settle_ended_in_txn(
        &self,
        session: StrengthSession,
        now: i64,
        context: &SettleContext,
        written: &mut Option<PathBuf>,
    ) -> rusqlite::Result<Settled> {
        self.settle_in_txn(session, now, context, None, written)
    }

    /// [`Self::settle_ended_in_txn`], with what the review's own save gives when it is the
    /// athlete's. Without it the lift takes the name typed in its review, else its own, else the
    /// default, and goes to the account it was started under.
    fn settle_in_txn(
        &self,
        mut session: StrengthSession,
        now: i64,
        context: &SettleContext,
        reviewed: Option<&Reviewed<'_>>,
        written: &mut Option<PathBuf>,
    ) -> rusqlite::Result<Settled> {
        if !has_working_set(&session) {
            session.kind = SessionKind::Dropped;
            session.ended_at.get_or_insert(now);
            session.last_used_at = Some(now);
            session.put_position(None);
            self.save_strength_session(&session)?;
            return Ok(Settled::Dropped);
        }
        let mut recording_id = session.id.clone();
        let mut attempt = 1;
        while self.get_recording(&recording_id)?.is_some() {
            attempt += 1;
            recording_id = format!("{}-{attempt}", session.id);
        }
        let state = crate::persistence::strength_sessions::settle_state(&self.db, &session.id)?;
        let plan = crate::strength::plan_answer::plan_write(
            state.plan_answer.as_ref(),
            session.paired_event_id,
            session.line_id.as_deref(),
        );
        let (name, name_typed) = match (reviewed, state.draft_name) {
            (Some(reviewed), _) => (reviewed.name.to_string(), reviewed.name_typed),
            (None, Some(draft)) => (draft, true),
            (None, None) => (
                session
                    .name
                    .clone()
                    .filter(|name| !name.trim().is_empty())
                    .unwrap_or_else(|| context.default_name.clone()),
                false,
            ),
        };
        // A lift from before the account was kept goes to the library's.
        let owner = state.account_id.or_else(|| context.library_account.clone());
        let input = FinishRecording {
            recording_id: &recording_id,
            name: &name,
            athlete_id: owner.as_deref(),
            now,
            rpe: None,
            keep_on_device: context.keep_on_device(owner.as_deref())
                || reviewed.is_some_and(|reviewed| reviewed.keep_on_device),
            files_root: &context.files_root,
            save_as_workout: false,
        };
        match self.store_finished_session_as(&mut session, &input, written, FileFailure::KeepRow)? {
            Ok(mut entry) => {
                self.db.execute(
                    "UPDATE recordings SET name_typed = ?2 WHERE id = ?1",
                    rusqlite::params![entry.id, name_typed],
                )?;
                entry.name_typed = Some(name_typed);
                Ok(Settled::Saved {
                    entry: Box::new(entry),
                    plan,
                })
            }
            Err(error) => Err(rusqlite::Error::ToSqlConversionFailure(Box::new(
                std::io::Error::other(error.to_string()),
            ))),
        }
    }

    /// Give each lift a start saved its activity row, joined to a watch's row it overlaps or one
    /// of its own, and join it to the plan line it was started from. A failure leaves the row to
    /// the app's next open, which writes every recording's missing row.
    pub(crate) fn place_settled_lifts(&mut self) {
        let lifts = std::mem::take(&mut self.live_undo().settled);
        for lift in lifts {
            let recording = lift.entry.id.clone();
            let placed = match self.place_imported(Box::new(lift.entry), lift.file.as_deref()) {
                Ok(entry) => entry,
                Err(error) => {
                    log::warn!("veloqrs: [strength] no row for {recording} yet: {error}");
                    continue;
                }
            };
            if let (Some(plan), Some(row)) = (lift.plan, placed.engine_activity_id.as_deref()) {
                let now = chrono::Utc::now().timestamp();
                let assigned = crate::persistence::week_plan::apply(
                    &self.db,
                    plan_command(plan, row, now),
                    now,
                );
                // An entry removed meanwhile leaves the activity unassigned, and the save stands.
                if let Err(error) = assigned {
                    log::warn!(
                        "veloqrs: [strength] plan entry not assigned for {recording}: {error:?}"
                    );
                }
            }
        }
    }
}

impl PersistentEngine {
    /// Keep that the review of `session_id` is open on the phone, or that none is with `None`.
    /// While it is open the lift waits for the athlete's own save or a new start.
    pub fn set_lift_review_open(&self, session_id: Option<String>) {
        self.live_undo().review_open = session_id;
    }

    /// Keep the plan entry chosen in the review of the live lift `session_id`, which the lift
    /// answers however it is saved, or forget the choice with `None`. An entry with no key is
    /// refused. Answers whether that lift is live.
    pub fn keep_lift_plan_answer(
        &self,
        session_id: &str,
        answer: Option<&crate::strength::plan_answer::FfiPlanAnswer>,
    ) -> rusqlite::Result<bool> {
        if answer.is_some_and(|answer| !answer.is_valid()) {
            return Ok(false);
        }
        crate::persistence::strength_sessions::keep_plan_answer(&self.db, session_id, answer)
    }

    /// Keep the name typed in the review of the live lift `session_id`, which the lift is saved
    /// under when it saves itself. An empty name forgets it. Answers whether that lift is live.
    pub fn keep_lift_draft_name(
        &self,
        session_id: &str,
        name: Option<&str>,
    ) -> rusqlite::Result<bool> {
        crate::persistence::strength_sessions::keep_draft_name(&self.db, session_id, name)
    }

    /// Save the lift in hand by itself when it is due at `now`, with its review closed:
    /// once the watch's own copy is stored with its sets, [`FORGOTTEN_AFTER_SECS`] after an
    /// ending a stop proved, or [`ASSUMED_SAVE_AFTER_SECS`] after its last activity when the
    /// ending was assumed. A lift still running past [`FORGOTTEN_AFTER_SECS`] with nothing heard
    /// is ended at its last activity first, an assumed ending. A pause the watch holds keeps it.
    /// Answers what became of it, `None` while it waits.
    ///
    /// [`FORGOTTEN_AFTER_SECS`]: crate::strength::live_edit::FORGOTTEN_AFTER_SECS
    pub(crate) fn settle_due_lift(
        &self,
        now: i64,
        context: &SettleContext,
    ) -> rusqlite::Result<Option<Settled>> {
        use crate::strength::live_edit::FORGOTTEN_AFTER_SECS;
        self.settle_stranded_lifts(now, context)?;
        let review_open = self.live_undo().review_open.clone();
        let mut written = None;
        let settled = crate::persistence::climb_bests::in_connection_write_txn(&self.db, |_| {
            let Some(mut session) = self.live_strength_session()? else {
                return Ok(None);
            };
            if review_open.as_deref() == Some(session.id.as_str()) {
                return Ok(None);
            }
            if session.ended_at.is_none() {
                let Some(stale) = session.stale_after().filter(|stale| now >= *stale) else {
                    return Ok(None);
                };
                session.ended_at = Some(stale - FORGOTTEN_AFTER_SECS);
                self.save_strength_session(&session)?;
                crate::persistence::strength_sessions::mark_end_proved(
                    &self.db,
                    &session.id,
                    false,
                )?;
                // Ending a forgotten lift removes no set.
                crate::persistence::strength::watch_link::note_phone_change(
                    &self.db, &session, &session,
                )?;
            }
            if crate::persistence::strength::watch_link::pause_holds(&self.db, &session, now)? {
                return Ok(None);
            }
            let proved =
                crate::persistence::strength_sessions::settle_state(&self.db, &session.id)?
                    .end_proved;
            let due = watch_copy_read(&self.db, &session.id)?
                || if proved {
                    session
                        .ended_at
                        .is_some_and(|end| now >= end + FORGOTTEN_AFTER_SECS)
                } else {
                    last_activity(&session)
                        .is_some_and(|last| now >= last + ASSUMED_SAVE_AFTER_SECS)
                };
            if !due {
                return Ok(None);
            }
            Ok(Some(self.settle_in_txn(
                session,
                now,
                context,
                None,
                &mut written,
            )?))
        });
        self.hold_settled(settled, written)
    }

    /// Save every live lift but the one in hand, which only a restore leaves: no screen shows
    /// it, so nothing else would ever save it. One still running is ended at its last activity
    /// first, an assumed ending.
    fn settle_stranded_lifts(&self, now: i64, context: &SettleContext) -> rusqlite::Result<()> {
        let Some(in_hand) = self.live_strength_session()? else {
            return Ok(());
        };
        let stranded: Vec<String> = self
            .db
            .prepare("SELECT id FROM strength_sessions WHERE kind = 'live' AND id != ?1")?
            .query_map([&in_hand.id], |row| row.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        for id in stranded {
            let mut written = None;
            let settled =
                crate::persistence::climb_bests::in_connection_write_txn(&self.db, |_| {
                    let Some(mut session) =
                        crate::persistence::strength_sessions::read_session(&self.db, &id)?
                    else {
                        return Ok(None);
                    };
                    if session.ended_at.is_none() {
                        session.ended_at = last_activity(&session).or(Some(session.created_at));
                    }
                    Ok(Some(self.settle_in_txn(
                        session,
                        now,
                        context,
                        None,
                        &mut written,
                    )?))
                });
            self.hold_settled(settled, written)?;
        }
        Ok(())
    }

    /// Save the live lift `session_id` as the athlete's review asks: under the name in its field,
    /// to the account it was started under, through the same save a lift saving itself takes, so
    /// its activity row and plan entry are written here too, before any upload. Refused when that
    /// lift is no longer the live one, since a start or its own time saved it already.
    pub fn save_reviewed_lift(
        &mut self,
        session_id: &str,
        reviewed: &Reviewed<'_>,
        now: i64,
        context: &SettleContext,
    ) -> Result<StrengthFinish, FinishError> {
        let mut written = None;
        let followed = crate::persistence::strength::watch_link::is_followed(&self.db, session_id)?;
        let settled = crate::persistence::climb_bests::in_connection_write_txn(&self.db, |_| {
            let Some(session) = self
                .live_strength_session()?
                .filter(|session| session.id == session_id)
            else {
                return Ok(Err(FinishError::NoLiveSession));
            };
            if !has_working_set(&session) {
                return Ok(Ok(None));
            }
            Ok(Ok(Some(self.settle_in_txn(
                session,
                now,
                context,
                Some(reviewed),
                &mut written,
            )?)))
        });
        let settled = match settled {
            Ok(Ok(settled)) => Ok(settled),
            Ok(Err(refused)) => {
                remove_written(written.take());
                return Err(refused);
            }
            Err(error) => Err(error),
        };
        let Some(saved) = self.hold_settled(settled, written)? else {
            return Ok(StrengthFinish::NoSets);
        };
        let Settled::Saved { entry, .. } = saved else {
            return Ok(StrengthFinish::NoSets);
        };
        if followed {
            self.live_undo().over = Some(session_id.to_string());
        }
        let recording = entry.id.clone();
        self.place_settled_lifts();
        let placed = self
            .get_recording(&recording)?
            .map(Box::new)
            .unwrap_or(entry);
        Ok(StrengthFinish::Finished(placed))
    }

    /// Write the file of each saved lift whose save could not, from its session, and queue its
    /// recording unless it stays on the phone: another account signed in than the one it was
    /// saved to, or a library that sends nothing. A file that still cannot be written waits for
    /// the next open. Answers how many were written.
    pub(crate) fn write_owed_lift_files(
        &self,
        context: &SettleContext,
        now: i64,
    ) -> rusqlite::Result<usize> {
        use crate::persistence::strength_sessions::owe_file;
        let owed: Vec<(String, String)> = self
            .db
            .prepare(
                "SELECT id, unwritten_recording FROM strength_sessions
                 WHERE unwritten_recording IS NOT NULL",
            )?
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<rusqlite::Result<_>>()?;
        let mut done = 0;
        for (session_id, recording_id) in owed {
            let (Some(entry), Some(fit)) = (
                self.get_recording(&recording_id)?,
                self.strength_session_fit(&session_id)?,
            ) else {
                // The recording or its session was deleted since, so no file is owed.
                owe_file(&self.db, &session_id, None)?;
                continue;
            };
            if let Err(error) = write_file(&context.files_root.join(&entry.fit_path), &fit) {
                log::warn!("veloqrs: [strength] file of {recording_id} still not written: {error}");
                continue;
            }
            owe_file(&self.db, &session_id, None)?;
            self.keep_recording_fit(&entry);
            if !context.keep_on_device(entry.athlete_id.as_deref()) {
                self.transition_recording(
                    &recording_id,
                    &crate::persistence::ride_uploads::UploadTransition::Requeue,
                    now,
                )?;
            }
            done += 1;
        }
        Ok(done)
    }

    /// Hold a lift saved in a transaction that committed for [`Self::place_settled_lifts`], or
    /// remove the file written for one that did not.
    fn hold_settled(
        &self,
        settled: rusqlite::Result<Option<Settled>>,
        written: Option<PathBuf>,
    ) -> rusqlite::Result<Option<Settled>> {
        match &settled {
            Ok(Some(Settled::Saved { entry, plan })) => {
                self.live_undo().settled.push(SettledLift {
                    entry: (**entry).clone(),
                    file: written,
                    plan: plan.clone(),
                });
            }
            Ok(_) => {}
            Err(_) => remove_written(written),
        }
        settled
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
    /// already holds, by the document's activity id, its sets, its file or a start no watch row
    /// of guessed sets answers to, is refused and nothing is stored. A watch row of guessed sets
    /// that the session overlaps is joined, as a lift finished live is.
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
        let StrengthImport::Imported(entry) = outcome else {
            return Ok(outcome);
        };
        let entry = self.place_imported(entry, written.as_deref())?;
        Ok(StrengthImport::Imported(entry))
    }

    /// Give a stored import its activity: the row of a watch lift it overlaps, which takes its
    /// sets and keeps the watch's heart rate, or a row of its own when none does.
    fn place_imported(
        &mut self,
        mut entry: Box<FfiRecordingEntry>,
        file: Option<&Path>,
    ) -> Result<Box<FfiRecordingEntry>, FinishError> {
        let key = entry.engine_activity_id.clone().unwrap_or_default();
        // Only a name the athlete typed stands in for the title of a row another source stored.
        let typed = crate::persistence::activity::edits::ActivityEdit {
            name: (entry.name_typed == Some(true)).then(|| entry.name.clone()),
            ..Default::default()
        };
        let joined = match file.map(std::fs::read) {
            Some(Ok(fit)) => {
                let prepared = crate::net::garmin::ingest::prepare_file(&key, &fit);
                crate::objects::activities::join_on_engine(
                    self, &key, &entry.id, &fit, &prepared, &typed,
                )
                .map_err(|error| FinishError::Io(error.to_string()))?
            }
            _ => None,
        };
        if let Some(row) = joined {
            entry.engine_activity_id = Some(row);
            return Ok(entry);
        }
        let metrics = crate::persistence::climb_bests::in_connection_write_txn(&self.db, |_| {
            self.write_untracked_activity(&activity_body(&entry))
        })?;
        self.publish_untracked_activity(metrics);
        Ok(entry)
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
            elapsed_secs: Some(i64::from(
                session
                    .fit_session(self.athlete_weight_unit()?)
                    .elapsed_secs(),
            )),
            multisport: false,
            distance_m: None,
            zone_inferred: false,
        };
        match place_by_identity(&self.db, Some(&identity))? {
            Placed::Held(row) | Placed::Declared(row) => return Ok(Some(row)),
            // A row no finished session claims holds the sets a watch guessed, and the import
            // joins it. One a session claims already holds the athlete's own.
            Placed::Same(row) if claims(&self.db, &row)? => return Ok(Some(row)),
            Placed::Same(_) => {}
            // A lift is never a race lying on its legs.
            Placed::Within(_) => {}
            // A rival is a row that might be the lift, not one that is, so it does not hold it.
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
        paired_event_id: None,
        line_id: None,
        heart_rate: Vec::new(),
        notes: Vec::new(),
        next_set_key: 0,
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
        "name_typed": entry.name_typed == Some(true),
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

pub(crate) fn write_file(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(path, bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    use crate::persistence::export::strength::strength_session_csv;
    use crate::strength::live_edit::{LiveEdit, PlanStep, StartFrom};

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

    fn held_as(outcome: StrengthImport) -> String {
        match outcome {
            StrengthImport::AlreadyHeld { activity_id } => activity_id,
            other => panic!("not held: {other:?}"),
        }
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

    /// Scenario: the watch recorded a lift and guessed three sets, and the athlete imports the
    /// sets they logged for it.
    ///
    /// Expected behaviour: the import joins the watch's row and gives it the logged sets, so one
    /// activity is held, under the watch's key.
    #[test]
    fn an_import_joins_a_watch_row_holding_only_guessed_sets() {
        use crate::objects::activities::tests::strength_join::{sets_under, store_watch_at};

        let mut engine = engine();
        let watch_row = store_watch_at(&mut engine, 9001, START + 30, 60);
        assert_eq!(sets_under(&engine, &watch_row), 3);

        let import = Import::of(&document(true));
        let entry = imported(import.run(&mut engine));

        assert_eq!(
            entry.engine_activity_id.as_deref(),
            Some(watch_row.as_str())
        );
        assert_eq!(count(&engine, "activity_bodies"), 1);
        let weights: Vec<Option<f64>> = engine
            .get_exercise_sets(&watch_row)
            .unwrap()
            .into_iter()
            .filter(|set| set.set_type == crate::fit::STORED_ACTIVE)
            .map(|set| set.weight_kg)
            .collect();
        assert_eq!(weights, vec![Some(60.0), Some(62.5), Some(40.0)]);
    }

    /// Scenario: an upgraded library holds a lift of the same length at 07:00 whose row has no
    /// UTC start, and the athlete imports a document of another lift eleven hours later on the
    /// clock.
    ///
    /// Expected behaviour: a whole number of hours apart on the wall clock is no evidence of one
    /// lift, so the document is stored beside the row.
    #[test]
    fn a_lift_eleven_hours_off_a_row_with_no_utc_start_is_stored() {
        let mut engine = engine();
        let first = imported(Import::of(&document(true)).run(&mut engine))
            .engine_activity_id
            .unwrap();
        for table in ["strength_sessions", "recordings", "exercise_sets"] {
            engine
                .db
                .execute(&format!("DELETE FROM {table}"), [])
                .unwrap();
        }
        engine
            .db
            .execute(
                "UPDATE ride_identity SET start_utc = NULL, start_local = start_local - 39600
                 WHERE activity_id = ?1",
                [&first],
            )
            .unwrap();
        let mut later = document(true);
        later["date"] = json!("2026-01-05T17:00:00Z");
        let mut shifted = later.clone();
        for exercise in shifted["exercises"].as_array_mut().unwrap() {
            for set in exercise["sets"].as_array_mut().unwrap() {
                let at = set["startedAt"].as_str().unwrap().replace("T06:", "T17:");
                set["startedAt"] = json!(at);
            }
        }
        let entry = imported(Import::of(&shifted).run(&mut engine));
        assert_ne!(entry.engine_activity_id.as_deref(), Some(first.as_str()));
        assert_eq!(count(&engine, "activity_bodies"), 2);
    }

    /// A session started from a planned workout, one set done, then the engine
    /// reopened on the same file, as a killed app would find it.
    fn finish_after_restart(paired: Option<i64>) -> FfiRecordingEntry {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("library.db");
        let path = path.to_str().unwrap();
        {
            let engine = PersistentEngine::new(path).unwrap();
            engine
                .start_live_strength_session(
                    &StartFrom::Plan {
                        lines: vec![PlanStep::with_text("Goblet squat 16kg 3x10")],
                        paired_event_id: paired,
                        line_id: None,
                    },
                    NOW - 600,
                )
                .unwrap();
            engine
                .edit_live_strength_session(
                    &LiveEdit::CompleteSet {
                        exercise: 0,
                        set: 0,
                        done: None,
                    },
                    NOW - 300,
                )
                .unwrap();
        }
        let engine = PersistentEngine::new(path).unwrap();
        let finished = engine
            .finish_strength_recording(&FinishRecording {
                recording_id: "r1",
                name: "Strength",
                athlete_id: None,
                now: NOW,
                rpe: None,
                keep_on_device: true,
                files_root: dir.path(),
                save_as_workout: false,
            })
            .unwrap();
        assert!(matches!(finished, StrengthFinish::Finished(_)));
        engine.get_recording("r1").unwrap().unwrap()
    }

    #[test]
    fn a_session_started_from_a_plan_keeps_its_event_through_the_finish() {
        let row = finish_after_restart(Some(42));

        assert_eq!(row.paired_event_id, Some(42.0));
    }

    #[test]
    fn a_session_started_without_an_event_keeps_none() {
        let row = finish_after_restart(None);

        assert_eq!(row.paired_event_id, None);
    }
}
