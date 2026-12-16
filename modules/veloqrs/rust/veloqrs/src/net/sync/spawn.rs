use super::*;

/// The start itself, with the governor and the clock handed in.
///
/// Split out the way `drain_queue_with` and `re_ask_with` are: the backoff is
/// a pure function of the attempt count, and a test that has to spend the
/// ladder to read it asserts on wall clock, which this suite has failed on
/// twice under load. The clock is read twice, once for the claim and once for
/// the release, because the release genuinely happens later.
pub(super) fn spawn_once_at<F, Fut, C>(
    key: JobKey,
    governor: &crate::net::governor::Governor,
    intent: Intent,
    clock: C,
    job: F,
) -> FfiStartResult
where
    F: FnOnce(u64, LiveSource) -> Fut + Send + 'static,
    Fut: std::future::Future<Output = Result<(), NetError>> + Send,
    C: Fn() -> i64 + Send + 'static,
{
    let now = clock();
    let Ok(session) = SYNC_SERVICE.build_session() else {
        return FfiStartOutcome::NotConfigured.into();
    };
    // After the credential, because coming back online does not start a job
    // that has no credential, and the screen should name the fix that works.
    // Before the claim, so a request that cannot land takes no lease and
    // spends no backoff rung, and the reconnect that asks again finds it free.
    if crate::net::connectivity::is_offline() {
        log::info!("[Sync] {} deferred: offline", key.as_str());
        return FfiStartOutcome::Offline.into();
    }
    // Asked of the budget before the claim. A job whose requests the budget
    // would all defer still takes the lease and answers `Started`, and then
    // announces nothing, so the screen waits out its deadline. Held with the
    // time the hold lifts instead, which leaves the key free for the resume
    // that asks again. A user request is held here too while a Retry-After the
    // refusal carried runs and inside the probe interval after a probe; only
    // the request that may go as the probe gets through.
    let at = chrono::DateTime::<chrono::Utc>::from_timestamp_millis(now)
        .unwrap_or_else(chrono::Utc::now);
    if let Some(until) = governor.deferred_until(intent, at) {
        log::info!("[Sync] {} held until {}", key.as_str(), until);
        return FfiStartResult::backing_off(until.timestamp_millis());
    }
    // Which library this job belongs to, read on the calling thread, which is
    // the one that holds the engine. The lease and every write the job makes
    // belong to it, and a restore mid-fetch installs another.
    let install = crate::persistence::engine_install();
    let claim = crate::persistence::with_persistent_engine(|engine| engine.claim_job(&key, now));
    match claim {
        // The lease lives in the engine, so a start before it opens is early
        // rather than refused for a reason that will never lift.
        None => return FfiStartOutcome::NotReady.into(),
        Some(Err(e)) => {
            log::warn!("[Sync] could not claim {}: {}", key.as_str(), e);
            return FfiStartOutcome::NotReady.into();
        }
        Some(Ok(Claim::InFlight)) => return FfiStartOutcome::Busy.into(),
        // Not `Busy`: nothing else holds the key, the last attempt failed and
        // this one would too. `Held` is the taxonomy's answer for work a stage
        // that does finish is keeping back, and it is retryable.
        Some(Ok(Claim::BackingOff { until })) => {
            log::info!("[Sync] {} is backing off until {}", key.as_str(), until);
            return FfiStartResult::backing_off(until);
        }
        Some(Ok(Claim::Taken)) => {}
    }

    crate::runtime::spawn(async move {
        // Release the key even if the job panics, or that resource could
        // never be requested again for the rest of the session. A panic is a
        // failed attempt and backs off, which is why the guard starts on
        // `Failed` and the success path has to say otherwise.
        struct ReleaseGuard<C: Fn() -> i64> {
            key: JobKey,
            release: Release,
            clock: C,
            install: u64,
        }
        impl<C: Fn() -> i64> Drop for ReleaseGuard<C> {
            fn drop(&mut self) {
                let release = std::mem::replace(&mut self.release, Release::Done);
                let at = (self.clock)();
                crate::persistence::with_persistent_engine_for(self.install, |engine| {
                    if let Err(e) = engine.release_job(&self.key, release, at) {
                        log::warn!("[Sync] could not release {}: {}", self.key.as_str(), e);
                    }
                });
            }
        }
        let mut guard = ReleaseGuard {
            key,
            release: Release::failed(FfiStartOutcome::Failed, Some("the job did not return")),
            clock,
            install,
        };

        // Kept back for the confirmation: the job consumes the session, and
        // the confirmation has to ask on the same credential that was refused.
        let confirm = session.clone();
        // The transport was built before the spawn, so it still carries a token
        // the athlete may have signed out of by the time the job is polled.
        if !SYNC_SERVICE.still_signed_in(confirm.account()) {
            log::info!("[Sync] dropping an on-demand fetch for an athlete who has signed out");
            // Nothing was asked for, so nothing failed. A backoff here would
            // hold the key against the athlete who signs in next.
            guard.release = Release::Done;
            return;
        }
        guard.release = match job(install, session).await {
            Ok(()) => Release::Done,
            Err(NetError::Unauthorized) => {
                park_auth_expired(&confirm).await;
                Release::failed(FfiStartOutcome::NotConfigured, Some("unauthorized"))
            }
            Err(e) if e.is_network_absent() => {
                log::info!("[Sync] on-demand fetch had no network: {}", e);
                Release::Deferred
            }
            // The request budget held it back, or intervals.icu refused it.
            // The work is still owed and nothing failed, so the key's backoff
            // must not grow for it.
            Err(e) if e.is_refusal() => {
                log::info!("[Sync] on-demand fetch {}", e);
                Release::Deferred
            }
            Err(e) => {
                log::warn!("[Sync] on-demand fetch failed: {}", e);
                Release::failed(FfiStartOutcome::Failed, Some(&e.to_string()))
            }
        };
    });
    FfiStartOutcome::Started.into()
}

