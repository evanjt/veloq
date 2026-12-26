//! StrengthManager: FFI object for strength training exercise data, and the
//! FIT intake every sport that reads its file goes through.
//!
//! Downloads FIT files from intervals.icu, parses what the activity's sport
//! reads from them (a strength session's sets, a pool swim's lengths), caches
//! it in SQLite, and returns structured data to TypeScript.

use crate::error::{VeloqError, with_engine, with_engine_try, with_reader, with_reader_try};
use crate::fit;
use crate::net::Source;
use crate::net::governor::Intent;
use crate::net::sync;
use crate::net::tracks::fetcher::ActivityFetcher;
use crate::net::transport::NetError;
use crate::observer;
use crate::observer::Announcement;
use crate::persistence::attempts::JobKey;
use crate::persistence::strength::{ParsedFit, pooled};
use crate::persistence::strength_saved::SavedError;
use crate::persistence::with_persistent_engine_blocking_for;
use crate::persistence::{FitIntake, FitOutcome, Origin};
use crate::strength::aggregate::{
    aggregate_muscle_detail, aggregate_strength_sets, muscle_session_counts, strength_screen_data,
    summarise_session,
};
use crate::strength::muscles;
use crate::{
    FfiExerciseSession, FfiExerciseSet, FfiMuscleGroup, FfiMuscleGroupDetail,
    FfiStrengthCardSummary, FfiStrengthSummary, FfiTimestampRange,
};
use log::info;
use rusqlite::OptionalExtension;
use std::collections::HashMap;

/// Settle an activity's FIT file from the outcome of its download: a file is
/// parsed and stored, and a failure is settled or left owed as
/// [`settle_failed_download`] decides. The one step every fetch path ends in.
pub(crate) async fn settle_fit_download(
    install: u64,
    activity_id: &str,
    downloaded: Result<Vec<u8>, NetError>,
) -> Result<(), NetError> {
    match downloaded {
        Ok(data) => {
            store_parsed_fit(install, activity_id, &data).await;
            Ok(())
        }
        Err(e) => settle_failed_download(install, activity_id, e).await,
    }
}

/// Parse a downloaded FIT file for what the activity's sport reads, store it,
/// and settle the activity. Both fetch paths share it so one download can only
/// ever produce one verdict, written the same way.
async fn store_parsed_fit(install: u64, activity_id: &str, data: &[u8]) {
    let id = activity_id.to_string();
    let intake =
        match with_persistent_engine_blocking_for(install, move |e| e.fit_intake(&id)).await {
            Some(Ok(intake)) => intake,
            Some(Err(e)) => {
                log::error!("[FIT] Failed to read the sport of {}: {}", activity_id, e);
                return;
            }
            None => {
                log::error!("[FIT] No engine to read the sport of {}", activity_id);
                return;
            }
        };

    // A file the decoder refuses is not a file with nothing in it: settling it
    // as empty would show the athlete nothing and never fetch it again.
    let parsed = match ParsedFit::read(intake, data) {
        Ok(parsed) => {
            info!(
                "[FIT] Parsed {} for {} ({} bytes)",
                parsed.describe(),
                activity_id,
                data.len()
            );
            Some(parsed)
        }
        Err(e) => {
            log::warn!(
                "[FIT] FIT for {} ({} bytes) is undecodable: {}",
                activity_id,
                data.len(),
                e
            );
            None
        }
    };

    // Off the tokio workers: the write lock is blocking and there are eight
    // workers, so taking it from inside the download future parks one for the
    // whole transaction. The closure is `'static`, so it takes owned data.
    let id = activity_id.to_string();
    let stored = with_persistent_engine_blocking_for(install, move |e| -> Result<(), VeloqError> {
        e.settle_parsed_fit(&id, parsed.as_ref(), Origin::INTERVALS)
            .map_err(VeloqError::from)
    })
    .await;
    match stored {
        Some(Ok(())) => {}
        Some(Err(e)) => {
            log::error!("[FIT] Failed to store the file of {}: {}", activity_id, e);
            return;
        }
        None => {
            log::error!("[FIT] No engine to store the file of {}", activity_id);
            return;
        }
    }
    // Announced only once the verdict is committed and the lock is released: an
    // event without a row would send the reader straight back for another fetch.
    observer::notify(Announcement::FitParsed(activity_id.to_string()));
}

/// Decide what a failed download means for the activity.
///
/// Only a 404 or 410 settles it: upstream holds no FIT file and a later attempt
/// would fetch the same nothing. Every other failure is the network, the token
/// or the server, so nothing is recorded and the activity stays in the owed
/// queue for the next attempt. Marking those settled is
/// what deleted a user's strength data for good.
async fn settle_failed_download(
    install: u64,
    activity_id: &str,
    error: NetError,
) -> Result<(), NetError> {
    if !fit_is_absent_upstream(&error) {
        log::warn!(
            "[Strength] FIT download failed for {}, will retry: {}",
            activity_id,
            error
        );
        return Err(error);
    }

    info!(
        "[Strength] No FIT file upstream for {} ({}), settling",
        activity_id, error
    );
    let id = activity_id.to_string();
    let settled = with_persistent_engine_blocking_for(install, move |engine| {
        engine
            .mark_fit_outcome(&id, FitOutcome::Absent)
            .map_err(VeloqError::from)
    })
    .await;
    match settled {
        Some(Ok(())) => {}
        Some(Err(e)) => {
            log::error!("[Strength] Failed to settle {}: {}", activity_id, e);
            return Ok(());
        }
        None => {
            log::error!("[Strength] No engine to settle {}", activity_id);
            return Ok(());
        }
    }
    observer::notify(Announcement::FitParsed(activity_id.to_string()));
    Ok(())
}

/// Whether the failure means the activity has no FIT file to fetch, ever.
fn fit_is_absent_upstream(error: &NetError) -> bool {
    matches!(error, NetError::Http { status, .. } if *status == 404 || *status == 410)
}

async fn drain_fit_batch_with<S, F, Fut>(
    activity_ids: &[String],
    mut still_signed_in: S,
    mut fetch: F,
) -> Result<usize, NetError>
where
    S: FnMut() -> bool,
    F: FnMut(String) -> Fut,
    Fut: std::future::Future<Output = Result<bool, NetError>>,
{
    let mut parsed = 0;
    for activity_id in activity_ids {
        if !still_signed_in() {
            return Ok(parsed);
        }
        if fetch(activity_id.clone()).await? {
            parsed += 1;
        }
    }
    Ok(parsed)
}

/// The key the seeded demo corpus gives its pool swim.
const DEMO_POOL_SWIM_KEY: &str = "demo-test-9";

/// The lengths of the demo corpus's pool swim: four each of freestyle,
/// breaststroke and backstroke in a 25 m pool, a rest after each stroke but
/// the last. Every other demo swim has none.
fn demo_pool_swim(activity_id: &str) -> fit::FitPoolSwim {
    if activity_id != DEMO_POOL_SWIM_KEY {
        return fit::FitPoolSwim::default();
    }
    // The profile's LengthType is 0 for a rest and 1 for a length swum; its
    // SwimStroke is 0 freestyle, 1 backstroke, 2 breaststroke.
    let swum = |stroke: u8, secs: f64, strokes: u16| fit::FitPoolLength {
        total_elapsed_time: Some(secs),
        length_type: Some(1),
        swim_stroke: Some(stroke),
        total_strokes: Some(strokes),
        ..fit::FitPoolLength::default()
    };
    let rest = |secs: f64| fit::FitPoolLength {
        total_elapsed_time: Some(secs),
        length_type: Some(0),
        ..fit::FitPoolLength::default()
    };
    fit::FitPoolSwim {
        pool_length_m: Some(25.0),
        lengths: vec![
            swum(0, 24.0, 17),
            swum(0, 25.0, 18),
            swum(0, 25.0, 18),
            swum(0, 26.0, 19),
            rest(30.0),
            swum(2, 33.0, 12),
            swum(2, 34.0, 12),
            swum(2, 34.0, 13),
            swum(2, 35.0, 13),
            rest(20.0),
            swum(1, 29.0, 20),
            swum(1, 30.0, 21),
            swum(1, 30.0, 21),
            swum(1, 31.0, 22),
        ],
    }
}

