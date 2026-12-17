use crate::poison::Recover;
/// Expected behaviour: the switch that lifts the backfill's day cap is
/// refused on an OAuth credential, written on a key, and cleared by an
/// OAuth sign-in and by a sign-out. Driven through the doors the app
/// calls, with the stored switch read back on a key sign-in, since the
/// budget reports it only while a key is held.
#[test]
fn the_backfill_cap_switch_follows_the_sign_in() {
    let _serial = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("backfill_cap_switch.db");
    let _base = test_base_url("http://127.0.0.1:9".to_string());
    let _live = governor::GOVERNOR.live_budget();
    let manager = SyncManager::new();
    let lifted = || {
        governor::GOVERNOR
            .budget_snapshot(governor::GOVERNOR.now())
            .is_some_and(|s| s.backfill_cap_lifted)
    };

    give_credentials("oauth", "t".into(), "i1".into()).unwrap();
    assert!(manager.set_backfill_cap_lifted(true).is_err());
    give_credentials("api_key", "k".into(), "i1".into()).unwrap();
    assert!(!lifted(), "a refused switch writes nothing");

    manager.set_backfill_cap_lifted(true).unwrap();
    assert!(lifted());

    give_credentials("api_key", "k".into(), "i1".into()).unwrap();
    assert!(lifted(), "a key signing in again keeps it");

    give_credentials("oauth", "t".into(), "i1".into()).unwrap();
    give_credentials("api_key", "k".into(), "i1".into()).unwrap();
    assert!(!lifted(), "an OAuth sign-in clears it");

    manager.set_backfill_cap_lifted(true).unwrap();
    assert!(lifted());
    manager.clear_credentials();
    give_credentials("api_key", "k".into(), "i1".into()).unwrap();
    assert!(!lifted(), "a sign-out clears it");

    manager.set_backfill_cap_lifted(true).unwrap();
    manager.set_backfill_cap_lifted(false).unwrap();
    assert!(!lifted(), "putting it back needs no key check");
    manager.clear_credentials();
}

