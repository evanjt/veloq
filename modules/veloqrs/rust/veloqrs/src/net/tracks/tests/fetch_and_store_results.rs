use crate::ffi::FetchAndStoreResult;
use crate::net::tracks::run::{next_fetch_run, store_fetch_run_result, take_fetch_run_result};
use crate::test_globals::serial_global_state;

fn result(synced: &str) -> FetchAndStoreResult {
    FetchAndStoreResult {
        synced_ids: vec![synced.to_string()],
        failed_ids: vec![],
        owed_ids: vec![],
        total: 1,
        success_count: 1,
        total_points: 100,
    }
}

/// Scenario: a silent push arrives while the foreground sync is
/// downloading. Both callers started a fetch and both read the result,
/// and there was one slot for the pair.
///
/// Expected behaviour: a run only ever reads back what its own start
/// produced, whatever order the two finish in.
#[test]
fn a_run_reads_its_own_result_and_never_another_run_s() {
    let _serial = serial_global_state();
    let foreground = next_fetch_run();
    let push = next_fetch_run();
    assert_ne!(foreground, push, "each start gets its own run");

    store_fetch_run_result(push, result("push"));

    assert!(
        take_fetch_run_result(foreground).is_none(),
        "the foreground sync must not be handed the push task's result"
    );

    store_fetch_run_result(foreground, result("foreground"));
    assert_eq!(
        take_fetch_run_result(foreground)
            .expect("its own result")
            .synced_ids,
        vec!["foreground".to_string()]
    );
    assert_eq!(
        take_fetch_run_result(push)
            .expect("still waiting")
            .synced_ids,
        vec!["push".to_string()],
        "reading one result must not consume the other"
    );
}

#[test]
fn a_result_is_read_once_and_a_run_that_never_started_reads_nothing() {
    let _serial = serial_global_state();
    let run = next_fetch_run();
    store_fetch_run_result(run, result("one"));

    assert!(take_fetch_run_result(run).is_some());
    assert!(
        take_fetch_run_result(run).is_none(),
        "a result is taken, not left for the next caller to find"
    );
    assert!(take_fetch_run_result(u64::MAX).is_none());
}
