use super::*;
use crate::net::live::LiveSource;

/// Take the process-wide credential away again, the counterpart of
/// [`set_credentials_from_native`] for a caller that reached Rust without
/// `SyncManager`. A held credential narrows the detection pool to the tracks
/// that already carry elevation, so one left behind starves whatever detects
/// next.
pub fn clear_credentials_from_native() {
    SYNC_SERVICE.clear_credentials();
    SYNC_SERVICE.note_signed_out(&governor::GOVERNOR);
}

/// Set the process-wide credential from a native handler, which reached Rust
/// without JavaScript and so without `SyncManager`.
///
/// Its own function rather than the `SyncManager` method because that method is
/// part of the UniFFI surface and a JNI caller has no object to call it on. The
/// method name is the same on purpose: one credential slot, two doors.
pub fn set_credentials_from_native(
    method: &str,
    secret: &str,
    athlete_id: &str,
) -> Result<(), String> {
    let kind = AuthKind::parse(method).ok_or_else(|| format!("unknown auth method: {method}"))?;
    SYNC_SERVICE.set_credentials(kind, secret.to_string(), athlete_id.to_string());
    SYNC_SERVICE.note_credentials_given(&governor::GOVERNOR, kind);
    Ok(())
}

/// Point every transport the sync service builds, the background passes'
/// included, at `base`, or back at intervals.icu with `None`.
///
/// For the integration tests, which share the process and cannot reach the
/// crate-private override: a pass they start on its own threads builds its
/// session from the service, and without this it asks the live host.
#[doc(hidden)]
pub fn route_session_to(base: Option<&str>) {
    *SYNC_SERVICE.base_url.lock_recover() =
        base.map_or_else(|| crate::net::LIVE_BASE_URL.to_string(), str::to_string);
}

/// Where a development seed points the transport: the discard port on this
/// device, which nothing listens on, so a request is refused before it
/// leaves the phone.
pub(crate) const SEED_UNREACHABLE_BASE: &str = "http://127.0.0.1:9";

/// The method that names a session with no intervals.icu account. It carries no
/// secret and no athlete.
const NO_ACCOUNT: &str = "none";

/// Whether the app is in a session with no intervals.icu account.
pub(crate) fn session_has_no_account() -> bool {
    SYNC_SERVICE.is_accountless()
}

/// The credential JavaScript hands over once the library is open. Owed work
/// that was waiting on it is asked for here, so no caller has to remember.
pub(crate) fn give_credentials(
    method: &str,
    secret: String,
    athlete_id: String,
) -> Result<(), VeloqError> {
    if method == NO_ACCOUNT {
        SYNC_SERVICE.enter_accountless();
        return Ok(());
    }
    let kind = AuthKind::parse(method).ok_or(VeloqError::ParseError {
        msg: format!("unknown auth method: {}", method),
    })?;
    SYNC_SERVICE.set_credentials(kind, secret, athlete_id);
    SYNC_SERVICE.note_credentials_given(&governor::GOVERNOR, kind);
    crate::net::owed_work::ask();
    Ok(())
}

pub fn current_transport() -> Option<Result<Transport, String>> {
    current_session().map(|r| r.map(|session| session.transport().clone()))
}

/// The scheme of the credential the process holds, or none while signed out.
pub(crate) fn held_auth_kind() -> Option<AuthKind> {
    SYNC_SERVICE.held_kind()
}

pub(crate) fn signed_in_athlete_id() -> Option<String> {
    SYNC_SERVICE.athlete_id()
}

/// Whether the process still holds a credential for this athlete.
pub(crate) fn still_signed_in(athlete_id: &str) -> bool {
    SYNC_SERVICE.still_signed_in(athlete_id)
}

/// The session for the held credential, for a caller that has to ask on the
/// athlete's own resources. `None` before TypeScript has called
/// `set_credentials`.
/// Whether a credential is held, which is what lets a queued download run.
pub(crate) fn credentials_held() -> bool {
    SYNC_SERVICE.creds.lock_recover().is_some()
}

pub fn current_session() -> Option<Result<LiveSource, String>> {
    let creds_present = SYNC_SERVICE.creds.lock_recover().is_some();
    if !creds_present {
        return None;
    }
    Some(SYNC_SERVICE.build_session().map_err(|e| e.message))
}