use super::*;
use crate::net::governor::{Governor, NoopPolicy};
use httpmock::prelude::*;
use serde_json::json;

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_detail_body_is_dated_by_its_start_and_nothing_else() {
    let expected = start_date_to_timestamp(Some("2026-05-01T07:00:00"));
    assert!(expected.is_some());
    assert_eq!(
        detail_body_date(
            r#"{"icu_intervals":[{"start_date_local":"x"}],"start_date_local":"2026-05-01T07:00:00.000"}"#
        ),
        expected
    );
    assert_eq!(detail_body_date(r#"{"id":"i1"}"#), None);
    assert_eq!(detail_body_date(r#"{"start_date_local":null}"#), None);
    assert_eq!(detail_body_date(r#"{"start_date_local":20260501}"#), None);
    assert_eq!(
        detail_body_date(r#"{"start_date_local":"not a date"}"#),
        None
    );
    assert_eq!(detail_body_date("not json"), None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn clearing_the_sync_credential_leaves_the_garmin_key_held() {
    let _serial = crate::test_globals::serial_global_state();
    crate::net::garmin_key::hold_garmin_key("kept-key");

    SyncManager::new().clear_credentials();
    let held = crate::net::garmin_key::GARMIN_KEY.client().is_some();
    crate::net::garmin_key::clear_garmin_key();

    assert!(held, "the Garmin key outlives the intervals.icu credential");
}

fn transport_to(base: String) -> Transport {
    let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
    Transport::with_governor(base, AuthMethod::ApiKey("k"), gov).unwrap()
}

/// Scenario: the athlete signs out part way through a time-stream pass
/// over a long list. The transport in the job's hand was built before the
/// spawn, so it still carries the token they signed out of.
///
/// Expected behaviour: the walk stops at the next activity rather than
/// fetching the rest of the list on a revoked credential.
mod time_stream_walk {
    use super::*;
    use std::cell::RefCell;

    fn ids(n: usize) -> Vec<String> {
        (0..n).map(|i| format!("a{i}")).collect()
    }

    /// Yields to the executor once, so every future in a chunk is polled
    /// before any of them finishes.
    struct YieldOnce(bool);

    impl std::future::Future for YieldOnce {
        type Output = ();
        fn poll(
            mut self: std::pin::Pin<&mut Self>,
            cx: &mut std::task::Context<'_>,
        ) -> std::task::Poll<()> {
            if self.0 {
                std::task::Poll::Ready(())
            } else {
                self.0 = true;
                cx.waker().wake_by_ref();
                std::task::Poll::Pending
            }
        }
    }

    /// Scenario: the fetch answers but the write fails for one activity.
    ///
    /// Expected behaviour: the walk still stores the rest and ends failed,
    /// so the key backs off instead of releasing as done.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_failed_store_ends_the_walk_failed_after_the_rest_are_stored() {
        let stored = RefCell::new(Vec::new());

        let outcome = crate::runtime::block_on(drain_time_streams_with(
            ids(3),
            || true,
            |_id| async { Ok(vec![0u32, 1]) },
            |activity_id, _| {
                let failed = activity_id == "a1";
                stored.borrow_mut().push(activity_id);
                async move {
                    if failed {
                        Err(NetError::EngineClosed)
                    } else {
                        Ok(())
                    }
                }
            },
        ));

        assert!(matches!(outcome, Err(NetError::EngineClosed)));
        assert_eq!(stored.into_inner(), ids(3));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_chunk_is_in_flight_together_and_never_more_than_a_chunk() {
        let in_flight = std::cell::Cell::new(0usize);
        let peak = std::cell::Cell::new(0usize);
        let (in_flight, peak) = (&in_flight, &peak);
        let stored = RefCell::new(Vec::new());

        crate::runtime::block_on(drain_time_streams_with(
            ids(TIME_STREAM_CONCURRENCY * 2 + 3),
            || true,
            |_id| async move {
                in_flight.set(in_flight.get() + 1);
                peak.set(peak.get().max(in_flight.get()));
                YieldOnce(false).await;
                in_flight.set(in_flight.get() - 1);
                Ok(vec![1u32])
            },
            |activity_id, _| {
                stored.borrow_mut().push(activity_id);
                async { Ok(()) }
            },
        ))
        .unwrap();

        assert_eq!(peak.get(), TIME_STREAM_CONCURRENCY);
        assert_eq!(stored.into_inner(), ids(TIME_STREAM_CONCURRENCY * 2 + 3));
    }

    /// The walk, with the sign-in read flipping false after `signed_in_for`
    /// activities. Answers what was fetched and what was stored.
    fn walk_signing_out_after(
        signed_in_for: usize,
    ) -> (Vec<String>, Vec<String>, Result<(), NetError>) {
        let fetched = RefCell::new(Vec::new());
        let stored = RefCell::new(Vec::new());
        let reads = RefCell::new(0usize);

        let outcome = crate::runtime::block_on(drain_time_streams_with(
            ids(TIME_STREAM_CONCURRENCY * 3),
            || {
                let mut n = reads.borrow_mut();
                *n += 1;
                *n <= signed_in_for
            },
            |activity_id| {
                fetched.borrow_mut().push(activity_id);
                async { Ok(vec![0u32, 1, 2]) }
            },
            |activity_id, _times| {
                stored.borrow_mut().push(activity_id);
                async { Ok(()) }
            },
        ));

        (fetched.into_inner(), stored.into_inner(), outcome)
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn stops_at_the_chunk_after_the_sign_out() {
        let (fetched, stored, _) = walk_signing_out_after(2);

        let two_chunks = ids(TIME_STREAM_CONCURRENCY * 2);
        assert_eq!(fetched, two_chunks);
        assert_eq!(stored, two_chunks);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn calls_a_sign_out_done_rather_than_failed() {
        // A failure backs the job key off, which would hold it against
        // whoever signs in next.
        assert!(walk_signing_out_after(2).2.is_ok());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn fetches_nothing_at_all_when_the_sign_out_beat_the_first_read() {
        let (fetched, stored, outcome) = walk_signing_out_after(0);

        assert!(fetched.is_empty());
        assert!(stored.is_empty());
        assert!(outcome.is_ok());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn walks_the_whole_list_while_the_athlete_stays_signed_in() {
        let (fetched, stored, outcome) = walk_signing_out_after(usize::MAX);

        assert_eq!(fetched.len(), TIME_STREAM_CONCURRENCY * 3);
        assert_eq!(stored.len(), TIME_STREAM_CONCURRENCY * 3);
        assert!(outcome.is_ok());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn reads_the_flag_once_per_chunk_and_not_once_per_pass() {
        // Five chunks, five reads. A pass that read once could not
        // notice a sign-out at all.
        let reads = RefCell::new(0usize);
        crate::runtime::block_on(drain_time_streams_with(
            ids(TIME_STREAM_CONCURRENCY * 5),
            || {
                *reads.borrow_mut() += 1;
                true
            },
            |_id| async { Ok(vec![]) },
            |_id, _times| async { Ok(()) },
        ))
        .unwrap();

        assert_eq!(reads.into_inner(), 5);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_rejected_credential_stops_the_walk_and_says_so() {
        let fetched = RefCell::new(0usize);
        let outcome = crate::runtime::block_on(drain_time_streams_with(
            ids(TIME_STREAM_CONCURRENCY + 5),
            || true,
            |_id| {
                *fetched.borrow_mut() += 1;
                async { Err(NetError::Unauthorized) }
            },
            |_id, _times| async { Ok(()) },
        ));

        assert!(matches!(outcome, Err(NetError::Unauthorized)));
        assert_eq!(
            fetched.into_inner(),
            TIME_STREAM_CONCURRENCY,
            "the chunk after the refusal is not asked"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_store_that_failed_ends_the_walk_with_an_error_after_the_rest_are_tried() {
        let stored = RefCell::new(Vec::new());
        let outcome = crate::runtime::block_on(drain_time_streams_with(
            ids(3),
            || true,
            |_id| async { Ok(vec![1u32]) },
            |activity_id, _times| {
                stored.borrow_mut().push(activity_id.clone());
                async move {
                    if activity_id == "a1" {
                        Err(NetError::Storage("not persisted".into()))
                    } else {
                        Ok(())
                    }
                }
            },
        ));

        assert!(matches!(outcome, Err(NetError::Storage(_))), "{outcome:?}");
        assert_eq!(
            stored.into_inner().len(),
            3,
            "one failed write stops no other"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn one_activity_without_a_stream_does_not_stop_the_rest() {
        let stored = RefCell::new(Vec::new());
        let outcome = crate::runtime::block_on(drain_time_streams_with(
            ids(3),
            || true,
            |activity_id| async move {
                if activity_id == "a1" {
                    Err(NetError::Http {
                        status: 500,
                        body: String::new(),
                    })
                } else {
                    Ok(vec![1u32])
                }
            },
            |activity_id, _times| {
                stored.borrow_mut().push(activity_id);
                async { Ok(()) }
            },
        ));

        assert_eq!(
            stored.into_inner(),
            vec!["a0".to_string(), "a2".to_string()]
        );
        assert!(
            matches!(outcome, Err(NetError::Http { status: 500, .. })),
            "{outcome:?}"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_empty_answer_is_still_stored() {
        // The row records that the question was put, or the activity comes
        // back on every pass for the life of the install.
        let stored = RefCell::new(Vec::new());
        crate::runtime::block_on(drain_time_streams_with(
            ids(1),
            || true,
            |_id| async { Ok(vec![]) },
            |activity_id, times| {
                stored.borrow_mut().push((activity_id, times));
                async { Ok(()) }
            },
        ))
        .unwrap();

        assert_eq!(stored.into_inner(), vec![("a0".to_string(), vec![])]);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_refusal_stops_the_walk_after_its_chunk_and_is_returned() {
        let fetched = RefCell::new(Vec::new());
        let outcome = crate::runtime::block_on(drain_time_streams_with(
            ids(TIME_STREAM_CONCURRENCY * 2),
            || true,
            |activity_id| {
                fetched.borrow_mut().push(activity_id);
                async {
                    Err(NetError::Deferred {
                        until: chrono::DateTime::UNIX_EPOCH,
                    })
                }
            },
            |_id, _times| async { Ok(()) },
        ));

        assert!(
            matches!(outcome, Err(NetError::Deferred { .. })),
            "{outcome:?}"
        );
        assert_eq!(
            fetched.into_inner().len(),
            TIME_STREAM_CONCURRENCY,
            "the chunk after the refusal is not asked"
        );
    }

    #[test]
    fn a_refusal_keeps_what_its_chunk_already_brought_back() {
        let stored = RefCell::new(Vec::new());
        let outcome = crate::runtime::block_on(drain_time_streams_with(
            ids(3),
            || true,
            |activity_id| async move {
                if activity_id == "a1" {
                    Err(NetError::RateLimited)
                } else {
                    Ok(vec![1u32])
                }
            },
            |activity_id, _times| {
                stored.borrow_mut().push(activity_id);
                async { Ok(()) }
            },
        ));

        assert_eq!(
            stored.into_inner(),
            vec!["a0".to_string(), "a2".to_string()]
        );
        assert!(matches!(outcome, Err(NetError::RateLimited)), "{outcome:?}");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_server_error_on_every_id_is_returned_and_stores_nothing() {
        let stored = RefCell::new(Vec::new());
        let outcome = crate::runtime::block_on(drain_time_streams_with(
            ids(TIME_STREAM_CONCURRENCY + 5),
            || true,
            |_id| async {
                Err(NetError::Http {
                    status: 503,
                    body: String::new(),
                })
            },
            |activity_id, _times| {
                stored.borrow_mut().push(activity_id);
                async { Ok(()) }
            },
        ));

        assert!(stored.into_inner().is_empty());
        assert!(
            matches!(outcome, Err(NetError::Http { status: 503, .. })),
            "{outcome:?}"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_not_found_on_one_id_is_skipped_and_the_pass_is_ok() {
        let stored = RefCell::new(Vec::new());
        let outcome = crate::runtime::block_on(drain_time_streams_with(
            ids(3),
            || true,
            |activity_id| async move {
                if activity_id == "a1" {
                    Err(NetError::Http {
                        status: 404,
                        body: String::new(),
                    })
                } else {
                    Ok(vec![1u32])
                }
            },
            |activity_id, _times| {
                stored.borrow_mut().push(activity_id);
                async { Ok(()) }
            },
        ));

        assert_eq!(
            stored.into_inner(),
            vec!["a0".to_string(), "a2".to_string()]
        );
        assert!(outcome.is_ok(), "{outcome:?}");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_store_that_persists_nothing_is_returned_and_not_done() {
        let outcome = crate::runtime::block_on(drain_time_streams_with(
            ids(3),
            || true,
            |_id| async { Ok(vec![1u32]) },
            |activity_id, _times| async move {
                if activity_id == "a1" {
                    Err(NetError::Storage("not persisted".to_string()))
                } else {
                    Ok(())
                }
            },
        ));

        assert!(matches!(outcome, Err(NetError::Storage(_))), "{outcome:?}");
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn fresh_service_is_idle() {
    let svc = SyncService::new();
    let s = svc.snapshot();
    assert_eq!(s.state, SyncState::Idle);
    assert_eq!(s.in_flight, 0);
    assert!(s.last_error.is_none());
}

/// Scenario: the process-local key set `spawn_once` used to hold is gone,
/// and every question it answered is answered by the attempt store.
///
/// Expected behaviour: a key this generation holds is `Busy`, exactly as
/// before. A key a dead process left claimed is free, which the `HashSet`
/// could never say because a restart emptied it. And a key that keeps
/// failing backs off instead of being re-admitted the instant it lands.
mod leases {
    use super::*;
    use crate::net::governor::{AfterRefusal, Budget, GOVERNOR, Governor, NoopPolicy, RateBudget};
    use crate::persistence::attempts::{JobKey, attempt_backoff_ms};
    use crate::persistence::with_persistent_engine;
    use crate::test_globals::{init_global_engine, serial_global_state};
    use std::sync::atomic::{AtomicBool, AtomicI64};

    fn key() -> JobKey {
        JobKey::new("detail", &["a1"])
    }

    /// Wait for the spawned job to give its lease back. The release runs
    /// on the runtime rather than on this thread, so the only honest
    /// signal is the row itself.
    fn drain_spawned() {
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
        loop {
            let settled = with_persistent_engine(|engine| {
                engine
                    .job_attempt(&key())
                    .expect("read")
                    .is_none_or(|row| row.lease_gen == 0)
            })
            .expect("engine");
            if settled {
                return;
            }
            assert!(
                std::time::Instant::now() < deadline,
                "the spawned job never released its lease"
            );
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
    }

    /// A claim taken without spawning anything, the way a job in flight
    /// holds one.
    fn hold(key: &JobKey, now: i64) {
        with_persistent_engine(|engine| engine.claim_job(key, now).expect("claim"))
            .expect("engine");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_key_this_generation_holds_is_busy_and_a_missing_credential_is_not() {
        let _serial = serial_global_state();
        let _tmp = init_global_engine("leases.db");
        SYNC_SERVICE.clear_credentials();

        let refused = spawn_once_at(
            key(),
            &GOVERNOR,
            Intent::User,
            || 1_000,
            |_i, _session| async { Ok::<(), NetError>(()) },
        );
        assert_eq!(
            refused,
            FfiStartOutcome::NotConfigured,
            "no credential is not a busy key"
        );
        assert!(!refused.is_retryable());

        let _creds = test_credentials();
        hold(&key(), 1_000);

        let busy = spawn_once_at(
            key(),
            &GOVERNOR,
            Intent::User,
            || 1_001,
            |_i, _session| async { Ok::<(), NetError>(()) },
        );
        assert_eq!(
            busy,
            FfiStartOutcome::Busy,
            "a key already in flight is not a missing credential"
        );
        assert!(busy.is_retryable());
    }

    /// The whole reason the set moved onto the store. A fetch that was in
    /// flight when the app died left a claimed row behind, and the next
    /// launch has to see it as free. A `HashSet` a restart empties cannot
    /// tell that from a key nobody ever asked for.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_key_a_dead_process_left_claimed_is_free_after_a_restart() {
        let _serial = serial_global_state();
        let _tmp = init_global_engine("leases.db");
        let _creds = test_credentials();

        hold(&key(), 1_000);
        assert_eq!(
            spawn_once_at(
                key(),
                &GOVERNOR,
                Intent::User,
                || 1_001,
                |_i, _session| async { Ok::<(), NetError>(()) }
            ),
            FfiStartOutcome::Busy
        );

        with_persistent_engine(|engine| engine.mint_lease_generation().expect("mint"))
            .expect("engine");

        assert_eq!(
            spawn_once_at(
                key(),
                &GOVERNOR,
                Intent::User,
                || 1_002,
                |_i, _session| async { Ok::<(), NetError>(()) }
            ),
            FfiStartOutcome::Started,
            "a lease from a process that is gone stranded the key"
        );
    }

    /// The backoff is the store's, a pure function of the attempt count,
    /// so the ladder is read rather than spent. No `Instant` here.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_key_that_keeps_failing_waits_longer_each_time() {
        let _serial = serial_global_state();
        let _tmp = init_global_engine("leases.db");
        let _creds = test_credentials();

        let clock = Arc::new(AtomicI64::new(1_000));
        let mut waits = Vec::new();
        for _ in 0..3 {
            let tick = Arc::clone(&clock);
            assert_eq!(
                spawn_once_at(
                    key(),
                    &GOVERNOR,
                    Intent::User,
                    move || tick.load(Ordering::SeqCst),
                    |_i, _session| async {
                        Err::<(), NetError>(NetError::Http {
                            status: 500,
                            body: "upstream".to_string(),
                        })
                    }
                ),
                FfiStartOutcome::Started
            );
            drain_spawned();

            let tick = Arc::clone(&clock);
            let held = spawn_once_at(
                key(),
                &GOVERNOR,
                Intent::User,
                move || tick.load(Ordering::SeqCst),
                |_i, _session| async { Ok::<(), NetError>(()) },
            );
            assert_eq!(
                held,
                FfiStartOutcome::Held,
                "a key that just failed was re-admitted"
            );
            assert!(held.is_retryable());

            let row = with_persistent_engine(|engine| {
                engine.job_attempt(&key()).expect("read").expect("a row")
            })
            .expect("engine");
            assert_eq!(
                held.retry_at_ms,
                Some(
                    (row.last_attempt_at.expect("failure time")
                        + attempt_backoff_ms(row.attempts - 1)) as f64
                ),
            );
            waits.push(attempt_backoff_ms(row.attempts - 1));
            clock.fetch_add(attempt_backoff_ms(row.attempts - 1), Ordering::SeqCst);
        }

        assert_eq!(waits, vec![1_000, 2_000, 4_000]);
    }

    /// A transport failure is the network being absent, not the resource
    /// refusing, so it spends no backoff and the reconnect re-ask is
    /// admitted however many offline asks came before it.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_key_that_fails_for_want_of_a_network_is_admitted_again_at_once() {
        let _serial = serial_global_state();
        let _tmp = init_global_engine("leases.db");
        let _creds = test_credentials();

        for _ in 0..10 {
            assert_eq!(
                spawn_once_at(
                    key(),
                    &GOVERNOR,
                    Intent::User,
                    || 1_000,
                    |_i, _session| async {
                        Err::<(), NetError>(NetError::Transport("offline".to_string()))
                    }
                ),
                FfiStartOutcome::Started,
                "an offline failure grew a backoff"
            );
            drain_spawned();
        }

        assert_eq!(
            spawn_once_at(
                key(),
                &GOVERNOR,
                Intent::User,
                || 1_000,
                |_i, _session| async { Ok::<(), NetError>(()) }
            ),
            FfiStartOutcome::Started,
            "the reconnect re-ask was held"
        );
    }

    /// Scenario: a key failed once, so it carries one attempt and a backoff.
    /// Its next run is held back by the request budget.
    ///
    /// Expected behaviour: the deferral is no failure. The attempt count
    /// and the time it last failed stay as they were, so the budget holding
    /// work back never grows the key's backoff toward the hour it caps at.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn deferred_release_leaves_job_attempts_unchanged() {
        let _serial = serial_global_state();
        let _tmp = init_global_engine("leases.db");
        let _creds = test_credentials();

        assert_eq!(
            spawn_once_at(
                key(),
                &GOVERNOR,
                Intent::User,
                || 1_000,
                |_i, _session| async {
                    Err::<(), NetError>(NetError::Http {
                        status: 500,
                        body: "upstream".to_string(),
                    })
                }
            ),
            FfiStartOutcome::Started
        );
        drain_spawned();
        let failed = with_persistent_engine(|engine| {
            engine.job_attempt(&key()).expect("read").expect("a row")
        })
        .expect("engine");
        assert_eq!(failed.attempts, 1);

        let after_backoff = 1_000 + attempt_backoff_ms(0);
        for _ in 0..3 {
            assert_eq!(
                spawn_once_at(
                    key(),
                    &GOVERNOR,
                    Intent::User,
                    move || after_backoff,
                    |_i, _session| async {
                        Err::<(), NetError>(NetError::Deferred {
                            until: chrono::Utc::now() + chrono::TimeDelta::minutes(10),
                        })
                    }
                ),
                FfiStartOutcome::Started,
                "a deferral grew the backoff"
            );
            drain_spawned();
        }
        let row = with_persistent_engine(|engine| {
            engine.job_attempt(&key()).expect("read").expect("a row")
        })
        .expect("engine");
        assert_eq!(row.attempts, failed.attempts);
        assert_eq!(row.last_attempt_at, failed.last_attempt_at);
        assert_eq!(row.lease_gen, 0, "the deferral gave the lease back");
    }

    /// `ReleaseGuard` held the key against a panicking job before the move
    /// and has to keep holding it, or the resource could never be asked
    /// for again.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_job_that_panics_gives_the_lease_back() {
        let _serial = serial_global_state();
        let _tmp = init_global_engine("leases.db");
        let _creds = test_credentials();

        assert_eq!(
            spawn_once_at(
                key(),
                &GOVERNOR,
                Intent::User,
                || 1_000,
                |_i, _session| async {
                    panic!("the job blew up");
                }
            ),
            FfiStartOutcome::Started
        );
        drain_spawned();

        let row = with_persistent_engine(|engine| engine.job_attempt(&key()).expect("read"))
            .expect("engine");
        let row = row.expect("a panicking job still records its attempt");
        assert_eq!(
            row.lease_gen, 0,
            "a panic left the key leased, so nothing can ask for it again"
        );
        assert_eq!(
            row.attempts, 1,
            "a panic is a failed attempt, and backs off"
        );
    }

    /// Work that lands is forgotten, so the next ask is admitted rather
    /// than waiting behind a row nobody needs.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn work_that_lands_leaves_the_key_free() {
        let _serial = serial_global_state();
        let _tmp = init_global_engine("leases.db");
        let _creds = test_credentials();

        assert_eq!(
            spawn_once_at(
                key(),
                &GOVERNOR,
                Intent::User,
                || 1_000,
                |_i, _session| async { Ok::<(), NetError>(()) }
            ),
            FfiStartOutcome::Started
        );
        drain_spawned();

        assert!(
            with_persistent_engine(|engine| engine.job_attempt(&key()).expect("read"))
                .expect("engine")
                .is_none()
        );
        assert_eq!(
            spawn_once_at(
                key(),
                &GOVERNOR,
                Intent::User,
                || 1_001,
                |_i, _session| async { Ok::<(), NetError>(()) }
            ),
            FfiStartOutcome::Started
        );
    }

    /// The engine is where the lease lives, so a start before it opens is
    /// early rather than refused for a reason that will not lift.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_start_before_the_engine_opens_is_not_ready() {
        let _serial = serial_global_state();
        crate::persistence::clear_persistent_engine();
        let _creds = test_credentials();

        let outcome = spawn_once_at(
            key(),
            &GOVERNOR,
            Intent::User,
            || 1_000,
            |_i, _session| async { Ok::<(), NetError>(()) },
        );
        assert_eq!(outcome, FfiStartOutcome::NotReady);
        assert!(outcome.is_retryable());
    }

    /// Scenario: a refusal put the request budget in a cooldown, and a
    /// section opens whose time streams it would defer.
    ///
    /// Expected behaviour: a backfill start answers held with the time the
    /// cooldown ends, takes no lease and runs no job, so the key is free for
    /// the reconnect that asks again. A user start inside the Retry-After is
    /// held to the same time, and goes once that time has passed. With no
    /// cooldown a backfill start still starts.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_cooldown_holds_a_backfill_start_before_it_takes_the_lease() {
        let _serial = serial_global_state();
        let _tmp = init_global_engine("leases.db");
        let _creds = test_credentials();

        let now = chrono::Utc::now();
        let clock = now.timestamp_millis();
        let governor =
            Governor::new(1000, Box::new(NoopPolicy)).with_budget(Budget::new(0), None, || 0.0);
        let refused = RateBudget {
            retry_after_secs: Some(600),
            ..Default::default()
        };
        let AfterRefusal::Cooldown { until } =
            governor.note_refusal(&refused, None, b"", false, now)
        else {
            panic!("a long Retry-After sets a cooldown");
        };

        let ran = Arc::new(AtomicBool::new(false));
        let flag = Arc::clone(&ran);
        let held = spawn_once_at(
            key(),
            &governor,
            Intent::Backfill,
            move || clock,
            move |_i, _session| async move {
                flag.store(true, Ordering::SeqCst);
                Ok::<(), NetError>(())
            },
        );
        assert_eq!(held.outcome, FfiStartOutcome::Held);
        assert_eq!(held.retry_at_ms, Some(until.timestamp_millis() as f64));
        assert!(!ran.load(Ordering::SeqCst), "a held start ran its job");
        assert!(
            with_persistent_engine(|engine| engine.job_attempt(&key()).expect("read"))
                .expect("engine")
                .is_none_or(|row| row.lease_gen == 0),
            "a held start took the lease"
        );

        let tapped = spawn_once_at(
            key(),
            &governor,
            Intent::User,
            move || clock,
            |_i, _session| async { Ok::<(), NetError>(()) },
        );
        assert_eq!(tapped.outcome, FfiStartOutcome::Held);
        assert_eq!(tapped.retry_at_ms, Some(until.timestamp_millis() as f64));

        let first_ms_after = (until + chrono::Duration::milliseconds(1)).timestamp_millis();
        assert_eq!(
            spawn_once_at(
                key(),
                &governor,
                Intent::User,
                move || first_ms_after,
                |_i, _session| async { Ok::<(), NetError>(()) },
            ),
            FfiStartOutcome::Started,
            "a tapped screen was held after the Retry-After had passed"
        );
        drain_spawned();

        let open =
            Governor::new(1000, Box::new(NoopPolicy)).with_budget(Budget::new(0), None, || 0.0);
        assert_eq!(
            spawn_once_at(
                key(),
                &open,
                Intent::Backfill,
                move || clock,
                |_i, _session| async { Ok::<(), NetError>(()) },
            ),
            FfiStartOutcome::Started,
            "a start with no cooldown was held"
        );
        drain_spawned();
    }

    /// `timestreams` was the one unbounded key: `activity_ids.join(",")`
    /// wrote every id into a `TEXT PRIMARY KEY`. Two lists that differ
    /// still have to differ as keys.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn two_time_stream_lists_take_two_keys() {
        let one: Vec<String> = (0..500).map(|i| format!("a{i}")).collect();
        let mut other = one.clone();
        other.push("a500".to_string());

        let first = JobKey::over("timestreams", &one);
        let second = JobKey::over("timestreams", &other);

        assert_ne!(first.as_str(), second.as_str());
        assert!(
            first.as_str().len() < 80 && second.as_str().len() < 80,
            "the key is the count and a hash, not the list"
        );
    }
}

fn counting_start() -> (
    Arc<std::sync::atomic::AtomicU32>,
    impl FnOnce() + Send + 'static,
) {
    let started = Arc::new(std::sync::atomic::AtomicU32::new(0));
    let seen = Arc::clone(&started);
    (started, move || {
        seen.fetch_add(1, Ordering::SeqCst);
    })
}

fn signed_in_service() -> SyncService {
    let svc = SyncService::new();
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    svc
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn interrupting_an_idle_service_hands_back_nothing() {
    let svc = signed_in_service();
    assert_eq!(svc.interrupt(), None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_full_sync_interrupted_and_finished_is_started_again() {
    let svc = signed_in_service();
    svc.claim_slot_for(SyncRequest::Full { force: false })
        .expect("claim");
    let interrupted = svc.interrupt().expect("a run was in flight");
    assert_eq!(interrupted.request, SyncRequest::Full { force: false });
    svc.finish(SyncState::Idle, None, false);
    let (started, start) = counting_start();
    svc.resume_after_clear(interrupted, start);
    assert_eq!(started.load(Ordering::SeqCst), 1);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_resume_asked_while_the_run_winds_down_waits_for_its_finish() {
    let svc = signed_in_service();
    svc.claim_slot_for(SyncRequest::Full { force: false })
        .expect("claim");
    let interrupted = svc.interrupt().expect("a run was in flight");
    let (started, start) = counting_start();
    svc.resume_after_clear(interrupted, start);
    assert_eq!(
        started.load(Ordering::SeqCst),
        0,
        "the cancelled run still holds the slot"
    );
    svc.finish(SyncState::Idle, None, false);
    assert_eq!(started.load(Ordering::SeqCst), 1);
    svc.finish(SyncState::Idle, None, false);
    assert_eq!(started.load(Ordering::SeqCst), 1, "dispatched exactly once");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_window_sync_resumes_with_the_same_window() {
    let svc = signed_in_service();
    let window = SyncRequest::Window {
        oldest: "2026-01-01".into(),
        newest: "2026-01-31".into(),
    };
    svc.claim_slot_for(window.clone()).expect("claim");
    let interrupted = svc.interrupt().expect("a run was in flight");
    assert_eq!(interrupted.request, window);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_sign_out_or_another_athlete_between_interrupt_and_resume_starts_nothing() {
    for second_athlete in [None, Some("i2")] {
        let svc = signed_in_service();
        svc.claim_slot_for(SyncRequest::Full { force: false })
            .expect("claim");
        let interrupted = svc.interrupt().expect("a run was in flight");
        match second_athlete {
            None => svc.clear_credentials(),
            Some(id) => svc.set_credentials(AuthKind::ApiKey, "other".into(), id.into()),
        }
        svc.finish(SyncState::Idle, None, false);
        let (started, start) = counting_start();
        svc.resume_after_clear(interrupted, start);
        assert_eq!(started.load(Ordering::SeqCst), 0);
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_sign_out_while_a_resume_waits_cancels_it() {
    let svc = signed_in_service();
    svc.claim_slot_for(SyncRequest::Full { force: false })
        .expect("claim");
    let interrupted = svc.interrupt().expect("a run was in flight");
    let (started, start) = counting_start();
    svc.resume_after_clear(interrupted, start);
    svc.clear_credentials();
    svc.finish(SyncState::Idle, None, false);
    assert_eq!(started.load(Ordering::SeqCst), 0);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_park_stops_the_run_that_was_mid_step() {
    let svc = signed_in_service();
    svc.claim_slot_for(SyncRequest::Full { force: false })
        .expect("claim");
    assert!(!svc.is_cancelled());

    svc.park_auth_expired_now();
    assert!(
        svc.is_cancelled(),
        "a run holding the dead credential must not take another step"
    );

    svc.release_auth_park();
    svc.claim_slot_for(SyncRequest::Full { force: false })
        .expect("a new sign-in starts a run");
    assert!(!svc.is_cancelled(), "the next run starts uncancelled");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_auth_park_between_interrupt_and_resume_starts_nothing() {
    let svc = signed_in_service();
    svc.claim_slot_for(SyncRequest::Full { force: false })
        .expect("claim");
    let interrupted = svc.interrupt().expect("a run was in flight");
    svc.park_auth_expired_now();
    let (started, start) = counting_start();
    svc.resume_after_clear(interrupted.clone(), start);
    assert_eq!(started.load(Ordering::SeqCst), 0);

    let svc = signed_in_service();
    svc.claim_slot_for(SyncRequest::Full { force: false })
        .expect("claim");
    let (started, start) = counting_start();
    svc.resume_after_clear(interrupted, start);
    svc.park_auth_expired_now();
    assert_eq!(
        started.load(Ordering::SeqCst),
        0,
        "a park drops a waiting resume"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn try_begin_is_exclusive() {
    let svc = SyncService::new();
    assert!(svc.try_begin());
    assert_eq!(svc.snapshot().state, SyncState::Syncing);
    // Second begin while running is rejected.
    assert!(!svc.try_begin());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_try_start_names_held_and_parked_slots() {
    let svc = SyncService::new();
    // No credential: refusing is correct and will stay correct.
    assert_eq!(
        svc.try_start().err(),
        Some(FfiStartOutcome::NotConfigured),
        "a missing credential is not a busy slot"
    );
    assert!(!FfiStartOutcome::NotConfigured.is_retryable());
    // The failed attempt must not leave the slot claimed.
    assert_eq!(svc.snapshot().state, SyncState::Idle);

    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    let (_transport, athlete) = svc
        .try_start()
        .expect("a configured start is accepted")
        .into_parts();
    assert_eq!(athlete, "i1");

    // Now the slot is held, which is the opposite situation and used to
    // reach the caller as the same `false`.
    assert_eq!(
        svc.try_start().err(),
        Some(FfiStartOutcome::Busy),
        "a held slot is not a missing credential"
    );
    assert!(FfiStartOutcome::Busy.is_retryable());

    svc.park_auth_expired_now();
    assert_eq!(svc.snapshot().state, SyncState::AuthExpired);
    assert_eq!(svc.try_start().err(), Some(FfiStartOutcome::NotConfigured));
    assert!(!FfiStartOutcome::NotConfigured.is_retryable());
}

#[test]
fn a_start_with_no_credential_records_no_sync_error() {
    let svc = SyncService::new();
    assert_eq!(svc.try_start().err(), Some(FfiStartOutcome::NotConfigured));
    let s = svc.snapshot();
    assert_eq!(s.state, SyncState::Idle);
    assert_eq!(s.last_error, None);
    assert_eq!(s.last_error_reason, None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_park_landing_during_a_start_never_answers_busy() {
    // Nothing here ever holds the slot past its own start: with no
    // credential every begun start ends at once. So the only honest
    // answers are NotConfigured, from the park or the missing credential,
    // and a Busy can only be the park read apart from the claim.
    let svc = Arc::new(SyncService::new());
    let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let parker = {
        let (svc, stop) = (Arc::clone(&svc), Arc::clone(&stop));
        std::thread::spawn(move || {
            while !stop.load(Ordering::Relaxed) {
                svc.park_auth_expired_now();
                svc.release_auth_park();
            }
        })
    };
    let busy = (0..200_000)
        .filter(|_| svc.try_start().err() == Some(FfiStartOutcome::Busy))
        .count();
    stop.store(true, Ordering::Relaxed);
    parker.join().expect("parker");
    assert_eq!(busy, 0, "a park is a missing credential, never a held slot");
}

/// Scenario: a session with no intervals.icu credential is not offered the
/// account search, because the search is answered by the intervals.icu
/// session alone.
#[test]
fn the_account_search_is_offered_only_under_an_intervals_credential() {
    let svc = SyncService::new();
    assert!(!svc.remote_search_offered());
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(svc.remote_search_offered());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn build_session_requires_credentials() {
    let svc = SyncService::new();
    assert!(svc.build_session().is_err());
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    let (_t, athlete) = svc.build_session().unwrap().into_parts();
    assert_eq!(athlete, "i1");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn signed_in_transport_draws_on_the_process_governor() {
    for kind in [AuthKind::OAuth, AuthKind::ApiKey] {
        let svc = SyncService::new();
        svc.set_credentials(kind, "secret".into(), "i7".into());
        let (t, _) = svc.build_session().unwrap().into_parts();
        assert!(
            Arc::ptr_eq(t.governor(), &crate::net::governor::GOVERNOR),
            "a {kind:?} transport must spend the one process request budget",
        );
    }
}

/// Answer every endpoint the profile slice fetches with `status`.
fn mock_profile_slice(server: &MockServer, status: u16) {
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1");
        then.status(status)
            .json_body(json!({"id": "i1", "name": "x", "sportSettings": []}));
    });
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1/wellness");
        then.status(status).json_body(json!([]));
    });
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1/events");
        then.status(status).json_body(json!([]));
    });
    // The oldest-date step hits the same path with a different window, so
    // one mock covers both activity pulls.
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1/activities");
        then.status(status).json_body(json!([]));
    });
}

/// Expected behaviour: the status names the step in flight, not the one
/// that just landed, and names none once the run is over. `completed` and
/// `total` count steps, so this is the only field that can say what the
/// sync is actually fetching.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_status_names_the_step_in_flight() {
    let svc = SyncService::new();
    svc.begin_steps(SYNC_STEPS);
    assert_eq!(svc.snapshot().step, None, "no step has begun");

    svc.begin_step(FfiSyncStep::Athlete);
    assert_eq!(svc.snapshot().step, Some(FfiSyncStep::Athlete));

    svc.complete_step();
    assert_eq!(
        svc.snapshot().step,
        Some(FfiSyncStep::Athlete),
        "a landed step stands until the next one begins"
    );

    svc.begin_step(FfiSyncStep::Activities);
    assert_eq!(svc.snapshot().step, Some(FfiSyncStep::Activities));

    svc.finish(SyncState::Idle, None, true);
    assert_eq!(svc.snapshot().step, None, "nothing is running");
}

/// Every request the mock server answered, in the order it answered them,
/// for the tests that care where a step sits rather than what it wrote.
///
/// A static rather than a captured handle: `httpmock`'s custom matcher is
/// a bare `fn` pointer, so it closes over nothing. Every test that reads
/// it holds `serial_global_state`, which is what keeps two of them out of
/// each other's log.
static REQUEST_ORDER: Mutex<Vec<(String, Option<FfiSyncStep>)>> = Mutex::new(Vec::new());

/// The step beside the name is read from the process-wide service, which
/// is the only one a bare `fn` matcher can reach. A test driving a local
/// service records `None` there and reads the names alone.
fn note_request(step: &str) {
    REQUEST_ORDER
        .lock_recover()
        .push((step.to_string(), SYNC_SERVICE.snapshot().step));
}

fn taken_requests() -> Vec<(String, Option<FfiSyncStep>)> {
    std::mem::take(&mut *REQUEST_ORDER.lock_recover())
}

fn taken_request_order() -> Vec<String> {
    taken_requests().into_iter().map(|(name, _)| name).collect()
}

/// Note an activities request under the window it asked for, since the
/// census and both window pulls share the one path.
fn note_activities(req: &HttpMockRequest) -> bool {
    let oldest = req
        .query_params()
        .into_iter()
        .find(|(k, _)| k == "oldest")
        .map(|(_, v)| v)
        .unwrap_or_default();
    // The census spans all history and the windows never do, so the
    // sentinel date is what tells the two apart.
    let limit = req
        .query_params()
        .into_iter()
        .find(|(k, _)| k == "limit")
        .map(|(_, v)| v)
        .unwrap_or_default();
    if oldest == "2000-01-01" {
        note_request("census");
    } else if limit.is_empty() {
        note_request(&format!("activities {oldest}"));
    } else {
        note_request(&format!("activities {oldest} limit {limit}"));
    }
    true
}

fn note_athlete(_: &HttpMockRequest) -> bool {
    note_request("athlete");
    true
}

fn note_wellness(_: &HttpMockRequest) -> bool {
    note_request("wellness");
    true
}

/// The profile slice again, with every endpoint noting itself as it is
/// answered. `matches` runs after the path matcher, so a mock only ever
/// notes a request that was going to it.
fn mock_ordered_profile_slice(server: &MockServer) {
    mock_ordered_profile_slice_with_activities(server, json!([]));
}

fn mock_ordered_profile_slice_with_activities(server: &MockServer, activities: serde_json::Value) {
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1").is_true(note_athlete);
        then.status(200)
            .json_body(json!({"id": "i1", "name": "x", "sportSettings": []}));
    });
    server.mock(|when, then| {
        when.method(GET)
            .path("/athlete/i1/wellness")
            .is_true(note_wellness);
        then.status(200).json_body(json!([]));
    });
    server.mock(|when, then| {
        when.method(GET)
            .path("/athlete/i1/activities")
            .is_true(note_activities);
        then.status(200).json_body(activities);
    });
    // The bulk body endpoint answers ids it does not know with an empty
    // list, never a 404.
    server.mock(|when, then| {
        when.method(GET)
            .path_matches(r"^/athlete/i1/activities/.+")
            .query_param("intervals", "true");
        then.status(200).json_body(json!([]));
    });
}

/// Scenario: a first launch. The census owes one run of days, so the plan
/// collapses to a single window covering the whole span, and the step that
/// lifts the standby is a request for the entire library. Five minutes in,
/// a test handset was still on curves at 6 of 8 with no card on screen.
///
/// Expected behaviour: the newest few are asked for on their own first,
/// with a count rather than a date boundary, so the feed has cards after
/// one round trip. The span behind it runs unchanged.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_newest_few_are_asked_for_before_the_span_they_sit_in() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine_dir = crate::test_globals::init_global_engine("sync_first_use.db");
    let today = chrono::Local::now().date_naive();
    // One run of consecutive owed days, which collapses to one window: the
    // fresh-install shape, where the head window is the whole library.
    let days: Vec<String> = (0..20)
        .map(|i| (today - chrono::Duration::days(i)).to_string())
        .collect();
    let oldest = days.last().expect("days").clone();
    let census: Vec<crate::net::types::ActivityCensusEntry> = days
        .iter()
        .enumerate()
        .map(|(i, date)| crate::net::types::ActivityCensusEntry {
            id: format!("a{i}"),
            start_date_local: Some(format!("{date}T08:30:00")),
            created: Some(format!("{date}T08:00:00Z")),
            icu_sync_date: Some(format!("{date}T09:00:00Z")),
            has_latlng: false,
            has_series: false,
        })
        .collect();
    crate::persistence::with_persistent_engine(move |engine| {
        engine
            .record_activity_census("i1", &census)
            .expect("census");
    })
    .expect("engine");

    let server = MockServer::start();
    mock_ordered_profile_slice(&server);
    taken_requests();

    SYNC_SERVICE.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(SYNC_SERVICE.try_begin(), "nothing else holds the sync slot");
    crate::runtime::block_on(perform_sync(
        &SYNC_SERVICE,
        crate::persistence::engine_install(),
        transport_to(server.base_url()),
        "i1".into(),
        false,
    ));
    SYNC_SERVICE.clear_credentials();

    let names = taken_request_order();
    assert_eq!(
        names.get(2).map(String::as_str),
        Some("census"),
        "the census follows the profile and wellness: {names:?}"
    );
    assert_eq!(
        names.get(3),
        Some(&format!("activities {oldest} limit {FIRST_USE_ACTIVITIES}")),
        "the newest few come before any window: {names:?}"
    );
    assert_eq!(
        names.get(4),
        Some(&format!("activities {oldest}")),
        "and the span behind them is unchanged: {names:?}"
    );
}

fn assert_first_use_across_windows(label: &str, offsets: &[i64]) {
    let _serial = crate::test_globals::serial_global_state();
    let _engine_dir = crate::test_globals::init_global_engine("sync_first_use_rest_days.db");
    crate::persistence::with_persistent_engine(|engine| engine.sign_in_for_test("i1").unwrap())
        .unwrap();
    let today = chrono::Local::now().date_naive();
    let days: Vec<String> = offsets
        .iter()
        .map(|offset| (today - chrono::Duration::days(*offset)).to_string())
        .collect();
    let oldest = days.last().expect("days").clone();
    let census: Vec<crate::net::types::ActivityCensusEntry> = days
        .iter()
        .enumerate()
        .map(|(i, date)| crate::net::types::ActivityCensusEntry {
            id: format!("r{i}"),
            start_date_local: Some(format!("{date}T08:30:00")),
            created: Some(format!("{date}T08:00:00Z")),
            icu_sync_date: Some(format!("{date}T09:00:00Z")),
            has_latlng: true,
            has_series: true,
        })
        .collect();
    crate::persistence::with_persistent_engine(move |engine| {
        engine
            .record_activity_census("i1", &census)
            .expect("census");
    })
    .expect("engine");

    let server = MockServer::start();
    let newest: Vec<_> = days
        .iter()
        .take(FIRST_USE_ACTIVITIES as usize)
        .enumerate()
        .map(|(i, day)| {
            json!({"id": format!("r{i}"), "type": "Ride", "name": "Loop",
                   "start_date_local": format!("{day}T08:30:00"), "distance": 9000.0})
        })
        .collect();
    let first = server.mock(|when, then| {
        when.method(GET)
            .path("/athlete/i1/activities")
            .query_param("oldest", oldest.clone())
            .query_param("newest", today.to_string())
            .query_param("limit", FIRST_USE_ACTIVITIES.to_string())
            .is_true(note_activities);
        then.status(200).json_body(json!(newest));
    });
    server.mock(|when, then| {
        when.method(GET)
            .path_matches(r"^/activity/r\d/streams\.json$");
        let lat: Vec<f64> = (0..40).map(|i| 46.0 + i as f64 * 0.0005).collect();
        let lng: Vec<f64> = (0..40).map(|i| 7.0 + i as f64 * 0.0005).collect();
        let time: Vec<usize> = (0..40).collect();
        then.status(200).json_body(json!([
            {"type": "latlng", "data": lat, "data2": lng},
            {"type": "time", "data": time},
        ]));
    });
    let bodies: Vec<_> = (0..FIRST_USE_ACTIVITIES)
        .map(|i| {
            json!({"id": format!("r{i}"), "icu_athlete_id": "i1",
                   "start_date_local": format!("{}T08:30:00", days[0]),
                   "type": "Ride", "icu_intervals": []})
        })
        .collect();
    server.mock(|when, then| {
        when.method(GET)
            .path("/athlete/i1/activities/r0,r1,r2,r3,r4")
            .query_param("intervals", "true");
        then.status(200).json_body(json!(bodies));
    });
    mock_ordered_profile_slice(&server);
    taken_requests();

    SYNC_SERVICE.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(SYNC_SERVICE.try_begin());
    crate::runtime::block_on(perform_sync(
        &SYNC_SERVICE,
        crate::persistence::engine_install(),
        transport_to(server.base_url()),
        "i1".into(),
        false,
    ));
    SYNC_SERVICE.clear_credentials();

    first.assert_calls(1);
    let names = taken_request_order();
    assert_eq!(
        names.get(3),
        Some(&format!("activities {oldest} limit {FIRST_USE_ACTIVITIES}")),
        "{label}: first-use request crosses rest days: {names:?}"
    );
    for i in 0..FIRST_USE_ACTIVITIES {
        let id = format!("r{i}");
        crate::persistence::with_persistent_engine(|engine| {
            assert!(
                engine.get_activity_body(&id).is_some(),
                "{label}: {id} detail"
            );
            assert!(
                engine
                    .get_stream_body(&id, DETAIL_STREAM_TYPES_KEY)
                    .expect("streams")
                    .is_some(),
                "{label}: {id} streams"
            );
            assert!(engine.get_gps_track(&id).is_some(), "{label}: {id} track");
            assert!(
                engine.get_interval_body(&id).expect("intervals").is_some(),
                "{label}: {id} intervals"
            );
        })
        .expect("engine");
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn first_use_readies_five_across_rest_days_and_single_day_heads() {
    // (label, activity offsets in days back from today)
    let cases: [(&str, &[i64]); 2] = [
        (
            "first_use_readies_five_across_rest_days",
            &[0, 1, 3, 4, 6, 9],
        ),
        (
            "first_use_readies_five_with_a_single_day_head",
            &[0, 2, 3, 5, 7, 9],
        ),
    ];
    for (label, offsets) in cases {
        assert_first_use_across_windows(label, offsets);
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn first_use_readies_five_with_a_collapsed_head() {
    let offsets: Vec<i64> = (0..31).map(|i| i * 2).collect();
    assert_first_use_across_windows("first_use_readies_five_with_a_collapsed_head", &offsets);
}

/// The five's bodies come before the window behind them and survive its
/// list rows when the run completes.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_first_launch_readies_the_five_before_any_bulk_request() {
    let _guard = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("sync_first_use_bodies.db");
    crate::persistence::with_persistent_engine(|engine| engine.sign_in_for_test("i1").unwrap())
        .unwrap();
    let today = chrono::Local::now().date_naive();
    let days: Vec<String> = (0..20)
        .map(|i| (today - chrono::Duration::days(i)).to_string())
        .collect();
    let oldest = days.last().expect("days").clone();
    let census: Vec<crate::net::types::ActivityCensusEntry> = days
        .iter()
        .enumerate()
        .map(|(i, date)| crate::net::types::ActivityCensusEntry {
            id: format!("r{i}"),
            start_date_local: Some(format!("{date}T08:30:00")),
            created: Some(format!("{date}T08:00:00Z")),
            icu_sync_date: Some(format!("{date}T09:00:00Z")),
            has_latlng: false,
            has_series: false,
        })
        .collect();
    crate::persistence::with_persistent_engine(move |engine| {
        engine
            .record_activity_census("i1", &census)
            .expect("census");
    })
    .expect("engine");

    let server = MockServer::start();
    let summary: Vec<serde_json::Value> = days
        .iter()
        .enumerate()
        .map(|(i, date)| {
            json!({"id": format!("r{i}"), "type": "Ride", "name": "Loop",
                   "start_date_local": format!("{date}T08:30:00"),
                   "icu_sync_date": format!("{date}T09:00:00Z")})
        })
        .collect();
    server.mock(|when, then| {
        when.method(GET)
            .path("/athlete/i1/activities")
            .query_param("oldest", "2000-01-01")
            .query_param_exists("fields")
            .is_true(note_activities);
        then.status(200).json_body(json!(summary));
    });
    let landed: Vec<serde_json::Value> = (0..5)
        .map(|i| {
            json!({"id": format!("r{i}"), "type": "Ride", "name": "Loop",
                   "start_date_local": format!("{}T08:30:00", days[i]),
                   "distance": 9000.0})
        })
        .collect();
    server.mock(|when, then| {
        when.method(GET)
            .path("/athlete/i1/activities")
            .query_param("limit", FIRST_USE_ACTIVITIES.to_string())
            .is_true(note_activities);
        then.status(200).json_body(json!(landed.clone()));
    });
    server.mock(|when, then| {
        when.method(GET)
            .path_matches(r"^/activity/r\d/")
            .is_true(note_activity_body);
        then.status(200).json_body(json!([]));
    });
    server.mock(|when, then| {
        when.method(GET)
            .path_matches(r"^/activity/r\d$")
            .is_true(note_activity_body);
        then.status(200).json_body(json!({
            "id": "r0",
            "icu_athlete_id": "i1",
            "start_date_local": format!("{}T08:30:00", days[0]),
        }));
    });
    let bodies: Vec<serde_json::Value> = (0..5)
        .map(|i| {
            json!({"id": format!("r{i}"), "icu_athlete_id": "i1",
                   "start_date_local": format!("{}T08:30:00", days[i]),
                   "icu_intervals": []})
        })
        .collect();
    server.mock(|when, then| {
        when.method(GET)
            .path("/athlete/i1/activities/r0,r1,r2,r3,r4")
            .query_param("intervals", "true")
            .is_true(note_activity_body);
        then.status(200).json_body(json!(bodies));
    });
    mock_ordered_profile_slice_with_activities(&server, json!(landed));
    taken_requests();

    SYNC_SERVICE.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(SYNC_SERVICE.try_begin());
    crate::runtime::block_on(perform_sync(
        &SYNC_SERVICE,
        crate::persistence::engine_install(),
        transport_to(server.base_url()),
        "i1".into(),
        false,
    ));
    SYNC_SERVICE.clear_credentials();

    let names = taken_request_order();
    let first_bulk = names
        .iter()
        .position(|n| *n == format!("activities {oldest}"))
        .expect("the window behind the first five still runs");
    let bodies: Vec<usize> = names
        .iter()
        .enumerate()
        .filter(|(_, n)| n.as_str() == "activity-body")
        .map(|(i, _)| i)
        .collect();
    let early_bodies: Vec<_> = bodies.iter().filter(|i| **i < first_bulk).collect();
    assert_eq!(
        early_bodies.len(),
        6,
        "one bulk request for the details and intervals, and the streams of each of five: {names:?}"
    );
    assert!(
        early_bodies.iter().all(|i| **i > 3),
        "after the newest rows, before the bulk window: {names:?}"
    );
    for id in ["r0", "r1", "r2", "r3", "r4"] {
        assert!(
            crate::persistence::with_persistent_engine(|engine| engine.get_interval_body(id))
                .expect("engine")
                .expect("read")
                .is_some(),
            "{id} opens with its laps"
        );
        let raw = crate::persistence::with_persistent_engine(|engine| engine.get_activity_body(id))
            .expect("engine")
            .expect("detail body");
        assert!(raw.contains("icu_athlete_id"), "{id} opens with its detail");
    }
}

fn note_activity_body(_: &HttpMockRequest) -> bool {
    note_request("activity-body");
    true
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_census_write_failure_falls_back_to_fixed_window_in_perform_sync() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine_dir = crate::test_globals::init_global_engine("census-write-failure.db");
    let today = chrono::Local::now().date_naive();
    let old = (today - chrono::Duration::days(20)).to_string();
    let new = (today - chrono::Duration::days(1)).to_string();
    let oldest = (today - chrono::Duration::days(ACTIVITY_DAYS)).to_string();
    crate::persistence::with_persistent_engine(|engine| {
        engine.record_activity_census(
            "i1",
            &[crate::net::types::ActivityCensusEntry {
                id: "old".into(),
                start_date_local: Some(format!("{old}T08:00:00")),
                created: None,
                icu_sync_date: Some("v1".into()),
                has_latlng: false,
                has_series: false,
            }],
        ).expect("census");
        engine
            .store_synced_activity_bodies(
                "i1",
                &[("old".into(), 0, "{}".into())],
                &["old".into()],
                vec![crate::ActivityMetrics {
                    activity_id: "old".into(),
                    ..Default::default()
                }],
            )
            .unwrap();
        engine.db.execute_batch("CREATE TRIGGER reject_new_census BEFORE INSERT ON activity_census WHEN NEW.intervals_id = 'new' BEGIN SELECT RAISE(ABORT, 'census full'); END;").unwrap();
    })
    .unwrap();

    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET)
            .path("/athlete/i1/activities")
            .query_param("oldest", "2000-01-01");
        then.status(200).json_body(json!([
            {"id": "old", "type": "Ride", "start_date_local": format!("{old}T08:00:00"), "icu_sync_date": "v1"},
            {"id": "new", "type": "Ride", "start_date_local": format!("{new}T08:00:00"), "icu_sync_date": "v1"}
        ]));
    });
    let whole = server.mock(|when, then| {
        when.method(GET)
            .path("/athlete/i1/activities")
            .query_param("oldest", oldest.clone())
            .query_param("newest", today.to_string());
        then.status(200).json_body(json!([
            {"id": "new", "type": "Ride", "name": "New ride", "start_date_local": format!("{new}T08:00:00")}
        ]));
    });
    SYNC_SERVICE.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(SYNC_SERVICE.try_begin());
    crate::runtime::block_on(perform_sync(
        &SYNC_SERVICE,
        crate::persistence::engine_install(),
        transport_to(server.base_url()),
        "i1".into(),
        false,
    ));
    SYNC_SERVICE.clear_credentials();

    whole.assert_calls(2);
    crate::persistence::with_persistent_engine(|engine| {
        assert!(engine.get_activity_body("new").is_some());
    })
    .unwrap();
}

/// The census and the two refetch windows of `upgraded_library`, ahead of
/// the profile slice. The census agrees with what is stored, so any window
/// asked for is the refetch.
fn mock_field_refetch(server: &MockServer, recent: &str, old: &str, old_fails: bool) {
    let census: Vec<_> = [("recent", recent), ("old", old)]
        .into_iter()
        .map(|(id, day)| {
            json!({"id": id, "start_date_local": format!("{day}T08:00:00"), "icu_sync_date": "v1"})
        })
        .collect();
    server.mock(|when, then| {
        when.method(GET)
            .path("/athlete/i1/activities")
            .query_param("oldest", "2000-01-01");
        then.status(200).json_body(json!(census));
    });
    if old_fails {
        server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/activities")
                .query_param("oldest", old.to_string());
            then.status(500);
        });
    }
    let pages: Vec<_> = [("recent", recent), ("old", old)]
        .into_iter()
        .map(|(id, day)| {
            json!({"id": id, "type": "Ride", "name": "Refetched",
                   "start_date_local": format!("{day}T08:00:00"), "decoupling": 4.2})
        })
        .collect();
    server.mock(|when, then| {
        when.method(GET)
            .path("/athlete/i1/activities")
            .is_true(super::sync_window_tests::asks_for_decoupling);
        then.status(200).json_body(json!(pages));
    });
    mock_ordered_profile_slice(server);
}

fn run_sync(server: &MockServer) {
    SYNC_SERVICE.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(SYNC_SERVICE.try_begin());
    crate::runtime::block_on(perform_sync(
        &SYNC_SERVICE,
        crate::persistence::engine_install(),
        transport_to(server.base_url()),
        "i1".into(),
        false,
    ));
    SYNC_SERVICE.clear_credentials();
}

fn stored_decoupling(id: &str) -> Option<f64> {
    crate::persistence::with_persistent_engine(|engine| {
        let body = engine.get_activity_body(id).expect("stored");
        serde_json::from_str::<serde_json::Value>(&body).unwrap()["decoupling"].as_f64()
    })
    .unwrap()
}

fn field_stamp() -> Option<String> {
    crate::persistence::with_persistent_engine(|engine| {
        engine
            .get_setting(crate::persistence::settings_keys::ACTIVITY_BODY_FIELDS)
            .unwrap()
    })
    .unwrap()
}

/// Scenario: `decoupling` joined the list request, and an athlete upgrading
/// with a library the census agrees with owed no window, so the Fitness card
/// stayed empty for every ride they had not opened.
///
/// Expected behaviour: the launch sync refetches every stored activity,
/// records the field set, and the sync after asks for no window again.
#[test]
fn an_upgraded_library_gains_a_new_field_in_one_sync() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine_dir = crate::test_globals::init_global_engine("fields-upgrade.db");
    let today = chrono::Local::now().date_naive();
    let recent = (today - chrono::Duration::days(3)).to_string();
    let old = (today - chrono::Duration::days(365)).to_string();
    super::sync_window_tests::upgraded_library(&recent, &old);
    let server = MockServer::start();
    mock_field_refetch(&server, &recent, &old, false);
    taken_requests();

    run_sync(&server);

    assert_eq!(stored_decoupling("recent"), Some(4.2));
    assert_eq!(stored_decoupling("old"), Some(4.2));
    assert_eq!(
        field_stamp(),
        Some(crate::net::intervals::wire::stored_activity_fields())
    );
    // The refetch did not move the census marks, so nothing reads as an
    // upstream change and nothing is owed.
    crate::persistence::with_persistent_engine(|engine| {
        assert_eq!(
            engine.owed_dates_in_window("i1", &old, &today.to_string()),
            Some(vec![])
        );
    })
    .unwrap();

    taken_requests();
    run_sync(&server);
    let windows: Vec<_> = taken_request_order()
        .into_iter()
        .filter(|name| name.starts_with("activities"))
        .collect();
    assert!(
        windows.is_empty(),
        "nothing is refetched twice: {windows:?}"
    );
}

/// Scenario: the refetch of the year-old window fails.
///
/// Expected behaviour: the field set is not recorded, so the next sync asks
/// again rather than leaving that body on the old set for good.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_refetch_that_did_not_land_is_not_recorded() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine_dir = crate::test_globals::init_global_engine("fields-refetch-fails.db");
    let today = chrono::Local::now().date_naive();
    let recent = (today - chrono::Duration::days(3)).to_string();
    let old = (today - chrono::Duration::days(365)).to_string();
    super::sync_window_tests::upgraded_library(&recent, &old);
    let server = MockServer::start();
    mock_field_refetch(&server, &recent, &old, true);

    run_sync(&server);

    assert_eq!(stored_decoupling("recent"), Some(4.2));
    assert_eq!(stored_decoupling("old"), None);
    assert_eq!(field_stamp(), None);
    let plan = crate::runtime::block_on(owed_activity_windows("i1", true));
    assert!(
        plan.windows
            .iter()
            .any(|w| w.range == (old.clone(), old.clone()))
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_no_store_sync_resumes_durable_detection_debt() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine_dir = crate::test_globals::seeded_global_engine();
    crate::test_globals::clear_detection_handle();
    // Decided rather than owed: the sync holds a credential, and detection
    // holds out any track whose elevation the download still owes.
    crate::persistence::with_persistent_engine(|e| {
        let decided: Vec<(String, u8)> = e
            .get_activity_ids()
            .into_iter()
            .map(|id| (id, crate::persistence::ELEVATION_STATE_UNAVAILABLE))
            .collect();
        e.record_elevation_state(&decided).expect("elevation state");
    })
    .expect("engine");
    let before =
        crate::persistence::with_persistent_engine(|e| e.get_activity_ids().len()).expect("engine");
    assert!(crate::persistence::with_persistent_engine(|e| e.detection_owed()).expect("engine"));

    let server = MockServer::start();
    mock_ordered_profile_slice(&server);
    SYNC_SERVICE.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(SYNC_SERVICE.try_begin());
    crate::runtime::block_on(perform_sync(
        &SYNC_SERVICE,
        crate::persistence::engine_install(),
        transport_to(server.base_url()),
        "i1".into(),
        false,
    ));
    SYNC_SERVICE.clear_credentials();

    assert_eq!(
        crate::persistence::with_persistent_engine(|e| e.get_activity_ids().len()).expect("engine"),
        before,
        "the sync did not store an activity"
    );
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(3);
    while crate::objects::detection::DetectionManager::new().last_outcome()
        != crate::FfiDetectionStatus::Complete
        && std::time::Instant::now() < deadline
    {
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    assert_eq!(
        crate::objects::detection::DetectionManager::new().last_outcome(),
        crate::FfiDetectionStatus::Complete,
        "the Rust sync end must ask for owed detection without new stores"
    );
    crate::test_globals::drain_detection();
}

/// Scenario: an ordinary launch with one new ride. The owed plan is a
/// single day, so a count-limited request would fetch the same rows the
/// window is about to fetch.
///
/// Expected behaviour: the first-use step asks for nothing, and the window
/// runs as it always did.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_single_owed_day_costs_no_extra_request() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine_dir = crate::test_globals::init_global_engine("sync_first_use_warm.db");
    let today = chrono::Local::now().date_naive();
    let day = today.to_string();
    let census = vec![crate::net::types::ActivityCensusEntry {
        id: "a0".to_string(),
        start_date_local: Some(format!("{day}T08:30:00")),
        created: Some(format!("{day}T08:00:00Z")),
        icu_sync_date: Some(format!("{day}T09:00:00Z")),
        has_latlng: false,
        has_series: false,
    }];
    crate::persistence::with_persistent_engine(move |engine| {
        engine
            .record_activity_census("i1", &census)
            .expect("census");
    })
    .expect("engine");

    let server = MockServer::start();
    mock_ordered_profile_slice(&server);
    taken_requests();

    SYNC_SERVICE.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(SYNC_SERVICE.try_begin(), "nothing else holds the sync slot");
    crate::runtime::block_on(perform_sync(
        &SYNC_SERVICE,
        crate::persistence::engine_install(),
        transport_to(server.base_url()),
        "i1".into(),
        false,
    ));
    SYNC_SERVICE.clear_credentials();

    let names = taken_request_order();
    assert!(
        !names.iter().any(|name| name.contains("limit")),
        "no count-limited request for a one-day window: {names:?}"
    );
}

/// Scenario: a first launch. The feed's summary card draws the athlete's
/// name, fitness and FTP from the profile, sport settings and wellness,
/// and it stayed on its placeholders for the minutes the activity windows
/// took because those three were fetched behind them.
///
/// Expected behaviour: the profile and wellness go first, each one small
/// request, then the census, the newest owed window and the rest of
/// the library. The census stays ahead of the windows because it is what
/// says which days are owed.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_profile_slice_is_asked_for_before_any_activity() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine_dir = crate::test_globals::init_global_engine("sync_order.db");
    let today = chrono::Local::now().date_naive();
    let newest = today.to_string();
    let older = (today - chrono::Duration::days(10)).to_string();
    // Two owed days with a gap between them, so the plan has a head and a
    // remainder for the steps to straddle.
    let census: Vec<crate::net::types::ActivityCensusEntry> = [&newest, &older]
        .iter()
        .enumerate()
        .map(|(i, date)| crate::net::types::ActivityCensusEntry {
            id: format!("a{i}"),
            start_date_local: Some(format!("{date}T08:30:00")),
            created: Some(format!("{date}T08:00:00Z")),
            icu_sync_date: Some(format!("{date}T09:00:00Z")),
            has_latlng: false,
            has_series: false,
        })
        .collect();
    crate::persistence::with_persistent_engine(move |engine| {
        engine
            .record_activity_census("i1", &census)
            .expect("census");
    })
    .expect("engine");

    let server = MockServer::start();
    mock_ordered_profile_slice(&server);
    taken_request_order();

    let svc = SyncService::new();
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(svc.try_begin());
    crate::runtime::block_on(perform_sync(
        &svc,
        crate::persistence::engine_install(),
        transport_to(server.base_url()),
        "i1".into(),
        false,
    ));

    assert_eq!(
        taken_request_order(),
        vec![
            "athlete".to_string(),
            "wellness".to_string(),
            "census".to_string(),
            format!("activities {older} limit {FIRST_USE_ACTIVITIES}"),
            format!("activities {newest}"),
            format!("activities {older}"),
        ]
    );
}

/// Scenario: a first launch sits on the standby while the sync walks its
/// endpoints, which is the run F20 was taken from and the run whose line
/// said "0 of 7 activities".
///
/// Expected behaviour: the status names the endpoint being fetched, at the
/// moment it is being fetched. The step is read inside the mock's matcher,
/// so this is the label an athlete would have been shown rather than a
/// sample taken somewhere near it.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_running_sync_names_the_step_it_is_fetching() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine_dir = crate::test_globals::init_global_engine("sync_step_order.db");
    let today = chrono::Local::now().date_naive();
    let newest = today.to_string();
    let older = (today - chrono::Duration::days(10)).to_string();
    // Two owed days with a gap between them, so the plan has a head and a
    // remainder and the two activity steps are told apart.
    let census: Vec<crate::net::types::ActivityCensusEntry> = [&newest, &older]
        .iter()
        .enumerate()
        .map(|(i, date)| crate::net::types::ActivityCensusEntry {
            id: format!("a{i}"),
            start_date_local: Some(format!("{date}T08:30:00")),
            created: Some(format!("{date}T08:00:00Z")),
            icu_sync_date: Some(format!("{date}T09:00:00Z")),
            has_latlng: false,
            has_series: false,
        })
        .collect();
    crate::persistence::with_persistent_engine(move |engine| {
        engine
            .record_activity_census("i1", &census)
            .expect("census");
    })
    .expect("engine");

    let server = MockServer::start();
    mock_ordered_profile_slice(&server);
    taken_requests();

    // The process-wide service, because the matcher that reads the step is
    // a bare `fn` and can reach no other one.
    SYNC_SERVICE.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(SYNC_SERVICE.try_begin(), "nothing else holds the sync slot");
    crate::runtime::block_on(perform_sync(
        &SYNC_SERVICE,
        crate::persistence::engine_install(),
        transport_to(server.base_url()),
        "i1".into(),
        false,
    ));

    assert_eq!(
        taken_requests(),
        vec![
            ("athlete".to_string(), Some(FfiSyncStep::Athlete)),
            ("wellness".to_string(), Some(FfiSyncStep::Wellness)),
            ("census".to_string(), Some(FfiSyncStep::Census)),
            (
                format!("activities {older} limit {FIRST_USE_ACTIVITIES}"),
                Some(FfiSyncStep::FirstActivities)
            ),
            (
                format!("activities {newest}"),
                Some(FfiSyncStep::Activities)
            ),
            (
                format!("activities {older}"),
                Some(FfiSyncStep::RemainingActivities)
            ),
        ]
    );
    assert_eq!(
        SYNC_SERVICE.snapshot().step,
        None,
        "the settled run names no step"
    );
    SYNC_SERVICE.clear_credentials();
}

/// Scenario: a first launch. Every reader of the `activities` channel was
/// woken by the settle alone, which on a slow connection is the profile
/// slice, the rest of the library, the curves and every owed interval body
/// after the head window's rows are already in SQLite. So the feed held
/// its standby and the preview fetch had not started.
///
/// Expected behaviour: each activity step announces the rows it stored, so
/// the head's cards and their previews start on that rather than on the
/// settle. A step that stored nothing announces nothing.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn each_activity_step_announces_its_rows_before_the_sync_settles() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine_dir = crate::test_globals::init_global_engine("sync_announce.db");
    let today = chrono::Local::now().date_naive();
    let newest = today.to_string();
    let older = (today - chrono::Duration::days(10)).to_string();
    let census: Vec<crate::net::types::ActivityCensusEntry> = [&newest, &older]
        .iter()
        .enumerate()
        .map(|(i, date)| crate::net::types::ActivityCensusEntry {
            id: format!("a{i}"),
            start_date_local: Some(format!("{date}T08:30:00")),
            created: Some(format!("{date}T08:00:00Z")),
            icu_sync_date: Some(format!("{date}T09:00:00Z")),
            has_latlng: false,
            has_series: false,
        })
        .collect();
    crate::persistence::with_persistent_engine(move |engine| {
        engine
            .record_activity_census("i1", &census)
            .expect("census");
    })
    .expect("engine");

    let server = MockServer::start();
    // Before the profile slice, because the first mock a request matches
    // is the one that answers it and that slice holds a catch-all for the
    // activities path. Only the head day carries an activity: the
    // remainder window falls through to the empty page, so it stores
    // nothing and owes no announcement.
    server.mock(|when, then| {
        when.method(GET)
            .path("/athlete/i1/activities")
            .query_param("oldest", newest.clone())
            .query_param("newest", newest.clone());
        then.status(200).json_body(json!([
            {"id": "a0", "type": "Ride", "name": "Loop",
             "start_date_local": format!("{newest}T08:30:00"), "distance": 9000.0}
        ]));
    });
    mock_profile_slice(&server, 200);

    let recorder = crate::observer::recorder::Recorder::new();
    crate::observer::set_observer(Some(recorder.clone()));

    let svc = SyncService::new();
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(svc.try_begin());
    crate::runtime::block_on(perform_sync(
        &svc,
        crate::persistence::engine_install(),
        transport_to(server.base_url()),
        "i1".into(),
        false,
    ));
    crate::observer::flush();
    crate::observer::set_observer(None);

    let events = recorder.events();
    let stored = events.iter().position(|e| e == "activities_stored");
    let settled = events.iter().position(|e| e == "sync_settled");
    assert!(
        matches!((stored, settled), (Some(s), Some(t)) if s < t),
        "the head's rows land long before the settle, the events were: {events:?}"
    );
    assert_eq!(
        events.iter().filter(|e| *e == "activities_stored").count(),
        1,
        "the empty remainder window announces nothing: {events:?}"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn step_items_are_reported_for_the_running_step_and_cleared_between_steps() {
    let svc = SyncService::new();
    svc.begin_steps(3);
    svc.begin_step(FfiSyncStep::IntervalBodies);
    let s = svc.snapshot();
    assert_eq!((s.step_items_done, s.step_items_total), (0, 0));

    svc.set_step_items(4, 250);
    let s = svc.snapshot();
    assert_eq!((s.step_items_done, s.step_items_total), (4, 250));

    svc.complete_step();
    svc.begin_step(FfiSyncStep::RecordActivities);
    let s = svc.snapshot();
    assert_eq!(
        (s.step_items_done, s.step_items_total),
        (0, 0),
        "the next step does not inherit the last one's count"
    );

    svc.set_step_items(1, 2);
    svc.finish(SyncState::Idle, None, true);
    let s = svc.snapshot();
    assert_eq!((s.step_items_done, s.step_items_total), (0, 0));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn successful_sync_returns_to_idle_completed() {
    // `perform_sync` reads the library for its curve sweep, so these
    // drive global engine state even with a local service.
    let _serial = crate::test_globals::serial_global_state();
    let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
    let server = MockServer::start();
    crate::persistence::with_persistent_engine(|e| {
        crate::persistence::library_sources::add(
            &e.db,
            crate::persistence::library_sources::FfiSourceKind::Intervals,
            None,
            Some("i1"),
            1,
        )
    })
    .unwrap()
    .unwrap();
    mock_profile_slice(&server, 200);
    let svc = SyncService::new();
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(svc.try_begin());
    crate::runtime::block_on(perform_sync(
        &svc,
        crate::persistence::engine_install(),
        transport_to(server.base_url()),
        "i1".into(),
        false,
    ));
    let s = svc.snapshot();
    assert_eq!(s.state, SyncState::Idle);
    assert_eq!(s.total, SYNC_STEPS);
    assert_eq!(s.completed, SYNC_STEPS);
    assert_eq!(s.in_flight, 0);
    assert!(s.last_error.is_none());
    let row = crate::persistence::with_persistent_engine(|e| {
        crate::persistence::library_sources::get(
            &e.db,
            crate::persistence::library_sources::FfiSourceKind::Intervals,
        )
    })
    .unwrap()
    .unwrap()
    .unwrap();
    assert!(row.last_success_at.is_some());
    assert_eq!(row.last_error, None);
}

/// Scenario: the profile write fails, the shape a busy connection or a
/// constraint takes, here a table that is not there.
///
/// Expected behaviour: the step fails with a storage reason. It used to
/// count as complete, so the run reported success and every reader kept
/// the previous athlete's profile, FTP and zones with nothing to say so.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_failed_profile_write_fails_its_step() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
    crate::persistence::with_persistent_engine(|engine| {
        engine
            .db
            .execute_batch("DROP TABLE athlete_profile")
            .expect("drop");
    })
    .expect("engine");
    let server = MockServer::start();
    mock_profile_slice(&server, 200);
    let svc = SyncService::new();
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(svc.try_begin());
    crate::runtime::block_on(perform_sync(
        &svc,
        crate::persistence::engine_install(),
        transport_to(server.base_url()),
        "i1".into(),
        false,
    ));
    let s = svc.snapshot();
    assert_eq!(
        s.completed,
        SYNC_STEPS - 1,
        "the failed step is not counted"
    );
    assert_eq!(s.last_error_reason, Some(FfiSyncErrorReason::Storage));
    assert!(
        s.last_error
            .as_deref()
            .is_some_and(|e| e.contains("athlete profile store failed")),
        "the reason names the write: {:?}",
        s.last_error
    );
    assert!(
        s.last_error
            .as_deref()
            .is_some_and(|e| e.starts_with("Athlete: ")),
        "the failure names the step that ran: {:?}",
        s.last_error
    );
}

/// Scenario: the device is out of space when the profile lands. The
/// write connection may grow the file by no further page, and the body
/// needs several, so SQLite refuses it with SQLITE_FULL.
///
/// Expected behaviour: the run reports a full device, which the banner
/// names with a way to free space, rather than a file that could not be
/// read.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_profile_write_on_a_full_disk_reports_storage_full() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
    let server = MockServer::start();
    // Ahead of the slice's own profile mock, so this body is the one served.
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1");
        then.status(200)
            .json_body(json!({"id": "i1", "name": "x".repeat(256 * 1024), "sportSettings": []}));
    });
    mock_profile_slice(&server, 200);
    crate::persistence::with_persistent_engine(|engine| {
        let pages: i64 = engine
            .db
            .query_row("PRAGMA page_count", [], |row| row.get(0))
            .expect("page count");
        engine
            .db
            .query_row(&format!("PRAGMA max_page_count = {pages}"), [], |_| Ok(()))
            .expect("cap the file");
    })
    .expect("engine");
    let svc = SyncService::new();
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(svc.try_begin());
    crate::runtime::block_on(perform_sync(
        &svc,
        crate::persistence::engine_install(),
        transport_to(server.base_url()),
        "i1".into(),
        false,
    ));
    crate::persistence::with_persistent_engine(|engine| {
        engine
            .db
            .query_row("PRAGMA max_page_count = 4294967294", [], |_| Ok(()))
            .expect("uncap the file");
    })
    .expect("engine");
    let s = svc.snapshot();
    assert_eq!(s.last_error_reason, Some(FfiSyncErrorReason::StorageFull));
    assert!(
        s.last_error
            .as_deref()
            .is_some_and(|e| e.contains("athlete profile store failed")),
        "the message still names the write: {:?}",
        s.last_error
    );
}

/// Scenario: the library read fails under a sweep that derives its work
/// from SQLite. Both sweeps read `activity_metrics`: the curves for the
/// sports they cover, the intervals for the activities still owed a body.
///
/// Expected behaviour: each reports a storage failure naming its own read.
/// An empty list used to mean both "nothing to fetch" and "the read
/// failed", so a sweep fetched nothing and the run still reported success.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_failed_library_read_fails_the_sweep_that_needed_it() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
    crate::persistence::with_persistent_engine(|engine| {
        engine
            .db
            .execute_batch("DROP TABLE activity_metrics")
            .expect("drop");
    })
    .expect("engine");
    let server = MockServer::start();
    mock_profile_slice(&server, 200);
    let transport = transport_to(server.base_url());

    let curves = crate::runtime::block_on(sync_curves(
        crate::persistence::engine_install(),
        &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
        &|| false,
    ));
    assert!(
        matches!(&curves, Err(e) if e.to_string().contains("curve plan read failed")),
        "the reason names the read: {curves:?}"
    );
    assert_eq!(
        curves
            .as_ref()
            .err()
            .map(SyncFailure::from)
            .map(|f| f.reason),
        Some(FfiSyncErrorReason::Storage)
    );

    let intervals = crate::runtime::block_on(sync_interval_bodies(
        crate::persistence::engine_install(),
        &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
        &|| false,
        &|_, _| {},
    ));
    assert!(
        matches!(&intervals, Err(e) if e.to_string().contains("interval queue read failed")),
        "the reason names the read: {intervals:?}"
    );
    assert_eq!(
        intervals
            .as_ref()
            .err()
            .map(SyncFailure::from)
            .map(|f| f.reason),
        Some(FfiSyncErrorReason::Storage)
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn unauthorized_sync_moves_to_auth_expired() {
    // `perform_sync` reads the library for its curve sweep, so these
    // drive global engine state even with a local service.
    let _serial = crate::test_globals::serial_global_state();
    let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
    let server = MockServer::start();
    mock_profile_slice(&server, 401);
    let svc = SyncService::new();
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(svc.try_begin());
    crate::runtime::block_on(perform_sync(
        &svc,
        crate::persistence::engine_install(),
        transport_to(server.base_url()),
        "i1".into(),
        false,
    ));
    let s = svc.snapshot();
    assert_eq!(s.state, SyncState::AuthExpired);
    assert_eq!(s.completed, 0);
    assert_eq!(s.last_error.as_deref(), Some("unauthorized"));
}

/// Scenario: another path confirms the credential rejected while a run
/// is between steps.
///
/// Expected behaviour: the run sends nothing further, because the park
/// says the credential is dead.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_parked_service_sends_no_further_step() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
    let server = MockServer::start();
    let profile = server.mock(|when, then| {
        when.method(GET).path("/athlete/i1");
        then.status(200)
            .json_body(json!({"id": "i1", "name": "x", "sportSettings": []}));
    });
    let svc = SyncService::new();
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(svc.try_begin());
    svc.park_auth_expired_now();
    crate::runtime::block_on(perform_sync(
        &svc,
        crate::persistence::engine_install(),
        transport_to(server.base_url()),
        "i1".into(),
        false,
    ));
    assert_eq!(profile.calls(), 0, "a parked run asked the server again");
    assert_eq!(svc.snapshot().state, SyncState::AuthExpired);
}

/// Scenario: intervals.icu refuses the run's first request, and the
/// transport's own retries on it run out.
///
/// Expected behaviour: the refusal speaks for every step after it, so the
/// run ends there, sends nothing further, the interval sweep included,
/// and its status says when the work resumes.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_refused_step_ends_the_run_and_sends_nothing_further() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
    crate::persistence::with_persistent_engine(|engine| {
        engine
            .set_activity_metrics(vec![crate::types::ActivityMetrics {
                activity_id: "a1".into(),
                name: "a1".into(),
                date: 1_700_000_000,
                distance: 1000.0,
                moving_time: 600,
                elapsed_time: 600,
                elevation_gain: 0.0,
                avg_hr: None,
                avg_power: None,
                sport_type: "Ride".into(),
                training_load: None,
                ftp: None,
                power_zone_times: None,
                hr_zone_times: None,
            }])
            .expect("store metrics");
    })
    .expect("engine");
    let server = MockServer::start();
    let athlete = server.mock(|when, then| {
        when.method(GET).path("/athlete/i1");
        then.status(429).header("retry-after", "600");
    });
    let anything_else = server.mock(|when, then| {
        when.method(GET);
        then.status(200).json_body(json!([]));
    });
    let svc = SyncService::new();
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(svc.try_begin());
    let before = chrono::Utc::now();
    crate::runtime::block_on(perform_sync(
        &svc,
        crate::persistence::engine_install(),
        transport_to(server.base_url()),
        "i1".into(),
        false,
    ));

    // The profile is asked on the interactive lane, whose request budget
    // has no room to wait out the refusal, so it is sent once.
    athlete.assert_calls(1);
    assert_eq!(
        anything_else.calls(),
        0,
        "the run went on to later steps after a refusal"
    );
    let s = svc.snapshot();
    assert_eq!(s.state, SyncState::Idle);
    assert_eq!(s.last_error_reason, Some(FfiSyncErrorReason::RateLimited));
    let retry_at = s
        .retry_at_ms
        .expect("the status says when the work resumes");
    assert!(retry_at >= before.timestamp_millis() as f64, "{retry_at}");
}

/// Expected behaviour: a run whose first request the budget defers ends
/// there, its status carrying the deferral's own time.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_deferred_step_ends_the_run_at_the_deferral() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
    let server = MockServer::start();
    let athlete = server.mock(|when, then| {
        when.method(GET).path("/athlete/i1");
        then.status(429).header("retry-after", "600");
    });
    let anything_else = server.mock(|when, then| {
        when.method(GET);
        then.status(200).json_body(json!([]));
    });
    let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)).with_budget(
        crate::net::governor::Budget::new(0),
        None,
        || 0.0,
    ));
    let transport =
        Transport::with_governor(server.base_url(), AuthMethod::ApiKey("k"), gov.clone())
            .expect("transport");
    let svc = SyncService::new();
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(svc.try_begin());
    crate::runtime::block_on(perform_sync(
        &svc,
        crate::persistence::engine_install(),
        transport,
        "i1".into(),
        false,
    ));

    athlete.assert_calls(1);
    anything_else.assert_calls(0);
    let until = gov
        .cooldown_until(chrono::Utc::now())
        .expect("the refusal set a cooldown");
    let s = svc.snapshot_at(&gov, chrono::Utc::now());
    assert_eq!(s.last_error_reason, Some(FfiSyncErrorReason::RateLimited));
    assert_eq!(s.retry_at_ms, Some(until.timestamp_millis() as f64));
}

/// Scenario: a cooldown is stored by another process, or set by a start
/// that sent nothing, and no run of this service ever ended on a refusal.
///
/// Expected behaviour: the status carries the cooldown's end, and carries
/// nothing once it has lapsed or when only a retry time already past is
/// left on the service.
#[test]
fn the_status_reads_the_cooldown_from_the_governor_not_from_a_run() {
    let gov = Governor::new(1000, Box::new(NoopPolicy)).with_budget(
        crate::net::governor::Budget::new(0),
        None,
        || 0.0,
    );
    let now = chrono::Utc::now();
    let svc = SyncService::new();
    assert_eq!(svc.snapshot_at(&gov, now).retry_at_ms, None);

    let refused = crate::net::governor::RateBudget {
        retry_after_secs: Some(600),
        ..Default::default()
    };
    let crate::net::governor::AfterRefusal::Cooldown { until } =
        gov.note_refusal(&refused, None, b"", false, now)
    else {
        panic!("a long Retry-After sets a cooldown");
    };
    assert_eq!(
        svc.snapshot_at(&gov, now).retry_at_ms,
        Some(until.timestamp_millis() as f64),
        "no run ended on the refusal"
    );
    assert_eq!(svc.snapshot_at(&gov, until).retry_at_ms, None, "lapsed");

    let past = now - chrono::TimeDelta::minutes(5);
    svc.inner.lock().unwrap().retry_at = Some(past);
    assert_eq!(svc.snapshot_at(&gov, until).retry_at_ms, None, "past");
    let ahead = until + chrono::TimeDelta::minutes(1);
    svc.inner.lock().unwrap().retry_at = Some(ahead);
    assert_eq!(
        svc.snapshot_at(&gov, until).retry_at_ms,
        Some(ahead.timestamp_millis() as f64),
        "the short retry still ahead"
    );
}

/// Scenario: the install's own sync allowance is spent when a run starts,
/// and intervals.icu has refused nothing.
///
/// Expected behaviour: the run stops without sending and says nothing
/// about intervals.icu pausing it, and a restart is held until the
/// allowance frees rather than starting into the same deferral.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_deferral_by_the_install_allowance_ends_the_run_quietly_and_holds_the_restart() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
    let server = MockServer::start();
    let athlete = server.mock(|when, then| {
        when.method(GET).path("/athlete/i1");
        then.status(200)
            .json_body(json!({"id": "i1", "name": "x", "sportSettings": []}));
    });
    let one = crate::net::governor::Allowance {
        per_fifteen_minutes: Some(1),
        per_day: None,
    };
    let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)).with_budget(
        crate::net::governor::Budget::with_allowances(
            crate::net::governor::BACKFILL_ALLOWANCE,
            one,
            0,
        ),
        None,
        || 0.0,
    ));
    assert_eq!(
        gov.admit(crate::net::governor::Intent::Sync, chrono::Utc::now()),
        crate::net::governor::Admission::Admitted
    );
    let transport =
        Transport::with_governor(server.base_url(), AuthMethod::ApiKey("k"), gov.clone())
            .expect("transport");
    let svc = SyncService::new();
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(svc.try_begin());
    crate::runtime::block_on(perform_sync(
        &svc,
        crate::persistence::engine_install(),
        transport,
        "i1".into(),
        true,
    ));

    athlete.assert_calls(0);
    let s = svc.snapshot();
    assert_eq!(s.state, SyncState::Idle);
    assert_eq!(s.last_error_reason, None, "{:?}", s.last_error);
    assert_eq!(s.last_error, None);
    assert_eq!(s.retry_at_ms, None, "the run read as a pause");

    let now = chrono::Utc::now();
    let until = gov
        .deferred_until(crate::net::governor::Intent::Sync, now)
        .expect("the allowance is still spent");
    let held = sync_hold(&gov, svc.deferred_until(), false, now, false)
        .expect("a restart inside the deferral is held");
    assert_eq!(held.outcome, FfiStartOutcome::Held);
    assert_eq!(held.retry_at_ms, Some(until.timestamp_millis() as f64));
}

/// Scenario: the last run stopped on the backfill's share while the sync's
/// own small requests still have room.
///
/// Expected behaviour: a foreground or a wake-up before the share frees is
/// held, so it does not spend the sync's requests to reach the same
/// deferral. A pull to refresh still goes, since the newest activities are
/// the sync's own requests, and once the share frees nothing holds.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_restart_inside_the_last_runs_deferral_is_held_but_a_pull_goes() {
    let gov = Governor::new(1000, Box::new(NoopPolicy)).with_budget(
        crate::net::governor::Budget::new(0),
        None,
        || 0.0,
    );
    let now = chrono::Utc::now();
    let until = now + chrono::TimeDelta::minutes(10);

    let held = sync_hold(&gov, Some(until), false, now, false).expect("the restart is held");
    assert_eq!(held.outcome, FfiStartOutcome::Held);
    assert_eq!(held.retry_at_ms, Some(until.timestamp_millis() as f64));
    assert_eq!(
        sync_hold(&gov, Some(until), true, now, false),
        None,
        "a pull was held"
    );
    assert_eq!(sync_hold(&gov, Some(until), false, until, false), None);
}

/// Scenario: the app comes to the foreground while a refusal's cooldown
/// holds, and every foreground asks for a sync.
///
/// Expected behaviour: the start answers held with the time the cooldown
/// ends and sends nothing, so the one probe a user request may spend in
/// the cooldown is still there for a tapped screen.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_sync_inside_a_cooldown_is_held_and_spends_no_probe() {
    let gov = Governor::new(1000, Box::new(NoopPolicy)).with_budget(
        crate::net::governor::Budget::new(0),
        None,
        || 1.0,
    );
    let now = chrono::Utc::now();
    assert_eq!(
        sync_hold(&gov, None, false, now, false),
        None,
        "nothing holds a fresh budget"
    );

    let refused = crate::net::governor::RateBudget {
        retry_after_secs: Some(600),
        ..Default::default()
    };
    let crate::net::governor::AfterRefusal::Cooldown { until } = gov.note_refusal(
        &refused,
        None,
        b"",
        false,
        now - chrono::TimeDelta::seconds(601),
    ) else {
        panic!("a long Retry-After sets a cooldown");
    };

    let held = sync_hold(&gov, None, true, now, false).expect("a cooldown holds the sync");
    assert_eq!(held.outcome, FfiStartOutcome::Held);
    assert_eq!(held.retry_at_ms, Some(until.timestamp_millis() as f64));
    assert_eq!(
        gov.admit(crate::net::governor::Intent::User, now),
        crate::net::governor::Admission::Probe,
        "the held sync spent the cooldown's probe"
    );
}

/// Scenario: the sync step is refused but the credential still works.
///
/// Expected behaviour: one 401 is not evidence, so the confirmation on the
/// profile answers 200 and the session stands. The step reports its own
/// error, which is what a caller sees for any other failed step.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_unconfirmed_401_leaves_the_session_standing() {
    // `perform_sync` reads the library for its curve sweep, so these
    // drive global engine state even with a local service.
    let _serial = crate::test_globals::serial_global_state();
    let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
    let server = MockServer::start();
    // The profile is the confirmation endpoint, so it answers, and the
    // step after it is the one that is refused.
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1");
        then.status(200)
            .json_body(json!({"id": "i1", "name": "x", "sportSettings": []}));
    });
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1/wellness");
        then.status(401);
    });
    let svc = SyncService::new();
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(svc.try_begin());
    crate::runtime::block_on(perform_sync(
        &svc,
        crate::persistence::engine_install(),
        transport_to(server.base_url()),
        "i1".into(),
        false,
    ));
    let s = svc.snapshot();
    assert_eq!(
        s.state,
        SyncState::Idle,
        "a single 401 signed the athlete out with a working credential"
    );
    assert_eq!(s.completed, 1, "the profile step landed and still counts");
}

/// A credential the server rejects twice is dead, and only then.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_profile_confirms_a_rejected_credential() {
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1");
        then.status(401);
    });
    assert!(crate::runtime::block_on(credential_is_rejected(
        &transport_to(server.base_url()),
        "i1"
    )));
}