/// Settle a demo activity's FIT file from the corpus, since no upstream holds a
/// file for a demo key and demo mode holds no credential to ask with. A pool
/// swim settles from its lengths, a strength session from its sets, and a
/// strength session the corpus does not hold is left to the download, as is any
/// activity that is not a demo one.
fn settle_demo_fit(activity_id: &str) -> Option<crate::persistence::start::FfiStartResult> {
    if crate::persistence::origin::origin_of(activity_id)
        != crate::persistence::origin::ActivityOrigin::Demo
    {
        return None;
    }
    let settled = with_engine_try(|e| -> rusqlite::Result<bool> {
        match e.fit_intake(activity_id)? {
            FitIntake::PoolSwim => e
                .settle_pool_swim(activity_id, &demo_pool_swim(activity_id))
                .map(|()| true),
            FitIntake::Strength => match crate::strength::demo::demo_sets(activity_id) {
                Some(sets) => e
                    .settle_exercise_sets(activity_id, &sets, Origin::INTERVALS)
                    .map(|()| true),
                None => Ok(false),
            },
        }
    });
    match settled {
        Ok(true) => {
            observer::notify(Announcement::FitParsed(activity_id.to_string()));
            Some(crate::persistence::start::FfiStartOutcome::Started.into())
        }
        Ok(false) => None,
        // Nothing was stored, so the ordinary path answers for it.
        Err(e) => {
            log::error!(
                "[FIT] Failed to settle demo activity {}: {}",
                activity_id,
                e
            );
            None
        }
    }
}

#[derive(uniffi::Object)]
pub struct StrengthManager {
    pub(crate) _private: (),
}

/// Parse a recorded session's FIT bytes and store its strength sets under the
/// activity the upload created, marking it FIT-processed either way. Returns
/// the number of sets stored. No network access: the bytes are the device's own
/// copy, and intervals.icu sends nothing back down the sync for them.
///
/// The write runs only while `install` is open, the one the upload captured,
/// so a restore that lands meanwhile is not written into.
pub(crate) fn import_fit_sets_under(
    install: u64,
    activity_id: &str,
    fit_bytes: &[u8],
) -> Result<u32, VeloqError> {
    let sets =
        fit::parse::parse_fit_strength_sets(fit_bytes).map_err(|e| VeloqError::ParseError {
            msg: format!("{}", e),
        })?;
    let count = sets.len() as u32;

    info!(
        "[Strength] Imported {} sets from FIT bytes for {}",
        count, activity_id
    );

    let store = |e: &mut crate::persistence::PersistentEngine| -> Result<(), VeloqError> {
        e.settle_exercise_sets(activity_id, &sets, Origin::PHONE)
            .map_err(VeloqError::from)
    };
    crate::persistence::with_persistent_engine_for(install, store)
        .ok_or(VeloqError::NotInitialized)??;

    // Every card on the activity reads the verdict, and none carries a timer
    // to find out on its own.
    observer::notify(Announcement::FitParsed(activity_id.to_string()));

    Ok(count)
}

/// A strength workout a builder page holds: what a saved lift or an entry's own
/// lift reads and writes, weights in the athlete's unit, each exercise named.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiStrengthBuild {
    /// The athlete's weight unit as a symbol, `kg` or `lb`.
    pub weight_symbol: String,
    pub name: String,
    pub exercises: Vec<crate::remote::protocol::FfiLinkDraftExercise>,
    pub groups: Vec<crate::remote::protocol::FfiLinkDraftGroup>,
    /// The name of each exercise, in the order of `exercises`.
    pub labels: Vec<String>,
}

fn refusal(error: String) -> VeloqError {
    VeloqError::Refused { msg: error }
}

/// The builder's read of the entry workout `id`, or an empty one for none.
/// A workout of another shape or a version this build cannot read is an empty
/// build, never rewritten until the athlete saves.
fn plan_sets_build(
    conn: &rusqlite::Connection,
    id: Option<&str>,
) -> Result<FfiStrengthBuild, VeloqError> {
    let unit = crate::persistence::strength_sessions::athlete_weight_unit_on(conn)
        .map_err(|e| VeloqError::database(e.to_string()))?;
    let held = match id {
        Some(id) => crate::persistence::plan_workouts::read(conn, id)
            .map_err(|e| VeloqError::database(e.to_string()))?,
        None => None,
    };
    let (name, exercises, groups) = match &held {
        Some(workout) => match crate::persistence::plan_workouts::sets_of(workout) {
            Some((exercises, groups)) => (workout.name.clone(), exercises, groups),
            None => (workout.name.clone(), Vec::new(), Vec::new()),
        },
        None => (String::new(), Vec::new(), Vec::new()),
    };
    let labels = exercises
        .iter()
        .map(|exercise| {
            crate::strength::muscles::exercise_display_name(
                exercise.exercise_category,
                exercise.exercise_name,
            )
        })
        .collect();
    use crate::remote::protocol::{FfiLinkDraftExercise, FfiLinkDraftGroup, draft_set};
    Ok(FfiStrengthBuild {
        weight_symbol: unit.symbol().to_string(),
        name,
        exercises: exercises
            .iter()
            .map(|exercise| FfiLinkDraftExercise {
                category: exercise.exercise_category,
                name: exercise.exercise_name,
                group_no: exercise.group_no,
                rest_secs: exercise.rest_secs,
                sets: exercise
                    .sets
                    .iter()
                    .map(|set| draft_set(set, unit))
                    .collect(),
            })
            .collect(),
        groups: groups
            .iter()
            .map(|group| FfiLinkDraftGroup {
                group_no: group.group_no,
                rest_secs: group.rest_secs,
            })
            .collect(),
        labels,
    })
}

#[cfg(test)]
impl StrengthManager {
    fn new() -> std::sync::Arc<Self> {
        std::sync::Arc::new(Self { _private: () })
    }
}

#[uniffi::export]
impl StrengthManager {
    /// Hands the engine the athlete's exercise labels, a catalogue label key to its text.
    /// Called once per language change; it rebuilds the held search and changes the names
    /// exercises are shown under from then on.
    fn set_exercise_labels(&self, labels: HashMap<String, String>) {
        crate::strength::labels::install(labels);
    }

    /// An activity's strength session as a JSON file to share. `None` when it
    /// holds no set.
    fn strength_session_json(
        &self,
        activity_id: String,
    ) -> Result<Option<crate::persistence::export::strength::StrengthFile>, VeloqError> {
        with_reader_try(|conn| {
            crate::persistence::export::strength::strength_session_json(conn, &activity_id)
        })
    }

