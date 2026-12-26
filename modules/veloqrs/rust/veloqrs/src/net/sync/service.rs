use super::*;

/// The long-lived service: status + credentials + base URL. One instance lives in
/// the `SYNC_SERVICE` static; tests construct their own.
pub struct SyncService {
    pub(super) inner: Mutex<SyncInner>,
    pub(super) creds: Mutex<Option<Credentials>>,
    /// Set while the app is in a session that has no intervals.icu account,
    /// which holds no credential and is not signed out.
    pub(super) accountless: AtomicBool,
    /// Bumped each time the held credential is set or cleared, inside the
    /// credentials lock. A session carries the value it was built under, so
    /// a refusal on a replaced token is told from one on the held token.
    pub(super) generation: AtomicU64,
    pub(super) base_url: Mutex<String>,
    /// Starts a default sync the slot refused, once it frees.
    pub(super) start_full: Box<dyn Fn(bool, SyncCause) -> FfiStartOutcome + Send + Sync>,
    /// Starts a window the slot refused, once it frees.
    pub(super) start_window:
        Box<dyn Fn(String, String, SyncCause) -> FfiStartOutcome + Send + Sync>,
}

impl SyncService {
    #[cfg(test)]
    pub(super) fn new() -> Self {
        Self::starting_windows_with(|_, _| {})
    }

    #[cfg(test)]
    pub(super) fn starting_windows_with(
        start_window: impl Fn(String, String) + Send + Sync + 'static,
    ) -> Self {
        Self::starting_with(
            |_, _| FfiStartOutcome::Started,
            move |oldest, newest, _| {
                start_window(oldest, newest);
                FfiStartOutcome::Started
            },
        )
    }

    pub(super) fn starting_with(
        start_full: impl Fn(bool, SyncCause) -> FfiStartOutcome + Send + Sync + 'static,
        start_window: impl Fn(String, String, SyncCause) -> FfiStartOutcome + Send + Sync + 'static,
    ) -> Self {
        SyncService {
            inner: Mutex::new(SyncInner::default()),
            creds: Mutex::new(None),
            accountless: AtomicBool::new(false),
            generation: AtomicU64::new(0),
            base_url: Mutex::new(crate::net::LIVE_BASE_URL.to_string()),
            start_full: Box::new(start_full),
            start_window: Box::new(start_window),
        }
    }

    pub(super) fn set_credentials(&self, method: AuthKind, secret: String, athlete_id: String) {
        {
            let mut g = self.creds.lock_recover();
            *g = Some(Credentials {
                method,
                secret,
                athlete_id,
            });
            self.accountless.store(false, Ordering::SeqCst);
            self.generation.fetch_add(1, Ordering::SeqCst);
        }
        // A credential the athlete just gave is not the one that was
        // rejected, so the park is released here and nowhere else.
        self.release_auth_park();
    }

    /// Enter a session with no account: the credential goes, as on a sign-out,
    /// and the service remembers that somebody is still using the library.
    pub(super) fn enter_accountless(&self) {
        self.clear_credentials();
        self.accountless.store(true, Ordering::SeqCst);
    }

    pub(super) fn is_accountless(&self) -> bool {
        self.accountless.load(Ordering::SeqCst)
    }

    pub(super) fn clear_credentials(&self) {
        {
            let mut g = self.creds.lock_recover();
            *g = None;
            self.accountless.store(false, Ordering::SeqCst);
            self.generation.fetch_add(1, Ordering::SeqCst);
        }
        // A sign-out leaves nothing to be rejected, and the next sign-in must
        // not find the park still standing.
        self.release_auth_park();
        // A running sync built its transport before it spawned, with the token
        // already baked in, so clearing the credential does not stop it on its
        // own. Stop the dispatch as well, or the signed-out athlete's next step
        // still goes out and still writes what it fetches.
        self.request_cancel();
    }

    /// Whether `athlete_id` is still the athlete this device is signed in as.
    ///
    /// A sync carries the athlete it was started for and re-asks between steps,
    /// so a sign-out or a second athlete signing in stops the run rather than
    /// letting it write one athlete's data into the other's database. No
    /// credential at all authorises nobody.
    pub(super) fn still_signed_in(&self, athlete_id: &str) -> bool {
        let g = self.creds.lock_recover();
        g.as_ref().is_some_and(|c| c.athlete_id == athlete_id)
    }

    /// The scheme of the held credential, or none while signed out.
    pub(super) fn held_kind(&self) -> Option<AuthKind> {
        let g = self.creds.lock_recover();
        g.as_ref().map(|c| c.method)
    }

    /// Lift or restore the backfill's day cap on `gov`. Lifting is refused
    /// unless the held credential is a personal key: the shared pool of the
    /// OAuth application is not the athlete's to spend.
    pub(super) fn set_backfill_cap_lifted(
        &self,
        gov: &governor::Governor,
        lifted: bool,
    ) -> Result<(), VeloqError> {
        if lifted && self.held_kind() != Some(AuthKind::ApiKey) {
            return Err(VeloqError::ParseError {
                msg: "the backfill day cap can be lifted only on a personal key sign-in"
                    .to_string(),
            });
        }
        gov.lift_backfill_cap(gov.now(), lifted);
        if lifted {
            crate::net::resume::bring_forward_now();
        }
        Ok(())
    }