/// A credential the profile answers is alive, whatever else refused it.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_profile_that_answers_is_not_a_rejection() {
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1");
        then.status(200).json_body(json!({"id": "i1", "name": "x"}));
    });
    assert!(!crate::runtime::block_on(credential_is_rejected(
        &transport_to(server.base_url()),
        "i1"
    )));
}

/// A server that is broken says nothing about the credential, so it is not
/// a confirmation either. Nor is a transport that never connects.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn only_a_second_401_confirms_a_rejection() {
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1");
        then.status(500);
    });
    assert!(!crate::runtime::block_on(credential_is_rejected(
        &transport_to(server.base_url()),
        "i1"
    )));

    // A port nothing is listening on: the request fails before any status.
    assert!(!crate::runtime::block_on(credential_is_rejected(
        &transport_to("http://127.0.0.1:1".to_string()),
        "i1"
    )));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn server_error_records_error_but_returns_idle() {
    // `perform_sync` reads the library for its curve sweep, so these
    // drive global engine state even with a local service.
    let _serial = crate::test_globals::serial_global_state();
    let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
    let server = MockServer::start();
    mock_profile_slice(&server, 500);
    let svc = SyncService::new();
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(svc.try_begin());
    crate::runtime::block_on(perform_sync(
        &svc,
        crate::persistence::engine_install(),
        transport_to(server.base_url()),
        "i1".into(),
        false,
    ));
    let s = svc.snapshot();
    assert_eq!(s.state, SyncState::Idle);
    // Every step that reached the server failed. The four that did not
    // are the ones with nothing to ask for: the two sweeps that derive
    // their work from an empty library, the restored-record fetch, which
    // owes nothing on a library no backup was restored into, and the
    // remainder window, which a census that never landed leaves the head
    // step covering whole.
    assert_eq!(s.completed, 4);
    assert!(s.last_error.is_some());
    // Each failing step asks for the whole ladder, and the test spends
    // none of it.
    let ladder = std::time::Duration::from_millis(400 + 800 + 1600);
    let asked = crate::test_globals::recorded_pause();
    assert!(asked >= ladder, "asked for {asked:?}");
}