    /// An activity's strength session as a CSV file to share, one row a set.
    /// `None` when it holds no set.
    fn strength_session_csv(
        &self,
        activity_id: String,
    ) -> Result<Option<crate::persistence::export::strength::StrengthFile>, VeloqError> {
        with_reader_try(|conn| {
            crate::persistence::export::strength::strength_session_csv(conn, &activity_id)
        })
    }

    /// A saved workout as a JSON workout template file to share. An id that is not a saved
    /// workout, and a workout with no set, are refused.
    fn strength_workout_json(
        &self,
        workout_id: String,
    ) -> Result<crate::persistence::export::strength::StrengthFile, VeloqError> {
        with_reader(|conn| {
            crate::persistence::export::strength::strength_workout_json(conn, &workout_id)
        })?
    }

    /// A saved workout as a FIT workout file to share. An id that is not a saved workout, a
    /// workout with no set and a weight the file cannot hold are refused.
    fn strength_workout_fit(
        &self,
        workout_id: String,
    ) -> Result<crate::persistence::export::strength::StrengthFitFile, VeloqError> {
        with_reader(|conn| {
            crate::persistence::export::strength::strength_workout_fit(conn, &workout_id)
        })?
    }

    /// What a strength session or workout file (JSON, CSV or a FIT workout) holds. Nothing is stored. A file that
    /// cannot be imported answers with why, and the row at fault.
    fn read_strength_document(
        &self,
        data: Vec<u8>,
        file_name: String,
    ) -> crate::persistence::export::strength::StrengthDocumentRead {
        crate::persistence::export::strength::preview_strength_document(&data, &file_name)
    }

    /// Store a strength session or workout file's sets (JSON, CSV or a FIT workout) as a new saved workout, named `name` or else
    /// after the file. `choices` names the exercise for each name the read answered as
    /// unmatched. No activity is created and nothing is uploaded. `now` is epoch seconds.
    fn import_strength_workout(
        &self,
        data: Vec<u8>,
        file_name: String,
        name: Option<String>,
        choices: Vec<crate::persistence::export::strength::StrengthNameChoice>,
        now: f64,
    ) -> Result<crate::persistence::export::strength::StrengthDocumentImport, VeloqError> {
        use crate::persistence::export::strength::StrengthDocumentImport;
        with_engine(|engine| {
            match engine.import_strength_workout(
                &data,
                &file_name,
                name.as_deref(),
                &choices,
                crate::ffi_types::int_from_wire(now),
            ) {
                Ok(Ok(workout)) => Ok(StrengthDocumentImport::Saved {
                    workout_id: workout.id,
                }),
                Ok(Err(refusal)) => Ok(StrengthDocumentImport::Refused { refusal }),
                Err(SavedError::EmptyName) => Err(VeloqError::Refused {
                    msg: SavedError::EmptyName.to_string(),
                }),
                Err(error) => Err(VeloqError::database(error.to_string())),
            }
        })?
    }

    /// The builder's read of an entry's own strength workout, or an empty build
    /// for no id. Nothing is stored.
    fn read_plan_strength_build(
        &self,
        workout_id: Option<String>,
    ) -> Result<FfiStrengthBuild, VeloqError> {
        with_reader(|conn| plan_sets_build(conn, workout_id.as_deref()))?
    }

    /// Write a strength workout a plan entry will own, from the builder's
    /// exercises and groups, and answer its id. The entry takes it through its
    /// draft's `workout_id`. A built one no entry takes is dropped by
    /// `discard_unused_plan_workout`. `now` is epoch seconds.
    fn write_plan_strength_workout(
        &self,
        name: String,
        exercises: Vec<crate::remote::protocol::FfiLinkDraftExercise>,
        groups: Vec<crate::remote::protocol::FfiLinkDraftGroup>,
        now: f64,
    ) -> Result<String, VeloqError> {
        with_engine(|engine| {
            let unit = crate::persistence::strength_sessions::athlete_weight_unit_on(&engine.db)
                .map_err(|e| VeloqError::database(e.to_string()))?;
            let (exercises, groups) =
                crate::remote::protocol::session_parts(exercises, groups, unit);
            crate::persistence::plan_workouts::write_sets(
                &engine.db,
                &name,
                exercises,
                groups,
                crate::ffi_types::int_from_wire(now),
            )
            .map(|workout| workout.id)
            .map_err(refusal)
        })?
    }

    /// Drop a workout built for an entry that did not take it. One an entry
    /// holds is kept.
    fn discard_unused_plan_workout(&self, workout_id: String) -> Result<(), VeloqError> {
        with_engine(|engine| {
            crate::persistence::plan_workouts::discard_unused(&engine.db, &workout_id)
                .map_err(|e| VeloqError::database(e.to_string()))
        })?
    }

    /// Save a workout built on the phone as a saved lift and answer its id.
    /// With `id` it replaces that one. Every set is planned and none done, a
    /// known exercise and a name are needed, and no live session is touched.
    /// `now` is epoch seconds.
    fn save_strength_workout_draft(
        &self,
        id: Option<String>,
        name: String,
        exercises: Vec<crate::remote::protocol::FfiLinkDraftExercise>,
        groups: Vec<crate::remote::protocol::FfiLinkDraftGroup>,
        now: f64,
    ) -> Result<String, VeloqError> {
        with_engine(|engine| {
            let unit = crate::persistence::strength_sessions::athlete_weight_unit_on(&engine.db)
                .map_err(|e| VeloqError::database(e.to_string()))?;
            let (exercises, groups) =
                crate::remote::protocol::session_parts(exercises, groups, unit);
            match engine.save_strength_draft(
                id.as_deref(),
                &name,
                exercises,
                groups,
                crate::ffi_types::int_from_wire(now),
            ) {
                Ok(saved) => Ok(saved.id),
                Err(
                    error @ (SavedError::EmptyName
                    | SavedError::UnknownExercise { .. }
                    | SavedError::NoSuchWorkout(_)),
                ) => Err(refusal(error.to_string())),
                Err(error) => Err(VeloqError::database(error.to_string())),
            }
        })?
    }

    /// One exercise's best set per session and estimated one-rep-max trend. The exercise is
    /// its category and name; `exercise_name` is absent for sets recorded with none.
    fn get_exercise_detail_data(
        &self,
        exercise_category: u16,
        exercise_name: Option<u16>,
    ) -> Result<crate::FfiExerciseDetailData, VeloqError> {
        with_reader(|conn| {
            crate::persistence::screens::exercise_detail_data(
                conn,
                exercise_category,
                exercise_name,
            )
        })?
    }

    /// The exercise picker's list, narrowed by equipment, region, muscle and a typed query
    /// and ordered by what the athlete does. `after_category` and `after_name` name the
    /// exercise just done, whose usual followers lead; unknown filter words match nothing.
    // The FFI signature, which takes each field as its own argument.
    #[allow(clippy::too_many_arguments)]
    fn get_exercise_picker_data(
        &self,
        equipment: Vec<String>,
        region: Option<String>,
        muscle: Option<String>,
        query: String,
        after_category: Option<u16>,
        after_name: Option<u16>,
        now: f64,
    ) -> Result<crate::FfiExercisePickerData, VeloqError> {
        with_reader(|conn| {
            crate::persistence::screens::exercise_picker_data(
                conn,
                &equipment,
                region.as_deref(),
                muscle.as_deref(),
                &query,
                after_category.zip(after_name),
                crate::ffi_types::int_from_wire(now),
            )
        })?
    }