    /// Waive the originals' tenth for this process. Refused unless the day
    /// cap is lifted on a personal key sign-in.
    pub(super) fn waive_originals_share(&self, gov: &governor::Governor) -> Result<(), VeloqError> {
        if self.held_kind() != Some(AuthKind::ApiKey) || !gov.backfill_cap_is_lifted(gov.now()) {
            return Err(VeloqError::ParseError {
                msg: "the originals share can be waived only while the backfill day cap is lifted on a personal key sign-in"
                    .to_string(),
            });
        }
        gov.waive_originals_share(gov.now(), true);
        Ok(())
    }

    /// A credential was given: any sign-in but a personal key puts the
    /// backfill's day cap back.
    pub(super) fn note_credentials_given(&self, gov: &governor::Governor, kind: AuthKind) {
        if kind != AuthKind::ApiKey {
            gov.lift_backfill_cap(gov.now(), false);
        }
    }

    /// The athlete signed out: the backfill's day cap goes back.
    pub(super) fn note_signed_out(&self, gov: &governor::Governor) {
        gov.lift_backfill_cap(gov.now(), false);
    }

    /// The athlete id the held credential belongs to, if any.
    pub(super) fn athlete_id(&self) -> Option<String> {
        let g = self.creds.lock_recover();
        g.as_ref().map(|c| c.athlete_id.clone())
    }

    /// Build the session the held credentials and base URL name.
    pub(super) fn build_session(&self) -> Result<LiveSource, SyncFailure> {
        let creds_guard = self.creds.lock_recover();
        let creds = creds_guard.as_ref().ok_or_else(|| {
            SyncFailure::new(FfiSyncErrorReason::NotConfigured, "no credentials set")
        })?;
        let base = self.base_url.lock_recover().clone();
        let transport = Transport::new(base, creds.method.auth_method(&creds.secret))
            .map_err(|e| SyncFailure::new(FfiSyncErrorReason::NotConfigured, e))?;
        Ok(live_source(transport, creds.athlete_id.clone())
            .built_under(self.generation.load(Ordering::SeqCst)))
    }

    /// The transport for the held OAuth token, or none when the session holds
    /// any other credential or none. Built before anything clears the token.
    pub(super) fn oauth_transport(&self) -> Option<Result<Transport, SyncFailure>> {
        let creds_guard = self.creds.lock_recover();
        let creds = creds_guard
            .as_ref()
            .filter(|c| c.method == AuthKind::OAuth)?;
        let base = self.base_url.lock_recover().clone();
        Some(
            Transport::new(base, creds.method.auth_method(&creds.secret))
                .map_err(|e| SyncFailure::new(FfiSyncErrorReason::NotConfigured, e)),
        )
    }

    /// Whether the feed is offered the account search: the held credential's
    /// source answers one. With no intervals.icu credential there is no source,
    /// and the search is not offered.
    pub(crate) fn remote_search_offered(&self) -> bool {
        self.build_session().is_ok_and(|session| session.searches())
    }

    /// Whether the credential `source` was built under is still the held one.
    /// A source bound to none counts as current.
    pub(super) fn holds_generation(&self, source: &impl Source) -> bool {
        source
            .credential_generation()
            .is_none_or(|g| g == self.generation.load(Ordering::SeqCst))
    }

    /// Atomically claim the running slot and move to `Syncing`. Returns false if a
    /// sync is already in flight (so commands are idempotent under rapid taps).
    #[cfg(test)]
    pub(super) fn try_begin(&self) -> bool {
        self.claim_slot().is_ok()
    }

    /// Claim the slot, or name why not: a parked credential or a held slot.
    ///
    /// Both are read under the one lock that claims. Read apart, a park
    /// landing between the two reads would answer `Busy` for a credential
    /// that no retry brings back.
    #[cfg(test)]
    pub(super) fn claim_slot(&self) -> Result<(), FfiStartOutcome> {
        self.claim_slot_for(SyncRequest::Full { force: false })
    }

    #[cfg(test)]
    pub(super) fn claim_slot_for(&self, request: SyncRequest) -> Result<(), FfiStartOutcome> {
        self.claim_run_for(request, SyncCause::Schedule).map(|_| ())
    }