/// Scenario: the banner has to name the failure in the athlete's language,
/// and a free string written by the engine cannot be translated.
///
/// Expected behaviour: every terminal failure carries a reason from the
/// closed set beside its message, and a clean settle carries none.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_rejected_credential_settles_with_the_unauthorized_reason() {
    // `perform_sync` reads the library for its curve sweep, so these
    // drive global engine state even with a local service.
    let _serial = crate::test_globals::serial_global_state();
    let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
    let server = MockServer::start();
    mock_profile_slice(&server, 401);
    let svc = SyncService::new();
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(svc.try_begin());
    crate::runtime::block_on(perform_sync(
        &svc,
        crate::persistence::engine_install(),
        transport_to(server.base_url()),
        "i1".into(),
        false,
    ));
    assert_eq!(
        svc.snapshot().last_error_reason,
        Some(FfiSyncErrorReason::Unauthorized)
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_server_error_settles_with_the_server_reason() {
    // `perform_sync` reads the library for its curve sweep, so these
    // drive global engine state even with a local service.
    let _serial = crate::test_globals::serial_global_state();
    let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
    let server = MockServer::start();
    mock_profile_slice(&server, 500);
    let svc = SyncService::new();
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(svc.try_begin());
    crate::runtime::block_on(perform_sync(
        &svc,
        crate::persistence::engine_install(),
        transport_to(server.base_url()),
        "i1".into(),
        false,
    ));
    assert_eq!(
        svc.snapshot().last_error_reason,
        Some(FfiSyncErrorReason::Server)
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_unreachable_host_settles_with_the_network_reason() {
    // `perform_sync` reads the library for its curve sweep, so these
    // drive global engine state even with a local service.
    let _serial = crate::test_globals::serial_global_state();
    let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
    let svc = SyncService::new();
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(svc.try_begin());
    crate::runtime::block_on(perform_sync(
        &svc,
        crate::persistence::engine_install(),
        transport_to("http://127.0.0.1:1".to_string()),
        "i1".into(),
        false,
    ));
    assert_eq!(
        svc.snapshot().last_error_reason,
        Some(FfiSyncErrorReason::Network)
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn parking_on_a_rejected_credential_carries_the_reason() {
    let svc = SyncService::new();
    svc.finish(
        SyncState::AuthExpired,
        Some(SyncFailure::unauthorized()),
        false,
    );
    let s = svc.snapshot();
    assert_eq!(s.last_error.as_deref(), Some("unauthorized"));
    assert_eq!(s.last_error_reason, Some(FfiSyncErrorReason::Unauthorized));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn missing_credentials_settle_with_the_not_configured_reason() {
    let svc = SyncService::new();
    let reason = match svc.build_session() {
        Ok(_) => panic!("a service with no credentials built a transport"),
        Err(e) => e.reason,
    };
    assert_eq!(reason, FfiSyncErrorReason::NotConfigured);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_clean_settle_carries_no_reason() {
    let svc = SyncService::new();
    svc.finish(SyncState::Idle, None, true);
    assert_eq!(svc.snapshot().last_error_reason, None);
}

/// A reason that survives the second failure of a different kind: the
/// status holds the last one, not the first.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_reason_moves_with_the_message() {
    let svc = SyncService::new();
    svc.finish(
        SyncState::AuthExpired,
        Some(SyncFailure::unauthorized()),
        false,
    );
    svc.finish(
        SyncState::Idle,
        Some(SyncFailure::from(&NetError::RateLimited)),
        false,
    );
    assert_eq!(
        svc.snapshot().last_error_reason,
        Some(FfiSyncErrorReason::RateLimited)
    );
}

/// Scenario: a sync builds its transport, with the bearer token baked in,
/// before it spawns. The athlete then signs out, or a second athlete signs
/// in on the same device, while that sync is still walking its steps.
///
/// Expected behaviour: the run stops at the next step. It does not keep
/// fetching on a credential nobody holds any more and it does not write
/// the signed-out athlete's data into the new athlete's database.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_sync_stops_when_the_credential_is_cleared_under_it() {
    // `perform_sync` reads the library for its curve sweep, so these
    // drive global engine state even with a local service.
    let _serial = crate::test_globals::serial_global_state();
    let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
    let server = MockServer::start();
    let hit = server.mock(|when, then| {
        when.method(GET).path("/athlete/i1");
        then.status(200).json_body(json!({"id": "i1", "name": "x"}));
    });
    let svc = SyncService::new();
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    let transport = transport_to(server.base_url());
    assert!(svc.try_begin());
    svc.clear_credentials();

    crate::runtime::block_on(perform_sync(
        &svc,
        crate::persistence::engine_install(),
        transport,
        "i1".into(),
        false,
    ));

    hit.assert_calls(0);
    assert_eq!(svc.snapshot().state, SyncState::Idle);
}

#[test]
fn a_sync_stops_when_another_athlete_signs_in_under_it() {
    // `perform_sync` reads the library for its curve sweep, so these
    // drive global engine state even with a local service.
    let _serial = crate::test_globals::serial_global_state();
    let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
    let server = MockServer::start();
    let hit = server.mock(|when, then| {
        when.method(GET).path("/athlete/i1");
        then.status(200).json_body(json!({"id": "i1", "name": "x"}));
    });
    let svc = SyncService::new();
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    let transport = transport_to(server.base_url());
    assert!(svc.try_begin());
    svc.set_credentials(AuthKind::ApiKey, "other".into(), "i2".into());

    crate::runtime::block_on(perform_sync(
        &svc,
        crate::persistence::engine_install(),
        transport,
        "i1".into(),
        false,
    ));

    hit.assert_calls(0);
    assert_eq!(svc.snapshot().state, SyncState::Idle);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_sync_for_the_athlete_who_is_still_signed_in_runs() {
    // `perform_sync` reads the library for its curve sweep, so these
    // drive global engine state even with a local service.
    let _serial = crate::test_globals::serial_global_state();
    let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
    let server = MockServer::start();
    mock_profile_slice(&server, 200);
    let svc = SyncService::new();
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    let transport = transport_to(server.base_url());
    assert!(svc.try_begin());

    crate::runtime::block_on(perform_sync(
        &svc,
        crate::persistence::engine_install(),
        transport,
        "i1".into(),
        false,
    ));

    let s = svc.snapshot();
    assert_eq!(s.state, SyncState::Idle);
    assert!(s.completed > 0, "the run walked no steps");
}

/// Signing out has to stop the dispatch as well as fail the check, so a
/// step already in flight is not followed by another one.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn clearing_the_credential_cancels_a_running_sync() {
    let svc = SyncService::new();
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(svc.try_begin());
    assert!(!svc.is_cancelled());

    svc.clear_credentials();

    assert!(svc.is_cancelled());
}

/// The check is on the athlete, not on whether any credential exists, so a
/// service that never had one does not read as still authorised.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_service_with_no_credential_authorises_nobody() {
    let svc = SyncService::new();
    assert!(!svc.still_signed_in("i1"));
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(svc.still_signed_in("i1"));
    assert!(!svc.still_signed_in("i2"));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn one_failing_endpoint_does_not_cost_the_others() {
    // `perform_sync` reads the library for its curve sweep, so these
    // drive global engine state even with a local service.
    let _serial = crate::test_globals::serial_global_state();
    let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
    // Steps are independent, so a broken wellness response must not stop
    // the athlete profile and the activities from landing.
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1");
        then.status(200)
            .json_body(json!({"id": "i1", "name": "x", "sportSettings": []}));
    });
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1/wellness");
        then.status(500);
    });
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1/events");
        then.status(200).json_body(json!([]));
    });
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1/activities");
        then.status(200).json_body(json!([]));
    });

    let svc = SyncService::new();
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(svc.try_begin());
    crate::runtime::block_on(perform_sync(
        &svc,
        crate::persistence::engine_install(),
        transport_to(server.base_url()),
        "i1".into(),
        false,
    ));
    let s = svc.snapshot();
    assert_eq!(s.state, SyncState::Idle);
    assert_eq!(s.completed, SYNC_STEPS - 1);
    assert!(s.last_error.is_some());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn cancel_before_run_skips_work() {
    // `perform_sync` reads the library for its curve sweep, so these
    // drive global engine state even with a local service.
    let _serial = crate::test_globals::serial_global_state();
    let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
    let svc = SyncService::new();
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(svc.try_begin());
    svc.request_cancel();
    assert!(svc.is_cancelled());
    assert_eq!(svc.snapshot().state, SyncState::Paused);
    // A mock that would panic the assertion if hit is unnecessary: a cancelled
    // job finishes without dispatching. Point at an unroutable base; the job
    // must not touch it.
    crate::runtime::block_on(perform_sync(
        &svc,
        crate::persistence::engine_install(),
        transport_to("http://127.0.0.1:1".into()),
        "i1".into(),
        false,
    ));
    assert_eq!(svc.snapshot().state, SyncState::Idle);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn set_and_clear_credentials_round_trip() {
    let svc = SyncService::new();
    svc.set_credentials(AuthKind::OAuth, "tok".into(), "i9".into());
    assert!(svc.build_session().is_ok());
    svc.clear_credentials();
    assert!(svc.build_session().is_err());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn default_activity_sync_covers_ninety_days() {
    let _serial = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("default_activity_window.db");
    // The slider's own default is 90 days, so the sync that runs without
    // it must ask for the same window, not a year.
    let server = MockServer::start();
    let today = chrono::Local::now().date_naive();
    let oldest = (today - chrono::Duration::days(90)).to_string();
    let mock = server.mock(|when, then| {
        when.method(GET)
            .path("/athlete/i1/activities")
            .query_param("oldest", oldest.as_str())
            .query_param("newest", today.to_string());
        then.status(200).json_body(json!([]));
    });

    let install = crate::persistence::engine_install();
    let transport = transport_to(server.base_url());
    crate::runtime::block_on(async {
        let windows = owed_activity_windows("i1", true).await.windows;
        sync_activity_windows(
            install,
            &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
            &windows,
            LIBRARY_HISTORY,
            &|| false,
        )
        .await
    })
    .expect("default sync");
    mock.assert();
}

/// Scenario: nothing announced wellness, so the three screens that read it
/// were woken by the `activities` channel instead. That channel fires per
/// synced page, measured five times in the first 4.5 s of a launch, and
/// wellness is written once, so each of them re-read and re-parsed its whole
/// window four times for nothing. A `1y` range is 365 bodies.
///
/// Expected behaviour: one announcement, after the write, naming wellness.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_wellness_sync_announces_itself_once() {
    let _guard = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::seeded_global_engine();
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1/wellness");
        then.status(200)
            .json_body(json!([{"id": "2026-03-01", "ctl": 50.0, "atl": 40.0}]));
    });
    let recorder = crate::observer::recorder::Recorder::new();
    crate::observer::set_observer(Some(recorder.clone()));

    crate::runtime::block_on(sync_wellness(
        crate::persistence::engine_install(),
        &crate::net::intervals::IntervalsSession::new(transport_to(server.base_url()), "i1"),
        chrono::Local::now().date_naive() - chrono::Duration::days(WELLNESS_REFRESH_DAYS),
        None,
    ))
    .expect("wellness sync");

    crate::observer::flush();
    crate::observer::set_observer(None);
    assert_eq!(
        recorder
            .events()
            .iter()
            .filter(|e| e.starts_with("body_stored:wellness"))
            .count(),
        1,
        "one announcement per sync, the events were: {:?}",
        recorder.events()
    );
}

