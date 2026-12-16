//! StrengthManager: FFI object for strength training exercise data, and the
//! FIT intake every sport that reads its file goes through.
//!
//! Downloads FIT files from intervals.icu, parses what the activity's sport
//! reads from them (a strength session's sets, a pool swim's lengths), caches
//! it in SQLite, and returns structured data to TypeScript.

use crate::error::{VeloqError, with_engine, with_reader};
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
use crate::strength::muscles;
use crate::strength::volume::set_volume_kg;
use crate::{
    FfiExerciseContribution, FfiExerciseGroup, FfiExerciseSession, FfiExerciseSet, FfiMuscleGroup,
    FfiMuscleGroupDetail, FfiMuscleVolume, FfiStrengthCardSummary, FfiStrengthProgression,
    FfiStrengthSummary, FfiTimestampRange,
};
use log::info;
use std::collections::HashMap;
use std::sync::Arc;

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
            .map_err(|err| VeloqError::database(format!("{}", err)))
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
            .map_err(|e| VeloqError::database(format!("{}", e)))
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
    let settled = with_engine(|e| -> Result<bool, VeloqError> {
        let to_db = |err: rusqlite::Error| VeloqError::database(format!("{}", err));
        match e.fit_intake(activity_id).map_err(to_db)? {
            FitIntake::PoolSwim => e
                .settle_pool_swim(activity_id, &demo_pool_swim(activity_id))
                .map_err(to_db)
                .map(|()| true),
            FitIntake::Strength => match crate::strength::demo::demo_sets(activity_id) {
                Some(sets) => e
                    .settle_exercise_sets(activity_id, &sets, Origin::INTERVALS)
                    .map_err(to_db)
                    .map(|()| true),
                None => Ok(false),
            },
        }
    });
    match settled {
        Ok(Ok(true)) => {
            observer::notify(Announcement::FitParsed(activity_id.to_string()));
            Some(crate::persistence::start::FfiStartOutcome::Started.into())
        }
        Ok(Ok(false)) => None,
        // Nothing was stored, so the ordinary path answers for it.
        Ok(Err(e)) | Err(e) => {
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
            .map_err(|err| VeloqError::database(format!("{}", err)))
    };
    crate::persistence::with_persistent_engine_for(install, store)
        .ok_or(VeloqError::NotInitialized)??;

    // Every card on the activity reads the verdict, and none carries a timer
    // to find out on its own.
    observer::notify(Announcement::FitParsed(activity_id.to_string()));

    Ok(count)
}

#[uniffi::export]
impl StrengthManager {
    #[uniffi::constructor]
    fn new() -> Arc<Self> {
        Arc::new(Self { _private: () })
    }

    /// Hands the engine the athlete's exercise labels, a catalogue label key to its text.
    /// Called once per language change; it rebuilds the held search and changes the names
    /// exercises are shown under from then on.
    fn set_exercise_labels(&self, labels: HashMap<String, String>) {
        crate::strength::labels::install(labels);
    }

    /// Catalogue label keys best match first for a typed query. `relevance` maps a label
    /// key to how much the athlete does it, larger first; an empty query returns every key.
    fn search_exercises(&self, query: String, relevance: HashMap<String, f64>) -> Vec<String> {
        crate::strength::labels::search(&query, &relevance)
            .into_iter()
            .map(str::to_string)
            .collect()
    }

    /// An activity's strength session as a JSON file to share. `None` when it
    /// holds no set.
    fn strength_session_json(
        &self,
        activity_id: String,
    ) -> Result<Option<crate::persistence::export::strength::StrengthFile>, VeloqError> {
        with_reader(|conn| {
            crate::persistence::export::strength::strength_session_json(conn, &activity_id)
                .map_err(VeloqError::database)
        })?
    }

    /// An activity's strength session as a CSV file to share, one row a set.
    /// `None` when it holds no set.
    fn strength_session_csv(
        &self,
        activity_id: String,
    ) -> Result<Option<crate::persistence::export::strength::StrengthFile>, VeloqError> {
        with_reader(|conn| {
            crate::persistence::export::strength::strength_session_csv(conn, &activity_id)
                .map_err(VeloqError::database)
        })?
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
                now as i64,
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

    /// One exercise's best set per session and estimated one-rep-max trend.
    fn get_exercise_detail_data(
        &self,
        exercise_category: u16,
    ) -> Result<crate::FfiExerciseDetailData, VeloqError> {
        with_reader(|conn| {
            crate::persistence::screens::exercise_detail_data(conn, exercise_category)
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
                now as i64,
            )
        })?
    }