    /// Claim the slot for `request` and return the token of the run that now
    /// holds it, or name why not.
    ///
    /// A run refused because the slot is held is kept owed under the same
    /// lock, so the finish that frees the slot cannot pass between the
    /// refusal and the record and leave it unasked. The one refusal not kept
    /// is a default sync behind a default sync for the same athlete, which
    /// fetches what it would have.
    pub(super) fn claim_run_for(
        &self,
        request: SyncRequest,
        cause: SyncCause,
    ) -> Result<u64, FfiStartOutcome> {
        let athlete_id = self.athlete_id();
        let mut inner = self.inner.lock_recover();
        if inner.auth_expired {
            return Err(FfiStartOutcome::NotConfigured);
        }
        if inner.running.is_some() {
            if let Some(athlete_id) = athlete_id {
                inner.owe_unless_covered(OwedRun {
                    athlete_id,
                    request,
                    cause,
                });
            }
            return Err(FfiStartOutcome::Busy);
        }
        // A rebuild's catalogue copy is bringing the activities across, so a
        // sync now would fetch them again. Its end resumes the sync.
        if crate::persistence::library::carry::holds() {
            return Err(FfiStartOutcome::Held);
        }
        inner.running = Some(request);
        inner.running_for = athlete_id;
        inner.run_seq += 1;
        inner.run_token = inner.run_seq;
        let token = inner.run_token;
        inner.install = Some(crate::persistence::engine_install());
        inner.cancel = false;
        inner.stopped = false;
        inner.state = SyncState::Syncing;
        inner.total = 1;
        inner.in_flight = 1;
        inner.completed = 0;
        inner.last_error = None;
        inner.last_error_reason = None;
        inner.retry_at = None;
        inner.deferred_until = None;
        inner.run_cause = cause;
        inner.run_started_ms = Some(now_ms());
        inner.run_ledger = SyncLedger::begin();
        Ok(token)
    }

    /// Claim the slot and build the transport, naming why when either refuses.
    ///
    /// The two refusals are opposite situations, a slot held for a moment and a
    /// credential that is not there, and the caller's only sane reaction to
    /// them differs. Deciding it here keeps both starts honest and keeps the
    /// verdict out of the FFI methods, which cannot be tested without the
    /// global service.
    #[cfg(test)]
    pub(super) fn try_start(&self) -> Result<LiveSource, FfiStartOutcome> {
        self.try_start_for(SyncRequest::Full { force: false })
    }

    #[cfg(test)]
    pub(super) fn try_start_for(
        &self,
        request: SyncRequest,
    ) -> Result<LiveSource, FfiStartOutcome> {
        self.try_start_caused(request, SyncCause::Schedule)
    }

    pub(super) fn try_start_caused(
        &self,
        request: SyncRequest,
        cause: SyncCause,
    ) -> Result<LiveSource, FfiStartOutcome> {
        let token = self.claim_run_for(request, cause)?;
        match self.build_session() {
            Ok(session) => Ok(session.for_run(token)),
            Err(_) => {
                // No credential is a state, not a failed sync: an athlete who
                // imports files never signs in, and no run was attempted, so
                // none is recorded.
                self.inner.lock_recover().run_started_ms = None;
                self.finish(SyncState::Idle, None, false);
                Err(FfiStartOutcome::NotConfigured)
            }
        }
    }

    /// Forget the bodies the running job has named, as a pass of it begins.
    pub(crate) fn note_bodies_at_start(&self) {
        let mut inner = self.inner.lock_recover();
        inner.run_ledger.added.clear();
        inner.run_ledger.changed.clear();
    }

    /// Add what a stored page inserted and replaced to the running job. A
    /// page stored while no run holds the slot is not a sync's and counts
    /// for none.
    pub(crate) fn note_bodies_stored(&self, stored: &crate::persistence::activity::StoredBodies) {
        let mut inner = self.inner.lock_recover();
        if inner.run_started_ms.is_some() {
            inner.run_ledger.added.extend(stored.added.iter().cloned());
            inner
                .run_ledger
                .changed
                .extend(stored.changed_ids.iter().cloned());
        }
    }

    /// Add what the census did to the running job.
    pub(crate) fn note_census(&self, outcome: &crate::persistence::activity::CensusOutcome) {
        let mut inner = self.inner.lock_recover();
        if inner.run_started_ms.is_some() {
            inner.run_ledger.removed += outcome.removed.len() as u32;
            inner.run_ledger.kept.extend(outcome.kept.iter().cloned());
        }
    }

    /// Name an activity whose body the running job could not fetch.
    pub(crate) fn note_body_failed(&self, activity_id: &str, reason: String) {
        let mut inner = self.inner.lock_recover();
        if inner.run_started_ms.is_some() {
            inner
                .run_ledger
                .failed
                .push((activity_id.to_string(), reason));
        }
    }

    /// The key the running job's history row and removals are written under.
    pub(crate) fn run_key(&self) -> Option<crate::persistence::job_runs::RunKey> {
        self.inner.lock_recover().run_ledger.key.clone()
    }

    /// The sync holding the slot now, for the background jobs read. `None`
    /// while the slot is free.
    pub(crate) fn running_sync(&self) -> Option<RunningSync> {
        let inner = self.inner.lock_recover();
        inner.running.as_ref()?;
        Some(RunningSync {
            step: inner.step,
            completed: inner.completed,
            total: inner.total,
            cause: inner.run_cause,
            started_ms: inner.run_started_ms,
        })
    }

    /// Declare how many steps the job will run, so a poll of the status shows
    /// real progress instead of a single opaque unit.
    pub(super) fn begin_steps(&self, total: u32) {
        let mut inner = self.inner.lock_recover();
        inner.total = total;
        inner.completed = 0;
        inner.step = None;
        inner.step_items_done = 0;
        inner.step_items_total = 0;
        inner.in_flight = 1;
    }