/// A page the server answered with nothing stored nothing, so there is
/// nothing to wake a reader for. An announcement on an empty page would
/// re-read every range for no change, which is the cost being removed.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_empty_wellness_page_announces_nothing() {
    let _guard = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::seeded_global_engine();
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1/wellness");
        then.status(200).json_body(json!([]));
    });
    let recorder = crate::observer::recorder::Recorder::new();
    crate::observer::set_observer(Some(recorder.clone()));

    crate::runtime::block_on(sync_wellness(
        crate::persistence::engine_install(),
        &crate::net::intervals::IntervalsSession::new(transport_to(server.base_url()), "i1"),
        chrono::Local::now().date_naive() - chrono::Duration::days(WELLNESS_REFRESH_DAYS),
        None,
    ))
    .expect("wellness sync");

    crate::observer::flush();
    crate::observer::set_observer(None);
    assert!(
        !recorder
            .events()
            .iter()
            .any(|e| e.starts_with("body_stored:wellness")),
        "the events were: {:?}",
        recorder.events()
    );
}

/// Scenario: the recorded run covers the year, and a day inside it has no
/// stored row because upstream was empty for it when answered.
///
/// Expected behaviour: an unforced sync asks the fortnight, a forced one
/// asks from the first unstored day and records the run again.
#[test]
fn force_ignores_the_answered_wellness_run() {
    let today = chrono::NaiveDate::from_ymd_opt(2026, 6, 30).unwrap();
    let year = today - chrono::Duration::days(WELLNESS_DAYS);
    let stored: BTreeSet<_> = year
        .iter_days()
        .skip(1)
        .take_while(|day| *day <= today)
        .collect();
    let answered = Some(AnsweredDays {
        from: year,
        through: today,
    });

    let (quiet, _, _) = wellness_request(&stored, answered, None, None, today, false);
    assert_eq!(quiet, today - chrono::Duration::days(WELLNESS_REFRESH_DAYS));

    let (forced, _, run) = wellness_request(&stored, answered, None, None, today, true);
    assert_eq!(forced, year);
    assert_eq!(
        run,
        AnsweredDays {
            from: year,
            through: today
        }
    );

    let gap = year + chrono::Duration::days(40);
    let mut holed: BTreeSet<_> = stored.iter().copied().filter(|d| *d != gap).collect();
    holed.insert(year);
    let (forced, _, _) = wellness_request(&holed, answered, None, None, today, true);
    assert_eq!(forced, gap);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn default_wellness_sync_still_covers_a_year() {
    let _serial = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("default_wellness_window.db");
    // Narrowing activities must not narrow wellness: the fitness plots
    // read a year and refetching on every range change is what the
    // wider window exists to avoid. With nothing stored, the year is
    // what the default sync asks.
    let server = MockServer::start();
    let today = chrono::Local::now().date_naive();
    let oldest = (today - chrono::Duration::days(365)).to_string();
    let mock = server.mock(|when, then| {
        when.method(GET)
            .path("/athlete/i1/wellness")
            .query_param("oldest", oldest.as_str())
            .query_param("newest", today.to_string());
        then.status(200).json_body(json!([]));
    });

    crate::runtime::block_on(sync_wellness(
        crate::persistence::engine_install(),
        &crate::net::intervals::IntervalsSession::new(transport_to(server.base_url()), "i1"),
        wellness_oldest(&BTreeSet::new(), None, None, today),
        None,
    ))
    .expect("wellness sync");
    mock.assert();
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_window_older_than_the_default_still_reaches_the_api() {
    let _serial = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("older_activity_window.db");
    // The 90-day default only sets where the sync starts. Everything
    // older arrives through the expansion path, so narrowing the default
    // must not be able to read as losing history.
    let server = MockServer::start();
    let mock = server.mock(|when, then| {
        when.method(GET)
            .path("/athlete/i1/activities")
            .query_param("oldest", "2019-01-01")
            .query_param("newest", "2019-12-31");
        then.status(200).json_body(json!([]));
    });

    crate::runtime::block_on(sync_activity_window(
        crate::persistence::engine_install(),
        &crate::net::intervals::IntervalsSession::new(transport_to(server.base_url()), "i1"),
        "2019-01-01",
        "2019-12-31",
        None,
        &|| false,
    ))
    .expect("expansion window");
    mock.assert();
}

/// The fitness plot marks an eFTP change, which intervals.icu reports per
/// activity as the accepted rolling value and its delta. The estimate
/// alone cannot stand in: two rides on one day report 168 and 93 W
/// against a rolling 155.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_window_sync_asks_for_the_rolling_eftp_pair() {
    let _serial = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("rolling_eftp_window.db");
    let server = MockServer::start();
    let mock = server.mock(|when, then| {
        when.method(GET)
            .path("/athlete/i1/activities")
            .is_true(|req| {
                let fields = req
                    .query_params()
                    .into_iter()
                    .find(|(k, _)| k == "fields")
                    .map(|(_, v)| v.split(',').map(str::to_string).collect::<Vec<_>>())
                    .unwrap_or_default();
                fields.iter().any(|f| f == "icu_rolling_ftp")
                    && fields.iter().any(|f| f == "icu_rolling_ftp_delta")
                    && fields.iter().any(|f| f == "icu_pm_ftp_watts")
            });
        then.status(200).json_body(json!([]));
    });

    crate::runtime::block_on(sync_activity_window(
        crate::persistence::engine_install(),
        &crate::net::intervals::IntervalsSession::new(transport_to(server.base_url()), "i1"),
        "2026-01-01",
        "2026-01-31",
        None,
        &|| false,
    ))
    .expect("window");
    mock.assert();
}

#[test]
fn activity_window_sync_stores_bodies_and_metrics() {
    // The window writes what it fetched, so it needs a library to write
    // into: without one the step now fails the run rather than reporting
    // a success that stored nothing.
    let _guard = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("window-sync.db");
    let server = MockServer::start();
    let mock = server.mock(|when, then| {
        when.method(GET)
            .path("/athlete/i1/activities")
            .query_param("oldest", "2025-01-01")
            .query_param("newest", "2025-01-31");
        then.status(200).json_body(json!([
            {"id": "a1", "type": "Ride", "name": "Loop",
             "start_date_local": "2025-01-15T08:30:00", "distance": 28400.0}
        ]));
    });

    crate::runtime::block_on(sync_activity_window(
        crate::persistence::engine_install(),
        &crate::net::intervals::IntervalsSession::new(transport_to(server.base_url()), "i1"),
        "2025-01-01",
        "2025-01-31",
        None,
        &|| false,
    ))
    .expect("window sync");
    mock.assert();
}

/// Scenario: the reconcile that matches a server record against the row
/// the device already minted for it reads the `activities` table. A failed
/// read used to answer with an empty map, which reads as "nothing claims
/// this id" and stores the same ride again under the server's key.
///
/// Expected behaviour: the page is not written at all, and the step fails
/// so the next sync fetches it again.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_window_whose_id_reconcile_fails_stores_nothing() {
    let _guard = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("reconcile-fail.db");
    crate::persistence::with_persistent_engine(|engine| {
        engine
            .db
            .execute_batch("DROP TABLE activities")
            .expect("drop");
    });
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1/activities");
        then.status(200).json_body(json!([
            {"id": "a1", "type": "Ride", "name": "Loop",
             "start_date_local": "2025-01-15T08:30:00", "distance": 28400.0}
        ]));
    });

    let outcome = crate::runtime::block_on(sync_activity_window(
        crate::persistence::engine_install(),
        &crate::net::intervals::IntervalsSession::new(transport_to(server.base_url()), "i1"),
        "2025-01-01",
        "2025-01-31",
        None,
        &|| false,
    ));

    assert!(
        outcome.is_err(),
        "a reconcile it never got is not a success"
    );
    let stored = crate::runtime::block_on(crate::persistence::with_persistent_engine_blocking(
        |engine| engine.get_activity_body("a1"),
    ))
    .flatten();
    assert!(
        stored.is_none(),
        "the page was written without its reconcile"
    );
}