    /// Get cached exercise sets for an activity (from SQLite).
    /// Returns empty vec if not yet downloaded/parsed.
    fn get_exercise_sets(&self, activity_id: String) -> Result<FfiExerciseSession, VeloqError> {
        with_reader_try(|conn| exercise_session_from(conn, &activity_id))
    }

    /// Set the exercise of the given sets of a watch session, and return the
    /// session as `get_exercise_sets` reads it. A session recorded on the
    /// phone, or a set the session lacks, is refused and nothing changes.
    fn correct_exercise_sets(
        &self,
        activity_id: String,
        set_orders: Vec<u32>,
        category: u16,
        name: Option<u16>,
    ) -> Result<FfiExerciseSession, VeloqError> {
        with_engine(|engine| {
            correct_session(&engine.db, &activity_id, &set_orders, category, name)
        })?
    }

    /// Answer the open question of the lift `activity_id`: `add` puts the
    /// watch's extra sets in with their reps blank, otherwise the phone's sets
    /// are kept. Either closes the question for that file. Answers whether a
    /// set was added.
    fn answer_watch_question(
        &self,
        activity_id: String,
        add: bool,
        files_root: String,
    ) -> Result<bool, VeloqError> {
        use crate::persistence::strength_sessions::RecordedEditError as E;
        crate::net::upload_recording::set_files_root(&files_root);
        let files_root = crate::net::transport::strip_file_scheme(&files_root).to_string();
        let answer = with_engine(|engine| {
            engine.answer_watch_question(&activity_id, add, std::path::Path::new(&files_root))
        })?;
        match answer {
            Ok(added) => {
                observer::notify(Announcement::ActivitiesStored);
                if added {
                    crate::net::upload_schedule::ask_for_sweep();
                }
                Ok(added)
            }
            Err(error @ E::NotRecorded) => Err(VeloqError::NotFound {
                msg: error.to_string(),
            }),
            Err(error @ (E::UnknownSet(_) | E::InvalidValue | E::LastSet)) => {
                Err(VeloqError::Refused {
                    msg: error.to_string(),
                })
            }
            Err(error) => Err(VeloqError::database(error.to_string())),
        }
    }

    /// Correct a lift recorded on the phone: a set's reps, weight or side, the
    /// exercise of some sets, a set removed or a set added. The session, its
    /// library rows and its file under `files_root` take the change together, and
    /// a lift whose upload landed owes intervals.icu the new file. Returns the
    /// session as `get_exercise_sets` reads it. A refusal changes nothing.
    fn edit_recorded_strength_set(
        &self,
        activity_id: String,
        edit: crate::FfiRecordedSetEdit,
        files_root: String,
    ) -> Result<FfiExerciseSession, VeloqError> {
        use crate::persistence::strength_sessions::RecordedEditError as E;
        crate::net::upload_recording::set_files_root(&files_root);
        let files_root = crate::net::transport::strip_file_scheme(&files_root).to_string();
        let answer = with_engine(|engine| {
            engine
                .edit_recorded_strength_set(
                    &activity_id,
                    &edit.into(),
                    std::path::Path::new(&files_root),
                )
                .map(|owes| (owes, exercise_session_from(&engine.db, &activity_id)))
        })?;
        match answer {
            Ok((owes, session)) => {
                let session = session?;
                observer::notify(Announcement::ActivitiesStored);
                if owes {
                    crate::net::upload_schedule::ask_for_sweep();
                }
                Ok(session)
            }
            Err(error @ E::NotRecorded) => Err(VeloqError::NotFound {
                msg: error.to_string(),
            }),
            Err(error @ (E::UnknownSet(_) | E::InvalidValue | E::LastSet)) => {
                Err(VeloqError::Refused {
                    msg: error.to_string(),
                })
            }
            Err(error) => Err(VeloqError::database(error.to_string())),
        }
    }

    /// Put the given sets back to the exercise the watch wrote, and return the
    /// session as `get_exercise_sets` reads it.
    fn revert_exercise_corrections(
        &self,
        activity_id: String,
        set_orders: Vec<u32>,
    ) -> Result<FfiExerciseSession, VeloqError> {
        with_engine(|engine| revert_session(&engine.db, &activity_id, &set_orders))?
    }

    /// Check if FIT file has been processed for this activity.
    fn is_fit_processed(&self, activity_id: String) -> Result<bool, VeloqError> {
        with_reader_try(|conn| pooled::is_fit_processed(conn, &activity_id))
    }

    /// Start a FIT download for one activity, parse what its sport reads from
    /// it, its exercise sets or its lengths, and store that. Returns the start
    /// verdict and any backoff deadline.
    ///
    /// Nothing is returned to the caller: the download ran on the JS thread
    /// before, so a black-hole network froze the UI for as long as the request
    /// took. The sets land in SQLite and are read back through
    /// `get_exercise_sets`, the same path a cache hit takes.
    fn fetch_and_parse_exercise_sets(
        &self,
        activity_id: String,
    ) -> crate::persistence::start::FfiStartResult {
        if let Some(started) = settle_demo_fit(&activity_id) {
            return started;
        }
        info!("[Strength] Fetching FIT file for {}", activity_id);
        sync::spawn_once(
            JobKey::new("fit", &[&activity_id]),
            Intent::User,
            move |install, session| async move {
                let fetcher = ActivityFetcher::with_session(session);
                let Some(upstream) = sync::upstream_id(install, &activity_id).await else {
                    return Ok(());
                };
                // A card the athlete has open is waiting on this one.
                let downloaded = fetcher
                    .download_fit_file(&upstream, crate::net::governor::Lane::Interactive)
                    .await;
                settle_fit_download(install, &activity_id, downloaded).await
            },
        )
    }

    /// Every strength activity owed a FIT download: a `WeightTraining` activity
    /// with no recorded outcome, newest first.
    fn get_unprocessed_strength_ids(&self) -> Result<Vec<String>, VeloqError> {
        with_reader_try(pooled::unprocessed_strength_queue)
    }

    /// Start FIT downloads for every activity the engine's queue owes one, of
    /// every sport that reads its file, newest first. Returns the start verdict
    /// and any backoff deadline, and `NotOwed` when the queue is empty.
    ///
    /// The queue is read here rather than handed in: the caller used to read
    /// the strength queue and pass it straight back, and a sport the caller
    /// did not know about never reached the download. Runs in the background
    /// because the loop is one request per activity.
    fn batch_fetch_owed_fit_files(&self) -> crate::persistence::start::FfiStartResult {
        let owed = match with_reader(pooled::owed_fit_queue) {
            Ok(Ok(owed)) => owed,
            Ok(Err(e)) => {
                log::error!("[FIT] Failed to read the owed queue: {}", e);
                return crate::persistence::start::FfiStartOutcome::NotReady.into();
            }
            Err(_) => return crate::persistence::start::FfiStartOutcome::NotReady.into(),
        };
        if owed.is_empty() {
            // An empty queue is not a refusal to work, it is no work.
            return crate::persistence::start::FfiStartOutcome::NotOwed.into();
        }

        info!(
            "[FIT] Batch fetching FIT files for {} activities",
            owed.len()
        );

        sync::spawn_once(
            JobKey::new("fit", &["batch"]),
            Intent::Backfill,
            move |install, session| async move {
                let athlete_id = session.account().to_string();
                let fetcher = ActivityFetcher::with_session(session);
                let total = owed.len();
                let parsed = drain_fit_batch_with(
                    &owed,
                    || sync::still_signed_in(&athlete_id),
                    |activity_id| {
                        let fetcher = &fetcher;
                        async move {
                            let Some(upstream) = sync::upstream_id(install, &activity_id).await
                            else {
                                return Ok(false);
                            };
                            match fetcher
                                .download_fit_file(&upstream, crate::net::governor::Lane::Backfill)
                                .await
                            {
                                Ok(data) => {
                                    store_parsed_fit(install, &activity_id, &data).await;
                                    Ok(true)
                                }
                                Err(NetError::Unauthorized) => Err(NetError::Unauthorized),
                                Err(e) => {
                                    let _ = settle_failed_download(install, &activity_id, e).await;
                                    Ok(false)
                                }
                            }
                        }
                    },
                )
                .await?;

                info!("[FIT] Batch complete: {}/{} downloaded", parsed, total);
                Ok(())
            },
        )
    }