    /// What started the run in flight.
    pub(super) fn run_cause(&self) -> SyncCause {
        self.inner.lock_recover().run_cause
    }

    /// Name the step about to run, for the line that says what is happening.
    ///
    /// Set on entry rather than on completion, because the step an athlete is
    /// waiting on is the one in flight, not the one that just landed.
    pub(super) fn begin_step(&self, step: FfiSyncStep) {
        {
            let mut inner = self.inner.lock_recover();
            inner.step = Some(step);
            inner.step_items_done = 0;
            inner.step_items_total = 0;
        }
        observer::notify(Announcement::SyncProgress);
    }

    /// Report how many activities the running step has handled of how many it
    /// owes, so a step that walks the library for minutes shows how far along
    /// it is.
    pub(super) fn set_step_items(&self, done: u32, total: u32) {
        {
            let mut inner = self.inner.lock_recover();
            inner.step_items_done = done;
            inner.step_items_total = total;
        }
        observer::notify(Announcement::SyncProgress);
    }

    /// Advance the completed counter by one step.
    pub(super) fn complete_step(&self) {
        {
            let mut inner = self.inner.lock_recover();
            inner.completed = (inner.completed + 1).min(inner.total);
        }
        observer::notify(Announcement::SyncProgress);
    }

    /// Terminal transition for a finished job. The one place a job ends, so it
    /// is the one place the settle is announced.
    pub fn finish(&self, state: SyncState, failure: Option<SyncFailure>, success: bool) {
        self.finish_for(None, state, failure, success);
    }

    /// The terminal transition of the run `source` was claimed for. A run that
    /// was ended or replaced since leaves the slot to whoever holds it now.
    pub(super) fn finish_run(
        &self,
        source: &impl Source,
        state: SyncState,
        failure: Option<SyncFailure>,
        success: bool,
    ) {
        self.finish_for(source.run_token(), state, failure, success);
    }

    pub(super) fn finish_for(
        &self,
        run: Option<u64>,
        state: SyncState,
        failure: Option<SyncFailure>,
        success: bool,
    ) {
        let stamp;
        let failed_install;
        let failed_with;
        let ended_run;
        let mut retry_at = None;
        let now = chrono::Utc::now();
        // Read before the service's own lock, so no governor lock is taken
        // under it.
        let cooldown = crate::net::governor::GOVERNOR.cooldown_until(now);
        let resume = {
            let mut inner = self.inner.lock_recover();
            if run.is_some_and(|token| token != inner.run_token) {
                log::info!("[Sync] a run that was already ended or replaced finished; ignored");
                return;
            }
            inner.run_token = 0;
            let install = inner.install.take();
            failed_install = install;
            let resume = inner.resume.take();
            let started = inner.run_started_ms.take().map(|started_ms| EndedSync {
                started_ms,
                cause: inner.run_cause,
                ledger: std::mem::take(&mut inner.run_ledger),
                outcome: RunOutcome::Failed,
                ended_because: FfiRunEnd::error(
                    crate::persistence::job_failures::FfiJobFailureReason::Other,
                ),
            });
            // A park outlives whatever was running when it landed. Without
            // this the interrupted run's own tail wrote `Idle` over it and
            // the athlete was never told the session was gone.
            if inner.auth_expired && state != SyncState::AuthExpired {
                inner.running = None;
                inner.running_for = None;
                inner.in_flight = 0;
                inner.step = None;
                drop(inner);
                if let (Some(install), Some(ended)) = (install, started) {
                    record_sync_end(install, ended);
                }
                observer::notify(Announcement::SyncSettled);
                return;
            }
            stamp = install.filter(|_| success && failure.is_none() && state == SyncState::Idle);
            let ended = inner.running.take();
            let ended_for = inner.running_for.take();
            // A run cancelled on purpose is not owed again: a sign-out or a
            // clear stopped it, and the clear restarts its own.
            if let (Some(request), Some(athlete_id), Some(failure)) = (ended, ended_for, &failure)
                && state == SyncState::Idle
                && !inner.cancel
                && reconnect_cures(failure.reason)
            {
                owe_into(
                    &mut inner.owed_to_reconnect,
                    OwedRun {
                        athlete_id,
                        request,
                        cause: SyncCause::Schedule,
                    },
                );
                // A phone that never reads as offline gives no edge, so the
                // first transient failure is asked again after a short wait,
                // and the pending time holds the banner back meanwhile.
                if short_wait_cures(failure.reason) && !inner.transient_retried {
                    inner.transient_retried = true;
                    let at = chrono::Utc::now() + TRANSIENT_RETRY_WAIT;
                    inner.retry_at = Some(at);
                    retry_at = Some(at);
                }
            }
            if success {
                inner.transient_retried = false;
            }
            inner.state = state;
            inner.in_flight = 0;
            inner.step = None;
            inner.step_items_done = 0;
            inner.step_items_total = 0;
            if success {
                inner.completed = inner.total;
            }
            inner.last_error_reason = failure.as_ref().map(|f| f.reason);
            failed_with = failure
                .as_ref()
                .map(|f| f.reason)
                .filter(|_| !run_is_paused(inner.retry_at, inner.deferred_until, cooldown, now));
            let deferred = inner.deferred_until.is_some_and(|at| at > now);
            let outcome = sync_outcome(failure.is_some(), failed_with.is_some(), success, deferred);
            let ended_because = sync_end(failure.as_ref().map(|f| f.reason), success, deferred);
            ended_run = started.map(|ended| EndedSync {
                outcome,
                ended_because,
                ..ended
            });
            inner.last_error = failure.map(|f| f.message);
            // A parked credential starts nothing, so a waiting restart goes
            // with it.
            resume.filter(|_| !inner.auth_expired)
        };
        // After the service lock is released, since the engine lock is taken,
        // and before the settle is announced so a read on it sees the time.
        if let Some(install) = stamp {
            stamp_last_success(install);
        }
        if let (Some(install), Some(reason)) = (failed_install, failed_with) {
            stamp_source_error(install, reason);
        }
        if let (Some(install), Some(ended)) = (failed_install, ended_run) {
            record_sync_end(install, ended);
        }
        observer::notify(Announcement::SyncSettled);
        if let Some(resume) = resume
            && self.still_signed_in(&resume.athlete_id)
        {
            (resume.start)();
        }
        if let Some(at) = retry_at {
            crate::net::resume::resume_at(at);
        }
        self.start_owed_runs();
    }