/// Check a credential against `/athlete/me` and report the athlete it belongs
/// to, without storing it.
///
/// A free function because it touches no engine state: the base URL is the
/// process default until something sets it, the runtime is built on first use,
/// and nothing here opens the database. That is what lets a sign-in screen use
/// it on a fresh install, where no engine exists yet.
pub(crate) async fn validate_credentials_detached(
    method: String,
    secret: String,
) -> FfiCallOutcome {
    let Some(kind) = AuthKind::parse(&method) else {
        return FfiCallOutcome::internal(format!("unknown auth method: {}", method));
    };
    let base = SYNC_SERVICE.base_url.lock_recover().clone();
    let transport = match Transport::new(base, kind.auth_method(&secret)) {
        Ok(t) => t,
        Err(e) => return FfiCallOutcome::internal(e),
    };
    // The athlete is what this asks, so the session names none yet.
    let cooldown = transport.clone();
    let session = live_source(transport, String::new());
    // A rejected candidate is not an expired session, so unlike a write this
    // deliberately leaves the service state alone.
    let outcome = run_on_runtime(async move { credential_athlete(&session).await }).await;
    with_refusal_lift(
        outcome,
        cooldown.refusals_lift_at(None, true, chrono::Utc::now()),
    )
}

/// The athlete a credential belongs to, asked on the athlete's own tap.
pub(super) async fn credential_athlete(source: &impl Source) -> Result<Option<String>, NetError> {
    source
        .current_athlete(Lane::Interactive.into())
        .await
        .map(|athlete| Some(athlete.id))
}

/// Drive a request on the shared runtime and await its outcome.
///
/// The work is spawned rather than awaited in place for two reasons: this future
/// is polled by the foreign executor, which is not a tokio context, and the JS
/// thread has to stay free while a large FIT goes up.
pub(super) async fn run_on_runtime<Fut>(job: Fut) -> FfiCallOutcome
where
    Fut: std::future::Future<Output = Result<Option<String>, NetError>> + Send + 'static,
{
    let (tx, rx) = tokio::sync::oneshot::channel();
    crate::runtime::spawn(async move {
        let _ = tx.send(job.await);
    });
    match rx.await {
        Ok(Ok(id)) => FfiCallOutcome::ok(id),
        Ok(Err(e)) => FfiCallOutcome::from_error(&e),
        // The task died without answering. Report it as local rather than as a
        // network failure: nothing is known about whether the write landed.
        Err(_) => FfiCallOutcome::internal("the request ended without reporting"),
    }
}

/// The refusal for a post made for one athlete while another is signed in.
///
/// The app checks the owner before it posts, but a sign-in can land in the
/// gap, and the engine posts with whatever credential it holds then. `None`
/// for a ride saved before rides carried their athlete: it has no owner to
/// compare and posts as it always did.
pub(super) fn athlete_mismatch(held: &str, expected: Option<&str>) -> Option<FfiCallOutcome> {
    let expected = expected?;
    if expected == held {
        return None;
    }
    Some(FfiCallOutcome {
        kind: FfiCallKind::OtherAthlete,
        id: None,
        status: None,
        detail: None,
        retry_at_ms: None,
        message: "the signed-in athlete is not the one this was recorded for".to_string(),
    })
}

/// The athlete whose credential the service holds, `None` when it holds none.
pub(crate) fn signed_in_athlete() -> Option<String> {
    SYNC_SERVICE
        .creds
        .lock_recover()
        .as_ref()
        .map(|c| c.athlete_id.clone())
}

/// Upload a recorded activity file.
///
/// `expected_athlete_id` is the athlete the ride was recorded for. A
/// different credential held now refuses the call before anything is sent.
///
/// The FIT streams from `file_path`, so a long ride never lands in memory. The
/// call resolves when the server has answered; failures come back as an
/// outcome, not as an error.
pub(crate) async fn send_activity_file(
    expected_athlete_id: Option<String>,
    file_path: String,
    filename: String,
    fields: UploadFields,
) -> FfiCallOutcome {
    run_write_for(expected_athlete_id, move |session| async move {
        upload_file_job(
            &session,
            UploadFile {
                path: &file_path,
                filename: &filename,
                external_ref: &fields.external_id,
                name: fields.name.as_deref(),
                description: fields.description.as_deref(),
                paired_event_id: fields.paired_event_id,
                device_name: fields.device_name.as_deref(),
            },
        )
        .await
    })
    .await
}

/// The writes the live source takes.
pub(crate) fn live_writes() -> WriteSet {
    crate::net::intervals::WRITES
}