    /// Get cached exercise sets for an activity (from SQLite).
    /// Returns empty vec if not yet downloaded/parsed.
    fn get_exercise_sets(&self, activity_id: String) -> Result<FfiExerciseSession, VeloqError> {
        with_reader(|conn| {
            exercise_session_from(conn, &activity_id)
                .map_err(|e| VeloqError::database(format!("{}", e)))
        })?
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
        with_reader(|conn| {
            pooled::is_fit_processed(conn, &activity_id)
                .map_err(|e| VeloqError::database(format!("{}", e)))
        })?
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
        with_reader(|conn| {
            pooled::unprocessed_strength_queue(conn)
                .map_err(|e| VeloqError::database(format!("{}", e)))
        })?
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
            let count = pooled::strength_activity_count(conn)
                .map_err(|e| VeloqError::database(format!("{}", e)))?;
            Ok(count > 0)
        })?
    }

    /// Get aggregated muscle groups for an activity.
    /// Returns slugs matching react-native-body-highlighter format.
    fn get_muscle_groups(&self, activity_id: String) -> Result<Vec<FfiMuscleGroup>, VeloqError> {
        with_reader(|conn| {
            let sets = pooled::exercise_sets(conn, &activity_id)
                .map_err(|e| VeloqError::database(format!("{}", e)))?;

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

/// One session's cached sets with their totals, empty when none are stored.
/// The phone's read and the link's are this one.
pub(crate) fn exercise_session_from(
    conn: &rusqlite::Connection,
    activity_id: &str,
) -> rusqlite::Result<FfiExerciseSession> {
    let sets = pooled::exercise_sets(conn, activity_id)?;
    let mut session = summarise_session(sets_to_ffi(activity_id, &sets));
    session.phone_recorded = crate::persistence::strength_sessions::claims(conn, activity_id)?;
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
    exercise_session_from(conn, activity_id).map_err(|e| VeloqError::database(e.to_string()))
}

/// Put the given sets back to the exercise the watch wrote and read the
/// session back.
pub(crate) fn revert_session(
    conn: &rusqlite::Connection,
    activity_id: &str,
    set_orders: &[u32],
) -> Result<FfiExerciseSession, VeloqError> {
    crate::persistence::exercise_corrections::revert(conn, activity_id, set_orders)
        .map_err(|e| VeloqError::database(e.to_string()))?;
    exercise_session_from(conn, activity_id).map_err(|e| VeloqError::database(e.to_string()))
}

/// The one rule for what a session's active sets, exercise groups and totals
/// are. Rest, warmup and cooldown sets (`set_type != STORED_ACTIVE`) never count.
pub fn summarise_session(sets: Vec<FfiExerciseSet>) -> FfiExerciseSession {
    let mut groups: Vec<FfiExerciseGroup> = Vec::new();
    let mut names = std::collections::HashSet::new();
    let mut active_set_count = 0u32;
    let mut total_volume_kg = 0.0;
    let mut total_duration_secs = 0.0;

    for set in sets
        .iter()
        .filter(|s| s.set_type == crate::fit::STORED_ACTIVE)
    {
        active_set_count += 1;
        total_volume_kg += set_volume_kg(set.weight_kg, set.repetitions);
        total_duration_secs += set.duration_secs.unwrap_or(0.0);
        names.insert(set.display_name.clone());
        match groups.last_mut() {
            Some(g) if g.name == set.display_name => {
                add_to_group(g, set);
            }
            _ => groups.push(FfiExerciseGroup {
                name: set.display_name.clone(),
                exercise_category: set.exercise_category,
                sets: vec![set.clone()],
                best_set: set
                    .weight_kg
                    .filter(|weight| weight.is_finite())
                    .map(|_| set.clone()),
                rest_seconds: Vec::new(),
                has_reps: set.repetitions.is_some(),
                has_weight: set.weight_kg.is_some(),
                has_time: set.duration_secs.is_some(),
                best_set_stands_out: false,
            }),
        }
    }

    for group in &mut groups {
        group.best_set_stands_out = group.best_set.as_ref().is_some_and(|best| {
            group
                .sets
                .iter()
                .any(|s| s.weight_kg != best.weight_kg || s.repetitions != best.repetitions)
        });
    }

    FfiExerciseSession {
        sets,
        groups,
        active_set_count,
        exercise_count: names.len() as u32,
        total_volume_kg,
        total_duration_secs,
        phone_recorded: false,
    }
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

fn add_to_group(group: &mut FfiExerciseGroup, set: &FfiExerciseSet) {
    if let Some(previous) = group.sets.last()
        && let (Some(start), Some(next)) = (previous.start_time, set.start_time)
    {
        let end = start + previous.duration_secs.unwrap_or(0.0);
        if next >= end {
            group.rest_seconds.push(next - end);
        }
    }
    if let Some(weight) = set.weight_kg.filter(|weight| weight.is_finite()) {
        let best = group.best_set.as_ref();
        if best.is_none_or(|current| {
            weight > current.weight_kg.unwrap_or(0.0)
                || (weight == current.weight_kg.unwrap_or(0.0)
                    && set.repetitions.unwrap_or(0) > current.repetitions.unwrap_or(0))
        }) {
            group.best_set = Some(set.clone());
        }
    }
    group.has_reps |= set.repetitions.is_some();
    group.has_weight |= set.weight_kg.is_some();
    group.has_time |= set.duration_secs.is_some();
    group.sets.push(set.clone());
}

#[cfg(test)]
#[path = "tests/strength_history.rs"]
mod history_tests;

#[cfg(test)]
#[path = "tests/strength_shade.rs"]
mod shade_tests;

struct MuscleContribution {
    sets: f64,
    reps: f64,
    volume_kg: f64,
}

fn muscle_contribution(set: &fit::FitExerciseSet, intensity: u8) -> MuscleContribution {
    let share = match intensity {
        2 => 1.0,
        1 => 0.5,
        _ => 0.0,
    };
    MuscleContribution {
        sets: share,
        reps: f64::from(set.repetitions.unwrap_or(0)) * share,
        volume_kg: set_volume_kg(set.weight_kg, set.repetitions) * share,
    }
}

/// The number of shades the body diagram steps through, one per colour of
/// the strength ramp the front end draws them in.
pub const DIAGRAM_SHADES: u8 = 5;

/// A muscle's body-diagram shade: the first step of `diagram_shade_ceilings`
/// that covers its weighted sets. Every trained muscle is at least the
/// lightest shade, so none drawn disappears.
pub fn diagram_shade(weighted_sets: f64, max_weighted_sets: f64) -> u8 {
    if max_weighted_sets <= 0.0 || !weighted_sets.is_finite() {
        return 1;
    }
    let ceilings = diagram_shade_ceilings(max_weighted_sets);
    let step = ceilings
        .iter()
        .position(|&ceiling| weighted_sets <= ceiling)
        .unwrap_or(ceilings.len() - 1);
    step as u8 + 1
}

/// The most weighted sets each shade covers, lightest first. The ceilings are
/// `DIAGRAM_SHADES` multiples of one step, the smallest of 1, 2, 2.5 or 5
/// times a power of ten whose last ceiling reaches the maximum, so the key
/// reads in round numbers. A maximum that is zero, negative or not finite
/// covers no sets at any shade.
pub fn diagram_shade_ceilings(max_weighted_sets: f64) -> Vec<f64> {
    if !(max_weighted_sets.is_finite() && max_weighted_sets > 0.0) {
        return vec![0.0; usize::from(DIAGRAM_SHADES)];
    }
    let parts = f64::from(DIAGRAM_SHADES);
    let exponent = (max_weighted_sets / parts).log10().floor() as i32;
    let step = [exponent - 1, exponent, exponent + 1]
        .into_iter()
        .flat_map(|power| {
            [1.0, 2.0, 2.5, 5.0]
                .into_iter()
                .map(move |mantissa| mantissa * 10f64.powi(power))
        })
        .find(|step| step * parts >= max_weighted_sets * (1.0 - 1e-12))
        .unwrap_or(max_weighted_sets / parts);
    (1..=DIAGRAM_SHADES)
        .map(|k| (step * f64::from(k) * 1e6).round() / 1e6)
        .collect()
}

/// Aggregate a slice of (activity_id, exercise_set) into a strength summary.
/// It takes the rows rather than the engine, so the screen read aggregates
/// every window it was asked for under one lock.
pub fn aggregate_strength_sets(sets: &[(String, fit::FitExerciseSet)]) -> FfiStrengthSummary {
    struct MuscleAgg {
        primary_sets: u32,
        secondary_sets: u32,
        total_reps: f64,
        volume_kg: f64,
        exercise_names: std::collections::HashSet<String>,
    }

    let mut activity_ids = std::collections::HashSet::new();
    let mut total_active_sets: u32 = 0;
    let mut muscle_map: HashMap<String, MuscleAgg> = HashMap::new();

    for (activity_id, set) in sets {
        activity_ids.insert(activity_id.clone());
        total_active_sets += 1;

        let display_name = muscles::exercise_display_name(set.exercise_category, set.exercise_name);
        let muscles = muscles::exercise_muscle_groups(set.exercise_category);

        for muscle in &muscles {
            let agg = muscle_map.entry(muscle.slug.clone()).or_insert(MuscleAgg {
                primary_sets: 0,
                secondary_sets: 0,
                total_reps: 0.0,
                volume_kg: 0.0,
                exercise_names: std::collections::HashSet::new(),
            });

            agg.exercise_names.insert(display_name.clone());

            let contribution = muscle_contribution(set, muscle.intensity);
            if muscle.intensity == 2 {
                agg.primary_sets += 1;
            } else {
                agg.secondary_sets += 1;
            }
            agg.total_reps += contribution.reps;
            agg.volume_kg += contribution.volume_kg;
        }
    }

    let mut muscle_volumes: Vec<FfiMuscleVolume> = muscle_map
        .into_iter()
        .map(|(slug, agg)| {
            let weighted_sets = agg.primary_sets as f64 + agg.secondary_sets as f64 * 0.5;
            let mut names: Vec<String> = agg.exercise_names.into_iter().collect();
            names.sort();
            FfiMuscleVolume {
                slug,
                primary_sets: agg.primary_sets,
                secondary_sets: agg.secondary_sets,
                weighted_sets,
                total_reps: agg.total_reps,
                volume_kg: agg.volume_kg,
                exercise_names: names,
                shade: 1,
            }
        })
        .collect();

    // Ties go by slug, so two reads of one window rank it the same.
    muscle_volumes.sort_by(|a, b| {
        b.weighted_sets
            .total_cmp(&a.weighted_sets)
            .then_with(|| a.slug.cmp(&b.slug))
    });

    let max_weighted_sets = muscle_volumes.first().map_or(0.0, |m| m.weighted_sets);
    for muscle in &mut muscle_volumes {
        muscle.shade = diagram_shade(muscle.weighted_sets, max_weighted_sets);
    }

    let balance = balance_pairs(&muscle_volumes);

    FfiStrengthSummary {
        start_ts: 0.0,
        muscle_volumes,
        activity_count: activity_ids.len() as u32,
        total_sets: total_active_sets,
        balance,
        max_weighted_sets,
        shade_ceilings: diagram_shade_ceilings(max_weighted_sets),
    }
}

/// How many sessions worked each muscle, primarily or secondarily: a session
/// counts once under a muscle however many of its sets reached it.
pub fn muscle_session_counts(sets: &[(String, fit::FitExerciseSet)]) -> HashMap<String, u32> {
    let mut sessions: HashMap<String, std::collections::HashSet<&str>> = HashMap::new();
    for (activity_id, set) in sets {
        for muscle in muscles::exercise_muscle_groups(set.exercise_category) {
            sessions
                .entry(muscle.slug)
                .or_default()
                .insert(activity_id.as_str());
        }
    }
    sessions
        .into_iter()
        .map(|(slug, ids)| (slug, ids.len() as u32))
        .collect()
}

/// Every muscle's exercises over one window, in one pass over the sets.
///
/// A set counts under each muscle its exercise reaches, primary or secondary,
/// and `is_primary` says whether any occurrence worked that muscle primarily.
pub fn exercises_by_muscle(
    sets: &[(String, fit::FitExerciseSet)],
) -> Vec<crate::FfiMuscleExercises> {
    struct ExAgg {
        total_sets: f64,
        total_reps: f64,
        volume_kg: f64,
        activity_ids: std::collections::HashSet<String>,
        has_primary: bool,
    }

    let mut by_muscle: std::collections::HashMap<String, std::collections::HashMap<u16, ExAgg>> =
        std::collections::HashMap::new();

    for (activity_id, set) in sets {
        for muscle in muscles::exercise_muscle_groups(set.exercise_category) {
            let agg = by_muscle
                .entry(muscle.slug.to_string())
                .or_default()
                .entry(set.exercise_category)
                .or_insert(ExAgg {
                    total_sets: 0.0,
                    total_reps: 0.0,
                    volume_kg: 0.0,
                    activity_ids: std::collections::HashSet::new(),
                    has_primary: false,
                });

            let contribution = muscle_contribution(set, muscle.intensity);
            agg.total_sets += contribution.sets;
            agg.total_reps += contribution.reps;
            agg.volume_kg += contribution.volume_kg;
            agg.activity_ids.insert(activity_id.clone());
            if muscle.intensity == 2 {
                agg.has_primary = true;
            }
        }
    }

    let mut muscles: Vec<crate::FfiMuscleExercises> = by_muscle
        .into_iter()
        .map(|(slug, exercise_map)| {
            let mut exercises: Vec<crate::FfiExerciseSummary> = exercise_map
                .into_iter()
                .map(|(category, agg)| {
                    let activity_count = agg.activity_ids.len() as u32;
                    crate::FfiExerciseSummary {
                        exercise_name: muscles::exercise_display_name(category, None),
                        exercise_category: category,
                        total_sets: agg.total_sets,
                        total_reps: agg.total_reps,
                        volume_kg: agg.volume_kg,
                        activity_count,
                        is_primary: agg.has_primary,
                    }
                })
                .collect();

            exercises.sort_by(|a, b| {
                b.activity_count
                    .cmp(&a.activity_count)
                    .then_with(|| b.total_sets.total_cmp(&a.total_sets))
            });

            crate::FfiMuscleExercises {
                muscle_slug: slug,
                exercises,
            }
        })
        .collect();

    // The order is the reader's own, by slug, so two reads of one library agree.
    muscles.sort_by(|a, b| a.muscle_slug.cmp(&b.muscle_slug));
    muscles
}

/// One activity's muscle detail, on a connection the caller holds.
pub(crate) fn muscle_detail_from(
    conn: &rusqlite::Connection,
    activity_id: &str,
    muscle_slug: &str,
) -> Result<crate::FfiMuscleGroupDetail, VeloqError> {
    let sets = pooled::exercise_sets(conn, activity_id)
        .map_err(|err| VeloqError::database(format!("{}", err)))?;
    Ok(aggregate_muscle_detail(muscle_slug, &sets))
}

/// The period and the trailing weeks the strength screen reads, from the
/// phone's wall clock in seconds: the wall-clock-as-UTC space activity dates are
/// stamped in, so no time zone enters. The period is `period_days` days ending
/// tonight. The weeks are seven days each, oldest first, the last ending tonight,
/// so they meet with no gap and no overlap.
pub(crate) fn screen_windows(
    now_wall: i64,
    period_days: u32,
    weeks: u32,
) -> (i64, i64, Vec<FfiTimestampRange>) {
    const DAY: i64 = 86_400;
    let today = now_wall.div_euclid(DAY);
    let (start, end) = crate::clock::trailing_days_bounds(now_wall, i64::from(period_days.max(1)));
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
    let period = pooled::exercise_sets_in_range(conn, start_ts, end_ts)
        .map_err(|err| VeloqError::database(format!("{}", err)))?;

    let weekly = week_ranges
        .into_iter()
        .map(|range| {
            pooled::exercise_sets_in_range(conn, range.start_ts as i64, range.end_ts as i64)
                .map(|sets| {
                    let mut summary = aggregate_strength_sets(&sets);
                    summary.start_ts = range.start_ts;
                    summary
                })
                .map_err(|err| VeloqError::database(format!("{}", err)))
        })
        .collect::<Result<Vec<FfiStrengthSummary>, VeloqError>>()?;

    let owed_count = pooled::unprocessed_strength_count_in_range(conn, start_ts, end_ts)
        .map_err(|err| VeloqError::database(format!("{}", err)))?;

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
    let database = |err: rusqlite::Error| VeloqError::database(format!("{}", err));
    let sets = pooled::exercise_sets_in_range(conn, start_ts, end_ts).map_err(database)?;
    let owed_count =
        pooled::unprocessed_strength_count_in_range(conn, start_ts, end_ts).map_err(database)?;
    Ok(crate::WidgetStrengthWindow {
        summary: aggregate_strength_sets(&sets),
        owed_count,
        muscle_sessions: muscle_session_counts(&sets),
    })
}

/// The strength tab's whole payload, out of the rows already read. The owed
/// count is a read of its own, so the caller sets it.
pub fn strength_screen_data(
    period_sets: &[(String, fit::FitExerciseSet)],
    weekly: Vec<FfiStrengthSummary>,
) -> crate::FfiStrengthScreenData {
    let progressions = strength_progressions_across(&weekly);
    crate::FfiStrengthScreenData {
        summary: aggregate_strength_sets(period_sets),
        exercises: exercises_by_muscle(period_sets),
        weekly,
        progressions,
        owed_count: 0,
    }
}

/// The opposing pairs the balance verdict is read over.
const BALANCE_PAIRS: [(&str, &str, &str); 3] = [
    ("quads_hamstrings", "quadriceps", "hamstring"),
    ("chest_back", "chest", "upper-back"),
    ("biceps_triceps", "biceps", "triceps"),
];

/// Below this many weighted sets across a pair there is nothing to judge: two
/// sets against one is the same ratio as twenty against ten and says far less.
const MIN_BALANCE_SIGNAL: f64 = 4.0;
/// Worth naming, not worth calling wrong.
const WATCH_RATIO: f64 = 1.35;
/// Twice the volume on one side of a pair.
const IMBALANCED_RATIO: f64 = 2.0;

/// Round to one decimal the way the reader did, so the two agree figure for
/// figure.
fn round_to_one(value: f64) -> f64 {
    (value * 10.0).round() / 10.0
}

/// Rank every muscle in `monthly` over `weekly`, oldest week first.
///
/// The trailing two weeks against the leading two. Fewer than four weeks
/// overlaps the two halves rather than refusing, which is what the slices in
/// the reader did, and a muscle absent from a week counts as zero that week.
pub(crate) fn strength_progressions(
    monthly: &FfiStrengthSummary,
    weekly: &[FfiStrengthSummary],
) -> Vec<FfiStrengthProgression> {
    progressions_for(
        monthly.muscle_volumes.iter().map(|m| m.slug.as_str()),
        weekly,
    )
}

/// The same ranking for a caller that has no monthly window, which is the
/// volume screen: the muscles are whichever appear in any of the weeks, most
/// trained across them first. A muscle in no week at all is not a row, so the
/// screen never draws an empty chart for one.
pub(crate) fn strength_progressions_across(
    weekly: &[FfiStrengthSummary],
) -> Vec<FfiStrengthProgression> {
    let mut totals: Vec<(String, f64)> = Vec::new();
    for week in weekly {
        for muscle in &week.muscle_volumes {
            match totals.iter_mut().find(|(slug, _)| slug == &muscle.slug) {
                Some((_, total)) => *total += muscle.weighted_sets,
                None => totals.push((muscle.slug.clone(), muscle.weighted_sets)),
            }
        }
    }
    totals.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));

    progressions_for(totals.iter().map(|(slug, _)| slug.as_str()), weekly)
}

/// One progression per slug given, in the order given.
fn progressions_for<'a>(
    slugs: impl Iterator<Item = &'a str>,
    weekly: &[FfiStrengthSummary],
) -> Vec<FfiStrengthProgression> {
    slugs
        .map(|slug| {
            let weeks: Vec<f64> = weekly
                .iter()
                .map(|week| {
                    round_to_one(
                        week.muscle_volumes
                            .iter()
                            .find(|v| v.slug == slug)
                            .map(|v| v.weighted_sets)
                            .unwrap_or(0.0),
                    )
                })
                .collect();

            let half = |slice: &[f64]| slice.iter().sum::<f64>() / slice.len().max(1) as f64;
            let baseline_average = half(&weeks[..weeks.len().min(2)]);
            let recent_average = half(&weeks[weeks.len().saturating_sub(2)..]);

            let mut change_pct = None;
            let mut trend = "flat";
            if baseline_average > 0.0 {
                let change = (recent_average - baseline_average) / baseline_average * 100.0;
                change_pct = Some(round_to_one(change));
                if change >= 15.0 {
                    trend = "up";
                } else if change <= -15.0 {
                    trend = "down";
                }
            } else if recent_average > 0.0 {
                trend = "up";
            }

            let peak_weighted_sets = weeks.iter().fold(0.0_f64, |peak, week| peak.max(*week));
            let recent_average = round_to_one(recent_average);
            let baseline_average = round_to_one(baseline_average);
            // Over the figures the record reports, so the reading and the card
            // agree number for number.
            let signal_delta =
                crate::stats::signal::signal_delta(recent_average, baseline_average, &weeks);

            FfiStrengthProgression {
                muscle_slug: slug.to_string(),
                weekly_weighted_sets: weeks,
                recent_average,
                baseline_average,
                peak_weighted_sets,
                change_pct,
                trend: trend.to_string(),
                signal_delta,
            }
        })
        .collect()
}

/// The verdict for every pair, trained or not. A pair nobody trained is
/// reported as `insufficient` rather than omitted, so the screen draws the same
/// three rows whatever the month held.
fn balance_pairs(muscle_volumes: &[FfiMuscleVolume]) -> Vec<crate::FfiStrengthBalancePair> {
    let weighted = |slug: &str| -> f64 {
        muscle_volumes
            .iter()
            .find(|m| m.slug == slug)
            .map(|m| round_to_one(m.weighted_sets))
            .unwrap_or(0.0)
    };

    BALANCE_PAIRS
        .iter()
        .map(|(id, left_slug, right_slug)| {
            let left = weighted(left_slug);
            let right = weighted(right_slug);
            let total = left + right;
            let max_side = left.max(right);
            let min_side = left.min(right);

            let ratio = if min_side > 0.0 {
                Some(max_side / min_side)
            } else {
                None
            };

            let status = if total < MIN_BALANCE_SIGNAL {
                "insufficient"
            } else if min_side == 0.0 {
                "one-sided"
            } else if ratio.is_some_and(|r| r >= IMBALANCED_RATIO) {
                "imbalanced"
            } else if ratio.is_some_and(|r| r >= WATCH_RATIO) {
                "watch"
            } else {
                "balanced"
            };

            let dominant_slug = if left == right {
                None
            } else if left > right {
                Some((*left_slug).to_string())
            } else {
                Some((*right_slug).to_string())
            };

            crate::FfiStrengthBalancePair {
                id: (*id).to_string(),
                left_slug: (*left_slug).to_string(),
                right_slug: (*right_slug).to_string(),
                left_weighted_sets: left,
                right_weighted_sets: right,
                dominant_slug,
                ratio,
                status: status.to_string(),
            }
        })
        .collect()
}

/// Group active sets by exercise display name, resolve primary/secondary
/// role per exercise against `muscle_slug`, and return aggregated totals.
/// Skips warmup/cooldown/rest sets (`set_type != STORED_ACTIVE`). Primary role wins
/// over secondary when an exercise has multiple sets with differing roles.
fn aggregate_muscle_detail(
    muscle_slug: &str,
    sets: &[fit::FitExerciseSet],
) -> FfiMuscleGroupDetail {
    struct ExAgg {
        role: String, // "primary" | "secondary"
        sets: f64,
        reps: f64,
        volume_kg: f64,
    }

    let mut by_name: std::collections::BTreeMap<String, ExAgg> = std::collections::BTreeMap::new();

    for set in sets {
        if set.set_type != crate::fit::STORED_ACTIVE {
            continue;
        }
        let muscles = muscles::exercise_muscle_groups(set.exercise_category);
        let hit = muscles.iter().find(|m| m.slug == muscle_slug);
        let Some(muscle) = hit else { continue };

        let role = if muscle.intensity == 2 {
            "primary"
        } else {
            "secondary"
        };

        let name = muscles::exercise_display_name(set.exercise_category, set.exercise_name);
        let contribution = muscle_contribution(set, muscle.intensity);

        let entry = by_name.entry(name).or_insert(ExAgg {
            role: role.to_string(),
            sets: 0.0,
            reps: 0.0,
            volume_kg: 0.0,
        });
        entry.sets += contribution.sets;
        entry.reps += contribution.reps;
        entry.volume_kg += contribution.volume_kg;
        if role == "primary" {
            entry.role = "primary".to_string();
        }
    }

    let mut exercises: Vec<FfiExerciseContribution> = by_name
        .into_iter()
        .map(|(name, agg)| FfiExerciseContribution {
            name,
            role: agg.role,
            sets: agg.sets,
            reps: agg.reps,
            volume_kg: agg.volume_kg,
        })
        .collect();

    // Primary first, then by volume descending.
    exercises.sort_by(|a, b| match (a.role.as_str(), b.role.as_str()) {
        ("primary", "secondary") => std::cmp::Ordering::Less,
        ("secondary", "primary") => std::cmp::Ordering::Greater,
        _ => b
            .volume_kg
            .partial_cmp(&a.volume_kg)
            .unwrap_or(std::cmp::Ordering::Equal),
    });

    let total_sets: f64 = exercises.iter().map(|e| e.sets).sum();
    let total_reps: f64 = exercises.iter().map(|e| e.reps).sum();
    let total_volume_kg: f64 = exercises.iter().map(|e| e.volume_kg).sum();
    let primary_exercises = exercises.iter().filter(|e| e.role == "primary").count() as u32;
    let secondary_exercises = exercises.iter().filter(|e| e.role == "secondary").count() as u32;

    FfiMuscleGroupDetail {
        slug: muscle_slug.to_string(),
        exercises,
        total_sets,
        total_reps,
        volume_kg: total_volume_kg,
        primary_exercises,
        secondary_exercises,
    }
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
        let english = manager.search_exercises("db incline".into(), relevance.clone());
        let local = manager.search_exercises("developpe halteres".into(), relevance);
        assert_eq!(english[0], target);
        assert_eq!(local[0], target);
    }

    /// One set of an exercise in `category`, active rather than warmup.
    fn a_set(order: u32, category: u16) -> (String, fit::FitExerciseSet) {
        (
            "act-1".to_string(),
            fit::FitExerciseSet {
                set_order: order,
                exercise_category: category,
                exercise_name: None,
                set_type: 0,
                repetitions: Some(8),
                weight_kg: Some(40.0),
                duration_secs: None,
                start_time: None,
                corrected_from: None,
            },
        )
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

    /// The same set, recorded against a second activity.
    fn other_activity(set: (String, fit::FitExerciseSet)) -> (String, fit::FitExerciseSet) {
        ("act-2".to_string(), set.1)
    }

    fn ffi_set(
        order: u32,
        name: &str,
        set_type: u8,
        reps: Option<u16>,
        kg: Option<f64>,
    ) -> FfiExerciseSet {
        FfiExerciseSet {
            activity_id: "act-1".to_string(),
            set_order: order,
            exercise_category: 0,
            exercise_name: None,
            display_name: name.to_string(),
            set_type,
            repetitions: reps,
            weight_kg: kg,
            duration_secs: Some(30.0),
            start_time: None,
            recorded_display_name: None,
        }
    }

    #[test]
    fn session_totals_skip_rest_sets_and_count_no_volume_for_a_set_without_reps() {
        let session = summarise_session(vec![
            ffi_set(0, "Squat", 2, Some(5), Some(20.0)),
            ffi_set(1, "Squat", 0, Some(10), Some(50.0)),
            ffi_set(2, "Squat", 1, None, None),
            ffi_set(3, "Squat", 0, None, Some(30.0)),
            ffi_set(4, "Press", 0, Some(8), None),
            ffi_set(5, "Squat", 0, Some(5), Some(60.0)),
        ]);
        assert_eq!(session.sets.len(), 6);
        assert_eq!(session.active_set_count, 4);
        assert_eq!(session.exercise_count, 2);
        assert_eq!(session.total_volume_kg, 500.0 + 0.0 + 0.0 + 300.0);
        assert_eq!(session.total_duration_secs, 120.0);
        let shape: Vec<(&str, usize)> = session
            .groups
            .iter()
            .map(|g| (g.name.as_str(), g.sets.len()))
            .collect();
        assert_eq!(shape, vec![("Squat", 2), ("Press", 1), ("Squat", 1)]);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_session_of_only_rest_sets_has_no_groups() {
        let session = summarise_session(vec![ffi_set(0, "Squat", 1, None, None)]);
        assert_eq!(session.active_set_count, 0);
        assert!(session.groups.is_empty());
        assert_eq!(session.total_volume_kg, 0.0);
    }

    fn for_muscle<'a>(
        by_muscle: &'a [crate::FfiMuscleExercises],
        slug: &str,
    ) -> &'a [crate::FfiExerciseSummary] {
        &by_muscle
            .iter()
            .find(|m| m.muscle_slug == slug)
            .expect("a muscle the sets reached is a row")
            .exercises
    }

    #[test]
    fn secondary_work_has_the_same_reps_and_volume_in_every_muscle_read() {
        let mut sets: Vec<_> = (0..3).map(|i| a_set(i, 0)).collect();
        for (_, set) in &mut sets {
            set.repetitions = Some(10);
            set.weight_kg = Some(60.0);
        }
        let summary = aggregate_strength_sets(&sets);
        let deltoids = summary
            .muscle_volumes
            .iter()
            .find(|m| m.slug == "deltoids")
            .unwrap();
        assert_eq!(deltoids.weighted_sets, 1.5);
        assert_eq!(deltoids.total_reps, 15.0);
        assert_eq!(deltoids.volume_kg, 900.0);

        let exercises = exercises_by_muscle(&sets);
        let exercise = &for_muscle(&exercises, "deltoids")[0];
        assert_eq!(exercise.total_sets, 1.5);
        assert_eq!(exercise.total_reps, 15.0);
        assert_eq!(exercise.volume_kg, 900.0);

        let detail_sets: Vec<_> = sets.into_iter().map(|(_, set)| set).collect();
        let detail = aggregate_muscle_detail("deltoids", &detail_sets);
        assert_eq!(detail.total_sets, 1.5);
        assert_eq!(detail.total_reps, 15.0);
        assert_eq!(detail.volume_kg, 900.0);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_set_without_reps_adds_no_volume() {
        let mut set = a_set(0, 0);
        set.1.repetitions = None;
        set.1.weight_kg = Some(60.0);
        let summary = aggregate_strength_sets(&[set.clone()]);
        let chest = summary
            .muscle_volumes
            .iter()
            .find(|m| m.slug == "chest")
            .unwrap();
        assert_eq!(chest.total_reps, 0.0);
        assert_eq!(chest.volume_kg, 0.0);
        assert_eq!(
            for_muscle(&exercises_by_muscle(&[set.clone()]), "chest")[0].volume_kg,
            0.0
        );
        assert_eq!(aggregate_muscle_detail("chest", &[set.1]).volume_kg, 0.0);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_set_without_reps_has_the_same_volume_in_the_session_and_the_muscle_reads() {
        let mut set = a_set(0, 0);
        set.1.repetitions = None;
        set.1.weight_kg = Some(40.0);
        let session = summarise_session(vec![ffi_set(0, "Carry", 0, None, Some(40.0))]);
        let summary = aggregate_strength_sets(&[set]);
        let chest = summary
            .muscle_volumes
            .iter()
            .find(|m| m.slug == "chest")
            .unwrap();
        assert_eq!(session.total_volume_kg, chest.volume_kg);
        assert_eq!(session.total_volume_kg, 0.0);
    }

    fn pair<'a>(summary: &'a FfiStrengthSummary, id: &str) -> &'a crate::FfiStrengthBalancePair {
        summary
            .balance
            .iter()
            .find(|p| p.id == id)
            .expect("every pair is reported, whether or not it was trained")
    }

    /// The verdict is what the screen reads, so it belongs beside the volumes
    /// it is a function of rather than being re-derived per mount.
    #[test]
    fn a_muscle_trained_far_more_than_its_opposite_reads_imbalanced() {
        // Curl is biceps primary; Triceps Extension (category 30) is triceps.
        let mut sets: Vec<_> = (0..8).map(|i| a_set(i, 7)).collect();
        sets.push(a_set(8, 30));

        let summary = aggregate_strength_sets(&sets);
        let arms = pair(&summary, "biceps_triceps");

        assert_eq!(arms.status, "imbalanced");
        assert_eq!(arms.dominant_slug.as_deref(), Some("biceps"));
        assert_eq!(arms.ratio, Some(8.0));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_pair_trained_on_one_side_alone_is_one_sided_and_carries_no_ratio() {
        let sets: Vec<_> = (0..6).map(|i| a_set(i, 7)).collect();

        let summary = aggregate_strength_sets(&sets);
        let arms = pair(&summary, "biceps_triceps");

        assert_eq!(arms.status, "one-sided");
        assert_eq!(arms.ratio, None, "a ratio against zero is not a number");
        assert_eq!(arms.dominant_slug.as_deref(), Some("biceps"));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_pair_with_too_few_sets_behind_it_says_so_rather_than_judging() {
        let sets = vec![a_set(0, 7), a_set(1, 30)];

        let summary = aggregate_strength_sets(&sets);

        assert_eq!(pair(&summary, "biceps_triceps").status, "insufficient");
        assert_eq!(
            pair(&summary, "quads_hamstrings").status,
            "insufficient",
            "a pair nobody trained is reported, not omitted"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn two_sides_within_a_third_of_each_other_are_balanced() {
        let mut sets: Vec<_> = (0..4).map(|i| a_set(i, 7)).collect();
        sets.extend((4..8).map(|i| a_set(i, 30)));

        let summary = aggregate_strength_sets(&sets);
        let arms = pair(&summary, "biceps_triceps");

        assert_eq!(arms.status, "balanced");
        assert_eq!(
            arms.dominant_slug, None,
            "an even pair has no dominant side"
        );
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

    /// Scenario: demo mode opens a pool swim, which no upstream holds a file
    /// for and which demo mode holds no credential to ask with.
    ///
    /// Expected behaviour: asking for the file settles the demo corpus's pool
    /// swim from its own lengths, rests in place, and any other demo swim with
    /// none, each announced; a demo strength session and a real swim are left
    /// to the download.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_demo_pool_swim_settles_from_the_corpus_without_a_download() {
        let _guard = serial_global_state();
        let _tmp = init_global_engine("fit_demo_pool_swim.db");
        add_activity(DEMO_POOL_SWIM_KEY, "Swim");
        add_activity("demo-other-swim", "Swim");
        add_activity("demo-lift", "WeightTraining");
        add_activity("i90210", "Swim");
        let recorder = Recorder::new();
        set_observer(Some(recorder.clone()));

        let manager = StrengthManager::new();
        for id in [DEMO_POOL_SWIM_KEY, "demo-other-swim", "demo-lift", "i90210"] {
            manager.fetch_and_parse_exercise_sets(id.to_string());
        }
        crate::observer::flush();
        set_observer(None);

        assert_eq!(
            recorder.events(),
            vec![
                format!("fit_parsed:{DEMO_POOL_SWIM_KEY}"),
                "fit_parsed:demo-other-swim".to_string(),
            ]
        );
        assert_eq!(fit_outcome(DEMO_POOL_SWIM_KEY).as_deref(), Some("parsed"));
        assert_eq!(fit_outcome("demo-other-swim").as_deref(), Some("empty"));
        assert_eq!(fit_outcome("demo-lift"), None);
        assert_eq!(fit_outcome("i90210"), None);

        let swim = with_reader(|conn| pooled::pool_swim(conn, DEMO_POOL_SWIM_KEY).unwrap())
            .unwrap()
            .expect("a swim reads as a pool swim");
        assert_eq!(swim.state, crate::FfiPoolSwimState::Read);
        assert_eq!(swim.pool_length_m, Some(25.0));
        let rests: Vec<u32> = swim
            .lengths
            .iter()
            .filter(|l| !l.active)
            .map(|l| l.index)
            .collect();
        assert_eq!(rests, vec![4, 9], "a rest after each stroke but the last");
        assert_eq!(swim.lengths[0].swolf, Some(24.0 + 17.0));
        let strokes: Vec<&str> = swim
            .stroke_totals
            .iter()
            .map(|t| t.stroke_key.as_str())
            .collect();
        assert_eq!(strokes, vec!["freestyle", "breaststroke", "backstroke"]);
        assert!(swim.stroke_totals.iter().all(|t| t.lengths == 4));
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

    /// A file with no lengths is a swim with nothing to read, not a failure.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_swim_whose_file_has_no_lengths_settles_empty() {
        let _guard = serial_global_state();
        let _tmp = init_global_engine("fit_swim_no_lengths.db");
        add_activity("swim-2", "Swim");

        crate::runtime::block_on(store_parsed_fit(
            crate::persistence::engine_install(),
            "swim-2",
            &crate::fit::recorded_ride_fit(),
        ));

        assert_eq!(fit_outcome("swim-2").as_deref(), Some("empty"));
        assert_eq!(rows_in("swim_lengths", "swim-2"), 0);
        assert_eq!(rows_in("pool_swims", "swim-2"), 0);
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

    /// The batch reads the engine's own queue, so a pool swim owed its file is
    /// work and an empty queue is none.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_batch_fetch_reads_the_owed_queue_itself() {
        let _guard = serial_global_state();
        let _tmp = init_global_engine("fit_batch_owed.db");
        let manager = StrengthManager::new();

        assert_eq!(
            manager.batch_fetch_owed_fit_files().outcome,
            crate::persistence::start::FfiStartOutcome::NotOwed
        );

        add_activity("swim-4", "Swim");
        assert_ne!(
            manager.batch_fetch_owed_fit_files().outcome,
            crate::persistence::start::FfiStartOutcome::NotOwed,
            "an owed pool swim is work for the batch"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_a_file_absent_upstream_announces_its_settle() {
        let _guard = serial_global_state();
        let _tmp = init_global_engine("fit_absent.db");
        let recorder = Recorder::new();
        set_observer(Some(recorder.clone()));

        crate::runtime::block_on(settle_failed_download(
            crate::persistence::engine_install(),
            "a2",
            NetError::Http {
                status: 404,
                body: String::new(),
            },
        ))
        .expect("an absent file settles rather than fails");
        crate::observer::flush();
        set_observer(None);

        assert_eq!(recorder.events(), vec!["fit_parsed:a2"]);
        assert!(with_engine(|e| e.is_fit_processed("a2").unwrap()).unwrap());
    }

    /// A retryable failure records nothing, so announcing one would send the
    /// reader back for a fetch that is already queued for the next visit.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_a_retryable_failure_announces_nothing() {
        let _guard = serial_global_state();
        let _tmp = init_global_engine("fit_retry.db");
        let recorder = Recorder::new();
        set_observer(Some(recorder.clone()));

        assert!(
            crate::runtime::block_on(settle_failed_download(
                crate::persistence::engine_install(),
                "a3",
                NetError::RateLimited
            ))
            .is_err()
        );
        crate::observer::flush();
        set_observer(None);

        assert!(recorder.events().is_empty());
        assert!(!with_engine(|e| e.is_fit_processed("a3").unwrap()).unwrap());
    }

    /// A parse that committed nothing has nothing to announce, so a reader is
    /// not sent back for a file that settled no sets.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_importing_unparseable_fit_bytes_announces_nothing() {
        let _guard = serial_global_state();
        let _tmp = init_global_engine("fit_import.db");
        let recorder = Recorder::new();
        set_observer(Some(recorder.clone()));

        let install = crate::persistence::engine_install();
        assert!(import_fit_sets_under(install, "a4", b"not a fit file").is_err());
        crate::observer::flush();
        set_observer(None);

        assert!(recorder.events().is_empty());
        assert!(!with_engine(|e| e.is_fit_processed("a4").unwrap()).unwrap());
    }

    fn fit_crc(bytes: &[u8]) -> u16 {
        const TABLE: [u16; 16] = [
            0x0000, 0xCC01, 0xD801, 0x1400, 0xF001, 0x3C00, 0x2800, 0xE401, 0xA001, 0x6C00, 0x7800,
            0xB401, 0x5000, 0x9C01, 0x8801, 0x4400,
        ];
        bytes.iter().fold(0u16, |crc, byte| {
            let tmp = TABLE[(crc & 0xF) as usize];
            let crc = (crc >> 4) & 0x0FFF;
            let crc = crc ^ tmp ^ TABLE[(byte & 0xF) as usize];
            let tmp = TABLE[(crc & 0xF) as usize];
            let crc = (crc >> 4) & 0x0FFF;
            crc ^ tmp ^ TABLE[((byte >> 4) & 0xF) as usize]
        })
    }

    /// A valid FIT file whose body is `data`, with both CRCs written.
    fn fit_file_of(data: &[u8]) -> Vec<u8> {
        let mut file = vec![14, 0x20];
        file.extend_from_slice(&2132u16.to_le_bytes());
        file.extend_from_slice(&(data.len() as u32).to_le_bytes());
        file.extend_from_slice(b".FIT");
        let header_crc = fit_crc(&file);
        file.extend_from_slice(&header_crc.to_le_bytes());
        file.extend_from_slice(data);
        let file_crc = fit_crc(&file);
        file.extend_from_slice(&file_crc.to_le_bytes());
        file
    }

    /// Scenario: a recording upload imports a valid FIT file that holds no set
    /// messages, or one set.
    ///
    /// Expected behaviour: either way the activity is settled and a second
    /// subscriber on it hears the verdict once.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_importing_a_valid_fit_file_announces_the_verdict() {
        let _guard = serial_global_state();
        let _tmp = init_global_engine("fit_import_valid.db");
        let recorder = Recorder::new();
        set_observer(Some(recorder.clone()));
        let install = crate::persistence::engine_install();

        let empty = fit_file_of(&[]);
        assert_eq!(import_fit_sets_under(install, "a6", &empty).unwrap(), 0);

        // One `Set` message (225): set_type, repetitions.
        let mut body = vec![0x40, 0, 0];
        body.extend_from_slice(&225u16.to_le_bytes());
        body.push(2);
        body.extend_from_slice(&[5, 1, 0x00, 3, 2, 0x84]);
        body.push(0);
        body.push(1);
        body.extend_from_slice(&5u16.to_le_bytes());
        assert_eq!(
            import_fit_sets_under(install, "a7", &fit_file_of(&body)).unwrap(),
            1
        );
        crate::observer::flush();
        set_observer(None);

        let mut events = recorder.events();
        events.sort();
        assert_eq!(events, vec!["fit_parsed:a6", "fit_parsed:a7"]);
        assert!(with_engine(|e| e.is_fit_processed("a6").unwrap()).unwrap());
        assert!(with_engine(|e| e.is_fit_processed("a7").unwrap()).unwrap());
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

    fn volume(slug: &str, weighted_sets: f64) -> FfiMuscleVolume {
        FfiMuscleVolume {
            slug: slug.to_string(),
            primary_sets: 0,
            secondary_sets: 0,
            weighted_sets,
            total_reps: 0.0,
            volume_kg: 0.0,
            exercise_names: Vec::new(),
            shade: 1,
        }
    }

    fn summary(volumes: Vec<FfiMuscleVolume>) -> FfiStrengthSummary {
        FfiStrengthSummary {
            start_ts: 0.0,
            max_weighted_sets: volumes.first().map_or(0.0, |m| m.weighted_sets),
            shade_ceilings: diagram_shade_ceilings(
                volumes.first().map_or(0.0, |m| m.weighted_sets),
            ),
            balance: balance_pairs(&volumes),
            muscle_volumes: volumes,
            activity_count: 1,
            total_sets: 1,
        }
    }

    fn progression_for<'a>(
        progressions: &'a [FfiStrengthProgression],
        slug: &str,
    ) -> &'a FfiStrengthProgression {
        progressions
            .iter()
            .find(|p| p.muscle_slug == slug)
            .unwrap_or_else(|| panic!("no progression for {slug}"))
    }

    /// Scenario: the four trailing weeks of one muscle, rising.
    /// Expected behaviour: the same figures `buildStrengthProgression` returned
    /// in TypeScript, which rounds each week to one decimal before averaging.
    #[test]
    fn test_progression_ranks_the_trailing_pair_against_the_leading_pair() {
        let weekly = vec![
            summary(vec![volume("biceps", 2.0)]),
            summary(vec![volume("biceps", 3.0)]),
            summary(vec![volume("biceps", 5.0)]),
            summary(vec![volume("biceps", 6.0)]),
        ];
        let monthly = summary(vec![volume("biceps", 16.0)]);

        let progressions = strength_progressions(&monthly, &weekly);
        let biceps = progression_for(&progressions, "biceps");

        assert_eq!(biceps.weekly_weighted_sets, vec![2.0, 3.0, 5.0, 6.0]);
        assert_eq!(biceps.baseline_average, 2.5);
        assert_eq!(biceps.recent_average, 5.5);
        assert_eq!(biceps.peak_weighted_sets, 6.0);
        assert_eq!(biceps.change_pct, Some(120.0));
        assert_eq!(biceps.trend, "up");
    }

    /// A week the muscle was not trained at all is a zero in the series, not a
    /// gap: the TypeScript built the points from the monthly muscle list.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_a_muscle_missing_from_a_week_counts_as_zero_that_week() {
        let weekly = vec![
            summary(vec![volume("chest", 4.0)]),
            summary(vec![volume("chest", 4.0)]),
            summary(Vec::new()),
            summary(vec![volume("chest", 1.0)]),
        ];
        let monthly = summary(vec![volume("chest", 9.0)]);

        let progressions = strength_progressions(&monthly, &weekly);
        let chest = progression_for(&progressions, "chest");

        assert_eq!(chest.weekly_weighted_sets, vec![4.0, 4.0, 0.0, 1.0]);
        assert_eq!(chest.baseline_average, 4.0);
        assert_eq!(chest.recent_average, 0.5);
        assert_eq!(chest.change_pct, Some(-87.5));
        assert_eq!(chest.trend, "down");
    }

    /// A baseline of zero has no percentage to report, and any recent volume
    /// at all is a rise rather than a flat month.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_a_zero_baseline_reports_no_change_pct_and_still_rises() {
        let weekly = vec![
            summary(Vec::new()),
            summary(Vec::new()),
            summary(vec![volume("triceps", 2.0)]),
            summary(vec![volume("triceps", 3.0)]),
        ];
        let monthly = summary(vec![volume("triceps", 5.0)]);

        let progressions = strength_progressions(&monthly, &weekly);
        let triceps = progression_for(&progressions, "triceps");

        assert_eq!(triceps.baseline_average, 0.0);
        assert_eq!(triceps.change_pct, None);
        assert_eq!(triceps.trend, "up");
    }

    /// A zero baseline with nothing recent either is flat, not a rise.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_a_month_with_no_volume_at_all_is_flat() {
        let weekly = vec![summary(Vec::new()), summary(Vec::new())];
        let monthly = summary(vec![volume("calves", 0.0)]);

        let progressions = strength_progressions(&monthly, &weekly);
        let calves = progression_for(&progressions, "calves");

        assert_eq!(calves.change_pct, None);
        assert_eq!(calves.trend, "flat");
    }

    /// Fewer than four weeks overlaps the two halves, which is what the
    /// TypeScript slices did, so the averages are equal rather than absent.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_a_single_week_compares_against_itself() {
        let weekly = vec![summary(vec![volume("hamstring", 3.0)])];
        let monthly = summary(vec![volume("hamstring", 3.0)]);

        let progressions = strength_progressions(&monthly, &weekly);
        let hamstring = progression_for(&progressions, "hamstring");

        assert_eq!(hamstring.weekly_weighted_sets, vec![3.0]);
        assert_eq!(hamstring.baseline_average, 3.0);
        assert_eq!(hamstring.recent_average, 3.0);
        assert_eq!(hamstring.change_pct, Some(0.0));
        assert_eq!(hamstring.trend, "flat");
    }

    /// The rounding order is part of the contract: each week is rounded to one
    /// decimal before the averages, so rounding after would disagree.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_each_week_is_rounded_before_the_averages() {
        let weekly = vec![
            summary(vec![volume("quadriceps", 1.25)]),
            summary(vec![volume("quadriceps", 1.25)]),
            summary(vec![volume("quadriceps", 2.0)]),
            summary(vec![volume("quadriceps", 2.0)]),
        ];
        let monthly = summary(vec![volume("quadriceps", 6.5)]);

        let progressions = strength_progressions(&monthly, &weekly);
        let quads = progression_for(&progressions, "quadriceps");

        assert_eq!(quads.weekly_weighted_sets, vec![1.3, 1.3, 2.0, 2.0]);
        assert_eq!(quads.baseline_average, 1.3);
        assert_eq!(quads.recent_average, 2.0);
    }

    /// Scenario: the HRV and efficiency insights take their distance from
    /// `crate::stats::signal::signal_delta`, and strength progression computed its own
    /// copy in TypeScript, so a change to the rule moved two categories and not
    /// the third.
    ///
    /// Expected behaviour: the progression carries the engine's reading, taken
    /// over the rounded weeks and the rounded averages it already reports.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_a_progression_carries_the_engine_signal_delta() {
        let weekly = vec![
            summary(vec![volume("biceps", 2.0)]),
            summary(vec![volume("biceps", 3.0)]),
            summary(vec![volume("biceps", 5.0)]),
            summary(vec![volume("biceps", 6.0)]),
        ];
        let monthly = summary(vec![volume("biceps", 16.0)]);

        let progressions = strength_progressions(&monthly, &weekly);
        let biceps = progression_for(&progressions, "biceps");

        // Weeks 2, 3, 5, 6: mean 4, population variance 2.5, so the 3-set
        // rise from 2.5 to 5.5 is 3 / sqrt(2.5) deviations.
        let expected = 3.0 / 2.5_f64.sqrt();
        let delta = biceps
            .signal_delta
            .expect("a series with spread has a reading");
        assert!(
            (delta - expected).abs() < 1e-12,
            "{delta} against {expected}"
        );
        assert_eq!(
            biceps.signal_delta,
            crate::stats::signal::signal_delta(
                biceps.recent_average,
                biceps.baseline_average,
                &biceps.weekly_weighted_sets
            )
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_a_flat_or_single_week_series_carries_no_signal_delta() {
        let flat = vec![
            summary(vec![volume("chest", 4.0)]),
            summary(vec![volume("chest", 4.0)]),
            summary(vec![volume("chest", 4.0)]),
            summary(vec![volume("chest", 4.0)]),
        ];
        let progressions = strength_progressions(&summary(vec![volume("chest", 16.0)]), &flat);
        assert_eq!(progression_for(&progressions, "chest").signal_delta, None);

        let single = vec![summary(vec![volume("hamstring", 3.0)])];
        let progressions = strength_progressions(&summary(vec![volume("hamstring", 3.0)]), &single);
        assert_eq!(
            progression_for(&progressions, "hamstring").signal_delta,
            None
        );
    }

    /// The rounded weeks are the samples, so an unrounded week does not move
    /// the reading off the figures the card shows.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_the_signal_delta_reads_the_rounded_weeks() {
        let weekly = vec![
            summary(vec![volume("quadriceps", 1.25)]),
            summary(vec![volume("quadriceps", 1.25)]),
            summary(vec![volume("quadriceps", 2.0)]),
            summary(vec![volume("quadriceps", 2.04)]),
        ];
        let progressions =
            strength_progressions(&summary(vec![volume("quadriceps", 6.5)]), &weekly);
        let quads = progression_for(&progressions, "quadriceps");

        assert_eq!(
            quads.signal_delta,
            crate::stats::signal::signal_delta(2.0, 1.3, &[1.3, 1.3, 2.0, 2.0])
        );
    }

    /// One entry per muscle in the monthly aggregate, in its order, so the
    /// caller does not re-find anything.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_one_progression_per_muscle_in_the_monthly_order() {
        let weekly = vec![summary(vec![volume("chest", 2.0), volume("biceps", 1.0)])];
        let monthly = summary(vec![volume("chest", 2.0), volume("biceps", 1.0)]);

        let progressions = strength_progressions(&monthly, &weekly);

        let slugs: Vec<&str> = progressions
            .iter()
            .map(|p| p.muscle_slug.as_str())
            .collect();
        assert_eq!(slugs, vec!["chest", "biceps"]);
    }

    /// Scenario: the volume screen reads four trailing weeks and no monthly
    /// window, so the muscles to rank are whichever appear across the weeks.
    /// Expected behaviour: one progression per muscle seen in any week, most
    /// trained first, with the weeks it was absent from counted as zero.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_every_muscle_across_the_ranges_is_ranked() {
        let weekly = vec![
            summary(vec![volume("chest", 2.0)]),
            summary(vec![volume("chest", 3.0), volume("biceps", 1.0)]),
            summary(vec![volume("biceps", 4.0)]),
            summary(vec![volume("chest", 6.0), volume("biceps", 5.0)]),
        ];

        let progressions = strength_progressions_across(&weekly);

        let slugs: Vec<&str> = progressions
            .iter()
            .map(|p| p.muscle_slug.as_str())
            .collect();
        assert_eq!(slugs, vec!["chest", "biceps"]);

        let chest = progression_for(&progressions, "chest");
        assert_eq!(chest.weekly_weighted_sets, vec![2.0, 3.0, 0.0, 6.0]);
        assert_eq!(chest.baseline_average, 2.5);
        assert_eq!(chest.recent_average, 3.0);

        let biceps = progression_for(&progressions, "biceps");
        assert_eq!(biceps.weekly_weighted_sets, vec![0.0, 1.0, 4.0, 5.0]);
        assert_eq!(biceps.baseline_average, 0.5);
        assert_eq!(biceps.recent_average, 4.5);
        assert_eq!(biceps.trend, "up");
    }

    /// A muscle trained in no week at all is not a row: the screen would draw
    /// an empty chart for it.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_ranges_with_no_sets_rank_nothing() {
        let progressions =
            strength_progressions_across(&[summary(Vec::new()), summary(Vec::new())]);
        assert!(progressions.is_empty());
    }

    /// The two entry points agree. Given a monthly window naming the same
    /// muscles, the union ranking is the monthly ranking, so the insights
    /// series and the volume screen never disagree about one muscle's trend.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_the_union_ranking_matches_the_monthly_ranking() {
        let weekly = vec![
            summary(vec![volume("chest", 1.0)]),
            summary(vec![volume("chest", 2.0)]),
            summary(vec![volume("chest", 5.0)]),
            summary(vec![volume("chest", 6.0)]),
        ];
        let monthly = summary(vec![volume("chest", 14.0)]);

        let from_monthly = strength_progressions(&monthly, &weekly);
        let across = strength_progressions_across(&weekly);

        assert_eq!(across.len(), from_monthly.len());
        assert_eq!(
            across[0].weekly_weighted_sets,
            from_monthly[0].weekly_weighted_sets
        );
        assert_eq!(across[0].change_pct, from_monthly[0].change_pct);
        assert_eq!(across[0].trend, from_monthly[0].trend);
    }

    /// Averages that differ by less than the threshold are flat, even when the
    /// weeks themselves move about. Under 15 per cent either way is noise.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_similar_averages_are_flat_not_a_trend() {
        let weekly = vec![
            summary(vec![volume("upper-back", 4.0)]),
            summary(vec![volume("upper-back", 5.0)]),
            summary(vec![volume("upper-back", 4.0)]),
            summary(vec![volume("upper-back", 5.0)]),
        ];

        let progressions = strength_progressions_across(&weekly);
        let back = progression_for(&progressions, "upper-back");

        assert_eq!(back.baseline_average, 4.5);
        assert_eq!(back.recent_average, 4.5);
        assert_eq!(back.change_pct, Some(0.0));
        assert_eq!(back.trend, "flat");
    }

    /// Scenario: the diagram is scrubbed across one muscle after another, and
    /// each muscle's exercise list was its own pass over the same sets.
    ///
    /// Expected behaviour: one pass answers for every muscle, and a set counts
    /// under each muscle its exercise reaches.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_every_muscle_s_exercises_come_out_of_one_pass() {
        // Curl is biceps primary and forearm secondary; Triceps Extension is
        // triceps, so no muscle here reads both exercises.
        let mut sets: Vec<_> = (0..3).map(|i| a_set(i, 7)).collect();
        sets.extend((3..5).map(|i| a_set(i, 30)));

        let by_muscle = exercises_by_muscle(&sets);

        let biceps = for_muscle(&by_muscle, "biceps");
        assert_eq!(biceps.len(), 1);
        assert_eq!(biceps[0].exercise_category, 7);
        assert_eq!(biceps[0].total_sets, 3.0);
        assert!(biceps[0].is_primary);

        let forearm = for_muscle(&by_muscle, "forearm");
        assert_eq!(forearm.len(), 1);
        assert_eq!(
            forearm[0].exercise_category, 7,
            "the curl works the forearm too, secondarily"
        );
        assert!(!forearm[0].is_primary);

        assert!(
            by_muscle.iter().all(|m| !m.exercises.is_empty()),
            "a muscle no set reached is not a row"
        );
    }

    /// The most frequent exercise reads first, and sets break a tie.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_a_muscle_s_exercises_read_most_frequent_first() {
        let mut sets = vec![a_set(0, 7)];
        sets.push(other_activity(a_set(1, 7)));
        sets.push(a_set(2, 21)); // Pull Up, biceps primary alongside the upper back

        let by_muscle = exercises_by_muscle(&sets);
        let biceps = for_muscle(&by_muscle, "biceps");

        assert_eq!(
            biceps
                .iter()
                .map(|e| e.exercise_category)
                .collect::<Vec<_>>(),
            vec![7, 21]
        );
        assert_eq!(biceps[0].activity_count, 2);
    }

    /// The screen reads once, so the four things it draws are four aggregates
    /// of the one set of rows rather than four trips through the engine.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_the_screen_read_carries_the_period_the_weeks_and_the_ranking() {
        let period: Vec<_> = (0..4).map(|i| a_set(i, 7)).collect();
        let weekly = vec![
            summary(vec![volume("biceps", 1.0)]),
            summary(vec![volume("biceps", 4.0)]),
        ];

        let data = strength_screen_data(&period, weekly);

        let direct = aggregate_strength_sets(&period);
        assert_eq!(
            data.summary
                .muscle_volumes
                .iter()
                .map(|m| (m.slug.as_str(), m.weighted_sets))
                .collect::<Vec<_>>(),
            direct
                .muscle_volumes
                .iter()
                .map(|m| (m.slug.as_str(), m.weighted_sets))
                .collect::<Vec<_>>()
        );
        assert_eq!(data.weekly.len(), 2);
        assert_eq!(
            progression_for(&data.progressions, "biceps").weekly_weighted_sets,
            vec![1.0, 4.0]
        );
        assert_eq!(for_muscle(&data.exercises, "biceps")[0].total_sets, 4.0);
    }
}

#[cfg(test)]
#[path = "tests/strength_auth.rs"]
mod auth_tests;

#[cfg(test)]
#[path = "tests/strength_pooled.rs"]
mod pooled_tests;