    /// The short wait after a first transient failure has passed: the runs it
    /// left owed to the connection start again, as on an online edge.
    #[cfg_attr(test, allow(dead_code))] // reached only from the non-test sleeper thread
    pub(crate) fn retry_transient_failure(&self) {
        let due = {
            let inner = self.inner.lock_recover();
            inner.transient_retried && !inner.owed_to_reconnect.is_empty()
        };
        if due {
            self.reconnected();
        }
    }

    /// The connection came back: the runs a failure left owed to it join the
    /// runs owed to the slot, unless the run in flight already fetches them,
    /// and start as it frees.
    ///
    /// The one place a failed sync or window is asked again. A screen that
    /// wanted the window asks nothing on the edge itself.
    pub(crate) fn reconnected(&self) {
        {
            let mut inner = self.inner.lock_recover();
            if inner.auth_expired {
                return;
            }
            for run in std::mem::take(&mut inner.owed_to_reconnect) {
                inner.owe_unless_covered(run);
            }
        }
        self.start_owed_runs();
    }

    /// The app came back from the background: start the default sync.
    ///
    /// The one place a return is turned into network work, so a screen
    /// mounted twice cannot start it twice and a run that settled with an
    /// error is asked again here rather than from a hook. The profile is left
    /// to its age gate. Nothing starts while the credential is parked, for no
    /// credential, which is a signed-out or demo install, or while the engine
    /// is suspended, whose resume restarts what it cut short.
    ///
    /// The return is a fresh attempt, with the network as the phone finds it
    /// now. The process lives in the background for hours and syncs there,
    /// from the resume sleeper and every online edge, where a run fails on
    /// a restricted network and spends the one short-wait retry. So the
    /// return re-arms it, and a transient failure it asks again is no longer
    /// current: the fresh attempt's own finish decides the banner, not a
    /// run that ended while nobody was looking.
    pub(crate) fn foregrounded(&self) {
        if crate::persistence::suspension::is_suspended() || self.athlete_id().is_none() {
            return;
        }
        {
            let mut inner = self.inner.lock_recover();
            if inner.auth_expired {
                return;
            }
            inner.transient_retried = false;
            if inner.last_error_reason.is_some_and(reconnect_cures) {
                inner.last_error = None;
                inner.last_error_reason = None;
            }
            // A phone that never read as offline gives no online edge, so the
            // runs a transient failure left owed to the connection are owed
            // to the return as well. The default sync joins them, once, unless
            // the run in flight already fetches it.
            for run in std::mem::take(&mut inner.owed_to_reconnect) {
                inner.owe_unless_covered(run);
            }
            inner.owe_unless_covered(OwedRun {
                athlete_id: self.athlete_id().unwrap_or_default(),
                request: SyncRequest::Full { force: false },
                cause: SyncCause::Foreground,
            });
        }
        self.start_owed_runs();
    }

    /// Start the runs the slot refused, oldest ask first, until one of them
    /// holds it again. The rest wait for that run's finish.
    ///
    /// A start that does not take the slot, a window that landed meanwhile
    /// and answers `NotOwed`, a default sync held by a cooldown, an engine not
    /// open, is passed over for the next. Nothing starts while the credential
    /// is parked or the engine is suspended: the resume that ends a suspension
    /// restarts the run it cut short, and that run's finish comes back here.
    /// A run owed for an athlete who has since signed out is dropped.
    pub(super) fn start_owed_runs(&self) {
        if crate::persistence::suspension::is_suspended() {
            return;
        }
        loop {
            let next = {
                let mut inner = self.inner.lock_recover();
                if inner.running.is_some() || inner.auth_expired || inner.owed.is_empty() {
                    return;
                }
                inner.owed.remove(0)
            };
            if !self.still_signed_in(&next.athlete_id) {
                continue;
            }
            let outcome = match next.request {
                SyncRequest::Full { force } => (self.start_full)(force, next.cause),
                SyncRequest::Window { oldest, newest } => {
                    (self.start_window)(oldest, newest, next.cause)
                }
            };
            // The start that refused kept the run owed to the connection, so
            // the online edge asks for it; the runs behind it would be
            // refused the same way.
            if outcome == FfiStartOutcome::Offline {
                return;
            }
        }
    }