/// What an uploaded file carries beside its bytes.
#[derive(Debug, Default)]
pub(crate) struct UploadFields {
    pub external_id: String,
    pub name: Option<String>,
    pub description: Option<String>,
    pub paired_event_id: Option<i64>,
    pub device_name: Option<String>,
}

/// Send the file, the work behind [`send_activity_file`].
pub(super) async fn upload_file_job(
    source: &impl SourceWrites,
    file: UploadFile<'_>,
) -> Result<Option<String>, NetError> {
    source.upload_activity(file, Lane::Interactive.into()).await
}

/// Create an activity with no file behind it, for indoor entries. See
/// `send_activity_file` for `expected_athlete_id`.
pub(crate) async fn send_manual_activity(
    expected_athlete_id: Option<String>,
    activity: ManualEntry,
) -> FfiCallOutcome {
    run_write_for(expected_athlete_id, move |session| async move {
        manual_activity_job(&session, &activity).await
    })
    .await
}

/// Create the entry, the work behind [`send_manual_activity`].
pub(super) async fn manual_activity_job(
    source: &impl SourceWrites,
    activity: &ManualEntry,
) -> Result<Option<String>, NetError> {
    source
        .create_activity(activity, Lane::Interactive.into())
        .await
}

/// Look on intervals.icu for the activity an earlier upload may have created,
/// between two local dates, under the athlete the ride was recorded for. `Ok`
/// with an id is the activity `matches` picked, `Ok` with none says the server
/// holds no such activity, and anything else is no answer.
pub(crate) async fn find_landed_activity(
    expected_athlete_id: Option<String>,
    oldest: String,
    newest: String,
    matches: impl FnOnce(&[ListedUpload]) -> Option<String> + Send + 'static,
) -> FfiCallOutcome {
    run_write_for(expected_athlete_id, move |session| async move {
        landed_activity_job(&session, &oldest, &newest, matches).await
    })
    .await
}

/// List the window and pick from it, the work behind [`find_landed_activity`].
pub(super) async fn landed_activity_job(
    source: &impl SourceWrites,
    oldest: &str,
    newest: &str,
    matches: impl FnOnce(&[ListedUpload]) -> Option<String>,
) -> Result<Option<String>, NetError> {
    let listed = source
        .activities_between(oldest, newest, Lane::Interactive.into())
        .await?;
    Ok(matches(&listed))
}

/// Set the effort the athlete gave an uploaded ride, as its `icu_rpe`. It names
/// the activity the upload created, so a failure never sends the file again.
///
/// `expected_athlete_id` is the athlete the ride belongs to: another account's
/// credential never sets its effort.
pub(crate) async fn send_activity_rpe(
    expected_athlete_id: Option<String>,
    intervals_id: String,
    rpe: u32,
) -> FfiCallOutcome {
    run_write_for(expected_athlete_id, move |session| async move {
        activity_rpe_job(&session, intervals_id, rpe).await
    })
    .await
}

/// Set the effort, the work behind [`send_activity_rpe`].
pub(super) async fn activity_rpe_job(
    source: &impl SourceWrites,
    intervals_id: String,
    rpe: u32,
) -> Result<Option<String>, NetError> {
    source
        .update_activity_rpe(&intervals_id, rpe, Lane::Interactive.into())
        .await
        .map(|()| Some(intervals_id))
}

/// Pair the activity an upload created with its planned workout. It names the
/// activity, so a failure never sends the file again.
///
/// `expected_athlete_id` is the athlete the ride belongs to: another account's
/// credential never pairs it.
pub(crate) async fn send_activity_pairing(
    expected_athlete_id: Option<String>,
    intervals_id: String,
    event: i64,
) -> FfiCallOutcome {
    run_write_for(expected_athlete_id, move |session| async move {
        activity_pairing_job(&session, intervals_id, event).await
    })
    .await
}

/// Pair the activity, the work behind [`send_activity_pairing`].
pub(super) async fn activity_pairing_job(
    source: &impl SourceWrites,
    intervals_id: String,
    event: i64,
) -> Result<Option<String>, NetError> {
    source
        .update_activity_paired(&intervals_id, event, Lane::Interactive.into())
        .await
        .map(|()| Some(intervals_id))
}

/// Set an activity's description. It names the activity the upload created,
/// so a failure never sends the file again.
pub(crate) async fn send_activity_description(
    intervals_id: String,
    description: String,
) -> FfiCallOutcome {
    run_write(move |session| async move {
        session
            .update_activity_description(&intervals_id, &description, Lane::Interactive.into())
            .await
            .map(|()| Some(intervals_id))
    })
    .await
}