/// Scenario: the activities that moved the accepted eFTP were found in
/// TypeScript, by reading `icu_rolling_ftp_delta` off every parsed body in
/// the window on every render of the fitness plot.
///
/// Expected behaviour: the window stores the marker as it stores the
/// metrics, and an activity that only produced an estimate is not one.
#[test]
fn a_window_stores_the_activities_that_moved_the_eftp() {
    let _guard = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("eftp-markers.db");
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1/activities");
        then.status(200).json_body(json!([
            {"id": "moved", "type": "Ride", "name": "Hill repeats",
             "start_date_local": "2025-01-15T08:30:00", "distance": 28400.0,
             "icu_rolling_ftp": 367.0, "icu_rolling_ftp_delta": 20.0},
            {"id": "run", "type": "Run", "name": "Track repeats",
             "start_date_local": "2025-01-15T09:30:00",
             "icu_rolling_ftp": 400.0, "icu_rolling_ftp_delta": 20.0},
            {"id": "row", "type": "Rowing", "name": "Lake intervals",
             "start_date_local": "2025-01-15T10:30:00",
             "icu_rolling_ftp": 300.0, "icu_rolling_ftp_delta": 10.0},
            {"id": "steady", "type": "Ride", "name": "Commute",
             "start_date_local": "2025-01-16T08:30:00", "distance": 9000.0,
             "icu_rolling_ftp": 367.0, "icu_rolling_ftp_delta": 0.0},
            {"id": "silent", "type": "Ride", "name": "Recovery",
             "start_date_local": "2025-01-17T08:30:00", "distance": 9000.0},
            {"id": "half", "type": "Ride", "name": "Half a pair",
             "start_date_local": "2025-01-18T08:30:00", "icu_rolling_ftp_delta": 5.0},
            {"id": "undated", "type": "Ride", "name": "No start time",
             "icu_rolling_ftp": 367.0, "icu_rolling_ftp_delta": 9.0}
        ]));
    });

    crate::runtime::block_on(sync_activity_window(
        crate::persistence::engine_install(),
        &crate::net::intervals::IntervalsSession::new(transport_to(server.base_url()), "i1"),
        "2025-01-01",
        "2025-01-31",
        None,
        &|| false,
    ))
    .expect("window");

    crate::runtime::block_on(crate::persistence::with_persistent_engine_blocking(
        |engine| engine.set_eftp_change("run", 1_736_931_400, 400.0, 20.0, "Track repeats"),
    ))
    .expect("engine")
    .expect("old marker");

    let markers = crate::runtime::block_on(crate::persistence::with_persistent_engine_blocking(
        |engine| engine.eftp_changes(),
    ))
    .unwrap_or_default();

    assert_eq!(
        markers
            .iter()
            .map(|m| m.activity_id.as_str())
            .collect::<Vec<_>>(),
        vec!["moved"],
        "only a non-zero delta on a dated activity with a rolling value is a change"
    );
    assert_eq!(markers[0].eftp, 367.0);
    assert_eq!(markers[0].delta, 20.0);
    assert_eq!(markers[0].activity_name, "Hill repeats");
}

