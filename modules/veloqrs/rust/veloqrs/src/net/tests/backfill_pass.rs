//! Expected behaviour: the slot admits one pass and frees on drop, a phase
//! change is announced, the record reads the settled phase, and a fetch asks
//! only the activities a connected holder names, under that id, and keeps the
//! local key.

use super::*;
use std::sync::Arc;

type Phase = crate::ffi::FfiStreamBackfillPhase;

fn state() -> &'static PassState<Phase> {
    Box::leak(Box::new(PassState::new(
        Phase::Idle,
        Announcement::BackfillPhase,
    )))
}

const STOPPED: (Phase, RunOutcome) = (Phase::Stopped, RunOutcome::Stopped);

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_slot_admits_one_pass_and_frees_on_drop() {
    let state = state();
    let held = state.claim().expect("the slot starts free");
    assert!(state.claim().is_none());
    drop(held);
    assert!(state.claim().is_some());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_waiting_phase_carries_its_resume_time_under_the_one_lock() {
    let state = state();
    let at = chrono::DateTime::from_timestamp_millis(1_700_000_000_000).unwrap();
    state.set_waiting(at);
    assert_eq!(state.phase(), (Phase::Waiting, Some(1_700_000_000_000)));
    state.set_phase(Phase::Fetching);
    assert_eq!(state.phase(), (Phase::Fetching, None));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_outcome_reads_the_phase_the_pass_settled_on() {
    assert_eq!(run_outcome(Phase::Stopped, 0, STOPPED), RunOutcome::Stopped);
    assert_eq!(
        run_outcome(Phase::Waiting, 0, STOPPED),
        RunOutcome::Deferred
    );
    assert_eq!(run_outcome(Phase::Failed, 0, STOPPED), RunOutcome::Failed);
    assert_eq!(
        run_outcome(Phase::Complete, 0, STOPPED),
        RunOutcome::Complete
    );
    assert_eq!(
        run_outcome(Phase::Complete, 2, STOPPED),
        RunOutcome::Partial
    );
    assert_eq!(run_outcome(Phase::Partial, 0, STOPPED), RunOutcome::Partial);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_refused_pass_leaves_no_record_and_a_failed_one_counts_nothing() {
    let job = BackgroundJob::StreamBackfill;
    assert!(summary(job, &Ended::Refused, Phase::Failed, STOPPED, 5).is_none());
    let failed = summary(job, &Ended::Failed, Phase::Failed, STOPPED, 5).unwrap();
    assert_eq!(failed.outcome, RunOutcome::Failed);
    assert_eq!((failed.handled, failed.failed), (0, 0));
    let ran = Ran {
        handled: 9,
        changed: 4,
        retired: 1,
        failed: 3,
        ..Ran::default()
    };
    let done = summary(job, &Ended::Finished(ran), Phase::Complete, STOPPED, 5).unwrap();
    assert_eq!(done.outcome, RunOutcome::Partial);
    assert_eq!(
        (done.handled, done.changed, done.retired, done.failed),
        (9, 4, 1, 3)
    );
}

/// Scenario: a batch holds a ride a connected holder names and a ride whose
/// holder has departed, so the map has no entry for it.
///
/// Expected behaviour: the named ride is asked under its upstream id and keeps
/// its local key. The departed ride is not asked for under its local key, and
/// has no result.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_fetch_asks_only_the_rides_a_connected_holder_names() {
    let upstream = HashMap::from([("k1".to_string(), "u1".to_string())]);
    let seen = Arc::new(Mutex::new(Vec::new()));
    let asked = Arc::clone(&seen);
    let mut got = futures::executor::block_on(fetch_batch(
        [("k1".to_string(), 7u32), ("k2".to_string(), 8u32)],
        &upstream,
        |named, extra| {
            let asked = Arc::clone(&asked);
            async move {
                asked.lock().unwrap().push(named.clone());
                format!("{named}:{extra}")
            }
        },
    ));
    got.sort();
    assert_eq!(got, vec![("k1".into(), "u1:7".into())]);
    assert_eq!(*seen.lock().unwrap(), vec!["u1".to_string()]);
}

/// Scenario: every ride in the batch has a departed holder, so the map is
/// empty.
///
/// Expected behaviour: nothing is asked, and the batch has no results.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_batch_no_connected_holder_names_asks_nothing() {
    let asked = Arc::new(Mutex::new(Vec::<String>::new()));
    let seen = Arc::clone(&asked);
    let got = futures::executor::block_on(fetch_batch(
        [("k2".to_string(), 8u32), ("k3".to_string(), 9u32)],
        &HashMap::new(),
        |named, extra: u32| {
            let seen = Arc::clone(&seen);
            async move {
                seen.lock().unwrap().push(named.clone());
                format!("{named}:{extra}")
            }
        },
    ));
    assert!(got.is_empty());
    assert!(asked.lock().unwrap().is_empty());
}