    /// Keep a run that was refused for want of a connection owed to the
    /// connection, so the online edge starts it. A signed-out install owes
    /// nothing.
    pub(super) fn owe_to_reconnect(&self, request: SyncRequest) {
        let Some(athlete_id) = self.athlete_id() else {
            return;
        };
        let mut inner = self.inner.lock_recover();
        owe_into(
            &mut inner.owed_to_reconnect,
            OwedRun {
                athlete_id,
                request,
                cause: SyncCause::Schedule,
            },
        );
    }

    /// End the run on a refusal from intervals.icu or the request budget,
    /// recording when it lifts and asking the engine to resume the work then.
    ///
    /// Only intervals.icu refusing, a 429 or the cooldown one left, is told to
    /// the athlete as a pause. The install's own allowance holding the work
    /// back is pacing, not a fault: the run ends with nothing to report, the
    /// work stays owed, and a restart waits for the allowance to free. Such a
    /// run still reports `earlier`, a step that failed before it stopped.
    pub(super) fn finish_refused(
        &self,
        source: &impl Source,
        step: FfiSyncStep,
        e: &NetError,
        earlier: Option<SyncFailure>,
    ) {
        let now = chrono::Utc::now();
        if let NetError::Deferred { until } = e
            && source.cooldown_until(now).is_none()
        {
            log::info!("[Sync] {step:?} step waits for the request allowance until {until}");
            self.inner.lock_recover().deferred_until = Some(*until);
            self.finish_run(source, SyncState::Idle, earlier, false);
            crate::net::resume::resume_at(*until);
            return;
        }
        let retry_at = source.refusal_lifts_at(e, now);
        let failure = SyncFailure::from(e);
        log::info!(
            "[Sync] {:?} step refused, resuming at {:?}: {}",
            step,
            retry_at,
            failure.message
        );
        self.inner.lock_recover().retry_at =
            retry_at.filter(|_| source.cooldown_until(now).is_none());
        self.finish_run(
            source,
            SyncState::Idle,
            Some(SyncFailure::new(
                failure.reason,
                format!("{:?}: {}", step, failure.message),
            )),
            false,
        );
        if let Some(at) = retry_at {
            crate::net::resume::resume_at(at);
        }
    }

    /// Park the service on a credential the profile confirmed as rejected.
    ///
    /// The running slot is released, since nothing more will succeed on this
    /// token, but the latch is what keeps the state: a sync that was already
    /// mid-step reaches its own `finish` afterwards, and that call used to
    /// overwrite `AuthExpired` with `Idle`.
    pub fn park_auth_expired_now(&self) {
        self.park_for(None);
    }

    pub(super) fn park_for(&self, run: Option<u64>) {
        {
            let mut inner = self.inner.lock_recover();
            if run.is_some_and(|token| token != inner.run_token) {
                return;
            }
            inner.auth_expired = true;
            // The run that was mid-step holds the rejected credential. Its
            // loop reads the cancel flag between steps and inside a walk, so
            // the park raises it: otherwise the run kept sending requests on
            // a token already known dead until one of them came back 401.
            inner.cancel = true;
        }
        self.finish_for(
            run,
            SyncState::AuthExpired,
            Some(SyncFailure::unauthorized()),
            false,
        );
    }

    /// Park the service on a credential `source` confirmed as rejected, when
    /// that is still the credential held. A refusal on a token that a later
    /// sign-in replaced says nothing about the new one.
    pub async fn park_if_rejected(&self, source: &impl Source) {
        if !source.confirm_rejected().await {
            log::info!("[Sync] a 401 was not confirmed by the profile, the session stands");
        } else if !self.holds_generation(source) {
            log::info!("[Sync] a 401 on a replaced credential, the new session stands");
        } else {
            self.park_auth_expired_now();
        }
    }

    /// End the run `source` was claimed for on a 401: parked when the held
    /// credential is confirmed rejected, a failed run otherwise.
    pub(super) async fn end_unauthorized(&self, source: &impl Source) {
        let run = source.run_token();
        if source.confirm_rejected().await && self.holds_generation(source) {
            self.park_for(run);
        } else {
            self.finish_for(
                run,
                SyncState::Idle,
                Some(SyncFailure::from(&NetError::Unauthorized)),
                false,
            );
        }
    }

    /// Release the park. Only a credential change does this.
    pub(super) fn release_auth_park(&self) {
        let mut inner = self.inner.lock_recover();
        inner.auth_expired = false;
        if inner.state == SyncState::AuthExpired {
            inner.state = SyncState::Idle;
        }
    }