    /// Get aggregated strength training volume for a date range.
    /// Credits sets, reps and volume to each muscle: primary=1.0, secondary=0.5.
    /// Timestamps are Unix seconds.
    /// Everything the strength tab paints with, over the chosen period and the
    /// trailing weeks behind the progression charts.
    ///
    /// The four aggregates it carries all read the same rows: the period
    /// summary, the exercises behind every muscle, and one summary per week
    /// with the ranking across them. Three separate reads meant three passes
    /// over one window, and the exercise list meant one more for every muscle a
    /// finger crossed.
    fn get_screen_data(
        &self,
        start_ts: f64,
        end_ts: f64,
        week_ranges: Vec<FfiTimestampRange>,
    ) -> Result<crate::FfiStrengthScreenData, VeloqError> {
        let start_ts = crate::ffi_types::int_from_wire(start_ts);
        let end_ts = crate::ffi_types::int_from_wire(end_ts);
        with_reader(|conn| strength_screen_from(conn, start_ts, end_ts, week_ranges))?
    }

    /// Check if there are any strength activities with exercise data.
    fn has_strength_data(&self) -> Result<bool, VeloqError> {
        with_reader(|conn| {
            let count = pooled::strength_activity_count(conn)?;
            Ok(count > 0)
        })?
    }

    /// Get aggregated muscle groups for an activity.
    /// Returns slugs matching react-native-body-highlighter format.
    fn get_muscle_groups(&self, activity_id: String) -> Result<Vec<FfiMuscleGroup>, VeloqError> {
        with_reader(|conn| {
            let sets = pooled::exercise_sets(conn, &activity_id)?;

            let groups = muscles::aggregate_muscle_groups(&sets);
            Ok(groups
                .into_iter()
                .map(|g| FfiMuscleGroup {
                    slug: g.slug,
                    intensity: g.intensity,
                })
                .collect())
        })?
    }

    /// Per-activity muscle detail: groups exercise sets by display name,
    /// classifies primary/secondary role, returns totals + sorted exercise
    /// list. Replaces the group-by/reduce loop in `useMuscleDetail.ts`.
    fn get_muscle_detail(
        &self,
        activity_id: String,
        muscle_slug: String,
    ) -> Result<FfiMuscleGroupDetail, VeloqError> {
        with_reader(|conn| muscle_detail_from(conn, &activity_id, &muscle_slug))?
    }
}

/// What the watch's own file offers the sets of `recorded`. The file is read as
/// each source kept it, since the phone's own file holds the session's sets and
/// not the watch's. Empty when no kept file names the session.
fn watch_offers_for(
    conn: &rusqlite::Connection,
    key: &str,
    recorded: &crate::persistence::strength_sessions::StrengthSession,
) -> Vec<crate::FfiWatchSetOffer> {
    let files = crate::persistence::originals::kept_files_of(conn, key).unwrap_or_default();
    let lift = files
        .into_iter()
        .filter(|(source, _)| *source != crate::persistence::SourceKind::Phone)
        .filter_map(|(_, bytes)| {
            crate::fit::parse::parse_fit_watch_lift(&bytes)
                .ok()
                .flatten()
        })
        .find(|lift| lift.session_id == recorded.id);
    let Some(lift) = lift else {
        return Vec::new();
    };
    crate::strength::watch_link::watch_offers(recorded, &lift.active_sets)
        .into_iter()
        .map(|offer| crate::FfiWatchSetOffer {
            set_order: offer.set_order,
            reps: offer.reps,
            weight_kg: offer.weight_kg,
        })
        .collect()
}