/// Scenario: launch twice and scroll the feed to the same page. The first
/// launch's process-local `Set` is gone, so the window is asked for again
/// and a 30-day range already complete in SQLite is downloaded a second
/// time.
///
/// Expected behaviour: a stored window marks the census rows it wrote at
/// the version it fetched, and the engine then answers that the window owes
/// nothing. The mark is the server's id, because the row it is stored under
/// may be a local key for an activity this device uploaded.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_stored_window_marks_what_it_fetched_so_the_next_ask_owes_nothing() {
    let _guard = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("window-coverage.db");
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1/activities");
        then.status(200).json_body(json!([
            {"id": "w1", "type": "Ride", "name": "Loop",
             "start_date_local": "2025-01-15T08:30:00", "distance": 9000.0},
            {"id": "w2", "type": "Ride", "name": "Commute",
             "start_date_local": "2025-01-16T08:30:00", "distance": 9000.0}
        ]));
    });
    let census = vec![
        crate::net::types::ActivityCensusEntry {
            id: "w1".into(),
            start_date_local: Some("2025-01-15T08:30:00".into()),
            created: Some("2025-01-15T08:00:00Z".into()),
            icu_sync_date: Some("2025-01-15T09:00:00Z".into()),
            has_latlng: false,
            has_series: false,
        },
        crate::net::types::ActivityCensusEntry {
            id: "w2".into(),
            start_date_local: Some("2025-01-16T08:30:00".into()),
            created: Some("2025-01-16T08:00:00Z".into()),
            icu_sync_date: Some("2025-01-16T09:00:00Z".into()),
            has_latlng: false,
            has_series: false,
        },
    ];
    crate::persistence::with_persistent_engine(move |engine| {
        engine
            .record_activity_census("i1", &census)
            .expect("census");
    })
    .expect("engine");

    // Before the window runs the census names two activities the device
    // does not hold, so the window owes the download.
    assert!(
        !crate::persistence::with_persistent_engine(|engine| {
            engine.window_is_covered("i1", "2025-01-01", "2025-01-31")
        })
        .expect("engine"),
        "a window whose activities are not stored owes the download"
    );

    crate::runtime::block_on(sync_activity_window(
        crate::persistence::engine_install(),
        &crate::net::intervals::IntervalsSession::new(transport_to(server.base_url()), "i1"),
        "2025-01-01",
        "2025-01-31",
        None,
        &|| false,
    ))
    .expect("window");

    assert!(
        crate::persistence::with_persistent_engine(|engine| {
            engine.window_is_covered("i1", "2025-01-01", "2025-01-31")
        })
        .expect("engine"),
        "the window that just stored both activities owes nothing"
    );
    // A neighbouring window is untouched: coverage is per date, not a flag
    // saying a sync has run.
    assert!(
        !crate::persistence::with_persistent_engine(|engine| {
            engine.window_is_covered("i2", "2025-01-01", "2025-01-31")
        })
        .expect("engine"),
        "another athlete's coverage is not this one's"
    );
}

/// Scenario: the launch sync asked for a fixed year on every run, whatever
/// was already in SQLite, and the census that could have said otherwise was
/// pulled a step later and thrown away.
///
/// Expected behaviour: the window step asks the census what is still owed
/// and fetches only that. An unchanged library asks for nothing, one new
/// ride is a one-day window, and a census that cannot answer leaves the
/// fixed window running.
mod owed_windows_from_the_census {
    use super::*;

    fn day(offset: i64) -> String {
        (chrono::Local::now().date_naive() - chrono::Duration::days(offset)).to_string()
    }

    fn entry(id: &str, date: &str) -> crate::net::types::ActivityCensusEntry {
        crate::net::types::ActivityCensusEntry {
            id: id.into(),
            start_date_local: Some(format!("{date}T08:30:00")),
            created: Some(format!("{date}T08:00:00Z")),
            icu_sync_date: Some(format!("{date}T09:00:00Z")),
            has_latlng: false,
            has_series: false,
        }
    }

    /// The activity pull the way `perform_sync` runs it: the plan read
    /// from the census, then every window in it.
    fn sync_owed(server: &MockServer) -> Result<(), NetError> {
        let install = crate::persistence::engine_install();
        let transport = transport_to(server.base_url());
        crate::runtime::block_on(async {
            let windows = owed_activity_windows("i1", true).await.windows;
            sync_activity_windows(
                install,
                &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                &windows,
                LIBRARY_HISTORY,
                &|| false,
            )
            .await
        })
    }

    fn record(census: Vec<crate::net::types::ActivityCensusEntry>) {
        crate::persistence::with_persistent_engine(move |engine| {
            engine
                .record_activity_census("i1", &census)
                .expect("census");
        })
        .expect("engine");
    }

    /// Store one activity the way a window sync does, so the census row for
    /// it is marked fetched and its body is on disk.
    fn store(server: &MockServer, id: &str, date: &str) {
        let mut mock = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/activities")
                .query_param("oldest", date.to_string())
                .query_param("newest", date.to_string());
            then.status(200).json_body(json!([
                {"id": id, "type": "Ride", "name": "Loop",
                 "start_date_local": format!("{date}T08:30:00"), "distance": 9000.0}
            ]));
        });
        crate::runtime::block_on(sync_activity_window(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport_to(server.base_url()), "i1"),
            date,
            date,
            None,
            &|| false,
        ))
        .expect("the seeding window");
        mock.delete();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_library_the_census_agrees_with_asks_for_nothing() {
        let _guard = crate::test_globals::serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("owed-none.db");
        let server = MockServer::start();
        let date = day(3);
        record(vec![entry("a1", &date)]);
        store(&server, "a1", &date);

        let any = server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/activities");
            then.status(200).json_body(json!([]));
        });

        sync_owed(&server).expect("the step");

        any.assert_calls(0);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_activity_the_device_does_not_hold_is_asked_for_by_its_own_day() {
        let _guard = crate::test_globals::serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("owed-one.db");
        let server = MockServer::start();
        let held = day(9);
        let owed = day(4);
        record(vec![entry("a1", &held), entry("a2", &owed)]);
        store(&server, "a1", &held);

        let one_day = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/activities")
                .query_param("oldest", owed.clone())
                .query_param("newest", owed.clone());
            then.status(200).json_body(json!([
                {"id": "a2", "type": "Ride", "name": "Loop",
                 "start_date_local": format!("{owed}T08:30:00"), "distance": 9000.0}
            ]));
        });
        let anything_else = server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/activities");
            then.status(200).json_body(json!([]));
        });

        sync_owed(&server).expect("the step");

        one_day.assert_calls(1);
        anything_else.assert_calls(0);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_version_that_moved_upstream_is_asked_for_again() {
        let _guard = crate::test_globals::serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("owed-moved.db");
        let server = MockServer::start();
        let date = day(6);
        record(vec![entry("a1", &date)]);
        store(&server, "a1", &date);

        // The same activity, edited upstream: a later `icu_sync_date`
        // against the one the device came away with.
        let mut moved = entry("a1", &date);
        moved.icu_sync_date = Some(format!("{date}T18:00:00Z"));
        record(vec![moved]);

        let again = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/activities")
                .query_param("oldest", date.clone())
                .query_param("newest", date.clone());
            then.status(200).json_body(json!([]));
        });

        sync_owed(&server).expect("the step");

        again.assert_calls(1);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_census_that_cannot_answer_leaves_the_fixed_window_running() {
        let _guard = crate::test_globals::serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("owed-no-census.db");
        let server = MockServer::start();

        let whole = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/activities")
                .query_param("oldest", day(ACTIVITY_DAYS))
                .query_param("newest", day(0));
            then.status(200).json_body(json!([]));
        });

        sync_owed(&server).expect("the step");

        whole.assert_calls(1);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn consecutive_days_are_one_window_and_a_gap_starts_another() {
        let windows = owed_windows(&[
            "2025-03-01".to_string(),
            "2025-03-02".to_string(),
            "2025-03-03".to_string(),
            "2025-03-09".to_string(),
        ]);

        assert_eq!(
            windows,
            vec![
                ("2025-03-09".to_string(), "2025-03-09".to_string()),
                ("2025-03-01".to_string(), "2025-03-03".to_string()),
            ]
        );
    }

    /// Scenario: a fresh install owes a run two months back and a run from
    /// yesterday. Expected behaviour: the recent run is asked for first,
    /// because the feed reads newest first and that is the end of the
    /// library the athlete watches fill.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_newest_run_is_asked_for_first() {
        let windows = owed_windows(&[
            "2025-03-01".to_string(),
            "2025-03-02".to_string(),
            "2025-05-09".to_string(),
        ]);

        assert_eq!(
            windows,
            vec![
                ("2025-05-09".to_string(), "2025-05-09".to_string()),
                ("2025-03-01".to_string(), "2025-03-02".to_string()),
            ]
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn nothing_owed_is_no_window_at_all() {
        assert!(owed_windows(&[]).is_empty());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_month_boundary_is_still_one_run() {
        let windows = owed_windows(&["2025-01-31".to_string(), "2025-02-01".to_string()]);

        assert_eq!(
            windows,
            vec![("2025-01-31".to_string(), "2025-02-01".to_string())]
        );
    }

    /// A library holed through the year would be one request per hole, and
    /// the windows that replace them are capped rather than unbounded. The
    /// head comes first so the feed has cards before the rest lands.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_library_holed_everywhere_collapses_to_a_head_and_a_remainder() {
        let scattered: Vec<String> = (0..MAX_OWED_WINDOWS + 1)
            .map(|i| {
                (chrono::NaiveDate::from_ymd_opt(2025, 1, 1).expect("date")
                    + chrono::Duration::days(i as i64 * 3))
                .to_string()
            })
            .collect();

        let windows = owed_windows(&scattered);

        assert_eq!(windows.len(), 2, "a head and the rest, not one span");
        let newest = scattered.last().expect("scattered");
        let head_start = &scattered[scattered.len() - HEAD_OWED_DAYS];
        assert_eq!(windows[0], (head_start.clone(), newest.clone()));
        assert_eq!(windows[1], (scattered[0].clone(), head_start.clone()));
    }

    /// The head is the newest owed days, whatever the calendar span they
    /// happen to cover: an athlete who rides daily gets ten days of it and
    /// one who rides monthly gets most of a year, and both get cards.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_head_is_counted_in_owed_days_and_not_in_calendar_days() {
        let sparse: Vec<String> = (0..MAX_OWED_WINDOWS + 1)
            .map(|i| {
                (chrono::NaiveDate::from_ymd_opt(2025, 1, 1).expect("date")
                    + chrono::Duration::days(i as i64 * 30))
                .to_string()
            })
            .collect();

        let windows = owed_windows(&sparse);

        let head = &windows[0];
        let start = chrono::NaiveDate::parse_from_str(&head.0, "%Y-%m-%d").expect("start");
        let end = chrono::NaiveDate::parse_from_str(&head.1, "%Y-%m-%d").expect("end");
        assert_eq!((end - start).num_days(), 30 * (HEAD_OWED_DAYS as i64 - 1));
    }

    /// A library with fewer owed runs than the cap is already answered one
    /// run at a time, newest first, so it needs no head of its own.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_library_under_the_cap_is_left_run_by_run() {
        let few: Vec<String> = (0..5)
            .map(|i| {
                (chrono::NaiveDate::from_ymd_opt(2025, 1, 1).expect("date")
                    + chrono::Duration::days(i as i64 * 3))
                .to_string()
            })
            .collect();

        let windows = owed_windows(&few);

        assert_eq!(windows.len(), 5);
        assert_eq!(windows[0], (few[4].clone(), few[4].clone()));
    }

    /// The smallest library that collapses still splits, because the head
    /// is smaller than the cap. The compile-time assertion beside the
    /// constants is what holds that; this is the behaviour it buys.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_smallest_collapsing_library_still_gets_a_head() {
        let just_over: Vec<String> = (0..MAX_OWED_WINDOWS + 1)
            .map(|i| {
                (chrono::NaiveDate::from_ymd_opt(2025, 1, 1).expect("date")
                    + chrono::Duration::days(i as i64 * 3))
                .to_string()
            })
            .collect();

        let windows = owed_windows(&just_over);

        assert_eq!(windows.len(), 2);
        assert_ne!(windows[0].0, windows[1].0, "the head is not the remainder");
    }
}