    /// Soft cancel: flag the loop so it stops dispatching new work. An in-flight
    /// request is allowed to finish.
    pub(crate) fn request_cancel(&self) {
        let mut inner = self.inner.lock_recover();
        inner.cancel = true;
        inner.stopped = true;
        // Pause dispatch while a request is in flight; the job's terminal
        // transition then settles back to Idle.
        if inner.running.is_some() {
            inner.state = SyncState::Paused;
        }
    }

    /// Cancel as `request_cancel` does and hand back what was running, or
    /// `None` when nothing was. A partial clear calls this so the run it cuts
    /// short can be started again once the wipe has ended.
    pub(crate) fn interrupt(&self) -> Option<Interrupted> {
        let running = {
            let inner = self.inner.lock_recover();
            inner.running.clone()
        };
        let athlete_id = self.athlete_id();
        self.request_cancel();
        Some(Interrupted {
            request: running?,
            athlete_id: athlete_id?,
        })
    }

    /// Start again what `interrupt` cut short, once the wipe has ended.
    ///
    /// Starts nothing when the athlete signed out or changed, or when the
    /// credential is parked as rejected. While the cancelled run still holds
    /// the slot the start is parked and `finish` runs it, so the run it
    /// replaces cannot refuse it as busy.
    pub(crate) fn resume_after_clear(
        &self,
        interrupted: Interrupted,
        start: impl FnOnce() + Send + 'static,
    ) {
        if !self.still_signed_in(&interrupted.athlete_id) {
            return;
        }
        {
            let mut inner = self.inner.lock_recover();
            if inner.auth_expired {
                return;
            }
            if inner.running.is_some() {
                inner.resume = Some(PendingResume {
                    athlete_id: interrupted.athlete_id,
                    start: Box::new(start),
                });
                return;
            }
        }
        start();
    }

    pub(super) fn is_cancelled(&self) -> bool {
        self.inner.lock_recover().cancel
    }

    /// Whether the run was stopped on purpose. A park also sets `cancel`, to
    /// halt the walk, so only this tells a stop from a rejected credential.
    pub(super) fn is_stopped(&self) -> bool {
        self.inner.lock_recover().stopped
    }

    /// Whether the credential is parked as rejected. A run reads this before
    /// each step: a park landing from another path says nothing more will
    /// succeed on this token.
    pub(super) fn is_parked(&self) -> bool {
        self.inner
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .auth_expired
    }

    /// When the install's own allowance frees, if the last run stopped on it.
    pub(super) fn deferred_until(&self) -> Option<chrono::DateTime<chrono::Utc>> {
        self.inner.lock_recover().deferred_until
    }

    pub fn snapshot(&self) -> FfiSyncStatus {
        self.snapshot_at(&crate::net::governor::GOVERNOR, chrono::Utc::now())
    }

    /// The status at `now`. `retry_at_ms` is when work held back may be asked
    /// for again: the governor's cooldown while one holds, else the service's
    /// own short retry while it is still ahead.
    pub(super) fn snapshot_at(
        &self,
        governor: &crate::net::governor::Governor,
        now: chrono::DateTime<chrono::Utc>,
    ) -> FfiSyncStatus {
        let cooldown = governor.cooldown_until(now);
        // Read before the service's own lock, so no slot lock is ever taken
        // under it.
        let tracks = crate::net::track_stage::read();
        let inner = self.inner.lock_recover();
        FfiSyncStatus {
            state: inner.state,
            in_flight: inner.in_flight,
            completed: inner.completed,
            total: inner.total,
            step_items_done: inner.step_items_done,
            step_items_total: inner.step_items_total,
            step: inner.step,
            last_error: inner.last_error.clone(),
            last_error_reason: inner.last_error_reason,
            last_success_at: read_last_success_at(),
            retry_at_ms: cooldown
                .or(inner.retry_at.filter(|at| *at > now))
                .map(|at| at.timestamp_millis() as f64),
            tracks,
            held_back_in_last_download: read_held_back_in_last_download(),
        }
    }
}

/// The sync in flight, as the background jobs read reports it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct RunningSync {
    pub(crate) step: Option<FfiSyncStep>,
    pub(crate) completed: u32,
    pub(crate) total: u32,
    pub(crate) cause: SyncCause,
    pub(crate) started_ms: Option<i64>,
}

/// A sync run that has ended, as its history row is written.
#[derive(Debug, Clone)]
pub(crate) struct EndedSync {
    pub(crate) started_ms: i64,
    pub(crate) cause: SyncCause,
    pub(crate) ledger: SyncLedger,
    pub(crate) outcome: RunOutcome,
    pub(crate) ended_because: FfiRunEnd,
}

