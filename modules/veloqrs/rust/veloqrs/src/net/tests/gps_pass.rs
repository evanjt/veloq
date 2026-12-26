//! Scenario: the GPS track pass downloads every track the census still owes.
//! It can fail because the connection dropped, and it can be asked for again
//! while one is already downloading, when the settle announces the rows the
//! head window brought.
//!
//! Expected behaviour: the engine keeps either pass owed and starts it itself,
//! the first on the online edge and the second once the running pass ends,
//! with no second ask from the caller.

use super::*;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};

/// The ranges a test service was asked to start, in order.
type Started = Arc<Mutex<Vec<PassRange>>>;

struct Harness {
    service: GpsPassService,
    started: Started,
    offline: Arc<AtomicBool>,
}

impl Harness {
    fn started(&self) -> Vec<PassRange> {
        self.started.lock().unwrap().clone()
    }
}

/// A service whose passes are recorded rather than downloaded, each answering
/// `answer` and holding the slot until the test finishes it.
fn harness(answer: FfiStartOutcome) -> Harness {
    let started: Started = Arc::new(Mutex::new(Vec::new()));
    let record = Arc::clone(&started);
    let offline = Arc::new(AtomicBool::new(false));
    let reads_offline = Arc::clone(&offline);
    // Each start is its own fetch run, numbered from one.
    let runs = AtomicU64::new(0);
    let service = GpsPassService::new(
        move |range: &PassRange| {
            record.lock().unwrap().push(range.clone());
            PassStart {
                outcome: answer,
                run: runs.fetch_add(1, Ordering::SeqCst) + 1,
                total: 1,
            }
        },
        move || reads_offline.load(Ordering::SeqCst),
    );
    Harness {
        service,
        started,
        offline,
    }
}

fn range(oldest: &str, newest: &str) -> PassRange {
    PassRange {
        oldest: oldest.into(),
        newest: newest.into(),
        head: Vec::new(),
    }
}

#[test]
fn a_pass_that_failed_on_the_network_starts_again_when_the_connection_returns() {
    let h = harness(FfiStartOutcome::Started);
    let asked = range("2024-01-01", "2024-03-31");

    assert_eq!(
        h.service.request(asked.clone()).outcome,
        FfiStartOutcome::Started
    );
    h.service.finish(PassEnd::NetworkLost);
    assert_eq!(
        h.started().len(),
        1,
        "a lost network does not retry at once"
    );

    h.service.reconnected();

    assert_eq!(h.started(), vec![asked.clone(), asked]);
}

#[test]
fn a_pass_asked_while_one_runs_starts_once_when_it_ends() {
    let h = harness(FfiStartOutcome::Started);
    h.service.request(range("2024-01-01", "2024-03-31"));

    let refused = h.service.request(range("2024-01-01", "2024-03-31"));
    let again = h.service.request(range("2023-06-01", "2024-02-01"));
    assert_eq!(refused.outcome, FfiStartOutcome::Busy);
    assert_eq!(again.outcome, FfiStartOutcome::Busy);
    assert_eq!(h.started().len(), 1, "nothing starts while the pass runs");

    h.service.finish(PassEnd::Settled);

    // Two asks are one owed pass, over the span both of them covered.
    assert_eq!(
        h.started(),
        vec![
            range("2024-01-01", "2024-03-31"),
            range("2023-06-01", "2024-03-31")
        ]
    );

    h.service.finish(PassEnd::Settled);
    assert_eq!(h.started().len(), 2, "the owed pass is paid once");
}

#[test]
fn a_pass_asked_offline_is_owed_to_the_connection() {
    let h = harness(FfiStartOutcome::Started);
    h.offline.store(true, Ordering::SeqCst);

    let asked = h.service.request(range("2024-01-01", "2024-03-31"));
    assert_eq!(asked.outcome, FfiStartOutcome::Offline);
    assert!(h.started().is_empty());

    h.offline.store(false, Ordering::SeqCst);
    h.service.reconnected();

    assert_eq!(h.started(), vec![range("2024-01-01", "2024-03-31")]);
}