/// Expected behaviour: a cancel that lands before the job runs stops the
/// request, not just the write. The state machine is already `Paused` by
/// then, so a request that still goes out spends the athlete's data on a
/// sync they stopped.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_window_cancelled_before_it_starts_never_asks_the_api() {
    let _serial = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("cancelled_before_window.db");
    let server = MockServer::start();
    let mock = server.mock(|when, then| {
        when.method(GET).path("/athlete/i1/activities");
        then.status(200)
            .json_body(json!([{"id": "a1", "type": "Ride", "name": "Loop",
                               "start_date_local": "2025-01-15T08:30:00"}]));
    });

    let outcome = crate::runtime::block_on(sync_activity_window(
        crate::persistence::engine_install(),
        &crate::net::intervals::IntervalsSession::new(transport_to(server.base_url()), "i1"),
        "2025-01-01",
        "2025-01-31",
        None,
        &|| true,
    ))
    .expect("a cancelled window is not an error");

    assert_eq!(outcome, WindowOutcome::Abandoned);
    mock.assert_calls(0);
}

/// Expected behaviour: the cancel is soft, so the request in flight is
/// allowed to finish, but what it carried is not written. Writing it is
/// what let the library keep filling after the UI said cancelled.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_window_cancelled_in_flight_stores_nothing_it_fetched() {
    let _serial = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("cancelled_in_flight_window.db");
    let server = MockServer::start();
    let mock = server.mock(|when, then| {
        when.method(GET).path("/athlete/i1/activities");
        then.status(200)
            .json_body(json!([{"id": "a1", "type": "Ride", "name": "Loop",
                               "start_date_local": "2025-01-15T08:30:00",
                               "distance": 28400.0}]));
    });

    // False at the gate before the request, true at the gate before the
    // write: the cancel arrived while the page was in flight.
    let checks = std::sync::atomic::AtomicU32::new(0);
    let cancelled = || checks.fetch_add(1, std::sync::atomic::Ordering::Relaxed) > 0;

    let outcome = crate::runtime::block_on(sync_activity_window(
        crate::persistence::engine_install(),
        &crate::net::intervals::IntervalsSession::new(transport_to(server.base_url()), "i1"),
        "2025-01-01",
        "2025-01-31",
        None,
        &cancelled,
    ))
    .expect("a cancelled window is not an error");

    assert_eq!(outcome, WindowOutcome::Abandoned);
    mock.assert_calls(1);
    assert!(
        checks.load(std::sync::atomic::Ordering::Relaxed) >= 2,
        "the write ran without asking whether the job was still wanted"
    );
}

/// Expected behaviour: a cancelled job settles unsuccessfully, so the
/// status does not claim the window landed while the state machine was
/// moved to `Paused` by the cancel.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_cancelled_window_job_does_not_settle_as_a_success() {
    let _serial = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("cancelled_job_window.db");
    let svc = SyncService::new();
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(svc.try_begin());
    svc.request_cancel();

    // An unroutable base stands in for a mock that would fail the test if
    // it were hit: a cancelled job must not dispatch at all.
    crate::runtime::block_on(perform_window_sync(
        &svc,
        crate::persistence::engine_install(),
        transport_to("http://127.0.0.1:1".into()),
        "i1".into(),
        "2025-01-01",
        "2025-01-31",
    ));

    let s = svc.snapshot();
    assert_eq!(s.state, SyncState::Idle);
    assert_eq!(s.completed, 0, "a cancelled job completed a step");
    assert!(s.last_error.is_none(), "a cancel is not a failure");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn activity_without_a_start_time_is_skipped() {
    // A row with no start time cannot be windowed or ordered, and a
    // fabricated timestamp would sort it into the wrong week.
    let _guard = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("window-no-start.db");
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1/activities");
        then.status(200)
            .json_body(json!([{"id": "a1", "type": "Ride"}]));
    });

    crate::runtime::block_on(sync_activity_window(
        crate::persistence::engine_install(),
        &crate::net::intervals::IntervalsSession::new(transport_to(server.base_url()), "i1"),
        "2025-01-01",
        "2025-01-31",
        None,
        &|| false,
    ))
    .expect("window sync tolerates the gap");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn start_date_parsing_handles_the_intervals_shapes() {
    assert_eq!(
        start_date_to_timestamp(Some("2025-01-15T08:30:00")),
        Some(1_736_929_800)
    );
    // Fractional seconds are trimmed rather than failing the row.
    assert_eq!(
        start_date_to_timestamp(Some("2025-01-15T08:30:00.000")),
        start_date_to_timestamp(Some("2025-01-15T08:30:00"))
    );
    assert_eq!(start_date_to_timestamp(None), None);
    assert_eq!(start_date_to_timestamp(Some("not a date")), None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn auth_header_matches_the_held_scheme() {
    let svc = SyncService::new();
    assert!(svc.auth_header().is_none());
    assert!(svc.athlete_id().is_none());

    svc.set_credentials(AuthKind::OAuth, "tok".into(), "i9".into());
    assert_eq!(svc.auth_header().as_deref(), Some("Bearer tok"));
    assert_eq!(svc.athlete_id().as_deref(), Some("i9"));

    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i9".into());
    assert_eq!(
        svc.auth_header(),
        Some(governor::format_auth_header(AuthMethod::ApiKey("secret")))
    );

    svc.clear_credentials();
    assert!(svc.auth_header().is_none());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn auth_kind_parsing() {
    assert_eq!(AuthKind::parse("oauth"), Some(AuthKind::OAuth));
    assert_eq!(AuthKind::parse("API_KEY"), Some(AuthKind::ApiKey));
    assert_eq!(AuthKind::parse("nonsense"), None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn auth_kind_names_the_scheme_its_secret_is_sent_under() {
    use governor::format_auth_header;
    assert_eq!(
        format_auth_header(AuthKind::OAuth.auth_method("tok-b")),
        "Bearer tok-b"
    );
    assert_eq!(
        format_auth_header(AuthKind::ApiKey.auth_method("key-b")),
        format_auth_header(AuthMethod::ApiKey("key-b"))
    );
    assert_eq!(
        format_auth_header(AuthKind::OAuth.auth_method("")),
        "Bearer "
    );
    assert_eq!(
        format_auth_header(AuthKind::ApiKey.auth_method("")),
        "Basic QVBJX0tFWTo="
    );
}

/// Scenario: a held credential reaches the network through the sync
/// service's transport, and a candidate one through the detached check
/// sign-in runs before anything is held.
///
/// Expected behaviour: both send the same `Authorization` bytes for the
/// same scheme and secret, and a mock that wants the other scheme refuses
/// either door.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn both_credential_doors_send_the_same_header() {
    let _serial = crate::test_globals::serial_global_state();
    let cases = [
        (
            AuthKind::OAuth,
            "oauth",
            "tok-a",
            "Bearer tok-a".to_string(),
        ),
        (
            AuthKind::ApiKey,
            "api_key",
            "key-a",
            governor::format_auth_header(AuthMethod::ApiKey("key-a")),
        ),
    ];
    assert_eq!(cases[1].3, "Basic QVBJX0tFWTprZXktYQ==");

    for (kind, word, secret, wanted) in &cases {
        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/me")
                .header("authorization", wanted.as_str());
            then.status(200).json_body(json!({"id": "i7"}));
        });

        let svc = SyncService::new();
        *svc.base_url.lock().unwrap() = server.base_url();
        svc.set_credentials(*kind, (*secret).into(), "i7".into());
        let (t, _) = svc.build_session().expect("a held credential").into_parts();
        let athlete =
            crate::runtime::block_on(endpoints::fetch_current_athlete(&t, Lane::Interactive))
                .expect("the held credential's header");
        assert_eq!(athlete.id, "i7");

        let _base = test_base_url(server.base_url());
        let outcome = crate::runtime::block_on(validate_credentials_detached(
            (*word).into(),
            (*secret).into(),
        ));
        assert_eq!(outcome.kind, FfiCallKind::Ok, "{word}: {}", outcome.message);
        assert_eq!(outcome.id.as_deref(), Some("i7"));
    }

    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET)
            .path("/athlete/me")
            .header("authorization", "Bearer key-a");
        then.status(200).json_body(json!({"id": "i7"}));
    });
    let svc = SyncService::new();
    *svc.base_url.lock().unwrap() = server.base_url();
    svc.set_credentials(AuthKind::ApiKey, "key-a".into(), "i7".into());
    let (t, _) = svc.build_session().expect("a held credential").into_parts();
    assert!(
        crate::runtime::block_on(endpoints::fetch_current_athlete(&t, Lane::Interactive)).is_err()
    );
    let _base = test_base_url(server.base_url());
    let outcome = crate::runtime::block_on(validate_credentials_detached(
        "api_key".into(),
        "key-a".into(),
    ));
    assert_ne!(outcome.kind, FfiCallKind::Ok);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn try_begin_is_exclusive_under_contention() {
    // Race many threads on one service. The running slot is the lock that
    // stops two concurrent syncs, so exactly one caller may claim it.
    use std::sync::atomic::{AtomicU32, Ordering};
    let svc = Arc::new(SyncService::new());
    let winners = Arc::new(AtomicU32::new(0));
    let handles: Vec<_> = (0..16)
        .map(|_| {
            let svc = svc.clone();
            let winners = winners.clone();
            std::thread::spawn(move || {
                if svc.try_begin() {
                    winners.fetch_add(1, Ordering::Relaxed);
                }
            })
        })
        .collect();
    for h in handles {
        h.join().unwrap();
    }
    assert_eq!(winners.load(Ordering::Relaxed), 1);
    assert_eq!(svc.snapshot().state, SyncState::Syncing);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn begin_after_cancel_clears_cancel_flag() {
    // A soft-cancel must not persist into the next sync, or every future run
    // would bail immediately at the is_cancelled() gate.
    let svc = SyncService::new();
    assert!(svc.try_begin());
    svc.request_cancel();
    svc.finish(SyncState::Idle, None, false);
    assert!(
        svc.is_cancelled(),
        "the flag survives until the next begin consumes it"
    );
    assert!(svc.try_begin());
    assert!(
        !svc.is_cancelled(),
        "a fresh begin clears the prior cancellation"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn write_failures_carry_the_status_the_caller_branches_on() {
    // These five mappings decide whether a recording is retried, parked or
    // sent back for a permission upgrade.
    let unauthorized = FfiCallOutcome::from_error(&NetError::Unauthorized);
    assert_eq!(unauthorized.kind, FfiCallKind::Unauthorized);
    assert_eq!(unauthorized.status, Some(401));

    let limited = FfiCallOutcome::from_error(&NetError::RateLimited);
    assert_eq!(limited.kind, FfiCallKind::RateLimited);
    assert_eq!(limited.status, Some(429));

    let forbidden = FfiCallOutcome::from_error(&NetError::Http {
        status: 403,
        body: r#"{"error":"No permission"}"#.to_string(),
    });
    assert_eq!(forbidden.kind, FfiCallKind::Http);
    assert_eq!(forbidden.status, Some(403));
    assert_eq!(forbidden.detail.as_deref(), Some("No permission"));

    let offline = FfiCallOutcome::from_error(&NetError::Transport("dns".to_string()));
    assert_eq!(offline.kind, FfiCallKind::Network);
    assert_eq!(offline.status, None);

    // A missing file is local, not a connectivity problem: queuing it for a
    // network retry would wait forever on a file that will not appear.
    let missing = FfiCallOutcome::from_error(&NetError::Io("no such file".to_string()));
    assert_eq!(missing.kind, FfiCallKind::Internal);
    assert_eq!(missing.status, None);
}

#[test]
fn a_deferral_names_the_time_its_refusal_lifts() {
    let until = chrono::Utc::now() + chrono::Duration::minutes(5);
    let deferred = FfiCallOutcome::from_error(&NetError::Deferred { until });
    assert_eq!(deferred.kind, FfiCallKind::RateLimited);
    assert_eq!(deferred.retry_at_ms, Some(until.timestamp_millis() as f64));
}

#[test]
fn a_429_the_retries_ran_out_on_takes_the_cooldown_time() {
    let cooldown_ends = chrono::Utc::now() + chrono::Duration::minutes(2);
    let limited = with_refusal_lift(
        FfiCallOutcome::from_error(&NetError::RateLimited),
        cooldown_ends,
    );
    assert_eq!(limited.kind, FfiCallKind::RateLimited);
    assert_eq!(
        limited.retry_at_ms,
        Some(cooldown_ends.timestamp_millis() as f64)
    );

    // A deferral already carries its own time, which the cooldown does not replace.
    let until = chrono::Utc::now() + chrono::Duration::minutes(5);
    let deferred = with_refusal_lift(
        FfiCallOutcome::from_error(&NetError::Deferred { until }),
        cooldown_ends,
    );
    assert_eq!(deferred.retry_at_ms, Some(until.timestamp_millis() as f64));

    // A failure that is not a refusal names no time.
    let offline = with_refusal_lift(
        FfiCallOutcome::from_error(&NetError::Transport("dns".to_string())),
        cooldown_ends,
    );
    assert_eq!(offline.retry_at_ms, None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_successful_write_reports_the_created_id() {
    let ok = FfiCallOutcome::ok(Some("i999".to_string()));
    assert_eq!(ok.kind, FfiCallKind::Ok);
    assert_eq!(ok.id.as_deref(), Some("i999"));
    assert!(ok.status.is_none());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn server_detail_prefers_the_message_the_server_wrote() {
    assert_eq!(
        server_detail(r#"{"message":"Bad request"}"#).as_deref(),
        Some("Bad request")
    );
    assert_eq!(
        server_detail(r#"{"error":"Invalid activity"}"#).as_deref(),
        Some("Invalid activity")
    );
    assert_eq!(
        server_detail("Internal error").as_deref(),
        Some("Internal error")
    );
    assert_eq!(server_detail("   ").as_deref(), None);
    // An error page is not a message worth showing.
    assert_eq!(server_detail(&"x".repeat(600)), None);
}

/// `FinishGuard` acts on the process-wide `SYNC_SERVICE`, so this test
/// holds the shared test lock.
#[test]
fn a_panicking_sync_task_releases_the_running_slot() {
    let _serial = crate::test_globals::serial_global_state();
    assert!(SYNC_SERVICE.try_begin());
    assert_eq!(SYNC_SERVICE.snapshot().state, SyncState::Syncing);

    let outcome = std::panic::catch_unwind(|| {
        let _guard = FinishGuard;
        panic!("perform_sync blew up");
    });
    assert!(outcome.is_err());

    let s = SYNC_SERVICE.snapshot();
    assert_eq!(
        s.state,
        SyncState::Idle,
        "a wedged slot never returns to idle"
    );
    assert_eq!(s.last_error.as_deref(), Some("sync task panicked"));
    assert!(
        SYNC_SERVICE.try_begin(),
        "every later sync for the session is refused without the guard"
    );
    SYNC_SERVICE.finish(SyncState::Idle, None, false);
}

/// Scenario: the sync's own step is refused and the confirmation agrees the
/// credential is dead. Nothing latches, so a `sync_now` arriving before the
/// sign-out lands starts a fresh run on the same dead credential.
///
/// Expected behaviour: a confirmed rejection parks the service however it
/// was found, and only a credential change releases it.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_confirmed_401_from_the_sync_itself_latches_the_park() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
    let server = MockServer::start();
    mock_profile_slice(&server, 401);
    let svc = SyncService::new();
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(svc.try_begin());
    crate::runtime::block_on(perform_sync(
        &svc,
        crate::persistence::engine_install(),
        transport_to(server.base_url()),
        "i1".into(),
        false,
    ));

    assert_eq!(svc.snapshot().state, SyncState::AuthExpired);
    assert!(
        !svc.try_begin(),
        "a rejected credential may not start another run"
    );
    svc.set_credentials(AuthKind::ApiKey, "fresh".into(), "i1".into());
    assert!(svc.try_begin(), "a new credential releases the park");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn auth_expired_recovers_on_next_begin() {
    // `perform_sync` reads the library for its curve sweep, so these
    // drive global engine state even with a local service.
    let _serial = crate::test_globals::serial_global_state();
    let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
    // After a 401 the service rests in authExpired and the park is latched.
    // Once TypeScript re-auths, the credential change releases it and
    // sync_now moves it back into syncing. The re-auth is what this test
    // was always describing; it used to be left implicit.
    let server = MockServer::start();
    mock_profile_slice(&server, 401);
    let svc = SyncService::new();
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(svc.try_begin());
    crate::runtime::block_on(perform_sync(
        &svc,
        crate::persistence::engine_install(),
        transport_to(server.base_url()),
        "i1".into(),
        false,
    ));
    assert_eq!(svc.snapshot().state, SyncState::AuthExpired);
    svc.set_credentials(AuthKind::ApiKey, "fresh".into(), "i1".into());
    assert!(svc.try_begin());
    assert_eq!(svc.snapshot().state, SyncState::Syncing);
}