/// Read the activity an upload created back off intervals.icu.
///
/// A 200 from the upload says the server took the bytes, not that the ride
/// survived: it can be rejected, deduplicated against an existing activity or
/// lost afterwards, and the device's copy is the only other one. So the
/// recording is not deleted until this reads the activity back. `Ok` means
/// present, `Http` with 404 means gone, and everything else means unknown,
/// which is not an answer and must not be treated as one.
///
/// It goes through `run_write_for` for the credential handling rather than for
/// the verb: a confirmation refused for a dead credential parks the service
/// exactly as a refused upload does, and one asked for another athlete than the
/// one signed in is refused before any request leaves.
pub(crate) async fn read_back_activity(
    expected_athlete_id: Option<String>,
    intervals_id: String,
) -> FfiCallOutcome {
    run_write_for(expected_athlete_id, move |session| async move {
        // Paced as backfill, but the recording waits on it to be deleted, so
        // it is the athlete's request and the budget always lets it go.
        session
            .activity_body(&intervals_id, Dispatch::new(Lane::Backfill, Intent::User))
            .await
            .map(|_| Some(intervals_id))
    })
    .await
}

/// Read from intervals.icu with the held credential, keeping what the job
/// fetched beside how the call ended. The value is `None` unless the outcome
/// is `Ok`.
pub(super) async fn run_fetch<T, F, Fut>(job: F) -> (FfiCallOutcome, Option<T>)
where
    T: Send + 'static,
    F: FnOnce(LiveSource) -> Fut + Send + 'static,
    Fut: std::future::Future<Output = Result<T, NetError>> + Send + 'static,
{
    let slot = Arc::new(Mutex::new(None));
    let kept = slot.clone();
    let outcome = run_write(move |session| async move {
        let value = job(session).await?;
        *kept.lock_recover() = Some(value);
        Ok(None)
    })
    .await;
    let value = slot.lock_recover().take();
    (outcome, value)
}

/// The activity as intervals.icu holds it now, as the JSON it sent.
pub(crate) async fn fetch_activity_json(intervals_id: String) -> (FfiCallOutcome, Option<String>) {
    run_fetch(move |session| async move {
        session
            .activity_body(&intervals_id, Dispatch::new(Lane::Backfill, Intent::User))
            .await
    })
    .await
}

/// The file intervals.icu holds for the activity, byte for byte.
pub(crate) async fn fetch_activity_file(intervals_id: String) -> (FfiCallOutcome, Option<Vec<u8>>) {
    run_fetch(move |session| async move {
        session
            .original_file(&intervals_id, Dispatch::new(Lane::Backfill, Intent::User))
            .await
    })
    .await
}

/// Replace the activity's file in place from `file_path`. `Ok` with an id says
/// the file was replaced under that id, and `Ok` with none says intervals.icu
/// held that file already.
pub(crate) async fn replace_activity_file_in_place(
    intervals_id: String,
    file_path: String,
    filename: String,
    keep_intervals: bool,
) -> FfiCallOutcome {
    run_write(move |session| async move {
        replace_file_job(
            &session,
            &intervals_id,
            &file_path,
            &filename,
            keep_intervals,
        )
        .await
    })
    .await
}

/// Post the replacement, the work behind [`replace_activity_file_in_place`].
pub(super) async fn replace_file_job(
    source: &impl SourceWrites,
    intervals_id: &str,
    file_path: &str,
    filename: &str,
    keep_intervals: bool,
) -> Result<Option<String>, NetError> {
    let answer = source
        .replace_activity_file(
            intervals_id,
            file_path,
            filename,
            keep_intervals,
            Lane::Interactive.into(),
        )
        .await?;
    Ok(match answer {
        Replaced::Under(id) => Some(id),
        Replaced::Unchanged => None,
    })
}

/// Run one swap step on a blocking thread: it makes several requests in a
/// row and must not hold the JavaScript thread or the calling executor.
pub(super) async fn swap_off_thread<R: Send + 'static>(
    activity_id: String,
    step: fn(&dyn crate::net::garmin_swap::SwapLink, &str) -> R,
) -> R {
    let (tx, rx) = tokio::sync::oneshot::channel();
    crate::threads::spawn_named("garmin-swap", move || {
        let _ = tx.send(step(&crate::net::garmin_swap::Live, &activity_id));
    });
    rx.await.expect("the swap thread reports before it ends")
}