/// A transport built from the process-wide credential, so every outbound
/// request in the app shares one client, pool, governor and retry policy.
/// `None` before TypeScript has called `set_credentials`.
/// Stand a credential up for a test, so a code path that declines without one
/// can be reached. Returns a guard that clears it again on drop: the service
/// is process-wide, and a credential left behind would change what every test
/// after it sees.
#[cfg(test)]
pub(crate) fn test_credentials() -> TestCredentials {
    SYNC_SERVICE.set_credentials(AuthKind::ApiKey, "test-secret".to_string(), "1".to_string());
    TestCredentials
}

/// Take the process-wide credential away, for a test of a path that has to
/// decline without one and may run after a test that left one standing.
#[cfg(test)]
pub(crate) fn clear_test_credentials() {
    SYNC_SERVICE.clear_credentials();
}

/// Point every transport the service builds at `base`, so a test can drive a
/// production entry point, and the profile check behind a 401, against a mock.
/// The guard puts the intervals.icu address back on drop. Take
/// `serial_global_state` first: the address is process-wide.
#[cfg(test)]
pub(crate) fn test_base_url(base: String) -> TestBaseUrl {
    *SYNC_SERVICE.base_url.lock_recover() = base;
    TestBaseUrl
}

/// One full sync of `athlete_id` against the server at `base`, run to its end
/// on a service of its own, for a test outside this module that needs the
/// library a sync leaves rather than the requests it made. The status it ends
/// on is the answer.
#[cfg(test)]
pub(crate) fn test_sync_against(base: String, athlete_id: &str) -> FfiSyncStatus {
    let governor = Arc::new(crate::net::governor::Governor::new(
        1000,
        Box::new(crate::net::governor::NoopPolicy),
    ));
    let transport = Transport::with_governor(base, AuthMethod::ApiKey("k"), governor)
        .expect("a transport to the test server");
    let svc = SyncService::new();
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), athlete_id.into());
    assert!(svc.try_begin(), "a fresh service runs a sync");
    crate::runtime::block_on(perform_sync(
        &svc,
        crate::persistence::engine_install(),
        transport,
        athlete_id.into(),
        false,
    ));
    svc.snapshot()
}

/// Hold the sync slot as a running default sync would, so a test can clear
/// under it. `SYNC_SERVICE.finish` settles it.
#[cfg(test)]
pub(crate) fn test_hold_sync_slot() {
    SYNC_SERVICE
        .claim_slot_for(SyncRequest::Full { force: false })
        .expect("nothing else holds the sync slot");
}

/// Say the last run stopped on the sync's own allowance until `until`, for a
/// test of a start that waits for it.
#[cfg(test)]
pub(crate) fn test_defer_sync_until(until: Option<chrono::DateTime<chrono::Utc>>) {
    SYNC_SERVICE.inner.lock_recover().deferred_until = until;
}

#[cfg(test)]
pub(crate) struct TestBaseUrl;

#[cfg(test)]
impl Drop for TestBaseUrl {
    fn drop(&mut self) {
        *SYNC_SERVICE.base_url.lock_recover() = crate::net::LIVE_BASE_URL.to_string();
    }
}

#[cfg(test)]
pub(crate) struct TestCredentials;

#[cfg(test)]
impl Drop for TestCredentials {
    fn drop(&mut self) {
        SYNC_SERVICE.clear_credentials();
    }
}