#[test]
fn a_pass_that_does_not_start_frees_the_slot() {
    let h = harness(FfiStartOutcome::NotOwed);

    assert_eq!(
        h.service.request(range("2024-01-01", "2024-03-31")).outcome,
        FfiStartOutcome::NotOwed
    );
    assert_eq!(
        h.service.request(range("2024-01-01", "2024-03-31")).outcome,
        FfiStartOutcome::NotOwed,
        "a refusal holds nothing, so the next ask is answered rather than owed"
    );
    assert_eq!(h.started().len(), 2);
}

/// Scenario: the daily share stopped a pass, the phone slept past the reset and
/// the wake that lifts the hold never ran.
///
/// Expected behaviour: a hold whose time has passed is lifted by the next ask,
/// which starts over the held range joined with its own.
#[test]
fn a_hold_whose_time_has_passed_is_lifted_by_the_next_ask() {
    let (h, _wakes) = waking_harness();
    h.service.request(range("2024-01-01", "2024-03-31"));
    h.service.finish(PassEnd::HeldUntil(
        chrono::Utc::now() - chrono::Duration::minutes(1),
    ));
    assert_eq!(h.started().len(), 1, "finishing starts nothing");

    let asked = h.service.request(range("2024-04-01", "2024-04-30"));

    assert_eq!(asked.outcome, FfiStartOutcome::Started);
    assert_eq!(h.started().len(), 2);
    assert_eq!(h.started()[1], range("2024-01-01", "2024-04-30"));
}

/// A hold that has not yet passed still holds the ask.
#[test]
fn a_hold_still_in_the_future_keeps_holding_the_ask() {
    let (h, _wakes) = waking_harness();
    h.service.request(range("2024-01-01", "2024-03-31"));
    h.service.finish(PassEnd::HeldUntil(
        chrono::Utc::now() + chrono::Duration::hours(1),
    ));

    let asked = h.service.request(range("2024-04-01", "2024-04-30"));

    assert_eq!(asked.outcome, FfiStartOutcome::Held);
    assert_eq!(h.started().len(), 1);
}

/// The instants a test service was asked to wake at, in order.
type Wakes = Arc<Mutex<Vec<chrono::DateTime<chrono::Utc>>>>;

/// [`harness`] with its wake requests recorded.
fn waking_harness() -> (Harness, Wakes) {
    let wakes: Wakes = Arc::new(Mutex::new(Vec::new()));
    let record = Arc::clone(&wakes);
    let mut h = harness(FfiStartOutcome::Started);
    h.service = h
        .service
        .with_wake(move |at| record.lock().unwrap().push(at));
    (h, wakes)
}

/// Scenario: the connection dropped and returned while a pass downloaded, so
/// the online edge came before the pass ended and nothing else will announce it.
///
/// Expected behaviour: a pass lost to the network while the device is online
/// asks for a wake and starts again then, with no edge and no second ask.
#[test]
fn a_pass_lost_to_the_network_while_online_retries_on_a_wake() {
    let (h, wakes) = waking_harness();
    let asked = range("2024-01-01", "2024-03-31");

    h.service.request(asked.clone());
    h.service.reconnected();
    h.service.finish(PassEnd::NetworkLost);

    assert_eq!(wakes.lock().unwrap().len(), 1, "a retry is scheduled");
    assert!(wakes.lock().unwrap()[0] > chrono::Utc::now());
    assert_eq!(h.started().len(), 1, "the retry waits for its wake");

    h.service.budget_lifted();

    assert_eq!(h.started(), vec![asked.clone(), asked]);
}

/// Scenario: starting a pass panics after the slot was taken, and the panic is
/// caught further up while the process carries on.
///
/// Expected behaviour: the slot is given back on the way out, so the next ask
/// starts a pass rather than answering `Busy` for the life of the process.
#[test]
fn a_start_that_panics_gives_the_slot_back() {
    let attempts = Arc::new(AtomicU64::new(0));
    let counted = Arc::clone(&attempts);
    let service = GpsPassService::new(
        move |_: &PassRange| {
            if counted.fetch_add(1, Ordering::SeqCst) == 0 {
                panic!("the start failed");
            }
            PassStart {
                outcome: FfiStartOutcome::Started,
                run: 7,
                total: 1,
            }
        },
        || false,
    );

    let first = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        service.request(range("2024-01-01", "2024-03-31"))
    }));
    assert!(first.is_err());

    let second = service.request(range("2024-01-01", "2024-03-31"));
    assert_eq!(second.outcome, FfiStartOutcome::Started);
    assert_eq!(second.run, 7);
}