/// A swap the athlete asked for or undid, run and recorded as a run of one.
pub(super) async fn swap_recorded(
    activity_id: String,
    how: crate::net::garmin_swap::SwapHow,
) -> crate::net::garmin_swap::FfiSwapResult {
    use crate::net::garmin_swap::SwapHow;
    let install = crate::persistence::engine_install();
    let started_at = crate::persistence::attempts::now_ms();
    let id = activity_id.clone();
    let result = match how {
        SwapHow::Undo => swap_off_thread(activity_id, crate::net::garmin_swap::undo).await,
        SwapHow::Update => swap_off_thread(activity_id, crate::net::garmin_swap::update).await,
        _ => swap_off_thread(activity_id, crate::net::garmin_swap::replace).await,
    };
    crate::net::garmin_swap::record_swap_run(install, started_at, how, &[(id, result.outcome)]);
    result
}

/// Run a write against the held credential.
pub(super) async fn run_write<F, Fut>(job: F) -> FfiCallOutcome
where
    F: FnOnce(LiveSource) -> Fut + Send + 'static,
    Fut: std::future::Future<Output = Result<Option<String>, NetError>> + Send + 'static,
{
    run_write_for(None, job).await
}

/// Run a write against the held credential, refusing when it belongs to an
/// athlete other than `expected`.
pub(super) async fn run_write_for<F, Fut>(expected: Option<String>, job: F) -> FfiCallOutcome
where
    F: FnOnce(LiveSource) -> Fut + Send + 'static,
    Fut: std::future::Future<Output = Result<Option<String>, NetError>> + Send + 'static,
{
    let session = match SYNC_SERVICE.build_session() {
        Ok(session) => session,
        Err(e) => return FfiCallOutcome::internal(e.message),
    };
    write_with(session, expected, job).await
}

/// Run a write against `session`, the credential already in hand, refusing
/// when it belongs to an athlete other than `expected`.
pub(super) async fn write_with<S, F, Fut>(
    session: S,
    expected: Option<String>,
    job: F,
) -> FfiCallOutcome
where
    S: SourceWrites + Clone + 'static,
    F: FnOnce(S) -> Fut + Send + 'static,
    Fut: std::future::Future<Output = Result<Option<String>, NetError>> + Send + 'static,
{
    if let Some(refusal) = athlete_mismatch(session.account(), expected.as_deref()) {
        return refusal;
    }
    // Kept back for the confirmation, for the same reason as `spawn_once`.
    let confirm = session.clone();
    // A write refused for a dead credential parks the service, so an upload
    // reaches the same session-expiry path a failed sync already does. The
    // confirmation goes inside the spawn with the job: awaited out here it
    // would reach the transport from the foreign executor, which is not a
    // tokio context, and panic rather than park.
    run_on_runtime(async move {
        let result = job(session).await;
        if matches!(result, Err(NetError::Unauthorized)) {
            park_auth_expired(&confirm).await;
        }
        result
    })
    .await
}

/// End the athlete's link between intervals.icu and this application with the
/// OAuth token the session holds. Nothing is sent for any other credential. A
/// 401 means the token is already dead, which is the outcome asked for, so it
/// answers ended and does not park the session. The credential is left in
/// place: the caller forgets it next.
pub(crate) async fn disconnect_held_app() -> FfiDisconnectApp {
    let transport = match SYNC_SERVICE.oauth_transport() {
        None => return FfiDisconnectApp::NoOAuthToken,
        Some(Err(failure)) => {
            return FfiDisconnectApp::Failed {
                reason: failure.reason,
                message: failure.message,
            };
        }
        Some(Ok(transport)) => transport,
    };
    let (tx, rx) = tokio::sync::oneshot::channel();
    crate::runtime::spawn(async move {
        let _ = tx.send(LiveSource::disconnect_app(&transport, Lane::Interactive.into()).await);
    });
    match rx.await {
        Ok(Ok(())) | Ok(Err(NetError::Unauthorized)) => FfiDisconnectApp::Ended,
        Ok(Err(e)) => {
            let failure = SyncFailure::from(&e);
            FfiDisconnectApp::Failed {
                reason: failure.reason,
                message: failure.message,
            }
        }
        Err(_) => FfiDisconnectApp::Failed {
            reason: FfiSyncErrorReason::Internal,
            message: "the request ended without reporting".into(),
        },
    }
}