/// Why a sync ended: the failure's reason when one ended it, the request
/// allowance when it was deferred with none, finished when it succeeded, and
/// stopped otherwise (a cancel, a sign-out or a clear).
pub(super) fn sync_end(
    failure: Option<FfiSyncErrorReason>,
    success: bool,
    deferred: bool,
) -> FfiRunEnd {
    use crate::persistence::job_failures::FfiJobFailureReason as Reason;
    let Some(reason) = failure else {
        return if success {
            FfiRunEnd::Finished
        } else if deferred {
            FfiRunEnd::DayShareSpent
        } else {
            FfiRunEnd::Stopped
        };
    };
    match reason {
        FfiSyncErrorReason::Network => FfiRunEnd::Offline,
        FfiSyncErrorReason::RateLimited => FfiRunEnd::ServerWait,
        FfiSyncErrorReason::EngineClosed => FfiRunEnd::AppClosed,
        FfiSyncErrorReason::Unauthorized | FfiSyncErrorReason::NotConfigured => {
            FfiRunEnd::error(Reason::SignInExpired)
        }
        FfiSyncErrorReason::Server => FfiRunEnd::error(Reason::ServerRefused),
        FfiSyncErrorReason::Storage => FfiRunEnd::error(Reason::UnreadableFile),
        FfiSyncErrorReason::StorageFull => FfiRunEnd::error(Reason::StorageFull),
        FfiSyncErrorReason::Internal | FfiSyncErrorReason::PermissionWithdrawn => {
            FfiRunEnd::error(Reason::Other)
        }
    }
}

/// How a sync ended. A failure the banner shows is a failed run, and one it
/// holds back as a pause is deferred. With no failure a run that did not
/// succeed either waited on the request allowance or was stopped: a cancel, a
/// sign-out or a clear.
pub(super) fn sync_outcome(failed: bool, shown: bool, success: bool, deferred: bool) -> RunOutcome {
    match (failed, shown) {
        (true, true) => RunOutcome::Failed,
        (true, false) => RunOutcome::Deferred,
        (false, _) if success => RunOutcome::Complete,
        (false, _) if deferred => RunOutcome::Deferred,
        (false, _) => RunOutcome::Stopped,
    }
}

/// What a sync run did to the library, named where it did it. The census
/// names the activities it removed under the run's key, so only their count
/// is held here.
#[derive(Debug, Clone, Default)]
pub(crate) struct SyncLedger {
    pub(crate) key: Option<crate::persistence::job_runs::RunKey>,
    pub(crate) added: Vec<String>,
    pub(crate) changed: Vec<String>,
    pub(crate) removed: u32,
    /// Activities that left intervals.icu and stay for a section's sake.
    pub(crate) kept: Vec<String>,
    /// Activities whose body could not be fetched, with the end token of why.
    pub(crate) failed: Vec<(String, String)>,
}

impl SyncLedger {
    pub(crate) fn begin() -> Self {
        Self {
            key: Some(crate::persistence::job_runs::RunKey::mint()),
            ..Self::default()
        }
    }
}

/// Write the run `ended` describes into the library at `install`, which the
/// background jobs screen lists. `added` is the bodies the run inserted,
/// `changed` the bodies it replaced with a different one and `retired` the
/// activities its census removed.
pub(super) fn record_sync_end(install: u64, ended: EndedSync) {
    let _ = crate::persistence::with_persistent_engine_for(install, |engine| {
        write_sync_end(&engine.db, ended);
    });
}

/// [`record_sync_end`] on `conn`.
pub(crate) fn write_sync_end(conn: &rusqlite::Connection, ended: EndedSync) {
    use crate::persistence::job_runs::{RunItem, RunItemRole};
    let ledger = ended.ledger;
    let count = |len: usize| u32::try_from(len).unwrap_or(u32::MAX);
    let (added, changed, retired, failed) = (
        count(ledger.added.len()),
        count(ledger.changed.len()),
        ledger.removed,
        count(ledger.failed.len()),
    );
    let run = JobRun {
        job: BackgroundJob::Sync,
        finished_at: crate::WholeNumber(now_ms()),
        outcome: ended.outcome,
        handled: added.saturating_add(changed).saturating_add(retired),
        added,
        changed,
        retired,
        failed,
        ended_because: Some(ended.ended_because),
        left: None,
    };
    let notable = added + changed + retired + failed > 0 || ended.outcome == RunOutcome::Failed;
    let Some(key) = ledger.key.filter(|_| notable) else {
        crate::persistence::job_runs::record_sync_run(
            conn,
            &run,
            Some(ended.started_ms),
            ended.cause,
        );
        return;
    };
    let items: Vec<RunItem> = ledger
        .added
        .iter()
        .map(|id| RunItem::activity(RunItemRole::Added, id))
        .chain(
            ledger
                .changed
                .iter()
                .map(|id| RunItem::activity(RunItemRole::Changed, id)),
        )
        .chain(ledger.failed.iter().map(|(id, reason)| {
            RunItem::activity(RunItemRole::Failed, id).with_reason(reason.clone())
        }))
        .chain(
            ledger
                .kept
                .iter()
                .map(|id| RunItem::activity(RunItemRole::Skipped, id)),
        )
        .collect();
    crate::persistence::job_runs::record_sync_run_items(
        conn,
        &run,
        Some(ended.started_ms),
        ended.cause,
        &key,
        &items,
    );
}