/// One session's cached sets with their totals, empty when none are stored.
/// The phone's read and the link's are this one.
pub(crate) fn exercise_session_from(
    conn: &rusqlite::Connection,
    activity_id: &str,
) -> rusqlite::Result<FfiExerciseSession> {
    let sets = pooled::exercise_sets(conn, activity_id)?;
    let mut sets = sets_to_ffi(activity_id, &sets);
    let recorded =
        crate::persistence::strength_sessions::finished_session_claiming(conn, activity_id)?;
    if let Some(recorded) = &recorded {
        let sides = crate::persistence::strength_sessions::working_sides(recorded);
        for set in &mut sets {
            set.side = sides.get(set.set_order as usize).cloned().flatten();
        }
    }
    let mut session = summarise_session(sets);
    session.phone_recorded = recorded.is_some();
    if let Some(recorded) = &recorded {
        session.uploaded = recorded.intervals_id.is_some();
        let (owed, parked): (bool, Option<String>) = conn
            .query_row(
                "SELECT file_replace_owed > 0, file_replace_parked FROM strength_sessions
                 WHERE id = ?1",
                [&recorded.id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?
            .unwrap_or((false, None));
        session.replacement_owed = session.uploaded && owed && parked.is_none();
        session.replacement_parked = parked.filter(|_| session.uploaded && owed);
        session.watch_offers = watch_offers_for(conn, activity_id, recorded);
    }
    Ok(session)
}

/// Convert internal FitExerciseSet to FFI-safe FfiExerciseSet with display names.
pub(crate) fn sets_to_ffi(activity_id: &str, sets: &[fit::FitExerciseSet]) -> Vec<FfiExerciseSet> {
    sets.iter()
        .map(|s| FfiExerciseSet {
            activity_id: activity_id.to_string(),
            set_order: s.set_order,
            exercise_category: s.exercise_category,
            exercise_name: s.exercise_name,
            display_name: muscles::exercise_display_name(s.exercise_category, s.exercise_name),
            set_type: s.set_type,
            repetitions: s.repetitions,
            weight_kg: s.weight_kg,
            duration_secs: s.duration_secs,
            start_time: s.start_time.map(|time| time as f64),
            recorded_display_name: s
                .corrected_from
                .map(|(category, name)| muscles::exercise_display_name(category, name)),
            side: s.side.map(|side| side.stored().to_string()),
        })
        .collect()
}

/// Change the exercise of the given sets of a watch session and read the
/// session back.
pub(crate) fn correct_session(
    conn: &rusqlite::Connection,
    activity_id: &str,
    set_orders: &[u32],
    category: u16,
    name: Option<u16>,
) -> Result<FfiExerciseSession, VeloqError> {
    crate::persistence::exercise_corrections::correct(
        conn,
        activity_id,
        set_orders,
        category,
        name,
    )
    .map_err(|e| VeloqError::database(e.to_string()))?;
    let session = exercise_session_from(conn, activity_id).map_err(VeloqError::from)?;
    observer::notify(Announcement::ActivitiesStored);
    Ok(session)
}

/// Put the given sets back to the exercise the watch wrote and read the
/// session back.
pub(crate) fn revert_session(
    conn: &rusqlite::Connection,
    activity_id: &str,
    set_orders: &[u32],
) -> Result<FfiExerciseSession, VeloqError> {
    crate::persistence::exercise_corrections::revert(conn, activity_id, set_orders)?;
    let session = exercise_session_from(conn, activity_id).map_err(VeloqError::from)?;
    observer::notify(Announcement::ActivitiesStored);
    Ok(session)
}

/// What the strength cards of a feed paint, for a batch of activity ids: one
/// row per strength activity among them, in request order. Any other sport, and
/// an id the library does not hold, has no row. A database failure leaves the
/// activity without one, which draws as an ordinary card.
pub(crate) fn strength_cards(
    conn: &rusqlite::Connection,
    activity_ids: &[String],
) -> Vec<FfiStrengthCardSummary> {
    let card = |id: &String| -> rusqlite::Result<Option<FfiStrengthCardSummary>> {
        let Some(processed) = pooled::strength_outcome(conn, id)? else {
            return Ok(None);
        };
        let sets = pooled::exercise_sets(conn, id)?;
        Ok(Some(strength_card_summary(id, &sets, processed)))
    };
    activity_ids
        .iter()
        .filter_map(|id| {
            card(id).unwrap_or_else(|e| {
                log::warn!("[Strength] Card summary for {} unreadable: {}", id, e);
                None
            })
        })
        .collect()
}

/// The one rule for what a feed card shows of a session: the session's own
/// totals, and the muscles from the same sets, so the two cannot be read apart.
/// `processed` is the FIT outcome row, which settles an activity with no sets.
pub(crate) fn strength_card_summary(
    activity_id: &str,
    sets: &[fit::FitExerciseSet],
    processed: bool,
) -> FfiStrengthCardSummary {
    let session = summarise_session(sets_to_ffi(activity_id, sets));
    FfiStrengthCardSummary {
        activity_id: activity_id.to_string(),
        settled: processed || !sets.is_empty(),
        active_set_count: session.active_set_count,
        exercise_count: session.exercise_count,
        total_volume_kg: session.total_volume_kg,
        muscles: muscles::aggregate_muscle_groups(sets)
            .into_iter()
            .map(|g| FfiMuscleGroup {
                slug: g.slug,
                intensity: g.intensity,
            })
            .collect(),
    }
}

#[cfg(test)]
#[path = "tests/strength_history.rs"]
mod history_tests;

/// One activity's muscle detail, on a connection the caller holds.
pub(crate) fn muscle_detail_from(
    conn: &rusqlite::Connection,
    activity_id: &str,
    muscle_slug: &str,
) -> Result<crate::FfiMuscleGroupDetail, VeloqError> {
    let sets = pooled::exercise_sets(conn, activity_id)?;
    Ok(aggregate_muscle_detail(muscle_slug, &sets))
}

/// The period and the trailing weeks the strength screen reads, from the
/// phone's wall clock in seconds: the wall-clock-as-UTC space activity dates are
/// stamped in, so no time zone enters. The period is `period_days` days ending
/// on the day of `end_wall` when one is given, else tonight. The weeks are seven days each, oldest first, the last ending tonight,
/// so they meet with no gap and no overlap.
pub(crate) fn screen_windows(
    now_wall: i64,
    period_days: u32,
    end_wall: Option<i64>,
    weeks: u32,
) -> (i64, i64, Vec<FfiTimestampRange>) {
    const DAY: i64 = 86_400;
    let today = now_wall.div_euclid(DAY);
    let (start, end) = crate::clock::trailing_days_bounds(
        end_wall.unwrap_or(now_wall),
        i64::from(period_days.max(1)),
    );
    let ranges = (0..weeks)
        .rev()
        .map(|back| {
            let last_day = today - i64::from(back) * 7;
            FfiTimestampRange {
                start_ts: ((last_day - 6) * DAY) as f64,
                end_ts: (last_day * DAY + DAY - 1) as f64,
            }
        })
        .collect();
    (start, end, ranges)
}

/// The strength screen read over one period and its trailing weeks, on a
/// connection the caller holds.
pub(crate) fn strength_screen_from(
    conn: &rusqlite::Connection,
    start_ts: i64,
    end_ts: i64,
    week_ranges: Vec<FfiTimestampRange>,
) -> Result<crate::FfiStrengthScreenData, VeloqError> {
    let period = pooled::exercise_sets_in_range(conn, start_ts, end_ts)?;

    let weekly = week_ranges
        .into_iter()
        .map(|range| {
            pooled::exercise_sets_in_range(
                conn,
                crate::ffi_types::int_from_wire(range.start_ts),
                crate::ffi_types::int_from_wire(range.end_ts),
            )
            .map(|sets| {
                let mut summary = aggregate_strength_sets(&sets);
                summary.start_ts = range.start_ts;
                summary
            })
            .map_err(VeloqError::from)
        })
        .collect::<Result<Vec<FfiStrengthSummary>, VeloqError>>()?;

    let owed_count = pooled::unprocessed_strength_count_in_range(conn, start_ts, end_ts)?;

    Ok(crate::FfiStrengthScreenData {
        owed_count,
        ..strength_screen_data(&period, weekly)
    })
}

/// One window of strength work for the widget: the strength screen's own
/// aggregation of the same days, so the body is shaded the same on both, and
/// the sessions that worked each muscle, read off the same sets.
pub(crate) fn widget_strength_window(
    conn: &rusqlite::Connection,
    start_ts: i64,
    end_ts: i64,
) -> Result<crate::WidgetStrengthWindow, VeloqError> {
    let sets = pooled::exercise_sets_in_range(conn, start_ts, end_ts)?;
    let owed_count = pooled::unprocessed_strength_count_in_range(conn, start_ts, end_ts)?;
    Ok(crate::WidgetStrengthWindow {
        summary: aggregate_strength_sets(&sets),
        owed_count,
        muscle_sessions: muscle_session_counts(&sets),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::observer::{recorder::Recorder, set_observer};
    use crate::test_globals::{init_global_engine, serial_global_state};

    #[test]
    fn the_engine_ranks_the_incline_dumbbell_press_first_from_a_handed_table() {
        let target = "incline_dumbbell_bench_press";
        let manager = StrengthManager::new();
        manager.set_exercise_labels(HashMap::from([(
            target.to_string(),
            "Développé incliné aux haltères".to_string(),
        )]));
        let relevance = HashMap::from([(target.to_string(), 10.0)]);
        let english = crate::strength::labels::search("db incline", &relevance);
        let local = crate::strength::labels::search("developpe halteres", &relevance);
        assert_eq!(english[0], target);
        assert_eq!(local[0], target);
    }

    fn watch_set(order: u32, exercise: (u16, u16)) -> fit::FitExerciseSet {
        fit::FitExerciseSet {
            set_order: order,
            exercise_category: exercise.0,
            exercise_name: Some(exercise.1),
            set_type: 0,
            repetitions: Some(8),
            weight_kg: Some(40.0),
            duration_secs: None,
            start_time: None,
            corrected_from: None,
            side: None,
        }
    }

    /// A watch session of nine sets, three each of three exercises.
    fn watch_engine() -> (tempfile::TempDir, crate::persistence::PersistentEngine) {
        let dir = tempfile::TempDir::new().unwrap();
        let engine = crate::persistence::PersistentEngine::new(
            dir.path().join("routes.db").to_str().unwrap(),
        )
        .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO activity_metrics
                 (activity_id, name, date, distance, moving_time, elapsed_time,
                  elevation_gain, sport_type)
                 VALUES ('a', 'Weights', 1800000000, 0, 0, 0, 0, 'WeightTraining')",
                [],
            )
            .unwrap();
        let file: Vec<_> = (0..9)
            .map(|order| watch_set(order, [(0, 1), (23, 2), (28, 3)][order as usize / 3]))
            .collect();
        engine.store_exercise_sets("a", &file).unwrap();
        (dir, engine)
    }

    /// Scenario: a watch's file names a side for two sets of a one-arm row and none
    /// for the third, and the session screen reads the stored sets.
    ///
    /// Expected behaviour: each set shows the side its file named, and the third none.
    #[test]
    fn a_watch_set_shows_the_side_its_file_named() {
        let (_dir, engine) = watch_engine();
        let mut file: Vec<_> = (0..3).map(|order| watch_set(order, (23, 2))).collect();
        file[0].side = Some(fit::SetSide::Left);
        file[1].side = Some(fit::SetSide::Right);
        engine.store_exercise_sets("row", &file).unwrap();

        let sides: Vec<_> = exercise_session_from(&engine.db, "row")
            .unwrap()
            .sets
            .into_iter()
            .map(|set| set.side)
            .collect();
        assert_eq!(
            sides,
            vec![Some("left".to_string()), Some("right".to_string()), None]
        );
    }

    #[test]
    fn a_session_reports_whether_the_phone_recorded_it() {
        let (_dir, engine) = watch_engine();
        assert!(
            !exercise_session_from(&engine.db, "a")
                .unwrap()
                .phone_recorded
        );
        engine
            .db
            .execute(
                "INSERT INTO strength_sessions (id, kind, activity_key, started_at, ended_at, created_at)
                 VALUES ('s1', 'finished', 'a', 1, 2, 3)",
                [],
            )
            .unwrap();
        assert!(
            exercise_session_from(&engine.db, "a")
                .unwrap()
                .phone_recorded
        );
        assert!(
            !exercise_session_from(&engine.db, "other")
                .unwrap()
                .phone_recorded
        );
    }

    #[test]
    fn a_session_reports_its_upload_and_the_replacement_it_owes() {
        let (_dir, engine) = watch_engine();
        engine
            .db
            .execute(
                "INSERT INTO strength_sessions (id, kind, activity_key, started_at, ended_at, created_at)
                 VALUES ('s1', 'finished', 'a', 1, 2, 3)",
                [],
            )
            .unwrap();
        let read = || exercise_session_from(&engine.db, "a").unwrap();
        assert!(!read().uploaded && !read().replacement_owed);
        engine
            .db
            .execute("UPDATE strength_sessions SET intervals_id = 'i1'", [])
            .unwrap();
        assert!(read().uploaded && !read().replacement_owed);
        engine
            .db
            .execute("UPDATE strength_sessions SET file_replace_owed = 1", [])
            .unwrap();
        assert!(read().uploaded && read().replacement_owed);
        assert_eq!(read().replacement_parked, None);
        engine
            .db
            .execute(
                "UPDATE strength_sessions SET file_replace_parked = 'not allowed'",
                [],
            )
            .unwrap();
        let parked = read();
        assert!(
            !parked.replacement_owed,
            "a parked replacement is not still owed"
        );
        assert_eq!(parked.replacement_parked.as_deref(), Some("not allowed"));
    }

    #[test]
    fn correcting_three_sets_returns_the_session_with_the_watch_label_kept() {
        let (_dir, engine) = watch_engine();
        let recorded = exercise_session_from(&engine.db, "a").unwrap();
        let chosen = muscles::exercise_display_name(28, Some(3));

        let session = correct_session(&engine.db, "a", &[3, 4, 5], 28, Some(3)).unwrap();

        for set in &session.sets {
            if (3..=5).contains(&set.set_order) {
                assert_eq!(set.display_name, chosen);
                assert_eq!(
                    set.recorded_display_name.as_deref(),
                    Some(muscles::exercise_display_name(23, Some(2)).as_str())
                );
            } else {
                assert_eq!(set.recorded_display_name, None);
            }
        }
        assert_eq!(session.sets[0].display_name, recorded.sets[0].display_name);
        let read = exercise_session_from(&engine.db, "a").unwrap();
        let shape = |s: &FfiExerciseSession| {
            s.sets
                .iter()
                .map(|x| (x.display_name.clone(), x.recorded_display_name.clone()))
                .collect::<Vec<_>>()
        };
        assert_eq!(shape(&read), shape(&session));
    }

    /// The feed card and the open muscle strip are built from the corrected sets,
    /// and neither is a query, so the write owns telling them.
    #[test]
    fn correcting_and_reverting_a_watch_set_each_announce_after_the_commit() {
        let _guard = serial_global_state();
        let (_dir, engine) = watch_engine();
        let recorder = Recorder::new();
        set_observer(Some(recorder.clone()));

        correct_session(&engine.db, "a", &[3], 28, Some(3)).unwrap();
        crate::observer::flush();
        let after_correct = recorder.events();
        revert_session(&engine.db, "a", &[3]).unwrap();
        crate::observer::flush();
        let after_revert = recorder.events();
        let refused = correct_session(&engine.db, "a", &[99], 28, Some(3));
        crate::observer::flush();
        set_observer(None);

        assert_eq!(after_correct, vec!["activities_stored"]);
        assert_eq!(after_revert, vec!["activities_stored", "activities_stored"]);
        assert!(refused.is_err());
        assert_eq!(recorder.events().len(), 2, "a refusal announces nothing");
    }

    #[test]
    fn reverting_one_corrected_set_clears_its_recorded_label() {
        let (_dir, engine) = watch_engine();
        correct_session(&engine.db, "a", &[3, 4], 28, Some(3)).unwrap();

        let session = revert_session(&engine.db, "a", &[3]).unwrap();

        assert_eq!(session.sets[3].recorded_display_name, None);
        assert_eq!(
            session.sets[3].display_name,
            muscles::exercise_display_name(23, Some(2))
        );
        assert!(session.sets[4].recorded_display_name.is_some());
    }

    #[test]
    fn a_claimed_phone_session_refuses_a_correction_and_keeps_its_sets() {
        let (_dir, engine) = watch_engine();
        engine
            .db
            .execute(
                "INSERT INTO strength_sessions (id, kind, activity_key, started_at, ended_at, created_at)
                 VALUES ('s1', 'finished', 'a', 1, 2, 3)",
                [],
            )
            .unwrap();
        let before = exercise_session_from(&engine.db, "a").unwrap();

        let refused = correct_session(&engine.db, "a", &[3], 28, Some(3));

        assert!(refused.is_err());
        let after = exercise_session_from(&engine.db, "a").unwrap();
        assert_eq!(after.sets.len(), before.sets.len());
        assert!(after.sets.iter().all(|s| s.recorded_display_name.is_none()));
        assert_eq!(after.sets[3].display_name, before.sets[3].display_name);
    }

    /// The reader carries no timer, so an activity that settles without
    /// announcing leaves the strength card waiting for as long as it is open.
    #[test]
    fn test_store_parsed_fit_announces_the_committed_verdict() {
        let _guard = serial_global_state();
        let _tmp = init_global_engine("fit_parsed.db");
        let recorder = Recorder::new();
        set_observer(Some(recorder.clone()));

        // A FIT file carrying no sets settles the activity all the same. On the
        // shared runtime, because the store now hands the write and the
        // announcement to blocking threads rather than parking a worker.
        crate::runtime::block_on(store_parsed_fit(
            crate::persistence::engine_install(),
            "a1",
            &[],
        ));
        crate::observer::flush();
        set_observer(None);

        assert_eq!(recorder.events(), vec!["fit_parsed:a1"]);
        assert!(
            with_engine(|e| e.is_fit_processed("a1").unwrap()).unwrap(),
            "the verdict must be committed before the announcement"
        );
    }

    fn fit_outcome(activity_id: &str) -> Option<String> {
        with_engine(|e| {
            e.db.query_row(
                "SELECT outcome FROM fit_file_status WHERE activity_id = ?",
                [activity_id],
                |row| row.get(0),
            )
            .ok()
        })
        .unwrap()
    }

    /// Scenario: the downloaded FIT fails its CRC check.
    ///
    /// Expected behaviour: the activity is settled as undecodable rather than
    /// as a session with no sets, and the reader is still told it settled.
    #[test]
    fn a_download_that_fails_to_decode_is_not_settled_as_empty() {
        let _guard = serial_global_state();
        let _tmp = init_global_engine("fit_undecodable.db");
        let recorder = Recorder::new();
        set_observer(Some(recorder.clone()));

        let mut file = crate::fit::tests::fit_file(&[(0, 1, 5, &[28])]);
        let last = file.len() - 1;
        file[last] ^= 0xFF;
        crate::runtime::block_on(store_parsed_fit(
            crate::persistence::engine_install(),
            "a4",
            &file,
        ));
        crate::observer::flush();
        set_observer(None);

        assert_eq!(recorder.events(), vec!["fit_parsed:a4"]);
        assert_eq!(fit_outcome("a4").as_deref(), Some("undecodable"));
    }

    /// The same file with its CRC intact decodes, so its sets are stored.
    #[test]
    fn a_download_that_decodes_is_settled_with_its_sets() {
        let _guard = serial_global_state();
        let _tmp = init_global_engine("fit_decodes.db");

        let file = crate::fit::tests::fit_file(&[(0, 1, 5, &[28])]);
        crate::runtime::block_on(store_parsed_fit(
            crate::persistence::engine_install(),
            "a5",
            &file,
        ));

        assert_eq!(fit_outcome("a5").as_deref(), Some("parsed"));
        assert_eq!(
            with_engine(|e| e.get_exercise_sets("a5").unwrap().len()).unwrap(),
            1
        );
    }

    fn add_activity(id: &str, sport: &str) {
        with_engine(|e| {
            e.db.execute(
                "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                     elapsed_time, elevation_gain, sport_type)
                 VALUES (?1, 'n', 0, 0, 0, 0, 0, ?2)",
                rusqlite::params![id, sport],
            )
            .unwrap();
            crate::persistence::ride_sources::hold_stored_rides(&e.db);
        })
        .unwrap();
    }

    fn rows_in(table: &str, activity_id: &str) -> i64 {
        with_engine(|e| {
            e.db.query_row(
                &format!("SELECT COUNT(*) FROM {table} WHERE activity_id = ?1"),
                [activity_id],
                |row| row.get(0),
            )
            .unwrap()
        })
        .unwrap()
    }

    /// Scenario: a pool swim's file is downloaded.
    ///
    /// Expected behaviour: it is read for lengths, not sets, so its five
    /// lengths are stored, it settles parsed and the reader is told.
    #[test]
    fn a_pool_swim_download_is_read_for_its_lengths() {
        let _guard = serial_global_state();
        let _tmp = init_global_engine("fit_pool_swim.db");
        add_activity("swim-1", "Swim");
        let recorder = Recorder::new();
        set_observer(Some(recorder.clone()));

        crate::runtime::block_on(store_parsed_fit(
            crate::persistence::engine_install(),
            "swim-1",
            &crate::fit::pool_swim_fit(),
        ));
        crate::observer::flush();
        set_observer(None);

        assert_eq!(recorder.events(), vec!["fit_parsed:swim-1"]);
        assert_eq!(fit_outcome("swim-1").as_deref(), Some("parsed"));
        assert_eq!(rows_in("swim_lengths", "swim-1"), 5);
        assert_eq!(rows_in("pool_swims", "swim-1"), 1);
        assert_eq!(rows_in("exercise_sets", "swim-1"), 0);
    }

    /// A demo strength session the corpus holds settles from it, as a real one
    /// settles from its file, and one it does not hold is left to the download.
    #[test]
    fn a_demo_strength_session_settles_from_the_corpus_without_a_download() {
        let _guard = serial_global_state();
        let _tmp = init_global_engine("fit_demo_strength.db");
        add_activity("demo-strength-push-0", "WeightTraining");
        add_activity("demo-strength-swim-0", "WeightTraining");
        let recorder = Recorder::new();
        set_observer(Some(recorder.clone()));

        let manager = StrengthManager::new();
        for id in ["demo-strength-push-0", "demo-strength-swim-0"] {
            manager.fetch_and_parse_exercise_sets(id.to_string());
        }
        crate::observer::flush();
        set_observer(None);

        assert_eq!(
            recorder.events(),
            vec!["fit_parsed:demo-strength-push-0".to_string()]
        );
        assert_eq!(
            fit_outcome("demo-strength-push-0").as_deref(),
            Some("parsed")
        );
        assert_eq!(fit_outcome("demo-strength-swim-0"), None);

        let sets = with_reader(|conn| pooled::exercise_sets(conn, "demo-strength-push-0").unwrap())
            .unwrap();
        assert_eq!(
            sets.len(),
            9,
            "bench, shoulder press and plank, three sets each"
        );
    }

    /// The swim reader refuses a broken file the way the strength reader does,
    /// so a swim is never settled empty on a file nobody could read.
    #[test]
    fn a_swim_whose_file_fails_to_decode_is_undecodable() {
        let _guard = serial_global_state();
        let _tmp = init_global_engine("fit_swim_undecodable.db");
        add_activity("swim-3", "Swim");
        let mut file = crate::fit::pool_swim_fit();
        let last = file.len() - 1;
        file[last] ^= 0xFF;

        crate::runtime::block_on(store_parsed_fit(
            crate::persistence::engine_install(),
            "swim-3",
            &file,
        ));

        assert_eq!(fit_outcome("swim-3").as_deref(), Some("undecodable"));
        assert_eq!(rows_in("swim_lengths", "swim-3"), 0);
    }

    /// A settled verdict permanently excludes an activity from the retry paths,
    /// so only a failure that will repeat forever may produce one. Recording a
    /// transport blip or an expired token is what destroyed a user's strength
    /// data with no way back short of wiping the database.
    #[test]
    fn only_a_missing_file_upstream_settles_an_activity() {
        assert!(fit_is_absent_upstream(&NetError::Http {
            status: 404,
            body: String::new(),
        }));
        assert!(fit_is_absent_upstream(&NetError::Http {
            status: 410,
            body: String::new(),
        }));

        for retryable in [
            NetError::Unauthorized,
            NetError::RateLimited,
            NetError::Transport("connection reset".to_string()),
            NetError::Io("read failed".to_string()),
            NetError::Http {
                status: 500,
                body: String::new(),
            },
            NetError::Http {
                status: 403,
                body: String::new(),
            },
        ] {
            assert!(
                !fit_is_absent_upstream(&retryable),
                "{retryable} must leave the activity queued for another attempt"
            );
        }
    }
}

#[cfg(test)]
#[path = "tests/strength_auth.rs"]
mod auth_tests;

#[cfg(test)]
#[path = "tests/strength_pooled.rs"]
mod pooled_tests;
